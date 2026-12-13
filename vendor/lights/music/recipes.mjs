// Layer zero is the selected effect. Each amount is relative to its authored
// value, so an audio route can be mixed in and out without changing the preset.
const route = (field, band, shape, amount) => ({ layer: 0, field, band, shape, amount })
const voice = (description, ...routes) => ({ description, routes })

// Use a quick response for light output. Movement and density generally need
// a longer response because each effect advances on its own clock.
const voices = {
  static: voice('Bass pulses the whole strip.',
    route('brightness', 'bass', 'level', 100)),
  statictri: voice('Bass, mids and highs light one section each.',
    route('colorOne', 'bass', 'level', 100),
    route('colorTwo', 'mids', 'level', 100),
    route('colorThree', 'highs', 'level', 100)),
  perlinmove: voice('Bass lights the pattern and mids speed up its drift.',
    route('brightness', 'bass', 'level', 88),
    route('speed', 'mids', 'flow', 70)),
  stream: voice('Bass lights the stream and highs bring in new colors faster.',
    route('brightness', 'bass', 'level', 90),
    route('intensity', 'highs', 'flow', 65)),
  palette: voice('Mids blend adjacent colors while bass controls brightness.',
    route('brightness', 'bass', 'level', 80),
    route('intensity', 'mids', 'level', 100)),
  plasma: voice('Sharp hits light the plasma and bass speeds up its motion.',
    route('brightness', 'all', 'hit', 80),
    route('speed', 'bass', 'flow', 65)),
  pacifica: voice('Mids brighten the waves and bass makes them travel faster.',
    route('brightness', 'mids', 'level', 70),
    route('speed', 'bass', 'flow', 70)),
  // Sunrise speed is a duration in minutes, and the sun starts below the horizon.
  sunrise: voice('The sky brightens gradually with the whole mix.',
    route('brightness', 'all', 'flow', 92)),
  aurora: voice('Highs light the ribbons and mids speed up their sway.',
    route('brightness', 'highs', 'level', 75),
    route('speed', 'mids', 'flow', 65)),

  percent: voice('Bass controls how much of the strip lights up.',
    route('intensity', 'bass', 'level', 100)),
  percenttri: voice('The whole mix fills the three-color meter.',
    route('intensity', 'all', 'level', 100)),
  shift: voice('Bass hits brighten the previous pattern and mids move it faster.',
    route('brightness', 'bass', 'hit', 85),
    route('speed', 'mids', 'flow', 65)),
  // Editing agitation restarts the run counter on every change.
  washingmachine: voice('The mix lights the bands and bass speeds up the spin.',
    route('brightness', 'all', 'level', 80),
    route('speed', 'bass', 'flow', 65)),
  // Large white strips can hit the current limit. A deep hit and a subtle
  // rate change keep Blink responsive even when bright peaks are clipped.
  blink: voice('Bass hits light each blink and mids raise the blink rate.',
    route('brightness', 'bass', 'hit', 100),
    route('speed', 'mids', 'flow', 30)),
  blinktoggle: voice('The mix brightens both colors and mids speed up the switches.',
    route('brightness', 'all', 'level', 80),
    route('speed', 'mids', 'flow', 40)),
  blinkrandom: voice('Highs brighten the flashes and bass raises their rate.',
    route('intensity', 'highs', 'level', 75),
    route('speed', 'bass', 'flow', 25)),
  heartbeat: voice('Bass accents the pulses and the mix gently raises their pace.',
    route('brightness', 'bass', 'level', 75),
    route('speed', 'all', 'flow', 20)),
  twinkles: voice('High hits light the sparks and sustained highs add more.',
    route('brightness', 'highs', 'hit', 70),
    route('intensity', 'highs', 'flow', 40)),

  swipe: voice('Bass brightens the wipe and the mix speeds it up.',
    route('brightness', 'bass', 'level', 85),
    route('speed', 'all', 'flow', 60)),
  swiperandom: voice('Bass hits light the strip and highs brighten each new pixel.',
    route('brightness', 'bass', 'hit', 80),
    route('intensity', 'highs', 'flow', 70)),
  colorloop: voice('Mids brighten the colors and highs speed up the cycle.',
    route('brightness', 'mids', 'level', 85),
    route('speed', 'highs', 'flow', 55)),
  breath: voice('The mix lifts each breath and mids keep the low glow alive.',
    route('brightness', 'all', 'level', 60),
    route('intensity', 'mids', 'flow', 75)),
  sweep: voice('Bass lights the sweep and mids lengthen its tail.',
    route('brightness', 'bass', 'level', 85),
    route('intensity', 'mids', 'flow', 85)),
  sweepdual: voice('Bass lights both sweeps and highs stretch their tails.',
    route('brightness', 'bass', 'level', 85),
    route('intensity', 'highs', 'flow', 85)),
  theater: voice('Sharp hits light the chase and mids widen the bands.',
    route('brightness', 'all', 'hit', 80),
    route('intensity', 'mids', 'flow', 65)),
  fireworks: voice('Highs light the bursts and bass shortens the launch pauses.',
    route('brightness', 'highs', 'level', 75),
    route('intensity', 'bass', 'flow', 60)),
  juggle: voice('Mids brighten the dots and highs make their trails linger.',
    route('brightness', 'mids', 'level', 85),
    route('intensity', 'highs', 'flow', 70)),
  bouncingballs: voice('Bass hits light the balls and the mix sustains their trails.',
    route('brightness', 'bass', 'hit', 80),
    route('intensity', 'all', 'flow', 65)),
  meteor: voice('High hits light the meteor and bass extends its trail.',
    route('brightness', 'highs', 'hit', 80),
    route('intensity', 'bass', 'flow', 80)),
  tetrix: voice('Bass lights the blocks and highs make them fall faster.',
    route('brightness', 'bass', 'level', 85),
    route('speed', 'highs', 'flow', 60)),
  candle: voice('Mids brighten the flames and highs quicken the flicker.',
    route('brightness', 'mids', 'level', 68),
    route('speed', 'highs', 'flow', 55))
}

const fallback = voice('Bass controls the shared brightness.',
  route('brightness', 'bass', 'level', 100))

function source(mode) {
  return Object.hasOwn(voices, mode) ? voices[mode] : fallback
}

export function recipe(mode) {
  return source(mode).routes.map(binding => ({ ...binding }))
}

export function describe(mode) {
  return source(mode).description
}

const names = {
  brightness: 'Brightness', gain: 'Gain', opacity: 'Opacity',
  speed: 'Speed', intensity: 'Intensity', count: 'FX count', direction: 'Direction',
  colorOne: 'Color 1 level', colorTwo: 'Color 2 level', colorThree: 'Color 3 level'
}

const intensities = {
  perlinmove: 'Pattern level', stream: 'Color change rate', palette: 'Palette blend',
  plasma: 'Plasma level', pacifica: 'Wave level', sunrise: 'Sun width', aurora: 'Glow',
  percent: 'Fill', percenttri: 'Fill', washingmachine: 'Agitation', blinkrandom: 'Flash level',
  heartbeat: 'Pulse strength', twinkles: 'Spark density', swiperandom: 'New pixel level',
  colorloop: 'Color level', breath: 'Minimum glow', sweep: 'Trail length',
  sweepdual: 'Trail length', theater: 'Band width', fireworks: 'Launch rate',
  juggle: 'Trail persistence', bouncingballs: 'Trail persistence', meteor: 'Trail persistence',
  candle: 'Flame level'
}

export function fieldName(mode, field) {
  if (field === 'intensity' && Object.hasOwn(intensities, mode)) return intensities[mode]
  if (field === 'speed' && mode === 'sunrise') return 'Sun timing'
  return Object.hasOwn(names, field) ? names[field] : String(field)
}
