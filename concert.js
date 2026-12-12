import {NovaScene} from './supernova.js';
import {OrbitShow} from './orbit.js';
import {PlanetShow,drawPlanets,drawSpiral,warmPlanets,reveal} from './galaxy.js';
import {drawAurora} from './solar.js';
import {drawPod} from './cetaceans.js';

// Cumulative scored seconds are the only input to the audience. A rendered
// frame, a held mic dot or a fast sequence of note events cannot add energy.
const clamp = (value, hi=1) => Math.max(0,Math.min(value,hi));

export const STAGE_TIERS = [
  {name:'In rhythm',accuracy:.30,coverage:.25,seconds:.25},
  {name:'Locked in',accuracy:.50,coverage:.45,seconds:2},
  {name:'On fire',accuracy:.80,coverage:.60,seconds:5},
];

export class StageEnergy {
  // This reward uses the same rounded percentage the singer sees.
  get matchedPercent() { return Math.round(100*this.matchedFraction); }
  get fullGalaxy() { return this.matchedPercent>=reveal.Neptune; }

  constructor() { this.reset(); }
  reset() {
    this.cheered = -Infinity;
    this.lastTier = 0;
    this.power = this.level = 0;
    this.accuracy = this.coverage = null;
    this.matchedFraction = 0;
    this.last = null;
    this.history = [];
  }

  update(time,take,matching,rest=false) {
    // observed counts actual mic intervals over targets. Unlike the playback
    // clock it skips both instrumental rests and undelivered captures.
    const {observed:total=take.measuredThrough,sung,matched} = take;
    const prev = this.last;
    if (!Number.isFinite(time) || prev && time<=prev.time ||
        !Number.isFinite(total) || !Number.isFinite(sung) || !Number.isFinite(matched)) return 0;
    const sample = {time,total,sung,matched};
    if (prev && total<prev.total) this.reset();
    this.last=sample;
    if (!this.history.length) {
      this.history.push(sample);
      return 0;
    }
    const observed = total-prev.total;
    if (observed<=0) return 0;
    const gained = clamp(matched-prev.matched,observed);
    this.power = clamp(this.power + gained - (observed-gained)*.25,8.5);

    // Keep at most one snapshot per 10 ms of measured melody. Interpolate
    // the oldest interval if the seven-second boundary falls inside it.
    const history=this.history, cutoff=total-7;
    if (total-history.at(-1).total>=.01) history.push(sample);
    while (history.length>1 && history[1].total<=cutoff) history.shift();
    const [first,next]=history;
    const fraction = cutoff>first.total ? (cutoff-first.total)/(next.total-first.total) : 0;
    const seconds = Math.min(7,total-first.total);
    const covered = sung-first.sung-(fraction ? fraction*(next.sung-first.sung) : 0);
    const hits = matched-first.matched-(fraction ? fraction*(next.matched-first.matched) : 0);
    this.matchedFraction=clamp(hits/seconds);
    // Use the scoreboard's whole percentages on the recent window.
    const accuracy = this.accuracy = covered>1e-8 ? Math.round(100*clamp(hits/covered))/100 : null;
    const coverage = this.coverage = Math.round(100*clamp(covered/seconds))/100;
    const was = this.level;
    const [rhythm,locked,fire]=STAGE_TIERS;
    let level = 0;
    // The first milestone counts real hits in this window, even when
    // intermittent misses have held the accumulated power near zero.
    if (hits+1e-8 >= rhythm.seconds &&
        coverage >= (was>=1 ? .20 : rhythm.coverage) && accuracy >= (was>=1 ? .25 : rhythm.accuracy)) level=1;
    if (this.power+1e-8 >= (was>=2 ? 1.5 : locked.seconds) &&
        coverage >= (was>=2 ? .39 : locked.coverage) && accuracy >= (was>=2 ? .44 : locked.accuracy)) level=2;
    if (this.power+1e-8 >= (was===3 ? 4.25 : fire.seconds) &&
        coverage >= (was===3 ? .54 : fire.coverage) && accuracy >= (was===3 ? .74 : fire.accuracy)) level=3;
    // Scoring can commit the end of a good note one smoothing window
    // after the live dot moves. Let those actual hits earn the first stars.
    // Crowd levels still require a simultaneous live match.
    const possible = gained>0 && !rest ? (matching ? 3 : 1) : 0;
    this.level = Math.min(Math.max(was,possible),level);
    if (rest || !matching || !gained || this.level<2) return 0;
    const since = time-this.cheered;
    if ((this.level>was && since>=(this.level>this.lastTier ? 2.7 : 12)) ||
        (this.level===3 && since>=18)) {
      this.cheered=time;
      this.lastTier=this.level;
      return this.level;
    }
    return 0;
  }
}

const tau=2*Math.PI;
const palette=['#89edff','#93abff','#e6a1ff','#ff7fb4','#ffd787','#ddff92','#73ffd9'];
function randomSource(seed) {
  return () => ((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
}
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);

// Share these small, procedural textures between the stage and poster samples.
// The live loop moves the distant cloud and nearer spiral at different rates.
let textures;
function nebula() {
  if (textures) return textures;
  const surface=document.createElement('canvas');
  const w=surface.width=480,h=surface.height=160;
  const pen=surface.getContext('2d'), image=pen.createImageData(w,h);
  const rand=randomSource(25721);
  const grid=Float32Array.from({length:65536},rand);
  const at=(x,y)=>grid[(x&255)+((y&255)<<8)];
  function noise(x,y) {
    const i=Math.floor(x), j=Math.floor(y), a=smooth(x-i), b=smooth(y-j);
    return mix(mix(at(i,j),at(i+1,j),a),mix(at(i,j+1),at(i+1,j+1),a),b);
  }
  const weights=Array.from({length:6},(_,i)=>2**(-.64*i));
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const u=x/w, v=y/h;
    const warp=noise(u*5,v*2)*.24;
    const ridge=v-.52-.34*Math.sin(6*u+1.48)-warp+.12;
    let dust=0;
    for (let i=0;i<weights.length;i++) dust+=(noise(u*9*(1<<i)+warp*3,ridge*4*(1<<i))-.5)*weights[i];
    const glow=Math.exp(-ridge*ridge*10);
    const plume=clamp((dust+.48)*glow);
    const core=clamp((dust+.24)*Math.exp(-ridge*ridge*80));
    const warm=.5+.5*Math.sin(11*u-3*v);
    const index=4*(x+y*w);
    image.data[index]=9+plume*(43+warm*85)+core*88;
    image.data[index+1]=8+glow*11+plume*(31+(1-warm)*26)+core*78;
    image.data[index+2]=29+glow*22+plume*127+core*61;
    image.data[index+3]=255;
  }
  pen.putImageData(image,0,0);
  const spiral=document.createElement('canvas');
  const size=spiral.width=spiral.height=192;
  const brush=spiral.getContext('2d'), pixels=brush.createImageData(size,size);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const u=2*x/size-1, v=2*y/size-1, r=Math.hypot(u,v);
    if (r>=1) continue;
    const dust=noise(u*6,v*6)+.55*noise(u*16,v*16)+.35*noise(u*45,v*45);
    const angle=Math.atan2(v,u)+r*5.9+dust*.65;
    const arms=(.5+.5*Math.cos(2*angle))**2, warm=.5+.5*Math.cos(angle);
    const at=4*(x+y*size);
    pixels.data[at]=48+187*warm;
    pixels.data[at+1]=185-92*warm;
    pixels.data[at+2]=255;
    pixels.data[at+3]=255*(1-smooth(r))*(dust-.4)*(.34+1.55*arms);
  }
  brush.putImageData(pixels,0,0);
  return textures={sky:surface,spiral};
}

function glint(ctx,x,y,r) {
  ctx.beginPath();
  ctx.moveTo(x-r,y);
  ctx.quadraticCurveTo(x,y,x,y-r*1.36);
  ctx.quadraticCurveTo(x,y,x+r,y);
  ctx.quadraticCurveTo(x,y,x,y+r*1.36);
  ctx.quadraticCurveTo(x,y,x-r,y);
  ctx.fill();
}

export class ConcertStage {
  constructor(canvas) {
    this.canvas=canvas;
    this.special=new NovaScene();
    this.orbit=new OrbitShow();
    this.planets=new PlanetShow();
    warmPlanets();
    this.ctx=canvas.getContext('2d');
    const rand=randomSource(23809);
    this.stars=Array.from({length:600},()=>({
      x:rand(),y:rand(),depth:rand(),phase:rand()*tau,color:palette[Math.floor(rand()*7)]
    }));
    this.reset();
  }
  reset() {
    this.special.reset();
    this.orbit.reset();
    this.planets.reset();
    this.strength=0;
    this.nova=0;
    this.galaxy=0;
    this.matched=0;
    this.clock=this.travel=null;
    this.superActive=false;
    this.frame=-Infinity;
    this.previous=0;
    this.bursts=[];
    this.nextFire=0;
    this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height);
  }
  react(event) {
    this.planets.react(this.clock,event);
  }
  catchStar(event) {
    const visitor=this.orbit.catchStar(event);
    if (visitor==='whale') this.planets.lightSky(this.clock,true);
    this.react(event);
    if (event.active) this.special.catchStar(event.big,event.perfect);
  }

  resize(w,h,ratio) {
    const scale=Math.min(1.5,ratio);
    this.canvas.width=Math.round(w*scale);
    this.canvas.height=Math.round(h*scale);
    this.ctx.setTransform(scale,0,0,scale,0,0);
    this.frame=-Infinity;
  }

  draw(now,w,h,hit,voiceY,level,playing,reduced,superActive=false,progress=0,charge=0,matched=0,chain=0) {
    if (!(w>0 && h>0)) return;
    const moving=playing && !reduced;
    const fullGalaxy=matched>=reveal.Neptune;
    const same=this.previous===level && this.reduced===reduced && playing===this.playing &&
      this.superActive===superActive && (moving || this.matched===matched);
    if (same && this.frame>=0 && (!moving || now-this.frame<30)) return;
    // Integrate speed rather than multiplying page time by a changing tier.
    // Particles keep a separate real-time clock so their lifetimes stay natural.
    const dt=moving && this.playing && this.frame>=0 ? clamp((now-this.frame)/1000,.35) : 0;
    const power=this.strength=moving ? mix(this.strength,level,1-Math.exp(-dt*4.5)) : level;
    const nova=this.nova=moving && this.clock!==null ?
      mix(this.nova,Number(superActive),1-Math.exp(-dt*5)) : Number(superActive);
    this.clock=(this.clock ?? now/1000)+dt;
    this.travel=(this.travel ?? now/1000)+dt*(.7+.29*power+.05*power*power+.8*nova);
    this.frame=now;
    this.reduced=reduced;
    this.playing=playing;
    this.planets.update(this.clock,matched,playing,reduced,voiceY!==null,superActive && !this.superActive);
    this.superActive=superActive;
    this.matched=matched;
    // Smooth only the threshold crossing. No timer spends an earned sky.
    const galaxy=this.galaxy=!moving ? Number(fullGalaxy) :
      clamp(this.galaxy+(fullGalaxy ? 1 : -1)*dt*2.7);
    const t=reduced ? 0 : this.travel;
    const ctx=this.ctx;
    ctx.clearRect(0,0,w,h);
    ctx.save();
    const center=this.special.position(this.clock,superActive,reduced);
    this.clouds(t,w,h,power,nova,galaxy,center);
    if (galaxy) drawSpiral(ctx,w,h,reduced ? 0 : this.clock,galaxy,center);
    const curtain=this.planets.auroraFrame(this.clock,superActive);
    if (curtain) drawAurora(ctx,w,h,curtain.age,curtain.duration);
    const count=Math.min(this.stars.length,(104+power*153)*Math.min(1,w/970));
    for (let i=0;i<count;i++) {
      const star=this.stars[i];
      const x=(star.x*w+t*(2+star.depth**2*11))%w;
      const y=h*(star.y+.045*Math.sin(t*(.17+star.depth*.19)+star.phase));
      const light=.64+.36*Math.sin(t*(1+star.depth*1.5)+star.phase);
      const fade=clamp(count-i)*clamp(x/40)*clamp((w-x)/14);
      ctx.globalAlpha=fade*light*(.45+power*.18)*(.5+star.depth*.5);
      ctx.fillStyle=i%3 ? '#ffffff' : star.color;
      if (star.depth>.91) {
        const r=1.3+light**2*(1.3+power*1.28+nova);
        ctx.globalAlpha=fade*clamp(light*(.65+power*.2));
        glint(ctx,x,y,r);
        if (r>4) {
          ctx.fillStyle=star.color;
          ctx.globalAlpha*=.5;
          ctx.fillRect(x-r*1.8,y-.4,3.6*r,.8);
          ctx.fillRect(x-.4,y-2*r,.8,4*r);
        }
      } else {
        const r=.5+star.depth*1.5;
        ctx.fillRect(x,y,r,r);
      }
    }
    // Jets and shock fronts pass behind the planets. Visitors pass in front.
    this.special.draw(ctx,this.clock,w,h,hit,voiceY,superActive,progress,reduced,galaxy,center);
    drawPlanets(ctx,w,h,reduced ? 0 : this.clock,this.planets,matched,center);
    if (curtain?.pod) drawPod(ctx,w,h,curtain.age,curtain.duration);
    if (moving && power>.25) this.meteors(t,w,h,power);
    const clock=this.clock;
    if (hit!==null && moving && level>=2 && (level>this.previous || clock>=this.nextFire)) {
      // Keep earned fireworks through breaks, away from the words when idle.
      const y=voiceY ?? h*(Math.sin(clock*4)>0 ? .29 : .73);
      this.bursts.push({at:clock,x:hit,y,level,seed:Math.floor(clock*1000)});
      this.nextFire=clock+(level===3 ? .77 : 2.1);
    }
    if (!moving || !level) this.bursts.length=0;
    this.bursts=this.bursts.filter(b=>clock-b.at<1.28);
    for (const burst of this.bursts) this.fireworks(clock,burst,w,h);
    if (!reduced) this.orbit.draw(ctx,clock,w,h,superActive,charge,chain,curtain?.age);
    // Keep the center dark even as meteors and fireworks cross the lyric row.
    const lane=ctx.createLinearGradient(0,0,0,h);
    lane.addColorStop(.12,'#100c2200');lane.addColorStop(.4,'#100c2244');
    lane.addColorStop(.47,'#100c22b0');lane.addColorStop(.53,'#100c22b0');
    lane.addColorStop(.6,'#100c2244');lane.addColorStop(.88,'#100c2200');
    ctx.globalAlpha=1;ctx.fillStyle=lane;ctx.fillRect(0,0,w,h);
    if (hit!==null && power>.02) this.beam(t,hit,h,power);
    this.previous=level;
    ctx.restore();
  }

  clouds(t,w,h,power,nova,galaxy,center) {
    const ctx=this.ctx,{sky,spiral}=nebula();
    ctx.save();
    ctx.scale(w,h);
    ctx.translate(.5+.095*Math.sin(.23*t),.5+.08*Math.sin(.35*t));
    ctx.rotate(.13*Math.sin(.25*t));
    ctx.globalAlpha=Math.min(1,.43+power*.18+galaxy*.25);
    ctx.drawImage(sky,-.69,-.69,1.38,1.38);
    ctx.restore();

    const locked=Math.max(nova,galaxy);
    const x=w*mix(.71+.065*Math.cos(.24*t),center.x,locked);
    const y=h*mix(.265+.053*Math.sin(.34*t),center.y,locked);
    const radius=Math.min(h*.64,w*.32)*(1+nova*.24+galaxy*.54);
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(-.27+.12*Math.sin(t*.3));
    ctx.scale(1.6,.84);
    ctx.rotate(.23*t);
    ctx.globalAlpha=.19+.1*power+.14*nova+.25*galaxy;
    ctx.drawImage(spiral,-radius,-radius,2*radius,2*radius);
    ctx.restore();
    if (nova>.005) this.warp(t,w,h,x,y,nova);
  }

  warp(t,w,h,x,y,nova) {
    const ctx=this.ctx;
    const reach=Math.min(w,h*2.25);
    const count=Math.min(210,Math.ceil(w*.15)+32);
    // Reuse the star seeds as rays, accelerating outward from the spiral.
    ctx.save();
    ctx.translate(x,y);
    ctx.lineCap='round';
    for (let i=0;i<count;i++) {
      const star=this.stars[i];
      const phase=(star.x+t*(.21+.18*star.depth))%1;
      const angle=star.phase+t*.022;
      const distance=(.035+phase*phase)*reach;
      const dx=Math.cos(angle)*distance,dy=Math.sin(angle)*distance*.68;
      const tail=1-(.05+.33*star.depth)*phase;
      ctx.globalAlpha=nova*Math.sin(phase*Math.PI)*(.22+.56*star.depth);
      ctx.strokeStyle=star.color;ctx.lineWidth=.65+phase*star.depth*1.85;
      ctx.beginPath();ctx.moveTo(dx*tail,dy*tail);ctx.lineTo(dx,dy);ctx.stroke();
      if (star.depth>.8) {
        ctx.fillStyle='#fffbef';
        glint(ctx,dx,dy,1.3+phase*3);
      }
    }
    ctx.restore();
  }

  meteors(t,w,h,power) {
    const ctx=this.ctx;
    ctx.lineCap='round';
    for (let i=0;i<Math.ceil(power*2.25);i++) {
      const cycle=t/(1.62+.22*(i%3))+i*.473;
      const phase=cycle%1;
      const rand=randomSource(Math.floor(cycle)*9563+i*55011);
      const x=w*(.25+rand()*.95)-phase*Math.min(520,w*.6);
      const y=h*(rand()*.68-.15)+phase*h*.39;
      const length=Math.min(144,w*.19)*(.6+rand()*.75);
      const c=palette[(i+Math.floor(cycle))%palette.length];
      const tail=ctx.createLinearGradient(x,y,x+length,y-length*.32);
      tail.addColorStop(0,'#ffffff');tail.addColorStop(.18,c);tail.addColorStop(1,c+'00');
      ctx.globalAlpha=Math.sin(phase*Math.PI)*clamp(power*2.25-i)*(.32+power*.18);
      ctx.strokeStyle=tail;ctx.lineWidth=1+rand()*1.45;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+length,y-length*.32);ctx.stroke();
      ctx.fillStyle='#ffffff';glint(ctx,x,y,3+rand()*2);
    }
  }

  beam(t,x,h,power) {
    const ctx=this.ctx;
    const width=12+power*13;
    const aura=ctx.createLinearGradient(x-width,0,x+width,0);
    const fire=smooth(clamp(power-2));
    const color='hsl('+(85+87*smooth(clamp(power-1))+102*fire)+' 100% 72%)';
    aura.addColorStop(0,'transparent');aura.addColorStop(.5,color);aura.addColorStop(1,'transparent');
    ctx.globalAlpha=.4*clamp(power/2.5);
    ctx.fillStyle=aura;ctx.fillRect(x-width,24,width*2,h-33);
    ctx.globalAlpha=clamp(power);ctx.fillStyle=color;
    ctx.shadowColor=color;ctx.shadowBlur=11;
    ctx.fillRect(x-power*.9,24,power*1.8,h-34);
    ctx.shadowBlur=0;
    if (fire>0) {
      const line=ctx.createLinearGradient(0,24,0,h);
      for (let i=0;i<=10;i++) line.addColorStop(i/10,'hsl('+((i*38+t*95)%360)+' 100% 70%)');
      ctx.globalAlpha=fire;ctx.fillStyle=line;
      ctx.fillRect(x-power*.9,24,power*1.8,h-34);
    }
    if (!t) return;
    for (let i=0;i<Math.floor(10*power);i++) {
      const age=(t*(.8+i%5*.12)+i*.617)%1;
      ctx.globalAlpha=(1-age)*clamp(power);
      ctx.fillStyle=power>2.5 ? palette[i%palette.length] : color;
      glint(ctx,x+Math.sin(i*34.1)*age*power*16,28+(i*.379%1)*(h-40)-age*24,1.5+(i%4)*.68);
    }
  }

  fireworks(t,burst,w,h) {
    const ctx=this.ctx;
    const rand=randomSource(burst.seed), full=burst.level===3;
    const scale=Math.min(1,h/260,w/600);
    ctx.lineCap='round';
    for (let i=0;i<(full ? 66 : 32);i++) {
      const age=t-burst.at-rand()*.09;
      const duration=.58+rand()*.59;
      const a=rand()*tau;
      const speed=(full ? 113+rand()*219 : 65+rand()*140)*scale;
      const tint=full ? palette[Math.floor(rand()*palette.length)] : i%2 ? '#8effec' : '#ffeda2';
      if (age<=0 || age>duration) continue;
      const dx=Math.cos(a)*speed,dy=Math.sin(a)*speed*.85-32;
      const project=s=>[burst.x+dx*(1-Math.exp(-2*s))*.72,
        burst.y+dy*(1-Math.exp(-2*s))*.72+105*s*s*scale];
      const [x,y]=project(age);
      ctx.globalAlpha=.94*(1-(age/duration)**2);
      ctx.fillStyle=ctx.strokeStyle=tint;
      ctx.lineWidth=i%3===0 ? 1.9 : 1.2;
      ctx.beginPath();ctx.moveTo(...project(Math.max(0,age-.055)));ctx.lineTo(x,y);ctx.stroke();
      if (i%3===0) glint(ctx,x,y,3*(1-age/duration));
    }
  }
}
