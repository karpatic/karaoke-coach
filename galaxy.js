// A wide, stylized view of the solar system. Keep the middle of the stage
// free for the lyrics. Distances, diameters and periods are for readability.
import {focus,solarCenter} from './supernova.js';
import {AURORA_SECONDS,COMET_SECONDS} from './solar.js';
const tau=2*Math.PI;
const clamp=x=>Math.min(1,Math.max(0,x));
const worlds=[
  // name, x, y, apparent radius, axis tilt, seconds per rotation, atmosphere
  ['Neptune',.149,.256,.052,-.36,48,[106,151,255]],
  ['Earth',.397,.190,.065,-.29,38,[75,192,255]],
  ['Mercury',.537,.276,.026,.04,74,[226,204,188]],
  ['Mars',.914,.174,.040,.24,59,[255,141,94]],
  ['Saturn',.147,.789,.072,-.29,50,[255,201,130]],
  ['Venus',.368,.728,.041,.27,-61,[255,214,137]],
  ['Jupiter',.556,.798,.089,.13,39,[255,191,138]],
  ['Uranus',.841,.731,.049,-1.18,-63,[97,241,245]],
];

// Tip both orbital planes toward the audience. The far arc passes behind
// the star, the near arc sweeps low across the bottom of the stage.
const tracks=[['Mercury','Venus','Earth','Mars'],['Jupiter','Saturn','Neptune','Uranus']];
function projected({rx,ry,tilt},phase) {
  const depth=Math.sin(phase), perspective=1/(1-tilt*depth);
  return {x:rx*Math.cos(phase)*perspective,y:ry*depth*perspective,depth};
}

function orbitPath(w,h,unit,outer,phase) {
  // Project a circular orbit with different apparent near and far distances.
  const far=outer ? .178 : .082,near=outer ? .524 : .119;
  const tilt=(near-far)/(near+far);
  const span=outer ? Math.min(.403*w,.472*w-.185*unit) : .213*w;
  return {phase,tilt,rx:span*Math.sqrt(1-tilt*tilt),ry:h*2*far*near/(far+near)};
}

export function planetLayout(w,h,t,age=0,release=0) {
  return layoutAt(w,h,t,solarCenter(age,release));
}

function layoutAt(w,h,t,{age,blend,x:cx,y:cy}) {
  const unit=Math.min(h,w*.54);
  return worlds.map(([name,x,y,size,tilt,period,color],index)=>{
    const a=t*(.16+index*.023)+index*2.8;
    const p={name,index,x:w*(x+.022*Math.sin(a)),y:h*(y+.037*Math.cos(a)),
      r:size*unit,tilt,period,color,blend,depth:0,beat:0};
    if (!blend) return p;
    const outer=tracks[1].includes(name);
    const slot=tracks[Number(outer)].indexOf(name);
    const phase=(slot+(outer ? .46 : .15))*tau/4+(age-1.12)*tau/(outer ? 7.6 : 4.6);
    p.orbit=orbitPath(w,h,unit,outer,phase);
    const location=projected(p.orbit,phase);
    p.x+=(w*cx+location.x-p.x)*blend;
    p.y+=(h*cy+location.y-p.y)*blend;
    p.depth=location.depth*blend;
    // Each planet has its own pulse, even when the song has a long rest.
    p.beat=blend*(.5+.5*Math.sin(tau*age/1.48-index*1.75))**2;
    const orbitSize=unit*(.022+.84*size)*(1+.21*location.depth);
    p.r+=(orbitSize-p.r)*blend;
    p.r*=1+.073*p.beat;
    return p;
  });
}

// Tileable value noise gives the surface maps a seamless longitude seam.
export function noise(x,y) {
  const i=Math.floor(x),j=Math.floor(y);
  const u=x-i,v=y-j,a=u*u*(3-2*u),b=v*v*(3-2*v);
  function value(m,n) {
    let k=Math.imul(m,1597334677)^Math.imul(n,3812015801);
    k=Math.imul(k^(k>>>16),2246822519);
    return ((k^(k>>>13))>>>0)/4294967296;
  }
  return (1-b)*(value(i,j)*(1-a)+value(i+1,j)*a)+b*(value(i,j+1)*(1-a)+value(i+1,j+1)*a);
}

function mix(c,d,t) {
  const f=clamp(t);
  return [c[0]+(d[0]-c[0])*f,c[1]+(d[1]-c[1])*f,c[2]+(d[2]-c[2])*f];
}

// Paint a cylindrical surface once. Longitude wraps through the projection
// while the terminator and the atmosphere stay on the side facing the sun.
function surface(name,u,v) {
  const x=Math.cos(u*tau),z=Math.sin(u*tau);
  const broad=noise(4*x+2*z,5*v+1.6*z),detail=noise(16*z+3*x,21*v+7*x);
  const grain=noise(53*x+27*z,56*v);
  const cloud=broad*.55+detail*.31+grain*.14;
  const band=v+.047*(cloud-.5)+.013*Math.sin(9*x+v*12);
  const jet=.47+.28*Math.cos(28*band)+.14*Math.sin(74*band)+.11*Math.sin(134*band);
  const mist=[242,249,253];
  switch (name) {
    case 'Earth': {
      const land=cloud>.535;
      const base=land ? mix([65,121,101],[218,194,118],(cloud-.54)*3.5) :
        mix([16,69,152],[51,196,220],(cloud-.32)*3.9);
      const fronts=noise(7*x+4*z,11*v+3*broad+3*x)*.62+detail*.38;
      return mix(base,mist,Math.max((Math.abs(v)-.65)*7,(fronts-.55)*3.8));
    }
    case 'Saturn':
      return mix([172,116,81],[255,232,175],jet*.69+.24*(1-Math.abs(v))+.13*Math.sin(v*87));
    case 'Jupiter': {
      const storm=Math.hypot((x+.43)*3.6,(v-.19)*9);
      const gas=mix([138,69,55],[255,227,189],jet*.83+.22*detail+.10);
      if (z<0 || storm>1.28) return gas;
      return mix([198,76,42],mist,(storm-.27)*.74+.16*grain);
    }
    case 'Mars':
      return mix(mix([124,44,32],[252,149,89],cloud*1.65-.28),mist,(Math.abs(v)-.77)*10);
    case 'Mercury':
      return mix([99,89,97],[237,213,188],cloud*.75+grain*.37);
    case 'Venus':
      return mix([187,107,49],[255,238,183],.31+.56*cloud+.18*Math.sin(band*19+broad*6));
    case 'Uranus':
      return mix([62,159,186],[180,255,248],jet*.21+.47*cloud+.3);
    case 'Neptune':
      return mix([39,61,165],[110,189,255],jet*.48+cloud*.51+.18*Math.sin(43*band));
  }
}

// An inclined star disk behind the sun. Bake the dust once so the stage
// draws a single texture instead of issuing thousands of calls per frame.
let dust;
function spiral() {
  if (dust) return dust;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=640;
  const c=canvas.getContext('2d');
  let seed=10754;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for (const color of ['#97bbff','#e6cbff','#ffdaac']) {
    c.fillStyle=color;
    for (let i=0;i<4600;i++) {
      const r=rand()**1.25;
      const scatter=(rand()+rand()+rand()-1.5)*(.33+r*.34);
      const a=r*5.6+scatter+Math.PI*(i%2);
      const x=320+r*305*Math.cos(a),y=320+r*305*Math.sin(a);
      const d=.48+rand()**4*1.7;
      c.globalAlpha=(1-r*r)*(.24+.62*rand());
      c.fillRect(x,y,d,d);
    }
  }
  return dust=canvas;
}

export function drawSpiral(ctx,w,h,time,strength,center=focus) {
  const r=Math.min(w*.44,h*1.36);
  ctx.save();
  ctx.translate(w*center.x,h*center.y);
  ctx.rotate(-.31+.04*Math.sin(time*.23));
  ctx.scale(1.15,.48);
  ctx.rotate(-.85+time*.084);
  ctx.globalCompositeOperation='lighter';
  ctx.globalAlpha=.77*strength;
  ctx.drawImage(spiral(),-r,-r,r*2,r*2);
  ctx.restore();
}

const cache=new Map();
function makeGlobe([name,,,size,,,color]) {
  const d=size>.06 ? 108 : 60;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=d;
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(d,d);
  const map=new Uint8ClampedArray(2*d*d*3);
  for (let j=0;j<d;j++) for (let i=0;i<2*d;i++) {
    map.set(surface(name,i/(2*d),2*j/d-1),3*(j*d*2+i));
  }
  const offsets=new Int32Array(d*d).fill(-1);
  const normal=new Float32Array(d*d*3),edge=new Float32Array(d*d);
  for (let i=0;i<d*d;i++) {
    const nx=(2*(i%d)+1)/d-1,ny=(2*Math.floor(i/d)+1)/d-1;
    const q=1-nx*nx-ny*ny;
    if (q<0) continue;
    const nz=Math.sqrt(q);
    const lon=Math.floor(d*(1+Math.atan2(nx,nz)/Math.PI));
    const lat=Math.floor(d*(.5+Math.asin(ny)/Math.PI));
    offsets[i]=lat*d*2+lon;
    normal[3*i]=nx;normal[3*i+1]=ny;normal[3*i+2]=nz;
    edge[i]=(1-nz)**3;
    image.data[i*4+3]=255*clamp(q*d*.55);
  }
  let last;
  return (phase,angle,depth)=>{
    // Re-light the facing hemisphere as the planet passes the star.
    const shift=Math.floor(2*d*(phase-Math.floor(phase)));
    const bearing=Math.round(angle*24),distance=Math.round(depth*16);
    const key=shift+512*(bearing+256*distance);
    if (last===key) return canvas;
    last=key;
    const lz=.51-.41*distance/16,side=Math.sqrt(1-lz*lz);
    const lx=side*Math.cos(bearing/24),ly=side*Math.sin(bearing/24);
    const pixels=image.data;
    for (let i=0;i<offsets.length;i++) {
      const at=offsets[i];
      if (at<0) continue;
      const k=(at+shift-((at%(2*d)+shift)>=2*d ? 2*d : 0))*3;
      const dot=Math.max(0,normal[3*i]*lx+normal[3*i+1]*ly+normal[3*i+2]*lz);
      const light=.115+.98*Math.pow(dot,.68),rim=(.25+.72*dot)*edge[i];
      for (let c=0;c<3;c++) pixels[4*i+c]=map[k+c]*light+color[c]*rim+(c===2 ? 22 : 6);
    }
    ctx.putImageData(image,0,0);
    return canvas;
  };
}

function prepare(world) {
  if (!cache.has(world[0])) cache.set(world[0],makeGlobe(world));
}

// Prepare one map per idle turn so revealing a planet doesn't stall pitch drawing.
let warming=false;
export function warmPlanets() {
  if (warming || typeof window==='undefined') return;
  warming=true;
  let i=0;
  function next() {
    if (i===worlds.length) return spiral();
    prepare(worlds[i++]);
    schedule();
  }
  function schedule() {
    if (window.requestIdleCallback) window.requestIdleCallback(next,{timeout:500});
    else window.setTimeout(next,20);
  }
  schedule();
}

function rings(ctx,r,front,ice) {
  const start=front ? 0 : Math.PI;
  const bands=ice ? [[1.65,.032,'#82d8ea88'],[1.79,.017,'#c9fbffac']] :
    [[1.29,.13,'#efbf9150'],[1.49,.26,'#e6b58bc7'],[1.61,.05,'#fff2dcec'],
      [1.75,.11,'#e9c69aaf'],[1.86,.05,'#ddaa79bd'],[1.96,.08,'#ffdcade6'],[2.09,.07,'#d8bd958a']];
  ctx.save();ctx.scale(1,ice ? .22 : .31);
  for (const [radius,width,tint] of bands) {
    ctx.beginPath();ctx.arc(0,0,r*radius,start,start+Math.PI);
    ctx.lineWidth=Math.max(.65,r*width);ctx.strokeStyle=tint;ctx.stroke();
  }
  ctx.restore();
}

function moons(ctx,r,t,count,front) {
  for (let i=0;i<count;i++) {
    const a=t*(.73-i*.16)+i*2.35;
    if ((Math.sin(a)>0)!==front) continue;
    const radius=r*(1.66+i*.44);
    const x=radius*Math.cos(a),y=radius*Math.sin(a)*.34;
    ctx.fillStyle=front ? '#e7e2da' : '#9996ac';
    ctx.beginPath();ctx.arc(x,y,Math.max(1,r*(count===1 ? .16 : .074)),0,tau);ctx.fill();
  }
}

// The gauge controls membership. The concert clock only animates transitions.
export const reveal={Mercury:30,Venus:40,Earth:50,Mars:60,Jupiter:70,Saturn:80,Uranus:85,Neptune:91};
const smooth=v=>v*v*(3-2*v);

export class PlanetShow {
  constructor() { this.reset(); }
  get visible() { return this.order[0].amount>0; }

  reset() {
    this.center=focus;
    this.bodies=worlds.map(([name,x])=>({name,x,threshold:reveal[name],amount:0,pulse:0}));
    this.order=[...this.bodies].sort((a,b)=>a.threshold-b.threshold);
    this.last=null;
    this.next=this.cursor=this.singing=0;
    this.pulses=[];
    this.aurora=null;
    this.auroraDuration=AURORA_SECONDS;
    this.lastSkyLight=-Infinity;
    this.held=0;
  }

  // A visiting whale can keep an existing curtain moving. It never resets
  // the phase of the lights or spends the cooldown for singing rewards.
  lightSky(clock,whale=false) {
    if (clock===null || !whale && clock-this.lastSkyLight<17) return;
    if (!whale) this.lastSkyLight=clock;
    if (this.aurora===null || clock-this.aurora>=this.auroraDuration) this.aurora=clock;
    this.auroraDuration=clock-this.aurora+AURORA_SECONDS;
  }

  auroraFrame(clock,nova) {
    if (this.aurora===null) return null;
    const age=clock-this.aurora;
    return age>0 && age<this.auroraDuration ? {age,duration:this.auroraDuration,pod:nova} : null;
  }

  // Pass a diamond from planet to planet. Bigger moments travel from the
  // hit line, or from the star when a gold comet lands during Supernova.
  react(clock,event) {
    if (clock===null) return;
    const visible=this.order.filter(b=>b.amount>0);
    if (!visible.length) return;
    const {big,launch,active,kind,move=0,perfect}=event;
    if (!big && !launch && !kind) {
      const body=visible[this.cursor++%visible.length];
      this.pulses.push({body,at:clock,power:.8});
      return;
    }
    const solar=launch || big && active;
    const impact=clock+(big && active ? COMET_SECONDS : 0);
    const power=launch || perfect ? 1 :
      big || Math.abs(move)>=6 ? .85 : move || kind==='run' ? .66 : .42;
    for (const body of visible) {
      const distance=Math.abs(body.x-(solar ? this.center.x : .25));
      this.pulses.push({body,at:impact+distance*.74,power});
    }
  }

  update(clock,matched,playing,reduced,matching,launch) {
    const still=reduced || !playing && this.last===null;
    const dt=playing && this.last!==null ? clock-this.last : 0;
    this.last=clock;
    this.singing=still ? 0 : this.singing+(Number(matching)-this.singing)*(1-Math.exp(-dt*6));
    if (still) {
      this.pulses=[];
      this.aurora=null;
      this.lastSkyLight=-Infinity;
      this.held=0;
      this.next=clock;
    }
    for (const body of this.order) {
      body.pulse=0;
      if (still) body.amount=Number(matched>=body.threshold);
      else if (matched<body.threshold) body.amount=clamp(body.amount-dt/.55);
      else if (dt && (body.amount || clock>=this.next)) {
        // A perfect first syllable still reveals one world at a time.
        if (!body.amount) this.next=clock+.54;
        body.amount=clamp(body.amount+dt/.9);
      }
    }
    this.pulses=this.pulses.filter(({body,at,power})=>{
      const age=clock-at;
      if (age>=.85 || !body.amount) return false;
      if (age>=0) body.pulse=Math.max(body.pulse,power*clamp(age/.075)*(1-age/.85)**2);
      return true;
    });
    if (still || !playing) return;
    this.held=matched>=60 ? this.held+dt : 0;
    if (launch || this.held>=6 && matching) this.lightSky(clock);
  }
}

function aura(ctx,r,color,energy,pulse,phase,blend,beat) {
  const radius=r*(1.9+.74*energy+.94*pulse+.45*blend+.82*beat);
  const light=ctx.createRadialGradient(0,0,r*.96,0,0,radius);
  light.addColorStop(0,'rgba('+color+',.85)');
  light.addColorStop(.08,'rgba('+color+',.46)');
  light.addColorStop(.34,'rgba('+color+',.19)');
  light.addColorStop(1,'rgba('+color+',0)');
  ctx.save();
  ctx.globalCompositeOperation='lighter';
  ctx.globalAlpha*=clamp(.28+.42*energy+.55*pulse+.19*blend+.37*beat);
  ctx.fillStyle=light;
  ctx.fillRect(-radius,-radius,radius*2,radius*2);
  if (blend) {
    // Let a bright inner limb breathe into the diffuse colored halo.
    ctx.save();
    ctx.globalAlpha*=blend*(.38+.5*beat);
    ctx.lineWidth=Math.max(1,r*.052);
    ctx.strokeStyle='rgb('+color+')';
    ctx.beginPath();ctx.arc(0,0,r*1.02,0,tau);ctx.stroke();
    ctx.globalAlpha*=.45;
    ctx.lineWidth=Math.max(.8,r*.03);
    ctx.beginPath();ctx.arc(0,0,r*(1.15+.28*beat),0,tau);ctx.stroke();
    ctx.restore();
  }
  // Rippling arcs hug the atmosphere. Only the globe, never the chart, shakes.
  if (pulse>.025) {
    ctx.strokeStyle='rgb('+color+')';
    ctx.globalAlpha*=pulse;
    ctx.lineWidth=Math.max(.8,r*.047);
    for (let i=0;i<3;i++) {
      const a=phase*.17+i*tau/3;
      ctx.beginPath();
      ctx.arc(0,0,r*(1.11+.17*pulse+.05*Math.sin(phase+i)),a,a+1.32);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function orbitTrails(ctx,w,h,layout,show) {
  ctx.save();
  ctx.translate(w*show.center.x,h*show.center.y);
  ctx.globalCompositeOperation='lighter';
  ctx.lineCap='round';
  for (const {index,blend,beat,color,orbit} of layout) {
    const amount=show.bodies[index].amount*blend;
    if (!amount) continue;
    ctx.strokeStyle='rgb('+color+')';
    let a=projected(orbit,orbit.phase);
    for (let i=1;i<=20;i++) {
      const b=projected(orbit,orbit.phase-i*.038);
      ctx.beginPath();
      ctx.moveTo(a.x,a.y);
      ctx.lineTo(b.x,b.y);
      ctx.globalAlpha=(.56+.3*beat)*amount*(1-i/21);
      ctx.lineWidth=2.2-i*.075;
      ctx.stroke();
      a=b;
    }
  }
  ctx.restore();
}

export function drawPlanets(ctx,w,h,t,show,matched,center) {
  show.center=center;
  if (!show.visible) return;
  const layout=layoutAt(w,h,t,center);
  if (layout[0].blend) {
    orbitTrails(ctx,w,h,layout,show);
    layout.sort((a,b)=>a.depth-b.depth);
  }
  for (const {index,name,x,y,r,tilt,period,color,depth,blend,beat} of layout) {
    const body=show.bodies[index];
    if (!body.amount) continue;
    const amount=smooth(body.amount);
    const pulse=Math.max(body.pulse,.55*Math.sin(amount*Math.PI));
    const phase=t*(32+index)+index*2.8;
    const energy=.5*matched/100+.36*show.singing+.14*Math.sin(phase*.055);
    const offset=Math.min(2.1,r*.125)*pulse;
    const scale=.65+.35*amount+.045*pulse;
    prepare(worlds[index]);
    body.x=x/w;
    const angle=Math.atan2(h*center.y-y,w*center.x-x)-tilt;
    const globe=cache.get(name)(t/period+index*.17,angle,depth);
    ctx.save();
    ctx.globalAlpha=amount;
    ctx.translate(x+offset*Math.cos(phase),y+offset*Math.sin(phase*1.25));
    ctx.rotate(tilt);
    ctx.scale(scale,scale);
    aura(ctx,r,color,energy,pulse,phase,blend,beat);
    const ringed=name==='Saturn' || name==='Uranus';
    const count=name==='Earth' ? 1 : name==='Jupiter' ? 3 : 0;
    if (ringed) rings(ctx,r,false,name==='Uranus');
    moons(ctx,r,t,count,false);
    ctx.drawImage(globe,-r,-r,2*r,2*r);
    if (ringed) rings(ctx,r,true,name==='Uranus');
    moons(ctx,r,t,count,true);
    ctx.restore();
  }
}
