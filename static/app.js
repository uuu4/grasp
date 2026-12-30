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
var activeRoomId = null, selectedBurnedId = null, roomBusy = false, roomVisKind = null, roomVisSpec = null, roomAnimSrc = null, roomVisMode = 'anim';
var gateCollapsed = false;
try { gateCollapsed = localStorage.getItem('grasp.gateCollapsed') === '1'; } catch (e) { /* yok */ }
var lastRenderedRoomId = null, lastGateSig = '', justEvalRoom = null, justUnlockedRoomId = null;
var roomVisTarget = 0, roomVisVal = 0, roomVisRaf = null;
var reducedMotion = function () { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; };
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
function animateNumber(el, target, ms) {
  if (!el) return;
  if (reducedMotion() || !target) { el.textContent = String(target); return; }
  var start = performance.now();
  el.textContent = '0';
  function step(now) {
    var t = Math.min(1, (now - start) / (ms || 440));
    var e = 1 - Math.pow(1 - t, 3);
    el.textContent = String(Math.round(e * target));
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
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
function activeRoom() {
  if (!L || L.mode !== 'rooms' || !L.rooms || !L.rooms.length) return null;
  return L.rooms.find(function (r) { return r.id === activeRoomId; }) || L.rooms[0];
}
function syncRoomManimButton() {
  var btn = $('rmManimBtn');
  if (!btn) return;
  var room = activeRoom();
  var blinded = $('rmRead') && $('rmRead').classList.contains('blinded');
  var canRender = !!(room && !room.locked && !room.animation && !blinded && cfgState.manim_enabled && cfgState.manim_available && cfgState.can_edit_config);
  btn.hidden = !canRender;
}
if ($('roomGenManim')) $('roomGenManim').onchange = function () { this.dataset.touched = '1'; };
function init() {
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
        return courseUI.show(course);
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
  var grid = $('lessonGrid'), query = $('lessonSearch').value.trim().toLowerCase();
  var items = libraryItems(), empty = !items.length;
  $('mineLink').setAttribute('aria-current', browsingSamples ? 'false' : 'page');
  $('samplesLink').setAttribute('aria-current', browsingSamples ? 'page' : 'false');
  $('samplesLink').hidden = !samples.length;
  $('mineCount').textContent = myItems().length;
  $('libraryReview').hidden = empty || (!browsingSamples && !lessons.length);
  $('sampleCount').textContent = samples.length;
  $('vEmpty').hidden = !empty;
  $('sampleHint').hidden = !empty || !samples.length;
  $('librarySearch').hidden = $('libraryMeta').hidden = empty;
  $('libraryTitle').textContent = browsingSamples ? 'Sample library' : 'My lessons';
  grid.textContent = '';
  $('clearSearch').hidden = true;
  if (empty) return;
  var last;
  try { last = localStorage.getItem(lastLessonKey()); } catch (e) { /* Storage is optional. */ }
  var matches = items.filter(function (l) {
    return [l.title, l.short_name, l.subtitle, l.subject, l.has_manim ? 'Manim' : ''].join(' ').toLowerCase().includes(query);
  });
  var mastered = items.filter(function (l) { return l.boss_defeated; }).length;
  var count = matches.length;
  $('librarySummary').textContent = query
    ? (count ? count + ' of ' + items.length + ' shown' : 'No matching lessons')
    : browsingSamples ? 'Try a lesson here. Your progress stays in the sample library.' : mastered + ' of ' + count + ' mastered';
  $('clearSearch').hidden = count > 0;
  matches.forEach(function (l) {
    var course = l.mode === 'course';
    var rooms = l.mode === 'rooms';
    var done = (rooms ? l.rooms_cleared : l.stops_passed) || 0;
    var total = (rooms ? l.rooms_total : l.stops_total) || 0;
    var started = l.started || done || l.open_gaps_count || l.video_completed || last === l.id;
    var action = l.boss_defeated ? 'Review' : started ? 'Resume' : 'Start';
    var progress = l.boss_defeated ? 'Mastered' : done + '/' + total + (rooms ? ' rooms' : ' stops');
    var cover = esc(l.subject || 'general');
    var subject = l.title.includes(' · ') ? l.title.split(' · ')[0] : cover;
    if (course) {
      done = l.completed;
      total = l.chapters.length;
      action = 'View course';
      var playlist = l.document_type === 'playlist';
      subject = playlist ? 'YouTube · Course' : 'Course · ' + l.page_count + (l.page_count === 1 ? ' page' : ' pages');
      progress = done + '/' + total + (playlist ? (total === 1 ? ' video' : ' videos') : (total === 1 ? ' chapter' : ' chapters'));
    }
    var card = document.createElement('a');
    card.className = 'lesson-card';
    card.href = (course ? '/?course=' : '/?lesson=') + encodeURIComponent(l.id);
    card.innerHTML =
      '<div class="lesson-art" data-cover="' + cover + '">' +
        '<svg aria-hidden="true"><use href="/static/covers.svg#' + cover + '"/></svg>' +
        (last === l.id ? '<span class="last-opened">Last opened</span>' : '') +
      '</div>' +
      '<div class="lesson-info"><span class="lab">' + esc(subject) + (l.has_manim ? ' · Manim' : '') + '</span>' +
        '<h2>' + esc(l.short_name || l.title) + '</h2>' +
        (total ? '<progress aria-hidden="true" max="' + esc(total) + '" value="' + esc(done) + '"></progress>' : '') +
        '<div class="lesson-foot"><span>' + esc(progress) + '</span>' +
        '<span class="lesson-action">' + action + ' <span aria-hidden="true">→</span></span></div>' +
      '</div>';
    grid.appendChild(card);
  });
}
$('lessonSearch').oninput = renderLibrary;
$('clearSearch').onclick = function () {
  $('lessonSearch').value = '';
  renderLibrary();
  $('lessonSearch').focus();
};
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
    qs.delete('library');
    qs.delete('room');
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
  try { localStorage.setItem(lastLessonKey(), parentCourse || d.id); } catch (e) { /* yok */ }
  $('vEmpty').hidden = true;
  $('lessonName').textContent = d.short_name || d.title || '';
  $('lessonSep').hidden = !$('lessonName').textContent;
  selected = new Set(S.frames.map(function (f) { return f.filename; }));
  if (roomAnimSrc) manim.load(null);
  draft = S.vault_draft || null;
  pauseOpen = false; pauseStop = null; finishing = false; activeQid = null;
  selectedBurnedId = null; roomBusy = false; roomVisKind = null; roomVisSpec = null; roomAnimSrc = null; roomVisMode = 'anim';
  lastRenderedRoomId = null; lastGateSig = ''; justEvalRoom = null; justUnlockedRoomId = null;
  if (roomVisRaf) { cancelAnimationFrame(roomVisRaf); roomVisRaf = null; }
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
  $('menuHeading').textContent = browsingSamples ? 'Sample library' : 'My lessons';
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
    $('reviewCount').textContent = '';
    api('/api/reviews?summary=1' + (browsingSamples ? '&library=samples' : '')).then(function (q) {
      if (q.due_count) $('reviewCount').textContent = q.due_count + ' due';
    }).catch(function () { /* Request errors are shown when review opens. */ });
  } else closeSurface($('menu'), 180);
  this.setAttribute('aria-expanded', String(open));
};
$('menu').onclick = function (e) { e.stopPropagation(); };

/* Practice is independent of the lesson underneath, including any unsent answers. */
var reviewDialog = $('review'), reviewCard = null, reviewRequest = 0;
function showReview(q) {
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
  manim.pause();
  if (view === 'watch' && pstate() === 1) player.pauseVideo();
  stopSchematicPlayback();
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
    if (view === 'rooms' && L) renderRooms();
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
  var sc = $('rmReadScroll');
  var st = $('vRooms');
  var top = $('top');
  if (!bar || !st || view !== 'rooms') {
    if (top) top.classList.remove('scrolled');
    return;
  }
  var el = (sc && sc.scrollHeight > sc.clientHeight + 20) ? sc : st;
  if (top) top.classList.toggle('scrolled', el.scrollTop > 12);
  var max = el.scrollHeight - el.clientHeight;
  var ratio = max > 20 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0;
  bar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
}
if ($('vRooms')) $('vRooms').addEventListener('scroll', updateReadProgress, { passive: true });
if ($('rmReadScroll')) $('rmReadScroll').addEventListener('scroll', updateReadProgress, { passive: true });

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
  if ($('rmBossBtn')) $('rmBossBtn').hidden = v !== 'rooms';
  if ($('rmQBtn')) $('rmQBtn').hidden = v !== 'rooms';
  if ($('readProg')) $('readProg').hidden = v !== 'rooms';
  closePop();
  if (v !== 'watch') {
    if (fsEl()) exitFS();
    if (player && playerReady && player.pauseVideo) { try { player.pauseVideo(); } catch (e) { /* yok */ } }
  }
  if (v !== 'rooms') { stopSchematicPlayback(); manim.pause(); }
  stopVaultPoll();
  if (v === 'rooms') { renderRooms(); setTimeout(updateReadProgress, 60); }
  if (v === 'boss') renderBoss();
  if (v === 'vault') { renderVault(); startVaultPoll(); }
  if (v === 'watch') { updateTimeline(cur); if (PREVIEW === 'pause' && !pauseOpen && playerReady) openPreviewPause(); }
}
$('returnBtn').onclick = function () { setView(homeView()); };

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
  b.setAttribute('aria-label', unlocked ? 'Enter Boss Fight' : 'Boss locked');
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
  if ($('rmQCount')) $('rmQCount').textContent = String(qsList.length);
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

function renderRooms() {
  if (!isRoomMode()) return;
  var list = roomsList();
  var fur = firstUnclearedRoom();
  var room = activeRoomObj();
  if (!room || room.locked) {
    room = fur || list[0];
    activeRoomId = room ? room.id : null;
  }
  if (!room) return;

  // Stepper
  var stepsBox = $('rmSteps');
  stepsBox.textContent = '';
  list.forEach(function (r) {
    var rp = roomProgress(r.id);
    var isCleared = !!r.cleared || !!rp.cleared;
    var isFrontier = !isCleared && fur && fur.id === r.id;
    var b = document.createElement('button');
    b.type = 'button';
    var justClr = justEvalRoom && justEvalRoom.passed && justEvalRoom.roomId === r.id;
    var justUnl = justUnlockedRoomId && justUnlockedRoomId === r.id;
    b.className = 'rm-step' + (r.id === room.id ? ' on' : '') + (isCleared ? ' cleared' : '') + (isFrontier ? ' frontier' : '') + (r.locked ? ' locked' : '') + (justClr ? ' just-cleared' : '') + (justUnl ? ' just-unlocked' : '');
    var shortT = r.short_title || (r.title || '').split(',')[0].slice(0, 22);
    var stIco = isCleared ? ICONS.check : r.locked ? ICONS.lock : ICONS.dot;
    var numStr = '/' + String(r.index).padStart(2, '0');
    b.innerHTML = '<span class="rm-step-top"><span class="st-num">' + numStr + '</span><span class="st-ico">' + stIco + '</span></span><span class="st-lbl">' + esc(shortT) + '</span>';
    b.onclick = function () {
      if (r.locked) {
        toast('Clear the previous room with at least ' + (L.pass_threshold || 8) + '/10 first');
        return;
      }
      if (activeRoomId !== r.id) {
        activeRoomId = r.id;
        selectedBurnedId = null;
        renderRooms();
        var sc = $('rmReadScroll'), st = $('vRooms');
        if (sc) sc.scrollTop = 0;
        if (st) st.scrollTop = 0;
        updateReadProgress();
      }
    };
    stepsBox.appendChild(b);
  });

  var activeStepBtn = stepsBox.querySelector('.rm-step.on');
  if (activeStepBtn && activeStepBtn.scrollIntoView) {
    try { activeStepBtn.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', inline: 'center', block: 'nearest' }); } catch (e) { /* yok */ }
  }

  // Boss button in top bar
  var rb = $('rmBossBtn');
  var unlocked = bossUnlocked();
  rb.classList.toggle('open', unlocked && !S.boss_defeated);
  rb.classList.toggle('done', !!S.boss_defeated);
  $('rmBossIcon').innerHTML = S.boss_defeated ? ICONS.check : unlocked ? ICONS.unlock : ICONS.lock;
  $('rmBossLbl').textContent = S.boss_defeated ? 'Boss defeated · Notes' : unlocked ? 'Enter Boss' : 'Boss';
  rb.setAttribute('aria-label', unlocked ? 'Enter Boss' : 'Boss locked');

  // Reader pane
  var rp = roomProgress(room.id);
  var isCleared = !!room.cleared || !!rp.cleared;
  var thr = L.pass_threshold || 8;
  var refTxt = L.source_ref || '';
  if ($('rmIdx')) $('rmIdx').textContent = 'ROOM /' + String(room.index).padStart(2, '0');
  $('rmRef').textContent = refTxt;
  if ($('rmClearedTag')) $('rmClearedTag').hidden = !isCleared;
  if ($('rmMetaLine')) $('rmMetaLine').hidden = false;
  $('rmTitle').textContent = room.title || '';
  $('rmSub').textContent = room.subtitle || '';
  setRich($('rmProse'), room.lesson_md || '');
  // CSS uppercase needs the content language: Turkish i becomes İ, not I.
  var contentLang = /[ğışĞİŞ]/.test((room.title || '') + (room.lesson_md || '')) ? 'tr' : 'en';
  ['rmProse', 'rmTitle', 'rmRef', 'rmVisTitle', 'schGrid', 'rmStageFlow', 'rmSliderLab'].forEach(function (id) { if ($(id)) $(id).lang = contentLang; });

  var blinded = !!(rp.active_question && !isCleared);
  courseUI.evidence(blinded ? [] : room.source_evidence);
  if (blinded) gateCollapsed = false;
  $('rmRead').classList.toggle('blinded', blinded);
  $('rmBlind').hidden = !blinded;
  if ($('rmGate')) $('rmGate').classList.toggle('live-trial', blinded);
  var gridEl = document.querySelector('.rm-grid');
  if (gridEl) {
    gridEl.classList.toggle('gate-focus', blinded);
    gridEl.classList.toggle('gate-collapsed', gateCollapsed && !blinded);
  }
  if ($('rmGateShow')) $('rmGateShow').hidden = !(gateCollapsed && !blinded);
  if ($('rmGateHide')) $('rmGateHide').hidden = blinded;

  var roomChanged = lastRenderedRoomId !== room.id;
  lastRenderedRoomId = room.id;
  if (roomChanged) {
    var rd = $('rmRead'), gt = $('rmGate');
    if (rd) { rd.classList.remove('entering'); void rd.offsetWidth; rd.classList.add('entering'); }
    if (gt) { gt.classList.remove('entering'); void gt.offsetWidth; gt.classList.add('entering'); }
  }

  setupRoomVisual(room.visual || null, room.animation || null, blinded, room.visual_spec || null);
  syncRoomManimButton();
  renderRoomGate(room, rp, thr);
  justEvalRoom = null;
  justUnlockedRoomId = null;
  syncRoomMenuCount();
}

function setGateCollapsed(collapsed) {
  var blinded = $('rmRead') && $('rmRead').classList.contains('blinded');
  if (blinded) collapsed = false;
  gateCollapsed = !!collapsed;
  try { localStorage.setItem('grasp.gateCollapsed', gateCollapsed ? '1' : '0'); } catch (e) { /* yok */ }
  var gridEl = document.querySelector('.rm-grid');
  if (gridEl) gridEl.classList.toggle('gate-collapsed', gateCollapsed);
  if ($('rmGateShow')) $('rmGateShow').hidden = !gateCollapsed;
  if (roomVisMode === 'lab' && (roomVisKind || (roomVisSpec && (roomVisSpec.kind === 'parametric_curve' || roomVisSpec.kind === 'schematic')))) {
    setTimeout(function () { drawRoomVisual(roomVisVal); }, 360);
    requestAnimationFrame(function () { drawRoomVisual(roomVisVal); });
  }
}
if ($('rmGateHide')) $('rmGateHide').onclick = function () { setGateCollapsed(true); };
if ($('rmGateShow')) $('rmGateShow').onclick = function () { setGateCollapsed(false); };
if ($('rmJumpGate')) $('rmJumpGate').onclick = function () {
  var g = $('rmGate');
  if (g && g.scrollIntoView) g.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
};
if ($('rmManimBtn')) $('rmManimBtn').onclick = function () {
  var room = activeRoom();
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
    var b = this;
    b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
    toast('Clear all rooms with at least ' + ((L && L.pass_threshold) || 8) + '/10 first');
    return;
  }
  if (S.boss_defeated && vaultUnlocked() && PREVIEW !== 'boss') { setView('vault'); return; }
  setView('boss');
};
$('rmQBtn').onclick = function (e) { e.stopPropagation(); openQDrawer(null, this); };

function renderAxes(bd, room) {
  bd = bd || {};
  var secondLbl = (room && room.rigor_label) || (L && L.rigor_label) || 'Technical';
  var items = [
    { lbl: 'Intuition', val: bd.intuition == null ? 0 : bd.intuition, max: 4 },
    { lbl: secondLbl, val: bd.math == null ? 0 : bd.math, max: 4 },
    { lbl: 'Clarity', val: bd.clarity == null ? 0 : bd.clarity, max: 2 }
  ];
  return '<div class="rm-axes">' + items.map(function (it, idx) {
    var r = Math.max(0, Math.min(1, Number(it.val || 0) / it.max));
    var tier = r >= 0.75 ? 'hi' : r >= 0.5 ? 'mid' : 'lo';
    return '<div class="rm-ax ' + tier + '" style="--meter:' + r.toFixed(3) + ';--i:' + idx + '">' +
      '<span title="' + esc(it.lbl) + '"' + (idx === 1 && $('rmProse').lang ? ' lang="' + $('rmProse').lang + '"' : '') + '>' + esc(it.lbl) + '</span>' +
      '<b>' + esc(it.val) + ' / ' + it.max + '</b></div>';
  }).join('') + '</div>';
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
function renderRoomGate(room, rp, thr) {
  var body = $('rmGBody');
  var burned = rp.burned || [];
  var isCleared = !!room.cleared || !!rp.cleared;
  var curSig = room.id + ':' + (isCleared ? 'cleared' : rp.active_question ? ('active:' + (rp.active_question.id || rp.active_question.attempt_num || 1)) : burned.length ? ('burn:' + (selectedBurnedId || burned[burned.length - 1].id)) : 'ready');
  if (curSig !== lastGateSig) {
    lastGateSig = curSig;
    body.classList.remove('swapping');
    void body.offsetWidth;
    body.classList.add('swapping');
  }
  body.textContent = '';
  $('rmGStat').textContent = '≥ ' + thr + '/10' + (burned.length ? (' · ' + burned.length + ' burned') : '');

  // Case 1: Cleared room
  if (isCleared) {
    var ca = rp.cleared_attempt || {};
    var freshPass = !!(justEvalRoom && justEvalRoom.passed && justEvalRoom.roomId === room.id);
    var passScore = ca.score != null ? ca.score : thr;
    var card = document.createElement('div');
    card.className = 'rm-scorecard pass' + (freshPass ? ' fresh-pass' : '');
    card.innerHTML =
      '<div class="rm-sc-top"><span class="rm-badge pass">' + ICONS.check + ' Cleared</span><span class="rm-sc-num"><em class="sc-val" style="font-style:normal">' + esc(passScore) + '</em><small> / 10</small></span></div>' +
      renderAxes(ca.breakdown, room);
    if (freshPass) animateNumber(card.querySelector('.sc-val'), Number(passScore) || 0, 440);
    var fb = document.createElement('div');
    fb.className = 'rich';
    setRich(fb, ca.feedback_md || 'Solid grasp of this room\'s core mechanism.');
    card.appendChild(fb);
    body.appendChild(card);

    var nextRow = document.createElement('div');
    nextRow.className = 'rm-next-row';
    var list = roomsList();
    var idx = list.findIndex(function (x) { return x.id === room.id; });
    var nextRm = idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
    var go = document.createElement('button');
    go.type = 'button';
    go.className = 'pill';
    if (nextRm) {
      go.innerHTML = 'Next: Room ' + String(nextRm.index).padStart(2, '0') + ' <span class="arr" aria-hidden="true">→</span>';
      go.onclick = function () {
        activeRoomId = nextRm.id; selectedBurnedId = null; renderRooms();
        var sc = $('rmReadScroll'), st = $('vRooms');
        if (sc) sc.scrollTop = 0;
        if (st) st.scrollTop = 0;
        updateReadProgress();
      };
    } else {
      go.innerHTML = S.boss_defeated ? 'Notebook <span class="arr" aria-hidden="true">→</span> Notes' : 'Enter Bloom Boss <span class="arr" aria-hidden="true">→</span>';
      go.onclick = function () { setView(S.boss_defeated ? 'vault' : 'boss'); };
    }
    nextRow.appendChild(go);
    body.appendChild(nextRow);

    if (burned.length) {
      var histBtn = document.createElement('button');
      histBtn.type = 'button';
      histBtn.className = 'linkbtn inline';
      histBtn.textContent = 'Show ' + burned.length + ' burned ' + (burned.length === 1 ? 'question' : 'questions');
      var histBox = document.createElement('div');
      histBox.hidden = true;
      histBox.style.display = 'grid';
      histBox.style.gap = '10px';
      burned.forEach(function (b, i) {
        var qd = document.createElement('div');
        qd.className = 'rm-quote';
        qd.innerHTML = '<strong>Attempt #' + (b.attempt_num || (i + 1)) + ' (' + b.score + '/10):</strong> ' + esc(b.gap_summary || b.angle || '');
        histBox.appendChild(qd);
      });
      histBtn.onclick = function () {
        histBox.hidden = !histBox.hidden;
        histBtn.textContent = histBox.hidden ? ('Show ' + burned.length + ' burned ' + (burned.length === 1 ? 'question' : 'questions')) : 'Hide burned questions';
      };
      body.appendChild(histBtn);
      body.appendChild(histBox);
    }
    return;
  }

  // Case 2: Active closed-book trial question
  if (rp.active_question) {
    var aq = rp.active_question;
    var att = aq.attempt_num || (burned.length + 1);
    var meta = document.createElement('div');
    meta.className = 'rm-qmeta';
    meta.innerHTML = '<span>ATTEMPT #' + esc(att) + (att > 1 ? ' · FRESH ANGLE' : '') + '</span><span>CLOSED BOOK</span>';
    body.appendChild(meta);

    var qEl = document.createElement('div');
    qEl.className = 'rich rm-q';
    setRich(qEl, aq.prompt_md || '');
    body.appendChild(qEl);

    var form = document.createElement('form');
    form.className = 'rm-form';
    form.autocomplete = 'off';
    form.innerHTML =
      '<textarea rows="6" aria-label="Gate answer"></textarea>' +
      '<div class="rm-factions"><span class="hintkey">⌘/Ctrl + Enter</span><button class="pill" type="submit" disabled>Submit answer</button></div>' +
      '<p class="note" aria-live="polite"></p>';
    var ta = form.querySelector('textarea');
    var subBtn = form.querySelector('button[type=submit]');
    var note = form.querySelector('.note');
    ta.placeholder = aq.placeholder || 'Explain the mechanism and reasoning in your own words...';
    attachMathPreview(ta);
    ta.oninput = function () { subBtn.disabled = roomBusy || ta.value.trim().length < 10; };
    ta.onkeydown = function (e) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); }
    };
    form.onsubmit = function (e) {
      e.preventDefault();
      var ans = ta.value.trim();
      if (ans.length < 10 || roomBusy) return;
      roomBusy = true;
      ta.disabled = true; subBtn.disabled = true;
      note.className = 'note busy';
      note.textContent = 'Evaluating with 10-point rubric...';
      api('/api/lessons/' + L.id + '/rooms/' + encodeURIComponent(room.id) + '/submit', { answer: ans }).then(function (d) {
        if (d.lesson) { L = d.lesson; S = L.state = normalizeState(d.lesson.state); }
        else if (d.state) { S = L.state = normalizeState(d.state); }
        selectedBurnedId = null;
        if (d.evaluation && d.evaluation.passed) {
          justEvalRoom = { roomId: room.id, passed: true };
          var rlist = roomsList();
          var ridx = rlist.findIndex(function (x) { return x.id === room.id; });
          if (ridx >= 0 && ridx + 1 < rlist.length) justUnlockedRoomId = rlist[ridx + 1].id;
          toast('Room ' + room.index + ' cleared (' + d.evaluation.score + '/10)');
        } else if (d.evaluation) {
          justEvalRoom = { roomId: room.id, passed: false };
          var short = axisShortfall(d.evaluation, thr, room);
          toast('Question burned (' + d.evaluation.score + '/10) · ' + (short || 'Debrief and draw a new angle'));
        }
        roomBusy = false;
        renderRooms();
      }).catch(function (err) {
        roomBusy = false;
        note.className = 'note'; note.textContent = err.message;
        ta.disabled = false; subBtn.disabled = ta.value.trim().length < 10;
      });
    };
    body.appendChild(form);
    setTimeout(function () { try { ta.focus({ preventScroll: true }); } catch (e) { /* yok */ } }, 120);
    return;
  }

  // Case 3: Burned question(s) -> Debrief + Reroll fresh unseen question
  if (burned.length > 0) {
    var bRec = burned.filter(function (x) { return x.id === selectedBurnedId; })[0] || burned[burned.length - 1];
    selectedBurnedId = bRec.id;

    if (burned.length > 1) {
      var chips = document.createElement('div');
      chips.className = 'rm-bchips';
      burned.forEach(function (item, idx) {
        var cb = document.createElement('button');
        cb.type = 'button';
        cb.className = 'rm-bchip' + (item.id === bRec.id ? ' on' : '');
        cb.textContent = '#' + (item.attempt_num || (idx + 1)) + ' · ' + item.score + '/10';
        cb.onclick = function () { selectedBurnedId = item.id; renderRooms(); };
        chips.appendChild(cb);
      });
      body.appendChild(chips);
    }

    var freshBurn = !!(justEvalRoom && !justEvalRoom.passed && justEvalRoom.roomId === room.id);
    var bCard = document.createElement('div');
    bCard.className = 'rm-scorecard burn' + (freshBurn ? ' fresh-burn' : '');
    bCard.innerHTML =
      '<div class="rm-sc-top"><span class="rm-badge burn">Burned · Disqualified</span><span class="rm-sc-num"><em class="sc-val" style="font-style:normal">' + esc(bRec.score) + '</em><small> / 10</small></span></div>' +
      renderAxes(bRec.breakdown, room);
    if (freshBurn) animateNumber(bCard.querySelector('.sc-val'), Number(bRec.score) || 0, 380);
    var shortTxt = axisShortfall(bRec, thr, room);
    if (shortTxt) {
      var shortEl = document.createElement('p');
      shortEl.className = 'note';
      shortEl.textContent = shortTxt;
      bCard.appendChild(shortEl);
    }

    var fbEl = document.createElement('div');
    fbEl.className = 'rich';
    setRich(fbEl, bRec.feedback_md || 'A key piece of the mechanism was missing.');
    bCard.appendChild(fbEl);

    var qFold = document.createElement('details');
    qFold.className = 'rm-qfold';
    qFold.innerHTML = '<summary>View burned question &amp; your answer</summary>';
    var qQuote = document.createElement('div');
    qQuote.className = 'rm-quote rich';
    setRich(qQuote, '**Question:** ' + (bRec.prompt_md || '') + (bRec.answer ? ('\n\n**Your answer:** ' + bRec.answer) : ''));
    qFold.appendChild(qQuote);
    bCard.appendChild(qFold);
    body.appendChild(bCard);

    // Inline debrief thread on the burned question
    var deb = document.createElement('div');
    deb.className = 'rm-debrief';
    var debLab = document.createElement('p');
    debLab.className = 'lab';
    debLab.textContent = 'Debrief your gap before drawing a new angle';
    deb.appendChild(debLab);

    var msgs = bRec.discussion || [];
    if (msgs.length) {
      var mBox = document.createElement('div');
      mBox.className = 'rm-debrief-msgs';
      msgs.forEach(function (m) {
        var mdDiv = document.createElement('div');
        mdDiv.className = 'rm-dm rich ' + (m.role === 'user' ? 'user' : 'assistant');
        setRich(mdDiv, m.md || '');
        mBox.appendChild(mdDiv);
      });
      deb.appendChild(mBox);
      setTimeout(function () { mBox.scrollTop = mBox.scrollHeight; }, 30);
    }

    var dForm = document.createElement('form');
    dForm.className = 'rm-debrief-form';
    dForm.autocomplete = 'off';
    dForm.innerHTML = '<input type="text" placeholder="Ask why it broke..." aria-label="Discuss mistake"><button class="ghost sm" type="submit">Discuss</button>';
    var dIn = dForm.querySelector('input');
    var dBtn = dForm.querySelector('button');
    var dNote = document.createElement('p');
    dNote.className = 'note';
    dForm.onsubmit = function (e) {
      e.preventDefault();
      var txt = dIn.value.trim();
      if ((txt.length < 2 && msgs.length > 0) || roomBusy) return;
      roomBusy = true;
      dIn.disabled = true; dBtn.disabled = true;
      dNote.className = 'note busy'; dNote.textContent = 'Preparing intuitive explanation...';
      api('/api/lessons/' + L.id + '/rooms/' + encodeURIComponent(room.id) + '/discuss', { burned_id: bRec.id, message: txt }).then(function (d) {
        if (d.state) S = L.state = normalizeState(d.state);
        roomBusy = false;
        renderRooms();
      }).catch(function (err) {
        roomBusy = false;
        dIn.disabled = false; dBtn.disabled = false;
        dNote.className = 'note'; dNote.textContent = err.message;
      });
    };
    deb.appendChild(dForm);
    deb.appendChild(dNote);
    body.appendChild(deb);

    // Reroll button (fresh unseen question from a different angle)
    var rRow = document.createElement('div');
    rRow.className = 'rm-reroll-row';
    var rBtn = document.createElement('button');
    rBtn.type = 'button';
    rBtn.className = 'pill';
    rBtn.innerHTML = 'Draw Fresh Question <span class="arr" aria-hidden="true">→</span>';
    var rNote = document.createElement('p');
    rNote.className = 'note';
    rBtn.onclick = function () {
      if (roomBusy) return;
      roomBusy = true;
      rBtn.disabled = true;
      rNote.className = 'note busy';
      rNote.textContent = 'Burning previous angles and generating a fresh question...';
      api('/api/lessons/' + L.id + '/rooms/' + encodeURIComponent(room.id) + '/reroll', {}).then(function (d) {
        if (d.state) S = L.state = normalizeState(d.state);
        roomBusy = false;
        renderRooms();
      }).catch(function (err) {
        roomBusy = false;
        rBtn.disabled = false;
        rNote.className = 'note'; rNote.textContent = err.message;
      });
    };
    rRow.appendChild(rBtn);
    rRow.appendChild(rNote);
    body.appendChild(rRow);
    return;
  }

  // Case 4: Fresh untouched room -> Ready to challenge the Gate
  var intro = document.createElement('p');
  intro.className = 'rm-intro';
  intro.textContent = 'Ready to prove you grasp this room? Open the gate.';
  body.appendChild(intro);

  var rules = document.createElement('ul');
  rules.className = 'rm-rules';
  rules.innerHTML =
    '<li><em>/01</em><span>Lesson is <b>veiled</b> the moment the gate opens (closed book).</span></li>' +
    '<li><em>/02</em><span>Threshold <b>' + esc(thr) + '/10</b> — judged on mechanism, never keyword matching.</span></li>' +
    '<li><em>/03</em><span>Misses <b>burn</b> the question; debrief your gap and draw a fresh angle.</span></li>';
  body.appendChild(rules);

  if (!cfgState.configured) {
    var warn = document.createElement('div');
    warn.className = 'cfg-banner';
    warn.innerHTML = '<span>No LLM backend configured for grading.</span><button type="button" class="linkbtn inline">Configure →</button>';
    warn.querySelector('button').onclick = function () { openConfigModal(this); };
    body.appendChild(warn);
  }

  var startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'pill';
  startBtn.innerHTML = 'Challenge Gate <span class="arr" aria-hidden="true">→</span>';
  var sNote = document.createElement('p');
  sNote.className = 'note';
  startBtn.onclick = function () {
    if (roomBusy) return;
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
}

/* ---------- Oda içi 1-kontrollü etkileşimli görseller ---------- */
function seededNormals(seed, count) {
  var out = [], s = seed >>> 0;
  function rnd() { s = (s * 1664525 + 1013904223) >>> 0; return (s + 0.5) / 4294967296; }
  for (var i = 0; i < count; i += 2) {
    var u1 = Math.max(1e-7, rnd()), u2 = rnd();
    var r = Math.sqrt(-2 * Math.log(u1)), th = 2 * Math.PI * u2;
    out.push(r * Math.cos(th));
    if (i + 1 < count) out.push(r * Math.sin(th));
  }
  return out;
}
var BM_Z = seededNormals(20261219, 450);
var OU_Z = [0, 1, 2, 3, 4].map(function (k) { return seededNormals(7711 + k * 97, 220); });
// Room1FlowDiffeomorphism in samples/manim_scenes.py uses a 14-unit frame.
// X coordinates below are offsets from the source and destination centers.
var FLOW = { left: -4.2, right: 4.1, middle: -0.25, top: 1.05, bottom: -1.55 };
var SAMP_PTS = (function () {
  var z = seededNormals(90210, 120), out = [];
  for (var i = 2; i < 48; i++) {
    var sx = z[i * 2] * 0.5, sy = FLOW.middle + z[i * 2 + 1] * 0.5;
    var island = sy >= FLOW.middle ? FLOW.top : FLOW.bottom;
    var ang = (i / 48) * Math.PI * 2;
    var tx = Math.cos(ang) * 0.54 + z[(i * 2 + 17) % 120] * 0.12;
    var ty = island + Math.sin(ang) * 0.33 + z[(i * 2 + 31) % 120] * 0.105;
    out.push({ sx: sx, sy: sy, tx: tx, ty: ty });
  }
  // Draw the two highlighted paths last, using the video's exact endpoints.
  out.push({ sx: 0.15, sy: 0.18, tx: -0.12, ty: 1.24, color: '#E5A83B' });
  out.push({ sx: 0.12, sy: -0.58, tx: -0.15, ty: -1.32, color: '#3EC283' });
  return out;
})();

var KNOWN_VISUALS = {
  sampling_space: true,
  quantum_barrier: true,
  flow_field: true,
  euler_step: true,
  brownian_scale: true,
  ou_equilibrium: true
};

/* Zero-eval safe ASCII math expression evaluator (mirrors compiler.eval_safe_math_expr) */
var SAFE_MATH_FUNCS = {
  sin: [1, Math.sin],
  cos: [1, Math.cos],
  tan: [1, Math.tan],
  exp: [1, function (v) { return Math.exp(Math.max(-60, Math.min(60, v))); }],
  log: [1, function (v) { return v > 0 ? Math.log(v) : NaN; }],
  ln: [1, function (v) { return v > 0 ? Math.log(v) : NaN; }],
  sqrt: [1, function (v) { return v >= 0 ? Math.sqrt(v) : NaN; }],
  abs: [1, Math.abs],
  min: [2, Math.min],
  max: [2, Math.max],
  pow: [2, function (a, b) { return Math.pow(a, Math.max(-50, Math.min(50, b))); }],
  clamp: [3, function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }]
};
function tokenizeMathExpr(expr) {
  if (typeof expr !== 'string' || !expr || expr.length > 240) return null;
  var toks = [], pos = 0, re = /\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([a-zA-Z_][a-zA-Z0-9_]*)|([+\-*/^(),]))/y;
  while (pos < expr.length) {
    re.lastIndex = pos;
    var m = re.exec(expr);
    if (!m) return null;
    pos = re.lastIndex;
    if (m[1] !== undefined) toks.push(['num', parseFloat(m[1])]);
    else if (m[2] !== undefined) {
      if (m[2] !== 'x' && m[2] !== 'p' && m[2] !== 'pi' && m[2] !== 'e' && !SAFE_MATH_FUNCS[m[2]]) return null;
      toks.push(['id', m[2]]);
    } else toks.push(['op', m[3]]);
    if (toks.length > 160) return null;
  }
  return toks;
}
function evalSafeMathTokens(toks, xVal, pVal) {
  if (!toks || !toks.length) return NaN;
  var idx = 0, depth = 0;
  function peek() { return idx < toks.length ? toks[idx] : null; }
  function next() { return toks[idx++]; }
  function parseExpr() {
    var v = parseTerm();
    while (peek() && peek()[0] === 'op' && (peek()[1] === '+' || peek()[1] === '-')) {
      var op = next()[1], r = parseTerm();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseTerm() {
    var v = parsePow();
    while (peek() && peek()[0] === 'op' && (peek()[1] === '*' || peek()[1] === '/')) {
      var op = next()[1], r = parsePow();
      v = op === '*' ? v * r : (Math.abs(r) < 1e-12 ? NaN : v / r);
    }
    return v;
  }
  function parsePow() {
    var base = parseUnary();
    if (peek() && peek()[0] === 'op' && peek()[1] === '^') {
      next();
      var ex = parsePow();
      if (!isFinite(ex) || Math.abs(ex) > 50) return NaN;
      return Math.pow(base, ex);
    }
    return base;
  }
  function parseUnary() {
    if (peek() && peek()[0] === 'op' && (peek()[1] === '+' || peek()[1] === '-')) {
      var op = next()[1], v = parseUnary();
      return op === '-' ? -v : v;
    }
    return parsePrimary();
  }
  function parsePrimary() {
    var t = peek();
    if (!t) return NaN;
    if (t[0] === 'num') { next(); return t[1]; }
    if (t[0] === 'id') {
      var name = next()[1];
      if (name === 'x') return xVal;
      if (name === 'p') return pVal;
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;
      var fnDef = SAFE_MATH_FUNCS[name];
      if (!fnDef || !peek() || peek()[0] !== 'op' || peek()[1] !== '(') return NaN;
      next();
      if (++depth > 6) return NaN;
      var args = [parseExpr()];
      while (peek() && peek()[0] === 'op' && peek()[1] === ',') { next(); args.push(parseExpr()); }
      if (!peek() || peek()[0] !== 'op' || peek()[1] !== ')') return NaN;
      next(); depth--;
      if (args.length !== fnDef[0]) return NaN;
      return fnDef[1].apply(null, args);
    }
    if (t[0] === 'op' && t[1] === '(') {
      next();
      if (++depth > 6) return NaN;
      var val = parseExpr();
      if (!peek() || peek()[0] !== 'op' || peek()[1] !== ')') return NaN;
      next(); depth--;
      return val;
    }
    return NaN;
  }
  var res = parseExpr();
  return idx === toks.length ? res : NaN;
}

/* ---------- 2D Vector Schematic Animator (BitLemon / Tech with Nikola spatial engine) ---------- */
var SCH_TONE_HEX = {
  neutral: '#ECEBE6',
  accent: '#E5A83B',
  ok: '#3EC283',
  warn: '#E5A83B',
  bad: '#E25550',
  muted: '#78766F',
  p1: '#4DB8FF',
  p2: '#E5A83B',
  p3: '#3EC283',
  p4: '#EC6F8C'
};
var SCH = {
  spec: null,
  snapsBefore: [],
  snapsAfter: [],
  stepIdx: 0,
  playing: false,
  resumeAfterAsk: false,
  askSolved: {},
  askFirstTry: {},
  phaseTimers: [],
  rafIds: [],
  playTimer: null,
  ro: null,
  activeArrows: []
};

function stopSchematicTimers() {
  SCH.phaseTimers.forEach(function (t) { clearTimeout(t); });
  SCH.phaseTimers = [];
  SCH.rafIds.forEach(function (id) { cancelAnimationFrame(id); });
  SCH.rafIds = [];
  if (SCH.playTimer) { clearTimeout(SCH.playTimer); SCH.playTimer = null; }
}
function stopSchematicPlayback() {
  stopSchematicTimers();
  SCH.playing = false;
  SCH.resumeAfterAsk = false;
  updateSchematicPlayUI();
}
function updateSchematicPlayUI() {
  var pb = $('schPlayBtn');
  if (pb) {
    pb.textContent = SCH.playing ? '❚❚ Pause' : '▶ Play';
    pb.classList.toggle('playing', SCH.playing);
  }
  var prev = $('schPrevBtn'), next = $('schNextBtn');
  var maxIdx = SCH.spec ? Math.max(0, SCH.spec.steps.length - 1) : 0;
  if (prev) prev.disabled = SCH.stepIdx <= 0;
  if (next) next.disabled = SCH.stepIdx >= maxIdx;
}

function cloneSchState(st) {
  return JSON.parse(JSON.stringify(st));
}
function buildSchematicBaseState(spec) {
  var els = {};
  Object.keys(spec.elements).forEach(function (eid) {
    var el = spec.elements[eid];
    if (el.type === 'strip') {
      els[eid] = {
        type: 'strip', state: 'idle',
        segs: el.segs.map(function (s) {
          return { id: s.id, label: s.label, value: s.value, w: s.w || 1, tone: s.tone || 'neutral', state: s.state || 'idle' };
        })
      };
    } else if (el.type === 'table') {
      els[eid] = {
        type: 'table', state: 'idle',
        rows: el.rows.map(function (rw) {
          return {
            state: 'idle', tone: 'neutral',
            cells: rw.map(function (cv) { return { value: cv, tone: 'neutral', state: 'idle' }; })
          };
        })
      };
    } else if (el.type === 'slots') {
      var arr = [];
      for (var i = 0; i < el.count; i++) arr.push({ value: '', tone: 'neutral', state: 'idle' });
      (el.initial || []).forEach(function (it) {
        if (it.slot >= 0 && it.slot < el.count) {
          arr[it.slot] = { value: it.value || '', tone: it.tone || 'neutral', state: it.state || 'idle' };
        }
      });
      els[eid] = { type: 'slots', state: 'idle', slots: arr };
    } else if (el.type === 'meter') {
      els[eid] = {
        type: 'meter', state: 'idle',
        value: el.value, max: el.max, unit: el.unit || '', tone: el.tone || 'ok',
        history: el.history ? [el.value] : []
      };
    }
  });
  var links = {};
  (spec.links || []).forEach(function (lk) { links[lk.id] = 'on'; });
  return { els: els, links: links, focus: [] };
}

function resolveSchAnchorRef(st, anchor) {
  if (!anchor) return null;
  var parts = String(anchor).split('.');
  var el = st.els[parts[0]];
  if (!el) return null;
  if (parts.length === 1) return { kind: 'element', elId: parts[0], obj: el };
  if (el.type === 'strip' && parts.length === 2) {
    for (var i = 0; i < el.segs.length; i++) {
      if (el.segs[i].id === parts[1]) return { kind: 'seg', elId: parts[0], obj: el.segs[i] };
    }
  } else if (el.type === 'slots' && parts.length === 2 && parts[1].charAt(0) === 's') {
    var si = parseInt(parts[1].slice(1), 10);
    if (si >= 0 && si < el.slots.length) return { kind: 'slot', elId: parts[0], obj: el.slots[si] };
  } else if (el.type === 'table' && parts[1].charAt(0) === 'r') {
    var ri = parseInt(parts[1].slice(1), 10);
    if (ri >= 0 && ri < el.rows.length) {
      if (parts.length === 2) return { kind: 'row', elId: parts[0], obj: el.rows[ri] };
      if (parts.length === 3 && parts[2].charAt(0) === 'c') {
        var ci = parseInt(parts[2].slice(1), 10);
        if (ci >= 0 && ci < el.rows[ri].cells.length) return { kind: 'cell', elId: parts[0], obj: el.rows[ri].cells[ci] };
      }
    }
  }
  return null;
}

function clearTransientStates(st) {
  Object.keys(st.els).forEach(function (eid) {
    var el = st.els[eid];
    if (el.state === 'fault') el.state = 'idle';
    if (el.type === 'strip') el.segs.forEach(function (s) { if (s.state === 'fault' || s.state === 'active') s.state = 'idle'; });
    if (el.type === 'table') el.rows.forEach(function (rw) {
      if (rw.state === 'fault' || rw.state === 'active') rw.state = 'idle';
      rw.cells.forEach(function (c) { if (c.state === 'fault' || c.state === 'active') c.state = 'idle'; });
    });
    if (el.type === 'slots') el.slots.forEach(function (s) { if (s.state === 'fault' || s.state === 'active') s.state = 'idle'; });
  });
  Object.keys(st.links).forEach(function (lid) { if (st.links[lid] === 'pulse') st.links[lid] = 'on'; });
}

function applySchOp(st, op, opts) {
  opts = opts || {};
  if (op.op === 'focus') {
    st.focus = (op.targets || []).slice();
  } else if (op.op === 'link') {
    if (st.links[op.id] !== undefined) st.links[op.id] = op.state || 'on';
  } else if (op.op === 'meter') {
    var m = st.els[op.target];
    if (m && m.type === 'meter') {
      m.value = op.value;
      if (op.tone) m.tone = op.tone;
      if (m.history && !opts.skipHistory) m.history.push(op.value);
    }
  } else if (op.op === 'set') {
    var ref = resolveSchAnchorRef(st, op.target);
    if (ref && ref.obj) {
      if (op.value !== undefined) ref.obj.value = op.value;
      if (op.tone !== undefined) ref.obj.tone = op.tone;
      if (op.state !== undefined) ref.obj.state = op.state;
    }
  } else if (op.op === 'send') {
    if (op.merge) {
      var sRef = resolveSchAnchorRef(st, op.from);
      var dRef = resolveSchAnchorRef(st, op.to);
      var txt = op.text || (sRef && sRef.obj && sRef.obj.value) || '';
      if (dRef && dRef.obj) {
        dRef.obj.value = txt;
        if (op.tone) dRef.obj.tone = op.tone;
        dRef.obj.state = 'active';
      }
    }
  } else if (op.op === 'transfer') {
    var fRef = resolveSchAnchorRef(st, op.from);
    var tRef = resolveSchAnchorRef(st, op.to);
    if (fRef && fRef.obj && tRef && tRef.obj) {
      var val = opts.carriedValue != null ? opts.carriedValue : (fRef.obj.value || '');
      var tn = op.tone || (opts.carriedTone != null ? opts.carriedTone : (fRef.obj.tone || 'neutral'));
      if (!opts.landOnly) {
        fRef.obj.value = '';
        fRef.obj.tone = 'neutral';
        fRef.obj.state = 'idle';
      }
      if (!opts.liftOnly) {
        tRef.obj.value = val;
        tRef.obj.tone = tn;
        tRef.obj.state = 'active';
      }
    }
  }
}

function computeSchematicSnapshots(spec) {
  var before = [], after = [];
  var cur = buildSchematicBaseState(spec);
  (spec.steps || []).forEach(function (step, idx) {
    if (idx > 0) clearTransientStates(cur);
    before.push(cloneSchState(cur));
    var next = cloneSchState(cur);
    [1, 2, 3].forEach(function (ph) {
      (step.ops || []).forEach(function (op) {
        if ((op.p || 1) === ph) applySchOp(next, op);
      });
    });
    after.push(next);
    cur = cloneSchState(next);
  });
  return { before: before, after: after };
}

function schematicHasSideRail(spec) {
  var links = spec.links || [];
  if (!links.length) return false;
  var rowOf = {};
  (spec.layout || []).forEach(function (row, rIdx) {
    row.forEach(function (eid) { rowOf[eid] = rIdx; });
  });
  return links.some(function (lk) {
    var f = String(lk.from || '').split('.')[0];
    var t = String(lk.to || '').split('.')[0];
    return rowOf[f] != null && rowOf[t] != null && Math.abs(rowOf[f] - rowOf[t]) >= 2;
  });
}

function buildSchematicDOM(spec) {
  var stage = $('schStage'), grid = $('schGrid'), ov = $('schOverlay');
  if (!stage || !grid || !ov) return;
  stage.classList.toggle('has-rail', schematicHasSideRail(spec));
  grid.textContent = '';
  ov.textContent = '';

  (spec.layout || []).forEach(function (rowIds, rIdx) {
    var rowEl = document.createElement('div');
    rowEl.className = 'sch-row';
    rowEl.style.setProperty('--cols', String(rowIds.length));
    rowEl.dataset.rowIdx = String(rIdx);
    rowIds.forEach(function (eid) {
      var el = spec.elements[eid];
      var card = document.createElement('div');
      card.className = 'sch-el';
      card.dataset.elId = eid;
      card.dataset.anchor = eid;
      var head = document.createElement('div');
      head.className = 'sch-el-head';
      head.innerHTML = '<span class="sch-el-title">' + esc(el.title) + '</span>';
      card.appendChild(head);

      if (el.type === 'strip') {
        var segs = document.createElement('div');
        segs.className = 'sch-segs';
        el.segs.forEach(function (sg) {
          var s = document.createElement('div');
          s.className = 'sch-seg t-' + (sg.tone || 'neutral');
          s.style.setProperty('--w', String(sg.w || 1));
          s.dataset.anchor = eid + '.' + sg.id;
          s.innerHTML = '<span class="sch-seg-l">' + esc(sg.label) + '</span><span class="sch-seg-v">' + esc(sg.value) + '</span>';
          segs.appendChild(s);
        });
        card.appendChild(segs);
      } else if (el.type === 'table') {
        var tbl = document.createElement('table');
        tbl.className = 'sch-tbl';
        var thead = '<thead><tr>' + el.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead>';
        var tbody = '<tbody>' + el.rows.map(function (rw, ri) {
          return '<tr data-anchor="' + esc(eid + '.r' + ri) + '">' + rw.map(function (cv, ci) {
            return '<td data-anchor="' + esc(eid + '.r' + ri + '.c' + ci) + '">' + esc(cv) + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody>';
        tbl.innerHTML = thead + tbody;
        card.appendChild(tbl);
      } else if (el.type === 'slots') {
        var slGrid = document.createElement('div');
        slGrid.className = 'sch-slots';
        slGrid.style.setProperty('--scols', String(el.cols || Math.min(el.count, 8)));
        var pref = el.prefix != null ? el.prefix : 'F';
        for (var i = 0; i < el.count; i++) {
          var sl = document.createElement('div');
          sl.className = 'sch-slot empty t-neutral';
          sl.dataset.anchor = eid + '.s' + i;
          sl.innerHTML = (el.index !== false ? '<span class="sch-slot-idx">' + esc(pref + i) + '</span>' : '') +
            '<span class="sch-slot-val">—</span>';
          slGrid.appendChild(sl);
        }
        card.appendChild(slGrid);
      } else if (el.type === 'meter') {
        var mb = document.createElement('div');
        mb.className = 'sch-meter t-' + (el.tone || 'ok');
        var uFmt = formatSchUnit(el.unit);
        mb.innerHTML =
          '<div class="sch-m-top"><span class="sch-m-val">0</span><span class="sch-m-max">max ' + esc(el.max) + esc(uFmt) + '</span></div>' +
          '<div class="sch-m-track"><div class="sch-m-fill" style="width:0%"></div></div>' +
          (el.history ? '<svg class="sch-spark" viewBox="0 0 180 32" preserveAspectRatio="none" aria-hidden="true"></svg>' : '');
        card.appendChild(mb);
      }
      rowEl.appendChild(card);
    });
    grid.appendChild(rowEl);
  });

  if (SCH.ro) { try { SCH.ro.disconnect(); } catch (e) { /* yok */ } }
  if (window.ResizeObserver) {
    SCH.ro = new ResizeObserver(function () {
      if (roomVisSpec && roomVisSpec.kind === 'schematic' && !$('rmSchematic').hidden) {
        updateSchematicRowStacking();
        drawSchematicOverlay(SCH.activeArrows);
      }
    });
    SCH.ro.observe(stage);
  }
  updateSchematicRowStacking();
}

function updateSchematicRowStacking() {
  var stage = $('schStage'), grid = $('schGrid');
  if (!stage || !grid || !SCH.spec) return;
  var cs = getComputedStyle(stage);
  var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  var usableW = Math.max(220, stage.clientWidth - padX);
  var rows = grid.querySelectorAll('.sch-row');
  rows.forEach(function (rowEl, rIdx) {
    var rowIds = (SCH.spec.layout || [])[rIdx] || [];
    if (rowIds.length <= 1) { rowEl.classList.remove('stacked'); return; }
    var sumMin = 0;
    rowIds.forEach(function (eid) {
      var el = SCH.spec.elements[eid];
      if (!el) return;
      if (el.type === 'strip') {
        var wu = el.segs.reduce(function (a, s) { return a + (s.w || 1); }, 0);
        sumMin += Math.max(118, wu * 58);
      } else if (el.type === 'table') {
        sumMin += Math.max(132, el.cols.length * 46);
      } else if (el.type === 'slots') {
        sumMin += Math.max(138, (el.cols || 4) * 35);
      } else {
        sumMin += 140;
      }
    });
    var shouldStack = (sumMin + (rowIds.length - 1) * 10) > usableW;
    rowEl.classList.toggle('stacked', shouldStack);
  });
}

function formatSchUnit(u) {
  if (!u) return '';
  return /^[\d\p{L}]/u.test(u) ? (' ' + u) : u;
}
function setToneClass(node, tone) {
  if (!node) return;
  var cls = String(node.className || '').replace(/\bt-[a-z0-9]+\b/g, '').trim();
  node.className = (cls ? cls + ' ' : '') + 't-' + (tone || 'neutral');
}
function setStateClass(node, st) {
  if (!node) return;
  node.classList.remove('st-idle', 'st-active', 'st-dim', 'st-fault');
  if (st && st !== 'idle') node.classList.add('st-' + st);
}

function applySchematicStateToDOM(st, landTargets) {
  var grid = $('schGrid');
  if (!grid || !st || !SCH.spec) return;
  var hasFocus = st.focus && st.focus.length > 0;
  var focusSet = {};
  (st.focus || []).forEach(function (id) { focusSet[id] = true; });
  var busy = schematicBusyElements(SCH.spec.steps[SCH.stepIdx]);
  var landSet = {};
  (landTargets || []).forEach(function (a) { landSet[a] = true; });

  Object.keys(st.els).forEach(function (eid) {
    var el = st.els[eid];
    var card = grid.querySelector('.sch-el[data-el-id="' + eid + '"]');
    if (!card) return;
    card.classList.toggle('dimmed', hasFocus && !focusSet[eid] && !busy[eid]);
    setStateClass(card, el.state);

    if (el.type === 'strip') {
      el.segs.forEach(function (sg) {
        var ak = eid + '.' + sg.id;
        var n = card.querySelector('[data-anchor="' + ak + '"]');
        if (!n) return;
        setToneClass(n, sg.tone);
        setStateClass(n, sg.state);
        var ve = n.querySelector('.sch-seg-v');
        if (ve) ve.textContent = sg.value;
        if (landSet[ak]) { n.classList.remove('flash-land'); void n.offsetWidth; n.classList.add('flash-land'); }
      });
    } else if (el.type === 'table') {
      el.rows.forEach(function (rw, ri) {
        var rk = eid + '.r' + ri;
        var tr = card.querySelector('tr[data-anchor="' + rk + '"]');
        if (tr) {
          setToneClass(tr, rw.tone || 'accent');
          setStateClass(tr, rw.state);
        }
        rw.cells.forEach(function (cv, ci) {
          var ck = rk + '.c' + ci;
          var td = card.querySelector('td[data-anchor="' + ck + '"]');
          if (!td) return;
          var cellTone = (cv.tone && cv.tone !== 'neutral') ? cv.tone : ((rw.tone && rw.tone !== 'neutral') ? rw.tone : 'neutral');
          setToneClass(td, cellTone);
          setStateClass(td, cv.state);
          td.textContent = cv.value;
        });
      });
    } else if (el.type === 'slots') {
      el.slots.forEach(function (sl, si) {
        var ak = eid + '.s' + si;
        var n = card.querySelector('[data-anchor="' + ak + '"]');
        if (!n) return;
        var empty = !sl.value;
        n.classList.toggle('empty', empty);
        setToneClass(n, empty ? 'neutral' : sl.tone);
        setStateClass(n, sl.state);
        var ve = n.querySelector('.sch-slot-val');
        if (ve) ve.textContent = empty ? '—' : sl.value;
        if (landSet[ak]) { n.classList.remove('flash-land'); void n.offsetWidth; n.classList.add('flash-land'); }
      });
    } else if (el.type === 'meter') {
      var mb = card.querySelector('.sch-meter');
      if (mb) {
        setToneClass(mb, el.tone);
        var valEl = mb.querySelector('.sch-m-val');
        var fill = mb.querySelector('.sch-m-fill');
        var pct = el.max > 0 ? Math.max(0, Math.min(100, (el.value / el.max) * 100)) : 0;
        var vStr = String(Number(el.value.toFixed(2)));
        if (valEl) valEl.textContent = vStr + formatSchUnit(el.unit);
        if (fill) fill.style.width = pct.toFixed(1) + '%';
        var spark = mb.querySelector('.sch-spark');
        if (spark && el.history && el.history.length) {
          var hist = el.history;
          var W = 180, H = 32, padY = 4;
          var col = SCH_TONE_HEX[el.tone] || '#3EC283';
          var pts = hist.map(function (hv, idx) {
            var x = hist.length === 1 ? W * 0.5 : (idx / (hist.length - 1)) * (W - 8) + 4;
            var y = H - padY - (Math.max(0, Math.min(1, hv / el.max)) * (H - padY * 2));
            return [x, y];
          });
          var poly = pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
          var area = pts.length > 1
            ? ('M ' + pts[0][0].toFixed(1) + ',' + (H - 1) + ' ' + pts.map(function (p) { return 'L ' + p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + ' L ' + pts[pts.length - 1][0].toFixed(1) + ',' + (H - 1) + ' Z')
            : '';
          var last = pts[pts.length - 1];
          spark.innerHTML =
            '<line x1="0" y1="' + (H - 1) + '" x2="' + W + '" y2="' + (H - 1) + '" stroke="rgba(244,243,239,.1)" stroke-width="1"/>' +
            (area ? '<path d="' + area + '" fill="' + col + '" fill-opacity="0.14"/>' : '') +
            (pts.length > 1 ? '<polyline points="' + poly + '" fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linejoin="miter"/>' : '') +
            '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="3" fill="' + col + '"/>';
        }
      }
    }
  });
}

function getAnchorBox(anchor) {
  var stage = $('schStage'), grid = $('schGrid');
  if (!stage || !grid) return null;
  var node = grid.querySelector('[data-anchor="' + anchor + '"]');
  if (!node) return null;
  var sr = stage.getBoundingClientRect();
  var nr = node.getBoundingClientRect();
  if (!sr.width || !nr.width) return null;
  var card = node.closest ? node.closest('.sch-el') : null;
  var cr = card ? card.getBoundingClientRect() : nr;
  return {
    anchor: anchor,
    isTableRow: node.tagName === 'TR',
    x: nr.left - sr.left,
    y: nr.top - sr.top,
    w: nr.width,
    h: nr.height,
    cx: (nr.left - sr.left) + nr.width / 2,
    cy: (nr.top - sr.top) + nr.height / 2,
    right: (nr.left - sr.left) + nr.width,
    bottom: (nr.top - sr.top) + nr.height,
    cardX: cr.left - sr.left,
    cardY: cr.top - sr.top,
    cardRight: (cr.left - sr.left) + cr.width,
    cardBottom: (cr.top - sr.top) + cr.height,
    stageW: sr.width,
    stageH: sr.height
  };
}

function buildOrthogonalPathD(fromBox, toBox, opts) {
  opts = opts || {};
  if (!fromBox || !toBox) return '';
  var laneOffset = opts.laneOffset || 0;
  if (opts.sideRail) {
    var railX = Math.max(fromBox.right, toBox.right) + 22;
    railX = Math.min(fromBox.stageW - 14, railX);
    return 'M ' + fromBox.right.toFixed(1) + ' ' + fromBox.cy.toFixed(1) +
      ' L ' + railX.toFixed(1) + ' ' + fromBox.cy.toFixed(1) +
      ' L ' + railX.toFixed(1) + ' ' + toBox.cy.toFixed(1) +
      ' L ' + toBox.right.toFixed(1) + ' ' + toBox.cy.toFixed(1);
  }
  if (opts.pathBoxes && opts.pathBoxes.length) {
    var all = [fromBox].concat(opts.pathBoxes).concat([toBox]);
    var segs = ['M ' + all[0].cx.toFixed(1) + ' ' + all[0].cy.toFixed(1)];
    for (var i = 1; i < all.length; i++) {
      var prev = all[i - 1], nxt = all[i];
      var my = (prev.cy + nxt.cy) / 2;
      segs.push('L ' + prev.cx.toFixed(1) + ' ' + my.toFixed(1));
      segs.push('L ' + nxt.cx.toFixed(1) + ' ' + my.toFixed(1));
      segs.push('L ' + nxt.cx.toFixed(1) + ' ' + nxt.cy.toFixed(1));
    }
    return segs.join(' ');
  }
  // Same-row horizontal two-way bus (RAM -> Swap rides TOP gutter above card header; Swap -> RAM rides BOTTOM gutter below card!)
  if (Math.abs(fromBox.cy - toBox.cy) < 42) {
    var leftToRight = toBox.cx >= fromBox.cx;
    if (leftToRight) {
      var topY = Math.max(5, Math.min(fromBox.cardY, toBox.cardY) - 12 - laneOffset * 6);
      return 'M ' + fromBox.cx.toFixed(1) + ' ' + fromBox.y.toFixed(1) +
        ' L ' + fromBox.cx.toFixed(1) + ' ' + topY.toFixed(1) +
        ' L ' + toBox.cx.toFixed(1) + ' ' + topY.toFixed(1) +
        ' L ' + toBox.cx.toFixed(1) + ' ' + toBox.y.toFixed(1);
    }
    var botY = Math.min(fromBox.stageH - 6, Math.max(fromBox.cardBottom, toBox.cardBottom) + 12 + laneOffset * 6);
    return 'M ' + fromBox.cx.toFixed(1) + ' ' + fromBox.bottom.toFixed(1) +
      ' L ' + fromBox.cx.toFixed(1) + ' ' + botY.toFixed(1) +
      ' L ' + toBox.cx.toFixed(1) + ' ' + botY.toFixed(1) +
      ' L ' + toBox.cx.toFixed(1) + ' ' + toBox.bottom.toFixed(1);
  }
  // Targeting a table row from above/below: route cleanly along outer left edge of table card so numbers stay 100% unobstructed!
  if (toBox.isTableRow) {
    var fromAbove = fromBox.cy < toBox.cy;
    var syT = fromAbove ? fromBox.bottom : fromBox.y;
    var gutterY = fromAbove ? Math.min(toBox.cardY - 10, syT + 12) : Math.max(toBox.cardBottom + 10, syT - 12);
    var enterLeft = toBox.cardX > 10;
    var sideX = enterLeft ? (toBox.cardX - 8) : (toBox.cardRight + 8);
    var endX = enterLeft ? toBox.x : toBox.right;
    return 'M ' + fromBox.cx.toFixed(1) + ' ' + syT.toFixed(1) +
      ' L ' + fromBox.cx.toFixed(1) + ' ' + gutterY.toFixed(1) +
      ' L ' + sideX.toFixed(1) + ' ' + gutterY.toFixed(1) +
      ' L ' + sideX.toFixed(1) + ' ' + toBox.cy.toFixed(1) +
      ' L ' + endX.toFixed(1) + ' ' + toBox.cy.toFixed(1);
  }
  // Downward or upward orthogonal Manhattan route through clean inter-row gutter
  var goingDown = toBox.cy > fromBox.cy;
  var sy = goingDown ? fromBox.bottom : fromBox.y;
  var ey = goingDown ? toBox.y : toBox.bottom;
  var midY = goingDown ? Math.min(toBox.cardY - 10, sy + 13) : Math.max(toBox.cardBottom + 10, sy - 13);
  if (Math.abs(ey - sy) < 44) midY = (sy + ey) / 2;
  return 'M ' + fromBox.cx.toFixed(1) + ' ' + sy.toFixed(1) +
    ' L ' + fromBox.cx.toFixed(1) + ' ' + midY.toFixed(1) +
    ' L ' + toBox.cx.toFixed(1) + ' ' + midY.toFixed(1) +
    ' L ' + toBox.cx.toFixed(1) + ' ' + ey.toFixed(1);
}

function svgEl(tag, attrs) {
  var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, String(attrs[k])); });
  return n;
}

function drawSchematicOverlay(staticTraces) {
  var ov = $('schOverlay'), stage = $('schStage');
  if (!ov || !stage || !SCH.spec) return;
  var sr = stage.getBoundingClientRect();
  if (!sr.width) return;
  ov.setAttribute('viewBox', '0 0 ' + sr.width.toFixed(1) + ' ' + sr.height.toFixed(1));
  ov.textContent = '';

  // Defs: crisp arrowheads per tone
  var defs = svgEl('defs');
  Object.keys(SCH_TONE_HEX).forEach(function (tn) {
    var mk = svgEl('marker', {
      id: 'sch-arr-' + tn, viewBox: '0 0 8 8', refX: '7', refY: '4',
      markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse'
    });
    mk.appendChild(svgEl('path', { d: 'M 0 1 L 8 4 L 0 7 z', fill: SCH_TONE_HEX[tn] }));
    defs.appendChild(mk);
  });
  ov.appendChild(defs);

  var curStep = SCH.spec.steps[SCH.stepIdx];
  var stSnap = curStep && curStep.ask && !SCH.askSolved[SCH.stepIdx]
    ? schematicAskState(curStep, SCH.snapsBefore[SCH.stepIdx])
    : SCH.snapsAfter[SCH.stepIdx] || SCH.snapsBefore[0];
  var isRail = schematicHasSideRail(SCH.spec);

  // 1. Persistent links (e.g. emerald "UNTOUCHED" bypass rail)
  (SCH.spec.links || []).forEach(function (lk) {
    var lState = (stSnap && stSnap.links && stSnap.links[lk.id]) || 'on';
    if (lState === 'off') return;
    var fb = getAnchorBox(lk.from), tb = getAnchorBox(lk.to);
    if (!fb || !tb) return;
    var useSide = isRail && Math.abs(fb.cy - tb.cy) > 90;
    var d = buildOrthogonalPathD(fb, tb, { sideRail: useSide });
    var tn = lk.tone || 'ok';
    var col = SCH_TONE_HEX[tn] || '#3EC283';
    var g = svgEl('g', { 'data-link': lk.id });
    if (lState === 'pulse') {
      g.appendChild(svgEl('path', { d: d, fill: 'none', stroke: col, 'stroke-width': '4.5', 'stroke-opacity': '0.2' }));
    }
    var pAttrs = {
      d: d, fill: 'none', stroke: col,
      'stroke-width': lState === 'pulse' ? '1.8' : '1.3',
      'stroke-opacity': lState === 'pulse' ? '0.95' : '0.52',
      'marker-end': 'url(#sch-arr-' + tn + ')'
    };
    if (lk.style === 'dashed' || lState !== 'pulse') pAttrs['stroke-dasharray'] = '4 3';
    g.appendChild(svgEl('path', pAttrs));
    if (lk.label) {
      var lx = useSide ? Math.min(fb.stageW - 14, Math.max(fb.right, tb.right) + 22) : (fb.cx + tb.cx) / 2;
      var ly = useSide ? (fb.cy + (tb.cy - fb.cy) * 0.68) : (fb.cy + tb.cy) / 2;
      var lbl = lk.label.toUpperCase();
      var bw = lbl.length * 5.6 + 10;
      if (useSide) {
        var lg = svgEl('g', { transform: 'translate(' + lx.toFixed(1) + ',' + ly.toFixed(1) + ') rotate(-90)' });
        lg.appendChild(svgEl('rect', { x: (-bw / 2).toFixed(1), y: '-7.5', width: bw.toFixed(1), height: '15', fill: '#08090B', stroke: col, 'stroke-width': '0.9', 'stroke-opacity': '0.7' }));
        var t1 = svgEl('text', { x: '0', y: '3', 'text-anchor': 'middle', fill: col, 'font-family': '"IBM Plex Mono", monospace', 'font-size': '8.5', 'letter-spacing': '0.08em' });
        t1.textContent = lbl;
        lg.appendChild(t1);
        g.appendChild(lg);
      } else {
        g.appendChild(svgEl('rect', { x: (lx - bw / 2).toFixed(1), y: (ly - 8).toFixed(1), width: bw.toFixed(1), height: '15', fill: '#08090B', stroke: col, 'stroke-width': '0.9' }));
        var t2 = svgEl('text', { x: lx.toFixed(1), y: (ly + 2.5).toFixed(1), 'text-anchor': 'middle', fill: col, 'font-family': '"IBM Plex Mono", monospace', 'font-size': '8.5' });
        t2.textContent = lbl;
        g.appendChild(t2);
      }
    }
    ov.appendChild(g);
  });

  // 2. Static traces for paused / scrubbed step (lane-staggered so pills never collide!)
  var laneCounts = { top: 0, bot: 0 };
  var targetCounts = {};
  var pillBoxes = [];
  (staticTraces || []).forEach(function (tr) {
    var fb = getAnchorBox(tr.from), tb = getAnchorBox(tr.to);
    if (!fb || !tb) return;
    var pathBoxes = (tr.path || []).map(getAnchorBox).filter(Boolean);
    var useSide = !!tr.via && isRail && Math.abs(fb.cy - tb.cy) > 90;
    var laneOffset = 0;
    var pillFrac = 0.5;
    if (useSide) {
      pillFrac = 0.28;
    } else if (Math.abs(fb.cy - tb.cy) < 42) {
      var dirKey = tb.cx >= fb.cx ? 'top' : 'bot';
      laneOffset = laneCounts[dirKey]++;
      pillFrac = laneOffset % 2 === 0 ? 0.30 : 0.72;
    } else if (tb.isTableRow) {
      pillFrac = 0.24;
    } else {
      var tc = targetCounts[tr.to] || 0;
      targetCounts[tr.to] = tc + 1;
      if (tc > 0) pillFrac = 0.34;
      else pillFrac = 0.62;
    }
    var d = buildOrthogonalPathD(fb, tb, { sideRail: useSide, pathBoxes: pathBoxes, laneOffset: laneOffset });
    var tn = tr.tone || 'accent';
    var col = SCH_TONE_HEX[tn] || '#E5A83B';
    ov.appendChild(svgEl('path', { d: d, fill: 'none', stroke: col, 'stroke-width': '4', 'stroke-opacity': '0.14' }));
    var p = svgEl('path', {
      d: d, fill: 'none', stroke: col, 'stroke-width': '1.5', 'stroke-opacity': '0.88',
      'marker-end': 'url(#sch-arr-' + tn + ')'
    });
    ov.appendChild(p);
    if (tr.text && p.getTotalLength) {
      var len = p.getTotalLength();
      var pw = Math.max(24, tr.text.length * 6.8 + 12);
      var pt = null;
      [pillFrac, 0.5, 0.3, 0.7, 0.2, 0.8, 0.12, 0.88].some(function (fr) {
        var q = p.getPointAtLength(len * fr);
        var clash = pillBoxes.some(function (b) { return Math.abs(b.x - q.x) < (b.w + pw) / 2 + 2 && Math.abs(b.y - q.y) < 20; });
        if (!pt || !clash) pt = q;
        return !clash;
      });
      pillBoxes.push({ x: pt.x, y: pt.y, w: pw });
      var pg = svgEl('g', { transform: 'translate(' + pt.x.toFixed(1) + ',' + pt.y.toFixed(1) + ')' });
      pg.appendChild(svgEl('rect', { x: (-pw / 2).toFixed(1), y: '-9', width: pw.toFixed(1), height: '18', fill: '#0D0F12', stroke: col, 'stroke-width': '1.2' }));
      var txtEl = svgEl('text', { x: '0', y: '3.5', 'text-anchor': 'middle', fill: col, 'font-family': '"IBM Plex Mono", monospace', 'font-size': '10', 'font-weight': '500' });
      txtEl.textContent = tr.text;
      pg.appendChild(txtEl);
      ov.appendChild(pg);
    }
  });
}

// Until the learner answers, an ask step may only move the focus. Its other ops
// (values, tones, arrows, meters) usually are the answer.
function schematicAskState(step, beforeState) {
  var st = cloneSchState(beforeState);
  (step.ops || []).forEach(function (op) { if (op.op === 'focus') applySchOp(st, op); });
  return st;
}

// Focus persists between steps, so it can still exclude an element this step uses.
function schematicBusyElements(step) {
  var busy = {};
  if (step && step.ask) busy[step.ask.pick] = true;
  ((step && step.ops) || []).forEach(function (op) {
    if (op.op === 'focus' || op.op === 'link' || op.state === 'dim') return;
    [op.target, op.from, op.to].forEach(function (a) { if (a) busy[a.split('.')[0]] = true; });
  });
  return busy;
}

function schematicStepReveals(step) {
  return (step.ops || []).some(function (op) { return op.op !== 'focus'; });
}

// Learner-facing name for an anchor; ids such as "r2" or "sev" mean nothing to them.
function schematicAnchorLabel(spec, anchor) {
  var parts = String(anchor || '').split('.'), el = spec.elements[parts[0]];
  if (!el || parts.length < 2) return (el && el.title) || '';
  if (el.type === 'strip') {
    var sg = el.segs.filter(function (s) { return s.id === parts[1]; })[0] || {};
    return sg.label || sg.value || el.title;
  }
  var n = parseInt(parts[1].slice(1), 10);
  if (el.type === 'table') return (el.rows[n] || []).filter(Boolean)[0] || ('row ' + (n + 1));
  var init = (el.initial || []).filter(function (s) { return s.slot === n; })[0];
  return (init && init.value) || (el.prefix || '') + n;
}

function collectStepTraces(step, beforeState) {
  var sim = cloneSchState(beforeState);
  var out = [];
  [1, 2, 3].forEach(function (ph) {
    (step.ops || []).forEach(function (op) {
      if ((op.p || 1) !== ph) return;
      if (op.op === 'send' || op.op === 'transfer') {
        var sRef = resolveSchAnchorRef(sim, op.from);
        var txt = op.text || (sRef && sRef.obj && sRef.obj.value) || '';
        var tn = op.tone || (sRef && sRef.obj && sRef.obj.tone) || 'accent';
        out.push({ from: op.from, to: op.to, text: txt, tone: tn, via: op.via || '', path: op.path || null });
      }
      applySchOp(sim, op);
    });
  });
  return out;
}

function clearAskPickers() {
  var grid = $('schGrid');
  if (!grid) return;
  grid.querySelectorAll('.sch-pickable,.sch-pick-ok,.sch-pick-wrong').forEach(function (n) {
    n.classList.remove('sch-pickable', 'sch-pick-ok', 'sch-pick-wrong');
    n.removeAttribute('tabindex');
    n.removeAttribute('role');
    n.onclick = null;
    n.onkeydown = null;
  });
  grid.querySelectorAll('.sch-tbl.pick-mode').forEach(function (t) { t.classList.remove('pick-mode'); });
}

function firstUnsolvedAskIdx() {
  if (!SCH.spec) return -1;
  for (var i = 0; i < SCH.spec.steps.length; i++) {
    if (SCH.spec.steps[i].ask && !SCH.askSolved[i]) return i;
  }
  return -1;
}

function setupAskInteraction(stepIdx) {
  clearAskPickers();
  var bar = $('schAskBar'), msg = $('schAskMsg'), tag = $('schAskTag'), rev = $('schRevealBtn');
  var step = SCH.spec && SCH.spec.steps[stepIdx];
  if (!bar || !step || !step.ask) {
    if (bar) bar.hidden = true;
    return;
  }
  var ask = step.ask;
  if (SCH.askSolved[stepIdx]) {
    bar.hidden = false;
    bar.className = 'sch-askbar ok';
    tag.textContent = 'CHECKED';
    msg.textContent = 'Target verified: ' + schematicAnchorLabel(SCH.spec, ask.answer) + '.';
    if (rev) rev.hidden = true;
    return;
  }
  bar.hidden = false;
  bar.className = 'sch-askbar';
  tag.textContent = 'PREDICT · CLICK';
  msg.textContent = 'Click your predicted target inside ' + (SCH.spec.elements[ask.pick].title || ask.pick) + ' to unlock the reveal.';
  if (rev) rev.hidden = false;

  var grid = $('schGrid');
  var card = grid && grid.querySelector('.sch-el[data-el-id="' + ask.pick + '"]');
  if (!card) return;
  var elType = SCH.spec.elements[ask.pick].type;
  var targets = [];
  if (elType === 'slots') targets = [].slice.call(card.querySelectorAll('.sch-slot[data-anchor]'));
  else if (elType === 'strip') targets = [].slice.call(card.querySelectorAll('.sch-seg[data-anchor]'));
  else if (elType === 'table') {
    var tbl = card.querySelector('.sch-tbl');
    if (tbl) tbl.classList.add('pick-mode');
    targets = [].slice.call(card.querySelectorAll('tbody tr[data-anchor]'));
  }

  function finishAsk(revealed) {
    SCH.askSolved[stepIdx] = true;
    clearAskPickers();
    var reveals = schematicStepReveals(step);
    if (reveals) {
      SCH.playing = !!SCH.resumeAfterAsk;
      SCH.resumeAfterAsk = false;
      goToSchematicStep(stepIdx, true);
    }
    var ansNode = grid.querySelector('[data-anchor="' + ask.answer + '"]');
    if (ansNode) ansNode.classList.add('sch-pick-ok');
    bar.className = 'sch-askbar ok';
    tag.textContent = revealed ? 'REVEALED' : 'CORRECT';
    msg.textContent = revealed
      ? ('Target: ' + schematicAnchorLabel(SCH.spec, ask.answer) + '. Watch the mechanism trace it out.')
      : 'Spot on — watch the mechanism confirm your prediction.';
    if (rev) rev.hidden = true;
    if (reveals) return;
    drawSchematicOverlay(SCH.activeArrows);
    if (SCH.resumeAfterAsk && stepIdx < SCH.spec.steps.length - 1) {
      SCH.resumeAfterAsk = false;
      SCH.playing = true;
      updateSchematicPlayUI();
      SCH.playTimer = setTimeout(function () { goToSchematicStep(stepIdx + 1, true); }, 650);
    }
  }

  targets.forEach(function (node, tIdx) {
    node.classList.add('sch-pickable');
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', 'Predict ' + node.dataset.anchor);
    function choose() {
      var picked = node.dataset.anchor;
      if (picked === ask.answer) {
        if (SCH.askFirstTry[stepIdx] === undefined) SCH.askFirstTry[stepIdx] = true;
        finishAsk(false);
      } else {
        if (SCH.askFirstTry[stepIdx] === undefined) SCH.askFirstTry[stepIdx] = false;
        node.classList.remove('sch-pick-wrong');
        void node.offsetWidth;
        node.classList.add('sch-pick-wrong');
        bar.className = 'sch-askbar wrong';
        tag.textContent = 'TRY AGAIN';
        msg.textContent = ask.hint || 'Trace the path again.';
      }
    }
    node.onclick = choose;
    node.onkeydown = function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        targets[(tIdx + 1) % targets.length].focus();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        targets[(tIdx - 1 + targets.length) % targets.length].focus();
      }
    };
  });

  if (rev) {
    rev.onclick = function () {
      if (SCH.askFirstTry[stepIdx] === undefined) SCH.askFirstTry[stepIdx] = false;
      finishAsk(true);
    };
  }
}

function goToSchematicStep(targetIdx, animate) {
  if (!SCH.spec || !SCH.spec.steps.length) return;
  stopSchematicTimers();
  var maxIdx = SCH.spec.steps.length - 1;
  var clamped = Math.max(0, Math.min(maxIdx, Math.round(targetIdx)));

  // Forward-scrub clamp on unanswered ask step (Council Round 2 rule)
  var blockIdx = firstUnsolvedAskIdx();
  if (blockIdx >= 0 && clamped > blockIdx) {
    clamped = blockIdx;
    animate = false;
    var bar = $('schAskBar');
    if (bar) { bar.classList.remove('wrong'); void bar.offsetWidth; bar.classList.add('wrong'); }
  }

  SCH.stepIdx = clamped;
  $('rmSlider').value = String(clamped);
  roomVisVal = clamped;
  roomVisTarget = clamped;
  var step = SCH.spec.steps[clamped];

  if ($('schCapIdx')) $('schCapIdx').textContent = '/' + String(clamped + 1).padStart(2, '0');
  if ($('schCapTxt')) $('schCapTxt').textContent = step.caption || '';
  $('rmVisNum').textContent = 'STEP ' + (clamped + 1) + ' / ' + SCH.spec.steps.length + (step.ask && !SCH.askSolved[clamped] ? ' · PREDICT' : '');
  updateSchematicPlayUI();

  // Pause automatically on unanswered ask step
  if (step.ask && !SCH.askSolved[clamped]) {
    if (SCH.playing) { SCH.resumeAfterAsk = true; SCH.playing = false; updateSchematicPlayUI(); }
    SCH.activeArrows = [];
    applySchematicStateToDOM(schematicAskState(step, SCH.snapsBefore[clamped]));
    setupAskInteraction(clamped);
    requestAnimationFrame(function () { drawSchematicOverlay(SCH.activeArrows); });
    return;
  }

  setupAskInteraction(clamped);
  var tracesAll = collectStepTraces(step, SCH.snapsBefore[clamped]);
  SCH.activeArrows = tracesAll;

  var shouldAnim = !!(animate && !reducedMotion() && (step.ops || []).length > 0);
  if (!shouldAnim) {
    applySchematicStateToDOM(SCH.snapsAfter[clamped]);
    requestAnimationFrame(function () { drawSchematicOverlay(tracesAll); });
    if (SCH.playing) scheduleNextPlayStep(clamped);
    return;
  }

  // Animated phase-by-phase choreography (p = 1, 2, 3)
  var workState = cloneSchState(SCH.snapsBefore[clamped]);
  applySchematicStateToDOM(workState);
  drawSchematicOverlay([]);

  var phases = [1, 2, 3].map(function (ph) {
    return (step.ops || []).filter(function (op) { return (op.p || 1) === ph; });
  }).filter(function (arr) { return arr.length > 0; });

  var doneTraces = [];
  var isRail = schematicHasSideRail(SCH.spec);

  function runPhase(pIdx) {
    if (pIdx >= phases.length) {
      SCH.activeArrows = tracesAll;
      applySchematicStateToDOM(SCH.snapsAfter[clamped]);
      drawSchematicOverlay(tracesAll);
      if (SCH.playing) scheduleNextPlayStep(clamped);
      return;
    }
    var pops = phases[pIdx];
    var flights = [];
    var nonFlights = [];
    pops.forEach(function (op) {
      if (op.op === 'send' || op.op === 'transfer') {
        var sRef = resolveSchAnchorRef(workState, op.from);
        var txt = op.text || (sRef && sRef.obj && sRef.obj.value) || '';
        var tn = op.tone || (sRef && sRef.obj && sRef.obj.tone) || 'accent';
        flights.push({ op: op, text: txt, tone: tn });
        if (op.op === 'transfer') {
          applySchOp(workState, op, { liftOnly: true, carriedValue: txt, carriedTone: tn });
        }
      } else {
        nonFlights.push(op);
      }
    });
    // Apply immediate lifts & non-flight highlight ops at phase start
    nonFlights.forEach(function (op) { applySchOp(workState, op); });
    applySchematicStateToDOM(workState);
    drawSchematicOverlay(doneTraces);

    if (!flights.length) {
      var tm0 = setTimeout(function () { runPhase(pIdx + 1); }, 360);
      SCH.phaseTimers.push(tm0);
      return;
    }

    var ov = $('schOverlay');
    var animItems = [];
    var phLanes = { top: 0, bot: 0 };
    flights.forEach(function (fl) {
      var fb = getAnchorBox(fl.op.from), tb = getAnchorBox(fl.op.to);
      if (!fb || !tb || !ov) return;
      var pathBoxes = (fl.op.path || []).map(getAnchorBox).filter(Boolean);
      var useSide = !!fl.op.via && isRail && Math.abs(fb.cy - tb.cy) > 90;
      var laneOffset = 0;
      if (!useSide && Math.abs(fb.cy - tb.cy) < 42) {
        var dirK = tb.cx >= fb.cx ? 'top' : 'bot';
        laneOffset = phLanes[dirK]++;
      }
      var d = buildOrthogonalPathD(fb, tb, { sideRail: useSide, pathBoxes: pathBoxes, laneOffset: laneOffset });
      var col = SCH_TONE_HEX[fl.tone] || '#E5A83B';
      var halo = svgEl('path', { d: d, fill: 'none', stroke: col, 'stroke-width': '5', 'stroke-opacity': '0.2' });
      var wire = svgEl('path', {
        d: d, fill: 'none', stroke: col, 'stroke-width': '1.7',
        'marker-end': 'url(#sch-arr-' + fl.tone + ')'
      });
      ov.appendChild(halo);
      ov.appendChild(wire);
      var len = wire.getTotalLength ? wire.getTotalLength() : 1;
      wire.style.strokeDasharray = String(len);
      wire.style.strokeDashoffset = String(len);
      halo.style.strokeDasharray = String(len);
      halo.style.strokeDashoffset = String(len);

      var pw = Math.max(26, (fl.text || '•').length * 7 + 14);
      var pill = svgEl('g');
      pill.appendChild(svgEl('rect', { x: (-pw / 2).toFixed(1), y: '-10', width: pw.toFixed(1), height: '20', fill: '#0D0F12', stroke: col, 'stroke-width': '1.6' }));
      var ptxt = svgEl('text', { x: '0', y: '3.5', 'text-anchor': 'middle', fill: col, 'font-family': '"IBM Plex Mono", monospace', 'font-size': '10.5', 'font-weight': '600' });
      ptxt.textContent = fl.text || '•';
      pill.appendChild(ptxt);
      ov.appendChild(pill);
      animItems.push({ fl: fl, wire: wire, halo: halo, pill: pill, len: len });
    });

    var dur = 640;
    var t0 = performance.now();
    function tick(now) {
      var rawT = Math.min(1, (now - t0) / dur);
      var ease = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
      animItems.forEach(function (it) {
        var dash = it.len * (1 - ease);
        it.wire.style.strokeDashoffset = dash.toFixed(1);
        it.halo.style.strokeDashoffset = dash.toFixed(1);
        var pt = it.wire.getPointAtLength ? it.wire.getPointAtLength(it.len * ease) : { x: 0, y: 0 };
        it.pill.setAttribute('transform', 'translate(' + pt.x.toFixed(1) + ',' + pt.y.toFixed(1) + ')');
      });
      if (rawT < 1) {
        SCH.rafIds.push(requestAnimationFrame(tick));
      } else {
        var landed = [];
        flights.forEach(function (fl) {
          if (fl.op.op === 'transfer') {
            applySchOp(workState, fl.op, { landOnly: true, carriedValue: fl.text, carriedTone: fl.tone });
            landed.push(fl.op.to);
          } else if (fl.op.op === 'send' && fl.op.merge) {
            applySchOp(workState, fl.op);
            landed.push(fl.op.to);
          }
          doneTraces.push({ from: fl.op.from, to: fl.op.to, text: fl.text, tone: fl.tone, via: fl.op.via || '', path: fl.op.path || null });
        });
        applySchematicStateToDOM(workState, landed);
        drawSchematicOverlay(doneTraces);
        var tm1 = setTimeout(function () { runPhase(pIdx + 1); }, 180);
        SCH.phaseTimers.push(tm1);
      }
    }
    SCH.rafIds.push(requestAnimationFrame(tick));
  }
  runPhase(0);
}

function scheduleNextPlayStep(curIdx) {
  if (!SCH.spec) return;
  if (curIdx >= SCH.spec.steps.length - 1) {
    SCH.playing = false;
    updateSchematicPlayUI();
    return;
  }
  SCH.playTimer = setTimeout(function () {
    if (!SCH.playing) return;
    goToSchematicStep(curIdx + 1, true);
  }, 1150);
}

function initSchematic(spec) {
  stopSchematicPlayback();
  SCH.spec = spec;
  var snaps = computeSchematicSnapshots(spec);
  SCH.snapsBefore = snaps.before;
  SCH.snapsAfter = snaps.after;
  SCH.stepIdx = 0;
  SCH.askSolved = {};
  SCH.askFirstTry = {};
  SCH.activeArrows = [];
  buildSchematicDOM(spec);
  goToSchematicStep(0, false);
}

if ($('schPlayBtn')) $('schPlayBtn').onclick = function () {
  if (!SCH.spec) return;
  if (SCH.playing) {
    stopSchematicPlayback();
    return;
  }
  SCH.playing = true;
  updateSchematicPlayUI();
  var maxIdx = SCH.spec.steps.length - 1;
  if (SCH.stepIdx >= maxIdx) goToSchematicStep(0, true);
  else goToSchematicStep(SCH.stepIdx + 1, true);
};
if ($('schPrevBtn')) $('schPrevBtn').onclick = function () {
  if (!SCH.spec || SCH.stepIdx <= 0) return;
  stopSchematicPlayback();
  goToSchematicStep(SCH.stepIdx - 1, false);
};
if ($('schNextBtn')) $('schNextBtn').onclick = function () {
  if (!SCH.spec || SCH.stepIdx >= SCH.spec.steps.length - 1) return;
  stopSchematicPlayback();
  goToSchematicStep(SCH.stepIdx + 1, true);
};

function renderStageFlow(spec, activeIdx) {
  var box = $('rmStageFlow');
  if (!box || !spec || !spec.stages || !spec.stages.length) return;
  var stages = spec.stages;
  var idx = Math.max(0, Math.min(stages.length - 1, Math.round(activeIdx || 0)));
  var curSt = stages[idx];
  box.textContent = '';

  var nodes = document.createElement('div');
  nodes.className = 'sf-nodes';
  stages.forEach(function (st, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'sf-node st-' + (st.status || 'normal') + (i === idx ? ' on' : i < idx ? ' past' : '');
    b.innerHTML = '<span class="sf-n">/0' + (i + 1) + '</span><span class="sf-l">' + esc(st.label) + '</span>';
    b.onclick = function () {
      $('rmSlider').value = String(i);
      roomVisTarget = i;
      roomVisVal = i;
      renderStageFlow(spec, i);
    };
    nodes.appendChild(b);
  });
  box.appendChild(nodes);

  var card = document.createElement('div');
  card.className = 'sf-card st-' + (curSt.status || 'normal');
  card.innerHTML =
    '<div class="sf-card-top"><span class="sf-card-title">' + esc(curSt.label) + '</span>' +
    (curSt.metric ? '<span class="sf-card-metric">' + esc(curSt.metric) + '</span>' : '') +
    '</div><p class="sf-card-detail">' + esc(curSt.detail) + '</p>';
  box.appendChild(card);

  $('rmVisNum').textContent = 'STEP ' + (idx + 1) + ' / ' + stages.length + (curSt.metric ? (' · ' + curSt.metric) : '');
}

// Derive both axes from the displayed width. The canvas keeps the scene's
// aspect ratio even when a narrow panel needs extra vertical space.
function labContext(width, height) {
  var c = $('rmCanvas');
  var pixels = Math.round(c.getBoundingClientRect().width * (window.devicePixelRatio || 1));
  if (!pixels) return null;
  var scale = pixels / width;
  c.width = pixels;
  c.height = Math.round(height * scale);
  var ctx = c.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return ctx;
}

// Enough decimals to tell neighbouring values apart (0.25 must not read as 0.3).
function formatLabTick(v, step) {
  var digits = 0;
  while (digits < 4 && Math.abs(step * Math.pow(10, digits) - Math.round(step * Math.pow(10, digits))) > 0.05 * step * Math.pow(10, digits)) digits++;
  if (step < 1 && digits === 0) digits = 1;
  var out = v.toFixed(digits);
  return /^-0(\.0+)?$/.test(out) ? out.slice(1) : out;
}

// Round gridlines (0, 20, 40) instead of quarters of an arbitrary range (3, 21, 40).
function niceLabStep(raw) {
  var mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
  return (f < 1.5 ? 1 : f < 2.25 ? 2 : f < 3.5 ? 2.5 : f < 7.5 ? 5 : 10) * mag;
}

function fitLabText(ctx, text, maxWidth) {
  text = String(text || '');
  if (ctx.measureText(text).width <= maxWidth) return text;
  while (text.length > 1 && ctx.measureText(text + '…').width > maxWidth) text = text.slice(0, -1);
  return text.trimEnd() + '…';
}

function drawParametricCurve(spec, pVal) {
  var W = 540, H = 196;
  var ctx = labContext(W, H);
  if (!ctx) return;

  var x0 = spec.x_range[0], x1 = spec.x_range[1];
  var y0 = spec.y_range[0], y1 = spec.y_range[1];
  var padL = 44, padR = 20, padT = 28, padB = 30;
  var px = function (xv) { return padL + ((xv - x0) / (x1 - x0)) * (W - padL - padR); };
  var py = function (yv) { return H - padB - ((yv - y0) / (y1 - y0)) * (H - padT - padB); };

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(244,243,239,.08)';
  ctx.lineWidth = 1;
  var yStep = niceLabStep((y1 - y0) / 4);
  for (var yTick = Math.ceil(y0 / yStep - 1e-9) * yStep; yTick <= y1 + yStep * 1e-6; yTick += yStep) {
    var gy = py(yTick);
    ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke();
    ctx.fillStyle = 'rgba(174,171,163,.78)';
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillText(formatLabTick(yTick, yStep), 6, gy + 3);
  }
  // Axes borders
  ctx.strokeStyle = 'rgba(244,243,239,.2)';
  ctx.beginPath(); ctx.moveTo(padL, padT); ctx.lineTo(padL, H - padB); ctx.lineTo(W - padR, H - padB); ctx.stroke();

  // Optional threshold line
  if (spec.threshold) {
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(226,85,80,.78)';
    ctx.fillStyle = '#E25550';
    ctx.lineWidth = 1.2;
    ctx.font = '10px "IBM Plex Mono", monospace';
    if (typeof spec.threshold.y === 'number' && spec.threshold.y >= y0 && spec.threshold.y <= y1) {
      var ty = py(spec.threshold.y);
      ctx.beginPath(); ctx.moveTo(padL, ty); ctx.lineTo(W - padR, ty); ctx.stroke();
      if (spec.threshold.label) {
        ctx.textAlign = 'right';
        ctx.fillText(spec.threshold.label, W - padR - 4, ty - 5);
        ctx.textAlign = 'left';
      }
    } else if (typeof spec.threshold.x === 'number' && spec.threshold.x >= x0 && spec.threshold.x <= x1) {
      var tx = px(spec.threshold.x);
      ctx.beginPath(); ctx.moveTo(tx, padT); ctx.lineTo(tx, H - padB); ctx.stroke();
      if (spec.threshold.label) ctx.fillText(spec.threshold.label, tx + 6, padT + 12);
    }
    ctx.restore();
  }

  var colorMap = { fg: '#F4F3EF', amber: '#E5A83B', green: '#3EC283', red: '#E25550' };
  var primaryValAtRef = null;
  // Read out a curve the slider moves; a fixed baseline would show a frozen number.
  var moving = (spec.curves || []).findIndex(function (cv) { return /\bp\b/.test(cv.expr); });
  var primaryIdx = Math.max(0, moving);
  var legendMax = (W - padL - padR) / Math.max(1, (spec.curves || []).length) - 14;
  var refX = x0 + (x1 - x0) * (10 / 12);
  if (10 >= x0 + (x1 - x0) * 0.1 && 10 <= x0 + (x1 - x0) * 0.9) refX = 10;

  var legX = padL;
  (spec.curves || []).forEach(function (cv, cIdx) {
    var toks = cv._toks || (cv._toks = tokenizeMathExpr(cv.expr));
    if (!toks) return;
    var col = colorMap[cv.color] || '#F4F3EF';
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = cIdx === 0 ? 2 : 1.3;
    if (cv.dashed) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    var drawing = false;
    var N = 120;
    for (var i = 0; i <= N; i++) {
      var xv = x0 + (x1 - x0) * (i / N);
      var yv = evalSafeMathTokens(toks, xv, pVal);
      if (!isFinite(yv) || yv < y0 - (y1 - y0) * 2 || yv > y1 + (y1 - y0) * 2) {
        drawing = false;
        continue;
      }
      var cyv = Math.max(y0, Math.min(y1, yv));
      if (!drawing) { ctx.moveTo(px(xv), py(cyv)); drawing = true; }
      else ctx.lineTo(px(xv), py(cyv));
    }
    ctx.stroke();
    ctx.restore();

    if (cIdx === primaryIdx) {
      var ry = evalSafeMathTokens(toks, refX, pVal);
      if (isFinite(ry)) {
        primaryValAtRef = ry;
        if (ry >= y0 && ry <= y1) {
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.arc(px(refX), py(ry), 4.5, 0, 7); ctx.fill();
        }
      }
    }
    ctx.fillStyle = col;
    ctx.font = '10px "IBM Plex Mono", monospace';
    var leg = fitLabText(ctx, cv.label, legendMax);
    ctx.fillText(leg, legX, 15);
    legX += ctx.measureText(leg).width + 14;
  });

  // X-axis label
  ctx.fillStyle = 'rgba(174,171,163,.85)';
  ctx.font = '10px "IBM Plex Mono", monospace';
  var axisMax = (W - padL - padR) / 2 - 8;
  ctx.fillText(fitLabText(ctx, spec.x_label || 'x', axisMax - 12) + ' →', padL, H - 8);
  ctx.textAlign = 'right';
  ctx.fillText('↑ ' + fitLabText(ctx, spec.y_label || 'y', axisMax - 12), W - padR, H - 8);
  ctx.textAlign = 'left';
  var pm = spec.param || {};
  var pTxt = (pm.name || 'p') + ' = ' + String(Number(pVal.toFixed((pm.step || 0.1) >= 1 ? 0 : 2))) + formatSchUnit(pm.unit);
  var refTxt = primaryValAtRef != null ? ('  ·  at x=' + formatLabTick(refX, Number.isInteger(refX) ? 1 : (x1 - x0) / 100) + ': ' + formatLabTick(primaryValAtRef, (y1 - y0) / 40)) : '';
  $('rmVisNum').textContent = pTxt + refTxt;
}

function hasLabVisual() {
  return !!(roomVisSpec || (roomVisKind && KNOWN_VISUALS[roomVisKind]));
}

var manim = GraspManim($);
function setRoomVisMode(mode, autoplay) {
  var hasAnim = !!roomAnimSrc;
  var hasLab = hasLabVisual();
  if (mode === 'anim' && !hasAnim) mode = 'lab';
  if (mode === 'lab' && !hasLab) mode = 'anim';
  roomVisMode = mode;
  var modesEl = $('rmVisModes');
  if (modesEl) {
    modesEl.hidden = !(hasAnim && hasLab);
    modesEl.setAttribute('data-mode', mode);
  }
  if ($('rmModeAnim')) {
    $('rmModeAnim').classList.toggle('on', mode === 'anim');
    $('rmModeAnim').setAttribute('aria-selected', String(mode === 'anim'));
  }
  if ($('rmModeLab')) {
    $('rmModeLab').classList.toggle('on', mode === 'lab');
    $('rmModeLab').setAttribute('aria-selected', String(mode === 'lab'));
  }
  if ($('rmAnimPane')) $('rmAnimPane').hidden = mode !== 'anim';
  if ($('rmLabPane')) $('rmLabPane').hidden = mode !== 'lab';
  if (mode !== 'anim' || $('rmVis').inert) manim.pause();
  else if (autoplay && !reducedMotion()) manim.play();
  if (mode === 'lab' && hasLab) requestAnimationFrame(function () { drawRoomVisual(roomVisVal); });
}

$('rmModeAnim').onclick = function () { setRoomVisMode('anim', false); };
$('rmModeLab').onclick = function () {
  if (roomVisMode === 'lab') return;
  manim.pause();
  var value = manim.labValue();
  if (value !== null && !roomVisSpec) {
    $('rmSlider').value = String(value);
    roomVisTarget = roomVisVal = Number($('rmSlider').value);
  }
  setRoomVisMode('lab', false);
};

function setupRoomVisual(kind, anim, blinded, spec) {
  var box = $('rmVis');
  box.inert = !!blinded;
  var src = anim && anim.src || null;
  var roomSwitched = roomAnimSrc !== src;
  if (roomSwitched) {
    roomAnimSrc = src;
    manim.load(src ? anim : null);
  }
  kind = manim.labKind() || kind;
  var hasSpec = !!(spec && (spec.kind === 'schematic' || spec.kind === 'stage_flow' || spec.kind === 'parametric_curve'));
  var hasLab = hasSpec || !!(kind && KNOWN_VISUALS[kind]);
  var hasAnim = !!(anim && anim.src);
  if (blinded) stopSchematicPlayback();
  if (!hasLab && !hasAnim) {
    stopSchematicPlayback();
    box.hidden = true;
    roomVisKind = null;
    roomVisSpec = null;
    roomAnimSrc = null;
    return;
  }
  box.hidden = false;

  if (hasAnim) {
    if ($('rmAnimTitle')) $('rmAnimTitle').textContent = anim.title || 'Concept animation';
    if ($('rmAnimCap')) {
      $('rmAnimCap').textContent = anim.caption || '';
      $('rmAnimCap').hidden = !anim.caption;
    }
  }

  var sl = $('rmSlider');
  var predBox = $('rmVisPredict'), predTxt = $('rmVisPredictTxt');
  var sfBox = $('rmStageFlow'), schBox = $('rmSchematic'), playCtl = $('schPlayCtl'), cvs = $('rmCanvas');
  if (hasSpec) {
    var specSig = JSON.stringify(spec);
    if (!roomVisSpec || roomVisSpec._sig !== specSig) {
      roomVisSpec = Object.assign({}, spec, { _sig: specSig });
      roomVisKind = null;
      roomSwitched = true;
      $('rmVisTitle').textContent = spec.title || 'Interactive Lab';
      if (predBox && predTxt) {
        predTxt.textContent = spec.predict || '';
        predBox.hidden = !spec.predict;
      }
      if (spec.kind === 'schematic') {
        if (sfBox) sfBox.hidden = true;
        if (schBox) schBox.hidden = false;
        if (playCtl) playCtl.hidden = false;
        if (cvs) cvs.hidden = true;
        $('rmSliderLab').textContent = 'Step';
        sl.min = '0'; sl.max = String(Math.max(0, (spec.steps || []).length - 1)); sl.step = '1'; sl.value = '0';
        initSchematic(spec);
      } else if (spec.kind === 'stage_flow') {
        stopSchematicPlayback();
        if (sfBox) sfBox.hidden = false;
        if (schBox) schBox.hidden = true;
        if (playCtl) playCtl.hidden = true;
        if (cvs) cvs.hidden = true;
        $('rmSliderLab').textContent = spec.slider_label || 'Stage';
        sl.min = '0'; sl.max = String(Math.max(0, (spec.stages || []).length - 1)); sl.step = '1'; sl.value = '0';
      } else {
        stopSchematicPlayback();
        if (sfBox) sfBox.hidden = true;
        if (schBox) schBox.hidden = true;
        if (playCtl) playCtl.hidden = true;
        if (cvs) cvs.hidden = false;
        var pm = spec.param || {};
        $('rmSliderLab').textContent = pm.label || 'Parameter';
        sl.min = String(pm.min); sl.max = String(pm.max); sl.step = String(pm.step || 0.1); sl.value = String(pm.default);
      }
      roomVisTarget = parseFloat(sl.value || '0');
      roomVisVal = roomVisTarget;
    } else {
      roomVisTarget = parseFloat(sl.value || '0');
    }
  } else if (kind && KNOWN_VISUALS[kind]) {
    stopSchematicPlayback();
    roomVisSpec = null;
    predTxt.textContent = manim.prediction();
    predBox.hidden = !predTxt.textContent;
    if (sfBox) sfBox.hidden = true;
    if (schBox) schBox.hidden = true;
    if (playCtl) playCtl.hidden = true;
    if (cvs) cvs.hidden = false;
    if (roomVisKind !== kind) {
      roomVisKind = kind;
      roomSwitched = true;
      if (kind === 'quantum_barrier') {
        $('rmVisTitle').textContent = 'Wave envelope · |ψ(x)|';
        $('rmSliderLab').textContent = 'Barrier width';
        sl.min = '0'; sl.max = '5'; sl.step = '0.1'; sl.value = '2.1';
      } else if (kind === 'sampling_space') {
        $('rmVisTitle').textContent = '2D toy space · Noise (p_init) to data islands (p_data)';
        $('rmSliderLab').textContent = 'Time t';
        sl.min = '0'; sl.max = '100'; sl.step = '1'; sl.value = '45';
      } else if (kind === 'flow_field') {
        $('rmVisTitle').textContent = 'Linear flow · u(x) = −2x';
        $('rmSliderLab').textContent = 'Time t';
        sl.min = '0'; sl.max = '100'; sl.step = '1'; sl.value = '35';
      } else if (kind === 'euler_step') {
        $('rmVisTitle').textContent = 'Euler step vs exact curve · u(x) = −2x';
        $('rmSliderLab').textContent = 'Step size h';
        sl.min = '10'; sl.max = '125'; sl.step = '5'; sl.value = '25';
      } else if (kind === 'brownian_scale') {
        $('rmVisTitle').textContent = 'Scaling test: h vs √h vs 1';
        $('rmSliderLab').textContent = 'Steps n';
        sl.min = '10'; sl.max = '300'; sl.step = '1'; sl.value = '80';
      } else if (kind === 'ou_equilibrium') {
        $('rmVisTitle').textContent = 'Ornstein-Uhlenbeck · θ = 0.5';
        $('rmSliderLab').textContent = 'Noise σ';
        sl.min = '0'; sl.max = '200'; sl.step = '5'; sl.value = '70';
      }
      roomVisTarget = parseFloat(sl.value || '0');
      roomVisVal = roomVisTarget;
    } else {
      roomVisTarget = parseFloat(sl.value || '0');
    }
  } else {
    stopSchematicPlayback();
    roomVisKind = null;
    roomVisSpec = null;
    if (predBox) predBox.hidden = true;
    if (schBox) schBox.hidden = true;
    if (playCtl) playCtl.hidden = true;
  }

  var targetMode = roomSwitched ? (hasAnim ? 'anim' : 'lab') : roomVisMode;
  setRoomVisMode(targetMode, roomSwitched && !blinded);
}

function stepRoomVis() {
  roomVisRaf = null;
  var diff = roomVisTarget - roomVisVal;
  if (Math.abs(diff) < 0.02 || reducedMotion() || (roomVisSpec && (roomVisSpec.kind === 'stage_flow' || roomVisSpec.kind === 'schematic'))) {
    roomVisVal = roomVisTarget;
    drawRoomVisual(roomVisVal);
    return;
  }
  roomVisVal += diff * 0.24;
  drawRoomVisual(roomVisVal);
  roomVisRaf = requestAnimationFrame(stepRoomVis);
}

$('rmSlider').oninput = function () {
  roomVisTarget = parseFloat($('rmSlider').value || '0');
  if (roomVisSpec && roomVisSpec.kind === 'schematic') {
    stopSchematicPlayback();
    goToSchematicStep(roomVisTarget, false);
    return;
  }
  if (reducedMotion() || (roomVisSpec && roomVisSpec.kind === 'stage_flow')) {
    roomVisVal = roomVisTarget;
    drawRoomVisual(roomVisVal);
    return;
  }
  if (!roomVisRaf) roomVisRaf = requestAnimationFrame(stepRoomVis);
};
window.addEventListener('resize', function () {
  if (view === 'rooms' && hasLabVisual()) drawRoomVisual(roomVisVal);
});

// Match the dimensionless k and kappa in the Manim QuantumTunnelingWave scene.
// Propagate the outgoing wave back from the right edge using continuity of
// psi and its derivative, then normalize to unit incident amplitude.
function drawBarrierEnvelope(ctx, W, H, width) {
  var k = 2.65, decay = 0.62, half = width / 2;
  var c = Math.cosh(decay * width), s = Math.sinh(decay * width);
  var transmission = 1 / (1 + Math.pow((k / decay + decay / k) * s / 2, 2));
  var amp = Math.sqrt(transmission), mid = W / 2, baseline = H - 26;
  var scale = (W - 36) / 12, height = (H - 52) / 2;
  ctx.fillStyle = 'rgba(226,85,80,.17)';
  ctx.fillRect(mid - half * scale, 12, width * scale, baseline - 12);
  ctx.strokeStyle = 'rgba(244,243,239,.28)';
  ctx.beginPath(); ctx.moveTo(18, baseline); ctx.lineTo(W - 18, baseline); ctx.stroke();
  ctx.strokeStyle = '#E5A83B'; ctx.lineWidth = 2; ctx.beginPath();
  for (var i = 0; i <= 600; i++) {
    var x = (i - 300) / 50, y = amp;
    if (x < -half) {
      var phase = -k * (x + half), u = Math.cos(phase), v = Math.sin(phase);
      y *= Math.hypot(c * u + decay / k * s * v, k / decay * s * u + c * v);
    } else if (x < half) {
      var d = decay * (half - x);
      y *= Math.hypot(Math.cosh(d), k / decay * Math.sinh(d));
    }
    ctx.lineTo(mid + x * scale, baseline - height * y);
  }
  ctx.stroke();
  ctx.font = '12px system-ui, sans-serif'; ctx.fillStyle = '#AEABA3';
  ctx.fillText('Incident + reflected', 18, H - 7);
  ctx.fillText('Transmitted', W - 92, H - 7);
  $('rmVisNum').textContent = 'Width ' + width.toFixed(1) + ' · Transmission ' + (100 * transmission).toFixed(2) + '%';
}

function drawRoomVisual(overrideVal) {
  if (!hasLabVisual() || $('rmVis').hidden) return;
  var val = overrideVal != null ? overrideVal : parseFloat($('rmSlider').value || '0');
  if (roomVisSpec) {
    if (roomVisSpec.kind === 'schematic') {
      updateSchematicRowStacking();
      drawSchematicOverlay(SCH.activeArrows);
    } else if (roomVisSpec.kind === 'stage_flow') renderStageFlow(roomVisSpec, val);
    else if (roomVisSpec.kind === 'parametric_curve') drawParametricCurve(roomVisSpec, val);
    return;
  }
  var W = 540, H = roomVisKind === 'sampling_space' ? W * 560 / 1280 : 176;
  var ctx = labContext(W, H);
  if (!ctx) return;

  if (roomVisKind === 'quantum_barrier') {
    drawBarrierEnvelope(ctx, W, H, val);
  } else if (roomVisKind === 'sampling_space') {
    var t = val / 100;
    var e = t * t * (3 - 2 * t);
    var unit = W / 14, lx = W / 2 + FLOW.left * unit, rx = W / 2 + FLOW.right * unit;
    var yAt = function (y) { return H / 2 - y * unit; };
    // Left dashed circle: p_init = N(0, I)
    ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(234,231,224,.18)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(lx, yAt(FLOW.middle), 1.25 * unit, 0, Math.PI * 2); ctx.stroke();
    // Right dashed islands: p_data
    ctx.strokeStyle = 'rgba(71,184,129,.35)';
    [FLOW.top, FLOW.bottom].forEach(function (y) {
      ctx.beginPath(); ctx.ellipse(rx, yAt(y), 1.05 * unit, 0.575 * unit, 0, 0, Math.PI * 2); ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.font = Math.max(10, 11 * W / ctx.canvas.clientWidth) + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(234,231,224,.65)'; ctx.fillText('p_init (noise)', lx, 24);
    ctx.fillStyle = '#47B881'; ctx.fillText('p_data (data islands)', rx, 24);
    SAMP_PTS.forEach(function (p) {
      var x0 = lx + p.sx * unit, x1 = rx + p.tx * unit;
      var bend = p.ty > FLOW.middle ? 0.38 : -0.38;
      function pathY(u) { return yAt(p.sy + (p.ty - p.sy) * u + bend * Math.sin(Math.PI * u)); }
      if (p.color) {
        ctx.strokeStyle = p.color; ctx.lineWidth = 1.1; ctx.globalAlpha = 0.55;
        ctx.beginPath(); ctx.moveTo(x0, pathY(0));
        for (var j = 1; j <= 48; j++) ctx.lineTo(x0 + (x1 - x0) * j / 48, pathY(j / 48));
        ctx.stroke(); ctx.globalAlpha = 1;
      }
      ctx.fillStyle = p.color || (e > 0.85 ? 'rgba(71,184,129,.75)' : 'rgba(234,231,224,.48)');
      ctx.beginPath(); ctx.arc(x0 + (x1 - x0) * e, pathY(e), (p.color ? 0.105 : 0.055) * unit, 0, Math.PI * 2); ctx.fill();
    });
    var phase = t < 0.08 ? 'pure noise (X₀ ~ p_init)' : t > 0.92 ? 'data islands (X₁ ~ p_data)' : 'transporting noise → data';
    $('rmVisNum').textContent = 't = ' + t.toFixed(2) + '  ·  ' + phase;
  } else if (roomVisKind === 'flow_field') {
    var t = val / 100;
    var padL = 36, padR = 24, padT = 22, padB = 26;
    var px = function (tt) { return padL + tt * (W - padL - padR); };
    var py = function (xx) { return H - padB - ((xx + 4.5) / 9) * (H - padT - padB); };
    // Zero axis
    ctx.strokeStyle = 'rgba(234,231,224,.15)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, py(0)); ctx.lineTo(W - padR, py(0)); ctx.stroke();
    // Multiple non-crossing trajectories
    [-4, -2, 2, 4].forEach(function (x0) {
      ctx.strokeStyle = x0 === 4 ? 'rgba(234,231,224,.55)' : 'rgba(234,231,224,.16)';
      ctx.lineWidth = x0 === 4 ? 1.6 : 1;
      ctx.beginPath();
      for (var i = 0; i <= 50; i++) {
        var ti = i / 50, xi = x0 * Math.exp(-2 * ti);
        if (i === 0) ctx.moveTo(px(ti), py(xi)); else ctx.lineTo(px(ti), py(xi));
      }
      ctx.stroke();
      var xt = x0 * Math.exp(-2 * t);
      ctx.fillStyle = x0 === 4 ? '#DCA03C' : 'rgba(71,184,129,.55)';
      ctx.beginPath(); ctx.arc(px(t), py(xt), x0 === 4 ? 5.5 : 3.2, 0, 7); ctx.fill();
    });
    // Vertical t marker
    ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(220,160,60,.38)';
    ctx.beginPath(); ctx.moveTo(px(t), padT); ctx.lineTo(px(t), H - padB); ctx.stroke(); ctx.setLineDash([]);
    var curX = 4 * Math.exp(-2 * t);
    $('rmVisNum').textContent = 't = ' + t.toFixed(2) + '  ·  X(t) = ' + curX.toFixed(2);
  } else if (roomVisKind === 'euler_step') {
    var h = val / 100;
    var padL = 34, padR = 24, padT = 18, padB = 24, Tmax = 3.0;
    var px = function (tt) { return padL + (tt / Tmax) * (W - padL - padR); };
    var py = function (xx) { return H / 2 - Math.max(-2.2, Math.min(2.2, xx)) * ((H - padT - padB) / 4.4); };
    ctx.strokeStyle = 'rgba(234,231,224,.14)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, py(0)); ctx.lineTo(W - padR, py(0)); ctx.stroke();
    // Exact e^{-2t}
    ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(71,184,129,.7)'; ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (var i = 0; i <= 60; i++) {
      var tt = (i / 60) * Tmax, ex = Math.exp(-2 * tt);
      if (i === 0) ctx.moveTo(px(tt), py(ex)); else ctx.lineTo(px(tt), py(ex));
    }
    ctx.stroke(); ctx.setLineDash([]);
    // Euler path
    var mult = 1 - 2 * h;
    var col = h > 1.0 ? '#D9534F' : h > 0.5 ? '#DCA03C' : '#EAE7E0';
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1.8;
    var x = 1, tcur = 0;
    ctx.beginPath(); ctx.moveTo(px(0), py(1));
    var pts = [[0, 1]];
    for (var step = 0; step < 30 && tcur + h <= Tmax + 1e-6; step++) {
      x = x * mult;
      tcur += h;
      pts.push([tcur, x]);
      ctx.lineTo(px(tcur), py(x));
      if (Math.abs(x) > 8) break;
    }
    ctx.stroke();
    pts.forEach(function (pt) {
      ctx.beginPath(); ctx.arc(px(pt[0]), py(pt[1]), 3, 0, 7); ctx.fill();
    });
    var status = h > 1.0 ? 'BLOWS UP' : h > 0.5 ? 'OSCILLATES' : 'SMOOTH';
    $('rmVisNum').textContent = 'h = ' + h.toFixed(2) + '  ·  mult (1−2h) = ' + mult.toFixed(2) + ' · ' + status;
  } else if (roomVisKind === 'brownian_scale') {
    var n = Math.max(10, Math.round(val));
    var h = 1 / n;
    var padL = 22, padR = 22, padT = 22, padB = 22;
    var px = function (i) { return padL + (i / n) * (W - padL - padR); };
    var py = function (v) { return H / 2 - Math.max(-4.2, Math.min(4.2, v)) * ((H - padT - padB) / 8.4); };
    ctx.strokeStyle = 'rgba(234,231,224,.12)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, py(0)); ctx.lineTo(W - padR, py(0)); ctx.stroke();
    var series = [
      { scale: h, col: 'rgba(234,231,224,.35)', lw: 1.2 },
      { scale: 1, col: 'rgba(217,83,79,.65)', lw: 1.2 },
      { scale: Math.sqrt(h), col: '#47B881', lw: 1.8 }
    ];
    series.forEach(function (s) {
      var acc = 0;
      ctx.strokeStyle = s.col; ctx.lineWidth = s.lw;
      ctx.beginPath(); ctx.moveTo(px(0), py(0));
      for (var i = 1; i <= n; i++) {
        acc += s.scale * BM_Z[(i - 1) % BM_Z.length];
        ctx.lineTo(px(i), py(acc));
      }
      ctx.stroke();
    });
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = '#47B881'; ctx.fillText('√h · Var(1) = 1.00', padL, 14);
    ctx.fillStyle = 'rgba(234,231,224,.5)'; ctx.fillText('h · Var(1) = ' + h.toFixed(3), padL + 145, 14);
    ctx.fillStyle = 'rgba(217,83,79,.85)'; ctx.fillText('1 · Var(1) = ' + n, padL + 295, 14);
    $('rmVisNum').textContent = 'n = ' + n + ' · √h theoretical Var(W₁) = 1.00';
  } else if (roomVisKind === 'ou_equilibrium') {
    var sigma = val / 100, theta = 0.5;
    var padL = 26, padR = 86, padT = 18, padB = 20, steps = 160, dt = 0.05;
    var px = function (i) { return padL + (i / steps) * (W - padL - padR); };
    var py = function (v) { return H / 2 - Math.max(-3.6, Math.min(3.6, v)) * ((H - padT - padB) / 7.2); };
    ctx.strokeStyle = 'rgba(234,231,224,.14)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, py(0)); ctx.lineTo(W - padR, py(0)); ctx.stroke();
    var starts = [-2.2, -1.0, 0.2, 1.3, 2.4];
    starts.forEach(function (x0, k) {
      var x = x0;
      ctx.strokeStyle = k === 2 ? '#DCA03C' : 'rgba(234,231,224,.32)';
      ctx.lineWidth = k === 2 ? 1.6 : 1.05;
      ctx.beginPath(); ctx.moveTo(px(0), py(x));
      for (var i = 1; i <= steps; i++) {
        x = x + dt * (-theta * x) + sigma * Math.sqrt(dt) * OU_Z[k][i];
        ctx.lineTo(px(i), py(x));
      }
      ctx.stroke();
    });
    // Right-side stationary Gaussian bell N(0, sigma^2 / (2 theta))
    var varInf = (sigma * sigma) / (2 * theta);
    var bx0 = W - padR + 12;
    ctx.strokeStyle = '#47B881'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (sigma < 0.03) {
      ctx.moveTo(bx0, py(0)); ctx.lineTo(bx0 + 54, py(0));
    } else {
      for (var j = 0; j <= 60; j++) {
        var yv = -3.4 + (j / 60) * 6.8;
        var dens = Math.exp(-(yv * yv) / (2 * varInf));
        var xx = bx0 + dens * 54;
        if (j === 0) ctx.moveTo(xx, py(yv)); else ctx.lineTo(xx, py(yv));
      }
    }
    ctx.stroke();
    $('rmVisNum').textContent = 'σ = ' + sigma.toFixed(2) + '  ·  Var(∞) = σ²/(2θ) = ' + varInf.toFixed(2);
  }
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
function renderBoss() {
  var phases = (L.boss && L.boss.phases) || [];
  var idx = Math.min(parseInt(S.boss_phase_idx || 0, 10), phases.length);
  var defeated = !!S.boss_defeated || (phases.length && idx >= phases.length);
  if ($('bTitle')) $('bTitle').textContent = (L.boss && L.boss.title) || 'Bloom Boss';
  var bars = $('bBars');
  bars.textContent = '';
  phases.forEach(function (p, i) {
    var cell = document.createElement('div');
    cell.className = 'bbar' + (defeated || i < idx ? ' done' : i === idx ? ' cur' : '');
    var shortLbl = String(p.bloom_label || p.title || '').replace(/^\s*(?:Faz|Phase)\s*\d+\s*[·:\-–—]?\s*/i, '').trim() || ('Phase ' + (i + 1));
    cell.innerHTML = '<span class="bbar-lbl">0' + (i + 1) + ' · ' + esc(shortLbl) + '</span><i></i>';
    bars.appendChild(cell);
  });
  var arena = $('bArena');
  arena.textContent = '';
  arena.style.animation = 'none'; void arena.offsetWidth; arena.style.animation = '';
  if (defeated) {
    $('bPhase').textContent = '3 / 3 Phases Complete';
    var w = document.createElement('div');
    w.className = 'fell';
    w.innerHTML = '<h2>Boss Defeated · Concept Mastered</h2>';
    var acts = document.createElement('div');
    acts.className = 'fell-actions';
    var go = document.createElement('button');
    go.className = 'pill'; go.type = 'button'; go.textContent = 'Notebook → Notes';
    go.onclick = function () { setView('vault'); };
    acts.appendChild(go);
    if (questionsList().length) {
      var qb = document.createElement('button');
      qb.className = 'ghost'; qb.type = 'button';
      qb.textContent = 'Discuss questions (' + questionsList().length + ')';
      qb.onclick = function () { openQDrawer(); };
      acts.appendChild(qb);
    }
    w.appendChild(acts);
    arena.appendChild(w);
    return;
  }
  var ph = phases[idx];
  if (!ph) { arena.innerHTML = '<p class="quiet">No Boss phases in this lesson.</p>'; return; }
  var bloomShort = String(ph.bloom_label || '').replace(/^\s*(?:Faz|Phase)\s*\d+\s*[·:\-–—]?\s*/i, '').trim();
  var titleClean = String(ph.title || '').trim();
  var phaseHead = titleClean && titleClean.toLowerCase() !== bloomShort.toLowerCase()
    ? ('PHASE /0' + (idx + 1) + ' · ' + titleClean)
    : ('PHASE /0' + (idx + 1) + (bloomShort ? (' · ' + bloomShort) : ''));
  $('bPhase').textContent = phaseHead;
  var q = document.createElement('div');
  q.className = 'rich bq';
  setRich(q, ph.prompt_md);
  arena.appendChild(q);
  var form = document.createElement('form');
  form.style.width = '100%';
  form.innerHTML = '<textarea rows="4" aria-label="Your answer"></textarea><div class="actions"><span class="hintkey">⌘/Ctrl + Enter</span><button class="pill" type="submit" disabled>Strike</button></div>';
  var ta = form.querySelector('textarea'), btn = form.querySelector('button');
  ta.placeholder = ph.placeholder || 'Your answer...';
  attachMathPreview(ta);
  var fb = document.createElement('div');
  fb.className = 'bfb'; fb.hidden = true;
  arena.appendChild(form);
  arena.appendChild(fb);
  ta.oninput = function () { btn.disabled = ta.value.trim().length < 5; };
  ta.onkeydown = function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); } };
  setTimeout(function () { try { ta.focus({ preventScroll: true }); } catch (e) { /* yok */ } }, 120);
  form.onsubmit = function (e) {
    e.preventDefault();
    var ans = ta.value.trim();
    if (ans.length < 5) return;
    ta.disabled = true; btn.disabled = true;
    fb.hidden = false; fb.className = 'bfb'; fb.textContent = 'Evaluating...';
    api('/api/lessons/' + L.id + '/boss/submit', { answer: ans }).then(function (d) {
      var ev = d.evaluation || d;
      if (d.state) { S = L.state = normalizeState(d.state); }
      if (ev.passed) {
        var cur = bars.children[idx];
        if (cur) cur.className = 'bbar done';
        form.hidden = true;
        fb.className = 'bfb pass';
        setRich(fb, ev.feedback_md || 'Direct hit.');
        var next = document.createElement('button');
        next.className = 'pill'; next.type = 'button'; next.style.marginTop = '26px';
        next.textContent = S.boss_defeated ? 'Continue' : 'Next phase';
        next.onclick = renderBoss;
        arena.appendChild(next);
      } else {
        fb.className = 'bfb fail';
        setRich(fb, ev.feedback_md || 'Not quite. Try again.');
        ta.disabled = false; btn.disabled = false;
        ta.focus();
      }
    }).catch(function (err) {
      fb.className = 'bfb fail'; fb.textContent = err.message;
      ta.disabled = false; btn.disabled = ta.value.trim().length < 5;
    });
  };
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
  if (!fine || view !== 'rooms' || !L || ($('rmRead') && $('rmRead').classList.contains('blinded'))) {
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
if ($('rmReadScroll')) $('rmReadScroll').addEventListener('scroll', hideSelPark, { passive: true });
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
    if ($('configModal') && !$('configModal').hidden) { closeConfigModal(); return; }
    if ($('createModal') && !$('createModal').hidden) { closeCreateModal(); return; }
    closeMenu(); closePop(); closeQQuick(true); closeQDrawer(); return;
  }
  if (($('createModal') && !$('createModal').hidden) || ($('configModal') && !$('configModal').hidden)) return;
  var t = e.target, tag = (t.tagName || '').toLowerCase();
  if (tag === 'textarea' || (tag === 'input' && t.type !== 'range' && t.type !== 'file')) return;
  if (view === 'rooms' && L) {
    if (e.key === 'q' || e.key === 'Q') { e.preventDefault(); if (!e.repeat) openQDrawer(); }
    else if (e.key === 'g' || e.key === 'G') { e.preventDefault(); if (!e.repeat) setGateCollapsed(!gateCollapsed); }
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
