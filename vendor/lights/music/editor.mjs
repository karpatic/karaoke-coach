import { bands, shapes, destinations, defaultMix, maxRoutes } from './mapping.mjs';
import { encodeMixFile, decodeMixFile } from './codec.mjs';
import { describe } from './recipes.mjs';
import { examples, blendExamples } from './examples.mjs';
import { effects } from './catalog.mjs';
import { createBlendControls } from './blend-ui.mjs';
import { upperIds } from './blend.mjs';
import { sameEffects } from './continuity.mjs';

const labels = new Map(effects.map(({name, label}) => [name, label]));
const startingPoints = [...examples, ...blendExamples];

// The live readout is the actual parameter after combining every route,
// before current limiting. A color is expressed as a fraction of its swatch.
function readout(pattern, frame, {layer, field}) {
  if (!frame) return '–';
  if (field === 'brightness') return frame.brightness + '%';
  if (frame.controls && Object.hasOwn(frame.controls, field)) return frame.controls[field] + '%';
  const read = p => (layer ? p?.scene?.layers?.find(node => node.id === layer) : p)?.[field];
  const value = read(frame.pattern);
  if (value == null) return '–';
  if (!field.startsWith('color')) return value + '%';
  const peak = rgb => Math.max(rgb >> 16 & 255, rgb >> 8 & 255, rgb & 255);
  return Math.round(peak(value) * 100 / Math.max(1, peak(read(pattern)))) + '%';
}

function shortLabel(label) {
  const short = {
    'Trail persistence': 'Trail', 'Trail length': 'Trail', 'Spark density': 'Density',
    'Launch rate': 'Rate', 'Color change rate': 'Rate', 'Plasma level': 'Plasma',
    'Pattern level': 'Pattern', 'Palette blend': 'Blend', 'Flash level': 'Flash',
    'Pulse strength': 'Pulse', 'Wave level': 'Waves', 'Flame level': 'Flame',
    'Minimum glow': 'Min glow', 'Band width': 'Width', 'New pixel level': 'Pixels',
    'Color level': 'Color', 'Color 1 level': 'Color 1', 'Color 2 level': 'Color 2',
    'Color 3 level': 'Color 3'
  };
  return short[label] || label;
}

function menu(className, label, choices) {
  const select = document.createElement('select');
  select.className = className;
  select.setAttribute('aria-label', label);
  for (const [value, name] of Object.entries(choices)) select.add(new Option(name, value));
  return select;
}

// The filter is a view on a single ordered list. Never split or re-index
// the routes that the evaluator, meters and portable file use.
function scopeOf({layer, field}, upper) {
  if (!upper) return 'all';
  if (layer) return upper.has(layer) ? 'b' : 'a';
  if (field === 'leftLevel') return 'a';
  if (field === 'rightLevel') return 'b';
  return 'shared';
}

function makeRow(index, options, edit, upper) {
  const tag = ' for route ' + (index + 1);
  const row = document.createElement('div');
  row.className = 'music-route';
  const band = menu('music-band', 'Frequency' + tag, {...bands, all: 'All'});
  const shape = menu('music-shape', 'Response' + tag, shapes);
  const destination = menu('music-destination', 'Control' + tag, {});
  let group;
  for (const option of options) {
    const side = option.layer && upper ? scopeOf(option, upper).toUpperCase() : '';
    const heading = side ? side + ' · ' + option.group : option.group;
    if (heading !== group?.label) {
      group = document.createElement('optgroup');
      group.label = heading;
      destination.append(group);
    }
    const name = option.layer ? shortLabel(option.label) : option.label;
    const label = (option.layer ? (side || '#') + option.layer + ' · ' : '') + name;
    const item = new Option(label, option.layer + ':' + option.field);
    item.title = option.label;
    group.append(item);
  }

  const source = document.createElement('div');
  source.className = 'music-input';
  const meter = document.createElement('i');
  meter.setAttribute('aria-hidden', 'true');
  source.append(band, meter);
  const strength = document.createElement('label');
  strength.className = 'music-strength';
  const amount = document.createElement('input');
  Object.assign(amount, {className: 'music-amount', type: 'range', min: '-100', max: '100', step: '1'});
  amount.setAttribute('aria-label', 'Amount' + tag);
  const reading = document.createElement('b');
  strength.append(amount, reading);
  const live = document.createElement('span');
  live.className = 'music-live';
  live.setAttribute('aria-live', 'off');
  live.title = 'Preview value after combining routes';
  live.textContent = '–';
  const remove = document.createElement('button');
  Object.assign(remove, {className: 'music-remove', textContent: '×', type: 'button'});
  remove.setAttribute('aria-label', 'Remove route ' + (index + 1));
  row.append(source, shape, destination, live, strength, remove);
  band.oninput = () => edit(index, {band: band.value});
  shape.oninput = () => edit(index, {shape: shape.value});
  destination.oninput = () => {
    const [layer, field] = destination.value.split(':');
    edit(index, {layer: Number(layer), field});
  };
  amount.oninput = () => edit(index, {amount: Number(amount.value)});
  remove.onclick = () => edit(index, null);

  return {
    row, meter, remove, live,
    set(route) {
      row.dataset.band = band.value = route.band;
      shape.value = route.shape;
      destination.value = route.layer + ':' + route.field;
      destination.title = destination.selectedOptions[0].parentElement.label + ' · ' + destination.selectedOptions[0].title;
      amount.value = route.amount;
      reading.textContent = (route.amount > 0 ? '+' : '') + route.amount + '%';
      amount.setAttribute('aria-valuetext', route.amount < 0 ? 'Duck ' + -route.amount + '%' : 'Follow ' + route.amount + '%');
    }
  };
}

// The two hosts own their audio graph, transport, draft lifetime, and master
// knobs. This view edits the same portable route list in either environment.
export function createMusicEditor(host, onEdit, onLoad, onLink, createFrame) {
  host.classList.add('music-editor');
  // All strings below are constant. User-provided names only go to textContent.
  host.innerHTML = `
    <div class="music-tools">
      <button type="button" class="music-enable">Use effect mix</button>
      <select class="music-example" aria-label="Try a music mix">
        <option value="">Try a mix…</option>
      </select>
      <select class="music-pair" aria-label="Blend with" hidden></select>
      <button type="button" class="music-import">Open mix</button>
      <input type="file" hidden class="music-file" accept=".json,application/json">
      <button type="button" class="music-export">Save file</button>
    </div>
    <div class="music-message" role="status"></div>
    <div class="music-blend" hidden></div>
    <div class="music-bindings" hidden>
      <div class="music-summary"></div>
      <div class="music-layers"></div>
      <div class="music-filter" role="group" aria-label="Show routes" hidden>
        <button type="button" data-scope="all">All <b></b></button>
        <button type="button" data-scope="a">A <b></b></button>
        <button type="button" data-scope="b">B <b></b></button>
        <button type="button" data-scope="shared">Shared <b></b></button>
      </div>
      <div class="music-palette" hidden></div>
      <div class="music-empty" hidden></div>
      <div class="music-head" aria-hidden="true"><span>Listen</span><span>Response</span><span>Control</span><span>Value</span><span>Amount</span></div>
      <div class="music-rows"></div>
      <div class="music-foot">
        <button type="button" class="music-add">+ Route</button>
        <button type="button" class="music-reset">Reset routes</button>
        <span>Hit catches attacks. Flow follows swells. Step switches on strong hits. Negative amounts reverse the response.</span>
      </div>
    </div>`;
  const find = key => host.querySelector('.music-' + key);
  const enable = find('enable'), add = find('add'), reset = find('reset'), file = find('file');
  const save = find('export'), example = find('example'), message = find('message');
  const rows = find('rows'), summary = find('summary'), bindings = find('bindings');
  let view, options, signature, preset, controls = [], pairing = false;
  const blend = createBlendControls(find('pair'), find('blend'), {
    onEdit, onLoad, onLink, message, createFrame,
    selectFile(side) { pairing = side; file.click(); }
  });

  const filters = find('filter'), empty = find('empty'), head = find('head');
  let upper, rowKey, scope = 'all';
  const inScope = route => scope === 'all' || scopeOf(route, upper) === scope;

  // Focusing a side also brings its color swatches next to the routes.
  // Preserve native color input identity while the mixer or MIDI moves.
  const palette = find('palette');
  let swatches = [], paletteKey;
  function showColors() {
    palette.hidden = scope !== 'a' && scope !== 'b';
    if (palette.hidden) return;
    const layers = view.pattern.scene.layers;
    const entries = layers.filter(node => inScope({layer: node.id}) &&
      // The white Dual Sweep mask is a compatibility control, not a color.
      !(node.mode === 'percent' && node.colorOne === 0xffffff &&
        layers.some(parent => parent.id === node.parent && parent.mode === 'sweepdual')));
    const key = scope + JSON.stringify(entries.map(node => [node.id, node.mode]));
    if (key !== paletteKey) {
      paletteKey = key;
      palette.replaceChildren();
      swatches = [];
      for (const {id, mode} of entries) {
        const effect = effects.find(e => e.name === mode);
        const colors = effect.fields.filter(field => field.startsWith('color'));
        if (!colors.length) continue;
        const row = document.createElement('div'), label = document.createElement('span');
        label.textContent = scope.toUpperCase() + id + ' · ' + effect.label;
        row.append(label);
        colors.forEach((field, i) => {
          const input = document.createElement('input');
          input.type = 'color';
          input.title = label.textContent + ' · Color ' + (i + 1);
          input.setAttribute('aria-label', input.title);
          input.onchange = () => {
            if (view.locked || !input.isConnected || !view.mix?.blend) return;
            const pattern = structuredClone(view.pattern);
            const node = pattern.scene.layers.find(n => n.id === id && n.mode === mode);
            if (!node) return;
            node[field] = parseInt(input.value.slice(1), 16);
            try {
              message.textContent = '';
              onLoad({pattern, mix: view.mix, name: view.name}, true);
            } catch (error) {
              message.textContent = error.message;
              showColors();
            }
          };
          row.append(input);
          swatches.push({id, field, input});
        });
        palette.append(row);
      }
    }
    palette.hidden = !swatches.length;
    for (const {id, field, input} of swatches) {
      const color = '#' + layers.find(n => n.id === id)[field].toString(16).padStart(6, '0');
      if (color !== input.value) input.value = color;
      input.disabled = view.locked;
    }
  }

  function filterRows() {
    // Changing the scope also changes which rows a later reset must show.
    rowKey = undefined;
    showColors();
    const counts = {all: controls.length, a: 0, b: 0, shared: 0};
    controls.forEach(({row}, i) => {
      const route = view.mix.routes[i];
      if (upper) counts[scopeOf(route, upper)]++;
      row.hidden = !inScope(route);
    });
    filters.hidden = !upper;
    for (const button of filters.children) {
      const key = button.dataset.scope;
      button.setAttribute('aria-pressed', String(scope === key));
      button.querySelector('b').textContent = counts[key];
    }
    head.hidden = !counts[scope];
    empty.hidden = !head.hidden;
    if (!empty.hidden) empty.textContent = scope === 'shared'
      ? 'Use + Route to move the blend or brightness with music.'
      : 'Use + Route to make ' + scope.toUpperCase() + ' follow the music.';
  }

  for (const button of filters.children) {
    button.onclick = () => {
      scope = button.dataset.scope;
      filterRows();
    };
  }
  function edit(index, patch) {
    const routes = view.mix.routes.slice();
    if (patch) {
      routes[index] = {...routes[index], ...patch};
      // Keep an edited destination visible when it moves to the other side.
      if (!inScope(routes[index])) scope = scopeOf(routes[index], upper);
    }
    else routes.splice(index, 1);
    onEdit({...view.mix, routes});
  }
  const recent = document.createElement('optgroup');
  recent.label = 'This session';
  const starters = document.createElement('optgroup');
  starters.label = 'Starting points';
  let previousList;
  const pairs = document.createElement('optgroup');
  pairs.label = 'A/B blends';
  example.append(starters, pairs);
  for (const item of startingPoints) {
    const option = new Option(item.name, item.name);
    option.title = item.description;
    (item.mix.blend ? pairs : starters).append(option);
  }
  example.oninput = () => {
    const item = example.value.startsWith('recall-') ? view.recent?.[Number(example.value.slice(7))]
      : startingPoints.find(item => item.name === example.value);
    example.value = '';
    if (item) {
      message.textContent = '';
      try { onLoad(structuredClone(item)); }
      catch (error) { message.textContent = error.message; }
    }
  };
  enable.onclick = () => onEdit(view.resume || {...defaultMix(view.pattern), depth: view.manual.depth, sensitivity: view.manual.sensitivity});
  reset.onclick = () => {
    scope = 'all';
    onEdit({...view.mix, routes: preset ? structuredClone(preset.mix.routes) : defaultMix(view.pattern).routes});
  };
  add.onclick = () => {
    const available = options.filter(inScope);
    if (scope === 'shared') available.reverse(); // A/B blend before overall brightness.
    const target = available.find(o => !view.mix.routes.some(r => r.layer === o.layer && r.field === o.field)) || available[0];
    const band = Object.keys(bands).find(key => !view.mix.routes.some(r => r.band === key)) || 'all';
    // New routes start dry so adding one during a performance is silent.
    edit(view.mix.routes.length, {band, shape: 'level', field: target.field, layer: target.layer, amount: 0});
  };
  find('import').onclick = () => { pairing = false; file.click(); };
  file.onchange = async () => {
    const chosen = file.files[0];
    const asB = pairing;
    file.value = '';
    if (!chosen) return;
    try {
      if (chosen.size > 32768) throw Error('Choose a Lights mix file up to 32 KiB.');
      const item = decodeMixFile(await chosen.text());
      if (!host.isConnected || view.locked) return;
      message.textContent = '';
      if (asB) blend.combine(item, asB);
      else onLoad(item);
    } catch (error) { message.textContent = 'Could not open mix. ' + error.message; }
  };
  save.onclick = () => {
    try {
      const name = view.name || 'Lights';
      const json = encodeMixFile(name, view.pattern, view.mix || view.manual);
      const url = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
      const link = document.createElement('a');
      link.download = name.replace(/[^\p{L}\p{N} -]/gu, '_') + '.lights.json';
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      message.textContent = view.mix?.blend ? 'Blend file prepared with both patterns and the fader position.'
        : 'Mix file prepared. It contains the pattern and routes only.';
    } catch (error) { message.textContent = 'Could not save mix. ' + error.message; }
  };

  function configure(next) {
    if (view?.name !== next.name || view?.pattern?.lightMode !== next.pattern?.lightMode) {
      message.textContent = '';
      scope = 'all';
    }
    if (!next.mix?.blend) scope = 'all';
    view = next;
    const {pattern, mix, name, locked} = view;
    blend.configure(view);
    if (view.recent !== previousList) {
      previousList = view.recent;
      recent.remove();
      if (view.recent?.length) {
        recent.replaceChildren(...view.recent.map((item, i) => new Option(item.recentLabel || item.name, 'recall-' + i)));
        example.insertBefore(recent, starters);
      }
      example.value = '';
    }
    enable.textContent = view.resume ? 'Resume mix' : 'Use effect mix';
    enable.hidden = !pattern || Boolean(mix);
    bindings.hidden = !mix;
    save.disabled = !pattern || locked;
    for (const element of [enable, example, find('import'), reset]) element.disabled = locked;
    if (!mix) {
      rowKey = undefined;
      return;
    }
    // MIDI can move the fader dozens of times a second. Update the
    // blend above, but only write to route controls when their inputs
    // change. The hosts can provide fresh copies of identical patterns.
    const nextRowKey = JSON.stringify([pattern, mix.routes, mix.blend?.layer, name, locked]);
    if (rowKey === nextRowKey) return;
    const key = JSON.stringify([pattern.lightMode, pattern.scene?.layers.map(l => [l.id, l.mode, l.role, l.parent]),
      mix.routes.length, mix.blend?.layer]);
    if (signature !== key) {
      signature = key;
      options = destinations(pattern, mix.blend);
      upper = mix.blend && upperIds(pattern.scene.layers, mix.blend);
      controls = mix.routes.map((_, index) => makeRow(index, options, edit, upper));
      rows.replaceChildren(...controls.map(control => control.row));
    }
    preset = startingPoints.find(e => e.name === name && e.mix.blend?.layer === mix.blend?.layer &&
      sameEffects(e.pattern, pattern));
    const matches = routes => routes.length === mix.routes.length && routes.every((route, index) =>
      Object.keys(route).every(key => route[key] === mix.routes[index][key]));
    const detail = preset && matches(preset.mix.routes) ? preset.description
      : !pattern.scene && matches(defaultMix(pattern).routes) ? describe(pattern.lightMode)
      : mix.blend ? 'Depth and sensitivity affect both sides. Route music to A/B blend to move the fader.'
      : 'Custom mix';
    const legend = find('layers');
    legend.hidden = !pattern.scene;
    if (pattern.scene) {
      legend.textContent = pattern.scene.layers.map(l =>
        (upper ? upper.has(l.id) ? 'B' : 'A' : '#') + l.id + ' ' + labels.get(l.mode) +
        (l.parent ? ' → #' + l.parent : ' · ' + l.role)
      ).join('    /    ');
    }
    summary.textContent = (name ? name + ' · ' : '') + detail;
    filterRows();
    rowKey = nextRowKey;
    reset.textContent = upper ? 'Reset all routes' : 'Reset routes';
    add.disabled = locked || controls.length >= maxRoutes;
    rows.querySelectorAll('select, input').forEach(el => { el.disabled = locked; });
    controls.forEach((control, index) => {
      control.set(mix.routes[index]);
      control.remove.disabled = locked || controls.length === 1;
    });
  }
  function meter(frame) {
    if (!view?.mix || bindings.hidden) return;
    blend.meter(frame);
    controls.forEach(({meter, live}, i) => {
      meter.style.transform = 'scaleX(' + (frame?.levels?.[i] || 0) + ')';
      const text = readout(view.pattern, frame, view.mix.routes[i]);
      if (live.textContent !== text) live.textContent = text;
    });
  }
  return {configure, meter, cue: blend.cue};
}
