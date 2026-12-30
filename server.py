#!/usr/bin/env python3
"""Grasp (Grasp of Knowledge) — Local web server (port 8765, LAN-enabled for iPhone QR)."""
from __future__ import annotations

import argparse
import base64
import importlib.util
import json
import mimetypes
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import compiler
import courses
import pdf_source
import token_budget
import video_source

PDF_NATIVE_BYTES = 256 * 1024 * 1024
PDF_TEXT_BYTES = 64 * 1024 * 1024

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
PORT = int(os.environ.get("GRASP_PORT", "8765"))
CSRF_TOKEN = secrets.token_urlsafe(24)

_JOBS_LOCK = threading.Lock()
_JOBS: dict[str, dict] = {}
_PREVIEWS_LOCK = threading.Lock()
_VIDEO_PREVIEWS: dict[str, tuple[float, video_source.Video | video_source.Playlist]] = {}
_PREVIEW_TTL = 30 * 60
_LOOPBACK_IPS = {"127.0.0.1", "::1"}
_LOOPBACK_HOST_RE = re.compile(r"^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$", re.IGNORECASE)


class PayloadTooLargeError(ValueError):
    """Raised when an incoming HTTP JSON body exceeds the route's size cap."""


def _video_preview(*, source: video_source.Video | video_source.Playlist | None = None, key: str = ""):
    """Keep a bounded, opaque snapshot. Never trust client-supplied cues at compile time."""
    now = time.monotonic()
    with _PREVIEWS_LOCK:
        for expired in [k for k, (until, _) in _VIDEO_PREVIEWS.items() if until <= now]:
            del _VIDEO_PREVIEWS[expired]
        if source is not None:
            while len(_VIDEO_PREVIEWS) >= 16:
                del _VIDEO_PREVIEWS[next(iter(_VIDEO_PREVIEWS))]
            key = secrets.token_urlsafe(24)
            _VIDEO_PREVIEWS[key] = (now + _PREVIEW_TTL, source)
            return key
        if not isinstance(key, str) or key not in _VIDEO_PREVIEWS:
            raise ValueError("This preview has expired. Preview the video again to continue.")
        return _VIDEO_PREVIEWS[key][1]


def _video_selection(body: dict) -> video_source.Selection:
    if not isinstance(body, dict) or body.keys() - {"preview_id", "start_sec", "end_sec", "limit"}:
        raise ValueError("Choose a time range from your video preview.")
    source = _video_preview(key=body.get("preview_id"))
    if not isinstance(source, video_source.Video):
        raise ValueError("Choose a video from the playlist first.")
    return source.select(body.get("start_sec", 0), body.get("end_sec"), body.get("limit"))


def _video_job_args(body: dict) -> dict:
    if not isinstance(body, dict):
        raise ValueError("Invalid video request.")
    folder = str(body.pop("vault_folder", "")).strip()
    if "preview_id" in body:
        selection = _video_selection(body)
        return {"video_url": selection.video.video_id, "vault_folder": folder, "selection": selection}
    # Original URL-only clients can still create a full lesson. A range always needs a preview.
    if body.keys() - {"url", "limit"}:
        raise ValueError("Preview this video before choosing a range.")
    return {"video_url": compiler.extract_video_id(body.get("url")), "vault_folder": folder,
            "limit": token_budget.input_limit(body.get("limit"), "GRASP_YOUTUBE_INPUT_LIMIT")}


def _sanitize_question(q: dict | None) -> dict | None:
    if not isinstance(q, dict):
        return None
    return {k: v for k, v in q.items() if k != "rubric"}


def _sanitize_room_progress(rp: dict | None) -> dict:
    rp = rp or {}
    return {
        "cleared": bool(rp.get("cleared", False)),
        "active_question": _sanitize_question(rp.get("active_question")),
        "burned": [
            {k: v for k, v in b.items() if k != "rubric"}
            for b in (rp.get("burned") or [])
            if isinstance(b, dict)
        ],
        "cleared_attempt": _sanitize_question(rp.get("cleared_attempt")),
    }


def _sanitize_state_for_client(state: dict) -> dict:
    out = dict(state or {})
    if "room_progress" in out and isinstance(out["room_progress"], dict):
        out["room_progress"] = {
            rid: _sanitize_room_progress(rp)
            for rid, rp in out["room_progress"].items()
        }
    return out


def _ensure_room_progress(lesson: dict, room_id: str) -> dict:
    rp_map = lesson["state"].setdefault("room_progress", {})
    rp = rp_map.get(room_id)
    if not isinstance(rp, dict):
        rp = {
            "cleared": False,
            "active_question": None,
            "burned": [],
            "cleared_attempt": None,
        }
        rp_map[room_id] = rp
    rp.setdefault("cleared", False)
    rp.setdefault("active_question", None)
    rp.setdefault("burned", [])
    rp.setdefault("cleared_attempt", None)
    return rp


def _first_uncleared_room_idx(lesson: dict) -> int:
    rooms = lesson.get("rooms") or []
    rp_map = lesson.get("state", {}).get("room_progress") or {}
    for i, r in enumerate(rooms):
        if not rp_map.get(r["id"], {}).get("cleared", False):
            return i
    return len(rooms)


def _is_room_unlocked(lesson: dict, room_id: str) -> bool:
    rooms = lesson.get("rooms") or []
    frontier = _first_uncleared_room_idx(lesson)
    for i, r in enumerate(rooms):
        if r["id"] == room_id:
            return i <= frontier
    return False


def _all_rooms_cleared(lesson: dict) -> bool:
    rooms = lesson.get("rooms") or []
    if not rooms:
        return False
    rp_map = lesson.get("state", {}).get("room_progress") or {}
    return all(rp_map.get(r["id"], {}).get("cleared", False) for r in rooms)


def sanitize_lesson_for_client(lesson: dict) -> dict:
    """Strip hidden rubrics & locked-room payloads so answers are never leaked in DevTools."""
    mode = lesson.get("mode", "video")
    frontier = _first_uncleared_room_idx(lesson) if mode == "rooms" else 0
    rp_map = lesson.get("state", {}).get("room_progress") or {}
    rooms_out = []
    for idx, rm in enumerate(lesson.get("rooms") or []):
        unlocked = idx <= frontier
        rp = rp_map.get(rm["id"]) or {}
        entry = {
            "id": rm["id"],
            "index": rm.get("index", idx + 1),
            "short_title": rm.get("short_title") or rm["title"],
            "title": rm["title"],
            "subtitle": rm.get("subtitle", ""),
            "locked": not unlocked,
            "cleared": bool(rp.get("cleared", False)),
            "burned_count": len(rp.get("burned") or []),
        }
        if unlocked:
            entry["lesson_md"] = rm.get("lesson_md", "")
            if rm.get("source_evidence") and not rp.get("active_question"):
                entry["source_evidence"] = rm["source_evidence"]
            entry["visual"] = rm.get("visual")
            v_spec = compiler.validate_visual_spec(rm.get("visual_spec"))
            if v_spec is not None:
                entry["visual_spec"] = v_spec
            if rm.get("animation"):
                entry["animation"] = rm.get("animation")
        if rm.get("rigor_label"):
            entry["rigor_label"] = rm["rigor_label"]
        rooms_out.append(entry)

    out = {
        "id": lesson["id"],
        "mode": mode,
        "video_id": lesson.get("video_id"),
        "title": lesson["title"],
        "short_name": lesson.get("short_name", lesson["title"]),
        "subtitle": lesson.get("subtitle", ""),
        "source_ref": lesson.get("source_ref", ""),
        "rigor_label": lesson.get("rigor_label", ""),
        "pass_threshold": int(lesson.get("pass_threshold", 8)),
        "duration_sec": lesson.get("duration_sec", 0),
        "content_start_sec": lesson.get("content_start_sec", 0),
        "content_end_sec": lesson.get("content_end_sec", lesson.get("duration_sec", 0)),
        "has_transcript": mode == "video" and (compiler.DATA_DIR / lesson["id"] / "transcript.txt").is_file(),
        "vault_folder": lesson.get("vault_folder", "General"),
        "lan_url": f"http://{compiler.get_lan_ip()}:{PORT}/m/{lesson['id']}",
        "stops": [
            {k: v for k, v in st.items() if k not in {"rubric", "reveal_sec", "evidence"}}
            for st in lesson.get("stops", [])
        ],
        "rooms": rooms_out,
        "boss": {
            "title": lesson["boss"]["title"],
            "phases": [
                {k: v for k, v in ph.items() if k != "rubric"}
                for ph in lesson["boss"].get("phases", [])
            ],
        },
        "state": _sanitize_state_for_client(lesson["state"]),
    }
    if lesson.get("course_chapter"):
        out["course_chapter"] = lesson["course_chapter"]
    # A locally inferred lab must respect the original Text only selection too.
    if mode == "rooms":
        out["auto_labs"] = ((lesson.get("pdf_input") or {}).get("visuals", True)
                            and os.environ.get("GRASP_VISUALS", "auto").strip().lower() != "off")
    return out


def library_index() -> dict:
    lessons = compiler.list_lessons()
    return {"lessons": lessons, "samples": compiler.list_lessons(samples=True),
            "courses": courses.list_courses(lessons)}


class GraspHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        pass

    def _send_json(self, obj: object, status: int = 200) -> None:
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _send_file(self, path: Path) -> None:
        if not path.exists() or not path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        ctype = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        if path.suffix == ".mjs":
            ctype = "application/javascript"
        if ctype.startswith("text/") or ctype == "application/javascript":
            ctype += "; charset=utf-8"
        # Browsers seek within Manim clips using single byte-range requests.
        size = path.stat().st_size
        start, end = 0, size - 1
        video = path.suffix.lower() == ".mp4"
        requested = re.fullmatch(r"bytes=(\d{0,19})-(\d{0,19})", self.headers.get("Range", "")) if video else None
        if requested and any(requested.groups()):
            first, last = requested.groups()
            start = int(first) if first else max(0, size - int(last))
            if first and last:
                end = min(end, int(last))
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        if video:
            self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with path.open("rb") as fh:
            fh.seek(start)
            self.wfile.write(fh.read(end - start + 1))

    def _is_loopback_request(self) -> bool:
        client_ip = (self.client_address[0] if self.client_address else "").strip()
        if client_ip not in _LOOPBACK_IPS:
            return False
        host_hdr = (self.headers.get("Host") or "").strip()
        if not host_hdr or not _LOOPBACK_HOST_RE.match(host_hdr):
            return False
        return True

    def _require_same_origin(self) -> bool:
        """Reject cross-origin and opaque (`Origin: null`) POST requests."""
        host_hdr = (self.headers.get("Host") or "").strip().lower()
        origin = (self.headers.get("Origin") or "").strip()
        if origin:
            if origin.lower() == "null":
                self._send_json({"error": "Opaque-origin POST requests are rejected."}, 403)
                return False
            op = urllib.parse.urlparse(origin)
            if op.scheme not in ("http", "https") or not op.netloc or op.netloc.lower() != host_hdr:
                self._send_json({"error": "Cross-origin POST requests are rejected."}, 403)
                return False
            return True
        referer = (self.headers.get("Referer") or "").strip()
        if referer:
            rp = urllib.parse.urlparse(referer)
            if rp.netloc and host_hdr and rp.netloc.lower() != host_hdr:
                self._send_json({"error": "Cross-origin POST requests are rejected."}, 403)
                return False
        return True

    def _require_loopback_csrf(self) -> bool:
        if not self._is_loopback_request():
            self._send_json({"error": "Configuration changes are restricted to localhost."}, 403)
            return False
        tok = (self.headers.get("X-Grasp-Token") or "").strip()
        if not tok or not secrets.compare_digest(tok, CSRF_TOKEN):
            self._send_json({"error": "Missing or invalid local session token. Reload the page and retry."}, 403)
            return False
        return True

    def _send_index_html(self) -> None:
        idx_path = STATIC_DIR / "index.html"
        if not idx_path.exists():
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        html = idx_path.read_text(encoding="utf-8")
        if self._is_loopback_request():
            meta = f'<meta name="grasp-token" content="{CSRF_TOKEN}">\n'
            html = html.replace("</head>", meta + "</head>", 1)
        data = html.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _read_json(self, max_bytes: int = 512 * 1024) -> dict:
        n = int(self.headers.get("Content-Length", "0"))
        if n <= 0:
            return {}
        if n > max_bytes:
            raise PayloadTooLargeError(f"Request body exceeds limit ({max_bytes // 1024} KB).")
        raw = self.rfile.read(n)
        return json.loads(raw.decode("utf-8"))

    def _inspect_pdf(self, query: str) -> None:
        if self.headers.get_content_type() != "application/pdf":
            body = self._read_json(max_bytes=PDF_TEXT_BYTES)
            if not isinstance(body, dict):
                raise ValueError("Expected a PDF or extracted pages.")
            return self._send_json(courses.inspect_pages(
                body.get("pages"), name=str(body.get("name", "")), outline=body.get("outline"),
                landscape=body.get("landscape") is True,
            ))
        size = int(self.headers.get("Content-Length", "0"))
        if size > PDF_NATIVE_BYTES:
            raise PayloadTooLargeError("Use the browser PDF reader for this file.")
        name = urllib.parse.parse_qs(query).get("name", [""])[0]
        with tempfile.TemporaryDirectory() as temp:
            pdf = Path(temp) / "document.pdf"
            with pdf.open("wb") as stream:
                while size > 0:
                    chunk = self.rfile.read(min(size, 65536))
                    if not chunk:
                        raise ValueError("Incomplete PDF upload.")
                    stream.write(chunk)
                    size -= len(chunk)
            with pdf.open("rb") as stream:
                if b"%PDF-" not in stream.read(1024):
                    raise ValueError("This file does not appear to be a PDF.")
            pages, engine = compiler.extract_pdf_pages(pdf)
        if not pages:
            return self._send_json({"fallback": True})
        return self._send_json(courses.inspect_pages(pages, name=name, engine=engine))

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            return self._send_index_html()
        if path == "/api/pdf/readers":
            native = bool(shutil.which("pdftotext") or importlib.util.find_spec("pypdf"))
            return self._send_json({"native": native, "max_bytes": PDF_NATIVE_BYTES})
        if path.startswith("/static/"):
            rel = path[len("/static/"):]
            target = (STATIC_DIR / rel).resolve()
            if target.is_relative_to(STATIC_DIR.resolve()):
                return self._send_file(target)
            return self.send_error(403)
        if re.fullmatch(r"/m/[A-Za-z0-9_-]+", path):
            return self._send_file(STATIC_DIR / "mobile.html")

        # Serve captured frames, uploaded notebook photos & locally rendered Manim animations
        m_media = re.fullmatch(r"/media/([A-Za-z0-9_-]+)/(frames|notebook|manim)/([A-Za-z0-9_.-]+)", path)
        if m_media:
            lid, kind, fname = m_media.groups()
            target = (compiler.DATA_DIR / lid / kind / fname).resolve()
            if target.is_relative_to(compiler.DATA_DIR.resolve()):
                return self._send_file(target)
            return self.send_error(403)

        if path == "/api/config":
            info = compiler.get_provider_info()
            info["can_edit_config"] = self._is_loopback_request()
            return self._send_json(info)

        m_job = re.fullmatch(r"/api/jobs/([A-Za-z0-9_-]+)", path)
        if m_job:
            jid = m_job.group(1)
            with _JOBS_LOCK:
                job = _JOBS.get(jid)
                if not job:
                    return self._send_json({"error": "Job not found."}, 404)
                snap = {
                    "job_id": job["job_id"],
                    "kind": job["kind"],
                    "status": job["status"],
                    "stage": job["stage"],
                    "stage_idx": job["stage_idx"],
                    "stages": job["stages"],
                    "elapsed_sec": round((job["finished_at"] or time.monotonic()) - job["started_at"], 1),
                    "idle_sec": int(time.monotonic() - job.get("last_activity", job["started_at"])),
                    "error": job["error"],
                    "lesson": job["lesson"],
                }
            return self._send_json(snap)

        if path == "/api/lessons":
            return self._send_json(library_index())

        if path == "/api/reviews":
            params = urllib.parse.parse_qs(parsed.query)
            return self._send_json(compiler.review_queue(
                summary=params.get("summary") == ["1"], samples=params.get("library") == ["samples"]
            ))

        transcript = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/transcript", path)
        if transcript:
            try:
                lesson = compiler.load_lesson(transcript[1])
            except FileNotFoundError:
                return self._send_json({"error": "Lesson not found."}, 404)
            return self._send_json(compiler.watched_transcript(lesson))

        m_exp = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/export", path)
        if m_exp:
            try:
                lesson = compiler.load_lesson(m_exp.group(1))
                pkg = compiler.export_lesson_curriculum(lesson)
                raw = json.dumps(pkg, ensure_ascii=False, indent=2).encode("utf-8")
                slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", lesson["id"]).strip("-") or "lesson"
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Disposition", f'attachment; filename="{slug}.grasp.json"')
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(raw)
                return
            except FileNotFoundError:
                return self._send_json({"error": "Lesson not found."}, 404)

        m_les = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)", path)
        if m_les:
            try:
                lesson = compiler.load_lesson(m_les.group(1))
                return self._send_json(sanitize_lesson_for_client(lesson))
            except FileNotFoundError:
                return self._send_json({"error": "Lesson not found."}, 404)

        self.send_error(404)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if not self._require_same_origin():
            return

        try:
            if path == "/api/youtube/playlist/preview":
                body = self._read_json(max_bytes=16 * 1024)
                if not isinstance(body, dict) or set(body) != {"url"}:
                    raise ValueError("Paste a YouTube playlist link.")
                existing = courses.saved_playlist(video_source.playlist_id(body["url"]))
                if existing:
                    return self._send_json({**existing, "saved_course_id": existing["id"]})
                try:
                    playlist = compiler.fetch_youtube_playlist(body["url"])
                except RuntimeError as exc:
                    return self._send_json({"error": str(exc)}, 422)
                return self._send_json({**playlist.preview(), "preview_id": _video_preview(source=playlist)})

            if path == "/api/youtube/playlist/save":
                body = self._read_json(max_bytes=4096)
                if not isinstance(body, dict) or set(body) != {"preview_id"}:
                    raise ValueError("Save a playlist from its preview.")
                playlist = _video_preview(key=body.get("preview_id"))
                if not isinstance(playlist, video_source.Playlist):
                    raise ValueError("Preview a playlist first.")
                course = courses.create_playlist(playlist)
                return self._send_json({"course_id": course["id"]}, 201)

            if path == "/api/youtube/preview":
                body = self._read_json(max_bytes=12 * 1024 * 1024)
                if not isinstance(body, dict):
                    raise ValueError("Invalid preview request.")
                if "transcript" in body:
                    source = video_source.pasted(body)
                else:
                    identifier = compiler.extract_video_id(body.get("url"))
                    try:
                        source = compiler.fetch_youtube_source(identifier, body.get("track"))
                    except compiler.CaptionError as exc:
                        return self._send_json({**exc.metadata, "caption_error": str(exc)})
                    except RuntimeError as exc:
                        return self._send_json({"error": str(exc)}, 422)
                return self._send_json({**source.preview(), "preview_id": _video_preview(source=source)})

            if path == "/api/youtube/estimate":
                body = self._read_json(max_bytes=4096)
                suggest = isinstance(body, dict) and body.pop("suggest", False) is True
                return self._send_json(compiler.estimate_youtube(_video_selection(body), suggest=suggest))

            if path == "/api/pdf/inspect":
                return self._inspect_pdf(parsed.query)

            if path == "/api/pdf/estimate":
                source = courses.pdf_selection(self._read_json(max_bytes=PDF_TEXT_BYTES))
                _, usage = compiler.pdf_prompt(source)
                return self._send_json({**usage, "flags": pdf_source.review_flags(source.pages),
                                        "pages": source.pages})

            if path == "/api/courses":
                body = self._read_json(max_bytes=PDF_TEXT_BYTES)
                if not isinstance(body, dict):
                    raise ValueError("Expected a course plan.")
                return self._send_json({"course": courses.create(body)}, 201)

            remove = re.fullmatch(r"/api/courses/(course-[0-9a-f]{20})/delete", path)
            if remove:
                cid = remove[1]
                with _JOBS_LOCK:
                    if any(j.get("course_id") == cid and j["status"] == "running" for j in _JOBS.values()):
                        raise ValueError("Finish or cancel the chapter before deleting this course.")
                    courses.delete(cid)
                return self._send_json({"deleted": cid})

            if path == "/api/config":
                if not self._require_loopback_csrf():
                    return
                body = self._read_json(max_bytes=64 * 1024)
                info = compiler.save_provider_config(body)
                info["can_edit_config"] = True
                return self._send_json(info)

            if path == "/api/config/test":
                if not self._require_loopback_csrf():
                    return
                self._read_json(max_bytes=64 * 1024)
                return self._send_json(compiler.test_provider_connection())

            if path == "/api/lessons/import":
                body = self._read_json(max_bytes=2 * 1024 * 1024)
                try:
                    lesson = compiler.import_lesson_curriculum(body)
                except ValueError as exc:
                    return self._send_json({"error": str(exc)}, 400)
                return self._send_json({
                    "lesson": sanitize_lesson_for_client(lesson),
                    **library_index(),
                })

            if path in ("/api/jobs/compile-rooms", "/api/jobs/compile-chapter", "/api/jobs/compile-pdf"):
                is_chapter = path.endswith("compile-chapter")
                is_pdf = is_chapter or path.endswith("compile-pdf")
                body = self._read_json(max_bytes=4096 if is_chapter else PDF_TEXT_BYTES if is_pdf else 30 * 1024 * 1024)
                if not isinstance(body, dict):
                    raise ValueError("Expected lesson options.")
                cid = None
                gen_manim = False
                if is_pdf:
                    if is_chapter != ("course_id" in body):
                        raise ValueError("Choose a valid PDF or chapter.")
                    source = courses.pdf_selection(body)
                    num_rooms = source.rooms
                    if is_chapter:
                        cid, number = body["course_id"], body["number"]
                else:
                    topic = str(body.get("topic", "")).strip()
                    source_text = str(body.get("source_text", "")).strip()
                    source_name = str(body.get("source_name", "")).strip()
                    level = str(body.get("level", "")).strip()
                    folder = str(body.get("vault_folder", "")).strip()
                    num_rooms = int(body.get("num_rooms", 4) or 4)
                    gen_manim = body.get("generate_manim") is True and compiler.is_manim_enabled()
                    if gen_manim and not self._require_loopback_csrf():
                        return
                    pdf_b64 = str(body.get("source_pdf_b64", "")).strip()
                    pdf_bytes = None
                    if pdf_b64:
                        if "," in pdf_b64 and pdf_b64.startswith("data:"):
                            pdf_b64 = pdf_b64.split(",", 1)[1]
                        pdf_bytes = base64.b64decode(pdf_b64)
                        if len(pdf_bytes) > 20 * 1024 * 1024:
                            return self._send_json({"error": "PDF file exceeds the 20 MB limit."}, 400)
                    if not topic and not source_name:
                        return self._send_json({"error": "Enter a topic or attach a source file."}, 400)
                jid = f"job-{secrets.token_hex(6)}"
                cancel_ev = threading.Event()
                stages = [
                    "Preparing source material",
                    f"Compiling {max(2, min(6, num_rooms))} rooms, labs & Boss",
                    "Validating rubrics & visual schemas",
                ]
                if gen_manim and compiler.detect_manim_runner():
                    stages.append("Rendering local Manim concept animation")
                stages.append("Saving lesson")
                job_rec = {
                    "job_id": jid,
                    "kind": "rooms",
                    "course_id": cid,
                    "status": "running",
                    "stage": stages[0],
                    "stage_idx": 0,
                    "stages": stages,
                    "started_at": time.monotonic(),
                    "finished_at": None,
                    "error": "",
                    "lesson": None,
                    "cancel_event": cancel_ev,
                }
                with _JOBS_LOCK:
                    if is_chapter:
                        # Coalesce requests from multiple tabs and check for concurrent deletion.
                        courses.chapter_info(cid, number)
                        job_rec["number"] = number
                        job_rec["selection"] = (min(source.pages), max(source.pages),
                                                body.get("copy", False), source.text_only, source.limit,
                                                source.rooms, source.detailed)
                        for j in _JOBS.values():
                            if j.get("course_id") == cid and j.get("number") == number and j["status"] == "running":
                                if j.get("selection") != job_rec["selection"]:
                                    raise ValueError("A different selection is already compiling in this chapter.")
                                return self._send_json({"job_id": j["job_id"], "stages": stages}, 202)
                    _JOBS[jid] = job_rec

                def _run_rooms() -> None:
                    def _on_stage(msg: str, idx: int) -> None:
                        with _JOBS_LOCK:
                            job_rec["last_activity"] = time.monotonic()
                            job_rec["stage"] = msg
                            job_rec["stage_idx"] = idx
                    try:
                        if is_chapter and not body.get("copy"):
                            les = courses.open_chapter(cid, number, source=source, cancel_event=cancel_ev, on_stage=_on_stage)
                        elif is_pdf:
                            les = compiler.compile_room_lesson(topic=source.topic, pdf=source,
                                                               cancel_event=cancel_ev, on_stage=_on_stage)
                        else:
                            les = compiler.compile_room_lesson(
                                topic=topic, source_text=source_text, source_name=source_name,
                                source_pdf_bytes=pdf_bytes, num_rooms=num_rooms, level=level,
                                vault_folder=folder, generate_manim=gen_manim,
                                cancel_event=cancel_ev, on_stage=_on_stage,
                            )
                        with _JOBS_LOCK:
                            job_rec["lesson"] = sanitize_lesson_for_client(les)
                            job_rec["status"] = "done"
                            job_rec["stage"] = "Complete"
                            job_rec["stage_idx"] = len(stages)
                            job_rec["finished_at"] = time.monotonic()
                    except compiler.CompileCancelledError:
                        with _JOBS_LOCK:
                            job_rec["status"] = "cancelled"
                            job_rec["error"] = "Compilation cancelled."
                            job_rec["finished_at"] = time.monotonic()
                    except Exception as exc:
                        with _JOBS_LOCK:
                            job_rec["status"] = "error"
                            job_rec["error"] = str(exc)
                            job_rec["finished_at"] = time.monotonic()

                threading.Thread(target=_run_rooms, daemon=True).start()
                return self._send_json({"job_id": jid, "stages": stages}, 202)

            if path == "/api/jobs/compile-youtube":
                args = _video_job_args(self._read_json(max_bytes=64 * 1024))
                selection = args.get("selection")
                scope = selection.lesson_id if selection else "yt-" + args["video_url"]
                # A second tab can follow an identical job. Do not retain the raw captions in job history.
                options = (args["vault_folder"], args.get("limit"))
                if selection:
                    options += (selection.video.track, selection.limit, hash(selection.cues))
                jid = f"job-{secrets.token_hex(6)}"
                cancel_ev = threading.Event()
                stages = [
                    "Checking transcript and input budget",
                    "Creating predictions and final challenge",
                    "Checking caption timestamps and saving",
                ]
                job_rec = {
                    "job_id": jid,
                    "kind": "youtube",
                    "video_scope": scope,
                    "options": options,
                    "status": "running",
                    "stage": stages[0],
                    "stage_idx": 0,
                    "stages": stages,
                    "started_at": time.monotonic(),
                    "finished_at": None,
                    "error": "",
                    "lesson": None,
                    "cancel_event": cancel_ev,
                }
                with _JOBS_LOCK:
                    for other in _JOBS.values():
                        if other.get("video_scope") == scope and other["status"] == "running":
                            if other["cancel_event"].is_set() or other["options"] != options:
                                raise ValueError("This lesson is already being created. Wait for the current job.")
                            return self._send_json({"job_id": other["job_id"], "stages": stages}, 202)
                    _JOBS[jid] = job_rec

                def _run_yt() -> None:
                    def _on_stage(msg: str, idx: int) -> None:
                        with _JOBS_LOCK:
                            job_rec["last_activity"] = time.monotonic()
                            job_rec["stage"] = msg
                            job_rec["stage_idx"] = idx
                    try:
                        les = compiler.compile_youtube_lesson(**args, cancel_event=cancel_ev, on_stage=_on_stage)
                        result = sanitize_lesson_for_client(les)
                        with _JOBS_LOCK:
                            job_rec["lesson"] = result
                            job_rec["status"] = "done"
                            job_rec["stage"] = "Complete"
                            job_rec["stage_idx"] = len(stages)
                            job_rec["finished_at"] = time.monotonic()
                    except compiler.CompileCancelledError:
                        with _JOBS_LOCK:
                            job_rec["status"] = "cancelled"
                            job_rec["error"] = "Compilation cancelled."
                            job_rec["finished_at"] = time.monotonic()
                    except Exception as exc:
                        with _JOBS_LOCK:
                            job_rec["status"] = "error"
                            job_rec["error"] = str(exc)
                            job_rec["finished_at"] = time.monotonic()

                threading.Thread(target=_run_yt, daemon=True).start()
                return self._send_json({"job_id": jid, "stages": stages}, 202)

            m_jcancel = re.fullmatch(r"/api/jobs/([A-Za-z0-9_-]+)/cancel", path)
            if m_jcancel:
                jid = m_jcancel.group(1)
                with _JOBS_LOCK:
                    job = _JOBS.get(jid)
                    if not job:
                        return self._send_json({"error": "Job not found."}, 404)
                    job["cancel_event"].set()
                    if job["status"] == "running" and (job.get("course_id") or job.get("video_scope")):
                        # Keep deletion and a second job blocked until the worker unwinds.
                        job["stage"] = "Cancelling lesson"
                    elif job["status"] == "running":
                        job["status"] = "cancelled"
                        job["error"] = "Compilation cancelled."
                        job["finished_at"] = time.monotonic()
                return self._send_json({"job_id": jid, "status": "cancelled"})

            if path == "/api/compile":
                args = _video_job_args(self._read_json(max_bytes=64 * 1024))
                lesson = compiler.compile_youtube_lesson(**args)
                return self._send_json(sanitize_lesson_for_client(lesson))

            if path == "/api/compile-rooms":
                body = self._read_json(max_bytes=30 * 1024 * 1024)
                topic = str(body.get("topic", "")).strip()
                source_text = str(body.get("source_text", "")).strip()
                source_name = str(body.get("source_name", "")).strip()
                level = str(body.get("level", "")).strip()
                folder = str(body.get("vault_folder", "")).strip()
                num_rooms = int(body.get("num_rooms", 4) or 4)
                gen_manim = body.get("generate_manim") is True and compiler.is_manim_enabled()
                if gen_manim and not self._require_loopback_csrf():
                    return
                pdf_b64 = str(body.get("source_pdf_b64", "")).strip()
                pdf_bytes = None
                if pdf_b64:
                    if "," in pdf_b64 and pdf_b64.startswith("data:"):
                        pdf_b64 = pdf_b64.split(",", 1)[1]
                    pdf_bytes = base64.b64decode(pdf_b64)
                    if len(pdf_bytes) > 20 * 1024 * 1024:
                        return self._send_json({"error": "PDF file exceeds the 20 MB limit."}, 400)
                if not topic and not source_name:
                    return self._send_json({"error": "Enter a topic or attach a source file."}, 400)
                lesson = compiler.compile_room_lesson(
                    topic=topic,
                    source_text=source_text,
                    source_name=source_name,
                    source_pdf_bytes=pdf_bytes,
                    num_rooms=num_rooms,
                    level=level,
                    vault_folder=folder,
                    generate_manim=gen_manim,
                )
                return self._send_json(sanitize_lesson_for_client(lesson))

            m_review = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/reviews", path)
            if m_review:
                body = self._read_json(max_bytes=4096)
                try:
                    rated = compiler.rate_review(m_review.group(1), body)
                except FileNotFoundError:
                    return self._send_json({"error": "Lesson not found."}, 404)
                if not rated:
                    return self._send_json({"error": "This card is no longer due. Reopen review to refresh."}, 409)
                return self._send_json(compiler.review_queue(samples=compiler.is_sample(m_review.group(1))))

            m_reset_les = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/reset", path)
            if m_reset_les:
                lid = m_reset_les.group(1)
                try:
                    lesson = compiler.load_lesson(lid)
                except FileNotFoundError:
                    return self._send_json({"error": "Lesson not found."}, 404)
                lesson = compiler.reset_lesson_state(lesson)
                return self._send_json({
                    "lesson": sanitize_lesson_for_client(lesson),
                    **library_index(),
                })

            m_del_les = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/delete", path)
            if m_del_les:
                lid = m_del_les.group(1)
                if compiler.is_sample(lid):
                    return self._send_json({"error": "Reset a sample to clear its progress."}, 400)
                target = (compiler.DATA_DIR / lid).resolve()
                data_root = compiler.DATA_DIR.resolve()
                if target.parent != data_root or not target.exists():
                    return self._send_json({"error": "Lesson not found."}, 404)
                shutil.rmtree(target)
                return self._send_json({"deleted": lid, **library_index()})

            m_prog = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/progress", path)
            if m_prog:
                body = self._read_json()
                with compiler._lesson_lock(m_prog[1]):
                    lesson = compiler.load_lesson(m_prog.group(1))
                    start = lesson.get("content_start_sec", 0)
                    end = lesson.get("content_end_sec") or lesson.get("duration_sec") or 10**9
                    t = max(start, min(end, int(body.get("time_sec", 0))))
                    st = lesson["state"]
                    # Clamp max_watched_sec strictly to next unpassed stop
                    passed = st.get("passed_stops", {})
                    next_stop = next((s for s in lesson["stops"] if s["id"] not in passed), None)
                    cap = next_stop["time_sec"] if next_stop else end
                    st["max_watched_sec"] = min(cap, max(st.get("max_watched_sec", start), t))
                    if not next_stop and (
                        t >= end - min(5, (end - start) // 10) or bool(body.get("ended", False))
                    ):
                        st["video_completed"] = True
                    compiler.save_lesson(lesson)
                return self._send_json({"state": st})

            m_cap = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/capture", path)
            if m_cap:
                lesson = compiler.load_lesson(m_cap.group(1))
                body = self._read_json()
                t = max(0.0, float(body.get("time_sec", 0)))
                label = str(body.get("label", "")).strip() or f"Frame {compiler.format_ts(t)}"
                fname = f"{lesson['id']}-{int(t):04d}-{int(time.time() * 1000) % 10000}.jpg"
                out_path = compiler.DATA_DIR / lesson["id"] / "frames" / fname
                compiler.capture_frame(lesson["video_id"], t, out_path)
                rec = {
                    "filename": fname,
                    "url": f"/media/{lesson['id']}/frames/{fname}",
                    "time_sec": int(t),
                    "time_label": compiler.format_ts(t),
                    "label": label,
                }
                lesson["state"].setdefault("frames", []).append(rec)
                compiler.save_lesson(lesson)
                return self._send_json({"frame": rec, "frames": lesson["state"]["frames"]})

            m_del_f = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/frames/delete", path)
            if m_del_f:
                lesson = compiler.load_lesson(m_del_f.group(1))
                body = self._read_json()
                fname = str(body.get("filename", ""))
                lesson["state"]["frames"] = [
                    f for f in lesson["state"].get("frames", []) if f["filename"] != fname
                ]
                fp = compiler.DATA_DIR / lesson["id"] / "frames" / fname
                if fp.exists():
                    fp.unlink()
                compiler.save_lesson(lesson)
                return self._send_json({"frames": lesson["state"]["frames"]})

            m_stop = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/stops/([A-Za-z0-9_-]+)/submit", path)
            if m_stop:
                lid, sid = m_stop.groups()
                body = self._read_json()
                # Coalesce double submissions without blocking progress reads during grading.
                with compiler._lesson_lock("prediction:" + lid):
                    lesson = compiler.load_lesson(lid)
                    stop = next((s for s in lesson["stops"] if s["id"] == sid), None)
                    if not stop:
                        return self._send_json({"error": "Stop not found."}, 404)
                    passed = lesson["state"].get("passed_stops", {})
                    if sid in passed:
                        return self._send_json({"result": passed[sid], "state": lesson["state"]})
                    pending = next((s for s in lesson["stops"] if s["id"] not in passed), None)
                    if pending != stop:
                        return self._send_json({"error": "Pass the previous stop first."}, 403)
                    pred = str(body.get("prediction", "")).strip()
                    conf = max(10, min(100, int(body.get("confidence", 50))))
                    if len(pred) < 10:
                        return self._send_json({"error": "Write at least a few words for your prediction."}, 400)
                    result = compiler.evaluate_stop_prediction(stop, pred, conf)
                    with compiler._lesson_lock(lid):
                        lesson = compiler.load_lesson(lid)
                        lesson["state"].setdefault("passed_stops", {})[sid] = {
                            "prediction": pred, "confidence": conf, "feedback_md": result["feedback_md"],
                            "watch_for_md": result.get("watch_for_md", ""),
                            "high_confidence_tension": result.get("high_confidence_tension", False),
                            "ts": int(time.time()),
                        }
                        compiler.save_lesson(lesson)
                return self._send_json({"result": result, "state": lesson["state"]})

            # Roguelike Room Mode endpoints (start, submit, discuss, reroll)
            m_rm_start = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/rooms/([A-Za-z0-9_-]+)/start", path)
            if m_rm_start:
                lid, rid = m_rm_start.groups()
                lesson = compiler.load_lesson(lid)
                if lesson.get("mode") != "rooms":
                    return self._send_json({"error": "This lesson is not in room mode."}, 400)
                room = next((r for r in lesson.get("rooms", []) if r["id"] == rid), None)
                if not room:
                    return self._send_json({"error": "Room not found."}, 404)
                if not _is_room_unlocked(lesson, rid):
                    thr = int(lesson.get("pass_threshold", 8))
                    return self._send_json({"error": f"Room locked: clear the previous room with at least {thr}/10 first."}, 403)
                rp = _ensure_room_progress(lesson, rid)
                if rp["cleared"]:
                    return self._send_json({
                        "already_cleared": True,
                        "room_state": _sanitize_room_progress(rp),
                        "state": _sanitize_state_for_client(lesson["state"]),
                    })
                if not rp["active_question"]:
                    if len(rp["burned"]) == 0 and room.get("seed_question"):
                        q_copy = json.loads(json.dumps(room["seed_question"]))
                        q_copy.setdefault("attempt_num", 1)
                        rp["active_question"] = q_copy
                    else:
                        rp["active_question"] = compiler.generate_fresh_room_question(lesson, room, rp["burned"])
                    compiler.save_lesson(lesson)
                return self._send_json({
                    "room_state": _sanitize_room_progress(rp),
                    "state": _sanitize_state_for_client(lesson["state"]),
                })

            m_rm_sub = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/rooms/([A-Za-z0-9_-]+)/submit", path)
            if m_rm_sub:
                lid, rid = m_rm_sub.groups()
                lesson = compiler.load_lesson(lid)
                if lesson.get("mode") != "rooms":
                    return self._send_json({"error": "This lesson is not in room mode."}, 400)
                room = next((r for r in lesson.get("rooms", []) if r["id"] == rid), None)
                if not room:
                    return self._send_json({"error": "Room not found."}, 404)
                if not _is_room_unlocked(lesson, rid):
                    return self._send_json({"error": "Room locked: clear the previous room first."}, 403)
                rp = _ensure_room_progress(lesson, rid)
                if rp["cleared"]:
                    return self._send_json({
                        "already_cleared": True,
                        "room_state": _sanitize_room_progress(rp),
                        "state": _sanitize_state_for_client(lesson["state"]),
                        "lesson": sanitize_lesson_for_client(lesson),
                    })
                active_q = rp.get("active_question")
                if not active_q:
                    return self._send_json({"error": "This question was burned or is no longer active. Debrief and draw a fresh question."}, 409)
                body = self._read_json()
                ans = str(body.get("answer", "")).strip()
                if len(ans) < 10:
                    return self._send_json({"error": "Write at least a few words to explain your answer."}, 400)
                threshold = int(lesson.get("pass_threshold", 8))
                ev = compiler.evaluate_room_answer(room, active_q, ans, pass_threshold=threshold)
                if ev["passed"]:
                    rp["cleared"] = True
                    rp["cleared_attempt"] = {
                        "id": active_q.get("id", ""),
                        "attempt_num": active_q.get("attempt_num", len(rp["burned"]) + 1),
                        "angle": active_q.get("angle", ""),
                        "prompt_md": active_q.get("prompt_md", ""),
                        "answer": ans,
                        "score": ev["score"],
                        "pass_threshold": threshold,
                        "breakdown": ev["breakdown"],
                        "feedback_md": ev["feedback_md"],
                        "ts": int(time.time()),
                    }
                    rp["active_question"] = None
                    if _all_rooms_cleared(lesson):
                        lesson["state"]["rooms_completed"] = True
                else:
                    # ROGUELIKE BURN: disqualify this question immediately!
                    burned_rec = {
                        "id": active_q.get("id") or f"b-{int(time.time() * 1000)}",
                        "attempt_num": active_q.get("attempt_num", len(rp["burned"]) + 1),
                        "angle": active_q.get("angle", ""),
                        "prompt_md": active_q.get("prompt_md", ""),
                        "answer": ans,
                        "score": ev["score"],
                        "pass_threshold": threshold,
                        "breakdown": ev["breakdown"],
                        "feedback_md": ev["feedback_md"],
                        "gap_summary": ev.get("gap_summary", ""),
                        "discussion": [],
                        "ts": int(time.time()),
                    }
                    rp["burned"].append(burned_rec)
                    rp["active_question"] = None
                compiler.save_lesson(lesson)
                return self._send_json({
                    "evaluation": ev,
                    "room_state": _sanitize_room_progress(rp),
                    "state": _sanitize_state_for_client(lesson["state"]),
                    "lesson": sanitize_lesson_for_client(lesson),
                })

            m_rm_disc = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/rooms/([A-Za-z0-9_-]+)/discuss", path)
            if m_rm_disc:
                lid, rid = m_rm_disc.groups()
                lesson = compiler.load_lesson(lid)
                if lesson.get("mode") != "rooms":
                    return self._send_json({"error": "This lesson is not in room mode."}, 400)
                room = next((r for r in lesson.get("rooms", []) if r["id"] == rid), None)
                if not room:
                    return self._send_json({"error": "Room not found."}, 404)
                if not _is_room_unlocked(lesson, rid):
                    return self._send_json({"error": "Room locked."}, 403)
                rp = _ensure_room_progress(lesson, rid)
                body = self._read_json()
                bid = body.get("burned_id")
                burned_rec = None
                if bid:
                    burned_rec = next((b for b in rp["burned"] if b.get("id") == bid), None)
                elif rp["burned"]:
                    burned_rec = rp["burned"][-1]
                if not burned_rec:
                    return self._send_json({"error": "No burned question found to discuss."}, 400)
                msg = str(body.get("message", "")).strip()
                if len(msg) < 2 and len(burned_rec.get("discussion") or []) > 0:
                    return self._send_json({"error": "Message cannot be empty."}, 400)
                reply_md = compiler.discuss_room_mistake(lesson, room, burned_rec, msg)
                disc = burned_rec.setdefault("discussion", [])
                if msg:
                    disc.append({"role": "user", "md": msg})
                disc.append({"role": "assistant", "md": reply_md})
                compiler.save_lesson(lesson)
                return self._send_json({
                    "burned": {k: v for k, v in burned_rec.items() if k != "rubric"},
                    "room_state": _sanitize_room_progress(rp),
                    "state": _sanitize_state_for_client(lesson["state"]),
                })

            m_rm_manim = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/rooms/([A-Za-z0-9_-]+)/manim", path)
            if m_rm_manim:
                if not self._require_loopback_csrf():
                    return
                if not compiler.is_manim_enabled():
                    return self._send_json(
                        {"error": "Local Manim rendering is disabled. Start Grasp with `--manim` or set GRASP_MANIM=1."},
                        403,
                    )
                if compiler.detect_manim_runner() is None:
                    return self._send_json(
                        {"error": "No local Manim runner found. Install `manim` or `uv` first."},
                        400,
                    )
                lid, rid = m_rm_manim.groups()
                lesson = compiler.load_lesson(lid)
                if lesson.get("mode") != "rooms":
                    return self._send_json({"error": "This lesson is not in room mode."}, 400)
                room = next((r for r in lesson.get("rooms", []) if r["id"] == rid), None)
                if not room:
                    return self._send_json({"error": "Room not found."}, 404)
                if not _is_room_unlocked(lesson, rid):
                    return self._send_json({"error": "Room locked."}, 403)
                self._read_json(max_bytes=16 * 1024)
                anim = compiler.render_room_manim_animation(lesson, room)
                room["animation"] = anim
                compiler.save_lesson(lesson)
                return self._send_json({
                    "animation": anim,
                    "lesson": sanitize_lesson_for_client(lesson),
                })

            m_rm_reroll = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/rooms/([A-Za-z0-9_-]+)/reroll", path)
            if m_rm_reroll:
                lid, rid = m_rm_reroll.groups()
                lesson = compiler.load_lesson(lid)
                if lesson.get("mode") != "rooms":
                    return self._send_json({"error": "This lesson is not in room mode."}, 400)
                room = next((r for r in lesson.get("rooms", []) if r["id"] == rid), None)
                if not room:
                    return self._send_json({"error": "Room not found."}, 404)
                if not _is_room_unlocked(lesson, rid):
                    return self._send_json({"error": "Room locked."}, 403)
                rp = _ensure_room_progress(lesson, rid)
                if rp["cleared"]:
                    return self._send_json({"error": "You already cleared this room."}, 409)
                if rp.get("active_question") is not None:
                    return self._send_json({"error": "Answer the active question before drawing a fresh one."}, 409)
                rp["active_question"] = compiler.generate_fresh_room_question(lesson, room, rp["burned"])
                compiler.save_lesson(lesson)
                return self._send_json({
                    "room_state": _sanitize_room_progress(rp),
                    "state": _sanitize_state_for_client(lesson["state"]),
                })

            m_boss = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/boss/submit", path)
            if m_boss:
                lesson = compiler.load_lesson(m_boss.group(1))
                st = lesson["state"]
                # STRICT SERVER-SIDE GATE: video lessons require all stops + video_completed;
                # room lessons require ALL rooms cleared with >= pass_threshold!
                if lesson.get("mode") == "rooms":
                    if not _all_rooms_cleared(lesson):
                        thr = int(lesson.get("pass_threshold", 8))
                        return self._send_json(
                            {"error": f"Boss locked: clear all rooms with at least {thr}/10 first."},
                            403,
                        )
                else:
                    all_stops_done = all(s["id"] in st.get("passed_stops", {}) for s in lesson["stops"])
                    if not (all_stops_done and st.get("video_completed", False)):
                        return self._send_json(
                            {"error": "Boss locked: pass all stops and finish the lecture first."},
                            403,
                        )
                if st.get("boss_defeated"):
                    return self._send_json({"passed": True, "already_defeated": True, "state": _sanitize_state_for_client(st)})
                body = self._read_json()
                ans = str(body.get("answer", "")).strip()
                if len(ans) < 5:
                    return self._send_json({"error": "Write your answer before striking."}, 400)
                idx = int(st.get("boss_phase_idx", 0))
                phases = lesson["boss"]["phases"]
                phase = phases[min(idx, len(phases) - 1)]
                ev = compiler.evaluate_boss_answer(phase, ans)
                if ev["passed"]:
                    if idx + 1 >= len(phases):
                        st["boss_phase_idx"] = len(phases)
                        st["boss_defeated"] = True
                    else:
                        st["boss_phase_idx"] = idx + 1
                else:
                    if ev.get("break_summary"):
                        st.setdefault("boss_breaks", []).append(f"{phase['bloom_label']}: {ev['break_summary']}")
                compiler.save_lesson(lesson)
                return self._send_json({"evaluation": ev, "state": _sanitize_state_for_client(st)})

            m_nb = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/notebook", path)
            if m_nb:
                lesson = compiler.load_lesson(m_nb.group(1))
                body = self._read_json(max_bytes=30 * 1024 * 1024)
                data_url = str(body.get("data_url", ""))
                orig_name = str(body.get("filename", "page.jpg"))
                m_b64 = re.match(r"^data:image/([a-zA-Z0-9+.-]+);base64,(.+)$", data_url, flags=re.DOTALL)
                if not m_b64:
                    return self._send_json({"error": "Invalid image payload."}, 400)
                ext = m_b64.group(1).lower().replace("jpeg", "jpg")
                if ext not in ("jpg", "png", "webp", "heic"):
                    ext = "jpg"
                raw_bytes = base64.b64decode(m_b64.group(2))
                nb_dir = compiler.DATA_DIR / lesson["id"] / "notebook"
                nb_dir.mkdir(parents=True, exist_ok=True)
                idx = len(lesson["state"].get("notebook_pages", [])) + 1
                fname = f"defter-{idx:02d}-{int(time.time()) % 10000}.{ext}"
                (nb_dir / fname).write_bytes(raw_bytes)
                rec = {
                    "filename": fname,
                    "original_name": orig_name[:60],
                    "url": f"/media/{lesson['id']}/notebook/{fname}",
                }
                lesson["state"].setdefault("notebook_pages", []).append(rec)
                compiler.save_lesson(lesson)
                return self._send_json({"page": rec, "notebook_pages": lesson["state"]["notebook_pages"]})

            # Parked questions (Q) + intuitive context-aware discussion (video or room mode)
            m_q_add = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/questions", path)
            if m_q_add:
                lesson = compiler.load_lesson(m_q_add.group(1))
                body = self._read_json()
                text = str(body.get("text", "")).strip()
                if len(text) < 2:
                    return self._send_json({"error": "Question text cannot be empty."}, 400)
                t_sec = max(0, int(float(body.get("time_sec", 0))))
                custom_lbl = str(body.get("time_label", "")).strip()
                room_id = str(body.get("room_id", "")).strip() or None
                rec = {
                    "id": f"q-{int(time.time() * 1000)}",
                    "time_sec": t_sec,
                    "time_label": custom_lbl or compiler.format_ts(t_sec),
                    "room_id": room_id,
                    "text": text,
                    "created_at": int(time.time()),
                    "messages": [],
                    "resolved": False,
                }
                lesson["state"].setdefault("questions", []).append(rec)
                compiler.save_lesson(lesson)
                return self._send_json({"question": rec, "questions": lesson["state"]["questions"]})

            m_q_del = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/questions/([A-Za-z0-9_-]+)/delete", path)
            if m_q_del:
                lid, qid = m_q_del.groups()
                lesson = compiler.load_lesson(lid)
                lesson["state"]["questions"] = [
                    q for q in lesson["state"].get("questions", []) if q.get("id") != qid
                ]
                compiler.save_lesson(lesson)
                return self._send_json({"questions": lesson["state"]["questions"]})

            m_q_res = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/questions/([A-Za-z0-9_-]+)/resolve", path)
            if m_q_res:
                lid, qid = m_q_res.groups()
                lesson = compiler.load_lesson(lid)
                q = next((x for x in lesson["state"].get("questions", []) if x.get("id") == qid), None)
                if not q:
                    return self._send_json({"error": "Question not found."}, 404)
                q["resolved"] = not bool(q.get("resolved", False))
                compiler.save_lesson(lesson)
                return self._send_json({"question": q, "questions": lesson["state"]["questions"]})

            m_q_disc = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/questions/([A-Za-z0-9_-]+)/discuss", path)
            if m_q_disc:
                lid, qid = m_q_disc.groups()
                lesson = compiler.load_lesson(lid)
                q = next((x for x in lesson["state"].get("questions", []) if x.get("id") == qid), None)
                if not q:
                    return self._send_json({"error": "Question not found."}, 404)
                body = self._read_json()
                followup = str(body.get("message", "")).strip()
                reply_md = compiler.discuss_question(lesson, q, user_followup=(followup or None))
                msgs = q.setdefault("messages", [])
                if followup:
                    msgs.append({"role": "user", "md": followup})
                msgs.append({"role": "assistant", "md": reply_md})
                compiler.save_lesson(lesson)
                return self._send_json({"question": q, "questions": lesson["state"]["questions"]})

            m_vp = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/vault/preview", path)
            if m_vp:
                lesson = compiler.load_lesson(m_vp.group(1))
                st = lesson["state"]
                if not st.get("boss_defeated"):
                    return self._send_json({"error": "Defeat the 3-phase Boss first."}, 403)
                body = self._read_json()
                selected = body.get("selected_frames") or []
                draft = compiler.synthesize_vault_note(lesson, selected)
                st["vault_draft"] = draft
                compiler.save_lesson(lesson)
                return self._send_json({"draft": draft})

            m_vc = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/vault/commit", path)
            if m_vc:
                lesson = compiler.load_lesson(m_vc.group(1))
                st = lesson["state"]
                if not st.get("boss_defeated"):
                    return self._send_json({"error": "Defeat the Boss first."}, 403)
                body = self._read_json()
                draft = body.get("draft") or st.get("vault_draft")
                if not draft or not draft.get("markdown"):
                    return self._send_json({"error": "Generate a note preview first."}, 400)
                res = compiler.commit_vault_note(lesson, draft)
                st["vault_draft"] = draft
                st["vault_committed"] = True
                st["vault_commit_info"] = res
                compiler.save_lesson(lesson)
                return self._send_json({"committed": res, "state": st})

            self.send_error(404)
        except PayloadTooLargeError as exc:
            self._send_json({"error": str(exc)}, 413)
        except ValueError as exc:
            self._send_json({"error": str(exc)}, 400)
        except Exception as exc:
            self._send_json({"error": str(exc)}, 500)


def main() -> None:
    global PORT
    parser = argparse.ArgumentParser(description="Grasp (Grasp of Knowledge) — Local active-recall learning server")
    parser.add_argument("--port", type=int, default=PORT, help="Port to listen on (default: GRASP_PORT or 8765)")
    parser.add_argument("--host", default="0.0.0.0", help="Bind host (default: 0.0.0.0 for LAN iPhone QR)")
    parser.add_argument("--provider", default="", help="Override GRASP_PROVIDER (auto, claude-cli, openai, ollama, anthropic, gemini)")
    parser.add_argument("--model", default="", help="Override GRASP_MODEL")
    parser.add_argument("--manim", action="store_true", help="Enable opt-in local Manim animation rendering for custom rooms (requires manim or uv)")
    parser.add_argument("--open", action="store_true", help="Open Grasp in your default browser on startup")
    args = parser.parse_args()

    PORT = args.port
    if args.provider:
        os.environ["GRASP_PROVIDER"] = args.provider
    if args.model:
        os.environ["GRASP_MODEL"] = args.model
    if args.manim:
        os.environ["GRASP_MANIM"] = "1"

    info = compiler.get_provider_info()
    server = ThreadingHTTPServer((args.host, PORT), GraspHandler)
    lan_ip = compiler.get_lan_ip()
    local_url = f"http://127.0.0.1:{PORT}"
    print(f"Grasp running → {local_url}  (LAN/iPhone: http://{lan_ip}:{PORT})", flush=True)
    print(f"LLM backend: {info['provider']}" + (f" ({info['model']})" if info["model"] else ""), flush=True)
    if info.get("manim_enabled"):
        m_st = f"enabled ({info['manim_runner']})" if info.get("manim_available") else "enabled, but `manim`/`uv` not found"
        print(f"Local Manim hook: {m_st}", flush=True)
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(local_url)).start()
    server.serve_forever()


if __name__ == "__main__":
    main()
