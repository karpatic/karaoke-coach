// A route connects one envelope to one control. Layer 0 is the strip itself.
// Positive amounts follow the envelope. Negative amounts duck under it.
import { effects, targets } from './catalog.mjs';
import { checkBlend, blendLayers } from './blend.mjs';
import { recipe, fieldName } from './recipes.mjs';

export const maxRoutes = 18;
export const bands = Object.freeze({ bass: 'Bass', mids: 'Mids', highs: 'Highs', all: 'Full mix' });
export const shapes = Object.freeze({ level: 'Level', hit: 'Hit', flow: 'Flow', step: 'Step' });

export function destinations(pattern, blend) {
  const result = [{ layer: 0, field: 'brightness', label: 'Brightness', group: 'Strip' }];
  if (blend) result.push(
    {layer: 0, field: 'blend', label: 'A/B blend', group: 'Blend'},
    {layer: 0, field: 'leftLevel', label: 'A level', group: 'Blend'},
    {layer: 0, field: 'rightLevel', label: 'B level', group: 'Blend'}
  );
  function add(layer, mode, role) {
    const group = layer ? `#${layer} ${effects.find(e => e.name === mode).label} · ${role}` : 'Effect';
    const fields = targets(mode).filter(f => f !== 'brightness');
    if (layer) fields.unshift('gain', 'opacity');
    if (mode === 'statictri') fields.push('colorOne', 'colorTwo', 'colorThree');
    for (const field of fields) result.push({ layer, field, group, label: fieldName(mode, field) });
  }
  if (pattern?.scene) {
    for (const {id, mode, role} of pattern.scene.layers) add(id, mode, role);
  } else if (pattern) add(0, pattern.lightMode);
  return result;
}

export function defaultMix(pattern) {
  const routes = pattern?.scene ? pattern.scene.layers.flatMap(({id, mode, role}, index) =>
    recipe(mode).map(route => ({
      ...route, layer: id,
      field: route.field !== 'brightness' ? route.field : role === 'base' && index === 0 ? 'gain' : 'opacity'
    }))
  ) : recipe(pattern?.lightMode);
  return { depth: 90, sensitivity: 100, routes };
}

function checkKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) {
    throw new TypeError('Missing or unexpected audio mix field');
  }
}

function range(value, min, max, field) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${field} must be an integer between ${min} and ${max}`);
  }
}

export function validateMix(pattern, mix) {
  const paired = mix != null && Object.hasOwn(mix, 'blend');
  checkKeys(mix, paired ? ['depth', 'sensitivity', 'routes', 'blend'] : ['depth', 'sensitivity', 'routes']);
  const blend = paired ? checkBlend(pattern, mix.blend) : null;
  range(mix.depth, 0, 100, 'Audio mix');
  range(mix.sensitivity, 25, 200, 'Sensitivity');
  if (!Array.isArray(mix.routes)) throw new TypeError('Expected audio routes');
  range(mix.routes.length, 1, maxRoutes, 'Route count');
  const options = destinations(pattern, blend);
  const routes = Array.from(mix.routes, route => {
    checkKeys(route, ['layer', 'field', 'band', 'shape', 'amount']);
    const {layer, field, band, shape, amount} = route;
    if (!options.some(o => o.layer === layer && o.field === field)) throw new RangeError('Unknown audio destination');
    if (typeof band !== 'string' || !Object.hasOwn(bands, band) ||
        typeof shape !== 'string' || !Object.hasOwn(shapes, shape)) throw new RangeError('Unknown audio source');
    range(amount, -100, 100, 'Route amount');
    return {layer, field, band, shape, amount};
  });
  const result = {depth: mix.depth, sensitivity: mix.sensitivity, routes};
  if (blend) result.blend = blend;
  return result;
}

function scaled(value, factor, field) {
  if (!field.startsWith('color')) return Math.round(value * factor);
  const channel = shift => Math.round((value >> shift & 255) * factor) << shift;
  return channel(16) | channel(8) | channel(0);
}

// Above unity, bend toward the ceiling instead of clipping whole phrases.
// A loud passage must still have room to respond to a louder hit.
export function sensitivityLevel(value, sensitivity) {
  const x = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  const gain = sensitivity / 100;
  return gain <= 1 ? x * gain : (x * gain) / (1 + (gain - 1) * x);
}

// Compile once per edit. Never integrate deltas or feed the previous frame
// back into the next. Identical signals on either host produce the same frame.
export function compileMix(pattern, mix) {
  const {depth, sensitivity, routes, blend} = validateMix(pattern, mix);
  const base = pattern ? structuredClone(pattern) : null;
  const groups = [];
  routes.forEach(({layer, field, amount}, index) => {
    let group = groups.find(g => g.layer === layer && g.field === field);
    if (!group) {
      const slot = layer ? base.scene.layers.findIndex(node => node.id === layer) : -1;
      group = {layer, field, slot, inputs: [], weight: 0};
      groups.push(group);
    }
    group.weight += Math.abs(amount);
    group.inputs.push({index, amount});
  });
  return (signals, ceiling = 100) => {
    const levels = routes.map(({band, shape}) => sensitivityLevel(signals?.[band]?.[shape], sensitivity));
    const output = base?.scene
      ? {scene: {version: 2, layers: base.scene.layers.map(layer => ({...layer}))}}
      : base && {...base};
    let brightness = ceiling;
    const controls = blend && {blend: blend.position, leftLevel: 100, rightLevel: 100};
    for (const {field, slot, inputs, weight} of groups) {
      // Combine contributions to one destination before rounding. Up to 100%
      // any unused share stays dry. Beyond 100% use a weighted average.
      let loss = 0;
      for (const {index, amount} of inputs) {
        loss += amount < 0 ? -amount * levels[index] : amount * (1 - levels[index]);
      }
      const factor = 1 - (depth / 100) * (loss / Math.max(100, weight));
      if (field === 'brightness') brightness = Math.round(ceiling * factor);
      else if (controls && Object.hasOwn(controls, field)) controls[field] = Math.round(controls[field] * factor);
      else {
        const target = slot === -1 ? output : output.scene.layers[slot];
        target[field] = scaled(target[field], factor, field);
      }
    }
    const result = {pattern: output, brightness, levels, level: Math.max(...levels)};
    if (controls) {
      blendLayers(output.scene.layers, blend.layer, controls.blend, controls.leftLevel, controls.rightLevel);
      result.controls = controls;
    }
    return result;
  };
}

// A layer ID remains the address when a scene is reordered. If an effect is
// replaced, only that effect takes its own idioms. Drop deleted routes even
// when the editor later reuses the same numeric ID for a different layer.
export function adaptMix(previous, pattern, mix) {
  const initial = defaultMix(pattern);
  const {depth, sensitivity} = mix;
  if (!pattern.scene || !previous?.scene) {
    if (previous && !previous.scene && !pattern.scene && previous.lightMode === pattern.lightMode) {
      return validateMix(pattern, mix);
    }
    return validateMix(pattern, {...initial, depth, sensitivity});
  }
  const retained = new Set([0]);
  for (const node of pattern.scene.layers) {
    if (previous.scene.layers.some(old => old.id === node.id && old.mode === node.mode && old.role === node.role)) {
      retained.add(node.id);
    }
  }
  const next = {depth, sensitivity};
  if (mix.blend && retained.has(mix.blend.layer) &&
      pattern.scene.layers.findIndex(l => l.id === mix.blend.layer) > 0) {
    next.blend = mix.blend;
  }
  const routes = mix.routes.filter(route => retained.has(route.layer) &&
    (next.blend || route.layer !== 0 || route.field === 'brightness'));
  for (const route of initial.routes) {
    if (!retained.has(route.layer) && routes.length < maxRoutes) routes.push(route);
  }
  return validateMix(pattern, {...next, routes: routes.length ? routes : initial.routes});
}

// Mirror submitFrame's current model for a uniform Solid Color only. Above
// this point increasing the brightness multiplies demand and the limiter
// divides it back out. Use the responsive range without raising any limit.
export function solidLimit(pattern, count, budget) {
  if (pattern?.lightMode !== 'static' || !Number.isInteger(pattern.colorOne) ||
      !Number.isFinite(budget) || !Number.isInteger(count) || count < 1) return 100;
  const rgb = pattern.colorOne;
  const sum = (rgb >> 16 & 255) + (rgb >> 8 & 255) + (rgb & 255);
  if (!sum) return 100;
  const available = Math.max(0, budget - 500 - count) * 255;
  return Math.min(100, 100 * available / (25 * count * sum));
}

export function musicBrightness(requested, ceiling, limit) {
  // A dry mix, full response or disconnect restores the exact authored
  // value. Round only the final output to avoid stepping past the limiter.
  if (requested >= ceiling || limit >= ceiling || !ceiling) return requested;
  return Math.round(requested * limit / ceiling);
}
