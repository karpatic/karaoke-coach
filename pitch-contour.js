/** Fractional reference pitch on the original recording clock. Never interpolate through rests. */
export function normalizeContour(raw, duration) {
  if (!raw || !Array.isArray(raw.frames) || !Number.isFinite(duration) || duration <= 0) return null;
  const hopSeconds = Number.isFinite(raw.hopSeconds) && raw.hopSeconds > 0 ? raw.hopSeconds : 0.02;
  const frames = [];
  let minMidi = Infinity, maxMidi = -Infinity;
  for (const frame of raw.frames) {
    if (!Number.isFinite(frame.time) || frame.time < 0 || frame.time > duration ||
        (frames.length && frame.time <= frames.at(-1).time)) continue;
    const midi = Number.isFinite(frame.midi) ? frame.midi : null;
    if (midi !== null) { minMidi = Math.min(minMidi, midi); maxMidi = Math.max(maxMidi, midi); }
    frames.push({time: frame.time, midi, confidence: Math.max(0, Math.min(1, Number(frame.confidence) || 0))});
  }
  if (!frames.length) return null;
  return {frames, hopSeconds, duration, minMidi, maxMidi};
}

export function lowerBound(frames, time) {
  let left = 0, right = frames.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (frames[middle].time < time) left = middle + 1;
    else right = middle;
  }
  return left;
}

export function contourPitchAt(contour, time) {
  if (!contour || !Number.isFinite(time) || time < 0 || time > contour.duration) return null;
  const {frames, hopSeconds} = contour;
  const index = lowerBound(frames, time);
  const a = frames[index - 1], b = frames[index];
  if (b && Math.abs(b.time - time) < 1e-7) return b.midi;
  if (!b && a && time - a.time <= hopSeconds + 1e-7) return a.midi;
  if (a && a.midi !== null && time - a.time <= hopSeconds / 2 + 1e-7 &&
      (!b || b.midi === null || b.time - a.time > hopSeconds * 1.5)) return a.midi;
  if (b && b.midi !== null && b.time - time <= hopSeconds / 2 + 1e-7 &&
      (!a || a.midi === null || b.time - a.time > hopSeconds * 1.5)) return b.midi;
  if (!a || !b || a.midi === null || b.midi === null || b.time - a.time > hopSeconds * 1.5) return null;
  // An abrupt octave change must not turn into an invented glide.
  if (Math.abs(b.midi - a.midi) > 3) return time - a.time < b.time - time ? a.midi : b.midi;
  return a.midi + (b.midi - a.midi) * (time - a.time) / (b.time - a.time);
}

export function contourSegments(contour, start, end) {
  if (!contour) return [];
  const {frames, hopSeconds} = contour;
  const segments = [];
  let segment = null, previous = null;
  const first = Math.max(0, lowerBound(frames, start) - 1);
  const last = Math.min(frames.length, lowerBound(frames, end) + 1);
  for (let index = first; index < last; index++) {
    const frame = frames[index];
    if (frame.midi === null) { segment = previous = null; continue; }
    if (!previous || frame.time - previous.time > hopSeconds * 1.5 || Math.abs(frame.midi - previous.midi) > 3) {
      segment = [];
      segments.push(segment);
    }
    segment.push(frame);
    previous = frame;
  }
  return segments;
}

/** Note groups retain short voiced runs for scoring; the graph still uses fractional frames. */
export function contourNotes(contour, words = []) {
  if (!Array.isArray(words)) words = [];
  const notes = [];
  for (let index = 0; index < contour.frames.length; index++) {
    const frame = contour.frames[index];
    if (frame.midi === null) continue;
    const start = Math.max(0, frame.time - contour.hopSeconds / 2);
    const end = index === contour.frames.length - 1 ? contour.duration : Math.min(contour.duration, frame.time + contour.hopSeconds / 2);
    if (end <= start) continue;
    const midi = Math.round(frame.midi);
    const previous = notes.at(-1);
    if (previous && previous.midi === midi && Math.abs(start - previous.start - previous.duration) < 1e-6) {
      previous.duration = end - previous.start;
    } else {
      const word = words.find(word => word.start <= frame.time && frame.time < word.end);
      notes.push({start, duration: end - start, midi, lyric: word?.text || ''});
    }
  }
  return notes;
}
