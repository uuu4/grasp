/* The bundled Manim renders use 30 fps. Cue times follow samples/manim_scenes.py.
 * Keep the rendered frames immutable. The companion lab computes new values locally. */
function GraspManim({ $, onChange }) {
  var video = $('rmVideo'), cues = $('animCues');
  const fps = 30;
  var scene = null, source = '', lastFrame = 0, ready = false;
  var scenes = {
    'flow-matching-en/room1_flow.mp4': {
      lab: 'sampling_space',
      label: 'Transport time',
      stops: [['t = 0', 1.9], ['t = 0.5', 3.7], ['t = 1', 5.6], ['Rewind', 8.5]],
      predict: 'Move time back and forth. Do the highlighted particles end up in the same cluster?',
      time: function (v) { return 1.9 + 3.6 * Math.acos(1 - v / 50) / Math.PI; },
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
      time: function (v) { return ({ 25: 2.8, 80: 5.1, 120: 7.7 })[v]; },
      value: function (s) { return s < 3.4 ? 25 : s < 5.7 ? 80 : 120; }
    },
    'flow-matching-en/room3_brownian.mp4': {
      lab: 'brownian_scale',
      label: 'Steps',
      stops: [['n = 16', 2.8], ['n = 64', 5.2], ['n = 220', 7.8]],
      predict: 'Increase n. Which scaling keeps the variance at 1? The lab uses a separate reproducible random walk.',
      time: function (v) { return ({ 16: 2.8, 64: 5.2, 220: 7.8 })[v]; },
      value: function (s) { return s < 3.5 ? 16 : s < 5.85 ? 64 : 220; }
    },
    'quantum-tunneling-en/room1_tunneling.mp4': {
      lab: 'quantum_barrier',
      label: 'Wave phase',
      stops: [['0', 0], ['π/2', 0.625], ['π', 1.25], ['3π/2', 1.875]],
      predict: 'The phase moves in the clip. Now vary the barrier width. What happens to the transmitted amplitude?',
      // Phase in the movie and barrier width in the lab are independent.
      value: function () { return null; }
    }
  };

  function frame() {
    return Math.min(lastFrame, Math.floor(video.currentTime * fps + 0.001));
  }

  function update() {
    if (scene && ready) scene.stops.forEach(function (stop, i) {
      cues.children[i + 1].setAttribute('aria-pressed', String(frame() === Math.round(stop[1] * fps)));
    });
    onChange();
  }

  function jump(n) {
    if (!ready) return;
    video.pause();
    // Seek just inside the frame to avoid landing on the preceding sample.
    video.currentTime = (Math.max(0, Math.min(n, lastFrame)) + 0.01) / fps;
    update();
  }

  video.onloadedmetadata = function () {
    if (!source || !Number.isFinite(video.duration) || !video.duration) return;
    lastFrame = Math.max(0, Math.round(video.duration * fps) - 1);
    ready = true;
    cues.hidden = !scene;
    update();
  };
  video.onerror = function () {
    if (!source || !video.error) return;
    $('animError').hidden = false;
    ready = false;
    cues.hidden = true;
    update();
  };
  video.onplay = video.onpause = video.ontimeupdate = video.onseeked = update;
  function load(anim) {
    video.pause();
    source = anim ? anim.src : '';
    var key = source.replace(/^\/static\/samples\//, '');
    scene = Object.prototype.hasOwnProperty.call(scenes, key) ? scenes[key] : null;
    cues.textContent = '';
    $('animError').hidden = true;
    lastFrame = 0;
    ready = false;
    cues.hidden = true;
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
    video.load();
  }
  return {
    load, seek: jump,
    get ready() { return ready; },
    get playing() { return !video.paused; },
    get index() { return frame(); },
    get max() { return lastFrame; },
    get time() { return ready ? (frame() / fps).toFixed(2) + ' / ' + video.duration.toFixed(2) + ' s' : ''; },
    get labKind() { return scene && scene.lab; },
    get prediction() { return scene ? scene.predict : ''; },
    get labValue() { return scene && ready ? scene.value(video.currentTime) : null; },
    sync(value) {
      if (!scene || !scene.time || !ready || Math.round(scene.value(video.currentTime)) === value) return;
      const time = scene.time(value);
      if (Number.isFinite(time)) jump(time * fps);
    },
    speed(value) { video.defaultPlaybackRate = video.playbackRate = value; },
    pause() { video.pause(); },
    play() {
      if (source && !$('rmVis').inert && !$('rmAnimPane').hidden && !$('vRooms').hidden) {
        video.play().catch(update);
      }
    }
  };
}
