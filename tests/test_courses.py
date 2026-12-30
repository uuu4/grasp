"""PDF reader priority, local plans and the exact boundary of a model request."""
from __future__ import annotations

import http.client
import json
import re
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import compiler
import courses
import server


class PdfReaders(unittest.TestCase):
    def test_native_order_and_physical_page_numbers(self):
        path = Path("lecture.pdf")
        reader = mock.Mock()
        reader.PdfReader.return_value.pages = [
            SimpleNamespace(extract_text=lambda: " One "),
            SimpleNamespace(extract_text=lambda: None),
            SimpleNamespace(extract_text=lambda: "Three"),
        ]
        with mock.patch.dict(sys.modules, {"pypdf": reader}), \
                mock.patch.object(compiler.shutil, "which", return_value="pdftotext") as which, \
                mock.patch.object(compiler.subprocess, "run") as command:
            command.return_value = SimpleNamespace(returncode=0, stdout=" One\n\f\fThree\n\f")
            self.assertEqual(compiler.extract_pdf_pages(path), (["One", "", "Three"], "pdftotext"))
            reader.PdfReader.assert_not_called()
            self.assertIn("UTF-8", command.call_args.args[0])
            command.return_value = SimpleNamespace(returncode=0, stdout="\f\f")
            self.assertEqual(compiler.extract_pdf_pages(path), (["One", "", "Three"], "pypdf"))
            command.side_effect = OSError("unavailable")
            self.assertEqual(compiler.extract_pdf_pages(path)[1], "pypdf")
            which.return_value = None
            command.reset_mock()
            self.assertEqual(compiler.extract_pdf_pages(path)[1], "pypdf")
            command.assert_not_called()
            reader.PdfReader.side_effect = ValueError("unsupported")
            self.assertEqual(compiler.extract_pdf_pages(path), ([], ""))

    def test_type_and_mode_are_independent(self):
        cases = [
            (["Bölüm 1 · Giriş", "örnek", "Bölüm 2 · Hesap"], "book", "course"),
            (["ISBN 978-0-00", "short"], "book", "single"),
            (["1. Hafta · Hareket", "deney", "2. Hafta · Kuvvet"], "notes", "course"),
            (["Hafta 3 · Hareket", "deney"], "notes", "single"),
            (["Özet\nAnahtar kelimeler", "Kaynakça"], "paper", "single"),
            (["Abstract\nDOI 10.1234/a", "References"], "paper", "single"),
            (["• Key point"] * 8, "slides", "single"),
            (["no headings"] * 500, "notes", "course"),
        ]
        for pages, kind, mode in cases:
            with self.subTest(kind=kind, mode=mode):
                result = courses.inspect_pages(pages)
                self.assertEqual((result["document_type"], result["mode"]), (kind, mode))
        self.assertEqual(courses.inspect_pages(["example"] * 8, landscape=True)["document_type"], "slides")

    def test_bookmarks_blank_pages_repeated_headers_and_long_sections(self):
        outline = [{"start": 2, "title": "First"}, {"start": 5, "title": "Second"},
                   {"start": 900, "title": "Bad link"}, {"start": 5, "title": "Duplicate"}]
        plan = courses.inspect_pages(["", "text", "text", "", "text", ""], outline=outline)
        self.assertEqual(plan["chapters"], [{"start": 1, "title": "First"}, {"start": 5, "title": "Second"}])
        pages = ["Chapter 1\nIntroduction"] * 8 + ["Chapter 2\nChapter two"] * 4
        self.assertEqual([ch["start"] for ch in courses.inspect_pages(pages)["chapters"]], [1, 9])
        dense = courses.inspect_pages(["x" * 24000, "y" * 24000])
        self.assertEqual(len(dense["chapters"]), 2)
        self.assertEqual(dense["mode"], "course")
        with self.assertRaisesRegex(ValueError, "Split"):
            courses.selection(dense["pages"], 1, 2)
        with self.assertRaisesRegex(ValueError, "selectable"):
            courses.inspect_pages([" ", "\n"])

    def test_sparse_chapters_follow_their_actual_boundaries(self):
        outline = [{"start": 1, "title": "Introduction"}, {"start": 38, "title": "Dynamics"}]
        result = courses.inspect_pages(["a short page"] * 75, name="Ders_Notları.pdf", outline=outline)
        self.assertEqual(result["document_type"], "notes")
        self.assertEqual(result["chapters"], outline)
        with self.assertRaisesRegex(ValueError, "shorter excerpt"):
            courses.selection(["x" * courses.MAX_TEXT], 1, 1)


def answer():
    room = {"title": "Mechanics", "lesson_md": "A cart moves on a track.",
            "seed_question": {"prompt_md": "Compare the positions."}}
    return json.dumps({"title": "Motion", "rooms": [room] * 3,
                       "boss": {"title": "Test", "phases": [{"prompt_md": "Apply this to a train."}]}})


class CourseRequests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data_dir = Path(temp.name)
        for patch in (mock.patch.object(compiler, "DATA_DIR", self.data_dir),
                      mock.patch.object(compiler, "SAMPLES_DIR", self.data_dir / "samples"),
                      mock.patch.object(compiler, "get_lan_ip", return_value="127.0.0.1"),
                      mock.patch.object(server, "_JOBS", {})):
            patch.start()
            self.addCleanup(patch.stop)
        llm = mock.patch.object(compiler, "call_llm", return_value=answer())
        self.model = llm.start()
        self.addCleanup(llm.stop)
        self.http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.GraspHandler)
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        threading.Thread(target=self.http.serve_forever, args=(0.02,), daemon=True).start()

    def request(self, path, body=None, status=200):
        client = http.client.HTTPConnection(*self.http.server_address, timeout=5)
        try:
            headers = {}
            if isinstance(body, bytes):
                headers["Content-Type"] = "application/pdf"
            elif body is not None:
                headers["Content-Type"] = "application/json"
                body = json.dumps(body)
            client.request("POST" if body is not None else "GET", path, body, headers)
            response = client.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status, status, str(result)[:150])
            return result
        finally:
            client.close()

    def wait_job(self, jid, expected="done"):
        for _ in range(250):
            job = self.request("/api/jobs/" + jid)
            if job["status"] not in ("running", "cancelling"):
                self.assertEqual(job["status"], expected, job["error"])
                return job["lesson"]
            time.sleep(0.01)
        self.fail("Job did not finish")

    def plan(self, pages):
        draft = self.request("/api/pdf/inspect", {"pages": pages, "name": "Physics.pdf"})
        return {"pages": draft["pages"], "chapters": draft["chapters"], "title": "Physics",
                "document_type": "notes", "num_rooms": 3}

    def test_pdf_endpoints_local_only(self):
        pdf = b"%PDF-1.4\nexample"
        with mock.patch.object(compiler, "extract_pdf_pages", return_value=([], "")) as read:
            self.assertTrue(self.request("/api/pdf/inspect", pdf)["fallback"])
            self.assertFalse(read.call_args.args[0].exists())
            read.return_value = (["Abstract\nkeywords", "References"], "pdftotext")
            result = self.request("/api/pdf/inspect?name=paper.pdf", pdf)
            self.assertEqual(result["document_type"], "paper")
            self.assertEqual(result["engine"], "pdftotext")
        self.request("/api/pdf/inspect", b"not a pdf", 400)
        self.request("/api/pdf/inspect", {"pages": ["", " "]}, 400)
        self.assertFalse(list(self.data_dir.iterdir()))
        self.model.assert_not_called()

    def test_500_pages_only_chosen_chapter_is_sent_and_cached(self):
        pages = [f"OBS_{i:03d}" for i in range(1, 501)]
        draft = self.plan(pages)
        self.assertGreater(len(draft["chapters"]), 1)
        course = self.request("/api/courses", draft, 201)["course"]
        self.assertEqual(course["chapters"][-1]["end"], 500)
        index = self.request("/api/lessons")
        self.assertEqual(index["lessons"], [])
        self.assertNotIn("OBS_", json.dumps(index))
        self.assertFalse(any(c["ready"] for c in index["courses"][0]["chapters"]))
        self.assertEqual(len(list(self.data_dir.rglob("*.pdf"))), 0)
        self.model.assert_not_called()
        target = course["chapters"][-1]
        request = {"course_id": course["id"], "number": target["number"]}
        def generate():
            job = self.request("/api/jobs/compile-chapter", request, 202)
            return self.wait_job(job["job_id"])

        lesson = generate()
        self.assertEqual(lesson["course_chapter"]["start"], target["start"])
        self.assertEqual(lesson["source_ref"], f"Physics · pp. {target['start']}–500")
        self.assertNotIn("rubric", json.dumps(lesson))
        prompt = self.model.call_args.args[0]
        self.assertEqual(re.findall(r"OBS_\d{3}", prompt), pages[target["start"] - 1:])
        self.assertIn("[p. 500]", prompt)
        self.assertEqual(self.model.call_args.kwargs["add_dirs"], [])
        self.assertEqual(self.model.call_args.kwargs["tools"], "")
        self.assertFalse(self.model.call_args.kwargs["images"])
        saved = compiler.load_lesson(lesson["id"])
        saved["state"]["boss_defeated"] = True
        compiler.save_lesson(saved)
        self.assertTrue(generate()["state"]["boss_defeated"])
        self.model.assert_called_once()
        index = self.request("/api/lessons")
        self.assertEqual(index["courses"][0]["completed"], 1)
        self.assertEqual(index["lessons"][0]["course_id"], course["id"])
        self.request(f"/api/courses/{course['id']}/delete", {})
        self.assertEqual(self.request("/api/lessons")["courses"], [])
        self.assertFalse((self.data_dir / lesson["id"]).exists())

    def test_edited_type_title_and_boundary_are_authoritative(self):
        draft = self.plan(["Chapter 1 - A\nLEFT", "MIDDLE", "Chapter 2 - B\nRIGHT"])
        draft["chapters"][1].update(start=2, title="Dynamics")
        course = self.request("/api/courses", draft, 201)["course"]
        self.assertEqual(course["document_type"], "notes")
        self.assertEqual(course["chapters"][0]["end"], 1)
        request = {"course_id": course["id"], "number": 2}
        endpoint = "/api/jobs/compile-chapter"
        for invalid in (dict(request, number=True), dict(request, number=0), dict(request, number=3),
                        dict(request, source_text="OTHER"), dict(request, course_id="../other")):
            self.request(endpoint, invalid, 400)
        self.model.assert_not_called()
        self.wait_job(self.request(endpoint, request, 202)["job_id"])
        prompt = self.model.call_args.args[0]
        for expected in ("Dynamics", "Lecture notes", "MIDDLE", "RIGHT"):
            self.assertIn(expected, prompt)
        self.assertNotIn("LEFT", prompt)

    def test_invalid_edits_never_leave_partial_courses(self):
        body = self.plan(["one", "", "three"])
        for starts in ([2], [1, 0], [1, 1], [1, 3, 2], [1, 4], [1, True], [1, 2, 3]):
            body["chapters"] = [{"start": start, "title": "Part"} for start in starts]
            self.request("/api/courses", body, 400)
        body["pages"] = ["one", "x" * 45001]
        body["chapters"] = [{"start": 1, "title": "Part"}]
        self.request("/api/courses", body, 400)
        self.assertEqual(list(self.data_dir.rglob("*.txt")), [])
        self.assertEqual(self.request("/api/lessons")["courses"], [])
        self.model.assert_not_called()

    def test_duplicate_tabs_cancel_and_retry(self):
        started = threading.Event()
        def blocking_model(prompt, **kwargs):
            started.set()
            kwargs["cancel_event"].wait(3)
            raise compiler.CompileCancelledError("cancelled")

        self.model.side_effect = blocking_model
        course = courses.create(self.plan(["Chapter 1 - Intro", "Chapter 2 - Next"]))
        endpoint = "/api/jobs/compile-chapter"
        request = {"course_id": course["id"], "number": 1}
        jid = self.request(endpoint, request, 202)["job_id"]
        self.assertTrue(started.wait(1))
        self.assertEqual(self.request(endpoint, request, 202)["job_id"], jid)
        self.request(f"/api/courses/{course['id']}/delete", {}, 400)
        self.request(f"/api/jobs/{jid}/cancel", {})
        self.wait_job(jid, "cancelled")
        self.assertFalse(self.request("/api/lessons")["courses"][0]["chapters"][0]["ready"])
        self.model.side_effect = None
        self.wait_job(self.request(endpoint, request, 202)["job_id"])
        self.assertEqual(self.model.call_count, 2)

    def test_incomplete_result_is_not_cached(self):
        course = courses.create(self.plan(["Page one"]))
        self.model.return_value = '{"rooms":[{"title":"Empty"}]}'
        with self.assertRaisesRegex(RuntimeError, "incomplete"):
            courses.open_chapter(course["id"], 1)
        self.assertEqual(self.request("/api/lessons")["lessons"], [])
        self.assertFalse((self.data_dir / course["chapters"][0]["lesson_id"]).exists())
        self.model.return_value = answer()
        courses.open_chapter(course["id"], 1)
        self.assertEqual(self.model.call_count, 2)
