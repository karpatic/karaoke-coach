import { effectPatch } from './catalog.mjs';
import { defaultMix } from './mapping.mjs';
import { pairMix } from './pair.mjs';

function layer(id, role, mode, overrides = {}) {
  const { lightMode, ...controls } = effectPatch(mode);
  return {
    id, role, mode: lightMode, parent: 0, seed: 1921 * id, blend: 'over', gain: 100, opacity: 100,
    colorOne: 0xff0000, colorTwo: 0x00ff00, colorThree: 0x0000ff,
    speed: 50, intensity: 75, count: 2, direction: 0, ...controls, ...overrides
  };
}

const route = (layer, field, band, shape, amount) => ({layer, field, band, shape, amount});
const sections = effectPatch('statictri', {colorOne: 0xff5b22, colorTwo: 0x10dfce, colorThree: 0xc16cff});

// These are ordinary editable patterns and routes. No special rendering path.
export const examples = [
  {
    name: 'Three bands',
    description: 'Low, mid and high frequencies each light a third of the strip.',
    pattern: sections, mix: defaultMix(sections)
  },
  {
    name: 'Tidal sparks',
    description: 'Bass rolls the waves. High hits reveal a meteor and mids stretch its tail.',
    pattern: {scene: {version: 2, layers: [
      layer(1, 'base', 'pacifica', {speed: 72, gain: 78}),
      layer(2, 'overlay', 'meteor', {colorOne: 0xffbb64, speed: 82, intensity: 90, blend: 'add'}),
      layer(3, 'modifier', 'breath', {parent: 2, speed: 43, opacity: 70})
    ]}},
    mix: {depth: 94, sensitivity: 110, routes: [
      route(1, 'speed', 'bass', 'flow', 75), route(2, 'opacity', 'highs', 'hit', 100),
      route(2, 'intensity', 'mids', 'flow', 86), route(3, 'opacity', 'highs', 'level', -90)
    ]}
  },
  {
    name: 'Aurora fade',
    description: 'The low end fades from plasma to aurora. High hits briefly bring the plasma back.',
    pattern: {scene: {version: 2, layers: [
      layer(1, 'base', 'plasma', {speed: 48, intensity: 79}),
      layer(2, 'base', 'aurora', {speed: 60, colorOne: 0x00ffc8, colorTwo: 0x344aff})
    ]}},
    mix: {depth: 100, sensitivity: 100, routes: [
      route(2, 'opacity', 'bass', 'level', 75), route(2, 'opacity', 'highs', 'hit', -25),
      route(1, 'speed', 'mids', 'flow', 85)
    ]}
  },
  {
    name: 'Relay',
    description: 'Each bass hit passes amber light between the ends. The middle stays blue.',
    pattern: effectPatch('statictri', {colorOne: 0xff8a12, colorTwo: 0x123666, colorThree: 0xff8a12}),
    mix: {depth: 92, sensitivity: 100, routes: [
      route(0, 'colorOne', 'bass', 'step', -100),
      route(0, 'colorThree', 'bass', 'step', 100)
    ]}
  }
];

// These are deliberately made with the same pairing operation available
// to the user. The motion is an ordinary routing choice, too.
export const blendExamples = [
  {
    ...pairMix(examples[0], examples[1]),
    name: 'Shoreline',
    description: 'Slide from three bands of color to rolling water and meteor trails.'
  },
  {
    ...pairMix({
      name: 'Blue tide', pattern: effectPatch('pacifica', {speed: 74}),
      mix: {depth: 100, sensitivity: 100, routes: [route(0, 'speed', 'mids', 'flow', 72)]}
    }, {
      name: 'Embers', pattern: effectPatch('statictri', {colorOne: 0xff4023, colorTwo: 0xffab36, colorThree: 0xff2260}),
      mix: {depth: 100, sensitivity: 100, routes: [route(0, 'brightness', 'highs', 'level', 28)]}
    }, 100),
    name: 'Kick flip',
    description: 'Bass hits bring in warm colors. Between hits the blue waves return.'
  },
  {
    ...pairMix({
      name: 'Coral left', pattern: effectPatch('statictri', {colorOne: 0xff573e, colorTwo: 0x745de4, colorThree: 0x16bab4})
    }, {
      name: 'Coral right', pattern: effectPatch('statictri', {colorOne: 0x16bab4, colorTwo: 0x745de4, colorThree: 0xff573e})
    }, 100),
    name: 'Side step',
    description: 'Strong bass hits swap the end colors. The middle stays violet.'
  }
];
blendExamples[1].mix.routes.push(route(0, 'blend', 'bass', 'hit', 100));
// The two patterns have the same total color. One held switch is enough
// to move the ends without pulsing the whole strip or writing continuously.
blendExamples[2].mix.depth = 100;
blendExamples[2].mix.routes = [route(0, 'blend', 'bass', 'step', 100)];
