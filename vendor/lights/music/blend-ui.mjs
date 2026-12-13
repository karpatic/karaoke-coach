// The editor owns the manual fader. Following the physical DJ crossfader is
// a host action, never a property imported from a file.
import { musicMovesBlend } from './blend.mjs';
import { createCue } from './cue.mjs';
import { effects, effectPatch } from './catalog.mjs';
import { examples } from './examples.mjs';
import { pairMix, keepSide, replaceSide, hiddenSide } from './pair.mjs';

export function createBlendControls(picker, panel, {onEdit, onLoad, onLink, selectFile, message, createFrame}) {
  panel.innerHTML = `
    <div class="music-sides">
      <span><button type="button" data-cue="A" aria-pressed="false" title="Preview A here without changing the strip">Cue A</button><strong class="music-left"></strong></span>
      <span><strong class="music-right"></strong><button type="button" data-cue="B" aria-pressed="false" title="Preview B here without changing the strip">Cue B</button></span>
    </div>
    <div class="music-cue" hidden><span></span><div aria-label="Private light preview" role="img"></div></div>
    <div class="music-rail">
      <input type="range" class="music-position" min="0" max="100" step="1" aria-label="Light blend">
      <i class="music-marker" aria-hidden="true"></i>
    </div>
    <div class="music-balance">
      <span class="music-percent-a"></span>
      <span class="music-blend-state"></span>
      <span class="music-percent-b"></span>
    </div>
    <div class="music-pair-actions">
      <button type="button" class="music-keep-left">Keep A</button>
      <button type="button" class="music-link" aria-pressed="false">Link DJ fader</button>
      <button type="button" class="music-keep-right">Keep B</button>
    </div>
    <div class="music-load-tip" hidden></div>`;
  const cue = createCue(panel, createFrame);
  const find = key => panel.querySelector('.music-' + key);
  const hint = find('load-tip');
  const slider = find('position'), link = find('link'), state = find('blend-state');
  const left = find('left'), right = find('right'), marker = find('marker');
  const a = find('percent-a'), b = find('percent-b');
  const keepA = find('keep-left'), keepB = find('keep-right');
  let view, choices, sourceKey, target;
  link.hidden = !onLink;
  link.onclick = () => onLink(!view.linked);

  function group(title, items) {
    const available = items.filter(item => !item.mix?.blend);
    if (!available.length) return;
    const list = document.createElement('optgroup');
    list.label = title;
    for (const item of available) {
      const value = 'item-' + choices.length;
      choices.push(item);
      list.append(new Option(item.recentLabel || item.name, value));
    }
    picker.append(list);
  }

  function populate() {
    const sources = view.sources || view.recent || [];
    const key = JSON.stringify([target, sources.map(s => [s.recentLabel || s.name, Boolean(s.mix?.blend)])]);
    if (key === sourceKey) {
      // A saved setting can be overwritten without changing its name.
      choices = [...sources.filter(item => !item.mix?.blend), ...examples];
      return;
    }
    sourceKey = key;
    choices = [];
    const side = target === 'left' ? 'A' : 'B';
    const label = target === 'pair' ? 'Blend with' : target ? 'Load ' + side : 'Load next';
    picker.setAttribute('aria-label', label);
    picker.title = !target ? 'Move the blend fully to one side to load the other.' :
      target === 'pair' ? 'Keep the current pattern on A and choose B.' : 'Choose a new pattern for ' + side;
    picker.replaceChildren(new Option(label + '…', ''), new Option('Open file as ' + side + '…', 'file'));
    group(view.sources ? 'Saved presets' : 'This session', sources);
    group('Starting points', examples);
    const modes = document.createElement('optgroup');
    modes.label = 'Strip effects';
    for (const effect of effects) modes.append(new Option(effect.label, effect.name));
    picker.append(modes);
  }

  function run(make, replacing = false) {
    if (view.locked) return;
    try {
      const pair = make();
      message.textContent = '';
      onLoad(pair, replacing);
    } catch (error) { message.textContent = error.message; }
  }
  function combine(other, requested = target) {
    if (!view.pattern || !target || requested !== target) {
      message.textContent = 'The blend moved. Pick a pattern for the hidden side again.';
      return;
    }
    if (target !== 'pair') return run(() => replaceSide(view, target, other), true);
    // Open on A so adding a second voice does not cut away from the first.
    run(() => pairMix({pattern: view.pattern, name: view.name, mix: view.mix || view.manual}, other, 0));
  }
  picker.oninput = () => {
    const value = picker.value;
    picker.value = '';
    if (value === 'file') return selectFile(target);
    if (value.startsWith('item-')) return combine(choices[Number(value.slice(5))]);
    if (value) combine({pattern: effectPatch(value)});
  };
  keepA.onclick = () => run(() => keepSide(view, 'left'));
  keepB.onclick = () => run(() => keepSide(view, 'right'));
  slider.oninput = () => {
    if (view.locked || view.linked) return;
    onEdit({...view.mix, blend: {...view.mix.blend, position: Number(slider.value)}});
  };

  function meter(frame) {
    const blend = view.mix?.blend;
    if (!blend) return;
    const value = frame?.controls?.blend ?? blend.position;
    const text = value + '% B';
    if (b.textContent !== text) {
      a.textContent = 'A ' + (100 - value) + '%';
      b.textContent = text;
      marker.style.left = value + '%';
    }
  }
  function configure(next) {
    view = next;
    cue.configure(view);
    const {pattern, mix, linked, locked} = view;
    const blend = mix?.blend;
    target = blend ? hiddenSide(mix) : 'pair';
    picker.hidden = !pattern;
    picker.disabled = locked || !target;
    panel.hidden = !blend;
    if (!picker.hidden) populate();
    if (!blend) return;
    left.textContent = blend.left;
    right.textContent = blend.right;
    left.title = blend.left;
    right.title = blend.right;
    keepA.title = 'Keep only ' + blend.left;
    keepB.title = 'Keep only ' + blend.right;
    for (const button of [keepA, keepB, link]) button.disabled = locked;
    link.setAttribute('aria-pressed', String(Boolean(linked)));
    link.textContent = linked ? 'Unlink DJ fader' : 'Link DJ fader';
    slider.disabled = Boolean(linked || locked);
    slider.value = blend.position;
    const audioMoves = musicMovesBlend(mix);
    slider.setAttribute('aria-valuetext', audioMoves ? 'Up to ' + blend.position + '% B' :
      (100 - blend.position) + '% A, ' + blend.position + '% B');
    marker.hidden = !audioMoves;
    hint.hidden = Boolean(onLink) || Boolean(target);
    if (!hint.hidden) hint.textContent = audioMoves
      ? 'Move fully to A to load B. To load A, set Depth to zero and move fully to B.'
      : 'Move fully to A or B to load a new pattern on the other side.';
    state.textContent = audioMoves ? 'Music · max ' + blend.position + '% B' : linked ? 'DJ crossfader' : 'Light blend';
    meter(null);
  }
  return {configure, meter, combine, cue: cue.sample};
}
