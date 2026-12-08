import base64
import functools
import hashlib
import importlib.util
import json
import multiprocessing
import os
import pickle
import resource
import sys
import tempfile
import time
import unittest
from multiprocessing.reduction import ForkingPickler
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import render_worker as worker
import result_protocol as protocol


# Generic CI hosts also run the stdlib protocol suite. The image build
# exercises the renderer with its packaged dependencies and network disabled.
requires_matplotlib = unittest.skipUnless(importlib.util.find_spec("matplotlib"), "requires plot-worker runtime")


def fixture_child(action, code, writer, vector_output):
    with writer:
        fd = writer.fileno()
        if action == "bytes":
            os.write(fd, bytes.fromhex(code))
        elif action == "crash":
            os._exit(23)
        elif action == "empty":
            return
        elif action == "boundary":
            worker._apply_resource_limits()
            assert multiprocessing.get_start_method() == "spawn"
            assert "TEST_RENDER_SECRET" not in os.environ
            assert resource.getrlimit(resource.RLIMIT_CPU)[0] == worker.CPU_LIMIT_S
            protocol.write_frame(fd, {"ok": False, "error": "boundary checked"})
        else:
            Path(code).write_text(str(os.getpid()))
            if action == "stalled-body":
                os.write(fd, protocol.HEADER.pack(protocol.MAGIC, 20, 0, 0) + b"{")
            elif action == "stalled-exit":
                protocol.write_frame(fd, {"ok": False, "error": "partial lifecycle"})
                writer.close()
            time.sleep(60)


def header(meta, png=0, svg=0):
    return protocol.HEADER.pack(protocol.MAGIC, meta, png, svg)


def frame(meta, png=b"", svg=b""):
    return header(len(meta), len(png), len(svg)) + meta + png + svg


def simulate(action, code="fixture", **kwargs):
    with patch.object(worker, "_child_render", functools.partial(fixture_child, action)):
        return worker.run_render(code, **kwargs)


class RenderTests(unittest.TestCase):
    plot = ("import matplotlib.pyplot as plt\nfig, ax = plt.subplots()\n"
            "ax.plot([0, 1], [2, 1])\nax.set_title('Protocol')\n"
            "fig._tuyan_validation = {'checks': [1.25, True]}")

    @requires_matplotlib
    def test_png_only(self):
        result = worker.run_render(self.plot)
        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(set(result), {"ok", "image_base64"})
        self.assertTrue(base64.b64decode(result["image_base64"], validate=True).startswith(protocol.PNG_SIGNATURE))

    @requires_matplotlib
    def test_png_and_editable_svg(self):
        result = worker.run_render(self.plot, vector_output=True)
        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(set(result), {"ok", "image_base64", "svg_base64", "render_validation"})
        png = base64.b64decode(result["image_base64"], validate=True)
        svg = base64.b64decode(result["svg_base64"], validate=True)
        self.assertTrue(png.startswith(protocol.PNG_SIGNATURE))
        self.assertIn("Protocol", ElementTree.fromstring(svg).itertext())
        self.assertEqual(result["render_validation"], {
            "vector": True, "editableText": True, "sameScene": True, "figureCount": 1,
            "codeHash": hashlib.sha256(self.plot.encode()).hexdigest(),
            "pngHash": hashlib.sha256(png).hexdigest(), "svgHash": hashlib.sha256(svg).hexdigest(),
            "numeric": {"checks": [1.25, True]},
        })

    @requires_matplotlib
    def test_render_errors(self):
        self.assertEqual(worker.run_render("pass"), {"ok": False, "error": "code produced no matplotlib figure"})
        self.assertEqual(worker.run_render("raise ValueError('bad input')"), {"ok": False, "error": "ValueError: bad input"})

    def test_spawn_has_scrubbed_env_and_cpu_limit(self):
        with patch.dict(os.environ, TEST_RENDER_SECRET="fixture"):
            self.assertEqual(simulate("boundary"), {"ok": False, "error": "boundary checked"})
            self.assertEqual(os.environ["TEST_RENDER_SECRET"], "fixture")

    def assertRejected(self, data, vector_output=False):
        self.assertEqual(simulate("bytes", data.hex(), vector_output=vector_output),
                         {"ok": False, "error": "invalid render result"})

    def test_pickle_never_enters_an_object_decoder(self):
        # Use inert serialized data and instrument the parent-side decoders.
        data = pickle.dumps({"ok": False, "error": "unexpected decoded result"})
        with patch.object(ForkingPickler, "loads") as mp_decoder, patch.object(pickle, "loads") as decoder:
            self.assertRejected(data)
            self.assertRejected(frame(data))
            decoder.assert_not_called()
            mp_decoder.assert_not_called()

    def test_header_and_format_limits_rejected_before_body(self):
        for sizes in [(0, 0, 0), (protocol.MAX_METADATA + 1, 0, 0),
                      (20, protocol.MAX_PNG + 1, 0), (20, 1, protocol.MAX_SVG + 1),
                      (20, protocol.MAX_PNG, protocol.MAX_SVG)]:
            with self.subTest(sizes=sizes):
                self.assertRejected(header(*sizes))

    def test_truncation_and_trailing_data(self):
        error = frame(b'{"ok":false,"error":"fixture"}')
        png = frame(b'{"ok":true}', protocol.PNG_SIGNATURE)
        for data in [error[:3], error[:-1], png[:-1], error + b'!', error + error]:
            with self.subTest(length=len(data)):
                self.assertRejected(data)

    def test_schema_and_request_formats(self):
        for meta in [b'{}', b'[]', b'{"ok":0}', b'{"ok":false,"error":1}', b'\xff',
                     b'{"ok":false,"ok":true}', b'{"ok":false,"error":"x","extra":0}']:
            with self.subTest(meta=meta):
                self.assertRejected(frame(meta))
        self.assertRejected(frame(b'{"ok":true}', protocol.PNG_SIGNATURE), vector_output=True)
        svg = b"<svg />"
        vector = {"vector": True, "sameScene": True, "editableText": True, "figureCount": 1,
                  "codeHash": "0"*64, "numeric": {}, "svgHash": hashlib.sha256(svg).hexdigest(),
                  "pngHash": hashlib.sha256(protocol.PNG_SIGNATURE).hexdigest()}
        for changes in [{"figureCount": True}, {"numeric": []}, {"codeHash": 123}, {"svgHash": "0"*64},
                        {"numeric": {"x": float("inf")}}, {"numeric": {"x": "\ud800"}}]:
            with self.subTest(changes=changes):
                meta = json.dumps({"ok": True, "render_validation": {**vector, **changes}}).encode()
                self.assertRejected(frame(meta, protocol.PNG_SIGNATURE, b"<svg />"), vector_output=True)

    def test_abnormal_and_empty_exit(self):
        self.assertEqual(simulate("crash"), {"ok": False, "error": "render process exited abnormally (exitcode=23)"})
        self.assertEqual(simulate("empty"), {"ok": False, "error": "render produced no result"})

    def test_stalled_child_is_killed_and_reaped(self):
        with tempfile.TemporaryDirectory() as td:
            for action in ("silent", "stalled-body", "stalled-exit"):
                with self.subTest(action=action):
                    path = Path(td) / action
                    self.assertEqual(simulate(action, str(path), timeout_s=1),
                                     {"ok": False, "error": "render timed out after 1s"})
                    with self.assertRaises(ChildProcessError):
                        os.waitpid(int(path.read_text()), os.WNOHANG)


if __name__ == "__main__":
    unittest.main()
