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

    def test_publication_font_mapping_and_bounds(self):
        available = {"Liberation Sans", "Liberation Serif", "Noto Sans", "Noto Sans CJK SC", "DejaVu Sans"}
        for name, expected in (("Arial", "Liberation Sans"), ("Helvetica", "Liberation Sans"),
                               ("Times New Roman", "Liberation Serif"), ("Noto Sans", "Noto Sans")):
            self.assertEqual(worker._font_stack(name, available), [expected, "Noto Sans CJK SC", "DejaVu Sans"])
        self.assertEqual(worker._font_stack("Arial", {"DejaVu Sans"}), ["DejaVu Sans"])
        self.assertEqual(worker._font_stack("Times New Roman", {"Times New Roman", "DejaVu Sans"}),
                         ["Times New Roman", "DejaVu Sans"])
        for key, invalid in (("font_family", ["../file.otf", "sans:style=italic", [], None]),
                             ("min_font_pt", [3.9, 36.1, True, "7", float("nan")]),
                             ("min_line_width_pt", [0, 10.01, True, float("inf")]), ("dpi", [1201])):
            for value in invalid:
                with self.subTest(key=key, value=value):
                    self.assertEqual(worker.run_render("pass", **{key: value}),
                                     {"ok": False, "error": "invalid render options"})

    @requires_matplotlib
    def test_publication_style_applies_before_code_and_survives_an_undersized_mark(self):
        code = self.plot + """
fig._tuyan_validation = {k: plt.rcParams[k] for k in ["font.family", "font.size", "axes.linewidth", "lines.linewidth"]}
ax.plot([0, 1], [1, 2], linewidth=0.05)
ax.text(0.5, 1.5, '中文 Label', fontsize=2)
"""
        result = worker.run_render(code, vector_output=True, font_family="DejaVu Sans", min_font_pt=7,
                                   min_line_width_pt=2, width_mm=85, dpi=300)
        self.assertTrue(result["ok"], result.get("error"))
        png = base64.b64decode(result["image_base64"])
        self.assertEqual(int.from_bytes(png[16:20], "big"), 1004)
        actual = result["render_validation"]["numeric"]
        self.assertEqual(actual["font.family"][0], "DejaVu Sans")
        self.assertEqual((actual["font.size"], actual["axes.linewidth"], actual["lines.linewidth"]), (7, 2, 2))
        tree = ElementTree.fromstring(base64.b64decode(result["svg_base64"]))
        label = next(e for e in tree.iter() if e.text == "中文 Label")
        self.assertIn("7px", label.attrib["style"])
        self.assertNotIn("stroke-width: 0.05;", ElementTree.tostring(tree, encoding="unicode"))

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


@requires_matplotlib
class PublicationProtocolTests(unittest.TestCase):
    def test_documents_pixels_and_semantic_layers_from_one_scene(self):
        import struct
        code = ("import matplotlib.pyplot as plt\n"
                "from scipy.stats import t\nimport seaborn as sns\nimport statsmodels.api as sm\n"
                "assert sm.OLS is not None and t.ppf(.95, 4)>2\n"
                "fig,ax=plt.subplots()\nsns.lineplot(x=[0,1],y=[2,3],ax=ax,label='Samples')\nax.legend()\nax.set_title('Study')")
        result = worker.run_render(code, export_formats=["png","svg","pdf","eps"], dpi=300,
                                   width_mm=25.4, height_mm=12.7, transparent=True)
        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(struct.unpack(">II", base64.b64decode(result["image_base64"])[16:24]), (300,150))
        self.assertTrue(base64.b64decode(result["pdf_base64"]).startswith(b"%PDF-"))
        self.assertTrue(base64.b64decode(result["eps_base64"]).startswith(b"%!PS-Adobe-3.0 EPSF-3.0"))
        root = ElementTree.fromstring(base64.b64decode(result["svg_base64"]))
        self.assertIsNone(root.get("data-tuyan-layer"))
        marked = [element for element in root.iter() if element.get("data-tuyan-layer")]
        self.assertTrue(all(element in list(root) and element.tag.endswith("}g") for element in marked))
        legends = [element for element in marked if element.get("id", "").startswith("legend_")]
        self.assertEqual([element.get("data-tuyan-layer") for element in legends], ["annotations"])
        roles = {element.get("data-tuyan-layer") for element in marked}
        self.assertNotIn("legend", roles)
        self.assertTrue({"panel","axes","data","annotations"}.issubset(roles))

    def test_plotting_import_views_and_option_bounds(self):
        guarded = worker._build_guarded_import()
        self.assertFalse(hasattr(guarded("seaborn"), "load_dataset"))
        with self.assertRaises(ImportError):
            guarded("scipy.io")
        self.assertFalse(worker.run_render("pass", export_formats=["bad"])["ok"])
        self.assertFalse(worker.run_render("pass", width_mm=-1)["ok"])
