/** Difficulty selects a time window; the underlying pitch measurements stay at 20 ms. */
export const PITCH_WINDOW_MS = Object.freeze({easy: 120, normal: 60, hard: 20});
const RAW_HOP_MS = 20;
const EPSILON = 1e-7;
const MAX_GAP_SECONDS = .06;
const windowSize = value => Number.isFinite(value) ? Math.max(RAW_HOP_MS, Math.min(PITCH_WINDOW_MS.easy, value)) : RAW_HOP_MS;
const frequencyAt = midi => 440 * 2 ** ((midi - 69) / 12);

/** Centered averaging keeps the reference clock fixed and never bridges a rest or jump. */
export function smoothContour(contour, windowMs) {
  if (!contour || !Array.isArray(contour.frames)) return null;
  const window = windowSize(windowMs);
  if (window <= RAW_HOP_MS) return contour;
  const frames = contour.frames.map(frame => ({...frame}));
  const half = window / 2000;
  const hop = Number.isFinite(contour.hopSeconds) && contour.hopSeconds > 0 ? contour.hopSeconds : RAW_HOP_MS / 1000;
  let minMidi = Infinity, maxMidi = -Infinity;
  let start = 0;
  while (start < frames.length) {
    if (!Number.isFinite(frames[start].midi)) {
      frames[start].midi = null;
      start++;
      continue;
    }
    let end = start + 1;
    while (end < frames.length && Number.isFinite(contour.frames[end].midi) &&
        contour.frames[end].time - contour.frames[end - 1].time <= hop * 1.5 + EPSILON &&
        Math.abs(contour.frames[end].midi - contour.frames[end - 1].midi) <= 3) end++;
    let left = start, right = start, sum = 0;
    for (let index = start; index < end; index++) {
      const center = contour.frames[index].time;
      while (right < end && contour.frames[right].time <= center + half + EPSILON) sum += contour.frames[right++].midi;
      while (left < right && contour.frames[left].time < center - half - EPSILON) sum -= contour.frames[left++].midi;
      frames[index].midi = sum / (right - left);
      minMidi = Math.min(minMidi, frames[index].midi);
      maxMidi = Math.max(maxMidi, frames[index].midi);
    }
    start = end;
  }
  return {...contour, frames, minMidi, maxMidi};
}

/** Causal live averaging reports its capture-time center rather than pretending to be current. */
export class LivePitchWindow {
  constructor() { this.reset(); }
  reset() {
    this.frames = [];
    this.windowMs = null;
    this.latestResult = null;
  }
  process(rawPitch, windowMs) {
    if (!rawPitch || !Number.isFinite(rawPitch.midi) || !Number.isFinite(rawPitch.audioTime)) {
      this.reset();
      return null;
    }
    const window = windowSize(windowMs);
    if (window !== this.windowMs) {
      this.reset();
      this.windowMs = window;
    }
    const previous = this.frames.at(-1);
    if (previous && rawPitch.audioTime <= previous.audioTime) {
      // UI reads can outnumber detector frames. Re-reading must not weight one frame twice.
      const observedNow = rawPitch.audioTime + Math.max(0, Number(rawPitch.age) || 0);
      return {...this.latestResult, age: Math.max(this.latestResult.age || 0, observedNow - this.latestResult.audioTime)};
    }
    if (previous && (rawPitch.audioTime - previous.audioTime > MAX_GAP_SECONDS + EPSILON ||
        Math.abs(rawPitch.midi - previous.midi) > 3)) this.frames = [];
    this.frames.push({...rawPitch});
    const cutoff = rawPitch.audioTime - window / 1000;
    // 20 ms input frames need at most six stored samples for the 120 ms choice.
    const maximumFrames = Math.ceil(window / RAW_HOP_MS);
    while (this.frames.length > 1 && (this.frames[0].audioTime <= cutoff + EPSILON || this.frames.length > maximumFrames)) this.frames.shift();
    if (window <= RAW_HOP_MS) {
      this.latestResult = {...rawPitch, sampleAudioTime: rawPitch.audioTime};
      return this.latestResult;
    }
    let midi = 0, audioTime = 0, songTime = 0, songCount = 0;
    for (const frame of this.frames) {
      midi += frame.midi;
      audioTime += frame.audioTime;
      if (Number.isFinite(frame.songTime)) { songTime += frame.songTime; songCount++; }
    }
    midi /= this.frames.length;
    audioTime /= this.frames.length;
    this.latestResult = {...rawPitch, midi, frequency: frequencyAt(midi), audioTime,
      songTime: songCount ? songTime / songCount : null,
      sampleAudioTime: rawPitch.audioTime,
      age: Math.max(0, Number(rawPitch.age) || 0) + Math.max(0, rawPitch.audioTime - audioTime)};
    return this.latestResult;
  }
}

/** Direction hints need a consistent error over actual detections. An octave
 * jump or a rest is a reason to reacquire, not to coach a big pitch change. */
export class PitchAdvice {
  constructor(){ this.reset(); }
  reset() { this.run=[];this.label=''; }
  update(time,delta,tolerance) {
    if (!Number.isFinite(time) || !Number.isFinite(delta) || Math.abs(delta)>3) {
      this.reset();
      return '';
    }
    const prev=this.run.at(-1);
    if (prev && time<=prev.time) return this.label;
    if (prev && time-prev.time>.035) this.reset();
    this.run.push({time,delta});
    while(this.run[0].time<time-.16-1e-6)this.run.shift();
    const n=this.run.length;
    const matched=this.run.filter(sample=>Math.abs(sample.delta)<=tolerance).length;
    const sharp=this.run.filter(sample=>sample.delta>tolerance).length;
    if (n>=3 && matched>=n*.7) {
      this.label='In tune';
    } else if(n>=6 && time-this.run[0].time>=.095 && Math.max(sharp,n-sharp-matched)>=n*.75) {
      this.label=sharp>n/2 ? 'A little lower ↓' : 'A little higher ↑';
    } else this.label='';
    return this.label;
  }
}
