import { createMusicEditor } from '../../vendor/lights/music/editor.mjs';
import { fieldName } from '../../vendor/lights/music/recipes.mjs';
import { dryPattern, musicMovesBlend } from '../../vendor/lights/music/blend.mjs';
import { createRenderer } from '../../vendor/lights/engine.mjs';
import { createAnalyzer } from '../../vendor/lights/music/analyzer.mjs';
import { defaultMix, sensitivityLevel, solidLimit } from '../../vendor/lights/music/mapping.mjs';
import { mapping, renderFrame, changes } from './output.mjs';
import { effects, effectPatch, limits, targets } from './effects.mjs';
export { createStripLink } from './bluetooth.mjs?v=8';

// A demo strip until the user specifies a length or connects a device.
const scene = {
  lightMode: 'statictri', speed: 50, colorOne: 0x08c5ff, colorTwo: 0x823aff, colorThree: 0xff5721,
  ledCount: 15, maxCurrent: 3000, brightness: 8, live: 1
};
const staticModes = new Set(['static', 'statictri', 'percent', 'percenttri']);

// Sensitivity lifts quiet details while retaining headroom for loud hits. Depth controls
// the fall from the configured maximum to the quietest level.
export function audioFraction(value, depth, sensitivity) {
  const hit = sensitivityLevel(value, sensitivity);
  return 1 - (1 - hit) * depth / 100;
}
const gamma = Array.from({ length: 256 }, (_, value) => Math.round(255 * (value / 255) ** (1 / 2.2)));

function draw(canvas, context, pixels) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  const step = width / pixels.length;
  const radius = Math.min(step * 0.37, height * 0.4, 7.5);
  context.shadowBlur = radius * 1.8;
  for (let i = 0; i < pixels.length; i++) {
    const rgb = pixels[i];
    if (i === 0 || rgb !== pixels[i - 1]) {
      const color = 'rgb(' + gamma[rgb >> 16 & 255] + ',' + gamma[rgb >> 8 & 255] + ',' + gamma[rgb & 255] + ')';
      context.fillStyle = color;
      context.shadowColor = color;
    }
    context.beginPath();
    context.arc((i + 0.5) * step, height / 2, radius, 0, 2 * Math.PI);
    context.fill();
  }
}

export async function createPreview(canvas, master, signal, onLevel, onError, onSample) {
  const url = new URL('../../vendor/lights/renderer.wasm', import.meta.url);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Could not load the Lights renderer');
  const rendererBytes = await response.arrayBuffer();
  const frame = await createRenderer(rendererBytes);
  signal.throwIfAborted();
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');

  let pixels = frame(performance.now(), scene);
  const paint = () => { if (!document.hidden) draw(canvas, context, pixels); };
  paint();

  const analyser = master.context.createAnalyser();
  let settings, analyze, signals, timer, previous;
  let currentMix, currentRevision, recent = [];
  const fingerprint = item => JSON.stringify([item.name, item.pattern, item.mix]);
  let lastValue = null, lastActive = false;
  let attached = false;

  function display(now, reset = false) {
    const { band, depth, sensitivity, route, onFrame } = settings;
    const value = signals?.[band]?.level || 0;
    const fraction = audioFraction(value, depth, sensitivity);
    // The writer keeps only the newest signals, independent of UI refreshes
    // and of any slower or temporarily hidden preview.
    onSample(fraction, signals);
    if (document.hidden) return;
    const next = renderFrame(route, fraction, signals);
    const patch = changes(reset ? null : previous, next);
    const command = Object.keys(patch).length ? { ...patch, live: 1 } : null;
    if (reset && !command.scene) command.maxCurrent = route.profile.maxCurrent;
    if (command || !staticModes.has(next.pattern.lightMode)) {
      pixels = frame(now, command);
      paint();
    }
    previous = next;
    // Step can hold A and Hit can be resting while music is still playing.
    // The status names the master. The number is the routed input.
    const active = (signals?.all?.level || 0) > 0.01;
    if (reset || next.value !== lastValue || lastActive !== active) {
      lastValue = next.value;
      lastActive = active;
      onLevel({ amount: next.value, active });
    }
    onFrame?.(signals, next, now);
  }

  function sample() {
    try {
      const now = performance.now();
      if (attached) signals = analyze(now);
      display(now);
    } catch (error) {
      onError(error);
    }
  }

  function detach() {
    clearInterval(timer);
    timer = null;
    if (attached) master.disconnect(analyser);
    attached = false;
  }

  function refresh() {
    if (signal.aborted || !settings) return;
    try {
      const active = settings.band && (settings.connected || !document.hidden);
      if (!active || master.context.state !== 'running') {
        detach();
        signals = null;
      } else if (!attached) {
        analyze = createAnalyzer(analyser);
        master.connect(analyser);
        attached = true;
      }
      display(performance.now(), true);
      if (!timer && active && (attached || !staticModes.has(settings.route.profile.pattern.lightMode))) {
        timer = setInterval(sample, 25);
      }
    } catch (error) {
      onError(error);
    }
  }

  const observer = new ResizeObserver(paint);
  observer.observe(canvas);
  document.addEventListener('visibilitychange', refresh, { signal });
  master.context.addEventListener('statechange', refresh, { signal });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    detach();
  }, { once: true });

  return {
    effects, effectPatch, limits, targets, fieldName, defaultMix, solidLimit, dryPattern, musicMovesBlend,
    createMusicEditor: (host, onEdit, onLoad, onLink) =>
      createMusicEditor(host, onEdit, onLoad, onLink, () => createRenderer(rendererBytes)),
    // Keep only dry patterns and routes. Nothing about a connected strip,
    // audio data or inferred levels should transfer to another performance.
    recallList(name, pattern, mix, revision) {
      // Compare content only on load or mode changes, never on each fader
      // tick. Multiple files can legitimately share the same display name.
      const next = mix ? {name, pattern, mix} : null;
      if ((currentMix || next) && (!currentMix || !next || currentMix.name !== name || currentRevision !== revision)) {
        if (currentMix) recent = [currentMix, ...recent];
        if (recent.length) {
          const seen = new Set(next ? [fingerprint(next)] : []);
          recent = recent.filter(item => {
            const key = fingerprint(item);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }).slice(0, 6);
          const counts = new Map(next ? [[next.name, 1]] : []);
          recent = recent.map(item => {
            const order = 1 + (counts.get(item.name) || 0);
            counts.set(item.name, order);
            const recentLabel = item.name + (order > 1 ? ' (' + order + ')' : '');
            return {...item, recentLabel};
          });
        }
      }
      currentRevision = revision;
      currentMix = next;
      return recent;
    },
    paintBands(element, signals) {
      ['bass', 'mids', 'highs'].forEach((name, i) => {
        const level = signals?.[name]?.level || 0;
        element.children[i].style.setProperty('--signal', level);
      });
    },
    configure({ band, pattern, field, depth, sensitivity, maxBrightness, connected, mix, onFrame,
      maxCurrent = 3000, ledCount = scene.ledCount }) {
      const profile = {
        pattern: pattern || effectPatch(scene.lightMode, scene), base: maxBrightness,
        count: ledCount, maxCurrent: Math.min(3000, maxCurrent), colorOrder: 'GRB'
      };
      settings = { band, depth, sensitivity, connected, onFrame, route: mapping(profile, field, mix) };
      refresh();
    }
  };
}
