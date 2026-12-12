// Side views in the visitor's local coordinates. Positive x points forward.
// The only time input is the pausable concert clock, including light on the skin.
import {auroraPoint,AURORA_SECONDS} from './solar.js';

const contours=new Map();
const clamp=x=>Math.min(1,Math.max(0,x));

function shape(ctx,d,paint) {
  if (!contours.has(d)) contours.set(d,new Path2D(d));
  ctx.fillStyle=paint;
  ctx.fill(contours.get(d));
}

function shade(ctx,y0,y1,...colors) {
  const g=ctx.createLinearGradient(0,y0,0,y1);
  colors.forEach((c,i)=>g.addColorStop(i/(colors.length-1),c));
  return g;
}

function oval(ctx,x,y,w,h,color) {
  ctx.fillStyle=color;
  ctx.beginPath();
  ctx.ellipse(x,y,w,h,0,0,2*Math.PI);
  ctx.fill();
}

function glow(ctx,x,y,w,h,color) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(w,h);
  const g=ctx.createRadialGradient(0,0,0,0,0,1);
  g.addColorStop(0,color);
  g.addColorStop(1,color.slice(0,7)+'00');
  ctx.fillStyle=g;
  ctx.fillRect(-1,-1,2,2);
  ctx.restore();
}

// A vertical wave moves from the lumbar spine to the tail. The blade pitch
// lags the stroke and the two lobes foreshorten together as the animal banks.
function flukes(ctx,phase,roll,large) {
  const back=Math.sin(phase)*4.5;
  const root=Math.sin(phase-1.06)*(large ? 11 : 12.5);
  ctx.save();
  ctx.translate(-42,root);
  ctx.rotate(Math.atan2(back-root,21)+.26*Math.sin(phase-2.4));
  ctx.scale(1,(large ? .86 : .67)+.19*roll);
  shape(ctx,'M4 0 C-5 -4 -4 -14 -16 -17 Q-13 -12 -14 -9 L-13 -7 Q-14 -4 -9 0Z',
    shade(ctx,-17,1,'#84d2cf','#365b6b','#172c3a','#101f31'));
  shape(ctx,'M-16 -17 Q-8 -15 -4 -6 Q-9 -13 -16 -17','#8de5dfb0');
  shape(ctx,'M4 0 Q-6 -3 -11 -1 Q-10 0 -11 1 Q-16 6 -15 10 L-17 17 C-8 14 -3 5 4 0',
    shade(ctx,-2,17,'#29465b','#526d77','#203646','#12232e','#80bebb'));
  shape(ctx,'M-10 1 Q-16 9 -15 12 L-17 17 Q-10 12 -6 6 Q-10 11 -14 12 Q-13 6 -10 1','#badbda75');
  glow(ctx,-4,0,10,8,'#1c3344ff');
  ctx.restore();
  return {back,root};
}

function eye(ctx,x,y) {
  glow(ctx,x,y,3.3,1.6,'#03101cde');
  oval(ctx,x,y+.26,1.12,.7,'#95bdc8');
  oval(ctx,x,y,1.15,.74,'#080e16');
  oval(ctx,x+.39,y-.27,.24,.15,'#ecffff');
}

// Long, scalloped leading edge of a humpback pectoral fin.
function flipper(ctx,phase,near) {
  ctx.save();
  ctx.translate(near ? 17 : 23,near ? 6 : 8);
  ctx.rotate(near ? .03+.27*Math.sin(phase-1.35) : -.37+.15*Math.cos(phase));
  if (!near) ctx.scale(.86,.76);
  shape(ctx,'M2 -1 Q-4 -4 -10 3 Q-16 9 -26 14 Q-41 21 -39 24 C-35 25 -30 22 -27 22 Q-23 21 -22 20 Q-17 19 -16 18 Q-12 17 -11 16 Q-7 15 -7 14 Q-3 13 -3 11 Q1 10 1 8 Q5 6 4 4 Q7 2 2 -1',
    near ? shade(ctx,-1,25,'#2c4653','#102635','#385462','#7f9ba2','#e1ede0') :
      shade(ctx,2,24,'#090f1c','#152738','#597784'));
  if (near) {
    shape(ctx,'M2 1 C-8 8 -11 11 -24 16 Q-8 9 -4 4Z','#5e8490a1');
    shape(ctx,'M3 4 Q-1 13 -20 18 Q-31 22 -39 24 C-23 16 -7 13 3 4','#ccdfda83');
    shape(ctx,'M-24 18 Q-9 10 -7 10 Q-13 15 -24 18','#283e53ac');
    for (let i=0;i<7;i++) {
      const x=-3-4.3*i;
      oval(ctx,x,10.9+2.3*i-.084*i*i,.63,.32,'#d3f4ebac');
    }
  }
  ctx.restore();
}

export function whale(ctx,t) {
  const phase=t*3.2,roll=Math.sin(phase*.57);
  const {back,root}=flukes(ctx,phase,roll,true);
  flipper(ctx,phase,false);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-46,root-1.85);
  ctx.bezierCurveTo(-35,root*.79,-26,back-6,-20,-8);
  ctx.quadraticCurveTo(-17,-9,-21,-14);
  ctx.bezierCurveTo(-18,-14,-15,-11,-12,-11.6);
  ctx.bezierCurveTo(2,-14.5,15,-15,22,-14.5);
  ctx.bezierCurveTo(29,-15,38,-12,42,-11.1);
  ctx.quadraticCurveTo(57,-8.8,60,-5);
  ctx.bezierCurveTo(62,-2,55,7,41,11);
  ctx.bezierCurveTo(28,15,15,17,1,13.2);
  ctx.bezierCurveTo(-17,9,-28,back+5,-46,root+2.4);
  ctx.quadraticCurveTo(-52,root,-46,root-1.85);
  ctx.closePath();
  ctx.fillStyle=shade(ctx,-15,16,'#9ddfda','#3a5965','#20323f','#111f30','#152533','#485c66','#a4c7cc');
  ctx.fill();
  ctx.clip();

  // A cool, wet shoulder, dark saddle and reflected light on the caudal keel.
  glow(ctx,15+roll*7,-9,33,10,'#a2bfd49a');
  glow(ctx,48,-9,17,8,'#44949997');
  glow(ctx,-34,root*.69-2,16,8,'#98d1d097');
  glow(ctx,-46,root-1,14,16,'#1d3445fc');
  glow(ctx,4,5,17,6,'#020f20bd');
  shape(ctx,'M-24 -8 Q3 -19 24 -14.5 C33 -13 53 -10 59 -6 Q46 -10 38 -10 Q16 -16 -12 -10Z','#9edada59');
  shape(ctx,'M-10 -11 Q11 -16 26 -14 Q2 -13 -10 -11 M29 -13 Q52 -10 58 -6 Q50 -10 29 -13','#b5ffff99');
  // Natural mottling stays fixed to the skin. A faint caustic passes over it.
  for (let i=0;i<65;i++) {
    const x=(i*37%79)-20,y=-10+Math.sin(i*17.8)*5+3*Math.cos(i*4.45);
    oval(ctx,x,y,.18+(i%7)*.11,.15+(i%3)*.13,i%4 ? '#adcfd32c' : '#0b1b2f43');
  }
  glow(ctx,9+29*Math.sin(t*1.69),-10,13,2.7,'#a5fff498');

  // Pleats follow the curvature of the throat pouch rather than the jaw.
  shape(ctx,'M-18 7 C-9 12 7 7 19 5 Q45 3 61 -5 L66 12 L7 21Z',
    shade(ctx,-4,16,'#5a7884','#9fb7b5','#73969e','#afc6c6','#eff2de'));
  for (let i=0;i<8;i++) {
    const y=6+i*1.28;
    ctx.beginPath();
    ctx.moveTo(i*2,y+1.6);
    ctx.bezierCurveTo(22,y-3,41+i*1.8,y-1,60+i*.26,-4.6+i*.58);
    ctx.quadraticCurveTo(45+i*2,y-1.55,i*2,y+1.6);
    ctx.fillStyle='#1d374986';ctx.fill();
  }
  shape(ctx,'M27 2 Q49 1 61 -5 Q53 1 27 2.8','#0c1924');
  glow(ctx,14,9,12,5,'#051e2fc1');
  ctx.restore();
  eye(ctx,29,1);
  // Low blowhole and the unequal tubercles on the rostrum.
  shape(ctx,'M19 -14 Q23 -16.3 27 -13.7 Q24 -14.8 19 -14','#314a55');
  for (let i=0;i<8;i++) {
    const x=34+i*3.3,y=-12+.48*i+.07*i*i;
    oval(ctx,x,y,.87-i*.032,.58,'#83b4bc');
    oval(ctx,x,y+.35,.69,.41,'#1d3744');
  }
  flipper(ctx,phase,true);
}

export function dolphin(ctx,t) {
  const phase=4.45*t,bank=Math.sin(phase*.52-.4);
  const {back,root}=flukes(ctx,phase,bank,false);
  ctx.save();
  ctx.translate(24,5);
  ctx.rotate(-.31+bank*.33);
  shape(ctx,'M3 0 Q-1 15 -18 19 Q-13 14 -12 9 L-7 1Z',
    shade(ctx,3,18,'#132137','#264459','#6a9aab'));
  ctx.restore();

  // A curved dorsal fin sweeps back from the high point of the back.
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-45,root-1.5);
  ctx.bezierCurveTo(-31,root*.7-2,-23,back*.7-5,-12,-8.2);
  ctx.bezierCurveTo(-6,-10,-9,-19,-14,-23+bank*2);
  ctx.bezierCurveTo(-3,-22+bank*2,1,-12,6,-11.2);
  ctx.bezierCurveTo(18,-12.6,30,-12,39,-9.8);
  ctx.bezierCurveTo(47,-8,49,-4.5,50,-2.2);
  // Melon, crease, rostrum and narrow, slightly longer lower jaw.
  ctx.bezierCurveTo(52,-.7,59,-2,61,-.6);
  ctx.quadraticCurveTo(63,1,59,2.3);
  ctx.bezierCurveTo(48,4,43,7,31,9.7);
  ctx.bezierCurveTo(12,14,-2,11,-14,6);
  ctx.bezierCurveTo(-26,back*.7+4,-34,root*.7+1,-45,root+2);
  ctx.quadraticCurveTo(-51,root,-45,root-1.5);
  ctx.closePath();
  ctx.fillStyle=shade(ctx,-12,12,'#85bdc5','#315771','#17314a','#284761','#60859b','#b6c9cf','#dae8e4');
  ctx.fill();ctx.clip();
  shape(ctx,'M-16 -25 L-12 -9 Q0 -12 8 -10 L4 -24Z',
    shade(ctx,-24,-9,'#6fbdc3','#123247','#183d51','#6397a6'));
  glow(ctx,19+6*bank,-8,26,7,'#dbeeeebf');
  glow(ctx,42,-6,11,7,'#7ac1cc89');
  glow(ctx,-35,root*.75-2,15,7,'#90b6c97c');
  ctx.save();
  ctx.translate(0,bank*2.1);
  shape(ctx,'M-38 1 C-24 3 -3 5 10 2 Q25 -2 41 2 L59 1 L38 18 L-10 18Z',
    shade(ctx,0,11,'#53778b','#92b2c1','#becdce','#f1efdf','#91c9cf'));
  shape(ctx,'M-34 1 C-8 3 0 -4 7 -4 C18 -4 22 4 34 5 C22 5 15 -1 8 -1 C1 -1 -8 4 -34 1','#c5dbe031');
  ctx.restore();
  glow(ctx,-39,root*.86,20,17,'#2e5367fa');
  glow(ctx,-45,root,11,11,'#1d3547fc');
  shape(ctx,'M17 8 Q36 -1 40 0 L47 -.7 Q43 2 40 1 Q28 5 17 8','#17344b89');
  shape(ctx,'M40 1 C43 -1 50 1 62 .2 Q51 2 40 1','#132435');
  shape(ctx,'M-10 -21 Q-3 -20 2 -13 Q-2 -21 -10 -21 M-1 -9 Q26 -16 46 -7 Q24 -13 -1 -9','#b7ffff78');
  glow(ctx,20+16*Math.sin(phase*.76),-9,12,2,'#c6ffffbe');
  ctx.restore();
  eye(ctx,38,.35);
  ctx.save();
  ctx.translate(21,4+bank);
  ctx.rotate(.16+.25*Math.sin(phase-.8));
  ctx.scale(1,.93+bank*.26);
  shape(ctx,'M5 0 C4 8 -6 17 -23 19 C-20 17 -14 14 -11 9 Q-6 -1 5 0',
    shade(ctx,0,19,'#38586c','#12283a','#193449','#598b99'));
  shape(ctx,'M4 1 Q-1 11 -16 17 Q0 12 4 1','#86b5bb95');
  ctx.restore();
}

// One reusable transparent surface keeps the opacity of fins, highlights and
// shadow together as each animal emerges from the curtain.
let surface;
export function drawPod(ctx,w,h,age,duration=AURORA_SECONDS) {
  if (!(age>0 && age<duration && w>0 && h>0)) return;
  if (!surface) {
    const canvas=document.createElement('canvas');
    canvas.width=264;canvas.height=180;
    surface=canvas.getContext('2d');
    surface.setTransform(2,0,0,2,132,90);
  }
  const fade=clamp(age/.75)*clamp((duration-age)/.98);
  const unit=Math.min(w/680,h/294,.88);
  const gap=Math.max(.132,129*unit/w);
  // A whale may extend the curtain while the pod is already on screen.
  // Ease towards the far side without restarting or stepping backwards.
  const travel=.5+(.395-gap)*Math.tanh((age-3.4)/3.1);
  for (let i=0;i<3;i++) {
    const wave=age*(2.16+.16*i)-i*1.76;
    const z=travel+(i-1)*gap+.009*Math.sin(wave);
    const ripple=auroraPoint(z,age);
    const depth=.55+.45*Math.cos(wave*.66+i);
    const x=w*z;
    const y=h*(.79+.034*(i-1)+.052*Math.sin(wave)+.17*(ripple.y-.84));
    const angle=.39*Math.cos(wave);
    const scale=unit*(.76+.075*i+.11*depth);
    const t=age*(.91+.08*i)-i*.43;
    surface.clearRect(-66,-45,132,90);
    dolphin(surface,t);
    ctx.save();
    ctx.globalCompositeOperation='source-over';
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.scale(scale,scale);
    ctx.globalAlpha=fade*(.77+.17*depth);
    glow(ctx,4,-3,83,32,'#54e4d96b');
    ctx.shadowColor='#081323';
    ctx.shadowBlur=4;
    ctx.drawImage(surface.canvas,-66,-45,132,90);
    ctx.shadowBlur=0;
    // Wake flecks drift behind the flukes, rising back into the green light.
    ctx.globalCompositeOperation='lighter';
    for (let j=0;j<6;j++) {
      const f=(age*.87+j*.169+i*.47)%1;
      ctx.globalAlpha=fade*Math.sin(f*Math.PI)*.56;
      const ax=-45-f*39,ay=9*Math.sin(j*2+i)-14*f;
      glow(ctx,ax,ay,3,2,'#93fff8cc');
      oval(ctx,ax,ay,.9,.85,'#befff0');
    }
    ctx.restore();
  }
}
