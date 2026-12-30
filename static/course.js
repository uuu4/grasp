'use strict';
/* A PDF is a local source until a lesson is explicitly requested. */
function GraspCourses({ $, api, esc, configured, connect, runCompileJob, toast }) {
  let session = null;
  let pdf = null;
  let editing = false;
  const modes = $('pdfMode');
  const types = $('pdfType');
  const go = $('roomCompileGo');
  const list = $('pdfChapters');
  const range = (start, end) => start === end ? 'p. ' + start : 'pp. ' + start + '–' + end;
  const numbered = n => String(n).padStart(2, '0');
  const isCourse = () => !!pdf && modes.value === 'course';
  const nextStart = i => i + 1 < pdf.chapters.length ? pdf.chapters[i + 1].start : pdf.pages.length + 1;

  function syncConfig() {
    const tab = $('createTabs').dataset.active;
    $('createCfgBanner').hidden = configured() || tab === 'import' ||
      (tab === 'room' && !!session && (!pdf || isCourse()));
    $('courseConfig').hidden = configured() || !$('courseChapters').querySelector('button');
  }

  function reset() {
    if (session) session.abort();
    session = pdf = null;
    editing = false;
    $('createModal').classList.remove('pdf-active');
    $('createTitle').textContent = 'New lesson';
    $('createTabs').hidden = $('pastedNotes').hidden = false;
    $('pdfStatus').hidden = $('pdfReview').hidden = true;
    $('pdfFrom').disabled = $('pdfTo').disabled = true;
    list.replaceChildren();
    $('roomTopicLabel').textContent = 'Topic';
    $('roomCountLabel').textContent = 'Rooms';
    $('roomCompileNote').textContent = '';
    go.textContent = 'Create lesson';
    go.disabled = !$('roomJobProg').hidden;
    syncConfig();
  }

  async function bookmarks(doc) {
    const result = [];
    let outline;
    try { outline = await doc.getOutline(); } catch (_) { return result; }
    if (outline?.length === 1 && outline[0].items?.length) outline = outline[0].items;
    for (const item of outline || []) {
      if (!item.dest) continue;
      try {
        const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
        const ref = dest[0];
        const index = Number.isInteger(ref) ? ref : await doc.getPageIndex(ref);
        result.push({start: index + 1, title: item.title});
      } catch (_) { /* Ignore individual broken links. */ }
    }
    return result;
  }

  function pageText(items) {
    let text = '', y;
    for (const item of items) {
      if (typeof item.str !== 'string') continue;
      const line = item.transform[5];
      if (text && !text.endsWith('\n') && Math.abs(line - y) > Math.max(3, item.height * 0.65)) text += '\n';
      if (text && !/\s$/.test(text) && item.str && !/^\s/.test(item.str)) text += ' ';
      text += item.str;
      if (item.hasEOL) text += '\n';
      y = line;
    }
    return text.trim();
  }

  async function readInBrowser(file, signal) {
    const pdfjs = await import('/static/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/static/vendor/pdfjs/pdf.worker.min.mjs';
    const data = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const task = pdfjs.getDocument({data, isEvalSupported: false, useSystemFonts: true});
    const stop = () => task.destroy().catch(() => {});
    signal.addEventListener('abort', stop, {once: true});
    const pages = [];
    let landscape = 0, outline = [];
    try {
      const doc = await task.promise;
      for (let i = 1; i <= doc.numPages; i++) {
        signal.throwIfAborted();
        $('pdfStatus').textContent = 'Reading page ' + i + ' of ' + doc.numPages + ' locally…';
        const page = await doc.getPage(i);
        const viewport = page.getViewport({scale: 1});
        if (viewport.width > viewport.height) landscape++;
        pages.push(pageText((await page.getTextContent()).items));
        page.cleanup();
      }
      outline = await bookmarks(doc);
    } catch (error) {
      if (error.name === 'PasswordException') throw new Error('This PDF is locked. Choose an unlocked copy.');
      throw new Error('Could not read this PDF. Try another copy or paste the text.');
    } finally {
      signal.removeEventListener('abort', stop);
      if (!signal.aborted) await stop();
    }
    signal.throwIfAborted();
    $('pdfStatus').textContent = 'Finding chapters…';
    return api('/api/pdf/inspect', {pages, name: file.name, outline, landscape: landscape > pages.length / 2});
  }

  async function inspect(file) {
    session = new AbortController();
    const { signal } = session;
    go.disabled = true;
    $('createModal').classList.add('pdf-active');
    $('createTitle').textContent = 'Review PDF';
    $('createTabs').hidden = $('pastedNotes').hidden = true;
    $('roomTopicLabel').textContent = 'Title';
    const status = $('pdfStatus');
    status.className = 'note busy';
    status.hidden = false;
    status.textContent = 'Reading PDF locally…';
    syncConfig();
    try {
      const readers = await api('/api/pdf/readers');
      signal.throwIfAborted();
      let result;
      if (readers.native && file.size <= readers.max_bytes) {
        const response = await fetch('/api/pdf/inspect?name=' + encodeURIComponent(file.name), {
          method: 'POST', body: file, signal, headers: {'Content-Type': 'application/pdf'}
        });
        result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not read PDF.');
      }
      if (!result || result.fallback) result = await readInBrowser(file, signal);
      signal.throwIfAborted();
      pdf = result;
      types.value = pdf.document_type;
      modes.value = pdf.mode;
      status.className = 'note';
      const count = pdf.pages.length;
      const blank = pdf.sizes.filter(size => size === 0).length;
      status.textContent = count + (count === 1 ? ' page' : ' pages') + ' · ' + pdf.engine +
        (blank ? ' · ' + blank + ' without selectable text' : '') + ' · Read locally';
      $('pdfFrom').max = $('pdfTo').max = count;
      $('pdfFrom').value = 1;
      $('pdfTo').value = pdf.chapters.length > 1 ? pdf.chapters[1].start - 1 : count;
      $('pdfReview').hidden = false;
      renderChapters();
      refresh();
    } catch (error) {
      if (signal.aborted) return;
      status.className = 'note pdf-error';
      status.textContent = error.message;
    }
  }

  function renderChapters() {
    $('pdfEdit').textContent = editing ? 'Done editing' : 'Edit chapters';
    $('pdfEdit').setAttribute('aria-pressed', String(editing));
    $('pdfCount').textContent = pdf.chapters.length + (pdf.chapters.length === 1 ? ' chapter' : ' chapters') +
      (!pdf.has_headings && pdf.chapters.length > 1 ? ' by page range' : '');
    const scroll = list.scrollTop;
    list.classList.toggle('editing', editing);
    list.innerHTML = pdf.chapters.map((ch, i) => {
      const end = nextStart(i) - 1;
      const name = 'chapter ' + (i + 1);
      const first = pdf.pages.slice(ch.start - 1, end).find(page => page) || '';
      const snippet = first.slice(0, 280).trim() + (first.length > 280 ? '…' : '');
      const content = editing
        ? '<input type="number" aria-label="First page of ' + name + '" min="1" max="' + pdf.pages.length +
          '" value="' + ch.start + '" data-start ' + (i === 0 ? 'readonly' : '') + '>' +
          '<input type="text" aria-label="Title of ' + name + '" maxlength="140" value="' + esc(ch.title) + '" data-title>' +
          '<button type="button" data-split aria-label="Split ' + name + ' in two"' +
          (ch.start >= end ? ' disabled' : '') + '>Split</button>' +
          '<button type="button" data-merge aria-label="Merge ' + name + ' with previous"' +
          (i === 0 ? ' disabled' : '') + '>Merge</button>'
        : '<details><summary><span class="chapter-no">' + numbered(i + 1) + '</span><span>' + esc(ch.title) +
          '</span><span class="chapter-range">' + range(ch.start, end) + '</span></summary><p>' +
          esc(snippet || 'No selectable text in this range.') + '</p></details>';
      return '<li data-idx="' + i + '">' + content + '</li>';
    }).join('');
    list.scrollTop = scroll;
  }

  function selectedRange() {
    return modes.value === 'range' ? [Number($('pdfFrom').value), Number($('pdfTo').value)] : [1, pdf.pages.length];
  }

  function problem(start, end) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > pdf.pages.length || end < start)
      return 'Choose consecutive page ranges in ascending order.';
    const size = pdf.sizes.slice(start - 1, end).reduce((sum, n) => sum + n, 0);
    if (!size) return 'No text on ' + range(start, end) + '. Include a page with selectable text.';
    if (size > pdf.max_text && start === end)
      return 'Page ' + start + ' is too long for one lesson. Choose another range or paste a shorter excerpt.';
    if (size > pdf.max_text) return isCourse()
      ? 'Too much text on ' + range(start, end) + '. Split this chapter before saving.'
      : 'Too much text for one lesson. Choose Course Mode or a smaller page range.';
    return '';
  }

  function validate() {
    if (!isCourse()) return problem(...selectedRange());
    for (const [i, ch] of pdf.chapters.entries()) {
      if (!ch.title.trim()) return 'Enter a title for chapter ' + (i + 1) + '.';
      const error = problem(ch.start, nextStart(i) - 1);
      if (error) return error;
    }
    return '';
  }

  function refresh() {
    if (!pdf) return;
    const course = isCourse();
    $('pdfAuto').hidden = types.value !== pdf.document_type;
    $('pdfPlan').hidden = !course;
    if (editing) list.querySelectorAll('input').forEach(input => { input.disabled = !course; });
    $('pdfRange').hidden = modes.value !== 'range';
    $('pdfFrom').disabled = $('pdfTo').disabled = $('pdfRange').hidden;
    $('roomCountLabel').textContent = course ? 'Rooms per lesson' : 'Rooms';
    const error = validate();
    $('pdfHint').classList.toggle('pdf-error', !!error);
    $('pdfHint').textContent = error || (course
      ? editing ? 'Edit the first page and title of each chapter. Merge joins it to the previous one.'
        : 'Saving is local. Only the chapter you choose later goes to the AI.'
      : 'Only ' + range(...selectedRange()) + ' will go to the AI when you create this lesson.');
    go.textContent = course ? 'Save course' : 'Create lesson';
    go.disabled = !!error || !$('roomJobProg').hidden;
    syncConfig();
  }

  types.onchange = modes.onchange = refresh;
  $('pdfFrom').oninput = $('pdfTo').oninput = refresh;
  $('pdfEdit').onclick = () => {
    editing = !editing;
    renderChapters();
    refresh();
  };
  list.oninput = event => {
    const row = event.target.closest('li');
    if (!row) return;
    const ch = pdf.chapters[Number(row.dataset.idx)];
    if (event.target.hasAttribute('data-title')) ch.title = event.target.value;
    if (event.target.hasAttribute('data-start')) ch.start = Number(event.target.value);
    refresh();
  };
  list.onchange = event => {
    if (!event.target.hasAttribute('data-start')) return;
    for (const [i, row] of [...list.children].entries()) {
      row.querySelector('[data-split]').disabled = pdf.chapters[i].start >= nextStart(i) - 1;
    }
  };
  list.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const i = Number(button.parentNode.dataset.idx);
    if (button.hasAttribute('data-split')) {
      const start = Math.floor((pdf.chapters[i].start + nextStart(i)) / 2);
      pdf.chapters.splice(i + 1, 0, {start, title: 'Chapter ' + (i + 2)});
    } else if (i > 0) {
      pdf.chapters.splice(i, 1);
    }
    renderChapters();
    refresh();
    const target = button.hasAttribute('data-split') ? i + 1 : i - 1;
    list.children[target].querySelector('[data-title]').select();
  };

  function submit(title, numRooms, compile) {
    if (!pdf || go.disabled || validate()) return;
    if (!title) {
      $('roomCompileNote').textContent = 'Enter a title.';
      $('roomTopic').focus();
      return;
    }
    if (isCourse()) {
      go.disabled = true;
      $('roomCompileForm').inert = true;
      const signal = session.signal;
      $('roomCompileNote').textContent = 'Saving course locally…';
      api('/api/courses', {
        title, num_rooms: numRooms, document_type: types.value, chapters: pdf.chapters, pages: pdf.pages
      }).then(({course}) => {
        $('roomCompileForm').inert = false;
        if (!signal.aborted) location.assign('/?course=' + encodeURIComponent(course.id));
      }).catch(error => {
        $('roomCompileForm').inert = false;
        if (signal.aborted) return;
        $('roomCompileNote').textContent = error.message;
        refresh();
      });
      return;
    }
    if (!configured()) return $('createCfgBtn').click();
    const [start, end] = selectedRange();
    const text = pdf.pages.slice(start - 1, end).map((s, i) => s ? '[p. ' + (start + i) + ']\n' + s + '\n\n' : '').join('');
    compile({
      topic: title, num_rooms: numRooms, source_text: text,
      source_name: title + ' · ' + types.selectedOptions[0].text + ' · ' + range(start, end)
    });
  }

  function show(course) {
    $('vLibrary').hidden = $('libraryReview').hidden = true;
    $('vCourse').hidden = $('libraryLink').hidden = false;
    $('courseMeta').textContent = 'Course · ' + types.querySelector('[value="' + course.document_type + '"]').text +
      ' · ' + course.page_count + (course.page_count === 1 ? ' page' : ' pages');
    $('courseTitle').textContent = course.title;
    $('courseProgress').textContent = course.completed + ' of ' + course.chapters.length + ' mastered';
    const rows = $('courseChapters');
    $('courseConnect').onclick = () => connect($('courseConnect'));
    rows.after($('chapterStatus'));
    $('chapterNote').textContent = '';
    rows.innerHTML = course.chapters.map(ch => {
      const action = ch.mastered ? 'Review' : ch.ready ? 'Resume' : 'Create lesson';
      const detail = ch.mastered ? ' · Mastered' : ch.ready ? ' · ' + ch.rooms_cleared + '/' + ch.rooms_total + ' rooms' : '';
      const control = ch.ready ? '<a href="/?lesson=' + encodeURIComponent(ch.lesson_id) + '"' : '<button type="button" id="chapter-' + ch.number + '"';
      return '<li><span class="chapter-no">' + numbered(ch.number) + '</span><div><h3>' + esc(ch.title) +
        '</h3><span class="chapter-range">' + range(ch.start, ch.end) + detail + '</span></div>' +
        control + ' aria-label="' + action + ' · ' + esc(ch.title) + '">' + action + ' <span aria-hidden="true">→</span>' +
        (ch.ready ? '</a>' : '</button>') + '</li>';
    }).join('');
    syncConfig();
    function busy(value) {
      rows.querySelectorAll('li > button').forEach(button => { button.disabled = value; });
      $('courseDelete').disabled = value;
      $('topNewBtn').disabled = value;
    }
    rows.onclick = event => {
      const button = event.target.closest('li > button');
      if (!button || button.disabled) return;
      if (!configured()) return connect(button);
      const number = Number(button.id.slice('chapter-'.length));
      busy(true);
      button.parentNode.appendChild($('chapterStatus'));
      runCompileJob('/api/jobs/compile-chapter', {course_id: course.id, number}, {
        go: button.id, prog: 'chapterJob', stage: 'chapterStage', time: 'chapterTime',
        bar: 'chapterBar', step: 'chapterStep', cancel: 'chapterCancel', note: 'chapterNote',
        finished: () => busy(false)
      }, lesson => location.assign('/?lesson=' + encodeURIComponent(lesson.id)));
      $('chapterStatus').scrollIntoView({block: 'nearest'});
    };
    $('courseDelete').onclick = async () => {
      if (!confirm('Delete “' + course.title + '”, its saved chapters and all progress?')) return;
      try {
        await api('/api/courses/' + encodeURIComponent(course.id) + '/delete', {});
        location.replace('/');
      } catch (error) { toast(error.message); }
    };
  }

  return { active: () => !!session, reset, inspect, submit, show, syncConfig };
}
