// Display only. The cockpit follows the live pitch and disappears in silence.
import {rocketView,rollCamera} from './rocket-model.js';

const tau=2*Math.PI;
const clamp=v=>Math.max(0,Math.min(1,v));
const ease=v=>clamp(v)**2*(3-2*clamp(v));
const ink={rest:'#a69caf',miss:'#f1c899',hit:'#d4f88b'};
const tone=b=>b.rest ? ink.rest : b.matching ? ink.hit : ink.miss;
const connected=(a,b)=>a.midi!==null && b.midi!==null && b.time-a.time<=.2 && Math.abs(a.midi-b.midi)<=3;

// Keep the measured centerline distinct even inside a bright cloud.
export function drawVoiceTrail(ctx,{trail,hit,left,speed,time,y,height,rocket,motion}) {
  const py=p=>Math.max(27,Math.min(height-15,y(p.midi)));
  ctx.save();
  ctx.lineCap='round';
  ctx.lineJoin='round';
  ctx.beginPath();ctx.rect(left,24,hit-left+speed*.16,height-33);ctx.clip();
  for (const color of Object.values(ink)) {
    ctx.beginPath();
    for (let i=1;i<trail.length;i++) {
      const a=trail[i-1],b=trail[i];
      if (tone(b)!==color || !connected(a,b)) continue;
      const ax=hit+(a.time-time)*speed,bx=hit+(b.time-time)*speed;
      if (bx<left) continue;
      ctx.moveTo(ax,py(a));ctx.lineTo(bx,py(b));
    }
    if (rocket && motion) {
      ctx.shadowBlur=0;
      ctx.strokeStyle='#110d27c0';ctx.lineWidth=4.5;ctx.stroke();
    }
    ctx.strokeStyle=ctx.shadowColor=color;
    ctx.shadowBlur=rocket ? 3 : 7;
    ctx.lineWidth=rocket ? 2 : 2.5;
    ctx.stroke();
  }
  ctx.restore();
}

// An irregular, translucent billow with a lit rim. Cache the small sprites
// once, leaving only their projection and drift to animate on each frame.
const vapor=new Map();
const plasma=['indigo','pink','aqua'],normal=['mint','indigo','aqua'];
const sparks=['#ff8fc7','#bbfaff','#e9cbff'];
const colors={
  aqua:[46,205,255],mint:[88,244,185],indigo:[100,101,246],
  pink:[250,74,192],peach:[255,135,61],gold:[255,207,72]
};
function billow(name) {
  if (vapor.has(name)) return vapor.get(name);
  const tile=document.createElement('canvas');
  const n=tile.width=tile.height=64;
  const ctx=tile.getContext('2d'),image=ctx.createImageData(n,n);
  const color=colors[name];
  for (let j=0;j<n;j++) for (let i=0;i<n;i++) {
    const x=(i+.5)*2/n-1, y=(j+.5)*2/n-1;
    const r=Math.hypot(x,y),a=Math.atan2(y,x);
    const folds=.12*Math.sin(5*a+3*r)+.08*Math.cos(3*a-6*r)+.04*Math.sin(10*a+r);
    const edge=r*(1.18+folds);
    const rim=Math.exp(-90*(edge-.58)**2);
    const k=(j*n+i)*4;
    const light=1-.28*edge-.14*y;
    for (let c=0;c<3;c++) image.data[k+c]=color[c]*light+rim*55+36*clamp(1-2*r);
    image.data[k+3]=255*(.74+.26*rim)*(1-ease(edge));
  }
  ctx.putImageData(image,0,0);
  vapor.set(name,tile);
  return tile;
}

// Pickups create a wave of expanding hot gas. Sample the wave at each
// particle's emission time, so it travels aft even on a dropped frame.
function pressure(pulses,now) {
  let strength=0;
  for (const event of pulses) {
    const age=(now-event.start)/event.life;
    if (age>=0 && age<1) strength=Math.max(strength,event.force*ease(age*7)*(1-ease((age-.18)/.82)));
  }
  return strength;
}

function drawVapor(ctx,engines,now,space,heat,nova,pulses) {
  const t=now/1000, alpha=ctx.globalAlpha;
  const span=Math.min(space,174);
  const scale=Math.min(1,span/104);
  const count=Math.ceil(9+span/16);
  ctx.globalCompositeOperation='screen';
  for (let i=0;i<engines.length;i++) {
    const [ex,ey,z]=engines[i];
    const behind=z<engines[0][2];
    const side=i===1 ? 1 : -1;
    const speed=i ? 1.18 : 1.44;
    // The little booster jets spiral out from their projected nozzles.
    // Let a hidden nozzle emerge into view beyond the main flame.
    for (let j=0;j<count;j++) {
      const age=(j/count+t*speed+.31*i)%1;
      const wave=pressure(pulses,now-age*245);
      const power=heat+wave*1.6;
      const range=Math.min(1,(55+power*60)/174);
      const fade=1-ease((age/range-.55)/.45);
      if (fade<=0) continue;
      const swirl=age*11-t*4.3+i*2.2;
      const curl=Math.sin(swirl)+.38*Math.sin(swirl*2.35+t*6);
      const fan=(6+Math.min(2.5,power)*18)*age*(.72+.28*scale);
      const x=ex-age*span;
      const y=ey*(1-.55*age)+fan*(i ? side*.89+curl*.49 : curl*.76);
      const r=(i ? 5 : 6)+(15+Math.min(2.5,power)*15)*age;
      const rx=r*(.52+.82*scale)*(1+.13*Math.cos(swirl));
      const ry=r*(.67+.19*Math.sin(swirl+2));
      const tint=nova ? plasma[i] : wave>.77 ? (i ? 'peach' : 'gold') : normal[i];
      ctx.globalAlpha=alpha*Math.min(.64,.26+.16*power)*fade*(i && behind ? .71 : 1)*(.52+.48*scale);
      ctx.drawImage(billow(tint),x-rx,y-ry,rx*2,ry*2);
    }
    // Thin curling filaments connect the rolling wing jets to the mist.
    if (!i || behind && Math.abs(ey)<3.5) continue;
    const wave=pressure(pulses,now-95);
    const length=Math.min(span*.9,54+(heat+wave)*37);
    const arc=side*(5+9*(heat+wave))*(.8+.28*Math.cos(t*6+i));
    const streak=ctx.createLinearGradient(ex,ey,ex-length,ey);
    streak.addColorStop(0,'#f5ffff');
    streak.addColorStop(.37,wave>.77 ? '#ffde84' : nova && i===1 ? '#ffaaff' : '#8cedff');
    streak.addColorStop(1,'#a99fff00');
    ctx.strokeStyle=streak;
    ctx.globalAlpha=alpha*.65;
    ctx.lineWidth=1.1;
    ctx.beginPath();ctx.moveTo(ex,ey);
    ctx.bezierCurveTo(ex-length*.42,ey,ex-length*.46,ey+arc*1.5,ex-length,ey+arc*.42);
    ctx.stroke();
  }

  // Hot flecks peel away from the edges of the plume. Use a staggered
  // fixed population rather than creating particles or timers per pickup.
  ctx.lineCap='round';
  for (let i=0;i<30;i++) {
    const [x,y]=engines[i%3];
    const age=(i*.618+t*(1.4+(i%5)*.22))%1;
    const wave=pressure(pulses,now-age*210);
    const power=heat+wave*1.6;
    if (i>6+power*12) continue;
    const side=i%2 ? 1 : -1;
    const phase=age*5+i*27;
    const reach=age*Math.min(span,65+power*65);
    const spread=age*(9+power*18)*(.64+.36*scale);
    const px=x-reach,py=y+side*spread*(.94+.45*Math.sin(phase));
    ctx.globalAlpha=alpha*(1-age*age)*ease(age*10)*(.76+.24*Math.cos(phase));
    ctx.strokeStyle=wave>.77 ? '#ffe792' : nova ? sparks[i%3] : '#a4faff';
    ctx.lineWidth=.8+(i%3)*.4;
    ctx.beginPath();ctx.moveTo(px,py);
    ctx.lineTo(px-(2+3*power)*(1-age),py+side*spread*.13*Math.cos(phase));
    ctx.stroke();
  }
}

function rollAt(spin,now) {
  if (!spin || now>=spin.start+spin.duration) return 0;
  return spin.from+(spin.to-spin.from)*ease((now-spin.start)/spin.duration);
}

export class PitchRocket {
  constructor() {
    this.pulses=[];
    this.reset();
  }
  reset() {
    this.spin=null;
    this.pulses.length=0;
    this.lastVoice=-Infinity;
    this.lean=0;
    this.lastY=null;
  }

  catchStar({big,chain,launch},now) {
    this.pulses.push({start:now,life:launch ? 780 : big ? 610 : 410,force:launch ? 1.45 : big ? 1.12 : .62});
    if (this.pulses.length>4) this.pulses.shift();
    if (!big && !launch && chain!==2) return;
    // An automatic launch takes precedence over a nearby gold ring.
    if (this.spin && now-this.spin.start<this.spin.duration+180 && !launch) return;
    // If a launch interrupts a roll, carry the current bank and depth
    // into the new turn instead of snapping back to a level ship.
    const from=rollAt(this.spin,now)%tau;
    this.spin={start:now,duration:launch ? 910 : big ? 780 : 630,from,to:from>.7*tau ? 2*tau : tau};
  }

  pose({now,time,yy,hit,height,motion,matching,level=0,nova}) {
    if (!motion || !Number.isFinite(yy)) {
      this.reset();
      return Number.isFinite(yy) ? {x:hit,y:yy,angle:0,roll:0,zoom:1,stunt:false,heat:0,burst:0} : null;
    }
    const dt=time-this.lastVoice;
    if (dt>0 && dt<.12 && this.lastY!==null) {
      const slope=Math.atan2(yy-this.lastY*height,dt*180);
      this.lean+=(slope*.34-this.lean)*(1-Math.exp(-14*dt));
    } else if (dt!==0) this.lean=0;
    this.lastVoice=time;
    this.lastY=yy/height;
    const roll=rollAt(this.spin,now);
    // Use the continuous camera distance for size, independent of pitch or
    // the cached angle steps. The slow drift subsides at closest approach.
    const {depth}=rollCamera(roll);
    const drift=.065*Math.sin(now*.0018)*Math.cos(roll/2)**2;
    const zoom=1/(1-depth-drift);
    while (this.pulses.length && now-this.pulses[0].start>this.pulses[0].life+245) this.pulses.shift();
    const burst=pressure(this.pulses,now);
    const heat=nova ? 1.88 : matching ? .48+level*.12 : .12;
    return {x:hit,y:yy,angle:this.lean,roll,zoom,stunt:false,heat,burst};
  }

  draw(ctx,options) {
    const pose=this.pose(options);
    if (!pose) return null;
    const {width,height,now,motion,opacity=1,matching,level=0,nova}=options;
    const {x,y,angle,roll,zoom,heat,burst}=pose;
    const base=width<520 ? .81 : .97;
    const size=base*zoom;
    const view=rocketView(roll);
    const color=matching ? ink.hit : ink.miss;
    ctx.save();
    ctx.globalAlpha=opacity;
    if (motion && x>58) {
      ctx.save();
      ctx.beginPath();ctx.rect(42,24,x-52,height-32);ctx.clip();
      ctx.translate(x,y);ctx.rotate(angle);ctx.scale(size,size);
      // Let the lyric row read through the diffuse light.
      ctx.save();
      ctx.globalAlpha*=.67+.33*ease(Math.abs(y-height/2)/32);
      drawVapor(ctx,view.engines,now,(x-42)/size-14,heat,nova,this.pulses);
      ctx.restore();
      const thrust=(matching ? 1+level*.19 : .78)+burst*.54+(nova ? .37 : 0);
      drawJets(ctx,view.engines,now/1000,color,thrust,nova);
      ctx.restore();
    }
    ctx.translate(x,y);
    ctx.scale(base,base);
    ctx.save();
    ctx.rotate(angle);
    ctx.scale(zoom,zoom);
    if (motion) ctx.imageSmoothingQuality='medium';
    ctx.shadowColor='#080b22';ctx.shadowBlur=3;
    ctx.drawImage(view.canvas,-view.w/2,-view.h/2,view.w,view.h);
    ctx.restore();
    drawPin(ctx,color);
    ctx.restore();
    return pose;
  }
}

// Place each plume at its projected nozzle. The two smaller engines trace
// twin helices around the central jet as the wings roll toward the viewer.
function drawJets(ctx,engines,t,color,thrust,nova) {
  for (const [i,[x,y,z]] of engines.entries()) {
    if (i && z<engines[0][2] && Math.abs(y)<3.5) continue;
    const length=thrust*(27+2.8*Math.sin(39*t+i)+1.6*Math.cos(67*t))*(i ? .62 : 1);
    const r=i ? 1.45 : 3.35;
    const jet=ctx.createLinearGradient(x,y,x-length,y);
    jet.addColorStop(0,'#fffff1');
    jet.addColorStop(.21,i ? '#b9faff' : color);
    jet.addColorStop(.55,nova ? '#92aaffad' : color+'b8');
    jet.addColorStop(1,color+'00');
    ctx.fillStyle=jet;
    ctx.beginPath();ctx.moveTo(x+1,y-r);
    ctx.bezierCurveTo(x-6,y-r*1.25,x-length*.74,y-r*.46,x-length,y+Math.sin(t*31+i)*r*.4);
    ctx.quadraticCurveTo(x-length*.42,y+r*1.3,x+1,y+r);
    ctx.fill();
    ctx.fillStyle='#fffef4';
    ctx.beginPath();ctx.moveTo(x+1,y-r*.54);ctx.lineTo(x-length*.51,y);
    ctx.lineTo(x+1,y+r*.54);ctx.fill();
  }
}

function drawPin(ctx,color) {
  // The pitch pin is independent of the rolling cockpit and wing geometry.
  ctx.fillStyle=color;ctx.strokeStyle='#121829';ctx.lineWidth=1.4;
  ctx.beginPath();ctx.arc(0,0,2.86,0,tau);ctx.fill();ctx.stroke();
  ctx.fillStyle='#ffffff';
  ctx.beginPath();ctx.arc(0,0,1.35,0,tau);ctx.fill();
}
