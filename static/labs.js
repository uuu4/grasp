/* Only use the open room, never the course title or a hidden answer. Prefer
 * abstaining to illustrating a passing reference. All examples use local data. */
function conceptTemplate(room) {
  if (!room || room.locked || room.visual_spec || room.visual || room.animation) return null;
  const clean = text => String(text || '').toLowerCase().replace(/\u0307/g, '').replace(/[-‐‑–_*]/g, ' ');
  const title = clean(room.title);
  const body = clean(room.lesson_md).replace(/^#+ .*$/gm, '');
  const text = title + ' ' + body;
  if (!body.trim()) return null;

  if (/softmax/.test(body) && /dot product|nokta çarpım|skaler çarpım/.test(text) &&
      /sqrt|√|square root|karekök/.test(body) && /attention|dikkat/.test(text)) return 'scaling';
  if (/multi\s*head|çok başlı|çok kafalı/.test(title) &&
      /attention|dikkat/.test(text) && /subspace|concatenat|projection|alt uzay|birleştir|izdüşüm/.test(body)) return 'heads';

  const direct = /self\s*attention|öz dikkat|öz ilgi/.test(text);
  const recurrent = /\brnn\b|recurren|yinelemeli|tekrarlayan|özyinele/.test(body);
  const paths = /path length|connect any two|directly|distan(?:t|ce)|long range|yol uzunlu|doğrudan|uzaklı/.test(body);
  const parallel = /parallel|paralel/.test(text) && /sequential|hidden state|step by step|ardışık|sıralı|gizli durum/.test(body);
  if (direct && recurrent && paths && /path|distance|yol|uzaklık/.test(title)) return 'paths';
  if (recurrent && parallel) return direct ? 'parallel' : 'chain';
  if (direct && paths && /attention|dikkat|path|yol/.test(title)) return recurrent ? 'paths' : 'direct';
  if (/binary search|ikili arama/.test(title) && /sorted|sıralı/.test(body) &&
      /midpoint|middle|half|orta|yarı/.test(body)) return 'binary';
  if (/half\s*life|yarı\s*öm(ü|r)/.test(title) &&
      /exponential decay|radioactive decay|üstel (azal|bozun)|radyoaktif bozun/.test(body)) return 'half_life';
  return null;
}

/* Grounded fallback for previously saved rooms. Only lift explicit structure
 * from the open prose. Never complete a partial table or guess a formula. */
function labFromRoom(room) {
  if (!room || room.locked || room.visual_spec || room.visual || room.animation) return null;
  const title = String(room.title || '').trim();
  if (!title || title.length > 90 || !room.lesson_md) return null;
  const prose = String(room.lesson_md);
  if (/^\s*(?:`{3}|~{3})/m.test(prose)) return null;
  const plain = (value, limit) => value && value.length <= limit && !/[|<>$`\\]|\]\(/.test(value);
  const unique = (values, limit) => values.every(v => plain(v, limit)) && new Set(values).size === values.length;
  const cells = line => line.replace(/^\||\|$/g, '').split('|').map(s => s.trim().replace(/^\*\*(.+)\*\*$/, '$1'));

  for (const block of prose.split(/\r?\n\s*\r?\n/)) {
    const lines = block.trim().split(/\r?\n/).map(s => s.trim());
    if (lines.length >= 4 && lines.length <= 10 && lines.every(s => s.includes('|'))) {
      const [head, separator, ...rows] = lines.map(cells);
      const columns = head.slice(1);
      if (columns.length < 2 || columns.length > 6 || !unique(columns, 32)
          || separator.length !== head.length || !separator.every(v => /^:?-{3,}:?$/.test(v))
          || !unique(rows.map(r => r[0]), 40) || !rows.every(r => r.length === head.length
            && r.slice(1).every(v => plain(v, 120)))) continue;
      if (rows.every(r => r.slice(1).every(v => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) && Math.abs(+v) <= 1e12))) {
        return {kind: 'matrix', title, columns, rows: rows.map(([name, ...row]) => [name, ...row.map(Number)]),
          predict: 'Where do the highest and lowest values fall in this table?'};
      }
      if (columns.length <= 4) return {kind: 'comparison', title, columns, rows,
        predict: 'Which criterion shows the clearest difference between the alternatives?'};
    }
    if (lines.length < 2 || lines.length > 8) continue;
    const dated = lines.map(line => line.match(/^(?:[-*] )?(\d{3,4})\s+[—–-]\s+(.+?):\s+(.+)$/));
    if (dated.every((m, i) => m && plain(m[2], 52) && plain(m[3], 200) && (!i || +m[1] >= +dated[i-1][1]))) {
      return {kind: 'timeline', title, items: dated.map(m => m.slice(1)),
        predict: 'What changes between the first and last events?'};
    }
    const steps = lines.map(line => line.match(/^(\d)[.)]\s+(.+?):\s+(.+)$/));
    if (steps.every((m, i) => m && +m[1] === i + 1 && plain(m[2], 52) && plain(m[3], 200))) {
      return {kind: 'flow', title, items: steps.map(m => m.slice(2)),
        predict: 'What does each step contribute to the next one?'};
    }
  }
  return null;
}

// Plot templates share the same bounded expression parser as authored labs.
function conceptPlot(type) {
  if (type !== 'half_life') return null;
  return {
    kind: 'parametric_curve', title: 'Half-life · illustrative example',
    predict: 'If the half-life doubles, when will 25% of the original amount remain?',
    x_label: 'Elapsed time (h)', y_label: 'Remaining (%)', x_range: [0, 24], y_range: [0, 100],
    param: {label: 'Half-life', name: 't½', min: 1, max: 12, step: 0.5, default: 4, unit: 'h'},
    curves: [{label: 'Exponential decay', expr: '100*0.5^(x/p)', color: 'amber'}],
    threshold: {label: '25%', y: 25}
  };
}

// Each preset exposes one axis to the common player. Data controls change
// the example itself and rewind it without touching the student's progress.
function createConceptLab(type, host, rewind) {
  if (!type) return null;
  const content = document.createElement('div');
  content.className = 'example-figure';
  const caption = document.createElement('p');
  caption.className = 'example-caption';
  host.replaceChildren(content, caption);

  function options(label, values, initial, change) {
    const group = document.createElement('div');
    group.className = 'example-options';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    const name = document.createElement('span');
    name.textContent = label;
    group.append(name);
    function choose(value) {
      for (const el of group.querySelectorAll('button')) {
        el.setAttribute('aria-pressed', String(Number(el.value) === value));
      }
      change(value);
    }
    for (const value of values) {
      const button = document.createElement('button');
      button.type = 'button';
      button.value = String(value);
      button.textContent = String(value);
      button.onclick = () => { choose(value); rewind(); };
      group.append(button);
    }
    host.insertBefore(group, content);
    choose(initial);
    return () => choose(initial);
  }
  const ui = {content, caption, options};
  if (type === 'scaling') return scalingLab(ui);
  if (type === 'heads') return headLab(ui);
  if (type === 'binary') return binaryLab(ui);
  return sequenceLab(ui, type);
}

function sequenceLab({ content, caption, options }, type) {
  const compare = type === 'paths' || type === 'parallel';
  const paths = type === 'paths' || type === 'direct';
  const titles = {paths: 'Signal paths', direct: 'Direct attention', chain: 'Recurrent states', parallel: 'Parallel updates'};
  const predict = paths ? 'How many hops connect the first and last tokens as the sequence grows?'
    : compare ? 'Which positions can update at the same time?' : 'Can a state update before the previous one is ready?';
  const param = { label: paths ? 'Hop' : 'Step', min: 0, max: 1, step: 1, default: 0 };
  let n, width, tracks, explanation;
  const reset = options('Tokens', [4, 8, 12, 100], 8, value => {
    n = value;
    param.max = type === 'direct' ? 1 : paths ? n - 1 : n;
    explanation = {
      paths: 'From token 1 to token ' + n + ', recurrence takes ' + (n - 1) + ' hops. One attention link spans the same distance.',
      direct: 'One link connects the first and last tokens, regardless of the distance between them.',
      chain: 'Each state waits for the previous state. Computing ' + n + ' states takes ' + n + ' dependent steps.',
      parallel: 'All ' + n + ' attention outputs can update together. The number of pairwise scores still grows to ' + (n * n).toLocaleString('en') + '.'
    }[type];
    tracks = null;
  });

  function draw(position) {
    if (!tracks || width !== content.clientWidth) {
      width = content.clientWidth;
      content.replaceChildren();
      tracks = [];
      if (type !== 'direct') tracks.push(tokenTrack(content, n, paths, false));
      if (type !== 'chain') tracks.push(tokenTrack(content, n, paths, true));
    }
    tracks.forEach(update => update(position));
    const initial = paths ? 'Follow the signal from token 1 to token ' + n + '. Each hop moves it across one link.'
      : 'Step through a sequence of ' + n + ' tokens. Each filled circle marks a computed state.';
    const message = position < 1 ? initial : explanation;
    if (caption.textContent !== message) caption.textContent = message;
  }
  return {
    title: titles[type], predict, param, reset, draw, continuous: true,
    get interval() { return Math.min(1000, 8000 / param.max); },
    valueText: value => value + ' / ' + param.max
  };
}

// Use SVG coordinates in CSS pixels, so text, line weights and nodes stay
// legible at both phone and full-screen widths. Only the signal moves per frame.
function tokenTrack(parent, n, paths, attention) {
  const w = Math.max(210, parent.clientWidth);
  const arc = paths && attention;
  const y = arc ? 67 : 34;
  const small = n > 16;
  const gap = (w - 40) / (n - 1);
  const radius = small ? Math.min(3.3, gap * 0.36) : Math.min(14, gap * 0.39);
  const limit = attention ? 1 : paths ? n - 1 : n;
  const track = document.createElement('div');
  track.className = 'token-track ' + (attention ? 'teal' : 'gold');
  const unit = paths ? 'hop' : 'step';
  const length = w - 40;
  const top = 2;
  const curve = arc ? 'Q' + w / 2 + ' ' + (2 * top - y) : 'L';
  const d = 'M20 ' + y + ' ' + curve + ' ' + (w - 20) + ' ' + y;
  track.innerHTML = '<div class="track-heading"><span>' + (attention ? 'Self-attention' : 'Recurrence') +
    '</span><strong></strong></div>' +
    '<svg aria-hidden="true" viewBox="0 0 ' + w + ' ' + (y + 25) + '">' +
    '<path class="track-line" d="' + d + '"/><path class="track-trace" pathLength="1" stroke-dasharray="1" d="' + d + '"/>' +
    Array.from({length:n}, (_, i) => {
      const label = !small && gap >= 25 ? '<text y="4">' + (i + 1) + '</text>'
        : i === 0 || i === n - 1 ? '<text y="19">' + (i + 1) + '</text>' : '';
      return '<g transform="translate(' + (20 + gap * i) + ' ' + y + ')"><circle r="' + radius + '"/>' + label + '</g>';
    }).join('') +
    '<g class="signal"><circle r="10" opacity=".22"/><circle r="4"/></g></svg>';
  parent.append(track);
  const trace = track.querySelector('.track-trace');
  const count = track.querySelector('strong');
  const signal = track.querySelector('.signal');
  const nodes = track.querySelectorAll('g:not(.signal)');
  let last = -2;
  return position => {
    const progress = Math.min(1, position / limit);
    const fraction = paths ? progress : attention ? 0 : Math.max(0, (position - 1) / (n - 1));
    trace.style.strokeDashoffset = 1 - fraction;
    const moving = (paths || !attention) && progress > 0 && progress < 1 &&
      (small || arc || Math.abs(position - Math.round(position)) * gap > radius + 4);
    signal.style.visibility = moving ? 'visible' : 'hidden';
    if (moving) {
      const dy = arc ? 4 * (top - y) * fraction * (1 - fraction) : 0;
      signal.setAttribute('transform', 'translate(' + (20 + length * fraction) + ' ' + (y + dy) + ')');
    }
    const step = Math.floor(Math.min(limit, position));
    if (step === last) return;
    last = step;
    count.textContent = step + ' ' + unit + (step === 1 ? '' : 's');
    nodes.forEach((node, i) => {
      const lit = paths ? (i === 0 || (attention ? step === 1 && i === n - 1 : i <= step))
        : (attention ? step === 1 : i < step);
      node.classList.toggle('reached', lit);
    });
  };
}

function scalingLab({content, caption}) {
  // Two logits with gap sqrt(d). Subtracting a shared offset leaves softmax unchanged.
  const dimensions = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
  const rows = ['Unscaled', 'Scaled by √dₖ'].map((label, i) => {
    const row = document.createElement('div');
    row.className = 'weight-row ' + (i ? 'teal' : 'gold');
    row.innerHTML = '<div class="track-heading"><span>' + label + '</span><strong></strong></div>' +
      '<div class="weight-track"><div></div></div><div class="weights"><span></span><span></span></div>';
    content.append(row);
    return gap => {
      const a = 1 / (1 + Math.exp(-gap));
      const pct = x => (100 * x).toFixed(2) + '%';
      row.querySelector('strong').textContent = 'Gap ' + gap.toFixed(2);
      row.querySelector('.weight-track div').style.width = (100 * a) + '%';
      row.querySelector('.weights span').textContent = 'A  ' + (a > 0.99995 ? '>99.99%' : pct(a));
      row.querySelector('.weights span:last-child').textContent = 'B  ' + (a > 0.99995 ? '<0.01%' : pct(1 - a));
    };
  });
  caption.textContent = 'Two keys compete with a score gap of √dₖ. Dividing by √dₖ keeps the gap at 1 before softmax.';
  return {
    title: 'Softmax weights', predict: 'As the key dimension grows, which key loses its share of the output?',
    param: {label: 'Key dimension', min: 0, max: dimensions.length - 1, default: 2, step: 1},
    interval: 850, reset() {}, valueText: value => 'dₖ = ' + dimensions[value],
    draw(value) { rows[0](Math.sqrt(dimensions[value])); rows[1](1); }
  };
}

function headLab({content, caption}) {
  const counts = [1, 2, 4, 8];
  return {
    title: 'Parallel attention heads', predict: 'If the total width stays at 512, what changes when you double the head count?',
    param: {label: 'Heads', min: 0, max: counts.length - 1, default: 1, step: 1},
    interval: 1500, reset() {}, valueText: value => String(counts[value]),
    draw(value) {
      const heads = counts[value], size = 512 / heads;
      const width = Math.max(210, content.clientWidth);
      const mid = width / 2, step = width / heads;
      let branches = '';
      for (let i = 0; i < heads; i++) {
        const x = step * (i + 0.5), w = Math.min(90, step - 4);
        branches += '<g class="' + (i % 2 ? 'teal' : 'gold') + '">' +
          '<path d="M' + mid + ' 28 C' + mid + ' 54 ' + x + ' 40 ' + x + ' 65 M' + x + ' 99 C' + x + ' 124 ' + mid + ' 110 ' + mid + ' 136"/>' +
          '<rect x="' + (x - w / 2) + '" y="65" height="34" width="' + w + '"/>' +
          '<text x="' + x + '" y="86">' + size + '</text></g>';
      }
      content.innerHTML = '<svg class="head-map" aria-hidden="true" viewBox="0 0 ' + width + ' 168">' +
        '<text x="50%" y="18">Input · 512</text>' + branches + '<text x="50%" y="155">Concatenated · 512</text></svg>';
      caption.textContent = heads + (heads === 1 ? ' head' : ' parallel heads') + ' × ' + size +
        ' dimensions per head. Concatenating their outputs restores the width of 512.';
    }
  };
}

function binaryLab({content, caption, options}) {
  const items = [2, 5, 8, 11, 13, 17, 21];
  const param = {label: 'Probe', min: 0, step: 1, default: 0};
  let target, stages;
  const reset = options('Find', [2, 8, 13, 17], 13, value => {
    target = value;
    let lo = 0, hi = items.length - 1;
    stages = [];
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      stages.push({lo, mid, hi});
      if (items[mid] === target) break;
      if (items[mid] < target) lo = mid + 1;
      else hi = mid - 1;
    }
    param.max = stages.length - 1;
  });
  return {
    title: 'Binary search', predict: 'Which half of this sorted list can you discard after the first comparison?',
    param, reset, interval: 1600, valueText: value => (value + 1) + ' / ' + stages.length,
    draw(value) {
      const {lo, mid, hi} = stages[value];
      content.innerHTML = '<div class="search-range">' + items.map((item, i) =>
        '<span class="' + (i < lo || i > hi ? 'excluded' : i === mid ? 'current' : '') + '">' + item + '</span>'
      ).join('') + '</div>';
      caption.textContent = items[mid] === target ? 'Found ' + target + ' at position ' + (mid + 1) + '.'
        : items[mid] + (items[mid] < target ? ' < ' : ' > ') + target + '. Keep the values to the ' +
          (items[mid] < target ? 'right.' : 'left.');
    }
  };
}

// A standalone playground. The same selector and transport run on short,
// public examples without requesting lesson data, starting a Gate or saving progress.
function previewConceptLabs($, visuals, specs = [], initial, changed) {
  const templates = [
    ['Signal paths', 'Path length in a recurrent layer grows with distance. Self-attention connects positions directly.'],
    ['Parallel updates', 'Recurrent layers use sequential steps. Self-attention can update tokens in parallel.'],
    ['Scaled dot-product attention', 'The softmax input is divided by the square root of the key dimension.'],
    ['Multi-head attention', 'Heads operate in separate subspaces before concatenation.'],
    ['Recurrent states', 'An RNN computes each hidden state sequentially, limiting parallelism.'],
    ['Direct attention', 'Self-attention can link distant tokens directly.'],
    ['Binary search', 'Compare the middle value of a sorted list with the target.'],
    ['Half-life', 'In exponential decay the amount halves in each interval.']
  ];
  const examples = specs.map(spec => {
    const name = spec.kind === 'lab' ? 'Two views' : spec.kind[0].toUpperCase() + spec.kind.slice(1);
    return {id: spec.kind, title: name + ' · ' + spec.title, visual_spec: spec};
  });
  for (const [title, lesson_md] of templates) {
    const id = conceptTemplate({title, lesson_md});
    examples.push({id, title, lesson_md});
  }
  $('vRooms').hidden = $('libraryLink').hidden = false;
  $('rmGate').hidden = $('topNewBtn').hidden = true;
  $('brandBtn').disabled = true;
  $('brandBtn').querySelector('.brand-chev').hidden = true;
  $('rmTitle').textContent = 'Live Lab';
  const nav = $('vRooms').querySelector('.rm-bar');
  nav.classList.add('lab-preview');
  nav.setAttribute('aria-label', 'Example selection');
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'Example');
  examples.forEach(({title, id, visual_spec}) => select.add(new Option(visual_spec ? title : 'Template · ' + title, id)));
  select.selectedIndex = Math.max(0, examples.findIndex(room => room.id === initial));
  for (const child of nav.children) child.hidden = true;
  nav.append($('rmTitle'), select);
  select.onchange = () => {
    const room = examples[select.selectedIndex];
    visuals.show(room, true);
    changed?.(room.id);
  };
  visuals.show(examples[select.selectedIndex], true);
}
