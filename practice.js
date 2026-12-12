/** All times in the editor use the original recording clock. Edits never change the source. */
export const separatorNames = Object.freeze({kim:'Kim', viperx:'ViperX', htdemucs_ft:'Demucs FT', 'sam-audio':'SAM Audio'});

export function isPreparedSong(track) {
  const info = track?.analysis;
  const engine = String(info?.separationEngine || '').toLowerCase();
  return engine === 'sam-audio' || /^facebook\/sam-audio(?:-|$)/i.test(String(info?.separation || '').trim()) ||
    info?.preparedStereo === true && ['htdemucs_ft','kim','viperx'].includes(engine);
}

export function guideName(track) {
  const id = track?.analysis?.guideVocalModel || track?.analysis?.separationEngine;
  return Object.hasOwn(separatorNames,id) ? separatorNames[id] : 'Guide vocal';
}

export const uploadSeparators = Object.freeze({kim:'Kim · MelBand',viperx:'ViperX · 1297',htdemucs_ft:'Demucs FT'});

export function chooseSeparator(available, preference) {
  const options = Object.keys(uploadSeparators).filter(id => available?.[id]?.ready === true);
  return options.includes(preference) ? preference : options[0] || '';
}

export function parsePosition(input) {
  const match = /^(?:(\d{1,3}):)?(\d+(?:[.,]\d{1,3})?)$/.exec(String(input).trim());
  if (!match) return NaN;
  const seconds = Number(match[2].replace(',','.'));
  return match[1] === undefined ? seconds : seconds < 60 ? (Number(match[1])*60000+Math.round(seconds*1000))/1000 : NaN;
}

export function formatPosition(seconds) {
  const ms = Math.round(Math.max(0,seconds)*1000);
  const fraction = String(ms%1000).padStart(3,'0').replace(/0+$/,'');
  return Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+(fraction ? '.'+fraction : '');
}

export function validSection(start, end, duration, minimum = .25) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > duration+.00051) return null;
  end = Math.min(end,duration);
  return end - start >= minimum - 1e-8 ? {start,end} : null;
}

export function lineSection(phrase, delayMs, duration) {
  const start = Math.max(0,Math.min(phrase.start+delayMs/1000,duration-.5));
  const end = Math.min(duration,Math.max(start+.5,phrase.end+delayMs/1000));
  return {start,end};
}

export function practiceOrigin(section) { return section ? Math.max(0,section.start-(section.leadIn ? 2 : 0)) : 0; }

export function readEdits(track, saved) {
  const suggested = track.analysis?.alignment === 'native' ? 200 : 0;
  const delayMs = Number.isInteger(saved?.delayMs) && Math.abs(saved.delayMs) <= 3000 ? saved.delayMs : suggested;
  const rests = Array.isArray(saved?.rests)
    ? saved.rests.slice(0,100).map(rest=>validSection(rest?.start,rest?.end,track.duration)).filter(Boolean) : [];
  const lines = saved?.lines && typeof saved.lines==='object' && !Array.isArray(saved.lines) ? saved.lines : {};
  return {delayMs,rests,lines,explicitDelay:Number.isInteger(saved?.delayMs) && Math.abs(saved.delayMs)<=3000};
}

export function withinRest(rests, at) {
  return rests?.some(({start,end}) => start <= at && at < end) || false;
}

// Apply the mask before smoothing so a suppressed note cannot bend its neighbors.
export function maskContour(contour, rests) {
  if (!rests?.length || !contour) return contour;
  const frames = contour.frames.map(frame=>withinRest(rests,frame.time) ? {...frame,midi:null,confidence:0} : frame);
  let minMidi=Infinity, maxMidi=-Infinity;
  for (const frame of frames) if (frame.midi !== null) {
    minMidi=Math.min(minMidi,frame.midi);
    maxMidi=Math.max(maxMidi,frame.midi);
  }
  return {...contour,frames,minMidi,maxMidi};
}

export function maskNotes(notes, rests) {
  if (!rests?.length) return notes;
  let result = notes;
  for (const {start,end} of rests) {
    result = result.flatMap(note => {
      const stop = note.start + note.duration;
      if (note.start >= end || stop <= start) return [note];
      const pieces=[];
      if (note.start < start) pieces.push({...note,duration:start-note.start});
      if (stop > end) pieces.push({...note,start:end,duration:stop-end});
      return pieces;
    });
  }
  return result;
}

// Candidate rests are for human review only. A gap in the text alone says nothing
// about vocal presence. Only offer gaps with actual guide targets to check.
export function reviewGaps(phrases, notes, duration) {
  if (!phrases.length) return [];
  let previous = 0;
  const gaps=[];
  for (const phrase of [...phrases,{start:duration,end:duration}]) {
    const start = previous + .64, end = phrase.start - .64;
    previous = Math.max(previous,phrase.end);
    if (end-start < 1.92) continue;
    let pitched=0;
    for (const note of notes) pitched+=Math.max(0,Math.min(end,note.start+note.duration)-Math.max(start,note.start));
    if (pitched >= .5) gaps.push({start,end,pitched});
  }
  return gaps.sort((a,b)=>b.pitched-a.pitched).slice(0,3);
}

// Avoid flashing fragments or suggesting word-level precision on incomplete lines.
export function wordTimingUsable(phrase, minimumDuration = .035) {
  const words = phrase.words;
  if (!words?.length) return false;
  const compact = value => value.replace(/\s+/g,'').normalize();
  return compact(words.map(word=>word.text).join('')) === compact(phrase.text) &&
    words.every((word,i) => word.end-word.start >= minimumDuration && word.start >= phrase.start-.02 &&
      word.end <= phrase.end+.02 && (!i || word.start >= words[i-1].end-.02));
}

// Short orphan words make both singing and looping difficult. Combine them
// visually only. All original words, clocks, and source metadata stay intact.
export function groupLines(phrases) {
  const lines=phrases.map(phrase=>({...phrase}));
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    if (line.words?.length!==1 || !wordTimingUsable(line)) continue;
    const candidates=[];
    for (const j of [i-1,i+1]) {
      if (!lines[j] || !wordTimingUsable(lines[j])) continue;
      const first=Math.min(i,j), a=lines[first], b=lines[first+1];
      const gap=b.start-a.end;
      if (gap<-.04 || gap>.35 || b.end-a.start>5.5 || a.words.length+b.words.length>8 ||
          a.text.length+b.text.length+1>48 || /[.!?。？！]$/.test(a.text.trim())) continue;
      candidates.push({first,gap:Math.abs(gap),a,b});
    }
    if (!candidates.length) continue;
    const {first,a,b}=candidates.sort((left,right)=>left.gap-right.gap)[0];
    lines.splice(first,2,{...a,end:b.end,text:a.text+' '+b.text,words:[...a.words,...b.words]});
    i=first;
  }
  return lines;
}

export function lineKey(line) { return [line.start,line.end].join('/'); }

// Keep the original timestamp pair as the stable key, even after several edits.
// A neighbor can be restored independently without reversing the order of cues.
export function entranceLimits(original,shown,i,duration,delayMs=0) {
  const delay=delayMs/1000;
  const min=i>0 ? Math.max(original[i-1].start,shown[i-1].start)+.04+delay : delay;
  const next=original[i+1];
  const end=Math.min(duration,next ? Math.min(next.start,shown[i+1].start) : duration)+delay;
  return {min:Math.max(0,Math.ceil(min*1000-1e-6)/1000),
    max:Math.floor(Math.min(duration-.5,end-.04)*1000+1e-6)/1000};
}

// Keep a correction on the original word clock only when the slots still
// line up. One timestamp can cover several words in an imported transcript.
function correctedWords(line,{start,text}) {
  if (!wordTimingUsable(line) || start+.035>line.words[0].end) return [];
  let words=line.words;
  if (text!==line.text) {
    const split=value=>value.trim().split(/\s+/);
    const original=split(line.text), replacement=split(text);
    const groups=words.map(word=>split(word.text));
    if (original.length!==replacement.length ||
        groups.flat().join(' ').normalize()!==original.join(' ').normalize()) return [];

    // Punctuation, capitalization and accents can change without a retake.
    // For a longer line, require a recognizable word in the same position.
    const key=token=>token.toUpperCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu,'');
    const before=original.map(key), after=replacement.map(key);
    if (before.some((word,i)=>!!word!==!!after[i]) ||
        (before.length>1 && !before.some((word,i)=>word && word===after[i]))) return [];
    let offset=0;
    words=words.map((word,i)=>{
      const end=offset+groups[i].length;
      const text=replacement.slice(offset,end).join(' ');
      offset=end;
      return {...word,text};
    });
  }
  return start===line.start ? words : [{...words[0],start},...words.slice(1)];
}

export function displayLines(original,changes,duration=Infinity) {
  const lines=[];
  for (const [i,line] of original.entries()) {
    const entry=changes?.[lineKey(line)];
    let current={...line};
    if (entry && typeof entry.text==='string' && entry.text.trim() && entry.text.length<=240 &&
        Number.isFinite(entry.start) && entry.start>=0 &&
        (!i || entry.start>=Math.max(original[i-1].start,lines[i-1].start)+.04-1e-6) &&
        entry.start<=Math.min(original[i+1]?.start??duration,duration)-.04+1e-6) {
      const length=Math.max(.25,line.end-line.start);
      const end=entry.start+.04<=line.end ? line.end : Math.min(duration,entry.start+length);
      current={...line,start:entry.start,end,text:entry.text,corrected:true,words:correctedWords(line,entry)};
    }
    lines.push(current);
  }
  for (const [i,line] of lines.entries()) {
    const next=lines[i+1];
    if (next && (next.corrected || line.corrected) && next.start<line.end) line.end=next.start;
    line.timed=wordTimingUsable(line);
  }
  return lines;
}

// A long first word following a pause is worth listening to. Held vowels
// also meet this rule, so this is never used to move an entrance automatically.
export function checkEntrance(lines,i) {
  const line=lines[i], first=line?.words?.[0];
  if (!first || line.corrected) return false;
  const gap=line.start-(lines[i-1]?.end ?? 0);
  return gap>=.5 && (first.end-first.start>=.8-1e-6 || !!first.alignmentWarning);
}

export function softLevel(volume) { return Math.round(volume*20/55); }

// Offer a draft only when a long native word follows a pause and pitch onset
// comes substantially later. Unvoiced consonants can precede periodic singing.
// Keep a lead and a usable word, and never overwrite a user's timing.
export function suggestedEntrance(track,i,edits) {
  const line=track.phrases[i];
  const frames=track.rawPitchContour?.frames;
  const first=line?.words?.[0];
  if (track.analysis?.alignment!=='native' || edits.explicitDelay || !frames ||
      !line?.timed || line.corrected || !checkEntrance(track.phrases,i) ||
      first.end-first.start<.8-1e-6) return null;
  const start=first.start+edits.delayMs/1000, end=first.end+edits.delayMs/1000;
  if(start<.20||end>track.duration-.20||
     edits.rests.some(rest=>rest.start<end && rest.end>start-.08))return null;
  let voice=0,previous=-Infinity;
  for(const frame of frames) {
    if(frame.time<start-.08-1e-6)continue;
    if(frame.time>end+1e-6)break;
    if(!Number.isFinite(frame.midi)){voice=0;continue;}
    if(frame.time<start+.25-1e-6)return null;
    if(frame.time-previous>.025)voice=0;
    previous=frame.time;
    if(++voice===4) {
      const onset=frame.time-.06;
      if(onset>end-.08+1e-6)return null;
      const at=Math.min(start+.8,onset-.06,end-.14);
      return at>=start+.15 ? Math.round(at*1000)/1000 : null;
    }
  }
  return null;
}
