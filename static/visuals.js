/* One transport for videos, discrete diagrams and parameter sweeps. */
function GraspVisuals({ $, esc, reducedMotion }) {
  const panel = $('rmVis'), slider = $('rmSlider'), rate = $('visualRate');
  const speed = () => Number(rate.value);
  const plots = GraspPlots({ $, esc, seek });
  const diagram = GraspSchematic({ $, esc, reducedMotion, speed, onChange: sync });
  const movie = GraspManim({ $, onChange: sync });
  let roomKey, hasMovie, lab, mode, example, dirty, lastMovieFrame;
  let position = 0, frame = null, lastTick = null;
  const isDiagram = () => lab?.kind === 'schematic';
  const isStage = () => lab?.kind === 'stage_flow';
  const playing = () => mode === 'anim' ? movie.playing : isDiagram() ? diagram.playing : frame !== null;
  function name(id, text) {
    const el = $(id);
    if (el.title !== text) {
      el.title = text;
      el.setAttribute('aria-label', text);
    }
  }

  function sync() {
    if (!mode) return;
    const clip = mode === 'anim', drawing = !clip && isDiagram();
    const waiting = drawing && diagram.blocked();
    if (clip) {
      slider.max = movie.max;
      slider.value = movie.index;
      $('visualTime').textContent = movie.time;
    } else {
      if (drawing) position = diagram.index;
      slider.value = example || isStage() ? Math.floor(position) : position;
      $('visualTime').textContent = example ? example.valueText(Number(slider.value)) : '';
    }
    const value = Number(slider.value);
    const label = clip ? 'Frame ' + (value + 1) + ' of ' + (movie.max + 1)
      : drawing || isStage() ? 'Step ' + (value + 1) + ' of ' + (+slider.max + 1)
      : example ? example.valueText(value) : $('rmVisNum').textContent;
    slider.setAttribute('aria-valuetext', label || String(value));
    slider.disabled = clip && !movie.ready;
    const pct = (value - +slider.min) / (+slider.max - +slider.min || 1);
    slider.style.setProperty('--played', (100 * pct) + '%');
    $('visualPrev').disabled = slider.disabled || value <= +slider.min;
    $('visualNext').disabled = slider.disabled || waiting || value >= +slider.max;
    $('visualReset').disabled = slider.disabled;
    $('visualPlay').disabled = slider.disabled || waiting;
    $('visualPlay').classList.toggle('playing', playing());
    name('visualPlay', playing() ? 'Pause' : 'Play');
  }

  function paint() {
    if (mode !== 'lab' || panel.hidden) return;
    if (isDiagram()) diagram.redraw();
    else if (example) example.draw(example.continuous && !reducedMotion() ? position : +slider.value);
    else plots.draw(lab, +slider.value);
  }

  function pause() {
    movie.pause();
    if (frame !== null) cancelAnimationFrame(frame);
    frame = lastTick = null;
    if (isDiagram()) diagram.pause();
    sync();
  }

  function seek(value, animate = false) {
    pause();
    if (mode === 'anim') return movie.seek(value);
    if (isDiagram()) return diagram.seek(value, animate);
    slider.value = value;
    position = +slider.value;
    dirty = true;
    paint();
    sync();
  }

  function tick(now) {
    if (frame === null) return;
    if (document.hidden || panel.inert || panel.hidden || $('vRooms').hidden) return pause();
    const delta = Math.min(100, now - (lastTick ?? now)) * speed();
    lastTick = now;
    const distance = +slider.max - +slider.min;
    const interval = example?.interval || (isStage() ? 1550 : 0);
    const progress = position + delta * (interval ? 1 / interval : distance / 6500);
    const end = progress >= +slider.max;
    const old = slider.value;
    position = end ? +slider.max : progress;
    slider.value = interval ? Math.floor(position) : position;
    dirty = true;
    if (example?.continuous && !reducedMotion()) example.draw(position);
    else if (old !== slider.value || end) {
      if (example) example.draw(+slider.value);
      else plots.draw(lab, +slider.value);
    }
    if (end) {
      frame = lastTick = null;
      position = +slider.max;
    } else frame = requestAnimationFrame(tick);
    if (old !== slider.value || end) sync();
  }

  function play() {
    if (!mode || panel.inert || document.hidden || $('vRooms').hidden || playing()) return;
    if (mode === 'anim') return movie.play();
    if (isDiagram()) return diagram.play();
    if (position >= +slider.max) seek(+slider.min);
    lastTick = null;
    frame = requestAnimationFrame(tick);
    sync();
  }

  function configure() {
    const clip = mode === 'anim';
    const count = lab?.steps?.length || lab?.stages?.length;
    const p = clip ? { label: 'Frame', min: 0, max: movie.max, step: 1 } :
      example?.param || lab.param || { label: lab.slider_label || 'Step', min: 0, max: count - 1, step: 1 };
    slider.min = p.min;
    slider.max = p.max;
    slider.step = p.step || 1;
    $('rmSliderLab').textContent = p.label;
    name('visualNext', clip ? 'Next frame' : 'Next step');
    name('visualPrev', clip ? 'Previous frame' : 'Previous step');
    sync();
  }

  function changeMode(next) {
    if (mode === next) return;
    pause();
    const mapped = lab && lab.kind === movie.labKind;
    if (next === 'anim' && mapped && dirty) movie.sync(position);
    if (next === 'lab' && mapped && movie.labValue != null && movie.index !== lastMovieFrame) {
      position = movie.labValue;
    }
    if (next === 'lab') {
      lastMovieFrame = movie.index;
      dirty = false;
    }
    mode = next;
    const clip = mode === 'anim';
    $('rmVisModes').hidden = !(hasMovie && lab);
    $('rmVisModes').dataset.mode = mode;
    for (const id of ['rmModeAnim', 'rmModeLab']) {
      const active = (id === 'rmModeAnim') === clip;
      $(id).classList.toggle('on', active);
      $(id).setAttribute('aria-selected', String(active));
      $(id).tabIndex = active ? 0 : -1;
    }
    $('rmAnimPane').hidden = !clip;
    $('rmLabPane').hidden = clip;
    if (!clip && isDiagram() && !labLoaded) {
      labLoaded = true;
      diagram.load(lab);
    }
    configure();
    if (!clip && !isDiagram()) {
      position = +slider.value;
      paint();
      sync();
    }
  }

  let labLoaded = false;
  function clear() {
    pause();
    if (expanded()) shrink();
    example?.dispose?.();
    mode = roomKey = lab = example = lastMovieFrame = null;
    diagram.clear();
    if (hasMovie) movie.load(null);
    hasMovie = dirty = labLoaded = false;
    $('rmExample').replaceChildren();
    panel.hidden = true;
  }

  function show(room, allowAutomatic) {
    if (room.locked) return clear();
    const key = JSON.stringify([room.id, room.visual, room.animation, room.visual_spec, allowAutomatic,
      allowAutomatic && !room.visual_spec && [room.title, room.lesson_md]]);
    if (roomKey === key) {
      if (mode) paint();
      return;
    }
    clear();
    roomKey = key;
    hasMovie = !!room.animation?.src;
    if (hasMovie) {
      movie.load(room.animation);
      movie.speed(speed());
      $('rmAnimTitle').textContent = room.animation.title || 'Concept animation';
      $('rmAnimCap').textContent = room.animation.caption || '';
      $('rmAnimCap').hidden = !room.animation.caption;
    }
    lab = room.visual_spec || plots.preset(movie.labKind || room.visual, movie.prediction);
    const template = !lab && !hasMovie && allowAutomatic && conceptTemplate(room);
    if (template) lab = conceptPlot(template);
    const inferred = !lab && !hasMovie && !template && allowAutomatic && labFromRoom(room);
    if (inferred) lab = inferred;
    if (GraspLiveLab.supports(lab)) {
      try {
        example = GraspLiveLab.create(lab, $('rmExample'), {
          pause, seek, expression: plots.expression,
          reconfigure(value) { position = value; configure(); seek(value); }
        }, !!inferred);
        lab = example;
      } catch (error) {
        // A bad optional visual should never make the room unreadable.
        $('rmExample').replaceChildren();
        lab = null;
        console.warn('Cannot display Live Lab', error);
      }
    }
    if (template && !lab) {
      example = createConceptLab(template, $('rmExample'), function () {
        pause();
        configure();
        seek(example.param.default);
      });
      lab = example;
    }
    if (!lab && !hasMovie) return;
    panel.hidden = false;
    if (lab) {
      position = lab.param?.default ?? 0;
      $('rmVisTitle').textContent = lab.title;
      $('rmVisNum').textContent = example ? example.badge || 'Illustrative example' : '';
      $('rmVisPredictTxt').textContent = lab.predict || '';
      $('rmVisPredict').hidden = !lab.predict;
      $('rmStageFlow').hidden = !isStage();
      $('rmSchematic').hidden = !isDiagram();
      $('rmExample').hidden = !example;
      $('rmCanvas').hidden = !!(example || isStage() || isDiagram());
      $('rmCanvas').setAttribute('aria-label', lab.title);
    }
    changeMode(hasMovie ? 'anim' : 'lab');
    if (hasMovie && !reducedMotion()) play();
  }

  $('visualPlay').onclick = () => playing() ? pause() : play();
  $('visualReset').onclick = () => {
    pause();
    if (mode === 'anim') return movie.seek(0);
    if (isDiagram()) return diagram.reset();
    if (example) { example.reset(); configure(); }
    seek(lab.param?.default ?? 0);
  };
  $('visualPrev').onclick = () => seek(+slider.value - +slider.step);
  $('visualNext').onclick = () => seek(+slider.value + +slider.step, true);
  slider.oninput = () => seek(+slider.value);
  rate.onchange = () => movie.speed(speed());
  $('rmModeAnim').onclick = () => changeMode('anim');
  $('rmModeLab').onclick = () => changeMode('lab');
  $('rmVisModes').onkeydown = e => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const clip = e.key === 'Home' || (e.key !== 'End' && mode !== 'anim');
    changeMode(clip ? 'anim' : 'lab');
    $(clip ? 'rmModeAnim' : 'rmModeLab').focus();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('pagehide', pause);
  window.addEventListener('resize', paint);

  // A modal provides the same focus trap and Escape behaviour on mobile browsers
  // that cannot put an arbitrary element into native full screen.
  const fallback = document.createElement('dialog');
  fallback.className = 'visual-dialog';
  fallback.setAttribute('aria-label', 'Concept visual');
  const anchor = document.createComment('Visual');
  panel.before(anchor);
  document.body.append(fallback);
  function expanded() { return document.fullscreenElement === panel || fallback.open; }
  function resize() {
    name('visualExpand', expanded() ? 'Exit full screen' : 'Full screen');
    panel.classList.toggle('expanded', expanded());
    requestAnimationFrame(paint);
  }
  function shrink() {
    if (fallback.open) {
      anchor.after(panel);
      fallback.close();
      resize();
      $('visualExpand').focus({ preventScroll: true });
    } else if (document.fullscreenElement === panel) document.exitFullscreen().catch(resize);
  }
  document.addEventListener('fullscreenchange', resize);
  fallback.oncancel = e => { e.preventDefault(); shrink(); };
  $('visualExpand').onclick = async () => {
    if (expanded()) return shrink();
    if (panel.requestFullscreen) {
      try { await panel.requestFullscreen(); return; } catch (_) { /* Use the modal. */ }
    }
    if (panel.hidden || panel.inert) return;
    fallback.append(panel);
    fallback.showModal();
    resize();
    $('visualExpand').focus();
  };
  return { show, pause, clear };
}
