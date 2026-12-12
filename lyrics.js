/** Shared timestamp logic for uploaded lyrics and the stage. Times are original-track seconds. */
export function publishedLyricsReference(raw) {
  if (!raw || typeof raw.url !== 'string') return null;
  try {
    const url = new URL(raw.url);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return {url:url.href,provider:String(raw.provider || url.hostname),requiresSignIn:raw.requiresSignIn === true};
  } catch { return null; }
}

export function normalizeSong(raw) {
  if (!raw || typeof raw.id !== 'string' || !Number.isFinite(raw.duration) || raw.duration <= 0) return null;
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).filter(note =>
    Number.isFinite(note.start) && Number.isFinite(note.duration) && note.duration > 0 &&
    Number.isFinite(note.midi) && note.start >= 0 && note.start < raw.duration)
    .map(note => ({...note, lyric: typeof note.lyric === 'string' ? note.lyric : ''}))
    .sort((a,b) => a.start-b.start);
  const validWord = word => word && Number.isFinite(word.start) && Number.isFinite(word.end) &&
    word.end >= word.start && typeof word.text === 'string';
  const sameText = value => value.trim().replace(/\s+/g,' ');
  const suppliedPhrases = Array.isArray(raw.phrases) && raw.phrases.length ? raw.phrases : Array.isArray(raw.lyrics) ? raw.lyrics : [];
  const flatWords = (Array.isArray(raw.words) ? raw.words : []).filter(validWord).sort((a,b)=>a.start-b.start);
  const phrases = suppliedPhrases.filter(phrase => phrase &&
    Number.isFinite(phrase.start) && Number.isFinite(phrase.end) && phrase.end > phrase.start && typeof phrase.text === 'string')
    .map(phrase => {
      if (Array.isArray(phrase.words) && phrase.words.length) return {...phrase,words:phrase.words.filter(validWord)};
      // Use a flat-word fallback only when it covers the complete line on the
      // same clock. Partial/incompatible alignments must not hide phrase text.
      const candidates = flatWords.filter(word=>word.start >= phrase.start && word.end <= phrase.end);
      const words = candidates.length && sameText(candidates.map(word=>word.text.trim()).join(' ')) === sameText(phrase.text) ? candidates : [];
      return {...phrase,words};
    })
    .sort((a,b) => a.start-b.start);
  return {...raw, title: String(raw.title || 'Untitled upload'), artist: String(raw.artist || 'Your upload'),
    bpm: Number.isFinite(raw.bpm) && raw.bpm > 0 ? raw.bpm : 100, notes, phrases, imported: true};
}

export function lyricPosition(phrases, time, active = true) {
  if (!phrases.length) return {index: -1, word: -1, before: true};
  let index = phrases.findIndex(phrase => time >= phrase.start && time < phrase.end);
  // During instrumental gaps show the upcoming line; never keep singing the previous one.
  if (index < 0) index = phrases.findIndex(phrase => phrase.start > time);
  if (index < 0) index = phrases.length-1;
  const phrase = phrases[index];
  const before = !active || time < phrase.start;
  const words = phrase.words || [];
  let word = -1;
  if (!before) word = words.findIndex(item => time >= item.start && time < item.end);
  return {index, word, before};
}
