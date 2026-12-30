"""Offline fixtures for YouTube transcript, budget, replay and generation paths."""
from __future__ import annotations

import http.client
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time
import unittest
from unittest import mock

import compiler
import courses
import server
import token_budget
import video_source as video


VID = "kCc8FmEb1nY"
URL = "https://www.youtube.com/watch?v=" + VID + "&list=PLexample"
TRANSCRIPT = """[0:00] OUTSIDE_START
0:10
The first principle.
0:20 The first consequence.
0:30 The next step.
0:40 The second consequence.
0:50 The final step.
1:00 OUTSIDE_END"""
INPUT = {"url": URL, "title": "Örnek ders", "transcript": TRANSCRIPT, "duration_sec": 70}
PLAYLIST = {
    "id": "PLexample", "title": "Lecture series", "channel": "Instructor",
    "url": "do-not-store", "entries": [
        {"id": VID, "title": "First lecture", "duration": 70, "url": "signed-do-not-store"},
        {"id": "not-a-video", "title": "[Private video]", "availability": "private"},
        {"id": VID, "title": "First lecture again"}, None,
        {"id": "SecondTest1", "title": "Second lecture", "duration": 436.1},
        {"id": "upcoming123", "title": "Announcement", "live_status": "is_upcoming"},
    ],
}


def answer(selection):
    stops = []
    previous = selection.start
    for cue in selection.cues:
        if cue.second < previous + (selection.pause_plan[1] if stops else 4):
            continue
        stops.append({"reveal_sec": cue.second, "evidence": cue.text,
                      "short_title": "Prediction", "prompt_md": "What happens next?",
                      "perde0_md": "Imagine a familiar case.", "rubric": "Hidden criteria."})
        previous = cue.second
        if len(stops) == selection.pause_count():
            break
    return {"subtitle": "Lecture", "stops": stops, "boss": {"title": "Challenge", "phases": [
        {"title": f"Phase {i}", "prompt_md": "Explain the step.", "rubric": "Private."}
        for i in range(1, 4)]}}


class CaptionTests(unittest.TestCase):
    def test_playlist_links_and_unavailable_entries(self):
        self.assertEqual(video.playlist_id(URL), "PLexample")
        self.assertEqual(video.playlist_id("youtube.com/playlist?list=PLexample"), "PLexample")
        for link in ("example.org/playlist?list=PLexample", "https://youtu.be/" + VID, VID,
                     URL + "&list=alsoinvalid", "youtube.com/playlist?list=../../bad",
                     "youtube.com/playlist?list=RDautomatic", []):
            with self.subTest(link=link), self.assertRaises(ValueError):
                video.playlist_id(link)
        with self.assertRaises(ValueError):
            video.playlist("PLother", PLAYLIST)
        with self.assertRaises(ValueError):
            video.playlist("PLexample", dict(PLAYLIST, entries=[None]))
        parsed = video.playlist("PLexample", PLAYLIST)
        self.assertEqual([c["position"] for c in parsed.chapters], [1, 5])
        self.assertEqual([c["duration_sec"] for c in parsed.chapters], [70, 437])
        self.assertEqual((parsed.duplicates, parsed.unavailable), (1, 3))
        self.assertNotIn("do-not-store", json.dumps(parsed.preview()))

    def test_links_are_single_videos(self):
        for link in (URL, VID, "youtu.be/" + VID + "?t=20", "https://youtube.com/shorts/" + VID,
                     "https://www.youtube-nocookie.com/embed/" + VID, "m.youtube.com/live/" + VID):
            self.assertEqual(video.video_id(link), VID)
        for link in ("youtube.com/playlist?list=PLexample", "https://example.org/watch?v=" + VID,
                     "https://example.org/youtu.be/" + VID, "youtu.be/fake", "../video", None, 1):
            with self.subTest(link=link), self.assertRaises(ValueError):
                video.video_id(link)

    def test_rolling_captions_keep_times_and_real_repeats(self):
        vtt = """WEBVTT
Kind: captions

NOTE ignored

00:00:00.500 --> 00:00:02.000 align:start position:0%
<c>Önce</c> bir &amp; iki

00:00:01.990 --> 00:00:03.500
Önce bir &amp; iki
<00:00:02.011><c>Sonra üç.</c>

00:00:03.500 --> 00:00:04.000
Sonra üç.

00:01:00.000 --> 00:01:02.000
Sonra üç.

00:01:02.000 --> 00:01:04.000
[Müzik]"""
        cues = video.parse("\ufeff" + vtt.replace("\n", "\r\n"), automatic=True)
        self.assertEqual([(c.start_ms, c.end_ms, c.text) for c in cues],
                         [(500, 2000, "Önce bir & iki"), (1990, 4000, "Sonra üç."), (60000, 62000, "Sonra üç.")])
        src = video.Video(VID, "Örnek", "Teacher", 65, cues, "tr", "automatic")
        self.assertEqual(src.select().coverage()["gaps"], [[4, 60]])
        self.assertEqual(src.select().coverage()["percent"], 8)

    def test_srt_formatting_boundaries_and_coverage(self):
        text = """1
00:00:00,500 --> 00:00:05,300
<i>a &lt; b</i> and x --> y

2
00:00:05,100 --> 00:00:08,000
İkinci satır.

3
00:00:09,500 --> 00:00:11,000
A third line."""
        src = video.pasted({"url": URL, "transcript": text})
        self.assertEqual(src.duration, 11)
        self.assertEqual(src.cues[0].text, "a < b and x --> y")
        self.assertEqual(src.select().coverage()["percent"], 82)
        self.assertEqual(src.select(5, 10).coverage()["partial"], 2)
        self.assertEqual(src.select(5, 10).transcript, "[00:05] İkinci satır.")
        with self.assertRaisesRegex(ValueError, "No full captions"):
            src.select(6, 9)

    def test_pasted_timestamps_and_invalid_data(self):
        source = video.pasted(INPUT)
        self.assertIsNone(source.select().coverage()["percent"])
        self.assertEqual(source.cues[1].text, "The first principle.")
        self.assertEqual(video.parse("1:02:03\nx --> y\n1:02:04\nx < 3")[0].second, 3723)
        for transcript in ("", "Just a line", "[1:62] Wrong", "0:05 Start\n0:00 Backwards",
                           "00:04.000 --> 00:01.000\nReversed", "WEBVTT\n\nBad --> times\nNo", "0:00 [music]"):
            with self.subTest(text=transcript), self.assertRaises(ValueError):
                video.parse(transcript)
        for duration in (None, -1, True, 30):
            with self.assertRaises(ValueError):
                video.pasted(dict(INPUT, duration_sec=duration))
        for times in ((False, 10), (2.0, 10), (-1, 10), (45, 45), (20, 90)):
            with self.assertRaises(ValueError):
                source.select(*times)

    def test_track_priority_and_author_shortcuts(self):
        meta = {"language": "tr-TR", "subtitles": {"en": [{}], "live_chat": [{}]},
                "automatic_captions": {"tr-orig": [{}], "tr": [{}], "en": [{}], "de": [{}]}}
        self.assertEqual([(t["code"], t["kind"]) for t in video.tracks(meta)],
                         [("tr-orig", "automatic"), ("en", "manual")])
        meta["subtitles"]["tr"] = [{}]
        self.assertEqual(video.tracks(meta)[0]["code"], "tr")
        german = {"language": "de", "automatic_captions": {"de-orig": [{}], "en": [{}]}}
        self.assertEqual([t["kind"] for t in video.tracks(german)], ["automatic", "translated"])
        chapters = video.chapters({"chapters": [{"start_time": 20, "title": "B", "end_time": 80},
                                                 {"start_time": 0, "title": "A"}, {"start_time": -2}, None]}, 50)
        self.assertEqual(chapters, [{"start": 0, "end": 20, "title": "A"},
                                    {"start": 20, "end": 50, "title": "B"}])

    def test_verify_times_and_evidence_and_keep_ids_local(self):
        selection = video.pasted(INPUT).select(10, 60)
        plan = answer(selection)
        plan["stops"][0].update(id="../../unsafe", reveal_sec="20")
        stops, boss = video.validate_plan(selection, plan)
        self.assertEqual(stops[0]["id"], "stop-1")
        self.assertEqual(stops[0]["time_sec"], 15)
        self.assertEqual(len(boss["phases"]), 3)
        for invalid in ({"reveal_sec": 25}, {"reveal_sec": 20.8},
                        {"evidence": "OUTSIDE_END"}, {"prompt_md": ""}, {"rubric": None}):
            bad = answer(selection)
            bad["stops"][0].update(invalid)
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                video.validate_plan(selection, bad)
        bad = answer(selection)
        bad["boss"]["phases"].pop()
        with self.assertRaises(ValueError):
            video.validate_plan(selection, bad)

    def test_dense_cues_cannot_force_overlapping_questions(self):
        src = video.pasted(dict(INPUT, transcript="0:00 Start\n0:04 A\n0:05 B\n0:06 C\n0:07 D"))
        self.assertEqual(src.select().pause_count(), 1)

    def test_auto_pause_by_teaching_time_and_real_captions(self):
        def lecture(minutes, text="Here is a full sentence that explains a concept in this lecture. "):
            return video.Video(VID, "Example", "", minutes * 60, tuple(
                video.Cue(t * 1000, (t + 10) * 1000, text + str(t))
                for t in range(0, minutes * 60, 10)), "en", "manual")

        for minutes, expected in [(5, 1), (12, 2), (15, 2), (22, 3), (29, 4), (36, 4),
                                  (45, 5), (55, 6), (90, 7), (120, 8)]:
            with self.subTest(minutes=minutes):
                selection = lecture(minutes).select()
                self.assertEqual(selection.pause_count(), expected)
                stops, _ = video.validate_plan(selection, answer(selection))
                self.assertEqual(len(stops), expected)
                self.assertIn(f"Choose exactly {expected} ", compiler.youtube_prompt(selection)[0])
        self.assertEqual(lecture(120).select(1800, 2220).pause_count(), 1)
        self.assertEqual(lecture(120, "A").select().pause_count(), 3)
        short = lecture(7)
        silent = video.Video(VID, "Long break", "", 7200, short.cues, "en", "manual")
        self.assertEqual(silent.select().pause_count(), 1)
        selection = lecture(30).select()
        plan = answer(selection)
        plan["stops"][1].update(reveal_sec=20, evidence=selection.cues[2].text)
        with self.assertRaisesRegex(ValueError, "too close"):
            video.validate_plan(selection, plan)


class VideoRequests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data = Path(temp.name)
        for patch in (mock.patch.dict(os.environ, {"GRASP_TOKENIZER_FILE": "", "GRASP_YOUTUBE_INPUT_LIMIT": "",
                                                 "GRASP_PROVIDER": "openai"}),
                      mock.patch.object(compiler, "DATA_DIR", self.data),
                      mock.patch.object(compiler, "SAMPLES_DIR", self.data / "samples"),
                      mock.patch.object(compiler, "get_lan_ip", return_value="127.0.0.1"),
                      mock.patch.object(server, "_VIDEO_PREVIEWS", {}),
                      mock.patch.object(server, "_JOBS", {})):
            patch.start()
            self.addCleanup(patch.stop)
        llm = mock.patch.object(compiler, "call_llm", side_effect=AssertionError("Unexpected model request"))
        self.model = llm.start()
        self.addCleanup(llm.stop)
        fetch = mock.patch.object(compiler, "_run_yt_dlp", side_effect=AssertionError("Unexpected extraction"))
        self.fetch = fetch.start()
        self.addCleanup(fetch.stop)
        self.http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.GraspHandler)
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        threading.Thread(target=self.http.serve_forever, args=(0.01,), daemon=True).start()

    def request(self, path, body=None, status=200):
        client = http.client.HTTPConnection(*self.http.server_address, timeout=6)
        try:
            data = json.dumps(body).encode() if body is not None else None
            client.request("POST" if data else "GET", "/api/" + path, data, {"Content-Type": "application/json"})
            response = client.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status, status, str(result)[:250])
            return result
        finally:
            client.close()

    def wait_job(self, job_id, expected="done"):
        for _ in range(250):
            job = self.request("jobs/" + job_id)
            if job["status"] != "running":
                self.assertEqual(job["status"], expected, job["error"])
                return job["lesson"]
            time.sleep(0.01)
        self.fail("Video job did not finish")

    def preview(self, body=INPUT, start=10, end=60):
        result = self.request("youtube/preview", body)
        return {"preview_id": result["preview_id"], "start_sec": start, "end_sec": end}

    def allow_model(self, selection):
        self.model.side_effect = None
        self.model.return_value = json.dumps(answer(selection), ensure_ascii=False)

    def test_manual_range_cost_and_watched_transcript(self):
        body = self.preview()
        src = video.pasted(INPUT).select(10, 60)
        info = self.request("youtube/estimate", body)
        self.assertTrue(info["fits"])
        self.assertEqual(info["coverage"]["count"], 5)
        self.model.assert_not_called()
        self.fetch.assert_not_called()
        self.assertFalse(list(self.data.iterdir()))
        self.allow_model(src)
        job = self.request("jobs/compile-youtube", dict(body, limit=info["input_tokens"]), 202)
        out = self.wait_job(job["job_id"])
        self.assertEqual(out["content_start_sec"], 10)
        self.assertEqual(out["content_end_sec"], 60)
        self.assertEqual(out["state"]["max_watched_sec"], 10)
        self.assertTrue(out["has_transcript"])
        self.assertNotIn("rubric", out["stops"][0])
        self.assertNotIn("reveal_sec", out["stops"][0])
        self.assertNotIn("evidence", out["stops"][0])
        self.model.assert_called_once()
        prompt = self.model.call_args.args[0]
        self.assertEqual(info["input_tokens"], token_budget._approximate(prompt))
        self.assertEqual(info["source_tokens"], token_budget._approximate(src.model_text))
        self.assertNotIn("OUTSIDE", prompt)
        self.assertIn(src.model_text, prompt)
        self.assertEqual((self.data / out["id"] / "transcript.txt").read_text(encoding="utf8"), src.transcript)
        endpoint = "lessons/" + out["id"]
        self.assertEqual(self.request(endpoint + "/transcript")["cues"], [])
        progress = self.request(endpoint + "/progress", {"time_sec": 150})
        self.assertEqual(progress["state"]["max_watched_sec"], out["stops"][0]["time_sec"])
        rows = self.request(endpoint + "/transcript")["cues"]
        self.assertEqual(rows, [{"time_sec": 10, "text": "The first principle."}])
        cached = self.request("youtube/estimate", body)
        self.assertEqual(cached["saved_lesson_id"], out["id"])
        self.assertEqual(self.request("compile", body)["state"], progress["state"])
        self.assertEqual(self.model.call_count, 1)
        lesson = compiler.load_lesson(out["id"])
        reset = compiler.reset_lesson_state(lesson)
        self.assertEqual(reset["state"]["max_watched_sec"], 10)
        package = compiler.export_lesson_curriculum(reset)
        imported = compiler.import_lesson_curriculum(package)
        self.assertEqual(imported["content_start_sec"], 10)
        self.assertEqual(imported["content_end_sec"], 60)
        self.assertFalse(server.sanitize_lesson_for_client(imported)["has_transcript"])
        package["lesson"]["content_start_sec"] = 61
        with self.assertRaises(ValueError):
            compiler.import_lesson_curriculum(package)

    def test_long_lecture_tail_is_in_the_same_single_request(self):
        text = "\n".join(f"{video.clock(i * 5)} Step {i} with enough original words to surpass the old cutoff."
                         for i in range(1600)) + "\n2:13:20 TAIL_SENTINEL"
        body = dict(INPUT, transcript=text, duration_sec=8010)
        payload = self.preview(body, 0, 8010)
        selection = video.pasted(body).select()
        self.assertGreater(len(selection.transcript), 55_000)
        info = self.request("youtube/estimate", payload)
        self.model.assert_not_called()
        self.allow_model(selection)
        result = self.request("compile", payload)
        self.assertEqual(result["id"], "yt-" + VID)
        self.assertEqual(result["content_end_sec"], 8010)
        self.model.assert_called_once()
        prompt = self.model.call_args.args[0]
        self.assertIn("8000 TAIL_SENTINEL", prompt)
        self.assertLess(info["source_tokens"], token_budget._approximate(selection.transcript))
        self.assertEqual([row.split(' ', 1)[1] for row in selection.model_text.splitlines()],
                         [cue.text for cue in selection.cues])
        self.assertEqual(info["input_tokens"], token_budget._approximate(prompt))

    def test_server_limit_and_explicit_suggestion_never_spend(self):
        body = self.preview()
        cost = self.request("youtube/estimate", dict(body, end_sec=39))["input_tokens"]
        with mock.patch.dict(os.environ, {"GRASP_YOUTUBE_INPUT_LIMIT": str(cost)}):
            result = self.request("youtube/estimate", dict(body, limit=99999, suggest=True))
            self.assertFalse(result["fits"])
            self.assertEqual(result["limit"], cost)
            self.assertEqual(result["end_sec"], 60)
            self.assertLess(result["suggested_end"], 60)
            self.assertEqual(result["suggested_end"] % 10, 0)
            fit = self.request("youtube/estimate", dict(body, end_sec=result["suggested_end"]))
            self.assertTrue(fit["fits"])
            self.request("compile", body, 400)
            job = self.request("jobs/compile-youtube", body, 202)
            self.wait_job(job["job_id"], "error")
        for value in (0, True, "300", 3.5, -1):
            self.request("youtube/estimate", dict(body, limit=value), 400)
        self.model.assert_not_called()
        self.fetch.assert_not_called()
        self.assertFalse(list(self.data.iterdir()))

    def test_ollama_reserves_answer_space_without_model_probes(self):
        with mock.patch.dict(os.environ, {"GRASP_PROVIDER": "ollama"}), \
             mock.patch.object(compiler, "_ollama_reachable", side_effect=AssertionError("network")):
            result = self.request("youtube/estimate", dict(self.preview(), limit=100000))
            self.assertEqual(result["limit"], 12288)
        self.model.assert_not_called()

    def test_no_captions_and_untrusted_previews(self):
        self.fetch.side_effect = None
        meta = {"duration": 51, "title": "No captions", "url": "sensitive", "id": VID}
        self.fetch.return_value = subprocess.CompletedProcess([], 0, json.dumps(meta), "")
        unavailable = self.request("youtube/preview", {"url": URL})
        self.assertIn("caption_error", unavailable)
        self.assertNotIn("sensitive", str(unavailable))
        self.assertNotIn("preview_id", unavailable)
        self.assertEqual(unavailable["duration_sec"], 51)
        payload = self.preview()
        for bad in (dict(payload, url=VID), dict(payload, cues=[]), {"url": VID, "start_sec": 10},
                    dict(payload, preview_id="other"), dict(payload, start_sec=-100), []):
            self.request("jobs/compile-youtube", bad, 400)
        with mock.patch.object(server, "_PREVIEW_TTL", -1):
            expired = self.preview()
            self.request("youtube/estimate", expired, 400)
        self.model.assert_not_called()
        self.fetch.assert_called_once()

    def test_invalid_model_output_has_no_paid_repair_or_partial_lesson(self):
        payload = self.preview()
        self.model.side_effect = None
        self.model.return_value = "not JSON"
        self.request("compile", payload, 400)
        self.assertEqual(self.model.call_count, 1)
        bad = answer(video.pasted(INPUT).select(10, 60))
        bad["stops"][0]["evidence"] = "never said"
        self.model.return_value = json.dumps(bad)
        self.request("compile", payload, 400)
        self.assertEqual(self.model.call_count, 2)
        self.assertFalse(list(self.data.iterdir()))

    def test_preview_snapshot_is_reused_after_track_selection(self):
        source = video.pasted(INPUT)
        with mock.patch.object(compiler, "fetch_youtube_source", return_value=source) as fetch:
            body = self.preview({"url": URL, "track": "tr-orig"})
            self.request("youtube/estimate", body)
            self.allow_model(source.select(10, 60))
            self.request("compile", body)
            fetch.assert_called_once_with(VID, "tr-orig")
        self.model.assert_called_once()

    def test_playlist_course_fetches_one_flat_list_then_only_the_opened_video(self):
        self.fetch.side_effect = None
        self.fetch.return_value = subprocess.CompletedProcess([], 0, json.dumps(PLAYLIST), "")
        preview = self.request("youtube/playlist/preview", {"url": URL})
        self.fetch.assert_called_once()
        args = self.fetch.call_args.args
        self.assertEqual(args[-1], "https://www.youtube.com/playlist?list=PLexample")
        self.assertIn("--flat-playlist", args)
        self.assertIn("--skip-download", args)
        self.assertNotIn("--write-subs", args)
        self.assertNotIn("do-not-store", json.dumps(preview))
        self.assertFalse(list(self.data.iterdir()))
        body = {"preview_id": preview["preview_id"]}
        self.request("youtube/estimate", body, 400)
        self.request("jobs/compile-youtube", body, 400)
        self.request("youtube/playlist/save", dict(body, chapters=[]), 400)
        self.request("youtube/playlist/save", self.preview(), 400)
        result = self.request("youtube/playlist/save", body, 201)
        self.assertEqual(self.request("youtube/playlist/save", body, 201), result)
        cid = result["course_id"]
        self.assertEqual(self.request("youtube/playlist/preview", {"url": URL})["saved_course_id"], cid)
        self.assertEqual([p.name for p in (courses._root() / cid).iterdir()], ["course.json"])
        self.assertNotIn("do-not-store", json.dumps(courses.load(cid)))
        index = self.request("lessons")
        self.assertEqual(len(index["courses"]), 1)
        course = index["courses"][0]
        self.assertEqual(course["document_type"], "playlist")
        self.assertEqual(len(course["chapters"]), 2)
        self.assertFalse(any(c["ready"] for c in course["chapters"]))
        self.request("jobs/compile-chapter", {"course_id": cid, "number": 1}, 400)
        self.request("pdf/estimate", {"course_id": cid, "number": 1}, 400)
        self.model.assert_not_called()
        self.fetch.assert_called_once()
        source = video.pasted(INPUT)
        with mock.patch.object(compiler, "fetch_youtube_source", return_value=source) as extract:
            selection = self.preview({"url": VID}, 0, source.duration)
            extract.assert_called_once_with(VID, None)
            self.allow_model(source.select())
            lesson = self.wait_job(self.request("jobs/compile-youtube", selection, 202)["job_id"])
            self.assertEqual(lesson["id"], "yt-" + VID)
        self.assertNotIn("Second lecture", self.model.call_args.args[0])
        stored = compiler.load_lesson(lesson["id"])
        stored["state"]["boss_defeated"] = True
        compiler.save_lesson(stored)
        course = self.request("lessons")["courses"][0]
        self.assertTrue(course["chapters"][0]["mastered"])
        self.assertFalse(course["chapters"][1]["ready"])
        self.assertEqual(course["completed"], 1)
        other = courses.create_playlist(video.playlist("PLsecond", dict(PLAYLIST, id="PLsecond")))
        self.assertEqual(len(self.request("lessons")["courses"]), 2)
        for current in (cid, other["id"]):
            self.request("courses/" + current + "/delete", {})
            self.assertTrue(self.request("lessons/" + lesson["id"])["state"]["boss_defeated"])
        self.assertEqual(self.request("lessons")["courses"], [])
        self.assertTrue(self.request("youtube/estimate", selection)["saved_lesson_id"])
        self.model.assert_called_once()

    def test_two_tabs_cancel_and_retry(self):
        entered, release = threading.Event(), threading.Event()
        source = video.pasted(INPUT).select(10, 60)

        def blocked(*args, **kwargs):
            entered.set()
            release.wait(4)
            return json.dumps(answer(source))

        self.model.side_effect = blocked
        endpoint = "jobs/compile-youtube"
        first = self.preview()
        second = self.preview()
        try:
            jid = self.request(endpoint, first, 202)["job_id"]
            self.assertTrue(entered.wait(2))
            self.assertEqual(self.request(endpoint, second, 202)["job_id"], jid)
            self.request(endpoint, dict(second, limit=1), 400)
            self.request("jobs/" + jid + "/cancel", {})
            self.request(endpoint, first, 400)
        finally:
            release.set()
        self.wait_job(jid, "cancelled")
        self.model.assert_called_once()
        self.assertFalse(list(self.data.iterdir()))
        self.allow_model(source)
        self.wait_job(self.request(endpoint, second, 202)["job_id"])
        self.assertEqual(self.model.call_count, 2)

    def test_completed_range_has_all_replay_cues(self):
        selection = video.pasted(INPUT).select(10, 60)
        self.allow_model(selection)
        lesson = compiler.compile_youtube_lesson(VID, selection=selection)
        lesson["state"]["passed_stops"] = {s["id"]: True for s in lesson["stops"]}
        compiler.save_lesson(lesson)
        endpoint = "lessons/" + lesson["id"]
        state = self.request(endpoint + "/progress", {"time_sec": 500})["state"]
        self.assertTrue(state["video_completed"])
        self.assertEqual(state["max_watched_sec"], 60)
        replay = self.request(endpoint + "/transcript")["cues"]
        self.assertEqual(len(replay), 5)
        self.assertEqual(replay[1]["prediction"], 1)
        self.assertNotIn("rubric", json.dumps(replay))

    def test_repeated_prediction_uses_saved_feedback_and_no_early_caption(self):
        selection = video.pasted(INPUT).select(10, 60)
        self.allow_model(selection)
        lesson = compiler.compile_youtube_lesson(VID, selection=selection)
        endpoint = "lessons/" + lesson["id"]
        submit = endpoint + "/stops/stop-1/submit"
        self.request(endpoint + "/progress", {"time_sec": 15})
        with mock.patch.object(compiler, "evaluate_stop_prediction", return_value={"feedback_md": "Watch."}) as grade:
            initial = self.request(submit, {"prediction": "The cart should move."})
            repeated = self.request(submit, {"prediction": "A different prediction."})
            grade.assert_called_once()
        self.assertEqual(initial["state"], repeated["state"])
        self.assertNotIn("prediction", str(self.request(endpoint + "/transcript")))
        self.request(endpoint + "/progress", {"time_sec": 23})
        self.assertEqual(self.request(endpoint + "/transcript")["cues"][1]["prediction"], 1)

    def test_context_centers_the_requested_cue(self):
        folder = self.data / "lesson"
        folder.mkdir()
        lines = [f"[{video.clock(i)}] " + ("TARGET" if i == 210 else str(i) + "x" * 95) for i in range(420)]
        (folder / "transcript.txt").write_text("\n".join(lines), encoding="utf8")
        context = compiler.get_transcript_window("lesson", 210)
        self.assertIn("[03:30] TARGET", context)
        self.assertLessEqual(len(context), 6000)
        self.assertNotIn("[00:00]", context)


if __name__ == "__main__":
    unittest.main()
