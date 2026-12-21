/* The bundled Manim renders use 30 fps. Cue times follow samples/manim_scenes.py.
 * Keep the rendered frames immutable. The companion lab computes new values locally. */
function GraspManim($) {
  'use strict';
  var video = $('rmVideo'), seek = $('animSeek'), cues = $('animCues');
  var rate = $('rmAnimRate'), toggle = $('rmAnimToggle'), fps = 30;
  var scene = null, source = '', lastFrame = 0;
  var scenes = {
    'flow-matching-en/room1_flow.mp4': {
      lab: 'sampling_space',
      label: 'Transport time',
      stops: [['t = 0', 1.9], ['t = 0.5', 3.7], ['t = 1', 5.6], ['Rewind', 8.5]],
      predict: 'Move time back and forth. Do the highlighted particles end up in the same cluster?',
      value: function (s) {
        if (s <= 1.9) return 0;
        if (s < 5.5) return 50 * (1 - Math.cos(Math.PI * (s - 1.9) / 3.6));
        if (s <= 7.8) return 100;
        var u = Math.min(1, (s - 7.8) / 1.4);
        return 100 * (u < 0.5 ? 1 - 4 * u * u * u : 4 * Math.pow(1 - u, 3));
      }
    },
    'flow-matching-en/room2_euler.mp4': {
      lab: 'euler_step',
      label: 'Step size',
      stops: [['h = 0.25', 2.8], ['h = 0.80', 5.1], ['h = 1.20', 7.7]],
      predict: 'What happens to the oscillations as h crosses 1? Compare the points with the dashed exact solution.',
      value: function (s) { return s < 3.4 ? 25 : s < 5.7 ? 80 : 120; }
    },
    'flow-matching-en/room3_brownian.mp4': {
      lab: 'brownian_scale',
      label: 'Steps',
      stops: [['n = 16', 2.8], ['n = 64', 5.2], ['n = 220', 7.8]],
      predict: 'Increase n. Which scaling keeps the variance at 1? The lab uses a separate reproducible random walk.',
      value: function (s) { return s < 3.5 ? 16 : s < 5.85 ? 64 : 220; }
    },
    'quantum-tunneling-en/room1_tunneling.mp4': {
      lab: 'quantum_barrier',
      label: 'Wave phase',
      stops: [['0', 0], ['π/2', 0.625], ['π', 1.25], ['3π/2', 1.875]],
      predict: 'The phase moves in the clip. Now vary the barrier width. What happens to the transmitted amplitude?',
      value: function () { return 2.1; }
    }
  };

  function setReady(ready) {
    seek.disabled = rate.disabled = toggle.disabled = $('rmAnimReplay').disabled = !ready;
    $('animPrev').disabled = $('animNext').disabled = !ready;
    cues.hidden = !ready || !scene;
  }
  function update() {
    if (!source || !Number.isFinite(video.duration) || video.duration <= 0) return;
    var frame = Math.min(lastFrame, Math.floor(video.currentTime * fps + 0.001));
    seek.value = String(frame);
    $('animTime').textContent = (frame / fps).toFixed(2) + ' / ' + video.duration.toFixed(2) + ' s';
    seek.setAttribute('aria-valuetext', 'Frame ' + (frame + 1) + ' of ' + (lastFrame + 1));
    $('animPrev').disabled = frame === 0;
    $('animNext').disabled = frame === lastFrame;
    if (scene) scene.stops.forEach(function (stop, i) {
      cues.children[i + 1].setAttribute('aria-pressed', String(frame === Math.round(stop[1] * fps)));
    });
  }
  function jump(frame) {
    if (seek.disabled) return;
    video.pause();
    // Aim just inside the frame to avoid rounding to the preceding sample.
    video.currentTime = (Math.max(0, Math.min(frame, lastFrame)) + 0.01) / fps;
    update();
  }
  function play() {
    if (!source || $('rmVis').inert || $('rmAnimPane').hidden || $('vRooms').hidden) return;
    video.playbackRate = Number(rate.value);
    video.play().catch(function () { if (video.paused) toggle.textContent = 'Play'; });
  }
  video.onloadedmetadata = function () {
    if (!source || !Number.isFinite(video.duration) || !video.duration) return;
    lastFrame = Math.max(0, Math.round(video.duration * fps) - 1);
    seek.max = String(lastFrame);
    setReady(true);
    update();
  };
  video.onerror = function () {
    if (!source || !video.error) return;
    $('animError').hidden = false;
    $('animTimeline').hidden = true;
    setReady(false);
  };
  video.onplay = function () { toggle.textContent = 'Pause'; };
  video.onpause = function () { toggle.textContent = 'Play'; update(); };
  video.ontimeupdate = video.onseeked = update;
  rate.onchange = function () { video.playbackRate = Number(rate.value); };
  toggle.onclick = function () { if (video.paused) play(); else video.pause(); };
  $('rmAnimReplay').onclick = function () { jump(0); play(); };
  $('animPrev').onclick = function () { jump(Number(seek.value) - 1); };
  $('animNext').onclick = function () { jump(Number(seek.value) + 1); };
  seek.oninput = function () { jump(Number(seek.value)); };
  document.addEventListener('visibilitychange', function () { if (document.hidden) video.pause(); });

  function load(anim) {
    video.pause();
    source = anim ? anim.src : '';
    var key = source.replace(/^\/static\/samples\//, '');
    scene = Object.prototype.hasOwnProperty.call(scenes, key) ? scenes[key] : null;
    cues.textContent = '';
    toggle.textContent = 'Play';
    $('animTime').textContent = '';
    $('animError').hidden = true;
    $('animTimeline').hidden = false;
    seek.value = '0';
    setReady(false);
    if (!source) {
      video.removeAttribute('src');
      video.removeAttribute('poster');
      video.load();
      return;
    }
    if (scene) {
      var label = document.createElement('span');
      label.className = 'lab';
      label.textContent = scene.label;
      cues.appendChild(label);
      scene.stops.forEach(function (stop) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rm-vbtn';
        btn.textContent = stop[0];
        btn.onclick = function () { jump(Math.round(stop[1] * fps)); };
        cues.appendChild(btn);
      });
    }
    if (anim.poster) video.poster = anim.poster;
    else video.removeAttribute('poster');
    video.src = source;
    video.defaultPlaybackRate = Number(rate.value);
    video.load();
  }
  return {
    load: load, play: play,
    pause: function () { video.pause(); },
    labKind: function () { return scene && scene.lab; },
    prediction: function () { return scene ? scene.predict : ''; },
    labValue: function () { return scene ? scene.value(video.currentTime) : null; }
  };
}
