import {NOVA_BONUS} from './star-run.js';

// Pickups sit on the guide. Their animation never tests pitch or awards points.
const tau=2*Math.PI;
const gold=['#fffcc1','#ffe078','#ffbd45','#ff9160'];
const prism=['#ff85cb','#b598ff','#7beaff','#89ffe4','#efff95','#ffca75'];
const clamp=x=>Math.min(1,Math.max(0,x));

function points(ctx,x,y,r,n,inner,angle=-Math.PI/2) {
  ctx.beginPath();
  for (let i=0;i<2*n;i++) {
    const a=angle+i*Math.PI/n, radius=i%2 ? inner*r : r;
    ctx.lineTo(x+radius*Math.cos(a),y+radius*Math.sin(a));
  }
  ctx.closePath();
}

function circle(ctx,x,y,r) {
  ctx.beginPath();
  ctx.arc(x,y,r,0,tau);
}

// Slivers of the pickup tumble out of the hit. One face catches the light.
function shard(ctx,x,y,r,angle) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(angle);
  const edge=r*(.08+.42*Math.abs(Math.cos(angle*1.7)));
  ctx.beginPath();ctx.moveTo(0,-r);ctx.lineTo(edge,0);ctx.lineTo(0,r);
  ctx.lineTo(-edge,0);ctx.fill();
  ctx.fillStyle='#fff';
  ctx.beginPath();ctx.moveTo(0,-r);ctx.lineTo(edge,0);ctx.lineTo(0,r);ctx.fill();
  ctx.restore();
}

// A fixed cut of light, aligned to the trace. Only the gold target gets
// a rim. The singer's motion along the guide provides the approach cue.
function pickup(ctx,x,y,big,compact) {
  const r=(big ? 6.25 : 4.8)*(compact ? .82 : 1);
  ctx.save();
  ctx.translate(x,y);
  ctx.lineJoin='round';
  if (big) {
    circle(ctx,0,0,r*1.48);
    ctx.fillStyle='#372441ce';ctx.fill();
    ctx.lineWidth=1.25;ctx.strokeStyle='#ffcf7e';ctx.stroke();
  }
  const a=r*.84;
  ctx.beginPath();
  ctx.moveTo(0,-r);ctx.lineTo(a,0);ctx.lineTo(0,r);ctx.lineTo(-a,0);ctx.closePath();
  if (!big) {
    ctx.strokeStyle='#1a1831';ctx.lineWidth=2.4;ctx.stroke();
  }
  ctx.fillStyle=big ? '#ffb54b' : '#67d9ee';ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-a,0);ctx.lineTo(0,-r);ctx.lineTo(a,0);ctx.lineTo(0,r*.25);
  ctx.fillStyle=big ? '#fff2bc' : '#dbfdff';ctx.fill();
  ctx.restore();
}

export class StarEffects {
  constructor() { this.reset(); }
  reset() { this.events=[]; }
  catch({launch,...pickup},now,goalX) {
    // The charging diamond and the launch have different origins and points.
    this.events.push({...pickup,start:now,goalX});
    if (launch) this.events.push({start:now,launch:true,active:true,points:NOVA_BONUS});
  }

  draw(ctx,{now,stars,cursor,time,left,hit,speed,width,height,pitchY,motion}) {
    ctx.save();
    ctx.beginPath();ctx.rect(left,24,width-left,height-34);ctx.clip();
    const end=time+(width-hit)/speed;
    for(let i=cursor;i<stars.length;i++) {
      const star=stars[i];
      if (star.at>end) break;
      if (star.at<time-.13) continue;
      const x=hit+(star.at-time)*speed,y=pitchY(star.at);
      if (y===null) continue;
      const center=Math.abs(y-height/2)<17;
      const approach=clamp(1-(star.at-time)/1.5);
      ctx.globalAlpha=(center ? .73 : 1)*((star.big ? .84 : .68)*(1-approach)+approach);
      pickup(ctx,x,y,star.big,center || width<500);
      ctx.globalAlpha=1;
    }
    this.events=this.events.filter(e=>now-e.start<(e.launch ? 1400 : e.big ? 1080 : 490));
    if (motion) for (const event of this.events) {
      const y=event.launch ? height*.49 : pitchY(event.at);
      if (y===null) continue;
      this.burst(ctx,event,(now-event.start)/1000,hit,y,width,height);
    }
    ctx.restore();
  }

  burst(ctx,e,age,x,y,w,h) {
    const {launch,big}=e;
    const size=launch ? 1.4 : big ? 1.08 : .49;
    const u=clamp(age/size), p=1-(1-u)**3;
    const colors=e.active || e.perfect ? prism : big ? gold : ['#7affe8','#fcffc5','#95e8ff'];
    const narrow=w<540;
    const scale=Math.min(1,h/280,w/510);
    const chain=e.chain || 1;
    const radius=launch ? Math.max(w*.78,h) : (big ? 148 : 30+chain*4)*scale;
    ctx.save();
    ctx.lineCap='round';
    for(let k=0;k<(launch ? 4 : big ? 2 : 1);k++) {
      const phase=clamp((u-.078*k)*1.4);
      if (!phase || phase>=1) continue;
      ctx.globalAlpha=.9*(1-phase)**2;
      ctx.lineWidth=launch ? 3*scale : 1.6;
      ctx.strokeStyle=colors[k%colors.length];
      circle(ctx,x,y,6+radius*phase*(launch ? 1 : .8));ctx.stroke();
    }
    const n=launch ? (narrow ? 38 : 84) : big ? (narrow ? 26 : 44) : 6+chain;
    for(let i=0;i<n;i++) {
      const a=i*2.39996+(e.at || .3)*6+.45*u;
      const s=radius*(.42+.58*((i*37)%101)/100),d=5+s*p;
      const dx=Math.cos(a),dy=Math.sin(a);
      const px=x+d*dx,py=y+d*dy+(big ? u*u*42 : -14*u);
      const tint=colors[i%colors.length];
      const overWords=Math.abs(py-h/2)<16;
      ctx.globalAlpha=(1-u*u)*(.95-.09*(i%4))*(overWords ? .34 : 1);
      ctx.strokeStyle=ctx.fillStyle=tint;
      if (!launch && i%3===1) {
        shard(ctx,px,py,(big ? 6.8 : 4.5)*scale*(1-u),a+u*6);
      } else if (i%3===0) {
        points(ctx,px,py,(big||launch ? 3.6 : 2.6)*(1+i%5*.18)*(1-u),4,.31,a+u*5);ctx.fill();
      } else {
        const length=s*(.03+.18*(1-u));
        ctx.lineWidth=(launch ? 2.2 : 1.6)*(1-u*.6)*scale;
        ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px-length*dx,py-length*dy);ctx.stroke();
      }
    }
    // A captured diamond flies to its slot in the charge bar.
    if (!big && !launch && !e.active && Number.isFinite(e.goalX)) {
      for (let i=7;i>=0;i--) {
        const f=clamp(u*1.2-.017*i);
        const xx=x+(e.goalX-x)*f*f, yy=y*(1-f)-Math.sin(f*Math.PI)*Math.min(55,y*.42);
        ctx.globalAlpha=(1-i/8)*.9;
        ctx.fillStyle=i ? '#92faff' : '#ffffff';
        circle(ctx,xx,yy,3.4-i*.37);ctx.fill();
      }
    }
    // A gold bonus uses the same space as the next diamond's point label
    // even on desktop. The total and burst still acknowledge that catch.
    if (!big && !launch && this.events.some(other=>other.big || (w<900 && other.launch))) {
      ctx.restore();
      return;
    }
    // Reserve opposite sides of the lyric line for simultaneous bonuses.
    const side=y>h/2 || (w<900 && big) ? 1 : -1;
    const labelY=h/2+side*Math.min(h*.35,Math.abs(y-h/2)+24+17*u);
    ctx.globalAlpha=clamp((1-u)*3);
    ctx.textAlign='center';ctx.textBaseline='middle';
    const fontSize=launch ? (narrow ? 16 : 21) : big ? (narrow ? 14 : 17) : 13;
    ctx.font='700 '+fontSize+'px "Space Grotesk",sans-serif';
    const label=(launch ? 'SUPERNOVA  ' : e.perfect ? 'PERFECT  ' : '')+'+'+e.points;
    const labelX=Math.min(w-ctx.measureText(label).width/2-8,x+(launch ? (w/2-x) : big ? 65 : 28));
    ctx.strokeStyle='#170f26';ctx.lineWidth=4;ctx.lineJoin='round';
    ctx.strokeText(label,labelX,labelY);
    ctx.fillStyle=e.active ? '#a5faff' : big ? '#ffe493' : '#effff9';
    ctx.fillText(label,labelX,labelY);
    ctx.restore();
  }
}
