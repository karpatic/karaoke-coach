// Half-open intervals on the original recording clock. Store corrections, never
// the smoothed result, so a difficulty change can start from the same source.
const EPSILON = 1e-8;
const MAX_SHIFT = 24;
const clampMidi = value => Math.max(0,Math.min(127,value));

function validEdit(value,duration,allowRestore=false) {
  if (!value || !Number.isFinite(duration) || duration<=0) return null;
  const {start,end,delta,midi}=value;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start<0 || end>duration || end<=start) return null;
  if (Object.hasOwn(value,'delta')) {
    if (Object.hasOwn(value,'midi') || !Number.isInteger(delta) || !delta || Math.abs(delta)>MAX_SHIFT) return null;
    return {start,end,delta};
  }
  if (Object.hasOwn(value,'midi')) {
    if (midi!==null && !(Number.isInteger(midi) && midi>=0 && midi<=127)) return null;
    return {start,end,midi};
  }
  return allowRestore && Object.keys(value).length===2 ? {start,end} : null;
}

function append(result,start,end,value) {
  if (!value || start>=end || value.delta===0) return;
  const previous=result.at(-1);
  if (previous && previous.end===start && previous.delta===value.delta && previous.midi===value.midi) {
    previous.end=end;
  } else if (value.delta!==undefined) {
    result.push({start,end,delta:value.delta});
  } else if (value.midi!==undefined) {
    result.push({start,end,midi:value.midi});
  }
}

export function readPitchEdits(raw,duration) {
  if (!Array.isArray(raw)) return [];
  const result=[];
  // Saved intervals represent final values. Never add an overlapping saved
  // shift twice. Preserve short fragments left by splitting a longer edit.
  const valid=raw.map(value=>validEdit(value,duration)).filter(Boolean).sort((a,b)=>a.start-b.start);
  for (const edit of valid) {
    append(result,Math.max(edit.start,result.at(-1)?.end ?? 0),edit.end,edit);
  }
  return result;
}

function shifted(previous,delta) {
  if (previous?.midi!==undefined) {
    return {midi:previous.midi===null ? null : clampMidi(previous.midi+delta)};
  }
  return {delta:Math.min(MAX_SHIFT,Math.max(-MAX_SHIFT,(previous?.delta ?? 0)+delta))};
}

// A shift is relative to what the singer currently sees. Setting a note,
// removing it (midi:null), or restoring the source (no value) is absolute.
export function editPitch(existing,change,duration) {
  const edits=readPitchEdits(existing,duration);
  const next=validEdit(change,duration,true);
  if (!next || next.end-next.start<.04-EPSILON) return edits;
  const cuts=[next.start,next.end,...edits.flatMap(edit=>[edit.start,edit.end])].sort((a,b)=>a-b);
  const result=[];
  let index=0;
  for (let i=1;i<cuts.length;i++) {
    const start=cuts[i-1],end=cuts[i];
    if (start===end) continue;
    while (edits[index]?.end<=start) index++;
    const previous=edits[index]?.start<=start ? edits[index] : null;
    if (start<next.start || start>=next.end) append(result,start,end,previous);
    else append(result,start,end,next.delta ? shifted(previous,next.delta) : next);
  }
  return result;
}

// Native guides mark every unvoiced frame null. A sparse imported guide may
// omit frames entirely. Supply missing ticks only for explicit replacements.
function replacementFrames({frames,hopSeconds:hop,duration},edits) {
  // A corrupt hop must not trigger an unbounded allocation. A 15-minute
  // upload at the native 20 ms hop is only 45,000 ticks.
  if (!(hop>0 && duration/hop<=1e6)) return frames;
  const extra=[];
  const origin=frames[0]?.time ?? 0;
  let index=0;
  for (const {start,end,midi} of edits) {
    if (!Number.isFinite(midi)) continue;
    const first=Math.ceil((start-origin-EPSILON)/hop);
    const limit=Math.ceil((end-origin-EPSILON)/hop);
    for (let tick=first;tick<limit;tick++) {
      const time=Math.round((origin+tick*hop)*1e6)/1e6;
      while (frames[index]?.time<time-hop/2) index++;
      if (frames[index]?.time<=time+hop/2) continue;
      extra.push({time,midi:null,confidence:0});
    }
  }
  if (!extra.length) return frames;
  // contourNotes extends the final frame to the end of the recording.
  const last=extra.at(-1).time;
  if (last>frames.at(-1)?.time && last+hop<duration) {
    extra.push({time:last+hop,midi:null,confidence:0});
  }
  return [...frames,...extra].sort((a,b)=>a.time-b.time);
}

export function applyPitchContour(raw,edits) {
  if (!raw || !edits?.length) return raw;
  let index=0,minMidi=Infinity,maxMidi=-Infinity;
  const frames=replacementFrames(raw,edits).map(frame=>{
    while (edits[index]?.end<=frame.time) index++;
    const edit=edits[index];
    let current=frame;
    if (edit && edit.start<=frame.time) {
      if (edit.midi!==undefined) current={...frame,midi:edit.midi,confidence:edit.midi===null ? 0 : 1};
      else if (frame.midi!==null) current={...frame,midi:clampMidi(frame.midi+edit.delta)};
    }
    if (current.midi!==null) {
      minMidi=Math.min(minMidi,current.midi);
      maxMidi=Math.max(maxMidi,current.midi);
    }
    return current;
  });
  return {...raw,frames,minMidi,maxMidi};
}

// Legacy songs have bars instead of a frame clock. Only shift existing
// material. A replacement spans the whole selection, including any silence.
export function applyPitchNotes(notes,edits) {
  if (!edits?.length) return notes;
  const result=[];
  let index=0;
  for (const note of notes) {
    const end=note.start+note.duration;
    let start=note.start;
    while (edits[index]?.end<=start+EPSILON) index++;
    for (let i=index;i<edits.length && edits[i].start<end-EPSILON;i++) {
      const edit=edits[i];
      if (start<edit.start-EPSILON) result.push({...note,start,duration:edit.start-start});
      start=Math.max(start,edit.start);
      const stop=Math.min(end,edit.end);
      if (edit.delta) result.push({...note,start,duration:stop-start,midi:clampMidi(note.midi+edit.delta)});
      start=stop;
    }
    if (end>start+EPSILON) result.push(start===note.start ? note : {...note,start,duration:end-start});
  }
  for (const {start,end,midi} of edits) {
    if (Number.isFinite(midi)) result.push({start,duration:end-start,midi,lyric:''});
  }
  return result.sort((a,b)=>a.start-b.start);
}
