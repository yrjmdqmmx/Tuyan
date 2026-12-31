import asyncio
import importlib.util
import json
import os
import sys
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
if importlib.util.find_spec("fastapi"):
    import app as worker_app
    import render_worker as worker
else:
    worker_app = None


async def asgi_request(path, body=None):
    # Exercise FastAPI routing in the image without adding an HTTP test client.
    messages = []

    async def receive():
        return {"type": "http.request", "body": json.dumps(body).encode() if body else b""}

    async def send(message):
        messages.append(message)

    await worker_app.app({"type": "http", "method": "POST" if body else "GET",
                          "path": path, "query_string": b"",
                          "headers": [(b"content-type", b"application/json")]}, receive, send)
    return messages[0]["status"], json.loads(messages[1]["body"])


@unittest.skipUnless(worker_app, "requires plot-worker HTTP runtime")
class RenderAdmissionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.admission = worker_app.RenderAdmission(2, 0.05)
        worker_app.app.state.admission = self.admission
        self.req = worker_app.RenderRequest(code="fixture")
        self.auth = patch.object(worker_app, "_PLOT_WORKER_TOKEN", None)
        self.auth.start()
        self.addCleanup(self.auth.stop)

    async def test_publication_options_are_validated_then_forwarded(self):
        style = {"font_family": "Helvetica", "min_font_pt": 5, "min_line_width_pt": 0.25, "dpi": 1200}
        req = worker_app.RenderRequest(code="pass", **style)
        with patch.object(worker_app, "run_render", return_value={"ok": True}) as run:
            await worker_app.render(req, None)
            self.assertEqual({key: run.call_args.kwargs[key] for key in style}, style)
        for key, value in (("font_family", "/tmp/font.ttf"), ("min_font_pt", "5"), ("min_font_pt", 37),
                           ("min_line_width_pt", True), ("min_line_width_pt", 0.01)):
            with self.assertRaises(ValueError):
                worker_app.RenderRequest(code="pass", **{key: value})

    async def test_parallel_limit_and_bounded_queue(self):
        started = threading.Barrier(3)
        release = threading.Event()

        def hold(*args, **kwargs):
            started.wait(timeout=5)
            release.wait(timeout=5)
            return {"ok": True}

        with patch.object(worker_app, "run_render", side_effect=hold) as render:
            active = [asyncio.create_task(worker_app.render(self.req, None)) for _ in range(2)]
            try:
                await asyncio.to_thread(started.wait, 5)
                pending = [asyncio.create_task(worker_app.render(self.req, None)) for _ in range(2)]
                await asyncio.sleep(0)  # both requests have entered the bounded queue
                self.assertEqual(self.admission.waiting, 2)
                overflow = await worker_app.render(self.req, None)
                self.assertEqual(overflow.status_code, 503)
                before = time.monotonic()
                for response in await asyncio.wait_for(asyncio.gather(*pending), 1):
                    self.assertEqual(response.status_code, 503)
                    self.assertEqual(response.headers["Retry-After"], "1")
                self.assertLess(time.monotonic() - before, 1)
                self.assertEqual(render.call_count, 2)
                self.assertEqual(self.admission.waiting, 0)
            finally:
                release.set()
                self.assertEqual(await asyncio.gather(*active), [{"ok": True}] * 2)

    async def test_waiter_gets_released_slot_and_exceptions_do_not_leak_it(self):
        self.admission = worker_app.app.state.admission = worker_app.RenderAdmission(1, 2)
        started, release = threading.Event(), threading.Event()

        def fail(*args, **kwargs):
            started.set()
            release.wait(timeout=5)
            raise RuntimeError("fixture failure")

        with patch.object(worker_app, "run_render", side_effect=fail):
            active = asyncio.create_task(worker_app.render(self.req, None))
            self.assertTrue(await asyncio.to_thread(started.wait, 5))
            with patch.object(worker_app, "run_render", return_value={"ok": True}):
                waiter = asyncio.create_task(worker_app.render(self.req, None))
                await asyncio.sleep(0)
                release.set()
                with self.assertRaisesRegex(RuntimeError, "fixture failure"):
                    await active
                self.assertEqual(await waiter, {"ok": True})

    async def test_cancelled_request_retains_its_slot_until_render_returns(self):
        worker_app.app.state.admission = worker_app.RenderAdmission(1, 0)
        started, release = threading.Event(), threading.Event()

        def hold(*args, **kwargs):
            started.set()
            release.wait(timeout=5)
            return {"ok": True}

        with patch.object(worker_app, "run_render", side_effect=hold):
            task = asyncio.create_task(worker_app.render(self.req, None))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 5))
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task
                self.assertEqual((await worker_app.render(self.req, None)).status_code, 503)
            finally:
                release.set()

    async def test_configuration_clamps_and_defaults(self):
        for limit, timeout, expected in [("0", "-1", (1, 0)), ("20", "200", (8, 30)),
                                         ("bad", "nan", (4, 3))]:
            with patch.dict(os.environ, PLOT_WORKER_MAX_CONCURRENCY=limit, PLOT_WORKER_QUEUE_TIMEOUT_SECONDS=timeout), patch.object(worker_app, "RenderPool") as pool:
                async with worker_app.lifespan(worker_app.app):
                    pool.assert_called_once_with(expected[0])
                    gate = worker_app.app.state.admission
                    self.assertEqual((gate.max_waiting, gate.timeout), expected)

    @unittest.skipUnless(importlib.util.find_spec("matplotlib"), "requires matplotlib")
    async def test_render_endpoint_returns_png(self):
        request = worker_app.RenderRequest(code="import matplotlib.pyplot as plt\nplt.plot([0, 1])")
        response = await worker_app.render(request, None)
        self.assertTrue(response["ok"], response.get("error"))
        self.assertTrue(response["image_base64"].startswith("iVBOR"))

    @unittest.skipUnless(importlib.util.find_spec("seaborn"), "requires plotting runtime")
    async def test_health_and_cold_render_while_serial_refill_is_blocked(self):
        started, release = threading.Event(), threading.Event()
        wait = worker._OneShot.wait_ready
        warming = []

        def pause_preload(child, deadline):
            if threading.current_thread().name == "plot-refill":
                warming.append(child)
                started.set()
                if not release.wait(30):
                    raise TimeoutError
            wait(child, deadline)

        body = {"code": "import matplotlib.pyplot as plt\nplt.plot([0, 1])"}
        app = worker_app.app
        with patch.object(worker._OneShot, "wait_ready", pause_preload), \
                patch.dict(os.environ, PLOT_WORKER_MAX_CONCURRENCY="4"):
            start = time.monotonic()
            async with app.router.lifespan_context(app):
                startup = time.monotonic() - start
                pool = app.state.pool
                try:
                    self.assertTrue(await asyncio.to_thread(started.wait, 5))
                    self.assertLess(startup, 2)
                    self.assertEqual(await asgi_request("/health"),
                                     (200, {"ok": True, "runtime": "plot-worker"}))
                    status, cold = await asgi_request("/render", body)
                    self.assertEqual(status, 200)
                    self.assertTrue(cold["ok"], cold.get("error"))
                    self.assertEqual(len(warming), 1)
                    self.assertFalse(pool.idle)
                finally:
                    release.set()

                def ready():
                    with pool._changed:
                        return pool._changed.wait_for(lambda: len(pool.idle) > 0, timeout=30)

                self.assertTrue(await asyncio.to_thread(ready))
                status, warm = await asgi_request("/render", body)
                self.assertEqual(status, 200)
                self.assertTrue(warm["ok"], warm.get("error"))
                self.assertEqual(warm["image_base64"], cold["image_base64"])
                self.assertIsNotNone(warming[0].proc.returncode)
        self.assertFalse(pool._thread.is_alive())
