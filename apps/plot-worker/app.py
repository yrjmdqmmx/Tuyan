"""
app.py — FastAPI front end for the sandboxed matplotlib plot worker.

Endpoints:
  POST /render  {code, token}  -> {ok, image_base64 (PNG), error?}
  GET  /health                 -> {ok: true, runtime: "plot-worker"}

Auth:
  If PLOT_WORKER_TOKEN is set in the environment, every /render request MUST
  present a matching token, either as the `X-Plot-Worker-Token` header or as a
  `token` field in the JSON body. Mismatch / missing -> 401. If the env var is
  NOT set, the service runs OPEN (intended only for local dev / a network with
  no egress). The README spells out the deployment expectations.

This process NEVER exec()s the untrusted code itself; it delegates to
render_worker.run_render, which SPAWNS a hardened, secret-free child. See
render_worker.py and README.md for the security model.

SECRET HANDLING: the auth token is read ONCE at import into a private module
variable and then DELETED from os.environ (see _PLOT_WORKER_TOKEN below). The
parent keeps the cached copy for auth; the variable is never forwarded to the
render child. Because it is gone from os.environ, the spawned child cannot
inherit it even in the (locked, but belt-and-suspenders) window in
render_worker.run_render — a full Python escape in the child finds no token to
exfiltrate. The REAL boundary is the scrubbed child env + the no-egress
NetworkPolicy + a read-only / non-root container + resource limits, NOT the
restricted-builtins trick (which is defense-in-depth only).
"""

from __future__ import annotations

import asyncio
import hmac
import math
import os
from contextlib import asynccontextmanager
from functools import partial
from typing import Optional

from fastapi import FastAPI, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from production_auth import load_worker_token
from render_worker import RenderPool, FontFamily, run_render, WALL_CLOCK_TIMEOUT_S


def _bounded_setting(name, default, minimum, maximum, parse):
    try:
        value = parse(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default
    if isinstance(value, float) and not math.isfinite(value):
        return default
    return max(minimum, min(maximum, value))


class RenderAdmission:
    def __init__(self, limit, timeout):
        self.slots = asyncio.BoundedSemaphore(limit)
        self.waiting = 0
        self.max_waiting = limit
        self.timeout = timeout

    async def acquire(self):
        if not self.slots.locked():
            await self.slots.acquire()
            return True
        if self.waiting >= self.max_waiting or self.timeout == 0:
            return False
        self.waiting += 1
        try:
            await asyncio.wait_for(self.slots.acquire(), self.timeout)
            return True
        except asyncio.TimeoutError:
            return False
        finally:
            self.waiting -= 1

    async def run(self, work):
        # A disconnected client must not free a running child's slot. The
        # executor owns it until run_render has killed/joined the child.
        loop = asyncio.get_running_loop()

        def render_in_slot():
            try:
                return work()
            finally:
                loop.call_soon_threadsafe(self.slots.release)

        try:
            future = loop.run_in_executor(None, render_in_slot)
        except BaseException:
            self.slots.release()
            raise
        return await asyncio.shield(future)


@asynccontextmanager
async def lifespan(app):
    limit = _bounded_setting("PLOT_WORKER_MAX_CONCURRENCY", 4, 1, 8, int)
    timeout = _bounded_setting("PLOT_WORKER_QUEUE_TIMEOUT_SECONDS", 3.0, 0.0, 30.0, float)
    app.state.admission = RenderAdmission(limit, timeout)
    # The pool starts a single refill thread. Readiness never waits for imports.
    app.state.pool = RenderPool(limit)
    try:
        yield
    finally:
        await asyncio.to_thread(app.state.pool.close)
        del app.state.pool


app = FastAPI(title="plot-worker", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

# Reject absurdly large payloads early (DoS guard). ~256 KB of code is plenty.
MAX_CODE_CHARS = 256 * 1024

# Read the auth token ONCE at import, cache it privately, then REMOVE it from
# os.environ. This is the parent's half of boundary layer #1: the secret no
# longer lives in the environment, so the spawned render child (which would
# otherwise inherit os.environ) has nothing to steal even if untrusted code
# fully escapes the in-process sandbox. `None` means open mode (local dev only).
_PLOT_WORKER_TOKEN: Optional[str] = load_worker_token()


class RenderRequest(BaseModel):
    dpi: Optional[int] = Field(None, ge=100, le=1200)
    font_family: Optional[FontFamily] = None
    min_font_pt: Optional[float] = Field(None, ge=4, le=36, strict=True)
    min_line_width_pt: Optional[float] = Field(None, ge=0.1, le=10, strict=True)
    width_mm: Optional[float] = Field(None, gt=0, le=2000)
    height_mm: Optional[float] = Field(None, gt=0, le=2000)
    transparent: Optional[bool] = None
    export_formats: Optional[list[str]] = None
    code: str = Field(..., description="Python/matplotlib source to render.")
    token: Optional[str] = Field(None, description="Auth token (alt to header).")
    vector_output: bool = Field(False, description="Return PNG and editable vector SVG from the same scene.")


def _check_auth(body_token: Optional[str], header_token: Optional[str]) -> bool:
    """Constant-time compare against the cached token (read from
    PLOT_WORKER_TOKEN at import, then removed from os.environ). If no token was
    configured, auth is disabled (open mode)."""
    expected = _PLOT_WORKER_TOKEN
    if not expected:
        return True  # Open mode — see README security note.
    provided = header_token or body_token or ""
    return hmac.compare_digest(provided, expected)


@app.get("/health")
def health():
    return {"ok": True, "runtime": "plot-worker"}


@app.post("/render")
async def render(
    req: RenderRequest,
    x_plot_worker_token: Optional[str] = Header(default=None),
):
    if not _check_auth(req.token, x_plot_worker_token):
        return JSONResponse(status_code=401, content={"ok": False, "error": "unauthorized"})

    if len(req.code) > MAX_CODE_CHARS:
        return JSONResponse(
            status_code=413,
            content={"ok": False, "error": f"code exceeds {MAX_CODE_CHARS} chars"},
        )

    # run_render returns {"ok": True, "image_base64": ...} or
    # {"ok": False, "error": ...}. Both are HTTP 200 so the Core critic loop can
    # read the error string and revise (errors are an expected outcome, not a
    # transport failure).
    admission = app.state.admission
    if not await admission.acquire():
        return JSONResponse(status_code=503, headers={"Retry-After": "1"},
                            content={"ok": False, "error": "render capacity exceeded"})
    return await admission.run(partial(run_render, req.code, pool=getattr(app.state, "pool", None), timeout_s=WALL_CLOCK_TIMEOUT_S,
                                       vector_output=req.vector_output, **{k: getattr(req, k) for k in
                                       ("dpi", "width_mm", "height_mm", "transparent", "export_formats",
                                        "font_family", "min_font_pt", "min_line_width_pt") if getattr(req,k) is not None}))
