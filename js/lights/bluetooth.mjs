// A single writer merges live edits, explicit strip length changes and music.
// Effect parameters cannot supply LED count, GPIO, color order or power limits.
import { effectPatch, effects } from './effects.mjs';
import { createHitWindow } from '../../vendor/lights/music/analyzer.mjs';
import { sameEffects, sameControls, keepAttacks } from '../../vendor/lights/music/continuity.mjs';
import { createSweepClock } from '../../vendor/lights/music/legacy.mjs';
import { normalizePattern } from '../../vendor/lights/music/codec.mjs';
import { createSceneEdits } from '../../vendor/lights/music/edits.mjs';
import { mapping, renderFrame, changes } from './output.mjs';
const SERVICE = '4fafc201-1fb5-459e-8fcc-c5c9c3319123';
const COMMAND = 'beb5483e-36e1-4688-b7f5-ea07361b2623';
const INFO = 'beb5483e-36e1-4688-b7f5-ea07361b2624';
const STATUS = 'beb5483e-36e1-4688-b7f5-ea07361b2625';
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const VERIFY_SCENE = Symbol('verify scene');
const HIT_WINDOW_MS = 150; // Same lifetime as createHitWindow.
let sequence = 0;

async function timed(task, message, milliseconds = 3000) {
  let timer;
  try {
    return await Promise.race([task, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), milliseconds);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function readProfile(value) {
  const caps = JSON.parse(decoder.decode(value));
  const state = caps?.state;
  if (caps?.protocol !== 2 || caps.statusUuid !== STATUS ||
      !Number.isInteger(caps.pixelPin) || caps.pixelPin < 0 ||
      !Number.isInteger(caps.currentCeiling) || caps.currentCeiling < 0 ||
      !Number.isInteger(state?.ledCount) || state.ledCount < 1 || state.ledCount > 1000 ||
      !Number.isInteger(state.maxCurrent) || state.maxCurrent < 0 ||
      !Number.isInteger(state.brightness) || state.brightness < 0 || state.brightness > 100 ||
      !state.lightMode || typeof state.lightMode !== 'string') {
    throw new Error('This strip did not report compatible Lights settings.');
  }
  // The firmware reserves 500 mA plus 1 mA per pixel before driving the LEDs.
  const maxCount = Math.min(1000, caps.maxPixels ?? 1000, caps.currentCeiling - 501, state.maxCurrent - 501);
  if (!Number.isInteger(maxCount) || maxCount < 1) {
    throw new Error('The strip reports zero brightness or no available output. Check its preset in Lights.');
  }
  // Older protocol-2 boards apply brightness after blending. For a static
  // preset this preserves the transition. Moving patterns need instant edits
  // so each update does not restart the fade and stall their animation.
  const live = caps.live === 1;
  if (!live && (caps.live != null || !Array.isArray(caps.transitions) || !caps.transitions.includes('instant'))) {
    throw new Error('This firmware lacks live updates and instant transitions.');
  }
  // Scenes report their name but not the layer definitions. Incomplete
  // snapshots can still follow brightness without guessing other baselines.
  const definition = effects.find(effect => effect.name === state.lightMode);
  let pattern = null;
  if (definition?.fields.every(field => Number.isInteger(state[field]))) {
    try { pattern = effectPatch(state.lightMode, state); } catch { /* brightness only */ }
  }
  const sceneLimit = caps.registry === 1 && Array.isArray(caps.scene) && caps.scene[0] === 2 &&
    Number.isInteger(caps.scene[1]) && caps.scene[2] === 512 && state.maxCurrent <= 50000 &&
    ['RGB','RBG','GRB','GBR','BRG','BGR'].includes(state.colorOrder) ? Math.min(caps.scene[1], 6) : 0;
  return {
    edits: caps.edits === 1 && live && sceneLimit > 0,
    sceneLimit, pixelPin: caps.pixelPin, currentCeiling: caps.currentCeiling, maxCurrent: state.maxCurrent, colorOrder: state.colorOrder,
    mode: state.lightMode, count: state.ledCount, maxCount, base: state.brightness, pattern,
    live, instant: !live && state.lightMode !== 'static'
  };
}

// After a dropped link the strip can still be displaying a quiet frame.
// Treating that value as the new ceiling on every reconnect compounds the
// attenuation. Recover only within this panel, for the same physical strip,
// with complete matching flat readback. A scene summary cannot prove that.
function interruptedFrame(history, observed) {
  if (!observed.pattern) return;
  return history?.find(frame => frame?.pattern && frame.profile.base > 0 && !frame.pattern.scene &&
    frame.brightness === observed.base &&
    ['mode', 'count', 'maxCurrent', 'currentCeiling', 'pixelPin', 'colorOrder', 'live']
      .every(key => frame.profile[key] === observed[key]) &&
    Object.entries(frame.pattern).every(([key, value]) => observed.pattern[key] === value));
}

// A final fader input can arrive while an earlier write is still pending.
// Keep that position, but never load a queued replacement on Disconnect.
function restoreTarget({confirmed, desired}) {
  const blend = desired.mix?.blend;
  if (!blend || confirmed.mix?.blend?.layer !== blend.layer) return confirmed;
  const a = confirmed.profile.pattern.scene.layers, b = desired.profile.pattern.scene.layers;
  return a.length === b.length && a.every((node, i) => sameControls(node, b[i])) ? desired : confirmed;
}

// A suspended tab may not have supplied another sample while a write was
// pending. Expiring the buffered peak alone still leaves the raw hit intact.
function withoutHits(sample) {
  const copy = {...sample};
  for (const [name, band] of Object.entries(copy)) if (band?.hit) copy[name] = {...band, hit: 0};
  return copy;
}

function validCount(count, max) {
  return Number.isInteger(count) && count >= 1 && count <= max;
}

// Bluetooth IDs are origin-specific. A second Music Strip must never inherit
// this strip's length just because the devices advertise the same name.
function readCount(key, max) {
  if (!key) return null;
  try {
    const count = Number(globalThis.localStorage.getItem(key));
    return validCount(count, max) ? count : null;
  } catch { return null; }
}

function saveConfirmedCount(session) {
  if (session.requestedCount !== session.confirmed.profile.count) return;
  const count = session.requestedCount;
  session.requestedCount = null;
  if (!session.countKey) return;
  try {
    globalThis.localStorage.setItem(session.countKey, String(count));
    session.savedCount = count;
  } catch { /* Private browsing can disable storage. The device still works. */ }
}

// Check only on a dropout. Computing the dry scene for each sample would
// clone and encode the whole stack even while its output is constant.
function needsRecovery({attempted, confirmed}) {
  if (attempted) return true;
  if (!confirmed) return false;
  const dry = renderFrame(confirmed, 1, null, true);
  return Object.keys(changes(confirmed, dry)).length > 0;
}

function readStatus(value) {
  const message = decoder.decode(value).trim();
  const match = /^([AE]):(\d+)(?::([a-z_]+))?$/.exec(message);
  if (match) return { status: match[1] === 'A' ? 'applied' : 'error', id: Number(match[2]), error: match[3] };
  try { return JSON.parse(message); } catch { return null; }
}

// The chooser is invoked synchronously by Connect. Only a user-initiated
// connection can start streaming. A dropped link never reconnects itself.
export function createStripLink(onChange, bluetooth = navigator.bluetooth) {
  let current = null;
  let disposed = false;
  let fraction = 0.1, signals, sampledAt, dry = false;
  const interrupted = new Map();

  function publish(session, message = '') {
    if (disposed || session !== current) return;
    onChange({
      phase: session?.phase || 'idle', message: message || session?.notice || '',
      profile: session?.desired?.profile, field: session?.desired?.field,
      mix: session?.desired?.mix, name: session?.desired?.profile.name,
      replacement: session?.replacement?.pattern.lightMode || (session?.replacement ? 'scene' : undefined),
      replacementName: session?.replacement?.name,
      appliedCount: session?.confirmed?.profile.count, savedCount: session?.savedCount,
      applied: session?.confirmed?.value, appliedField: session?.confirmed?.field
    });
  }

  function release(session, message = '') {
    if (session !== current) return;
    // At zero depth or a full peak the strip can match the dry settings
    // exactly. The selected audio route still belongs to this performance.
    const keepRoute = session.phase === 'sending' && session.confirmed.field !== 'brightness';
    if (!disposed && message && session.device?.id && session.phase !== 'connecting' && (keepRoute || needsRecovery(session))) {
      // Until the first write succeeds, another dropout can still leave the
      // previous quiet frame on the same strip. Retain its original ceiling.
      const last = session.first && session.resume ? session.resume : session.confirmed;
      interrupted.set(session.device.id, [session.attempted, last]);
    }
    current = null;
    clearTimeout(session.retry);
    clearTimeout(session.nextStep);
    session.pending?.resolve('disconnected');
    session.status?.removeEventListener('characteristicvaluechanged', session.receive);
    session.device?.removeEventListener('gattserverdisconnected', session.lost);
    if (session.device?.gatt.connected) session.device.gatt.disconnect();
    publish(null, message);
  }

  // Permission prompts and a pending replacement can outlast a fader move.
  // Sample at the point of application to avoid flashing the stale position.
  function atPosition(mix, position) {
    return mix?.blend && Number.isInteger(position)
      ? {...mix, blend: {...mix.blend, position}} : mix;
  }

  async function connect({ pattern, field = 'brightness', ledCount, mix, name, readPosition } = {}) {
    if (disposed || current) return;
    if (!bluetooth?.requestDevice) {
      publish(null, 'Web Bluetooth unavailable. Open Karaoke Coach in a supported browser on localhost or HTTPS.');
      return;
    }
    const session = { phase: 'connecting', first: true, busyCount: 0, sweep: createSweepClock(), hits: createHitWindow() };
    current = session;
    publish(session, 'Choose Music Strip. If it is open in Lights, disconnect it there first.');
    try {
      const device = await bluetooth.requestDevice({
        filters: [{ name: 'Music Strip' }], optionalServices: [SERVICE]
      });
      if (session !== current) return;
      session.device = device;
      session.lost = () => release(session, needsRecovery(session)
        ? 'Connection lost. The last update may still be active.' : 'Music Strip disconnected.');
      device.addEventListener('gattserverdisconnected', session.lost);
      const setup = async () => {
        const server = await device.gatt.connect();
        if (session !== current) {
          if (current?.device !== device) server.disconnect();
          return;
        }
        const service = await server.getPrimaryService(SERVICE);
        session.info = await service.getCharacteristic(INFO);
        const profile = readProfile(await session.info.readValue());
        if (session !== current) return;
        if (profile.edits) session.edits = createSceneEdits();
        session.resume = interruptedFrame(interrupted.get(device.id), profile);
        if (!session.resume) interrupted.delete(device.id);
        if (!profile.base && !session.resume) {
          throw new Error('Brightness is zero. Set a nonzero brightness in Lights before connecting.');
        }
        session.confirmed = renderFrame(mapping(profile, 'brightness'), 1);
        session.command = await service.getCharacteristic(COMMAND);
        session.status = await service.getCharacteristic(STATUS);
        if (session !== current) return;
        session.receive = event => {
          const result = readStatus(event.target.value);
          const pending = session.pending;
          if (!pending || !result) return;
          if (result.status === 'applied' && result.id === pending.id) pending.resolve(null);
          if (result.status === 'error' && (result.id === pending.id || result.id === 0)) {
            pending.resolve(result.error || 'unknown');
          }
        };
        session.status.addEventListener('characteristicvaluechanged', session.receive);
        await session.status.startNotifications();
      };
      await timed(setup(), 'Connection timed out. Disconnect in Lights and try again.', 10000);
      if (session !== current) return;
      let { profile } = session.confirmed;
      const resume = session.resume;
      if (resume) {
        profile = {...profile, base: resume.profile.base, pattern: resume.profile.pattern, name: resume.profile.name, recovered: true};
        if (!pattern) {
          field = resume.field;
          mix = resume.mix;
        }
      }
      const encrypted = globalThis.document?.documentElement?.dataset?.libraryMode === 'encrypted';
      session.countKey = device.id && !encrypted ? 'karaoke-coach.ledCount.' + device.id : null;
      session.savedCount = readCount(session.countKey, profile.maxCount);
      const count = ledCount ?? session.savedCount ?? profile.count;
      if (!validCount(count, profile.maxCount)) {
        throw new Error('Enter an LED count from 1 to ' + profile.maxCount + ' in Audio FX and reconnect.');
      }
      session.requestedCount = ledCount;
      session.phase = 'sending';
      session.desired = mapping({ ...profile, count }, 'brightness');
      configure(pattern, field, atPosition(mix, readPosition?.()), name);
    } catch (error) {
      const cancelled = !session.device && error.name === 'NotFoundError';
      const message = cancelled ? 'No strip selected.' : error.name === 'NotFoundError'
        ? 'Missing Lights service or protocol 2 characteristics.' : error.message;
      release(session, message || 'Could not connect to Music Strip.');
    }
  }

  // Notifications occasionally go missing even after a successful GATT
  // write. Both protocol 2 versions expose a snapshot of the rendered state.
  // Read that snapshot only after a missed notification, before another
  // command is allowed out. Never infer success from the transport alone.
  async function confirmFrame(session, patch, ack, verifying) {
    let timer;
    const late = new Promise(resolve => {
      timer = setTimeout(resolve, patch.scene ? 500 : session.readback ? 90 : 350);
    });
    const result = await Promise.race([ack, late]);
    clearTimeout(timer);
    if (result !== undefined) {
      session.readback = false;
      return result;
    }
    if (session !== current) return 'disconnected';
    if (verifying) return timed(ack, 'The strip did not confirm the layered scene.', 900);
    // A matching notification wins over a failed read. Still wait for GATT
    // to settle, since a timeout with a read in flight forbids another write.
    const read = Promise.resolve(session.info.readValue()).catch(error => {
      if (session.pending?.status === undefined) throw error;
    });
    const raw = await timed(read, 'The strip stopped responding.', 1800);
    if (session.pending.status !== undefined) return session.pending.status;
    const snapshot = JSON.parse(decoder.decode(raw));
    if (patch.scene) {
      // A summary cannot establish which nodes were applied. A matching
      // envelope permits one idempotent reassertion with a fresh ID. Only
      // its receipt can release the writer. Never assume scene equality.
      const matches = snapshot?.protocol === 2 && snapshot.state?.lightMode === 'scene' &&
        ['ledCount','brightness','colorOrder','maxCurrent'].every(key => snapshot.state[key] === patch[key]);
      if (matches) return VERIFY_SCENE;
      return timed(ack, 'The strip did not confirm the layered scene.', 900);
    }
    const expected = { lightMode: session.confirmed.profile.mode, ledCount: session.confirmed.profile.count, ...patch };
    if (snapshot?.protocol === 2 && Object.entries(expected).every(([key, value]) => snapshot.state?.[key] === value)) {
      session.readback = true;
      return null;
    }
    return timed(ack, 'The strip did not confirm the requested settings.', 900);
  }

  async function write(session, patch, verifying = false) {
    sequence = sequence % 2147483647 + 1;
    const command = { id: sequence, ...patch };
    const profile = session.confirmed.profile;
    if (profile.live) command.live = 1;
    else if (patch.lightMode || patch.ledCount || profile.instant) command.transition = [0, 0];
    // Keep the full scene for receipt verification. A retry or a final
    // restore always reasserts it, even if a compact write was attempted.
    const compact = session.edits && patch.scene && !verifying && session.phase === 'sending';
    const wire = compact ? session.edits.encode(command) : command;
    const data = encoder.encode(JSON.stringify(wire));
    if (data.byteLength > 512) throw new Error('Effect exceeds the firmware command limit.');
    const ack = new Promise(resolve => {
      session.pending = {
        id: command.id,
        resolve(status) {
          if (this.status !== undefined) return;
          this.status = status;
          resolve(status);
        }
      };
    });
    try {
      const target = session.command;
      const operation = target.writeValueWithResponse ? target.writeValueWithResponse(data) : target.writeValue(data);
      // Start the 100 ms budget at handoff, after rendering, encoding
      // and synchronous browser work. This also covers receipt retries.
      if (patch.scene) session.lastSceneStart = performance.now();
      await timed(operation, 'Bluetooth write timed out.');
      const error = await confirmFrame(session, patch, ack, verifying);
      if (session !== current) return false;
      if (error === VERIFY_SCENE) return await write(session, patch, true);
      if (error === 'busy' && !verifying) return false;
      if (error) throw new Error('Strip rejected the change (' + error + ').');
      session.edits?.applied(command, wire);
      return true;
    } finally {
      session.pending = null;
    }
  }

  function configure(pattern, field = 'brightness', mix, name, approved = false) {
    const session = current;
    if (session?.phase !== 'sending') return;
    let { profile } = session.desired;
    session.replacement = null;
    session.notice = '';
    if (pattern && pattern !== profile.pattern) {
      const patch = normalizePattern(pattern);
      const mode = patch.scene ? 'scene' : patch.lightMode;
      if (patch.scene && patch.scene.layers.length > profile.sceneLimit) {
        const message = 'This strip does not report support for this scene. Choose a single effect or preview it offline.';
        if (session.first && !session.pending) return release(session, message);
        session.notice = message;
        return publish(session);
      }
      if (profile.mode === 'scene' && !profile.pattern && !approved) {
        // Unknown layers cannot be reconstructed from the summary. Keep
        // following brightness until the inline choice is resolved.
        session.replacement = { pattern: patch, field, mix, name };
        field = 'brightness';
      } else {
        profile = { ...profile, mode, name, pattern: patch, instant: !profile.live && mode !== 'static' };
      }
    }
    const desired = mapping(profile, field, mix);
    const before = session.desired;
    if (!keepAttacks(before.profile.pattern, before.mix, profile.pattern, desired.mix)) session.hits.reset();
    session.desired = desired;
    publish(session);
    pump(session);
    return true;
  }

  function defer(session, wait) {
    // A pending slow sweep must not postpone a newly selected scene.
    const due = performance.now() + wait;
    if (session.nextStep && session.nextDue <= due) return;
    clearTimeout(session.nextStep);
    session.nextDue = due;
    session.nextStep = setTimeout(() => {
      session.nextStep = null;
      pump(session);
    }, Math.ceil(wait));
  }

  // The board acknowledges after showing a frame. As soon as both that ACK
  // and the BLE write complete, send the newest change with no extra delay.
  // Never queue intermediate beats or individual slider steps.
  async function pump(session) {
    if (session !== current || session.pending || session.retry) return;
    const restoring = session.phase === 'restoring';
    const desired = restoring ? restoreTarget(session) : session.desired;
    const now = performance.now();
    let sample = signals;
    if (desired.mix && signals) {
      sample = now - sampledAt > HIT_WINDOW_MS ? withoutHits(signals) : session.hits.read(signals, now);
    }
    const next = renderFrame(desired, fraction, sample, restoring || dry);
    // A click on Disconnect can also blur the count input. Finish that
    // resize even when the preceding music command is still in flight.
    if (restoring && next.profile.count !== session.desired.profile.count) {
      next.profile = { ...next.profile, count: session.desired.profile.count };
    }
    const before = session.confirmed.profile.pattern, after = next.profile.pattern;
    const sameEffect = !restoring && session.lastFrame !== undefined &&
      session.confirmed.field === next.field && sameEffects(before, after);
    // Only full scene writes consume the 10 Hz scene budget. Independent
    // brightness deltas must neither postpone a hit nor wait behind it.
    let wait = 0;
    if (!restoring && next.pattern?.scene && session.lastSceneStart !== undefined) {
      wait = session.lastSceneStart + 100 - now;
      // Never apply the new scene's brightness to a different effect.
      if (wait > 0 && !sameEffect) {
        defer(session, wait);
        return;
      }
      if (wait > 0) next.pattern = session.confirmed.pattern;
    }
    // Legacy Dual Sweep advances on every write. An intentional edit of a
    // standalone effect or the strip length still takes effect immediately.
    if (sameEffect && wait <= 0 && !next.profile.live && session.confirmed.profile.count === next.profile.count &&
        (after?.scene || sameControls(before, after))) {
      const paced = session.sweep.pace(next.pattern, now);
      if (paced.wait && !next.pattern?.scene) {
        defer(session, paced.wait);
        return;
      }
      next.pattern = paced.pattern;
      wait = paced.wait;
    }
    const patch = changes(session.confirmed, next, session.first && !restoring);
    if (wait > 0 && !Object.keys(patch).length) {
      defer(session, wait);
      return;
    }
    if (!Object.keys(patch).length) {
      session.hits.consume();
      if (restoring) release(session);
      else {
        // An edited ceiling can round to the same output. Retain the new
        // dry value for disconnect without resending a duplicate.
        const changed = next.field !== session.confirmed.field;
        session.confirmed = next;
        saveConfirmedCount(session);
        if (changed) publish(session);
      }
      return;
    }
    clearTimeout(session.nextStep);
    session.nextStep = null;
    try {
      // A brightness delta may go ahead while the rest of a scene waits.
      // Keep its outstanding node hits for the next full scene slot.
      const usedHits = !next.pattern?.scene || patch.scene || wait <= 0;
      const restoreHits = usedHits ? session.hits.consume() : null;
      session.attempted = next;
      const applied = await write(session, patch);
      session.attempted = null;
      if (session !== current) return;
      if (!applied) {
        // A full firmware queue rejected this change. Wait one legacy frame
        // before recomputing from the latest level, never replay the old one.
        if (++session.busyCount > 3) throw new Error('Music Strip is still busy.');
        session.retry = setTimeout(() => {
          session.retry = null;
          restoreHits?.(performance.now());
          pump(session);
        }, 50);
        return;
      }
    } catch (error) {
      release(session, 'Disconnected. ' + error.message + ' Reconnect to resume live output.');
      return;
    }
    session.busyCount = 0;
    if (session.first) interrupted.delete(session.device.id);
    session.first = false;
    session.lastFrame = performance.now();
    if (!next.profile.live) session.sweep.applied(next.pattern, session.lastFrame);
    session.confirmed = next;
    saveConfirmedCount(session);
    if (session.phase === 'sending') publish(session);
    pump(session);
  }

  function disconnect() {
    const session = current;
    if (!session || session.phase === 'restoring') return;
    if (session.phase === 'connecting') return release(session);
    session.phase = 'restoring';
    publish(session, 'Restoring the effect settings…');
    pump(session);
  }

  return {
    connect, disconnect,
    setLedCount(count) {
      const session = current;
      if (session?.phase !== 'sending' || !validCount(count, session.desired.profile.maxCount)) return false;
      session.requestedCount = count;
      session.desired = { ...session.desired, profile: { ...session.desired.profile, count } };
      if (!session.pending) saveConfirmedCount(session);
      publish(session);
      pump(session);
      return true;
    },
    forgetCount() {
      const session = current;
      if (!session?.countKey || session.phase !== 'sending') return;
      try {
        globalThis.localStorage.removeItem(session.countKey);
        session.requestedCount = session.savedCount = null;
        publish(session);
      } catch { publish(session, 'Could not clear the saved LED count in this browser.'); }
    },
    configure: (pattern, field, mix, name) => configure(pattern, field, mix, name),
    resolveScene(accept, position) {
      const choice = current?.replacement;
      if (choice) configure(accept ? choice.pattern : null, choice.field, atPosition(choice.mix, position), choice.name, accept);
    },
    // A karaoke pause restores the authored effect without disconnecting the strip.
    update(level, sample, hold = false) {
      if (hold !== dry) current?.hits.reset();
      dry = hold;
      if (!Number.isFinite(level)) return;
      // A control edit can redraw an existing analyzer snapshot. Only a
      // fresh snapshot starts a new attack window.
      if (sample !== signals) {
        const now = performance.now();
        if (now - sampledAt > HIT_WINDOW_MS) current?.hits.reset();
        sampledAt = now;
        signals = sample;
        if (current?.phase === 'sending' && current.desired.mix) current.hits.observe(sample, now);
      }
      fraction = Math.max(0, Math.min(1, level));
      if (current?.phase === 'sending') pump(current);
    },
    dispose() {
      disposed = true;
      disconnect();
    }
  };
}
