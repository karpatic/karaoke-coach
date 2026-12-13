// A frame has the same shape for the firmware preview and for Bluetooth.
// Application state owns the dry pattern. Only the resulting parameters
// travel to the strip. A null pattern means its contents are unknown.
import { compileMix, solidLimit, musicBrightness } from '../../vendor/lights/music/mapping.mjs';
import { dryPattern } from '../../vendor/lights/music/blend.mjs';
import { sceneTuple } from '../../vendor/lights/music/codec.mjs';
import { targets } from './effects.mjs';

export function mapping(profile, field, mix = null) {
  const pattern = profile.pattern;
  if (field === 'mix' && mix && pattern) {
    return {profile, field, mix, evaluate: compileMix(pattern, mix)};
  }
  if (!targets(pattern?.lightMode).includes(field)) field = 'brightness';
  return {profile, field, mix: null, baseline: field === 'brightness' ? profile.base : pattern[field]};
}

export function renderFrame(mapping, fraction, signals, restore = false) {
  const {profile, field, baseline, evaluate} = mapping;
  const {pattern, base} = profile;
  const limit = solidLimit(pattern, profile.count, Math.min(profile.maxCurrent, profile.currentCeiling ?? 3000));
  if (evaluate && !restore) {
    const result = evaluate(signals, base);
    result.brightness = musicBrightness(result.brightness, base, limit);
    return {...mapping, ...result, value: Math.round(result.level * 100)};
  }
  if (restore) return {
    ...mapping, value: baseline ?? base, brightness: base, pattern: dryPattern(pattern, mapping.mix)
  };
  const value = Math.round(baseline * fraction);
  if (field === 'brightness') {
    const brightness = musicBrightness(value, base, limit);
    return {...mapping, value: brightness, brightness, pattern};
  }
  return {...mapping, value, brightness: base, pattern: {...pattern, [field]: value}};
}

function sameLayers(a, b) {
  if (a === b) return true;
  if (!a || !b || a.layers.length !== b.layers.length) return false;
  return a.layers.every((node, index) => {
    const other = b.layers[index];
    return Object.keys(node).every(key => node[key] === other[key]);
  });
}

// Comparing against the last acknowledged frame also restores abandoned
// routes in the *same* write when changing modes or falling back to manual.
export function changes(previous, next, first = false) {
  const {pattern, profile, field, brightness} = next;
  const before = previous?.pattern;
  if (pattern?.scene && !sameLayers(before?.scene, pattern.scene)) {
    // Version 2 requires the hardware envelope with a complete scene.
    // These values come exclusively from the receiver, never a mix file.
    return {
      scene: sceneTuple(pattern.scene), ledCount: profile.count, brightness,
      maxCurrent: profile.maxCurrent, colorOrder: profile.colorOrder, transition: [0, 0]
    };
  }
  const patch = {};
  if (previous?.profile.count !== profile.count) patch.ledCount = profile.count;
  if (previous?.brightness !== brightness) patch.brightness = brightness;
  if (before && !before.scene && !pattern?.scene) {
    for (const key of Object.keys(before)) {
      if (before[key] !== previous.profile.pattern[key]) patch[key] = previous.profile.pattern[key];
    }
  }
  if (pattern && !pattern.scene) {
    if (before?.lightMode !== pattern.lightMode) Object.assign(patch, pattern);
    else for (const key of Object.keys(pattern)) {
      if (before[key] !== pattern[key]) patch[key] = pattern[key];
      else delete patch[key];
    }
  }
  if (field !== 'mix' && (first || previous?.field !== field)) patch[field] = next.value;
  if (first && field === 'mix' && !Object.keys(patch).length) patch.brightness = brightness;
  return patch;
}
