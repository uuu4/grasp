"""Small, closed set of interactive data views shared by all lesson subjects.

The model supplies data, never code, drawing coordinates or markup. Return only
known fields. A malformed lab is optional, even during import or a fact check.
"""
from __future__ import annotations

import math
import re
from functools import lru_cache
from typing import Callable

KINDS = frozenset({"graph", "hierarchy", "timeline", "flow", "comparison", "matrix", "simulation"})
Evaluator = Callable[[str, float, float], float]

# Reuse this exact grammar in the compact PDF request and the detailed brief.
GUIDE = """Where useful, fill each room's visual_spec with kind, title, predict (question) and data:
flow items:[[step,detail],...], timeline items:[[date,event,detail],...]
graph or hierarchy (tree) nodes:[labels], edges:[[from,to,relation],...] with zero-based indices
comparison or matrix columns:[labels], rows:[[label,value,...],...] matching columns (matrix numeric)
simulation inputs:[[label,min,max,step,initial,unit],...] for x then optional p, outputs:[[label,expr,unit],...] using x,p,+-*/^,sqrt,abs. Use 2-40 equal steps.
Use 2-4 short items in the lesson language. Never invent dates or data. Otherwise leave null."""


def _text(value: object, limit: int, *, optional: bool = False) -> str:
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError("Bad lab label")
    text = " ".join(value.split())
    if (not optional and not text) or any(ord(ch) < 32 or 0xD800 <= ord(ch) <= 0xDFFF for ch in text):
        raise ValueError("Missing or invalid lab text")
    return text


def _array(value: object, low: int, high: int) -> list:
    if not isinstance(value, list) or not low <= len(value) <= high:
        raise ValueError("Bad lab dimensions")
    return value


def _number(value: object) -> int | float:
    if type(value) not in (int, float) or not -1e12 <= value <= 1e12:
        raise ValueError("Expected a finite number")
    return value


def _labels(value: object, length: int, limit: int) -> list[str]:
    labels = [_text(label, length) for label in _array(value, 2, limit)]
    if len(set(labels)) != len(labels):
        raise ValueError("Ambiguous lab labels")
    return labels


def _network(view: dict, tree: bool) -> dict:
    nodes = _labels(view.get("nodes"), 38, 8)
    edges = []
    links = set()
    incoming = [0] * len(nodes)
    for raw in _array(view.get("edges"), 1, 12):
        a, b, label = _array(raw, 3, 3)
        if (type(a) is not int or type(b) is not int or a == b
                or not 0 <= a < len(nodes) or not 0 <= b < len(nodes) or (a, b) in links):
            raise ValueError("Unknown or duplicate edge")
        edges.append([a, b, _text(label, 120)])
        incoming[b] += 1
        links.add((a, b))
    if tree and (incoming.count(0) != 1 or max(incoming) > 1):
        raise ValueError("A hierarchy needs one root and one parent per other node")
    # A graph may include feedback. A tree must reach every node FROM its root.
    reachable = {incoming.index(0) if tree else 0}
    for _ in nodes:
        for a, b in links:
            if a in reachable:
                reachable.add(b)
            if not tree and b in reachable:
                reachable.add(a)
    if len(reachable) != len(nodes):
        raise ValueError("Disconnected lab")
    return {"nodes": nodes, "edges": edges}


def _sequence(view: dict, timeline: bool) -> dict:
    items = []
    for raw in _array(view.get("items"), 2, 8):
        row = _array(raw, 3 if timeline else 2, 3 if timeline else 2)
        entry = [_text(row[-2], 52), _text(row[-1], 200)]
        if timeline:
            when = str(_number(row[0])) if type(row[0]) is int else row[0]
            entry.insert(0, _text(when, 24))
        items.append(entry)
    return {"items": items}


def _table(view: dict, numeric: bool) -> dict:
    columns = _labels(view.get("columns"), 32, 6 if numeric else 4)
    rows = []
    for raw in _array(view.get("rows"), 2, 8):
        name, *values = _array(raw, len(columns) + 1, len(columns) + 1)
        cells = [_number(v) if numeric or not isinstance(v, str) else _text(v, 120) for v in values]
        rows.append([_text(name, 40), *cells])
    if len(set(row[0] for row in rows)) != len(rows):
        raise ValueError("Row labels must be distinct")
    return {"columns": columns, "rows": rows}


@lru_cache(maxsize=128)
def _check_formula(expr: str, axes: tuple, evaluate: Evaluator) -> None:
    """Exercise every reachable slider pair once, including interior singularities."""
    x0, dx, nx = axes[0]
    p0, dp, np = axes[1] if len(axes) == 2 else (0, 0, 0)
    for i in range(nx + 1):
        for j in range(np + 1):
            value = evaluate(expr, x0 + dx * i, p0 + dp * j)
            if not math.isfinite(value) or abs(value) > 1e15:
                raise ValueError("Model is undefined within the selected range")


def _simulation(view: dict, evaluate: Evaluator) -> dict:
    inputs, outputs, axes = [], [], []
    for raw in _array(view.get("inputs"), 1, 2):
        row = _array(raw, 5, 6)
        lo, hi, step, initial = map(_number, row[1:5])
        if not lo <= initial <= hi or hi <= lo or step < 1e-8:
            raise ValueError("Invalid range")
        ticks, start = (hi - lo) / step, (initial - lo) / step
        if (not 1 <= round(ticks) <= 100 or abs(ticks - round(ticks)) > 1e-6
                or abs(start - round(start)) > 1e-6 or lo + step == lo or hi - step == hi):
            raise ValueError("Unreachable slider value")
        axes.append((lo, step, round(ticks)))
        unit = _text(row[5], 16, optional=True) if len(row) > 5 else ""
        inputs.append([_text(row[0], 36), lo, hi, step, initial, unit])
    if math.prod(axis[2] + 1 for axis in axes) > 2601:
        raise ValueError("Too many slider combinations")
    variables = set()
    for raw in _array(view.get("outputs"), 1, 3):
        row = _array(raw, 2, 3)
        expr = _text(row[1], 100)
        variables.update(re.findall(r"\b[xp]\b", expr))
        _check_formula(expr, tuple(axes), evaluate)
        unit = _text(row[2], 16, optional=True) if len(row) > 2 else ""
        outputs.append([_text(row[0], 36), expr, unit])
    if variables != set("xp"[:len(inputs)]):
        raise ValueError("Every slider must drive an output")
    return {"inputs": inputs, "outputs": outputs}


def _view(view: dict, evaluate: Evaluator) -> dict:
    if not isinstance(view, dict):
        raise ValueError("Expected a view")
    kind = str(view.get("kind") or "").strip().lower()
    if kind in ("graph", "hierarchy"):
        data = _network(view, kind == "hierarchy")
    elif kind in ("flow", "timeline"):
        data = _sequence(view, kind == "timeline")
    elif kind in ("matrix", "comparison"):
        data = _table(view, kind == "matrix")
    elif kind == "simulation":
        data = _simulation(view, evaluate)
    else:
        raise ValueError("Unknown lab view")
    return {"kind": kind, **data}


def numbers(text: str) -> set[float]:
    """Literal numeric evidence. Accept decimal commas and Unicode minus signs."""
    return {float(token.replace(",", ".")) for token in
            re.findall(r"(?<!\d)[+-]?\d+(?:[.,]\d+)?(?:[Ee][+-]?\d+)?", text.replace("−", "-"))}


def _check_numbers(view: dict, source: set[float] | None) -> None:
    # This checks presence, not interpretation. A simulation's exploration range
    # is not an observed dataset and needn't occur verbatim in the source.
    if source is None:
        return
    if view["kind"] == "timeline":
        values = [row[0] for row in view["items"]]
    elif view["kind"] in ("matrix", "comparison"):
        values = [str(cell) for row in view["rows"] for cell in row[1:]]
    else:
        return
    if not numbers(" ".join(values)).issubset(source):
        raise ValueError("Unverified date or table value")


def validate(spec: dict, evaluate: Evaluator, source: set[float] | None = None) -> dict | None:
    """Normalize indivisible views. Salvage a valid sibling locally in a pair."""
    try:
        title = _text(spec.get("title"), 90)
        predict = _text(spec.get("predict"), 220)
        if str(spec.get("kind")).strip().lower() == "lab":
            views = []
            for view in _array(spec.get("views"), 1, 2):
                try:
                    item = _view(view, evaluate)
                    _check_numbers(item, source)
                    views.append(item)
                except (ValueError, ArithmeticError):
                    continue
            if not views:
                return None
            if len(views) == 1 or views[0]["kind"] == views[1]["kind"]:
                data = views[0]
            else:
                data = {"kind": "lab", "views": views}
        else:
            data = _view(spec, evaluate)
            _check_numbers(data, source)
        return {**data, "title": title, "predict": predict}
    except (ValueError, ArithmeticError):
        return None
