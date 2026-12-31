# plot-worker

A small, **sandboxed** FastAPI service that renders matplotlib code to a PNG.

It exists because PaperBanana's visualizer/vanilla agents generate matplotlib
**code with an LLM** and then execute it to produce statistical plots (see the
root `agents/visualizer_agent.py` `_execute_plot_code_worker`). Executing
LLM-generated code is a remote-code-execution surface. The root implementation
does a raw `exec(code, {})` in a `ProcessPoolExecutor` with **no** import
restrictions, **no** resource limits, and **no** wall-clock kill. This service
keeps the same render contract but locks the execution down.

## What it is

- `POST /render` runs the supplied matplotlib code in a **hardened child
  process** and returns the figure as base64-encoded **PNG**.
- `GET /health` returns `{ "ok": true, "runtime": "plot-worker" }`.

## /render contract

Request (JSON):

```json
{ "code": "import matplotlib.pyplot as plt\nplt.plot([1,2,3])", "token": "..." }
```

- `code` (string, required): Python source. A leading ```` ```python … ``` ````
  fence is stripped automatically (LLM output convention).
- `token` (string, optional): auth token; may instead be sent as the
  `X-Plot-Worker-Token` header.

Response (always HTTP 200 unless auth/size fails):

```json
{ "ok": true,  "image_base64": "<base64 PNG>" }
{ "ok": false, "error": "ValueError: ..." }
```

`ok: false` with an `error` string is a **normal** outcome (bad code, timeout,
no figure produced). It is returned as HTTP 200 on purpose so the Core
**critic/revise loop** can read the error and regenerate the code. Auth
failures are `401`; oversized payloads are `413`.

## Environment

| Var | Meaning |
| --- | --- |
| `PLOT_WORKER_TOKEN` | Shared secret. If **set**, every `/render` must present a matching `token` (body) or `X-Plot-Worker-Token` (header), compared in constant time. If **unset**, the service runs in **open mode** (local dev / no-egress-only). **`app.py` reads this once at startup, caches it in a private variable, and then `os.environ.pop()`s it** — so it is gone from the environment the render child would inherit. The token is never forwarded to the child. |
| `PLOT_WORKER_REQUIRE_TOKEN` | Set to `true` in production. Startup then fails unless `PLOT_WORKER_TOKEN` is at least 32 bytes. Local development remains backward compatible when the flag is absent. |
| `PLOT_WORKER_MAX_CONCURRENCY` | Concurrent renders. Default 4, range 1–8. |
| `PLOT_WORKER_QUEUE_TIMEOUT_SECONDS` | Admission wait. Default 3 seconds, range 0–30. |
| `MPLBACKEND=Agg` | Headless backend (set in the Dockerfile and re-set in the child's scrubbed env). |

The render child does **not** inherit the parent's environment. It is spawned
with an explicit minimal environment from `render_worker._build_child_env`.
HTTP workers use a fixed PATH. Each child gets a private temporary home and
writable cache seeded from the image's read-only `/app/mpl-cache/fontlist-*.json`.

Tunables (constants in `render_worker.py`): `WALL_CLOCK_TIMEOUT_S=20`,
`CPU_LIMIT_S=10`, `RENDER_DPI=200`. RSS is bounded by the Compose cgroup (2 GiB in the verified deployment); `RLIMIT_AS` is intentionally not set because NumPy/OpenBLAS reserve large virtual address spaces.

## Run locally

```bash
pip install -r requirements.txt
PLOT_WORKER_TOKEN=dev-secret uvicorn app:app --host 0.0.0.0 --port 8000

curl -s localhost:8000/health
curl -s localhost:8000/render -H 'content-type: application/json' \
  -d '{"token":"dev-secret","code":"import matplotlib.pyplot as plt\nplt.plot([1,2,3],[3,1,2])"}'
```

## Security model

This service runs **untrusted, LLM-generated code**. Treat it as hostile, and
**assume the in-process Python sandbox WILL be escaped**. CPython is not
designed to safely run hostile code in-process: a security review confirmed an
escape out of the "restricted builtins" via `().__class__.__base__.__subclasses__()`
and via `plt.plot.__globals__["__builtins__"]["__import__"]`, reaching
`subprocess`/`os.system`, reading `/etc/passwd`, and stealing
`os.environ["PLOT_WORKER_TOKEN"]`.

So the restricted builtins are **NOT the boundary**. The boundary is the four
OS/deploy-level layers below — designed so that a *full* Python escape still
yields nothing useful.

### The real boundary

**Layer 1 — Scrubbed, secret-free child environment.** The child that `exec`s
untrusted code is spawned with an **explicit minimal env** built from scratch
(`PATH`, `MPLBACKEND=Agg`, private `HOME`/`TMPDIR`/`MPLCONFIGDIR`, `LANG`/`LC_ALL`, single-thread BLAS settings)
and **nothing inherited** from the parent. Independently, `app.py` reads
`PLOT_WORKER_TOKEN` once at startup, caches it privately, and **deletes it from
`os.environ`** so it cannot ride along even by accident. Result: a full escape
that reaches `os.environ` in the child finds an **empty cupboard** — no token,
no DB URL, no cloud creds. There is nothing to exfiltrate. (Implemented in
`render_worker.run_render` — an explicit subprocess environment for HTTP requests and a lock-guarded spawn for direct calls —
and `app.py`'s `_PLOT_WORKER_TOKEN`.)

**Layer 2 — Network-egress DENY.** The production Compose deployment joins the worker only to an internal Docker bridge with host `DOCKER-USER` firewall rules denying worker-initiated outbound connections while allowing established replies. The worker needs inbound HTTP only. An internal Docker bridge alone is not proof that host services are unreachable; verify the firewall on the target host too.

**Layer 3 — Read-only rootfs, non-root, dropped capabilities.** Deploy with a
**read-only root filesystem** (`tmpfs` for `/tmp` and `/tmp/mpl`), **non-root**
uid (the image already runs as uid 10001), `allowPrivilegeEscalation: false`,
and **all Linux capabilities dropped**. Escaped code cannot tamper with the
image, persist, or escalate.

**Layer 4 — Resource limits + wall-clock kill.** POSIX `RLIMIT_*` set in the
child cap the blast radius: a 10-second CPU budget,
`RLIMIT_FSIZE≈16MB` (no large writes),
`RLIMIT_CORE=0`, `RLIMIT_NPROC≈64` where supported (fork-bomb mitigation). The
parent enforces a hard **wall-clock timeout** (~20s) and kills and reaps
the child if it overruns — catching `sleep()`/blocking that CPU limits miss.
HTTP startup and `/health` do not wait for plotting libraries. A background
thread prepares up to two idle interpreters one at a time (30 seconds each).
Requests can start a cold child within the concurrency limit. Waiting for
imports counts toward the 20-second request deadline. The HTTP child arms
its CPU timer after trusted imports and request decoding, accounting for
CPU already used when setting the process lifetime limit. Each interpreter
accepts one job and is reaped before its slot is reused. Direct CLI calls
retain the cold spawn path.
Both paths return one frame on a one-way OS pipe. The parent reads a fixed
header, bounded UTF-8 JSON metadata, raw PNG and optional raw SVG, then EOF.
The limits are 1 MiB for metadata, 32 MiB for PNG, 16 MiB for SVG and 40 MiB for the
whole frame. The API returns base64 images after the parent validates the frame.

### Defense-in-depth only (NOT the boundary)

The in-process Python restrictions **raise the cost of a casual escape and stop
accidental misuse**, but are explicitly not relied on to contain a hostile
attacker:

- A custom `__builtins__` **whitelist** omits `open`, `eval`, `exec`,
  `compile`, `input`, `breakpoint`, `help`, `exit/quit`.
- A **guarded `__import__`** allows only a plotting allowlist (`matplotlib`,
  `mpl_toolkits`, `numpy`, `pandas`, `math`, `json`, `datetime`, …) and
  hard-denies `os`, `sys`, `socket`, `subprocess`, `ctypes`, `importlib`,
  `pickle`, `threading`, `multiprocessing`, `urllib`/`requests`/`httpx`, `ssl`,
  `io`, `builtins`, `inspect`, etc. — including `from x import os` fromlist
  smuggling.

Treat these as a speed bump, **not a wall**. The wall is layers 1–4.

### Error sanitization

Error strings returned to the caller (`{"ok": false, "error": "..."}`) are
sanitized in `render_worker._sanitize_error`: absolute filesystem paths are
collapsed to `<path>`, long token-like blobs to `<redacted>`, newlines are
stripped, and length is truncated. Tracebacks are never returned in full. This
prevents a crafted exception message from leaking host layout or a secret that
escaped code tried to smuggle out through an error.

### Residual risk

- C-level crashes / segfaults in numpy/matplotlib are contained to the child
  but could be used for DoS within the configured limits.
- `RLIMIT_*` and `terminate/kill` are **POSIX-only**. On non-POSIX hosts only
  the wall-clock timeout applies.
- The host firewall and gVisor runtime are deployment requirements; local Python unit tests do not prove either boundary.

### Deploy checklist — REQUIRED in any shared environment

The deployment MUST apply all of the following. Layers 1 and 4 ship in the
code/image; layers 2 and 3 are your responsibility at deploy time:

1. Deploy on Hangzhou with the installed `runsc` runtime and worker egress-deny firewall rules; verify isolation before admitting jobs.
2. Compose sets read-only rootfs, tmpfs, non-root UID 10001, dropped capabilities, `no-new-privileges` and bounded CPU/memory/PIDs. Keep these controls when changing the image.
3. Require `PLOT_WORKER_TOKEN`. Open mode is for isolated local development only.
4. Release via the Hangzhou workflow (`codex/hangzhou-production`) and run `deploy/hangzhou/plot-smoke.py` after any runtime/firewall change. See [Hangzhou deployment](../../deploy/hangzhou/README.md).

### Why a confirmed escape now yields nothing

The reviewed escape stole `os.environ["PLOT_WORKER_TOKEN"]` and reached the
network. After this redesign:

- The token is **deleted from `os.environ`** in the parent and **never inherited
  by the child** (scrubbed minimal env) — `os.environ` in the child holds no
  secret, so there is nothing to steal.
- Even with a stolen secret (there is none) or scraped file contents, **egress
  is denied** — escaped code cannot send anything anywhere.
- File reads are bounded by a **read-only, non-root, capability-dropped**
  container; CPU/files/forks by **RLIMITs**, RSS by the container cgroup; hangs by the **wall-clock kill**.
- Error messages are **sanitized** so a crafted exception cannot smuggle host
  paths or secrets back through the response.
