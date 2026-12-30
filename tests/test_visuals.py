"""Run the actual browser modules in Node with no dependencies or model."""
import json
from pathlib import Path
import shutil
import subprocess
import unittest

import compiler


SCRIPTS = ("labs", "manim", "plots", "schematic", "visuals")


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class VisualsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        static = Path(__file__).resolve().parents[1] / "static"
        cls.source = "\n".join((static / f"{name}.js").read_text(encoding="utf-8") for name in SCRIPTS)

    def run_js(self, script):
        js = 'const assert = require("node:assert/strict");\n' + self.source + "\n" + script
        run = subprocess.run(["node"], input=js, encoding="utf-8", capture_output=True, timeout=12)
        self.assertEqual(run.returncode, 0, run.stderr)
        return run.stdout

    def test_automatic_selection_uses_the_current_room_and_preserves_existing_visuals(self):
        self.run_js("""
const pick = (title, lesson_md, extra) => conceptTemplate({title, lesson_md, ...extra});
const heading = 'Self-attention replaces recurrence';
const text = '## Attention without recurrence\\nSelf-attention can link distant tokens directly.';
assert.equal(pick(heading, text), 'direct');
assert.equal(pick('RNNs', 'A recurrent layer computes each hidden state in sequence, limiting parallelism.'), 'chain');
assert.equal(pick('Signal paths', 'In a recurrent layer, path length grows. Self-attention links positions directly.'), 'paths');
assert.equal(pick('Parallel updates', 'RNN layers are sequential. Self-attention runs in parallel.'), 'parallel');
assert.equal(pick('Scaled dot-product attention', 'Divide by √d before the softmax.'), 'scaling');
assert.equal(pick('Multi-head attention', 'Use separate projections before concatenating.'), 'heads');
assert.equal(pick('İkili arama', 'Sıralı listenin ortasından başla.'), 'binary');
assert.equal(pick('Half-life', 'Radioactive decay is exponential.'), 'half_life');
assert.equal(pick('Attention', 'Pay attention to the color.'), null);
assert.equal(pick('Self-attention', 'Other topics are discussed later.'), null);
assert.equal(pick('Binary search tree', 'Find the nearest parent.'), null);
assert.equal(pick('Signal paths', '', {summary: text}), null);
for (const original of [{locked:true}, {visual_spec:{}}, {visual:'flow_field'}, {animation:{src:'x'}}]) {
  assert.equal(pick(heading, text, original), null);
}
""")

    def test_sequence_length_counts_links_and_parallel_steps_separately(self):
        self.run_js("""
let setSize;
const ui = {options(label, values, initial, change) { setSize = change; change(initial); return () => change(initial); }};
const paths = sequenceLab(ui, 'paths');
assert.equal(paths.param.max, 7);
setSize(100);
assert.equal(paths.valueText(1), '1 / 99');
paths.reset();
assert.equal(paths.param.max, 7);
const parallel = sequenceLab(ui, 'parallel');
setSize(100);
assert.equal(parallel.param.max, 100);
assert.equal(sequenceLab(ui, 'direct').param.max, 1);
""")

    def test_two_key_scaling_and_head_widths(self):
        self.run_js("""
const rows = [], caption = {};
const document = {createElement() {
  const parts = {};
  return {querySelector(s) {return parts[s] ||= {style:{}};}};
}};
const weights = scalingLab({content:{append(row) {rows.push(row);}}, caption});
const share = i => rows[i].querySelector('.weights span').textContent;
weights.draw(0);
assert.equal(share(0), share(1));
weights.draw(6);
assert.equal(share(0), 'A  99.97%');
assert.equal(share(1), 'A  73.11%');
weights.draw(9);
assert.equal(share(0), 'A  >99.99%');
const heads = headLab({content:{clientWidth:280}, caption});
heads.draw(heads.param.max);
assert.match(caption.textContent, /8 parallel heads × 64/);
""")

    def test_half_life_matches_the_existing_curve_validator_and_key_values(self):
        raw = json.loads(self.run_js("console.log(JSON.stringify(conceptPlot('half_life')));"))
        spec = compiler.validate_visual_spec(raw)
        self.assertIsNotNone(spec)
        expr = spec["curves"][0]["expr"]
        for half in (1, 4, 12):
            for t, amount in ((0, 100), (half, 50), (half * 2, 25)):
                self.assertAlmostEqual(compiler.eval_safe_math_expr(expr, t, half), amount)

    def test_preview_uses_the_normal_selector_and_keeps_navigation_in_the_dom(self):
        self.run_js(_PLAYER + """
const outline = node(), nav = node();
nav.children.push(outline);
$('vRooms').querySelector = () => nav;
$('brandBtn').querySelector = () => node();
const select = {options: [], selectedIndex: 0, add(option) { this.options.push(option); }};
document.createElement = tag => tag === 'select' ? select : node();
function Option(title, i) { this.title = title; this.value = i; }
const chosen = [];
previewConceptLabs($, {show(room, enabled) {
  assert.ok(enabled);
  chosen.push(conceptTemplate(room));
}});
for (let i = 1; i < select.options.length; i++) {
  select.selectedIndex = i;
  select.onchange();
}
assert.deepEqual(chosen, ['paths', 'parallel', 'scaling', 'heads', 'chain', 'direct', 'binary', 'half_life']);
assert.ok(nav.children.includes(outline) && outline.hidden);
assert.ok($('rmGate').hidden);
""")

    def test_transport_tracks_the_active_view_and_cancels_on_room_change(self):
        self.run_js(_PLAYER + """
const curve = {id: 'one', title: 'Half-life', lesson_md: 'Radioactive decay is exponential.'};
player.show(curve, false);
assert.equal($('rmVis').hidden, true);
player.show(curve, true);
assert.equal($('rmVis').hidden, false);
assert.equal(Number($('rmSlider').value), 4);
$('visualNext').onclick();
assert.equal(Number($('rmSlider').value), 4.5);
$('visualPrev').onclick();
assert.equal(Number($('rmSlider').value), 4);
$('visualPlay').onclick();
assert.equal($('visualPlay').title, 'Pause');
runFrame(1000);
runFrame(1100);
assert.equal(timers.size, 1);
player.show({id: 'two', title: 'Unrelated', lesson_md: 'Other text'}, true);
assert.equal(timers.size, 0);
assert.equal($('rmVis').hidden, true);
player.show(curve, true);
$('visualPlay').onclick();
document.hidden = true;
listeners.visibilitychange();
assert.equal(timers.size, 0);
assert.equal($('visualPlay').title, 'Play');
document.hidden = false;
$('rmSlider').value = 12;
$('rmSlider').oninput();
assert.equal($('visualNext').disabled, true);
$('visualReset').onclick();
assert.equal(Number($('rmSlider').value), 4);
player.clear();
assert.equal($('rmVis').hidden, true);
""")

    def test_manim_syncs_shared_axes_and_keeps_unrelated_parameters_independent(self):
        self.run_js(_PLAYER + """
const video = $('rmVideo');
const open = (id, clip) => {
  player.show({id, animation: {src:'/static/samples/' + clip}}, true);
  video.duration = 10;
  video.onloadedmetadata();
};
open('a', 'flow-matching-en/room1_flow.mp4');
video.currentTime = 3.7;
video.ontimeupdate();
$('rmModeLab').onclick();
assert.equal(Math.round($('rmSlider').value), 50);
$('rmSlider').value = 100;
$('rmSlider').oninput();
$('rmModeAnim').onclick();
assert.ok(Math.abs(video.currentTime - 5.5) < 0.01);
$('visualNext').onclick();
assert.equal(Number($('rmSlider').value), 166);
open('b', 'quantum-tunneling-en/room1_tunneling.mp4');
video.currentTime = 1.25;
$('rmModeLab').onclick();
assert.equal(Number($('rmSlider').value), 2.1);
$('rmSlider').value = 3;
$('rmSlider').oninput();
$('rmModeAnim').onclick();
assert.equal(video.currentTime, 1.25);
$('rmModeLab').onclick();
assert.equal(Number($('rmSlider').value), 3);
""")


# A deterministic clock and just the browser surface the transport consumes.
_PLAYER = """
const nodes = {}, timers = new Map(), listeners = {};
let token = 0;
function requestAnimationFrame(cb) {timers.set(++token, cb); return token;}
function cancelAnimationFrame(id) {timers.delete(id);}
function runFrame(time) {
  const callbacks = Array.from(timers.values());
  timers.clear();
  callbacks.forEach(cb => cb(time));
}
function node() {
  return {
    hidden:false, value:0, paused:true, dataset:{}, style:{setProperty(){}}, children:[],
    classList:{toggle(){}, add(){}}, setAttribute(k,v){this[k] = v;}, removeAttribute(k){delete this[k];},
    appendChild(el){this.children.push(el);}, append(){}, before(){}, replaceChildren(){},
    pause(){this.paused=true;}, load(){this.currentTime=0;},
    getBoundingClientRect(){return {width:0};}
  };
}
const $ = id => nodes[id] ||= node();
const document = {
  body:node(), createElement:node, createComment:node, hidden:false,
  addEventListener(name, cb) {listeners[name] = cb;}
};
const window = {addEventListener(){}};
$('visualRate').value=1;
const player = GraspVisuals({$, esc:String, reducedMotion:()=>true});
"""
