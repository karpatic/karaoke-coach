/**
 * Read-only companion to TakeScore. Use the same measured target clock,
 * matched time and sung time as the score, over four seconds and the take.
 * No extra points, microphone samples or feedback enter the scorer.
 */
export class PitchRewards {
  constructor() { this.reset(); }

  reset() {
    this.lastTime = this.lastHit = this.lastAward = this.lastMove = -Infinity;
    this.recent = [];
    this.notes = [];
    this.breakRun();
  }

  breakRun() {
    this.notes.length = 0;
    this.held = this.level = 0;
    this.next = .65;
    this.wasMatching = false;
  }

  update(time,target,midi,matching,take) {
    if (!take || !Number.isFinite(time) || time <= this.lastTime) return null;
    const dt = time-this.lastTime;
    this.lastTime = time;
    if (dt > .16) this.resetHistory();
    if (time-this.lastHit > .16 && this.notes.length) this.breakRun();

    // Ignore rests in both ratios. Missing captures count as lost coverage
    // when the next real observation advances measuredThrough.
    const {measuredThrough:eligible,sung,matched} = take;
    const recent = this.recent;
    recent.push({time,eligible,sung,matched});
    while (recent[0].time < time-4) recent.shift();
    if (!Number.isFinite(target)) {
      this.breakRun();
      return null;
    }
    if (!matching || !Number.isFinite(midi)) {
      this.wasMatching = false;
      this.level = 0;
      return null;
    }

    if (this.wasMatching) this.held += Math.min(.035,dt);
    this.wasMatching = true;
    this.lastHit = time;
    this.notes.push({time,target,midi});
    while (this.notes[0].time < time-.72) this.notes.shift();
    const duration = eligible-recent[0].eligible;
    const voiced = sung-recent[0].sung;
    const credit = matched-recent[0].matched;
    this.level = 0;
    if (duration < .25 || voiced < .22 || credit < .18) return null;
    const recentCoverage = voiced/duration, recentAccuracy = credit/voiced;
    if (recentCoverage < .45 || recentAccuracy < .55) return null;
    // Let a singer recover locally. Reserve the strongest effects for takes
    // with sustained coverage and accuracy as well as a good current phrase.
    const coverage = (recentCoverage + sung/eligible)/2;
    const accuracy = (recentAccuracy + matched/sung)/2;
    this.level = accuracy >= .90 && coverage >= .85 ? 3 :
      accuracy >= .75 && coverage >= .65 ? 2 : 1;

    // Give a good landing priority over a sustain at the same instant.
    const move = time-this.lastMove > 1.45 && time-this.lastAward > .4 ?
      landedInterval(this.notes) : 0;
    if (move) {
      this.lastMove = time;
    } else if (this.held < this.next || time-this.lastAward < 1.65) {
      return null;
    }

    const kind = move ? (move > 0 ? 'rise' : 'drop') : this.next < 1 ? 'steady' : 'run';
    const seconds = Math.floor(this.held);
    this.next = this.held < 2 ? 2.5 : 5*(1+Math.floor(this.held/5));
    this.lastAward = time;
    // Larger, well-sung jumps can promote the flourish one level.
    const level = Math.min(3,this.level+(Math.abs(move)>=6 ? 1 : 0));
    return {kind,level,midi:target,move,seconds};
  }

  resetHistory() {
    this.recent = [];
    this.breakRun();
  }
}

// Require two stable patches of matched singing. The real voice must move in
// the same direction and by the same interval, even in octave-friendly mode.
function landedInterval(notes) {
  const end = notes.at(-1);
  let landing = end.time;
  for (let i=notes.length-2;i>=0;i--) {
    const p = notes[i];
    if (landing-p.time>.05 || Math.abs(p.target-end.target)>1 || Math.abs(p.midi-end.midi)>1.2) break;
    landing = p.time;
    if (end.time-landing>=.11) break;
  }
  if (end.time-landing<.11) return 0;
  let anchor, previous;
  for (const p of notes) {
    if (p.time > landing-.06) break;
    if (!anchor || p.time-previous>.05 || Math.abs(anchor.target-p.target)>1 || Math.abs(anchor.midi-p.midi)>1.2) anchor=p;
    previous=p.time;
    if (p.time-anchor.time<.08) continue;
    const jump=end.target-p.target;
    if (Math.abs(jump)>=3.6 && Math.abs(end.midi-p.midi-jump)<1.6) return Math.round(jump);
  }
  return 0;
}

// All motion uses elapsed time, never frame count. Particles live for one
// flourish and are reconstructed from its age, so there is no timer or queue.
const colors = ['','#d4f88b','#80f4d3','#ffda82'];
const turn = 2*Math.PI;
function sparkle(ctx,x,y,r) {
  ctx.beginPath();
  for (let j=0;j<8;j++) {
    const size = j%2 ? r*.3 : r;
    const a = j*turn/8;
    ctx.lineTo(x+Math.cos(a)*size,y+Math.sin(a)*size);
  }
  ctx.closePath();
  ctx.fill();
}

export function drawNoteEffects(ctx,x,y,now,height,level,award) {
  if (!level && !award) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(42,21,2*x,height-28);
  ctx.clip();
  ctx.globalCompositeOperation='lighter';
  const color=colors[award?.level ?? level];
  ctx.strokeStyle=color;
  ctx.lineWidth=1.4;
  if (level) {
    // A quiet breathing halo and a short tail while holding the pitch.
    const phase=(now%1100)/1100;
    ctx.globalAlpha=.44*(1-phase);
    ctx.beginPath();ctx.arc(x,y,8+phase*(6+3*level),0,turn);ctx.stroke();
    ctx.fillStyle=color;
    for (let i=0;i<level*2;i++) {
      const t=(phase+i/(level*2))%1;
      ctx.globalAlpha=.65*(1-t);
      sparkle(ctx,x-5-t*48,y+Math.sin(turn*t+i*4)*t*14,1.2+level*.45);
    }
  }
  if (award) {
    const age = Math.max(0,(now-award.start)/1000);
    const direction = Math.sign(award.move);
    const strength = award.level;
    const scale = Math.min(1,height/210,x/170);
    for (let i=0;i<2;i++) {
      const u=(age-i*.15)/.7;
      if (u<=0 || u>=1) continue;
      ctx.globalAlpha=.65*(1-u)**2;
      ctx.beginPath();ctx.arc(x,y,9+scale*(22+strength*9)*(1-(1-u)**2),0,turn);ctx.stroke();
    }
    const count=8+strength*5;
    for (let i=0;i<count;i++) {
      const t=(age-(i%4)*.038)/(.74+(i%5)*.082);
      if (t<=0 || t>=1) continue;
      const a=i*2.4;
      const distance=scale*(32+strength*12+(i%6)*10)*(1-(1-t)**3);
      const dx=Math.cos(a)*distance-18*t;
      const dy=(Math.sin(a)*.61-direction*.44)*distance+12*t*t;
      ctx.globalAlpha=.93*(1-t*t);
      ctx.fillStyle=i%3===0 ? '#fff8ea' : i%3===1 ? color : '#be9dfa';
      sparkle(ctx,x+dx,y+dy,(2+i%4)*scale*(1-t*.64));
    }
  }
  ctx.restore();
}
