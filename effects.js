import {ConcertStage,STAGE_TIERS} from './concert.js';
import {StarEffects} from './star-effects.js';
import {StarRun,starTrail,NOVA_SECONDS,CHARGE_MAX} from './star-run.js';
import {drawLineup} from './orbit.js';
import {reveal} from './galaxy.js';
import {PitchRocket,drawVoiceTrail} from './pitch-rocket.js';

const details=[
  'Stars twinkle, the first meteors streak past and the hit line glows lime.',
  'Applause joins a teal beam, more shooting stars and small fireworks.',
  'The crowd cheers. A rainbow beam throws sparks and full-color fireworks.'
];

const marker=new PitchRocket();
function illustration(stage,level,now) {
  const w=420,h=224,hit=192;
  stage.draw(now,w,h,hit,111,level,true,false);
  const ctx=stage.ctx;
  ctx.save();
  ctx.lineCap='round';
  ctx.beginPath();
  ctx.moveTo(-3,134);
  ctx.bezierCurveTo(70,132,65,79,98,84);
  ctx.bezierCurveTo(140,85,132,112,hit,111);
  ctx.bezierCurveTo(272,110,238,64,298,70);
  ctx.bezierCurveTo(344,72,330,128,427,123);
  ctx.strokeStyle='#e5c2ff32';ctx.lineWidth=16;ctx.stroke();
  ctx.strokeStyle='#d6bcec';ctx.lineWidth=3;ctx.stroke();
  ctx.beginPath();ctx.moveTo(-3,127);
  ctx.bezierCurveTo(63,150,67,72,98,89);
  ctx.bezierCurveTo(145,99,132,114,hit,111);
  ctx.strokeStyle='#d4f88b';ctx.lineWidth=3;ctx.stroke();
  marker.draw(ctx,{now,time:now/1000,hit,yy:111,width:w,height:h,level,
    motion:false,matching:true,opacity:1});
  ctx.restore();
}

const examples=STAGE_TIERS.map(({name,accuracy,coverage,seconds},i)=>{
  const card=document.createElement('article');
  card.innerHTML=`
    <canvas aria-hidden="true"></canvas>
    <div class="body">
      <h2>${name} <span aria-hidden="true">${'★'.repeat(i+1)}</span></h2>
      <div class="target"><b>${Math.round(accuracy*100)}%</b> in tune</div>
      <div class="bar"><i style="width:${accuracy*100}%"></i></div>
      <div class="needs"><b>${Math.round(coverage*100)}%</b> coverage</div>
      <div class="needs"><b>${seconds}${i ? '' : ' s'}</b> ${i ? 'energy' : 'matched in 7 s'}</div>
      <p>${details[i]}</p>
    </div>`;
  document.querySelector('#tiers').append(card);
  const stage=new ConcertStage(card.querySelector('canvas'));
  stage.resize(420,224,1.5);
  // Use the same particle simulation as a take. Freeze a mid-burst frame
  // for reading or printing, and opt in to motion separately from sound.
  stage.strength=i+1;
  const time=3140+i*575;
  stage.draw(time-350,420,224,192,111,i+1,true,false);
  illustration(stage,i+1,time);
  return {stage,time};
});

// Preview the same thresholds as the live gauge, with motion off by default.
const galaxy=new ConcertStage(document.querySelector('#show-galaxy'));
const planets=document.querySelector('#planets');
let previewMatch=reveal.Neptune;
galaxy.resize(660,200,2);
function fullSky(now,playing) {
  const tier=STAGE_TIERS.filter(t=>t.accuracy*100<=previewMatch).length;
  galaxy.draw(now,660,200,null,null,tier,playing,false,false,0,0,previewMatch);
}
for (const [name,percent] of Object.entries(reveal)) {
  const button=document.createElement('button');
  button.innerHTML=name+' <b>'+percent+'%</b>';
  button.setAttribute('aria-pressed',String(percent===previewMatch));
  button.onclick=()=>{
    previewMatch=percent;
    for (const item of planets.children) item.setAttribute('aria-pressed',String(item===button));
    galaxy.reset();
    fullSky(2700,false);
  };
  planets.append(button);
}
fullSky(2700,false);

// The help page plays a local illustration with the real scoring layout and
// particle renderer. It never opens a microphone or changes a song.
const sample=new ConcertStage(document.querySelector('#show-trail'));
const diamonds=new StarEffects();
const trigger=document.querySelector('#try-nova');
sample.resize(420,184,1.5);
drawLineup(document.querySelector('#visitors'));
const rider=new PitchRocket();
const duration=33;
const phrases=[{start:0,duration:8},{start:13,duration:duration-10}];
const inBreak=t=>t>=phrases[0].duration && t<phrases[1].start;
const observed=t=>Math.min(t,phrases[0].duration)+Math.max(0,t-phrases[1].start);
const targets=starTrail(phrases,0,duration+3);
const previewLabel=trigger.textContent;
function newPreview() {
  return new StarRun(targets,event=>{
    const now=2750+event.at*1000;
    sample.catchStar(event);
    rider.catchStar(event,now);
    diamonds.catch(event,now);
  });
}
let run=newPreview();
function showTrail(elapsed,playing) {
  const now=2750+elapsed*1000;
  const hit=109,speed=146;
  const midi=t=>inBreak(t) ? null : 60-1.8*Math.sin(t*3.1)-.8*Math.cos(t*4.7);
  const y=m=>97-(m-60)*10;
  const pitchY=t=>inBreak(t) ? null : y(midi(t));
  const yy=pitchY(elapsed);
  // Feed a perfect hit through the same automatic launch logic as a take.
  // Advance each elapsed target separately even after a slow frame.
  if (playing) {
    for (let i=run.cursor;targets[i]?.at<=elapsed;i++) {
      const {at}=targets[i];
      run.match(at-.05,at);
      run.advance(at,observed(at));
    }
    run.advance(elapsed,observed(elapsed));
  }
  const level=playing ? elapsed>5 ? 3 : elapsed>2 ? 2 : 1 : 0;
  sample.draw(now,420,184,hit,yy,level,playing,false,run.active,
    run.active ? 1-run.remaining/NOVA_SECONDS : 0,run.active ? CHARGE_MAX : run.charge,playing ? 100 : 0,run.chain);
  const ctx=sample.ctx;
  ctx.save();
  ctx.beginPath();
  let drawing=false;
  for (let x=0;x<=420;x++) {
    const py=pitchY(elapsed+(x-hit)/speed);
    if (py!==null) {
      if (drawing) ctx.lineTo(x,py);
      else ctx.moveTo(x,py);
    }
    drawing=py!==null;
  }
  ctx.strokeStyle='#c392ff44';ctx.lineWidth=16;ctx.stroke();
  if (playing) {
    ctx.strokeStyle='#130e29c0';ctx.lineWidth=5;ctx.stroke();
  }
  ctx.strokeStyle='#e2c7ff';ctx.lineWidth=3;ctx.stroke();
  ctx.restore();
  const trail=Array.from({length:41},(_,i)=>{
    const time=elapsed+(i-40)/50;
    return {time,midi:midi(time),matching:true};
  });
  drawVoiceTrail(ctx,{trail,hit,left:0,speed,time:elapsed,y,height:184,rocket:true,motion:playing});
  diamonds.draw(ctx,{now,stars:targets,cursor:run.cursor,time:elapsed,left:0,hit,speed,width:420,
    height:184,pitchY,motion:playing});
  rider.draw(ctx,{now,time:elapsed,hit,yy,width:420,height:184,motion:playing,
    opacity:1,matching:true,level,nova:run.active});
}
showTrail(0,false);
let previewFrame;
function stopPreview() {
  cancelAnimationFrame(previewFrame);
  previewFrame=null;
  run=newPreview();
  sample.reset();
  diamonds.reset();
  rider.reset();
  showTrail(0,false);
  trigger.textContent=previewLabel;
}
trigger.onclick=()=>{
  if (previewFrame) return stopPreview();
  const start=performance.now();
  function step(now) {
    const elapsed=Math.max(0,(now-start)/1000);
    // Let the final shockwave pass after the score multiplier ends.
    if (elapsed>=duration) return stopPreview();
    if (2750+elapsed*1000-sample.frame>=33) {
      showTrail(elapsed,true);
      trigger.textContent=run.active ? 'Stop · 2× points · '+Math.ceil(run.remaining)+' s' :
        'Stop · '+run.charge+'/'+CHARGE_MAX+' diamonds';
    }
    previewFrame=requestAnimationFrame(step);
  }
  previewFrame=requestAnimationFrame(step);
};
window.addEventListener('beforeprint',stopPreview);

const motion=document.querySelector('#motion');
let frame;
function animate(now) {
  fullSky(2700+now,true);
  for (const [i,{stage,time}] of examples.entries()) {
    if (time+now-stage.frame>=32) illustration(stage,i+1,time+now);
  }
  frame=requestAnimationFrame(animate);
}
motion.onclick=()=>{
  const play=motion.getAttribute('aria-pressed')==='false';
  motion.setAttribute('aria-pressed',String(play));
  motion.textContent=play ? 'Pause motion' : 'Animate the stages';
  if (play) frame=requestAnimationFrame(animate);
  else cancelAnimationFrame(frame);
};
let audio;
for (const button of document.querySelectorAll('[data-clip]')) button.onclick=async()=>{
  audio?.pause();
  audio=new Audio('./crowd/'+button.dataset.clip+'.mp3');
  audio.volume=.22;
  try {await audio.play();} catch (error) {
    if (error.name!=='AbortError') button.textContent='Audio unavailable';
  }
};
document.querySelector('#print').onclick=()=>window.print();
