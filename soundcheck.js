/** Browser-only acoustic loopback. Capture uses the pitch worklet's audio clock.
 * Only the active test sees the temporary samples. No pitch or take is saved. */
const RATE=16000;
const LENGTH=.055;
const PERIOD=.68;
const MAX_DELAY=.5;
const PULSES=3;

export function soundcheckTone(rate) {
  const samples=new Float32Array(Math.round(rate*LENGTH));
  for (let i=0;i<samples.length;i++) {
    const t=i/rate;
    const envelope=Math.sin(Math.PI*t/LENGTH)**2;
    samples[i]=.13*envelope*Math.sin(2*Math.PI*t*(610+960*t/LENGTH));
  }
  return samples;
}

// Compare with the complete sweep. An isolated clap, voice or single steady
// tone should not calibrate the mic. Search through 560 ms so a late arrival
// can be rejected instead of being rounded down to the slider limit.
export function chirpDelay(samples) {
  const ref=soundcheckTone(RATE);
  const stride=2;
  let reference=0;
  for(let i=0;i<ref.length;i+=stride)reference+=ref[i]**2;
  let peak=0, index=-1, other=0;
  const correlations=[];
  for(let at=0;at+ref.length<=samples.length;at+=stride) {
    let product=0,power=0;
    for(let i=0;i<ref.length;i+=stride) {
      const input=samples[at+i];
      power+=input*input;
      product+=input*ref[i];
    }
    // Use absolute correlation to allow either microphone polarity.
    const score=power>ref.length/stride*1e-8 ? Math.abs(product)/Math.sqrt(power*reference) : 0;
    correlations.push(score);
    if(score>peak) { index=at; peak=score; }
  }
  if(peak<.27 || index>MAX_DELAY*RATE)return null;
  for(let k=0;k<correlations.length;k++) {
    if(Math.abs(k*stride-index)>.010*RATE) other=Math.max(other,correlations[k]);
  }
  if(other>peak*.82)return null;
  return index/RATE;
}

export function delaySuggestion(delays) {
  if(delays.length!==PULSES || !delays.every(t=>Number.isFinite(t) && t>=0 && t<=MAX_DELAY))return null;
  const [first,middle,last]=[...delays].sort((a,b)=>a-b);
  return last-first<=.015 ? Math.round(middle*200)*5 : null;
}

export function measureDelay(engine,finish) {
  const ctx=engine.context;
  if (!engine.hasMicrophone || engine.pitchMode!=='worklet' || ctx?.state!=='running' || engine.playing)
    throw new Error('Turn the mic on with playback paused to measure delay.');
  const start=ctx.currentTime+.22;
  const sampleCount=Math.round(.62*RATE);
  const windows=Array.from({length:PULSES},()=>new Float32Array(sampleCount));
  const tone=ctx.createBuffer(1,Math.round(ctx.sampleRate*LENGTH),ctx.sampleRate);
  tone.getChannelData(0).set(soundcheckTone(ctx.sampleRate));
  const sources=[];
  let done=false;
  const end=start+(PULSES-1)*PERIOD+sampleCount/RATE;
  const timeout=setTimeout(()=>close(null),4000);
  function close(result) {
    if (done)return;
    done=true;
    clearTimeout(timeout);
    engine.soundcheck=null;
    for (const source of sources) {
      try { source.stop(); } catch { /* already silent */ }
      source.disconnect();
    }
    windows.forEach(samples=>samples.fill(0));
    finish(result);
  }
  function capture({audioTime,sampleRate,samples}) {
    if (done || sampleRate!==RATE)return;
    const frameStart=audioTime-samples.length/(2*RATE);
    for (const [i,window] of windows.entries()) {
      const offset=Math.round((frameStart-start-i*PERIOD)*RATE);
      const from=Math.max(0,-offset);
      const to=Math.min(samples.length,sampleCount-offset);
      if(to>from)window.set(samples.subarray(from,to),offset+from);
    }
    if(audioTime>=end)close(delaySuggestion(windows.map(chirpDelay)));
  }
  const stop=()=>close(undefined);
  try {
    engine.soundcheck={capture,stop};
    for(let i=0;i<PULSES;i++) {
      const source=ctx.createBufferSource();
      sources.push(source);
      source.buffer=tone;
      source.connect(ctx.destination);
      source.start(start+i*PERIOD);
    }
  } catch (error) { stop(); throw error; }
  return stop;
}
