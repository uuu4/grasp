"""Grasp backend tests: stdlib only, self-contained & topic-agnostic (no live Claude CLI)."""
from __future__ import annotations

import base64
import copy
import http.client
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import compiler  # noqa: E402
import server  # noqa: E402

VIDEO_LESSON_ID = "sample-video-lesson"
ROOMS_LESSON_ID = "sample-rooms-lesson"

PNG_1x1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
PNG_DATA_URL = "data:image/png;base64," + base64.b64encode(PNG_1x1).decode()


def _no_cli(*a, **kw):
    raise AssertionError("Live Claude CLI must never be called in tests")


def _deep_keys(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield k
            yield from _deep_keys(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _deep_keys(v)


def _sample_video_lesson() -> dict:
    return {
        "id": VIDEO_LESSON_ID,
        "mode": "video",
        "video_id": "dQw4w9WgXcQ",
        "title": "Sample Systems Lecture",
        "short_name": "Systems Lecture",
        "subtitle": "Virtual memory and paging",
        "duration_sec": 5000,
        "content_end_sec": 4800,
        "vault_folder": "Operating-Systems",
        "stops": [
            {
                "id": "stop-1", "time_sec": 1200, "time_label": "20:00",
                "short_title": "Page Table", "kind": "pre-reveal",
                "prompt_md": "Why not store a single flat array per process?",
                "rubric": "Memory overhead grows with virtual address space.",
                "perde0_title": "Address Translation",
                "perde0_md": "A page table maps virtual pages to physical frames.",
            },
            {
                "id": "stop-2", "time_sec": 2400, "time_label": "40:00",
                "short_title": "TLB", "kind": "pre-reveal",
                "prompt_md": "What happens if every memory access requires two RAM reads?",
                "rubric": "Latency doubles without caching translations in a TLB.",
                "perde0_title": "Fast Lookup",
                "perde0_md": "Hardware keeps hot translations on-chip.",
            },
            {
                "id": "stop-3", "time_sec": 3600, "time_label": "1:00:00",
                "short_title": "Page Fault", "kind": "pre-reveal",
                "prompt_md": "Who handles a missing page entry: hardware or OS?",
                "rubric": "Hardware traps; OS loads page from disk and restarts instruction.",
                "perde0_title": "Fault Trap",
                "perde0_md": "Missing pages trigger an OS handler.",
            },
            {
                "id": "stop-4", "time_sec": 4500, "time_label": "1:15:00",
                "short_title": "Thrashing", "kind": "pre-reveal",
                "prompt_md": "Why does CPU utilization collapse when working sets exceed RAM?",
                "rubric": "Processes constantly evict each other's active pages.",
                "perde0_title": "Working Set",
                "perde0_md": "Active pages must fit in physical frames.",
            },
        ],
        "boss": {
            "title": "Operating Systems Boss",
            "phases": [
                {
                    "id": "phase-1", "bloom_label": "Faz 1 · Apply", "title": "Multi-level Sizing",
                    "prompt_md": "Calculate table size for 32-bit addresses and 4KB pages.",
                    "placeholder": "Write calculation...", "rubric": "2^20 entries * 4B = 4MB.",
                },
                {
                    "id": "phase-2", "bloom_label": "Faz 2 · Transfer", "title": "Library Index",
                    "prompt_md": "Design a two-level index for a warehouse.",
                    "placeholder": "Explain...", "rubric": "Sparse top-level index saves space.",
                },
                {
                    "id": "phase-3", "bloom_label": "Faz 3 · Evaluate", "title": "Flawed Claims",
                    "prompt_md": "Refute two subtle claims about TLB flushes.",
                    "placeholder": "Critique...", "rubric": "ASID avoids full flush; big pages trade internal fragmentation.",
                },
            ],
        },
        "state": {
            "max_watched_sec": 0, "video_completed": False, "passed_stops": {},
            "boss_phase_idx": 0, "boss_defeated": False, "boss_breaks": [],
            "questions": [], "frames": [], "notebook_pages": [],
            "vault_draft": None, "vault_committed": False,
        },
    }


def _sample_rooms_lesson() -> dict:
    rooms = []
    for i in range(1, 4):
        rooms.append({
            "id": f"room-{i}",
            "index": i,
            "short_title": f"Concept {i}",
            "title": f"Room {i}: Core Idea",
            "subtitle": f"Intuition first for step {i}",
            "visual": None,
            "rigor_label": "Teknik & Uygulama",
            "concept_core": f"Core mechanism for room {i}.",
            "lesson_md": f"### Room {i}\n\nIntuitive explanation for room {i}.",
            "seed_question": {
                "id": f"q-r{i}-seed",
                "attempt_num": 1,
                "angle": f"Angle {i}",
                "rigor_label": "Teknik & Uygulama",
                "prompt_md": f"Explain the core mechanism of room {i} and one edge case.",
                "placeholder": "Write in your own words...",
                "rubric": {
                    "intuition": "4p: explains why the mechanism works.",
                    "math": "4p: handles edge case accurately.",
                    "clarity": "2p: consistent and clear.",
                },
            },
        })
    return {
        "id": ROOMS_LESSON_ID,
        "mode": "rooms",
        "video_id": None,
        "title": "Distributed Consensus Foundations",
        "short_name": "Distributed Consensus",
        "subtitle": "Leader election, logs, and safety",
        "source_ref": "Systems Notes",
        "vault_folder": "Distributed-Systems",
        "rigor_label": "Teknik & Uygulama",
        "pass_threshold": 8,
        "duration_sec": 0,
        "content_end_sec": 0,
        "stops": [],
        "rooms": rooms,
        "boss": {
            "title": "Consensus Bloom Boss",
            "phases": [
                {"id": "phase-1", "bloom_label": "Faz 1 · Apply", "title": "Quorum Math", "prompt_md": "Why 3 nodes tolerate 1 failure?", "placeholder": "...", "rubric": "Quorum 2."},
                {"id": "phase-2", "bloom_label": "Faz 2 · Transfer", "title": "Split Brain", "prompt_md": "Prevent split decisions in a committee.", "placeholder": "...", "rubric": "Strict majority intersection."},
                {"id": "phase-3", "bloom_label": "Faz 3 · Evaluate", "title": "Faulty Protocol", "prompt_md": "Spot two flaws.", "placeholder": "...", "rubric": "Stale leader + uncommitted overwrite."},
            ],
        },
        "state": {
            "max_watched_sec": 0, "video_completed": False, "rooms_completed": False,
            "passed_stops": {}, "room_progress": {},
            "boss_phase_idx": 0, "boss_defeated": False, "boss_breaks": [],
            "questions": [], "frames": [], "notebook_pages": [],
            "vault_draft": None, "vault_committed": False,
        },
    }


class TestTopicAgnosticConfig(unittest.TestCase):
    def test_no_personal_hardcoding_in_source(self):
        for rel in ("compiler.py", "server.py", "static/app.js", "static/index.html", "static/mobile.html"):
            txt = (ROOT / rel).read_text(encoding="utf-8")
            self.assertNotIn("/Users/", txt, f"Hardcoded user path leaked in {rel}")
            self.assertNotIn("C:\\Users\\", txt, f"Hardcoded Windows path leaked in {rel}")
            self.assertNotIn("Obsidian '🧠", txt, f"Hardcoded personal vault leaked in {rel}")

    def test_evaluate_room_answer_calibration_and_rigor_label(self):
        rm = _sample_rooms_lesson()["rooms"][0]
        rm["rigor_label"] = "Kanıt & Analiz"
        q = rm["seed_question"]
        q["rigor_label"] = "Kanıt & Analiz"
        captured = {}

        def fake_cli(prompt, **kw):
            captured["prompt"] = prompt
            return json.dumps({
                "breakdown": {"intuition": 4, "math": 3, "clarity": 2},
                "feedback_md": "Mekanizma net.",
                "gap_summary": "",
            })

        with mock.patch.object(compiler, "call_claude_cli", side_effect=fake_cli):
            res = compiler.evaluate_room_answer(rm, q, "Benim kendi sözlerimle detaylı cevabım.")
        self.assertEqual(res["score"], 9)
        self.assertTrue(res["passed"])
        self.assertEqual(res["gap_summary"], "")
        self.assertIn("Kanıt & Analiz", captured["prompt"])
        self.assertIn("SINGLE-AXIS PENALTY", captured["prompt"])
        self.assertIn("NO RUBRIC KEYWORD PARROTING", captured["prompt"])
        self.assertIn("LANGUAGE RULE", captured["prompt"])


class TestSanitize(unittest.TestCase):
    def test_automatic_labs_respect_pdf_and_server_preferences_without_modifying_lessons(self):
        lesson = _sample_rooms_lesson()
        original = copy.deepcopy(lesson)
        with mock.patch.dict(os.environ, GRASP_VISUALS="auto"):
            self.assertTrue(server.sanitize_lesson_for_client(lesson)["auto_labs"])
            self.assertEqual(lesson, original)
            lesson["pdf_input"] = {"visuals": False}
            self.assertFalse(server.sanitize_lesson_for_client(lesson)["auto_labs"])
        with mock.patch.dict(os.environ, GRASP_VISUALS="off"):
            self.assertFalse(server.sanitize_lesson_for_client(original)["auto_labs"])

    def test_no_rubric_leak(self):
        lesson = _sample_video_lesson()
        out = server.sanitize_lesson_for_client(lesson)
        self.assertNotIn("rubric", set(_deep_keys(out)))
        self.assertNotIn('"rubric"', json.dumps(out, ensure_ascii=False))
        self.assertEqual(len(out["stops"]), 4)
        self.assertEqual(len(out["boss"]["phases"]), 3)
        self.assertIn("rubric", lesson["stops"][0])


class TestHttpFlow(unittest.TestCase):
    """Sequential end-to-end video mode flow on an isolated ThreadingHTTPServer."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="grasp-test-"))
        cls.data_dir = cls.tmp / "data"
        cls.notes_dir = cls.tmp / "notes"
        cls.notes_dir.mkdir(parents=True)
        (cls.data_dir / VIDEO_LESSON_ID).mkdir(parents=True)
        cls.lesson = _sample_video_lesson()
        (cls.data_dir / VIDEO_LESSON_ID / "lesson.json").write_text(
            json.dumps(cls.lesson, ensure_ascii=False), encoding="utf-8"
        )

        cls.patches = [
            mock.patch.object(compiler, "DATA_DIR", cls.data_dir),
            mock.patch.object(compiler, "VAULT_KNOWLEDGE", cls.notes_dir),
            mock.patch.object(compiler, "call_claude_cli", _no_cli),
        ]
        for p in cls.patches:
            p.start()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.GraspHandler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(5)
        for p in reversed(cls.patches):
            p.stop()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def req(self, method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            data = json.dumps(body).encode() if body is not None else None
            headers = {"Content-Type": "application/json"} if data is not None else {}
            conn.request(method, path, body=data, headers=headers)
            r = conn.getresponse()
            raw = r.read()
            try:
                return r.status, json.loads(raw.decode("utf-8"))
            except ValueError:
                return r.status, raw
        finally:
            conn.close()

    def post(self, sub, body=None):
        return self.req("POST", f"/api/lessons/{VIDEO_LESSON_ID}/{sub}", body or {})

    def state(self):
        return json.loads((self.data_dir / VIDEO_LESSON_ID / "lesson.json").read_text(encoding="utf-8"))["state"]

    def boss(self, passed, answer="uzun bir cevap denemesi"):
        ev = {"passed": passed, "feedback_md": "fb", "break_summary": "" if passed else "yanilgi X"}
        with mock.patch.object(compiler, "evaluate_boss_answer", return_value=ev):
            return self.post("boss/submit", {"answer": answer})

    def stop_submit(self, sid):
        ev = {"feedback_md": "ok", "watch_for_md": "w", "high_confidence_tension": False}
        with mock.patch.object(compiler, "evaluate_stop_prediction", return_value=ev):
            return self.post(f"stops/{sid}/submit", {"prediction": "benim uzun tahminim burada", "confidence": 70})

    def test_01_get_lessons_list(self):
        st, body = self.req("GET", "/api/lessons")
        self.assertEqual(st, 200)
        ids = [l["id"] for l in body["lessons"]]
        self.assertIn(VIDEO_LESSON_ID, ids)
        self.assertNotIn("rubric", json.dumps(body))

    def test_sample_library_is_separate_even_after_saving_progress(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(compiler, "DATA_DIR", Path(tmp)):
            status, index = self.req("GET", "/api/lessons")
            self.assertEqual(status, 200)
            self.assertEqual(index["lessons"], [])
            samples = {s["id"]: s for s in index["samples"]}
            self.assertEqual(len(samples), 8)
            self.assertTrue(samples["flow-matching-en"]["has_manim"])
            self.assertEqual(samples["virtual-memory-en"]["subject"], "computing")
            url = "/api/lessons/flow-matching-en"
            status, sample = self.req("GET", url)
            self.assertEqual(status, 200)
            self.assertNotIn("rubric", set(_deep_keys(sample)))
            self.assertFalse(list(Path(tmp).iterdir()))
            status, _ = self.req("POST", url + "/rooms/room-1/start", {})
            self.assertEqual(status, 200)
            _, index = self.req("GET", "/api/lessons")
            self.assertEqual(index["lessons"], [])
            matching = [s for s in index["samples"] if s["id"] == "flow-matching-en"]
            self.assertEqual(len(matching), 1)
            self.assertTrue(matching[0]["started"])
            self.assertEqual(self.req("POST", url + "/delete", {})[0], 400)
            _, reset = self.req("POST", url + "/reset", {})
            self.assertFalse(any(s["started"] for s in reset["samples"]))
            # A deliberate import with a matching title is a personal lesson.
            _, package = self.req("GET", url + "/export")
            _, imported = self.req("POST", "/api/lessons/import", package)
            self.assertEqual(len(imported["lessons"]), 1)
            personal = imported["lessons"][0]
            self.assertEqual(personal["subject"], "ai")
            _, result = self.req("POST", f"/api/lessons/{personal['id']}/delete", {})
            self.assertEqual(result["lessons"], [])
            self.assertEqual(len(result["samples"]), 8)

    def test_manim_seeking(self):
        path = "/static/samples/flow-matching-en/room1_flow.mp4"
        clip = (ROOT / path[1:]).read_bytes()
        for requested, expected in (("10-30", clip[10:31]), ("-12", clip[-12:]), (f"{len(clip)-5}-", clip[-5:])):
            with self.subTest(requested=requested):
                conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
                try:
                    conn.request("GET", path, headers={"Range": f"bytes={requested}"})
                    response = conn.getresponse()
                    self.assertEqual(response.status, 206)
                    self.assertEqual(response.getheader("Accept-Ranges"), "bytes")
                    self.assertEqual(response.read(), expected)
                finally:
                    conn.close()

    def test_02_get_lesson_no_rubric(self):
        st, body = self.req("GET", f"/api/lessons/{VIDEO_LESSON_ID}")
        self.assertEqual(st, 200)
        self.assertNotIn("rubric", set(_deep_keys(body)))
        self.assertEqual(len(body["stops"]), 4)
        self.assertEqual(len(body["boss"]["phases"]), 3)

    def test_02b_unknown_lesson_404(self):
        st, _ = self.req("GET", "/api/lessons/does-not-exist")
        self.assertEqual(st, 404)

    def test_03_boss_locked_initially(self):
        st, body = self.boss(True)
        self.assertEqual(st, 403)
        self.assertIn("error", body)
        self.assertFalse(self.state()["boss_defeated"])

    def test_04_progress_capped_at_first_stop(self):
        st, body = self.post("progress", {"time_sec": 5000})
        self.assertEqual(st, 200)
        self.assertEqual(body["state"]["max_watched_sec"], 1200)
        self.assertFalse(body["state"]["video_completed"])
        st, body = self.post("progress", {"time_sec": 5000, "ended": True})
        self.assertEqual(body["state"]["max_watched_sec"], 1200)
        self.assertFalse(body["state"]["video_completed"])

    def test_05_stop_submit_validation_and_unknown_stop(self):
        st, _ = self.post("stops/stop-1/submit", {"prediction": "kisa", "confidence": 50})
        self.assertEqual(st, 400)
        st, _ = self.post("stops/nope/submit", {"prediction": "yeterince uzun tahmin"})
        self.assertEqual(st, 404)

    def test_06_pass_stops_sequentially_cap_moves(self):
        expected_caps = [2400, 3600, 4500]
        for i, sid in enumerate(["stop-1", "stop-2", "stop-3", "stop-4"]):
            st, body = self.stop_submit(sid)
            self.assertEqual(st, 200)
            self.assertIn(sid, body["state"]["passed_stops"])
            if i < 3:
                st, p = self.post("progress", {"time_sec": 5000})
                self.assertEqual(p["state"]["max_watched_sec"], expected_caps[i])
                self.assertFalse(p["state"]["video_completed"])
        self.assertEqual(len(self.state()["passed_stops"]), 4)

    def test_07_boss_still_locked_without_video_completed(self):
        self.assertFalse(self.state()["video_completed"])
        st, _ = self.boss(True)
        self.assertEqual(st, 403)

    def test_08_video_not_completed_before_content_end(self):
        st, body = self.post("progress", {"time_sec": 4000})
        self.assertFalse(body["state"]["video_completed"])
        st, _ = self.boss(True)
        self.assertEqual(st, 403)

    def test_09_video_completes_at_content_end(self):
        st, body = self.post("progress", {"time_sec": self.lesson["content_end_sec"]})
        self.assertEqual(st, 200)
        self.assertTrue(body["state"]["video_completed"])

    def test_10_boss_wrong_answer_does_not_advance(self):
        st, body = self.boss(False)
        self.assertEqual(st, 200)
        self.assertFalse(body["evaluation"]["passed"])
        s = self.state()
        self.assertEqual(s["boss_phase_idx"], 0)
        self.assertEqual(len(s["boss_breaks"]), 1)

    def test_11_vault_preview_locked_until_boss_defeated(self):
        with mock.patch.object(compiler, "synthesize_vault_note", side_effect=AssertionError("must not run")):
            st, _ = self.post("vault/preview", {})
        self.assertEqual(st, 403)
        st, _ = self.post("vault/commit", {"draft": {"markdown": "x"}})
        self.assertEqual(st, 403)

    def test_12_boss_short_answer_rejected(self):
        st, _ = self.boss(True, answer="abc")
        self.assertEqual(st, 400)

    def test_13_boss_three_phases_defeat(self):
        for expected_idx in (1, 2, 3):
            st, body = self.boss(True)
            self.assertEqual(st, 200)
            self.assertEqual(body["state"]["boss_phase_idx"], expected_idx)
        self.assertTrue(self.state()["boss_defeated"])
        st, body = self.boss(True)
        self.assertEqual(st, 200)
        self.assertTrue(body.get("already_defeated"))

    def test_14_notebook_frames_notes_commit(self):
        st, body = self.post("notebook", {"data_url": PNG_DATA_URL, "filename": "p1.png"})
        self.assertEqual(st, 200)
        fname = body["page"]["filename"]
        self.assertEqual((self.data_dir / VIDEO_LESSON_ID / "notebook" / fname).read_bytes(), PNG_1x1)
        st, _ = self.post("notebook", {"data_url": "garbage"})
        self.assertEqual(st, 400)
        st, _ = self.req("GET", body["page"]["url"])
        self.assertEqual(st, 200)

        def fake_capture(video_id, t, out_path):
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(b"\xff\xd8" + b"0" * 2000)
            return out_path

        with mock.patch.object(compiler, "capture_frame", side_effect=fake_capture):
            st, cap = self.post("capture", {"time_sec": 100, "label": "kare A"})
            self.assertEqual(st, 200)
            frame = cap["frame"]["filename"]
            st, cap2 = self.post("capture", {"time_sec": 200, "label": "kare B"})
            frame2 = cap2["frame"]["filename"]

        draft = {
            "filename": "Virtual-Memory.md",
            "title": "Virtual Memory",
            "moc_entry": "- [[Virtual-Memory]] : paging intuition",
            "markdown": f"---\ntitle: Virtual Memory\n---\nText\n![[{frame}]]\n",
            "folder": "Operating-Systems",
            "selected_frames": [frame],
        }
        with mock.patch.object(compiler, "synthesize_vault_note", return_value=draft):
            st, body = self.post("vault/preview", {"selected_frames": [frame]})
        self.assertEqual(st, 200)

        st, body = self.post("vault/commit", {})
        self.assertEqual(st, 200)
        target = self.notes_dir / "Operating-Systems"
        self.assertTrue((target / "Virtual-Memory.md").exists())
        self.assertTrue((target / "attachments" / frame).exists())
        self.assertFalse((target / "attachments" / frame2).exists())
        moc = target / "MOC - Operating-Systems.md"
        self.assertIn("[[Virtual-Memory]]", moc.read_text(encoding="utf-8"))

        # idempotent MOC entry
        st, _ = self.post("vault/commit", {})
        self.assertEqual(st, 200)
        self.assertEqual(moc.read_text(encoding="utf-8").count("[[Virtual-Memory]]"), 1)

        st, body = self.post("frames/delete", {"filename": frame2})
        self.assertEqual(st, 200)
        self.assertEqual([f["filename"] for f in body["frames"]], [frame])

    def test_15_questions_park_discuss_resolve_delete(self):
        st, _ = self.post("questions", {"text": "a", "time_sec": 2135})
        self.assertEqual(st, 400)
        st, body = self.post("questions", {"text": "Why use multilevel page tables?", "time_sec": 2135})
        self.assertEqual(st, 200)
        qid = body["question"]["id"]

        with mock.patch.object(compiler, "discuss_question", return_value="Because address spaces are sparse."):
            st, body = self.post(f"questions/{qid}/discuss", {"message": ""})
            self.assertEqual(st, 200)
            self.assertEqual(len(body["question"]["messages"]), 1)
            st, body = self.post(f"questions/{qid}/discuss", {"message": "What about 64-bit?"})
            self.assertEqual(st, 200)
            self.assertEqual(len(body["question"]["messages"]), 3)

        st, body = self.post(f"questions/{qid}/resolve", {})
        self.assertEqual(st, 200)
        self.assertTrue(body["question"]["resolved"])

        st, body = self.post(f"questions/{qid}/delete", {})
        self.assertEqual(st, 200)
        self.assertEqual(body["questions"], [])


class TestRoomModeAndCompilerHttpFlow(unittest.TestCase):
    """End-to-end roguelike Room Mode + topic-agnostic room compiler tests."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="grasp-rooms-test-"))
        cls.data_dir = cls.tmp / "data"
        cls.notes_dir = cls.tmp / "notes"
        cls.notes_dir.mkdir(parents=True)
        (cls.data_dir / ROOMS_LESSON_ID).mkdir(parents=True)
        (cls.data_dir / ROOMS_LESSON_ID / "lesson.json").write_text(
            json.dumps(_sample_rooms_lesson(), ensure_ascii=False), encoding="utf-8"
        )

        cls.patches = [
            mock.patch.object(compiler, "DATA_DIR", cls.data_dir),
            mock.patch.object(compiler, "VAULT_KNOWLEDGE", cls.notes_dir),
            mock.patch.object(compiler, "call_claude_cli", _no_cli),
        ]
        for p in cls.patches:
            p.start()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.GraspHandler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(5)
        for p in reversed(cls.patches):
            p.stop()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def req(self, method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            data = json.dumps(body).encode() if body is not None else None
            headers = {"Content-Type": "application/json"} if data is not None else {}
            conn.request(method, path, body=data, headers=headers)
            r = conn.getresponse()
            raw = r.read()
            try:
                return r.status, json.loads(raw.decode("utf-8"))
            except ValueError:
                return r.status, raw
        finally:
            conn.close()

    def post(self, sub, body=None):
        return self.req("POST", f"/api/lessons/{ROOMS_LESSON_ID}/{sub}", body or {})

    def test_01_list_and_sanitize_no_leaks(self):
        st, body = self.req("GET", "/api/lessons")
        self.assertEqual(st, 200)
        item = next(l for l in body["lessons"] if l["id"] == ROOMS_LESSON_ID)
        self.assertEqual(item["mode"], "rooms")
        self.assertEqual(item["rooms_total"], 3)
        self.assertEqual(item["rooms_cleared"], 0)

        st, les = self.req("GET", f"/api/lessons/{ROOMS_LESSON_ID}")
        self.assertEqual(st, 200)
        keys = set(_deep_keys(les))
        self.assertNotIn("rubric", keys)
        self.assertNotIn("seed_question", keys)
        self.assertNotIn("concept_core", keys)
        self.assertEqual(les["rigor_label"], "Teknik & Uygulama")
        self.assertFalse(les["rooms"][0]["locked"])
        self.assertTrue(les["rooms"][1]["locked"])
        self.assertNotIn("lesson_md", les["rooms"][1])

    def test_02_locked_room_and_boss_rejected_403(self):
        for ep in ("rooms/room-2/start", "rooms/room-2/submit", "rooms/room-2/reroll", "rooms/room-2/discuss"):
            st, _ = self.post(ep, {"answer": "uzun bir cevap denemesi", "message": "soru"})
            self.assertEqual(st, 403, f"expected 403 on {ep}")
        st, _ = self.post("boss/submit", {"answer": "boss cevabi denemesi"})
        self.assertEqual(st, 403)

    def test_03_start_burn_discuss_reroll_pass_room1(self):
        st, body = self.post("rooms/room-1/start", {})
        self.assertEqual(st, 200)
        self.assertNotIn("rubric", set(_deep_keys(body)))
        self.assertEqual(body["room_state"]["active_question"]["id"], "q-r1-seed")

        st, _ = self.post("rooms/room-1/reroll", {})
        self.assertEqual(st, 409)

        st, _ = self.post("rooms/room-1/submit", {"answer": "kisa"})
        self.assertEqual(st, 400)

        fail_ev = {
            "score": 6, "pass_threshold": 8, "passed": False,
            "breakdown": {"intuition": 2, "math": 2, "clarity": 2},
            "feedback_md": "Sınır durumu eksik kaldı.",
            "gap_summary": "Ağ bölünmesi durumunu atladı.",
        }
        with mock.patch.object(compiler, "evaluate_room_answer", return_value=fail_ev):
            st, body = self.post("rooms/room-1/submit", {"answer": "Yeterince uzun ama eksik cevap denemesi."})
        self.assertEqual(st, 200)
        self.assertFalse(body["evaluation"]["passed"])
        self.assertIsNone(body["room_state"]["active_question"])
        self.assertEqual(len(body["room_state"]["burned"]), 1)
        self.assertIsNone(self.req("GET", "/api/reviews")[1]["card"])

        st, _ = self.post("rooms/room-1/submit", {"answer": "ikinci kez ayni soruya cevap veriyorum"})
        self.assertEqual(st, 409)

        with mock.patch.object(compiler, "discuss_room_mistake", return_value="Çoğunluk kesişimi şart."):
            st, body = self.post("rooms/room-1/discuss", {"message": "Neden çoğunluk gerekiyor?"})
        self.assertEqual(st, 200)
        self.assertEqual(len(body["burned"]["discussion"]), 2)

        fresh_q = {
            "id": "q-roll-999", "attempt_num": 2, "angle": "Ters senaryo",
            "rigor_label": "Teknik & Uygulama",
            "prompt_md": "İki ayrı azınlık aynı anda lider seçerse ne olur?",
            "placeholder": "Yaz...",
            "rubric": {"intuition": "g1", "math": "g2", "clarity": "g3"},
        }
        with mock.patch.object(compiler, "generate_fresh_room_question", return_value=fresh_q):
            st, body = self.post("rooms/room-1/reroll", {})
        self.assertEqual(st, 200)
        self.assertEqual(body["room_state"]["active_question"]["id"], "q-roll-999")
        self.assertNotIn("rubric", set(_deep_keys(body)))

        pass_ev = {
            "score": 9, "pass_threshold": 8, "passed": True,
            "breakdown": {"intuition": 4, "math": 3, "clarity": 2},
            "feedback_md": "Tam isabet.", "gap_summary": "",
        }
        with mock.patch.object(compiler, "evaluate_room_answer", return_value=pass_ev):
            st, body = self.post("rooms/room-1/submit", {"answer": "Çoğunluk şartı iki ayrı lider oluşmasını engeller."})
        self.assertEqual(st, 200)
        self.assertTrue(body["room_state"]["cleared"])
        self.assertFalse(body["lesson"]["rooms"][1]["locked"])
        self.assertTrue(body["lesson"]["rooms"][2]["locked"])
        st, queue = self.req("GET", "/api/reviews")
        self.assertEqual(st, 200)
        self.assertEqual(queue["due_count"], 1)
        self.assertEqual(queue["card"]["burned_id"], "q-r1-seed")
        self.assertEqual(queue["card"]["gap_summary"], fail_ev["gap_summary"])
        self.assertNotIn("rubric", set(_deep_keys(queue)))
        self.assertEqual(self.req("GET", "/api/reviews?summary=1"), (200, {"due_count": 1}))

    def test_04_clear_remaining_rooms_and_boss(self):
        pass_ev = {
            "score": 8, "pass_threshold": 8, "passed": True,
            "breakdown": {"intuition": 3, "math": 3, "clarity": 2},
            "feedback_md": "Geçtin.", "gap_summary": "",
        }
        for rid in ("room-2", "room-3"):
            st, _ = self.post(f"rooms/{rid}/start", {})
            self.assertEqual(st, 200)
            with mock.patch.object(compiler, "evaluate_room_answer", return_value=pass_ev):
                st, body = self.post(f"rooms/{rid}/submit", {"answer": "Bu oda için yeterli uzunlukta doğru mekanizma cevabı."})
            self.assertEqual(st, 200)
        self.assertTrue(body["state"]["rooms_completed"])

        ev_ok = {"passed": True, "feedback_md": "İsabet.", "break_summary": ""}
        for expected in (1, 2, 3):
            with mock.patch.object(compiler, "evaluate_boss_answer", return_value=ev_ok):
                st, b = self.post("boss/submit", {"answer": "Faz cevabı türetme ve sezgisel açıklama."})
            self.assertEqual(st, 200)
            self.assertEqual(b["state"]["boss_phase_idx"], expected)
        self.assertTrue(b["state"]["boss_defeated"])

    def test_05_compile_any_topic_room_lesson_and_delete(self):
        fake_plan = {
            "title": "CRISPR-Cas9 Gen Düzenleme",
            "short_name": "CRISPR-Cas9",
            "subtitle": "Rehber RNA ve hedefli DNA kesimi",
            "source_ref": "Moleküler Biyoloji",
            "rigor_label": "Mekanizma",
            "rooms": [
                {
                    "id": "room-1", "index": 1, "short_title": "Rehber RNA",
                    "title": "Cas9 Hedefi Nasıl Bulur?", "subtitle": "PAM dizisi ve eşleşme",
                    "rigor_label": "Mekanizma", "concept_core": "gRNA + PAM recognition",
                    "lesson_md": "### Hedef arama\n\nCas9 önce PAM arar.",
                    "seed_question": {
                        "angle": "PAM zorunluluğu", "prompt_md": "PAM olmazsa ne olur?",
                        "placeholder": "Yaz...",
                        "rubric": {"intuition": "4p", "math": "4p", "clarity": "2p"},
                    },
                },
                {
                    "id": "room-2", "index": 2, "short_title": "Onarım",
                    "title": "NHEJ vs HDR", "subtitle": "Kesik sonrası hücre yanıtı",
                    "rigor_label": "Mekanizma", "concept_core": "NHEJ knockout vs HDR edit",
                    "lesson_md": "### İki onarım yolu\n\nNHEJ hızlı ama hatalı.",
                    "seed_question": {
                        "angle": "Onarım seçimi", "prompt_md": "Gen nakavtı için hangisi?",
                        "placeholder": "Yaz...",
                        "rubric": {"intuition": "4p", "math": "4p", "clarity": "2p"},
                    },
                },
            ],
            "boss": {
                "title": "CRISPR Boss",
                "phases": [
                    {"id": "phase-1", "bloom_label": "Faz 1 · Apply", "title": "Off-target", "prompt_md": "Soru 1", "rubric": "R1"},
                    {"id": "phase-2", "bloom_label": "Faz 2 · Transfer", "title": "Transfer", "prompt_md": "Soru 2", "rubric": "R2"},
                    {"id": "phase-3", "bloom_label": "Faz 3 · Evaluate", "title": "Evaluate", "prompt_md": "Soru 3", "rubric": "R3"},
                ],
            },
        }
        st, _ = self.req("POST", "/api/compile-rooms", {"topic": ""})
        self.assertEqual(st, 400)

        fake_pdf = base64.b64encode(b"%PDF-1.4\n%fake\n").decode()
        with mock.patch.object(compiler, "call_claude_cli", return_value=json.dumps(fake_plan, ensure_ascii=False)) as cli:
            st, les = self.req("POST", "/api/compile-rooms", {
                "topic": "CRISPR-Cas9",
                "source_text": "Kısa ders notu",
                "source_name": "crispr.pdf",
                "source_pdf_b64": f"data:application/pdf;base64,{fake_pdf}",
                "num_rooms": 2,
            })
        self.assertEqual(st, 200)
        self.assertEqual(les["mode"], "rooms")
        self.assertEqual(les["rigor_label"], "Mekanizma")
        self.assertEqual(len(les["rooms"]), 2)
        self.assertNotIn("rubric", set(_deep_keys(les)))
        # A legacy upload with accompanying text must not issue a second CLI tool turn.
        cli.assert_called_once()
        self.assertEqual(cli.call_args.kwargs.get("tools"), "")
        self.assertIn("Kısa ders notu", cli.call_args.args[0])
        new_id = les["id"]
        self.assertTrue((self.data_dir / new_id / "source.pdf").exists())
        self.assertTrue((self.data_dir / new_id / "source.txt").exists())

        # Delete compiled lesson cleanly
        st, del_res = self.req("POST", f"/api/lessons/{new_id}/delete", {})
        self.assertEqual(st, 200)
        self.assertEqual(del_res["deleted"], new_id)
        self.assertFalse((self.data_dir / new_id).exists())

        # Deleting unknown lesson returns 404
        st, _ = self.req("POST", "/api/lessons/nonexistent/delete", {})
        self.assertEqual(st, 404)

    def test_06_config_endpoint(self):
        st, cfg = self.req("GET", "/api/config")
        self.assertEqual(st, 200)
        self.assertIn("provider", cfg)
        self.assertIn("configured", cfg)
        self.assertNotIn("api_key", json.dumps(cfg).lower())

    def test_review_ratings_are_local_to_a_cleared_attempt(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(compiler, "DATA_DIR", Path(tmp)):
            lesson = _sample_rooms_lesson()
            lesson["state"]["room_progress"]["room-1"] = {
                "cleared": True, "cleared_attempt": {"ts": 123, "score": 9},
                "burned": [{"id": "q1", "prompt_md": "Why?", "answer": "Original", "score": 4}],
            }
            compiler.save_lesson(lesson)
            data = {"room_id": "room-1", "burned_id": "q1", "due_at": 123, "rating": "again"}
            self.assertEqual(self.post("reviews", {**data, "rating": "pass"})[0], 400)
            self.assertEqual(self.post("reviews", {**data, "room_id": "room-2"})[0], 409)
            self.assertEqual(self.post("reviews", {**data, "due_at": 122})[0], 409)
            self.assertEqual(compiler.load_lesson(lesson["id"]), lesson)

            st, queue = self.post("reviews", data)
            self.assertEqual(st, 200)
            self.assertEqual(queue["due_count"], 0)
            self.assertIsNone(queue["card"])
            self.assertEqual(self.post("reviews", data)[0], 409)
            saved = compiler.load_lesson(lesson["id"])
            schedule = saved["state"]["room_progress"]["room-1"]["burned"][0].pop("review")
            self.assertEqual(schedule["due_at"], queue["next_at"])
            self.assertEqual(saved, lesson)
            st, exported = self.req("GET", f"/api/lessons/{lesson['id']}/export")
            self.assertEqual(st, 200)
            self.assertNotIn("review", set(_deep_keys(exported)))
            self.assertEqual(self.post("reset")[0], 200)
            self.assertEqual(self.req("GET", "/api/reviews")[1], {"card": None, "due_count": 0, "next_at": None})


class TestMistakeReviews(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        patch = mock.patch.object(compiler, "DATA_DIR", Path(tmp.name))
        patch.start()
        self.addCleanup(patch.stop)
        self.lesson = _sample_rooms_lesson()
        self.lesson["state"]["room_progress"]["room-1"] = {
            "cleared": True, "cleared_attempt": {"ts": 100},
            "burned": [{"id": "seed", "prompt_md": "Explain the mechanism.", "ts": 10}],
        }
        compiler.save_lesson(self.lesson)

    def test_oldest_first_across_lessons_and_no_locked_content(self):
        earlier = copy.deepcopy(self.lesson)
        earlier["id"] = "z-older"
        earlier["state"]["room_progress"]["room-1"]["cleared_attempt"]["ts"] = 50
        earlier["state"]["room_progress"]["room-3"] = {
            "cleared": True, "burned": [{"id": "locked", "prompt_md": "Hidden"}],
        }
        compiler.save_lesson(earlier)
        compiler.save_lesson(_sample_video_lesson())
        queue = compiler.review_queue()
        self.assertEqual(queue["due_count"], 2)
        self.assertEqual(queue["card"]["lesson_id"], earlier["id"])
        self.assertEqual(queue["card"]["due_at"], 50)
        self.assertEqual(compiler.load_lesson(earlier["id"]), earlier)

    def test_sample_review_does_not_enter_personal_queue(self):
        sample = compiler.load_lesson("flow-matching-en")
        sample["state"]["room_progress"] = self.lesson["state"]["room_progress"]
        compiler.save_lesson(sample)
        self.assertEqual(compiler.review_queue(summary=True)["due_count"], 1)
        self.assertEqual(compiler.review_queue()["card"]["lesson_id"], self.lesson["id"])
        self.assertEqual(compiler.review_queue(samples=True)["card"]["lesson_id"], sample["id"])

    def test_intervals_cap_and_again_restarts_from_one_day(self):
        now = 100
        with mock.patch.object(compiler.time, "time") as clock:
            for days in (1, 3, 7, 14, 30, 30, None, 1):
                clock.return_value = now
                card = compiler.review_queue()["card"]
                if days:
                    self.assertEqual(card["remembered_days"], days)
                card["rating"] = "remembered" if days else "again"
                self.assertTrue(compiler.rate_review(self.lesson["id"], card))
                now += days * 86400 if days else 600
                clock.return_value = now - 1
                self.assertEqual(compiler.review_queue(), {"card": None, "due_count": 0, "next_at": now})
                self.assertFalse(compiler.rate_review(self.lesson["id"], card))

    def test_two_tabs_can_only_rate_the_same_card_once(self):
        card = compiler.review_queue()["card"]
        start = threading.Barrier(2, timeout=5)

        def rate(rating):
            start.wait()
            return compiler.rate_review(self.lesson["id"], {**card, "rating": rating})

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(rate, ("again", "remembered")))
        self.assertCountEqual(results, [True, False])
        self.assertEqual(compiler.review_queue()["due_count"], 0)


class TestYouTubeCompiler(unittest.TestCase):
    def test_youtube_tool_resolution_without_path(self):
        with tempfile.TemporaryDirectory() as td, mock.patch.object(compiler, "BASE_DIR", Path(td)), \
                mock.patch.object(compiler.shutil, "which", return_value=None), \
                mock.patch.object(compiler.importlib.util, "find_spec", return_value=None) as find:
            with self.assertRaisesRegex(RuntimeError, "pip install"):
                compiler.fetch_youtube_metadata_and_transcript("kCc8FmEb1nY")
            find.return_value = object()
            self.assertEqual(compiler._yt_dlp_command()[:3], [sys.executable, "-m", "yt_dlp"])
            exe = Path(td) / ".venv" / ("Scripts/yt-dlp.exe" if os.name == "nt" else "bin/yt-dlp")
            exe.parent.mkdir(parents=True)
            exe.touch()
            self.assertEqual(compiler._yt_dlp_command()[0], str(exe))

    def test_one_original_caption_track_and_unicode(self):
        url = "https://www.youtube.com/watch?v=kCc8FmEb1nY"
        meta = {"title": "Eğitim", "language": "en-US", "duration": 6980,
                "automatic_captions": {"en-orig": [{}], "en": [{}], "tr": [{}]}}

        def fake_tool(*args):
            if "--dump-single-json" in args:
                self.assertEqual(args[-1], url)
                return subprocess.CompletedProcess(args, 0, json.dumps(meta), "")
            info = Path(args[args.index("--load-info-json") + 1])
            self.assertEqual(json.loads(info.read_text(encoding="utf-8")), meta)
            self.assertNotIn(url, args)
            self.assertEqual(args[args.index("--sub-langs") + 1], r"en\-orig")
            (info.parent / "v.en-orig.vtt").write_text(
                "WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nİlk bölüm\n\n"
                "01:56:16.000 --> 01:56:18.000\nSon bölüm\n", encoding="utf-8",
            )
            return subprocess.CompletedProcess(args, 0, "", "")

        with mock.patch.object(compiler, "_run_yt_dlp", side_effect=fake_tool) as run:
            result, text = compiler.fetch_youtube_metadata_and_transcript(compiler.extract_video_id(url))
        self.assertEqual(run.call_count, 2)
        self.assertEqual(result["duration_sec"], 6980)
        self.assertEqual(text, "[00:00] İlk bölüm\n[1:56:16] Son bölüm")
        self.assertEqual(compiler._caption_language({**meta, "subtitles": {"en": [{}]}}), "en")
        self.assertEqual(compiler._caption_language({"language": "tr-TR", "subtitles": {"tr": [{}]}}), "tr")
        with self.assertRaisesRegex(RuntimeError, "No English or Turkish"):
            compiler._caption_language({})

    def test_caption_rate_limit_is_reported_without_calling_the_model(self):
        responses = [
            subprocess.CompletedProcess([], 0, '{"subtitles":{"tr":[{}]}}', ""),
            subprocess.CompletedProcess([], 1, "", "ERROR: HTTP Error 429: Too Many Requests"),
        ]
        with mock.patch.object(compiler, "_run_yt_dlp", side_effect=responses), \
                mock.patch.object(compiler, "call_claude_cli", _no_cli):
            with self.assertRaisesRegex(RuntimeError, "HTTP 429"):
                compiler.compile_youtube_lesson("https://youtu.be/kCc8FmEb1nY")

    def test_long_prompt_uses_stdin_and_resolved_cli(self):
        prompt = "Öğrenme & <test> %PATH% " * 3000
        with mock.patch.object(compiler.shutil, "which", return_value=r"C:\Tools\claude.cmd"), \
                mock.patch.object(compiler.subprocess, "Popen") as spawn:
            child = spawn.return_value.__enter__.return_value
            child.returncode = 0
            child.communicate.side_effect = [subprocess.TimeoutExpired("claude", 0.2), ("Özet", "")]
            result = compiler._call_claude_cli_subprocess(prompt, "sonnet", cancel_event=threading.Event())
        self.assertEqual(result, "Özet")
        self.assertEqual(spawn.call_args.args[0][0], r"C:\Tools\claude.cmd")
        self.assertNotIn(prompt, spawn.call_args.args[0])
        self.assertEqual(spawn.call_args.kwargs["encoding"], "utf-8")
        self.assertEqual([c.kwargs["input"] for c in child.communicate.call_args_list], [prompt, None])


class TestProvidersAndBundledSamples(unittest.TestCase):
    def test_provider_auto_detection_order(self):
        clean_env = {
            "GRASP_PROVIDER": "auto",
            "OPENAI_API_KEY": "",
            "ANTHROPIC_API_KEY": "",
            "GEMINI_API_KEY": "",
            "OLLAMA_HOST": "",
        }
        with mock.patch.dict("os.environ", clean_env, clear=False):
            with mock.patch.object(compiler.shutil, "which", return_value=None):
                with mock.patch.object(compiler, "_ollama_reachable", return_value=False):
                    self.assertEqual(compiler.resolve_provider(), "unconfigured")
                with mock.patch.object(compiler, "_ollama_reachable", return_value=True):
                    self.assertEqual(compiler.resolve_provider(), "ollama")
            with mock.patch.object(compiler.shutil, "which", return_value="/usr/local/bin/claude"):
                self.assertEqual(compiler.resolve_provider(), "claude-cli")
        with mock.patch.dict("os.environ", {**clean_env, "OPENAI_API_KEY": "sk-test"}, clear=False):
            self.assertEqual(compiler.resolve_provider(), "openai")
        with mock.patch.dict("os.environ", {**clean_env, "ANTHROPIC_API_KEY": "sk-ant-test"}, clear=False):
            self.assertEqual(compiler.resolve_provider(), "anthropic")
        with mock.patch.dict("os.environ", {**clean_env, "GEMINI_API_KEY": "gm-test"}, clear=False):
            self.assertEqual(compiler.resolve_provider(), "gemini")

    def test_api_provider_dispatch_and_multimodal_payloads(self):
        tmp = Path(tempfile.mkdtemp(prefix="grasp-prov-"))
        img = tmp / "page.png"
        img.write_bytes(PNG_1x1)
        try:
            # OpenAI-compatible (OpenAI / OpenRouter / Groq / DeepSeek)
            with mock.patch.dict("os.environ", {
                "GRASP_PROVIDER": "openai",
                "OPENAI_API_KEY": "sk-demo",
                "OPENAI_BASE_URL": "https://openrouter.ai/api/v1",
                "GRASP_MODEL": "openai/gpt-4o-mini",
            }, clear=False):
                with mock.patch.object(
                    compiler, "_http_post_json",
                    return_value={"choices": [{"message": {"content": "openai-ok"}}]},
                ) as post:
                    out = compiler.call_llm("Hello", images=[img])
                self.assertEqual(out, "openai-ok")
                url, payload = post.call_args.args
                headers = post.call_args.kwargs["headers"]
                self.assertEqual(url, "https://openrouter.ai/api/v1/chat/completions")
                self.assertEqual(payload["model"], "openai/gpt-4o-mini")
                self.assertEqual(headers["Authorization"], "Bearer sk-demo")
                self.assertEqual(payload["messages"][0]["content"][1]["type"], "image_url")

            # Local Ollama
            with mock.patch.dict("os.environ", {
                "GRASP_PROVIDER": "ollama",
                "OLLAMA_HOST": "http://127.0.0.1:11434",
                "GRASP_MODEL": "qwen2.5:14b",
            }, clear=False):
                with mock.patch.object(
                    compiler, "_http_post_json",
                    return_value={"message": {"content": "ollama-ok"}},
                ) as post:
                    out = compiler.call_llm("Hello", images=[img])
                self.assertEqual(out, "ollama-ok")
                url, payload = post.call_args.args
                self.assertEqual(url, "http://127.0.0.1:11434/api/chat")
                self.assertIn("images", payload["messages"][0])

            # Direct Anthropic API
            with mock.patch.dict("os.environ", {
                "GRASP_PROVIDER": "anthropic",
                "ANTHROPIC_API_KEY": "sk-ant-demo",
                "GRASP_MODEL": "claude-sonnet-4-20250514",
            }, clear=False):
                with mock.patch.object(
                    compiler, "_http_post_json",
                    return_value={"content": [{"type": "text", "text": "anthropic-ok"}]},
                ) as post:
                    out = compiler.call_llm("Hello", images=[img])
                self.assertEqual(out, "anthropic-ok")
                url, payload = post.call_args.args
                headers = post.call_args.kwargs["headers"]
                self.assertEqual(url, "https://api.anthropic.com/v1/messages")
                self.assertEqual(headers["x-api-key"], "sk-ant-demo")
                self.assertEqual(payload["messages"][0]["content"][0]["type"], "image")

            # Google Gemini API
            with mock.patch.dict("os.environ", {
                "GRASP_PROVIDER": "gemini",
                "GEMINI_API_KEY": "gm-demo",
                "GRASP_MODEL": "gemini-2.5-flash",
            }, clear=False):
                with mock.patch.object(
                    compiler, "_http_post_json",
                    return_value={"candidates": [{"content": {"parts": [{"text": "gemini-ok"}]}}]},
                ) as post:
                    out = compiler.call_llm("Hello", images=[img])
                self.assertEqual(out, "gemini-ok")
                url, payload = post.call_args.args
                self.assertIn("gemini-2.5-flash:generateContent", url)
                self.assertIn("inlineData", payload["contents"][0]["parts"][0])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_bundled_english_sample_lesson_and_manim_assets(self):
        tmp = Path(tempfile.mkdtemp(prefix="grasp-seed-"))
        try:
            with mock.patch.object(compiler, "DATA_DIR", tmp / "lessons"):
                bundled = {s["id"] for s in compiler.list_lessons(samples=True)}
                self.assertIn("flow-matching-en", bundled)
                lesson = compiler.load_lesson("flow-matching-en")
                self.assertEqual(compiler.list_lessons(), [])
                self.assertFalse(compiler.DATA_DIR.exists())

            self.assertEqual(lesson["mode"], "rooms")
            self.assertEqual(len(lesson["rooms"]), 3)
            for rm in lesson["rooms"]:
                anim = rm.get("animation") or {}
                src = anim.get("src", "")
                self.assertTrue(src.startswith("/static/samples/flow-matching-en/"), f"Bad anim src: {src}")
                mp4 = ROOT / src.lstrip("/")
                self.assertTrue(mp4.exists() and mp4.stat().st_size > 20_000, f"Missing Manim MP4: {mp4}")

            san = server.sanitize_lesson_for_client(lesson)
            self.assertNotIn("rubric", set(_deep_keys(san)))
            self.assertIn("animation", san["rooms"][0])
            self.assertNotIn("animation", san["rooms"][1])
            self.assertTrue(san["rooms"][1]["locked"])

            # Verify second bundled CS sample (Virtual Memory & Paging) with declarative visual specs
            self.assertIn("virtual-memory-en", bundled)
            with mock.patch.object(compiler, "DATA_DIR", tmp / "lessons"):
                vm = compiler.load_lesson("virtual-memory-en")
            self.assertEqual(len(vm["rooms"]), 3)
            self.assertEqual(vm["rooms"][0]["visual_spec"]["kind"], "schematic")
            self.assertEqual(vm["rooms"][1]["visual_spec"]["kind"], "parametric_curve")
            self.assertEqual(vm["rooms"][2]["visual_spec"]["kind"], "schematic")
            vm_san = server.sanitize_lesson_for_client(vm)
            self.assertIn("visual_spec", vm_san["rooms"][0])
            self.assertNotIn("visual_spec", vm_san["rooms"][1])

            # Verify third bundled Molecular Biology sample (CRISPR-Cas9 Gene Editing — 3D Manim helices + off-target curve)
            self.assertIn("crispr-cas9-en", bundled)
            with mock.patch.object(compiler, "DATA_DIR", tmp / "lessons"):
                bio = compiler.load_lesson("crispr-cas9-en")
            self.assertEqual(len(bio["rooms"]), 3)
            for idx in (0, 2):
                anim = bio["rooms"][idx].get("animation") or {}
                src = anim.get("src", "")
                poster = anim.get("poster", "")
                self.assertTrue(src.startswith("/static/samples/crispr-cas9-en/"), f"Bad CRISPR anim src: {src}")
                mp4 = ROOT / src.lstrip("/")
                png = ROOT / poster.lstrip("/")
                self.assertTrue(mp4.exists() and mp4.stat().st_size > 20_000, f"Missing CRISPR MP4: {mp4}")
                self.assertTrue(png.exists() and png.stat().st_size > 5_000, f"Missing CRISPR poster: {png}")
            self.assertEqual(bio["rooms"][1]["visual_spec"]["kind"], "parametric_curve")

            # Verify fourth bundled Physics sample (Quantum Tunneling & Potential Barriers — Manim wave + STM curve + schematic)
            self.assertIn("quantum-tunneling-en", bundled)
            with mock.patch.object(compiler, "DATA_DIR", tmp / "lessons"):
                phys = compiler.load_lesson("quantum-tunneling-en")
            self.assertEqual(len(phys["rooms"]), 3)
            p_anim = phys["rooms"][0].get("animation") or {}
            self.assertTrue(p_anim.get("src", "").startswith("/static/samples/quantum-tunneling-en/"))
            p_mp4 = ROOT / p_anim["src"].lstrip("/")
            p_png = ROOT / p_anim["poster"].lstrip("/")
            self.assertTrue(p_mp4.exists() and p_mp4.stat().st_size > 20_000, f"Missing Physics MP4: {p_mp4}")
            self.assertTrue(p_png.exists() and p_png.stat().st_size > 5_000, f"Missing Physics poster: {p_png}")
            self.assertEqual(phys["rooms"][1]["visual_spec"]["kind"], "parametric_curve")
            self.assertEqual(phys["rooms"][2]["visual_spec"]["kind"], "schematic")
            norm, errs = compiler.validate_schematic_spec_detailed(phys["rooms"][2]["visual_spec"])
            self.assertEqual(errs, [])
            self.assertIsNotNone(norm)

            # Lessons compiled by Grasp itself with --manim, then corrected by hand before bundling
            for sid, animated in (("galois-quintic-en", 0), ("hash-table-en", 1), ("transformers-en", 0), ("soap-grease-en", 0)):
                with self.subTest(sample=sid), mock.patch.object(compiler, "DATA_DIR", tmp / "lessons"):
                    self.assertIn(sid, bundled)
                    extra = compiler.load_lesson(sid)
                    self.assertEqual(len(extra["boss"]["phases"]), 3)
                    self.assertEqual(extra["state"]["room_progress"], {})
                    e_anim = extra["rooms"][animated]["animation"]
                    for key, floor in (("src", 20_000), ("poster", 5_000)):
                        self.assertTrue(e_anim[key].startswith(f"/static/samples/{sid}/"))
                        self.assertGreater((ROOT / e_anim[key].lstrip("/")).stat().st_size, floor)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestLessonLibrary(unittest.TestCase):
    def test_subjects_are_closed_and_have_artwork(self):
        covers = ET.parse(ROOT / "static" / "covers.svg").findall("{*}symbol")
        ids = {symbol.attrib["id"] for symbol in covers}
        self.assertTrue((set(compiler._SUBJECT_TERMS) | {"general"}) <= ids)
        for title, subject in (("İşletim Sistemleri", "computing"), ("Kuantum Fiziği", "physics"),
                               ("Linear algebra", "math"), ("Dünya Tarihi", "history"),
                               ("Yapay Zekâ", "ai"), ("Piano", "music"), ("My notes", "general")):
            self.assertEqual(compiler.lesson_subject({"title": title, "subject": "../bad"}), subject)
        self.assertEqual(compiler.lesson_subject({"title": "Notes", "subject": "law"}), "law")

    @mock.patch.dict(os.environ, {"GRASP_FACTCHECK": "off"})
    def test_compilation_selects_only_bundled_manim_scenes(self):
        plan = {"title": "Numerical integration", "subject": "math", "rooms": [
            {"title": "Euler", "manim_scene": "euler_decay"},
            {"title": "Other", "manim_scene": "unknown", "animation": {"src": "arbitrary.mp4"}},
        ]}
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(compiler, "DATA_DIR", Path(tmp)), \
                mock.patch.object(compiler, "call_claude_cli", return_value=json.dumps(plan)) as llm, \
                mock.patch.dict("os.environ", {"GRASP_VISUALS": "auto"}):
            lesson = compiler.compile_room_lesson("Integration", num_rooms=2)
            self.assertEqual(llm.call_count, 1)
            self.assertIn("euler_decay", llm.call_args.args[0])
            first, other = lesson["rooms"]
            self.assertTrue(first["animation"]["src"].endswith("/room2_euler.mp4"))
            self.assertEqual(first["visual"], "euler_step")
            self.assertNotIn("animation", other)
            self.assertEqual(compiler.list_lessons()[0]["subject"], "math")
            with mock.patch.dict("os.environ", {"GRASP_VISUALS": "off"}):
                no_lab = compiler.compile_room_lesson("Plain text", num_rooms=2)
                self.assertNotIn("animation", no_lab["rooms"][0])


class TestCouncilReleaseFeatures(unittest.TestCase):
    """Tests for Opus+Neon Council release: LaTeX JSON repair, visual_spec, CSRF config, jobs, export/import/reset."""

    def test_latex_safe_json_extraction_and_silent_escape_recovery(self):
        # Raw LLM output where \frac -> \f, \theta -> \t, \beta -> \b, \nabla -> \n, plus invalid \sqrt
        raw = '{"text": "We compute \\frac{1}{2} + \\theta + \\beta + \\nabla p and \\sqrt{h}."}'
        parsed = compiler._extract_json_block(raw)
        self.assertIn("\\frac{1}{2}", parsed["text"])
        self.assertIn("\\theta", parsed["text"])
        self.assertIn("\\beta", parsed["text"])
        self.assertIn("\\nabla", parsed["text"])
        self.assertIn("\\sqrt{h}", parsed["text"])
        # Legitimate newline before normal English prose must NOT be corrupted into \n
        prose = compiler._extract_json_block('{"p": "Line one.\\nThe next line."}')
        self.assertEqual(prose["p"], "Line one.\nThe next line.")

    def test_visual_spec_validator_and_safe_math_parser(self):
        # Mandatory predict prompt enforced
        no_predict = {
            "kind": "stage_flow",
            "title": "Test",
            "stages": [
                {"label": "A", "detail": "d1"},
                {"label": "B", "detail": "d2"},
                {"label": "C", "detail": "d3"},
            ],
        }
        self.assertIsNone(compiler.validate_visual_spec(no_predict))

        # Valid parametric_curve (EAT slowdown)
        good_curve = {
            "kind": "parametric_curve",
            "title": "EAT vs Fault Rate",
            "predict": "Predict slowdown at x=10 with p=4 ms.",
            "x_label": "Faults / 10k",
            "y_label": "Slowdown",
            "x_range": [0, 12],
            "y_range": [0, 100],
            "param": {"name": "p", "label": "Service ms", "min": 1, "max": 10, "step": 0.5, "default": 4},
            "curves": [{"label": "EAT", "expr": "1 + x * p", "color": "amber"}],
            "threshold": {"y": 10, "label": "10x cap"},
        }
        val = compiler.validate_visual_spec(good_curve)
        self.assertIsNotNone(val)
        self.assertAlmostEqual(compiler.eval_safe_math_expr("1 + x * p", 10.0, 4.0), 41.0)

        # Injection / unsafe math rejected
        evil_curve = copy.deepcopy(good_curve)
        evil_curve["curves"][0]["expr"] = "__import__('os').system('echo hi')"
        self.assertIsNone(compiler.validate_visual_spec(evil_curve))
        # Bounded exponent -> NaN rather than DoS
        self.assertTrue(compiler.math.isnan(compiler.eval_safe_math_expr("2 ^ 999", 1.0, 1.0)))
        self.assertTrue(compiler.math.isnan(compiler.eval_safe_math_expr("1 / (x - x)", 2.0, 1.0)))

    @mock.patch.dict(os.environ, {"GRASP_FACTCHECK": "off"})
    def test_compile_fallback_ladder_strips_visuals_on_broken_json(self):
        tmp = Path(tempfile.mkdtemp(prefix="grasp-fb-"))
        valid_plan = {
            "title": "Fallback Topic",
            "short_name": "Fallback",
            "rigor_label": "Technical",
            "rooms": [
                {
                    "id": "room-1", "index": 1, "short_title": "Core",
                    "title": "Room 1", "subtitle": "Sub", "concept_core": "C1",
                    "lesson_md": "### Core\n\nText.",
                    "seed_question": {"prompt_md": "Q1?", "rubric": {"intuition": "i", "math": "m", "clarity": "c"}},
                },
                {
                    "id": "room-2", "index": 2, "short_title": "Next",
                    "title": "Room 2", "subtitle": "Sub", "concept_core": "C2",
                    "lesson_md": "### Next\n\nText.",
                    "seed_question": {"prompt_md": "Q2?", "rubric": {"intuition": "i", "math": "m", "clarity": "c"}},
                },
            ],
            "boss": {"title": "Boss", "phases": [{"id": "p1", "bloom_label": "Phase 1 · Apply", "title": "T1", "prompt_md": "P1", "rubric": "R1"}]},
        }
        calls = {"n": 0}

        def fake_cli(prompt, **kw):
            calls["n"] += 1
            if calls["n"] <= 2:
                return "{broken truncated json"
            self.assertNotIn('"visual_spec"', prompt)
            return json.dumps(valid_plan)

        try:
            with mock.patch.object(compiler, "DATA_DIR", tmp / "lessons"):
                with mock.patch.object(compiler, "call_claude_cli", side_effect=fake_cli):
                    les = compiler.compile_room_lesson("Fallback Topic", num_rooms=2)
            self.assertEqual(calls["n"], 3)  # 1st attempt + 1 repair + 1 visual-free recompile
            self.assertEqual(len(les["rooms"]), 2)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_http_config_csrf_dns_rebinding_jobs_export_import_reset(self):
        tmp = Path(tempfile.mkdtemp(prefix="grasp-c2-"))
        data_dir = tmp / "data"
        env_file = tmp / ".env"
        env_file.write_text("GRASP_NOTES_DIR=/tmp/my-notes\n", encoding="utf-8")
        (data_dir / ROOMS_LESSON_ID).mkdir(parents=True)
        (data_dir / ROOMS_LESSON_ID / "lesson.json").write_text(
            json.dumps(_sample_rooms_lesson(), ensure_ascii=False), encoding="utf-8"
        )
        patches = [
            mock.patch.object(compiler, "DATA_DIR", data_dir),
            mock.patch.object(compiler, "BASE_DIR", tmp),
            mock.patch.object(compiler, "call_claude_cli", _no_cli),
        ]
        for p in patches:
            p.start()
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.GraspHandler)
        port = httpd.server_address[1]
        th = threading.Thread(target=httpd.serve_forever, daemon=True)
        th.start()

        def req(method, path, body=None, extra_headers=None, host_hdr=None):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            try:
                data = json.dumps(body).encode() if isinstance(body, (dict, list)) else body
                hdrs = {}
                if data is not None:
                    hdrs["Content-Type"] = "application/json"
                if host_hdr:
                    hdrs["Host"] = host_hdr
                if extra_headers:
                    hdrs.update(extra_headers)
                conn.request(method, path, body=data, headers=hdrs)
                r = conn.getresponse()
                raw = r.read()
                try:
                    return r.status, json.loads(raw.decode("utf-8"))
                except ValueError:
                    return r.status, raw.decode("utf-8", errors="ignore")
            finally:
                conn.close()

        try:
            # 1) Index injects CSRF meta token on loopback
            st, html = req("GET", "/")
            self.assertEqual(st, 200)
            self.assertIn(server.CSRF_TOKEN, html)

            # 2) POST /api/config without CSRF token -> 403
            st, _ = req("POST", "/api/config", {"provider": "ollama"})
            self.assertEqual(st, 403)

            # 3) DNS rebinding Host header -> 403 even with CSRF token
            st, _ = req(
                "POST", "/api/config", {"provider": "ollama"},
                extra_headers={"X-Grasp-Token": server.CSRF_TOKEN},
                host_hdr="evil.attacker.com:8765",
            )
            self.assertEqual(st, 403)

            # 4) Valid loopback + CSRF saves .env atomically with 0600, preserving GRASP_NOTES_DIR
            with mock.patch.dict("os.environ", {}, clear=False), \
                    mock.patch.object(os, "chmod", wraps=os.chmod) as chmod:
                st, cfg = req(
                    "POST", "/api/config",
                    {"provider": "openai", "model": "gpt-4o-mini", "secret": "sk-unit-test-secret"},
                    extra_headers={"X-Grasp-Token": server.CSRF_TOKEN},
                )
                self.assertEqual(st, 200)
                self.assertEqual(cfg["provider"], "openai")
                self.assertTrue(cfg["has_key"])
                self.assertNotIn("sk-unit-test-secret", json.dumps(cfg))
                env_txt = env_file.read_text(encoding="utf-8")
                self.assertIn("GRASP_NOTES_DIR=/tmp/my-notes", env_txt)
                self.assertIn("OPENAI_API_KEY=sk-unit-test-secret", env_txt)
                # Windows stat exposes only a read-only flag. Verify the actual chmod
                # request there and additionally check effective mode bits on POSIX.
                chmod.assert_any_call(env_file, 0o600)
                if os.name == "posix":
                    self.assertEqual(env_file.stat().st_mode & 0o777, 0o600)

                # Test connection endpoint
                with mock.patch.object(compiler, "call_llm", return_value="OK"):
                    st, t_res = req("POST", "/api/config/test", {}, extra_headers={"X-Grasp-Token": server.CSRF_TOKEN})
                self.assertEqual(st, 200)
                self.assertTrue(t_res["ok"])

            # 5) Body size cap -> 413 on oversized /api/config (> 64 KB)
            st, _ = req(
                "POST", "/api/config", b'{"provider":"auto","pad":"' + b"x" * (70 * 1024) + b'"}',
                extra_headers={"X-Grasp-Token": server.CSRF_TOKEN},
            )
            self.assertEqual(st, 413)

            # 6) Export -> maliciously tampered Import (path traversal ID + evil anim + fake boss_defeated)
            st, pkg = req("GET", f"/api/lessons/{ROOMS_LESSON_ID}/export")
            self.assertEqual(st, 200)
            self.assertEqual(pkg["format_version"], 1)
            self.assertNotIn("state", pkg["lesson"])
            pkg["lesson"]["id"] = "../../.ssh"
            pkg["lesson"]["rooms"][0]["animation"] = {"src": "/etc/passwd", "title": "evil"}
            pkg["lesson"]["state"] = {"boss_defeated": True}
            st, imp = req("POST", "/api/lessons/import", pkg)
            self.assertEqual(st, 200)
            imp_id = imp["lesson"]["id"]
            self.assertTrue(imp_id.startswith("imp-"))
            self.assertNotIn("animation", imp["lesson"]["rooms"][0])
            self.assertFalse(imp["lesson"]["state"]["boss_defeated"])

            # 7) Reset lesson progress cleanly
            les_disk = compiler.load_lesson(imp_id)
            les_disk["state"]["boss_defeated"] = True
            compiler.save_lesson(les_disk)
            st, rst = req("POST", f"/api/lessons/{imp_id}/reset", {})
            self.assertEqual(st, 200)
            self.assertFalse(rst["lesson"]["state"]["boss_defeated"])

            # 8) Background job polling + real cancel
            gate_ev = threading.Event()

            def slow_compile(**kw):
                cev = kw.get("cancel_event")
                for _ in range(30):
                    if cev and cev.is_set():
                        raise compiler.CompileCancelledError("Cancelled")
                    gate_ev.wait(0.05)
                return _sample_rooms_lesson()

            with mock.patch.object(compiler, "compile_room_lesson", side_effect=slow_compile):
                st, started = req("POST", "/api/jobs/compile-rooms", {"topic": "Cancel Test", "num_rooms": 2})
                self.assertEqual(st, 202)
                jid = started["job_id"]
                st, snap = req("GET", f"/api/jobs/{jid}")
                self.assertEqual(st, 200)
                self.assertIn(snap["status"], ("running", "done"))
                st, can = req("POST", f"/api/jobs/{jid}/cancel", {})
                self.assertEqual(st, 200)
                self.assertEqual(can["status"], "cancelled")
                st, snap2 = req("GET", f"/api/jobs/{jid}")
                self.assertEqual(snap2["status"], "cancelled")

            # 9) Council R2 Origin hardening: opaque Origin: null & cross-origin POST rejected with 403
            st, _ = req("POST", f"/api/lessons/{imp_id}/reset", {}, extra_headers={"Origin": "null"})
            self.assertEqual(st, 403)
            st, _ = req("POST", f"/api/lessons/{imp_id}/reset", {}, extra_headers={"Origin": "https://evil.example"})
            self.assertEqual(st, 403)
            st, _ = req("POST", f"/api/lessons/{imp_id}/reset", {}, extra_headers={"Origin": f"http://127.0.0.1:{port}"})
            self.assertEqual(st, 200)
        finally:
            httpd.shutdown()
            httpd.server_close()
            th.join(5)
            for p in reversed(patches):
                p.stop()
            shutil.rmtree(tmp, ignore_errors=True)

    def test_schematic_validator_simulation_and_degradation(self):
        # 1) Both Virtual Memory sample schematics pass full validation & Python simulation
        vm_path = Path(__file__).resolve().parent.parent / "samples" / "virtual-memory-en" / "lesson.json"
        vm = json.loads(vm_path.read_text(encoding="utf-8"))
        for rm_idx in (0, 2):
            norm, errs = compiler.validate_schematic_spec_detailed(vm["rooms"][rm_idx]["visual_spec"])
            self.assertEqual(errs, [], f"Room {rm_idx + 1} errors: {errs}")
            self.assertIsNotNone(norm)
            self.assertEqual(norm["kind"], "schematic")

        # 1b) Coerce elements array with explicit ids into dict (common LLM shape)
        as_list = copy.deepcopy(vm["rooms"][0]["visual_spec"])
        as_list["elements"] = [{"id": k, **v} for k, v in as_list["elements"].items()]
        norm_l, errs_l = compiler.validate_schematic_spec_detailed(as_list)
        self.assertEqual(errs_l, [])
        self.assertIsNotNone(norm_l)
        self.assertIsInstance(norm_l["elements"], dict)

        # 2) Reject unknown key at root / op level
        bad_key = copy.deepcopy(vm["rooms"][0]["visual_spec"])
        bad_key["pixel_width"] = 900
        norm, errs = compiler.validate_schematic_spec_detailed(bad_key)
        self.assertIsNone(norm)
        self.assertTrue(any("unknown keys" in e for e in errs))

        # 3) Reject transfer into already-occupied slot (eviction MUST be explicit!)
        bad_overwrite = copy.deepcopy(vm["rooms"][2]["visual_spec"])
        bad_overwrite["steps"][2]["ops"] = [
            {"op": "transfer", "from": "ram.s2", "to": "ram.s0", "p": 1},
        ]
        norm, errs = compiler.validate_schematic_spec_detailed(bad_overwrite)
        self.assertIsNone(norm)
        self.assertTrue(any("occupied anchor" in e for e in errs))

        # 4) Reject transfer from empty slot
        bad_empty = copy.deepcopy(vm["rooms"][2]["visual_spec"])
        bad_empty["steps"][0]["ops"] = [
            {"op": "transfer", "from": "swap.s0", "to": "swap.s1", "p": 1},
        ]
        norm, errs = compiler.validate_schematic_spec_detailed(bad_empty)
        self.assertIsNone(norm)
        self.assertTrue(any("empty anchor" in e for e in errs))

        # 5) Reject duplicate write in the same phase
        bad_conflict = copy.deepcopy(vm["rooms"][0]["visual_spec"])
        bad_conflict["steps"][0]["ops"] = [
            {"op": "set", "target": "va.vpn", "value": "1", "p": 1},
            {"op": "set", "target": "va.vpn", "value": "2", "p": 1},
        ]
        norm, errs = compiler.validate_schematic_spec_detailed(bad_conflict)
        self.assertIsNone(norm)
        self.assertTrue(any("duplicate write" in e for e in errs))

        # 6) Graceful degradation to stage_flow + needs_custom gap telemetry logging
        degraded = compiler._degrade_schematic_to_stage_flow(bad_key)
        self.assertIsNotNone(degraded)
        self.assertEqual(degraded["kind"], "stage_flow")
        self.assertGreaterEqual(len(degraded["stages"]), 3)

        tmp = Path(tempfile.mkdtemp(prefix="grasp-gap-"))
        try:
            with mock.patch.object(compiler, "DATA_DIR", tmp):
                compiler._log_visual_gap("rm-test", "room-1", "Fluid Dynamics", "Requires 2D Navier-Stokes vortex field")
                gap_file = tmp / "_visual_gaps.jsonl"
                self.assertTrue(gap_file.exists())
                rec = json.loads(gap_file.read_text(encoding="utf-8").strip())
                self.assertEqual(rec["topic"], "Fluid Dynamics")
                self.assertIn("Navier-Stokes", rec["reason"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestLocalManimHook(unittest.TestCase):
    """Tests for opt-in local --manim hook: AST safety gate, env stripping, HTTP CSRF/403, and graceful fallback."""

    def test_ast_safety_gate_accepts_clean_scene_and_blocks_escapes(self):
        good = (
            "from manim import *\n"
            "import numpy as np\n"
            "import math\n\n"
            "class WaveDemo(Scene):\n"
            "    def construct(self):\n"
            "        self.camera.background_color = '#08090B'\n"
            "        dot = Dot(np.array([math.sin(0.5), 0.0, 0.0]))\n"
            "        self.play(FadeIn(dot))\n"
        )
        self.assertEqual(compiler.validate_manim_source(good), "WaveDemo")

        bad_cases = [
            "import os\nfrom manim import *\nclass S(Scene):\n    def construct(self): os.system('id')\n",
            "from subprocess import Popen\nfrom manim import *\nclass S(Scene):\n    def construct(self): pass\n",
            "from manim import *\nclass S(Scene):\n    def construct(self): open('/etc/passwd').read()\n",
            "from manim import *\nclass S(Scene):\n    def construct(self): eval('1+1')\n",
            "from manim import *\nclass S(Scene):\n    def construct(self): ().__class__.__bases__\n",
            "from manim import *\nclass S(Scene):\n    def construct(self): type('X', (), {})\n",
            "from manim import *\ndef helper(): return 1\n",
        ]
        for bad in bad_cases:
            with self.assertRaises(ValueError, msg=f"AST gate failed to reject: {bad!r}"):
                compiler.validate_manim_source(bad)

    def test_sanitized_subprocess_env_strips_secrets(self):
        with mock.patch.dict("os.environ", {
            "OPENAI_API_KEY": "sk-secret",
            "ANTHROPIC_API_KEY": "sk-ant-secret",
            "GEMINI_API_KEY": "gm-secret",
            "GITHUB_TOKEN": "ghp_secret",
            "CUSTOM_SECRET": "topsecret",
            "PATH": "/usr/bin:/bin",
        }, clear=True):
            env = compiler._sanitized_subprocess_env()
        self.assertEqual(env.get("PATH"), "/usr/bin:/bin")
        for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GITHUB_TOKEN", "CUSTOM_SECRET"):
            self.assertNotIn(k, env)

    def test_manim_endpoint_opt_in_csrf_render_media_and_export_isolation(self):
        tmp = Path(tempfile.mkdtemp(prefix="grasp-manim-http-"))
        data_dir = tmp / "data"
        (data_dir / ROOMS_LESSON_ID).mkdir(parents=True)
        (data_dir / ROOMS_LESSON_ID / "lesson.json").write_text(
            json.dumps(_sample_rooms_lesson(), ensure_ascii=False), encoding="utf-8"
        )
        patches = [
            mock.patch.object(compiler, "DATA_DIR", data_dir),
            mock.patch.object(compiler, "BASE_DIR", tmp),
        ]
        for p in patches:
            p.start()
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.GraspHandler)
        port = httpd.server_address[1]
        th = threading.Thread(target=httpd.serve_forever, daemon=True)
        th.start()

        def req(method, path, body=None, extra_headers=None):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            try:
                data = json.dumps(body).encode() if isinstance(body, (dict, list)) else body
                hdrs = {}
                if data is not None:
                    hdrs["Content-Type"] = "application/json"
                if extra_headers:
                    hdrs.update(extra_headers)
                conn.request(method, path, body=data, headers=hdrs)
                r = conn.getresponse()
                raw = r.read()
                try:
                    return r.status, json.loads(raw.decode("utf-8"))
                except ValueError:
                    return r.status, raw
            finally:
                conn.close()

        good_code = (
            "```python\n"
            "from manim import *\n"
            "class GraspConceptScene(Scene):\n"
            "    def construct(self):\n"
            "        self.wait(1)\n"
            "```"
        )

        def fake_render(code, scene_cls, out_mp4, out_poster, cancel_event=None, timeout=120):
            out_mp4.parent.mkdir(parents=True, exist_ok=True)
            out_mp4.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 1024)
            out_poster.write_bytes(PNG_1x1)
            return out_mp4, out_poster

        try:
            url = f"/api/lessons/{ROOMS_LESSON_ID}/rooms/room-1/manim"
            # 1) Missing CSRF token -> 403
            with mock.patch.dict("os.environ", {"GRASP_MANIM": "1"}, clear=False):
                st, _ = req("POST", url, {})
                self.assertEqual(st, 403)

            # 2) Opt-in disabled -> 403 even with CSRF token
            with mock.patch.dict("os.environ", {"GRASP_MANIM": "0"}, clear=False):
                st, _ = req("POST", url, {}, extra_headers={"X-Grasp-Token": server.CSRF_TOKEN})
                self.assertEqual(st, 403)

            # 3) Enabled + CSRF + mocked Manim runner -> 200, serves /media/<id>/manim/room-1.mp4, stripped on export
            with mock.patch.dict("os.environ", {"GRASP_MANIM": "1"}, clear=False), \
                 mock.patch.object(compiler, "detect_manim_runner", return_value=["manim"]), \
                 mock.patch.object(compiler, "call_claude_cli", return_value=good_code), \
                 mock.patch.object(compiler, "_run_manim_render", side_effect=fake_render):
                st, cfg = req("GET", "/api/config")
                self.assertEqual(st, 200)
                self.assertTrue(cfg["manim_enabled"])
                self.assertTrue(cfg["manim_available"])

                st, res = req("POST", url, {}, extra_headers={"X-Grasp-Token": server.CSRF_TOKEN})
                self.assertEqual(st, 200, res)
                anim = res["animation"]
                self.assertTrue(anim["src"].startswith(f"/media/{ROOMS_LESSON_ID}/manim/room-1.mp4"))
                self.assertTrue((data_dir / ROOMS_LESSON_ID / "manim" / "room-1.py").exists())

                # Serve rendered MP4 over HTTP
                mp4_url = anim["src"].split("?", 1)[0]
                st_m, raw_mp4 = req("GET", mp4_url)
                self.assertEqual(st_m, 200)
                self.assertTrue(raw_mp4.startswith(b"\x00\x00\x00\x18ftypmp42"))

                # Portable export strips local /media/ animation links so shared files stay valid
                st_e, pkg = req("GET", f"/api/lessons/{ROOMS_LESSON_ID}/export")
                self.assertEqual(st_e, 200)
                self.assertNotIn("animation", pkg["lesson"]["rooms"][0])
        finally:
            httpd.shutdown()
            httpd.server_close()
            th.join(5)
            for p in reversed(patches):
                p.stop()
            shutil.rmtree(tmp, ignore_errors=True)

    def test_compile_room_lesson_manim_failure_never_breaks_lesson(self):
        tmp = Path(tempfile.mkdtemp(prefix="grasp-manim-fb-"))
        valid_plan = {
            "title": "Wave Mechanics",
            "short_name": "Waves",
            "rigor_label": "Math",
            "rooms": [
                {
                    "id": "room-1", "index": 1, "short_title": "Wave",
                    "title": "Standing Waves", "subtitle": "Nodes", "concept_core": "Standing waves",
                    "lesson_md": "### Nodes\n\nWave interference.",
                    "seed_question": {"prompt_md": "Why nodes?", "rubric": {"intuition": "i", "math": "m", "clarity": "c"}},
                },
                {
                    "id": "room-2", "index": 2, "short_title": "Harmonics",
                    "title": "Harmonics", "subtitle": "Modes", "concept_core": "Discrete modes",
                    "lesson_md": "### Harmonics\n\nQuantized modes.",
                    "seed_question": {"prompt_md": "Why discrete?", "rubric": {"intuition": "i", "math": "m", "clarity": "c"}},
                },
            ],
            "boss": {"title": "Boss", "phases": [{"id": "p1", "bloom_label": "Phase 1 · Apply", "title": "T", "prompt_md": "P", "rubric": "R"}]},
        }
        try:
            with mock.patch.object(compiler, "DATA_DIR", tmp / "lessons"), \
                 mock.patch.dict("os.environ", {"GRASP_MANIM": "1"}, clear=False), \
                 mock.patch.object(compiler, "detect_manim_runner", return_value=["manim"]), \
                 mock.patch.object(compiler, "call_claude_cli", return_value=json.dumps(valid_plan)), \
                 mock.patch.object(compiler, "render_room_manim_animation", side_effect=RuntimeError("manim boom")):
                les = compiler.compile_room_lesson("Wave Mechanics", num_rooms=2, generate_manim=True)
            self.assertEqual(len(les["rooms"]), 2)
            self.assertNotIn("animation", les["rooms"][0])
            gap_file = tmp / "lessons" / "_visual_gaps.jsonl"
            self.assertTrue(gap_file.exists())
            self.assertIn("manim_render_failed", gap_file.read_text(encoding="utf-8"))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


def _tiny_schematic(cell="Hız"):
    return {
        "kind": "schematic", "version": 1, "title": "Döngü", "predict": "Önce hangisi değişir?",
        "elements": {
            "t": {"type": "table", "title": "Durum", "cols": ["Ad", "Değer"], "rows": [[cell, "1"], ["Yük", "2"]]},
        },
        "layout": [["t"]], "links": [],
        "steps": [
            {"caption": "Başlangıç.", "ops": [{"op": "focus", "targets": ["t"], "p": 1}]},
            {"caption": "Hangisi artar?", "ask": {"pick": "t", "answer": "t.r1", "hint": "Yüke bak."},
             "ops": [{"op": "focus", "targets": ["t"], "p": 1},
                     {"op": "set", "target": "t.r1.c1", "value": "9", "tone": "bad", "p": 2}]},
        ],
    }


class CustomTopicRobustnessTest(unittest.TestCase):
    """Failures found by compiling unfamiliar topics end to end."""

    def _plan(self, visual_spec):
        room = {
            "title": "Oda", "lesson_md": "### Giriş\n\nIşık hızı 300 km/s kadardır.",
            "seed_question": {"prompt_md": "Neden?", "rubric": {"intuition": "a", "math": "b", "clarity": "c"}},
            "visual_spec": visual_spec,
        }
        return {"title": "Ders", "subject": "physics", "rooms": [room], "boss": {"phases": []}}

    def _compile(self, *replies):
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(compiler, "DATA_DIR", Path(tmp)), \
                mock.patch.object(compiler, "call_claude_cli", side_effect=list(replies)) as cli:
            return compiler.compile_room_lesson("Işık", num_rooms=2), cli

    def test_prompt_states_the_limits_the_validator_enforces(self):
        prompt = compiler._build_room_compile_prompt("Işık", "lise", 3, "", "")
        self.assertIn("each cell <=10ch", prompt)
        self.assertIn("unit(<=10ch)", prompt)
        self.assertIn("play only AFTER the learner answers", prompt)
        self.assertNotIn("STRICT ASCII ONLY inside `visual_spec`", prompt)

    def test_long_unit_is_reported_instead_of_cut_mid_word(self):
        spec = _tiny_schematic()
        spec["elements"]["m"] = {"type": "meter", "title": "Kalan", "value": 1, "max": 2, "unit": "shuffles"}
        spec["layout"].append(["m"])
        self.assertEqual(compiler.validate_visual_spec(spec)["elements"]["m"]["unit"], "shuffles")
        spec["elements"]["m"]["unit"] = "permutations"
        self.assertIn("unit", compiler.validate_schematic_spec_detailed(spec)[1][0])

    def test_rejected_schematic_is_repaired_once(self):
        bad = _tiny_schematic("çok uzun bir hücre")
        lesson, cli = self._compile(
            json.dumps(self._plan(bad)), json.dumps(_tiny_schematic()), '{"fixes": []}')
        self.assertEqual(lesson["rooms"][0]["visual_spec"]["kind"], "schematic")
        self.assertIn("18ch > 10ch", cli.call_args_list[1].args[0])

    def test_failed_schematic_repair_never_breaks_the_lesson(self):
        lesson, _ = self._compile(
            json.dumps(self._plan(_tiny_schematic("çok uzun bir hücre"))), RuntimeError("down"), RuntimeError("down"))
        self.assertEqual(lesson["rooms"][0]["lesson_md"].count("300 km/s"), 1)

    def test_fact_check_applies_only_verbatim_fixes(self):
        fixes = {"fixes": [
            {"id": "room-1", "old": "300 km/s", "new": "300.000 km/s"},
            {"id": "room-1", "old": "derste olmayan cümle", "new": "x"},
            {"id": "room-1", "old": "Yük", "new": "x"},
            {"id": "room-9", "old": "300 km/s", "new": "x"},
        ]}
        lesson, _ = self._compile(json.dumps(self._plan(_tiny_schematic())), json.dumps(fixes))
        room = lesson["rooms"][0]
        self.assertIn("300.000 km/s", room["lesson_md"])
        self.assertEqual(room["visual_spec"]["elements"]["t"]["rows"][1][0], "Yük")

    def test_fact_check_cannot_break_a_valid_lab(self):
        rooms = [{"id": "room-1", "lesson_md": "m", "visual_spec": compiler.validate_visual_spec(_tiny_schematic("Hızlanma"))}]
        reply = '{"fixes": [{"id": "room-1", "old": "Hızlanma", "new": "Çok uzun ivmelenme"}]}'
        with mock.patch.object(compiler, "call_claude_cli", return_value=reply):
            self.assertEqual(compiler._fact_check_rooms("t", rooms, [], ""), 0)
        self.assertEqual(rooms[0]["visual_spec"]["elements"]["t"]["rows"][0][0], "Hızlanma")

    def test_fact_check_can_be_disabled(self):
        with mock.patch.dict(os.environ, {"GRASP_FACTCHECK": "off"}):
            _, cli = self._compile(json.dumps(self._plan(None)))
        self.assertEqual(cli.call_count, 1)

    def test_gate_needs_three_on_both_main_axes(self):
        room = {"title": "R", "concept_core": "c"}
        q = {"prompt_md": "q", "rubric": {}}
        cases = {(4, 4, 2): True, (3, 4, 2): True, (4, 3, 1): True, (3, 3, 2): True,
                 (2, 4, 2): False, (4, 2, 2): False, (3, 3, 1): False}
        for (i, m, c), expected in cases.items():
            raw = json.dumps({"breakdown": {"intuition": i, "math": m, "clarity": c},
                              "feedback_md": "f", "gap_summary": "the gap"})
            with mock.patch.object(compiler, "call_claude_cli", return_value=raw):
                res = compiler.evaluate_room_answer(room, q, "an answer")
            self.assertEqual(res["passed"], expected, (i, m, c))
            self.assertEqual(res["gap_summary"], "" if expected else "the gap")

    def test_gate_never_passes_an_open_part(self):
        room = {"title": "R", "concept_core": "c"}
        q = {"prompt_md": "q", "rubric": {}}
        for status, expected in {"ok": True, "wrong": True, "missing": False, "Restated ": False}.items():
            raw = json.dumps({"parts": [{"ask": "a", "quote": "x", "status": "ok"}, {"ask": "b", "status": status}],
                              "breakdown": {"intuition": 4, "math": 4, "clarity": 2},
                              "feedback_md": "f", "gap_summary": "the gap"})
            with mock.patch.object(compiler, "call_claude_cli", return_value=raw):
                res = compiler.evaluate_room_answer(room, q, "an answer")
            self.assertEqual(res["passed"], expected, status)
            self.assertEqual(res["score"], 10 if expected else 8)

    def test_fact_check_runs_two_readers_and_survives_one_failing(self):
        rooms = [{"id": "room-1", "lesson_md": "The tab is the bar's debt."}]
        phases = [{"id": "phase-1", "prompt_md": "Why?", "rubric": "Why, and proposes a fix."}]

        def reader(prompt, **kw):
            if "exam moderator" in prompt:
                return '{"fixes": [{"id": "phase-1", "old": "Why, and proposes a fix.", "new": "Explains why."}]}'
            raise RuntimeError("down")

        with mock.patch.object(compiler, "call_claude_cli", side_effect=reader) as cli:
            self.assertEqual(compiler._fact_check_rooms("t", rooms, phases, ""), 1)
        self.assertEqual(cli.call_count, 2)
        self.assertEqual(phases[0]["rubric"], "Explains why.")

    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_burn_card_explains_an_axis_shortfall(self):
        src = (Path(__file__).resolve().parents[1] / "static" / "app.js").read_text(encoding="utf-8")
        fn = re.search(r"^function axisShortfall\(.*?^}", src, re.M | re.S).group(0)
        js = fn + """
const ev = (i, m, c) => ({score: i + m + c, breakdown: {intuition: i, math: m, clarity: c}});
console.log(JSON.stringify([axisShortfall(ev(2,4,2), 8, {}), axisShortfall(ev(4,2,2), 8, {rigor_label: 'Yapı'}),
  axisShortfall(ev(2,3,2), 8, {}), axisShortfall(ev(3,3,2), 8, {}), axisShortfall(null, 8, {})]));"""
        out = json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)
        self.assertEqual(out, ["Intuition needs at least 3/4 to clear.", "Yapı needs at least 3/4 to clear.", "", "", ""])

    def test_damped_oscillation_expression_fits_and_limits_match_js(self):
        # A second-order step response, the standard PID picture, is 121 characters and 96 tokens.
        expr = ("1-exp(-((0.4+p)/2)*x)*(cos(2*sqrt(1-((0.4+p)/4)^2)*x)+(((0.4+p)/4)/sqrt(1-((0.4+p)/4)^2))"
                "*sin(2*sqrt(1-((0.4+p)/4)^2)*x))")
        self.assertGreater(len(expr), 120)
        self.assertAlmostEqual(compiler.eval_safe_math_expr(expr, 0, 0.6), 0.0)
        self.assertAlmostEqual(compiler.eval_safe_math_expr(expr, 40, 0.6), 1.0, places=3)
        with self.assertRaises(ValueError):
            compiler.eval_safe_math_expr("x+" * 119 + "x+x+x", 1, 1)
        with self.assertRaises(ValueError):
            compiler.eval_safe_math_expr("+".join(["x"] * 81), 1, 1)
        js = (ROOT / "static" / "plots.js").read_text(encoding="utf-8")
        self.assertIn(f"expr.length > {compiler.MAX_EXPR_CHARS})", js)
        self.assertIn(f"toks.length > {compiler.MAX_EXPR_TOKENS})", js)

    def test_curve_labels_and_units_stay_readable(self):
        curve = {
            "kind": "parametric_curve", "title": "Direnç", "predict": "Hangi eğri önce yükselir?",
            "x_range": [0, 1], "y_range": [0, 1],
            "param": {"min": 0, "max": 2, "unit": "1/saat", "label": "Duyarlılar üzerindeki ilaç baskısı"},
            "curves": [{"label": "Göreli mikrodurum sayısı (büyük N yaklaşımı)", "expr": "x*p"}],
        }
        spec = compiler.validate_visual_spec(curve)
        self.assertEqual(spec["param"]["unit"], "/saat")
        self.assertEqual(spec["param"]["label"], "Duyarlılar üzerindeki ilaç baskısı")
        self.assertEqual(spec["curves"][0]["label"], "Göreli mikrodurum sayısı (büyük N")

    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_markdown_tables_and_spaced_superscripts_render(self):
        src = (Path(__file__).resolve().parents[1] / "static" / "app.js").read_text(encoding="utf-8")
        src += (ROOT / "static" / "plots.js").read_text(encoding="utf-8")
        fns = "\n".join(re.search(rf"^function {n}\(.*?^}}", src, re.M | re.S).group(0)
                        for n in ("esc", "inline", "mdToHtml", "formatSchUnit"))
        md = "Önce\n| Ad | **Değer** |\n|---|:--:|\n| $|x|$ | $-10\\,^\\circ$ |\nSonra"
        js = f"var L = null, S = {{}};\n{fns}\nconsole.log(JSON.stringify([mdToHtml({json.dumps(md)}), formatSchUnit('kg'), formatSchUnit('şok'), formatSchUnit('%')]));"
        html, kg, sok, pct = json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)
        self.assertIn("<th>Ad</th><th><b>Değer</b></th>", html)
        self.assertIn("<td>$|x|$</td><td>$-10\\,{}^\\circ$</td>", html)
        self.assertTrue(html.startswith("<p>Önce</p>") and html.endswith("<p>Sonra</p>"))
        self.assertEqual((kg, sok, pct), (" kg", " şok", "%"))

    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_ask_step_hides_the_answer_until_it_is_given(self):
        modules = ("plots.js", "schematic.js")
        src = "\n".join((ROOT / "static" / file).read_text(encoding="utf-8") for file in modules)
        src = re.sub(r"^  ", "", src, flags=re.M)
        names = ("cloneSchState", "buildSchematicBaseState", "resolveSchAnchorRef", "clearTransientStates",
                 "applySchOp", "computeSchematicSnapshots", "schematicAskState", "schematicStepReveals", "schematicBusyElements",
                 "schematicAnchorLabel", "formatLabTick", "niceLabStep")
        fns = "\n".join(re.search(rf"^function {n}\(.*?^}}", src, re.M | re.S).group(0) for n in names)
        spec = compiler.validate_visual_spec(_tiny_schematic())
        js = fns + f"""
        var spec = {json.dumps(spec)}, snaps = computeSchematicSnapshots(spec);
        var cell = function (st) {{ return resolveSchAnchorRef(st, 't.r1.c1').obj; }};
        var asked = schematicAskState(spec.steps[1], snaps.before[1]);
        console.log(JSON.stringify([cell(asked).value, cell(asked).tone, cell(snaps.after[1]).value, asked.focus,
          schematicStepReveals(spec.steps[0]), schematicStepReveals(spec.steps[1]),
          schematicAnchorLabel(spec, 't.r1'), formatLabTick(0.25, 0.25), formatLabTick(75, 25), formatLabTick(-0.001, 0.1),
          [75 / 4, 0.625, 10, 0.25, 160 / 4].map(niceLabStep),
          schematicBusyElements({{ask: {{pick: 'a'}}, ops: [{{op: 'send', from: 'b.x', to: 'c.y'}}, {{op: 'focus', targets: ['d']}}]}})]));"""
        out = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout
        self.assertEqual(json.loads(out), ["2", "neutral", "9", ["t"], False, True, "Yük", "0.25", "75", "0.0", [20, 0.5, 10, 0.25, 50],
                                           {"a": True, "b": True, "c": True}])


if __name__ == "__main__":
    unittest.main()
