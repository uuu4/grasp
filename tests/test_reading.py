"""Browser-side reading and navigation rules, without a live model."""

from pathlib import Path
import re
import shutil
import subprocess
import unittest


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class ReadingModeTest(unittest.TestCase):
    def run_js(self, functions, script):
        source = (Path(__file__).resolve().parents[1] / "static" / "app.js").read_text(encoding="utf-8")
        code = "\n".join(
            re.search(rf"^function {name}\(.*?^}}", source, re.M | re.S).group(0)
            for name in functions.split()
        )
        result = subprocess.run(
            ["node", "-e", 'const assert = require("assert").strict;\n' + code + "\n" + script],
            capture_output=True, encoding="utf-8",
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_boss_results_count_cleared_phases_before_the_next_question(self):
        self.run_js("bossProgress", """
const state = { boss_phase_idx: 1 };
const result = bossProgress(3, state, true);
assert.equal(result.position, '1 of 3 cleared');
assert.equal(result.active, false);
const next = bossProgress(3, state, false);
assert.equal(next.position, 'Phase 2 of 3');
assert.equal(next.active, true);
assert.equal(bossProgress(2, {boss_phase_idx: 2}, true).position, 'All phases cleared');
assert.equal(bossProgress(4, {boss_defeated: true}, false).defeated, true);
assert.equal(bossProgress(0, {}, false).position, '');
""")

    def test_boss_labels_keep_distinct_tasks_without_repeating_the_phase(self):
        self.run_js("bossPhaseLabel", """
assert.deepEqual(bossPhaseLabel({title: 'Apply', bloom_label: 'Phase 1 · Apply'}, 0),
  {name: 'Apply', full: 'Apply'});
assert.deepEqual(bossPhaseLabel({title: 'Karşılaştır', bloom_label: 'Faz 2 · Analiz'}, 1),
  {name: 'Karşılaştır', full: 'Analiz · Karşılaştır'});
assert.equal(bossPhaseLabel({bloom_label: 'Phase 3 - Evaluate'}, 2).name, 'Evaluate');
assert.equal(bossPhaseLabel({}, 3).name, 'Phase 4');
""")

    def test_gate_breakdown_uses_the_saved_threshold_and_real_scores(self):
        self.run_js("esc gateRule gateBreakdown", """
const html = gateBreakdown({breakdown: {intuition: 0, math: 3}}, 'Logic & <Proof>', 9);
assert.ok(html.includes('0 / 4') && html.includes('3 / 4'));
assert.ok(html.includes('Logic &amp; &lt;Proof&gt;'));
assert.ok(html.includes('9/10') && html.includes('3/4'));
assert.ok(!html.includes('Clarity') && !html.includes('<Proof>'));
""")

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
let openVisual = null, refs;
const visuals = {clear() { openVisual = null; }, show(item) { openVisual = item; }};
const courseUI = {evidence(items) { refs = items; $('rmSources').hidden = !refs.length; }};
function hideSelPark() {}
function syncRoomManimButton() {}
function setRich(node, md) { node.textContent = md; }
renderReading(room, false);
assert.equal(openVisual, room);
renderReading(room, true);
assert.ok($('rmRead').hidden && $('rmVis').inert && $('readProg').hidden);
assert.equal(openVisual, null);
assert.equal(prose.textContent, '');
assert.deepEqual(refs, []);
renderReading(room, false);
assert.ok(!$('rmRead').hidden && !$('rmVis').inert && !$('readProg').hidden);
assert.equal(openVisual, room);
assert.equal(prose.textContent, 'Notes');
assert.deepEqual(refs, [{page: 2}]);
""")
