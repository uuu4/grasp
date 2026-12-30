"""Local, timestamp-preserving YouTube transcript preparation and range checks."""
from __future__ import annotations

import html
import math
import re
import unicodedata
from dataclasses import dataclass
from functools import cached_property
from urllib.parse import parse_qs, urlsplit

import token_budget


_VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
_TIMESTAMP = r"(?:\d{1,4}:)?\d{1,3}:\d\d(?:[.,]\d{1,3})?"
_TIMING = re.compile(rf"^\s*({_TIMESTAMP})\s*-->\s*({_TIMESTAMP})(?:\s+.*)?$")
_LINE = re.compile(rf"^\s*[\[(]?({_TIMESTAMP})[\])]?(?:\s+[-–—]\s+|\s+|$)(.*)$")
_CUE_TAGS = re.compile(rf"</?(?:v|b|i|u|c|font|lang|ruby|rt)(?=[ >./])[^>]*>|<{_TIMESTAMP}>", re.I)
_SOUND_ONLY = re.compile(r"(?:\[(?:music|applause|laughter|silence|müzik|alkış|kahkaha)\]|[♪♫\s])+", re.I)
MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024


def video_id(value: str) -> str:
    """Extract one video, including the watch page of a playlist, without following user URLs."""
    if not isinstance(value, str):
        raise ValueError("Paste a YouTube video URL.")
    value = value.strip()
    if _VIDEO_ID.fullmatch(value):
        return value
    url = urlsplit(value if "://" in value else "https://" + value)
    host = (url.hostname or "").lower()
    parts = url.path.strip("/").split("/")
    candidate = ""
    if url.scheme in {"http", "https"}:
        if host in {"youtu.be", "www.youtu.be"}:
            candidate = parts[0]
        elif host in {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
                      "youtube-nocookie.com", "www.youtube-nocookie.com"}:
            if parts[0] == "watch":
                candidate = parse_qs(url.query).get("v", [""])[0]
            elif len(parts) >= 2 and parts[0] in {"embed", "shorts", "live"}:
                candidate = parts[1]
    if not _VIDEO_ID.fullmatch(candidate):
        raise ValueError("Paste a link to an individual YouTube video.")
    return candidate


def playlist_id(value: str) -> str:
    """Read the list parameter only. The extractor receives a canonical YouTube URL."""
    if not isinstance(value, str):
        raise ValueError("Paste a YouTube playlist link.")
    value = value.strip()
    url = urlsplit(value if "://" in value else "https://" + value)
    if url.scheme not in {"http", "https"} or url.hostname not in {
        "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"
    }:
        raise ValueError("Paste a YouTube playlist link.")
    lists = parse_qs(url.query).get("list", [])
    if len(lists) != 1 or not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", lists[0]) or lists[0].startswith("RD"):
        raise ValueError("Use a public or unlisted playlist with a fixed video order.")
    return lists[0]


@dataclass(frozen=True)
class Playlist:
    playlist_id: str
    title: str
    channel: str
    chapters: tuple[dict, ...]
    unavailable: int
    duplicates: int

    def preview(self) -> dict:
        return {"playlist_id": self.playlist_id, "title": self.title, "channel": self.channel,
                "chapters": self.chapters, "unavailable": self.unavailable, "duplicates": self.duplicates}


def playlist(identifier: str, metadata: dict) -> Playlist:
    """Turn a flat metadata listing into references to independent saved video lessons."""
    if not isinstance(metadata, dict) or metadata.get("id") != identifier or not isinstance(metadata.get("entries"), list):
        raise ValueError("YouTube did not return this playlist. Check the link and visibility.")
    items, seen = [], set()
    unavailable = duplicates = 0
    for position, item in enumerate(metadata["entries"], 1):
        if not isinstance(item, dict):
            unavailable += 1
            continue
        vid = str(item.get("id") or "")
        name = " ".join(str(item.get("title") or "").split())[:240]
        if (not _VIDEO_ID.fullmatch(vid) or name.casefold() in {"[private video]", "[deleted video]"}
                or item.get("availability") in {"private", "premium_only", "subscriber_only", "needs_auth"}
                or item.get("live_status") in {"is_live", "is_upcoming"}):
            unavailable += 1
            continue
        if vid in seen:
            duplicates += 1
            continue
        seen.add(vid)
        try:
            duration = max(0, math.ceil(float(item.get("duration") or 0)))
        except (TypeError, ValueError, OverflowError):
            duration = 0
        items.append({"number": len(items) + 1, "position": position, "title": name or vid,
                      "video_id": vid, "lesson_id": "yt-" + vid, "duration_sec": duration})
    if not items:
        raise ValueError("This playlist has no available lessons. Try a public or unlisted playlist.")
    return Playlist(identifier, " ".join(str(metadata.get("title") or "YouTube playlist").split())[:160],
                    str(metadata.get("channel") or metadata.get("uploader") or "")[:160],
                    tuple(items), unavailable, duplicates)


def clock(seconds: int) -> str:
    hours, rest = divmod(seconds, 3600)
    minutes, seconds = divmod(rest, 60)
    return (f"{hours}:" if hours else "") + f"{minutes:02d}:{seconds:02d}"


def milliseconds(timestamp: str) -> int:
    if not re.fullmatch(_TIMESTAMP, timestamp):
        raise ValueError("Use timestamps such as 03:12 or 1:03:12.")
    base, _, fraction = timestamp.replace(",", ".").partition(".")
    parts = list(map(int, base.split(":")))
    hours, minutes, seconds = parts if len(parts) == 3 else [0, *parts]
    if seconds >= 60 or (len(parts) == 3 and minutes >= 60):
        raise ValueError(f"Invalid transcript timestamp {timestamp}.")
    return (hours * 3600 + minutes * 60 + seconds) * 1000 + int(fraction.ljust(3, "0"))


def _plain(text: str) -> str:
    # Strip WebVTT formatting only. Preserve inequalities, code and escaped brackets.
    line = html.unescape(_CUE_TAGS.sub("", text)).replace("\u200b", "").replace("\0", "")
    return " ".join(unicodedata.normalize("NFC", line).split())


@dataclass(frozen=True)
class Cue:
    start_ms: int
    end_ms: int | None
    text: str

    @property
    def second(self) -> int:
        return self.start_ms // 1000

    def line(self) -> str:
        return f"[{clock(self.second)}] {self.text}"


def _time_blocks(text: str):
    """Yield VTT/SRT cues, ignoring cue IDs, positioning, styles and file headers."""
    for block in re.split(r"\n[ \t]*\n+", text):
        lines = block.strip().splitlines()
        if not lines or re.match(r"^(?:NOTE|STYLE|REGION)(?:\s|$)", lines[0]):
            continue
        start = None
        payload = []
        for line in lines:
            if "-->" in line and (start is None or re.match(r"^\s*\d+:", line)):
                match = _TIMING.fullmatch(line)
                if not match:
                    raise ValueError("Check the start and end times in your captions.")
                if start is not None:
                    yield start, end, payload
                start, end = map(milliseconds, match.groups())
                if end <= start:
                    raise ValueError("Each caption must end after it starts.")
                payload = []
            elif start is not None:
                payload.append(line)
        if start is not None:
            yield start, end, payload


def _pasted_lines(text: str):
    """Also accept timestamps on their own lines, as copied from a transcript pane."""
    start = None
    payload = []
    for line in text.splitlines():
        if not line.strip():
            continue
        match = _LINE.fullmatch(line)
        if match:
            if start is not None:
                yield start, None, payload
            start = milliseconds(match[1])
            payload = [match[2]]
        elif start is not None:
            payload.append(line)
        else:
            raise ValueError("Start each passage with a timestamp, for example 00:00 Introduction.")
    if start is not None:
        yield start, None, payload


def parse(text: str, *, automatic: bool = False) -> tuple[Cue, ...]:
    """Keep original cue starts. De-duplicate rolling captions only at adjacent boundaries."""
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Paste a timestamped transcript or choose a VTT or SRT file.")
    if len(text.encode("utf-8")) > MAX_TRANSCRIPT_BYTES:
        raise ValueError("The transcript exceeds 8 MiB. Use a smaller caption file.")
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n").strip()
    timed = text.startswith("WEBVTT") or re.search(r"(?m)^\s*[\d:.,]+\s*-->", text)
    blocks = _time_blocks(text) if timed else _pasted_lines(text)
    cues = []
    previous = []
    last_start = -1
    last_end = None
    for start, end, raw in blocks:
        if start < last_start:
            raise ValueError("Transcript timestamps must be in chronological order.")
        lines = [clean for line in raw if (clean := _plain(line))]
        clean = " ".join(lines)
        if not clean or _SOUND_ONLY.fullmatch(clean):
            continue
        words = clean.split()
        prior = previous
        previous = words
        near = last_end is not None and start <= last_end + 250
        overlap = last_end is not None and start < last_end
        last_start, last_end = start, end
        if cues and near and (automatic or overlap or len(lines) > 1):
            # Keep intentional repeats later in the lecture and repeated single words.
            for n in range(min(len(prior), len(words), 80), 0, -1):
                if prior[-n:] == words[:n] and (n > 1 or clean == cues[-1].text or lines[0] == words[0]):
                    words = words[n:]
                    break
            if not words:
                last = cues[-1]
                cues[-1] = Cue(last.start_ms, max(last.end_ms or 0, end or 0), last.text)
                continue
        cues.append(Cue(start, end, " ".join(words)))
    if not cues:
        raise ValueError("No spoken, timestamped captions were found. Try another track or paste a transcript.")
    return tuple(cues)


def tracks(meta: dict) -> list[dict]:
    """List English/Turkish tracks and the original language, preferring native text."""
    native = (meta.get("language") or "").split("-")[0].lower()
    manual = meta.get("subtitles") or {}
    auto = meta.get("automatic_captions") or {}
    originals = [code.split("-")[0] for code in auto if code.endswith("-orig") and auto[code]]
    if originals and native not in originals:
        native = originals[0]
    languages = list(dict.fromkeys(lang for lang in (native, "en", "tr") if lang))
    result = []
    for kind, records in (("manual", manual), ("automatic", auto)):
        for code, entries in records.items():
            base = code.split("-")[0].lower()
            if (not entries or base not in languages or not re.fullmatch(r"[a-zA-Z0-9-]{1,32}", code)
                    or (kind == "automatic" and code in manual and manual[code])):
                continue
            category = kind
            if kind == "automatic" and not code.endswith("-orig") and native and base != native:
                category = "translated"
            if kind == "automatic" and code == base and base in originals:
                continue
            result.append({"code": code, "language": base, "kind": category})
    result.sort(key=lambda row: (row["kind"] == "translated", languages.index(row["language"]),
                                 row["kind"] != "manual", row["code"] != row["language"], row["code"]))
    return result


def chapters(meta: dict, duration: int) -> list[dict]:
    """Expose optional author chapter boundaries as range shortcuts for one lesson."""
    candidates = []
    for chapter in meta.get("chapters") or []:
        if not isinstance(chapter, dict):
            continue
        try:
            start = int(float(chapter["start_time"]))
            end = int(float(chapter["end_time"])) if chapter.get("end_time") is not None else duration
        except (KeyError, TypeError, ValueError, OverflowError):
            continue
        title = " ".join(str(chapter.get("title") or "").split())[:160]
        if title and 0 <= start < min(end, duration):
            candidates.append({"start": start, "end": min(end, duration), "title": title})
    result = []
    for ch in sorted(candidates, key=lambda c: c["start"]):
        if result and result[-1]["start"] == ch["start"]:
            continue
        if result:
            result[-1]["end"] = min(result[-1]["end"], ch["start"])
        result.append(ch)
    return result


@dataclass(frozen=True)
class Video:
    video_id: str
    title: str
    channel: str
    duration: int
    cues: tuple[Cue, ...]
    language: str
    kind: str
    track: str = ""
    available: tuple[dict, ...] = ()
    chapters: tuple[dict, ...] = ()
    playable: bool = True

    def __post_init__(self):
        if not _VIDEO_ID.fullmatch(self.video_id) or not self.title:
            raise ValueError("Choose a valid video and title.")
        if type(self.duration) is not int or self.duration <= 0:
            raise ValueError("Enter the duration of this video.")
        if not self.cues or self.cues[-1].start_ms >= self.duration * 1000:
            raise ValueError("Check the video duration. A caption starts beyond the end of the video.")
        if any(c.end_ms and c.end_ms > self.duration * 1000 + 2000 for c in self.cues):
            raise ValueError("A caption extends beyond this video. Check the source or duration.")

    def metadata(self) -> dict:
        return {"video_id": self.video_id, "title": self.title, "channel": self.channel,
                "duration_sec": self.duration, "language": self.language, "caption_kind": self.kind,
                "track": self.track, "tracks": self.available, "chapters": self.chapters,
                "playable_in_embed": self.playable}

    def preview(self) -> dict:
        return {**self.metadata(), "cues": [
            {"start_ms": cue.start_ms, "end_ms": cue.end_ms, "boundary_ms": boundary, "text": cue.text}
            for cue, boundary in self.intervals()
        ]}

    def intervals(self):
        """For start-only transcripts, conservatively bound a passage by the next start."""
        for index, cue in enumerate(self.cues):
            after = self.cues[index + 1] if index + 1 < len(self.cues) else None
            yield cue, cue.end_ms or (after.start_ms if after else self.duration * 1000)

    def select(self, start: int = 0, end: int | None = None, limit: int | None = None) -> Selection:
        if end is None:
            end = self.duration
        if type(start) is not int or type(end) is not int or not 0 <= start < end <= self.duration:
            raise ValueError("Choose a valid range within this video.")
        # No words are silently moved across a time boundary. Exclude partial cues.
        chosen = tuple(c for c, bound in self.intervals() if start * 1000 <= c.start_ms < end * 1000
                       and (end == self.duration or bound <= end * 1000))
        if not chosen:
            raise ValueError("No full captions in this range. Widen your selection.")
        return Selection(self, start, end, chosen, token_budget.input_limit(limit, "GRASP_YOUTUBE_INPUT_LIMIT"))


def pasted(body: dict) -> Video:
    """No metadata lookup, external tools or provider calls for a pasted transcript."""
    identifier = video_id(body.get("url"))
    title = body.get("title", "")
    if not isinstance(title, str):
        raise ValueError("Enter a title for this video.")
    cues = parse(body.get("transcript"))
    duration = body.get("duration_sec")
    if duration is None and cues[-1].end_ms is not None:
        duration = math.ceil(max(c.end_ms for c in cues) / 1000)
    return Video(identifier, " ".join(title.split())[:240] or f"YouTube · {identifier}", "", duration,
                 cues, "auto", "pasted")


@dataclass(frozen=True)
class Selection:
    video: Video
    start: int
    end: int
    cues: tuple[Cue, ...]
    limit: int | None

    @property
    def full(self) -> bool:
        return self.start == 0 and self.end == self.video.duration

    @property
    def lesson_id(self) -> str:
        suffix = "" if self.full else f"-{self.start}-{self.end}"
        return "yt-" + self.video.video_id + suffix

    @property
    def transcript(self) -> str:
        return "\n".join(cue.line() for cue in self.cues)

    @property
    def model_text(self) -> str:
        # Absolute seconds preserve every cue with less punctuation than [H:MM:SS].
        return "\n".join(f"{cue.second} {cue.text}" for cue in self.cues)

    @cached_property
    def anchors(self) -> list[int]:
        """Eligible answer timestamps. Leave room to pause before the answer."""
        return sorted({c.second for c in self.cues if self.start + 4 <= c.second < self.end})

    @cached_property
    def pause_plan(self) -> tuple[int, int]:
        """Use teaching time, available text and real timestamps to set a question budget."""
        if not self.anchors:
            return 0, 4
        coverage = self.coverage()
        seconds = self.end - self.start
        # A long timestamp gap in pasted paragraphs is not necessarily silence.
        if coverage["percent"] is not None:
            seconds -= sum(end - start for start, end in coverage["gaps"])
        minutes = max(0, seconds) / 60
        target = 1 + sum(minutes >= step for step in (10, 20, 26, 40, 50, 75, 100))
        # Avoid demanding eight distinct mechanisms from a sparse two-hour recording.
        text_chars = sum(len(c.text) for c in self.cues)
        target = min(target, max(1, text_chars // 1000))
        gap = min(120, max(4, seconds // (3 * (target + 1))))
        previous, count = None, 0
        for second in self.anchors:
            if previous is None or second - previous >= gap:
                previous = second
                count += 1
                if count == target:
                    break
        return count, gap if count > 1 else 4

    def pause_count(self) -> int:
        return self.pause_plan[0]

    def coverage(self) -> dict:
        """Use the union of caption intervals, never the sum of overlapping durations."""
        start_ms, end_ms = self.start * 1000, self.end * 1000
        cursor, covered = start_ms, 0
        gaps = []
        timed = True
        for cue in self.cues:
            if cue.start_ms - cursor >= 45_000:
                gaps.append([cursor // 1000, cue.second])
            if cue.end_ms is None:
                timed = False
            right = min(end_ms, cue.end_ms or cue.start_ms)
            covered += max(0, right - max(cursor, cue.start_ms))
            cursor = max(cursor, right)
        if end_ms - cursor >= 45_000:
            gaps.append([cursor // 1000, self.end])
        partial = sum(1 for c, bound in self.video.intervals() if
                      (c.start_ms < start_ms < bound or
                       (self.end < self.video.duration and c.start_ms < end_ms < bound)))
        return {"count": len(self.cues), "first": self.cues[0].second,
                "last": math.ceil(cursor / 1000), "gaps": gaps, "partial": partial,
                "unreadable": any("\ufffd" in c.text for c in self.cues),
                "percent": round(100 * covered / (end_ms - start_ms)) if timed else None}


def _required_text(record: dict, key: str) -> str:
    value = record.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError("The model returned an incomplete question. Review the transcript and retry.")
    return value.strip()


def validate_plan(selection: Selection, plan: dict) -> tuple[list[dict], dict]:
    """Use real caption times and local IDs. Model output never determines filenames."""
    if not isinstance(plan, dict):
        raise ValueError("The model returned an invalid video lesson.")
    raw = plan.get("stops")
    anchors = set(selection.anchors)
    if not isinstance(raw, list) or len(raw) != selection.pause_count():
        raise ValueError("The model did not return the required number of prediction questions.")
    stops = []
    previous = selection.start
    for index, item in enumerate(raw, 1):
        if not isinstance(item, dict):
            raise ValueError("Invalid prediction question.")
        reveal = item.get("reveal_sec")
        if isinstance(reveal, str) and re.fullmatch(r"\d{1,9}", reveal):
            reveal = int(reveal)
        if type(reveal) is not int or reveal not in anchors:
            raise ValueError(f"Prediction {index} does not match a caption in the chosen range.")
        evidence = " ".join(_required_text(item, "evidence").split())
        if not any(c.second == reveal and evidence in c.text and len(evidence) >= min(8, len(c.text))
                   for c in selection.cues):
            raise ValueError(f"Prediction {index} quotes text missing at {clock(reveal)}. No lesson was saved.")
        if index > 1 and reveal - previous < selection.pause_plan[1]:
            raise ValueError("The model placed prediction points too close together or out of order.")
        when = max(previous + 1, reveal - 5)
        if reveal - when < 3:
            raise ValueError("The model selected overlapping or out-of-order prediction points.")
        stops.append({
            "id": f"stop-{index}", "time_sec": when, "time_label": clock(when),
            "reveal_sec": reveal, "evidence": evidence,
            "short_title": _required_text(item, "short_title")[:72], "kind": "pre-reveal",
            "prompt_md": _required_text(item, "prompt_md"), "rubric": _required_text(item, "rubric"),
            "perde0_title": str(item.get("perde0_title") or "First intuition")[:100],
            "perde0_md": _required_text(item, "perde0_md"),
        })
        previous = reveal
    boss = plan.get("boss")
    phases = boss.get("phases") if isinstance(boss, dict) else None
    if not isinstance(phases, list) or len(phases) != 3 or not all(isinstance(p, dict) for p in phases):
        raise ValueError("The final challenge needs three complete phases.")
    return stops, {"title": _required_text(boss, "title"), "phases": [
        {"id": f"phase-{i}", "title": _required_text(p, "title")[:120],
         "bloom_label": str(p.get("bloom_label") or f"Phase {i}")[:80],
         "prompt_md": _required_text(p, "prompt_md"), "rubric": _required_text(p, "rubric"),
         "placeholder": str(p.get("placeholder") or "Explain your reasoning.")[:180]}
        for i, p in enumerate(phases, 1)
    ]}
