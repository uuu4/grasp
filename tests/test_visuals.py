"""Run the actual browser modules in Node with no dependencies or model."""
import json
from pathlib import Path
import shutil
import subprocess
import unittest

import compiler


SCRIPTS = ("labs", "live-lab", "manim", "plots", "schematic", "visuals")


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
const select = {...node(), options: [], selectedIndex: 0, add(option) { this.options.push(option); }};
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

    def test_saved_room_fallback_only_copies_complete_visible_structures(self):
        self.run_js(_PLAYER + r"""
const table = '| From | North | South |\n|---|:---|---:|\n| **A** | 6 | 18 |\n| B | -9 | 2.5 |';
const get = (text, overrides={}) => labFromRoom({title:'Transit', lesson_md:text, ...overrides});
assert.deepEqual(get(table).rows, [['A',6,18],['B',-9,2.5]]);
assert.equal(get(table.replace('2.5', '2,5')).kind, 'comparison');
assert.equal(get('1. Load: Read the draft\n2. Review: Check each claim').kind, 'flow');
assert.equal(get('- 1900 — A: First event\n- 1920 — B: Later event').kind, 'timeline');
for (const bad of [
  'Short plain text.', '1. A: Read\n3. C: Finish', '2001 — B: Later\n1980 — A: Earlier',
  table.replace('2.5', ''), table.replace('2.5 |', ''), table.replace('B', 'A'),
  table.replace('18', '<a>'), '~~~\n\n' + table + '\n\n~~~'
]) assert.equal(get(bad), null, bad);
for (const opts of [{locked:true}, {animation:{}}, {visual_spec:{}}, {visual:'euler_step'}]) {
  assert.equal(get(table, opts), null);
}
assert.equal(get('', {summary:table,seed_question:{prompt_md:table}}), null);
const room = {id:'saved',title:'Transit',lesson_md:table};
player.show(room,false);
assert.ok($('rmVis').hidden);
player.show(room,true);
assert.equal($('rmVisNum').textContent, 'From this room · Matrix');
player.show({...room,lesson_md:'Unstructured notes.'},true);
assert.ok($('rmVis').hidden);
player.show({...room,title:'Binary search', lesson_md:'A sorted list is split in half.\n\n'+table},true);
assert.equal($('rmVisNum').textContent,'Illustrative example');
""")

    def run_lab(self, body):
        samples = Path(__file__).resolve().parents[1] / "static/lab-examples.json"
        data = json.loads(samples.read_text(encoding="utf-8"))
        specs = {spec["kind"]: spec for spec in data}
        self.run_js(_PLAYER + "const demos = " + json.dumps(specs) + ";\n" + r"""
const show = (kind, spec=demos[kind]) => player.show({id:kind,visual_spec:spec},true);
const flat = root => [root,...root.children.flatMap(flat)];
const items = () => flat($('rmExample'));
const find = css => items().find(item => item.className === css);
const choose = label => items().find(item => item['aria-label'] === label).onclick();
const position = () => Number($('rmSlider').value);
""" + body)

    def test_data_views_share_keyboard_transport_and_cancel_on_exit(self):
        self.run_lab("""
let observed = 0;
class ResizeObserver {
  observe() { observed++; }
  disconnect() { observed--; }
}
for (const [kind, spec] of Object.entries(demos)) {
  show(kind);
  assert.equal(observed,1);
  assert.equal($('rmVis').hidden,false);
  assert.equal($('rmVisTitle').textContent,spec.title);
  assert.equal($('rmVisPredictTxt').textContent,spec.predict);
  assert.equal($('rmCanvas').hidden,true);
  const initial = position();
  $('visualNext').onclick();
  assert.equal(position(), initial+1);
  $('visualPrev').onclick();
  assert.equal(position(), initial);
  $('visualPlay').onclick();
  for (let t=0;t<=3800;t+=100) runFrame(t);
  assert.ok(position()>initial,kind);
  $('visualReset').onclick();
  assert.equal(position(),initial);
  assert.equal(timers.size,0);
  $('visualPlay').onclick();
}
player.show({id:'locked',locked:true,visual_spec:demos.flow},true);
assert.equal(observed,0);
assert.equal(timers.size,0);
assert.equal($('rmVis').hidden,true);
assert.equal($('rmExample').children.length,0);
""")

    def test_composed_lab_remembers_each_axis_and_restores_playback_boundaries(self):
        self.run_lab("""
show('lab');
choose('Front of house');
assert.equal(position(),5);
assert.equal($('rmSliderLab').textContent,'Link');
$('visualPlay').onclick();
choose('Timeline');
assert.equal(timers.size,0);
assert.equal($('rmSliderLab').textContent,'Event');
assert.equal(position(),0);
choose('18:00 · Doors open');
assert.equal(position(),3);
assert.equal($('visualNext').disabled,true);
choose('Graph');
assert.equal(position(),5);
assert.equal($('visualNext').disabled,false);
choose('Timeline');
assert.equal(position(),3);
$('visualReset').onclick();
assert.equal(position(),0);
choose('Graph');
assert.equal(position(),5);
""")

    def test_dense_graph_preserves_space_for_arrows_between_wrapped_nodes(self):
        self.run_lab("""
const create = document.createElement;
document.createElement = tag => {
  const item = create(tag);
  Object.defineProperties(item,{
    clientWidth:{value:260}, offsetHeight:{value:68}, offsetWidth:{value:74},
    offsetTop:{get:()=>parseFloat(item.style.top)}, offsetLeft:{get:()=>parseFloat(item.style.left)}
  });
  return item;
};
const labels = Array.from({length:8},(_,i)=>'Uzun açıklamalı kavram '+i);
show('graph',{...demos.graph,nodes:labels,edges:labels.map((s,i)=>[i,(i+1)%8,s])});
const marks = items().filter(item=>item.className==='ll-node');
assert.equal(marks.length,8);
assert.equal($('visualTime').textContent,'0 / 8');
marks.forEach((a,i)=>{
  assert.ok(a.offsetLeft>=0 && a.offsetLeft+a.offsetWidth<=260);
  for (const b of marks.slice(i+1)) {
    const dx = Math.abs(b.offsetLeft-a.offsetLeft)-a.offsetWidth;
    const dy = Math.abs(b.offsetTop-a.offsetTop)-a.offsetHeight;
    assert.ok(Math.max(dx,dy)>=11,'crowded nodes');
  }
});
""")

    def test_each_content_control_and_formula_is_live(self):
        self.run_lab("""
show('matrix');
choose('Park · Harbor · 40');
assert.equal(position(),8);
assert.equal(find('ll-key').children[0].textContent,'Park · Harbor = 40');
const cells = items().filter(el=>el.className==='ll-cell');
const wrap = find('ll-scroll');
Object.assign(wrap,{clientWidth:260,scrollWidth:422,scrollLeft:0,
                   getBoundingClientRect:()=>({left:25,right:285})});
const heads = find('ll-scroll').children[0].children[1].children.map(tr=>tr.children[0]);
heads.forEach(h=>{h.offsetWidth=86;});
let focused;
cells.forEach((b,j)=>{
  b.focus = ()=>{focused=j;};
  b.getBoundingClientRect = ()=>({left:119+(j%4)*80-wrap.scrollLeft,right:195+(j%4)*80-wrap.scrollLeft});
});
const press = (key,ctrlKey=false)=>cells[position()].onkeydown({key,ctrlKey,preventDefault(){}});
press('End',true);
assert.equal(position(),15);
assert.equal(focused,15);
assert.equal(cells.filter(b=>b.tabIndex===0).length,1);
assert.ok(wrap.scrollLeft>=150);
press('ArrowUp');
assert.equal(position(),11);
press('Home');
assert.equal(position(),8);
assert.ok(wrap.scrollLeft<=4);
show('hierarchy');
choose('jazz');
assert.equal(find('ll-relation').children[0].textContent, 'Sentence → Verb phrase → jazz');
show('comparison');
choose('Düşünce');
assert.equal(position(),1);
assert.match(find('ll-alternatives').children[0].children[1].textContent,/korktum/);
show('simulation');
const mass = items().find(e=>e['aria-label']==='Mass');
assert.equal($('visualTime').textContent,'8 m/s');
assert.ok(items().some(e=>e.textContent==='64 J'));
$('visualPlay').onclick();
mass.value=8; mass.oninput();
assert.equal(timers.size,0);
assert.equal(mass['aria-valuetext'],'5 kg');
choose('Momentum 40 kg·m/s');
$('visualNext').onclick();
assert.ok(items().some(e=>e.textContent==='42.5 kg·m/s'));
assert.ok(items().some(e=>e.textContent==='180.625 J'));
$('visualReset').onclick();
assert.equal(mass['aria-valuetext'],'2 kg');
assert.equal($('visualTime').textContent,'8 m/s');
show('flow',{...demos.flow,items:[['<img>','<script>'],['B','Finish']]});
assert.equal(find('ll-event').children[2].textContent,'<script>');
assert.ok(items().every(e=>!e.innerHTML));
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
    appendChild(el){this.children.push(el);}, append(...els){this.children.push(...els);},
    insertBefore(el, other){this.children.splice(this.children.indexOf(other),0,el);},
    querySelectorAll(tag){return this.children.filter(n=>n.tagName===tag);},
    before(){}, replaceChildren(...els){this.children=els;},
    pause(){this.paused=true;}, load(){this.currentTime=0;},
    getBoundingClientRect(){return {width:0};}
  };
}
const $ = id => nodes[id] ||= node();
const document = {
  body:node(), createElement(tagName){return {...node(),tagName};},
  createElementNS:node, createComment:node, hidden:false,
  addEventListener(name, cb) {listeners[name] = cb;}
};
const window = {addEventListener(){}};
$('visualRate').value=1;
const player = GraspVisuals({$, esc:String, reducedMotion:()=>true});
"""
