function GraspSchematic({ $, esc, reducedMotion, speed, onChange }) {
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
    onChange();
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

    if (SCH.ro) SCH.ro.disconnect();
    if (window.ResizeObserver) {
      SCH.ro = new ResizeObserver(function () {
        if (SCH.spec && !$('rmSchematic').hidden) {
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
      onChange();
      if (reveals) return;
      drawSchematicOverlay(SCH.activeArrows);
      if (SCH.resumeAfterAsk && stepIdx < SCH.spec.steps.length - 1) {
        SCH.resumeAfterAsk = false;
        SCH.playing = true;
        onChange();
        SCH.playTimer = setTimeout(function () { goToSchematicStep(stepIdx + 1, true); }, 650 / speed());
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
    var step = SCH.spec.steps[clamped];

    if ($('schCapIdx')) $('schCapIdx').textContent = '/' + String(clamped + 1).padStart(2, '0');
    if ($('schCapTxt')) $('schCapTxt').textContent = step.caption || '';
    $('rmVisNum').textContent = 'STEP ' + (clamped + 1) + ' / ' + SCH.spec.steps.length + (step.ask && !SCH.askSolved[clamped] ? ' · PREDICT' : '');
    onChange();

    // Pause automatically on unanswered ask step
    if (step.ask && !SCH.askSolved[clamped]) {
      if (SCH.playing) { SCH.resumeAfterAsk = true; SCH.playing = false; onChange(); }
      SCH.activeArrows = [];
      applySchematicStateToDOM(schematicAskState(step, SCH.snapsBefore[clamped]));
      setupAskInteraction(clamped);
      SCH.rafIds.push(requestAnimationFrame(function () { drawSchematicOverlay(SCH.activeArrows); }));
      return;
    }

    setupAskInteraction(clamped);
    var tracesAll = collectStepTraces(step, SCH.snapsBefore[clamped]);
    SCH.activeArrows = tracesAll;

    var shouldAnim = !!(animate && !reducedMotion() && (step.ops || []).length > 0);
    if (!shouldAnim) {
      applySchematicStateToDOM(SCH.snapsAfter[clamped]);
      SCH.rafIds.push(requestAnimationFrame(function () { drawSchematicOverlay(tracesAll); }));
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
        var tm0 = setTimeout(function () { runPhase(pIdx + 1); }, 360 / speed());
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

      var dur = 640 / speed();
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
          var tm1 = setTimeout(function () { runPhase(pIdx + 1); }, 180 / speed());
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
      onChange();
      return;
    }
    SCH.playTimer = setTimeout(function () {
      if (!SCH.playing) return;
      goToSchematicStep(curIdx + 1, true);
    }, 1150 / speed());
  }

  function clear() {
    stopSchematicTimers();
    if (SCH.ro) SCH.ro.disconnect();
    SCH.ro = SCH.spec = null;
    SCH.playing = SCH.resumeAfterAsk = false;
    $('schRevealBtn').onclick = null;
    $('schGrid').replaceChildren();
    $('schOverlay').replaceChildren();
  }

  function reset() {
    SCH.playing = SCH.resumeAfterAsk = false;
    SCH.askSolved = {};
    SCH.askFirstTry = {};
    goToSchematicStep(0, false);
  }

  function load(spec) {
    clear();
    SCH.spec = spec;
    var snaps = computeSchematicSnapshots(spec);
    SCH.snapsBefore = snaps.before;
    SCH.snapsAfter = snaps.after;
    SCH.activeArrows = [];
    buildSchematicDOM(spec);
    reset();
  }

  function blocked() {
    return firstUnsolvedAskIdx() === SCH.stepIdx;
  }

  function play() {
    if (!SCH.spec || blocked()) return;
    SCH.playing = true;
    goToSchematicStep(SCH.stepIdx >= SCH.spec.steps.length - 1 ? 0 : SCH.stepIdx + 1, true);
  }

  function pause() {
    if (!SCH.spec) return;
    const moving = SCH.rafIds.length || SCH.phaseTimers.length;
    stopSchematicPlayback();
    // A paused transfer must leave a complete, inspectable step.
    if (moving) goToSchematicStep(SCH.stepIdx, false);
  }

  return {
    load, play, pause, reset, clear, blocked,
    get index() { return SCH.stepIdx; },
    get playing() { return SCH.playing; },
    seek: goToSchematicStep,
    redraw() {
      if (!SCH.spec) return;
      updateSchematicRowStacking();
      drawSchematicOverlay(SCH.activeArrows);
    }
  };
}
