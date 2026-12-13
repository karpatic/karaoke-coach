// A pattern contains only effect controls. Hardware belongs to the output
// adapter. Brightness has a separate ceiling on the receiving strip.
import { registry } from './registry.mjs';

const neutral = { colorOne: 0xff0000, colorTwo: 0x00ff00, colorThree: 0x0000ff,
  speed: 50, intensity: 75, count: 2, direction: 0 };

export const effects = Object.freeze(registry.map(({id, name, label, roles, coverage, settings, defaults}) => {
  const fields = settings.filter(key => key !== 'brightness');
  const controls = Object.fromEntries(fields.map(key => {
    const value = defaults[key] ?? neutral[key];
    return [key, typeof value === 'string' ? parseInt(value.slice(1), 16) : value];
  }));
  return Object.freeze({
    id, name, label, coverage, roles: Object.freeze(roles),
    fields: Object.freeze(fields), defaults: Object.freeze(controls)
  });
}));

const byName = new Map(effects.map(effect => [effect.name, effect]));

export function limits(name, field) {
  switch (field) {
    case 'colorOne':
    case 'colorTwo':
    case 'colorThree': return [0, 0xffffff];
    case 'brightness':
    case 'intensity': return [0, 100];
    case 'speed': return [0, name === 'sunrise' ? 120 : 100];
    case 'count':
      if (name === 'juggle' || name === 'bouncingballs') return [0, 8];
      if (name === 'candle') return [0, 16];
      return [name === 'washingmachine' ? 2 : 0, 100];
    case 'direction': return [0, ['washingmachine', 'pacifica', 'aurora', 'sunrise'].includes(name) ? 1 : 2];
    default: throw new RangeError('Unknown effect field');
  }
}

export function targets(name) {
  const fields = byName.get(name)?.fields || [];
  const result = ['brightness'];
  if (fields.includes('intensity')) result.push('intensity');
  // Sunrise's speed sets a duration in minutes.
  if (fields.includes('speed') && name !== 'sunrise') result.push('speed');
  return result;
}

export function effectPatch(name, values = {}) {
  const effect = byName.get(name);
  if (!effect) throw new RangeError('Unknown strip effect');
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new TypeError('Expected effect settings');
  // Leaving Sunrise must replace its possible 101–120 speed even on a mode
  // with no speed slider. Firmware validates the merged state on every write.
  const patch = { lightMode: name, speed: 50 };
  for (const field of effect.fields) {
    const value = Object.hasOwn(values, field) ? values[field] : effect.defaults[field];
    const [min, max] = limits(name, field);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new RangeError(`${effect.label} requires an integer ${field} between ${min} and ${max}`);
    }
    patch[field] = value;
  }
  return patch;
}
