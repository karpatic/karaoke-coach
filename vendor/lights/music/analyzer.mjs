// One post-mix spectrum feeds every route. Level follows the actual mix.
// Hit and Flow use independent peak estimates to track quieter passages.
const edges = [35, 220, 2600, 14000];
const bands = { bass: [0, 1], mids: [1, 2], highs: [2, 3], all: [0, 3] };
const floor = 0.00003;

function sumPower(bins, first, end) {
  let sum = 0;
  const bytes = bins instanceof Uint8Array;
  for (let i = first; i < end; i++) {
    const db = bins[i];
    if (!Number.isFinite(db)) continue; // The Web Audio silence value is -Infinity.
    // Older Lights callers supply normalized display bytes. The live reader
    // uses decibels instead to retain the contrast between hits and rests.
    sum += bytes ? (db / 255) ** 2 : 10 ** (db / 10);
  }
  return sum;
}

const rms = (power, count) => Math.sqrt(power / Math.max(1, count));

export function bandLevel(decibels, hzPerBin, band) {
  const [low, high] = bands[band];
  const first = Math.ceil(edges[low] / hzPerBin);
  const end = Math.min(decibels.length, Math.ceil(edges[high] / hzPerBin));
  return rms(sumPower(decibels, first, end), end - first);
}

// Cap a stalled animation loop's elapsed time. A resumed tab should never
// replay old peaks or amplify background noise after a long suspension.
const elapsed = dt => Number.isFinite(dt) ? Math.min(0.25, Math.max(0, dt)) : 0.025;
const lag = (from, to, dt, tau) => to + (from - to) * Math.exp(-dt / tau);

// A peak follower would eventually turn a held 10% fader back up to 100%.
// Keep Level linear through 70%, then bend loud passages toward the ceiling
// without flattening them. The slope stays continuous through the knee.
function meterLevel(raw, reference) {
  const ratio = Math.max(0, (raw - floor) / (reference - floor));
  return ratio <= 0.7 ? ratio : 1 - 0.3 * Math.exp((0.7 - ratio) / 0.3);
}

// Each band owns one switch. Arming below a different threshold and
// consuming rejected crossings prevents a sustained note or a fast double
// from firing later. The state is absolute, so a slow link can skip frames.
function stepResponse() {
  // Give the analyser time to fill its first spectrum. A loud attach
  // does not count as the start of a note.
  let armed = false, state = 0, cooldown = 0.075, low = 0;
  return (level, hit, rise, dt) => {
    cooldown = Math.max(0, cooldown - dt);
    low = level <= 0.04 ? low + dt : 0;
    if (low >= 0.8) state = 0;
    if (hit <= 0.30) armed = true;
    if (armed && rise >= 0.60) {
      if (cooldown > 1e-9) armed = false;
      else if (level >= 0.10) {
        armed = false;
        state = 1 - state;
        cooldown = 0.25;
      }
    }
    return state;
  };
}

function follower(reference) {
  const advance = stepResponse();
  let step = 0;
  let peak = 0.001, relative = 0, level = 0, body = 0, hit = 0, hold = 0, flow = 0, quiet = 0;
  return (raw, dt) => {
    if (!dt) return { level, hit, flow, step };
    if (!Number.isFinite(raw)) raw = 0;
    quiet = raw <= floor ? quiet + dt : 0;
    const silent = quiet >= 0.125;
    peak = Math.max(0.0003, raw, peak * Math.exp(-dt / 4));
    const x = Math.max(0, (raw - floor) / (peak - floor));
    relative = lag(relative, x, dt, x > relative ? 0.024 : 0.11);
    if (reference === undefined) level = relative; // Legacy envelope()
    else {
      const target = meterLevel(raw, reference);
      level = lag(level, target, dt, target > level ? 0.024 : 0.11);
    }

    // A hit follows a rise above recent local energy, including offbeats.
    // Hold the peak one extra 25 ms sample so a 20 Hz strip can see it too.
    body = lag(body, x, dt, x > body ? 0.115 : 0.14);
    const rise = Math.min(1, Math.max(0, (x - body - 0.06) * 2.4));
    hit *= Math.exp(-Math.max(0, dt - hold) / 0.115);
    hold = Math.max(0, hold - dt);
    if (rise > hit) {
      hit = rise;
      hold = 0.025;
    }

    // Follow the phrase across brief gaps, then settle promptly on mute.
    flow = lag(flow, silent ? 0 : relative, dt, silent ? 0.085 : relative > flow ? 0.18 : 0.45);
    if (silent) {
      if (relative < 0.001) relative = 0;
      if (level < 0.001) level = 0;
      if (hit < 0.001) hit = 0;
      if (flow < 0.001) flow = 0;
    }
    step = advance(level, hit, rise, dt);
    return { level, hit, flow, step };
  };
}

// Single-band compatibility helper for existing level-only consumers.
export function envelope() {
  const follow = follower();
  return (raw, seconds) => follow(raw, elapsed(seconds)).level;
}

// Input is one full AnalyserNode frequency frame, dt in seconds. Returned
// frames are independent snapshots, safe to retain across asynchronous writes.
// An optional input stage can turn raw band magnitudes into fractions of
// the reference level. Direct sources (including DJ faders) bypass it.
export function createSignals(sampleRate, fftSize, condition) {
  const [lo, mid, hi, end] = edges.map(hz => Math.min(fftSize / 2, Math.ceil(hz * fftSize / sampleRate)));
  // Fixed spectral magnitudes calibrated in Web Audio with the three DJ
  // examples and Window Seat. Convert to per-bin RMS for this FFT size.
  const band = (magnitude, count) => {
    const reference = magnitude / Math.sqrt(Math.max(1, count));
    const follow = follower(reference);
    return (power, dt, level) => follow(level == null ? rms(power, count) : level * reference, dt);
  };
  const bass = band(0.10, mid - lo), mids = band(0.043, hi - mid);
  const highs = band(0.025, end - hi), all = band(0.11, end - lo);
  return (bins, seconds) => {
    const dt = elapsed(seconds);
    const a = sumPower(bins, lo, mid);
    const b = sumPower(bins, mid, hi);
    const c = sumPower(bins, hi, end);
    const input = condition?.({
      bass: Math.sqrt(a), mids: Math.sqrt(b), highs: Math.sqrt(c), all: Math.sqrt(a + b + c)
    }, dt);
    return {
      bass: bass(a, dt, input?.bass),
      mids: mids(b, dt, input?.mids),
      highs: highs(c, dt, input?.highs),
      all: all(a + b + c, dt, input?.all)
    };
  };
}

// The caller owns the audio graph and sampling timer. now is monotonic ms.
export function createAnalyzer(node, condition) {
  const rate = node.context.sampleRate;
  // Keep the window near 44 ms for both ordinary and high-rate audio.
  node.fftSize = 2 ** Math.round(Math.log2(rate * 0.044));
  node.smoothingTimeConstant = 0.2;
  const bins = new Float32Array(node.frequencyBinCount);
  const analyze = createSignals(rate, node.fftSize, condition);
  let previous;
  return now => {
    node.getFloatFrequencyData(bins);
    const dt = previous === undefined ? 0.025 : (now - previous) / 1000;
    previous = now;
    return analyze(bins, dt);
  };
}

// A slow link may be busy for the entire attack. Remember the strongest
// unsent rise on each band for at most 150 ms. Keep Level and Flow current,
// and never enqueue complete samples or stretch every frame of a decay.
export function createHitWindow() {
  let previous, generation = 0;
  let peaks = new Map();
  function reset() {
    peaks.clear();
    previous = undefined;
    generation++;
  }
  return {
    observe(sample, now) {
      if (!sample) return reset();
      for (const band of Object.keys(bands)) {
        const hit = sample[band]?.hit;
        if (!Number.isFinite(hit) || hit <= (previous?.[band]?.hit || 0)) continue;
        const peak = peaks.get(band);
        if (!peak || now - peak.at > 150 || hit >= peak.hit) peaks.set(band, {hit, at: now});
      }
      previous = sample;
    },
    read(sample, now) {
      if (!sample || !peaks.size) return sample;
      let result = sample;
      for (const [band, peak] of peaks) {
        if (now - peak.at > 150) peaks.delete(band);
        else if (sample[band] && peak.hit > sample[band].hit) {
          if (result === sample) result = {...sample};
          result[band] = {...sample[band], hit: peak.hit};
        }
      }
      return result;
    },
    consume() {
      if (!peaks.size) return;
      // Collect new attacks while the write is pending. Only an explicit
      // rejection may put the old ones back, with their original timestamps.
      const sent = peaks, source = generation;
      peaks = new Map();
      return now => {
        if (generation !== source) return;
        for (const [band, peak] of sent) {
          if (now - peak.at <= 150 && peak.hit > (peaks.get(band)?.hit || 0)) peaks.set(band, peak);
        }
        sent.clear();
      };
    },
    reset
  };
}
