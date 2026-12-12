/** Stable MIDI chart bounds. Capture time and display time may use different clocks. */
import {lowerBound} from './pitch-contour.js';
const neutralRange = (span = 12) => ({min:60-span/2,max:60+span/2});
const EPSILON = 1e-7;
const MAX_EVIDENCE_GAP = .25;
const isPitch = value => Number.isFinite(value) && value >= 0 && value <= 127;
const copyRange = range => ({min:range.min,max:range.max});

function fitRange(pitches, minSpan = 12, padding = 2) {
  const finite = pitches.filter(isPitch);
  if (!finite.length) return neutralRange(minSpan);
  let low = Infinity, high = -Infinity;
  for (const midi of finite) { low = Math.min(low,midi); high = Math.max(high,midi); }
  const center = (low+high)/2;
  const span = Math.max(minSpan,high-low+padding*2);
  return {min:center-span/2,max:center+span/2};
}

/** Fit actual guide pitches, optionally just the visible window of a recording. */
export function songPitchRange(song, {start = -Infinity,end = Infinity,minSpan = 12,padding = 2} = {}) {
  const windowed = Number.isFinite(start) || Number.isFinite(end);
  if (end < start) return null;
  const contour = song?.pitchContour || song?.rawPitchContour;
  const frames = Array.isArray(contour?.frames) ? contour.frames : [];
  const hop = Number.isFinite(contour?.hopSeconds) && contour.hopSeconds > 0 ? contour.hopSeconds : .02;
  // Normalized contour frames are sorted. Include two neighbors at each edge so a
  // real 40 ms note is still supported when just one of its frames is on screen.
  const first = windowed ? Math.max(0,lowerBound(frames,start)-2) : 0;
  const last = windowed ? Math.min(frames.length,lowerBound(frames,end)+3) : frames.length;
  const visible = frame => frame.time >= start && frame.time <= end;
  const all = [], supported = [];
  let run = [], hasSupportedContext = false;
  const finishRun = () => {
    if (run.length >= 2) {
      hasSupportedContext = true;
      for (const frame of run) if (visible(frame)) supported.push(frame.midi);
    }
    run = [];
  };
  for (let index=first;index<last;index++) {
    const frame = frames[index];
    if (!isPitch(frame?.midi) || !Number.isFinite(frame.time)) { finishRun(); continue; }
    const previous = run.at(-1);
    if (previous && (frame.time <= previous.time || frame.time-previous.time > hop*1.5+EPSILON || Math.abs(frame.midi-previous.midi) > 3)) finishRun();
    if (visible(frame)) all.push(frame.midi);
    run.push(frame);
  }
  finishRun();
  const pitches = hasSupportedContext ? supported : all;
  if (pitches.length) return fitRange(pitches,minSpan,padding);
  // A known contour's unvoiced window is silence, even if old score bars span it.
  if (windowed && frames.length) return null;
  const notes = (Array.isArray(song?.notes) ? song.notes : []).filter(note=>isPitch(note?.midi) && (!windowed ||
    Number.isFinite(note.start) && Number.isFinite(note.duration) && note.duration > 0 &&
    note.start <= end && note.start+note.duration > start));
  if (windowed && !notes.length) return null;
  return fitRange(notes.map(note=>note.midi),minSpan,padding);
}

/** One full-song guide range, fixed until the user explicitly selects another song. */
export class SongPitchViewport {
  constructor({minSpan = 8,padding = 2} = {}) {
    this.minSpan = Math.max(1,Number.isFinite(minSpan) ? minSpan : 8);
    this.padding = Math.max(0,Number.isFinite(padding) ? padding : 2);
    this.select(null);
  }

  get range() { return copyRange(this._range); }
  get frozen() { return this._frozen; }

  select(song) {
    this._song = song;
    this._frozen = false;
    this.hasRange = false;
    this._range = neutralRange(this.minSpan);
    return this.prepare(song);
  }

  prepare(song) {
    if (song !== this._song || this._frozen || !song || song.noTrack) return this.range;
    // Difficulty affects the smoothed curve, not the recording's physical pitch span.
    const contour = [song.correctedPitchContour || song.rawPitchContour,song.pitchContour].find(candidate =>
      Array.isArray(candidate?.frames) && candidate.frames.some(frame=>isPitch(frame?.midi)&&Number.isFinite(frame.time)));
    const notes = Array.isArray(song.notes) ? song.notes : [];
    this.hasRange = !!contour || notes.some(note=>isPitch(note?.midi));
    this._range = this.hasRange ? songPitchRange({pitchContour:contour,notes},
      {minSpan:this.minSpan,padding:this.padding}) : neutralRange(this.minSpan);
    return this.range;
  }

  freeze(song) {
    if (song === this._song) {
      this.prepare(song);
      this._frozen = true;
    }
    return this.range;
  }
}

/** Display offset only. Never fold individual mic readings onto their nearest target. */
export class GuideOctave {
  constructor(mode) {
    this.setMode(mode);
    this.reset();
  }

  setMode(mode) {
    this.mode = ['original','lower','higher'].includes(mode) ? mode : 'auto';
  }

  get shift() {
    if (this.mode === 'auto') return this.detected ?? 0;
    return this.mode === 'lower' ? -12 : this.mode === 'higher' ? 12 : 0;
  }

  reset() {
    this.detected = null;
    this.clearEvidence();
  }

  // Keep the resolved octave across pauses, seeks and phrase retries.
  clearEvidence() {
    this.votes = [];
  }

  observe(time,midi,reference) {
    if (!Number.isFinite(time) || !isPitch(midi) || !isPitch(reference)) return;
    const difference = midi-reference;
    const shift = difference < -6 ? -12 : difference > 6 ? 12 : 0;
    if (Math.abs(difference-shift) > 3) return;

    // Use capture time, so a slow frame, a gap or a held display dot cannot vote
    // for missing audio. Keep tracking while pinned for a quick return to Auto.
    const previous = this.votes.at(-1);
    if (previous && time <= previous.time) return;
    if (previous && time-previous.time > .75) this.clearEvidence();
    const seconds = this.votes.length ? Math.min(.03,time-previous.time) : 0;
    this.votes.push({time,shift,seconds});
    while (this.votes[0].time < time-2) this.votes.shift();
    if (this.detected === shift) return;

    let total = 0, support = 0;
    for (const vote of this.votes) {
      total += vote.seconds;
      if (vote.shift === shift) support += vote.seconds;
    }
    // Acquire quickly, then require a sustained change to move the scale again.
    const required = this.detected === null ? .5 : 1.25;
    if (support+EPSILON >= required && support >= .7*total) this.detected = shift;
  }
}

/** Follow recent voice samples without letting one octave glitch resize the chart. */
export class PitchViewport {
  constructor({minSpan = 12,padding = 2,historySeconds = 10,confirmationSeconds = .1,
    expansionTau = .18,contractionTau = 2.2,hysteresis = .35} = {}) {
    this.minSpan = Math.max(1,Number.isFinite(minSpan) ? minSpan : 12);
    this.padding = Math.max(0,Number.isFinite(padding) ? padding : 2);
    this.historySeconds = Math.max(1,Number.isFinite(historySeconds) ? historySeconds : 10);
    this.confirmationSeconds = Math.max(.02,Number.isFinite(confirmationSeconds) ? confirmationSeconds : .1);
    this.expansionTau = Math.max(.01,Number.isFinite(expansionTau) ? expansionTau : .18);
    this.contractionTau = Math.max(this.expansionTau,Number.isFinite(contractionTau) ? contractionTau : 2.2);
    this.hysteresis = Math.max(0,Number.isFinite(hysteresis) ? hysteresis : .35);
    this.reset();
  }

  reset(range = null, nowSeconds = null) {
    const valid = Number.isFinite(range?.min) && Number.isFinite(range?.max) && range.max > range.min;
    const initial = valid ? copyRange(range) : neutralRange(this.minSpan);
    if (initial.max-initial.min < this.minSpan) {
      const center = (initial.min+initial.max)/2;
      initial.min = center-this.minSpan/2;
      initial.max = center+this.minSpan/2;
    }
    this.range = copyRange(initial);
    this.target = copyRange(initial);
    this.history = [];
    this.pending = [];
    this.lastCapture = -Infinity;
    this.lastVoiceNow = null;
    this.lastNow = Number.isFinite(nowSeconds) ? nowSeconds : null;
    this.hasVoice = false;
    this.initialFitUntil = -Infinity;
    return copyRange(this.range);
  }

  _animate(now) {
    if (this.lastNow === null || now < this.lastNow) { this.lastNow = now; return; }
    const advance = (duration,initialFit) => {
      if (duration <= 0) return;
      for (const bound of ['min','max']) {
        const expanding = bound === 'min' ? this.target.min < this.range.min : this.target.max > this.range.max;
        const tau = initialFit ? .12 : expanding ? this.expansionTau : this.contractionTau;
        this.range[bound] += (this.target[bound]-this.range[bound]) * -Math.expm1(-duration/tau);
      }
    };
    // Split at the initial-fit boundary so extra display frames do not change the result.
    let cursor = this.lastNow;
    if (cursor < this.initialFitUntil) {
      const end = Math.min(now,this.initialFitUntil);
      advance(end-cursor,true);
      cursor = end;
    }
    advance(now-cursor,false);
    this.lastNow = now;
  }

  _accept(samples, now) {
    this.history.push(...samples);
    const desired = fitRange(this.history.map(sample=>sample.midi),this.minSpan,this.padding);
    this._setTarget(desired,now);
  }

  _setTarget(desired,now) {
    if (!this.hasVoice) {
      this.hasVoice = true;
      this.initialFitUntil = now+.9;
      this.target = desired;
    } else if (Math.abs(desired.min-this.target.min) >= this.hysteresis || Math.abs(desired.max-this.target.max) >= this.hysteresis) {
      this.target = desired;
    }
  }

  /** Keep an already accepted display pitch visible without accepting new evidence. */
  ensureVisible(midi,padding = .75) {
    if (!this.hasVoice || !isPitch(midi)) return copyRange(this.range);
    const margin = Number.isFinite(padding) && padding >= 0 ? padding : .75;
    const low = midi-margin, high = midi+margin;
    this.range.min = Math.min(this.range.min,low);
    this.range.max = Math.max(this.range.max,high);
    this.target.min = Math.min(this.target.min,low);
    this.target.max = Math.max(this.target.max,high);
    return copyRange(this.range);
  }

  /** Follow a known guide range without treating it as uncertain microphone evidence. */
  followRange(nowSeconds,range) {
    if (!Number.isFinite(nowSeconds)) return copyRange(this.range);
    this._animate(nowSeconds);
    if (Number.isFinite(range?.min) && Number.isFinite(range?.max) && range.max >= range.min) {
      const center = (range.min+range.max)/2;
      const span = Math.max(this.minSpan,range.max-range.min);
      this._setTarget({min:center-span/2,max:center+span/2},nowSeconds);
    }
    return copyRange(this.range);
  }

  update(nowSeconds, midi = null, captureTime = nowSeconds) {
    if (!Number.isFinite(nowSeconds)) return copyRange(this.range);
    this._animate(nowSeconds);
    if (!isPitch(midi)) {
      // Brief detector dropouts do not erase an otherwise consistent initial voice.
      // Both values here use the display clock, never the audio capture clock.
      if (this.lastVoiceNow === null || nowSeconds-this.lastVoiceNow > MAX_EVIDENCE_GAP+EPSILON) this.pending = [];
      return copyRange(this.range);
    }
    if (!Number.isFinite(captureTime) || captureTime <= this.lastCapture+EPSILON) return copyRange(this.range);
    const gap = captureTime-this.lastCapture;
    this.lastCapture = captureTime;
    this.lastVoiceNow = nowSeconds;
    this.history = this.history.filter(sample=>sample.time >= captureTime-this.historySeconds-EPSILON);
    if (gap > MAX_EVIDENCE_GAP+EPSILON) this.pending = [];
    let low = Infinity, high = -Infinity;
    for (const sample of this.history) { low = Math.min(low,sample.midi); high = Math.max(high,sample.midi); }
    const sample = {time:captureTime,midi};
    if (this.history.length && midi >= low-3 && midi <= high+3) {
      this.pending = [];
      this._accept([sample],nowSeconds);
    } else {
      const previous = this.pending.at(-1);
      if (!previous || Math.abs(midi-previous.midi) > 3 || captureTime-previous.time > MAX_EVIDENCE_GAP+EPSILON) this.pending = [];
      this.pending.push(sample);
      if (this.pending.length >= 3 && captureTime-this.pending[0].time >= this.confirmationSeconds-EPSILON) {
        this._accept(this.pending,nowSeconds);
        this.pending = [];
      }
    }
    return copyRange(this.range);
  }
}
