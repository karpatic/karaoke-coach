// Small bursts, wakes and the visitor's entrance share the pausable stage clock.
const tau=2*Math.PI;
const clamp=x=>Math.min(1,Math.max(0,x));
const tint={saucer:'#71cbff',whale:'#74ebd9',pilot:'#ffd390',noodles:'#ffcb7a',astronaut:'#bddaff'};

function halo(ctx,x,y,r,color,strength) {
  const g=ctx.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,'#ffffff');g.addColorStop(.24,color+'ca');g.addColorStop(1,color+'00');
  ctx.globalAlpha=strength;ctx.fillStyle=g;
  ctx.fillRect(x-r,y-r,r*2,r*2);
}

function spark(ctx,x,y,r,color,alpha) {
  ctx.fillStyle=color;
  ctx.globalAlpha=alpha;
  ctx.beginPath();
  ctx.moveTo(x,y-r);ctx.quadraticCurveTo(x,y,x+r*.74,y);
  ctx.quadraticCurveTo(x,y,x,y+r);ctx.quadraticCurveTo(x,y,x-r*.74,y);
  ctx.quadraticCurveTo(x,y,x,y-r);ctx.fill();
}

// Each completed part of the four-diamond chain lights one arc. The gold
// pickup opens the portal even if the singer missed part of the chain.
export function portal(ctx,{x,y},size,flight,age,count,open=false,sinceCatch=age) {
  const life=open ? clamp(1-age/.86) : 1;
  if (life<=0) return;
  const color=tint[flight.name];
  const flash=open ? 1 : .34+.66*clamp(1-sinceCatch*2.8);
  const radius=open ? 37+25*(1-life) : 18+1.9*count+flash*4;
  const phase=open ? (flight.start-flight.since)*.9+5*age : .9*age;
  ctx.save();
  ctx.globalCompositeOperation='lighter';
  ctx.translate(x,y);
  ctx.scale((flight.reverse ? -1 : 1)*size,size);
  ctx.rotate(.25);
  ctx.scale(.66,1);
  halo(ctx,0,0,radius*1.8,color,(open ? .72 : .28)*life*flash);
  ctx.lineCap='round';
  for (let i=0;i<4;i++) {
    const angle=i*tau/4+phase;
    const lit=open || i<count;
    ctx.beginPath();ctx.arc(0,0,radius,angle,angle+1.34);
    ctx.strokeStyle=lit ? color : '#9691be';
    ctx.lineWidth=lit ? 4 : 1;
    ctx.globalAlpha=life*(lit ? .34 : .18);ctx.stroke();
    if (!lit) continue;
    ctx.strokeStyle='#f6ffff';ctx.lineWidth=1.4;
    ctx.globalAlpha=(.56+.38*flash)*life;ctx.stroke();
    const sx=radius*Math.cos(angle),sy=radius*Math.sin(angle);
    spark(ctx,sx,sy,6,color,.8*life);
    if (open) {
      ctx.beginPath();
      ctx.arc(0,0,radius*(.8+Math.sin(i+age*9)*.16),angle+.35,angle+1.65);
      ctx.globalAlpha=.6*life;ctx.stroke();
    }
  }
  for (let i=0;i<(open ? 26 : 10);i++) {
    const u=open ? 1-life : (age*1.6+i*.37)%1;
    const a=i*2.4+phase+u*(open ? .36 : 2.5);
    const r=open ? 20+u*(53+i%6*10) : radius+26*(1-u);
    spark(ctx,r*Math.cos(a),r*Math.sin(a),1.8+i%4,i%3 ? color : '#fffffe',
      open ? life**2 : flash*Math.sin(u*Math.PI));
  }
  ctx.restore();
}

function tractorBeam(ctx,t) {
  ctx.save();
  ctx.translate(0,11);ctx.rotate(.22*Math.sin(t*5));
  const g=ctx.createLinearGradient(0,0,0,64);
  g.addColorStop(0,'#cbffff');g.addColorStop(.33,'#53ffdd83');g.addColorStop(1,'#4eddff00');
  ctx.globalAlpha=.66;ctx.fillStyle=g;
  ctx.beginPath();ctx.moveTo(-8,0);ctx.lineTo(-34,65);ctx.lineTo(34,65);ctx.lineTo(8,0);ctx.fill();
  for (let i=0;i<16;i++) {
    const u=(t*1.7+i*.61)%1;
    spark(ctx,(22-17*u)*Math.sin(i*17+t),55*(1-u),2+i%3,'#93fff0',Math.sin(Math.PI*u));
  }
  ctx.strokeStyle='#92ffe4';ctx.lineWidth=1.4;
  for (let i=0;i<3;i++) {
    const u=(i/3+t*1.32)%1;
    ctx.globalAlpha=Math.sin(Math.PI*u)*.82;
    ctx.beginPath();ctx.ellipse(0,54*u,8+21*u,4,0,0,tau);ctx.stroke();
  }
  ctx.restore();
}

// A jet of starlight rises, splits and falls back in droplets as the whale dives.
function fountain(ctx,t) {
  for (let i=0;i<34;i++) {
    const u=(t-.38-i*.011)%1.96;
    if (u<0 || u>1) continue;
    const side=i%2 ? 1 : -1;
    const x=24-(28+side*(14+i%16))*u;
    const y=-15-(126+i%11*7)*u*(1-u);
    const glow=Math.sin(Math.PI*u);
    ctx.strokeStyle=i%2 ? '#83ffef' : '#badaff';
    ctx.globalAlpha=.66*glow;ctx.lineWidth=1.2;
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+1.3,y+4*(1-2*u));ctx.stroke();
    ctx.fillStyle='#c6ffff';
    ctx.beginPath();ctx.arc(x,y,.38+i%4*.24,0,tau);ctx.fill();
  }
}

// Soft pools of light are kept behind the silhouettes. Avoid changing
// the composite mode of the pilots, the suit and the marine artwork.
export function flightEffects(ctx,name,t) {
  const color=tint[name];
  ctx.save();
  ctx.globalCompositeOperation='lighter';
  ctx.lineCap='round';
  halo(ctx,0,0,74,color,.13);
  switch (name) {
    case 'saucer':
      tractorBeam(ctx,t);
      break;
    case 'pilot': {
      // A thin searchlight scans below the open cockpit.
      ctx.translate(0,13);
      ctx.rotate(.56*Math.sin(t*2.6));
      const beam=ctx.createLinearGradient(0,0,0,60);
      beam.addColorStop(0,'#fdf3c6b8');beam.addColorStop(1,'#ffb76200');
      ctx.fillStyle=beam;ctx.globalAlpha=.63;
      ctx.beginPath();ctx.moveTo(-2,0);ctx.lineTo(-18,60);ctx.lineTo(18,60);ctx.lineTo(2,0);ctx.fill();
      halo(ctx,0,0,14,color,.66);break;
    }
    case 'astronaut': {
      // Fine cold-gas puffs from the maneuvering pack.
      const pressure=.5+.5*Math.cos(t*5);
      for (let i=0;i<9;i++) {
        const k=(i/9+t*2.7)%1;
        halo(ctx,-19-k*31,2+k*4,2+7*k,color,(1-k)*(.08+pressure*.26));
      }
      break;
    }
    case 'noodles': {
      const light=ctx.createLinearGradient(0,-62,0,20);
      light.addColorStop(0,'#fff3b900');light.addColorStop(.6,'#ffbd80');
      light.addColorStop(1,'#ffdeb500');
      ctx.fillStyle=light;
      for (let i=0;i<10;i++) {
        const x=i*7-32+Math.sin(t+i)*5;
        ctx.globalAlpha=.08+.09*Math.sin(i*12+t)**2;
        ctx.beginPath();ctx.moveTo(x,14);ctx.lineTo(x-33,-62);ctx.lineTo(x-25+i%5,-62);ctx.fill();
      }
      halo(ctx,-13,-17,56,color,.49);
      break;
    }
    case 'whale':
      fountain(ctx,t);
      for (let i=0;i<22;i++) {
        const u=(t*.85+i*.73)%1;
        const x=-45-u*90,y=Math.sin(t*3.2-3*u)*9+Math.cos(i*7)*u*16;
        ctx.globalAlpha=.64*(1-u);ctx.strokeStyle=color;ctx.lineWidth=.8;
        ctx.beginPath();ctx.arc(x,y,.5+(i%5)*.36,0,tau);ctx.stroke();
      }
      break;
  }
  ctx.restore();
}
