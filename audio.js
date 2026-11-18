/** Browser-local pitch detection and Web Audio backing. No microphone audio is recorded or sent. */
export const midiToFrequency = midi => 440 * Math.pow(2, (midi - 69) / 12);
export function noteName(midi) {
  if (!Number.isFinite(midi)) return '—';
  const rounded = Math.round(midi);
  return ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][((rounded % 12) + 12) % 12] + (Math.floor(rounded / 12) - 1);
}

/** YIN difference detector with parabolic period refinement. midi is fractional, not rounded. */
export function detectPitch(samples, sampleRate) {
  if (!samples || samples.length < 256 || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  let power = 0;
  for (let i = 0; i < samples.length; i++) power += samples[i] * samples[i];
  const rms = Math.sqrt(power / samples.length);
  if (rms < 0.008) return null;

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
  const size = n - maxTau;
  const difference = new Float32Array(maxTau + 1);
  difference[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const delta = signal[i] - signal[i + tau];
      sum += delta * delta;
    }
    running += sum;
    difference[tau] = running > 0 ? sum * tau / running : 1;
  }
  let candidate = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (difference[tau] < 0.15) {
      while (tau + 1 <= maxTau && difference[tau + 1] < difference[tau]) tau++;
      candidate = tau;
      break;
    }
  }
  if (candidate < 0) {
    let best = 0.25;
    for (let tau = minTau; tau < maxTau; tau++) {
      if (difference[tau] < best) { best = difference[tau]; candidate = tau; }
    }
  }
  if (candidate < 0) return null;
  const left = difference[Math.max(1, candidate - 1)];
  const center = difference[candidate];
  const right = difference[Math.min(maxTau, candidate + 1)];
  const curvature = left - 2 * center + right;
  const correction = Math.abs(curvature) > 1e-10 ? Math.max(-0.5, Math.min(0.5, 0.5 * (left - right) / curvature)) : 0;
  const frequency = rate / (candidate + correction);
  if (frequency < 65 || frequency > 1200 || !Number.isFinite(frequency)) return null;
  return { frequency, midi: 69 + 12 * Math.log2(frequency / 440), rms, clarity: Math.max(0, Math.min(1, 1 - center)) };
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
    this.pendingPitchFrame = null;
    this.microphoneVersion = 0;
    this.playing = false;
    this.volume = 0.55;
    this.vocalVolume = 0.2;
    this.preparedSong = null;
    this.stemBuffers = null;
    this.preparation = null;
    this.audioLoader = null;
    this.loadVersion = 0;
    this.guide = true;
    this.offset = 0;
    this.startedAt = 0;
    this.nodes = new Set();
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
    if (!globalThis.isSecureContext) throw new Error('Singing needs a secure HTTPS connection. Listen still works on this page.');
    if (!globalThis.navigator?.mediaDevices?.getUserMedia) throw new Error('This browser cannot access a microphone. You can still use Listen, or try Chrome, Edge, or Safari.');
  }
  async enableMicrophone() {
    // Fail before creating or resuming audio on unsupported phone connections.
    this.assertMicrophoneSupported();
    await this.init();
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
      if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') throw new Error('No microphone was found. Connect one, or use demo mode.');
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
      this.latestPitch = event.data.pitch ? {...event.data.pitch, audioTime: event.data.audioTime} : null;
      this.pitchReceivedAt = performance.now();
      this.pitchWorkerBusy = false;
      if (this.pendingPitchFrame) {
        const pending = this.pendingPitchFrame;
        this.pendingPitchFrame = null;
        this._queuePitchFrame(pending);
      }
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
      if (version === this.microphoneVersion && this.pitchNode === node && event.data?.type === 'frame') this._queuePitchFrame(event.data);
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
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0;
    this.buffer = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);
    this.pitchMode = 'analyser';
  }
  _queuePitchFrame(frame) {
    if (!this.pitchWorker) return;
    if (this.pitchWorkerBusy) {
      // Keep only the newest frame if analysis falls behind, never a growing queue.
      this.pendingPitchFrame = frame;
      return;
    }
    this.pitchWorkerBusy = true;
    this.pitchWorker.postMessage(frame, [frame.samples.buffer]);
  }
  _releasePitchWorker() {
    if (this.pitchNode) {
      this.pitchNode.port.onmessage = null;
      this.pitchNode.port.close();
      this.pitchNode.disconnect();
    }
    this.pitchSink?.disconnect();
    this.pitchWorker?.terminate();
    this.pitchNode = this.pitchSink = this.pitchWorker = null;
    this.latestPitch = null;
    this.pitchWorkerBusy = false;
    this.pendingPitchFrame = null;
    this.pitchMode = null;
  }
  getPitch() {
    if (!this.hasMicrophone || this.context?.state !== 'running') return null;
    let pitch;
    if (this.pitchMode === 'worklet') {
      pitch = this.latestPitch;
      if (!pitch || !Number.isFinite(pitch.audioTime) || pitch.audioTime > this.context.currentTime + 0.005) return null;
      const age = Math.max(this.context.currentTime - pitch.audioTime, (performance.now() - this.pitchReceivedAt) / 1000);
      // Voiced frames expire across stalls, tab throttling and microphone interruption.
      if (age < 0 || age > 0.15) return null;
      pitch = {...pitch, age};
    } else if (this.analyser) {
      this.analyser.getFloatTimeDomainData(this.buffer);
      const detected = detectPitch(this.buffer, this.context.sampleRate);
      if (!detected) return null;
      const age = this.buffer.length / this.context.sampleRate / 2;
      pitch = {...detected, audioTime: this.context.currentTime - age, age};
    } else return null;
    if (pitch.audioTime < this.pitchValidFrom) return null;
    return {...pitch, songTime: this.playing ? this.offset + pitch.audioTime - this.startedAt : null};
  }
  getTime() {
    return this.playing ? Math.max(this.offset, this.offset + this.context.currentTime - this.startedAt) : this.offset;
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
    this.preparedSong = null;
    this.song = null;
  }
  async prepareSong(song) {
    const requestedVersion = this.loadVersion;
    await this.init();
    if (requestedVersion !== this.loadVersion) throw new DOMException('Song preparation cancelled.', 'AbortError');
    if (!song.audio) return;
    if (this.preparedSong === song.id && this.stemBuffers) return;
    this.cancelPreparation();
    // Release the previous decoded pair before fetching/decrypting the next one.
    this.stemBuffers = null;
    this.preparedSong = null;
    const version = this.loadVersion;
    const controller = new AbortController();
    this.preparation = controller;
    const active = () => {
      if (controller.signal.aborted || version !== this.loadVersion) throw new DOMException('Song selection changed.', 'AbortError');
    };
    try {
      const buffers = await Promise.all(['instrumental', 'vocals'].map(async stem => {
        let bytes;
        if (this.audioLoader) bytes = await this.audioLoader(song.audio[stem], {signal:controller.signal});
        else {
          const response = await fetch(song.audio[stem], {signal:controller.signal});
          if (!response.ok) throw new Error(`Could not load the ${stem} track. Try processing the song again.`);
          bytes = await response.arrayBuffer();
        }
        active();
        const decoded = await this.context.decodeAudioData(bytes);
        active();
        return decoded;
      }));
      active();
      this.stemBuffers = buffers;
      this.preparedSong = song.id;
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
    this.latestPitch = null;
    this.pitchReceivedAt = 0;
    this.pendingPitchFrame = null;
    // An in-flight worker response can still belong to the old recording position.
    this.pitchValidFrom = this.context?.currentTime ?? 0;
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
    this.playing = true;
    this.pendingEvents = [];
    this.eventIndex = 0;
    this.latestPitch = null;
    this.pitchReceivedAt = 0;
    this.pendingPitchFrame = null;
    this.pitchValidFrom = this.startedAt;
    return this.offset;
  }
  scheduleSong(song, offsetSeconds = 0, transpose = 0) {
    if (!this.context) throw new Error('Call init() before starting playback.');
    this.pause();
    this.song = song;
    this.offset = Math.max(0, Math.min(song.duration, Number(offsetSeconds) || 0));
    this.startedAt = this.context.currentTime + 0.025;
    this.playing = true;
    this.pendingEvents = [];
    if (song.audio) {
      if (this.preparedSong !== song.id || !this.stemBuffers) {
        this.playing = false;
        throw new Error('The audio tracks are not ready. Please try again.');
      }
      for (const [index, buffer] of this.stemBuffers.entries()) {
        if (this.offset >= buffer.duration) continue;
        const source = this.context.createBufferSource();
        const gain = this.context.createGain();
        source.buffer = buffer;
        source.connect(gain);
        gain.connect(index === 0 ? this.backingBus : this.vocalBus);
        const entry = {oscillator: source, gain};
        this.nodes.add(entry);
        source.onended = () => { this.nodes.delete(entry); source.disconnect(); gain.disconnect(); };
        source.start(this.startedAt, this.offset);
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
    this.pendingEvents = this.pendingEvents.filter(event => event.duration > 0 && event.at < song.duration).sort((a, b) => a.at - b.at);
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
      this._tone(event, when);
    }
    if (this.getTime() >= this.song.duration + 0.35) this.pause();
  }
  _tone(event, when) {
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
    oscillator.stop(when + duration + 0.025);
  }
  pause() {
    if (this.playing && this.context) this.offset = Math.min(this.song?.duration ?? Infinity, this.getTime());
    this.playing = false;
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
  }
}
