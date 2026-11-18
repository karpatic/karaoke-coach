import {normalizeSong, lyricPosition, publishedLyricsReference} from './lyrics.js';
import {AudioEngine, noteName} from './audio.js';
import {TOLERANCE, alignPitch, scoreInterval, summarize} from './game.js';
import {normalizeContour, contourPitchAt, contourSegments, contourNotes} from './pitch-contour.js';
import {PITCH_WINDOW_MS, smoothContour, LivePitchWindow} from './pitch-smoothing.js';
import {PitchViewport, songPitchRange} from './pitch-viewport.js';
import {LivePitchFilter} from './live-pitch-filter.js';

const $ = id => document.getElementById(id);
const encryptedMode = document.documentElement.dataset.libraryMode === 'encrypted';
let vault = null;
let vaultReady = false;
let unlockBusy = false;
let unlockTicket = 0;
let librarySession = 0;
const referenceRequests = new Map();
const engine = new AudioEngine();
const canvas = $('pitch-canvas');
const ctx = canvas.getContext('2d');
const privacyMessage = encryptedMode ? 'Your microphone stays in your browser. Your songbook stays unlocked only in this tab.' : 'Your microphone stays in your browser. Uploaded songs are processed on this computer.';
const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let library = [];
let importBatches = [];
let importPollTimer = null;
let importRefresh = null;
const NO_SONG = {id:'voice-practice',title:'Just my voice',artist:'Open practice',noTrack:true,
  duration:Infinity,notes:[],phrases:[],bpm:60,key:'Free'};
let listening = false;
let monitorEnabled = false;
const formatTime = time => `${Math.floor(Math.max(0,time) / 60)}:${String(Math.floor(Math.max(0,time) % 60)).padStart(2,'0')}`;
const icons = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const load = (key, fallback) => { if (encryptedMode) return fallback; try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const save = (key, value) => { if (encryptedMode) return; try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing may disable storage. */ } };
let records = load('encore.records.v1', {});
let settings = {...{volume:55, vocalVolume:20, guide:true, octave:true}, ...load('encore.settings.v1', {})};
let song = NO_SONG;
let status = 'idle';
let demo = false;
let transpose = 0;
let time = 0;
let previousTime = 0;
let held = song.notes.map(() => 0);
let trail = [];
let pitch = null;
let displayPitch = null;
let rawPitch = null;
let visualPitch = null;
let countdownStarted = 0;
let lastPitchRead = 0;
let lastUI = 0;
let lastTunerUI = 0;
let lastPhrase = -2;
let requestId = 0;
let microphoneRequest = null;
let feedback = '';
let canvasWidth = 1, canvasHeight = 1;
let lastTrailTime = -Infinity;
let seeking = false;
let resumeAfterSeek = false;
const contourLoads = new Map();
const livePitchWindow = new LivePitchWindow();
const liveDisplayFilter = new LivePitchFilter();
const voiceViewport = new PitchViewport({minSpan:8,historySeconds:3,contractionTau:.65});
const guideViewport = new PitchViewport({minSpan:8,contractionTau:.65});
let referenceRanges = new WeakMap();
let chartRangeLabel = '';
let chartLayoutRequest = null;

function resetLivePitch() {
  livePitchWindow.reset();
  liveDisplayFilter.reset();
  rawPitch = visualPitch = pitch = displayPitch = null;
  lastTrailTime = -Infinity;
}

function referenceRange(track,start,end) {
  let cached = referenceRanges.get(track);
  if (!cached || cached.contour !== track.pitchContour || cached.notes !== track.notes) {
    cached = {contour:track.pitchContour, notes:track.notes, windowKey:null, range:null};
    referenceRanges.set(track,cached);
  }
  // Refit the notes on screen, rather than retaining extremes from the whole recording.
  const from = Math.max(0,Math.floor(start*5)/5);
  const to = Math.ceil(end*5)/5;
  const key = `${from}:${to}`;
  if (key !== cached.windowKey) {
    cached.windowKey = key;
    cached.range = songPitchRange(track,{start:from,end:to,minSpan:8});
  }
  return cached.range ? {min:cached.range.min+transpose,max:cached.range.max+transpose} : null;
}

function pitchWindowMs() { return PITCH_WINDOW_MS[$('difficulty').value] || PITCH_WINDOW_MS.normal; }

function applyReferenceWindow(track) {
  if (!track.rawPitchContour) return null;
  const windowMs = pitchWindowMs();
  if (track.pitchWindowMs !== windowMs) {
    track.pitchContour = smoothContour(track.rawPitchContour, windowMs);
    track.pitchWindowMs = windowMs;
    track.contourScoreReady = false;
  }
  // Defer score-group replacement until a new performance if a retry finishes while paused.
  if (!track.contourScoreReady && (song !== track || status === 'idle' || time === 0)) {
    track.notes = contourNotes(track.pitchContour, track.words || []);
    track.contourScoreReady = true;
    if (song === track && status === 'idle') held = track.notes.map(() => 0);
  }
  return track.pitchContour;
}

function updatePitchWindowNote() {
  $('pitch-window-note').textContent = `${$('difficulty').selectedOptions[0].text} · ${pitchWindowMs()} ms pitch smoothing · ±${Math.round(TOLERANCE[$('difficulty').value]*100)} cents`;
}

async function loadReference(track) {
  if (!track.pitchContourUrl) return null;
  const url = track.pitchContourUrl;
  const session = librarySession;
  if (!contourLoads.has(url)) {
    const controller = new AbortController();
    referenceRequests.set(url,controller);
    const pending = (async()=>{
      if (encryptedMode) {
        if (!vault?.unlocked || !url.startsWith('vault:')) throw new Error('Unlock your songbook to load this guide.');
        return vault.readJSON(url,{signal:controller.signal});
      }
      return api(url,{signal:controller.signal});
    })().then(data=>normalizeContour(data,track.duration)).finally(()=>{
      if (referenceRequests.get(url) === controller) referenceRequests.delete(url);
    });
    contourLoads.set(url,pending);
  }
  try {
    const contour = await contourLoads.get(url);
    if (session !== librarySession || encryptedMode && !vault?.unlocked) return null;
    if (contour) {
      track.rawPitchContour = contour;
      return applyReferenceWindow(track);
    }
    return contour;
  } catch (error) {
    if (session !== librarySession) return null;
    contourLoads.delete(url);
    if (error.name !== 'AbortError' && song === track) setMessage('The smooth pitch guide could not load. The saved note guide is still available.',true);
    return null;
  }
}

const artPalettes = [
  {bg:'#bca0df', ink:'#57426d'},
  {bg:'#efb996', ink:'#956341'},
  {bg:'#aac3aa', ink:'#4b705b'},
  {bg:'#aebdde', ink:'#485e89'},
];
const artShapes = [
  '<g transform="translate(130 58)"><path d="M0-46 10-15 40-26 20 0 44 15 13 17 13 44 0 23-22 40-16 12-43 7-20-6-34-30-8-17Z"/><circle r="20"/><circle r="42"/></g><path d="M0 110 260 0M0 55l260 60" opacity=".25"/>',
  '<g transform="translate(130 55)"><circle r="42"/><circle r="33"/><circle r="24"/><circle r="15"/><path d="M-65 0H65M0-55V55"/></g><path d="M0 20H260M0 90H260" opacity=".25"/>',
  '<g transform="translate(130 65)"><path d="M-59 30Q0-100 59 30M-47 30Q0-74 47 30M-35 30Q0-49 35 30M-23 30Q0-25 23 30M-11 30Q0-1 11 30"/><circle cy="-30" r="9"/></g><path d="M0 98H260M40 0V120M220 0V120" opacity=".25"/>',
  '<g transform="translate(130 58)"><path d="M-60 0q15-55 30 0t30 0 30 0 30 0M-60 12q15-55 30 0t30 0 30 0 30 0M-60-12q15-55 30 0t30 0 30 0 30 0"/><circle r="43"/></g><path d="M0 25H260M0 91H260" opacity=".25"/>',
];

function isSamSong(track) {
  return String(track?.analysis?.separationEngine || '').toLowerCase() === 'sam-audio' ||
    typeof track?.analysis?.separation === 'string' && /^facebook\/sam-audio(?:-|$)/i.test(track.analysis.separation.trim());
}

const terminalImportStates = new Set(['complete', 'partial', 'error']);
function importTracks() {
  const readyIds = new Set(library.map(track => track.id));
  const seen = new Set();
  const tracks = [];
  for (const batch of importBatches) {
    for (const [index, track] of (Array.isArray(batch.tracks) ? batch.tracks : []).entries()) {
      if (!track || readyIds.has(track.songId)) continue;
      const key = track.fingerprint || track.songId || track.jobId || `${batch.id}:${index}`;
      if (seen.has(key)) continue;
      seen.add(key);
      tracks.push({...track, batchStatus: batch.status});
    }
  }
  return tracks;
}

function preparationCard(track, index) {
  const title = String(track.title || 'Your song');
  const artist = String(track.artist || 'Your local music');
  const failed = ['error', 'upload-uncertain'].includes(track.status) || track.batchStatus === 'error' && track.status === 'waiting';
  const stages = {waiting:'Waiting for its turn',uploading:'Reading the song',queued:'Waiting for the GPU',
    decoding:'Reading the song',separating:'Separating the lead vocal',transcribe:'Adding timed lyrics',pitch:'Finding the vocal melody',
    ready:'Adding to your songbook'};
  const message = failed ? track.error || 'Preparation stopped. This song is not ready yet.' : track.message || stages[track.stage] || stages[track.status] || 'Preparing your song';
  const progress = Math.max(0,Math.min(100,Number(track.progress)||0));
  const palette = artPalettes[index % artPalettes.length];
  return `<article class="song-card preparation-card${failed ? ' preparation-error' : ''}" aria-label="${escapeHTML(title)}: ${failed ? 'needs attention' : 'preparing'}"><div class="song-art" style="--art-bg:${palette.bg};--art-ink:${palette.ink}"><svg viewBox="0 0 260 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${artShapes[index % artShapes.length]}</svg><span class="art-number">${failed ? 'NEEDS ATTENTION' : 'PREPARING'}</span><span class="art-caption">META SAM AUDIO</span></div><div class="song-title-row"><h3>${escapeHTML(title)}</h3>${icons(failed ? 'close' : 'note')}</div><p class="song-subtitle">${escapeHTML(artist)}</p><div class="song-footer"><span class="song-tag">SAM AUDIO</span><span>${failed ? 'Not ready' : 'In preparation'}</span></div>${failed ? '' : `<progress class="preparation-progress" max="100" value="${progress}" aria-label="${escapeHTML(title)} preparation progress"></progress>`}<p class="preparation-message">${escapeHTML(message)}</p></article>`;
}

function updateBatchStatus(pending) {
  const batches = importBatches.filter(batch => Array.isArray(batch.tracks) && batch.tracks.length);
  const status = $('batch-status');
  status.hidden = !batches.length;
  if (!batches.length) return;
  const total = batches.reduce((sum,batch) => sum + batch.tracks.length,0);
  const ready = batches.reduce((sum,batch) => sum + batch.tracks.filter(track=>track.status==='ready').length,0);
  const failed = pending.filter(track=>['error','upload-uncertain'].includes(track.status) || track.batchStatus==='error'&&track.status==='waiting').length;
  const processing = pending.length - failed;
  const message = `${ready} of ${total} batch songs ready${processing ? ` · ${processing} preparing` : ''}${failed ? ` · ${failed} need attention` : ''}. You can practice while the rest are prepared.`;
  if (status.textContent !== message) status.textContent = message;
}

function renderSongbook() {
  const focusedSong = $('song-grid').contains(document.activeElement) ? document.activeElement.dataset.song : null;
  const preparing = encryptedMode ? [] : importTracks();
  $('song-grid').innerHTML = [NO_SONG, ...library].map((track, index) => {
    const palette = track.noTrack ? {bg:'#cce89a',ink:'#40512a'} : artPalettes[(index - 1) % artPalettes.length];
    const selected = track.id === song.id;
    const personalBest = track.noTrack ? undefined : records[track.id]?.score;
    return `<button type="button"${track.noTrack ? ' id="voice-practice-button"' : ''} class="song-card${track.noTrack ? ' voice-practice-card' : ''}${selected ? ' selected' : ''}" data-song="${escapeHTML(track.id)}" aria-pressed="${selected}" aria-label="Select ${escapeHTML(track.title)}"><div class="song-art" style="--art-bg:${palette.bg};--art-ink:${palette.ink}"><svg viewBox="0 0 260 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${artShapes[index % artShapes.length]}</svg><span class="art-number">${track.noTrack ? 'YOUR VOICE' : `VOL. ${String(index).padStart(2,'0')}`}</span><span class="art-caption">${track.noTrack ? 'NO SONG. NO TIMER.' : 'META SAM AUDIO'}</span>${selected ? `<span class="selected-badge">${icons('check')}Selected</span>` : ''}</div><div class="song-title-row"><h3>${escapeHTML(track.title)}</h3>${icons(selected ? 'check' : 'arrow')}</div><p class="song-subtitle">${track.noTrack ? 'Sing or hum for as long as you like.' : escapeHTML(track.artist)}</p><div class="song-footer"><span class="song-tag">${track.noTrack ? 'FREE PRACTICE' : 'SAM AUDIO'}</span><span>${track.noTrack ? 'No backing' : 'Original key'}</span><span class="song-duration">${track.noTrack ? 'No limit' : formatTime(track.duration)}</span></div>${personalBest !== undefined ? `<p class="best-score">Personal best · ${Number(personalBest).toLocaleString()}</p>` : ''}</button>`;
  }).join('') + preparing.map((track,index)=>preparationCard(track,index+library.length)).join('');
  const preparingCount = preparing.filter(track=>!['error','upload-uncertain'].includes(track.status) && !(track.batchStatus==='error'&&track.status==='waiting')).length;
  $('library-caption').textContent = encryptedMode && !vault?.unlocked ? 'Songbook locked · Just my voice is ready' : `${library.length} SAM ${library.length === 1 ? 'song' : 'songs'}${preparingCount ? ` · ${preparingCount} preparing` : ''} · Just my voice`;
  updateBatchStatus(preparing);
  $('song-grid').querySelectorAll('[data-song]').forEach(button => {
    button.addEventListener('click', () => selectSong(button.dataset.song));
    if (button.dataset.song === focusedSong) button.focus({preventScroll:true});
  });
}

function selectSong(id) {
  stop();
  if (id !== song.id) engine.releaseSong();
  song = id === NO_SONG.id ? NO_SONG : library.find(track => track.id === id) || NO_SONG;
  voiceViewport.reset();
  guideViewport.reset();
  if (song.imported) { transpose = 0; $('transpose').value = '0'; }
  held = song.notes.map(() => 0);
  const palette = song.noTrack ? {bg:'#cce89a',ink:'#40512a'} : artPalettes[Math.max(0,library.indexOf(song)) % artPalettes.length];
  $('song-title').textContent = song.title;
  $('song-meta').textContent = song.noTrack ? 'Sing or hum with no backing track and no time limit.' : `${song.artist} · SAM Audio guide vocal`;
  $('mini-art').style.background = palette.bg;
  $('mini-art').style.color = palette.ink;
  $('duration-time').textContent = song.noTrack ? 'Live' : formatTime(song.duration);
  $('progress').closest('.track-progress').hidden = !!song.noTrack;
  $('stem-mixer').hidden = !song.imported;
  $('key-note').hidden = !song.imported;
  $('guide').disabled = !!song.imported || !!song.noTrack;
  $('track-notice').textContent = song.imported ? [...(song.warnings || []), 'Automatic lyrics and melody are a practice guide and may miss words or notes.'].join(' ') : '';
  $('download-stems').hidden = encryptedMode || !song.audio;
  const lyricsReference = publishedLyricsReference(song.lyricsReference);
  $('lyrics-source-link').hidden = !lyricsReference;
  if (lyricsReference) {
    $('lyrics-source-link').href = lyricsReference.url;
    $('lyrics-source-link').textContent = `Read published lyrics · ${lyricsReference.provider}`;
    $('lyrics-source-link').title = lyricsReference.requiresSignIn ? 'Full lyrics on this provider require sign-in.' : 'Published lyrics from the artist’s official site.';
  } else { $('lyrics-source-link').removeAttribute('href'); $('lyrics-source-link').textContent = 'Read published lyrics'; $('lyrics-source-link').title = ''; }
  if (song.audio && !encryptedMode) {
    $('download-backing').href = song.audio.instrumental;
    $('download-vocals').href = song.audio.vocals;
  } else { $('download-backing').removeAttribute('href'); $('download-vocals').removeAttribute('href'); }
  renderSongbook();
  lastPhrase = -2;
  updateLyrics();
  updateControls();
  updateStats();
  void loadReference(song);
}

function setMessage(message, error = false) {
  $('player-message').textContent = message;
  $('player-message').classList.toggle('error',error);
}

function updateControls() {
  const active = ['countdown','playing','paused','requesting'].includes(status);
  document.body.classList.toggle('is-playing', status === 'playing');
  $('difficulty').disabled = active;
  $('transpose').disabled = active || !!song.imported || !!song.noTrack;
  $('octave').disabled = active;
  $('demo-button').hidden = active || !!song.imported || !!song.noTrack;
  $('listen-button').hidden = !!song.noTrack || active && !(status === 'paused' && !listening);
  $('seek').disabled = ['countdown','requesting'].includes(status);
  $('stop-button').hidden = !active;
  $('start-button').disabled = ['countdown','requesting'].includes(status);
  const [icon, label] = status === 'playing' ? ['pause','Pause'] : status === 'paused' ? ['play',listening ? 'Keep listening' : 'Keep singing'] : status === 'requesting' ? ['mic',demo || listening ? 'Loading your track…' : 'Connecting mic…'] : status === 'countdown' ? ['mic','Here we go…'] : ['mic','Start singing'];
  $('start-button').innerHTML = `${icons(icon)}<span>${label}</span><span class="button-shortcut">${status === 'playing' ? 'Ⅱ' : '↵'}</span>`;
  $('countdown').hidden = status !== 'countdown';
  $('mode-label').textContent = song.noTrack ? status === 'paused' ? 'OPEN PRACTICE · PAUSED' : 'OPEN PRACTICE · NO BACKING TRACK' : listening && active ? 'LISTENING · MICROPHONE OFF' : demo && active ? 'DEMO MODE · SIMULATED VOICE' : status === 'playing' ? 'YOU’RE ON. MAKE IT YOURS.' : status === 'paused' ? 'TAKE YOUR TIME. WE’RE HERE.' : 'YOUR NEXT GREAT PERFORMANCE';
  $('track-label').textContent = song.noTrack ? 'YOUR VOICE' : listening && active ? 'LISTENING' : demo && active ? 'DEMO PERFORMANCE' : 'ON THE MIC';
  updateMicrophone();
}

function updateMicrophone() {
  const live = engine.hasMicrophone;
  $('voice-status').innerHTML = `${live ? 'Mic on' : listening && status === 'playing' ? 'Listening' : demo && status === 'playing' ? 'Simulated voice' : 'Mic off'} ${icons('mic')}`;
  $('voice-status').classList.toggle('active',live);
  $('mic-test-button').textContent = live ? 'Turn mic off' : 'Enable mic';
  $('mic-test-label').textContent = live ? 'Your microphone is ready' : 'Check your microphone';
  $('monitor-button').textContent = live ? 'Turn mic off' : 'Turn mic on';
  $('monitor-button').setAttribute('aria-pressed',String(live));
}

async function acquireMicrophone() {
  if (engine.hasMicrophone) { monitorEnabled = true; return; }
  if (!microphoneRequest) microphoneRequest = engine.enableMicrophone().finally(() => { microphoneRequest = null; });
  await microphoneRequest;
  monitorEnabled = engine.hasMicrophone;
}

function requestCancelled(ticket) {
  if (ticket === requestId) return false;
  if (demo || listening || (!monitorEnabled && !['playing','paused','countdown','requesting'].includes(status) && !$('settings-dialog').open)) engine.releaseMicrophone();
  return true;
}

function setStartError(message = '') {
  const notice = $('start-error');
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = !message;
}

async function start(isDemo = false, listenOnly = false) {
  if (song.noTrack) { isDemo = false; listenOnly = false; }
  if (status === 'playing') { pause(); return; }
  if (status === 'requesting' || status === 'countdown') return;
  const needsMicrophone = status === 'paused' ? !demo && !listening && !listenOnly : !isDemo && !listenOnly;
  if (needsMicrophone && !engine.hasMicrophone) {
    try { engine.assertMicrophoneSupported(); }
    catch (error) { setStartError(error.message); setMessage(error.message,true); return; }
  }
  setStartError();
  if (status === 'paused') {
    if (listenOnly) { listening = true; demo = false; monitorEnabled = false; engine.releaseMicrophone(); }
    if (time >= song.duration) { time = previousTime = 0; held = song.notes.map(() => 0); }
    const ticket = ++requestId;
    status = 'requesting';
    updateControls();
    try {
      await engine.init();
      if (requestCancelled(ticket)) return;
      if (!demo && !listening && !engine.hasMicrophone) await acquireMicrophone();
      if (requestCancelled(ticket)) return;
      await loadReference(song);
      if (requestCancelled(ticket)) return;
      await engine.prepareSong(song);
      if (requestCancelled(ticket)) return;
      resetLivePitch();
      schedulePlayback(time);
      previousTime = time;
      status = 'playing';
      setMessage(song.noTrack ? 'Open practice. Watch your voice for as long as you like.' : listening ? 'Listening only. Adjust the guide vocal while the track plays.' : demo ? 'Demo mode uses a simulated voice. Your microphone is off.' : 'You’re on. Follow the melody and hold the notes.');
      updateControls();
    } catch (error) {
      if (ticket !== requestId) return;
      status = 'paused';
      setStartError(error.message);
      setMessage(error.message, true);
      updateControls();
    }
    return;
  }
  if (status === 'requesting' || status === 'countdown') return;
  const ticket = ++requestId;
  status = 'requesting';
  demo = isDemo;
  listening = listenOnly;
  updateControls();
  setMessage(isDemo || listenOnly ? 'Loading your track…' : 'Allow microphone access in your browser to start singing.');
  try {
    await engine.init();
    if (requestCancelled(ticket)) return;
    if (isDemo || listenOnly) { monitorEnabled = false; engine.releaseMicrophone(); }
    else await acquireMicrophone();
    if (requestCancelled(ticket)) return;
    await loadReference(song);
    if (requestCancelled(ticket)) return;
    await engine.prepareSong(song);
    if (requestCancelled(ticket)) return;
    held = song.notes.map(() => 0);
    resetLivePitch();
    trail = [];
    time = previousTime = 0;
    pitch = displayPitch = null;
    lastTrailTime = -Infinity;
    lastPhrase = -2;
    countdownStarted = performance.now();
    status = listenOnly ? 'playing' : 'countdown';
    if (listenOnly) schedulePlayback(0);
    $('countdown').textContent = '3';
    setMessage(listenOnly ? 'Listening only. Your microphone is off.' : isDemo ? 'Demo mode uses a simulated voice. Your microphone is off.' : 'Headphones help your microphone hear just your voice.');
    updateControls();
    updateStats();
    updateLyrics();
  } catch (error) {
    if (ticket !== requestId) return;
    if (!monitorEnabled) engine.releaseMicrophone();
    status = 'idle';
    setStartError(error.message);
    setMessage(error.message, true);
    updateControls();
  }
}

function pause() {
  if (status !== 'playing') return;
  time = engine.getTime();
  engine.pause();
  resetLivePitch();
  status = 'paused';
  feedback = '';
  setMessage(listening ? 'Listening paused. Resume whenever you like.' : demo ? 'Demo paused. Pick up right where you left off.' : 'Paused. Your microphone is still on, so you can keep watching your pitch.');
  updateControls();
}

function stop() {
  setStartError();
  requestId++;
  engine.stop();
  engine.cancelPreparation();
  if (!monitorEnabled) engine.releaseMicrophone();
  status = 'idle';
  demo = false;
  listening = false;
  time = previousTime = 0;
  pitch = displayPitch = null;
  resetLivePitch();
  lastTrailTime = -Infinity;
  seeking = resumeAfterSeek = false;
  $('progress').classList.remove('is-seeking');
  trail = [];
  feedback = '';
  held = song.notes.map(() => 0);
  lastPhrase = -2;
  $('chart-feedback').textContent = '';
  setMessage(privacyMessage);
  updateControls();
  updateStats();
  updateLyrics();
}

function finish() {
  status = 'finished';
  time = song.duration;
  engine.stop();
  if (!monitorEnabled) engine.releaseMicrophone();
  if (listening || !song.notes.length) {
    feedback = '';
    pitch = displayPitch = null;
    setMessage(listening ? 'Track complete. Ready to sing it yourself?' : 'Practice complete. This track has no detected melody to score.');
    updateControls();
    updateStats();
    updateLyrics();
    return;
  }
  const result = summarize(song.notes,held);
  const personalBest = records[song.id]?.score || 0;
  if (!demo && result.score > personalBest) {
    records[song.id] = {score:result.score, accuracy:result.accuracy};
    save('encore.records.v1',records);
    renderSongbook();
  }
  $('result-kicker').textContent = demo ? 'DEMO COMPLETE · SIMULATED PERFORMANCE' : result.score > personalBest ? 'A NEW PERSONAL BEST' : 'THAT WAS YOUR MOMENT';
  $('result-title').textContent = demo ? 'Your turn to shine.' : result.accuracy >= 75 ? 'Look at you go.' : result.accuracy >= 35 ? 'You found your groove.' : 'Every voice starts somewhere.';
  $('result-song').textContent = song.title;
  $('result-score').textContent = result.score.toLocaleString();
  $('result-accuracy').textContent = `${result.accuracy}%`;
  $('result-streak').textContent = `${result.bestStreak}×`;
  $('result-notes').textContent = `${result.hitNotes}/${song.notes.length}`;
  $('result-note').textContent = demo ? 'That was a simulated voice, so this score is not saved. Try it with your own voice next.' : result.score === 0 ? 'No matching pitch was detected. Check your mic in sound settings, or try Easy mode. Humming counts too.' : encryptedMode ? 'Your practice score stays in this unlocked session.' : 'Your personal best is saved on this device. Come back for an encore whenever you like.';
  feedback = '';
  pitch = displayPitch = null;
  setMessage(demo ? 'Demo complete. Ready to try it with your own voice?' : 'That’s a wrap. Another song is always a good idea.');
  updateControls();
  updateStats();
  $('result-dialog').showModal();
}

function updateStats() {
  const result = summarize(song.notes,held,time);
  $('score-value').textContent = listening || !song.notes.length ? '—' : String(result.score).padStart(4,'0');
  $('streak-value').textContent = result.streak;
  updateProgress();
}

function updateProgress() {
  if (song.noTrack) return;
  const label = formatTime(time);
  if ($('current-time').textContent !== label) $('current-time').textContent = label;
  const percent = Math.min(100, time/song.duration*100);
  $('progress-fill').style.width = `${percent}%`;
  $('seek').max = String(song.duration);
  if (!seeking) $('seek').value = String(time);
  const accessible = `${label} of ${formatTime(song.duration)}`;
  if ($('seek').getAttribute('aria-valuetext') !== accessible) $('seek').setAttribute('aria-valuetext',accessible);
}

function beginSeek() {
  if (song.noTrack || seeking || ['countdown','requesting'].includes(status)) return;
  seeking = true;
  resumeAfterSeek = status === 'playing';
  if (resumeAfterSeek) pause();
  $('progress').classList.add('is-seeking');
}

function seekTo(value) {
  if (song.noTrack || ['countdown','requesting'].includes(status)) return;
  if (!seeking) beginSeek();
  time = previousTime = engine.seek(song, Number(value), transpose, false);
  status = 'paused';
  held = song.notes.map(() => 0);
  trail = [];
  pitch = displayPitch = null;
  lastTrailTime = -Infinity;
  resetLivePitch();
  voiceViewport.reset();
  guideViewport.reset();
  feedback = '';
  lastPhrase = -2;
  $('chart-feedback').textContent = '';
  updateControls();
  updateStats();
  updateLyrics();
  setMessage(`Paused at ${formatTime(time)}. Resume from here whenever you’re ready.`);
}

function endSeek() {
  if (!seeking) return;
  const resume = resumeAfterSeek && time < song.duration;
  seeking = resumeAfterSeek = false;
  $('progress').classList.remove('is-seeking');
  updateProgress();
  if (resume) void start(demo,listening);
}

function updateLyrics() {
  if (song.noTrack) {
    if (lastPhrase === 'free') return;
    lastPhrase = 'free';
    $('lyrics-context').textContent = 'NO SONG. NO TIMER.';
    $('lyrics-current').textContent = 'Just you and your voice';
    $('lyrics-next').textContent = 'Sing, hum, explore. Stop whenever you like.';
    return;
  }
  const active = ['playing','paused','finished'].includes(status);
  const {index, word, before} = lyricPosition(song.phrases, time, active);
  if (index < 0) {
    if (lastPhrase === 'empty') return;
    lastPhrase = 'empty';
    $('lyrics-context').textContent = 'Make it your own';
    $('lyrics-current').textContent = song.imported ? 'No lyrics were detected' : '♪';
    $('lyrics-next').textContent = song.imported ? 'You can still sing along with the guide vocal.' : '';
    return;
  }
  const phrase = song.phrases[index];
  const timed = phrase.words?.length > 0;
  const lineNotes = song.notes.filter(note => note.start >= phrase.start && note.start < phrase.end);
  const words = timed ? phrase.words : phrase.text.split(/\s+/).map(text => ({text}));
  const proportion = active && lineNotes.length ? lineNotes.filter(note => time >= note.start).length / lineNotes.length : 0;
  const sungWords = Math.floor(proportion*words.length);
  const signature = `${index}:${word}:${timed ? time >= phrase.end : sungWords}:${before}`;
  if (signature === lastPhrase) return;
  lastPhrase = signature;
  $('lyrics-context').textContent = before ? phrase.start > time && active ? 'Coming up next' : 'Take a breath. You’ve got this.' : song.phrases[index-1]?.text || 'Here’s your moment.';
  $('lyrics-current').replaceChildren(...words.flatMap((item,i) => {
    const span = document.createElement('span');
    span.className = !before && (timed ? time >= item.end : i < sungWords) ? 'sung' : '';
    if (timed && i === word) span.classList.add('word-active');
    span.textContent = item.text.trim();
    return i < words.length-1 ? [span, document.createTextNode(' ')] : [span];
  }));
  $('lyrics-next').textContent = song.phrases[index+1]?.text || (song.imported ? 'Your voice. Your stage.' : 'Bring it home. ♪');
}

function getTarget(at = time) { return song.notes.find(note => at >= note.start && at < note.start + note.duration); }
function getReferencePitch(at = time) {
  const midi = song.pitchContour ? contourPitchAt(song.pitchContour, at) : getTarget(at)?.midi;
  return Number.isFinite(midi) ? midi + transpose : null;
}
function schedulePlayback(offset) {
  if (song.noTrack) engine.startPractice(offset);
  else engine.scheduleSong(song,offset,transpose);
}

function tick(now) {
  if (status === 'countdown') {
    const remaining = 3 - (now-countdownStarted)/1000;
    if (remaining <= 0) {
      resetLivePitch();
      schedulePlayback(0);
      status = 'playing';
      previousTime = time = 0;
      updateControls();
    } else $('countdown').textContent = Math.ceil(remaining);
  }
  if (engine.pitchMode === 'worklet' || now-lastPitchRead >= 20) {
    lastPitchRead = now;
    if (demo && status === 'playing') {
      // Intentionally imperfect sample performance. Never saved as a personal best.
      const at = engine.getTime();
      const target = getReferencePitch(at);
      const midi = target === null ? null : target + Math.sin(at*4.2)*0.14 + (Math.sin(at*.71)>.92 ? 1.1 : 0);
      rawPitch = pitch = midi === null ? null : {midi, frequency:440*2**((midi-69)/12),audioTime:engine.context.currentTime,songTime:at};
    } else {
      rawPitch = engine.getPitch();
      pitch = livePitchWindow.process(rawPitch, pitchWindowMs());
    }
  }
  // The display follows actual microphone MIDI, independent of the target's octave.
  // Scoring below keeps its own timestamped difficulty window and octave matching.
  visualPitch = liveDisplayFilter.update(now/1000,rawPitch?.midi ?? null,rawPitch?.audioTime);
  displayPitch = visualPitch?.midi ?? null;
  if (status === 'playing') {
    time = Math.min(song.duration,engine.getTime());
    updateProgress();
    const captureTime = Math.min(time, Math.max(0, Number.isFinite(pitch?.songTime) ? pitch.songTime : time));
    // Align the voice by audio-window center, not by its later UI delivery time.
    if (!listening && pitch && captureTime > previousTime) {
      const scoringNotes = transpose ? song.notes.map(note => ({...note,midi:note.midi+transpose})) : song.notes;
      scoreInterval(scoringNotes, held, Math.max(previousTime,captureTime-(demo ? .12 : .04)),captureTime,pitch.midi,TOLERANCE[$('difficulty').value],settings.octave,song.pitchContour ? getReferencePitch : null);
      previousTime = captureTime;
    } else if (!pitch) previousTime = Math.max(previousTime, time-.12);
    const reference = getReferencePitch(captureTime);
    let matching = !!song.noTrack && !!pitch;
    if (pitch && reference !== null) {
      const delta = alignPitch(pitch.midi,reference,settings.octave) - reference;
      matching = Math.abs(delta) <= TOLERANCE[$('difficulty').value];
      feedback = matching ? Math.abs(delta)<.25 ? 'Right on. ✦' : 'You’ve got it' : delta>0 ? 'A little lower ↓' : 'A little higher ↑';
    } else feedback = song.noTrack ? pitch ? 'Your voice' : 'Sing or hum' : reference !== null ? 'Find your note' : 'Breathe';
    if (!listening && visualPitch && visualPitch.captureTime > lastTrailTime) {
      trail.push({time,midi:displayPitch,matching});
      lastTrailTime = visualPitch.captureTime;
    } else if (!visualPitch && trail.length && trail.at(-1).midi !== null) {
      trail.push({time,midi:null,matching:false});
    }
    trail = trail.filter(point => point.time>time-6);
    if (!demo && !listening && !engine.hasMicrophone) { pause(); setMessage('Your microphone disconnected. Reconnect it and press Keep singing.',true); }
    else if (time >= song.duration) finish();
  }
  if (now-lastUI >= 90) {
    lastUI = now;
    updateStats();
    updateLyrics();
    $('chart-feedback').textContent = status === 'playing' && !listening ? feedback : '';
    if ($('settings-dialog').open) {
      updateMicrophone();
    }
  }
  if (now-lastTunerUI >= 32) {
    lastTunerUI = now;
    const reading = displayPitch === null ? null : `${noteName(displayPitch)} · ${Math.round(440*2**((displayPitch-69)/12))} Hz${demo ? ' · demo' : ''}`;
    const label = reading || (status === 'paused' ? 'Paused · take a breath' : listening && status === 'playing' ? 'Listen and follow the melody' : status === 'playing' ? 'Sing a steady note' : 'Sing to light it up');
    if ($('tuner-label').textContent !== label) $('tuner-label').textContent = label;
    if ($('settings-dialog').open) $('mic-test-output').textContent = reading || (engine.hasMicrophone ? 'Listening… sing or hum' : 'Sing a steady note');
  }
  drawChart(now);
  requestAnimationFrame(tick);
}

function resizeCanvas() {
  const bounds = canvas.getBoundingClientRect();
  canvasWidth = bounds.width;
  canvasHeight = bounds.height;
  const ratio = Math.min(window.devicePixelRatio||1,2);
  const width = Math.max(1,Math.round(bounds.width*ratio));
  const height = Math.max(1,Math.round(bounds.height*ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(ratio,0,0,ratio,0,0);
}

function fitChartToWindow() {
  chartLayoutRequest = null;
  const wrap = $('chart-wrap');
  const stage = $('stage').getBoundingClientRect();
  const chart = wrap.getBoundingClientRect();
  const styles = getComputedStyle(wrap);
  const oldMinimum = parseFloat(styles.getPropertyValue('--chart-unscaled-min-height')) || 160;
  const minimum = parseFloat(styles.getPropertyValue('--chart-min-height')) || 110;
  const bottomPadding = parseFloat(getComputedStyle(document.querySelector('.practice-space')).paddingBottom) || 0;
  const windowHeight = window.visualViewport?.height || window.innerHeight;
  const available = windowHeight - (stage.top + window.scrollY) - (stage.height - chart.height) - bottomPadding;
  const height = Math.max(minimum,Math.max(oldMinimum,available)*2/3);
  // Only the graph shrinks. Header, lyrics and playback controls keep their size.
  if (Math.abs(chart.height-height) > .5) wrap.style.setProperty('--chart-height',`${height.toFixed(2)}px`);
}

function scheduleChartLayout() {
  if (chartLayoutRequest === null) chartLayoutRequest = requestAnimationFrame(fitChartToWindow);
}

function roundedRect(x,y,w,h,r) { ctx.beginPath(); ctx.roundRect(x,y,Math.max(1,w),h,r); }

function drawChart(now) {
  const w = canvasWidth, h = canvasHeight;
  const left = 45, right = w-20;
  const hit = Math.round(w*.25+15);
  const secondsVisible = w < 600 ? 5.3 : 8.2;
  const speed = (right-hit)/secondsVisible;
  const monitoring = !!song.noTrack;
  voiceViewport.update(now/1000,displayPitch,visualPitch?.captureTime);
  if (visualPitch) voiceViewport.ensureVisible(displayPitch);
  const liveRange = voiceViewport.range;
  let guideRange = monitoring ? null : referenceRange(song,time-(hit-left)/speed,time+secondsVisible);
  if (!monitoring && engine.hasMicrophone && voiceViewport.hasVoice) guideRange = guideRange ?
    {min:Math.min(guideRange.min,liveRange.min),max:Math.max(guideRange.max,liveRange.max)} : liveRange;
  if (!monitoring) {
    guideViewport.followRange(now/1000,guideRange);
    if (visualPitch) guideViewport.ensureVisible(displayPitch);
  }
  const {min,max} = monitoring ? liveRange : guideViewport.range;
  const hasRange = monitoring ? voiceViewport.hasVoice : guideViewport.hasVoice;
  const rangeHint = monitoring ? engine.hasMicrophone ? 'Sing to set the range' : 'Turn mic on to set the range' : 'Waiting for the melody';
  if ($('chart-range-hint').hidden !== hasRange) $('chart-range-hint').hidden = hasRange;
  if (!hasRange && $('chart-range-hint').textContent !== rangeHint) $('chart-range-hint').textContent = rangeHint;
  const rangeLabel = hasRange ?
    `Pitch chart from ${noteName(min)} to ${noteName(max)}. ${monitoring ? 'The range follows your recent voice.' : 'The range fits the current phrase and your voice.'} Sing higher to move up and lower to move down. Follow the melody at the lime line.` :
    `Pitch chart. ${rangeHint}. The scale appears when there is a detected voice or melody.`;
  if (rangeLabel !== chartRangeLabel) {
    chartRangeLabel = rangeLabel;
    canvas.setAttribute('aria-label',rangeLabel);
  }
  const y = midi => h-24-(midi-min)/(max-min)*(h-59);
  const barHeight = Math.min(16,(h-59)/(max-min)*.85);
  const currentTarget = getTarget();
  const reference = getReferencePitch(Number.isFinite(pitch?.songTime) ? pitch.songTime : time);
  const isMatching = status === 'playing' && reference !== null && pitch && Math.abs(alignPitch(pitch.midi,reference,settings.octave)-reference)<=TOLERANCE[$('difficulty').value];
  ctx.clearRect(0,0,w,h);

  const labelSize = h < 180 ? 8 : 10;
  ctx.font = `${labelSize}px "DM Sans",sans-serif`;
  ctx.textBaseline = 'middle';
  const notePixels = (h-59)/(max-min);
  for (let note = Math.ceil(min); hasRange && note <= max; note++) {
    const yy = y(note);
    const accidental = [1,3,6,8,10].includes((note%12+12)%12);
    // Show chromatic detail when there is room; keep broad ranges legible.
    if (notePixels < labelSize*1.6 && accidental || notePixels < labelSize*.65 && note%12!==0) continue;
    ctx.strokeStyle = accidental ? '#b59bc00d' : '#b59bc020';
    ctx.lineWidth = 1;
    ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(w,yy);ctx.stroke();
    ctx.fillStyle = note%12===0 ? '#c2adc9' : accidental ? '#82728e' : '#a596af';
    ctx.fillText(noteName(note),12,yy);
  }
  const beat = 60/song.bpm;
  const startBeat = Math.floor((time-(hit-left)/speed)/beat);
  const endBeat = Math.ceil((time+secondsVisible)/beat);
  for (let b=startBeat;!song.noTrack && b<=endBeat;b++) {
    const x=hit+(b*beat-time)*speed;
    if (x<left || x>w || b<0) continue;
    ctx.strokeStyle = b%4===0 ? '#c5aed014' : '#c5aed007';
    ctx.setLineDash(b%4===0 ? [] : [2,6]);ctx.beginPath();ctx.moveTo(x,28);ctx.lineTo(x,h-10);ctx.stroke();ctx.setLineDash([]);
  }
  const glow=ctx.createLinearGradient(hit-24,0,hit+24,0);glow.addColorStop(0,'#d4f88b00');glow.addColorStop(.5,isMatching?'#d4f88b18':'#d4f88b08');glow.addColorStop(1,'#d4f88b00');ctx.fillStyle=glow;ctx.fillRect(hit-24,25,48,h-35);

  if (song.pitchContour) {
    const segments = contourSegments(song.pitchContour,time-(hit-left)/speed,time+secondsVisible);
    ctx.save();
    ctx.beginPath();ctx.rect(left,27,w-left,h-42);ctx.clip();
    ctx.beginPath();
    for (const segment of segments) {
      if (segment.length === 1) {
        const frame=segment[0], x=hit+(frame.time-time)*speed, yy=y(frame.midi+transpose);
        ctx.moveTo(x-song.pitchContour.hopSeconds*speed/2,yy);
        ctx.lineTo(x+song.pitchContour.hopSeconds*speed/2,yy);
        continue;
      }
      segment.forEach((frame,index) => {
        const x=hit+(frame.time-time)*speed, yy=y(frame.midi+transpose);
        if (!index) ctx.moveTo(x,yy); else ctx.lineTo(x,yy);
      });
    }
    ctx.lineCap='round';ctx.lineJoin='round';
    // The wide band is the selected pitch tolerance, not quantized note rectangles.
    ctx.strokeStyle='#c8afe9';
    ctx.lineWidth=Math.max(4,2*TOLERANCE[$('difficulty').value]*(h-59)/(max-min));
    ctx.globalAlpha=.18;ctx.stroke();
    const color=ctx.createLinearGradient(left,0,w,0);
    const position=Math.max(0,Math.min(1,(hit-left)/(w-left)));
    color.addColorStop(0,'#786489');color.addColorStop(position,'#c8afe9');color.addColorStop(1,'#c8afe9');
    ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.globalAlpha=1;ctx.stroke();
    ctx.restore();
    const current = getReferencePitch();
    if (current !== null) {
      ctx.beginPath();ctx.arc(hit,y(current),3.5,0,Math.PI*2);ctx.fillStyle='#d8c5ef';ctx.fill();
    }
  } else song.notes.forEach((note,i) => {
    const x = hit+(note.start-time)*speed;
    const width = note.duration*speed;
    if (x+width < left || x > w+5) return;
    const yy = y(note.midi+transpose)-barHeight/2;
    const passed = note.start+note.duration < time;
    const success = held[i] >= note.duration*.45;
    const active = status==='playing' && note===currentTarget;
    const matched = passed ? success : active && isMatching;
    ctx.globalAlpha = passed ? success ? .72 : .26 : 1;
    ctx.fillStyle = matched ? '#ccefa1' : active ? '#c8afe9' : '#a587c0';
    ctx.strokeStyle = matched ? '#e2ffb7' : '#cfb7e47a';
    ctx.lineWidth = 1;
    if (active && matched) { ctx.shadowColor='#c8fa85';ctx.shadowBlur=13; }
    const clippedX=Math.max(left,x);const clippedW=Math.min(width-(clippedX-x),w-clippedX+5);
    roundedRect(clippedX,yy,clippedW,barHeight,3);ctx.fill();ctx.stroke();ctx.shadowBlur=0;
    if (width>33 && x>left-4) {
      ctx.fillStyle = matched ? '#40512a' : '#3a294c';
      ctx.font = '8px "DM Sans",sans-serif';
      const lyric=ctx.measureText(note.lyric || '').width<width-9?(note.lyric || ''):'';
      ctx.fillText(lyric,x+6,yy+barHeight/2+.5);
    }
    ctx.globalAlpha=1;
  });

  // The trail only contains detected microphone pitch or the explicitly labeled demo.
  for (const matching of [false,true]) {
    ctx.strokeStyle=matching?'#d4f88b':'#f1c899';ctx.lineWidth=2.5;ctx.lineCap='round';
    ctx.shadowColor=ctx.strokeStyle;ctx.shadowBlur=7;ctx.beginPath();
    for (let i=1;i<trail.length;i++) {
      const a=trail[i-1],b=trail[i];
      if (b.matching !== matching || a.midi===null || b.midi===null || b.time-a.time>.2 || Math.abs(a.midi-b.midi)>3) continue;
      const ax=hit+(a.time-time)*speed,bx=hit+(b.time-time)*speed;
      if (bx<left) continue;
      ctx.moveTo(Math.max(left,ax),Math.max(27,Math.min(h-15,y(a.midi))));
      ctx.lineTo(bx,Math.max(27,Math.min(h-15,y(b.midi))));
    }
    ctx.stroke();
  }
  ctx.shadowBlur=0;
  ctx.strokeStyle='#d4f88b88';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(hit,25);ctx.lineTo(hit,h-10);ctx.stroke();
  ctx.fillStyle='#d4f88b';ctx.beginPath();ctx.moveTo(hit-3,25);ctx.lineTo(hit+3,25);ctx.lineTo(hit,30);ctx.closePath();ctx.fill();
  if (displayPitch !== null) {
    ctx.globalAlpha = visualPitch?.opacity ?? 1;
    const yy=Math.max(30,Math.min(h-15,y(displayPitch)));
    ctx.shadowColor='#d4f88b';ctx.shadowBlur=16;ctx.beginPath();ctx.arc(hit,yy,5,0,Math.PI*2);ctx.fillStyle='#e2ffb4';ctx.fill();ctx.shadowBlur=0;ctx.strokeStyle='#f7ffe9';ctx.lineWidth=1.5;ctx.stroke();ctx.globalAlpha=1;
  } else if (status==='idle' && song.notes.length) {
    const yy=y(song.notes[0].midi+transpose);
    ctx.strokeStyle='#d4f88b66';ctx.lineWidth=1;ctx.setLineDash([2,3]);ctx.beginPath();ctx.arc(hit,yy,8,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);
  }
  const fade=ctx.createLinearGradient(w-65,0,w,0);fade.addColorStop(0,'#241e2b00');fade.addColorStop(1,'#241e2b');ctx.fillStyle=fade;ctx.fillRect(w-65,25,65,h-35);
}

function saveSettings() { save('encore.settings.v1',settings); }
function showDialog(id) {
  if (status==='playing') pause();
  if (status==='countdown'||status==='requesting') stop();
  $(id).showModal();
}
$('start-button').addEventListener('click',()=>start(false));
$('demo-button').addEventListener('click',()=>start(true));
$('listen-button').addEventListener('click',()=>start(false,true));
$('stop-button').addEventListener('click',stop);
$('monitor-button').addEventListener('click',async()=>{
  if (engine.hasMicrophone) {
    monitorEnabled = false;
    if (['countdown','requesting'].includes(status)) stop();
    else if (status === 'playing' && !listening && !demo) pause();
    engine.releaseMicrophone();
    resetLivePitch();
    pitch = displayPitch = null;
    updateMicrophone();
    setMessage('Microphone off.');
    return;
  }
  $('monitor-button').disabled = true;
  try {
    await acquireMicrophone();
    if (demo) { held = song.notes.map(()=>0); trail = []; previousTime = time; }
    listening = demo = false;
    resetLivePitch();
    setMessage('Your microphone is on. Sing or hum to see your pitch, even while the song is stopped.');
  } catch (error) { setMessage(error.message,true); }
  finally { $('monitor-button').disabled = false; updateControls(); }
});
$('seek').addEventListener('pointerdown',beginSeek);
$('seek').addEventListener('input',event=>seekTo(event.target.value));
$('seek').addEventListener('change',endSeek);
$('seek').addEventListener('pointerup',endSeek);
$('seek').addEventListener('pointercancel',endSeek);
$('seek').addEventListener('blur',endSeek);
$('seek').addEventListener('keydown',event=>{
  const steps={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,PageDown:-5,PageUp:5};
  if (!(event.key in steps) && !['Home','End'].includes(event.key)) return;
  event.preventDefault();
  const next=event.key==='Home' ? 0 : event.key==='End' ? song.duration : time+steps[event.key];
  beginSeek();
  seekTo(next);
  endSeek();
});
$('difficulty').addEventListener('change',()=>{
  applyReferenceWindow(song);
  resetLivePitch();
  pitch = displayPitch = null;
  updatePitchWindowNote();
  updateStats();
  setMessage(`${$('difficulty').selectedOptions[0].text} mode · ${pitchWindowMs()} ms smoothing · match within ±${Math.round(TOLERANCE[$('difficulty').value]*100)} cents.`);
});
$('transpose').addEventListener('change',()=>{transpose=Number($('transpose').value);displayPitch=null;setMessage(transpose ? 'The melody and backing track will follow your selected key.' : privacyMessage);});
$('how-button').addEventListener('click',()=>showDialog('help-dialog'));
$('settings-button').addEventListener('click',()=>showDialog('settings-dialog'));
document.querySelectorAll('.dialog-close,.dialog-done').forEach(button=>button.addEventListener('click',()=>button.closest('dialog').close()));
document.querySelectorAll('dialog').forEach(dialog=>dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}}));
$('settings-dialog').addEventListener('close',()=>{if(!monitorEnabled&&!['playing','paused','countdown'].includes(status)){engine.releaseMicrophone();pitch=displayPitch=null;updateMicrophone();}});
$('volume').value=settings.volume;
$('backing-level').value=settings.volume;
$('backing-level-output').textContent=`${settings.volume}%`;
$('vocal-level').value=settings.vocalVolume;
$('vocal-level-output').textContent=`${settings.vocalVolume}%`;
engine.setVocalVolume(settings.vocalVolume/100);
$('volume-output').textContent=`${settings.volume}%`;
engine.setVolume(settings.volume/100);
$('guide').checked=settings.guide;
engine.setGuide(settings.guide);
$('octave').checked=settings.octave;
function setBacking(value) {
  settings.volume = Number(value);
  engine.setVolume(settings.volume/100);
  $('volume').value = $('backing-level').value = settings.volume;
  $('volume-output').textContent = $('backing-level-output').textContent = `${settings.volume}%`;
  saveSettings();
}
$('volume').addEventListener('input',event=>setBacking(event.target.value));
$('backing-level').addEventListener('input',event=>setBacking(event.target.value));
$('vocal-level').addEventListener('input',event=>{
  settings.vocalVolume=Number(event.target.value);
  engine.setVocalVolume(settings.vocalVolume/100);
  $('vocal-level-output').textContent=`${settings.vocalVolume}%`;
  saveSettings();
});
$('guide').addEventListener('change',event=>{settings.guide=event.target.checked;engine.setGuide(settings.guide);saveSettings();});
$('octave').addEventListener('change',event=>{settings.octave=event.target.checked;saveSettings();});
$('mic-test-button').addEventListener('click',async()=>{
  $('mic-error').textContent='';
  if(engine.hasMicrophone){monitorEnabled=false;engine.releaseMicrophone();resetLivePitch();pitch=displayPitch=null;updateMicrophone();return;}
  $('mic-test-button').disabled=true;
  try{await acquireMicrophone();if(!monitorEnabled&&!$('settings-dialog').open&&!['playing','countdown','requesting','paused'].includes(status))engine.releaseMicrophone();}
  catch(error){$('mic-error').textContent=error.message;}
  finally{$('mic-test-button').disabled=false;updateMicrophone();}
});
$('play-again').addEventListener('click',()=>{const isDemo=demo;$('result-dialog').close();stop();start(isDemo);});
$('another-song').addEventListener('click',()=>{$('result-dialog').close();stop();$('song-library').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});
$('review-song').addEventListener('click',()=>{$('result-dialog').close();$('seek').focus();});
document.addEventListener('keydown',event=>{
  if(document.querySelector('dialog[open]')||['INPUT','SELECT','TEXTAREA','BUTTON','A'].includes(document.activeElement.tagName)||event.repeat)return;
  if(event.code==='Space'||event.code==='Enter'){event.preventDefault();start(false);}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&status==='playing')pause();});
window.addEventListener('pagehide',()=>{
  if (encryptedMode) lockSongbook(false);
  if(status==='playing')pause();
  if(status==='countdown'||status==='requesting')stop();
  monitorEnabled=false;
  engine.releaseMicrophone();
  updateMicrophone();
});
new ResizeObserver(resizeCanvas).observe(canvas);
const chartLayoutObserver = new ResizeObserver(scheduleChartLayout);
for (const selector of ['.site-header','.intro','#stage','.now-playing','.player-bottom','.lyrics','.monitor-row']) {
  chartLayoutObserver.observe(document.querySelector(selector));
}
window.addEventListener('resize',scheduleChartLayout);
window.visualViewport?.addEventListener('resize',scheduleChartLayout);
updatePitchWindowNote();
selectSong(song.id);
fitChartToWindow();
resizeCanvas();
requestAnimationFrame(tick);


async function api(path, options = {}) {
  if (encryptedMode) throw new Error('Song preparation is unavailable in this player.');
  const response = await fetch(path, options);
  let data;
  try { data = await response.json(); } catch { throw new Error('The local processing server is not responding. Start Karaoke Coach with npm run dev.'); }
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : data.error || 'The local server could not complete that request.');
  return data;
}

function updateLibrary(tracks) {
  if (!Array.isArray(tracks)) throw new Error('The local song library could not be read.');
  library = tracks.filter(isSamSong).map(normalizeSong).filter(Boolean)
    .map(track => track.id === song.id ? song : track);
}

async function refreshLibrary(selectId) {
  if (encryptedMode) { renderSongbook(); return; }
  updateLibrary(await api('/api/songs'));
  renderSongbook();
  if (selectId && library.some(track => track.id === selectId)) selectSong(selectId);
}

function importsAreActive() {
  return importBatches.some(batch => !terminalImportStates.has(batch.status) ||
    (Array.isArray(batch.tracks) ? batch.tracks : []).some(track=>['queued','processing','uploading'].includes(track.status))) ||
    importTracks().some(track=>track.status==='ready');
}

async function refreshImports(refreshSongs = false) {
  if (encryptedMode) return;
  if (importRefresh) return importRefresh;
  clearTimeout(importPollTimer);
  importPollTimer = null;
  importRefresh = (async()=>{
    const [batches, tracks] = await Promise.all([api('/api/imports'), refreshSongs ? api('/api/songs') : null]);
    if (!Array.isArray(batches)) throw new Error('The local batch status could not be read.');
    importBatches = batches.filter(batch=>batch && typeof batch.id === 'string');
    if (refreshSongs) updateLibrary(tracks);
    renderSongbook();
  })();
  try { await importRefresh; }
  catch {
    if (importBatches.length) {
      $('batch-status').hidden = false;
      $('batch-status').textContent = 'Batch progress is temporarily unavailable. Prepared songs remain playable.';
    }
  } finally {
    importRefresh = null;
    if (importsAreActive()) importPollTimer = setTimeout(()=>void refreshImports(true),12000);
  }
}

// Reopening the app also discovers a newly started or resumed batch without polling an idle app.
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshImports(true);});
window.addEventListener('focus',()=>void refreshImports(true));

let watchingJob = null;
let selectedFile = null;
let processorReady = false;
let uploadBusy = false;
let uploadStage = '';
const uploadSteps = ['decoding', 'separating', 'transcribe', 'pitch'];
const audioExtensions = /\.(mp3|wav|flac|m4a|ogg|aac)$/i;
const defaultFileSummary = $('file-summary').textContent;

function uploadMessage(text, error = false) {
  $('upload-status').textContent = text;
  $('upload-status').classList.toggle('error', error);
}

function updateUploadControls() {
  $('upload-submit').disabled = uploadBusy || !processorReady || !selectedFile;
  $('song-file').disabled = uploadBusy;
  $('upload-language').disabled = uploadBusy;
  $('file-drop-zone').classList.toggle('is-busy', uploadBusy);
  $('upload-form').setAttribute('aria-busy', String(uploadBusy));
}

function showUploadStage(stage, failed = false) {
  if (stage !== 'error') uploadStage = stage;
  const index = uploadSteps.indexOf(uploadStage);
  $('upload-stages').querySelectorAll('[data-stage]').forEach((step, i) => {
    const complete = uploadStage === 'ready' || i < index;
    const active = i === index || (i === 0 && ['uploading', 'queued'].includes(uploadStage));
    step.classList.toggle('complete', complete);
    step.classList.toggle('active', active);
    step.classList.toggle('failed', active && failed);
    if (active) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
    step.querySelector('span').textContent = complete ? '✓' : String(i + 1);
  });
}

function chooseFile(file) {
  if (uploadBusy) return;
  $('upload-ready-link').hidden = true;
  $('upload-progress').hidden = true;
  $('upload-progress-label').textContent = '';
  showUploadStage('');
  selectedFile = null;
  if (!file) {
    $('file-summary').textContent = defaultFileSummary;
  } else if (!audioExtensions.test(file.name)) {
    $('file-summary').textContent = defaultFileSummary;
    uploadMessage('Choose an MP3, WAV, FLAC, M4A, OGG, or AAC audio file.', true);
  } else if (!file.size || file.size > 200 * 1024 * 1024) {
    $('file-summary').textContent = defaultFileSummary;
    uploadMessage(file.size ? 'Choose an audio file smaller than 200 MB.' : 'This file is empty. Choose another song.', true);
  } else {
    selectedFile = file;
    $('file-summary').textContent = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB`;
    uploadMessage(processorReady ? 'Song selected. Prepare it once, then practice as often as you like.' : 'Song selected. The local processor must be ready before preparation can start.');
  }
  $('file-drop-zone').classList.toggle('has-file', !!selectedFile);
  updateUploadControls();
}

$('song-file').addEventListener('change', event => chooseFile(event.target.files[0]));
let dragDepth = 0;
$('file-drop-zone').addEventListener('dragenter', event => {
  event.preventDefault();
  if (!uploadBusy && event.dataTransfer.types.includes('Files')) {
    dragDepth++;
    $('file-drop-zone').classList.add('drag-over');
  }
});
$('file-drop-zone').addEventListener('dragover', event => {
  event.preventDefault();
  event.dataTransfer.dropEffect = uploadBusy ? 'none' : 'copy';
});
$('file-drop-zone').addEventListener('dragleave', event => {
  event.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $('file-drop-zone').classList.remove('drag-over');
});
$('file-drop-zone').addEventListener('drop', event => {
  event.preventDefault();
  dragDepth = 0;
  $('file-drop-zone').classList.remove('drag-over');
  if (uploadBusy) return;
  if (event.dataTransfer.files.length !== 1) {
    uploadMessage('Drop one song at a time.', true);
    return;
  }
  $('song-file').value = '';
  chooseFile(event.dataTransfer.files[0]);
});

async function watchJob(id) {
  if (encryptedMode) return;
  watchingJob = id;
  save('karaoke-coach.pending-job', id);
  uploadBusy = true;
  updateUploadControls();
  $('upload-ready-link').hidden = true;
  $('upload-progress').hidden = false;
  let failures = 0;
  while (watchingJob === id) {
    try {
      const job = await api(`/api/jobs/${encodeURIComponent(id)}`);
      failures = 0;
      const progress = Math.max(0, Math.min(100, Number(job.progress) || 0));
      $('upload-progress').value = progress;
      $('upload-progress-label').textContent = `${Math.round(progress)}%`;
      showUploadStage(job.stage || job.status);
      uploadMessage(job.message || (job.status === 'queued' ? 'Queued. Your track will be processed next.' : 'Preparing your track…'));
      if (job.status === 'ready') {
        await refreshLibrary(job.songId || job.song?.id);
        $('upload-progress').value = 100;
        $('upload-progress-label').textContent = '100%';
        showUploadStage('ready');
        $('upload-ready-link').hidden = false;
        uploadMessage('Your song is ready on the stage. Press Listen to try your mix, or Start singing to follow the pitch guide.');
        save('karaoke-coach.pending-job', null);
        break;
      }
      if (job.status === 'error') {
        save('karaoke-coach.pending-job', null);
        throw new Error(job.error || job.message || 'Processing failed. Please try another audio file.');
      }
    } catch (error) {
      failures++;
      const networkError = /fetch|respond|network/i.test(error.message);
      if (failures >= 3 || !networkError) {
        showUploadStage('error', true);
        uploadMessage(networkError ? 'The local server disconnected. Check the processor again to reconnect to your song.' : error.message, true);
        $('processor-retry').hidden = false;
        if (!networkError) save('karaoke-coach.pending-job', null);
        break;
      }
      uploadMessage('Reconnecting to the local server…');
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  if (watchingJob === id) watchingJob = null;
  uploadBusy = false;
  updateUploadControls();
}

$('upload-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (encryptedMode || uploadBusy) return;
  if (!selectedFile) { uploadMessage('Choose an MP3 or another audio file first.', true); return; }
  if (!processorReady) { uploadMessage('The local processor must be ready before preparation can start.', true); return; }
  uploadBusy = true;
  updateUploadControls();
  $('upload-ready-link').hidden = true;
  showUploadStage('uploading');
  uploadMessage('Sending your song to the local processor…');
  const form = new FormData();
  form.append('file', selectedFile);
  if ($('upload-language').value) form.append('language', $('upload-language').value);
  try {
    const job = await api('/api/jobs', {method:'POST', body:form});
    await watchJob(job.id);
  } catch (error) {
    showUploadStage('error', true);
    uploadMessage(error.message, true);
    uploadBusy = false;
    updateUploadControls();
  }
});

async function checkProcessor() {
  if (encryptedMode) return false;
  $('processor-retry').disabled = true;
  try {
    const health = await api('/api/health');
    const gpuName = typeof health.gpu === 'string' ? health.gpu : health.gpu?.name || health.device || '';
    processorReady = health.ready === true && health.samAudio?.ready === true;
    $('processor-badge').textContent = processorReady ? `SAM Audio ready${gpuName ? ` · ${gpuName}` : ''}` : 'Song processor needs setup';
    $('processor-badge').classList.toggle('needs-setup', !processorReady);
    $('processor-retry').hidden = processorReady;
    if (!uploadBusy) uploadMessage(processorReady ? (selectedFile ? 'Song selected. Press Prepare my song to get started.' : 'Choose a song to get started. The guide vocal starts at 20%.') : health.samAudio?.error || health.error || 'SAM Audio is not ready yet. Complete the local processor setup, then check again.', !processorReady);
  } catch (error) {
    processorReady = false;
    $('processor-badge').textContent = 'Local processor offline';
    $('processor-badge').classList.add('needs-setup');
    $('processor-retry').hidden = false;
    if (!uploadBusy) uploadMessage(error.message, true);
  } finally {
    $('processor-retry').disabled = false;
    updateUploadControls();
  }
  return processorReady;
}

$('processor-retry').addEventListener('click', async () => {
  await checkProcessor();
  const pending = load('karaoke-coach.pending-job', null);
  if (pending && !watchingJob) await watchJob(pending);
});

function songbookMessage(message,error = false) {
  $('songbook-status').textContent = message;
  $('songbook-status').classList.toggle('error',error);
}

function updateSongbookUnlock() {
  const unlocked = !!vault?.unlocked;
  $('songbook-password-form').hidden = unlocked;
  $('songbook-password').disabled = unlockBusy || !vaultReady;
  $('songbook-unlock').disabled = unlockBusy || !vaultReady;
  $('songbook-password-form').setAttribute('aria-busy',String(unlockBusy));
  $('songbook-lock').hidden = !unlocked && !unlockBusy;
  $('songbook-lock').textContent = unlockBusy ? 'Cancel' : 'Lock songbook';
  $('songbook-unlock-title').textContent = unlocked ? 'Your songbook is unlocked.' : 'Unlock your songbook.';
}

function lockSongbook(focusPassword = true) {
  if (!encryptedMode) return;
  unlockTicket++;
  librarySession++;
  unlockBusy = false;
  vault?.lock();
  for (const request of referenceRequests.values()) request.abort();
  referenceRequests.clear();
  contourLoads.clear();
  referenceRanges = new WeakMap();
  monitorEnabled = false;
  engine.releaseMicrophone();
  engine.releaseSong();
  library = [];
  importBatches = [];
  records = {};
  $('songbook-password').value = '';
  for (const id of ['result-dialog','settings-dialog']) if ($(id).open) $(id).close();
  $('result-song').textContent = '';
  $('result-note').textContent = '';
  $('result-score').textContent = '0';
  $('result-accuracy').textContent = '0%';
  $('result-streak').textContent = '0×';
  $('result-notes').textContent = '0';
  selectSong(NO_SONG.id);
  ctx.clearRect(0,0,canvas.width,canvas.height);
  songbookMessage('Songbook locked. Just my voice is ready whenever you are.');
  setMessage('Songbook locked. Your microphone is off.');
  updateSongbookUnlock();
  if (focusPassword && vaultReady) $('songbook-password').focus({preventScroll:true});
}

$('songbook-lock').addEventListener('click',()=>lockSongbook());
$('songbook-password-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if (!encryptedMode || !vaultReady || unlockBusy) return;
  const ticket = ++unlockTicket;
  unlockBusy = true;
  updateSongbookUnlock();
  songbookMessage('Opening your songbook…');
  let opening;
  try { opening = vault.unlock($('songbook-password').value); }
  catch (error) { opening = Promise.reject(error); }
  $('songbook-password').value = '';
  try {
    const songs = await opening;
    if (ticket !== unlockTicket) return;
    if (!Array.isArray(songs)) throw new Error('Your songbook could not be opened.');
    librarySession++;
    updateLibrary(songs);
    renderSongbook();
    if (status === 'idle') setMessage(privacyMessage);
    songbookMessage('Choose a song below. Lock your songbook when you’re finished.');
  } catch (error) {
    if (ticket === unlockTicket) songbookMessage(error.message || 'Your songbook could not be opened.',true);
  } finally {
    if (ticket === unlockTicket) { unlockBusy = false; updateSongbookUnlock(); }
  }
});

async function initializeEncryptedSongbook() {
  $('upload-song').hidden = true;
  document.querySelectorAll('a[href="#upload-song"]').forEach(link=>link.hidden = true);
  const badge = document.querySelector('.local-badge');
  badge.replaceChildren(document.createElement('span'),document.createTextNode('Private playback on your device'));
  $('key-note').textContent = 'Prepared songs play in their original key.';
  document.querySelector('#help-dialog .help-steps li:first-child strong').textContent = 'Open your songbook.';
  document.querySelector('#help-dialog .help-steps li:first-child p').textContent = 'Unlock your songbook with your password, then choose a prepared song. Just my voice is ready without unlocking.';
  document.querySelector('#settings-dialog > .help-footnote').textContent = 'Your microphone is measured in your browser. Your songbook stays unlocked only in this tab.';
  $('player-message').textContent = privacyMessage;
  songbookMessage('Loading your songbook…');
  updateSongbookUnlock();
  try {
    const {EncryptedLibrary} = await import('./vault.js');
    vault = new EncryptedLibrary({manifestUrl:'./vault.json'});
    engine.setAudioLoader((url,options)=>vault.readAudio(url,options));
    await vault.load();
    vaultReady = true;
    songbookMessage('Enter your password to choose a song. Just my voice is always ready.');
  } catch (error) {
    songbookMessage(error.message || 'This songbook could not be loaded. Try reopening the page.',true);
  }
  updateSongbookUnlock();
  if (!location.hash) $('songbook-unlock-card').scrollIntoView({block:'start',behavior:'instant'});
}

(async () => {
  if (encryptedMode) { await initializeEncryptedSongbook(); return; }
  try { await refreshLibrary(); }
  catch (error) { uploadMessage(error.message, true); }
  await refreshImports();
  await checkProcessor();
  const pending = load('karaoke-coach.pending-job', null);
  if (pending) await watchJob(pending);
})();
