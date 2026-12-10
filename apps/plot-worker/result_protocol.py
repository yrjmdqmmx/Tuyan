"""One POSIX pipe, one frame: network-order header, UTF-8 JSON, PNG, SVG, EOF."""
import base64
import hashlib
import json
import os
import re
import selectors
import struct
import time

HEADER = struct.Struct("!4sIII")
MAGIC = b"PLT1"
EXTENDED_MAGIC = b"PLT2"
EXTRA_HEADER = struct.Struct("!II")
DOCUMENT_SIGNATURES = {"pdf": b"%PDF-", "eps": b"%!PS-Adobe-"}
MAX_METADATA = 1024 * 1024
MAX_PNG = 32 * 1024 * 1024
MAX_SVG = 16 * 1024 * 1024
MAX_FRAME = 40 * 1024 * 1024
MAX_ERROR = 512
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def _check_sizes(metadata, png, svg):
    if not 0 < metadata <= MAX_METADATA or png > MAX_PNG or svg > MAX_SVG:
        raise ValueError("render output exceeds format limit")
    if HEADER.size + metadata + png + svg > MAX_FRAME:
        raise ValueError("render output exceeds frame limit")


def write_frame(fd, metadata, png=b"", svg=b"", documents=None):
    encoded = json.dumps(metadata, allow_nan=False, separators=(",", ":")).encode("utf-8")
    sizes = len(encoded), len(png), len(svg)
    _check_sizes(*sizes)
    documents = documents or {}
    extra = [documents.get(fmt, b"") for fmt in DOCUMENT_SIGNATURES]
    extended = bool(documents)
    extra_header = EXTRA_HEADER.pack(*(len(data) for data in extra)) if extended else b""
    if sum(sizes) + HEADER.size + len(extra_header) + sum(map(len, extra)) > MAX_FRAME:
        raise ValueError("render output exceeds frame limit")
    for part in (HEADER.pack(EXTENDED_MAGIC if extended else MAGIC, *sizes), extra_header, encoded, png, svg, *extra):
        remaining = memoryview(part)
        while remaining:
            remaining = remaining[os.write(fd, remaining):]


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("duplicate result field")
    return fields


def _valid_validation(value):
    keys = {"vector", "editableText", "sameScene", "figureCount", "codeHash", "pngHash", "svgHash", "numeric"}
    return (isinstance(value, dict) and set(value) == keys
            and all(value[k] is True for k in ("vector", "editableText", "sameScene"))
            and type(value["figureCount"]) is int and value["figureCount"] > 0
            and isinstance(value["numeric"], dict)
            and all(isinstance(value[k], str) and re.fullmatch("[0-9a-f]{64}", value[k])
                    for k in ("codeHash", "pngHash", "svgHash")))


def _metadata(raw, png_size, svg_size, vector_output):
    meta = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_fields)
    # Reject non-finite numbers (including overflowing exponents) and unpaired
    # surrogates anywhere in the caller-defined numeric validation object.
    json.dumps(meta, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if not isinstance(meta, dict) or type(meta.get("ok")) is not bool:
        raise ValueError("invalid result status")
    if not meta["ok"]:
        if (set(meta) != {"ok", "error"} or not isinstance(meta["error"], str)
                or not 0 < len(meta["error"]) <= MAX_ERROR or png_size or svg_size):
            raise ValueError("invalid error result")
    elif not png_size or bool(svg_size) != vector_output:
        raise ValueError("missing or unexpected result format")
    elif svg_size:
        if set(meta) != {"ok", "render_validation"} or not _valid_validation(meta["render_validation"]):
            raise ValueError("invalid vector result")
    elif set(meta) != {"ok"}:
        raise ValueError("invalid PNG result")
    return meta


def read_result(fd, deadline, vector_output, documents=()):
    """The parent reads only bytes. Validate each length before reading its body."""
    os.set_blocking(fd, False)
    with selectors.DefaultSelector() as selector:
        selector.register(fd, selectors.EVENT_READ)

        def chunk(size):
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not selector.select(remaining):
                raise TimeoutError
            return os.read(fd, min(size, 64 * 1024))

        def exact(size, *, header=False):
            data = bytearray()
            while len(data) < size:
                part = chunk(size - len(data))
                if not part:
                    if header and not data:
                        raise EOFError
                    raise ValueError("truncated result")
                data.extend(part)
            return data

        magic, meta_size, png_size, svg_size = HEADER.unpack(exact(HEADER.size, header=True))
        if magic not in (MAGIC, EXTENDED_MAGIC) or magic == EXTENDED_MAGIC and not documents:
            raise ValueError("invalid result header")
        _check_sizes(meta_size, png_size, svg_size)
        extras = EXTRA_HEADER.unpack(exact(EXTRA_HEADER.size)) if magic == EXTENDED_MAGIC else (0, 0)
        if sum(extras) + HEADER.size + EXTRA_HEADER.size + meta_size + png_size + svg_size > MAX_FRAME and magic == EXTENDED_MAGIC:
            raise ValueError("render output exceeds frame limit")
        meta = _metadata(exact(meta_size), png_size, svg_size, vector_output)
        png, svg = exact(png_size), exact(svg_size)
        expected = set(documents) if meta["ok"] else set()
        if {fmt for fmt, size in zip(DOCUMENT_SIGNATURES, extras) if size} != expected:
            raise ValueError("unexpected document formats")
        files = {fmt: exact(size) for fmt, size in zip(DOCUMENT_SIGNATURES, extras) if size}
        if chunk(1):
            raise ValueError("trailing result bytes")

    if not meta["ok"]:
        return meta
    if not png.startswith(PNG_SIGNATURE):
        raise ValueError("invalid PNG signature")
    result = {"ok": True, "image_base64": base64.b64encode(png).decode("ascii")}
    if svg:
        if not svg.startswith(b"<svg "):
            raise ValueError("invalid SVG prefix")
        validation = meta["render_validation"]
        if (validation["pngHash"] != hashlib.sha256(png).hexdigest()
                or validation["svgHash"] != hashlib.sha256(svg).hexdigest()):
            raise ValueError("render output digest mismatch")
        result["svg_base64"] = base64.b64encode(svg).decode("ascii")
        result["render_validation"] = validation
    for fmt, data in files.items():
        if not data.startswith(DOCUMENT_SIGNATURES[fmt]):
            raise ValueError("invalid document signature")
        result[fmt + "_base64"] = base64.b64encode(data).decode("ascii")
    return result
