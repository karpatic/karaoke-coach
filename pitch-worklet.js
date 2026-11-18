/** Capture only. Pitch DSP runs in pitch-worker.js, outside the audio rendering thread. */
class KaraokePitchCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rate = 16000;
    this.samples = new Float32Array(1024);
    this.writeIndex = 0;
    this.count = 0;
    this.hop = 0;
    this.phase = 0;
    this.sum = 0;
    this.inputCount = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      // Average each native-rate interval before downsampling; no YIN work here.
      this.sum += input[i];
      this.inputCount++;
      this.phase += this.rate;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.samples[this.writeIndex] = this.sum / this.inputCount;
      this.sum = 0;
      this.inputCount = 0;
      this.writeIndex = (this.writeIndex + 1) % this.samples.length;
      this.count = Math.min(this.samples.length, this.count + 1);
      this.hop++;
      if (this.count < this.samples.length || this.hop < 320) continue;
      this.hop = 0;
      const frame = new Float32Array(this.samples.length);
      const tail = this.samples.subarray(this.writeIndex);
      frame.set(tail);
      frame.set(this.samples.subarray(0, this.writeIndex), tail.length);
      this.port.postMessage({type: 'frame', samples: frame, sampleRate: this.rate,
        audioTime: currentTime + (i + 1) / sampleRate - this.samples.length / (2 * this.rate)}, [frame.buffer]);
    }
    // Outputs stay silent, avoiding microphone monitoring or acoustic feedback.
    return true;
  }
}
registerProcessor('karaoke-pitch-capture', KaraokePitchCapture);
