export const TOLERANCE = {easy: 1, normal: 0.65, hard: 0.35};

export function alignPitch(midi, target, octaveFriendly) {
  if (!Number.isFinite(midi)) return null;
  return octaveFriendly ? midi + 12 * Math.round((target - midi) / 12) : midi;
}

const HALF_HOP = .010;
const EPSILON = 1e-7;
const smoothingRadius = windowMs => windowMs <= 20 ? 0 : windowMs/2000;

// Three hops cover a normal worklet tail and minor clock jitter. Also guard
// against a sustained outage disappearing into a long song's percentage.
const gapBudget = eligible => Math.max(.060,.01*eligible);
const MAX_GAP = .100;

function direction({low,high,sung}) {
  if (low > .6*sung+EPSILON) return 'low';
  if (high > .6*sung+EPSILON) return 'high';
  return null;
}

// Each detection represents one 20 ms capture interval. Keep only the short
// lookahead needed to apply the same centered smoothing as the guide. A missing
// capture, an explicit silence or a large pitch jump ends the current run.
export class TakeScore {
  constructor({notes,reference,phrases=[],lyricDelay=0,start=0,end,duration=end,tolerance=TOLERANCE.normal,
               octave=false,windowMs=60,partial=false,onMatch=null}) {
    this.onMatch=onMatch;
    this.start = start;
    this.end = end;
    this.partial = partial || start > 0 || end < duration;
    this.mixedDifficulty = false;
    this.tolerance = tolerance;
    this.octave = octave;
    this.radius = smoothingRadius(windowMs);
    this.held = notes.map(() => 0);
    this.targets = [];
    this.regions = [];
    this.regionIndex = 0;
    this.lastTime = -Infinity;
    this.through = start;
    this.measuredThrough = this.longestGap = 0;
    this.run = [];
    this.interval = null;
    this.pending = 0;
    this.index = 0;
    this.total = this.observed = this.sung = this.matched = 0;
    this.low = this.high = 0;
    this.errors = new Map();
    this.lyricDelay=lyricDelay;
    // Keep aggregate durations only. Ignore uncertain line edges when offering
    // a retry, without changing the scored portion of the performance.
    this.lines=phrases.map((phrase,index)=>({
      index, start:phrase.start+lyricDelay+.15, end:phrase.end+lyricDelay-.15,
      eligible:0, observed:0, sung:0, matched:0, low:0, high:0, outliers:0,
    }));
    let lineIndex=0;
    // Use continuous pitch slices, excluding rests from every denominator.
    // Quantized note groups are retained only to color the fallback chart.
    let previousEnd = start;
    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const left = Math.max(previousEnd, note.start);
      const right = Math.min(end, note.start + note.duration);
      if (right <= left) continue;
      // A sustained fallback note can cross several lyric lines too.
      const count = reference || this.lines.length ? Math.ceil((right-left)/.010) : 1;
      const step = (right-left)/count;
      for (let j = 0; j < count; j++) {
        const center=left+(j+.5)*step;
        const midi = reference ? reference(center) : note.midi;
        if (!Number.isFinite(midi)) continue;
        while (this.lines[lineIndex]?.end<=center) lineIndex++;
        const line=this.lines[lineIndex]?.start<=center ? this.lines[lineIndex] : null;
        if (line) line.eligible+=step;
        const target={left:left+j*step,right:left+(j+1)*step,midi,i,before:this.total,line};
        const region=this.regions.at(-1);
        if (region && target.left<=region.right+EPSILON) region.right=target.right;
        else this.regions.push({left:target.left,right:target.right});
        this.targets.push(target);
        this.total += step;
      }
      previousEnd = right;
    }
  }

  changeDifficulty({tolerance=this.tolerance,windowMs,reference}) {
    const radius = windowMs === undefined ? this.radius : smoothingRadius(windowMs);
    if (tolerance === this.tolerance && radius === this.radius) return;

    // Finish pending mic intervals against the old curve and tolerance. An
    // instrumental intro may have many captures but no observed target time.
    this.flush();
    if (this.observed > EPSILON) this.mixedDifficulty = true;
    this.tolerance = tolerance;
    this.radius = radius;
    if (!reference) return;

    // Keep every scored interval, rest and denominator intact. A capture may
    // have ended inside a target, so sample the center of what remains.
    for (let i = this.index; i < this.targets.length; i++) {
      const target = this.targets[i];
      if (target.right <= this.through+EPSILON) continue;
      const center = (Math.max(target.left,this.through)+target.right)/2;
      const midi = reference(center);
      if (Number.isFinite(midi)) target.midi = midi;
    }
  }

  capture({songTime,midi}) {
    if ((!Number.isFinite(midi) && midi !== null) || !Number.isFinite(songTime) || songTime <= this.lastTime + EPSILON ||
        songTime < this.start-HALF_HOP || songTime >= this.end+HALF_HOP) return;
    this.lastTime = songTime;
    // Guide rests also interrupt mic smoothing, even if the mic detects
    // continuous sound there. Only the overlap with actual targets counts.
    while (this.regions[this.regionIndex]?.right <= songTime) {
      this._endRun();
      this.regionIndex++;
    }
    const region=this.regions[this.regionIndex];
    if (midi === null || !region || songTime < region.left) {
      this._endRun();
      this._sample(songTime,midi);
      return;
    }
    const previous = this.run.at(-1);
    if (previous && (songTime-previous.songTime > .030+EPSILON || Math.abs(midi-previous.midi)>3)) this._endRun();
    this.run.push({songTime,midi});
    while (this.pending < this.run.length &&
           songTime-this.run[this.pending].songTime >= this.radius-EPSILON) this._commit();
    while (this.pending && songTime-this.run[0].songTime >= 2*this.radius-EPSILON) {
      this.run.shift();
      this.pending--;
    }
  }

  _commit() {
    const center = this.run[this.pending++].songTime;
    let sum = 0, n = 0;
    for (const frame of this.run) {
      if (Math.abs(frame.songTime-center) <= this.radius+EPSILON) {
        sum += frame.midi;
        n++;
      }
    }
    this._sample(center,sum/n);
  }

  _endRun() {
    while (this.pending < this.run.length) this._commit();
    this.run.length = this.pending = 0;
  }

  // Analyser reads land on audio block boundaries. Split adjacent hops at
  // their midpoint so a 19/21 ms cadence doesn't invent missing mic time.
  // A dropped hop still leaves a gap, even if both surrounding pitches match.
  _sample(center,midi) {
    const previous = this.interval;
    let left = center-HALF_HOP;
    if (previous) {
      const adjacent = Math.abs(center-previous.center-2*HALF_HOP) <= .005+EPSILON;
      if (adjacent) left = (previous.center+center)/2;
      this._integrate(previous,adjacent ? left : previous.center+HALF_HOP);
    }
    this.interval = {left,center,midi};
  }

  // Pause, disconnect and end drain measured frames, never extrapolate.
  flush() {
    this._endRun();
    if (this.interval) this._integrate(this.interval,this.interval.center+HALF_HOP);
    this.interval = null;
  }

  _integrate({left,midi},right) {
    left = Math.max(this.through,left);
    right = Math.min(this.end,right);
    if (left >= right) return;
    this.through = right;
    while (this.index < this.targets.length && this.targets[this.index].right <= left) this.index++;
    for (let j = this.index; j < this.targets.length; j++) {
      const target = this.targets[j];
      if (target.left >= right) break;
      const dt = Math.min(right,target.right)-Math.max(left,target.left);
      // Measure holes on the target clock. A long instrumental break has
      // zero length here and cannot make an otherwise full take partial.
      const position=target.before+Math.max(0,left-target.left);
      this.longestGap=Math.max(this.longestGap,position-this.measuredThrough);
      this.measuredThrough=position+dt;
      this.observed += dt;
      const line=target.line;
      if (line) line.observed+=dt;
      if (midi === null) continue;
      this.sung += dt;
      const delta = alignPitch(midi,target.midi,this.octave)-target.midi;
      const cents = Math.round(100*delta);
      if (line) line.sung+=dt;
      this.errors.set(cents,(this.errors.get(cents) || 0)+dt);
      if (Math.abs(delta) <= this.tolerance+EPSILON) {
        this.matched += dt;
        this.held[target.i] += dt;
        if (line) line.matched+=dt;
        // Bonus play consumes the same intervals, never a separate pitch test.
        if (this.onMatch) this.onMatch(Math.max(left,target.left),Math.min(right,target.right));
      } else if (Math.abs(delta) <= 1.5+EPSILON) {
        const side=delta < 0 ? 'low' : 'high';
        this[side]+=dt;
        if (line) line[side]+=dt;
      } else if (line && Math.abs(delta)>=6) {
        // Keep the miss in the actual score. A wrong octave or a different
        // voice is poor evidence for picking a particular lyric to rehearse.
        line.outliers+=dt;
      }
    }
  }

  retryLine() {
    let best=null;
    for (const line of this.lines) {
      // A singer who joined partway can still get help on a complete line.
      const reliable=line.sung-line.outliers;
      if (reliable < 1-EPSILON || line.observed < .95*line.eligible-EPSILON ||
          line.eligible-line.observed > Math.min(MAX_GAP,gapBudget(line.eligible))+EPSILON ||
          reliable < .65*line.eligible-EPSILON ||
          line.matched >= .85*reliable-EPSILON) continue;
      const missed=reliable-line.matched;
      if (best && best.missed>=missed) continue;
      best={index:line.index,missed,direction:direction(line),accuracy:Math.round(100*line.matched/line.sung)};
    }
    return best;
  }

  medianError() {
    if (this.sung < .5-EPSILON) return null;
    let cumulative = 0, low;
    for (const cents of [...this.errors.keys()].sort((a,b) => a-b)) {
      cumulative += this.errors.get(cents);
      if (cumulative >= this.sung/2-EPSILON) low ??= cents;
      if (cumulative > this.sung/2+EPSILON) return Math.round((low+cents)/2);
    }
    return low ?? null;
  }

  summary(at = this.end) {
    let lo = 0, hi = this.targets.length;
    while (lo < hi) {
      const mid = (lo+hi) >>> 1;
      if (this.targets[mid].right <= at) lo = mid+1;
      else hi = mid;
    }
    const current = this.targets[lo];
    const eligible = current ? current.before+Math.max(0,at-current.left) : this.total;
    const unknown = Math.max(0,eligible-this.observed);
    const longestGap = Math.max(this.longestGap,eligible-this.measuredThrough);
    const missing = unknown > gapBudget(eligible)+EPSILON || longestGap > MAX_GAP+EPSILON;
    const enough = this.sung >= .2-EPSILON;
    const percent = value => Math.min(100,Math.round(100*value));
    const medianCents=this.medianError();
    // A median between two opposing errors can be a pitch never sung.
    // Require consistent, correctable misses outside the selected tolerance.
    const coachingCents = !missing && this.sung>=1-EPSILON &&
      this.sung>=.65*eligible-EPSILON && direction(this) ? medianCents : null;
    return {
      total:this.total, eligible, sung:this.sung, matched:this.matched, unknown,
      observed:this.observed, missingInput:missing, coachingCents,
      silence:Math.max(0,this.observed-this.sung), medianCents,
      accuracy:enough ? percent(this.matched/this.sung) : null,
      coverage:enough && eligible > 0 ? percent(this.sung/eligible) : null,
      score:enough ? Math.min(10000,Math.round(10000*this.matched/this.total)) : null,
      mixedDifficulty:this.mixedDifficulty,
      partial:this.partial || this.mixedDifficulty || at < this.end-EPSILON || missing
    };
  }
}

export function takeKey(track,difficulty,octave,revision) {
  const analysis = track.analysis || {};
  return JSON.stringify([track.id,track.pitchContourUrl || '',analysis.playbackBacking?.guideSha256 || '',
    analysis.pitch || '',difficulty,octave,revision]);
}

export function newBest(result,previous=0,demo=false) {
  return !demo && !result.partial && result.score !== null && result.score > previous;
}
