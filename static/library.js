/* Only navigate to lessons present in this library's current index. */
function libraryResume(lessons, courses, recent, legacy) {
  const byId = new Map(lessons.map(item => [item.id, item]));
  const parents = new Map();
  for (const course of courses) {
    for (const chapter of course.chapters) {
      if (!chapter.ready) continue;
      if (!parents.has(chapter.lesson_id)) parents.set(chapter.lesson_id, []);
      parents.get(chapter.lesson_id).push({ course, chapter });
    }
  }

  function destination(entry) {
    const lesson = byId.get(entry.id);
    if (!lesson || lesson.boss_defeated) return null;
    const options = parents.get(lesson.id) || [];
    const parent = options.find(p => p.course.id === (lesson.course_id || entry.parent)) || options[0];
    if (lesson.course_id && !parent) return null;
    const query = new URLSearchParams({ lesson: lesson.id });
    const detail = [];
    let title = lesson.short_name || lesson.title;
    if (parent) {
      const { course, chapter } = parent;
      title = chapter.title || title;
      detail.push(course.title);
      if (course.document_type === 'playlist') {
        query.set('playlist', course.id);
        detail.push('Video ' + (chapter.position || chapter.number));
      } else {
        detail.push('Chapter ' + chapter.number);
      }
    }
    const rooms = lesson.mode === 'rooms';
    const atBoss = rooms ? lesson.rooms_completed :
      lesson.video_completed && lesson.stops_passed >= lesson.stops_total;
    if (atBoss) {
      query.set('resume', 'boss');
      detail.push('Bloom Boss');
    } else if (rooms) {
      // A new pass or a reset supersedes the last room visited in this browser.
      const cleared = lesson.rooms_cleared || 0;
      const sameProgress = entry.cleared === cleared && entry.room &&
        entry.index > 0 && entry.index <= cleared + 1 && entry.index <= lesson.rooms_total;
      if (sameProgress) query.set('room', entry.room);
      detail.push('Room ' + (sameProgress ? entry.index : cleared + 1) + ' of ' + lesson.rooms_total);
    } else {
      detail.push(lesson.stops_passed + ' of ' + lesson.stops_total + ' predictions completed');
    }
    return { lesson, title, detail: detail.join(' · '), href: '/?' + query };
  }

  for (const entry of recent) {
    const match = destination(entry);
    if (match) return match;
  }
  // Older versions only saved the parent course ID. Prefer a chapter with progress.
  if (legacy) {
    const course = courses.find(item => item.id === legacy);
    const saved = course?.chapters.filter(ch => ch.ready && !ch.mastered) || [];
    const chapter = saved.find(ch => byId.get(ch.lesson_id)?.started) || saved[0];
    const match = destination({ id: chapter?.lesson_id || legacy, parent: legacy });
    if (match) return match;
  }
  for (const lesson of lessons) {
    if (lesson.started || lesson.video_completed) {
      const match = destination(lesson);
      if (match) return match;
    }
  }
  return null;
}

function libraryResults(items, query) {
  const normalize = value => value.toLowerCase().replace(/\u0307/g, '');
  const term = normalize(query.trim());
  return items.flatMap(item => {
    const type = item.document_type === 'playlist' ? 'YouTube playlist' :
      item.mode === 'course' ? 'PDF course' : item.mode === 'video' ? 'YouTube' : '';
    const text = [item.title, item.short_name, item.subtitle, item.subject, type, item.has_manim ? 'Manim' : ''];
    if (!term || normalize(text.join(' ')).includes(term)) return [{ item }];
    return (item.chapters || []).filter(chapter => normalize(chapter.title).includes(term))
      .map(chapter => ({ item, chapter }));
  });
}

function libraryHref(item, chapter, resume) {
  if (item.mode !== 'course') {
    return resume?.lesson.id === item.id ? resume.href : '/?lesson=' + encodeURIComponent(item.id);
  }
  const course = encodeURIComponent(item.id);
  if (!chapter) return '/?course=' + course;
  if (!chapter.ready) return '/?course=' + course + '&chapter=' + chapter.number;
  return '/?lesson=' + encodeURIComponent(chapter.lesson_id) +
    (item.document_type === 'playlist' ? '&playlist=' + course : '');
}

function GraspLibrary({ $, esc }) {
  let catalog;

  function recent(key) {
    try {
      const entries = JSON.parse(localStorage.getItem(key + '.recent') || '[]');
      return Array.isArray(entries) ? entries.filter(item => typeof item?.id === 'string') : [];
    } catch (_) { return []; }
  }

  function remember(key, lesson, parent, room) {
    const entry = { id: lesson.id, parent };
    if (room) {
      entry.room = room.id;
      entry.index = room.index;
      entry.cleared = lesson.rooms.filter(item => item.cleared).length;
    }
    const entries = recent(key).filter(item => item.id !== lesson.id);
    if (!lesson.state.boss_defeated) entries.unshift(entry);
    try {
      localStorage.setItem(key + '.recent', JSON.stringify(entries.slice(0, 20)));
      localStorage.removeItem(key);
    } catch (_) { /* Continue still works from server progress if storage is unavailable. */ }
  }

  function forget(key, id) {
    try {
      const entries = recent(key).filter(item => item.id !== id);
      localStorage.setItem(key + '.recent', JSON.stringify(entries));
      if (localStorage.getItem(key) === id) localStorage.removeItem(key);
    } catch (_) { /* Storage is optional. */ }
  }

  function illustration(subject) {
    return '<svg aria-hidden="true"><use href="/static/covers.svg#' + esc(subject) + '"/></svg>';
  }

  function row({ item, chapter }) {
    const course = !chapter && item.mode === 'course', playlist = item.document_type === 'playlist';
    const rooms = chapter ? !playlist : item.mode === 'rooms';
    const record = chapter || item;
    const done = course ? item.completed : rooms ? record.rooms_cleared : record.stops_passed;
    const total = course ? item.chapters.length : rooms ? record.rooms_total : record.stops_total;
    const unit = course ? (playlist ? 'video' : 'chapter') : rooms ? 'room' : 'stop';
    const pending = chapter && !chapter.ready;
    const mastered = chapter ? chapter.mastered : item.boss_defeated;
    const count = pending ? 'Not started' : done + '/' + total + ' ' + unit + (total === 1 ? '' : 's');
    const started = chapter?.ready || item.started || done || item.video_completed || catalog.visited.has(item.id);
    const action = course || pending ? 'View course' : mastered ? 'Review' : started ? 'Resume' : 'Start';
    const title = chapter?.title || item.short_name || item.title;
    const cover = item.subject || 'general';
    let description = item.title.includes(' · ') ? item.title.split(' · ')[0] : cover;
    if (chapter) description = item.title + (playlist ? ' · Video ' + (chapter.position || chapter.number) : ' · Chapter ' + chapter.number);
    else if (course) description = playlist ? 'YouTube playlist' :
      'PDF course · ' + item.page_count + (item.page_count === 1 ? ' page' : ' pages');
    else if (!rooms) description = 'YouTube';
    else if (item.has_manim) description += ' · Manim';

    const link = document.createElement('a');
    link.className = 'lesson-card';
    link.href = libraryHref(item, chapter, catalog.resume);
    link.setAttribute('aria-label', [title, description, mastered ? 'Mastered' : count, action].join(' · '));
    link.innerHTML =
      '<div class="lesson-art" data-cover="' + esc(cover) + '">' + illustration(cover) + '</div>' +
      '<div class="lesson-info"><h2>' + esc(title) + '</h2><span' + (chapter ? ' class="chapter-parent"' : '') + '>' + esc(description) + '</span></div>' +
      '<div class="lesson-progress">' + (mastered ? '<span class="mastered">Mastered</span>' :
        esc(count) + (total && !pending ? '<progress aria-hidden="true" max="' + esc(total) + '" value="' + esc(done) + '"></progress>' : '')) + '</div>' +
      '<span class="lesson-action">' + action + ' <span aria-hidden="true">→</span></span>';
    return link;
  }

  function search() {
    if (!catalog) return;
    const { items, resume } = catalog;
    const query = $('lessonSearch').value.trim();
    const matches = libraryResults(items, query);
    $('continueLesson').hidden = !resume || !!query;
    $('clearSearch').hidden = !!matches.length;
    const mastered = items.filter(item => item.boss_defeated).length;
    $('librarySummary').textContent = query
      ? (matches.length ? matches.length + (matches.length === 1 ? ' result' : ' results') : 'No results. Try a different search.')
      : items.length + (items.length === 1 ? ' item' : ' items') + (mastered ? ' · ' + mastered + ' mastered' : '');
    $('lessonGrid').replaceChildren(...matches.map(row));
  }

  function show({ items, lessons, courses, samples, hasSamples, key }) {
    const empty = !items.length;
    $('vEmpty').hidden = !empty;
    $('libraryContent').hidden = empty;
    $('sampleHint').hidden = !empty || !hasSamples;
    $('mineLink').hidden = !samples;
    $('samplesLink').hidden = samples || !hasSamples;
    $('sampleIntro').hidden = !samples;
    $('reviewScope').textContent = samples ? 'Sample ' : 'Daily ';
    $('libraryTitle').textContent = samples ? 'Sample library' : 'My library';
    $('libraryReview').hidden = empty || !lessons.some(item => item.mode === 'rooms');
    $('topNewBtn').hidden = empty;
    if (empty) { catalog = null; return; }

    const entries = recent(key);
    let legacy;
    try { legacy = localStorage.getItem(key); } catch (_) { /* Storage is optional. */ }
    const resume = libraryResume(lessons, courses, entries, legacy);
    catalog = { items, resume, visited: new Set(entries.map(item => item.id)) };
    if (resume) {
      $('continueLesson').href = resume.href;
      $('continueTitle').textContent = resume.title;
      $('continueDetail').textContent = resume.detail;
      const subject = resume.lesson.subject || 'general';
      $('continueArt').dataset.cover = subject;
      $('continueArt').innerHTML = illustration(subject);
    }
    search();
  }

  $('lessonSearch').oninput = search;
  $('clearSearch').onclick = () => {
    $('lessonSearch').value = '';
    search();
    $('lessonSearch').focus();
  };
  return { show, remember, forget };
}
