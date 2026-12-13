// The strip hears a separate analysis bus. Its only output is an analyser.
// Never connect mic audio to the master or change the player's gain or pitch graph.
export function createLightsInput(engine) {
  const bus = engine.context.createGain();
  const attached = new Set();
  function route(song, mic) {
    const wanted = new Set();
    if (song) wanted.add(engine.master);
    if (mic && engine.hasMicrophone && engine.source) wanted.add(engine.source);
    for (const node of attached) {
      if (wanted.has(node)) continue;
      // releaseMicrophone() can already have disconnected this node.
      try { node.disconnect(bus); } catch (error) { if (error.name !== 'InvalidAccessError') throw error; }
      attached.delete(node);
    }
    for (const node of wanted) {
      if (!attached.has(node)) {
        node.connect(bus);
        attached.add(node);
      }
    }
    return attached.size > 0;
  }
  return {bus, route};
}

export function stageLights(engine, player) {
  const $ = name => document.getElementById('lights-' + name);
  const panel = $('panel'), toggle = $('toggle'), connect = $('connect'), canvas = $('canvas');
  // A cached pre-Lights document can still load a newer player module.
  if (!toggle) return {sync() {}, disconnect() {}};
  const level = $('level');
  const encrypted = document.documentElement.dataset.libraryMode === 'encrypted';
  const effect = $('effect'), target = $('target'), source = $('source'), band = $('band');
  const count = $('led-count'), depth = $('depth'), sensitivity = $('sensitivity');
  const idle = () => ({pattern:null, field:'brightness', mix:null});
  let device = {phase:'idle'}, draft = idle(), suspended, preferMix = true, revision = 0;
  let preview, editor, link, input, controller, loading = false, active = false;
  let nextCount = null, paramsMode, lastInput;
  const current = () => device.profile
    ? {pattern:device.profile.pattern, field:device.field, mix:device.mix, name:device.name}
    : draft;
  const locked = () => device.phase === 'connecting' || device.phase === 'restoring';
  const definition = mode => preview.effects.find(item => item.name === mode);
  const fieldName = (mode, key) => key === 'mix' ? 'Effect mix' : preview.fieldName(mode, key);
  const label = value => value.name || definition(value.pattern?.lightMode)?.label || 'Layered scene';
  const setOpen = open => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };

  function fail(error) {
    controller?.abort();
    input?.route(false, false);
    link?.dispose();
    preview = editor = link = input = null;
    device = {phase:'idle'};
    lastInput = null;
    active = false;
    level.hidden = connect.hidden = canvas.hidden = $('tools').hidden = $('replace').hidden = true;
    document.getElementById('lights').dataset.live = 'false';
    $('status').textContent = 'Preview unavailable';
    $('device').textContent = 'Lights could not start. Playback is still available. ' + error.message;
    $('retry').hidden = false;
    setOpen(true);
  }

  function showLevel({amount}) {
    const {field, pattern} = current();
    const confirmed = device.phase === 'sending' && field !== 'mix' && device.appliedField === field;
    const caption = field === 'mix' ? 'Music' : fieldName(pattern?.lightMode, field);
    const text = caption + ' ' + (confirmed ? device.applied : amount) + '%';
    if (level.value !== text) level.value = text;
  }

  async function start() {
    if (loading || preview) return;
    loading = true;
    $('retry').hidden = true;
    $('device').textContent = 'Loading the Lights preview…';
    $('status').textContent = 'Loading…';
    controller = new AbortController();
    const {signal} = controller;
    try {
      // Start only on a gesture. Opening the panel never requests mic or Bluetooth access.
      const [lights] = await Promise.all([import('./js/lights/preview.mjs'), engine.init()]);
      input = createLightsInput(engine);
      link = lights.createStripLink(receive);
      preview = await lights.createPreview(canvas, input.bus, signal, showLevel, fail,
        (fraction, signals) => link.update(active ? fraction : 1, active ? signals : null, !active));
      editor = preview.createMusicEditor($('editor'), useMix, loadMix);
      document.addEventListener('visibilitychange', sync, {signal});
      engine.context.addEventListener('statechange', sync, {signal});
      $('tools').hidden = false;
      render();
    } catch (error) {
      if (!signal.aborted) fail(error);
    } finally {
      loading = false;
    }
  }

  // An acknowledgement can arrive every 25 ms. Only rebuild controls on a
  // configuration or connection change, never for an individual beat.
  function receive(next) {
    const previous = device;
    device = next;
    if (!previous.profile && next.profile) {
      draft = idle();
      nextCount = null;
    }
    if (previous.profile && !next.profile) suspended = null;
    if (next.replacement || next.message && next.phase === 'idle') setOpen(true);
    if (['phase','message','profile','mix','field','appliedCount','savedCount','replacement','replacementName']
      .some(key => previous[key] !== next[key])) render();
    else if (next.phase === 'sending' && next.field !== 'mix' && next.appliedField === next.field)
      showLevel({amount:next.applied});
  }

  function configure(pattern, field, mix = null, name = '') {
    if (locked()) return false;
    if (device.profile) return link.configure(pattern, field, mix, name);
    draft = {pattern, field, mix, name};
    render();
    return true;
  }

  function loadMix(item, replacing) {
    const old = suspended;
    suspended = null;
    if (!replacing) revision++;
    if (configure(item.pattern, 'mix', item.mix, item.name)) preferMix = true;
    else {
      suspended = old;
      if (!replacing) revision--;
    }
  }

  function useMix(mix) {
    const {pattern, name} = current();
    const base = mix.blend && suspended ? suspended.pattern : pattern;
    suspended = null;
    preferMix = true;
    configure(base, 'mix', mix, name);
  }

  const knobs = () => ({depth:Number(depth.value), sensitivity:Number(sensitivity.value)});
  effect.oninput = () => {
    const mode = effect.value;
    suspended = null;
    if (mode === 'current') return configure(null, 'brightness');
    if (mode === 'scene') return;
    const pattern = preview.effectPatch(mode);
    if (preferMix) loadMix({pattern, mix:{...preview.defaultMix(pattern), ...knobs()}});
    else configure(pattern, preview.targets(mode).includes(target.value) ? target.value : 'brightness');
  };
  target.oninput = () => {
    const {pattern, mix, name} = current();
    if (target.value === 'mix') return useMix({...(suspended?.mix || preview.defaultMix(pattern)), ...knobs()});
    preferMix = false;
    if (mix) suspended = {pattern, mix};
    configure(preview.dryPattern(pattern, mix), target.value, null, name);
  };
  depth.oninput = sensitivity.oninput = () => {
    const {mix} = current();
    if (mix) useMix({...mix, ...knobs()});
    else render();
  };
  band.oninput = () => render();
  source.oninput = () => sync();

  function editParam(key, value) {
    const {pattern, mix, field, name} = current();
    const patch = preview.effectPatch(pattern.lightMode, {...pattern, [key]:value});
    configure(patch, field, mix, name);
  }

  // Keep active range/color controls in place while dragging and while the
  // device confirms values. All labels and bounds come from the Lights registry.
  function parameters(mode, pattern) {
    const host = $('params');
    const fields = definition(mode)?.fields || [];
    host.hidden = !fields.length;
    if (mode !== paramsMode) {
      paramsMode = mode;
      host.replaceChildren();
      for (const key of fields) {
        const row = document.createElement('label');
        const direction = key === 'direction', color = key.startsWith('color');
        const control = document.createElement(direction ? 'select' : 'input');
        control.id = 'lights-effect-' + key;
        const title = color ? 'Color ' + (fields.filter(k => k.startsWith('color')).indexOf(key)+1) : fieldName(mode, key);
        row.append(title);
        control.setAttribute('aria-label', title);
        const [min, max] = preview.limits(mode, key);
        if (direction) {
          ['Forward','Reverse','Bounce'].slice(0,max+1).forEach((text, i) => control.add(new Option(text, i)));
        } else if (color) {
          control.type = 'color';
        } else {
          Object.assign(control, {type:'range', min, max, step:1});
          const value = document.createElement('output');
          value.htmlFor.add(control.id);
          value.setAttribute('aria-live','off');
          row.append(value);
        }
        control.oninput = () => editParam(key, color ? parseInt(control.value.slice(1),16) : Number(control.value));
        row.append(control);
        host.append(row);
      }
    }
    for (const key of fields) {
      const control = $('effect-' + key);
      control.disabled = locked();
      control.value = key.startsWith('color') ? '#' + pattern[key].toString(16).padStart(6,'0') : pattern[key];
      if (control.type === 'range') {
        const unit = key === 'count' ? '' : key === 'speed' && mode === 'sunrise' ? ' min' : '%';
        control.previousElementSibling.value = pattern[key] + unit;
      }
    }
  }

  function render() {
    if (!preview) return;
    const {profile, phase, appliedCount, savedCount} = device;
    const {pattern, field, mix, name} = current();
    const mode = pattern?.scene ? 'scene' : pattern?.lightMode || 'current';
    const connected = Boolean(profile);
    const show = !panel.hidden || connected || locked();
    const available = Boolean(navigator.bluetooth?.requestDevice);
    level.hidden = canvas.hidden = connect.hidden = !show;
    $('status').textContent = phase === 'sending' ? 'Live' : phase === 'connecting' ? 'Connecting…' :
      phase === 'restoring' ? 'Restoring…' : !show ? 'Preview & Bluetooth' : device.message ? 'Offline' : 'Preview only';
    document.getElementById('lights').dataset.live = String(phase === 'sending');
    connect.textContent = phase === 'connecting' ? 'Cancel' : connected ? 'Disconnect' : 'Connect Bluetooth';
    connect.disabled = phase === 'restoring' || !available;
    let detail = 'Choose Music Strip to connect. Disconnect it from Lights or WebDeckDJ first.';
    if (!available) detail = 'Preview only. To connect, open this page in a Web Bluetooth browser over HTTPS or localhost.';
    if (connected) {
      const info = ['Music Strip', appliedCount + ' LEDs', pattern ? label({pattern,name}) : 'Current effect · sample colors'];
      if (pattern?.scene) info.push(profile.edits ? 'Compact layer updates' : 'Full scene updates');
      if (profile.recovered) info.push('Recovered after dropout');
      if (!profile.live) info.push('Compatibility mode');
      detail = info.join(' · ') + '. Changes are live. Disconnect restores the effect’s settings.';
    }
    $('device').textContent = device.message || detail;
    $('replace').hidden = !device.replacement;
    for (const control of [effect,target,band,source,depth,sensitivity,count,$('forget')]) control.disabled = locked();

    effect.replaceChildren();
    if (!connected || !pattern) effect.add(new Option('Keep current effect', 'current'));
    if (pattern?.scene) effect.add(new Option(name || 'Layered scene', 'scene'));
    for (const item of preview.effects) effect.add(new Option(item.label, item.name));
    effect.value = mode;
    const choices = preview.targets(mode);
    if (pattern) choices.unshift('mix');
    target.replaceChildren(...choices.map(key => new Option(fieldName(mode, key), key)));
    target.value = field;
    $('band-label').hidden = Boolean(mix);
    $('meters').hidden = !mix;
    if (mix) {
      depth.value = mix.depth;
      sensitivity.value = mix.sensitivity;
    }
    for (const control of [depth, sensitivity]) control.previousElementSibling.value = control.value + '%';
    count.max = profile?.maxCount ?? 1000;
    if (document.activeElement !== count) count.value = profile?.count ?? nextCount ?? '';
    const remembered = connected && profile.count === savedCount;
    $('forget').hidden = !remembered;
    if (document.activeElement !== count) $('count-note').textContent = connected
      ? appliedCount !== profile.count ? 'Setting length…' : remembered ? 'Saved for this strip.' : 'Using the strip’s length.'
      : nextCount ? 'Applies when you connect.' : encrypted ? 'Preview uses 15 LEDs. Auto uses the strip’s length.'
      : 'Preview uses 15 LEDs. Auto uses the saved or reported length.';
    parameters(mode, pattern);
    const manual = {...knobs(), routes:[{layer:0, field, band:band.value, shape:'level', amount:100}]};
    const title = pattern ? label({pattern,name}) : '';
    const recent = preview.recallList(title, pattern, mix, revision);
    editor.configure({pattern, mix, manual, name:title, locked:locked(), recent,
      resume:suspended && {...suspended.mix, ...knobs()}});
    refresh();
  }

  function refresh() {
    const {profile, appliedCount} = device;
    const {status, voiceOnly} = player();
    const {pattern, field, mix} = current();
    const song = status === 'playing' && !voiceOnly && source.value !== 'mic';
    const mic = source.value !== 'song' && (status === 'playing' || status === 'idle') && engine.hasMicrophone;
    const visible = !canvas.hidden && !document.hidden;
    active = input.route(visible && song, visible && mic) && engine.context.state === 'running';
    level.hidden = !active;
    const hint = $('hint');
    if (status === 'paused') hint.textContent = 'Paused. The strip keeps its effect until you resume.';
    else if (source.value !== 'song' && !engine.hasMicrophone) hint.textContent = 'Use Turn mic on above to include your voice. Listen turns the mic off.';
    else if (voiceOnly && source.value === 'song') hint.textContent = 'Pick a song and press Play, or choose Mic only and turn on the mic to sing without a track.';
    else if (active) hint.textContent = mic ? 'Voice response is on. Only light settings reach the strip.' : 'Following the backing and guide at their current levels.';
    else hint.textContent = 'Press Play or Listen to make the lights follow the song.';
    const ledCount = appliedCount ?? nextCount ?? 15;
    const maxBrightness = profile?.base ?? 80;
    const maxCurrent = profile ? Math.min(profile.maxCurrent, profile.currentCeiling) : 3000;
    canvas.setAttribute('aria-label', 'LED strip preview, ' + ledCount + ' LEDs');
    preview.configure({pattern, field, ...knobs(), maxBrightness, ledCount, maxCurrent, connected:Boolean(profile),
      band:visible && (active || status === 'idle' && pattern && !['static','statictri','percent','percenttri'].includes(pattern.lightMode)) ? band.value : null,
      depth:active ? Number(depth.value) : 0,
      mix:active || !mix ? mix : {...mix, depth:0},
      onFrame(signals, frame, now) {
        if (panel.hidden) return;
        if (mix) {
          preview.paintBands($('meters'),signals);
          editor.meter(frame);
          if (mix.blend) editor.cue(now, signals, maxBrightness, ledCount, maxCurrent);
        }
      }});
  }

  function sync() {
    if (!preview) return;
    const {status, voiceOnly} = player();
    const state = [status,voiceOnly,engine.hasMicrophone,engine.source,source.value,document.hidden,engine.context.state];
    if (lastInput && state.every((value,i) => value === lastInput[i])) return;
    lastInput = state;
    try { refresh(); } catch (error) { fail(error); }
  }

  function disconnect() {
    source.value = 'song';
    link?.disconnect();
    sync();
  }

  count.onfocus = () => count.select();
  count.onblur = () => {
    if (count.getAttribute('aria-invalid') !== 'true') render();
  };
  count.onkeydown = event => {
    event.stopPropagation();
    if (event.key === 'Enter') { event.preventDefault(); count.blur(); }
    if (event.key === 'Escape') { count.value = device.profile?.count ?? nextCount ?? ''; count.blur(); }
  };
  count.onchange = () => {
    if (locked()) return;
    count.removeAttribute('aria-invalid');
    const value = Number(count.value);
    if (!count.value && !device.profile && !count.validity.badInput) nextCount = null;
    else if (!Number.isInteger(value) || value < 1 || value > Number(count.max)) {
      count.setAttribute('aria-invalid','true');
      $('count-note').textContent = 'Enter a whole number from 1 to ' + count.max + '.';
      count.value = device.profile?.count ?? nextCount ?? '';
      return;
    } else if (device.profile) link.setLedCount(value);
    else nextCount = value;
    render();
  };
  $('forget').onclick = () => link.forgetCount();
  $('keep').onclick = () => link.resolveScene(false);
  $('accept').onclick = () => link.resolveScene(true);
  connect.onclick = () => {
    if (device.phase !== 'idle') return link.disconnect();
    // Keep requestDevice in the original click, before any asynchronous work.
    void link.connect({...draft, ledCount:nextCount});
  };
  toggle.onclick = () => {
    setOpen(panel.hidden);
    if (preview) render();
    else if (!panel.hidden) void start();
  };
  $('retry').onclick = start;
  window.addEventListener('pagehide', disconnect);
  return {sync, disconnect};
}
