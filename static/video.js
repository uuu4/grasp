/* One video, one lesson. A preview is always local to the Grasp server. */
function GraspVideo(options) {
  'use strict';
  const { $, api, fmt, configured, runCompileJob, openLesson, replay } = options;
  const form = $('compileForm'), go = $('compileGo'), url = $('compileUrl'), note = $('compileNote');
  const limit = $('ytLimit'), from = $('ytFrom'), to = $('ytTo'), paste = $('ytPaste');
  const track = $('ytTrack'), chapter = $('ytChapter');
  const count = value => value.toLocaleString('en-US');
  const kind = {manual: 'Creator captions', automatic: 'Auto-generated', translated: 'Auto-translated', pasted: 'Your transcript'};
  let preview = null, request = null, approved = null, saved = null, working = false;
  let playlist = null, parent = null;
  const defaultHint = $('ytSourceHint').textContent;
  let revision = 0, timer, fileVersion = 0, reviewedUrl = '';
  try { limit.value = localStorage.getItem('grasp.youtubeInputLimit') || ''; } catch (_) { /* optional */ }

  function seconds(value) {
    const match = /^(?:(\d{1,4}):)?(\d{1,3}):(\d{2})$/.exec(value.trim());
    if (!match || +match[3] >= 60 || (match[1] && +match[2] >= 60)) {
      throw new Error('Use times such as 2:15 or 1:02:15.');
    }
    return +(match[1] || 0) * 3600 + +match[2] * 60 + +match[3];
  }

  function status(message = '', busy = false) {
    note.textContent = message;
    note.className = busy ? 'note busy' : 'note';
  }

  function syncConfig() {
    const reviewing = !!preview?.preview_id;
    const busy = working || !!request;
    $('ytDraft').inert = busy;
    $('ytCancel').hidden = !request;
    go.disabled = busy || (reviewing && !saved && !approved);
    if ($('ytList').checked) {
      go.textContent = working ? 'Saving course…' : request ? 'Reading playlist…' :
        playlist?.saved_course_id ? 'Open saved course' : playlist ? 'Save course' : 'Preview playlist';
      return;
    }
    go.textContent = working ? 'Creating lesson…' : request ? 'Reading captions…' :
      !reviewing ? 'Preview video' : saved ? 'Open saved lesson' :
      !configured() ? 'Connect model' : 'Create lesson';
  }

  function invalidate() {
    ++revision;
    clearTimeout(timer);
    saved = approved = null;
    $('ytFit').hidden = $('ytWarning').hidden = true;
    $('ytActionHint').textContent = '';
  }

  function edit(reset = false) {
    invalidate();
    request?.abort();
    request = preview = playlist = null;
    $('ytSource').hidden = false;
    $('ytReview').hidden = $('playlistReview').hidden = true;
    $('playlistOutline').replaceChildren();
    $('ytCues').replaceChildren();
    for (const id of ['ytText', 'ytScope', 'ytBudget']) $(id).open = false;
    if (reset) {
      parent = null;
      reviewedUrl = url.value = $('ytTitle').value = $('ytDuration').value = '';
      clearFile();
      $('ytManual').open = false;
      $('ytOne').checked = true;
      $('ytMode').hidden = true;
      showMode();
    }
    status();
    syncConfig();
    if (!reset) url.focus();
  }

  function clearFile() {
    ++fileVersion;
    paste.value = $('ytFile').value = '';
    $('ytFileLabel').textContent = 'Choose VTT, SRT or TXT';
    $('ytClear').hidden = true;
  }
  $('ytClear').onclick = clearFile;
  paste.oninput = () => {
    ++fileVersion;
    $('ytClear').hidden = !paste.value;
    $('ytFileLabel').textContent = 'Choose VTT, SRT or TXT';
    $('ytFile').value = '';
  };
  $('ytFile').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    const version = ++fileVersion;
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('Choose a caption file up to 8 MiB.');
      const text = await file.text();
      if (version !== fileVersion) return;
      paste.value = text;
      $('ytClear').hidden = false;
      $('ytFileLabel').textContent = file.name;
      status();
    } catch (error) {
      if (version === fileVersion) { clearFile(); status(error.message); }
    }
  };
  function showMode() {
    $('ytManual').hidden = $('ytList').checked;
    $('ytSourceHint').textContent = $('ytList').checked
      ? 'Save the video list as a course. Captions load only when you preview a video.' : defaultHint;
    status();
    syncConfig();
  }
  $('ytList').onchange = $('ytOne').onchange = showMode;
  url.oninput = () => {
    if (reviewedUrl && reviewedUrl !== url.value.trim()) {
      parent = null;
      reviewedUrl = $('ytTitle').value = $('ytDuration').value = '';
      $('ytManual').open = false;
    }
    if (preview && !preview.preview_id) edit();
    let hasList = false, hasVideo = false;
    try {
      const value = url.value.trim();
      const parsed = new URL(value.includes('://') ? value : 'https://' + value);
      hasList = !!parsed.searchParams.get('list');
      hasVideo = !!parsed.searchParams.get('v') || /^\/(shorts|embed|live)\//.test(parsed.pathname) ||
        ['youtu.be', 'www.youtu.be'].includes(parsed.hostname);
    } catch (_) { /* incomplete link */ }
    $('ytMode').hidden = !(hasList && hasVideo);
    if (hasList && !hasVideo) $('ytList').checked = true;
    else $('ytOne').checked = true;
    showMode();
  };
  $('playlistChange').onclick = $('ytChange').onclick = () => edit();
  $('ytCancel').onclick = () => {
    request?.abort();
    request = null;
    if (preview) track.value = preview.track;
    status();
    syncConfig();
  };

  function trackName(row) {
    return row.language.toUpperCase() + ' · ' + kind[row.kind] +
      (row.code !== row.language && !row.code.endsWith('-orig') ? ' (' + row.code + ')' : '');
  }

  function reviewPlaylist(result) {
    playlist = result;
    $('ytSource').hidden = true;
    $('playlistReview').hidden = false;
    $('playlistName').textContent = result.title;
    const n = result.chapters.length;
    $('playlistMeta').textContent = [result.channel, n + (n === 1 ? ' video' : ' videos')].filter(Boolean).join(' · ');
    const rows = document.createDocumentFragment();
    for (const item of result.chapters) {
      const li = document.createElement('li');
      for (const value of [String(item.position).padStart(2, '0'), item.title, item.duration_sec ? fmt(item.duration_sec) : '']) {
        const span = document.createElement('span');
        span.textContent = value;
        li.append(span);
      }
      rows.append(li);
    }
    $('playlistOutline').replaceChildren(rows);
    const skipped = [result.unavailable && count(result.unavailable) + ' unavailable',
      result.duplicates && count(result.duplicates) + ' repeated'].filter(Boolean);
    $('playlistSkipped').hidden = !skipped.length;
    $('playlistSkipped').textContent = 'Skipped ' + skipped.join(' and ') + '.';
    $('playlistAction').textContent = result.saved_course_id ? 'This playlist is already in your library.' :
      'Saving uses no model tokens. Preview and create each video lesson when you are ready.';
    status();
  }

  async function savePlaylist() {
    if (playlist.saved_course_id) return location.assign('/?course=' + encodeURIComponent(playlist.saved_course_id));
    working = true;
    syncConfig();
    try {
      const result = await api('/api/youtube/playlist/save', {preview_id: playlist.preview_id});
      location.assign('/?course=' + encodeURIComponent(result.course_id));
    } catch (error) {
      working = false;
      status(error.message);
      syncConfig();
    }
  }

  function openItem(course, item) {
    if (working) return;
    edit(true);
    parent = course.id;
    url.value = 'https://www.youtube.com/watch?v=' + item.video_id;
    $('ytTitle').value = item.title;
    $('ytDuration').value = item.duration_sec ? fmt(item.duration_sec) : '';
    inspect();
  }

  async function inspect(trackCode) {
    if (!url.value.trim()) {
      status('Paste a YouTube video link first.');
      url.focus();
      return;
    }
    const body = {url: url.value.trim()};
    reviewedUrl = body.url;
    const listing = $('ytList').checked;
    if (trackCode) body.track = trackCode;
    else if (!listing && $('ytManual').open && paste.value.trim()) {
      body.transcript = paste.value;
      body.title = $('ytTitle').value.trim();
      const length = $('ytDuration').value.trim();
      if (length) {
        try { body.duration_sec = seconds(length); }
        catch (error) { $('ytManual').open = true; status(error.message); $('ytDuration').focus(); return; }
      }
    }
    const controller = new AbortController();
    request = controller;
    syncConfig();
    status(listing ? 'Reading the video list…' :
      body.transcript ? 'Checking timestamps…' : 'Looking for captions on YouTube…', true);
    try {
      const result = await api(listing ? '/api/youtube/playlist/preview' : '/api/youtube/preview', body, controller.signal);
      if (request !== controller) return;
      if (listing) return reviewPlaylist(result);
      if (result.caption_error && preview?.preview_id) {
        track.value = preview.track;
        status(result.caption_error + ' Your previous track is still selected.');
        return;
      }
      const previousRange = preview?.preview_id && trackCode ? [from.value, to.value] : null;
      invalidate();
      preview = result;
      const choices = result.tracks || [];
      track.replaceChildren(...choices.map(row => new Option(trackName(row), row.code)));
      track.value = result.track || '';
      $('ytTrackRow').hidden = choices.length < 2;
      $('ytSource').hidden = !result.caption_error;
      $('ytReview').hidden = !!result.caption_error && choices.length < 2;
      $('ytOptions').hidden = !!result.caption_error;
      $('ytName').textContent = result.title;
      $('ytMeta').textContent = [result.channel, fmt(result.duration_sec),
        choices.length === 1 ? trackName(choices[0]) : !choices.length ? kind[result.caption_kind] : ''].filter(Boolean).join(' · ');
      if (result.caption_error) {
        $('ytTitle').value = result.title;
        $('ytDuration').value = result.duration_sec ? fmt(result.duration_sec) : '';
        $('ytManual').open = true;
        status(result.caption_error);
        return;
      }
      chapter.replaceChildren(new Option('Full video', 'full'), new Option('Custom range', 'custom'));
      result.chapters.forEach((item, i) => chapter.add(new Option(fmt(item.start) + ' · ' + item.title, i)));
      $('ytChapterRow').hidden = !result.chapters.length;
      [from.value, to.value] = previousRange || ['0:00', fmt(result.duration_sec)];
      calculate();
      form.closest('.modal-card').scrollTop = 0;
    } catch (error) {
      if (request !== controller) return;
      if (preview?.preview_id) track.value = preview.track;
      else if (!listing) $('ytManual').open = true;
      status(error.message);
    } finally {
      if (request === controller) {
        request = null;
        syncConfig();
        if (playlist) $('playlistName').focus();
        if (preview?.preview_id && !trackCode) $('ytName').focus({preventScroll: true});
      }
    }
  }
  track.onchange = () => inspect(track.value);

  function setRange(start, end) {
    from.value = fmt(start);
    to.value = fmt(end);
    calculate();
  }
  $('ytFull').onclick = () => setRange(0, preview.duration_sec);
  chapter.onchange = () => {
    const range = preview.chapters[chapter.value];
    if (range) setRange(range.start, range.end);
    else if (chapter.value === 'full') setRange(0, preview.duration_sec);
    else from.focus();
  };
  from.oninput = to.oninput = () => calculate(220);
  limit.oninput = () => {
    if (limit.validity.valid) {
      try { localStorage.setItem('grasp.youtubeInputLimit', limit.value); } catch (_) { /* optional */ }
    }
    calculate(220);
  };

  function warnings(result) {
    const c = result.coverage, messages = [];
    if (!result.fits && !saved) messages.push('Over your input limit. Adjust the range or limit.');
    if (result.fits && !result.limit && !saved && result.input_tokens >= 16000) {
      messages.push('Large input. Check your model’s context window or set a limit before creating this lesson.');
    }
    if (!result.stops) messages.push('Choose a longer range with more timed captions.');
    if (!preview.playable_in_embed) messages.push('The creator has disabled embedded playback.');
    if (preview.caption_kind === 'translated') messages.push('Check technical terms in the translation.');
    if (c.unreadable) messages.push('Some characters could not be read. Check the transcript.');
    if (c.partial) messages.push(count(c.partial) + (c.partial === 1 ? ' caption' : ' captions') + ' crossing a boundary excluded.');
    if (c.gaps.length) {
      const gaps = c.gaps.slice(0, 3).map(([a, b]) => fmt(a) + '–' + fmt(b));
      messages.push((c.percent == null ? 'Timestamps are over 45s apart at ' : 'Caption gaps of 45s or more at ') + gaps.join(', ') +
        (c.gaps.length > 3 ? ' and ' + count(c.gaps.length - 3) + ' more.' : '.'));
    }
    $('ytWarning').hidden = !messages.length;
    $('ytWarning').textContent = messages.join(' ');
  }

  function calculate(delay = 0) {
    invalidate();
    const version = revision;
    syncConfig();
    status();
    $('ytUsage').textContent = 'Estimating input…';
    $('ytBreakdown').textContent = '';
    $('ytCount').textContent = 'Transcript';
    $('ytCues').replaceChildren();
    $('ytRange').textContent = 'Choose a range';
    let start, end;
    try {
      start = seconds(from.value);
      end = seconds(to.value);
      if (end <= start || end > preview.duration_sec) throw new Error('Choose a range within this video.');
    } catch (error) {
      $('ytUsage').textContent = 'Input unavailable';
      status(error.message);
      return;
    }
    const full = !start && end === preview.duration_sec;
    const match = preview.chapters.findIndex(c => start === c.start && end === c.end);
    chapter.value = full ? 'full' : match >= 0 ? String(match) : 'custom';
    $('ytRange').textContent = full ? 'Full video · ' + fmt(end) : 'Range · ' + fmt(start) + '–' + fmt(end);
    if (!limit.validity.valid || (limit.value && !Number.isSafeInteger(Number(limit.value)))) {
      $('ytUsage').textContent = 'Enter a positive whole number';
      return;
    }
    const payload = {preview_id: preview.preview_id, start_sec: start, end_sec: end,
      limit: limit.value ? Number(limit.value) : null};
    timer = setTimeout(async () => {
      try {
        const result = await api('/api/youtube/estimate', payload);
        if (version !== revision) return;
        const coverage = result.coverage;
        saved = result.saved_lesson_id;
        $('ytCount').textContent = count(coverage.count) + (coverage.count === 1 ? ' caption' : ' captions') +
          (coverage.percent == null ? '' : ' · ' + coverage.percent + '% timed coverage');
        $('ytUsage').textContent = (result.estimated ? '≈ ' : '') + count(result.input_tokens) +
          (result.limit ? ' / ' + count(result.limit) : '') + ' input tokens';
        $('ytBreakdown').textContent = count(result.source_tokens) + ' transcript · ' +
          count(Math.max(0, result.input_tokens - result.source_tokens)) + ' instructions' +
          (result.limit && result.limit !== payload.limit ? ' · Server limit ' + count(result.limit) : '');
        $('ytActionHint').textContent = saved ? 'Already in your library. Open it without using your model.' :
          'One lesson · ' + result.stops + (result.stops === 1 ? ' prediction' : ' predictions') + ' · Final challenge';
        if (parent && !full) $('ytActionHint').textContent += ' This range is separate from the playlist lesson.';
        const cues = preview.cues.filter(c => start * 1000 <= c.start_ms && c.start_ms < end * 1000 &&
          (end === preview.duration_sec || c.boundary_ms <= end * 1000));
        showCues($('ytCues'), cues, preview.video_id);
        warnings(result);
        if (!result.fits && !saved) offerRange(version, payload);
        if (result.fits && result.stops && preview.playable_in_embed) approved = payload;
        syncConfig();
      } catch (error) {
        if (version !== revision) return;
        $('ytUsage').textContent = 'Input unavailable';
        status(error.message);
      }
    }, delay);
  }

  function offerRange(version, payload) {
    const button = $('ytFit');
    button.hidden = button.disabled = false;
    button.textContent = 'Find a range that fits';
    button.onclick = async () => {
      button.disabled = true;
      button.textContent = 'Checking captions…';
      try {
        const {suggested_end: end} = await api('/api/youtube/estimate', {...payload, suggest: true});
        if (version !== revision) return;
        if (!end) {
          button.textContent = 'No suitable range fits. Try a higher limit.';
          return;
        }
        button.textContent = 'Use ' + fmt(payload.start_sec) + '–' + fmt(end);
        button.disabled = false;
        button.onclick = () => {
          $('ytScope').open = true;
          setRange(payload.start_sec, end);
        };
      } catch (error) {
        if (version === revision) { status(error.message); offerRange(version, payload); }
      }
    };
  }

  function done(lesson) {
    const courseId = lesson.id === 'yt-' + lesson.video_id ? parent : null;
    edit(true);
    openLesson(lesson, courseId);
  }
  form.onkeydown = event => {
    if (preview?.preview_id && event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (request || working) return;
    if (playlist) return savePlaylist();
    if (!preview?.preview_id) return inspect();
    if (go.disabled) return;
    if (saved) {
      working = true;
      syncConfig();
      try { done(await api('/api/lessons/' + encodeURIComponent(saved))); }
      catch (error) { calculate(); status(error.message); }
      finally { working = false; syncConfig(); }
      return;
    }
    if (!approved) return;
    if (!configured()) return $('createCfgBtn').click();
    working = true;
    syncConfig();
    runCompileJob('/api/jobs/compile-youtube', approved, {
      go: 'compileGo', prog: 'ytJobProg', stage: 'ytJobStage', time: 'ytJobTime', bar: 'ytJobBar',
      step: 'ytJobStep', cancel: 'ytJobCancel', note: 'compileNote',
      finished: () => { working = false; syncConfig(); }
    }, done);
  };

  // Page long transcripts so opening a multi-hour lecture stays responsive on mobile.
  function showCues(container, cues, videoId) {
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'yt-find';
    search.placeholder = 'Find a phrase or time';
    search.setAttribute('aria-label', 'Search transcript');
    search.hidden = cues.length <= 8;
    const list = document.createElement('div');
    list.className = 'yt-cues';
    const nav = document.createElement('div');
    nav.className = 'yt-row yt-pages';
    const prev = document.createElement('button'), next = document.createElement('button');
    prev.type = next.type = 'button';
    prev.textContent = 'Earlier';
    next.textContent = 'Later';
    const info = document.createElement('span');
    nav.append(prev, info, next);
    const size = 40;
    const latest = videoId ? 0 : Math.floor((cues.length - 1) / size) * size;
    const cueTime = cue => videoId ? Math.floor(cue.start_ms / 1000) : cue.time_sec;
    let offset = latest, matches = cues;
    search.oninput = () => {
      const query = search.value.trim().toLocaleLowerCase();
      matches = query ? cues.filter(c => c.text.toLocaleLowerCase().includes(query) ||
        fmt(cueTime(c)).includes(query)) : cues;
      offset = query ? 0 : latest;
      render();
    };
    function render() {
      list.replaceChildren();
      for (const cue of matches.slice(offset, offset + size)) {
        const at = cueTime(cue);
        const row = document.createElement('p');
        const time = document.createElement(videoId ? 'a' : 'button');
        time.textContent = fmt(at);
        if (videoId) {
          time.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) + '&t=' + at + 's';
          time.target = '_blank';
          time.rel = 'noopener noreferrer';
          time.title = 'Open on YouTube';
        } else {
          time.type = 'button';
          time.title = 'Replay from ' + fmt(at);
          time.onclick = () => { $('transcriptDialog').close(); replay(at); };
        }
        const text = document.createElement('span');
        text.textContent = cue.text;
        text.dir = 'auto';
        if (cue.prediction) {
          const label = document.createElement('strong');
          label.textContent = 'Prediction ' + cue.prediction;
          text.prepend(label);
        }
        row.append(time, text);
        list.append(row);
      }
      if (!matches.length) list.textContent = 'No matching captions.';
      nav.hidden = matches.length <= size;
      prev.disabled = !offset;
      next.disabled = offset + size >= matches.length;
      info.textContent = count(offset + 1) + '–' + count(Math.min(matches.length, offset + size)) + ' of ' + count(matches.length);
      list.scrollTop = !videoId && !search.value && next.disabled ? list.scrollHeight : 0;
    }
    prev.onclick = () => { offset -= size; render(); };
    next.onclick = () => { offset += size; render(); };
    container.replaceChildren(search, list, nav);
    render();
  }

  const dialog = $('transcriptDialog');
  $('transcriptClose').onclick = () => dialog.close();
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  let reviewVersion = 0;
  dialog.onclose = () => { ++reviewVersion; $('watchedCues').replaceChildren(); };
  async function review(lessonId, progress) {
    const current = ++reviewVersion;
    const info = $('transcriptInfo');
    info.textContent = 'Loading watched captions…';
    dialog.showModal();
    try {
      await progress;
      const result = await api('/api/lessons/' + encodeURIComponent(lessonId) + '/transcript');
      if (current !== reviewVersion) return;
      info.textContent = result.cues.length ?
        'Watched through ' + fmt(result.through_sec) + '. Select a time to replay.' :
        'Captions appear here as you watch.';
      if (result.cues.length) showCues($('watchedCues'), result.cues);
    } catch (error) {
      if (current === reviewVersion) info.textContent = error.message;
    }
  }

  function providerChanged() {
    if (preview?.preview_id && !request && !working) calculate();
    else syncConfig();
  }
  return {syncConfig, providerChanged, review, openItem};
}
