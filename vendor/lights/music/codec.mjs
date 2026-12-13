import { effects, effectPatch, limits } from './catalog.mjs';
import { mixName } from './blend.mjs';
import { validateMix } from './mapping.mjs';

const registry = new Map(effects.map(effect => [effect.name, effect]));
const roles = ['base', 'overlay', 'modifier'];
const controls = ['colorOne', 'colorTwo', 'colorThree', 'speed', 'intensity', 'direction', 'count'];
const layerKeys = ['id', 'mode', 'role', 'parent', 'seed', 'blend', 'gain', 'opacity', ...controls];
const maxBytes = 32 * 1024;

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`Expected a ${label} object`);
  }
}

function exactKeys(value, keys, label) {
  record(value, label);
  if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) {
    throw new TypeError(`Missing or unexpected ${label} field`);
  }
}

function integer(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`Layer ${field} must be an integer from ${min} to ${max}`);
  }
}

function normalizeScene(scene) {
  exactKeys(scene, ['version', 'layers'], 'scene');
  if (scene.version !== 2 || !Array.isArray(scene.layers) ||
      scene.layers.length < 1 || scene.layers.length > 6) {
    throw new RangeError('Expected a version 2 scene with 1 to 6 layers including modifiers');
  }
  const ids = new Set();
  const layers = Array.from(scene.layers, layer => {
    exactKeys(layer, layerKeys, 'layer');
    const { id, mode, role, parent, seed, blend, gain, opacity } = layer;
    if (!registry.get(mode)?.roles.includes(role)) throw new RangeError('Invalid layer effect or role');
    integer(id, 'id', 1, 255);
    if (ids.has(id)) throw new RangeError('Duplicate layer ID');
    ids.add(id);
    integer(seed, 'seed', 0, 0xffffffff);
    integer(gain, 'gain', 0, 100);
    integer(opacity, 'opacity', 0, 100);
    if (blend !== 'over' && (role === 'modifier' || blend !== 'add')) {
      throw new RangeError('Invalid layer blend');
    }
    if (role === 'modifier') integer(parent, 'parent', 1, 255);
    else if (parent !== 0) throw new RangeError('Only modifiers can have a parent');
    for (const field of controls) integer(layer[field], field, ...limits(mode, field));
    return { ...layer };
  });
  if (layers[0].role !== 'base') throw new RangeError('The first layer must be a base');
  for (const layer of layers) {
    if (layer.role === 'modifier' && !layers.some(p => p.id === layer.parent && p.role !== 'modifier')) {
      throw new RangeError('Each modifier must target a base or overlay in this scene');
    }
  }
  return { version: 2, layers };
}

// A Lights editor snapshot also holds the local hardware settings, master
// brightness and the previous single effect. Only the active pattern travels.
export function normalizePattern(input) {
  record(input, 'pattern');
  if (input.scene != null) return { scene: normalizeScene(input.scene) };
  return effectPatch(input.lightMode, input);
}

// Schema 2, registry 1. Keep the descriptive pattern intact until the final
// render or Bluetooth write. The same 45 lowercase hex digits go to both.
export function sceneTuple(scene) {
  const hex = (value, width) => value.toString(16).padStart(width, '0');
  return [2, normalizeScene(scene).layers.map(layer =>
    hex(layer.id, 2) + roles.indexOf(layer.role) + hex(registry.get(layer.mode).id, 2) +
    hex(layer.parent, 2) + hex(layer.colorOne, 6) + hex(layer.colorTwo, 6) + hex(layer.colorThree, 6) +
    hex(layer.opacity, 2) + (layer.blend === 'add' ? '1' : '0') + hex(layer.speed, 2) +
    hex(layer.intensity, 2) + layer.direction + hex(layer.count, 2) + hex(layer.gain, 2) + hex(layer.seed, 8)
  )];
}

function checkedText(text) {
  if (typeof text !== 'string') throw new TypeError('Expected a Lights mix JSON string');
  if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) {
    throw new RangeError('Lights mix files must be at most 32 KiB');
  }
  return text;
}

// Keep existing mixes readable by old hosts. New settings require v2 so
// a client cannot silently ignore a blend or the latched Step response.
function fileVersion(mix) {
  return mix?.blend || (Array.isArray(mix?.routes) && mix.routes.some(r => r?.shape === 'step')) ? 2 : 1;
}

export function encodeMixFile(name, pattern, mix) {
  const clean = normalizePattern(pattern);
  return checkedText(JSON.stringify({
    format: 'lights-mix', version: fileVersion(mix), name: mixName(name), pattern: clean,
    mix: validateMix(clean, mix)
  }, null, 2));
}

export function decodeMixFile(text) {
  const file = JSON.parse(checkedText(text));
  exactKeys(file, ['format', 'version', 'name', 'pattern', 'mix'], 'mix file');
  if (file.format !== 'lights-mix' || file.version !== fileVersion(file.mix)) {
    throw new RangeError('Unsupported Lights mix version');
  }
  const pattern = normalizePattern(file.pattern);
  // Unlike a local snapshot, a portable file must already be canonical. Reject
  // hardware fields, conflicting modes, and silently reset control values.
  exactKeys(file.pattern, Object.keys(pattern), 'pattern');
  if (!pattern.scene && file.pattern.speed !== pattern.speed) throw new RangeError('Invalid effect speed');
  return { name: mixName(file.name), pattern, mix: validateMix(pattern, file.mix) };
}
