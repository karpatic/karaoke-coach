// One shared scene, two groups. The first generator in B is addressed by
// layer ID. Modifiers always belong to their parent, wherever they appear.
import { effects } from './catalog.mjs';

const sparse = new Set(effects.filter(e => e.coverage === 'sparse').map(e => e.name));

export function mixName(name) {
  if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 80 ||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) {
    throw new TypeError('Use a mix name of 1 to 80 characters on one line');
  }
  return name.trim();
}

export function checkBlend(pattern, blend) {
  if (!blend || typeof blend !== 'object' || Array.isArray(blend) ||
      Object.keys(blend).length !== 4 ||
      !['layer','position','left','right'].every(key => Object.hasOwn(blend, key))) {
    throw new TypeError('Missing or unexpected blend setting');
  }
  const {layer, position, left, right} = blend;
  const layers = pattern?.scene?.layers;
  if (!layers || !Number.isInteger(layer) ||
      layers.findIndex(node => node.id === layer && node.role === 'base') < 1) {
    throw new RangeError('A blend needs a second base layer');
  }
  if (!Number.isInteger(position) || position < 0 || position > 100) {
    throw new RangeError('Blend position must be an integer from 0 to 100');
  }
  return {layer, position, left: mixName(left), right: mixName(right)};
}

export function musicMovesBlend(mix) {
  return Boolean(mix?.blend && mix.depth && mix.routes.some(r => r.field === 'blend' && r.amount));
}

// A zero position always hides B. At the other end, a route can still
// move the balance towards A, so it is only free if that route is dry.
export function hiddenSide(mix) {
  if (!mix?.blend) return null;
  if (mix.blend.position === 0) return 'right';
  if (mix.blend.position === 100 && !musicMovesBlend(mix)) return 'left';
  return null;
}

// Return the IDs on the B side of the fader, including child modifiers.
export function upperIds(layers, blend) {
  const start = layers.findIndex(node => node.id === blend.layer);
  const upper = new Set(layers.slice(start).filter(node => node.role !== 'modifier').map(node => node.id));
  for (const node of layers) if (upper.has(node.parent)) upper.add(node.id);
  return upper;
}

// A modifier mixes a bypassed part with a filtered part. Scale both,
// including when someone routes audio to the white mask's own opacity.
function attenuateMask(mask, factor) {
  if (factor === 1) return;
  const opacity = 100 - (100 - mask.opacity) * factor;
  mask.gain = opacity > 0 ? Math.round(mask.gain * mask.opacity * factor / opacity) : mask.gain;
  mask.opacity = Math.round(opacity);
}

// A hidden pattern still runs. Only control values change, never the order,
// IDs, parents or seeds. Layers passed here are a fresh frame, not the preset.
export function blendLayers(layers, boundary, position, leftLevel = 100, rightLevel = 100) {
  const start = layers.findIndex(node => node.id === boundary);
  const x = position / 100;
  let transmission = 1;
  for (let i = layers.length - 1; i >= 0; --i) {
    const node = layers[i];
    if (node.role === 'modifier') continue;
    // On older boards changing Dual Sweep opacity advances the heads.
    // Its neutral white modifier handles both the fader and its side's level.
    const mask = node.mode === 'sweepdual' && node.blend === 'add' && layers.find(m =>
      m.parent === node.id && m.mode === 'percent' && m.colorOne === 0xffffff);
    if (i < start) {
      if (mask) attenuateMask(mask, leftLevel / 100);
      else node.gain = Math.round(node.gain * leftLevel / 100);
      continue;
    }
    if (i === start) {
      // The first B layer originally covered black. Fold its own opacity
      // into its gain so that its unlit pixels also hide A at full travel.
      node.gain = Math.round(node.gain * rightLevel * node.opacity / 10000);
      node.opacity = 100;
      node.blend = 'over';
    } else if (!mask) {
      node.gain = Math.round(node.gain * rightLevel / 100);
    }
    // Alpha-over already attenuates what lies below. Compensate for the
    // dense B layers above this one so A is faded only once. Sparse trails
    // have pixel-dependent coverage, which a single opacity can only approximate.
    const amount = x === 1 ? 1 : x * transmission / (1 - x + x * transmission);
    if (node.blend === 'over' && !sparse.has(node.mode)) transmission *= 1 - node.opacity / 100;

    if (mask) attenuateMask(mask, amount * rightLevel / 100);
    else node.opacity = Math.round(node.opacity * amount);
  }
}

// The dry state is the current fader position without any music modulation.
// Use it for stopping, ordinary editing, and a deliberate disconnect.
export function dryPattern(pattern, mix) {
  if (!mix?.blend) return pattern;
  const {layer, position} = checkBlend(pattern, mix.blend);
  const result = structuredClone(pattern);
  blendLayers(result.scene.layers, layer, position);
  return result;
}
