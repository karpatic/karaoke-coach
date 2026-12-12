import {wordTimingUsable} from './practice.js';

// When there is no reliable word timing, use the phrase clock. Split that
// interval for display only, without changing the stored lyrics or score.
export function buildChartWords(phrases, delaySeconds = 0) {
  const words = [];
  for (const [line, phrase] of phrases.entries()) {
    const {start, end} = phrase;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const add = (text, a, b) => {
      if (text.trim()) words.push({text:text.trim(), start:a+delaySeconds, end:b+delaySeconds, line});
    };
    // Short consonants still have a useful position, even below the editor's
    // 35 ms threshold for tapping a new entrance.
    if (wordTimingUsable(phrase, .001)) {
      for (const word of phrase.words) add(word.text, word.start, word.end);
    } else {
      const parts = phrase.text.trim().split(/\s+/);
      const weights = parts.map(text => Math.sqrt(text.length));
      const total = weights.reduce((a,b) => a+b, 0);
      let at = start;
      for (const [i, text] of parts.entries()) {
        const until = i === parts.length-1 ? end : at + (end-start)*weights[i]/total;
        add(text, at, until);
        at = until;
      }
    }
  }
  return words.sort((a,b) => a.start-b.start);
}

export function layoutWords(words, {speed, measure, maxWidth = Infinity}) {
  return words.map(word => {
    const natural = Math.ceil(measure(word.text))+6;
    const scale = Math.max(.7,Math.min(1,maxWidth/natural));
    return {...word, x:(word.start+word.end)*.5*speed, width:natural*scale, scale};
  });
}

// Keep the whole word inside the phone's readable area through release.
// A wide word can reach the fade even on a relatively short note.
export function wordX(word, time, hit, left, speed, width) {
  const x = word.x+hit-time*speed;
  if (((word.end-word.start)*speed+word.width)/2 <= hit-left-13) return x;
  const min = Math.min(hit,left+word.width/2+13) + Math.min(0,word.end-time)*speed;
  const max = Math.max(hit,width-word.width/2-18) + Math.max(0,word.start-time)*speed;
  return Math.max(min, Math.min(x,max));
}

// Project at the guide speed first. If two words at the playhead need
// more room, share it in proportion to the time between their centers.
// Each center still crosses the hit line at its own timestamp. Push only
// overlapping neighbors outward, preserving the gaps between phrases.
export function rowPositions(words, time, hit, left, speed, width) {
  const x = words.map(word => wordX(word,time,hit,left,speed,width));
  let next = x.findIndex(center => center >= hit);
  if (next < 0) next = words.length;
  const gap = i => (words[i-1].width+words[i].width)/2;
  if (next > 0 && next < words.length) {
    const span = x[next]-x[next-1];
    const distance = gap(next);
    if (span < distance) {
      // A close neighbor must not force the final letters off a narrow
      // screen before release. Ease that limit away by the next center.
      const prior = words[next-1];
      const until = (words[next].start+words[next].end)/2-prior.end;
      const released = Math.max(0,Math.min(1,(time-prior.end)/Math.max(.001,until)));
      const space = Math.max(0,hit-left-prior.width/2-6);
      const fraction = Math.min((hit-x[next-1])/span,space/distance+released);
      x[next-1] = hit-fraction*distance;
      x[next] = x[next-1]+distance;
    }
  }
  for (let i=next-2;i>=0;i--) x[i] = Math.min(x[i],x[i+1]-gap(i+1));
  for (let i=next+1;i<x.length;i++) x[i] = Math.max(x[i],x[i-1]+gap(i));
  return x;
}

export class ChartWords {
  constructor(layer) {
    this.layer = layer;
    this.visible = new Map();
    this.clear();
  }

  clear() {
    this.geometry = null;
    this.words = [];
    this.visible.clear();
    this.layer.replaceChildren();
  }

  render(ctx, song, {time, delay, hit, left, speed, width, section, preview}) {
    if (!song.phrases.length) return;
    const geometry = [song.phrases, delay, width, speed, section?.start, section?.end];
    if (!this.geometry || geometry.some((value,i) => value!==this.geometry[i])) {
      this.clear();
      this.geometry = geometry;
      const size = Math.max(15, Math.min(22, Math.round(width*.015)));
      this.layer.style.fontSize = size+'px';
      ctx.save();
      ctx.font = '650 '+size+'px "DM Sans",sans-serif';
      const words = buildChartWords(song.phrases,delay).filter(word =>
        !section || (word.end>section.start && word.start<section.end));
      this.words = layoutWords(words,{speed, measure:text=>ctx.measureText(text).width,
        maxWidth:2*(hit-left-6)});
      ctx.restore();
    }
    const positions = rowPositions(this.words,time,hit,left,speed,width);
    for (const [i,word] of this.words.entries()) {
      const x = positions[i];
      let button = this.visible.get(word);
      if (x+word.width/2<left || x-word.width/2>width) {
        if (button) {
          button.remove();
          this.visible.delete(word);
        }
        continue;
      }
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'chart-word';
        button.textContent = word.text;
        button.setAttribute('aria-controls','quick-editor');
        button.setAttribute('aria-label',word.text+' · Edit this lyric');
        button.dataset.line = word.line;
        button.dataset.start = word.start;
        button.dataset.end = word.end;
        button.style.width = word.width/word.scale+'px';
        this.layer.append(button);
        this.visible.set(word,button);
      }
      button.style.transform = 'translate3d('+x+'px,-50%,0) translateX(-50%) scaleX('+word.scale+')';
      button.classList.toggle('word-active',!preview && time>=word.start && time<word.end);
      button.classList.toggle('sung',time>=word.end);
    }
  }
}
