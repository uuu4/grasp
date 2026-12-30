'use strict';
/* A PDF is a local source until a lesson is explicitly requested. */
function GraspCourses({ $, api, esc, fmt, configured, connect, runCompileJob, toast, previewVideo }) {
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
  const count = value => value.toLocaleString('en-US');

  function evidence(refs, source) {
    const target = $('rmSources');
    target.open = false;
    target.hidden = !refs?.length;
    if (target.hidden) return target.replaceChildren();
    const pages = [...new Set(refs.map(ref => ref.page))];
    const name = (source || '').replace(/\s*·\s*pp?\.\s*\d+(?:\s*[–-]\s*\d+)?\s*$/i, '').trim();
    const label = (name || 'PDF') + (pages.length === 1 ? ' · p. ' : ' · pp. ') + pages.join(', ');
    target.innerHTML = '<summary aria-label="Check source · ' + esc(label) + '" title="Check source">' +
      '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">' +
      '<path d="M8 4Q5 2 1 3v10q4-1 7 1 3-2 7-1V3Q11 2 8 4v10"/></svg><span>' + esc(label) + '</span>' +
      '<svg class="rm-chevron" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="m2 4 4 4 4-4"/></svg></summary>' +
      refs.map(ref => '<blockquote><span class="lab">PDF page ' + esc(ref.page) + '</span>' +
        '<p>' + esc(ref.before) + '<mark>' + esc(ref.quote) + '</mark>' + esc(ref.after) +
        '</p></blockquote>').join('');
  }

  function pageReview(container, pages, flags) {
    const previous = container.querySelector('select')?.value;
    const open = container.querySelector('details')?.open;
    const numbers = Object.keys(pages);
    const flagged = new Set(flags.flatMap(flag => flag.pages));
    const label = flagged.size ? 'Check extraction on ' + flagged.size + (flagged.size === 1 ? ' page' : ' pages')
      : 'Preview extracted text';
    container.innerHTML = '<details class="page-review"' + (open ? ' open' : '') + '><summary>' +
      label + '</summary><select aria-label="Preview PDF page"></select><p></p><pre></pre></details>';
    const select = container.querySelector('select');
    for (const number of numbers) {
      select.add(new Option('Page ' + number + (flagged.has(+number) ? ' · Check' : ''), number));
    }
    select.value = numbers.includes(previous) ? previous : String([...flagged][0] || numbers[0]);
    select.onchange = () => {
      const number = Number(select.value);
      container.querySelector('p').textContent = flags.filter(flag => flag.pages.includes(number))
        .map(flag => flag.label).join(' · ');
      container.querySelector('pre').textContent = pages[number] || 'This page will be skipped.';
    };
    select.onchange();
  }

  // A preview never starts a job. Only the exact selection last previewed can be submitted.
  function budget(container, submitButton, recalculate) {
    container.className = 'pdf-budget';
    container.innerHTML =
      '<details><summary><span data-total role="status"></span><span>Adjust</span></summary>' +
        '<div class="budget-options"><label>Input token limit <input type="number" min="1" step="1" placeholder="Optional" data-limit></label>' +
        '<label><input type="checkbox" data-text> Text only</label>' +
        '<label>Lesson length <select data-length><option value="concise">Concise</option>' +
        '<option value="detailed">Detailed</option></select></label></div>' +
        '<p data-depth></p>' +
        '<p data-breakdown></p><p>Input includes source and instructions. Leave room for the answer. Provider counts can vary.</p>' +
      '</details><p class="budget-warning" role="status"></p><div data-pages></div>';
    const find = selector => container.querySelector(selector);
    const limit = find('[data-limit]'), textOnly = find('[data-text]');
    const length = find('[data-length]');
    const total = find('[data-total]'), warning = find('.budget-warning');
    let revision = 0, timer, approved;
    function restore() {
      try { limit.value = localStorage.getItem('grasp.pdfInputLimit') || ''; } catch (_) { /* optional */ }
    }
    restore();
    limit.oninput = () => {
      if (limit.validity.valid) {
        try { localStorage.setItem('grasp.pdfInputLimit', limit.value); } catch (_) { /* optional */ }
      }
      recalculate();
    };
    textOnly.onchange = length.onchange = recalculate;

    function preview(payload) {
      const version = ++revision;
      clearTimeout(timer);
      approved = null;
      container.hidden = !payload;
      limit.disabled = !payload;
      find('[data-pages]').hidden = true;
      if (!payload) {
        find('[data-pages]').replaceChildren();
        return;
      }
      submitButton.disabled = true;
      total.textContent = 'Estimating input…';
      warning.textContent = find('[data-breakdown]').textContent = '';
      if (!limit.validity.valid) {
        total.textContent = 'Enter a positive whole number.';
        return;
      }
      payload.limit = limit.value ? Number(limit.value) : null;
      payload.text_only = textOnly.checked;
      payload.detailed = length.value === 'detailed';
      find('[data-depth]').textContent = payload.detailed
        ? '350–650 words per room. Longer answers take more time and output tokens.'
        : '100–160 words per room. Includes practice questions and a final challenge.';
      timer = setTimeout(async () => {
        try {
          const result = await api('/api/pdf/estimate', payload);
          if (version !== revision) return;
          total.textContent = (result.estimated ? '≈ ' : '') + count(result.input_tokens) +
            (result.limit ? ' / ' + count(result.limit) : '') + ' input tokens · ' +
            (result.detailed ? 'Detailed' : 'Concise');
          find('[data-breakdown]').textContent = count(result.source_tokens) + ' source · ' +
            count(Math.max(0, result.input_tokens - result.source_tokens)) + ' instructions · ' +
            (result.estimated ? 'Local estimate' : 'Local tokenizer');
          pageReview(find('[data-pages]'), result.pages, result.flags);
          find('[data-pages]').hidden = false;
          if (!result.fits) {
            warning.textContent = 'Over your input limit. Select fewer pages' +
              (result.visuals ? ', choose Text only' : '') + ' or adjust the limit.';
            return;
          }
          approved = payload;
          submitButton.disabled = false;
        } catch (error) {
          if (version !== revision) return;
          total.textContent = 'Check selection';
          warning.textContent = error.message;
        }
      }, 180);
    }
    return {preview, restore, approved: () => approved};
  }
  const singleBudget = budget($('pdfUsage'), go, refresh);
  $('roomTopic').addEventListener('input', () => { if (pdf && !isCourse()) refresh(); });

  function syncConfig() {
    const tab = $('createTabs').dataset.active;
    $('createCfgBanner').hidden = configured() || tab === 'import' || tab === 'yt' ||
      (tab === 'room' && !!session && (!pdf || isCourse()));
    $('courseConfig').hidden = configured() || !$('courseChapters').querySelector('[data-unsaved]');
    if (!$('chapterStatus').hidden) $('chapterGenerate').textContent = configured()
      ? ($('chapterGenerate').dataset.label || 'Create lesson') : 'Connect model';
  }

  function reset() {
    singleBudget.preview(null);
    $('pdfFlags').replaceChildren();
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
      singleBudget.restore();
      if (pdf.flags.length) pageReview($('pdfFlags'), Object.fromEntries(pdf.pages.map((p, i) => [i + 1, p])), pdf.flags);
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
    $('pdfFlags').hidden = !course || !pdf.flags.length;
    const [start, end] = selectedRange();
    singleBudget.preview(course || error ? null : {
      title: $('roomTopic').value.trim(), num_rooms: Number($('roomCount').value), start,
      document_type: types.value, pages: pdf.pages.slice(start - 1, end)
    });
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
    if (singleBudget.approved()) compile(singleBudget.approved(), '/api/jobs/compile-pdf');
  }

  const pdfHint = $('courseHint').textContent;
  function playlistRows(course, rows) {
    rows.innerHTML = course.chapters.map(item => {
      const name = esc(item.title);
      const url = '/?lesson=' + encodeURIComponent(item.lesson_id) + '&amp;playlist=' + encodeURIComponent(course.id);
      const label = item.mastered ? 'Review' : 'Resume';
      const action = item.ready ?
        '<a href="' + url + '" aria-label="' + label + ' · ' + name + '">' + label + ' →</a>' :
        '<button type="button" data-video="' + item.number + '" aria-label="Preview · ' + name +
        '">Preview <span aria-hidden="true">→</span></button>';
      const detail = [item.duration_sec && fmt(item.duration_sec), item.mastered ? 'Mastered' :
        item.ready && item.stops_passed + '/' + item.stops_total + ' predictions'].filter(Boolean).join(' · ');
      return '<li><span class="chapter-no">' + numbered(item.position) + '</span><div><h3>' + name +
        '</h3><span class="chapter-range">' + esc(detail) + '</span></div><div class="chapter-actions">' + action + '</div></li>';
    }).join('');
    rows.onclick = event => {
      const trigger = event.target.closest('[data-video]');
      if (trigger) previewVideo(course, course.chapters[Number(trigger.dataset.video) - 1], trigger);
    };
    syncConfig();
  }
  function show(course) {
    const playlist = course.document_type === 'playlist';
    $('vLibrary').hidden = $('libraryReview').hidden = true;
    $('vCourse').hidden = $('libraryLink').hidden = false;
    $('courseHeading').textContent = playlist ? 'Videos' : 'Chapters';
    $('courseHint').textContent = playlist ?
      'One video, one lesson. Preview the captions and token estimate for the video you want to study.' : pdfHint;
    $('courseMeta').textContent = playlist ? ['YouTube playlist', course.channel].filter(Boolean).join(' · ') :
      'Course · ' + types.querySelector('[value="' + course.document_type + '"]').text +
      ' · ' + course.page_count + (course.page_count === 1 ? ' page' : ' pages');
    $('courseTitle').textContent = course.title;
    $('courseProgress').textContent = course.completed + ' of ' + course.chapters.length + ' mastered';
    const rows = $('courseChapters');
    $('courseConnect').onclick = () => connect($('courseConnect'));
    rows.after($('chapterStatus'));
    $('chapterStatus').hidden = true;
    $('chapterNote').textContent = '';
    $('courseDelete').textContent = playlist ? 'Remove playlist' : 'Delete course';
    $('courseDelete').onclick = async () => {
      const message = playlist ? 'Remove “' + course.title + '” from your library? Saved videos and progress will be kept.' :
        'Delete “' + course.title + '”, its saved chapters and all progress?';
      if (!confirm(message)) return;
      try {
        await api('/api/courses/' + encodeURIComponent(course.id) + '/delete', {});
        location.replace('/');
      } catch (error) { toast(error.message); }
    };
    if (playlist) return playlistRows(course, rows);
    rows.innerHTML = course.chapters.map(ch => {
      const action = ch.mastered ? 'Review' : 'Resume';
      const detail = ch.mastered ? ' · Mastered' : ch.ready ? ' · ' + ch.rooms_cleared + '/' + ch.rooms_total + ' rooms' : '';
      const link = ch.ready ? '<a href="/?lesson=' + encodeURIComponent(ch.lesson_id) + '" aria-label="' +
        action + ' · ' + esc(ch.title) + '">' + action + ' <span aria-hidden="true">→</span></a>' : '';
      const label = ch.ready ? 'New copy' : 'Preview';
      return '<li><span class="chapter-no">' + numbered(ch.number) + '</span><div><h3>' + esc(ch.title) +
        '</h3><span class="chapter-range">' + range(ch.start, ch.end) + detail + '</span></div>' +
        '<div class="chapter-actions"><button type="button" data-number="' + ch.number + '" ' +
        (ch.ready ? '' : 'data-unsaved ') + 'aria-expanded="false" aria-controls="chapterStatus" aria-label="' +
        label + ' · ' + esc(ch.title) + '">' + label + ' <span aria-hidden="true">+</span></button>' + link + '</div></li>';
    }).join('');
    syncConfig();
    const generate = $('chapterGenerate'), from = $('chapterFrom'), to = $('chapterTo');
    const rooms = $('chapterRooms');
    let chapter, trigger;
    const usage = budget($('chapterUsage'), generate, update);
    function update() {
      if (!chapter) return;
      const start = Number(from.value), end = Number(to.value);
      const copy = chapter.ready || start !== chapter.start || end !== chapter.end;
      generate.dataset.label = copy ? 'Create separate lesson' : 'Create lesson';
      generate.textContent = configured() ? generate.dataset.label : 'Connect model';
      $('chapterNote').textContent = '';
      $('chapterScope').textContent = copy
        ? 'Saved separately in My lessons. Your original chapter and progress stay unchanged.'
        : 'Only ' + range(start, end) + ' will go to the model.';
      usage.preview({course_id: course.id, number: chapter.number, start, end, copy, num_rooms: Number(rooms.value)});
    }
    from.oninput = to.oninput = update;
    rooms.onchange = update;
    function busy(value) {
      rows.querySelectorAll('[data-number]').forEach(button => { button.disabled = value; });
      $('chapterReview').inert = value;
      $('courseDelete').disabled = value;
      $('topNewBtn').disabled = value;
    }
    rows.onclick = event => {
      const button = event.target.closest('[data-number]');
      if (!button || button.disabled) return;
      if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
        trigger.querySelector('span').textContent = '+';
        $('chapterStatus').hidden = true;
        usage.preview(null);
        if (trigger === button) {
          trigger = chapter = null;
          return;
        }
      }
      trigger = button;
      chapter = course.chapters[Number(button.dataset.number) - 1];
      trigger.setAttribute('aria-expanded', 'true');
      trigger.querySelector('span').textContent = '−';
      trigger.closest('li').appendChild($('chapterStatus'));
      $('chapterStatus').hidden = false;
      from.min = to.min = from.value = chapter.start;
      from.max = to.max = to.value = chapter.end;
      rooms.value = String(course.num_rooms || 4);
      usage.restore();
      update();
      $('chapterStatus').scrollIntoView({block: 'nearest'});
    };
    $('chapterReview').onsubmit = event => {
      event.preventDefault();
      if (!chapter || generate.disabled || !usage.approved()) return;
      if (!configured()) return connect(generate);
      busy(true);
      runCompileJob('/api/jobs/compile-chapter', usage.approved(), {
        go: generate.id, prog: 'chapterJob', stage: 'chapterStage', time: 'chapterTime',
        bar: 'chapterBar', step: 'chapterStep', cancel: 'chapterCancel', note: 'chapterNote',
        finished: () => busy(false)
      }, lesson => location.assign('/?lesson=' + encodeURIComponent(lesson.id)));
      $('chapterJob').scrollIntoView({block: 'nearest'});
    };
  }

  return { active: () => !!session, reset, inspect, submit, show, syncConfig, refresh, evidence };
}
