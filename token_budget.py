"""Input-only prompt estimates shared by the local PDF and video readers."""
from __future__ import annotations

import os
import re
from functools import lru_cache
from pathlib import Path


def input_limit(value: object, setting: str) -> int | None:
    """An installation cap can be lowered by the learner for an individual request."""
    if value is not None and (type(value) is not int or value < 1):
        raise ValueError("Enter a positive whole number for the input token limit.")
    cap = os.environ.get(setting, "").strip()
    if not cap:
        return value
    if not cap.isdecimal() or int(cap) < 1:
        raise ValueError(f"{setting} must be a positive integer.")
    return min(int(cap), value) if value else int(cap)


@lru_cache(maxsize=2)
def _local_tokenizer(path: str, modified: int):
    # Only read a model file explicitly configured by the operator. No hub/download fallback.
    from tokenizers import Tokenizer  # type: ignore
    tokenizer = Tokenizer.from_file(path)
    tokenizer.no_truncation()
    tokenizer.no_padding()
    return tokenizer


def _approximate(text: str) -> int:
    """Estimate Latin word pieces, punctuation, numbers and UTF-8-heavy text separately."""
    pieces = 0
    for word in re.findall(r"[^\W\d_]+|\d+|[^\w\s]|_|\n", text):
        if word.isalpha():
            pieces += (len(word.encode("utf-8")) + 3) // 4
        elif word.isdecimal():
            pieces += (len(word) + 2) // 3
        else:
            pieces += 1
    return pieces


def measure(prompt: str, source: str, limit: int | None) -> dict:
    path = os.environ.get("GRASP_TOKENIZER_FILE", "").strip()
    if path:
        try:
            tokenizer = _local_tokenizer(path, Path(path).stat().st_mtime_ns)
            total = len(tokenizer.encode(prompt, add_special_tokens=False).ids)
            material = len(tokenizer.encode(source, add_special_tokens=False).ids)
        except Exception as exc:
            raise ValueError("Check GRASP_TOKENIZER_FILE and the optional local tokenizers package.") from exc
    else:
        total, material = _approximate(prompt), _approximate(source)
    return {"input_tokens": total, "source_tokens": material, "estimated": not bool(path),
            "limit": limit, "fits": limit is None or total <= limit}
