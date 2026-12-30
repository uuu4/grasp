function formatSchUnit(u) {
  if (!u) return '';
  return /^[\d\p{L}]/u.test(u) ? (' ' + u) : u;
}

function GraspPlots({ $, esc, seek }) {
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

  const presets = {
    quantum_barrier: ['Wave envelope · |ψ(x)|', 'Barrier width', 0, 5, 0.1, 2.1],
    sampling_space: ['From noise to data islands', 'Time t', 0, 100, 1, 45],
    flow_field: ['Linear flow · u(x) = −2x', 'Time t', 0, 100, 1, 35],
    euler_step: ['Euler step vs exact curve · u(x) = −2x', 'Step size h', 10, 125, 5, 25],
    brownian_scale: ['Scaling test: h vs √h vs 1', 'Steps n', 10, 300, 1, 80],
    ou_equilibrium: ['Ornstein-Uhlenbeck · θ = 0.5', 'Noise σ', 0, 200, 5, 70]
  };
  function preset(name, predict) {
    if (!Object.prototype.hasOwnProperty.call(presets, name)) return null;
    const [title, label, min, max, step, initial] = presets[name];
    return {kind: name, title, predict, param: { label, min, max, step, default: initial }};
  }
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
        seek(i);
        box.querySelector('.sf-node.on').focus({preventScroll: true});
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

  const tokenCache = new WeakMap();
  function drawParametricCurve(spec, pVal) {
    // Reduce the logical width on phones so axis text stays at reading size.
    var W = Math.max(250, Math.min(540, Math.round($('rmCanvas').getBoundingClientRect().width)));
    var H = W < 380 ? 218 : 196;
    var ctx = labContext(W, H);
    if (!ctx) return;

    var x0 = spec.x_range[0], x1 = spec.x_range[1];
    var y0 = spec.y_range[0], y1 = spec.y_range[1];
    var padL = W < 380 ? 34 : 44, padR = W < 380 ? 12 : 20, padT = 28, padB = 42;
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
    const dx = niceLabStep((x1 - x0) / (W < 380 ? 4 : 6));
    ctx.textAlign = 'center';
    for (let i = 0; i < 10; i++) {
      const x = (Math.ceil(x0 / dx) + i) * dx;
      if (x > x1) break;
      const tick = formatLabTick(x, dx);
      if (px(x) + ctx.measureText(tick).width / 2 <= W) ctx.fillText(tick, px(x), H - padB + 14);
    }
    ctx.textAlign = 'left';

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
      if (!tokenCache.has(cv)) tokenCache.set(cv, tokenizeMathExpr(cv.expr));
      var toks = tokenCache.get(cv);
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
    var axisMax = (W - padR - 8) / 2 - 8;
    ctx.fillText(fitLabText(ctx, spec.x_label || 'x', axisMax - 12) + ' →', 8, H - 8);
    ctx.textAlign = 'right';
    ctx.fillText('↑ ' + fitLabText(ctx, spec.y_label || 'y', axisMax - 12), W - padR, H - 8);
    ctx.textAlign = 'left';
    var pm = spec.param || {};
    var pTxt = (pm.name || 'p') + ' = ' + String(Number(pVal.toFixed((pm.step || 0.1) >= 1 ? 0 : 2))) + formatSchUnit(pm.unit);
    var refTxt = primaryValAtRef != null ? ('  ·  at x=' + formatLabTick(refX, Number.isInteger(refX) ? 1 : (x1 - x0) / 100) + ': ' + formatLabTick(primaryValAtRef, (y1 - y0) / 40)) : '';
    $('rmVisNum').textContent = pTxt + refTxt;
  }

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

  function draw(spec, val) {
    const roomVisKind = spec.kind;
    if (spec.kind === 'stage_flow') return renderStageFlow(spec, val);
    if (spec.kind === 'parametric_curve') return drawParametricCurve(spec, val);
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

  function expression(expr) {
    const tokens = tokenizeMathExpr(expr);
    return (x, p) => evalSafeMathTokens(tokens, x, p);
  }
  return { preset, draw, expression };
}
