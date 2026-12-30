"""Browser-side reading and navigation rules, without a live model."""

from pathlib import Path
import re
import shutil
import subprocess
import unittest


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class ReadingModeTest(unittest.TestCase):
    def run_js(self, function, script):
        source = (Path(__file__).resolve().parents[1] / "static" / "app.js").read_text(encoding="utf-8")
        code = re.search(rf"^function {function}\(.*?^}}", source, re.M | re.S).group(0)
        result = subprocess.run(
            ["node", "-e", 'const assert = require("assert").strict;\n' + code + "\n" + script],
            capture_output=True, encoding="utf-8",
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_room_navigation_respects_locks_and_keeps_lesson_context(self):
        self.run_js("goToRoom", """
const qs = new URLSearchParams("lesson=demo&playlist=series&room=one");
const outline = { open: true }, $ = () => outline;
let roomBusy = false, activeRoomId = 'one', selectedBurnedId = 'old';
let url, renders = 0, jumps = 0;
const PREVIEW = false, history = {replaceState: (_, __, next) => url = next};
function toast() {}
function renderRooms() { renders++; }
function jumpToReading() { jumps++; }
const next = {id: 'two', index: 2};
goToRoom({...next, locked: true});
roomBusy = true;
goToRoom(next);
assert.deepEqual([activeRoomId, selectedBurnedId, renders, jumps, url], ['one', 'old', 0, 0, undefined]);
roomBusy = false;
goToRoom(next);
assert.equal(url, '?lesson=demo&playlist=series&room=two');
assert.deepEqual([activeRoomId, selectedBurnedId, outline.open, renders, jumps], ['two', null, false, 1, 1]);
goToRoom(next);
assert.deepEqual([renders, jumps], [1, 2]);
""")

    def test_gate_hides_reading_and_sources_until_feedback(self):
        self.run_js("renderReading", """
const nodes = {}, $ = id => nodes[id] || (nodes[id] = {});
const L = {source_ref: 'Paper'}, room = {title: 'Test', lesson_md: 'Notes', source_evidence: [{page: 2}]};
const prose = $('rmProse');
prose.replaceChildren = () => prose.textContent = '';
let paused = false, stopped = false, refs;
const manim = {pause() { paused = true; }};
const courseUI = {evidence(items) { refs = items; $('rmSources').hidden = !refs.length; }};
function hideSelPark() {}
function stopSchematicPlayback() { stopped = true; }
function setupRoomVisual() {}
function syncRoomManimButton() {}
function setRich(node, md) { node.textContent = md; }
renderReading(room, false);
renderReading(room, true);
assert.ok($('rmRead').hidden && $('rmVis').inert && $('readProg').hidden && paused && stopped);
assert.equal(prose.textContent, '');
assert.deepEqual(refs, []);
renderReading(room, false);
assert.ok(!$('rmRead').hidden && !$('rmVis').inert && !$('readProg').hidden);
assert.equal(prose.textContent, 'Notes');
assert.deepEqual(refs, [{page: 2}]);
""")
