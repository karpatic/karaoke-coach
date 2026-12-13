// Build a normal schema-2 scene. The only extra information lives in the
// browser mix: which base starts B, the position, and the names on the fader.
import { effects, effectPatch } from './catalog.mjs';
import { normalizePattern } from './codec.mjs';
import { defaultMix, maxRoutes, validateMix } from './mapping.mjs';
import { hiddenSide, mixName, upperIds } from './blend.mjs';
export { hiddenSide };

const registry = new Map(effects.map(effect => [effect.name, effect]));

// Some effects are filters or sparse generators in a layer stack. Give a
// filter a neutral surface, and a transparent generator its own black canvas.
function singleLayers(pattern, routes, side) {
  const nodes = [];
  function add(mode, role, controls, parent = 0) {
    const id = nodes.length + 1;
    const {lightMode, ...fields} = effectPatch(mode, controls);
    const node = {
      id, role, mode: lightMode, parent, seed: id * 1921 + (side === 'right' ? 10007 : 0),
      blend: 'over', gain: 100, opacity: 100, colorOne: 0xff0000, colorTwo: 0x00ff00,
      colorThree: 0x0000ff, speed: 50, intensity: 75, count: 2, direction: 0, ...fields
    };
    nodes.push(node);
    return node;
  }
  const mode = pattern.lightMode;
  const role = registry.get(mode).roles[0];
  let effect, amplitude;
  if (role === 'base') {
    effect = amplitude = add(mode, role, pattern);
  } else if (role === 'modifier') {
    // Shift moves existing colors. A uniform surface would look stationary.
    amplitude = mode === 'shift' ? add('statictri', 'base') : add('static', 'base', {colorOne: 0xffffff});
    effect = add(mode, role, pattern, amplitude.id);
  } else {
    add('static', 'base', {colorOne: 0});
    effect = amplitude = add(mode, role, pattern);
    effect.blend = 'add';
    if (mode === 'sweepdual') {
      // Give the legacy sweep an independent, full-coverage volume control.
      amplitude = add('percent', 'modifier', {colorOne: 0xffffff, intensity: 100}, effect.id);
    }
  }
  return {nodes, routes: routes.map(r => r.field === 'brightness'
    ? {...r, layer: amplitude.id, field: 'gain'} : {...r, layer: effect.id})};
}

function sideOf(item, side, used) {
  const pattern = normalizePattern(item.pattern);
  const mix = validateMix(pattern, item.mix ?? defaultMix(pattern));
  if (mix.blend) throw Error('Choose a single mix for each side. Keep A or B before pairing this blend again.');
  const {nodes, routes} = pattern.scene
    ? {nodes: pattern.scene.layers, routes: mix.routes.map(r =>
      r.field === 'brightness' ? {...r, field: side + 'Level'} : r)}
    : singleLayers(pattern, mix.routes, side);
  // Keep the running A layer IDs. Rebase colliding B nodes, including
  // forward references, their attached modifiers and their music routes.
  const ids = new Map([[0, 0]]);
  for (const node of nodes) {
    let id = node.id;
    if (used.has(id)) {
      id = 1;
      while (used.has(id)) id++;
    }
    ids.set(node.id, id);
    used.add(id);
  }
  return {
    name: mixName(item.name ?? registry.get(pattern.lightMode)?.label ?? 'Scene'),
    depth: mix.depth, sensitivity: mix.sensitivity,
    layers: nodes.map(n => ({...n, id: ids.get(n.id), parent: ids.get(n.parent)})),
    routes: routes.map(r => ({...r, layer: ids.get(r.layer)}))
  };
}

// Both halves hear the same audience mix. A's depth and sensitivity are
// the initial shared knobs. No device settings or live levels come along.
export function pairMix(first, second, position = 50) {
  const used = new Set();
  const a = sideOf(first, 'left', used);
  const b = sideOf(second, 'right', used);
  return assemble(a, b, position, a);
}

function assemble(a, b, position, settings, shared = []) {
  const count = a.layers.length + b.layers.length;
  if (count > 6) {
    throw Error('These mixes need ' + count + ' layers (' + a.layers.length + ' + ' + b.layers.length +
      '). A strip supports six. Choose a simpler mix.');
  }
  const routes = [...a.routes, ...b.routes, ...shared];
  if (routes.length > maxRoutes) throw Error('The pair needs ' + routes.length + ' routes. Reduce it to ' + maxRoutes + ' or fewer.');
  const pattern = {scene: {version: 2, layers: [...a.layers, ...b.layers]}};
  const mix = validateMix(pattern, {
    depth: settings.depth, sensitivity: settings.sensitivity, routes,
    blend: {layer: b.layers[0].id, position, left: a.name, right: b.name}
  });
  const label = name => [...name].length <= 38 ? name : [...name].slice(0, 37).join('') + '…';
  return {name: label(a.name) + ' ↔ ' + label(b.name), pattern, mix};
}

function unpack(item, side) {
  if (!['left', 'right'].includes(side)) throw new RangeError('Choose the left or right side');
  const pattern = normalizePattern(item.pattern);
  const mix = validateMix(pattern, item.mix);
  const {routes, blend} = mix;
  if (!blend) throw Error('Choose a blend first.');
  const layers = pattern.scene.layers;
  const upper = upperIds(layers, blend);
  const keep = id => upper.has(id) === (side === 'right');
  const selected = layers.filter(n => keep(n.id));
  // A modifier may originally have preceded the first base in this group.
  const start = selected.findIndex(n => n.role === 'base');
  if (start > 0) selected.unshift(...selected.splice(start, 1));
  return {
    mix, layers: selected, name: blend[side],
    routes: routes.filter(r => r.layer ? keep(r.layer) : r.field === side + 'Level'),
    shared: routes.filter(r => r.field === 'brightness' || r.field === 'blend')
  };
}

// Keep the active side's exact node IDs, seeds and routes so its animation
// continues even when the incoming side has more or fewer layers.
export function replaceSide(item, side, replacement) {
  if (side !== hiddenSide(item.mix)) throw Error('Fade fully away from that side before replacing it.');
  const playing = unpack(item, side === 'left' ? 'right' : 'left');
  const queued = sideOf(replacement, side, new Set(playing.layers.map(node => node.id)));
  const {mix, shared} = playing;
  return side === 'left' ? assemble(queued, playing, 100, mix, shared) : assemble(playing, queued, 0, mix, shared);
}

// Take one side back out as an editable scene. Its generators, children,
// seeds and individual routes stay together. Nothing is baked from audio.
export function keepSide(item, side) {
  const {name, layers, routes, shared, mix: {depth, sensitivity}} = unpack(item, side);
  const pattern = {scene: {version: 2, layers}};
  const master = shared.filter(r => r.field === 'brightness');
  const levels = routes.filter(r => !r.layer);
  const retained = routes.filter(r => r.layer);
  if (levels.length && master.length) {
    // Group and strip levels multiply. Mapping both to brightness would
    // average them, which can turn a silent source back on.
    const targets = layers.filter(n => n.role !== 'modifier');
    if (levels.length * targets.length + master.length + retained.length > maxRoutes ||
        targets.some(n => retained.some(r => r.layer === n.id && r.field === 'gain'))) {
      throw Error('Keep cannot combine independent levels here. Remove the strip brightness or side level route first.');
    }
    for (const node of targets) {
      for (const level of levels) retained.push({...level, layer: node.id, field: 'gain'});
    }
  } else {
    for (const level of levels) retained.push({...level, field: 'brightness'});
  }
  retained.push(...master);
  if (!retained.length) retained.push({layer: 0, field: 'brightness', band: 'all', shape: 'level', amount: 0});
  const mix = validateMix(pattern, {depth, sensitivity, routes: retained});
  return {name, pattern, mix};
}
