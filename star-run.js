// A trail lives on the recording clock. Its spacing follows the melody, so
// long gaps never get targets and a new line can finish the previous trail.
export const TRAIL_LENGTH=4;
export const CHARGE_MAX=9;
export const NOVA_SECONDS=8;
export const NOVA_BONUS=100;
const INTERVAL=.5, RADIUS=.14, HIT=.04, EPS=1e-7;

export function starTrail(notes,start,end) {
  const stars=[];
  let next=INTERVAL/2, previousEnd=start, melody=0;
  for (const note of notes) {
    const left=Math.max(previousEnd,note.start);
    const right=Math.min(end,note.start+note.duration);
    if (!(right>left)) continue;
    const length=right-left;
    while (next<melody+length-EPS) {
      const at=left+Math.max(0,next-melody);
      stars.push({at,big:stars.length%(TRAIL_LENGTH+1)===TRAIL_LENGTH});
      next+=INTERVAL;
    }
    melody+=length;
    previousEnd=right;
    if (right>=end) break;
  }
  return stars;
}

// A registered hit must come from committed, non-overlapping mic intervals.
// Never score a held dot, a queued animation or an extra render frame.
export class StarRun {
  constructor(stars,onCatch) {
    this.stars=stars;
    this.onCatch=onCatch;
    this.cursor=this.credit=this.chain=this.charge=this.bonus=0;
    this.small=this.big=this.perfect=this.activations=0;
    this.observed=this.until=0;
    this.through=this.lastHit=-Infinity;
  }

  get active() { return this.until-this.observed>EPS; }
  get remaining() { return this.active ? this.until-this.observed : 0; }

  match(left,right) {
    if (!(right>left) || right<=this.lastHit) return;
    left=Math.max(left,this.lastHit);
    this.lastHit=right;
    // The scorer may commit a good frame immediately before a mic gap and
    // the first frame after it together. Settle the earlier window before
    // assigning any of this later match to the next star.
    this.settle(left,true);
    const star=this.stars[this.cursor];
    if (!star) return;
    this.credit+=Math.max(0,Math.min(right,star.at+RADIUS)-Math.max(left,star.at-RADIUS));
  }

  advance(through,observed) {
    if (!Number.isFinite(through) || through<=this.through) return;
    this.through=through;
    this.observed=Math.max(this.observed,observed);
    this.settle(through,false);
  }

  settle(time,expiredOnly) {
    while (this.cursor<this.stars.length) {
      const star=this.stars[this.cursor];
      const expired=time>star.at+RADIUS+EPS;
      if (expiredOnly && !expired) break;
      if (time>=star.at-EPS && this.credit>=HIT-EPS) this.collect(star);
      else if (expired) {
        this.cursor++;
        this.chain=this.credit=0;
      } else break;
    }
  }

  collect(star) {
    // The launch diamond earns its normal points. Publish one catch with
    // the launch flag after applying the separate bonus and starting ×2.
    const active=this.active;
    const perfect=star.big && this.chain===TRAIL_LENGTH;
    const points=(star.big ? perfect ? 100 : 50 : 10)*(active ? 2 : 1);
    let launch=false;
    if (star.big) {
      this.big++;
      if (perfect) this.perfect++;
      this.chain=0;
    } else {
      this.chain++;
      this.small++;
      if (!active) {
        this.charge++;
        if (this.charge===CHARGE_MAX) {
          launch=true;
          this.charge=0;
          this.activations++;
          this.bonus+=NOVA_BONUS;
          this.until=this.observed+NOVA_SECONDS;
        }
      }
    }
    this.bonus+=points;
    this.cursor++;
    this.credit=0;
    this.onCatch?.({...star,points,perfect,chain:this.chain,active,launch});
  }
}
