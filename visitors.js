// The five ring encounters share the pausable stage clock. The dolphin pod
// belongs to the light curtain and never advances the ring sequence.
import {saucer,pilot} from './saucers.js';
import {whale} from './cetaceans.js';
import {noise} from './galaxy.js';
export const artwork={saucer,whale,pilot,noodles,astronaut};
const tau=2*Math.PI;
const clamp=x=>Math.min(1,Math.max(0,x));
const cache=new Map();

function strip(ctx,x0,y0,x1,y1,...stops) {
  const g=ctx.createLinearGradient(x0,y0,x1,y1);
  stops.forEach((c,i)=>g.addColorStop(i/(stops.length-1),c));
  return g;
}

function gloss(ctx,x,y,r,...stops) {
  const g=ctx.createRadialGradient(x,y,0,x,y,r);
  stops.forEach((c,i)=>g.addColorStop(i/(stops.length-1),c));
  return g;
}

function oval(ctx,x,y,rx,ry,fill) {
  ctx.fillStyle=fill;
  ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,tau);ctx.fill();
}

function stroke(ctx,width,color) {
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
}

// Small, procedurally lit textures, computed once at twice stage resolution.
function texture(name,w,h,paint) {
  if (cache.has(name)) return cache.get(name);
  const tile=document.createElement('canvas');
  tile.width=w*2;tile.height=h*2;
  const c=tile.getContext('2d');
  c.scale(2,2);
  c.lineCap=c.lineJoin='round';
  paint(c,tile);
  cache.set(name,tile);
  return tile;
}

// Sample the depth of a turbulent cloud at two points along the light
// direction. Backlit vapor gets a warm silver lining, thick folds stay blue.
function vapor() {
  return texture('vapor',70,47,(c,{width:w,height:h})=>{
    const img=c.createImageData(w,h),p=img.data;
    const field=new Float32Array(w*h);
    for (let j=0;j<h;j++) for(let i=0;i<w;i++) {
      const x=i/w-.5,y=j/h-.5;
      let density=.54-Math.hypot(x,y)*1.62;
      for(let n=1;n<=16;n*=2) density+=(noise(x*5*n+3,y*3*n+1)-.5)*.51/n**.84;
      field[j*w+i]=density;
    }
    for(let j=1;j<h;j++) for(let i=1;i<w;i++) {
      const k=j*w+i;
      const d=field[k];
      if(d<-.045) continue;
      const prev=field[Math.max(0,k-8*w-4)];
      const light=clamp(.7-2*prev+1.1*(d-prev)-.39*j/h+1.2*(d-field[k-w-1]));
      const rim=clamp(.7-2.6*d)*light;
      const fade=clamp(Math.min(i,w-i,j,h-j)/11);
      p[4*k]=57+199*light+54*rim;p[4*k+1]=66+165*light+22*rim;
      p[4*k+2]=95+120*light+21*rim;p[4*k+3]=250*clamp((d+.045)*5)*fade;
    }
    c.putImageData(img,0,0);
  });
}

function cloud(ctx,t,front) {
  const tile=vapor();
  for (let i=0;i<8;i++) {
    const x=(i-3.5)*11+4*Math.sin(t*.61+i);
    const y=(front ? 10 : -1)+Math.sin(i*9+1)*6+2.6*Math.cos(i+t*.95);
    const r=1-.04*Math.abs(i-3.5)+.068*Math.cos(i*9-t);
    ctx.save();
    ctx.translate(x,y);ctx.scale(i%2 ? r : -r,r);
    ctx.rotate(.24*Math.sin(i+t*.73));
    ctx.globalAlpha=(front ? .95 : .68)*(i===0 || i===7 ? .65 : 1);
    ctx.drawImage(tile,-30,-23,60,46);
    ctx.restore();
  }
}

// Draw a shadowed round strand with a thin, off-axis specular highlight.
function silk(ctx,size,tone) {
  stroke(ctx,size+1,'#562307a1');stroke(ctx,size,tone);
  ctx.save();ctx.translate(-.28,-size*.2);
  stroke(ctx,size*.28,'#ffec9fbb');ctx.restore();
}

function crown() {
  return texture('crown',74,44,c=>{
    c.translate(37,23);
    const gold=strip(c,0,-17,0,12,'#ffe194','#d88522','#83431d','#f2a042');
    oval(c,0,0,25,14,gloss(c,-3,-9,29,'#cc7f27','#451711'));
    for(let i=0;i<26;i++) {
      c.save();
      c.translate(14*Math.sin(i*2.6),7*Math.cos(i*3.6));
      c.rotate(.56*Math.sin(i*1.9));
      c.beginPath();
      c.moveTo(-14,-6);c.bezierCurveTo(-10,1,4,17,13,1);
      c.bezierCurveTo(21,-11,-9,-8,-14,-6);
      silk(c,1.55+(i%4)*.3,gold);c.restore();
    }
    for (const x of [-13,13]) {
      oval(c,x,-4,8,8,gloss(c,x-3,-9,13,'#ecab66','#a44418','#4a1e0f','#1f0e0a'));
      for(let j=0;j<80;j++){
        const a=j*2.4,d=Math.sqrt(j/80)*7;
        oval(c,x+Math.sin(a)*d,-4+Math.cos(a)*d,.3+(j%8)*.08,.55,j%2 ? '#f7a5584d' : '#2b150a66');
      }
      c.beginPath();c.moveTo(x-10,-2);c.bezierCurveTo(x-4,8,x+11,6,x+12,-5);
      silk(c,2,gold);
    }
  });
}

function noodles(ctx,t) {
  const gold=strip(ctx,-21,-26,3,32,'#fff3ab','#be6620','#ffe490','#b96818','#ffe69e');
  cloud(ctx,t,false);
  // The long tendrils follow the mass of the cloud with a slow phase lag.
  for (let i=0;i<12;i++) {
    const side=i%2 ? 1 : -1,k=i>>1;
    const a=t*1.38+i*2.36;
    const x=side*(7+2.4*k),ext=side*(26+4.6*k);
    const y=-14+6*Math.sin(a),tip=ext+7*Math.sin(a-.7),curl=side*Math.cos(a);
    ctx.beginPath();ctx.moveTo(x,-12);
    ctx.bezierCurveTo(x+side*8,-25,ext-side*7,-27+6*Math.cos(a),ext,y);
    ctx.bezierCurveTo(ext+side*10,y+14,tip-side*13,7,tip,14+7*Math.sin(a));
    ctx.bezierCurveTo(tip+side*18,24+8*Math.sin(a),tip+curl*12,32+5*Math.cos(a),tip+curl*7,23+6*Math.cos(a));
    silk(ctx,1.4+.4*(k%3),gold);
  }
  ctx.save();
  ctx.translate(0,-11+1.6*Math.sin(t*1.7));
  ctx.drawImage(crown(),-37,-23,74,44);
  for (const side of [-1,1]) {
    const x=side*(13+2*Math.cos(t*1.7+side)),y=-24+1.6*Math.sin(t*2+side);
    ctx.beginPath();ctx.moveTo(side*8,-9);ctx.bezierCurveTo(side*6,-17,x,-16,x,y);
    silk(ctx,2.7,gold);
    oval(ctx,x,y,4,4.3,gloss(ctx,x-1.3,y-1.6,6,'#fffcda','#c08945','#40200e'));
    oval(ctx,x+.44,y-.14,2.3,2.75,gloss(ctx,x+.7,y+1,3,'#64410c','#15151b','#100b0a'));
    oval(ctx,x-.26,y-1.4,.66,.54,'#fff2c6');
  }
  ctx.restore();
  cloud(ctx,t,true);
  for(let i=0;i<6;i++) {
    const x=(i-2.5)*10,a=i*2.48+t*1.47,y=32+6*Math.sin(a);
    const swing=7*Math.cos(a),tip=x+swing;
    ctx.beginPath();ctx.moveTo(x+2,3);
    ctx.bezierCurveTo(x-6,15,x+10+2*swing,y-15,tip,y-5);
    ctx.bezierCurveTo(tip-9,y+5,tip-13,y+4,tip-12,y);
    silk(ctx,1.65,gold);
  }
  // Mist conceals the roots of the lower tendrils.
  ctx.save();ctx.globalAlpha=.9;
  ctx.drawImage(vapor(),-38,-7,53,32);
  ctx.drawImage(vapor(),-7,-4,58,34);ctx.restore();
}

const frost='#f0f0e6',shade='#35414e',black='#101820',red='#a12e1b';
function fabric(ctx,x,y,w,h) {
  // Ribbing in the insulating cover follows the cylindrical sleeve. The
  // irregular seams are baked into the small suit parts with their shadows.
  const part=texture('cloth'+w+'x'+h,w,h,c=>{
    c.beginPath();c.roundRect(.2,0,w-.4,h,w*.31);c.clip();
    c.fillStyle=strip(c,0,0,w,.1*w,'#87b8cb','#d4dcd6','#f8f1df','#bab7ab','#646f7c','#233140','#7395a3');
    c.fillRect(0,0,w,h);
    for(let i=1;i<h-1;i+=1.75) {
      const k=1.4*Math.sin(i*3);
      c.beginPath();c.moveTo(0,i-k);c.quadraticCurveTo(w*.37,i+k,w,i-.8);
      stroke(c,.93,'#2533486b');
      c.save();c.translate(0,.6);stroke(c,.52,'#fff7dcaa');c.restore();
    }
    c.fillStyle=strip(c,0,0,0,h,'#181f3575','#63637000','#fff9e21f','#080e2188');
    c.fillRect(0,0,w,h);
  });
  ctx.drawImage(part,x,y,w,h);
}
function band(ctx,x,y,w,h,paint) {
  ctx.fillStyle=strip(ctx,x,0,x+w,0,shade,paint,paint,black,shade);
  ctx.fillRect(x,y,w,h);
}
function leg(ctx,side,t) {
  ctx.save();
  ctx.translate(side*7,10);
  ctx.rotate(-side*.57+.11*Math.sin(2*t+side));
  fabric(ctx,-6,-3,12,23);
  band(ctx,-6,4,12,2,red);
  // Floating knee with a loose lower leg and a treaded boot.
  ctx.translate(0,15);ctx.rotate((side>0 ? 1.04 : .18)+.25*Math.cos(t*2+side));
  fabric(ctx,-5.5,0,11,21);
  band(ctx,-5.6,3,11,2,'#617182');
  band(ctx,-5.6,16,11,3,'#8797a2');
  ctx.fillStyle=strip(ctx,-3,16,0,24,shade,frost,'#929b9f','#3a404a');
  ctx.beginPath();ctx.moveTo(-5,17);ctx.lineTo(4,16);ctx.lineTo(6,19);
  ctx.bezierCurveTo(9,20,13,18,11,24);ctx.lineTo(-5,24);ctx.closePath();ctx.fill();
  ctx.fillStyle=black;ctx.fillRect(-5,23,16,2);
  for(let i=0;i<8;i++) {ctx.fillStyle='#89959a';ctx.fillRect(2*i-4,24,1,1);}
  ctx.restore();
}
function glove(ctx,open) {
  fabric(ctx,-3.6,-6,7,7);
  ctx.save();ctx.translate(-2.2,-2.1);ctx.rotate(-.73);
  fabric(ctx,-1.5,-6,3,6);ctx.restore();
  for (let i=0;i<4;i++) {
    ctx.save();ctx.translate(-2.8+1.9*i,-4.4);ctx.rotate((i-1)*.16);
    const h=open ? 6-Math.abs(i-1)*.86 : 2.3;
    band(ctx,-1,-h,2,h+.3,frost);
    oval(ctx,0,-h,.96,1,shade);
    ctx.restore();
  }
}

function torso(ctx) {
  const pack=texture('suit',51,55,c=>{
    c.translate(25,34);
    c.fillStyle=strip(c,-20,0,-7,0,'#acd0dc','#314251','#839197','#202c37');
    c.fillRect(-19,-24,16,35);
    c.fillStyle=black;c.fillRect(-17,-24,1.5,33);
    for(const y of [-19,-15,6])band(c,-20,y,8,1.4,frost);
    c.fillStyle=shade;c.fillRect(-15,-31,.9,12);
    fabric(c,-13,-17,26,33);
    band(c,-14,7,28,4,shade);
    // Sunlit bevels, dark recesses, connectors and a coiled oxygen line.
    c.fillStyle=strip(c,0,-14,0,4,frost,'#d5d4c5','#717e82',black);
    c.fillRect(-9,-14,21,17);
    c.fillStyle=shade;c.fillRect(-7,-11,17,10);
    c.fillStyle=black;c.fillRect(-5,-10,14,4);
    for(let i=0;i<5;i++) {
      c.fillStyle=i===3 ? '#ff8c52' : '#b8cddd';c.fillRect(-5+i*3,-5,1.5,2);
    }
    for(const x of [-6,2,9]) {
      oval(c,x,6,2.8,2.8,black);oval(c,x,6,2,2,x>0 ? '#abb8c2' : red);
      oval(c,x-.2,6,1.3,1.5,black);
    }
    c.beginPath();c.moveTo(-6,6);c.bezierCurveTo(-9,16,-21,10,-17,0);
    stroke(c,3,black);stroke(c,1.25,'#a0b3bd');
    oval(c,0,-15,13.5,4,strip(c,-12,0,13,0,black,frost,'#637585',black));
  });
  ctx.drawImage(pack,-25,-34,51,55);
}

function helmet(ctx,t) {
  ctx.save();ctx.translate(.7,-26.3);ctx.rotate(.07*Math.sin(1.8*t));
  oval(ctx,0,0,13.2,13.8,gloss(ctx,-6,-10,23,'#fff8e0','#ccd3d2','#737e89','#122332'));
  band(ctx,-13.4,-4,3.4,9,frost);band(ctx,10,-4,4,9,'#798a98');
  ctx.translate(1.4+.83*Math.sin(1.2*t),0);
  oval(ctx,0,.5,11.8,11.9,strip(ctx,0,-12,0,12,'#1d242b','#151918','#795731','#0f161b','#bdd7d2'));
  // The visor reflects a curved horizon and a glint of the sun.
  ctx.save();ctx.beginPath();ctx.ellipse(.4,.5,10.8,10.3,0,0,tau);ctx.clip();
  ctx.fillStyle=strip(ctx,0,-10,0,11,'#ab5113','#4c220c','#110e0c','#d1822f','#512309','#b07134');
  ctx.fillRect(-12,-11,26,23);
  ctx.rotate(.16*Math.sin(1.8*t));
  ctx.beginPath();ctx.moveTo(-12,5);ctx.quadraticCurveTo(0,-4,12,0);
  stroke(ctx,3,'#cf6e0f');stroke(ctx,1.1,'#fff1b9');
  const x=-5+2.3*Math.sin(t*1.38);
  oval(ctx,x,1,13,13,gloss(ctx,x,1,13,'#fffee6','#ee830499','#e57d0000'));
  oval(ctx,x,1,1,1,'#fffae7');
  ctx.beginPath();ctx.arc(0,-16,24,1.19,1.94);stroke(ctx,.68,'#f7c97980');
  ctx.restore();
  ctx.beginPath();ctx.arc(1.3,1,10.5,3.3,4.42);stroke(ctx,1.2,'#fff6c470');
  ctx.restore();
}

function astronaut(ctx,t) {
  ctx.beginPath();ctx.moveTo(-13,5);
  ctx.bezierCurveTo(-38,4,-23,37,-45,25+5*Math.sin(t*1.42));
  stroke(ctx,1.65,black);stroke(ctx,.72,'#aec3c2');
  leg(ctx,-1,t);leg(ctx,1,t);
  ctx.save();ctx.translate(-12,-10);
  ctx.rotate(-2.2+.15*Math.sin(t*1.8));
  fabric(ctx,-5,-20,10,25);band(ctx,-5,-9,10,2,red);
  ctx.translate(0,-18);ctx.rotate(.42);fabric(ctx,-4,-12,8,15);
  band(ctx,-4,-10,8,2,black);ctx.translate(0,-12);glove(ctx,false);ctx.restore();
  torso(ctx);
  ctx.save();ctx.translate(13,-10);ctx.rotate(1.53+.16*Math.sin(t*1.73));
  fabric(ctx,-5.5,-17,11,22);band(ctx,-5.5,-6,11,2.5,red);
  ctx.translate(0,-15);ctx.rotate(-1.18+.32*Math.sin(3.8*t));
  fabric(ctx,-4.6,-18,9,21);band(ctx,-4.5,-7,9,1.3,shade);
  band(ctx,-4.5,-16,9,2,black);ctx.translate(0,-18);
  ctx.rotate(-.24+.16*Math.cos(t*4));glove(ctx,true);ctx.restore();
  helmet(ctx,t);
}
