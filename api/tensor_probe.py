"""Lightweight sys.settrace per-line tensor & variable probe for user Python code."""

from __future__ import annotations

import math
import sys
from typing import Any

MAX_TRACE_EVENTS = 5_000
MAX_ENTRIES_PER_LINE = 4
MAX_SAMPLE_VALUES = 6
IGNORED_NAMES = {"__builtins__", "__name__", "__doc__", "__package__", "__loader__", "__spec__"}


def _round_float(value: float) -> float | str:
    if math.isnan(value):
        return "NaN"
    if math.isinf(value):
        return "Inf" if value > 0 else "-Inf"
    return round(value, 4)


def _summarize_value(name: str, value: Any) -> dict[str, Any] | None:
    if value is None or callable(value) or isinstance(value, type):
        return None
    mod = type(value).__module__ or ""
    if mod == "builtins" and isinstance(value, (bool, int, float)):
        if isinstance(value, bool):
            return {"name": name, "kind": "scalar", "dtype": "bool", "value": value, "has_nan": False, "has_inf": False}
        if isinstance(value, int):
            return {"name": name, "kind": "scalar", "dtype": "int", "value": value, "has_nan": False, "has_inf": False}
        fval = float(value)
        return {
            "name": name,
            "kind": "scalar",
            "dtype": "float",
            "value": _round_float(fval),
            "has_nan": math.isnan(fval),
            "has_inf": math.isinf(fval),
        }

    # Duck-typed torch.Tensor without requiring torch import at module load time
    if hasattr(value, "shape") and hasattr(value, "dtype") and hasattr(value, "detach") and hasattr(value, "numel"):
        try:
            detached = value.detach()
            shape = [int(d) for d in detached.shape]
            dtype = str(detached.dtype).replace("torch.", "")
            device = str(getattr(detached, "device", "cpu"))
            numel = int(detached.numel())
            entry: dict[str, Any] = {
                "name": name,
                "kind": "tensor",
                "shape": shape,
                "dtype": dtype,
                "device": device,
                "numel": numel,
                "has_nan": False,
                "has_inf": False,
                "sample": [],
            }
            if numel > 0:
                flat = detached.reshape(-1)
                if detached.is_floating_point() or detached.is_complex():
                    f_flat = flat.real.float() if detached.is_complex() else flat.float()
                    has_nan = bool(f_flat.isnan().any().item())
                    has_inf = bool(f_flat.isinf().any().item())
                    entry["has_nan"] = has_nan
                    entry["has_inf"] = has_inf
                    finite = f_flat[f_flat.isfinite()]
                    if int(finite.numel()) > 0:
                        entry["min"] = _round_float(float(finite.min().item()))
                        entry["max"] = _round_float(float(finite.max().item()))
                        entry["mean"] = _round_float(float(finite.mean().item()))
                    entry["sample"] = [_round_float(float(x)) for x in f_flat[:MAX_SAMPLE_VALUES].tolist()]
                elif dtype == "bool":
                    true_count = int(flat.sum().item())
                    entry["true_ratio"] = round(true_count / numel, 4)
                    entry["sample"] = [bool(x) for x in flat[:MAX_SAMPLE_VALUES].tolist()]
                else:
                    f_flat = flat.float()
                    entry["min"] = _round_float(float(f_flat.min().item()))
                    entry["max"] = _round_float(float(f_flat.max().item()))
                    entry["sample"] = [int(x) for x in flat[:MAX_SAMPLE_VALUES].tolist()]
            return entry
        except Exception:
            return {"name": name, "kind": "tensor", "shape": [], "dtype": "unknown", "has_nan": False, "has_inf": False}

    # Duck-typed numpy.ndarray
    if hasattr(value, "shape") and hasattr(value, "dtype") and hasattr(value, "size") and mod.startswith("numpy"):
        try:
            shape = [int(d) for d in value.shape]
            dtype = str(value.dtype)
            size = int(value.size)
            entry = {
                "name": name,
                "kind": "ndarray",
                "shape": shape,
                "dtype": dtype,
                "numel": size,
                "has_nan": False,
                "has_inf": False,
                "sample": [],
            }
            if size > 0:
                flat = value.reshape(-1)
                kind_code = getattr(value.dtype, "kind", "")
                if kind_code in {"f", "i", "u"}:
                    vals = [float(x) for x in flat[:MAX_SAMPLE_VALUES].tolist()]
                    entry["sample"] = [_round_float(x) for x in vals]
                    if kind_code == "f":
                        import numpy as np
                        entry["has_nan"] = bool(np.isnan(flat).any())
                        entry["has_inf"] = bool(np.isinf(flat).any())
                        finite = flat[np.isfinite(flat)]
                        if finite.size > 0:
                            entry["min"] = _round_float(float(finite.min()))
                            entry["max"] = _round_float(float(finite.max()))
                    else:
                        entry["min"] = _round_float(float(flat.min()))
                        entry["max"] = _round_float(float(flat.max()))
                elif kind_code == "b":
                    entry["true_ratio"] = round(float(flat.sum()) / size, 4)
                    entry["sample"] = [bool(x) for x in flat[:MAX_SAMPLE_VALUES].tolist()]
            return entry
        except Exception:
            return None

    if isinstance(value, (list, tuple)):
        label = f"{type(value).__name__}[{len(value)}]"
        if len(value) <= 6 and all(isinstance(x, (int, float, bool)) for x in value):
            label = repr(value)
        return {"name": name, "kind": "collection", "summary": label[:64], "has_nan": False, "has_inf": False}

    if isinstance(value, dict):
        return {"name": name, "kind": "collection", "summary": f"dict[{len(value)}]", "has_nan": False, "has_inf": False}

    if isinstance(value, str) and len(value) <= 48:
        return {"name": name, "kind": "scalar", "dtype": "str", "value": value, "has_nan": False, "has_inf": False}

    return None


def _value_fingerprint(value: Any) -> tuple[int, int]:
    """Cheap identity + version fingerprint to detect in-place tensor mutations."""
    version = getattr(value, "_version", 0)
    if not isinstance(version, int):
        version = 0
    return (id(value), version)


class LineTensorProbe:
    """Bounded sys.settrace collector strictly scoped to <user_code>."""

    def __init__(self, filename: str = "<user_code>", max_events: int = MAX_TRACE_EVENTS):
        self.filename = filename
        self.max_events = max_events
        self.events = 0
        self.capped = False
        self.error_line: int | None = None
        self.error_msg: str | None = None
        self._lines: dict[int, dict[str, Any]] = {}
        self._frame_state: dict[int, tuple[int, dict[str, tuple[int, int]]]] = {}

    def _record_line(self, lineno: int, changed: list[tuple[str, Any]]) -> None:
        if lineno <= 0:
            return
        summaries: list[dict[str, Any]] = []
        for name, val in changed:
            if name.startswith("__") or name in IGNORED_NAMES:
                continue
            item = _summarize_value(name, val)
            if item is not None:
                summaries.append(item)
            if len(summaries) >= MAX_ENTRIES_PER_LINE:
                break
        if not summaries:
            return

        existing = self._lines.get(lineno)
        has_bad = any(s.get("has_nan") or s.get("has_inf") for s in summaries)
        if existing is None:
            self._lines[lineno] = {
                "line": lineno,
                "hits": 1,
                "has_nan": any(s.get("has_nan") for s in summaries),
                "has_inf": any(s.get("has_inf") for s in summaries),
                "entries": summaries,
            }
        else:
            existing["hits"] += 1
            if has_bad:
                existing["has_nan"] = existing["has_nan"] or any(s.get("has_nan") for s in summaries)
                existing["has_inf"] = existing["has_inf"] or any(s.get("has_inf") for s in summaries)
                existing["entries"] = summaries
            elif not (existing["has_nan"] or existing["has_inf"]):
                existing["entries"] = summaries

    def _trace(self, frame, event: str, arg: Any):
        if frame.f_code.co_filename != self.filename:
            return None

        self.events += 1
        if self.events > self.max_events:
            self.capped = True
            sys.settrace(None)
            return None

        fid = id(frame)
        if event == "call":
            snap = {k: _value_fingerprint(v) for k, v in frame.f_locals.items()}
            self._frame_state[fid] = (frame.f_lineno, snap)
            return self._trace

        prev = self._frame_state.get(fid)
        if event == "line":
            if prev is not None:
                prev_line, prev_snap = prev
                changed: list[tuple[str, Any]] = []
                new_snap: dict[str, tuple[int, int]] = {}
                for k, v in frame.f_locals.items():
                    fp = _value_fingerprint(v)
                    new_snap[k] = fp
                    if prev_snap.get(k) != fp:
                        changed.append((k, v))
                if changed:
                    self._record_line(prev_line, changed)
                self._frame_state[fid] = (frame.f_lineno, new_snap)
            else:
                snap = {k: _value_fingerprint(v) for k, v in frame.f_locals.items()}
                self._frame_state[fid] = (frame.f_lineno, snap)
            return self._trace

        if event == "return":
            if prev is not None:
                prev_line, prev_snap = prev
                changed = []
                for k, v in frame.f_locals.items():
                    if prev_snap.get(k) != _value_fingerprint(v):
                        changed.append((k, v))
                if arg is not None:
                    changed.append(("return", arg))
                if changed:
                    self._record_line(prev_line, changed)
                self._frame_state.pop(fid, None)
            return None

        if event == "exception":
            if self.error_line is None and isinstance(arg, tuple) and len(arg) >= 2:
                exc_type, exc_val = arg[0], arg[1]
                self.error_line = frame.f_lineno
                self.error_msg = f"{getattr(exc_type, '__name__', 'Error')}: {exc_val}".rstrip(": ")
            return self._trace

        return self._trace

    def __enter__(self) -> "LineTensorProbe":
        sys.settrace(self._trace)
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        sys.settrace(None)

    def to_dict(self, test_name: str = "") -> dict[str, Any]:
        return {
            "lines": {str(k): v for k, v in sorted(self._lines.items())},
            "error_line": self.error_line,
            "error_msg": self.error_msg,
            "capped": self.capped,
            "events": self.events,
            "test_name": test_name,
        }
