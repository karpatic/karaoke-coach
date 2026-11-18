/** Browser-local pitch analysis. Only small pitch/timing results return to the UI. */
import {detectPitch} from './audio.js';

self.onmessage = event => {
  const frame = event.data;
  if (frame?.type !== 'frame' || !(frame.samples instanceof Float32Array)) return;
  const pitch = detectPitch(frame.samples, frame.sampleRate);
  self.postMessage({type: 'pitch', pitch, audioTime: frame.audioTime});
};
self.postMessage({type: 'ready'});
