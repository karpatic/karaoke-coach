// Transient light behind the chart. All motion uses the pausable stage clock.
const unit=x=>Math.max(0,Math.min(1,x));
const tau=2*Math.PI;
// The incoming gold comet, outgoing jets and planetary pulses share an impact.
export const COMET_SECONDS=.36;
export const GOLD_JET_SECONDS=1.24;
export const AURORA_SECONDS=5.6;

// Marine visitors follow the same ripples as the base of the light curtain.
export function auroraPoint(z,age) {
  const fold=z*22+Math.sin(9*z-age*.62)*2.7+age*.69;
  return {
    x:z+.047*Math.sin(fold)+.011*Math.sin(48*z+age),
    y:.841+.054*Math.sin(fold+.9)+.061*Math.sin(z*10-age)
  };
}

// Follow a folded curtain instead of sampling at fixed screen x. More rays
// overlap at a fold, naturally brightening the crests as the wind changes.
export function drawAurora(ctx,w,h,age,duration=AURORA_SECONDS) {
  if (age<=0 || age>=duration) return;
  const strength=unit(age/1.3)*unit((duration-age)/1.7);
  const count=Math.ceil(Math.min(w*.6,580));
  const ray=ctx.createLinearGradient(0,-1,0,.09);
  ray.addColorStop(0,'#702eff00');
  ray.addColorStop(.32,'#8758ff49');
  ray.addColorStop(.62,'#31ddec94');
  ray.addColorStop(.82,'#30ffaeae');
  ray.addColorStop(.915,'#92ffd8ed');
  ray.addColorStop(.96,'#36f89b54');
  ray.addColorStop(1,'#4affbb00');
  ctx.save();
  ctx.globalCompositeOperation='lighter';
  ctx.fillStyle=ray;
  // Leave the top quarter for the sun's jets. Lean the rays into the wind.
  ctx.translate(-h*.16,0);
  ctx.transform(1,0,.19+.055*Math.sin(age*.94),1,0,0);
  let previous=0;
  for (let i=0;i<=count;i++) {
    const z=i/count;
    const {x,y}=auroraPoint(z,age);
    const len=.283+.07*Math.sin(z*13+age)+.05*Math.sin(56*z-age*1.3);
    const flicker=.74+.17*Math.sin(z*224+age*2.3)+.09*Math.sin(z*549-age*3.5);
    const spacing=Math.abs(x-previous)*count;
    const width=(2+spacing*2.4)*w/count;
    previous=x;
    ctx.save();
    ctx.translate(x*w,y*h);
    ctx.scale(1,h*len*flicker);
    ctx.globalAlpha=.19*strength*flicker*Math.sin(Math.PI*z);
    ctx.fillRect(-width/2,-1,width,1.09);
    ctx.restore();
  }
  ctx.restore();
}

// A pair of opposing jets travels outwards from the star. A tapered helix
// wraps around each white-hot core and particles escape the leading edge.
export function radiation(ctx,w,h,age,variant=0,origin=.735) {
  const duration=variant ? GOLD_JET_SECONDS : 1.54;
  if (age<=0 || age>=duration) return;
  const u=age/duration;
  const force=unit(u*9)*unit((1-u)*2.3)*(variant ? .78 : 1);
  const unitSize=Math.min(h,w*.62);
  ctx.save();
  ctx.rotate((variant%2 ? -.123 : .193)*h/w+.022*Math.sin(age*3));
  for (const side of [-1,1]) {
    const cool=side<0;
    const tint=cool ? '#44caff' : '#ff9858';
    const length=w*((cool ? origin : 1-origin)+.055);
    const front=length*(1-(1-u)**1.7);
    const width=unitSize*(.016+.033*u);
    const start=front*unit((u-.47)*1.85);
    const span=front-start;
    const wave=age*12+variant;
    ctx.save();
    ctx.scale(side,1);
    const shaft=ctx.createLinearGradient(start,0,front,0);
    shaft.addColorStop(0,tint+'00');
    shaft.addColorStop(.18,tint);
    shaft.addColorStop(.92,cool ? '#aeffff' : '#fff7b2');
    shaft.addColorStop(1,'#ffffff00');
    ctx.strokeStyle=shaft;
    ctx.beginPath();ctx.moveTo(start,0);ctx.lineTo(front,0);
    for (const [thickness,opacity] of [[2,.07],[.87,.15],[.33,.36],[.085,.85]]) {
      ctx.globalAlpha=force*opacity;
      ctx.lineWidth=Math.max(.8,thickness*width);
      ctx.stroke();
    }
    for (let j=0;j<6;j++) {
      ctx.beginPath();
      const phase=j*Math.PI+.42*Math.floor(j/2);
      for (let i=0;i<=64;i++) {
        const f=i/64,x=start+span*f;
        const field=x/length*(cool ? 6 : 3)*tau-wave;
        const radius=width*(1+.18*j)*Math.sin(f*Math.PI);
        ctx.lineTo(x,radius*Math.sin(field+phase));
      }
      ctx.globalAlpha=force*(j<2 ? .6 : .23);
      ctx.strokeStyle=j<2 ? shaft : cool ? '#9f77ff' : '#ff6d99';
      ctx.lineWidth=j<2 ? 1.5 : .85;
      ctx.stroke();
    }
    // A curved front and free streaming photons fan out into the starfield.
    ctx.strokeStyle=tint;
    for (let i=0;i<3;i++) {
      const r=width*(2+i*.55);
      ctx.lineWidth=1.5-i*.4;
      ctx.globalAlpha=force*(.75-i*.19);
      ctx.beginPath();
      ctx.arc(front-r-i*width*.48,0,r,-.89,.89);
      ctx.stroke();
    }
    for (let i=0;i<32;i++) {
      const x=front*(.51+(i*13%37)/55);
      const y=width*(2.5*Math.sin(i*2.4)+.75*Math.sin(wave*.4+i));
      ctx.globalAlpha=force*(.42+.33*Math.cos(i+wave*.71));
      ctx.strokeStyle=i%3 ? tint : '#fffef3';
      ctx.lineWidth=i%4 ? 1 : 1.8;
      ctx.beginPath();ctx.moveTo(x-span*(.008+.008*(i%5)),y*.94);ctx.lineTo(x,y);ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}
