#!/usr/bin/env python3
"""Grasp (Grasp of Knowledge) — Local web server (port 8765, LAN-enabled for iPhone QR)."""
from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import shutil
import time
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import compiler

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
PORT = int(os.environ.get("GRASP_PORT", "8765"))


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
            entry["visual"] = rm.get("visual")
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
        "content_end_sec": lesson.get("content_end_sec", lesson.get("duration_sec", 0)),
        "vault_folder": lesson.get("vault_folder", "General"),
        "lan_url": f"http://{compiler.get_lan_ip()}:{PORT}/m/{lesson['id']}",
        "stops": [
            {k: v for k, v in st.items() if k != "rubric"}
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
    return out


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
        data = path.read_bytes()
        ctype = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype == "application/javascript":
            ctype += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _read_json(self) -> dict:
        n = int(self.headers.get("Content-Length", "0"))
        if n <= 0:
            return {}
        raw = self.rfile.read(n)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            return self._send_file(STATIC_DIR / "index.html")
        if path.startswith("/static/"):
            rel = path[len("/static/"):]
            target = (STATIC_DIR / rel).resolve()
            if str(target).startswith(str(STATIC_DIR.resolve())):
                return self._send_file(target)
            return self.send_error(403)
        if re.fullmatch(r"/m/[A-Za-z0-9_-]+", path):
            return self._send_file(STATIC_DIR / "mobile.html")

        # Serve captured frames & uploaded notebook photos
        m_media = re.fullmatch(r"/media/([A-Za-z0-9_-]+)/(frames|notebook)/([A-Za-z0-9_.-]+)", path)
        if m_media:
            lid, kind, fname = m_media.groups()
            target = (compiler.DATA_DIR / lid / kind / fname).resolve()
            if str(target).startswith(str(compiler.DATA_DIR.resolve())):
                return self._send_file(target)
            return self.send_error(403)

        if path == "/api/config":
            return self._send_json(compiler.get_provider_info())

        if path == "/api/lessons":
            return self._send_json({"lessons": compiler.list_lessons()})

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

        try:
            if path == "/api/compile":
                body = self._read_json()
                url = str(body.get("url", "")).strip()
                folder = str(body.get("vault_folder", "")).strip()
                if not url:
                    return self._send_json({"error": "YouTube URL cannot be empty."}, 400)
                lesson = compiler.compile_youtube_lesson(url, vault_folder=folder)
                return self._send_json(sanitize_lesson_for_client(lesson))

            if path == "/api/compile-rooms":
                body = self._read_json()
                topic = str(body.get("topic", "")).strip()
                source_text = str(body.get("source_text", "")).strip()
                source_name = str(body.get("source_name", "")).strip()
                level = str(body.get("level", "")).strip()
                folder = str(body.get("vault_folder", "")).strip()
                num_rooms = int(body.get("num_rooms", 4) or 4)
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
                )
                return self._send_json(sanitize_lesson_for_client(lesson))

            m_del_les = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/delete", path)
            if m_del_les:
                lid = m_del_les.group(1)
                target = (compiler.DATA_DIR / lid).resolve()
                data_root = compiler.DATA_DIR.resolve()
                if target.parent != data_root or not target.exists():
                    return self._send_json({"error": "Lesson not found."}, 404)
                shutil.rmtree(target)
                return self._send_json({"deleted": lid, "lessons": compiler.list_lessons()})

            m_prog = re.fullmatch(r"/api/lessons/([A-Za-z0-9_-]+)/progress", path)
            if m_prog:
                lesson = compiler.load_lesson(m_prog.group(1))
                body = self._read_json()
                t = max(0, int(body.get("time_sec", 0)))
                st = lesson["state"]
                # Clamp max_watched_sec strictly to next unpassed stop
                passed = st.get("passed_stops", {})
                next_stop = next((s for s in lesson["stops"] if s["id"] not in passed), None)
                cap = next_stop["time_sec"] if next_stop else lesson.get("duration_sec", t)
                st["max_watched_sec"] = max(st.get("max_watched_sec", 0), min(t, cap))
                if not next_stop and (
                    t >= lesson.get("content_end_sec", lesson.get("duration_sec", 10**9)) - 5
                    or bool(body.get("ended", False))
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
                lesson = compiler.load_lesson(lid)
                stop = next((s for s in lesson["stops"] if s["id"] == sid), None)
                if not stop:
                    return self._send_json({"error": "Stop not found."}, 404)
                # Enforce strict stop ordering: earlier stops must be passed first
                passed = lesson["state"].get("passed_stops", {})
                for prev_stop in lesson["stops"]:
                    if prev_stop["id"] == sid:
                        break
                    if prev_stop["id"] not in passed:
                        return self._send_json(
                            {"error": "Pass the previous stop first."},
                            403,
                        )
                body = self._read_json()
                pred = str(body.get("prediction", "")).strip()
                conf = max(10, min(100, int(body.get("confidence", 50))))
                if len(pred) < 10:
                    return self._send_json({"error": "Write at least a few words for your prediction."}, 400)
                eval_res = compiler.evaluate_stop_prediction(stop, pred, conf)
                lesson["state"].setdefault("passed_stops", {})[sid] = {
                    "prediction": pred,
                    "confidence": conf,
                    "feedback_md": eval_res["feedback_md"],
                    "watch_for_md": eval_res.get("watch_for_md", ""),
                    "high_confidence_tension": eval_res.get("high_confidence_tension", False),
                    "ts": int(time.time()),
                }
                compiler.save_lesson(lesson)
                return self._send_json({
                    "result": eval_res,
                    "state": lesson["state"],
                })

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
                body = self._read_json()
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
        except Exception as exc:
            self._send_json({"error": str(exc)}, 500)


def main() -> None:
    seeded = compiler.seed_sample_lessons()
    info = compiler.get_provider_info()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), GraspHandler)
    lan_ip = compiler.get_lan_ip()
    print(f"Grasp running → http://127.0.0.1:{PORT}  (LAN/iPhone: http://{lan_ip}:{PORT})", flush=True)
    print(f"LLM backend: {info['provider']}" + (f" ({info['model']})" if info["model"] else ""), flush=True)
    if seeded:
        print(f"Seeded sample lesson(s): {', '.join(seeded)}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
