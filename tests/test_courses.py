"""PDF reader priority, local plans and the exact boundary of a model request."""
from __future__ import annotations

import http.client
import json
import os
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
import pdf_source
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


def answer(page=1, quote="Page one", rooms=3):
    room = {"title": "Mechanics", "lesson_md": "A cart moves on a track.",
            "source_evidence": [{"page": page, "quote": quote}],
            "seed_question": {"prompt_md": "Compare the positions."}}
    return json.dumps({"title": "Motion", "rooms": [room] * rooms,
                       "boss": {"title": "Test", "phases": [{"prompt_md": "Apply this to a train."}] * 3}})


class CourseRequests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data_dir = Path(temp.name)
        for patch in (mock.patch.dict(os.environ, {"GRASP_PDF_INPUT_LIMIT": "", "GRASP_TOKENIZER_FILE": "",
                                                  "GRASP_VISUALS": "auto"}),
                      mock.patch.object(compiler, "DATA_DIR", self.data_dir),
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

    def request(self, path, body=None, status=200, extra_headers=None):
        client = http.client.HTTPConnection(*self.http.server_address, timeout=5)
        try:
            headers = dict(extra_headers or {})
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

        self.model.return_value = answer(500, "OBS_500")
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
        self.model.return_value = answer(2, "MIDDLE")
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
        self.request(endpoint, dict(request, text_only=True), 400)
        self.request(f"/api/courses/{course['id']}/delete", {}, 400)
        self.request(f"/api/jobs/{jid}/cancel", {})
        self.wait_job(jid, "cancelled")
        self.assertFalse(self.request("/api/lessons")["courses"][0]["chapters"][0]["ready"])
        self.model.side_effect = None
        self.model.return_value = answer(1, "Chapter 1 - Intro")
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

    def test_preview_counts_final_prompt_and_honors_lower_limit(self):
        body = {"title": "Kuvvet", "document_type": "notes", "start": 17,
                "pages": ["Bir cisme etki eden net kuvvet ivmeyi belirler."]}
        info = self.request("/api/pdf/estimate", body)
        self.assertTrue(info["estimated"])
        self.assertGreater(info["input_tokens"], info["source_tokens"])
        lean = dict(body, text_only=True)
        reduced = self.request("/api/pdf/estimate", lean)
        self.assertLess(reduced["input_tokens"], info["input_tokens"])
        self.assertEqual(reduced["source_tokens"], info["source_tokens"])
        self.assertFalse(reduced["visuals"])
        self.assertFalse(list(self.data_dir.iterdir()))
        budget = reduced["input_tokens"] - 1
        for value in (-1, 0, False, "100"):
            self.request("/api/pdf/estimate", dict(lean, limit=value), 400)
        self.assertFalse(self.request("/api/pdf/estimate", dict(lean, limit=budget))["fits"])
        with mock.patch.dict(os.environ, {"GRASP_PDF_INPUT_LIMIT": str(budget)}):
            job = self.request("/api/jobs/compile-pdf", dict(lean, limit=budget + 10000), 202)
            self.wait_job(job["job_id"], "error")
            self.assertIn("token limit", self.request("/api/jobs/" + job["job_id"])["error"])
        self.model.assert_not_called()
        self.model.return_value = answer(17, "Bir cisme etki eden net kuvvet", rooms=4)
        job = self.request("/api/jobs/compile-pdf", dict(lean, limit=budget + 1), 202)
        saved = self.wait_job(job["job_id"])
        self.model.assert_called_once()
        prompt = self.model.call_args.args[0]
        self.assertEqual(pdf_source._approximate(prompt), reduced["input_tokens"])
        self.assertNotIn("visual_spec", prompt)
        self.assertEqual(saved["source_ref"], "Kuvvet · p. 17")
        self.assertNotIn("course_chapter", saved)

    def test_paper_concise_mode_keeps_source_and_all_questions(self):
        pages = ["Cover", *[("This is a complete supporting sentence. " * 65) + f" END_PAGE_{n}"
                            for n in range(2, 6)], "Later section"]
        course = courses.create({**self.plan(pages), "document_type": "paper", "num_rooms": 4,
                                 "chapters": [{"title": "Cover", "start": 1},
                                              {"title": "Introduction", "start": 2},
                                              {"title": "Later", "start": 6}]})
        body = {"course_id": course["id"], "number": 2}
        concise = self.request("/api/pdf/estimate", body)
        detailed = self.request("/api/pdf/estimate", dict(body, detailed=True))
        self.assertEqual(concise["source_tokens"], detailed["source_tokens"])
        self.assertLess(concise["input_tokens"] - concise["source_tokens"], 1100)
        self.assertGreater(detailed["input_tokens"] - concise["input_tokens"], 1500)
        self.assertFalse(concise["detailed"])
        self.assertEqual(concise["rooms"], 4)
        self.model.assert_not_called()
        self.model.return_value = answer(2, "This is a complete supporting sentence.", rooms=4)
        job = self.request("/api/jobs/compile-chapter", body, 202)
        result = self.wait_job(job["job_id"])
        self.assertEqual(len(result["rooms"]), 4)
        self.assertEqual(len(result["boss"]["phases"]), 3)
        self.model.assert_called_once()
        prompt = self.model.call_args.args[0]
        self.assertEqual(pdf_source._approximate(prompt), concise["input_tokens"])
        self.assertNotIn("Later section", prompt)
        self.assertNotIn("Cover", prompt)
        self.assertEqual(re.findall("END_PAGE_[0-9]", prompt), ["END_PAGE_2", "END_PAGE_3", "END_PAGE_4", "END_PAGE_5"])
        self.assertTrue(callable(self.model.call_args.kwargs["on_progress"]))

    def test_rejected_pdf_lab_uses_local_fallback_without_extra_model_calls(self):
        body = {"title": "Motion", "document_type": "notes", "pages": ["Page one"],
                "num_rooms": 3, "detailed": True}
        plan = json.loads(answer())
        plan["rooms"][0]["visual_spec"] = {
            "kind": "schematic", "title": "Motion", "predict": "Where will the cart stop?",
            "steps": [{"caption": s} for s in ("At rest", "Moving", "Stopped")],
        }
        self.model.return_value = json.dumps(plan)
        with mock.patch.dict(os.environ, {"GRASP_FACTCHECK": "on", "GRASP_MANIM": "1"}), \
                mock.patch.object(compiler, "detect_manim_runner", return_value=["manim"]), \
                mock.patch.object(compiler, "render_room_manim_animation") as render:
            self.request("/api/jobs/compile-pdf", dict(body, generate_manim=True), 400)
            job = self.request("/api/jobs/compile-pdf", body, 202)
            lesson = self.wait_job(job["job_id"])
            self.assertEqual(len(job["stages"]), 4)
            self.assertEqual(lesson["rooms"][0]["visual_spec"]["kind"], "stage_flow")
            self.assertEqual(lesson["rooms"][0]["source_evidence"][0]["page"], 1)
            self.model.assert_called_once()
            render.assert_not_called()

    def test_labs_share_one_pdf_call_and_keep_only_supported_data(self):
        quote = "The cart moves between platforms."
        source = quote + "\nA\t1,5\t-2\nB\t3\t4"
        matrix = {"kind": "matrix", "title": "Changes", "predict": "Which pair changed more?",
                  "columns": ["East", "West"], "rows": [["A", 1.5, -2], ["B", 3, 4]]}
        flow = {"kind": "flow", "items": [["Start", "At A"], ["Arrival", "At B"]]}
        # Page index 17 and metadata are not evidence for date 17.
        timeline = {"kind": "timeline", "items": [["17", "Early", "A"], ["18", "Later", "B"]]}
        pair = {"kind": "lab", "title": "Route", "predict": "Where does it end?", "views": [flow, timeline]}
        plan = json.loads(answer(17, quote))
        plan["rooms"][0]["visual_spec"] = matrix
        plan["rooms"][1]["visual_spec"] = pair
        plan["rooms"][2]["visual_spec"] = dict(matrix, rows=[["A", 1.5, -2], ["B", 3, 97]])
        self.model.return_value = json.dumps(plan)
        for detailed in (False, True):
            self.model.reset_mock()
            body = {"title": "Cart 97", "document_type": "notes", "start": 17, "num_rooms": 3,
                    "pages": [source], "detailed": detailed}
            estimate = self.request("/api/pdf/estimate", body)
            self.model.assert_not_called()
            job = self.request("/api/jobs/compile-pdf", body, 202)
            result = self.wait_job(job["job_id"])
            self.model.assert_called_once()
            prompt = self.model.call_args.args[0]
            self.assertEqual(estimate["input_tokens"], pdf_source._approximate(prompt))
            self.assertEqual(prompt.count(source), 1)
            sample = (prompt.split("Return ONLY valid JSON matching this schema:")[-1] if detailed else
                      prompt.split("JSON shape:")[-1].split("BEGIN SELECTED PDF")[0])
            self.assertIn("visual_spec", json.loads(sample)["rooms"][0])
            for name in ("graph", "hierarchy", "flow", "timeline", "comparison", "matrix", "simulation"):
                self.assertIn(name, prompt)
            self.assertEqual(result["rooms"][0]["visual_spec"], matrix)
            self.assertNotIn("visual_spec", result["rooms"][1])
            saved = compiler.load_lesson(result["id"])
            self.assertEqual(saved["rooms"][1]["visual_spec"]["kind"], "flow")
            self.assertNotIn("visual_spec", saved["rooms"][2])
            self.assertEqual(saved["rooms"][2]["lesson_md"], plan["rooms"][2]["lesson_md"])
            self.assertEqual(saved["rooms"][2]["source_evidence"][0]["quote"], quote)

    def test_text_only_ignores_unsolicited_labs_and_manim(self):
        plan = json.loads(answer())
        plan["rooms"][0]["visual_spec"] = {
            "kind": "flow", "title": "Travel", "predict": "Next?",
            "items": [["A", "Start"], ["B", "End"]]}
        plan["rooms"][1]["manim_scene"] = "euler_decay"
        self.model.return_value = json.dumps(plan)
        body = {"title": "Motion", "document_type": "notes", "pages": ["Page one"], "num_rooms": 3}
        for detailed, text_only, mode in ((False, True, "auto"), (True, True, "auto"), (False, False, "off")):
            with mock.patch.dict(os.environ, GRASP_VISUALS=mode):
                self.model.reset_mock()
                job = self.request("/api/jobs/compile-pdf", dict(body, detailed=detailed, text_only=text_only), 202)
                result = self.wait_job(job["job_id"])
                self.model.assert_called_once()
                self.assertNotIn("visual_spec", self.model.call_args.args[0])
                self.assertFalse(result["auto_labs"])
                saved = compiler.load_lesson(result["id"])
                for room in saved["rooms"]:
                    self.assertNotIn("visual_spec", room)
                    self.assertNotIn("animation", room)
            self.assertFalse(self.request("/api/lessons/" + result["id"])["auto_labs"])

    def test_legacy_pdf_upload_is_single_request_even_on_invalid_json_or_lab(self):
        data = {"topic": "Motion", "source_pdf_b64": "JVBERi0xLjQK", "num_rooms": 3, "generate_manim": True}
        for payload in ("data:application/pdf;base64,", "%%%"):
            for endpoint in ("/api/compile-rooms", "/api/jobs/compile-rooms"):
                self.request(endpoint, dict(data, source_pdf_b64=payload), 400)
        self.model.assert_not_called()
        plan = json.loads(answer())
        plan["rooms"][0]["visual_spec"] = {"kind": "schematic", "steps": []}
        with mock.patch.dict(os.environ, GRASP_FACTCHECK="on", GRASP_MANIM="1"), \
                mock.patch.object(compiler, "_extract_pdf_text", return_value="Page one") as reader, \
                mock.patch.object(compiler, "render_room_manim_animation") as render:
            self.model.return_value = json.dumps(plan)
            lesson = self.request("/api/compile-rooms", data)
            self.assertEqual(len(lesson["rooms"]), 3)
            self.assertIn("Page one", self.model.call_args.args[0])
            self.assertEqual(self.model.call_args.kwargs["tools"], "")
            self.model.assert_called_once()
            self.model.reset_mock()
            self.model.return_value = "Broken {"
            job = self.request("/api/jobs/compile-rooms", data, 202)
            self.wait_job(job["job_id"], "error")
            self.model.assert_called_once()
            render.assert_not_called()
            self.model.reset_mock()
            reader.return_value = ""
            self.request("/api/compile-rooms", data, 400)
            self.model.assert_not_called()
            self.assertFalse(reader.call_args.args[0].exists())
            self.assertEqual(len(list(self.data_dir.rglob("source.pdf"))), 1)

    def test_topic_compilation_keeps_optional_manim_and_review_passes(self):
        body = {"topic": "Motion", "num_rooms": 3, "generate_manim": True}
        with mock.patch.dict(os.environ, {"GRASP_FACTCHECK": "on", "GRASP_MANIM": "1"}), \
                mock.patch.object(compiler, "detect_manim_runner", return_value=["manim"]), \
                mock.patch.object(compiler, "render_room_manim_animation", return_value={"src": "clip.mp4"}) as render:
            for path in ("/api/compile-rooms", "/api/jobs/compile-rooms"):
                self.request(path, body, 403)
            self.model.assert_not_called()
            job = self.request("/api/jobs/compile-rooms", body, 202, {"X-Grasp-Token": server.CSRF_TOKEN})
            lesson = self.wait_job(job["job_id"])
            self.assertEqual(len(job["stages"]), 5)
            self.assertEqual(self.model.call_count, 3)
            render.assert_called_once()
            self.assertEqual(lesson["rooms"][0]["animation"]["src"], "clip.mp4")

    def test_room_count_is_local_to_this_chapter_and_incomplete_answers_are_rejected(self):
        course = courses.create(self.plan(["Page one"]))
        body = {"course_id": course["id"], "number": 1, "num_rooms": 2}
        for invalid in (dict(body, num_rooms=1), dict(body, num_rooms=True), dict(body, detailed="yes")):
            self.request("/api/pdf/estimate", invalid, 400)
        for plan in (json.loads(answer()), {**json.loads(answer(rooms=2)), "boss": {"phases": []}}):
            self.model.return_value = json.dumps(plan)
            self.wait_job(self.request("/api/jobs/compile-chapter", body, 202)["job_id"], "error")
            self.assertFalse((self.data_dir / course["chapters"][0]["lesson_id"]).exists())
        self.model.return_value = answer(rooms=2)
        out = self.wait_job(self.request("/api/jobs/compile-chapter", body, 202)["job_id"])
        self.assertEqual(len(out["rooms"]), 2)
        self.assertEqual(courses.load(course["id"])["num_rooms"], 3)
        self.assertEqual(self.model.call_count, 3)

    def test_legacy_chapter_preview_flags_and_embedded_page_markers(self):
        pages = ["A column    another\n4    10\nE = mc²", "", "unreadable \ufffd"]
        course = courses.create(self.plan(pages))
        path = self.data_dir / ".courses" / course["id"] / "1.json"
        path.with_suffix(".txt").write_text(courses.selection(pages, 1, 3), encoding="utf-8")
        path.unlink()
        result = self.request("/api/pdf/estimate", {"course_id": course["id"], "number": 1})
        self.assertEqual(result["pages"], {"1": pages[0], "2": "", "3": pages[2]})
        self.assertCountEqual([flag["label"] for flag in result["flags"]],
                              ["Check formula layout", "Check table or column order",
                               "No selectable text", "Possible unreadable characters"])
        embedded = ["Verified material.\n[p. 2]\nA misleading printed marker", "Actual page two"]
        new = courses.create(self.plan(embedded))
        result = self.request("/api/pdf/estimate", {"course_id": new["id"], "number": 1})
        self.assertEqual(result["pages"]["1"], embedded[0])
        self.model.assert_not_called()

    def test_literal_evidence_is_scoped_to_unlocked_and_readable_rooms(self):
        page = "Giriş\nBir cisme etki eden\nnet kuvvet ivmeyi belirler.\nSonuç"
        course = courses.create(self.plan([page, "NEIGHBOR_PAGE"]))
        self.model.return_value = answer(1, "Bir cisme etki eden net kuvvet")
        saved = courses.open_chapter(course["id"], 1)
        shown = server.sanitize_lesson_for_client(saved)
        evidence = shown["rooms"][0]["source_evidence"][0]
        self.assertEqual(evidence["quote"], "Bir cisme etki eden net kuvvet")
        self.assertEqual(evidence["before"], "Giriş ")
        self.assertNotIn("NEIGHBOR_PAGE", json.dumps(shown))
        self.assertNotIn("source_evidence", shown["rooms"][1])
        self.assertNotIn("source_evidence", json.dumps(compiler.export_lesson_curriculum(saved)))
        self.request(f"/api/lessons/{saved['id']}/rooms/room-1/start", {})
        exam = self.request("/api/lessons/" + saved["id"])
        self.assertNotIn("source_evidence", exam["rooms"][0])

    def test_invented_citations_and_malformed_output_do_not_trigger_extra_calls(self):
        course = courses.create(self.plan(["An object in motion stays in motion.", "", "Another page"]))
        bad_marker = json.loads(answer(1, "An object in motion"))
        bad_marker["rooms"][0]["lesson_md"] = "See [p. 500]"
        for raw in (answer(500, "An object in motion"), answer(True, "An object in motion"),
                    answer(2, "An object in motion"), answer(1, "An invented sentence"),
                    answer(1, "motion"), json.dumps(bad_marker), "{invalid output"):
            with self.subTest(raw=raw[:75]):
                self.model.reset_mock()
                self.model.return_value = raw
                with self.assertRaises(ValueError):
                    courses.open_chapter(course["id"], 1)
                self.model.assert_called_once()
                self.assertEqual(compiler.list_lessons(), [])

    def test_partial_chapter_is_independent_and_never_replaces_progress(self):
        course = courses.create(self.plan(["Chapter 1 - FIRST", "SELECTED", "END", "Chapter 2 - OTHER"]))
        request = {"course_id": course["id"], "number": 1}
        self.request("/api/pdf/estimate", dict(request, start=2, end=4, copy=True), 400)
        self.request("/api/pdf/estimate", dict(request, start=2, end=3), 400)
        subrange = dict(request, start=2, end=2, copy=True)
        self.assertEqual(self.request("/api/pdf/estimate", subrange)["pages"], {"2": "SELECTED"})
        self.model.return_value = answer(2, "SELECTED")
        job = self.request("/api/jobs/compile-chapter", subrange, 202)
        standalone = self.wait_job(job["job_id"])
        self.assertNotIn("course_chapter", standalone)
        self.assertNotIn("OTHER", self.model.call_args.args[0])
        self.assertNotIn("[p. 1]", self.model.call_args.args[0])
        self.assertFalse(self.request("/api/lessons")["courses"][0]["chapters"][0]["ready"])
        original = courses.open_chapter(course["id"], 1)
        original["state"]["boss_defeated"] = True
        compiler.save_lesson(original)
        job = self.request("/api/jobs/compile-chapter", dict(request, copy=True), 202)
        copy = self.wait_job(job["job_id"])
        self.assertNotEqual(copy["id"], original["id"])
        self.assertTrue(compiler.load_lesson(original["id"])["state"]["boss_defeated"])

    def test_configured_tokenizer_stays_local(self):
        path = self.data_dir / "model-tokenizer.json"
        path.write_text("{}", encoding="utf-8")
        module = mock.Mock()
        tokenizer = module.Tokenizer.from_file.return_value
        tokenizer.encode.side_effect = lambda text, **kw: SimpleNamespace(ids=text.split())
        with mock.patch.dict(sys.modules, {"tokenizers": module}), \
                mock.patch.dict(os.environ, {"GRASP_TOKENIZER_FILE": str(path)}):
            info = pdf_source.measure("a b c d e", "a b", 4)
            self.assertEqual((info["input_tokens"], info["source_tokens"]), (5, 2))
            self.assertFalse(info["estimated"])
            self.assertFalse(info["fits"])
            tokenizer.no_truncation.assert_called_once()
            module.Tokenizer.from_file.assert_called_once_with(str(path))
