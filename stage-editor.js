import {parsePosition,formatPosition,validSection,lineKey,entranceLimits,displayLines} from './practice.js';
import {lyricPosition} from './lyrics.js';
import {buildChartWords} from './chart-words.js';
import {contourPitchAt} from './pitch-contour.js';
import {editPitch} from './pitch-edits.js';
import {noteName} from './audio.js';

const $ = id => document.getElementById(id);
const clamp = (n,lo,hi) => Math.max(lo,Math.min(hi,n));
const pitchTip = 'Drag across to select, then up or down to shift. ±1 moves a semitone. Saving clears this take and keeps your position.';
const lyricTip = 'Tap a word to select it. Adjust the entrance in 50 ms steps. Press Enter to save.';

function pitchAt(song,time,original=false) {
  const contour=original ? song.rawPitchContour : song.pitchContour;
  if (contour) return contourPitchAt(contour,time);
  return (original ? song.originalNotes : song.notes).find(n=>time>=n.start && time<n.start+n.duration)?.midi ?? null;
}

// A draft is isolated from the song, audio and score until Save. Work on the
// recording clock, with the display's octave applied only at the screen edge.
export class StageEditor {
  constructor({state,pause,refresh,commit,practice}) {
    this.state=state;
    this.pause=pause;
    this.refresh=refresh;
    this.commit=commit;
    this.reset();
    $('edit-pitch').onclick=()=>this.mode==='pitch' ? this.close() : this.pitch();
    $('edit-lyrics').onclick=()=>this.mode==='lyrics' ? this.close() : this.lyric();
    $('quick-undo').onclick=()=>this.undo();
    $('quick-cancel').onclick=()=>this.close();
    $('quick-editor').onsubmit=event=>{event.preventDefault();this.save();};
    $('quick-editor').oninput=()=>this.tip();
    document.addEventListener('keydown',event=>{
      if (event.key==='Escape' && this.mode && !document.querySelector('dialog[open]')) this.close();
    });
    $('line-prev').onclick=()=>this.lyric(this.index-1);
    $('line-next').onclick=()=>this.lyric(this.index+1);
    $('line-practice').onclick=()=>practice(this.index);
    for (const [id,delta] of [['line-earlier',-.05],['line-later',.05]]) {
      $(id).onclick=()=>{
        const value=parsePosition($('lyric-at').value);
        if (Number.isFinite(value)) $('lyric-at').value=formatPosition(value+delta);
        this.tip();
      };
    }
    for (const button of document.querySelectorAll('#pitch-fields [data-shift]')) {
      button.onclick=()=>this.shift((this.change.delta || 0)+Number(button.dataset.shift));
    }
    $('pitch-note').onchange=event=>this.action(event.target.value==='' ? {delta:0} : {midi:Number(event.target.value)});
    $('pitch-erase').onclick=()=>this.action(this.change.midi===null ? {delta:0} : {midi:null});
    $('quick-restore').onclick=()=>{
      if (this.mode==='pitch') this.action(this.change.delta===undefined && this.change.midi===undefined ? {delta:0} : {});
      else {
        this.fillLine(this.state().song.originalLines[this.index]);
        this.tip();
      }
    };
    for (const id of ['pitch-from','pitch-to']) $(id).oninput=()=>this.refresh();
    const chart=$('chart-wrap');
    chart.addEventListener('pointerdown',e=>this.begin(e));
    chart.addEventListener('pointermove',e=>this.move(e));
    chart.addEventListener('lostpointercapture',()=>{this.drag=null;});
    chart.addEventListener('pointercancel',()=>{this.drag=null;});
  }

  reset() {
    this.view=null;
    this.clearHistory();
    this.close();
  }
  clearHistory() {
    this.history=[];
    $('quick-undo').hidden=true;
  }
  close() {
    this.mode=this.drag=this.index=null;
    delete $('stage').dataset.edit;
    $('quick-editor').hidden=true;
    $('quick-editor').reset();
    $('quick-tip').textContent=$('line-number').textContent='';
    for (const id of ['edit-pitch','edit-lyrics']) $(id).setAttribute('aria-expanded','false');
    for (const word of document.querySelectorAll('.chart-word.editing')) word.classList.remove('editing');
    this.refresh();
  }
  open(mode) {
    this.pause();
    this.close();
    $('stage').dataset.edit=this.mode=mode;
    $('quick-editor').hidden=false;
    $('pitch-fields').hidden=mode!=='pitch';
    $('lyric-fields').hidden=mode!=='lyrics';
    $('edit-'+mode).setAttribute('aria-expanded','true');
    $('quick-save').textContent=mode==='pitch' ? 'Save pitch' : 'Save lyric';
    $('quick-restore').setAttribute('aria-pressed','false');
    this.tip();
  }
  tip(error='') {
    $('quick-tip').classList.toggle('error',!!error);
    $('quick-tip').textContent=error || (this.mode==='pitch' ? pitchTip : lyricTip);
  }
  fillLine(phrase) {
    const {edit}=this.state();
    $('lyric-draft').value=phrase.text;
    $('lyric-at').value=formatPosition(phrase.start+edit.delayMs/1000);
  }
  lyric(index,button) {
    const {song,edit,busy}=this.state();
    if (busy || !song.phrases.length) return;
    index ??= lyricPosition(song.phrases,(this.view?.time || 0)-edit.delayMs/1000).index;
    const phrase=song.phrases[index];
    if (!phrase) return;
    this.open('lyrics');
    this.index=index;
    this.fillLine(phrase);
    $('line-number').textContent=(index+1)+' / '+song.phrases.length;
    $('line-prev').disabled=index===0;
    $('line-next').disabled=index===song.phrases.length-1;
    for (const word of document.querySelectorAll('.chart-word')) word.classList.toggle('editing',Number(word.dataset.line)===index);
    const input=$('lyric-draft');
    input.focus();
    if (!button) {input.select();return;}
    // Honor repeated words and multiword slots in a timed transcript.
    let from=0;
    for (const word of buildChartWords([phrase],edit.delayMs/1000)) {
      const at=input.value.indexOf(word.text,from);
      if (at<0) break;
      from=at+word.text.length;
      if (word.start===Number(button.dataset.start)) {
        input.setSelectionRange(at,from);
        return;
      }
    }
    input.select();
  }

  pitch(at) {
    const {song,busy}=this.state();
    if (busy || song.noTrack || !this.view) return;
    const {time,offset,width,hit,speed}=this.view;
    if (at===undefined) {
      const next=song.notes.find(n=>n.start+n.duration>time && n.start<time+(width-hit)/speed);
      at=next ? Math.max(next.start,time) : time;
    }
    this.open('pitch');
    this.notes(offset);
    const note=song.notes.find(n=>n.start<=at && n.start+n.duration>at);
    const prior=this.state().edit.pitch.find(e=>at>=e.start && at<e.end);
    if (prior) this.range(prior.start,prior.end);
    else if (note && note.duration>=.12) this.range(note.start,note.start+note.duration);
    else this.range(at-.15,at+.15);
    this.shift(0);
  }
  notes(offset) {
    const select=$('pitch-note');
    if (this.noteOffset===offset) return;
    this.noteOffset=offset;
    select.replaceChildren(select.options[0]);
    for (let midi=0;midi<=127;midi++) select.add(new Option(noteName(midi+offset),String(midi)));
    if (Number.isFinite(this.change?.midi)) select.value=this.change.midi;
  }
  range(start,end) {
    const {song}=this.state();
    $('pitch-from').value=formatPosition(clamp(start,0,song.duration-.04));
    $('pitch-to').value=formatPosition(clamp(end,.04,song.duration));
    this.tip();
    this.refresh();
  }
  selection() {
    return validSection(parsePosition($('pitch-from').value),parsePosition($('pitch-to').value),this.state().song.duration,.04);
  }
  shift(delta) { this.action({delta:clamp(delta,-24,24)}); }
  action(change) {
    this.change=change;
    const {midi,delta}=change;
    const restore=delta===undefined && midi===undefined;
    $('pitch-note').value=midi ?? '';
    $('pitch-erase').setAttribute('aria-pressed',String(midi===null));
    $('quick-restore').setAttribute('aria-pressed',String(restore));
    $('shift-label').textContent=restore ? 'Restore' : midi===null ? 'Erase' :
      Number.isFinite(midi) ? noteName(midi+this.noteOffset) : (delta>0 ? '+' : '')+delta+' st';
    this.tip();
    this.refresh();
  }

  begin(event) {
    const {song,busy}=this.state();
    if (!this.view || busy || song.noTrack || !event.isPrimary || event.button!==0) return;
    const button=event.target.closest('button');
    if (button && (event.pointerType!=='touch' ||
        document.elementFromPoint(event.clientX,event.clientY)?.closest('button'))) return;
    const {hit,left,speed,time,y,offset,notePixels}=this.view;
    const rect=$('chart-wrap').getBoundingClientRect();
    const x=event.clientX-rect.left, py=event.clientY-rect.top;
    const at=time+(x-hit)/speed;
    if (x<left || py<23 || py>rect.height-10 || at<0 || at>=song.duration) return;
    const midi=pitchAt(song,at);
    if (this.mode!=='pitch' && (midi===null || Math.abs(y(midi+offset)-py)>14)) return;
    event.preventDefault();
    // Chrome can redirect a touch just outside the lyric row to a nearby
    // word. Keep that touch on the visible melody instead.
    const sel=this.mode==='pitch' && this.selection();
    // Times round to milliseconds in the fields. A second gesture on the
    // same edge pixel should move the selection the singer just made.
    if (!sel || at<sel.start-1/speed || at>sel.end+1/speed) this.pitch(at);
    $('chart-wrap').setPointerCapture(event.pointerId);
    this.drag={id:event.pointerId,at,x:event.clientX,y:event.clientY,speed,notePixels,delta:this.change.delta || 0};
  }
  move(event) {
    const drag=this.drag;
    if (!drag || drag.id!==event.pointerId) return;
    const dx=event.clientX-drag.x, dy=drag.y-event.clientY;
    if (!drag.axis && Math.max(Math.abs(dx),Math.abs(dy))>=5) drag.axis=Math.abs(dx)>Math.abs(dy) ? 'time' : 'pitch';
    if (drag.axis==='pitch') this.shift(drag.delta+Math.round(dy/drag.notePixels));
    if (drag.axis==='time') {
      const at=drag.at+dx/drag.speed;
      this.range(Math.min(drag.at,at),Math.max(drag.at,at));
    }
  }
  draw(ctx,view) {
    this.view=view;
    if (this.mode!=='pitch') return;
    const {time,hit,speed,left,width,height,y,offset}=view;
    const {song}=this.state();
    if (this.noteOffset!==offset) {this.notes(offset);this.action(this.change);}
    const sel=this.selection();
    if (!sel) return;
    const a=hit+(sel.start-time)*speed,b=hit+(sel.end-time)*speed;
    const {delta,midi}=this.change;
    const color=midi===null ? '#ffa590' : '#7fffe4';
    ctx.save();
    ctx.beginPath();ctx.rect(left,25,width-left,height-36);ctx.clip();
    ctx.fillStyle=color+'1e';ctx.fillRect(a,25,b-a,height);
    ctx.fillStyle=color;
    for (const edge of [a,b]) {
      ctx.fillRect(edge-1,25,2,height);
      ctx.fillRect(edge-4,25,8,6);
    }
    ctx.strokeStyle=color;ctx.lineWidth=3;
    ctx.beginPath();
    let previous=null;
    for (let x=Math.max(left,a);x<=Math.min(width,b);x++) {
      const source=pitchAt(song,time+(x-hit)/speed,delta===undefined && midi===undefined);
      const pitch=midi!==undefined ? midi : source===null ? null : source+delta;
      if (pitch!==null) {
        const py=y(pitch+offset);
        if (previous===null || Math.abs(pitch-previous)>3) ctx.moveTo(x,py);
        else ctx.lineTo(x,py);
      }
      previous=pitch;
    }
    ctx.stroke();
    ctx.restore();
  }

  save() {
    const {song,edit,busy}=this.state();
    if (busy || !this.mode) return;
    const key=this.mode==='pitch' ? 'pitch' : 'lines';
    let value;
    if (key==='pitch') {
      const range=this.selection();
      if (!range) return this.tip('Select at least 0.04 seconds inside the song.');
      if (edit.rests.some(r=>r.start<range.end && r.end>range.start))
        return this.tip('This selection includes a marked break. Remove it in Practice a line first.');
      if (this.change.delta===0) return this.tip('Shift the pitch, set a note, erase it or restore the original.');
      if (this.change.delta && !song.notes.some(n=>n.start<range.end && n.start+n.duration>range.start))
        return this.tip('There is no melody here. Choose Set note to add one.');
      value=editPitch(edit.pitch,{...range,...this.change},song.duration);
    } else {
      const original=song.originalLines[this.index],phrase=song.phrases[this.index];
      const text=$('lyric-draft').value.replace(/\s+/g,' ').trim();
      if (!text || text.length>240) return this.tip('Enter a lyric of up to 240 characters.');
      const requested=parsePosition($('lyric-at').value);
      const delay=edit.delayMs/1000;
      const {min,max}=entranceLimits(song.originalLines,song.phrases,this.index,song.duration,edit.delayMs);
      if (!Number.isFinite(requested)) return this.tip('Enter a start time in minutes and seconds.');
      const stamp=formatPosition(requested);
      const start=stamp===formatPosition(original.start+delay) ? original.start :
        stamp===formatPosition(phrase.start+delay) ? phrase.start : Math.round((requested-delay)*1000)/1000;
      value={...edit.lines};
      const id=lineKey(original);
      if (start===original.start && text===original.text) delete value[id];
      else {
        if (start!==phrase.start && (requested<min || requested>max))
          return this.tip('Choose an entrance between '+formatPosition(min)+' and '+formatPosition(max)+'.');
        value[id]={text,start};
        if (!displayLines(song.originalLines,value,song.duration)[this.index].corrected)
          return this.tip('Move this entrance farther from the next line.');
      }
    }
    if (JSON.stringify(value)===JSON.stringify(edit[key])) return this.tip('That already matches the saved version.');
    this.history.push({key,value:edit[key]});
    if (this.history.length>20) this.history.shift();
    $('quick-undo').hidden=false;
    this.close();
    this.commit(key,value,false);
  }
  undo() {
    if (this.state().busy || !this.history.length) return;
    this.pause();
    this.close();
    const {key,value}=this.history.pop();
    $('quick-undo').hidden=!this.history.length;
    this.commit(key,value,true);
  }
}
