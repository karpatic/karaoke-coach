/** Browser-local pitch detection and Web Audio backing. No microphone audio is recorded or sent. */
// currentTime is the rendering clock. Prefer the device's estimated output
// timestamp for on-screen words and gestures, never for pitch scoring or
// scheduling. Reject uninitialized, stale or implausible device timestamps.
export function heardTime(context,eventTime=null,now=performance.now()) {
  const at=Number.isFinite(eventTime) && Math.abs(eventTime-now)<500 ? eventTime : now;
  const current=context.currentTime;
  const stamp=context.getOutputTimestamp?.();
  if(stamp && stamp.contextTime>0 && Number.isFinite(stamp.performanceTime) &&
      Math.abs(now-stamp.performanceTime)<300) {
    const audible=stamp.contextTime+(now-stamp.performanceTime)/1000;
    if (audible>=current-.75 && audible<=current+.02)
      return Math.max(0,Math.min(current,audible+(at-now)/1000));
  }
  const delay=Number.isFinite(context.outputLatency) && context.outputLatency<=.75 ?
    Math.max(0,context.outputLatency) : 0;
  return Math.max(0,Math.min(current,current+(at-now)/1000-delay));
}

export const midiToFrequency = midi => 440 * Math.pow(2, (midi - 69) / 12);
export function noteName(midi) {
  if (!Number.isFinite(midi)) return '—';
  const rounded = Math.round(midi);
  return ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][((rounded % 12) + 12) % 12] + (Math.floor(rounded / 12) - 1);
}

/** Centered YIN estimate on the frame's audio clock. MIDI remains fractional. */
export function detectPitch(samples, sampleRate) {
  if (!samples || samples.length < 256 || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  let power = 0, offset = 0;
  for (let i = 0; i < samples.length; i++) {
    power += samples[i] * samples[i];
    offset += samples[i];
  }
  // A microphone's DC offset cannot make a quiet signal audible.
  const rms = Math.sqrt(Math.max(0, power / samples.length - (offset / samples.length) ** 2));
  if (!Number.isFinite(rms) || rms < 0.008) return null;

  // Voice does not need a 48 kHz detector. Average first to reduce cost and aliasing.
  const step = Math.max(1, Math.floor(sampleRate / 16000));
  const rate = sampleRate / step;
  const n = Math.floor(samples.length / step);
  const signal = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    let value = 0;
    for (let j = 0; j < step; j++) value += samples[i * step + j];
    signal[i] = value / step;
    mean += signal[i];
  }
  mean /= n;
  for (let i = 0; i < n; i++) signal[i] -= mean;

  const minTau = Math.max(2, Math.floor(rate / 1200));
  const maxTau = Math.min(Math.ceil(rate / 65), Math.floor(n / 2) - 1);
  if (maxTau <= minTau) return null;

  // A tone at the edge of a frame can overlap a rest at its timestamp.
  // Require the middle 10 ms to carry at least a tenth of the mean power.
  const middle = Math.floor(n / 2), radius = Math.min(middle, Math.floor(rate * .005));
  let localPower = 0;
  for (let i = middle - radius; i < middle + radius; i++) localPower += signal[i] * signal[i];
  if (localPower < .1 * rms * rms * 2 * radius) return null;

  // Every lag compares the same amount of audio, centered between the two
  // windows. A 40 ms Hann taper limits bleed across pitch changes. Keep the
  // full weights on short analyser buffers so bass notes retain enough cycles.
  const size = Math.min(n - maxTau, Math.floor(rate * .04));
  const weight = new Float32Array(size);
  for (let i = 0; i < size; i++) weight[i] = size < rate * .03 ? 1 : 1 - Math.cos(2 * Math.PI * i / size);
  const difference = new Float32Array(maxTau + 1);
  const raw = new Float32Array(maxTau + 1);
  let running = 0, candidate = -1, best = .25;
  for (let tau = 1; tau <= maxTau; tau++) {
    const start = (n - size - tau) >> 1;
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const delta = signal[start + i] - signal[start + i + tau];
      sum += delta * delta * weight[i];
    }
    raw[tau] = sum;
    running += sum;
    difference[tau] = running > 0 ? sum * tau / running : 1;

    // Compare interpolated valley depths. A sharp minimum between samples
    // otherwise gives an unfair advantage to a longer, near-integer period.
    const t = tau - 1;
    if (t < minTau) continue;
    const a = difference[t-1], b = difference[t], c = difference[t+1];
    if (b >= a || b > c) continue;
    const depth = Math.max(0, b - (a-c)**2 / (8 * (a+c-2*b)));
    if (candidate < 0) {
      if (depth >= .15) continue;
      candidate = t;
      best = depth;
      // Stop early on a clean match. Allow for the sampling error of a
      // curved valley, especially at high notes with few samples per cycle.
      if (b <= .025 + .13 * (a+c)) break;
    } else if (depth < best * .2 && (Math.abs(t - 2*candidate) <= 2 || Math.abs(t - 3*candidate) <= 2)) {
      // A dominant second or third harmonic can hide a much stronger repeat.
      candidate = t;
      break;
    }
    if (t >= 3*candidate + 2) break;
  }
  if (candidate < 0) {
    for (let tau = minTau; tau < maxTau; tau++) {
      if (difference[tau] < best) { best = difference[tau]; candidate = tau; }
    }
    // With noise, prefer the first nearly equivalent repeat over a later
    // multiple that happened to match slightly better.
    for (let t = minTau; t < candidate; t++) {
      if (difference[t] <= best + .035 && difference[t] < difference[t-1] && difference[t] <= difference[t+1]) {
        candidate = t;
        break;
      }
    }
  }
  if (candidate < 0) return null;
  // Interpolate the raw squared difference to avoid bias from the changing
  // normalization denominator. Clarity stays on the normalized scale.
  const left = raw[candidate-1], center = raw[candidate], right = raw[candidate+1];
  const curvature = left - 2 * center + right;
  const correction = Math.abs(curvature) > 1e-10 ? Math.max(-0.5, Math.min(0.5, 0.5 * (left - right) / curvature)) : 0;
  const frequency = rate / (candidate + correction);
  if (frequency < 65 || frequency > 1200 || !Number.isFinite(frequency)) return null;
  return { frequency, midi: 69 + 12 * Math.log2(frequency / 440), rms, clarity: Math.max(0, Math.min(1, 1 - difference[candidate])) };
}

// Any pair of slider settings is a convex blend of mute, each solo and both
// stems at unity. Inspect those corners after browser decoding/resampling.
export async function stereoHeadroom(buffers, suggested = 1, active = () => {}) {
  const gain = Number.isFinite(suggested) && suggested > 0 ? Math.min(1,suggested) : 1;
  const channels = Math.max(...buffers.map(b => b.numberOfChannels));
  let peak = 0;
  for (let c = 0; c < channels; c++) {
    const [backing, voice] = buffers.map(b => b.getChannelData(Math.min(c,b.numberOfChannels-1)));
    const length = Math.max(backing.length, voice.length);
    for (let start = 0; start < length; start += 1048576) {
      const end = Math.min(length,start+1048576);
      for (let i = start; i < end; i++) {
        const a = backing[i] ?? 0, b = voice[i] ?? 0;
        peak = Math.max(peak,Math.abs(a),Math.abs(b),Math.abs(a+b));
      }
      if (!Number.isFinite(peak)) throw new Error('The decoded stems contain invalid samples.');
      if (end < length) await new Promise(resolve => setTimeout(resolve,0));
      active();
    }
  }
  return peak > .95 ? Math.min(gain,.95/peak) : gain;
}

// Keep the fractional tuning, folding the reference into one bell register.
// All the partials fit comfortably below 12 kHz, even on high-rate devices.
function rewardTone(context, midi, level, kind) {
  const rate = Math.min(context.sampleRate, 24000);
  const frequency = midiToFrequency(69 + ((midi - 69) % 12 + 12) % 12);
  const notes = {
    steady: [[1, 0, 1], [2, .014, .24]],
    rise:   [[1, 0, 1], [2, .080, .72]],
    drop:   [[2, 0, .72], [1, .080, 1]],
    run:    [[1, 0, 1], [1.5, .060, .65], [2, .120, .8]],
  }[kind];
  const length = Math.round(.24 * rate);
  const buffer = context.createBuffer(1, Math.round(notes.at(-1)[1] * rate) + length, rate);
  const samples = buffer.getChannelData(0);
  for (const [ratio, delay, weight] of notes) {
    const start = Math.round(delay * rate);
    for (let i = 0; i < length; i++) {
      const t = i / rate, phase = 2 * Math.PI * frequency * ratio * t;
      const fade = Math.min(1, t / .010, (length - 1 - i) / (.045 * rate));
      const tone = Math.sin(phase) + .075 * (level - 1) * Math.sin(3 * phase);
      samples[start + i] += weight * fade * Math.exp(-t / (.05 + .008 * level)) * tone;
    }
  }
  return normalizeChime(buffer);
}

// An accelerating sweep opens into a chiming octave. The slightly detuned
// pair at the crest beats gently as the last three higher notes ring out.
function supernovaTone(context, midi) {
  const rate = Math.min(context.sampleRate, 24000);
  const root = midiToFrequency(62 + ((midi - 62) % 12 + 12) % 12);
  const buffer = context.createBuffer(1, Math.round(1.2 * rate), rate);
  const samples = buffer.getChannelData(0);
  const step = 2 * Math.PI * root / rate;
  let phase = 0;
  for (let i = 0; i < .31 * rate; i++) {
    const u = i / (.31 * rate);
    phase += step * (1 + 3 * u * u);
    samples[i] = .18 * Math.sin(Math.PI*u)**2 * (Math.sin(phase) + .3 * Math.sin(2*phase));
  }
  // Onset (seconds), frequency ratio, weight and decay time.
  for (const [at, ratio, weight, decay] of [
    [0, 1, .86, .12], [.078, 1.5, .69, .097], [.142, 2, .7, .085],
    [.194, 3, .55, .08], [.236, 4, .38, .082],
    [.29, 2, .87, .24], [.29, 2.009, .32, .21],
    [.36, 3, .40, .16], [.47, 4, .28, .13], [.61, 6, .16, .10],
  ]) {
    const start = Math.round(at * rate);
    const length = Math.min(samples.length - start, Math.round(decay * 6 * rate));
    // Sine recurrence keeps the launch cheap on the UI thread.
    const coefficient = 2 * Math.cos(step * ratio);
    const falloff = Math.exp(-1 / (rate * decay));
    let previous = 0, current = Math.sin(step * ratio), amplitude = weight;
    for (let i = 0; i < length; i++) {
      const fade = Math.min(1, i / (.009 * rate), (length - i - 1) / (.135 * rate));
      samples[start + i] += amplitude * fade * previous;
      const next = coefficient * current - previous;
      previous = current;
      current = next;
      amplitude *= falloff;
    }
  }
  return normalizeChime(buffer);
}

// Reserve the same small peak within stereoHeadroom's 5% margin for every cue.
function normalizeChime(buffer) {
  const samples = buffer.getChannelData(0);
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  for (let i = 0; i < samples.length; i++) samples[i] *= .045 / peak;
  return buffer;
}

export class AudioEngine {
  constructor() {
    this.context = null;
    this.stream = null;
    this.analyser = null;
    this.source = null;
    this.hasMicrophone = false;
    this.pitchMode = null;
    this.pitchNode = null;
    this.pitchWorker = null;
    this.latestPitch = null;
    this.pitchReceivedAt = 0;
    this.pitchValidFrom = -Infinity;
    this.pitchWorkerBusy = false;
    this.pendingPitchFrames = [];
    this.analyserTimer = null;
    this.lastCaptureTime = -Infinity;
    this.onPitchCapture = null;
    this.microphoneVersion = 0;
    this.playing = false;
    this.volume = 0.55;
    this.vocalVolume = 0.2;
    this.preparedSong = null;
    this.preparedAudioUrls = null;
    this.stemBuffers = null;
    this.playbackGain = 1;
    this.preparation = null;
    this.audioLoader = null;
    this.loadVersion = 0;
    this.guide = true;
    this.offset = 0;
    this.startedAt = 0;
    this.playbackEnd = Infinity;
    this.nodes = new Set();
    this.reward = null;
    this.crowd = null;
    this.crowdBuffers = new Map();
    this.crowdPreparation = null;
    this.effectBus = null;
    this.timer = null;
    this.pendingEvents = [];
    this.eventIndex = 0;
    this.song = null;
  }
  async init() {
    if (!this.context) {
      const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContextClass) throw new Error('This browser does not support microphone audio. Try Chrome, Edge, or Safari.');
      this.context = new AudioContextClass({ latencyHint: 'interactive' });
      this.master = this.context.createGain();
      this.master.gain.value = 1;
      this.master.connect(this.context.destination);
      this.musicBus = this.context.createGain();
      this.musicBus.gain.value = 0.68 * this.volume;
      this.musicBus.connect(this.master);
      this.guideBus = this.context.createGain();
      this.guideBus.gain.value = this.guide ? this.volume : 0;
      this.guideBus.connect(this.master);
      this.backingBus = this.context.createGain();
      this.backingBus.gain.value = this.volume;
      this.backingBus.connect(this.master);
      this.vocalBus = this.context.createGain();
      this.vocalBus.gain.value = this.vocalVolume;
      this.vocalBus.connect(this.master);
    }
    if (this.context.state === 'suspended') await this.context.resume();
    return this;
  }
  assertMicrophoneSupported() {
    if (!globalThis.isSecureContext) throw new Error('Microphone access needs a secure HTTPS connection. Playback still works on this page.');
    if (!globalThis.navigator?.mediaDevices?.getUserMedia) throw new Error('This browser cannot access a microphone. Playback still works, or try Chrome, Edge, or Safari for pitch feedback.');
  }
  async enableMicrophone() {
    // Fail before creating or resuming audio on unsupported phone connections.
    this.assertMicrophoneSupported();
    const pendingVersion=this.microphoneVersion;
    await this.init();
    if (pendingVersion!==this.microphoneVersion) throw new DOMException('Microphone request cancelled.', 'AbortError');
    if (this.stream && this.stream.getAudioTracks().some(track => track.readyState === 'live')) return this;
    const version = ++this.microphoneVersion;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
      if (version !== this.microphoneVersion) {
        stream.getTracks().forEach(track => track.stop());
        throw new DOMException('Microphone request cancelled.', 'AbortError');
      }
      this.stream = stream;
      this.source = this.context.createMediaStreamSource(stream);
      try {
        await this._enablePitchWorker(version);
      } catch (error) {
        if (version !== this.microphoneVersion) throw error;
        // Older browsers still get a shorter analysis window without voice monitoring.
        this._enablePitchAnalyser();
      }
      if (version !== this.microphoneVersion) throw new DOMException('Microphone request cancelled.', 'AbortError');
      this.hasMicrophone = true;
      stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => {
        if (this.stream === stream) this.releaseMicrophone();
      }));
      return this;
    } catch (error) {
      // A cancelled, older request must not tear down a newer microphone session.
      if (version === this.microphoneVersion) this.releaseMicrophone();
      if (error.name === 'AbortError') throw error;
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') throw new Error('Microphone permission was blocked. Allow the microphone in your browser settings, then try again.');
      if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') throw new Error('No microphone was found. Playback still works. Connect one whenever you want pitch feedback.');
      if (error.name === 'NotReadableError') throw new Error('Your microphone is busy. Close other apps using it and try again.');
      throw new Error(error.message || 'Could not connect to your microphone. Try demo mode.');
    }
  }
  async _enablePitchWorker(version) {
    if (!this.context.audioWorklet || !globalThis.AudioWorkletNode || !globalThis.Worker) throw new Error('Audio worklets are unavailable.');
    await this.context.audioWorklet.addModule(new URL('./pitch-worklet.js', import.meta.url));
    if (version !== this.microphoneVersion) throw new DOMException('Microphone request cancelled.', 'AbortError');
    const worker = new Worker(new URL('./pitch-worker.js', import.meta.url), {type: 'module'});
    this.pitchWorker = worker;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Pitch worker did not start.')), 2500);
      worker.onmessage = event => {
        if (event.data?.type === 'ready') { clearTimeout(timeout); resolve(); }
      };
      worker.onerror = () => { clearTimeout(timeout); reject(new Error('Pitch worker could not start.')); };
    });
    if (version !== this.microphoneVersion) {
      worker.terminate();
      throw new DOMException('Microphone request cancelled.', 'AbortError');
    }
    worker.onmessage = event => {
      if (this.pitchWorker !== worker || version !== this.microphoneVersion || event.data?.type !== 'pitch') return;
      this.pitchWorkerBusy = false;
      if (this.pendingPitchFrames.length) this._queuePitchFrame(this.pendingPitchFrames.shift());
      this._acceptPitchCapture(event.data.pitch,event.data.audioTime);
    };
    worker.onerror = () => {
      if (this.pitchWorker !== worker || version !== this.microphoneVersion) return;
      // Never leave a last voiced result active if analysis stops unexpectedly.
      this._enablePitchAnalyser();
    };
    const node = new AudioWorkletNode(this.context, 'karaoke-pitch-capture', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      channelCount: 1, channelCountMode: 'explicit',
    });
    this.pitchNode = node;
    node.port.onmessage = event => {
      if (version !== this.microphoneVersion || this.pitchNode !== node || event.data?.type !== 'frame') return;
      this.soundcheck?.capture(event.data);
      this._queuePitchFrame(event.data);
    };
    this.pitchSink = this.context.createGain();
    this.pitchSink.gain.value = 0;
    // A silent output keeps capture running. Microphone samples never reach speakers.
    node.connect(this.pitchSink);
    this.pitchSink.connect(this.context.destination);
    this.source.connect(node);
    this.pitchMode = 'worklet';
  }
  _enablePitchAnalyser() {
    this.source?.disconnect();
    this._releasePitchWorker();
    this.analyser = this.context.createAnalyser();
    // Keep at least 32 ms even with a high-rate device and no AudioWorklet.
    this.analyser.fftSize = this.context.sampleRate>128000 ? 8192 : this.context.sampleRate>64000 ? 4096 : 2048;
    this.analyser.smoothingTimeConstant = 0;
    this.buffer = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);
    this.pitchMode = 'analyser';
    // Older browsers lack the worklet clock. Sample independently of rendering,
    // timestamp each actual read and leave any timer stalls unmeasured.
    this.analyserTimer = setInterval(() => {
      if (!this.hasMicrophone || this.context.state !== 'running') return;
      this.analyser.getFloatTimeDomainData(this.buffer);
      const at = this.context.currentTime - this.buffer.length / (2*this.context.sampleRate);
      this._acceptPitchCapture(detectPitch(this.buffer,this.context.sampleRate),at);
    },20);
  }
  _queuePitchFrame(frame) {
    if (!this.pitchWorker || frame.audioTime < this.pitchValidFrom) return;
    if (this.pitchWorkerBusy) {
      // A short UI stall can deliver several 20 ms captures at once. Preserve
      // their order but leave a genuine gap if the worker falls >320 ms behind.
      if (this.pendingPitchFrames.length === 16) this.pendingPitchFrames.shift();
      this.pendingPitchFrames.push(frame);
      return;
    }
    this.pitchWorkerBusy = true;
    this.pitchWorker.postMessage(frame, [frame.samples.buffer]);
  }
  _releasePitchWorker() {
    this.soundcheck?.stop();
    clearInterval(this.analyserTimer);
    this.analyserTimer = null;
    if (this.pitchNode) {
      this.pitchNode.port.onmessage = null;
      this.pitchNode.port.close();
      this.pitchNode.disconnect();
    }
    this.pitchSink?.disconnect();
    this.pitchWorker?.terminate();
    this.pitchNode = this.pitchSink = this.pitchWorker = null;
    this.clearCaptures();
    this.pitchWorkerBusy = false;
    this.pitchMode = null;
  }
  clearCaptures(validFrom = this.context?.currentTime ?? 0) {
    this.pitchValidFrom = validFrom;
    this.pendingPitchFrames.length = 0;
    this.lastCaptureTime = -Infinity;
    this.latestPitch = null;
    this.pitchReceivedAt = 0;
  }
  _acceptPitchCapture(pitch,audioTime) {
    if (!this.hasMicrophone || this.context?.state !== 'running' || !Number.isFinite(audioTime) ||
        audioTime < this.pitchValidFrom || audioTime <= this.lastCaptureTime ||
        audioTime > this.context.currentTime+.005) return;
    this.lastCaptureTime = audioTime;
    this.pitchReceivedAt = performance.now();
    this.latestPitch = Number.isFinite(pitch?.midi) ? {...pitch,audioTime} : null;
    // Unvoiced captures are observations too. Missing messages are never
    // replaced with the last observed pitch, even if the tuner still shows it.
    if (this.playing && audioTime >= this.startedAt) this.onPitchCapture?.({
      audioTime, songTime:this.offset + (audioTime-this.startedAt),
      midi:this.latestPitch?.midi ?? null
    });
  }
  pitchTailReady(end) {
    if (!this.hasMicrophone || !this.playing) return true;
    const boundary = this.startedAt + (end-this.offset);
    return this.lastCaptureTime >= boundary-.010 || this.context.currentTime >= boundary+.175;
  }
  getPitch() {
    const pitch = this.latestPitch;
    if (!this.hasMicrophone || !pitch || this.context?.state !== 'running') return null;
    const age = Math.max(this.context.currentTime-pitch.audioTime, (performance.now()-this.pitchReceivedAt)/1000);
    if (age < 0 || age > .15 || pitch.audioTime < this.pitchValidFrom) return null;
    return {...pitch,age,songTime:this.playing ? this.offset + (pitch.audioTime-this.startedAt) : null};
  }
  getTime() {
    return this.playing ? Math.min(this.playbackEnd,Math.max(this.offset, this.offset + this.context.currentTime - this.startedAt)) : this.offset;
  }
  getHeardTime() {
    if (!this.playing || !this.song?.audio) return this.getTime();
    // Bluetooth route changes may revise the estimated output time. Let the
    // cursor wait for the audio to catch up rather than highlighting twice.
    const position=this.offset+heardTime(this.context)-this.startedAt;
    this.lastHeard=Math.min(this.playbackEnd,Math.max(this.lastHeard,this.offset,position));
    return this.lastHeard;
  }
  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, Number(value) || 0));
    if (this.musicBus) this.musicBus.gain.setTargetAtTime(0.68 * this.volume, this.context.currentTime, 0.025);
    if (this.backingBus) this.backingBus.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.025);
    if (this.guideBus) this.guideBus.gain.setTargetAtTime(this.guide ? this.volume : 0, this.context.currentTime, 0.025);
  }
  setGuide(enabled) {
    this.guide = !!enabled;
    if (this.guideBus) this.guideBus.gain.setTargetAtTime(this.guide ? this.volume : 0, this.context.currentTime, 0.025);
  }
  setVocalVolume(value) {
    this.vocalVolume = Math.max(0, Math.min(1, Number(value) || 0));
    if (this.vocalBus) this.vocalBus.gain.setTargetAtTime(this.vocalVolume, this.context.currentTime, 0.025);
  }
  // Warm up local assets independently of the song. A failed clip can retry
  // on a later preparation. Never play a delayed cheer when a fetch finishes.
  async prepareCrowd() {
    const ctx = this.context;
    if (!ctx || ctx.state === 'closed') return false;
    if (this.crowdPreparation) return this.crowdPreparation;
    const clips = [[2, 'applause.mp3', .045], [3, 'cheer.mp3', .066]];
    this.crowdPreparation = Promise.all(clips.map(async ([level, file, target]) => {
      if (this.crowdBuffers.has(level)) return true;
      try {
        const response = await fetch(new URL('./crowd/' + file, import.meta.url), {mode:'same-origin'});
        if (!response.ok) return false;
        const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        if (ctx !== this.context || buffer.numberOfChannels !== 1 || buffer.duration > 3) return false;
        // Bound decoded peaks after any MP3 overshoot and browser resampling.
        const samples = buffer.getChannelData(0);
        let peak = 0;
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
        if (!Number.isFinite(peak) || !peak) return false;
        for (let i = 0; i < samples.length; i++) samples[i] *= target / peak;
        this.crowdBuffers.set(level, buffer);
        return true;
      } catch { return false; }
    })).then(ready => ready.every(Boolean)).finally(() => {
      if (this.context === ctx) this.crowdPreparation = null;
    });
    return this.crowdPreparation;
  }
  _effectOutput() {
    if (this.effectBus) return this.effectBus;
    // Simultaneous cheers and chimes share the 5% margin left by stereoHeadroom.
    // Only soften the loudest peaks. Music and the mic never enter this path.
    const ctx = this.context;
    const bus = ctx.createWaveShaper ? ctx.createWaveShaper() : ctx.createGain();
    if (ctx.createWaveShaper) {
      bus.curve = Float32Array.from({length:2049}, (_, i) => {
        const x = i / 1024 - 1;
        return Math.abs(x) <= .04 ? x : Math.sign(x) * (.04 + .008 * Math.tanh((Math.abs(x) - .04) / .008));
      });
    } else bus.gain.value = .4;
    bus.connect(this.master);
    this.effectBus = bus;
    return bus;
  }
  playCrowd({level, volume = .32} = {}) {
    const buffer = this.crowdBuffers.get(level);
    return !!buffer && this._playEffect('crowd', volume, () => buffer);
  }
  playReward({midi, level = 1, kind = 'steady', volume = .22} = {}) {
    if (this.reward?.supernova || !Number.isFinite(midi) || midi < 0 || midi > 127 || ![1, 2, 3].includes(level) ||
        !['steady', 'rise', 'drop', 'run'].includes(kind)) return false;
    return this._playEffect('reward', volume, () => rewardTone(this.context, midi, level, kind));
  }
  playSupernova({midi, volume = .22} = {}) {
    if (this.reward?.supernova) return false;
    const pitch = Number.isFinite(midi) && midi >= 0 && midi <= 127 ? midi : 69;
    // Share the chime slot and its mute/stop fade. Give the launch priority.
    if (!this._playEffect('reward', volume, () => supernovaTone(this.context, pitch))) return false;
    this.reward.supernova = true;
    return true;
  }
  _playEffect(slot, volume, makeBuffer) {
    const ctx = this.context;
    if (!this.playing || ctx?.state !== 'running' || !this.master ||
        ctx.currentTime < this.startedAt || this.getTime() >= this.playbackEnd ||
        !Number.isFinite(volume) || volume <= 0) return false;
    let source, gain;
    const cleanup = () => {
      if (this[slot]?.source === source) this[slot] = null;
      source?.disconnect();
      gain?.disconnect();
    };
    try {
      source = ctx.createBufferSource();
      source.buffer = makeBuffer();
      gain = ctx.createGain();
      gain.gain.value = Math.sqrt(Math.min(1, volume));
      source.connect(gain);
      gain.connect(this._effectOutput());
      source.onended = cleanup;
      const when = ctx.currentTime + (this[slot] ? .010 : 0);
      this._stopEffect(slot);
      source.start(when);
      this[slot] = {source, gain};
      return true;
    } catch {
      // Optional audio feedback must never interrupt a take.
      cleanup();
      return false;
    }
  }
  stopRewards() { this._stopEffect('reward'); }
  stopCrowd() { this._stopEffect('crowd'); }
  _stopEffect(slot) {
    if (!this[slot]) return;
    const {source, gain} = this[slot];
    this[slot] = null;
    try {
      const now = this.context.currentTime;
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + .010);
      source.stop(now + .010);
    } catch { source.disconnect(); gain.disconnect(); }
  }
  cancelPreparation() {
    this.loadVersion++;
    this.preparation?.abort();
    this.preparation = null;
  }
  setAudioLoader(loader = null) {
    if (loader !== null && typeof loader !== 'function') throw new TypeError('Audio loader must be a function or null.');
    if (this.song?.audio) this.releaseSong();
    else {
      this.cancelPreparation();
      this.stemBuffers = null;
      this.preparedSong = null;
      this.preparedAudioUrls = null;
    }
    this.audioLoader = loader;
  }
  releaseSong() {
    this.stop();
    this.cancelPreparation();
    for (const {oscillator, gain} of this.nodes) {
      try { oscillator.stop(this.context?.currentTime ?? 0); } catch { /* Already stopped. */ }
      oscillator.disconnect();
      gain.disconnect();
    }
    this.nodes.clear();
    this.stemBuffers = null;
    this.playbackGain = 1;
    this.preparedSong = null;
    this.preparedAudioUrls = null;
    this.song = null;
  }
  async prepareSong(song) {
    const audioUrls = song.audio ? {instrumental:song.audio.instrumental,vocals:song.audio.vocals} : null;
    const requestedVersion = this.loadVersion;
    await this.init();
    if (requestedVersion !== this.loadVersion) throw new DOMException('Song preparation cancelled.', 'AbortError');
    if (!audioUrls) return;
    if (this.preparedSong === song.id && this.stemBuffers &&
        this.preparedAudioUrls?.instrumental === audioUrls.instrumental &&
        this.preparedAudioUrls?.vocals === audioUrls.vocals) return;
    this.cancelPreparation();
    // Release the previous decoded pair before fetching/decrypting the next one.
    this.stemBuffers = null;
    this.preparedSong = null;
    this.preparedAudioUrls = null;
    const version = this.loadVersion;
    const controller = new AbortController();
    this.preparation = controller;
    const active = () => {
      if (controller.signal.aborted || version !== this.loadVersion) throw new DOMException('Song selection changed.', 'AbortError');
    };
    try {
      const buffers = await Promise.all(['instrumental', 'vocals'].map(async stem => {
        let bytes;
        if (this.audioLoader) bytes = await this.audioLoader(audioUrls[stem], {signal:controller.signal});
        else {
          const response = await fetch(audioUrls[stem], {signal:controller.signal});
          if (!response.ok) throw new Error(`Could not load the ${stem} track. Try processing the song again.`);
          bytes = await response.arrayBuffer();
        }
        active();
        const decoded = await this.context.decodeAudioData(bytes);
        active();
        return decoded;
      }));
      active();
      const gain = await stereoHeadroom(buffers,song.analysis?.playbackGain,active);
      active();
      this.playbackGain = gain;
      this.stemBuffers = buffers;
      this.preparedSong = song.id;
      this.preparedAudioUrls = audioUrls;
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      if (this.preparation === controller) this.preparation = null;
    }
  }
  /** Move both stems to an original-recording offset; paused seeks need no audio setup. */
  seek(song, offsetSeconds, transpose = 0, resume = false) {
    if (!song || !Number.isFinite(song.duration) || song.duration <= 0) throw new Error('Choose a playable song before seeking.');
    const offset = Math.max(0, Math.min(song.duration, Number(offsetSeconds) || 0));
    this.pause();
    // A scrub stops the old position immediately rather than leaving its fade audible.
    for (const {oscillator, gain} of this.nodes) {
      try { oscillator.stop(this.context.currentTime); } catch { /* Already ended. */ }
      oscillator.disconnect();
      gain.disconnect();
    }
    this.nodes.clear();
    this.song = song;
    this.offset = offset;
    this.pendingEvents = [];
    this.eventIndex = 0;
    this.clearCaptures();
    if (resume && offset < song.duration) this.scheduleSong(song, offset, transpose);
    return offset;
  }
  /** Run an unlimited microphone practice clock without scheduling any sound. */
  startPractice(offsetSeconds = 0) {
    if (!this.context) throw new Error('Call init() before starting voice practice.');
    this.pause();
    for (const {oscillator, gain} of this.nodes) {
      try { oscillator.stop(this.context.currentTime); } catch { /* Already ended. */ }
      oscillator.disconnect();
      gain.disconnect();
    }
    this.nodes.clear();
    this.song = null;
    const requested = Number(offsetSeconds);
    this.offset = Number.isFinite(requested) ? Math.max(0, requested) : 0;
    this.startedAt = this.context.currentTime;
    this.playbackEnd = Infinity;
    this.playing = true;
    this.pendingEvents = [];
    this.eventIndex = 0;
    this.clearCaptures(this.startedAt);
    return this.offset;
  }
  scheduleSong(song, offsetSeconds = 0, transpose = 0, end = song.duration) {
    if (!this.context) throw new Error('Call init() before starting playback.');
    this.pause();
    this.song = song;
    this.offset = Math.max(0, Math.min(song.duration, Number(offsetSeconds) || 0));
    this.playbackEnd = Number.isFinite(end) ? Math.max(this.offset, Math.min(song.duration,end)) : song.duration;
    this.lastHeard = this.offset;
    this.startedAt = this.context.currentTime + 0.025;
    this.clearCaptures(this.startedAt);
    this.playing = true;
    this.pendingEvents = [];
    if (song.audio) {
      if (this.preparedSong !== song.id || !this.stemBuffers) {
        this.playing = false;
        throw new Error('The audio tracks are not ready. Please try again.');
      }
      for (const [index, buffer] of this.stemBuffers.entries()) {
        if (this.offset >= buffer.duration || this.offset >= this.playbackEnd) continue;
        const source = this.context.createBufferSource();
        const gain = this.context.createGain();
        gain.gain.value = this.playbackGain;
        // An excerpt may begin or end mid-wave. Apply the same tiny fades on
        // both stems without shifting the playback clock or their balance.
        const fade = Math.min(.008,(this.playbackEnd-this.offset)/3);
        if (this.offset > 0) {
          gain.gain.setValueAtTime(0,this.startedAt);
          gain.gain.linearRampToValueAtTime(this.playbackGain,this.startedAt+fade);
        }
        if (this.playbackEnd < song.duration) {
          const endAt=this.startedAt+this.playbackEnd-this.offset;
          gain.gain.setValueAtTime(this.playbackGain,endAt-fade);
          gain.gain.linearRampToValueAtTime(0,endAt);
        }
        source.buffer = buffer;
        source.connect(gain);
        gain.connect(index === 0 ? this.backingBus : this.vocalBus);
        const entry = {oscillator: source, gain};
        this.nodes.add(entry);
        source.onended = () => { this.nodes.delete(entry); source.disconnect(); gain.disconnect(); };
        // Schedule loop ends on the same clock as both stems. The transport
        // stays alive briefly so capture centers can reach the last target.
        if (this.playbackEnd < song.duration || this.playbackEnd < buffer.duration) source.start(this.startedAt, this.offset, this.playbackEnd-this.offset);
        else source.start(this.startedAt, this.offset);
      }
      return;
    }
    const beat = 60 / song.bpm;
    const offset = this.offset;
    const transposeValue = Number(transpose) || 0;
    // Reference melody remains available when toggled during a song.
    for (const note of song.notes) {
      if (note.start + note.duration <= offset) continue;
      this.pendingEvents.push({ at: Math.max(offset, note.start), duration: note.duration - Math.max(0, offset - note.start), midi: note.midi + transposeValue, kind: 'guide' });
    }
    const pitchClasses = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
    const tonic = pitchClasses[String(song.key || 'C').split(' ')[0]] ?? 0;
    const anchor = 48 + tonic + transposeValue;
    const roots = [anchor, anchor + 5, anchor, anchor + 7];
    for (let bar = 0; bar * beat * 4 < song.duration; bar++) {
      const barStart = bar * beat * 4;
      const chordRoot = roots[bar % roots.length];
      // Soft open fifths avoid conflicting with melodic suspensions.
      for (const interval of [0, 7, 12]) {
        if (barStart + beat * 3.6 > offset) this.pendingEvents.push({ at: Math.max(offset, barStart), duration: Math.min(beat * 3.6 - Math.max(0, offset - barStart), song.duration - Math.max(offset, barStart)), midi: chordRoot - 12 + interval, kind: 'pad' });
      }
      for (let pulse = 0; pulse < 4; pulse++) {
        const at = barStart + pulse * beat;
        if (at >= offset && at < song.duration) {
          this.pendingEvents.push({ at, duration: 0.16, midi: pulse === 0 || pulse === 2 ? 36 : 48, kind: pulse === 0 || pulse === 2 ? 'kick' : 'tick' });
          this.pendingEvents.push({ at: at + beat * 0.5, duration: Math.min(beat * 0.5, song.duration - at - beat * 0.5), midi: chordRoot + (pulse % 2 ? 7 : 12), kind: 'pluck' });
        }
      }
    }
    this.pendingEvents = this.pendingEvents.filter(event => event.duration > 0 && event.at < this.playbackEnd).sort((a, b) => a.at - b.at);
    this.eventIndex = 0;
    this._pump();
    this.timer = setInterval(() => this._pump(), 40);
  }
  _pump() {
    if (!this.playing || !this.context || !this.song) return;
    const horizon = this.getTime() + 0.18;
    while (this.eventIndex < this.pendingEvents.length && this.pendingEvents[this.eventIndex].at <= horizon) {
      const event = this.pendingEvents[this.eventIndex++];
      const when = Math.max(this.context.currentTime + 0.002, this.startedAt + event.at - this.offset);
      const remaining = this.startedAt + this.playbackEnd - this.offset - when;
      if (remaining > 0) this._tone(event, when, remaining);
    }
    if (this.getTime() >= this.playbackEnd) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
  _tone(event, when, remaining) {
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    let frequency = midiToFrequency(event.midi);
    let duration = Math.max(0.03, event.duration);
    let level = 0.13;
    let attack = 0.012;
    oscillator.type = 'sine';
    if (event.kind === 'guide') {
      level = 0.25;
      duration *= 0.92;
      oscillator.type = 'triangle';
      gain.connect(this.guideBus);
    } else {
      gain.connect(this.musicBus);
      if (event.kind === 'pad') { level = 0.07; attack = 0.16; }
      if (event.kind === 'pluck') { level = 0.12; duration = Math.min(0.32, duration); }
      if (event.kind === 'kick') { frequency = 105; level = 0.24; duration = 0.14; }
      if (event.kind === 'tick') { frequency = 2400; level = 0.018; duration = 0.035; oscillator.type = 'triangle'; }
    }
    duration = Math.min(duration,remaining);
    oscillator.frequency.setValueAtTime(frequency, when);
    if (event.kind === 'kick') oscillator.frequency.exponentialRampToValueAtTime(42, when + duration);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(level, when + Math.min(attack, duration * 0.3));
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    oscillator.connect(gain);
    const entry = { oscillator, gain };
    this.nodes.add(entry);
    oscillator.onended = () => { this.nodes.delete(entry); oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(when);
    oscillator.stop(when + Math.min(duration + 0.025,remaining));
  }
  pause() {
    this.stopCrowd();
    this.stopRewards();
    if (this.playing && this.context) this.offset = Math.min(this.song?.duration ?? Infinity, this.getTime());
    this.playing = false;
    this.clearCaptures();
    clearInterval(this.timer);
    this.timer = null;
    for (const { oscillator, gain } of this.nodes) {
      try { gain.gain.cancelScheduledValues(this.context.currentTime); gain.gain.setTargetAtTime(0, this.context.currentTime, 0.01); oscillator.stop(this.context.currentTime + 0.03); } catch { /* Already ended. */ }
    }
  }
  stop() {
    this.pause();
    this.offset = 0;
    this.pendingEvents = [];
    this.eventIndex = 0;
  }
  releaseMicrophone() {
    this.stopCrowd();
    this.stopRewards();
    this.pitchValidFrom = -Infinity;
    this.microphoneVersion++;
    this._releasePitchWorker();
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.stream?.getTracks().forEach(track => track.stop());
    this.source = null;
    this.analyser = null;
    this.buffer = null;
    this.stream = null;
    this.hasMicrophone = false;
  }
  async destroy() {
    this.releaseSong();
    this.releaseMicrophone();
    if (this.context && this.context.state !== 'closed') await this.context.close();
    this.context = null;
    this.crowdPreparation = null;
    this.crowdBuffers.clear();
    this.effectBus?.disconnect();
    this.effectBus = null;
  }
}
