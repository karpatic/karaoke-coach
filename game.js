export const TOLERANCE = {easy: 1, normal: 0.65, hard: 0.35};

export function alignPitch(midi, target, octaveFriendly) {
  if (!Number.isFinite(midi)) return null;
  return octaveFriendly ? midi + 12 * Math.round((target - midi) / 12) : midi;
}

// Integrate the exact overlap with each note, so scoring is independent of frame rate.
// No pitch means no points. A note counts toward the streak after 45% of it is matched.
export function scoreInterval(notes, held, previousTime, time, midi, tolerance, octaveFriendly, reference = null) {
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    const overlap = Math.min(time, note.start + note.duration) - Math.max(previousTime, note.start);
    if (overlap <= 0) continue;
    if (reference) {
      const left = Math.max(previousTime, note.start), right = Math.min(time, note.start + note.duration);
      // Compare against the fractional curve in short slices, retaining note groups for streaks.
      const count = Math.max(1, Math.ceil((right - left) / 0.01));
      const step = (right - left) / count;
      for (let frame = 0; frame < count; frame++) {
        const target = reference(left + (frame + 0.5) * step);
        if (!Number.isFinite(target)) continue;
        const adjusted = alignPitch(midi, target, octaveFriendly);
        if (adjusted !== null && Math.abs(adjusted - target) <= tolerance) held[i] += step;
      }
    } else {
      const adjusted = alignPitch(midi, note.midi, octaveFriendly);
      if (adjusted !== null && Math.abs(adjusted - note.midi) <= tolerance) held[i] += overlap;
    }
  }
}

export function summarize(notes, held, time = Infinity) {
  const total = notes.reduce((sum, note) => sum + note.duration, 0);
  const earned = held.reduce((sum, value, i) => sum + Math.min(notes[i].duration, value), 0);
  let streak = 0, bestStreak = 0, hitNotes = 0;
  for (let i = 0; i < notes.length; i++) {
    if (notes[i].start + notes[i].duration > time) break;
    if (held[i] >= notes[i].duration * 0.45) { streak++; hitNotes++; bestStreak = Math.max(streak, bestStreak); }
    else streak = 0;
  }
  return {score: Math.min(10000, Math.round(total ? earned / total * 10000 : 0)), accuracy: Math.min(100, Math.round(total ? earned / total * 100 : 0)), streak, bestStreak, hitNotes};
}
