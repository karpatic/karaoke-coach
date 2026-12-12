/** Short guide-only audition. It doesn't schedule the stage transport, change
 * the two sliders, read the microphone or send captures to a scorer. */
import {heardTime} from './audio.js';

export function vocalEnvelope(buffer,start,end,bins) {
  const first=Math.floor(start*buffer.sampleRate);
  const last=Math.min(buffer.length,Math.ceil(end*buffer.sampleRate));
  const channels=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i));
  const samples=new Float32Array(bins);
  for(let i=first;i<last;i++){
    const j=Math.floor((i-first)*bins/(last-first));
    for(const data of channels) samples[j]=Math.max(samples[j],Math.abs(data[i]));
  }
  const peak=Math.max(.003,...samples);
  return samples.map(value=>Math.sqrt(value/peak));
}

export class LinePreview {
  constructor(engine,canvas,onState) {
    this.engine=engine;
    this.canvas=canvas;
    this.onState=onState;
    this.version=0;
  }
  time(eventTime) {
    if (!this.source) return null;
    const now=heardTime(this.engine.context,eventTime,performance.now());
    const time=this.from+now-this.when;
    return time>=this.from && time<this.to ? time : null;
  }
  stop(clear=false) {
    this.version++;
    cancelAnimationFrame(this.animation);
    if(this.loading) this.engine.cancelPreparation();
    this.loading=false;
    if(this.source) {
      this.source.stop();
      this.source.disconnect();
      this.gain.disconnect();
      this.source=this.gain=null;
    }
    if (clear) {
      this.levels=this.from=this.to=this.cue=this.when=null;
      this.canvas.hidden=true;
      this.canvas.getContext('2d').clearRect(0,0,this.canvas.width,this.canvas.height);
    } else this.draw();
    this.onState('idle');
  }
  async play(track,cue) {
    this.stop(true);
    const version=this.version;
    this.loading=true;
    this.onState('loading');
    try {
      await this.engine.prepareSong(track);
      if (version!==this.version)return;
      this.loading=false;
      const buffer=this.engine.stemBuffers[1];
      const ctx=this.engine.context;
      this.cue=cue;
      this.from=Math.max(0,cue-2);
      this.to=Math.min(buffer.duration,cue+2.5);
      this.levels=vocalEnvelope(buffer,this.from,this.to,250);
      this.canvas.hidden=false;
      const source=this.source=ctx.createBufferSource();
      const gain=this.gain=ctx.createGain();
      source.buffer=buffer;
      source.connect(gain);
      gain.connect(this.engine.master);
      const when=this.when=ctx.currentTime+.04;
      const duration=this.to-this.from;
      const volume=.55*this.engine.playbackGain;
      gain.gain.setValueAtTime(0,when);
      gain.gain.linearRampToValueAtTime(volume,when+.01);
      gain.gain.setValueAtTime(volume,when+duration-.015);
      gain.gain.linearRampToValueAtTime(0,when+duration);
      source.start(when,this.from,duration);
      this.onState('playing');
      const animate=()=>{
        if (version!==this.version)return;
        if (heardTime(ctx,null,performance.now())>=when+duration || ctx.state!=='running') {
          this.stop();return;
        }
        this.draw(this.time());
        this.animation=requestAnimationFrame(animate);
      };
      animate();
    } catch (error) {
      if(version!==this.version)return;
      this.stop(true);
      throw error;
    }
  }
  draw(at=null) {
    if(!this.levels)return;
    const {width,height}=this.canvas;
    const ctx=this.canvas.getContext('2d');
    const x=t=>width*(t-this.from)/(this.to-this.from);
    ctx.clearRect(0,0,width,height);
    const step=width/this.levels.length;
    this.levels.forEach((value,i)=>{
      const h=Math.max(2,value*(height-22));
      ctx.fillStyle=at!==null && step*i<=x(at)?'#e5d5fa':'#a38cbc';
      ctx.fillRect(i*step,(height-h)/2,step*.68,h);
    });
    const entrance=x(this.cue);
    ctx.fillStyle='#d4f88b';
    ctx.fillRect(entrance-2,0,4,height);
    if(at!==null) {
      ctx.fillStyle='#ffffff';
      ctx.fillRect(x(at)-1.5,0,3,height);
    }
  }
}
