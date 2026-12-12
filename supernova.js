// Purely visual. The scorer owns the eight seconds of melody. The concert's
// pausable clock keeps the plasma moving through instrumental breaks.
import {radiation,COMET_SECONDS,GOLD_JET_SECONDS} from './solar.js';
const tau=2*Math.PI;
const unit=v=>Math.max(0,Math.min(1,v));
const spectrum=['#68eeff','#b09eff','#ff68be','#ffb74a','#ffedbd'];
export const focus={x:.735,y:.245};
const smooth=v=>v*v*(3-2*v);

// One clock and origin for the star, galaxy, jets and both planetary orbits.
export function solarCenter(age=0,release=0) {
  const blend=smooth(unit(age/1.12))*(1-smooth(unit(release/.91)));
  return {x:focus.x+(.52-focus.x)*blend,y:focus.y+(.278-focus.y)*blend,age,blend};
}

function glow(ctx,x,y,r,colors) {
  const light=ctx.createRadialGradient(x,y,0,x,y,r);
  for (const [stop,color] of colors) light.addColorStop(stop,color);
  ctx.fillStyle=light;
  ctx.fillRect(x-r,y-r,2*r,2*r);
}

// The ribbons stay at the edges of the chart, leaving a dark sightline.
function ribbons(ctx,w,h,t,strength) {
  const colors=ctx.createLinearGradient(0,0,w,0);
  colors.addColorStop(0,'#6960ff');
  colors.addColorStop(.23,'#50edff');
  colors.addColorStop(.5,'#9274ff');
  colors.addColorStop(.8,'#ff47d7');
  colors.addColorStop(1,'#ffb459');
  ctx.strokeStyle=colors;
  for (const edge of [0,1]) {
    const phase=t*1.7+edge*3, direction=edge ? -1 : 1;
    for (let j=0;j<12;j++) {
      const offset=j/11;
      ctx.beginPath();
      for (let k=0;k<=64;k++) {
        const f=k/64;
        const y=.12+.065*Math.sin(phase+f*8-offset*1.8)
          +.065*Math.sin(f*14-phase*.77+offset*2.1)+offset*.068;
        ctx.lineTo(w*f,h*(edge+y*direction));
      }
      ctx.lineWidth=j===0 ? h*.1 : j===1 ? 2.2 : .85;
      ctx.globalAlpha=strength*(j===0 ? .055 : j===1 ? .45 : .23);
      ctx.stroke();
    }
  }
}

// Rings pass behind and in front of the core on the same tilted plane.
function disk(ctx,r,t,front,energy) {
  ctx.save();
  ctx.rotate(-.17+.065*Math.sin(.92*t));
  ctx.scale(1,.19+.045*Math.cos(1.3*t));
  const side=front ? 0 : Math.PI;
  for (let i=0;i<28;i++) {
    const orbit=1.45+i*.158;
    const radius=r*(orbit+.07*Math.sin(2.5*t+i));
    ctx.beginPath();
    ctx.arc(0,0,radius,side,side+Math.PI);
    ctx.lineWidth=r*(i%7===0 ? .46 : .06);
    ctx.strokeStyle=spectrum[4-Math.floor(i/6)];
    ctx.globalAlpha=energy*(i%7===0 ? .16 : .26)*(1-i/38);
    ctx.stroke();
    const a=(t*(.72+4/orbit)+i*2.39996)%tau;
    if ((a<Math.PI)!==front) continue;
    ctx.beginPath();
    ctx.arc(0,0,radius,a,a+.18+(i%4)*.17);
    ctx.lineWidth=r*(.044+i%3*.022);
    ctx.globalAlpha=energy*.8;
    ctx.stroke();
  }
  ctx.restore();
}

function sun(ctx,r,t,energy) {
  ctx.globalAlpha=energy;
  glow(ctx,0,0,r*5.5,[[0,'#ffb451'],[.28,'#ff5e2380'],[.55,'#ff266b42'],[1,'#8e20ff00']]);
  disk(ctx,r,t,false,energy);
  // Luminous arcs lift off the surface and fall back into the corona.
  for (let i=0;i<48;i++) {
    const a=i*2.39996+t*.38, u=(t*.72+i*.618)%1;
    const height=r*(1+.85*Math.sin(u*Math.PI)**2);
    ctx.globalAlpha=energy*.55*Math.sin(u*Math.PI);
    ctx.strokeStyle=i%4 ? '#ff9640' : '#fff9a9';
    ctx.lineWidth=r*(.025+.021*(i%4));
    ctx.beginPath();
    ctx.moveTo(r*.86*Math.cos(a),r*.86*Math.sin(a));
    ctx.quadraticCurveTo(height*Math.cos(a+.19),height*Math.sin(a+.19),
      r*.91*Math.cos(a+.46),r*.91*Math.sin(a+.46));
    ctx.stroke();
  }
  ctx.globalAlpha=energy;
  // Paint the surface with normal compositing. Additive light from the
  // warp, corona and disk would otherwise blow the sphere out to white.
  ctx.save();
  ctx.globalCompositeOperation='source-over';
  glow(ctx,0,0,r*1.38,[[0,'#fff6cb'],[.33,'#ffcc64'],[.57,'#ff913b'],
    [.65,'#ed5028'],[.7,'#fffbc7'],[.725,'#ff993aab'],[1,'#ff440000']]);
  ctx.beginPath();ctx.arc(0,0,r*.94,0,tau);ctx.clip();
  ctx.rotate(-.27);
  for (let i=0;i<14;i++) {
    const offset=r*(i/7-1), wave=Math.sin(t*2+i*2.4);
    ctx.strokeStyle=i%3 ? '#ffdc5a55' : '#e249242e';
    ctx.lineWidth=r*.085;
    ctx.beginPath();
    ctx.moveTo(-r,offset);
    ctx.bezierCurveTo(-r*.45,offset+.2*r*wave,r*.2,offset-.3*r*wave,r,offset);
    ctx.stroke();
  }
  glow(ctx,-.24*r,-.23*r,r,[[0,'#fffdef'],[.39,'#ffefb995'],[1,'#ffbd3a00']]);
  ctx.restore();
  disk(ctx,r,t,true,energy);
  ctx.save();
  ctx.scale(1,.025);
  glow(ctx,0,0,r*7,[[0,'#fffff7'],[.44,'#ffcb79a1'],[1,'#ff827500']]);
  ctx.restore();
}

function shock(ctx,reach,u,force) {
  if (u<=0 || u>=1) return;
  const distance=reach*(1-(1-u)**2);
  ctx.globalAlpha=.8*(1-u)**2;
  ctx.lineWidth=1.5*force;
  ctx.strokeStyle=force>1 ? '#ffd487' : '#8defff';
  ctx.beginPath();ctx.ellipse(0,0,distance,distance*.56,-.16,0,tau);ctx.stroke();
  for (let i=0;i<32*force;i++) {
    const angle=i*2.4, d=distance*(.28+(i*17%41)/43);
    const x=Math.cos(angle)*d, y=Math.sin(angle)*d*.69;
    ctx.strokeStyle=spectrum[i%spectrum.length];
    ctx.globalAlpha=(1-u)**1.5;
    ctx.lineWidth=.65+(i%3)*.5;
    ctx.beginPath();ctx.moveTo(x*.85,y*.85);ctx.lineTo(x,y);ctx.stroke();
  }
}

// Draw a short tapered comet on its way from the singer to the core.
function comet(ctx,dx,dy,h,u,big) {
  for (let i=15;i>=0;i--) {
    const p=u-i*.017;
    if (p<0 || p>1) continue;
    const x=dx*(1-p), y=dy*(1-p)-h*.28*Math.sin(Math.PI*p);
    ctx.globalAlpha=1-i/16;
    ctx.fillStyle=i<2 ? '#fffceb' : big ? '#ffcc5c' : '#73faff';
    ctx.beginPath();ctx.arc(x,y,(big ? 4 : 2.7)*(1-i/17),0,tau);ctx.fill();
  }
}

export class NovaScene {
  constructor() { this.reset(); }
  reset() {
    this.start=this.end=null;
    this.catches=[];
    this.flare=0;
  }

  catchStar(big,perfect) {
    this.catches.push({force:perfect ? 2.4 : big ? 1.7 : 1,at:null,jet:big ? ++this.flare : 0});
  }

  position(clock,active,reduced) {
    if (active && (this.start===null || this.end!==null)) {
      this.start=clock;
      this.end=null;
    }
    if (!active && this.start!==null) {
      this.end??=clock;
      if (reduced || clock-this.end>=.94) this.reset();
    }
    return reduced || this.start===null ? solarCenter() :
      solarCenter(clock-this.start,this.end===null ? 0 : clock-this.end);
  }

  draw(ctx,clock,w,h,hit,voiceY,active,progress,reduced,galaxy=0,center=this.position(clock,active,reduced)) {
    // Between boosts the same star settles into the quieter galaxy.
    const solarTime=reduced ? 0 : clock;
    const size=Math.min(h*.067,w*.039);
    const quiet=size*(.78+.04*Math.sin(solarTime*2.1));
    if (this.start===null) {
      if (galaxy>0) {
        ctx.save();
        ctx.translate(w*focus.x,h*focus.y);
        ctx.globalCompositeOperation='lighter';
        sun(ctx,quiet,solarTime,.8*galaxy);
        ctx.restore();
      }
      return;
    }
    if (reduced) this.catches.length=0;
    const t=reduced ? 0 : clock-this.start;
    const tail=active ? 0 : (clock-this.end)/.94;
    const build=reduced ? 0 : active ? unit((progress-.82)/.18) : 1;
    const x=w*center.x,y=h*center.y,reach=Math.min(w*.7,h*2.2);
    const attack=reduced ? 1 : unit(t*3.6);
    const light=(.58+.42*attack)*(1-unit(tail*2));
    ctx.save();
    ctx.globalCompositeOperation='lighter';
    ctx.lineCap='round';
    ribbons(ctx,w,h,t,.64*light);
    ctx.translate(x,y);
    if (!reduced) {
      radiation(ctx,w,h,t,0,center.x);
      shock(ctx,reach,t/1.05,2.35);
      shock(ctx,reach,(t-.16)/1.05,1.3);
    }
    let pulse=0;
    this.catches=this.catches.filter(event=>{
      if (event.at===null) {
        event.at=clock;
        event.y=(voiceY ?? h*.5)/h;
      }
      const age=clock-event.at;
      if (age>=(event.jet ? COMET_SECONDS+GOLD_JET_SECONDS : 1.1)) return false;
      const big=event.force>1;
      const impact=age-COMET_SECONDS;
      if (impact<.1) comet(ctx,hit-x,h*event.y-y,h,age/COMET_SECONDS,big);
      if (impact>=0) {
        if (event.jet) radiation(ctx,w,h,impact,event.jet,center.x);
        pulse=Math.max(pulse,event.force*(1-unit(impact/.5))**2);
        shock(ctx,reach*(big ? .78 : .29),impact/(big ? .72 : .43),event.force);
      }
      return true;
    });
    const radius=size*(1+.05*Math.sin(t*4.2)+.17*pulse+
      .28*build+.36*Math.sin(attack*Math.PI)+tail*1.5);
    const intensity=Math.max(light,.8*galaxy);
    const settle=unit(tail*2)*galaxy;
    if (intensity>0) sun(ctx,radius+(quiet-radius)*settle,solarTime,intensity);
    if (!active) {
      shock(ctx,reach*1.3,tail,3.4);
      shock(ctx,reach,(tail-.12)/.88,1.9);
    }
    ctx.restore();
  }
}
