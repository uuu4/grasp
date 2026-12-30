"""Run a tiny local process instead of calling a model or spending quota."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

import claude_stream
import compiler


class ClaudeProgressTests(unittest.TestCase):
    def setUp(self):
        base = tempfile.TemporaryDirectory()
        self.addCleanup(base.cleanup)
        self.root = Path(base.name)
        self.script = self.root / "fake.py"
        self.prompt = "Bu bir testtir. & <stdin> %PATH%\n" * 4000
        self.messages = []
        env = mock.patch.dict(os.environ, {"GRASP_CLAUDE_IDLE_SECONDS": "3", "GRASP_CLAUDE_MAX_SECONDS": "7",
                                          "PYTHONUTF8": "1"})
        env.start()
        self.addCleanup(env.stop)

    def run_child(self, code, check=lambda: None):
        self.script.write_text("import sys, time, json\n" + code, encoding="utf-8")
        return claude_stream.run([sys.executable, "-u", str(self.script), "--model", "sonnet"],
                                 str(self.root), self.prompt, self.messages.append, check, timeout=240)

    def test_stream_reads_both_pipes_and_reports_only_counts(self):
        out = self.run_child(r"""
assert '--include-partial-messages' in sys.argv
assert '--strict-mcp-config' in sys.argv
assert sys.argv[sys.argv.index('--output-format') + 1] == 'stream-json'
sys.stderr.write('diagnostic' * 20000 + '\n')
text = sys.stdin.read()
assert text.count('Bu bir testtir.') == 4000
print(json.dumps({'type':'system','subtype':'init'}))
print(json.dumps({'type':'stream_event','event':{'type':'message_start'}}))
print(json.dumps({'type':'stream_event','event':{'type':'content_block_delta',
      'delta':{'type':'text_delta','text':'unpublished content'}}}))
print(json.dumps({'type':'result','subtype':'success','result':'{"title":"Örnek"}'}))
print(json.dumps({'type':'system','subtype':'task_notification'}))
""")
        self.assertEqual(json.loads(out)["title"], "Örnek")
        self.assertIn("characters received", str(self.messages))
        self.assertNotIn("unpublished", str(self.messages))

    def test_activity_extends_wait_not_empty_heartbeat(self):
        with mock.patch.dict(os.environ, {"GRASP_CLAUDE_IDLE_SECONDS": "1"}):
            output = self.run_child(r"""
sys.stdin.read()
for _ in range(5):
    print(json.dumps({'type':'stream_event','event':{'type':'content_block_delta',
        'delta':{'type':'text_delta','text':'hello'}}}))
    time.sleep(.31)
print(json.dumps({'type':'result','result':'ok'}))
""")
            self.assertEqual(output, "ok")
            with self.assertRaisesRegex(TimeoutError, "no new content"):
                self.run_child(r"""
sys.stdin.read()
for _ in range(12):
    print(json.dumps({'type':'system','subtype':'status'}))
    time.sleep(.25)
""")

    def test_no_partial_content_on_timeout_or_failure(self):
        with mock.patch.dict(os.environ, {"GRASP_CLAUDE_MAX_SECONDS": "1"}):
            with self.assertRaisesRegex(TimeoutError, "time limit"):
                self.run_child("sys.stdin.read()\ntime.sleep(10)")
        with self.assertRaisesRegex(RuntimeError, "usage limit"):
            self.run_child("print(json.dumps({'type':'result','is_error':True,'result':'Rate limit 429'}))")
        with self.assertRaisesRegex(RuntimeError, "could not finish"):
            self.run_child("print(json.dumps({'type':'assistant','message':'unfinished'}))")

    def test_cancel_while_reading(self):
        calls = []
        def cancelled():
            calls.append(True)
            if len(calls) == 3:
                raise compiler.CompileCancelledError("cancelled")
        with self.assertRaises(compiler.CompileCancelledError):
            self.run_child("sys.stdin.read()\ntime.sleep(10)", check=cancelled)

    def test_only_lesson_jobs_switch_to_streaming(self):
        with mock.patch.object(compiler.shutil, "which", return_value="test-claude"), \
                mock.patch.object(claude_stream, "run", return_value="done") as run, \
                mock.patch.object(subprocess, "Popen", side_effect=AssertionError("unexpected process")):
            out = compiler._call_claude_cli_subprocess(self.prompt, "sonnet", on_progress=self.messages.append,
                                                       cancel_event=threading.Event())
            self.assertEqual(out, "done")
            cmd = run.call_args.args[0]
            self.assertNotIn(self.prompt, cmd)
            self.assertIn("--no-session-persistence", cmd)
            self.assertIn("--tools=", cmd)
            self.assertEqual(run.call_args.args[2], self.prompt)
            run.assert_called_once()


if __name__ == "__main__":
    unittest.main()
