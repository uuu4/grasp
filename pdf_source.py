"""Local checks on one PDF selection. No network requests or required packages."""
from __future__ import annotations

import os
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

MAX_CHARS = 45_000
TYPES = {"book": "Textbook", "notes": "Lecture notes", "slides": "Slides", "paper": "Research paper"}


def page_text(number: int, text: str) -> str:
    return f"[p. {number}]\n{text}\n\n" if text else ""


def input_limit(value: object) -> int | None:
    """An installation cap can be lowered by the learner for an individual request."""
    if value is not None and (type(value) is not int or value < 1):
        raise ValueError("Enter a positive whole number for the input token limit.")
    cap = os.environ.get("GRASP_PDF_INPUT_LIMIT", "").strip()
    if not cap:
        return value
    if not cap.isdecimal() or int(cap) < 1:
        raise ValueError("GRASP_PDF_INPUT_LIMIT must be a positive integer.")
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


def review_flags(pages: dict[int, str]) -> list[dict]:
    issues: dict[str, list[int]] = {}
    for number, text in pages.items():
        flags = []
        if not text:
            flags.append("No selectable text")
        elif "\ufffd" in text or re.search(r"\(cid:\d+\)|[\x01-\x08\x0e-\x1f]", text):
            flags.append("Possible unreadable characters")
        if len(re.findall(r"\S(?:\t+| {3,})\S", text)) >= 2 or text.count("|") >= 4:
            flags.append("Check table or column order")
        if re.search(r"[∫∑√≈≠≤≥∞∂]|[a-zA-Z0-9)]\s*=\s*\S", text):
            flags.append("Check formula layout")
        for flag in flags:
            issues.setdefault(flag, []).append(number)
    return [{"label": label, "pages": numbers} for label, numbers in issues.items()]


def _normalized(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).split())


@dataclass
class Selection:
    topic: str
    name: str
    kind: str
    rooms: int
    pages: dict[int, str]
    limit: int | None
    text_only: bool

    @property
    def text(self) -> str:
        return "".join(page_text(i, s) for i, s in self.pages.items())

    def check_evidence(self, room: dict, index: int) -> list[dict]:
        """Return only literal excerpts reconstructed from the indicated physical page."""
        refs = room.get("source_evidence")
        error = f"Room {index} needs a matching quote from the selected PDF pages. Try this lesson again."
        if not isinstance(refs, list) or not 1 <= len(refs) <= 3:
            raise ValueError(error)
        # Inline page links bypass the evidence UI. Only accept page markers
        # if they also have a validated supporting excerpt for this room.
        markers = re.findall(r"[\[(](?:p\.?|page|sayfa|s\.)\s*(\d+)[\])]", str(room.get("lesson_md", "")), re.I)
        out = []
        for ref in refs:
            if not isinstance(ref, dict) or not isinstance(ref.get("quote"), str):
                raise ValueError(error)
            number = ref.get("page")
            if type(number) is not int or not self.pages.get(number):
                raise ValueError(f"Room {index} cites a missing page or a page outside your selection.")
            page = _normalized(self.pages[number])
            quote = _normalized(ref["quote"])
            position = page.find(quote)
            if (position < 0 or len(quote) > 280 or len(quote) < min(16, len(page))
                    or not any(c.isalnum() for c in quote)):
                raise ValueError(error)
            end = position + len(quote)
            out.append({"page": number, "quote": page[position:end],
                        "before": ("…" if position > 120 else "") + page[max(0, position - 120):position],
                        "after": page[end:end + 120] + ("…" if end + 120 < len(page) else "")})
        if not set(map(int, markers)).issubset(item["page"] for item in out):
            raise ValueError(f"Room {index} includes a page marker without matching evidence.")
        return out
