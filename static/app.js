(function () {
'use strict';

/* ---------- yardımcılar ---------- */
var $ = function (id) { return document.getElementById(id); };
var qs = new URLSearchParams(location.search);
var PREVIEW = ['watch', 'rooms', 'pause', 'boss', 'vault', 'empty', 'modal'].indexOf(qs.get('preview_stage')) >= 0 ? qs.get('preview_stage') : null;
var RATES = [1, 1.25, 1.5, 1.75, 2];

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') : m + ':' + String(s).padStart(2, '0');
}
var GRASP_TOKEN = (function () {
  var m = document.querySelector('meta[name="grasp-token"]');
  return m ? m.getAttribute('content') || '' : '';
})();
function api(path, body, signal) {
  var headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (GRASP_TOKEN && body !== undefined) headers['X-Grasp-Token'] = GRASP_TOKEN;
  var opt = body === undefined ? {} : { method: 'POST', headers: headers, body: JSON.stringify(body) };
  if (signal) opt.signal = signal;
  return fetch(path, opt).then(function (r) {
    return r.json().catch(function () { return null; }).then(function (d) {
      if (!r.ok) throw new Error((d && d.error) || ('Error ' + r.status));
      return d;
    });
  });
}

var toastTimer;
function toast(text) {
  var el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
}

/* ---------- Markdown + KaTeX ---------- */
function inline(s, ctx) {
  s = esc(s);
  s = s.replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, function (m, name) {
    return '<img src="' + mediaUrl(name.trim(), ctx) + '" alt="' + esc(name.trim()) + '">';
  });
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, src) {
    var u = /^https?:|^\/media\//.test(src) ? src : mediaUrl(src.split('/').pop(), ctx);
    return '<img src="' + u + '" alt="' + alt + '">';
  });
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, function (m, a, b) { return '<span class="wl">' + (b || a) + '</span>'; });
  s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
  return s;
}
function mediaUrl(name, ctx) {
  if (!L) return '';
  var f = (S.frames || []).filter(function (x) { return x.filename === name; })[0];
  if (f) return f.url;
  var n = (S.notebook_pages || []).filter(function (x) { return x.filename === name; })[0];
  if (n) return n.url;
  return '/media/' + L.id + '/frames/' + encodeURIComponent(name);
}
function mdToHtml(md, opts) {
  opts = opts || {};
  md = String(md || '');
  if (opts.frontmatter) md = md.replace(/^\s*---\n[\s\S]*?\n---\s*\n?/, '');
  var math = [];
  md = md.replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+?\$/g, function (m) {
    // KaTeX rejects a superscript straight after a spacing command: "10\,^\circ".
    math.push(m.replace(/(\\(?:[,;:!]|quad|qquad))\s*\^/g, '$1{}^'));
    return '\u0000' + (math.length - 1) + '\u0000';
  });
  var lines = md.split('\n'), out = [], para = [], list = null, code = null, table = null;
  function flushT() {
    if (!table) return;
    var rows = table.map(function (ln) {
      return ln.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return inline(c.trim()); });
    });
    table = null;
    var hasHead = rows.length > 1 && rows[1].every(function (c) { return /^:?-+:?$/.test(c); });
    var body = hasHead ? rows.slice(2) : rows;
    out.push('<div class="md-table"><table>' +
      (hasHead ? '<thead><tr><th>' + rows[0].join('</th><th>') + '</th></tr></thead>' : '') +
      '<tbody>' + body.map(function (r) { return '<tr><td>' + r.join('</td><td>') + '</td></tr>'; }).join('') + '</tbody></table></div>');
  }
  function flushP() { if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; } }
  function flushL() { if (list) { out.push('</' + list + '>'); list = null; } }
  lines.forEach(function (ln) {
    if (code !== null) {
      if (/^```/.test(ln)) { out.push('<pre>' + esc(code.join('\n')) + '</pre>'); code = null; } else code.push(ln);
      return;
    }
    if (/^\s*\|.*\|\s*$/.test(ln)) { flushP(); flushL(); (table = table || []).push(ln); return; }
    flushT();
    if (/^```/.test(ln)) { flushP(); flushL(); code = []; return; }
    var h = ln.match(/^(#{1,4})\s+(.*)$/);
    var li = ln.match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
    if (!ln.trim()) { flushP(); flushL(); return; }
    if (h) { flushP(); flushL(); out.push('<h' + h[1].length + '>' + inline(h[2]) + '</h' + h[1].length + '>'); return; }
    if (/^\s*(---|\*\*\*)\s*$/.test(ln)) { flushP(); flushL(); out.push('<hr>'); return; }
    if (/^>\s?/.test(ln)) { flushP(); flushL(); out.push('<blockquote>' + inline(ln.replace(/^>\s?/, '')) + '</blockquote>'); return; }
    if (li) {
      flushP();
      var kind = /\d/.test(li[1]) ? 'ol' : 'ul';
      if (list !== kind) { flushL(); out.push('<' + kind + '>'); list = kind; }
      out.push('<li>' + inline(li[2]) + '</li>');
      return;
    }
    flushL();
    para.push(ln.trim());
  });
  if (code !== null) out.push('<pre>' + esc(code.join('\n')) + '</pre>');
  flushP(); flushL(); flushT();
  return out.join('\n').replace(/\u0000(\d+)\u0000/g, function (m, i) { return esc(math[+i]); });
}
var mathQueue = [], mathTries = 0, mathTimer = null;
function renderMath(el) {
  mathQueue.push(el);
  flushMath();
}
function flushMath() {
  if (!mathQueue.length) return;
  if (typeof window.renderMathInElement === 'function') {
    var q = mathQueue; mathQueue = [];
    q.forEach(function (el) {
      try {
        window.renderMathInElement(el, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '\\[', right: '\\]', display: true },
            { left: '\\(', right: '\\)', display: false },
            { left: '$', right: '$', display: false }
          ],
          throwOnError: false,
          trust: false,
          maxExpand: 200,
          maxSize: 100
        });
      } catch (e) { /* KaTeX hatası ham metni bozmaz */ }
    });
    return;
  }
  if (mathTries++ < 50 && !mathTimer) {
    mathTimer = setTimeout(function () { mathTimer = null; flushMath(); }, 200);
  }
}
function setRich(el, md, opts) {
  el.innerHTML = mdToHtml(md, opts);
  renderMath(el);
}
function hasClosedMathExpr(txt) {
  if (!txt) return false;
  if (/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/.test(txt)) return true;
  // Match $...$ only when content looks like math (avoids "$5 vs $10" currency false positives)
  var re = /\$(?!\s)([^$\n]{1,180}?)(?<!\s)\$/g, m;
  while ((m = re.exec(txt)) !== null) {
    var inner = m[1];
    if (/[\\^_=+\-*/<>(){}]/.test(inner) || /^[a-zA-Z]$/.test(inner.trim())) return true;
  }
  return false;
}
function attachMathPreview(ta) {
  if (!ta || !ta.parentNode) return;
  var box = document.createElement('div');
  box.className = 'math-prev';
  box.hidden = true;
  box.innerHTML = '<span class="math-prev-tag">Math Preview</span><div class="rich math-prev-body"></div>';
  var bodyEl = box.querySelector('.math-prev-body');
  ta.parentNode.insertBefore(box, ta.nextSibling);
  var timer = null;
  function update() {
    var v = ta.value || '';
    if (!hasClosedMathExpr(v)) { box.hidden = true; return; }
    box.hidden = false;
    setRich(bodyEl, v);
  }
  ta.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(update, 150);
  });
  if (ta.value) update();
}
window.addEventListener('load', function () { setTimeout(flushMath, 50); });

/* ---------- durum ---------- */
var L = null, S = null, lessons = [], samples = [], courses = [], playlistParents = new Map();
var browsingSamples = qs.get('library') === 'samples';
var ICONS = {
  lock: '<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><rect x="3" y="6.2" width="8" height="5.5" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M4.8 6.2V4.5a2.2 2.2 0 0 1 4.4 0v1.7" fill="none" stroke="currentColor" stroke-width="1.35"/></svg>',
  unlock: '<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><rect x="3" y="6.2" width="8" height="5.5" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M4.8 6.2V4.4a2.2 2.2 0 0 1 4.2-.8" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>',
  check: '<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><path d="M2.6 7.3L5.6 10.3 11.4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  dot: '<svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><circle cx="5" cy="5" r="3.6" fill="currentColor"/></svg>'
};
var modalTriggerEl = null, qTriggerEl = null, cfgTriggerEl = null;
var cfgState = { provider: 'auto', configured_provider: 'auto', model: '', configured: true, can_edit_config: false, has_key: false, base_url: '', ollama_host: 'http://127.0.0.1:11434' };
var view = 'library';
var libraryUI = GraspLibrary({ $: $, esc: esc });
var courseUI = GraspCourses({
  $: $, api: api, esc: esc, fmt: fmt, configured: function () { return cfgState.configured; },
  previewVideo: function (course, item, trigger) {
    openCreateModal('yt', trigger);
    if ($('ytJobProg').hidden && $('roomJobProg').hidden) videoUI.openItem(course, item);
  },
  connect: openConfigModal, runCompileJob: runCompileJob, toast: toast
});
var videoUI = GraspVideo({
  $: $, api: api, fmt: fmt, configured: function () { return cfgState.configured; },
  runCompileJob: runCompileJob,
  openLesson: function (lesson, playlistId) {
    if (playlistId) return location.assign('/?lesson=' + encodeURIComponent(lesson.id) + '&playlist=' + encodeURIComponent(playlistId));
    closeCreateModal();
    api('/api/lessons').then(updateIndex, function () {}).then(function () { setLesson(lesson); });
  },
  replay: function (time) {
    if (!playerReady) return toast('Wait for the video to load');
    seekAbs(time);
    if (!pauseOpen) player.playVideo();
  }
});
var activeRoomId = null, selectedBurnedId = null, roomBusy = false;
var lastRenderedRoomId = null;
var gateDrafts = new Map();
var bossDraft = '', bossHint = '';
var reducedMotion = function () { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; };
var visuals = GraspVisuals({ $, esc, reducedMotion });
var closeTimers = {};
function openSurface(el) {
  if (!el) return;
  if (closeTimers[el.id]) { clearTimeout(closeTimers[el.id]); delete closeTimers[el.id]; }
  el.hidden = false;
  void el.offsetWidth;
  el.classList.add('open');
}
function closeSurface(el, delayMs) {
  if (!el || el.hidden) return;
  el.classList.remove('open');
  if (reducedMotion()) { el.hidden = true; return; }
  if (closeTimers[el.id]) clearTimeout(closeTimers[el.id]);
  closeTimers[el.id] = setTimeout(function () {
    delete closeTimers[el.id];
    if (!el.classList.contains('open')) el.hidden = true;
  }, delayMs || 220);
}
var player = null, playerReady = false, ytLoading = false, ytCbs = [];
var pauseOpen = false, pauseStop = null, rateIdx = 0, cur = 0, lastPost = 0, finishing = false;
var pollT = null, vaultT = null, capturing = 0;
var selected = new Set();
var draft = null, draftTab = 'prev';

function isRoomMode() { return !!L && L.mode === 'rooms'; }
function homeView() { return isRoomMode() ? 'rooms' : 'watch'; }
function roomsList() { return (L && L.rooms) || []; }
function roomProgressMap() { return (S && S.room_progress) || {}; }
function roomProgress(rid) {
  var rp = roomProgressMap()[rid];
  return rp || { cleared: false, active_question: null, burned: [], cleared_attempt: null };
}
function activeRoomObj() {
  var list = roomsList();
  return list.filter(function (r) { return r.id === activeRoomId; })[0] || list[0] || null;
}
function firstUnclearedRoom() {
  var list = roomsList();
  for (var i = 0; i < list.length; i++) {
    if (!list[i].cleared && !roomProgress(list[i].id).cleared) return list[i];
  }
  return list[list.length - 1] || null;
}
function allRoomsCleared() {
  var list = roomsList();
  return list.length > 0 && list.every(function (r) { return !!r.cleared || !!roomProgress(r.id).cleared; });
}
function stops() { return (L && L.stops) || []; }
function passedMap() { return (S && S.passed_stops) || {}; }
function nextStop() {
  var p = passedMap();
  return stops().filter(function (s) { return !p[s.id]; })[0] || null;
}
function allPassed() { return !nextStop(); }
function contentStart() { return (L && L.content_start_sec) || 0; }
function contentEnd() { return (L && (L.content_end_sec || L.duration_sec)) || 0; }
function timelinePercent(time) {
  var end = contentEnd() || (player && player.getDuration && player.getDuration()) || 1;
  return Math.max(0, Math.min(100, (time - contentStart()) / Math.max(1, end - contentStart()) * 100));
}
function bossUnlocked() {
  if (PREVIEW === 'boss' || PREVIEW === 'vault') return true;
  if (isRoomMode()) return allRoomsCleared();
  return !!L && allPassed() && !!S.video_completed;
}
function vaultUnlocked() { return PREVIEW === 'vault' || (!!S && !!S.boss_defeated); }

function demoLesson() {
  var mk = function (i, t) { return { id: 'stop-' + i, time_sec: t, time_label: fmt(t), short_title: 'Stop ' + i, prompt_md: 'Predict the core mechanism the lecturer is about to introduce in your own words.', perde0_title: 'Intuition first', perde0_md: 'Build the mental picture with a concrete example before adding formalism.', perde0_interactive: false }; };
  return {
    id: 'demo', mode: 'video', video_id: 'aqz-KE-bpKQ', title: 'Sample Lecture', short_name: 'Sample Lecture', duration_sec: 600, content_end_sec: 580,
    vault_folder: 'General', lan_url: 'http://127.0.0.1:8765/m/demo',
    stops: [mk(1, 60), mk(2, 180), mk(3, 320), mk(4, 450)],
    boss: { title: 'Bloom Boss', phases: [
      { id: 'phase-1', bloom_label: 'Phase 1 · Apply', title: 'Apply', prompt_md: 'Apply the core mechanism to a concrete boundary case.', placeholder: 'Write your answer...' },
      { id: 'phase-2', bloom_label: 'Phase 2 · Transfer', title: 'Transfer', prompt_md: 'How would you transfer this principle to a completely different domain?', placeholder: 'Write your answer...' },
      { id: 'phase-3', bloom_label: 'Phase 3 · Evaluate', title: 'Evaluate', prompt_md: 'Spot the hidden flaw in the claim above.', placeholder: 'Write your answer...' }
    ] },
    state: { max_watched_sec: 0, video_completed: false, passed_stops: {}, boss_phase_idx: 0, boss_defeated: false, frames: [], notebook_pages: [] }
  };
}

/* ---------- açılış ---------- */
function loadConfig() {
  return api('/api/config').then(function (d) {
    if (d) cfgState = d;
    renderConfigBadge();
    return cfgState;
  }).catch(function () { return cfgState; });
}
function renderConfigBadge() {
  var dot = $('menuCfgDot'), lbl = $('menuCfgLbl');
  if (dot) dot.classList.toggle('ok', !!cfgState.configured);
  if (lbl) {
    lbl.textContent = cfgState.configured
      ? ('LLM · ' + cfgState.provider + (cfgState.model ? (' (' + cfgState.model + ')') : ''))
      : 'LLM · Not configured';
  }
  courseUI.syncConfig();
  videoUI.providerChanged();
  var manimOk = !!(cfgState.manim_enabled && cfgState.manim_available && cfgState.can_edit_config);
  if ($('roomManimWrap')) {
    $('roomManimWrap').hidden = !manimOk;
    if ($('roomGenManim') && !$('roomGenManim').dataset.touched) {
      $('roomGenManim').checked = manimOk;
    }
  }
  syncRoomManimButton();
  syncGateAction();
}
function updateIndex(data) {
  lessons = data.lessons || [];
  samples = data.samples || [];
  courses = data.courses || [];
  playlistParents.clear();
  courses.forEach(function (course) {
    if (course.document_type !== 'playlist') return;
    course.chapters.forEach(function (item) {
      if (!item.ready) return;
      if (!playlistParents.has(item.lesson_id)) playlistParents.set(item.lesson_id, []);
      playlistParents.get(item.lesson_id).push(course.id);
    });
  });
}
function myItems() {
  return courses.concat(lessons.filter(function (item) { return !item.course_id && !playlistParents.has(item.id); }));
}
function libraryItems() { return browsingSamples ? samples : myItems(); }
function lastLessonKey() { return browsingSamples ? 'grasp.sample' : 'grasp.lesson'; }
function syncRoomManimButton() {
  var btn = $('rmManimBtn');
  if (!btn) return;
  var room = activeRoomObj();
  var canRender = !!(room && !room.locked && !room.animation && !$('rmRead').hidden && cfgState.manim_enabled && cfgState.manim_available && cfgState.can_edit_config);
  btn.hidden = !canRender;
}
if ($('roomGenManim')) $('roomGenManim').onchange = function () { this.dataset.touched = '1'; };
function init() {
  if (qs.get('preview_stage') === 'labs') {
    view = 'labs';
    return api('/static/lab-examples.json').catch(() => []).then(function (examples) {
      previewConceptLabs($, visuals, Array.isArray(examples) ? examples : [], qs.get('example'), function (key) {
        qs.set('example', key);
        history.replaceState(null, '', '?' + qs);
      });
    });
  }
  loadConfig();
  api('/api/lessons').then(function (d) {
    updateIndex(d);
    if (PREVIEW === 'empty') {
      browsingSamples = false;
      lessons = [];
      courses = [];
    }
    renderMenu();
    if (PREVIEW === 'empty') return showLibrary();
    var id = qs.get('lesson');
    if (!id && qs.has('course')) {
      var course = courses.find(function (item) { return item.id === qs.get('course'); });
      if (course) {
        view = 'course';
        courseUI.show(course);
        // A search result for an ungenerated chapter opens its place in the outline.
        var number = Number(qs.get('chapter'));
        var row = $('courseChapters').children[number - 1];
        if (row) {
          row.scrollIntoView({ block: 'center' });
          row.querySelector('button, a')?.focus({ preventScroll: true });
        }
        return;
      }
      toast('Course not found.');
    }
    var available = lessons.concat(samples);
    if (!available.some(function (l) { return l.id === id; })) {
      id = PREVIEW && available.length ? available[0].id : null;
    }
    if (id) return openLesson(id).then(function () { if (PREVIEW === 'modal') openCreateModal('room', $('topNewBtn')); });
    if (PREVIEW) return setLesson(demoLesson());
    showLibrary();
  }).catch(function (err) {
    toast(err.message);
    showLibrary();
  });
}
window.addEventListener('pageshow', function (e) {
  // A cached library may predate progress made in the lesson we just left.
  if (e.persisted && (view === 'library' || view === 'course')) init();
});
function showLibrary() {
  view = 'library';
  $('vCourse').hidden = $('libraryLink').hidden = true;
  if (browsingSamples && !samples.length) browsingSamples = false;
  $('vLibrary').hidden = false;
  renderLibrary();
}
function renderLibrary() {
  libraryUI.show({
    items: libraryItems(), lessons: browsingSamples ? samples : lessons,
    courses: browsingSamples ? [] : courses, samples: browsingSamples,
    hasSamples: !!samples.length, key: lastLessonKey()
  });
  if (!$('libraryReview').hidden) refreshReviewSummary();
}
function openLesson(id) {
  return api('/api/lessons/' + encodeURIComponent(id)).then(setLesson).catch(function (e) {
    toast(e.message);
    if (!L) showLibrary();
  });
}
function normalizeState(st) {
  st = st || {};
  st.passed_stops = st.passed_stops || {};
  st.room_progress = st.room_progress || {};
  st.frames = st.frames || [];
  st.notebook_pages = st.notebook_pages || [];
  st.questions = st.questions || [];
  return st;
}
function setLesson(d) {
  if (!PREVIEW && qs.get('lesson') !== d.id) {
    qs.set('lesson', d.id);
    qs.delete('course');
    qs.delete('chapter');
    qs.delete('library');
    qs.delete('room');
    qs.delete('resume');
    qs.delete('playlist');
    history.replaceState(null, '', '?' + qs);
  }
  L = d; S = d.state = normalizeState(d.state);
  browsingSamples = samples.some(function (l) { return l.id === d.id; });
  var parentCourse = d.course_chapter && d.course_chapter.course_id;
  var playlistIds = playlistParents.get(d.id) || [];
  if (playlistIds.length) parentCourse = playlistIds.includes(qs.get('playlist')) ? qs.get('playlist') : playlistIds[0];
  $('libraryLink').href = parentCourse ? '/?course=' + encodeURIComponent(parentCourse) : browsingSamples ? '/?library=samples' : '/';
  $('libraryLabel').textContent = parentCourse ? 'Course' : 'Library';
  $('libraryLink').title = parentCourse ? 'Back to course' : 'Back to library';
  $('libraryLink').setAttribute('aria-label', $('libraryLink').title);
  $('vCourse').hidden = $('vLibrary').hidden = $('libraryReview').hidden = true;
  $('libraryLink').hidden = false;
  $('vEmpty').hidden = true;
  $('lessonName').textContent = d.short_name || d.title || '';
  $('lessonSep').hidden = !$('lessonName').textContent;
  selected = new Set(S.frames.map(function (f) { return f.filename; }));
  visuals.clear();
  draft = S.vault_draft || null;
  pauseOpen = false; pauseStop = null; finishing = false; activeQid = null;
  selectedBurnedId = null; roomBusy = false;
  lastRenderedRoomId = null;
  gateDrafts.clear();
  bossDraft = bossHint = '';
  $('pausePanel').hidden = true;
  $('shell').classList.remove('paused');
  closeQQuick(false); closeQDrawer();

  if (isRoomMode()) {
    if (player && playerReady && player.pauseVideo) { try { player.pauseVideo(); } catch (e) { /* yok */ } }
    var reqRm = qs.get('room');
    var targetRm = reqRm ? roomsList().filter(function (r) { return r.id === reqRm && !r.locked; })[0] : null;
    var fur = firstUnclearedRoom();
    activeRoomId = (targetRm && targetRm.id) || (fur && fur.id) || null;
  } else {
    activeRoomId = null;
    $('transcriptGroup').hidden = !d.has_transcript;
    buildStops();
    updateTimeline(resumeSec());
    renderCount();
  }
  renderQCount();
  renderMenu();
  var start = PREVIEW === 'boss' ? 'boss' : PREVIEW === 'vault' ? 'vault' : homeView();
  if (!PREVIEW && qs.get('resume') === 'boss' && !S.boss_defeated && bossUnlocked()) start = 'boss';
  if (!PREVIEW) libraryUI.remember(lastLessonKey(), L, parentCourse, isRoomMode() ? activeRoomObj() : null);
  setView(start);
  if (!isRoomMode()) {
    mountPlayer();
    if (PREVIEW === 'pause') openPreviewPause();
  }
}

/* ---------- üst menü ---------- */
function renderMenu() {
  var ul = $('lessonList');
  ul.textContent = '';
  $('menuHeading').textContent = browsingSamples ? 'Sample library' : 'My library';
  var items = libraryItems();
  if (L && L.course_chapter) items = [L].concat(items);
  if (L && playlistParents.has(L.id)) items = lessons.filter(function (item) { return item.id === L.id; }).concat(items);
  items.forEach(function (l) {
    var li = document.createElement('li');
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item' + (L && l.id === L.id ? ' on' : '');
    var badge = l.boss_defeated ? 'mastered'
      : l.mode === 'course' ? l.completed + '/' + l.chapters.length + (l.document_type === 'playlist' ? ' videos' : ' chapters')
      : l.course_chapter ? 'Chapter ' + l.course_chapter.number
      : l.mode === 'rooms' ? ((l.rooms_cleared || 0) + '/' + (l.rooms_total || 0) + ' rooms')
      : (l.stops_passed + '/' + l.stops_total);
    var gapHtml = '';
    if (l.open_gaps_count > 0 && !l.boss_defeated) {
      var tip = (l.open_gaps || []).join(' · ');
      gapHtml = '<span class="mi-gap" title="' + esc(tip) + '">' + l.open_gaps_count + (l.open_gaps_count === 1 ? ' open gap' : ' open gaps') + '</span>';
    }
    b.innerHTML = '<span class="mi-left"><span class="mi-name">' + esc(l.short_name || l.title) + '</span>' + gapHtml + '</span><small>' + esc(badge) + '</small>';
    b.onclick = function () { closeMenu(); if (!L || l.id !== L.id) openLesson(l.id); };
    li.appendChild(b);
    if (l.mode === 'course') {
      b.onclick = function () { location.assign('/?course=' + encodeURIComponent(l.id)); };
      ul.appendChild(li);
      return;
    }

    var acts = document.createElement('div');
    acts.className = 'menu-acts';

    var expBtn = document.createElement('button');
    expBtn.type = 'button'; expBtn.className = 'menu-act'; expBtn.title = 'Export .grasp.json'; expBtn.setAttribute('aria-label', 'Export ' + (l.short_name || l.title));
    expBtn.textContent = '↓';
    expBtn.onclick = function (e) {
      e.stopPropagation();
      var a = document.createElement('a');
      a.href = '/api/lessons/' + encodeURIComponent(l.id) + '/export';
      a.download = l.id + '.grasp.json';
      document.body.appendChild(a); a.click(); a.remove();
      toast('Exporting ' + (l.short_name || l.title) + '.grasp.json');
    };
    acts.appendChild(expBtn);

    var rstBtn = document.createElement('button');
    rstBtn.type = 'button'; rstBtn.className = 'menu-act'; rstBtn.title = 'Reset progress'; rstBtn.setAttribute('aria-label', 'Reset progress for ' + (l.short_name || l.title));
    rstBtn.textContent = '↺';
    var rstArmed = false, rstT = null;
    rstBtn.onclick = function (e) {
      e.stopPropagation();
      if (!rstArmed) {
        rstArmed = true; rstBtn.classList.add('confirm'); rstBtn.textContent = 'Reset?';
        rstT = setTimeout(function () { rstArmed = false; rstBtn.classList.remove('confirm'); rstBtn.textContent = '↺'; }, 2800);
        return;
      }
      clearTimeout(rstT);
      api('/api/lessons/' + encodeURIComponent(l.id) + '/reset', {}).then(function (res) {
        libraryUI.forget(lastLessonKey(), l.id);
        updateIndex(res);
        renderMenu();
        if (!$('vLibrary').hidden) renderLibrary();
        if (L && L.id === l.id && res.lesson) setLesson(res.lesson);
        toast('Progress reset');
      }).catch(function (err) { toast(err.message); });
    };
    acts.appendChild(rstBtn);

    var delBtn = document.createElement('button');
    delBtn.type = 'button'; delBtn.className = 'menu-act'; delBtn.title = 'Delete lesson'; delBtn.setAttribute('aria-label', 'Delete ' + (l.short_name || l.title));
    delBtn.textContent = '×';
    var delArmed = false, delT = null;
    delBtn.onclick = function (e) {
      e.stopPropagation();
      if (!delArmed) {
        delArmed = true; delBtn.classList.add('confirm'); delBtn.textContent = 'Del?';
        delT = setTimeout(function () { delArmed = false; delBtn.classList.remove('confirm'); delBtn.textContent = '×'; }, 2800);
        return;
      }
      clearTimeout(delT);
      api('/api/lessons/' + encodeURIComponent(l.id) + '/delete', {}).then(function (res) {
        libraryUI.forget(lastLessonKey(), l.id);
        updateIndex(res);
        renderMenu();
        toast('Lesson deleted');
        if (L && L.id === l.id) location.replace(L.course_chapter ? '/?course=' + L.course_chapter.course_id : '/');
        else if (view === 'library') showLibrary();
      }).catch(function (err) { toast(err.message); });
    };
    if (!browsingSamples) acts.appendChild(delBtn);

    li.appendChild(acts);
    ul.appendChild(li);
  });
}
function closeMenu() { closeSurface($('menu'), 180); $('brandBtn').setAttribute('aria-expanded', 'false'); }
$('brandBtn').onclick = function (e) {
  e.stopPropagation();
  var open = $('menu').hidden || !$('menu').classList.contains('open');
  if (open) {
    openSurface($('menu'));
    refreshReviewSummary();
  } else closeSurface($('menu'), 180);
  this.setAttribute('aria-expanded', String(open));
};
$('menu').onclick = function (e) { e.stopPropagation(); };

var summaryRequest = 0;
function showDueCount(count) {
  var label = count ? count + ' due' : '';
  $('reviewCount').textContent = $('libraryDue').textContent = label;
  $('libraryReview').setAttribute('aria-label', (browsingSamples ? 'Sample review' : 'Daily review') + (label ? ', ' + label : ''));
}
function refreshReviewSummary() {
  var request = ++summaryRequest, scope = browsingSamples;
  api('/api/reviews?summary=1' + (scope ? '&library=samples' : '')).then(function (q) {
    if (request === summaryRequest && scope === browsingSamples) showDueCount(q.due_count);
  }).catch(function () {
    if (request === summaryRequest) showDueCount(0);
  });
}
document.addEventListener('visibilitychange', function () {
  if (!document.hidden && view === 'library' && !$('libraryReview').hidden) refreshReviewSummary();
});

/* Practice is independent of the lesson underneath, including any unsent answers. */
var reviewDialog = $('review'), reviewCard = null, reviewRequest = 0;
function showReview(q) {
  summaryRequest++;
  showDueCount(q.due_count);
  reviewCard = q.card;
  $('reviewCard').hidden = !reviewCard;
  $('reviewDone').hidden = !!reviewCard;
  $('reviewAnswer').value = '';
  $('reviewStatus').textContent = '';
  reviewDialog.scrollTop = 0;
  if (!reviewCard) {
    $('reviewStatus').textContent = q.next_at
      ? 'All caught up. Next review ' + new Date(q.next_at * 1000).toLocaleString() + '.'
      : 'Missed gate questions appear here once you clear the room.';
    $('reviewDone').focus();
    return;
  }
  $('reviewLesson').textContent = reviewCard.lesson_title;
  $('reviewRoom').textContent = reviewCard.room_title;
  $('reviewDue').textContent = q.due_count + ' due';
  setRich($('reviewPrompt'), reviewCard.prompt_md);
  $('reviewDraft').hidden = $('reviewReveal').hidden = false;
  $('reviewAnswer').readOnly = false;
  $('reviewBack').hidden = true;
  $('reviewPrompt').focus({ preventScroll: true });
}
function requestReview(path, body) {
  var request = ++reviewRequest;
  $('reviewAgain').disabled = $('reviewRemembered').disabled = true;
  $('reviewStatus').textContent = body ? 'Saving…' : 'Loading…';
  api(path, body).then(function (q) {
    if (request !== reviewRequest) return;
    showReview(q);
  }).catch(function (err) {
    if (request !== reviewRequest) return;
    $('reviewAgain').disabled = $('reviewRemembered').disabled = false;
    $('reviewStatus').textContent = err.message;
    reviewDialog.scrollTop = 0;
  });
}
$('libraryReview').onclick = $('openReview').onclick = function () {
  closeMenu();
  visuals.pause();
  if (view === 'watch' && pstate() === 1) player.pauseVideo();
  $('reviewCard').hidden = $('reviewDone').hidden = true;
  $('reviewTitle').textContent = browsingSamples ? 'Sample mistake review' : 'Mistake review';
  reviewDialog.showModal();
  requestReview('/api/reviews' + (browsingSamples ? '?library=samples' : ''));
};
reviewDialog.onclick = function (e) {
  if (e.target === reviewDialog) reviewDialog.close();
};
reviewDialog.onclose = function () {
  reviewRequest++;
  reviewCard = null;
  $('reviewAnswer').value = '';
  if (view === 'library') refreshReviewSummary();
  ($('libraryReview').hidden ? $('brandBtn') : $('libraryReview')).focus();
};
$('reviewClose').onclick = $('reviewDone').onclick = function () { reviewDialog.close(); };
$('reviewReveal').onclick = function () {
  $('reviewDraft').hidden = !$('reviewAnswer').value.trim();
  $('reviewAnswer').readOnly = true;
  $('reviewReveal').hidden = true;
  $('reviewBack').hidden = false;
  $('reviewPrevious').open = false;
  $('reviewPrevious').hidden = !reviewCard.answer;
  $('reviewOriginal').textContent = reviewCard.answer;
  $('reviewGap').textContent = reviewCard.gap_summary;
  $('reviewGap').hidden = !reviewCard.gap_summary;
  setRich($('reviewExplanation'), reviewCard.feedback_md);
  $('reviewAgain').textContent = 'Again · ' + reviewCard.again_minutes + ' min';
  $('reviewRemembered').textContent = 'Remembered · ' + reviewCard.remembered_days + 'd';
  $('reviewAgain').disabled = $('reviewRemembered').disabled = false;
  $('reviewFeedback').focus();
};
function rateReview(rating) {
  if (!reviewCard) return;
  requestReview('/api/lessons/' + encodeURIComponent(reviewCard.lesson_id) + '/reviews', {
    room_id: reviewCard.room_id, burned_id: reviewCard.burned_id, due_at: reviewCard.due_at, rating: rating
  });
}
$('reviewAgain').onclick = function () { rateReview('again'); };
$('reviewRemembered').onclick = function () { rateReview('remembered'); };

var roomPendingFile = { name: '', text: '', suggestedTitle: '' };
function resetRoomFile() {
  if ($('roomTopic').value === roomPendingFile.suggestedTitle) $('roomTopic').value = '';
  roomPendingFile = { name: '', text: '', suggestedTitle: '' };
  courseUI.reset();
  if ($('roomFile')) $('roomFile').value = '';
  if ($('roomFileLbl')) $('roomFileLbl').textContent = 'Attach PDF, Markdown, or text';
  if ($('roomFileClear')) $('roomFileClear').hidden = true;
}
function handleRoomFile(f) {
  if (!f || !$('roomJobProg').hidden) return;
  resetRoomFile();
  if ($('createModal').hidden) openCreateModal('room', $('emptyFileBtn'));
  var isPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
  var current = roomPendingFile;
  current.name = f.name;
  $('roomFileLbl').textContent = f.name;
  if ($('roomFileClear')) $('roomFileClear').hidden = false;
  if (isPdf || !$('roomTopic').value.trim()) {
    current.suggestedTitle = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    $('roomTopic').value = current.suggestedTitle;
  }
  if (isPdf) return courseUI.inspect(f);
  $('roomCompileGo').disabled = true;
  f.text().then(function (text) {
    if (current !== roomPendingFile) return;
    current.text = text;
    $('roomCompileGo').disabled = false;
  }).catch(function () {
    if (current !== roomPendingFile) return;
    resetRoomFile();
    $('roomCompileNote').textContent = 'Could not read this file.';
  });
}
function setCreateTab(which) {
  var tab = (which === 'yt' || which === 'import') ? which : 'room';
  if ($('createTabs')) $('createTabs').setAttribute('data-active', tab);
  if ($('tabRoom')) { $('tabRoom').classList.toggle('on', tab === 'room'); $('tabRoom').setAttribute('aria-selected', String(tab === 'room')); }
  if ($('tabYt')) { $('tabYt').classList.toggle('on', tab === 'yt'); $('tabYt').setAttribute('aria-selected', String(tab === 'yt')); }
  if ($('tabImport')) { $('tabImport').classList.toggle('on', tab === 'import'); $('tabImport').setAttribute('aria-selected', String(tab === 'import')); }
  $('roomCompileForm').hidden = tab !== 'room';
  $('compileForm').hidden = tab !== 'yt';
  if ($('importForm')) $('importForm').hidden = tab !== 'import';
  courseUI.syncConfig();
  videoUI.syncConfig();
  setTimeout(function () {
    var target = tab === 'room' ? $('roomTopic') : tab === 'yt' ?
      (!$('playlistReview').hidden ? $('playlistName') : $('ytSource').hidden ? $('ytName') : $('compileUrl')) : $('importGo');
    if (target && !target.disabled) target.focus();
  }, 20);
}
function openCreateModal(which, triggerEl) {
  closeMenu();
  if (!$('roomJobProg').hidden) which = 'room';
  if (!$('ytJobProg').hidden) which = 'yt';
  if (which !== 'room' && courseUI.active() && $('roomJobProg').hidden) resetRoomFile();
  modalTriggerEl = triggerEl || document.activeElement;
  openSurface($('createModal'));
  setCreateTab(which || 'room');
}
function closeCreateModal() {
  if ($('createModal').hidden) return;
  closeSurface($('createModal'), 240);
  var back = modalTriggerEl;
  modalTriggerEl = null;
  if (back && typeof back.focus === 'function') {
    requestAnimationFrame(function () { try { back.focus(); } catch (e) { /* yok */ } });
  }
}
if ($('openCreateBtn')) $('openCreateBtn').onclick = function () { openCreateModal('room', $('brandBtn')); };
if ($('topNewBtn')) $('topNewBtn').onclick = function (e) { e.stopPropagation(); openCreateModal('room', this); };
$('firstTopic').onsubmit = function (e) {
  e.preventDefault();
  if (courseUI.active() && $('roomJobProg').hidden) resetRoomFile();
  var topic = $('firstTopicInput').value.trim();
  if (topic) $('roomTopic').value = topic;
  openCreateModal('room', $('firstTopicInput'));
};
$('emptyFileBtn').onclick = function () {
  if (!$('roomJobProg').hidden || !$('ytJobProg').hidden) return openCreateModal('room', this);
  $('roomFile').click();
};
$('emptyImportBtn').onclick = function () { openCreateModal('import', this); };
if ($('emptyYtBtn')) $('emptyYtBtn').onclick = function (e) { e.stopPropagation(); openCreateModal('yt', this); };
if ($('createClose')) $('createClose').onclick = closeCreateModal;
if ($('createBackdrop')) $('createBackdrop').onclick = closeCreateModal;
if ($('tabRoom')) $('tabRoom').onclick = function () { setCreateTab('room'); };
if ($('tabYt')) $('tabYt').onclick = function () { setCreateTab('yt'); };
if ($('tabImport')) $('tabImport').onclick = function () { setCreateTab('import'); };
var returnToDraft = null;
if ($('createCfgBtn')) $('createCfgBtn').onclick = function () {
  returnToDraft = {tab: $('createTabs').dataset.active, trigger: modalTriggerEl};
  closeCreateModal();
  openConfigModal($('brandBtn'));
};

/* ---------- LLM Config Modal (C) ---------- */
function syncConfigFields() {
  var prov = $('cfgProvider') ? $('cfgProvider').value : 'auto';
  if ($('cfgBaseUrlWrap')) $('cfgBaseUrlWrap').hidden = prov !== 'openai';
  if ($('cfgOllamaWrap')) $('cfgOllamaWrap').hidden = prov !== 'ollama';
  if ($('cfgSecretWrap')) $('cfgSecretWrap').hidden = (prov !== 'openai' && prov !== 'anthropic' && prov !== 'gemini');
  if ($('cfgSecret')) {
    $('cfgSecret').value = '';
    $('cfgSecret').placeholder = (cfgState.has_key && cfgState.provider === prov)
      ? 'Saved locally — paste new key to replace'
      : 'Paste API key...';
  }
}
function openConfigModal(triggerEl) {
  closeMenu();
  cfgTriggerEl = triggerEl || document.activeElement;
  openSurface($('configModal'));
  if ($('cfgNote')) { $('cfgNote').className = 'note'; $('cfgNote').textContent = ''; }
  loadConfig().then(function () {
    if ($('cfgActiveVal')) {
      $('cfgActiveVal').textContent = cfgState.configured
        ? (cfgState.provider + (cfgState.model ? (' · ' + cfgState.model) : ''))
        : 'Not configured';
    }
    var canEdit = !!cfgState.can_edit_config;
    if ($('cfgReadOnlyMsg')) $('cfgReadOnlyMsg').hidden = canEdit;
    if ($('cfgProvider')) $('cfgProvider').value = cfgState.configured_provider || 'auto';
    if ($('cfgModel')) $('cfgModel').value = cfgState.model && cfgState.configured_provider !== 'auto' ? cfgState.model : '';
    if ($('cfgBaseUrl')) $('cfgBaseUrl').value = cfgState.base_url || '';
    if ($('cfgOllamaHost')) $('cfgOllamaHost').value = cfgState.ollama_host || 'http://127.0.0.1:11434';
    ['cfgProvider', 'cfgModel', 'cfgBaseUrl', 'cfgOllamaHost', 'cfgSecret', 'cfgSaveBtn', 'cfgTestBtn'].forEach(function (id) {
      if ($(id)) $(id).disabled = !canEdit;
    });
    syncConfigFields();
  });
}
function closeConfigModal() {
  if (!$('configModal') || $('configModal').hidden) return;
  closeSurface($('configModal'), 240);
  var back = cfgTriggerEl;
  cfgTriggerEl = null;
  if (returnToDraft) {
    openCreateModal(returnToDraft.tab, returnToDraft.trigger);
    returnToDraft = null;
    return;
  }
  if (back && typeof back.focus === 'function') {
    requestAnimationFrame(function () { try { back.focus(); } catch (e) { /* yok */ } });
  }
}
if ($('openConfigBtn')) $('openConfigBtn').onclick = function () { openConfigModal($('brandBtn')); };
if ($('configClose')) $('configClose').onclick = closeConfigModal;
if ($('configBackdrop')) $('configBackdrop').onclick = closeConfigModal;
if ($('cfgProvider')) $('cfgProvider').onchange = syncConfigFields;
if ($('cfgTestBtn')) $('cfgTestBtn').onclick = function () {
  var btn = this, note = $('cfgNote');
  btn.disabled = true;
  note.className = 'note busy'; note.textContent = 'Pinging LLM backend...';
  api('/api/config/test', {}).then(function (r) {
    note.className = 'note';
    note.textContent = r.ok
      ? ('OK · ' + r.provider + (r.model ? (' (' + r.model + ')') : '') + ' · ' + r.latency_ms + ' ms')
      : ('Failed: ' + (r.error || 'Unknown error'));
  }).catch(function (err) {
    note.className = 'note'; note.textContent = err.message;
  }).then(function () { btn.disabled = !cfgState.can_edit_config; });
};
if ($('configForm')) $('configForm').onsubmit = function (e) {
  e.preventDefault();
  var note = $('cfgNote'), saveBtn = $('cfgSaveBtn');
  saveBtn.disabled = true;
  note.className = 'note busy'; note.textContent = 'Saving to local .env (0600)...';
  var payload = {
    provider: $('cfgProvider').value,
    model: $('cfgModel').value.trim(),
    base_url: $('cfgBaseUrl').value.trim(),
    ollama_host: $('cfgOllamaHost').value.trim(),
    secret: $('cfgSecret').value.trim()
  };
  api('/api/config', payload).then(function (d) {
    cfgState = d;
    renderConfigBadge();
    if ($('cfgActiveVal')) {
      $('cfgActiveVal').textContent = cfgState.configured
        ? (cfgState.provider + (cfgState.model ? (' · ' + cfgState.model) : ''))
        : 'Not configured';
    }
    if ($('cfgSecret')) $('cfgSecret').value = '';
    syncConfigFields();
    note.className = 'note'; note.textContent = 'Saved locally. Active: ' + cfgState.provider + (cfgState.model ? (' · ' + cfgState.model) : '');
    toast('LLM backend updated');
  }).catch(function (err) {
    note.className = 'note'; note.textContent = err.message;
  }).then(function () { saveBtn.disabled = !cfgState.can_edit_config; });
};

/* ---------- Import .grasp.json (E) ---------- */
var pendingImportObj = null;
function resetImportFile() {
  pendingImportObj = null;
  if ($('importFile')) $('importFile').value = '';
  if ($('importFileLbl')) $('importFileLbl').textContent = 'Choose or drop a .grasp.json file';
  if ($('importFileClear')) $('importFileClear').hidden = true;
  if ($('importGo')) $('importGo').disabled = true;
  if ($('importNote')) $('importNote').textContent = '';
}
function handleImportFile(f) {
  if (!f) { resetImportFile(); return; }
  $('importFileLbl').textContent = f.name;
  if ($('importFileClear')) $('importFileClear').hidden = false;
  var fr = new FileReader();
  fr.onload = function () {
    try {
      var obj = JSON.parse(String(fr.result || ''));
      if (!obj || obj.format_version !== 1 || !obj.lesson) throw new Error('Expected a valid .grasp.json (format_version: 1).');
      pendingImportObj = obj;
      $('importGo').disabled = false;
      $('importNote').textContent = 'Ready: ' + (obj.lesson.title || f.name);
    } catch (err) {
      pendingImportObj = null;
      $('importGo').disabled = true;
      $('importNote').textContent = err.message;
    }
  };
  fr.readAsText(f);
}
if ($('importFile')) $('importFile').onchange = function () { handleImportFile(this.files && this.files[0]); };
if ($('importFileClear')) $('importFileClear').onclick = resetImportFile;
if ($('importFileDrop')) {
  ['dragover', 'dragleave', 'drop'].forEach(function (ev) {
    $('importFileDrop').addEventListener(ev, function (e) {
      e.preventDefault();
      this.classList.toggle('over', ev === 'dragover');
      if (ev === 'drop' && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleImportFile(e.dataTransfer.files[0]);
      }
    });
  });
}
if ($('importForm')) $('importForm').onsubmit = function (e) {
  e.preventDefault();
  if (!pendingImportObj) return;
  $('importGo').disabled = true;
  $('importNote').className = 'note busy';
  $('importNote').textContent = 'Validating & importing curriculum...';
  api('/api/lessons/import', pendingImportObj).then(function (res) {
    $('importNote').className = 'note';
    resetImportFile();
    closeCreateModal();
    updateIndex(res);
    if (res.lesson) setLesson(res.lesson);
    toast('Lesson imported');
  }).catch(function (err) {
    $('importNote').className = 'note';
    $('importNote').textContent = err.message;
    $('importGo').disabled = false;
  });
};

/* ---------- Background Compile Job Polling & Cancel (G-lite) ---------- */
function runCompileJob(endpoint, payload, ui, onDone) {
  var goBtn = $(ui.go), prog = $(ui.prog), stageEl = $(ui.stage), timeEl = $(ui.time), barEl = $(ui.bar), stepEl = $(ui.step), cancelBtn = $(ui.cancel), noteEl = $(ui.note);
  goBtn.disabled = true;
  $('createTabs').inert = true;
  noteEl.className = 'note'; noteEl.textContent = '';
  prog.hidden = false;
  stageEl.textContent = 'Starting job...';
  timeEl.textContent = '0:00';
  barEl.style.transform = 'scaleX(0.08)';
  cancelBtn.disabled = true;
  function finishJob() {
    $('createTabs').inert = false;
    prog.hidden = true;
    goBtn.disabled = false;
    if (ui.finished) ui.finished();
  }

  api(endpoint, payload).then(function (startRes) {
    var jid = startRes.job_id;
    cancelBtn.disabled = false;
    cancelBtn.onclick = function () {
      cancelBtn.disabled = true;
      stageEl.textContent = 'Cancelling...';
      api('/api/jobs/' + encodeURIComponent(jid) + '/cancel', {}).catch(function () {});
    };
    function poll() {
      api('/api/jobs/' + encodeURIComponent(jid)).then(function (st) {
        var total = (st.stages && st.stages.length) || 3;
        var idx = Math.min(total, st.stage_idx || 0);
        stageEl.textContent = (st.stage || 'Working...') +
          (st.status === 'running' && idx === 1 && st.idle_sec >= 12 ? ' · Last update ' + fmt(st.idle_sec) + ' ago' : '');
        timeEl.textContent = fmt(st.elapsed_sec || 0);
        stepEl.textContent = 'STEP ' + Math.min(total, idx + 1) + '/' + total;
        var frac = st.status === 'done' ? 1 : Math.min(0.92, (idx + 0.35) / total);
        barEl.style.transform = 'scaleX(' + frac.toFixed(3) + ')';

        if (st.status === 'done' && st.lesson) {
          finishJob();
          onDone(st.lesson);
        } else if (st.status === 'cancelled' || st.status === 'error') {
          finishJob();
          noteEl.textContent = st.error || (st.status === 'cancelled' ? 'Compilation cancelled.' : 'Compilation failed.');
        } else {
          setTimeout(poll, 550);
        }
      }).catch(function (err) {
        finishJob();
        noteEl.textContent = err.message;
      });
    }
    setTimeout(poll, 550);
  }).catch(function (err) {
    finishJob();
    noteEl.textContent = err.message;
  });
}
if ($('roomCountSeg')) {
  [].forEach.call($('roomCountSeg').children, function (b, idx) {
    b.onclick = function () {
      [].forEach.call($('roomCountSeg').children, function (x) {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      });
      $('roomCountSeg').setAttribute('data-idx', String(idx));
      $('roomCount').value = b.dataset.n || '4';
      courseUI.refresh();
    };
  });
}
if ($('roomFile')) $('roomFile').onchange = function () { handleRoomFile(this.files && this.files[0]); };
if ($('roomFileClear')) $('roomFileClear').onclick = resetRoomFile;
if ($('roomFileDrop')) {
  ['dragover', 'dragleave', 'drop'].forEach(function (ev) {
    $('roomFileDrop').addEventListener(ev, function (e) {
      e.preventDefault();
      this.classList.toggle('over', ev === 'dragover');
      if (ev === 'drop' && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleRoomFile(e.dataTransfer.files[0]);
      }
    });
  });
}
if ($('roomCompileForm')) $('roomCompileForm').onsubmit = function (e) {
  e.preventDefault();
  var topic = $('roomTopic').value.trim();
  var numRooms = parseInt($('roomCount').value, 10) || 4;
  if ($('roomCompileGo').disabled) return;
  if (courseUI.active()) return courseUI.submit(topic, numRooms, compileRoom);
  var pasted = $('roomSource').value.trim();
  var srcText = [pasted, roomPendingFile.text].filter(Boolean).join('\n\n');
  if (!topic && !roomPendingFile.name) {
    $('roomCompileNote').textContent = 'Enter a topic or attach a source file.';
    $('roomTopic').focus();
    return;
  }
  compileRoom({
    topic: topic,
    source_text: srcText,
    source_name: roomPendingFile.name,
    num_rooms: numRooms,
    generate_manim: !!($('roomGenManim') && !$('roomManimWrap').hidden && $('roomGenManim').checked)
  });
};
function compileRoom(payload, endpoint) {
  $('roomFileClear').disabled = true;
  $('pdfReview').inert = true;
  $('roomTopic').readOnly = true;
  $('roomCountSeg').inert = true;
  runCompileJob(endpoint || '/api/jobs/compile-rooms', payload, {
    go: 'roomCompileGo', prog: 'roomJobProg', stage: 'roomJobStage',
    time: 'roomJobTime', bar: 'roomJobBar', step: 'roomJobStep',
    cancel: 'roomJobCancel', note: 'roomCompileNote',
    finished: function () {
      $('roomFileClear').disabled = false;
      $('pdfReview').inert = false;
      $('roomTopic').readOnly = false;
      $('roomCountSeg').inert = false;
    }
  }, function (d) {
    $('roomTopic').value = ''; $('roomSource').value = ''; resetRoomFile();
    closeCreateModal();
    api('/api/lessons').then(updateIndex, function () { }).then(function () { setLesson(d); });
    toast('Lesson created');
  });
}
/* ---------- görünüm ---------- */
function updateReadProgress() {
  var bar = $('readProgBar');
  var st = $('vRooms');
  var top = $('top');
  if (!bar || !st || view !== 'rooms' || $('rmRead').hidden) {
    if (top) top.classList.remove('scrolled');
    if (bar) bar.style.transform = 'scaleX(0)';
    return;
  }
  if (top) top.classList.toggle('scrolled', st.scrollTop > 12);
  var max = $('rmRead').getBoundingClientRect().bottom - st.getBoundingClientRect().bottom + st.scrollTop;
  var ratio = max > 20 ? Math.min(1, Math.max(0, st.scrollTop / max)) : 0;
  bar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
}
if ($('vRooms')) $('vRooms').addEventListener('scroll', updateReadProgress, { passive: true });
if (window.ResizeObserver) new ResizeObserver(updateReadProgress).observe($('rmRead'));

function setView(v) {
  if (v === 'boss' && !bossUnlocked()) v = homeView();
  if (v === 'vault' && !vaultUnlocked()) v = homeView();
  if (v === 'watch' && isRoomMode()) v = 'rooms';
  if (v === 'rooms' && !isRoomMode()) v = 'watch';
  view = v;
  $('vWatch').hidden = v !== 'watch';
  $('vRooms').hidden = v !== 'rooms';
  $('vBoss').hidden = v !== 'boss';
  $('vVault').hidden = v !== 'vault';
  $('returnBtn').hidden = (v === 'watch' || v === 'rooms');
  if ($('returnLbl')) $('returnLbl').textContent = isRoomMode() ? 'Back to rooms' : 'Back to video';
  $('rmOutline').open = false;
  $('bOutline').open = false;
  $('topNewBtn').hidden = v === 'rooms' || v === 'boss';
  if ($('rmQBtn')) $('rmQBtn').hidden = v !== 'rooms';
  if ($('readProg')) $('readProg').hidden = v !== 'rooms';
  closePop();
  if (v !== 'watch') {
    if (fsEl()) exitFS();
    if (player && playerReady && player.pauseVideo) { try { player.pauseVideo(); } catch (e) { /* yok */ } }
  }
  if (v !== 'rooms') visuals.pause();
  stopVaultPoll();
  if (v === 'rooms') { renderRooms(); setTimeout(updateReadProgress, 60); }
  if (v === 'boss') renderBoss();
  if (v === 'vault') { renderVault(); startVaultPoll(); }
  if (v === 'watch') { updateTimeline(cur); if (PREVIEW === 'pause' && !pauseOpen && playerReady) openPreviewPause(); }
}
$('returnBtn').onclick = function () {
  if (qs.has('resume')) {
    qs.delete('resume');
    history.replaceState(null, '', '?' + qs);
  }
  setView(homeView());
};

/* ---------- YouTube ---------- */
function loadYT(cb) {
  if (window.YT && window.YT.Player) return cb();
  ytCbs.push(cb);
  if (ytLoading) return;
  ytLoading = true;
  window.onYouTubeIframeAPIReady = function () { var c = ytCbs; ytCbs = []; c.forEach(function (f) { f(); }); };
  var s = document.createElement('script');
  s.src = 'https://www.youtube.com/iframe_api';
  s.onerror = function () { setCover('Could not load video. Check your connection.', false); };
  document.head.appendChild(s);
}
function setCover(msg, busy) {
  var c = $('cover');
  c.classList.remove('gone');
  c.classList.toggle('busy', !!busy);
  $('coverMsg').textContent = msg;
}
function resumeSec() {
  var ns = nextStop();
  var t = (S && S.max_watched_sec) || 0;
  if (PREVIEW === 'pause' && ns) t = Math.max(0, ns.time_sec - 1);
  if (ns) t = Math.min(t, ns.time_sec);
  if (contentEnd() && t >= contentEnd() - 1 && !ns) return contentStart();
  return Math.max(contentStart(), t < 5 ? 0 : t);
}
function mountPlayer() {
  playerReady = false;
  setCover('Loading', true);
  loadYT(function () {
    var start = resumeSec();
    if (player && player.cueVideoById) {
      player.cueVideoById({ videoId: L.video_id, startSeconds: start, endSeconds: contentEnd() || undefined });
      onReady(true);
      return;
    }
    var target = document.getElementById('player');
    if (!target) return;
    player = new window.YT.Player('player', {
      videoId: L.video_id,
      playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, enablejsapi: 1, playsinline: 1, fs: 0, iv_load_policy: 3, start: Math.floor(start), end: contentEnd() || undefined, origin: location.origin },
      events: { onReady: function () { onReady(false); }, onStateChange: onState, onError: function () { setCover('This video cannot be played.', false); } }
    });
  });
}
function onReady(recued) {
  playerReady = true;
  cur = resumeSec();
  try { player.setPlaybackRate(RATES[rateIdx]); } catch (e) { /* yok */ }
  setTimeout(function () { $('cover').classList.add('gone'); }, recued ? 400 : 100);
  if (!pollT) pollT = setInterval(tick, 350);
  updateTimeline(cur);
  if (PREVIEW === 'pause' && view === 'watch') openPreviewPause();
}
function onState(e) {
  if (!e) return;
  setPlayIcon(e.data === 1);
  if (e.data === 0 && allPassed() && view === 'watch') finishVideo();
}
function setPlayIcon(playing) {
  $('playIcon').innerHTML = playing ? '<path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" fill="currentColor"/>' : '<path d="M3 1.5v9l7.5-4.5z" fill="currentColor"/>';
}
function pstate() { try { return player.getPlayerState(); } catch (e) { return -1; } }

function tick() {
  if (!playerReady || view !== 'watch' || !player || !player.getCurrentTime) return;
  var ct = player.getCurrentTime() || 0;
  if (ct < contentStart()) {
    if (pstate() === 1 && ct < contentStart() - 0.5) player.seekTo(contentStart(), true);
    ct = contentStart();
  }
  if (contentEnd()) ct = Math.min(ct, contentEnd());
  cur = ct;
  updateTimeline(ct);
  if (pauseOpen) return;
  var ns = nextStop();
  if (ns && ct >= ns.time_sec) { hitStop(ns); return; }
  if (!ns) {
    var end = contentEnd();
    if (end && ct >= end && pstate() === 1) { finishVideo(); return; }
  }
  if (pstate() === 1 && Date.now() - lastPost > 5000) postProgress(false);
}
function hitStop(ns) {
  try {
    player.pauseVideo();
    if (cur > ns.time_sec + 0.4) player.seekTo(ns.time_sec, true);
  } catch (e) { /* yok */ }
  cur = ns.time_sec;
  postProgress(false);
  openPause(ns);
}
function finishVideo() {
  try { player.pauseVideo(); } catch (e) { /* yok */ }
  if (contentEnd()) { cur = contentEnd(); updateTimeline(cur); }
  if (S.video_completed || finishing) return;
  finishing = true;
  S.video_completed = true;
  postProgress(true);
  updateBoss();
  toast('Lecture complete. Boss unlocked');
}
function postProgress(ended) {
  lastPost = Date.now();
  if (L.id === 'demo') return;
  var lessonId = L.id;
  return api('/api/lessons/' + lessonId + '/progress', { time_sec: Math.floor(cur), ended: !!ended }).then(function (d) {
    if (L && L.id === lessonId && d && d.state) {
      S.max_watched_sec = d.state.max_watched_sec;
      if (d.state.video_completed) S.video_completed = true;
      updateBoss();
    }
  }).catch(function () { /* sessiz */ });
}

/* ---------- oynatıcı kontrolleri ---------- */
function togglePlay() {
  if (!playerReady || pauseOpen || view !== 'watch') return;
  var ns = nextStop();
  if (pstate() === 1) { player.pauseVideo(); return; }
  if (ns && cur >= ns.time_sec) { hitStop(ns); return; }
  if (!ns && contentEnd() && cur >= contentEnd() - 0.1) seekAbs(contentStart());
  player.playVideo();
}
function seekAbs(t) {
  if (!playerReady || pauseOpen) return;
  t = Math.max(contentStart(), t);
  var ns = nextStop();
  if (ns && t >= ns.time_sec) {
    player.seekTo(ns.time_sec, true);
    cur = ns.time_sec;
    hitStop(ns);
    return;
  }
  var end = contentEnd();
  if (!ns && end && t >= end) {
    player.seekTo(Math.max(contentStart(), end - 1), true);
    cur = end - 1;
    finishVideo();
    return;
  }
  player.seekTo(t, true);
  cur = t;
  updateTimeline(t);
}
function seekBy(d) {
  if (!playerReady || pauseOpen) return;
  seekAbs((player.getCurrentTime() || 0) + d);
}
$('shield').onclick = togglePlay;
$('shield').ondblclick = function () { toggleFS(); };
$('playBtn').onclick = togglePlay;
$('openTranscript').onclick = function () {
  if (pauseOpen || !L || !L.has_transcript) return;
  if (playerReady) player.pauseVideo();
  videoUI.review(L.id, playerReady ? postProgress(false) : null);
};
$('backBtn15').onclick = function () { seekBy(-15); };
$('fwdBtn15').onclick = function () { seekBy(15); };
$('rateBtn').onclick = function () {
  rateIdx = (rateIdx + 1) % RATES.length;
  $('rateBtn').textContent = RATES[rateIdx] + '×';
  if (playerReady) { try { player.setPlaybackRate(RATES[rateIdx]); } catch (e) { /* yok */ } }
};
$('track').addEventListener('click', function (e) {
  if (e.target.closest && e.target.closest('.sd')) return;
  toast('Use −15s / +15s (← / →) to scrub');
});

/* ---------- zaman çizgisi ---------- */
function buildStops() {
  var box = $('stops');
  box.textContent = '';
  stops().forEach(function (s) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'sd';
    b.dataset.id = s.id;
    b.setAttribute('aria-label', 'Prediction at ' + fmt(s.time_sec));
    b.style.left = timelinePercent(s.time_sec) + '%';
    b.innerHTML = '<i></i><span>' + esc(s.time_label || fmt(s.time_sec)) + '</span>';
    b.onclick = function (e) {
      e.stopPropagation();
      var ns = nextStop();
      if (passedMap()[s.id]) toast('Stop already passed');
      else if (ns && ns.id === s.id && cur >= s.time_sec - 0.5) hitStop(s);
      else toast('Not reached yet');
    };
    box.appendChild(b);
  });
  updateStopLabels();
}
function updateStopLabels() {
  if (!L || isRoomMode()) return;
  var trackWidth = $('track').clientWidth, points = stops();
  var crowded = points.some(function (s, i) {
    return i > 0 && (timelinePercent(s.time_sec) - timelinePercent(points[i - 1].time_sec)) * trackWidth / 100 < 56;
  });
  $('stops').classList.toggle('crowded', crowded);
}
if (window.ResizeObserver) new ResizeObserver(updateStopLabels).observe($('track'));
function updateTimeline(ct) {
  if (!L) return;
  $('fill').style.width = timelinePercent(ct) + '%';
  $('timeTxt').textContent = fmt(Math.max(contentStart(), ct)) + ' / ' + fmt(contentEnd());
  var ns = nextStop();
  [].forEach.call($('stops').children, function (b) {
    var cls = 'sd';
    if (passedMap()[b.dataset.id]) cls += ' passed';
    else if (ns && ns.id === b.dataset.id) cls += ' next';
    if (b.className !== cls) b.className = cls;
  });
  if (player && playerReady) setPlayIcon(pstate() === 1);
  updateBoss();
}
function updateBoss() {
  var b = $('bossBtn');
  var unlocked = bossUnlocked();
  b.classList.toggle('open', unlocked && !S.boss_defeated);
  b.classList.toggle('done', !!S.boss_defeated);
  $('bossIcon').innerHTML = S.boss_defeated ? ICONS.check : unlocked ? ICONS.unlock : ICONS.lock;
  $('bossLbl').hidden = !unlocked;
  $('bossLbl').textContent = S.boss_defeated ? 'Boss defeated · Notes' : 'Enter Boss Fight';
  b.setAttribute('aria-label', S.boss_defeated ? 'Boss defeated. Open notes' : unlocked ? 'Enter Boss Fight' : 'Boss locked');
}
$('bossBtn').onclick = function () {
  if (!bossUnlocked()) {
    var b = this;
    b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
    toast('Pass all ' + stops().length + ' stops and finish the lecture first');
    return;
  }
  if (S.boss_defeated && vaultUnlocked() && PREVIEW !== 'boss') { setView('vault'); return; }
  setView('boss');
};

/* ---------- tam ekran ---------- */
function fsEl() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
function exitFS() { var f = document.exitFullscreen || document.webkitExitFullscreen; if (f) { var p = f.call(document); if (p && p.catch) p.catch(function () { }); } }
function toggleFS() {
  if (view !== 'watch') return;
  if (fsEl()) { exitFS(); return; }
  var el = $('shell'), rq = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!rq) { toast('Fullscreen is not supported in this browser'); return; }
  var p = rq.call(el);
  if (p && p.catch) p.catch(function () { toast('Could not enter fullscreen'); });
}
function onFS() {
  var f = fsEl();
  $('shell').classList.toggle('is-fs', f === $('shell'));
  (f || document.body).appendChild($('toast'));
  (f || document.body).appendChild($('qDrawer'));
  setTimeout(function () { drawFlow(); }, 60);
}
document.addEventListener('fullscreenchange', onFS);
document.addEventListener('webkitfullscreenchange', onFS);
$('fsBtn').onclick = toggleFS;

/* ---------- kare yakalama ---------- */
function renderCount() {
  var n = S.frames.length + capturing;
  $('capCount').textContent = String(n);
  $('capCount').classList.toggle('pending', capturing > 0);
  if (!$('pop').hidden) renderPop();
}
function capture() {
  if (!L || !playerReady || view !== 'watch') return;
  var g = $('capGroup');
  g.classList.add('flash');
  setTimeout(function () { g.classList.remove('flash'); }, 160);
  var sh = $('shutter');
  sh.classList.remove('go'); void sh.offsetWidth; sh.classList.add('go');
  capturing++;
  renderCount();
  api('/api/lessons/' + L.id + '/capture', { time_sec: player.getCurrentTime() || 0 }).then(function (d) {
    S.frames = d.frames || S.frames;
    if (d.frame) selected.add(d.frame.filename);
  }).catch(function (e) { toast('Frame capture failed: ' + e.message); }).then(function () {
    capturing--;
    renderCount();
  });
}
$('capBtn').onclick = capture;
function closePop() { $('pop').hidden = true; $('capArrow').setAttribute('aria-expanded', 'false'); }
function renderPop() {
  var pop = $('pop');
  pop.textContent = '';
  if (!S.frames.length) {
    pop.innerHTML = '<span class="empty-pop">No frames yet. Press S to capture.</span>';
    return;
  }
  S.frames.forEach(function (f) {
    var d = document.createElement('div');
    d.className = 'fr';
    d.innerHTML = '<img alt="Captured frame ' + esc(f.time_label) + '" src="' + esc(f.url) + '"><span class="cap">' + esc(f.time_label) + '</span>';
    var x = document.createElement('button');
    x.className = 'del'; x.type = 'button'; x.setAttribute('aria-label', 'Delete frame'); x.textContent = '×';
    x.onclick = function (e) {
      e.stopPropagation();
      api('/api/lessons/' + L.id + '/frames/delete', { filename: f.filename }).then(function (r) {
        S.frames = r.frames || [];
        selected.delete(f.filename);
        renderCount();
      }).catch(function (er) { toast(er.message); });
    };
    d.appendChild(x);
    pop.appendChild(d);
  });
}
function togglePop(e) {
  e.stopPropagation();
  var open = $('pop').hidden;
  if (open) renderPop();
  $('pop').hidden = !open;
  $('capArrow').setAttribute('aria-expanded', String(open));
}
$('capCount').onclick = togglePop;
$('capArrow').onclick = togglePop;
$('pop').onclick = function (e) { e.stopPropagation(); };
document.addEventListener('click', function () { closePop(); closeMenu(); });

/* ---------- Soru parkı (Q) ve tartışma ---------- */
var qWasPlaying = false, activeQid = null, qBusy = false;
function questionsList() { return (S && S.questions) || []; }
function renderQCount() {
  var qsList = questionsList();
  var openCnt = qsList.filter(function (x) { return !x.resolved; }).length;
  $('qCount').textContent = String(qsList.length);
  $('qCount').title = qsList.length ? (qsList.length + ' questions (' + openCnt + ' open)') : 'No parked questions yet';
  $('rmQCount').hidden = !qsList.length;
  $('rmQCount').textContent = String(qsList.length);
  if (!$('qDrawer').hidden) renderQDrawer();
}
function openQQuick() {
  if (!L || view !== 'watch') return;
  closePop(); closeMenu();
  qWasPlaying = playerReady && pstate() === 1;
  if (qWasPlaying) { try { player.pauseVideo(); } catch (e) { /* yok */ } }
  var t = playerReady && player.getCurrentTime ? (player.getCurrentTime() || cur || 0) : cur || 0;
  $('qQuickTs').textContent = fmt(t);
  $('qQuickInput').value = '';
  $('qQuick').hidden = false;
  setTimeout(function () { $('qQuickInput').focus(); }, 30);
}
function closeQQuick(resume) {
  if ($('qQuick').hidden) return;
  $('qQuick').hidden = true;
  if (resume && qWasPlaying && playerReady && !pauseOpen && view === 'watch') {
    try { player.playVideo(); } catch (e) { /* yok */ }
  }
  qWasPlaying = false;
}
function parkQuestion(text, resumeAfter) {
  text = (text || '').trim();
  if (text.length < 2 || !L) return Promise.resolve();
  var rm = isRoomMode() ? activeRoomObj() : null;
  var t = isRoomMode() ? 0 : (playerReady && player.getCurrentTime ? (player.getCurrentTime() || cur || 0) : cur || 0);
  var payload = { text: text, time_sec: Math.floor(t) };
  if (rm) { payload.room_id = rm.id; payload.time_label = 'Room ' + rm.index; }
  var g = $('qGroup');
  if (g) { g.classList.add('flash'); setTimeout(function () { g.classList.remove('flash'); }, 180); }
  if (L.id === 'demo') {
    var localQ = { id: 'q-' + Date.now(), time_sec: Math.floor(t), time_label: payload.time_label || fmt(t), room_id: payload.room_id || null, text: text, messages: [], resolved: false };
    S.questions.push(localQ);
    renderQCount();
    toast('Question parked (' + localQ.time_label + ')');
    if (resumeAfter) closeQQuick(true);
    return Promise.resolve(localQ);
  }
  return api('/api/lessons/' + L.id + '/questions', payload).then(function (d) {
    S.questions = d.questions || S.questions;
    renderQCount();
    toast('Question parked (' + ((d.question && d.question.time_label) || payload.time_label || fmt(t)) + ')');
    if (resumeAfter) closeQQuick(true);
    return d.question;
  }).catch(function (e) { toast(e.message); });
}
$('qBtn').onclick = function (e) { e.stopPropagation(); if ($('qQuick').hidden) openQQuick(); else closeQQuick(true); };
$('qQuick').onclick = function (e) { e.stopPropagation(); };
$('qQuickForm').onsubmit = function (e) {
  e.preventDefault();
  var v = $('qQuickInput').value.trim();
  if (v.length < 2) return;
  $('qQuickSave').disabled = true;
  parkQuestion(v, true).then(function () { $('qQuickSave').disabled = false; });
};
$('qQuickInput').onkeydown = function (e) {
  if (e.key === 'Escape') { e.preventDefault(); closeQQuick(true); }
};

function openQDrawer(qid, triggerEl) {
  if (!L) return;
  closeQQuick(false); closePop(); closeMenu();
  if (playerReady && pstate() === 1) { try { player.pauseVideo(); } catch (e) { /* yok */ } }
  qTriggerEl = triggerEl || document.activeElement;
  activeQid = qid || null;
  if ($('qdBackdrop')) openSurface($('qdBackdrop'));
  openSurface($('qDrawer'));
  $('qArrow').setAttribute('aria-expanded', 'true');
  renderQDrawer();
}
function closeQDrawer() {
  if ($('qDrawer').hidden) return;
  if ($('qdBackdrop')) closeSurface($('qdBackdrop'), 220);
  closeSurface($('qDrawer'), 240);
  $('qArrow').setAttribute('aria-expanded', 'false');
  var back = qTriggerEl;
  qTriggerEl = null;
  if (back && typeof back.focus === 'function') {
    requestAnimationFrame(function () { try { back.focus(); } catch (e) { /* yok */ } });
  }
}
function renderQDrawer() {
  var list = questionsList();
  var q = activeQid ? list.filter(function (x) { return x.id === activeQid; })[0] : null;
  if (!q) activeQid = null;
  $('qdBack').hidden = !q;
  $('qdTitle').textContent = q ? 'Discussion' : ('Question park (' + list.length + ')');
  $('qdListWrap').hidden = !!q;
  $('qdThread').hidden = !q;

  if (!q) {
    var box = $('qdList');
    box.textContent = '';
    if (!list.length) {
      box.innerHTML = '<div class="qd-empty"><p>Press <b>Q</b> while studying to park questions without breaking flow. Discuss them here anytime.</p></div>';
      return;
    }
    list.slice().reverse().forEach(function (item) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'qd-item' + (item.resolved ? ' resolved' : '');
      var cnt = (item.messages || []).length;
      var tag = item.resolved ? '✓ Resolved' : cnt ? (Math.ceil(cnt / 2) + ' turns · Discuss') : 'Discuss <span class="arr" aria-hidden="true">→</span>';
      b.innerHTML = '<div class="qd-itop"><span>' + esc(item.time_label || fmt(item.time_sec)) + '</span><span class="tag">' + tag + '</span></div><div class="qd-itxt">' + esc(item.text) + '</div>';
      b.onclick = function () { activeQid = item.id; renderQDrawer(); };
      box.appendChild(b);
    });
    return;
  }

  $('qdThreadTs').textContent = (q.time_label || fmt(q.time_sec)) + ' · parked question';
  $('qdThreadQ').textContent = q.text;
  $('qdResolve').textContent = q.resolved ? '✓ Resolved' : 'Mark resolved';
  var msgsEl = $('qdMsgs');
  msgsEl.textContent = '';
  var msgs = q.messages || [];
  if (!msgs.length) {
    var intro = document.createElement('p');
    intro.className = 'quiet';
    intro.textContent = 'Not discussed yet. Start a thread below or add your own guess first.';
    msgsEl.appendChild(intro);
    var stBtn = document.createElement('button');
    stBtn.type = 'button';
    stBtn.className = 'pill sm qd-start';
    stBtn.textContent = 'Start discussion';
    stBtn.disabled = qBusy;
    stBtn.onclick = function () { sendQDiscuss(q.id, ''); };
    msgsEl.appendChild(stBtn);
  } else {
    msgs.forEach(function (m) {
      var div = document.createElement('div');
      div.className = 'qd-m rich ' + (m.role === 'user' ? 'user' : 'assistant');
      setRich(div, m.md || '');
      msgsEl.appendChild(div);
    });
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }
}
function sendQDiscuss(qid, message) {
  if (!L || qBusy) return;
  qBusy = true;
  $('qdSend').disabled = true;
  $('qdReplyTxt').disabled = true;
  if ($('qdHint')) $('qdHint').hidden = true;
  $('qdStatus').hidden = false;
  $('qdStatus').className = 'note busy';
  $('qdStatus').textContent = 'Thinking through an intuitive explanation...';
  api('/api/lessons/' + L.id + '/questions/' + encodeURIComponent(qid) + '/discuss', { message: message }).then(function (d) {
    S.questions = d.questions || S.questions;
    $('qdReplyTxt').value = '';
    $('qdStatus').className = 'note'; $('qdStatus').textContent = ''; $('qdStatus').hidden = true;
    if ($('qdHint')) $('qdHint').hidden = false;
    renderQCount();
    renderQDrawer();
  }).catch(function (e) {
    $('qdStatus').hidden = false;
    $('qdStatus').className = 'note'; $('qdStatus').textContent = e.message;
  }).then(function () {
    qBusy = false;
    $('qdSend').disabled = false;
    $('qdReplyTxt').disabled = false;
  });
}
$('qCount').onclick = function (e) { e.stopPropagation(); openQDrawer(null, this); };
$('qArrow').onclick = function (e) { e.stopPropagation(); openQDrawer(null, this); };
$('qdClose').onclick = closeQDrawer;
if ($('qdBackdrop')) $('qdBackdrop').onclick = closeQDrawer;
$('qdBack').onclick = function () { activeQid = null; renderQDrawer(); };
$('qdAddForm').onsubmit = function (e) {
  e.preventDefault();
  var v = $('qdAddInput').value.trim();
  if (v.length < 2) return;
  $('qdAddInput').value = '';
  parkQuestion(v, false);
};
$('qdReplyForm').onsubmit = function (e) {
  e.preventDefault();
  if (!activeQid) return;
  var txt = $('qdReplyTxt').value.trim();
  var q = questionsList().filter(function (x) { return x.id === activeQid; })[0];
  if (!txt && q && (q.messages || []).length > 0) return;
  sendQDiscuss(activeQid, txt);
};
$('qdReplyTxt').onkeydown = function (e) {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('qdReplyForm').requestSubmit(); }
};
$('qdResolve').onclick = function () {
  if (!activeQid || !L) return;
  api('/api/lessons/' + L.id + '/questions/' + encodeURIComponent(activeQid) + '/resolve', {}).then(function (d) {
    S.questions = d.questions || S.questions;
    renderQCount();
    renderQDrawer();
  }).catch(function (e) { toast(e.message); });
};
$('qdDel').onclick = function () {
  if (!activeQid || !L) return;
  api('/api/lessons/' + L.id + '/questions/' + encodeURIComponent(activeQid) + '/delete', {}).then(function (d) {
    S.questions = d.questions || S.questions;
    activeQid = null;
    renderQCount();
    renderQDrawer();
    toast('Question deleted');
  }).catch(function (e) { toast(e.message); });
};

/* ---------- Roguelike Oda Modu ---------- */
function syncRoomMenuCount() {
  if (!L || !isRoomMode()) return;
  var clearedCnt = roomsList().filter(function (r) { return r.cleared || roomProgress(r.id).cleared; }).length;
  libraryItems().forEach(function (item) {
    if (item.id === L.id) {
      item.rooms_cleared = clearedCnt;
      item.boss_defeated = !!S.boss_defeated;
    }
  });
  renderMenu();
}

function goToRoom(room) {
  if (roomBusy) { toast('Please wait for the result.'); return; }
  if (room.locked) {
    toast('Clear Room ' + (room.index - 1) + ' first.');
    return;
  }
  $('rmOutline').open = false;
  if (activeRoomId !== room.id) {
    activeRoomId = room.id;
    selectedBurnedId = null;
    if (!PREVIEW) {
      qs.set('room', room.id);
      history.replaceState(null, '', '?' + qs);
    }
    renderRooms();
  }
  jumpToReading();
}

function jumpToReading() {
  var closed = $('rmRead').hidden;
  var target = closed ? $('rmGate') : $('rmTitle');
  $('vRooms').scrollTop = 0;
  target.focus({ preventScroll: true });
  updateReadProgress();
}

function jumpToGate(instant) {
  var gate = $('rmGate');
  var answer = gate.querySelector('textarea');
  if (answer) { answer.focus(); return; }
  gate.focus({ preventScroll: true });
  gate.scrollIntoView({ block: 'start', behavior: instant || reducedMotion() ? 'instant' : 'smooth' });
}

$('rmReadAgain').onclick = jumpToReading;
function closeRoomOutline(event) {
  if (!$('rmOutline').contains(event.target)) $('rmOutline').open = false;
  if (!$('bOutline').contains(event.target)) $('bOutline').open = false;
}
document.addEventListener('pointerdown', closeRoomOutline);
document.addEventListener('focusin', closeRoomOutline);

function renderRoomPath(room) {
  var list = roomsList();
  var steps = $('rmSteps'), outline = $('rmRoomList');
  steps.replaceChildren();
  outline.replaceChildren();
  $('rmPosition').textContent = 'Room ' + room.index + ' of ' + list.length;
  $('rmLessonTitle').textContent = L.title;
  list.forEach(function (r) {
    var cleared = r.cleared || roomProgress(r.id).cleared;
    var status = cleared ? 'Cleared' : r.locked ? 'Locked' : 'In progress';
    var label = 'Room ' + r.index + ' · ' + r.title + ' · ' + status;
    var step = document.createElement('button');
    step.type = 'button';
    step.className = 'rm-step';
    step.setAttribute('aria-label', label);
    step.title = label;
    if (cleared) step.classList.add('cleared');
    if (r.id === room.id) step.setAttribute('aria-current', 'step');
    if (r.locked) step.setAttribute('aria-disabled', 'true');
    var row = step.cloneNode();
    row.className = 'rm-room-link';
    row.innerHTML = '<span class="st-num">' + String(r.index).padStart(2, '0') + '</span>' +
      '<span>' + esc(r.title) + '</span><span class="st-ico" aria-hidden="true">' +
      (cleared ? ICONS.check : r.locked ? ICONS.lock : ICONS.dot) + '</span>';
    row.onclick = step.onclick = function () { goToRoom(r); };
    var li = document.createElement('li');
    li.appendChild(row);
    outline.appendChild(li);
    steps.appendChild(step);
  });

  var boss = $('rmBossBtn'), unlocked = bossUnlocked();
  var help = S.boss_defeated ? 'Boss defeated. Open your notes.' :
    unlocked ? 'Enter the Boss, the final challenge for this lesson.' : 'Clear every room to unlock the Boss, your final challenge.';
  $('rmBossHint').textContent = help;
  boss.title = help;
  boss.setAttribute('aria-label', help);
  boss.setAttribute('aria-disabled', String(!unlocked));
  boss.classList.toggle('open', unlocked && !S.boss_defeated);
  boss.classList.toggle('done', !!S.boss_defeated);
  $('rmBossIcon').innerHTML = S.boss_defeated ? ICONS.check : unlocked ? ICONS.unlock : ICONS.lock;
  $('rmBossLbl').textContent = S.boss_defeated ? 'Notes' : 'Boss';
}

function renderReading(room, closed) {
  var reader = $('rmRead'), prose = $('rmProse');
  reader.hidden = closed;
  $('rmVis').inert = closed;
  $('readProg').hidden = closed;
  courseUI.evidence(closed ? [] : room.source_evidence, L.source_ref);
  if (closed) {
    hideSelPark();
    prose.replaceChildren();
    visuals.clear();
    return;
  }

  $('rmTitle').textContent = room.title || '';
  $('rmSub').textContent = room.subtitle || '';
  $('rmSub').hidden = !room.subtitle;
  $('rmRef').textContent = L.source_ref || '';
  $('rmRef').hidden = !L.source_ref || !$('rmSources').hidden;
  setRich(prose, room.lesson_md || '');
  // A generated lesson can repeat its title as the first Markdown heading.
  var first = prose.firstElementChild;
  if (first && /^H[1-4]$/.test(first.tagName) &&
      first.textContent.trim() === $('rmTitle').textContent.trim()) first.remove();

  visuals.show(room, L.auto_labs !== false);
  syncRoomManimButton();
}

function renderRooms(evaluatedRoomId) {
  if (!isRoomMode()) return;
  var room = activeRoomObj();
  if (!room || room.locked) {
    room = firstUnclearedRoom();
    activeRoomId = room ? room.id : null;
  }
  if (!room) return;

  var rp = roomProgress(room.id);
  var closed = !!(rp.active_question && !room.cleared && !rp.cleared);
  var changed = lastRenderedRoomId !== room.id;
  if (!PREVIEW && changed && lastRenderedRoomId) {
    libraryUI.remember(lastLessonKey(), L, L.course_chapter?.course_id, room);
  }
  var enteringGate = closed && !$('rmRead').hidden;
  lastRenderedRoomId = room.id;
  renderRoomPath(room);
  renderReading(room, closed);
  var contentLang = /[ğışĞİŞ]/.test((room.title || '') + (room.lesson_md || '')) ? 'tr' : 'en';
  ['rmProse', 'rmTitle', 'rmRef', 'rmVisTitle', 'schGrid', 'rmStageFlow', 'rmSliderLab'].forEach(function (id) { if ($(id)) $(id).lang = contentLang; });
  renderRoomGate(room, rp, L.pass_threshold || 8);
  syncRoomMenuCount();
  if (changed || enteringGate) $('vRooms').scrollTop = 0;
  if (evaluatedRoomId === room.id) jumpToGate(true);
  updateReadProgress();
}

if ($('rmManimBtn')) $('rmManimBtn').onclick = function () {
  var room = activeRoomObj();
  if (!L || !room || this.disabled) return;
  var btn = this;
  var orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Rendering Manim…';
  api('/api/lessons/' + encodeURIComponent(L.id) + '/rooms/' + encodeURIComponent(room.id) + '/manim', {}).then(function (d) {
    if (d && d.lesson) {
      L = d.lesson;
      renderRooms();
      toast('Manim animation rendered');
    }
  }, function (err) {
    toast(err && err.message ? err.message : 'Manim render failed');
  }).finally(function () {
    btn.disabled = false;
    btn.textContent = orig;
    syncRoomManimButton();
  });
};

$('rmBossBtn').onclick = function () {
  if (!bossUnlocked()) {
    toast('Clear all rooms to unlock Boss.');
    return;
  }
  if (S.boss_defeated && vaultUnlocked() && PREVIEW !== 'boss') { setView('vault'); return; }
  setView('boss');
};
$('rmQBtn').onclick = function (e) { e.stopPropagation(); openQDrawer(null, this); };

// Gate and Boss share the same answer field, shortcut and retry behaviour.
function challengeForm(options) {
  var form = document.createElement('form');
  form.className = 'challenge-form';
  form.autocomplete = 'off';
  form.innerHTML =
    '<textarea rows="5" aria-label="' + esc(options.label) + '"></textarea>' +
    '<div class="challenge-actions"><span class="answer-help"></span>' +
    '<button type="submit" class="pill"></button></div>' +
    '<p class="note" role="status"></p>';
  var input = form.querySelector('textarea'), button = form.querySelector('button');
  var help = form.querySelector('.answer-help'), note = form.querySelector('.note');
  input.placeholder = options.placeholder || 'Explain your reasoning in your own words…';
  input.value = options.draft || '';
  attachMathPreview(input);

  function update() {
    var length = Array.from(input.value.trim()).length;
    var short = length < options.minimum;
    button.disabled = short || input.disabled;
    button.textContent = options.action();
    if (options.boss) button.title = 'Submit your answer for this phase';
    help.textContent = length && short ? 'Write at least ' + options.minimum + ' characters.' :
      options.boss ? 'Strike to submit your answer.' : 'Answer from memory.';
    if (!short && window.matchMedia('(pointer: fine) and (min-width: 641px)').matches) {
      help.textContent = 'Submit with Ctrl or ⌘ + Enter';
    }
  }
  update();
  input.oninput = function () {
    options.save(input.value);
    update();
  };
  input.onkeydown = function (e) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
      e.preventDefault();
      if (!button.disabled) form.requestSubmit();
    }
  };
  form.onsubmit = function (event) {
    event.preventDefault();
    if (input.disabled || button.disabled || roomBusy) return;
    if (!cfgState.configured) { openConfigModal(button); return; }
    var lesson = L;
    input.disabled = button.disabled = true;
    if (options.boss) $('returnBtn').disabled = true;
    else roomBusy = true;
    note.className = 'note busy';
    note.textContent = 'Checking your answer…';
    api('/api/lessons/' + lesson.id + options.endpoint, { answer: input.value.trim() }).then(function (d) {
      if (L !== lesson || !form.isConnected) return;
      if (d.lesson) L = d.lesson;
      S = L.state = normalizeState(d.state || L.state);
      note.textContent = '';
      options.complete(d.evaluation || d);
    }).catch(function (err) {
      note.textContent = err.message;
    }).finally(function () {
      if (options.boss) $('returnBtn').disabled = false;
      else roomBusy = false;
      note.className = 'note';
      input.disabled = false;
      update();
    });
  };
  return form;
}

function reviewAnswer(attempt, score) {
  var review = document.createElement('details');
  review.className = 'challenge-fold';
  review.innerHTML = '<summary>' + (score ? 'Review answer and score' : 'Review answer') + '</summary>';
  if (score) review.insertAdjacentHTML('beforeend', score);
  if (attempt.prompt_md || attempt.answer) {
    var quote = document.createElement('div');
    quote.className = 'rich challenge-quote';
    setRich(quote, (attempt.prompt_md || '') + (attempt.answer ? '\n\n**Your answer**\n\n' + attempt.answer : ''));
    review.appendChild(quote);
  }
  return review;
}

function gateBreakdown(record, rigor, threshold) {
  var bd = record.breakdown || {};
  var axes = [['Intuition', bd.intuition, 4], [rigor, bd.math, 4], ['Clarity', bd.clarity, 2]];
  return '<dl class="rm-axes">' + axes.filter(function (axis) { return axis[1] != null; }).map(function (axis) {
    return '<div><dt>' + esc(axis[0]) + '</dt><dd>' + esc(axis[1]) + ' / ' + axis[2] + '</dd></div>';
  }).join('') + '</dl><p class="pass-rule">' + gateRule(rigor, threshold) + '</p>';
}

function gateRule(rigor, threshold) {
  return 'Score at least ' + esc(threshold) + '/10, with at least 3/4 in both Intuition and ' + esc(rigor) + '.';
}

// The total can reach the threshold while one 4-point axis is still under 3; say so, or an 8/10 burn looks like a bug.
function axisShortfall(ev, thr, room) {
  var bd = (ev && ev.breakdown) || {};
  if (!ev || Number(ev.score) < thr) return '';
  var low = [];
  if (Number(bd.intuition) < 3) low.push('Intuition');
  if (Number(bd.math) < 3) low.push((room && room.rigor_label) || 'Rigor');
  return low.length ? low.join(' and ') + ' needs at least 3/4 to clear.' : '';
}
function syncGateAction() {
  var button = $('rmGateStart');
  if (!button || roomBusy) return;
  button.innerHTML = (cfgState.configured ? 'Challenge Gate' : 'Connect model') + ' <span class="arr" aria-hidden="true">→</span>';
  $('rmGateNote').textContent = cfgState.configured ? '' : 'Connect a model to grade your answer.';
}
function renderRoomGate(room, rp, thr) {
  var body = $('rmGBody'), gate = $('rmGate'), title = $('rmGateTitle'), stat = $('rmGStat');
  var burned = rp.burned || [], cleared = !!(room.cleared || rp.cleared);
  var active = !cleared && rp.active_question;
  var ready = !cleared && !active && !burned.length;
  var rigor = room.rigor_label || L.rigor_label || 'Technical';
  body.replaceChildren();
  gate.classList.toggle('ready', ready);
  gate.classList.toggle('live-trial', !!active);
  gate.classList.toggle('cleared', cleared);
  stat.hidden = ready;
  $('rmReadAgain').hidden = ready || !!active;
  if (ready) {
    title.textContent = 'Ready to test yourself?';
    renderGateStart(body, room, gateRule(rigor, thr));
    return;
  }
  if (active) {
    title.textContent = 'Gate · ' + room.title;
    stat.textContent = 'Closed book · Attempt ' + (active.attempt_num || burned.length + 1);
    var question = document.createElement('div');
    question.className = 'challenge-question rich';
    setRich(question, active.prompt_md || '');
    body.append(question, challengeForm({
      label: 'Gate answer', minimum: 10, placeholder: active.placeholder,
      action: function () { return 'Submit answer'; },
      draft: gateDrafts.get(room.id),
      save: function (text) { gateDrafts.set(room.id, text); },
      endpoint: '/rooms/' + encodeURIComponent(room.id) + '/submit',
      complete: function () {
        gateDrafts.delete(room.id);
        selectedBurnedId = null;
        renderRooms(room.id);
      }
    }));
    var rule = document.createElement('details');
    rule.className = 'challenge-fold';
    rule.innerHTML = '<summary>How to pass</summary><p class="pass-rule">' + gateRule(rigor, thr) + '</p>';
    body.appendChild(rule);
    gate.focus({ preventScroll: true });
    return;
  }

  var attempt = cleared ? rp.cleared_attempt || {} :
    burned.find(function (item) { return item.id === selectedBurnedId; }) || burned[burned.length - 1];
  var threshold = attempt.pass_threshold || thr;
  title.textContent = cleared ? 'Gate cleared' : 'Question burned';
  stat.hidden = attempt.score == null;
  stat.textContent = (attempt.score ?? '') + ' / 10';
  if (!cleared) {
    selectedBurnedId = attempt.id;
    if (burned.length > 1) {
      var picker = document.createElement('select');
      picker.className = 'attempt-picker';
      picker.setAttribute('aria-label', 'Review a burned question');
      burned.forEach(function (item, i) {
        var option = new Option('Attempt ' + (item.attempt_num || i + 1) + ' of ' + burned.length, item.id);
        option.selected = item === attempt;
        picker.appendChild(option);
      });
      picker.onchange = function () {
        selectedBurnedId = picker.value;
        renderRoomGate(room, roomProgress(room.id), thr);
        body.querySelector('select').focus({ preventScroll: true });
      };
      body.appendChild(picker);
    }
    var reason = axisShortfall(attempt, threshold, {rigor_label: rigor});
    if (reason || attempt.score < threshold) {
      var why = document.createElement('p');
      why.className = 'gate-reason';
      why.textContent = reason || 'You need ' + threshold + '/10 to clear this Gate.';
      body.appendChild(why);
    }
  }
  var feedback = document.createElement('div');
  feedback.className = 'rich challenge-feedback';
  setRich(feedback, attempt.feedback_md || (cleared ? 'You cleared this room.' : 'Review your answer before you Reroll.'));
  body.appendChild(feedback);
  var extras = document.createElement('div');
  extras.className = 'challenge-extras';
  if (attempt.prompt_md || attempt.answer || attempt.breakdown) {
    extras.appendChild(reviewAnswer(attempt, gateBreakdown(attempt, rigor, threshold)));
  }
  if (cleared && burned.length) {
    var history = document.createElement('details');
    history.className = 'challenge-fold';
    history.innerHTML = '<summary>Burned questions (' + burned.length + ')</summary>';
    burned.forEach(function (item, i) {
      var row = document.createElement('div');
      row.className = 'rich challenge-quote';
      setRich(row, '**Attempt ' + (item.attempt_num || i + 1) + ' · ' + item.score + '/10**\n\n' +
        (item.prompt_md || '') + '\n\n' + (item.gap_summary || item.feedback_md || item.angle || ''));
      history.appendChild(row);
    });
    extras.appendChild(history);
  }
  if (!cleared) extras.appendChild(gateDiscussion(room, attempt));
  if (extras.childElementCount) body.appendChild(extras);

  var actions = document.createElement('div');
  actions.className = 'challenge-next';
  var hint = document.createElement('span'), go = document.createElement('button');
  go.type = 'button';
  go.className = 'pill';
  actions.append(hint, go);
  body.appendChild(actions);
  if (cleared) {
    var list = roomsList();
    var index = list.findIndex(function (item) { return item.id === room.id; });
    var next = list[index + 1];
    hint.textContent = next ? next.title : S.boss_defeated ? 'Boss defeated' : 'Boss unlocked · Your final challenge';
    go.textContent = next ? 'Next room' : S.boss_defeated ? 'Open notes' : 'Enter Boss';
    go.onclick = function () {
      if (next) goToRoom(next);
      else setView(S.boss_defeated ? 'vault' : 'boss');
    };
  } else {
    hint.textContent = 'Try a new question on the same concept.';
    go.textContent = 'Reroll';
    var note = document.createElement('p');
    note.className = 'note';
    note.setAttribute('role', 'status');
    actions.appendChild(note);
    go.onclick = function () {
      if (roomBusy) return;
      if (!cfgState.configured) { openConfigModal(go); return; }
      roomBusy = go.disabled = true;
      if (picker) picker.disabled = true;
      note.className = 'note busy';
      note.textContent = 'Generating a new question…';
      api('/api/lessons/' + L.id + '/rooms/' + encodeURIComponent(room.id) + '/reroll', {}).then(function (d) {
        if (d.state) S = L.state = normalizeState(d.state);
        roomBusy = false;
        renderRooms();
      }).catch(function (err) {
        roomBusy = go.disabled = false;
        if (picker) picker.disabled = false;
        note.className = 'note';
        note.textContent = err.message;
      });
    };
  }
  go.insertAdjacentHTML('beforeend', ' <span class="arr" aria-hidden="true">→</span>');
}

function gateDiscussion(room, attempt) {
  var panel = document.createElement('details');
  panel.className = 'challenge-fold';
  panel.innerHTML = '<summary>Discuss this mistake</summary>' +
    '<div class="rm-debrief-msgs" role="log" aria-label="Discussion"></div>' +
    '<form class="rm-debrief-form" autocomplete="off">' +
    '<input type="text" placeholder="What did I miss?" aria-label="Discuss mistake">' +
    '<button class="ghost sm" type="submit">Discuss</button></form><p class="note" role="status"></p>';
  var thread = panel.querySelector('[role=log]'), form = panel.querySelector('form');
  var input = form.querySelector('input'), send = form.querySelector('button'), note = panel.querySelector('.note');
  function messages() {
    thread.replaceChildren();
    (attempt.discussion || []).forEach(function (message) {
      var line = document.createElement('div');
      line.className = 'rm-dm rich ' + (message.role === 'user' ? 'user' : 'assistant');
      setRich(line, message.md || '');
      thread.appendChild(line);
    });
    thread.scrollTop = thread.scrollHeight;
  }
  panel.ontoggle = function () { if (panel.open) messages(); };
  form.onsubmit = function (event) {
    event.preventDefault();
    if (roomBusy) return;
    if (!cfgState.configured) { openConfigModal(send); return; }
    var text = input.value.trim();
    if (text.length < 2 && attempt.discussion?.length) { input.focus(); return; }
    var picker = $('rmGBody').querySelector('.attempt-picker');
    if (picker) picker.disabled = true;
    roomBusy = input.disabled = send.disabled = true;
    note.className = 'note busy';
    note.textContent = 'Preparing an explanation…';
    api('/api/lessons/' + L.id + '/rooms/' + encodeURIComponent(room.id) + '/discuss',
      { burned_id: attempt.id, message: text }).then(function (d) {
      if (d.state) S = L.state = normalizeState(d.state);
      attempt = d.burned || attempt;
      input.value = note.textContent = '';
      messages();
    }).catch(function (err) {
      note.textContent = err.message;
    }).finally(function () {
      note.className = 'note';
      roomBusy = input.disabled = send.disabled = false;
      if (picker) picker.disabled = false;
    });
  };
  return panel;
}

function renderGateStart(body, room, rule) {
  var intro = document.createElement('div');
  intro.className = 'rm-intro';
  intro.innerHTML = '<span>Answer one question from memory. The text stays hidden until you submit.</span>' +
    '<details><summary>How to pass</summary><p>' + rule + ' If you miss, Reroll gives you a new question.</p></details>';
  body.appendChild(intro);
  var startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.id = 'rmGateStart';
  startBtn.className = 'pill';
  var sNote = document.createElement('p');
  sNote.id = 'rmGateNote';
  sNote.className = 'note';
  sNote.setAttribute('role', 'status');
  startBtn.onclick = function () {
    if (roomBusy) return;
    if (!cfgState.configured) { openConfigModal(startBtn); return; }
    roomBusy = true;
    startBtn.disabled = true;
    sNote.className = 'note busy';
    sNote.textContent = 'Opening gate...';
    api('/api/lessons/' + L.id + '/rooms/' + encodeURIComponent(room.id) + '/start', {}).then(function (d) {
      if (d.state) S = L.state = normalizeState(d.state);
      roomBusy = false;
      renderRooms();
    }).catch(function (err) {
      roomBusy = false;
      startBtn.disabled = false;
      sNote.className = 'note'; sNote.textContent = err.message;
    });
  };
  body.appendChild(startBtn);
  body.appendChild(sNote);
  syncGateAction();
}

/* ---------- Auto-Pause: Tahmin Kilidi ---------- */
function openPreviewPause() {
  var s = nextStop() || stops()[0];
  if (s) openPause(s);
}
function openPause(stop) {
  if (pauseOpen) return;
  pauseOpen = true;
  pauseStop = stop;
  setPlayIcon(false);
  $('shell').classList.add('paused');
  $('pausePanel').hidden = false;
  var stopIdx = stops().findIndex(function (x) { return x.id === stop.id; });
  var stopNum = stopIdx >= 0 ? ('STOP /0' + (stopIdx + 1) + ' · ') : '';
  $('ppStamp').textContent = stopNum + (stop.time_label || fmt(stop.time_sec)) + ' — PREDICTION LOCK';
  setRich($('ppQ'), stop.prompt_md);
  $('ppText').value = '';
  $('ppText').disabled = false;
  $('ppConf').value = 50; $('ppConfV').textContent = '50';
  $('ppLock').disabled = true;
  $('ppNote').textContent = ''; $('ppNote').className = 'note';
  $('ppDrawer').hidden = true; $('ppP0').setAttribute('aria-expanded', 'false');
  var done = passedMap()[stop.id];
  if (done) showResult(done); else { $('ppForm').hidden = false; $('ppResult').hidden = true; }
  $('ppP0').hidden = !(stop.perde0_md || stop.perde0_interactive);
  if (!done) setTimeout(function () { try { $('ppText').focus({ preventScroll: true }); } catch (e) { /* yok */ } }, 150);
}
function showResult(r) {
  $('ppForm').hidden = true;
  $('ppResult').hidden = false;
  setRich($('ppFb'), r.feedback_md || '');
  var w = r.watch_for_md || '';
  $('ppWatchBox').hidden = !w;
  if (w) setRich($('ppWatch'), w);
}
function closePause() {
  pauseOpen = false;
  $('pausePanel').hidden = true;
  $('shell').classList.remove('paused');
  pauseStop = null;
  if (playerReady && view === 'watch') { try { player.playVideo(); } catch (e) { /* yok */ } }
}
$('ppGo').onclick = closePause;
$('ppConf').oninput = function () { $('ppConfV').textContent = this.value; };
$('ppText').oninput = function () { $('ppLock').disabled = this.value.trim().length < 10; };
$('ppText').onkeydown = function (e) {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('ppForm').requestSubmit(); }
};
$('ppForm').onsubmit = function (e) {
  e.preventDefault();
  var pred = $('ppText').value.trim();
  if (pred.length < 10 || !pauseStop) return;
  var stop = pauseStop, note = $('ppNote');
  $('ppText').disabled = true; $('ppLock').disabled = true;
  note.className = 'note busy'; note.textContent = 'Reading your prediction...';
  api('/api/lessons/' + L.id + '/stops/' + encodeURIComponent(stop.id) + '/submit', { prediction: pred, confidence: parseInt($('ppConf').value, 10) }).then(function (d) {
    if (d.state) { S = L.state = d.state; S.passed_stops = S.passed_stops || {}; S.frames = S.frames || []; S.notebook_pages = S.notebook_pages || []; S.questions = S.questions || []; }
    note.className = 'note'; note.textContent = '';
    showResult(d.result || passedMap()[stop.id] || {});
    updateTimeline(cur);
  }).catch(function (err) {
    note.className = 'note'; note.textContent = err.message;
    $('ppText').disabled = false; $('ppLock').disabled = $('ppText').value.trim().length < 10;
  });
};

/* Perde 0 */
var flowT = 0;
$('ppP0').onclick = function () {
  var open = $('ppDrawer').hidden;
  $('ppDrawer').hidden = !open;
  this.setAttribute('aria-expanded', String(open));
  if (!open || !pauseStop) return;
  $('ppP0Title').textContent = pauseStop.perde0_title || 'First intuition';
  setRich($('ppP0Md'), pauseStop.perde0_md || '');
  $('ppFlow').hidden = !pauseStop.perde0_interactive;
  if (pauseStop.perde0_interactive) { $('ppT').value = 0; flowT = 0; setTimeout(drawFlow, 30); }
};
$('ppT').oninput = function () { flowT = this.value / 100; drawFlow(); };
function bez(t) {
  var u = 1 - t;
  return [u * u * u * 40 + 3 * u * u * t * 110 + 3 * u * t * t * 190 + t * t * t * 300,
          u * u * u * 140 + 3 * u * u * t * 170 + 3 * u * t * t * 30 + t * t * t * 62];
}
function drawFlow() {
  var c = $('ppCanvas');
  if ($('ppFlow').hidden || $('ppDrawer').hidden) return;
  var r = c.getBoundingClientRect();
  if (!r.width) return;
  var dpr = window.devicePixelRatio || 1;
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  var x = c.getContext('2d');
  x.setTransform(c.width / 360, 0, 0, c.height / 180, 0, 0);
  x.clearRect(0, 0, 360, 180);
  x.strokeStyle = 'rgba(234,231,224,.16)'; x.fillStyle = 'rgba(234,231,224,.22)'; x.lineWidth = 1;
  for (var gx = 30; gx < 350; gx += 44) for (var gy = 24; gy < 170; gy += 36) {
    var best = 0, dist = 1e9;
    for (var j = 0; j <= 40; j++) { var q = bez(j / 40), m = Math.hypot(q[0] - gx, q[1] - gy); if (m < dist) { dist = m; best = j / 40; } }
    var a = bez(Math.max(0, best - .02)), b = bez(Math.min(1, best + .02)), n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    var dx = (b[0] - a[0]) / n * 8, dy = (b[1] - a[1]) / n * 8;
    x.beginPath(); x.moveTo(gx - dx, gy - dy); x.lineTo(gx + dx, gy + dy); x.stroke();
    x.beginPath(); x.arc(gx + dx, gy + dy, 1.3, 0, 7); x.fill();
  }
  x.setLineDash([3, 4]); x.strokeStyle = 'rgba(234,231,224,.45)'; x.beginPath();
  for (var k = 0; k <= 40; k++) { var p = bez(k / 40); if (k) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }
  x.stroke(); x.setLineDash([]);
  x.strokeStyle = '#47B881'; x.beginPath(); x.arc(300, 62, 7, 0, 7); x.stroke();
  var pt = bez(flowT);
  x.fillStyle = '#DCA03C'; x.beginPath(); x.arc(pt[0], pt[1], 6, 0, 7); x.fill();
  $('ppTLab').textContent = 't = ' + flowT.toFixed(2) + (flowT < .05 ? ' · noise' : flowT > .95 ? ' · data' : ' · flowing');
}

/* ---------- Boss ---------- */
function bossPhaseLabel(phase, index) {
  function clean(label) {
    return String(label || '').replace(/^\s*(?:Faz|Phase)\s*\d+\s*[·:\-–—]?\s*/i, '').trim();
  }
  var task = clean(phase.title), bloom = clean(phase.bloom_label);
  var name = task || bloom || 'Phase ' + (index + 1);
  return { name: name, full: bloom && name.toLowerCase() !== bloom.toLowerCase() ? bloom + ' · ' + name : name };
}

function bossProgress(count, state, showingResult) {
  var index = Math.max(0, Math.min(parseInt(state.boss_phase_idx, 10) || 0, count));
  var defeated = !!state.boss_defeated || (count > 0 && index === count);
  var position = !count ? '' : defeated ? 'All phases cleared' :
    showingResult ? index + ' of ' + count + ' cleared' : 'Phase ' + (index + 1) + ' of ' + count;
  return { index: index, defeated: defeated, position: position, active: !showingResult && !defeated };
}

function renderBossPath(phases, progress) {
  $('bOutline').open = false;
  $('bTitle').textContent = L.boss?.title || L.title;
  $('bPosition').textContent = progress.position;
  var bars = $('bBars'), list = $('bPhases');
  bars.replaceChildren();
  list.replaceChildren();
  phases.forEach(function (phase, i) {
    var done = progress.defeated || i < progress.index;
    var current = progress.active && i === progress.index;
    var bar = document.createElement('i');
    bar.className = done ? 'done' : current ? 'current' : '';
    bars.appendChild(bar);
    var row = document.createElement('li');
    if (current) row.setAttribute('aria-current', 'step');
    row.innerHTML = '<span>' + esc(bossPhaseLabel(phase, i).full) + '</span><span>' +
      (done ? 'Cleared' : current ? 'In progress' : i === progress.index ? 'Up next' : 'Locked') + '</span>';
    list.appendChild(row);
  });
}

function renderBoss(result) {
  var phases = L.boss?.phases || [];
  var progress = bossProgress(phases.length, S, !!result);
  var idx = progress.index, defeated = progress.defeated;
  var heading = $('bPhase'), arena = $('bArena');
  renderBossPath(phases, progress);
  $('vBoss').scrollTop = 0;
  arena.replaceChildren();
  heading.textContent = defeated ? 'Boss defeated' : result ? 'Phase cleared' :
    phases[idx] ? bossPhaseLabel(phases[idx], idx).name : 'No Boss phases in this lesson.';
  heading.focus({ preventScroll: true });
  if (defeated || result) {
    if (result) {
      var feedback = document.createElement('div');
      feedback.className = 'rich challenge-feedback';
      setRich(feedback, result.feedback_md || 'You cleared this phase.');
      arena.append(feedback, reviewAnswer(result));
    }
    var actions = document.createElement('div');
    actions.className = 'challenge-next';
    var next = document.createElement('button');
    next.type = 'button';
    next.className = 'pill';
    if (defeated) {
      next.textContent = 'Open notes';
      next.onclick = function () { setView('vault'); };
      if (questionsList().length) {
        var questions = document.createElement('button');
        questions.type = 'button';
        questions.className = 'linkbtn inline';
        questions.textContent = 'Discuss questions (' + questionsList().length + ')';
        questions.onclick = function () { openQDrawer(null, questions); };
        actions.appendChild(questions);
      }
    } else {
      var hint = document.createElement('span');
      hint.textContent = 'Up next · ' + bossPhaseLabel(phases[idx], idx).name;
      actions.appendChild(hint);
      next.textContent = 'Next phase';
      next.onclick = function () { renderBoss(); };
    }
    next.insertAdjacentHTML('beforeend', ' <span class="arr" aria-hidden="true">→</span>');
    actions.appendChild(next);
    arena.appendChild(actions);
    return;
  }

  var phase = phases[idx];
  if (!phase) return;
  var question = document.createElement('div');
  question.className = 'rich challenge-question';
  setRich(question, phase.prompt_md);
  var retry = document.createElement('div');
  retry.className = 'boss-retry rich';
  retry.tabIndex = -1;
  function showHint() {
    retry.hidden = !bossHint;
    if (bossHint) setRich(retry, bossHint);
  }
  showHint();
  arena.append(question, retry, challengeForm({
    boss: true, label: 'Your answer', minimum: 5, placeholder: phase.placeholder,
    action: function () { return bossHint ? 'Strike again' : 'Strike'; },
    draft: bossDraft,
    save: function (text) { bossDraft = text; },
    endpoint: '/boss/submit',
    complete: function (ev) {
      if (!ev.passed) {
        bossHint = ev.feedback_md || 'Revise your answer and try this phase again.';
        showHint();
        retry.focus({ preventScroll: true });
        retry.scrollIntoView({ block: 'nearest' });
        return;
      }
      var answer = bossDraft;
      bossDraft = bossHint = '';
      renderBoss({ feedback_md: ev.feedback_md, prompt_md: phase.prompt_md, answer: answer });
    }
  }));
}

/* ---------- Vault ---------- */
function renderVault() {
  renderPages(); renderVFrames(); renderQr(); renderDraft();
}
function renderPages() {
  var box = $('vPages');
  box.textContent = '';
  (S.notebook_pages || []).forEach(function (p, i) {
    var a = document.createElement('a');
    a.href = p.url; a.target = '_blank'; a.rel = 'noopener';
    a.innerHTML = '<img alt="Notebook page ' + (i + 1) + '" src="' + esc(p.url) + '">';
    box.appendChild(a);
  });
}
function renderVFrames() {
  var box = $('vFrames');
  var head = $('vFramesHead');
  box.textContent = '';
  if (isRoomMode() && !S.frames.length) {
    if (head) head.hidden = true;
    box.hidden = true;
    return;
  }
  if (head) head.hidden = false;
  box.hidden = false;
  if (!S.frames.length) { box.innerHTML = '<span class="none">Press S during a lecture to capture frames.</span>'; return; }
  S.frames.forEach(function (f) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'vf' + (selected.has(f.filename) ? '' : ' off');
    b.setAttribute('aria-pressed', String(selected.has(f.filename)));
    b.title = selected.has(f.filename) ? 'Included in note — click to exclude' : 'Excluded — click to include';
    b.innerHTML = '<img alt="Frame ' + esc(f.time_label) + '" src="' + esc(f.url) + '"><span>' + esc(f.time_label) + '</span><em>✓</em>';
    b.onclick = function () {
      if (selected.has(f.filename)) selected.delete(f.filename); else selected.add(f.filename);
      renderVFrames();
    };
    box.appendChild(b);
  });
}
var qrFor = '';
function renderQr() {
  var url = L.lan_url || '';
  $('vUrl').textContent = url;
  if ($('vCopyUrl')) {
    $('vCopyUrl').onclick = function () {
      if (!url) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () { toast('Link copied'); }, function () { toast(url); });
      } else { toast(url); }
    };
  }
  if (qrFor === url && $('vQr').firstChild) return;
  qrFor = url;
  var box = $('vQr');
  box.textContent = '';
  box.classList.remove('nolib');
  if (typeof window.qrcode !== 'function' || !url) {
    box.classList.add('nolib');
    box.textContent = 'QR unavailable';
    return;
  }
  try {
    var qr = window.qrcode(0, 'M');
    qr.addData(url); qr.make();
    var n = qr.getModuleCount(), d = '';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (qr.isDark(y, x)) d += 'M' + x + ' ' + y + 'h1v1h-1z';
    box.innerHTML = '<svg viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges" role="img" aria-label="Notebook upload QR code"><path fill="#0E0F12" d="' + d + '"/></svg>';
  } catch (e) {
    box.classList.add('nolib');
    box.textContent = 'QR failed';
  }
}
function renderDraft() {
  var has = !!(draft && draft.markdown);
  if ($('vEmptyHead')) $('vEmptyHead').hidden = has;
  $('vTabs').hidden = !has;
  $('vEmptyOut').hidden = has;
  $('vCommit').disabled = !has;
  $('vCommit').textContent = S.vault_committed ? 'Written to notes ✓' : 'Write to notes';
  if ($('vPrev')) {
    $('vPrev').className = has ? 'ghost' : 'pill';
    $('vPrev').innerHTML = has ? 'Regenerate preview' : 'Generate note preview <span class="arr" aria-hidden="true">→</span>';
  }
  var info = S.vault_commit_info;
  $('vInfo').textContent = S.vault_committed && info && info.note_path
    ? info.note_path.split('/').slice(-2).join('/')
    : has ? 'Draft ready' : 'No draft yet';
  if (!has) { $('vArticle').hidden = true; $('vRaw').hidden = true; return; }
  $('vArticle').hidden = draftTab !== 'prev';
  $('vRaw').hidden = draftTab !== 'raw';
  [].forEach.call($('vTabs').children, function (b) { b.classList.toggle('on', b.dataset.tab === draftTab); });
  if (draftTab === 'prev') setRich($('vArticle'), draft.markdown, { frontmatter: true });
  else $('vRaw').value = draft.markdown;
}
[].forEach.call($('vTabs').children, function (b) {
  b.onclick = function () { draftTab = b.dataset.tab; renderDraft(); };
});
$('vRaw').oninput = function () { if (draft) draft.markdown = this.value; };
$('vPrev').onclick = function () {
  var btn = this, note = $('vNote');
  btn.disabled = true;
  note.className = 'note busy'; note.textContent = 'Synthesizing note — this may take up to a minute...';
  api('/api/lessons/' + L.id + '/vault/preview', { selected_frames: Array.from(selected) }).then(function (d) {
    draft = d.draft; S.vault_draft = draft; S.vault_committed = false;
    draftTab = 'prev';
    note.className = 'note'; note.textContent = '';
    renderDraft();
  }).catch(function (e) {
    note.className = 'note'; note.textContent = e.message;
  }).then(function () { btn.disabled = false; });
};
$('vCommit').onclick = function () {
  if (!draft) return;
  var btn = this;
  btn.disabled = true; btn.textContent = 'Writing...';
  api('/api/lessons/' + L.id + '/vault/commit', { draft: draft }).then(function (d) {
    S.vault_committed = true; S.vault_commit_info = d.committed;
    renderDraft();
    toast('Saved to notes');
  }).catch(function (e) {
    toast(e.message);
    renderDraft();
  });
};

/* dosya yükleme + telefon sayfalarını yoklama */
function compress(file, max) {
  return new Promise(function (res, rej) {
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, max / Math.max(w, h));
      w = Math.round(w * k); h = Math.round(h * k);
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('Could not read image')); };
    img.src = url;
  });
}
function uploadFiles(files) {
  var list = Array.prototype.filter.call(files, function (f) { return f.type.indexOf('image/') === 0; });
  if (!list.length) { toast('Select an image file'); return; }
  $('vDrop').classList.add('busy');
  list.reduce(function (p, f) {
    return p.then(function () {
      return compress(f, 1800).then(function (data) {
        return api('/api/lessons/' + L.id + '/notebook', { data_url: data, filename: f.name });
      }).then(function (d) { S.notebook_pages = d.notebook_pages || S.notebook_pages; renderPages(); });
    }).catch(function (e) { toast(e.message); });
  }, Promise.resolve()).then(function () { $('vDrop').classList.remove('busy'); });
}
$('vFile').onchange = function () { uploadFiles(this.files); this.value = ''; };
['dragover', 'dragleave', 'drop'].forEach(function (t) {
  $('vDrop').addEventListener(t, function (e) {
    e.preventDefault();
    this.classList.toggle('over', t === 'dragover');
    if (t === 'drop' && e.dataTransfer) uploadFiles(e.dataTransfer.files);
  });
});
function startVaultPoll() {
  stopVaultPoll();
  if (L.id === 'demo') return;
  vaultT = setInterval(function () {
    if (view !== 'vault') return;
    api('/api/lessons/' + L.id).then(function (d) {
      var st = d.state || {};
      var sigP = JSON.stringify((S.notebook_pages || []).map(function (p) { return p.filename; }));
      var nP = JSON.stringify((st.notebook_pages || []).map(function (p) { return p.filename; }));
      if (sigP !== nP) { S.notebook_pages = st.notebook_pages || []; renderPages(); }
      var sigF = JSON.stringify((S.frames || []).map(function (p) { return p.filename; }));
      var nF = JSON.stringify((st.frames || []).map(function (p) { return p.filename; }));
      if (sigF !== nF) {
        (st.frames || []).forEach(function (f) { if (!S.frames.some(function (x) { return x.filename === f.filename; })) selected.add(f.filename); });
        S.frames = st.frames || []; renderVFrames();
      }
    }).catch(function () { /* sessiz */ });
  }, 3000);
}
function stopVaultPoll() { if (vaultT) { clearInterval(vaultT); vaultT = null; } }

/* ---------- Desktop Selection -> Park (D) ---------- */
var pendingSelectionQuote = '';
function hideSelPark() {
  if ($('selPark')) $('selPark').hidden = true;
  pendingSelectionQuote = '';
}
function checkProseSelection() {
  var btn = $('selPark');
  if (!btn) return;
  var fine = window.matchMedia && window.matchMedia('(hover:hover) and (pointer:fine)').matches;
  if (!fine || view !== 'rooms' || !L || $('rmRead').hidden) {
    hideSelPark(); return;
  }
  var sel = window.getSelection && window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelPark(); return; }
  var txt = sel.toString().replace(/\s+/g, ' ').trim();
  if (txt.length < 8 || txt.length > 320) { hideSelPark(); return; }
  var prose = $('rmProse');
  var range = sel.getRangeAt(0);
  if (!prose || !prose.contains(range.commonAncestorContainer)) { hideSelPark(); return; }
  var rect = range.getBoundingClientRect();
  if (!rect || rect.width < 4) { hideSelPark(); return; }
  pendingSelectionQuote = txt;
  btn.style.left = Math.max(96, Math.min(window.innerWidth - 96, rect.left + rect.width / 2)) + 'px';
  btn.style.top = Math.max(68, rect.top - 10) + 'px';
  btn.hidden = false;
}
document.addEventListener('mouseup', function (e) {
  if (e.target && e.target.closest && e.target.closest('#selPark')) return;
  setTimeout(checkProseSelection, 10);
});
$('vRooms').addEventListener('scroll', hideSelPark, { passive: true });
if ($('selPark')) $('selPark').onclick = function (e) {
  e.stopPropagation();
  var quote = pendingSelectionQuote;
  hideSelPark();
  if (window.getSelection) { try { window.getSelection().removeAllRanges(); } catch (err) {} }
  openQDrawer(null, $('rmQBtn'));
  if (quote && $('qdAddInput')) {
    $('qdAddInput').value = '"' + quote.slice(0, 180) + '" — ';
    setTimeout(function () {
      $('qdAddInput').focus();
      $('qdAddInput').selectionStart = $('qdAddInput').selectionEnd = $('qdAddInput').value.length;
    }, 60);
  }
};

/* ---------- klavye ---------- */
document.addEventListener('keydown', function (e) {
  if (reviewDialog.open || $('transcriptDialog').open) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') {
    hideSelPark();
    var outline = $('rmOutline').open ? $('rmOutline') : $('bOutline');
    if (outline.open) {
      outline.open = false;
      outline.querySelector('summary').focus();
      return;
    }
    if ($('configModal') && !$('configModal').hidden) { closeConfigModal(); return; }
    if ($('createModal') && !$('createModal').hidden) { closeCreateModal(); return; }
    closeMenu(); closePop(); closeQQuick(true); closeQDrawer(); return;
  }
  if (($('createModal') && !$('createModal').hidden) || ($('configModal') && !$('configModal').hidden)) return;
  var t = e.target, tag = (t.tagName || '').toLowerCase();
  if (tag === 'textarea' || tag === 'select' || (tag === 'input' && t.type !== 'range' && t.type !== 'file')) return;
  if (view === 'rooms' && L) {
    if (e.key === 'q' || e.key === 'Q') { e.preventDefault(); if (!e.repeat) openQDrawer(); }
    else if ((e.key === 'g' || e.key === 'G') && $('qDrawer').hidden) {
      e.preventDefault();
      if (e.repeat) return;
      if (!$('rmRead').hidden && $('rmGate').contains(document.activeElement)) jumpToReading();
      else jumpToGate();
    }
    return;
  }
  if (view !== 'watch' || !L) return;
  var k = e.key;
  if (k === 'q' || k === 'Q') { e.preventDefault(); if (!e.repeat) { if ($('qQuick').hidden) openQQuick(); else closeQQuick(true); } return; }
  if (k === 's' || k === 'S') { if (!e.repeat) capture(); return; }
  if (k === 'f' || k === 'F') { if (!e.repeat) toggleFS(); return; }
  if (pauseOpen) return;
  if (k === ' ' || k === 'k' || k === 'K') { e.preventDefault(); if (!e.repeat) togglePlay(); }
  else if (k === 'ArrowLeft') { e.preventDefault(); seekBy(-15); }
  else if (k === 'ArrowRight') { e.preventDefault(); seekBy(15); }
});
document.addEventListener('keyup', function (e) {
  if (reviewDialog.open || $('transcriptDialog').open) return;
  if (e.key === ' ' && view === 'watch' && !/textarea|input/i.test((e.target.tagName || ''))) e.preventDefault();
});
window.addEventListener('beforeunload', function () {
  if (L && L.id !== 'demo' && playerReady && !pauseOpen) {
    try { fetch('/api/lessons/' + L.id + '/progress', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ time_sec: Math.floor(cur), ended: false }) }); } catch (e) { /* yok */ }
  }
});

init();
})();
