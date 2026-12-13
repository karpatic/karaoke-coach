// A private audition is just this mix with the balance pinned to one end.
// No audio connection, timer, profile writes or device actions live here.
import {compileMix} from './mapping.mjs';
import {sceneTuple} from './codec.mjs';

const gamma = Array.from({length: 256}, (_, value) => Math.round(255 * (value / 255) ** (1 / 2.2)));

export function cueMix(pattern, mix, side, dry = false) {
  if (!mix?.blend || !['A', 'B'].includes(side)) throw Error('Choose a side of a blend to preview.');
  return compileMix(pattern, {
    ...mix, depth: dry ? 0 : mix.depth,
    blend: {...mix.blend, position: side === 'A' ? 0 : 100},
    routes: mix.routes.map(route => route.field === 'blend' ? {...route, amount: 0} : route)
  });
}

export function createCue(panel, createFrame) {
  const display = panel.querySelector('.music-cue');
  const title = display.querySelector('span');
  const lamps = display.querySelector('div');
  const buttons = panel.querySelectorAll('[data-cue]');
  let active, frame, loading, view, evaluate, wasDry, last = -Infinity, sample;

  function fail() {
    lamps.replaceChildren();
    title.textContent = 'Cue unavailable';
    frame = evaluate = null;
  }

  function draw() {
    if (!active || !frame || !sample || !view?.mix?.blend) return;
    try {
      const {now, signals, brightness, ledCount, maxCurrent, dry} = sample;
      if (!evaluate || dry !== wasDry) {
        evaluate = cueMix(view.pattern, view.mix, active, dry);
        wasDry = dry;
      }
      const result = evaluate(signals, brightness);
      const pixels = frame(now, {
        scene: sceneTuple(result.pattern.scene), brightness: result.brightness,
        ledCount, maxCurrent, colorOrder: 'GRB', transition: [0, 0], live: 1
      });
      last = now;
      const count = Math.min(36, pixels.length);
      if (lamps.childElementCount !== count) {
        lamps.replaceChildren(...Array.from({length: count}, () => document.createElement('i')));
      }
      for (let i = 0; i < count; ++i) {
        const rgb = pixels[Math.floor((i + .5) * pixels.length / count)];
        lamps.children[i].style.color = 'rgb(' + [gamma[rgb >> 16 & 255], gamma[rgb >> 8 & 255], gamma[rgb & 255]] + ')';
      }
    } catch { fail(); }
  }

  function select(side) {
    active = side;
    for (const button of buttons) button.setAttribute('aria-pressed', String(active === button.dataset.cue));
    display.hidden = !active;
    evaluate = null;
    if (!active) return;
    title.textContent = 'Private · ' + active;
    if (frame) return draw();
    if (loading) return;
    // The main renderer continues even if this optional instance fails.
    loading = Promise.resolve().then(createFrame).then(render => {
      frame = render;
      draw();
    }).catch(fail).finally(() => { loading = null; });
  }
  for (const button of buttons) {
    button.hidden = !createFrame;
    button.onclick = () => select(active === button.dataset.cue ? null : button.dataset.cue);
  }
  return {
    configure(next) {
      view = next;
      if (!view.mix?.blend) {
        if (active) select(null);
        sample = frame = null;
      }
      evaluate = null;
    },
    // Observe the host's existing preview tick. A closed panel never draws.
    sample(now, signals, brightness, ledCount, maxCurrent, dry = false) {
      if (!view?.mix?.blend || document.hidden) return;
      sample = {now, signals, brightness, ledCount, maxCurrent, dry};
      if (active && now - last >= 65) draw();
    }
  };
}
