/* The server validates the data. Each renderer owns its content and exposes
 * one discrete axis to the room player. Never interpret lesson text as markup. */
const GraspLiveLab = (() => {
  const names = {graph:'Graph', hierarchy:'Hierarchy', timeline:'Timeline', flow:'Flow',
    comparison:'Comparison', matrix:'Matrix', simulation:'Simulation'};
  const render = {graph: network, hierarchy: network, timeline: sequence, flow: sequence,
    comparison: comparison, matrix: matrix, simulation: simulation};
  const supports = spec => spec && (spec.kind === 'lab' || Object.hasOwn(render, spec.kind));
  const fmt = n => String(Number(n.toPrecision(6)));
  const idx = i => String(i + 1).padStart(2, '0');

  function el(parent, tag, css, text) {
    const item = document.createElement(tag);
    if (css) item.className = css;
    if (text != null) item.textContent = text;
    parent.append(item);
    return item;
  }
  function svg(parent, tag, attributes) {
    const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, value);
    parent.append(item);
    return item;
  }
  function button(parent, css, label, onClick) {
    const b = el(parent, 'button', css);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.onclick = onClick;
    return b;
  }
  function mark(buttons, selected) {
    buttons.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === selected)));
  }
  function axis(label, count, draw, interval = 2400) {
    return {param: {label, min: 0, max: count - 1, step: 1, default: 0}, interval, draw,
      valueText: i => (i + 1) + ' / ' + count};
  }
  function create(spec, host, tools, inferred) {
    const views = spec.kind === 'lab' ? spec.views : [spec];
    const root = el(host, 'div', 'live-lab');
    let active = 0;
    const switches = [];
    if (views.length > 1) {
      const tabs = el(root, 'div', 'll-switch');
      tabs.setAttribute('role', 'group');
      tabs.setAttribute('aria-label', 'Lab view');
      views.forEach((view, i) => {
        const label = names[view.kind];
        const btn = button(tabs, '', label, () => {
          if (i === active) return;
          tools.pause();
          current().host.hidden = true;
          active = i;
          current().host.hidden = false;
          mark(switches, active);
          tools.reconfigure(current().position);
        });
        btn.textContent = label;
        switches.push(btn);
      });
      mark(switches, active);
    }
    const panes = views.map((view, i) => {
      const host = el(root, 'div', 'll-pane');
      host.hidden = i !== 0;
      const player = render[view.kind](host, view, tools);
      return {host, player, position: player.param.default};
    });
    const current = () => panes[active];
    // A change in column width (outline, fullscreen, fonts) need not resize window.
    const observer = typeof ResizeObserver === 'function' && new ResizeObserver(() => {
      if (root.isConnected && root.offsetWidth) current().player.layout?.();
    });
    if (observer) observer.observe(root);
    return {
      title: spec.title, predict: spec.predict,
      badge: (inferred ? 'From this room · ' : '') + (views.length > 1 ? '2 views'
        : spec.kind === 'simulation' ? 'Illustrative simulation' : names[spec.kind]),
      get param() { return current().player.param; },
      get interval() { return current().player.interval; },
      valueText: i => current().player.valueText(i),
      draw(i) {
        current().position = i;
        current().player.draw(i);
      },
      reset() {
        current().player.reset?.();
      },
      dispose() { if (observer) observer.disconnect(); }
    };
  }

  function sequence(host, view, {seek}) {
    const timeline = view.kind === 'timeline';
    const stage = el(host, 'div', 'll-stage ll-sequence ' + (timeline ? 'll-timeline' : 'll-flow'));
    const track = el(stage, 'div', 'll-track');
    const steps = view.items.map((item, i) => {
      const name = item.at(-2);
      const b = button(track, 'll-step', (timeline ? item[0] : 'Step ' + (i + 1)) + ' · ' + name, () => seek(i));
      el(b, 'span', 'll-stop', timeline ? item[0] : idx(i));
      el(b, 'span', 'll-step-name', name);
      return b;
    });
    const readout = el(stage, 'div', 'll-event');
    readout.setAttribute('aria-live', 'polite');
    readout.setAttribute('aria-atomic', 'true');
    const key = el(readout, 'span', 'll-kicker');
    const label = el(readout, 'strong');
    const detail = el(readout, 'p');
    return axis(timeline ? 'Event' : 'Step', steps.length, i => {
      mark(steps, i);
      steps.forEach((btn, n) => btn.classList.toggle('past', n < i));
      const item = view.items[i];
      key.textContent = timeline ? item[0] : 'Step ' + idx(i);
      label.textContent = item.at(-2);
      detail.textContent = item.at(-1);
    }, 3400);
  }

  function comparison(host, {columns, rows}, {seek}) {
    const stage = el(host, 'div', 'll-stage ll-comparison');
    const choices = el(stage, 'div', 'll-criteria');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', 'Compare by');
    const tabs = rows.map(([label], i) => {
      const b = button(choices, '', label, () => seek(i));
      b.textContent = label;
      return b;
    });
    const grid = el(stage, 'dl', 'll-alternatives');
    grid.setAttribute('aria-live', 'polite');
    grid.setAttribute('aria-atomic', 'true');
    const values = columns.map(label => {
      const col = el(grid, 'div');
      el(col, 'dt', '', label);
      return el(col, 'dd');
    });
    return axis('Criterion', rows.length, i => {
      mark(tabs, i);
      values.forEach((cell, j) => { cell.textContent = rows[i][j + 1]; });
    }, 3600);
  }

  function matrix(host, {columns, rows}, {seek}) {
    const stage = el(host, 'div', 'll-stage ll-matrix');
    const wrap = el(stage, 'div', 'll-scroll');
    const table = el(wrap, 'table');
    table.style.minWidth = (columns.length * 56 + 86) + 'px';
    const headers = el(el(table, 'thead'), 'tr');
    el(headers, 'td');
    const colHeads = columns.map(name => {
      const th = el(headers, 'th', '', name);
      th.scope = 'col';
      return th;
    });
    const data = rows.flatMap(row => row.slice(1));
    const min = Math.min(...data), max = Math.max(...data);
    const body = el(table, 'tbody');
    const cells = [], rowHeads = [];
    rows.forEach(([name, ...values], r) => {
      const tr = el(body, 'tr');
      const th = el(tr, 'th', '', name);
      th.scope = 'row';
      rowHeads.push(th);
      values.forEach((v, c) => {
        const i = cells.length;
        const b = button(el(tr, 'td'), 'll-cell', [name, columns[c], v].join(' · '), () => seek(i));
        const fraction = min === max ? .5 : (v - min) / (max - min);
        b.style.setProperty('--heat', .055 + fraction * .46);
        b.textContent = fmt(v);
        b.title = String(v);
        // Keep one tab stop even in a 48-cell matrix.
        b.onkeydown = event => {
          const n = columns.length;
          const target = {ArrowRight:i+1, ArrowLeft:i-1, ArrowUp:i-n, ArrowDown:i+n,
            Home:event.ctrlKey ? 0 : r*n, End:event.ctrlKey ? data.length-1 : (r+1)*n-1}[event.key];
          if (!Number.isInteger(target)) return;
          event.preventDefault();
          if (target < 0 || target >= data.length) return;
          seek(target);
          cells[target].focus({preventScroll:true});
        };
        cells.push(b);
      });
    });
    const info = el(stage, 'div', 'll-key');
    const text = el(info, 'span');
    text.setAttribute('aria-live', 'polite');
    if (max !== min) {
      const legend = el(info, 'span', 'll-scale', fmt(min));
      el(legend, 'i');
      el(legend, 'span', '', fmt(max));
    }
    let selected = 0;
    function layout() {
      if (wrap.scrollWidth <= wrap.clientWidth || !wrap.clientWidth) return;
      // A button's offsetParent can be its own td. Compare viewport rectangles
      // to keep the cell in view beside the sticky row heading.
      const bounds = wrap.getBoundingClientRect();
      const cell = cells[selected].getBoundingClientRect();
      const left = bounds.left + rowHeads[0].offsetWidth + 4;
      if (cell.right > bounds.right) wrap.scrollLeft += Math.ceil(cell.right - bounds.right) + 4;
      else if (cell.left < left) wrap.scrollLeft -= Math.ceil(left - cell.left) + 4;
    }
    const player = axis('Cell', cells.length, i => {
      selected = i;
      const r = Math.floor(i / columns.length), c = i % columns.length;
      mark(cells, i);
      cells.forEach((b, j) => { b.tabIndex = j === i ? 0 : -1; });
      colHeads.forEach((th, j) => th.classList.toggle('active', j === c));
      rowHeads.forEach((th, j) => th.classList.toggle('active', j === r));
      text.textContent = rows[r][0] + ' · ' + columns[c] + ' = ' + data[i];
      layout();
    }, 1350);
    return {...player, layout};
  }

  // Visit each branch from the root even if the author supplied edges out of
  // order. A parent's grid area spans precisely the leaves below it.
  function treeLayout({nodes, edges}) {
    const root = nodes.findIndex((_, i) => edges.every(([, to]) => to !== i));
    const places = [], ordered = [];
    let leaves = 0, levels = 0;
    function visit(node, level) {
      const start = leaves;
      levels = Math.max(levels, level + 1);
      for (const edge of edges.filter(e => e[0] === node)) {
        ordered.push(edge);
        visit(edge[1], level + 1);
      }
      if (leaves === start) leaves++;
      places[node] = [level, start, leaves - start];
    }
    visit(root, 0);
    return {root, leaves, levels, places, ordered};
  }

  function orbit(map, buttons) {
    const count = buttons.length, width = map.clientWidth;
    const maxW = Math.min(168, width / (count < 5 ? 2.5 : 3.5));
    buttons.forEach(b => { b.style.maxWidth = maxW + 'px'; });
    const points = buttons.map((b, i) => {
      const angle = Math.PI * ((2 * i + (count % 2 ? 0 : 1)) / count - .5);
      return {x: Math.cos(angle), y: count === 2 ? 0 : Math.sin(angle), w: b.offsetWidth, h: b.offsetHeight};
    });
    const left = Math.min(...points.map(p => p.x)), right = Math.max(...points.map(p => p.x));
    const margin = Math.max(...points.map(p => p.w)) / 2 + 1;
    const top = Math.max(...points.map(p => p.h)) / 2 + 4;
    let radius = count === 2 ? 0 : Math.min(114, width * .24);
    points.forEach(p => { p.x = margin + (p.x - left) / (right - left) * (width - 2 * margin); });
    // Leave room for an arrow even for a pair at the very top or bottom
    // of a dense ring. Increasing the radius alone can't separate these.
    for (const p of points) for (const q of points) {
      if (q.x <= p.x || Math.abs(p.y - q.y) > .01) continue;
      const gap = (p.w + q.w) / 2 + 28;
      if (q.x - p.x < gap) {
        p.x = (width - gap) / 2;
        q.x = (width + gap) / 2;
      }
    }
    // Increase vertical separation only when wrapped labels could overlap.
    for (const p of points) for (const q of points) {
      if (q.y - p.y > .01 && Math.abs(p.x - q.x) < (p.w + q.w) / 2 + 12) {
        radius = Math.max(radius, ((p.h + q.h) / 2 + 24) / (q.y - p.y));
      }
    }
    const height = Math.max(112, 2 * (radius + top));
    map.style.height = height + 'px';
    points.forEach(({x, y, w, h}, i) => {
      buttons[i].style.left = (x - w / 2) + 'px';
      buttons[i].style.top = (height / 2 + y * radius - h / 2) + 'px';
    });
  }

  function linkPath(a, b, tree, sideways, reciprocal) {
    const dx = b.x - a.x, dy = b.y - a.y;
    // Dock at the border of each node. Bidirectional arcs use opposite sides.
    let start, end, bend, angle;
    if (tree) {
      const x = sideways ? (a.x + b.x + a.w - b.w) / 2 : 0;
      const y = sideways ? 0 : (a.y + b.y + a.h - b.h) / 2;
      start = sideways ? [a.x + a.w, a.y] : [a.x, a.y + a.h];
      end = sideways ? [b.x - b.w - 3, b.y] : [b.x, b.y - b.h - 3];
      bend = sideways ? 'C' + [x, a.y, x, b.y] : 'C' + [a.x, y, b.x, y];
      angle = sideways ? 0 : 90;
    } else {
      const arc = reciprocal ? .19 : 0;
      const cx = (a.x + b.x) / 2 - dy * arc, cy = (a.y + b.y) / 2 + dx * arc;
      const dock = p => {
        const u = cx - p.x, v = cy - p.y;
        const factor = Math.max(Math.abs(u) / (p.w + 3), Math.abs(v) / (p.h + 3), .01);
        return [p.x + u / factor, p.y + v / factor];
      };
      start = dock(a);
      end = dock(b);
      angle = Math.atan2(b.y - cy, b.x - cx) * 180 / Math.PI;
      bend = 'Q' + [cx, cy];
    }
    return {d: 'M' + start + bend + ' ' + end, arrow: 'translate(' + end + ') rotate(' + angle + ')'};
  }

  function network(host, view, {seek}) {
    const tree = view.kind === 'hierarchy' ? treeLayout(view) : null;
    const edges = tree ? tree.ordered : view.edges, root = tree ? tree.root : edges[0][0];
    const stage = el(host, 'div', 'll-stage');
    const map = el(stage, 'div', tree ? 'll-map ll-tree' : 'll-map ll-orbit');
    const layer = svg(map, 'svg', {'aria-hidden': 'true'});
    const links = edges.map(([from, to]) => {
      const g = svg(layer, 'g', {});
      const path = svg(g, 'path', {class:'ll-link'});
      const arrow = svg(g, 'path', {d:'M0,0 L-8,4 L-8,-4 Z', class:'ll-arrow'});
      return {g, path, arrow, reciprocal: edges.some(([a, b]) => a === to && b === from)};
    });
    let current = 0;
    const buttons = view.nodes.map((name, n) => {
      const choices = [];
      if (tree && n === root) choices.push(0);
      edges.forEach(([a, b], j) => { if (b === n || (!tree && a === n)) choices.push(j + 1); });
      const b = button(map, 'll-node', name, () => {
        const index = choices.indexOf(current);
        seek(choices[(index + 1) % choices.length]);
      });
      b.textContent = name;
      return b;
    });
    const readout = el(host, 'div', 'll-relation');
    readout.setAttribute('aria-live', 'polite');
    readout.setAttribute('aria-atomic', 'true');
    const route = el(readout, 'strong');
    const description = el(readout, 'span');

    function layout() {
      if (!map.clientWidth) return;
      const sideways = tree && tree.leaves > tree.levels && map.clientWidth / tree.leaves < 122;
      if (tree) {
        const columns = sideways ? tree.levels : tree.leaves;
        map.style.gridTemplateColumns = 'repeat(' + columns + ',minmax(0,1fr))';
        map.classList.toggle('sideways', sideways);
        tree.places.forEach(([level, start, span], j) => {
          const range = (start + 1) + ' / span ' + span;
          buttons[j].style.gridColumn = sideways ? level + 1 : range;
          buttons[j].style.gridRow = sideways ? range : level + 1;
        });
      } else orbit(map, buttons);
      const coords = buttons.map(b => {
        const w = b.offsetWidth / 2, h = b.offsetHeight / 2;
        return {x: b.offsetLeft + w, y: b.offsetTop + h, w, h};
      });
      edges.forEach(([a, b], i) => {
        const link = links[i];
        const geometry = linkPath(coords[a], coords[b], tree, sideways, link.reciprocal);
        link.path.setAttribute('d', geometry.d);
        link.arrow.setAttribute('transform', geometry.arrow);
      });
    }

    const player = axis(tree ? 'Node' : 'Link', edges.length + 1, i => {
      current = i;
      const edge = edges[i - 1], selected = edge ? edge[1] : root;
      const path = [selected];
      if (edge) path.unshift(edge[0]);
      if (tree) while (path[0] !== root) path.unshift(edges.find(e => e[1] === path[0])[0]);
      mark(buttons, selected);
      buttons.forEach((b, j) => b.classList.toggle('ancestor', j !== selected && path.includes(j)));
      links.forEach(({g}, j) => {
        g.classList.toggle('current', j === i - 1);
        g.classList.toggle('ancestor', !!tree && path.includes(edges[j][1]));
      });
      route.textContent = path.map(id => view.nodes[id]).join(' → ');
      description.textContent = edge ? edge[2] : tree ? 'Choose a node to trace its branch.'
        : 'Select a node to follow its links. Select again to cycle through them.';
      layout();
    });
    // The overview highlights only the starting node, before link one.
    if (!tree) player.valueText = i => i + ' / ' + edges.length;
    return {...player, layout};
  }

  function inputAxis([name, lo, hi, step, start, unit = '']) {
    const max = Math.round((hi - lo) / step);
    const values = Array.from({length: max + 1}, (_, i) => lo + i * step);
    return {name, values, max, initial: Math.round((start - lo) / step),
      text: i => (fmt(values[i]) + ' ' + unit).trim()};
  }

  function simulation(host, {inputs, outputs}, {expression, pause, seek}) {
    const x = inputAxis(inputs[0]), p = inputs[1] && inputAxis(inputs[1]);
    let xi = x.initial, pi = p?.initial || 0, active = 0;
    const stage = el(host, 'div', 'll-stage ll-simulation');
    const bar = el(stage, 'div', 'll-outputs');
    const curves = outputs.map(([name, expr, unit = ''], i) => {
      const evaluate = expression(expr);
      const grid = (p?.values || [0]).map(v => x.values.map(t => evaluate(t, v)));
      const values = grid.flat();
      if (!values.every(Number.isFinite)) throw new Error('Invalid simulation');
      let low = Math.min(...values), high = Math.max(...values);
      if (low === high) { low--; high++; }
      const tab = outputs.length === 1 ? el(bar, 'div') : button(bar, '', name, () => {
        pause();
        active = i;
        draw(xi);
      });
      el(tab, 'span', '', name);
      const reading = el(tab, 'strong');
      return {name, expr, unit, grid, low, high, tab, reading};
    });
    const chart = svg(stage, 'svg', {class: 'll-chart', role: 'img'});
    const axes = svg(chart, 'g', {});
    const line = svg(chart, 'path', {class: 'll-curve'});
    const guide = svg(chart, 'path', {class: 'll-guide'});
    const point = svg(chart, 'circle', {r: 5, class: 'll-point'});
    const labels = el(stage, 'div', 'll-equation');
    el(labels, 'span', '', 'x · ' + x.name + (inputs[0][5] ? ' (' + inputs[0][5] + ')' : ''));
    const formula = el(labels, 'code');
    let slider, value;
    if (p) {
      const extra = el(host, 'label', 'll-input');
      el(extra, 'span', '', 'p · ' + p.name);
      slider = el(extra, 'input');
      Object.assign(slider, {type: 'range', min: 0, max: p.max, step: 1, value: p.initial});
      slider.setAttribute('aria-label', p.name);
      value = el(extra, 'span');
      slider.oninput = () => {
        pause();
        pi = +slider.value;
        draw(xi);
      };
    }

    let priorKey, left, width;
    function layout() {
      const rect = chart.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const {grid, low, high} = curves[active];
      const labels = [high, (low + high) / 2, low].map(fmt);
      const top = 14, bottom = rect.height - 26;
      left = Math.max(...labels.map(s => s.length)) * 7 + 12;
      width = rect.width - left - 12;
      const xp = i => left + width * i / x.max;
      const yp = n => top + (high - n) / (high - low) * (bottom - top);
      const key = [active, pi, rect.width, rect.height].join('/');
      if (key !== priorKey) {
        priorKey = key;
        axes.replaceChildren();
        for (let i = 0; i <= 4; i++) {
          const y = top + (bottom - top) * i / 4;
          svg(axes, 'path', {d: 'M' + left + ',' + y + 'h' + width});
          if (!(i % 2)) svg(axes, 'text', {x: left - 9, y: y + 4, 'text-anchor':'end'}).textContent = labels[i / 2];
        }
        if (low < 0 && high > 0) svg(axes, 'path', {d: 'M' + left + ',' + yp(0) + 'h' + width, class: 'zero'});
        const ticks = width > 290 && x.max > 3 ? [0, Math.round(x.max / 2), x.max] : [0, x.max];
        for (const t of ticks) {
          const anchor = t === 0 ? 'start' : t === x.max ? 'end' : 'middle';
          svg(axes, 'text', {x: xp(t), y: bottom + 21, 'text-anchor':anchor}).textContent = fmt(x.values[t]);
        }
        line.setAttribute('d', 'M' + grid[pi].map((n, j) => xp(j) + ',' + yp(n)).join('L'));
      }
      const cx = xp(xi), cy = yp(grid[pi][xi]);
      point.setAttribute('cx', cx);
      point.setAttribute('cy', cy);
      guide.setAttribute('d', 'M' + left + ',' + cy + 'H' + cx + 'V' + bottom);
    }
    function scrub(event) {
      if (!(width > 0)) return;
      const ratio = (event.clientX - chart.getBoundingClientRect().left - left) / width;
      seek(Math.round(Math.max(0, Math.min(1, ratio)) * x.max));
    }
    chart.onpointerdown = e => {
      if (e.button !== 0) return;
      chart.setPointerCapture(e.pointerId);
      scrub(e);
    };
    chart.onpointermove = e => { if (chart.hasPointerCapture(e.pointerId)) scrub(e); };

    function draw(i) {
      xi = i;
      const selected = curves[active];
      if (p) {
        value.textContent = p.text(pi);
        slider.setAttribute('aria-valuetext', value.textContent);
      }
      if (curves.length > 1) mark(curves.map(curve => curve.tab), active);
      curves.forEach(curve => {
        const s = (fmt(curve.grid[pi][xi]) + ' ' + curve.unit).trim();
        curve.reading.textContent = s;
        curve.tab.setAttribute('aria-label', curve.name + ' ' + s);
      });
      formula.textContent = selected.name + ' = ' + selected.expr;
      chart.setAttribute('aria-label', x.name + ' ' + x.text(i) + ', ' +
        (p ? p.name + ' ' + p.text(pi) + ', ' : '') + selected.name + ' ' + selected.reading.textContent);
      layout();
    }
    return {param: {label:x.name, min:0, max:x.max, step:1, default:x.initial}, valueText:x.text,
      interval: Math.max(90, 6000 / x.max), draw, layout,
      reset() {
        if (p) { pi = p.initial; slider.value = pi; }
        active = 0;
      }};
  }

  return {supports, create};
})();
