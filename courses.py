"""Local course plans for page-addressed PDFs and ordered YouTube playlists."""
from __future__ import annotations

import json
import re
import secrets
import shutil
import tempfile
import unicodedata
import uuid
from pathlib import Path

import compiler
import video_source
from pdf_source import MAX_CHARS as MAX_TEXT, TYPES, Selection, input_limit, page_text, review_flags

_HEADING = re.compile(
    r"^(chapter|unit|part|section|lecture|week|module|bolum|unite|kisim|ders|hafta|modul)"
    r"\s+(\d{1,3}|[ivxlcdm]{1,6})\b|^(\d{1,3})\.\s*(bolum|unite|ders|hafta)\b"
)
_COURSE_ID = re.compile(r"course-[0-9a-f]{20}")


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text.lower().replace("ı", "i")).encode("ascii", "ignore").decode()


def _title(value: object) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:140]


def clean_pages(raw: object) -> list[str]:
    if not isinstance(raw, list) or not raw or not all(isinstance(p, str) for p in raw):
        raise ValueError("Expected a list of PDF pages.")
    pages = [page.replace("\x00", "").strip() for page in raw]
    if not any(pages):
        raise ValueError("No selectable text found. Try a text PDF or paste your notes.")
    return pages


def _headings(pages: list[str]) -> dict[int, str]:
    # Scan the opening lines only. A running header can recur on dozens of pages.
    result = {}
    seen = set()
    for number, page in enumerate(pages, 1):
        lines = [line.strip() for line in page[:650].splitlines() if line.strip()][:5]
        candidates = []
        for i, line in enumerate(lines):
            match = _HEADING.match(_plain(line))
            if not match or len(line) > 125 or re.search(r"\.{2,}\s*\d+\s*$", line):
                continue
            key = (match[1] or match[4], match[2] or match[3])
            if len(line) <= len(match[0]) + 2 and i + 1 < len(lines) and len(lines[i + 1]) < 85:
                line += " · " + lines[i + 1]
            candidates.append((key, line))
        if len(candidates) == 1:
            key, label = candidates[0]
            if key not in seen:
                result[number] = label
                seen.add(key)
    return result


def inspect_pages(raw: object, *, name: str = "", outline: object = None,
                  landscape: bool = False, engine: str = "PDF.js") -> dict:
    """Suggest an editable type and chapter starts. No model or persistent writes."""
    pages = clean_pages(raw)
    length = len(pages)
    headings = _headings(pages)
    bookmarks = {}
    if isinstance(outline, list):
        for item in outline:
            if not isinstance(item, dict):
                continue
            page, label = item.get("start"), _title(item.get("title"))
            if type(page) is int and 1 <= page <= length and label and pages[page - 1]:
                bookmarks.setdefault(page, label)
    starts = bookmarks if len(bookmarks) >= 2 else headings
    intro = _plain(name.replace("_", " ").replace("-", " ") + "\n" + "\n".join(pages[:8])[:18000])
    tail = _plain("\n".join(pages[-4:])[-12000:])
    labels = _plain("\n".join(headings.values()) + "\n" + "\n".join(bookmarks.values()))
    sparse = sum(len(p) for p in pages) / length < 650
    paper = re.search(r"\b(abstract|ozet)\b", intro) and (
        re.search(r"\b(doi|keywords|anahtar kelimeler|arxiv)\b|10\.\d{4,9}/", intro)
        or re.search(r"\b(references|bibliography|kaynakca)\b", tail)
    )
    textbook = re.search(r"\b(isbn|textbook|ders kitabi)\b", intro)
    chapters = len(re.findall(r"\b(chapter|bolum|unite)\b", labels))
    lectures = re.search(r"\b(lecture|week|hafta|ders not\w*|lecture notes)\b", labels + "\n" + intro[:1200])
    contents = re.search(r"\b(table of contents|icindekiler|contents)\b", intro)
    if textbook:
        kind = "book"
    elif paper:
        kind = "paper"
    elif re.search(r"\b(slides?|slayt\w*|sunum\w*|powerpoint)\b", intro[:700]) or (
        length >= 5 and sparse and (landscape or sum("•" in p for p in pages) >= length / 2)
    ):
        kind = "slides"
    elif lectures:
        kind = "notes"
    elif chapters >= 2 or (contents and (len(starts) >= 2 or length >= 45)):
        kind = "book"
    else:
        kind = "notes"

    sizes = [len(page_text(i, text)) for i, text in enumerate(pages, 1)]
    # Keep natural chapters intact when they fit. Page windows are a fallback
    # for documents without enough structure to find boundaries.
    sections = []
    used = 0
    page_window = 32 if kind == "slides" else 24
    for i, size in enumerate(sizes, 1):
        if not size:
            continue
        window_full = len(starts) < 2 and sections and i - sections[-1]["start"] >= page_window
        if not sections or i in starts or used + size > MAX_TEXT or window_full:
            sections.append({"start": i, "title": starts.get(i, f"Section {len(sections) + 1}")})
            used = 0
        used += size
    sections[0]["start"] = 1
    recommended = len(sections) > 1 and (
        kind == "book" or len(starts) >= 2 or sum(sizes) > MAX_TEXT or length > page_window
    )
    return {
        "pages": pages, "sizes": sizes, "engine": engine, "document_type": kind,
        "mode": "course" if recommended else "single", "chapters": sections,
        "max_text": MAX_TEXT, "has_headings": bool(starts),
        "flags": review_flags(dict(enumerate(pages, 1))),
    }


def selection(pages: list[str], start: int, end: int) -> str:
    if type(start) is not int or type(end) is not int or not 1 <= start <= end <= len(pages):
        raise ValueError("Select a valid page range.")
    text = "".join(page_text(i, pages[i - 1]) for i in range(start, end + 1))
    if not text:
        raise ValueError(f"No readable text on pages {start}–{end}. Merge or change the range.")
    if len(text) > MAX_TEXT:
        if start == end:
            raise ValueError(f"Page {start} is too long for one lesson. Paste a shorter excerpt.")
        raise ValueError(f"Pages {start}–{end} contain too much text for one lesson. Split this section.")
    return text


def _root() -> Path:
    return compiler.DATA_DIR / ".courses"


def _path(course_id: str) -> Path:
    if not isinstance(course_id, str) or not _COURSE_ID.fullmatch(course_id):
        raise ValueError("Invalid course.")
    return _root() / course_id


def create(body: dict) -> dict:
    """Commit a complete plan and independent local sections, never the raw PDF."""
    pages = clean_pages(body.get("pages"))
    kind, title = body.get("document_type"), _title(body.get("title"))
    if not isinstance(kind, str) or kind not in TYPES or not title:
        raise ValueError("Choose a document type and a title.")
    starts = body.get("chapters")
    if not isinstance(starts, list) or not starts or len(starts) > len(pages):
        raise ValueError("Choose at least one chapter.")
    rooms = body.get("num_rooms", 4)
    if type(rooms) is not int or not 2 <= rooms <= 6:
        raise ValueError("Choose between 2 and 6 rooms.")
    cid = "course-" + secrets.token_hex(10)
    chapters = []
    for i, row in enumerate(starts, 1):
        if not isinstance(row, dict) or not _title(row.get("title")):
            raise ValueError("Give each chapter a title.")
        start = row.get("start")
        if type(start) is not int or (i == 1 and start != 1) or not 1 <= start <= len(pages):
            raise ValueError("Chapter starts must be valid page numbers beginning at 1.")
        if chapters:
            if chapters[-1]["start"] >= start:
                raise ValueError("Chapter starts must be in ascending order.")
            chapters[-1]["end"] = start - 1
        chapters.append({"number": i, "title": _title(row["title"]), "start": start, "end": len(pages),
                         "lesson_id": f"{cid}-{i}"})
    course = {
        "id": cid, "mode": "course", "title": title, "document_type": kind,
        "subject": compiler.lesson_subject({"title": title}), "num_rooms": rooms,
        "page_count": len(pages), "chapters": chapters,
    }
    _root().mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=_root()) as temp:
        draft = Path(temp) / "plan"
        draft.mkdir()
        for chapter in chapters:
            selection(pages, chapter["start"], chapter["end"])
            # Physical pages are data, so a literal "[p. 3]" in a book cannot move a boundary.
            chapter_pages = pages[chapter["start"] - 1:chapter["end"]]
            (draft / f"{chapter['number']}.json").write_text(
                json.dumps(chapter_pages, ensure_ascii=False), encoding="utf-8")
        (draft / "course.json").write_text(json.dumps(course, ensure_ascii=False), encoding="utf-8")
        draft.rename(_path(cid))
    return course


def playlist_course_id(identifier: str) -> str:
    # Re-importing a list opens its existing course without duplicating lessons or progress.
    reference = "https://www.youtube.com/playlist?list=" + identifier
    return "course-" + uuid.uuid5(uuid.NAMESPACE_URL, reference).hex[:20]


def saved_playlist(identifier: str) -> dict | None:
    cid = playlist_course_id(identifier)
    return load(cid) if (_path(cid) / "course.json").is_file() else None


def create_playlist(source: video_source.Playlist) -> dict:
    cid = playlist_course_id(source.playlist_id)
    with compiler._lesson_lock("playlist:" + cid):
        if _path(cid).is_dir():
            return load(cid)
        course = {**source.preview(), "id": cid, "mode": "course",
                  "document_type": "playlist", "subject": compiler.lesson_subject({"title": source.title})}
        _root().mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=_root()) as temp:
            draft = Path(temp) / "plan"
            draft.mkdir()
            (draft / "course.json").write_text(json.dumps(course, ensure_ascii=False), encoding="utf-8")
            draft.rename(_path(cid))
        return course


def load(course_id: str) -> dict:
    try:
        return json.loads((_path(course_id) / "course.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ValueError("Course not found.") from None


def list_courses(lessons: list[dict]) -> list[dict]:
    by_id = {item["id"]: item for item in lessons}
    out = []
    for path in sorted(_root().glob("course-*/course.json")):
        try:
            course = load(path.parent.name)
        except ValueError:
            continue
        for chapter in course["chapters"]:
            saved = by_id.get(chapter["lesson_id"])
            chapter["ready"] = bool(saved)
            chapter["mastered"] = bool(saved and saved["boss_defeated"])
            if course["document_type"] == "playlist":
                chapter["stops_passed"] = saved["stops_passed"] if saved else 0
                chapter["stops_total"] = saved["stops_total"] if saved else 0
                continue
            chapter["rooms_cleared"] = saved["rooms_cleared"] if saved else 0
            chapter["rooms_total"] = saved["rooms_total"] if saved else course["num_rooms"]
        course["completed"] = sum(ch["mastered"] for ch in course["chapters"])
        course["boss_defeated"] = course["completed"] == len(course["chapters"])
        out.append(course)
    return out


def chapter_info(cid: str, number: int) -> tuple[dict, dict]:
    course = load(cid)
    if course["document_type"] == "playlist":
        raise ValueError("Open a video preview for this playlist.")
    if type(number) is not int or not 1 <= number <= len(course["chapters"]):
        raise ValueError("Select an existing chapter.")
    return course, course["chapters"][number - 1]


def _chapter_pages(cid: str, chapter: dict) -> list[str]:
    path = _path(cid) / f"{chapter['number']}.json"
    first, last = chapter["start"], chapter["end"]
    if path.is_file():
        pages = clean_pages(json.loads(path.read_text(encoding="utf-8")))
        if len(pages) != last - first + 1:
            raise ValueError("Stored page count changed. Reimport this PDF.")
        return pages
    # Older plans used form-like page markers and omitted blanks.
    text = path.with_suffix(".txt").read_text(encoding="utf-8")
    pages = [""] * (last - first + 1)
    markers = list(re.finditer(r"(?m)^\[p\. (\d+)\]\n", text))
    previous = first - 1
    for i, marker in enumerate(markers):
        number = int(marker[1])
        if not previous < number <= last:
            raise ValueError("Ambiguous stored page boundaries. Reimport this PDF.")
        end = markers[i + 1].start() if i + 1 < len(markers) else len(text)
        pages[number - first] = text[marker.end():end].strip()
        previous = number
    return clean_pages(pages)


def pdf_selection(body: dict) -> Selection:
    """Resolve both the preview and the compile request against the same page boundaries."""
    if not isinstance(body, dict):
        raise ValueError("Expected a PDF selection.")
    common = {"start", "limit", "text_only", "detailed", "num_rooms"}
    if "course_id" in body:
        if set(body) - common - {"course_id", "number", "end", "copy"}:
            raise ValueError("Only saved pages can be used for this chapter.")
        cid = body["course_id"]
        course, chapter = chapter_info(cid, body.get("number"))
        start, end = body.get("start", chapter["start"]), body.get("end", chapter["end"])
        if (type(start) is not int or type(end) is not int
                or not chapter["start"] <= start <= end <= chapter["end"]):
            raise ValueError("Choose pages within this chapter.")
        if type(body.get("copy", False)) is not bool:
            raise ValueError("Invalid copy option.")
        if not body.get("copy") and (start != chapter["start"] or end != chapter["end"]):
            raise ValueError("Save a smaller range as a separate lesson.")
        pages = _chapter_pages(cid, chapter)[start - chapter["start"]:end - chapter["start"] + 1]
        title, name = chapter["title"], course["title"]
        kind, rooms = course["document_type"], body.get("num_rooms", course["num_rooms"])
    else:
        if set(body) - common - {"title", "pages", "document_type"}:
            raise ValueError("Unexpected PDF selection options.")
        title = _title(body.get("title"))
        pages = clean_pages(body.get("pages"))
        kind, rooms = body.get("document_type"), body.get("num_rooms", 4)
        start = body.get("start", 1)
        if type(start) is not int or start < 1:
            raise ValueError("Choose a valid starting page.")
        end, name = start + len(pages) - 1, title
    if not title or not isinstance(kind, str) or kind not in TYPES:
        raise ValueError("Choose a title and document type.")
    if (type(rooms) is not int or not 2 <= rooms <= 6 or type(body.get("text_only", False)) is not bool
            or type(body.get("detailed", False)) is not bool):
        raise ValueError("Invalid lesson settings.")
    label = f"p. {start}" if start == end else f"pp. {start}–{end}"
    source = Selection(title, f"{name} · {label}", TYPES[kind], rooms, dict(enumerate(pages, start)),
                       input_limit(body.get("limit")), body.get("text_only", False), body.get("detailed", False))
    size = len(source.text)
    if not size or size > MAX_TEXT:
        raise ValueError("Select a smaller range with readable text.")
    return source


def open_chapter(cid: str, number: int, *, source: Selection | None = None, cancel_event=None, on_stage=None) -> dict:
    """Serialise duplicate opens without blocking reads or other chapter jobs."""
    course, chapter = chapter_info(cid, number)
    lid = chapter["lesson_id"]
    with compiler._lesson_lock("generate:" + lid):
        if cancel_event and cancel_event.is_set():
            raise compiler.CompileCancelledError("Compilation cancelled.")
        try:
            return compiler.load_lesson(lid)
        except FileNotFoundError:
            pass
        source = source or pdf_selection({"course_id": cid, "number": number})
        return compiler.compile_room_lesson(
            topic=source.topic, pdf=source,
            vault_folder=course["title"], cancel_event=cancel_event, on_stage=on_stage,
            course_chapter={**chapter, "course_id": cid, "course_title": course["title"],
                            "document_type": TYPES[course["document_type"]]},
        )


def delete(cid: str) -> None:
    """Remove only this course and its server-assigned child lessons."""
    course = load(cid)
    if course["document_type"] == "playlist":
        # A video can also be a standalone lesson and belong to several playlists.
        shutil.rmtree(_path(cid))
        return
    for i in range(1, len(course["chapters"]) + 1):
        child = compiler.DATA_DIR / f"{cid}-{i}"
        if child.is_dir() and not child.is_symlink():
            shutil.rmtree(child)
    shutil.rmtree(_path(cid))
