import {artwork} from './visitors.js';
import {portal,flightEffects} from './flyby.js';
import {auroraPoint} from './solar.js';
import {dolphin} from './cetaceans.js';

// The stage clock stops on pause. No wall timers or scoring callbacks here.
const tau=2*Math.PI;
const colors=['#b7faff','#ffdb88','#ffd2fe','#cbd6ff'];
const lineup=Object.keys(artwork);

// The guide and its printed copy use still poses from the live artwork.
export function drawLineup(canvas) {
  const ctx=canvas.getContext('2d');
  const samples={...artwork,dolphin};
  const cell=canvas.width/Object.keys(samples).length;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  for (const [i,name] of Object.keys(samples).entries()) {
    ctx.save();
    ctx.translate((i+.5)*cell,canvas.height/2);
    const k=Math.min(cell/152,canvas.height/(name==='astronaut' ? 111 : name==='saucer' ? 72 : 96));
    ctx.scale(k,k);
    ctx.lineJoin=ctx.lineCap='round';
    samples[name](ctx,name==='astronaut' ? .6 : .9);
    ctx.restore();
  }
}

function twinkle(ctx,x,y,r) {
  ctx.beginPath();
  ctx.moveTo(x-r,y);
  ctx.quadraticCurveTo(x,y,x,y-r*1.45);
  ctx.quadraticCurveTo(x,y,x+r,y);
  ctx.quadraticCurveTo(x,y,x,y+r*1.45);
  ctx.quadraticCurveTo(x,y,x-r,y);
  ctx.fill();
}

function stardust(ctx,w,h,seed,phase,flash) {
  const count=w<600 ? 6 : 11;
  for (let i=0;i<count;i++) {
    const n=(seed+1)*101+43*i;
    const wave=phase*(2.6+n%5*.37)+n;
    const x=w*(.07+.89*((n*37)%211)/211)+4*Math.cos(wave*.38);
    const band=.12+.21*((n*61)%113)/113;
    const y=h*(i%2 ? band : 1-band)+4*Math.sin(wave*.43);
    const light=flash ? Math.max(0,Math.sin(Math.PI*Math.min(1,phase*1.25-i*.06)))**2 :
      (.52+.48*Math.sin(wave))**3;
    if (light<.035) continue;
    const r=flash ? 1+light*(3.5+i%3) : .5+light*1.9;
    ctx.fillStyle=colors[n%4];
    ctx.globalAlpha=light*(flash ? .9 : .65);
    twinkle(ctx,x,y,r);
    if (flash && light>.45) {
      ctx.globalAlpha=light*.2;
      ctx.fillRect(x-r*2.8,y-.48,r*5.6,.96);
      ctx.beginPath();ctx.arc(x,y,r*.75,0,tau);ctx.fill();
    }
  }
}

export class OrbitShow {
  constructor() { this.reset(); }
  reset() {
    this.lights=[];
    this.flights=[];
    this.pending=null;
    this.rings=this.diamonds=0;
  }

  catchStar({big,perfect}) {
    const name=lineup[this.rings%lineup.length];
    this.pending??={name,reverse:this.rings%2===1};
    if (big) {
      this.rings++;
      // A late batch of microphone data can settle several rings at once.
      // Keep at most one pass along each edge of the chart.
      if (this.flights.length===2) this.flights.shift();
      this.flights.push({...this.pending,perfect,start:null});
      this.pending=null;
      return name;
    }
    this.pending.at=null;
    this.lights.push({seed:this.diamonds++,start:null});
    return 'twinkle';
  }

  draw(ctx,clock,w,h,active,charge=0,chain=0,curtainAge) {
    if (!charge && !active && !chain && !this.lights.length && !this.flights.length) return;
    ctx.save();
    ctx.globalCompositeOperation='lighter';
    for (let i=0;i<charge;i++) stardust(ctx,w,h,i,clock,false);
    this.lights=this.lights.filter(light=>{
      light.start??=clock;
      const age=clock-light.start;
      if (age>=1.4) return false;
      stardust(ctx,w,h,light.seed,age,true);
      return true;
    });
    ctx.restore();
    if (!this.flights.length && !chain) return;
    if (this.flights.length && !this.layer) {
      const surface=document.createElement('canvas');
      surface.width=384;surface.height=240;
      this.layer=surface.getContext('2d');
    }
    let occupied;
    const lane=gate=>{
      if (gate.name==='whale') return true;
      if (occupied!==undefined) return !occupied;
      return gate.low ?? (gate.name!=='saucer' && !active && gate.reverse);
    };
    this.flights=this.flights.filter(flight=>{
      if (flight.start===null) {
        flight.start=clock;
        flight.since??=clock;
        flight.low=lane(flight);
      }
      const age=clock-flight.start;
      const pose=visitorPose(flight,age,w,h,curtainAge);
      if (!pose) return false;
      occupied=flight.low;
      if (age<.86) portal(ctx,visitorPose(flight,0,w,h),pose.unit,flight,age,4,true);
      fly(ctx,this.layer,flight,pose,age);
      return true;
    });
    // The arcs mirror the live chain. Missing a diamond clears the arcs
    // without taking any charge out of the Supernova meter.
    if (this.pending && chain) {
      const gate=this.pending;
      gate.low??=lane(gate);
      gate.at??=clock;
      gate.since??=clock;
      const start=visitorPose(gate,0,w,h);
      portal(ctx,start,start.unit,gate,clock-gate.since,chain,false,clock-gate.at);
    }
  }
}

// Each flight uses seconds from the pausable concert clock. The longer
// passes fit across two gold-ring intervals, rather than being cut off by one.
const durations={saucer:1.96,whale:4.9,pilot:3.82,noodles:4.94,astronaut:4.85};
const clearance={saucer:39,whale:40,pilot:50,noodles:50,astronaut:61};

export function visitorPose(flight,age,w,h,curtainAge) {
  const {name,low,reverse}=flight;
  const u=age/durations[name];
  if (u<0 || u>=1) return null;
  const phase=tau*u;
  const unit=Math.min(h/356,w/530,1.32);
  const start=Math.max(w*.124,86*unit);
  const span=w+80*unit-start;
  const mid=low ? .767 : .233;
  let f=u,y=mid,angle=0,scale=.49;
  switch (name) {
    case 'saucer': {
      // Brake, bank and dart away on a higher course.
      const bank=Math.tanh((u-.57)*10);
      f+=.088*Math.sin(phase);
      y+=.045*Math.sin(phase*.67)-.039*bank;
      angle=.17*Math.cos(phase)-.09;
      scale=1.02+.09*Math.sin(phase*.5);
      break;
    }
    case 'pilot':
      // Settle into a hover with the cockpit facing the singer, then bank out.
      f+=.138*Math.sin(phase);
      y+=.027*Math.sin(phase*1.42)-.016*Math.cos(phase);
      angle=.1*Math.cos(phase*1.5)-.035;
      scale=1.02+.15*Math.sin(phase*.5);
      break;
    case 'astronaut':
      // A drifting loop independent of the suit's slow end-over-end roll.
      f+=.125*Math.sin(phase*2)+.074*Math.sin(phase*.5);
      y+=.047*Math.cos(phase*2)+.01*Math.sin(phase);
      angle=-.42-phase*.91+.12*Math.sin(phase);
      scale=1.07+.05*Math.cos(phase);
      break;
    case 'noodles':
      f+=.056*Math.sin(phase);
      y+=.044*Math.cos(phase*1.25);
      angle=.038*Math.sin(phase);
      scale=1.03+.14*Math.sin(phase*.5);
      break;
    case 'whale': {
      // Pitch the animal along its swimming arc. The tail and fin follow
      // the same cadence in the local illustration.
      const stroke=age*3.2;
      const z=Math.min(1,(start+f*span)/w);
      const water=auroraPoint(reverse ? 1-z : z,curtainAge ?? 0);
      y=.771+.33*(water.y-.841)+.098*Math.sin(stroke);
      angle=Math.atan2(h*.098*3.2*Math.cos(stroke),span/durations.whale);
      scale=1.03+.055*Math.cos(stroke);
      break;
    }
  }
  const x=start+f*span;
  // Keep even the largest poses away from the sung word. Grow out of
  // the same aperture that lit up while the singer collected diamonds.
  scale*=unit;
  const enter=Math.min(1,age/(name==='noodles' ? .76 : .42));
  const bounce=name==='noodles' ? 0 : .045;
  const emerge=.24+.76*(1-(1-enter)**3)+bounce*Math.sin(enter*Math.PI);
  // Allow the whale a full dive when horizontal. A steep turn on a narrow
  // chart needs extra room for the tail.
  const tail=name==='whale' ? 36*Math.abs(Math.sin(angle)) : 0;
  const extent=scale*Math.max(1,emerge)*(clearance[name]+tail);
  const distance=Math.min(h/2-extent-2,Math.max(Math.abs(y-.5)*h,extent+16));
  y=h/2+(low ? distance : -distance);
  return {x:reverse ? w-x : x,y,angle,reverse,unit,scale:scale*emerge};
}

// Composite the whole figure once. Otherwise translucent shading layers
// accumulate to full brightness on the most detailed parts of each suit.
function fly(ctx,layer,flight,pose,t) {
  layer.clearRect(0,0,384,240);
  layer.save();
  layer.translate(240,120);
  layer.scale(2,2);
  layer.lineCap=layer.lineJoin='round';
  artwork[flight.name](layer,t);
  layer.restore();
  ctx.save();
  ctx.translate(pose.x,pose.y);
  ctx.scale(pose.reverse ? -pose.scale : pose.scale,pose.scale);
  ctx.rotate(pose.angle);
  flightEffects(ctx,flight.name,t);
  ctx.globalAlpha=flight.perfect ? 1 : .94;
  ctx.shadowBlur=6;ctx.shadowColor='#0c091f';
  ctx.drawImage(layer.canvas,-120,-60,192,120);
  ctx.shadowBlur=0;
  ctx.restore();
}
