"""
render_worker.py — sandboxed matplotlib renderer.

This module executes ONE plot job. The untrusted (LLM-generated) code is run
inside a freshly-SPAWNED CHILD PROCESS (see run_render below), never in the
FastAPI worker process.

SECURITY MODEL — read this carefully. The REAL security boundary is NOT the
Python "restricted builtins" trick. CPython cannot safely run hostile code
in-process: a determined attacker WILL escape the builtins whitelist (e.g. via
().__class__.__base__.__subclasses__() or fn.__globals__["__builtins__"]
["__import__"]) and reach the genuine os/subprocess. We assume that escape
happens. The boundary that actually contains the damage is, in order:

  1. SCRUBBED, SECRET-FREE CHILD ENVIRONMENT. The child is spawned with an
     explicit minimal env (PATH, MPLBACKEND=Agg, HOME, MPLCONFIGDIR, LANG)
     and NOTHING else. PLOT_WORKER_TOKEN and every other inherited secret are
     stripped before the child exists. So even a FULL Python escape that
     reaches os.environ finds no secret to exfiltrate — os.environ is empty of
     anything sensitive. This is layer #1 of the boundary and lives in this
     file (run_render) + app.py (which deletes the token from os.environ at
     startup and keeps it only in a private module variable for auth).
  2. CONTAINER NETWORK-EGRESS DENY. The Compose internal bridge and project-scoped
     DOCKER-USER firewall deny worker-initiated connections. Even if escaped code
     reaches a real socket, it cannot reach the internet or internal services,
     so it cannot phone home with whatever it scraped. See README.
  3. READ-ONLY ROOT FILESYSTEM + NON-ROOT UID + DROPPED CAPABILITIES, set at
     deploy time (see README). Escaped code cannot tamper with the image,
     write outside tmpfs, or escalate.
  4. RESOURCE LIMITS (POSIX RLIMIT_CPU / RLIMIT_FSIZE / RLIMIT_NPROC where
     available) cap CPU / file-write / fork blast radius; the container cgroup
     memory limit bounds RSS (RLIMIT_AS is intentionally NOT used — it breaks
     numpy/OpenBLAS, which reserve huge virtual space). The PARENT additionally
     enforces a hard WALL-CLOCK timeout and kills the child if it hangs
     (CPU-limit only fires on CPU time, not on sleep()/blocking I/O).

DEFENSE-IN-DEPTH ONLY (NOT the boundary): the child also forces matplotlib Agg,
runs user code under a restricted __builtins__ whitelist, and uses a guarded
__import__ that allows only a plotting allowlist and denies os/subprocess/etc.
by name. These RAISE THE COST of a casual escape and stop accidental imports,
but they are explicitly NOT relied on to contain a hostile attacker — layers
1–4 are. Do not re-document these as the boundary.

HTTP jobs use isolated single-use subprocesses. Direct calls use spawn so the child gets a clean interpreter with none of
the parent's open sockets / DB handles / file descriptors.

Residual risk and the full deploy checklist are documented in README.md.
"""

from __future__ import annotations

import io
import collections
import json
import logging
import selectors
import shutil
import signal
import subprocess
import sys
import tempfile
import math
import multiprocessing as mp
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Dict, Literal, get_args

from result_protocol import MAX_ERROR, read_result, write_frame

# Wall-clock timeout the PARENT enforces by killing the child (seconds).
WALL_CLOCK_TIMEOUT_S = 20
# Only the background thread gets this longer deadline, per idle child.
PRELOAD_TIMEOUT_S = 30
# CPU seconds the CHILD is allowed (RLIMIT_CPU). Lower than wall clock so CPU
# spins die first; wall clock is the backstop for sleep()/blocking.
CPU_LIMIT_S = 10
# NOTE: we deliberately do NOT cap RLIMIT_AS. numpy/OpenBLAS reserve a very large
# *virtual* address space (independent of resident RSS), so an RLIMIT_AS cap makes
# the BLAS allocator fail at import ("OpenBLAS: Memory allocation still failed
# after 10 retries"), crashing the render child. The real memory bound is the
# container cgroup memory limit (set at deploy); RLIMIT_CPU + the parent's
# wall-clock kill bound CPU and time, and the child env pins BLAS to one thread.
# Max bytes the child may write to any single file (RLIMIT_FSIZE). We do not
# need disk at all, but matplotlib font caches etc. may touch tmp; keep a
# small allowance rather than 0 so legitimate cache writes do not crash.
FSIZE_LIMIT_BYTES = 16 * 1024 * 1024
# Output DPI for the rendered PNG.
RENDER_DPI = 200
# Keep the HTTP and direct-call allowlists identical. Font files and fontconfig
# expressions are never accepted from a request.
FontFamily = Literal["Arial", "Helvetica", "Times New Roman", "Liberation Sans",
                     "Liberation Serif", "Noto Sans", "DejaVu Sans", "Noto Sans CJK SC"]
FONT_ALIASES = {"Arial": "Liberation Sans", "Helvetica": "Liberation Sans",
                "Times New Roman": "Liberation Serif"}


def _font_stack(family, installed):
    preferred = FONT_ALIASES.get(family, family)
    if preferred not in installed:
        preferred = family  # Local installations may have the face but not its metric-compatible alias.
    # Some distributions expose only the JP face from the Noto CJK collection.
    candidates = [preferred, "Noto Sans CJK SC", "Noto Sans CJK JP", "DejaVu Sans"]
    return [name for name in dict.fromkeys(candidates) if name and name in installed]


# ---------------------------------------------------------------------------
# SECRET-FREE CHILD ENVIRONMENT (boundary layer #1).
#
# The untrusted child is spawned with ONLY these environment variables and
# nothing inherited from the parent. This is the difference between a Python
# escape stealing PLOT_WORKER_TOKEN (and any other secret in the parent's env)
# vs. finding an empty cupboard. Keep this list minimal: only what matplotlib
# + the interpreter genuinely need to render a PNG headlessly.
#
#   PATH         — so the interpreter / fontconfig can find binaries.
#   MPLBACKEND   — force the headless Agg backend (no display / GUI loop).
#   HOME         — matplotlib/fontconfig look here for caches; point at tmp.
#   MPLCONFIGDIR — explicit writable matplotlib cache dir (tmpfs at deploy).
#   LANG/LC_ALL  — deterministic text rendering; avoids locale warnings.
#
# Deliberately ABSENT: PLOT_WORKER_TOKEN and every other inherited variable.
# PATH is resolved from the live env at spawn time (so the container's real
# PATH is used) but falls back to a safe default.
# ---------------------------------------------------------------------------
_MPL_CACHE = Path(__file__).resolve().with_name("mpl-cache")


def _build_child_env(home: str) -> Dict[str, str]:
    """Construct the explicit, secret-free environment for the child process.

    Built fresh from a tiny allowlist — it never copies the parent's env, so
    no secret can ride along by accident. PATH is taken from the current
    process if present (to respect the container image) but defaults safely.
    """
    # The image seed is immutable. Never populate it from a previous job or
    # copy a matplotlibrc, lock file or other configuration from a writable tmpfs.
    for index in _MPL_CACHE.glob("fontlist-*.json"):
        shutil.copyfile(index, Path(home) / index.name)
    return {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "MPLBACKEND": "Agg",
        "HOME": home,
        "TMPDIR": home,
        "MPLCONFIGDIR": home,
        "LANG": "C.UTF-8",
        "LC_ALL": "C.UTF-8",
        # Pin BLAS/OpenMP to a single thread. Without this, OpenBLAS (pulled in by
        # numpy, which matplotlib imports) sizes a per-thread memory arena to the
        # host CPU count and fails to allocate ("Memory allocation still failed
        # after 10 retries"), crashing the render child. One thread is plenty for
        # rendering a plot and keeps the footprint small.
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
        "NUMEXPR_NUM_THREADS": "1",
        "VECLIB_MAXIMUM_THREADS": "1",
        "OPENBLAS_MAIN_FREE": "1",
    }


# multiprocessing 'spawn' snapshots os.environ at proc.start() time and there
# is no per-Process env kwarg. To hand the child a scrubbed env WITHOUT a race
# against concurrent /render calls (the FastAPI endpoint runs in a threadpool),
# we briefly swap os.environ for the minimal env under this lock, start the
# child, then restore. The lock serialises ONLY the few microseconds of
# start(); rendering itself stays fully concurrent across children.
#
# This is belt-and-suspenders: app.py ALSO deletes PLOT_WORKER_TOKEN from
# os.environ at import, so the token is not present to leak even if this swap
# were somehow bypassed. The swap additionally strips any OTHER secret the
# platform may have injected (DB URLs, cloud creds, etc.).
_SPAWN_ENV_LOCK = threading.Lock()

# ---------------------------------------------------------------------------
# Import allowlist. Anything not matching is rejected by the guard __import__.
# We match on the TOP-LEVEL package name plus an explicit deny list so a
# sneaky "import matplotlib.cbook; matplotlib.cbook.os" style trick still
# cannot reach os via a fresh import.
# ---------------------------------------------------------------------------
_ALLOWED_TOP_LEVEL = {
    "seaborn", "scipy", "statsmodels",
    "matplotlib",
    "mpl_toolkits",   # matplotlib 3d / axes_grid helpers
    "numpy",
    "pandas",
    "math",
    "cmath",
    "json",
    "datetime",
    "random",
    "statistics",
    "itertools",
    "functools",
    "collections",
    "decimal",
    "fractions",
    "re",
    "string",
    "textwrap",
    "warnings",       # pandas/matplotlib emit warnings on import
}

# Hard deny list — these must NEVER be importable even if some allowed package
# tries to pull them transitively at import time we cannot stop that, but we
# can stop the USER code from naming them directly.
_DENIED_MODULES = {
    "os",
    "sys",
    "socket",
    "subprocess",
    "shutil",
    "pathlib",
    "ctypes",
    "cffi",
    "importlib",
    "imp",
    "pickle",
    "marshal",
    "shelve",
    "multiprocessing",
    "threading",
    "asyncio",
    "signal",
    "resource",
    "pty",
    "fcntl",
    "mmap",
    "tempfile",
    "glob",
    "io",            # block raw file IO via io.open
    "builtins",
    "__builtin__",
    "gc",
    "inspect",
    "code",
    "codeop",
    "runpy",
    "pdb",
    "bdb",
    "trace",
    "http",
    "urllib",
    "urllib2",
    "ftplib",
    "smtplib",
    "telnetlib",
    "requests",
    "httpx",
    "aiohttp",
    "ssl",
    "select",
    "selectors",
    "platform",
    "getpass",
    "pwd",
    "grp",
    "webbrowser",
    "sqlite3",
    "dbm",
}


# Public statistical functions available to generated plots. Resolve lazily:
# an ordinary matplotlib plot does not import the optional statistical stack.
_STATISTICAL_API = {
    "seaborn": "axes_style barplot boxplot boxenplot catplot color_palette countplot despine displot ecdfplot heatmap histplot jointplot kdeplot lineplot lmplot pairplot pointplot regplot relplot scatterplot set_context set_palette set_style set_theme stripplot swarmplot violinplot",
    "scipy": "stats cluster interpolate signal",
    "scipy.stats": "norm t f chi2 uniform binom poisson beta gamma lognorm expon rankdata sem zscore gaussian_kde describe bootstrap pearsonr spearmanr kendalltau linregress ttest_ind ttest_rel ttest_1samp mannwhitneyu wilcoxon kruskal f_oneway shapiro chi2_contingency fisher_exact probplot",
    "scipy.cluster": "hierarchy vq",
    "scipy.cluster.hierarchy": "linkage dendrogram fcluster leaves_list",
    "scipy.cluster.vq": "kmeans kmeans2 vq whiten",
    "scipy.interpolate": "interp1d griddata CubicSpline PchipInterpolator make_interp_spline",
    "scipy.signal": "find_peaks savgol_filter correlate",
    "statsmodels": "api formula stats",
    "statsmodels.api": "OLS WLS GLS GLM Logit add_constant",
    "statsmodels.formula": "api",
    "statsmodels.formula.api": "ols wls gls glm logit",
    "statsmodels.stats": "api multicomp anova",
    "statsmodels.stats.api": "anova_lm multipletests pairwise_tukeyhsd DescrStatsW",
    "statsmodels.stats.multicomp": "pairwise_tukeyhsd MultiComparison",
    "statsmodels.stats.anova": "anova_lm AnovaRM",
}


def _build_guarded_import():
    """Return a restricted __import__ used inside the child's exec globals.

    DEFENSE-IN-DEPTH, NOT A BOUNDARY. This stops accidental and casual imports
    of os/subprocess/socket etc. A determined attacker can still reach the real
    __import__ via attribute walking; that is fine, because the secret-free env
    (layer #1), the no-egress NetworkPolicy (layer #2), the read-only/non-root
    container (layer #3) and the resource limits (layer #4) are what actually
    contain the damage. See the module docstring and README.
    """
    real_import = __import__  # the genuine builtin, captured in the child

    from importlib import import_module
    from types import ModuleType

    views = {}

    def view(name):
        if name not in views:
            module = ModuleType(name)
            allowed = _STATISTICAL_API[name].split()

            def attribute(key):
                if key not in allowed:
                    raise AttributeError(f"unsupported statistical attribute '{key}'")
                child = name + "." + key
                return view(child) if child in _STATISTICAL_API else getattr(import_module(name), key)

            module.__getattr__ = attribute
            views[name] = module
        return views[name]

    def guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
        top = name.split(".", 1)[0]
        if top in ("seaborn", "scipy", "statsmodels"):
            if level or name not in _STATISTICAL_API or any(key not in _STATISTICAL_API[name].split() for key in (fromlist or ())):
                raise ImportError(f"unsupported statistical import from '{name}'")
            return view(name if fromlist else top)
        if top in _DENIED_MODULES or name in _DENIED_MODULES:
            raise ImportError(f"import of '{name}' is not permitted in the sandbox")
        if top not in _ALLOWED_TOP_LEVEL:
            raise ImportError(
                f"import of '{name}' is not permitted in the sandbox "
                f"(allowed: {', '.join(sorted(_ALLOWED_TOP_LEVEL))})"
            )
        # Block "from matplotlib import os"-style fromlist smuggling.
        if fromlist:
            for f in fromlist:
                if f in _DENIED_MODULES:
                    raise ImportError(
                        f"import of '{name}.{f}' is not permitted in the sandbox"
                    )
        return real_import(name, globals, locals, fromlist, level)

    return guarded_import


def _build_safe_builtins():
    """A whitelist of harmless builtins; dangerous ones are simply absent.

    DEFENSE-IN-DEPTH, NOT A BOUNDARY. Removing open/eval/exec/etc. raises the
    cost of an escape and stops accidental misuse, but it does NOT make the
    in-process sandbox safe against hostile code — see the module docstring.
    The actual boundary is the scrubbed secret-free env + no egress + read-only
    non-root container + resource limits.
    """
    import builtins as _b

    # Only expose names that cannot be trivially used to escape. Notably
    # ABSENT: open, eval, exec, compile, input, __import__ (we inject a
    # guarded one separately), globals, locals, vars, dir, getattr/setattr
    # are allowed for normal plotting ergonomics but file/exec primitives are
    # not. memoryview/breakpoint/help/exit/quit are omitted.
    allowed_names = [
        "abs", "all", "any", "ascii", "bin", "bool", "bytearray", "bytes",
        "callable", "chr", "complex", "dict", "divmod", "enumerate", "filter",
        "float", "format", "frozenset", "getattr", "hasattr", "hash", "hex",
        "id", "int", "isinstance", "issubclass", "iter", "len", "list", "map",
        "max", "min", "next", "object", "oct", "ord", "pow", "print", "range",
        "repr", "reversed", "round", "set", "setattr", "slice", "sorted",
        "str", "sum", "tuple", "type", "zip", "True", "False", "None",
        # Exceptions so user code can try/except sensibly.
        "Exception", "ValueError", "TypeError", "KeyError", "IndexError",
        "RuntimeError", "ZeroDivisionError", "ArithmeticError",
        "AttributeError", "StopIteration", "NotImplementedError",
        "OverflowError", "FloatingPointError",
    ]
    safe = {}
    for n in allowed_names:
        if hasattr(_b, n):
            safe[n] = getattr(_b, n)
    # Inject the guarded importer so `import numpy` works but `import os` fails.
    safe["__import__"] = _build_guarded_import()
    return safe


def _apply_cpu_limit(*, preloaded=False):
    try:
        import resource
    except ImportError:
        return
    # RLIMIT_CPU counts lifetime CPU time in whole seconds. A late setrlimit(10)
    # alone would still charge imports. Round up the absolute hard stop and use
    # the relative profiling timer for the fractional second on the warm path.
    limit = CPU_LIMIT_S + (math.ceil(time.process_time()) if preloaded else 0)
    resource.setrlimit(resource.RLIMIT_CPU, (limit, limit))
    if preloaded:
        signal.setitimer(signal.ITIMER_PROF, CPU_LIMIT_S)


def _apply_resource_limits(*, defer_cpu=False):
    """Apply POSIX resource limits inside the child. No-op on platforms
    (e.g. Windows) where the resource module is unavailable."""
    try:
        import resource  # noqa: F401  (intentionally imported here, in child)
    except Exception:
        return  # Not available (Windows / restricted) — rely on wall clock.

    def _set(which, soft, hard=None):
        if hard is None:
            hard = soft
        try:
            resource.setrlimit(which, (soft, hard))
        except (ValueError, OSError):
            pass  # Best effort; some limits may be unsettable in the sandbox.

    if not defer_cpu:
        _apply_cpu_limit()
    # RLIMIT_AS intentionally NOT set — see note by ADDRESS_SPACE_LIMIT_BYTES /
    # the removed constant: it breaks numpy/OpenBLAS. Memory is bounded by the
    # container cgroup limit instead.
    _set(resource.RLIMIT_FSIZE, FSIZE_LIMIT_BYTES)
    # No core dumps.
    _set(resource.RLIMIT_CORE, 0)
    # Prevent fork bombs / spawning helper processes where supported.
    if hasattr(resource, "RLIMIT_NPROC"):
        _set(resource.RLIMIT_NPROC, 64)


def _extract_code(code_text: str) -> str:
    """Strip a ```python ...``` fence if present (LLM output convention)."""
    match = re.search(r"```(?:python)?(.*?)```", code_text, re.DOTALL)
    return match.group(1).strip() if match else code_text.strip()


# Patterns scrubbed from error strings before they are returned to the caller,
# so a traceback message can never leak host filesystem layout or a secret that
# escaped code may have managed to embed in an exception. The error string is
# meant only to help the LLM critic loop fix bad *plotting* code, so collapsing
# paths/tokens loses nothing useful.
_ABS_PATH_RE = re.compile(r"(?:/[\w.\-]+){2,}/?")          # /usr/lib/python/...
_LONG_SECRET_RE = re.compile(r"\b[A-Za-z0-9_\-]{24,}\b")    # token-ish blobs
_MAX_ERROR_LEN = 300


def _sanitize_error(name: str, detail: str) -> str:
    """Build a caller-safe error string: '<ExcType>: <sanitized detail>'.

    Strips absolute paths (host layout) and long token-like blobs (secrets),
    truncates length. Never raises — sanitisation failure degrades to the bare
    exception type name.
    """
    try:
        msg = str(detail)
        msg = _ABS_PATH_RE.sub("<path>", msg)
        msg = _LONG_SECRET_RE.sub("<redacted>", msg)
        msg = msg.replace("\n", " ").replace("\r", " ").strip()
        if len(msg) > _MAX_ERROR_LEN:
            msg = msg[:_MAX_ERROR_LEN] + "…"
        return f"{name}: {msg}" if msg else name
    except Exception:
        return name


def _semantic_layers(tree):
    """Expose independent Matplotlib artists in paint order, keeping defs intact."""
    from xml.etree import ElementTree as ET

    # Only flatten Matplotlib's plain structural containers. A referenced group
    # or a group with its own transform, clipping, etc. must remain atomic.
    referenced = set()
    for element in tree.iter():
        for attr, value in element.attrib.items():
            if attr.split("}")[-1] == "href" and value.startswith("#"):
                referenced.add(value[1:])
            referenced.update(re.findall(r"url\(#([\w.-]+)\)", value))

    def artists(parent):
        panel = parent.get("id", "").startswith("axes_")
        for element in parent:
            tag = element.tag.split("}")[-1]
            identifier = element.get("id", "")
            if tag in ("defs", "style", "title", "desc"):
                yield element
                continue
            if (tag == "g" and re.fullmatch(r"(figure|axes)_\d+", identifier)
                    and len(element.attrib) == 1 and identifier not in referenced):
                yield from artists(element)
                continue
            if identifier.startswith(("legend_", "text_")):
                role = "annotations"
            elif identifier.startswith(("matplotlib.axis", "xtick_", "ytick_")):
                role = "axes"
            elif identifier.startswith(("figure_", "axes_")):
                role = "panel"
            elif identifier.startswith("patch_") and panel:
                role, panel = "panel", False
            elif identifier == "patch_1":
                role = "background"
            else:
                role = "data"
            if tag != "g":
                group = ET.Element("{http://www.w3.org/2000/svg}g")
                group.append(element)
                element = group
            element.set("data-tuyan-layer", role)
            yield element

    tree[:] = list(artists(tree))


def _render(code_text: str, vector_output: bool, options=None):
    options = options or {}

    # Force headless backend BEFORE pyplot is configured for display.
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.close("all")
    plt.rcdefaults()
    # The packaged Noto family keeps Chinese scientific labels readable.
    from matplotlib import font_manager
    local_fonts = Path(__file__).resolve().parents[1] / "paperbanana-api/assets/svg-review/fonts"
    for name in ("NotoSansCJKsc-Regular.otf", "NotoSans-Regular.ttf"):
        if (local_fonts / name).is_file():
            font_manager.fontManager.addfont(str(local_fonts / name))
    installed_families = {font.name for font in font_manager.fontManager.ttflist}
    plt.rcParams["font.family"] = _font_stack(options.get("font_family"), installed_families)
    if "min_font_pt" in options:
        plt.rcParams["font.size"] = options["min_font_pt"]
    if "min_line_width_pt" in options:
        plt.rcParams["axes.linewidth"] = plt.rcParams["lines.linewidth"] = options["min_line_width_pt"]
    plt.rcParams["axes.unicode_minus"] = False

    code_clean = _extract_code(code_text)

    exec_globals: Dict[str, Any] = {
        "__builtins__": _build_safe_builtins(),
        "__name__": "__plot__",
    }

    # compile/exec of the user code is performed by US here in the already
    # untrusted child. exec/eval/compile are absent from exec_globals, which
    # only makes a *casual* escape harder — it is NOT what keeps us safe.
    # Safety comes from this child having a secret-free env, no network
    # egress, a read-only/non-root container, and resource limits (see the
    # module docstring). We assume hostile code may fully escape this exec.
    compiled = compile(code_clean, "<plot-code>", "exec")
    exec(compiled, exec_globals)  # noqa: S102 — runs in the scrubbed child.

    if not plt.get_fignums():
        return {"ok": False, "error": "code produced no matplotlib figure"}, b"", b""

    buf = io.BytesIO()
    fig = plt.gcf()
    # The plotting program may set its own theme after importing pyplot.
    # Keep explicit larger marks and deliberately invisible lines intact.
    if "min_font_pt" in options:
        for label in fig.findobj(matplotlib.text.Text):
            if label.get_fontsize() < options["min_font_pt"]:
                label.set_fontsize(options["min_font_pt"])
    if "min_line_width_pt" in options:
        for line in fig.findobj(lambda item: isinstance(item, (matplotlib.lines.Line2D, matplotlib.spines.Spine))):
            if 0 < line.get_linewidth() < options["min_line_width_pt"]:
                line.set_linewidth(options["min_line_width_pt"])
    dpi = options.get("dpi", RENDER_DPI)
    width, height = options.get("width_mm"), options.get("height_mm")
    if width or height:
        w, h = fig.get_size_inches()
        fig.set_size_inches((width or height * w/h)/25.4, (height or width * h/w)/25.4)
    canvas_width, canvas_height = fig.get_size_inches()
    # Agg truncates fractional pixel widths. At 85 mm / 300 dpi that would
    # produce 1003 px (299.72 ppi), below the requested publication minimum.
    # Adjust the PNG renderer only. SVG/PDF retain the exact physical width.
    png_dpi = dpi
    if width and "dpi" in options:
        pixels = math.ceil(canvas_width * dpi - 1e-8)
        png_dpi = math.nextafter(pixels / canvas_width, math.inf)
    if options and (any(n <= 0 or n * png_dpi > 8192 + 1e-8 for n in (canvas_width, canvas_height))
                    or canvas_width * canvas_height * png_dpi**2 > 24_000_000 + 1e-6):
        raise ValueError("Requested physical canvas exceeds pixel limit")
    transparent = options.get("transparent", False)
    # Typed plots export both formats from this exact scene. Freeze layout
    # after Agg's measurement so a different backend cannot reflow labels.
    if vector_output:
        plt.rcParams["svg.fonttype"] = "none"
        plt.rcParams["svg.hashsalt"] = "tuyan-typed-figure-v2"
        # Colorbars otherwise auto-rasterize a dense QuadMesh in SVG.
        for artist in fig.findobj():
            if artist.get_rasterized():
                artist.set_rasterized(False)
        fig.canvas.draw()
        fig.set_layout_engine("none")
    target = getattr(fig, "_tuyan_target_pixels", None)
    if target is not None and not (width or height or "dpi" in options):
        if type(target) is not int or target not in (1024, 1536, 2048, 3072, 4096):
            raise ValueError("Unsupported Tuyan plot resolution")
        dpi = target / max(fig.get_size_inches())
        fig.savefig(buf, format="png", dpi=dpi, transparent=transparent)
    else:
        fig.savefig(buf, format="png", bbox_inches=None if options else "tight", dpi=png_dpi, transparent=transparent)
    metadata = {"ok": True}
    svg_bytes = b""
    if vector_output:
        import json
        import hashlib
        import xml.etree.ElementTree as ET
        svg_buf = io.BytesIO()
        fig.savefig(svg_buf, format="svg", transparent=transparent, metadata={"Date": None})
        svg_bytes = svg_buf.getvalue()
        tree = ET.fromstring(svg_bytes)
        # Strip Matplotlib's RDF metadata and DTD by reserializing the tree.
        for child in list(tree):
            if child.tag.split("}")[-1] == "metadata":
                tree.remove(child)
        _semantic_layers(tree)
        ET.register_namespace("", "http://www.w3.org/2000/svg")
        ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")
        svg_bytes = ET.tostring(tree, encoding="utf-8")
        if any(el.tag.split("}")[-1] in ("image", "foreignObject", "script") for el in tree.iter()):
            raise ValueError("Typed SVG contains raster or active content; vector export refused")
        if not any(el.tag.split("}")[-1] == "text" for el in tree.iter()):
            raise ValueError("Typed SVG must contain editable text")
        if len(svg_bytes) > FSIZE_LIMIT_BYTES:
            raise ValueError("Typed SVG exceeds output size limit")
        checks = getattr(fig, "_tuyan_validation", {})
        # A numpy scalar is fine; nonfinite results and unserialisable objects
        # are not silently converted into successful validation evidence.
        checks = json.loads(json.dumps(checks, allow_nan=False, default=lambda value: value.tolist()))
        metadata["render_validation"] = {
            "vector": True, "editableText": True, "sameScene": True,
            "figureCount": len(plt.get_fignums()), "numeric": checks,
            "codeHash": hashlib.sha256(code_clean.encode()).hexdigest(),
            "pngHash": hashlib.sha256(buf.getbuffer()).hexdigest(),
            "svgHash": hashlib.sha256(svg_bytes).hexdigest(),
        }
    documents = {}
    for fmt in options.get("export_formats", []):
        if fmt in ("pdf", "eps"):
            stream = io.BytesIO()
            fig.savefig(stream, format=fmt, dpi=dpi, transparent=transparent)
            documents[fmt] = stream.getvalue()
    plt.close("all")
    return metadata, buf.getvalue(), svg_bytes, documents


def _child_render(code_text, writer, vector_output, options=None):
    with writer:
        try:
            _apply_resource_limits()
            write_frame(writer.fileno(), *_render(code_text, vector_output, options))
        except BaseException as error:
            detail = _sanitize_error(type(error).__name__, error)[:MAX_ERROR]
            write_frame(writer.fileno(), {"ok": False, "error": detail})


def _warm_child():
    """Preload trusted libraries, accept exactly one JSON job, then exit."""
    _apply_resource_limits(defer_cpu=True)
    output = os.dup(1)
    with open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
    import matplotlib.pyplot  # noqa: F401
    import numpy, pandas, seaborn, scipy  # noqa: F401

    os.write(output, b"R")
    code, vector, options = json.load(sys.stdin)
    with os.fdopen(output, "wb", buffering=0) as writer:
        try:
            _apply_cpu_limit(preloaded=True)
            write_frame(writer.fileno(), *_render(code, vector, options))
        except BaseException as error:
            detail = _sanitize_error(type(error).__name__, error)[:MAX_ERROR]
            write_frame(writer.fileno(), {"ok": False, "error": detail})


class _OneShot:
    """The parent never imports plotting libraries or unpickles a worker reply."""
    def __init__(self):
        self.home = tempfile.TemporaryDirectory(prefix="plot-")
        try:
            env = _build_child_env(self.home.name)
            env["PATH"] = "/usr/local/bin:/usr/bin:/bin"
            self.proc = subprocess.Popen(
                [sys.executable, "-I", "-B", "-c",
                 "import sys; sys.path.insert(0, sys.argv[1]); from render_worker import _warm_child; _warm_child()",
                 os.path.dirname(os.path.abspath(__file__))],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                cwd=self.home.name, env=env, bufsize=0, close_fds=True, start_new_session=True)
        except BaseException:
            self.home.cleanup()
            raise
        self.ready = False
        self._killed = False

    def kill(self):
        if self._killed:
            return
        try:
            os.killpg(self.proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        except PermissionError:
            # macOS can return EPERM for a group containing only a zombie.
            if self.proc.poll() is None:
                raise
        self._killed = True

    def close(self):
        self.kill()
        self.proc.wait()
        self.proc.stdin.close()
        self.proc.stdout.close()
        self.home.cleanup()

    def wait_ready(self, deadline):
        if not self.ready:
            with selectors.DefaultSelector() as selector:
                selector.register(self.proc.stdout, selectors.EVENT_READ)
                if not selector.select(max(0, deadline - time.monotonic())):
                    raise TimeoutError
                if self.proc.stdout.read(1) != b"R":
                    raise RuntimeError("plot worker preload failed")
            self.ready = True

    def run(self, code, vector, options, deadline):
        self.wait_ready(deadline)
        data = memoryview(json.dumps([code, vector, options], allow_nan=False).encode())
        fd = self.proc.stdin.fileno()
        os.set_blocking(fd, False)
        with selectors.DefaultSelector() as selector:
            selector.register(fd, selectors.EVENT_WRITE)
            while data:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or not selector.select(remaining):
                    raise TimeoutError
                data = data[os.write(fd, data):]
        self.proc.stdin.close()
        result = read_result(self.proc.stdout.fileno(), deadline, vector,
                             set(options.get("export_formats", [])) & {"pdf", "eps"})
        if self.proc.wait(max(0, deadline - time.monotonic())) != 0:
            raise ValueError("abnormal exit")
        return result


class RenderPool:
    """Bound all children, including those starting up or being reaped."""
    def __init__(self, limit):
        self.limit = limit
        self._changed = threading.Condition()
        self.idle = collections.deque()
        self._live = set()
        self._reserved = 0
        self.closed = False
        self._thread = threading.Thread(target=self._refill, name="plot-refill", daemon=True)
        self._thread.start()

    def _spawn(self):
        # Reserve under the condition, but never hold it across spawn or I/O.
        child = _OneShot()
        with self._changed:
            self._live.add(child)
            if self.closed:  # Shutdown raced Popen.
                child.kill()
        return child

    def _retire(self, child):
        with self._changed:
            self._live.discard(child)
        try:
            if child is not None:
                child.close()
        finally:
            with self._changed:
                self._reserved -= 1
                self._changed.notify_all()

    def _refill(self):
        target = min(self.limit, 2)
        while True:
            with self._changed:
                self._changed.wait_for(lambda: self.closed or
                                       (len(self.idle) < target and self._reserved < self.limit))
                if self.closed:
                    return
                self._reserved += 1
            child = None
            try:
                child = self._spawn()
                child.wait_ready(time.monotonic() + PRELOAD_TIMEOUT_S)
                with self._changed:
                    if not self.closed:
                        self.idle.append(child)
                        self._changed.notify_all()
                        continue
            except Exception as error:
                if not self.closed:
                    logging.warning("Plot preload failed (%s), will retry", type(error).__name__)
            self._retire(child)
            with self._changed:
                if self._changed.wait_for(lambda: self.closed, timeout=1):
                    return

    def close(self):
        with self._changed:
            self.closed = True
            idle = list(self.idle)
            self.idle.clear()
            # Wake blocked pipe readers by killing the process group. Only
            # the thread owning the pipes closes them and removes the home.
            for child in self._live:
                child.kill()
            self._changed.notify_all()
        for child in idle:
            self._retire(child)
        self._thread.join()
        with self._changed:
            self._changed.wait_for(lambda: self._reserved == 0)

    def run(self, code, vector, options, timeout_s):
        deadline = time.monotonic() + timeout_s
        with self._changed:
            # If the last slot is warming, take it when ready or retry its
            # reservation on failure. Never extend the request's own deadline.
            available = self._changed.wait_for(
                lambda: self.closed or self.idle or self._reserved < self.limit,
                timeout=max(0, deadline - time.monotonic()))
            if self.closed:
                return {"ok": False, "error": "render pool closed"}
            if not available:
                return {"ok": False, "error": f"render timed out after {timeout_s}s"}
            if self.idle:
                child = self.idle.popleft()
                self._changed.notify_all()
            else:
                self._reserved += 1
                child = None
        try:
            if child is None:
                child = self._spawn()
            return child.run(code, vector, options, deadline)
        except (TimeoutError, subprocess.TimeoutExpired):
            return {"ok": False, "error": f"render timed out after {timeout_s}s"}
        except (RuntimeError, ValueError, RecursionError, OSError, EOFError):
            return {"ok": False, "error": "invalid render result"}
        finally:
            self._retire(child)


def run_render(code_text: str, timeout_s: int = WALL_CLOCK_TIMEOUT_S, vector_output: bool = False, *, pool: RenderPool | None = None, **options) -> Dict[str, Any]:
    """Spawn a secret-free interpreter and accept one bounded byte frame."""
    if not isinstance(code_text, str) or not code_text.strip():
        return {"ok": False, "error": "empty code"}

    formats = options.get("export_formats", [])
    if (not isinstance(formats, list) or len(formats) > 4 or any(f not in ("png","svg","pdf","eps") for f in formats)
            or len(formats) != len(set(formats))
            or type(options.get("dpi", RENDER_DPI)) is not int or not 100 <= options.get("dpi", RENDER_DPI) <= 1200
            or ("font_family" in options and options["font_family"] not in get_args(FontFamily))
            or any(type(options[k]) not in (float, int) or not lo <= options[k] <= hi
                   for k, lo, hi in (("min_font_pt", 4, 36), ("min_line_width_pt", 0.1, 10)) if k in options)
            or type(options.get("transparent", False)) is not bool
            or any(type(options[k]) not in (float,int) or not 0 < options[k] <= 2000 for k in ("width_mm","height_mm") if k in options)):
        return {"ok": False, "error": "invalid render options"}
    vector_output = vector_output or "svg" in formats
    if pool is not None:
        return pool.run(code_text, vector_output, options, timeout_s)
    ctx = mp.get_context("spawn")
    # On POSIX a simplex Pipe is os.pipe(). Spawn transfers only the write
    # descriptor to the child. Neither end uses Connection.send/recv.
    reader, writer = ctx.Pipe(duplex=False)
    proc = ctx.Process(target=_child_render, args=(code_text, writer, vector_output) + ((options,) if options else ()), daemon=True)
    with reader, writer, tempfile.TemporaryDirectory(prefix="plot-") as home:
        child_env = _build_child_env(home)
        with _SPAWN_ENV_LOCK:
            saved_env = dict(os.environ)
            try:
                os.environ.clear()
                os.environ.update(child_env)
                proc.start()
            finally:
                os.environ.clear()
                os.environ.update(saved_env)

        try:
            writer.close()  # EOF now reflects the child's writer only.
            deadline = time.monotonic() + timeout_s
            try:
                result = read_result(reader.fileno(), deadline, vector_output, set(formats) & {"pdf","eps"})
            except EOFError:
                result = None  # A child killed by a signal may have written nothing.
            proc.join(max(0, deadline - time.monotonic()))
            if proc.is_alive():
                raise TimeoutError
            if proc.exitcode != 0:
                return {"ok": False, "error": f"render process exited abnormally (exitcode={proc.exitcode})"}
            if result is None:
                return {"ok": False, "error": "render produced no result"}
            return result
        except TimeoutError:
            return {"ok": False, "error": f"render timed out after {timeout_s}s"}
        except (ValueError, RecursionError, OSError):
            return {"ok": False, "error": "invalid render result"}
        finally:
            if proc.is_alive():
                proc.kill()
            proc.join()
            proc.close()


if __name__ == "__main__":
    # Tiny self-test: render a trivial plot.
    demo = "import matplotlib.pyplot as plt\nplt.plot([1,2,3],[3,1,2])\nplt.title('demo')\n"
    out = run_render(demo)
    print({"ok": out.get("ok"), "len": len(out.get("image_base64", "")), "err": out.get("error")})
