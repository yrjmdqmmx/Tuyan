import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import render_worker as worker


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
            first, second = pool.idle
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
            self.assertEqual(len(pool.idle), 2)
            for call in launch.call_args_list:
                self.assertNotIn("TEST_RENDER_SECRET", call.kwargs["env"])
                self.assertNotIn("PLOT_WORKER_TOKEN", call.kwargs["env"])
                self.assertTrue(call.kwargs["close_fds"])
                self.assertIn("-I", call.args[0])
            pool.close()
            self.assertFalse(pool.idle)
