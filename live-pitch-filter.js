/** Display-only pitch conditioning. Never use held/interpolated values for scoring. */
const EPSILON = 1e-9;
const alpha = (cutoff,seconds) => -Math.expm1(-2*Math.PI*cutoff*seconds);
const positive = (value,fallback) => Number.isFinite(value) && value > 0 ? value : fallback;

export class LivePitchFilter {
  constructor({minCutoff = 7,beta = .35,derivativeCutoff = 8,jumpSemitones = 3,
    jumpConfirmSeconds = .04,jumpSamples = 3,holdSeconds = .04,fadeSeconds = .02,
    maxGapSeconds = .15} = {}) {
    this.minCutoff = positive(minCutoff,7);
    this.beta = Number.isFinite(beta) && beta >= 0 ? beta : .35;
    this.derivativeCutoff = positive(derivativeCutoff,8);
    this.jumpSemitones = positive(jumpSemitones,3);
    this.jumpConfirmSeconds = positive(jumpConfirmSeconds,.04);
    this.jumpSamples = Math.max(2,Math.round(positive(jumpSamples,3)));
    this.holdSeconds = Number.isFinite(holdSeconds) && holdSeconds >= 0 ? holdSeconds : .04;
    this.fadeSeconds = positive(fadeSeconds,.02);
    this.maxGapSeconds = positive(maxGapSeconds,.15);
    this.reset();
  }

  reset() {
    this.lastSeenCapture = -Infinity;
    this._clearSignal();
  }

  _clearSignal() {
    this.value = null;
    this.raw = null;
    this.derivative = 0;
    this.acceptedCapture = null;
    this.acceptedNow = null;
    this.pending = [];
  }

  _seed(midi,captureTime,now) {
    this.value = this.raw = midi;
    this.derivative = 0;
    this.acceptedCapture = captureTime;
    this.acceptedNow = now;
    this.pending = [];
  }

  _result(now,held) {
    if (this.value === null || this.acceptedNow === null) return null;
    // Only wall time is compared here. Capture timestamps can use a different origin.
    const age = Math.max(0,now-this.acceptedNow);
    const opacity = age <= this.holdSeconds ? 1 : 1-(age-this.holdSeconds)/this.fadeSeconds;
    if (opacity <= EPSILON) return null;
    return {midi:this.value,opacity:Math.min(1,opacity),held,captureTime:this.acceptedCapture};
  }

  /** nowSeconds animates expiry; captureTime identifies actual advancing measurements. */
  update(nowSeconds,midi = null,captureTime = nowSeconds) {
    if (!Number.isFinite(nowSeconds)) return null;
    if (!Number.isFinite(midi)) {
      if (this.acceptedNow !== null && nowSeconds-this.acceptedNow > this.maxGapSeconds) this._clearSignal();
      return this._result(nowSeconds,true);
    }
    // UI frames must not repeatedly weight one detector frame or revive stale voice.
    if (!Number.isFinite(captureTime) || captureTime <= this.lastSeenCapture+EPSILON) return this._result(nowSeconds,true);
    const gap = captureTime-this.lastSeenCapture;
    this.lastSeenCapture = captureTime;
    if (this.value === null || gap > this.maxGapSeconds ||
        this.acceptedNow !== null && nowSeconds-this.acceptedNow > this.maxGapSeconds) {
      this._seed(midi,captureTime,nowSeconds);
      return this._result(nowSeconds,false);
    }
    if (Math.abs(midi-this.raw) > this.jumpSemitones) {
      const previous = this.pending.at(-1);
      if (!previous || captureTime-previous.time > this.maxGapSeconds || Math.abs(midi-previous.midi) > 1.5) this.pending = [];
      this.pending.push({time:captureTime,midi});
      if (this.pending.length >= this.jumpSamples && captureTime-this.pending[0].time >= this.jumpConfirmSeconds-EPSILON) {
        // A confirmed new note starts at its real pitch, without inventing an octave glide.
        this._seed(midi,captureTime,nowSeconds);
        return this._result(nowSeconds,false);
      }
      return this._result(nowSeconds,true);
    }
    this.pending = [];
    const dt = captureTime-this.acceptedCapture;
    if (dt > EPSILON) {
      const velocity = (midi-this.raw)/dt;
      this.derivative += alpha(this.derivativeCutoff,dt)*(velocity-this.derivative);
      const cutoff = this.minCutoff+this.beta*Math.abs(this.derivative);
      this.value += alpha(cutoff,dt)*(midi-this.value);
    }
    this.raw = midi;
    this.acceptedCapture = captureTime;
    this.acceptedNow = nowSeconds;
    return this._result(nowSeconds,false);
  }
}
