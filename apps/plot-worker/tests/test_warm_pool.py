from concurrent.futures import ThreadPoolExecutor
import importlib.util
import os
from pathlib import Path
import resource
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import render_worker as worker


def wait_idle(pool, count):
    with pool._changed:
        if not pool._changed.wait_for(lambda: len(pool.idle) == count,
                                      timeout=count * worker.PRELOAD_TIMEOUT_S + 5):
            raise AssertionError("idle pool did not refill")
        return tuple(pool.idle)


class PoolLifecycleTests(unittest.TestCase):
    def test_private_seed_copies_only_font_indexes(self):
        with tempfile.TemporaryDirectory() as root, patch.object(worker, "_MPL_CACHE", Path(root)):
            index = Path(root, "fontlist-v1.json")
            index.write_text("seed")
            index.chmod(0o444)
            Path(root, "matplotlibrc").write_text("ignored")
            first, second = self.start_child(), self.start_child()
            a, b = (Path(child.home.name, index.name) for child in (first, second))
            self.assertFalse(a.with_name("matplotlibrc").exists())
            self.assertEqual(a.read_text(), "seed")
            a.write_text("private")
            self.assertEqual((index.read_text(), b.read_text()), ("seed", "seed"))

    def start_child(self):
        child = worker._OneShot()
        self.addCleanup(child.close)
        return child

    def test_limits_exclude_preload_cpu(self):
        with patch.object(resource, "setrlimit") as limits, \
                patch.object(time, "process_time", return_value=3.25), \
                patch.object(signal, "setitimer") as timer:
            worker._apply_resource_limits(defer_cpu=True)
            self.assertCountEqual(limits.call_args_list, [
                call(resource.RLIMIT_FSIZE, (worker.FSIZE_LIMIT_BYTES,) * 2),
                call(resource.RLIMIT_CORE, (0, 0)), call(resource.RLIMIT_NPROC, (64, 64))])
            timer.assert_not_called()
            worker._apply_cpu_limit(preloaded=True)
            limits.assert_called_with(resource.RLIMIT_CPU, (worker.CPU_LIMIT_S + 4,) * 2)
            timer.assert_called_once_with(signal.ITIMER_PROF, worker.CPU_LIMIT_S)

    def test_failed_preload_is_reaped_and_retried(self):
        failed = []
        original = worker._OneShot.wait_ready

        def fail_once(child, deadline):
            if not failed:
                failed.append(child)
                raise RuntimeError("fixture")
            original(child, deadline)

        with self.assertLogs(level="WARNING"), patch.object(worker._OneShot, "wait_ready", fail_once), \
                patch.object(worker.subprocess, "Popen", self.fake_preload(ready=2)):
            pool = worker.RenderPool(1)
            self.addCleanup(pool.close)
            ready, = wait_idle(pool, 1)
            self.assertTrue(ready.ready)
            self.assert_reaped(failed[0])
            pool.close()
            self.assert_reaped(ready)

    def test_four_admissions_share_four_slots_including_the_one_warming(self):
        started, release = threading.Event(), threading.Event()
        cold = threading.Barrier(4)
        running = threading.Barrier(5)
        original = worker._OneShot.wait_ready

        def hold_preload(child, deadline):
            started.set()
            release.wait(10)
            original(child, deadline)

        def render(child, *args):
            if not child.ready:
                cold.wait(5)
            running.wait(5)
            return child.proc.pid

        with patch.object(worker.subprocess, "Popen", self.fake_preload(ready=4)), \
                patch.object(worker._OneShot, "wait_ready", hold_preload), \
                patch.object(worker._OneShot, "run", render), ThreadPoolExecutor(4) as executor:
            pool = worker.RenderPool(4)
            try:
                self.assertTrue(started.wait(5))
                jobs = [executor.submit(pool.run, "pass", False, {}, 20) for _ in range(4)]
                cold.wait(5)  # Three cold jobs run while the fourth awaits the warming child.
                with pool._changed:
                    self.assertEqual(len(pool._live), 4)
                release.set()
                running.wait(5)
                self.assertEqual(len({job.result(5) for job in jobs}), 4)
            finally:
                release.set()
                pool.close()

    def test_single_warming_slot_respects_request_deadline(self):
        with patch.object(worker.subprocess, "Popen", self.fake_preload(ready=0)):
            pool = worker.RenderPool(1)
            self.addCleanup(pool.close)
            start = time.monotonic()
            result = pool.run("pass", False, {}, 0.1)
            self.assertEqual(result, {"ok": False, "error": "render timed out after 0.1s"})
            self.assertLess(time.monotonic() - start, 2)
            pool.close()

    @staticmethod
    def fake_preload(ready):
        # Keep real process groups and pipes, without needing plotting libraries.
        popen = subprocess.Popen

        def launch(args, **kwargs):
            nonlocal ready
            marker = "os.write(1, b'R'); " if ready > 0 else ""
            ready -= 1
            return popen([sys.executable, "-I", "-c",
                          f"import os, time; {marker}time.sleep(60)"], **kwargs)
        return launch

    def assert_reaped(self, child):
        self.assertIsNotNone(child.proc.returncode)
        with self.assertRaises(ChildProcessError):
            os.waitpid(child.proc.pid, os.WNOHANG)
        self.assertFalse(Path(child.home.name).exists())

    def test_close_interrupts_idle_warming_and_running_children(self):
        running = threading.Event()
        warming = threading.Event()
        read = worker.read_result
        wait = worker._OneShot.wait_ready

        def observe_read(*args):
            running.set()
            return read(*args)

        def observe_wait(child, deadline):
            if not child.ready:
                warming.set()
            wait(child, deadline)

        with patch.object(worker.subprocess, "Popen", self.fake_preload(ready=2)), \
                patch.object(worker, "read_result", observe_read), ThreadPoolExecutor(1) as executor:
            pool = worker.RenderPool(4)
            self.addCleanup(pool.close)
            wait_idle(pool, 2)
            with patch.object(worker._OneShot, "wait_ready", observe_wait):
                future = executor.submit(pool.run, "pass", False, {}, 20)
                try:
                    self.assertTrue(running.wait(5))
                    self.assertTrue(warming.wait(5))
                    with pool._changed:
                        children = list(pool._live)
                    self.assertEqual(len(children), 3)
                    self.assertEqual(len(pool.idle), 1)
                finally:
                    pool.close()
            self.assertFalse(future.result(1)["ok"])
            self.assertFalse(pool._thread.is_alive())
            self.assertFalse(pool._live)
            for child in children:
                self.assert_reaped(child)


@unittest.skipUnless(all(importlib.util.find_spec(name) for name in
                         ("seaborn", "matplotlib", "scipy", "pandas", "numpy")),
                     "requires plot-worker runtime")
class WarmPoolTests(unittest.TestCase):
    plot = ("import matplotlib.pyplot as plt\nfrom scipy.stats import t\nimport seaborn as sns\n"
            "sns.lineplot(x=[1, 2, 3], y=[1, 3, 2])\nplt.title(str(round(t.ppf(.95, 4), 3)))")

    def test_single_use_isolation_limits_and_benchmark(self):
        start = time.monotonic()
        cold = worker.run_render(self.plot, vector_output=True)
        cold_ms = (time.monotonic() - start) * 1000
        self.assertTrue(cold["ok"], cold.get("error"))
        with patch.dict(os.environ, TEST_RENDER_SECRET="never-forward"), \
                patch.object(worker.subprocess, "Popen", wraps=subprocess.Popen) as launch:
            pool = worker.RenderPool(2)
            self.addCleanup(pool.close)
            first, second = wait_idle(pool, 2)
            start = time.monotonic()
            warm = worker.run_render(self.plot, pool=pool, vector_output=True)
            warm_ms = (time.monotonic() - start) * 1000
            print(f"Plot PNG + SVG cold {cold_ms:.1f} ms, preloaded {warm_ms:.1f} ms")
            self.assertTrue(warm["ok"], warm.get("error"))
            self.assertEqual(cold["image_base64"], warm["image_base64"])
            self.assertIsNotNone(first.proc.returncode)
            self.assertFalse(Path(first.home.name).exists())
            self.assertEqual(pool.idle[0], second)
            self.assertIsNone(second.proc.poll())
            # A spinning job cannot retain its slot or affect another job.
            timed = worker.run_render("while True: pass", timeout_s=0.15, pool=pool)
            self.assertIn("timed out", timed["error"])
            self.assertIsNotNone(second.proc.returncode)
            recovered = worker.run_render(self.plot, pool=pool, vector_output=True)
            self.assertTrue(recovered["ok"], recovered.get("error"))
            self.assertEqual(warm["image_base64"], recovered["image_base64"])
            wait_idle(pool, 2)
            for call in launch.call_args_list:
                self.assertNotIn("TEST_RENDER_SECRET", call.kwargs["env"])
                self.assertNotIn("PLOT_WORKER_TOKEN", call.kwargs["env"])
                self.assertTrue(call.kwargs["close_fds"])
                self.assertTrue(call.kwargs["start_new_session"])
                for key in ("HOME", "TMPDIR", "MPLCONFIGDIR"):
                    self.assertEqual(call.kwargs["env"][key], call.kwargs["cwd"])
                self.assertIn("-I", call.args[0])
            pool.close()
            self.assertFalse(pool.idle)
