"""Single-use, secret-free sandbox child. Emit measured primitives only."""
import ast
import builtins
import contextlib
import base64
import io
import json
import resource
import sys

resource.setrlimit(resource.RLIMIT_CPU, (12, 14))
resource.setrlimit(resource.RLIMIT_FSIZE, (8 << 20, 8 << 20))
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.collections import LineCollection, PathCollection
from matplotlib.figure import Figure
from matplotlib.container import ErrorbarContainer
from matplotlib.colors import to_rgba
from matplotlib.patches import Rectangle

payload = json.load(sys.stdin)
tree = ast.parse(payload["source"])
for node in ast.walk(tree):
    if isinstance(node, ast.Import):
        if any(a.name not in ("numpy", "matplotlib.pyplot") for a in node.names):
            raise ValueError("import")
    if isinstance(node, ast.ImportFrom):
        if node.module != "matplotlib" or any(a.name != "pyplot" for a in node.names):
            raise ValueError("import")
    if isinstance(node, ast.Name) and node.id.startswith("__"):
        raise ValueError("name")
    if isinstance(node, ast.Attribute):
        if node.attr == "_tuyan_validation" and isinstance(node.ctx, ast.Store):
            continue
        if node.attr.startswith("_") or not isinstance(node.ctx, ast.Load) or node.attr in {
            "os", "sys", "builtins", "io", "load", "save", "savefig", "ctypes",
            "tofile", "fromfile", "memmap", "ctypeslib", "lib", "imread", "imsave",
            "rcParams", "use", "backend_bases", "subprocess", "importlib", "print_png"
        }:
            raise ValueError("attribute")
allowed = "abs all any bool bytearray bytes dict enumerate float format frozenset int isinstance KeyError len list map max min range repr reversed round set sorted str sum tuple TypeError ValueError zip __import__"
safe_builtins = {k: getattr(builtins, k) for k in allowed.split()}
safe_builtins["hasattr"] = lambda obj, name: isinstance(name, str) and not name.startswith("_") and hasattr(obj, name)
scope = {"__builtins__": safe_builtins}
with contextlib.redirect_stdout(io.StringIO()):
    exec(compile(tree, "<draw>", "exec"), scope)
    fig = scope["draw"](payload["data"])
if not isinstance(fig, Figure) or len(fig.axes) != 1:
    raise ValueError("figure")
ax = fig.axes[0]
if not ax.get_visible() or not ax.axison or fig.bbox.width * fig.bbox.height > 8000000:
    raise ValueError("axes")
fig.canvas.draw()
renderer = fig.canvas.get_renderer()
inverse = ax.transData.inverted()


def visible(obj):
    return obj.get_visible() and obj.get_alpha() != 0


def text(obj):
    bounds = obj.get_window_extent(renderer)
    if not visible(obj) or to_rgba(obj.get_color())[3] == 0 or bounds.width < 1 or bounds.height < 1 or not fig.bbox.overlaps(bounds):
        return ""
    return obj.get_text()


def coords(artist, vertices):
    return inverse.transform(artist.get_transform().transform(vertices)).tolist()


def ticks(axis):
    return [[tick.get_loc(), text(tick.label1) or text(tick.label2)] for tick in axis.get_major_ticks()]


marks = {"bars": [], "lines": [], "points": [], "segments": [], "texts": [],
         "x": ticks(ax.xaxis), "y": ticks(ax.yaxis),
         "xlabel": text(ax.xaxis.label), "ylabel": text(ax.yaxis.label),
         "xlim": list(ax.get_xlim()), "ylim": list(ax.get_ylim()),
         "scale": [ax.get_xscale(), ax.get_yscale()]}
for bar in ax.patches:
    if isinstance(bar, Rectangle) and visible(bar) and bar.get_facecolor()[3] > 0:
        marks["bars"].append(coords(bar, [[0.5, 0], [0.5, 1]]))
caps = {line for c in ax.containers if isinstance(c, ErrorbarContainer) for line in c.lines[1]}
for line in ax.lines:
    if line not in caps and visible(line) and (line.get_marker() != "None" or line.get_linestyle() != "None"):
        marks["lines"].append(coords(line, line.get_xydata()))
for artist in ax.collections:
    if not visible(artist) or not any(np.any(c[:, 3] > 0) for c in (artist.get_facecolors(), artist.get_edgecolors())):
        continue
    if isinstance(artist, PathCollection):
        points = artist.get_offset_transform().transform(artist.get_offsets())
        marks["points"].extend(inverse.transform(points).tolist())
    elif isinstance(artist, LineCollection):
        marks["segments"].extend(coords(artist, s) for s in artist.get_segments())
for obj in ax.texts:
    rect = obj.get_window_extent(renderer)
    center = inverse.transform([rect.x0 + rect.width/2, rect.y0 + rect.height/2])
    marks["texts"].append([text(obj), *center.tolist()])
out = io.BytesIO()
fig.canvas.print_png(out)
print(json.dumps({"marks": marks, "png": base64.b64encode(out.getvalue()).decode()}, allow_nan=False, default=float))
