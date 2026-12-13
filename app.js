import {chooseSeparator, uploadSeparators, isPreparedSong, guideName, separatorNames, readEdits, withinRest,
  maskContour, maskNotes, formatPosition, parsePosition, validSection, lineSection, practiceOrigin,
  reviewGaps, groupLines, displayLines, lineKey, softLevel, checkEntrance, entranceLimits, suggestedEntrance} from './practice.js';
import {normalizeSong, lyricPosition, publishedLyricsReference} from './lyrics.js';
import {AudioEngine, noteName} from './audio.js';
import {TOLERANCE, alignPitch, TakeScore, takeKey, newBest} from './game.js';
import {normalizeContour, contourPitchAt, contourSegments, contourNotes} from './pitch-contour.js';
import {PITCH_WINDOW_MS, smoothContour, LivePitchWindow, PitchAdvice} from './pitch-smoothing.js';
import {GuideOctave, PitchViewport, SongPitchViewport} from './pitch-viewport.js';
import {LivePitchFilter} from './live-pitch-filter.js';
import {measureDelay} from './soundcheck.js';
import {LinePreview} from './line-preview.js';
import {PitchRewards, drawNoteEffects} from './rewards.js';
import {ChartWords} from './chart-words.js';
import {ConcertStage, StageEnergy, STAGE_TIERS} from './concert.js';
import {applyPitchContour, applyPitchNotes, readPitchEdits} from './pitch-edits.js';
import {StarRun,starTrail,CHARGE_MAX,TRAIL_LENGTH,NOVA_SECONDS} from './star-run.js';
import {StarEffects} from './star-effects.js';
import {PitchRocket,drawVoiceTrail} from './pitch-rocket.js';
import {StageEditor} from './stage-editor.js';
import {stageLights} from './lights.js';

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
const chartWords = new ChartWords($('lyrics'));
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
let records = load('encore.records.v2', {});
let settings = {...{volume:55, vocalVolume:20, guide:true, octave:true, rewardVolume:22, crowdVolume:32, rewardVisuals:true, starGame:true}, ...load('encore.settings.v1', {})};
let song = NO_SONG;
let status = 'idle';
const lights = stageLights(engine, () => ({status, voiceOnly: !!song.noTrack}));
let demo = false;
let transpose = 0;
let time = 0;
let take = null;
let micDelay = 0;
let nextDemoTime = 0;
let trail = [];
let pitch = null;
let displayPitch = null;
let rawPitch = null;
let visualPitch = null;
let lastPitchRead = 0;
let lastUI = 0;
let lastTunerUI = 0;
let requestId = 0;
let microphoneRequest = null;
let microphoneNotice = '';
let microphoneWasOn = false;
let feedback = '';
let canvasWidth = 1, canvasHeight = 1;
let resizePending = true;
let lastTrailTime = -Infinity;
let seeking = false;
let resumeAfterSeek = false;
const contourLoads = new Map();
const livePitchWindow = new LivePitchWindow();
const pitchAdvice = new PitchAdvice();
const liveDisplayFilter = new LivePitchFilter();
const voiceViewport = new PitchViewport({minSpan:8,historySeconds:3,contractionTau:.65});
const guideViewport = new SongPitchViewport({minSpan:8});
const guideOctave = new GuideOctave(settings.chartOctave);
let chartRangeLabel = '';
let chartLayoutRequest = null;
let refreshStage = true;
let section = null;
let lastAttempt = null;
let selectedLine = -1;
let songSelected = false;
let stagePreview = 0;
let rangeDraftChanged = false;
const practiceEdits = new Map();


const quick = new StageEditor({
  state:()=>({song,edit:editsFor(song),busy:seeking || status==='requesting'}),
  pause,refresh:()=>{refreshStage=true;},commit:commitCorrection,
  practice:index=>openPractice(true,index)
});
const rewards = new PitchRewards();
const energy = new StageEnergy();
const concert = new ConcertStage($('galaxy-canvas'));
const starEffects=new StarEffects();
const rocket=new PitchRocket();
const energyBar=$('energy-fill').parentElement;
const chainSlots=Array.from({length:TRAIL_LENGTH},()=>document.createElement('i'));
$('star-chain').append(...chainSlots,document.createElement('b'));
$('nova-track').style.setProperty('--slot',(100/CHARGE_MAX)+'%');
let starRun=null;
let starPreview=null;
let lastCrowd=-Infinity;

function displayText(id,value) {
  const el=$(id);
  if (el.textContent!==value) el.textContent=value;
}

function showEnergy(level) {
  const stage=$('stage');
  if (stage.dataset.energy!==String(level)) {
    const rose=level>Number(stage.dataset.energy);
    stage.dataset.energy=level;
    $('energy-title').textContent=STAGE_TIERS[level-1]?.name || 'Warm up';
    if (rose && settings.rewardVisuals && !reduceMotion.matches) {
      const star=$('rating-stars').children[level-1];
      star.animate([{transform:'scale(.45) rotate(-100deg)'},{transform:'scale(1.85) rotate(15deg)',offset:.54},{transform:'none'}],
        {duration:590,easing:'ease-out'});
    }
  }
  const matched=energy.matchedPercent;
  if (energyBar.getAttribute('aria-valuenow')!==String(matched)) {
    energyBar.setAttribute('aria-valuenow',String(matched));
    $('energy-fill').style.width=matched+'%';
    displayText('energy-value',matched+'%');
  }
}

function updateStarBank() {
  const stage=$('stage');
  const scored=!!(take && !demo && !listening && (engine.hasMicrophone || take.sung));
  stage.toggleAttribute('data-rated',scored);
  const enabled=!!(!song.noTrack && !demo && !listening &&
    (take ? starRun && scored : status!=='finished' && settings.starGame));
  $('nova-bank').hidden=!enabled;
  displayText('score-type',enabled ? 'TOTAL' : 'SCORE');
  if (!enabled) {
    delete stage.dataset.nova;
    return;
  }
  const finished=status==='finished';
  const active=!finished && starRun?.active;
  const mode=finished ? 'finished' : active ? 'active' : 'charging';
  if (stage.dataset.nova!==mode) {
    stage.dataset.nova=mode;
    $('nova-status').textContent=active ? 'Supernova active. Double star points.' : '';
  }
  const count=starRun?.charge || 0;
  const chain=starRun?.chain || 0;
  const remaining=starRun?.remaining || 0;
  displayText('star-bonus','+'+(starRun?.bonus || 0).toLocaleString());
  displayText('nova-name',finished ? 'Stars caught' : active ? 'Supernova ×2' : 'Supernova');
  displayText('star-charge',finished ? String(starRun.small+starRun.big) : active ? (Math.ceil(remaining*10)/10).toFixed(1)+'s' : count+'/'+CHARGE_MAX);
  const width=Number((active ? 100*remaining/NOVA_SECONDS : 100*count/CHARGE_MAX).toFixed(1))+'%';
  if ($('nova-fill').style.width!==width) $('nova-fill').style.width=width;
  for (const [i,slot] of chainSlots.entries()) slot.classList.toggle('lit',i<chain);
  $('star-chain').classList.toggle('full',chain===TRAIL_LENGTH);
}

// The scorer has already committed the pickup and any automatic launch.
// Presentation settings and delayed frames never change earned points.
function caughtStar(event) {
  if (status!=='playing' || time-event.at>.8) return;
  const now=performance.now();
  if (event.launch) {
    refreshStage=true;
    if (settings.rewardVolume>0 && engine.playSupernova({
      midi:getReferencePitch(event.at) ?? displayPitch, volume:settings.rewardVolume/100
    })) lastChime=now;
  }
  if (!settings.rewardVisuals || reduceMotion.matches) return;
  concert.catchStar(event);
  rocket.catchStar(event,now);
  let dest;
  if (!event.big && !event.active) {
    const rect=$('nova-track').getBoundingClientRect();
    const slot=event.launch ? CHARGE_MAX : starRun.charge;
    dest=rect.left-canvas.getBoundingClientRect().left+rect.width*(slot-.5)/CHARGE_MAX;
  }
  starEffects.catch(event,now,dest);
  const item=event.big ? $('star-bonus') : chainSlots[event.chain-1];
  item?.animate([{scale:'1'},{scale:event.big ? '1.36' : '1.85',offset:.36},{scale:'1'}],{duration:360});
}
$('energy-meter').title='Percent of the last seven seconds of melody you sang in tune. Planets appear from 30% to 91%. Rests hold your level.';
function advanceStars() {
  if (take && starRun) starRun.advance(take.through,take.observed);
}

function previewStars() {
  const {start,end}=scoreRange(), from=Math.max(start,time);
  if (starPreview?.notes!==song.notes || starPreview.from!==from || starPreview.end!==end) {
    starPreview={notes:song.notes,from,end,stars:starTrail(song.notes,from,end)};
  }
  return starPreview.stars;
}

function updateEnergy(frame,matching,rest=false) {
  if (!take || !engine.hasMicrophone) return;
  const cheer=energy.update(frame.songTime,take,matching,rest);
  const now=performance.now();
  if (cheer && settings.crowdVolume>0 && now-lastCrowd>2600 && engine.context.currentTime-frame.audioTime<.22) {
    if (engine.playCrowd({level:cheer,volume:settings.crowdVolume/100})) lastCrowd=now;
  }
}
const compactStage=matchMedia('(max-width:1039px)');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let award = null, lastChime = -Infinity;

function clearAward() {
  if (!award) return;
  award = null;
  delete $('stage').dataset.reward;
  delete $('stage').dataset.level;
  $('reward-label').textContent = '';
}

function resetRewards() {
  clearAward();
  rewards.reset();
  // Clear one-shot effects without spending an earned level on a pause.
  starEffects.reset();
  rocket.reset();
  if (!take) {
    energy.reset();
    concert.reset();
    showEnergy(0);
  }
  engine.stopCrowd();
  engine.stopRewards();
}

function showReward(event) {
  const now = performance.now();
  if (settings.rewardVisuals) {
    event = {...event,level:Math.min(event.level,Math.max(1,energy.level+(event.move ? 1 : 0)))};
    if (!reduceMotion.matches) concert.react(event);
    award = {...event,start:now};
    $('reward-label').textContent = event.kind === 'steady' ? 'Steady pitch' :
      event.kind === 'run' ? event.seconds+' s in tune' :
      event.move > 0 ? 'Clean rise ↑' : 'Clean drop ↓';
    $('reward-label').dataset.interval = event.move ? ' · '+Math.abs(event.move)+' semitones' : '';
    $('stage').dataset.level = String(event.level);
    $('stage').dataset.reward = event.kind;
  }
  // Keep the music in front. A leap can sound sooner than a repeated sustain.
  const cooldown = event.move ? 2200 : event.kind === 'run' ? 4000 : 6500;
  if (settings.rewardVolume>0 && now-lastChime >= cooldown) {
    if (engine.playReward({...event,volume:settings.rewardVolume/100})) lastChime=now;
  }
}

function resetLivePitch() {
  resetRewards();
  if (take && !engine.hasMicrophone && ['playing','paused'].includes(status)) take.partial = true;
  take?.flush();
  advanceStars();
  pitchAdvice.reset();
  livePitchWindow.reset();
  liveDisplayFilter.reset();
  guideOctave.clearEvidence();
  rawPitch = visualPitch = pitch = displayPitch = null;
  lastTrailTime = -Infinity;
}

function pitchWindowMs() { return PITCH_WINDOW_MS[$('difficulty').value] || PITCH_WINDOW_MS.easy; }

function performanceKey(track) {
  return takeKey(track,$('difficulty').value,settings.octave,referenceVersion(track));
}

function resetScore() {
  take = null;
  starRun=starPreview=null;
  micDelay = 0;
  nextDemoTime = 0;
  engine.clearCaptures();
  resetLivePitch();
}

function prepareScore(offset) {
  if (take || listening || song.noTrack || !song.notes.length) return;
  const {start,end} = scoreRange();
  micDelay = demo ? 0 : Math.max(-150,Math.min(500,Number(settings.micOffset)||0))/1000;
  nextDemoTime = Math.max(start,offset)+.01;
  starRun=settings.starGame && !demo ? new StarRun(starTrail(song.notes,Math.max(start,offset),end),caughtStar) : null;
  take = new TakeScore({notes:song.notes, reference:getReferencePitch, start,end,duration:song.duration,
    onMatch:starRun ? starRun.match.bind(starRun) : null,
    phrases:section ? [] : song.phrases,lyricDelay:editsFor(song).delayMs/1000,
    tolerance:TOLERANCE[$('difficulty').value],octave:settings.octave,windowMs:pitchWindowMs(),
    partial:offset>0 || !engine.hasMicrophone || !!(song.pitchContourUrl && !song.pitchContour)});
}

function scoreSummary(at = time) {
  return take?.summary(at) ?? {score:null,accuracy:null,coverage:null,medianCents:null,total:0,eligible:0,sung:0,matched:0,unknown:0,silence:0,partial:true};
}

function finishScoreReady(end) {
  if (take && !demo && !listening && !engine.pitchTailReady(end+Math.max(0,micDelay))) return false;
  take?.flush();
  advanceStars();
  return true;
}

// Worker deliveries, including explicit silence, drive the score. Rendering
// may skip intermediate points and hold a fading marker without awarding credit.
engine.onPitchCapture = frame => {
  if (status !== 'playing' || demo || listening) return;
  const capture = {...frame,songTime:frame.songTime-micDelay};
  // Delay compensation must never fill in a pre-seek or paused interval.
  if (capture.songTime < engine.offset) return;
  take?.capture(capture);
  advanceStars();
  const reference=getReferencePitch(capture.songTime);
  const eligible=!section || (capture.songTime>=section.start && capture.songTime<section.end);
  if (!song.noTrack && (reference===null || !eligible)) {
    rewards.breakRun();
    updateEnergy(capture,false,true);
    // The live marker still follows the mic in a rest. Keep that last reading
    // out of the window used to evaluate the next phrase's first note.
    livePitchWindow.reset();
    pitchAdvice.reset();
    pitch=null;
    return;
  }
  if (!song.noTrack) guideOctave.observe(capture.audioTime,capture.midi,reference);
  pitch = livePitchWindow.process(capture,pitchWindowMs());
  const target=pitch && reference!==null ? getReferencePitch(pitch.songTime) : null;
  const delta=target===null ? null : alignPitch(pitch.midi,target,settings.octave)-target;
  const tolerance = TOLERANCE[$('difficulty').value];
  pitchAdvice.update(capture.audioTime,delta,tolerance);
  updateEnergy(capture,delta!==null && Math.abs(delta)<=tolerance);
  // Observe the scored take only, never the held marker, demo, listen or free voice.
  if (take && engine.hasMicrophone && (settings.rewardVisuals || settings.rewardVolume>0)) {
    // A momentary loss of detected pitch on a leap is different from a rest
    // in the guide. Keep the reference while the detector reacquires.
    const event = rewards.update(capture.songTime,target ?? reference,pitch?.midi,delta!==null && Math.abs(delta)<=tolerance,take);
    if (event && engine.context.currentTime-capture.audioTime<.22) showReward(event);
  }
};

function applyReferenceWindow(track) {
  refreshStage=true;
  if (!track.rawPitchContour) return null;
  const windowMs = pitchWindowMs();
  const version = referenceVersion(track);
  if (track.pitchWindowMs !== windowMs || track.restVersion !== version) {
    const {pitch,rests}=editsFor(track);
    track.correctedPitchContour=applyPitchContour(track.rawPitchContour,pitch);
    track.pitchContour = smoothContour(maskContour(track.correctedPitchContour,rests), windowMs);
    track.restVersion = version;
    track.pitchWindowMs = windowMs;
    track.contourScoreReady = false;
  }
  // Keep existing score-group indices stable for the duration of a take.
  if (!track.contourScoreReady && (song !== track || !take || status === 'idle')) {
    track.notes = contourNotes(track.pitchContour, track.words || []);
    track.contourScoreReady = true;
    if (song === track && status === 'idle') resetScore();
  }
  return track.pitchContour;
}

function updatePitchWindowNote() {
  const strict = !song.noTrack && !settings.octave && guideOctave.shift !== 0;
  $('pitch-window-note').textContent = `${$('difficulty').selectedOptions[0].text} · ${pitchWindowMs()} ms pitch smoothing · ±${Math.round(TOLERANCE[$('difficulty').value]*100)} cents` +
    (strict ? ' · Scoring the original octave' : '');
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
      const prepared = applyReferenceWindow(track);
      guideViewport.prepare(track);
      if (song === track) {
        drawSongMap();
        if ($('practice-dialog').open)updateCueSuggestion();
      }
      return prepared;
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
    decoding:'Reading the song',separating:'Separating the lead vocal',backing:'Restoring stereo backing',transcribe:'Adding timed lyrics',align:'Aligning lyric words',pitch:'Finding the vocal melody',
    ready:'Adding to your songbook'};
  const message = failed ? track.error || 'Preparation stopped. This song is not ready yet.' : track.message || stages[track.stage] || stages[track.status] || 'Preparing your song';
  const progress = Math.max(0,Math.min(100,Number(track.progress)||0));
  const palette = artPalettes[index % artPalettes.length];
  return `<article class="song-card preparation-card${failed ? ' preparation-error' : ''}" aria-label="${escapeHTML(title)}: ${failed ? 'needs attention' : 'preparing'}"><div class="song-art" style="--art-bg:${palette.bg};--art-ink:${palette.ink}"><svg viewBox="0 0 260 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${artShapes[index % artShapes.length]}</svg><span class="art-number">${failed ? 'NEEDS ATTENTION' : 'PREPARING'}</span><span class="art-caption">LOCAL AUDIO</span></div><div class="song-title-row"><h3>${escapeHTML(title)}</h3>${icons(failed ? 'close' : 'note')}</div><p class="song-subtitle">${escapeHTML(artist)}</p><div class="song-footer"><span class="song-tag">IMPORT</span><span>${failed ? 'Not ready' : 'In preparation'}</span></div>${failed ? '' : `<progress class="preparation-progress" max="100" value="${progress}" aria-label="${escapeHTML(title)} preparation progress"></progress>`}<p class="preparation-message">${escapeHTML(message)}</p></article>`;
}

function updateBatchStatus(pending) {
  const batches = importBatches.filter(batch => Array.isArray(batch.tracks) && batch.tracks.length);
  const status = $('batch-status');
  status.hidden = !batches.length || batches.every(batch=>batch.status==='complete') && !pending.length;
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
    const personalBest = track.noTrack ? undefined : records[performanceKey(track)]?.score;
    return `<button type="button"${track.noTrack ? ' id="voice-practice-button"' : ''} class="song-card${track.noTrack ? ' voice-practice-card' : ''}${selected ? ' selected' : ''}" data-song="${escapeHTML(track.id)}" aria-pressed="${selected}" aria-label="Select ${escapeHTML(track.title)}"><div class="song-art" style="--art-bg:${palette.bg};--art-ink:${palette.ink}"><svg viewBox="0 0 260 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${artShapes[index % artShapes.length]}</svg><span class="art-number">${track.noTrack ? 'YOUR VOICE' : `VOL. ${String(index).padStart(2,'0')}`}</span><span class="art-caption">${track.noTrack ? 'NO SONG. NO TIMER.' : 'STEREO MIX'}</span>${selected ? `<span class="selected-badge">${icons('check')}Selected</span>` : ''}</div><div class="song-title-row"><h3>${escapeHTML(track.title)}</h3>${icons(selected ? 'check' : 'arrow')}</div><p class="song-subtitle">${track.noTrack ? 'Sing or hum for as long as you like.' : escapeHTML(track.artist)}</p><div class="song-footer"><span class="song-tag">${track.noTrack ? 'FREE PRACTICE' : guideName(track)}</span><span>${track.noTrack ? 'No backing' : 'Original key'}</span><span class="song-duration">${track.noTrack ? 'No limit' : formatTime(track.duration)}</span></div>${personalBest !== undefined ? `<p class="best-score">Personal best · ${Number(personalBest).toLocaleString()}</p>` : ''}</button>`;
  }).join('') + preparing.map((track,index)=>preparationCard(track,index+library.length)).join('');
  const preparingCount = preparing.filter(track=>!['error','upload-uncertain'].includes(track.status) && !(track.batchStatus==='error'&&track.status==='waiting')).length;
  $('library-caption').textContent = encryptedMode && !vault?.unlocked ? 'Songbook locked · Just my voice is ready' : `${library.length} ${library.length === 1 ? 'song' : 'songs'}${preparingCount ? ` · ${preparingCount} preparing` : ''} · Just my voice`;
  updateBatchStatus(preparing);
  $('song-grid').querySelectorAll('[data-song]').forEach(button => {
    button.addEventListener('click', () => {
      chooseTrack(button.dataset.song);
      $('stage').scrollIntoView({block:'start'});
      $('start-button').focus({preventScroll:true});
    });
    if (button.dataset.song === focusedSong) button.focus({preventScroll:true});
  });
}

function chooseTrack(id) {
  songSelected = true;
  save('karaoke-coach.last-song',id);
  selectSong(id);
}

function selectSong(id,{initial=false}={}) {
  clearSection();
  clearEditor();
  // A slow songbook can finish loading during the first mic permission
  // prompt. Nothing is playing yet and stop() would cancel that request.
  if (!initial || status!=='idle' || !song.noTrack) stop();
  if (id !== song.id) engine.releaseSong();
  song = id === NO_SONG.id ? NO_SONG : library.find(track => track.id === id) || NO_SONG;
  quick.reset();
  voiceViewport.reset();
  guideOctave.reset();
  $('chart-octave').parentElement.hidden = !!song.noTrack;
  if (song.imported) { transpose = 0; $('transpose').value = '0'; }
  resetScore();
  const palette = song.noTrack ? {bg:'#cce89a',ink:'#40512a'} : artPalettes[Math.max(0,library.indexOf(song)) % artPalettes.length];
  $('song-title').textContent = song.title;
  const guideLabel = guideName(song)+' · Original key';
  stagePreview = song.noTrack ? 0 : Math.max(0,(song.phrases[0]?.start ?? song.notes[0]?.start ?? 0)-.65);
  $('practice-button').hidden = !!song.noTrack;
  $('sync-controls').hidden = !song.phrases.length;
  chartWords.clear();
  $('lyrics-empty').hidden = !!song.phrases.length;
  $('lyrics-empty').textContent = song.noTrack ? 'Just you and your voice' : 'No lyrics were detected';
  $('stage').classList.toggle('voice-only',!!song.noTrack);
  if (song.imported) {
    song.originalNotes ??= song.notes;
    if (!song.pitchContour) applyNoteEdits(song);
    showDelay();
  }
  guideViewport.select(song);
  $('quick-tools').hidden=!!song.noTrack;
  $('edit-lyrics').disabled=!song.phrases.length;
  $('song-meta').textContent = song.noTrack ? 'Sing or hum with no backing track and no time limit.' : `${song.artist} · ${guideLabel}`;
  $('mini-art').style.background = palette.bg;
  $('mini-art').style.color = palette.ink;
  $('duration-time').textContent = song.noTrack ? 'Live' : formatTime(song.duration);
  $('progress').closest('.track-progress').hidden = !!song.noTrack;
  $('stem-mixer').hidden = !song.imported;
  $('key-note').hidden = true;
  $('guide').disabled = !!song.imported || !!song.noTrack;
  $('guide').closest('.settings-row').hidden = $('guide').disabled;
  $('track-notice').textContent = (song.warnings || []).join(' ');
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
  updateControls();
  updateStats();
  drawSongMap();
  updateProgress();
  void loadReference(song);
}

function setMessage(message, error = false) {
  $('player-message').textContent = message;
  $('player-message').classList.toggle('error',error);
}

function updateControls() {
  refreshStage=true;
  const active = ['playing','paused','requesting'].includes(status);
  document.body.classList.toggle('is-playing', status === 'playing');
  $('difficulty').disabled = status === 'requesting';
  $('transpose').disabled = active || !!song.imported || !!song.noTrack;
  $('octave').disabled = active;
  $('demo-button').hidden = active || !!song.imported || !!song.noTrack;
  $('listen-button').hidden = !!song.noTrack || active && !(status === 'paused' && !listening);
  $('seek').disabled = status === 'requesting';
  $('reset-button').title = section ? 'Return to the start of this line and clear the take' :
    song.noTrack ? 'Restart the practice clock and clear the trace' : 'Return to the start and clear this take';
  $('practice-button').disabled = $('seek').disabled;
  $('lyrics').inert = $('seek').disabled;
  $('quick-tools').inert = $('seek').disabled;
  $('retry-section').disabled = $('seek').disabled;
  $('edit-section').disabled = $('seek').disabled;
  $('practice-strip').hidden = !section;
  $('section-span').hidden = !section;
  $('practice-button').lastChild.textContent=section ? 'Change line' : 'Practice a line';
  if (section) {
    if (status==='playing' && !listening && !$('section-result').textContent.startsWith('Take ')) $('section-result').textContent='';
    $('section-name').textContent = formatPosition(section.start)+' – '+formatPosition(section.end);
    $('section-span').style.left = section.start/song.duration*100+'%';
    $('section-span').style.width = (section.end-section.start)/song.duration*100+'%';
  }
  $('start-button').disabled = status === 'requesting';
  const [icon, label] = status === 'playing' ? ['pause','Pause'] :
    status === 'requesting' ? ['play','Loading…'] :
    status === 'paused' && listening ? ['play','Keep listening'] : ['play','Play'];
  $('start-button').innerHTML = `${icons(icon)}<span>${label}</span><span class="button-shortcut" aria-hidden="true">↵</span>`;
  $('mode-label').textContent = song.noTrack ? status === 'paused' ? 'OPEN PRACTICE · PAUSED' : 'OPEN PRACTICE · NO BACKING TRACK' : listening && active ? 'LISTENING · MICROPHONE OFF' : demo && active ? 'DEMO MODE · SIMULATED VOICE' : status === 'playing' ? engine.hasMicrophone ? 'YOU’RE ON. MAKE IT YOURS.' : 'SING ALONG · MICROPHONE OPTIONAL' : status === 'paused' ? 'TAKE YOUR TIME. WE’RE HERE.' : 'YOUR NEXT GREAT PERFORMANCE';
  if (!song.noTrack) {
    if (section) $('mode-label').textContent = $('repeat-section').checked ? 'LOOP · PHRASE PRACTICE' : 'PHRASE PRACTICE';
    else if (status === 'idle') $('mode-label').textContent = stagePreview ? 'MELODY PREVIEW · '+formatTime(song.phrases[0]?.start ?? stagePreview) : 'MELODY PREVIEW';
  }
  $('track-label').textContent = song.noTrack ? 'YOUR VOICE' : listening && active ? 'LISTENING' : demo && active ? 'DEMO PERFORMANCE' : engine.hasMicrophone ? 'ON THE MIC' : 'SING ALONG';
  updateMicrophone();
}

function updateMicrophone() {
  lights.sync();
  const live = engine.hasMicrophone;
  const pending = !!microphoneRequest;
  const waiting = 'Connecting…';
  const action = live ? 'Turn mic off' : 'Turn mic on';
  for (const button of [$('monitor-button'),$('range-mic')]) {
    button.disabled = pending;
    button.textContent = pending ? waiting : action;
    button.setAttribute('aria-pressed',String(live));
  }
  $('range-sing').querySelector('use').setAttribute('href',live ? '#i-mic' : '#i-play');
  const rangeNotice = pending ? 'Allow microphone access if asked.' : live ? 'Mic on. Listen turns it off.' :
    microphoneNotice || 'Mic off. No pitch feedback or score.';
  if ($('range-mic-note').textContent !== rangeNotice) $('range-mic-note').textContent = rangeNotice;
  $('monitor-note').hidden=!live;
  $('test-delay').disabled = !live || engine.pitchMode!=='worklet';
  if (live && engine.pitchMode!=='worklet') $('delay-result').textContent='This browser supports manual delay only.';
  $('mic-test-button').disabled = pending;
  $('mic-test-button').textContent = pending ? waiting : live ? 'Turn mic off' : 'Enable mic';
  $('mic-test-label').textContent = live ? 'Your microphone is ready' : 'Check your microphone';
  $('mic-reminder').textContent = pending ? 'Allow microphone access if asked.' : live ? 'Your mic is on. Watch your pitch as you sing.' : microphoneNotice || (song.noTrack ? 'Mic off. Turn it on whenever you want to see your pitch.' : 'Mic off. Turn it on for pitch feedback and scoring.');
  $('mic-reminder').classList.toggle('mic-notice',!live);
}

function playbackMessage() {
  if (listening) return 'Listening only. Adjust the guide vocal while the track plays.';
  if (demo) return 'Demo mode uses a simulated voice. Your microphone is off.';
  if (!engine.hasMicrophone) return song.noTrack ? 'Open practice. Turn the mic on whenever you want to see your pitch.' : 'Your song still plays with the mic off. Turn it on whenever you want pitch feedback.';
  return song.noTrack ? 'Open practice. Watch your voice for as long as you like.' : 'You’re on. Follow the melody and hold the notes.';
}

// The stage, practice editor and playback warning share a single permission
// request, including worker startup. Do not start the song until it's ready.
function acquireMicrophone() {
  if (microphoneRequest) return microphoneRequest;
  if (engine.hasMicrophone) return Promise.resolve();
  const request = engine.enableMicrophone().then(()=>{
    if (microphoneRequest !== request || !engine.hasMicrophone) {
      throw new DOMException('Microphone request cancelled.', 'AbortError');
    }
    monitorEnabled = true;
    microphoneNotice = '';
    $('mic-error').textContent = '';
    engine.clearCaptures();
    if (demo) { resetScore(); trail = []; }
    listening = demo = false;
    if (status === 'playing') {
      prepareScore(engine.getTime());
      if (!song.noTrack && settings.crowdVolume) void engine.prepareCrowd();
    }
    resetLivePitch();
  }).finally(()=>{
    if (microphoneRequest === request) microphoneRequest = null;
  });
  microphoneRequest = request;
  updateMicrophone();
  return request;
}

function requestCancelled(ticket) {
  // Reset and Listen handle their own cleanup. An old load finishing late
  // must never cancel a newer mic request.
  return ticket !== requestId;
}

function setStartError(message = '') {
  const notice = $('start-error');
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = !message;
}

async function start(isDemo = false, listenOnly = false) {
  if (quick.mode) quick.close();
  if (status === 'playing') { pause(); return; }
  if (status === 'requesting') return;
  setStartError();
  const resume = status === 'paused' && time < scoreRange().end;
  const ticket = ++requestId;
  if (!resume) {
    resetScore();
    trail = [];
    time = playbackOrigin();
  }
  demo = !song.noTrack && (resume && !listenOnly ? demo : isDemo);
  listening = !song.noTrack && (listenOnly || (resume && listening));
  if (demo || listening) {
    monitorEnabled = false;
    engine.releaseMicrophone();
    resetScore();
  }
  status = 'requesting';
  updateControls();
  setMessage(song.noTrack ? 'Starting open practice…' : 'Loading your track…');
  try {
    await engine.init();
    if (requestCancelled(ticket)) return;
    if (!demo && !listening && !song.noTrack && settings.crowdVolume) void engine.prepareCrowd();
    await loadReference(song);
    if (requestCancelled(ticket)) return;
    guideViewport.freeze(song);
    await engine.prepareSong(song);
    if (requestCancelled(ticket)) return;
    resetLivePitch();
    schedulePlayback(time);
    status = 'playing';
    setMessage(playbackMessage());
    updateControls();
    updateStats();
  } catch (error) {
    if (ticket !== requestId) return;
    if (!monitorEnabled) engine.releaseMicrophone();
    status = resume ? 'paused' : 'idle';
    setStartError(error.message);
    setMessage(error.message, true);
    updateControls();
  }
}

function pause() {
  if (status !== 'playing') return;
  time = Math.min(scoreRange().end,engine.getTime());
  engine.pause();
  resetLivePitch();
  status = 'paused';
  feedback = '';
  setMessage(listening ? 'Listening paused. Resume whenever you like.' : demo ? 'Demo paused. Pick up right where you left off.' : engine.hasMicrophone ? 'Paused. Your microphone is still on, so you can keep watching your pitch.' : 'Paused. Resume whenever you like. The microphone is optional.');
  updateControls();
}

function stop({keepMicRequest=false}={}) {
  if (quick.mode) quick.close();
  setStartError();
  requestId++;
  engine.stop();
  engine.cancelPreparation();
  // A phrase restart resets the transport while permission or the pitch worker
  // may still be pending. Only preserve that explicit request when singing.
  if (!monitorEnabled && !(keepMicRequest && microphoneRequest)) engine.releaseMicrophone();
  status = 'idle';
  demo = false;
  listening = false;
  time = playbackOrigin();
  seeking = resumeAfterSeek = false;
  $('progress').classList.remove('is-seeking');
  trail = [];
  feedback = '';
  resetScore();
  $('chart-feedback').textContent = '';
  setMessage(privacyMessage);
  updateControls();
  updateStats();
}

function missingReading(result) {
  const amount=result.unknown<1 ? Math.round(result.unknown*1000)+' ms' : result.unknown.toFixed(1)+' s';
  return 'No mic reading for '+amount+' of the melody.';
}

function finish() {
  resetRewards();
  status = 'finished';
  time = song.duration;
  engine.stop();
  if (!monitorEnabled) engine.releaseMicrophone();
  const result = scoreSummary();
  if (listening || result.score === null) {
    feedback = '';
    pitch = displayPitch = null;
    setMessage(listening ? 'Track complete. Ready to sing it yourself?' : result.missingInput && engine.hasMicrophone ? missingReading(result)+' Check the mic and try again.' : !song.notes.length ? 'Practice complete. This track has no detected melody to score.' : engine.hasMicrophone ? 'I couldn’t hear enough singing during the melody to score this take.' : 'Track complete. Turn on the mic whenever you want pitch feedback.');
    updateControls();
    updateStats();
    return;
  }
  const key = performanceKey(song);
  const best = newBest(result,records[key]?.score,demo);
  if (best) {
    records[key] = {score:result.score,accuracy:result.accuracy,coverage:result.coverage};
    save('encore.records.v2',records);
    renderSongbook();
  }
  const retry=!demo && take?.lyricDelay===editsFor(song).delayMs/1000 ? take.retryLine() : null;
  $('practice-result').hidden=!retry;
  if (retry) {
    const phrase=song.phrases[retry.index];
    $('practice-result-title').textContent='Practice this line · '+formatTime(phrase.start+take.lyricDelay)+' ↗';
    $('practice-result-lyric').textContent=phrase.text;
    const confident=phrase.timed && !phrase.words.some(word=>word.alignmentWarning);
    const hint=confident && retry.direction ? 'Your pitch tended '+retry.direction+' here.' : 'Listen to the guide, then try this line again.';
    $('practice-result-hint').textContent=retry.accuracy+'% in tune · '+hint;
    $('practice-result').onclick=()=>{
      $('result-dialog').close();
      openPractice(false,retry.index);
    };
  }
  $('result-kicker').textContent = demo ? 'SIMULATED PERFORMANCE' : best ? 'A NEW PERSONAL BEST' : result.mixedDifficulty ? 'MIXED DIFFICULTY' : result.partial ? 'PARTIAL TAKE' : 'PRACTICE COMPLETE';
  $('result-title').textContent = demo ? 'Your turn to sing' : result.coverage < 50 ? 'Build up one line at a time' : result.accuracy >= 75 ? 'You held the tune' : 'Try a phrase again';
  $('result-song').textContent = song.title;
  const bonus=starRun?.bonus || 0;
  $('result-score').textContent = (result.score+bonus).toLocaleString();
  $('score-breakdown').textContent=bonus ?
    result.score.toLocaleString()+' / 10,000 pitch + '+bonus.toLocaleString()+' bonus' : 'OUT OF 10,000';
  $('star-result').hidden=!bonus;
  $('star-result').textContent=bonus ? '◆ '+starRun.small+(starRun.small===1 ? ' diamond' : ' diamonds')+
    ' · ◉ '+starRun.big+' gold · '+starRun.activations+(starRun.activations===1 ? ' Supernova' : ' Supernovas') : '';
  $('result-accuracy').textContent = `${result.accuracy}%`;
  $('result-streak').textContent = `${result.coverage}%`;
  $('result-notes').textContent = `${result.sung.toFixed(1)} s`;
  const recordNote = result.mixedDifficulty ? 'You changed difficulty during this take. Your personal best is unchanged.' : result.partial ? (result.missingInput ? missingReading(result)+' ' : '')+'Partial takes don’t change your personal best.' : encryptedMode ? 'Your best stays in this unlocked session.' : '';
  $('result-note').textContent = demo ? 'Simulated takes are never saved.' :
    `You matched ${result.matched.toFixed(1)} of ${result.sung.toFixed(1)} seconds sung. The melody has ${result.total.toFixed(1)} seconds of targets. ${recordNote}`.trim();
  feedback = '';
  pitch = displayPitch = null;
  setMessage(demo ? 'Demo complete. Ready to try it with your own voice?' : 'That’s a wrap. Another song is always a good idea.');
  updateControls();
  updateStats();
  $('result-dialog').showModal();
}

function updateStats() {
  const result = scoreSummary();
  const visible = !listening && result.score !== null;
  const bonus=starRun?.bonus || 0;
  updateStarBank();
  displayText('score-value',visible || bonus ? ((result.score || 0)+bonus).toLocaleString() : '—');
  const scoreHint=visible && bonus ? result.score.toLocaleString()+' pitch + '+bonus.toLocaleString()+' bonus. Personal bests use pitch only.' : '';
  if ($('score-value').title!==scoreHint) $('score-value').title=scoreHint;
  $('accuracy-value').textContent = visible ? result.accuracy+'%' : '—';
  $('streak-value').textContent = visible && result.coverage !== null ? `${result.coverage}%` : '—';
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
  if (song.noTrack || seeking || status === 'requesting') return;
  if (quick.mode) quick.close();
  if (status === 'finished') listening = demo = false;
  seeking = true;
  resumeAfterSeek = status === 'playing';
  if (resumeAfterSeek) pause();
  $('progress').classList.add('is-seeking');
}

function seekTo(value) {
  if (song.noTrack || status === 'requesting') return;
  if (!seeking) beginSeek();
  if (section && (Number(value) < playbackOrigin() || Number(value) >= section.end)) clearSection();
  time = engine.seek(song, Number(value), transpose, false);
  status = 'paused';
  resetScore();
  trail = [];
  voiceViewport.reset();
  feedback = '';
  $('chart-feedback').textContent = '';
  updateControls();
  updateStats();
  setMessage(`Press ${listening ? 'Keep listening' : 'Play'} to start at ${formatPosition(time)}.`);
}

function endSeek() {
  $('seek-preview').hidden = true;
  if (!seeking) return;
  const resume = resumeAfterSeek && time < scoreRange().end;
  seeking = resumeAfterSeek = false;
  $('progress').classList.remove('is-seeking');
  updateProgress();
  if (resume) void start(demo,listening);
}

function getTarget(at = time) { return song.notes.find(note => at >= note.start && at < note.start + note.duration); }
function getReferencePitch(at = time) {
  if (withinRest(editsFor(song).rests,at)) return null;
  const midi = song.pitchContour ? contourPitchAt(song.pitchContour, at) : getTarget(at)?.midi;
  return Number.isFinite(midi) ? midi + transpose : null;
}
function schedulePlayback(offset) {
  if (song.noTrack) engine.startPractice(offset);
  else {
    prepareScore(offset);
    engine.scheduleSong(song,offset,transpose,scoreRange().end);
  }
}

function tick(now) {
  if (award && now-award.start>=1350) clearAward();
  if (microphoneWasOn !== engine.hasMicrophone) {
    const disconnected = microphoneWasOn && !engine.hasMicrophone;
    microphoneWasOn = engine.hasMicrophone;
    if (disconnected) {
      clearDelayTest();
      monitorEnabled = false;
      resetLivePitch();
      if (!listening && !demo && ['playing','paused','requesting'].includes(status)) {
        microphoneNotice = song.noTrack ? 'Mic off. Practice keeps running. Turn it on when you’re ready.' : 'Mic off. Playback keeps going. Turn it on when you’re ready.';
        setMessage(playbackMessage());
      }
    }
    updateControls();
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
      rawPitch = engine.hasMicrophone ? engine.getPitch() : null;
      if (!rawPitch || status !== 'playing') pitch = null;
    }
  }
  // The display follows actual microphone MIDI, independent of the target's octave.
  // Scoring below keeps its own timestamped difficulty window and octave matching.
  visualPitch = liveDisplayFilter.update(now/1000,rawPitch?.midi ?? null,rawPitch?.audioTime);
  displayPitch = visualPitch?.midi ?? null;
  if (status === 'playing') {
    time = Math.min(section?.end ?? song.duration,engine.getHeardTime());
    if (now-lastUI<90) updateProgress();
    const captureTime = Math.max(0,Number.isFinite(pitch?.songTime) ? pitch.songTime : time);
    if (demo && take) {
      while (nextDemoTime <= time) {
        const at = nextDemoTime;
        const target = getReferencePitch(at);
        take.capture({songTime:at,midi:target === null ? null : target+Math.sin(at*4.2)*.14+(Math.sin(at*.71)>.92 ? 1.1 : 0)});
        nextDemoTime += .02;
      }
    }
    const inPickup=section && time<section.start;
    const reference = inPickup ? null : getReferencePitch(captureTime);
    let matching = !!song.noTrack && !!pitch;
    if (pitch && reference !== null) {
      const delta = alignPitch(pitch.midi,reference,settings.octave) - reference;
      matching = Math.abs(delta) <= TOLERANCE[$('difficulty').value];
      feedback = demo ? (matching ? 'In tune' : '') : pitchAdvice.label;
    } else if (inPickup || !demo && !engine.hasMicrophone) feedback='';
    else if (song.noTrack) feedback=pitch ? 'Your voice' : 'Sing or hum';
    else feedback=reference!==null ? 'Find your note' : 'Breathe';
    if (!listening && visualPitch && visualPitch.captureTime > lastTrailTime) {
      const measuredAt = engine.offset+(visualPitch.captureTime-engine.startedAt)-micDelay;
      if (!inPickup) trail.push({time:Math.max(0,measuredAt),midi:displayPitch,matching,rest:reference===null && !song.noTrack});
      lastTrailTime = visualPitch.captureTime;
    } else if (!visualPitch && trail.length && trail.at(-1).midi !== null) {
      trail.push({time,midi:null,matching:false});
    }
    trail = trail.filter(point => point.time>time-6);
    if (!handlePracticeEnd() && time >= song.duration && finishScoreReady(song.duration)) finish();
  }
  if (refreshStage || now-lastUI >= 90 && (status==='playing' || $('settings-dialog').open)) {
    lastUI = now;
    updateStats();
    const feedbackText=award && compactStage.matches ? $('reward-label').textContent : feedback;
    displayText('chart-feedback',status === 'playing' && !listening ? feedbackText : '');
    if ($('settings-dialog').open) {
      updateMicrophone();
    }
  }
  if (refreshStage || now-lastTunerUI >= 32 && (engine.hasMicrophone || status==='playing' || $('settings-dialog').open)) {
    lastTunerUI = now;
    const reading = displayPitch === null ? null : `${noteName(displayPitch)} · ${Math.round(440*2**((displayPitch-69)/12))} Hz${demo ? ' · demo' : ''}`;
    const label = reading || (status === 'paused' ? 'Paused · take a breath' : listening && status === 'playing' ? 'Listen and follow the melody' : microphoneRequest ? 'Connecting mic…' : !engine.hasMicrophone && !demo ? 'Mic off' : status === 'playing' ? 'Sing a steady note' : 'Sing to light it up');
    if ($('tuner-label').textContent !== label) $('tuner-label').textContent = label;
    if ($('settings-dialog').open) $('mic-test-output').textContent = reading || (engine.hasMicrophone ? 'Listening… sing or hum' : 'Sing a steady note');
  }
  if (refreshStage || engine.hasMicrophone || status==='playing' || visualPitch) {
    drawChart(now);
    refreshStage=false;
  }
  requestAnimationFrame(tick);
}

function resizeCanvas() {
  resizePending=false;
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
  concert.resize(canvasWidth,canvasHeight,ratio);
}

function fitChartToWindow() {
  chartLayoutRequest = null;
  if (quick.mode) return;
  const wrap = $('chart-wrap');
  const stage = $('stage').getBoundingClientRect();
  const chart = wrap.getBoundingClientRect();
  const styles = getComputedStyle(wrap);
  const minimum = parseFloat(styles.minHeight) || 240;
  const bottomPadding = parseFloat(getComputedStyle(document.querySelector('.practice-space')).paddingBottom) || 0;
  const windowHeight = window.visualViewport?.height || window.innerHeight;
  const available = windowHeight - (stage.top + window.scrollY) - (stage.height - chart.height) - bottomPadding;
  const height = Math.max(minimum,available*2/3);
  if (Math.abs(chart.height-height) > .5) wrap.style.setProperty('--chart-height',`${height.toFixed(2)}px`);
}

function scheduleChartLayout() {
  if (chartLayoutRequest === null) chartLayoutRequest = requestAnimationFrame(fitChartToWindow);
}

function roundedRect(x,y,w,h,r) { ctx.beginPath(); ctx.roundRect(x,y,Math.max(1,w),h,r); }

function drawChart(now) {
  // Changing a canvas size erases its bitmap. Do it here, immediately
  // before painting both layers, never between a frame and its display.
  if (resizePending) resizeCanvas();
  const w = canvasWidth, h = canvasHeight;
  const left = 45, right = w-20;
  const hit = Math.round(w*.25+15);
  // Keep enough pixels per sung word even when the phone shows less music.
  const speed = Math.max(Math.min(150,w*.35),(right-hit)/5.6);
  const secondsVisible = (right-hit)/speed;
  const monitoring = !!song.noTrack;
  if (monitoring) {
    voiceViewport.update(now/1000,displayPitch,visualPitch?.captureTime);
    if (visualPitch) voiceViewport.ensureVisible(displayPitch);
  }
  const range = monitoring ? voiceViewport.range : guideViewport.range;
  // Move the guide and its axis together. The tuner, marker and trail use real MIDI.
  const shift = monitoring ? 0 : guideOctave.shift;
  const guideOffset = monitoring ? 0 : transpose + shift;
  const min = range.min + guideOffset;
  const max = range.max + guideOffset;
  if (canvas.dataset.shift !== String(shift) || canvas.dataset.octave !== guideOctave.mode) {
    canvas.dataset.shift = String(shift);
    canvas.dataset.octave = guideOctave.mode;
    $('chart-octave').options[0].textContent = guideOctave.mode === 'auto' && shift
      ? (shift < 0 ? 'Auto · −1' : 'Auto · +1') : 'Auto';
    updatePitchWindowNote();
  }
  const hasRange = monitoring ? voiceViewport.hasVoice : guideViewport.hasRange;
  const rangeHint = monitoring ? engine.hasMicrophone ? 'Sing to set the range' : 'Turn mic on to set the range' : 'Waiting for the melody';
  if ($('chart-range-hint').hidden !== hasRange) $('chart-range-hint').hidden = hasRange;
  if (!hasRange && $('chart-range-hint').textContent !== rangeHint) $('chart-range-hint').textContent = rangeHint;
  const guideLabel = shift < 0 ? 'Guide one octave lower.' : shift > 0 ? 'Guide one octave higher.' : 'Original guide octave.';
  const rangeLabel = hasRange ?
    `Pitch chart from ${noteName(min)} to ${noteName(max)}. ${monitoring ? 'The range follows your recent voice.' : guideLabel} Sing higher to move up and lower to move down. Follow the melody at the lime line.` :
    `Pitch chart. ${rangeHint}. The scale appears when there is a detected voice or melody.`;
  if (rangeLabel !== chartRangeLabel) {
    chartRangeLabel = rangeLabel;
    canvas.setAttribute('aria-label',rangeLabel);
  }
  const y = midi => h-24-(midi-min)/(max-min)*(h-59);
  const barHeight = Math.min(16,(h-59)/(max-min)*.85);
  const currentTarget = song.pitchContour ? null : getTarget();
  const reference = section && time<section.start ? null : getReferencePitch(Number.isFinite(pitch?.songTime) ? pitch.songTime : time);
  const isMatching = status === 'playing' && reference !== null && pitch && Math.abs(alignPitch(pitch.midi,reference,settings.octave)-reference)<=TOLERANCE[$('difficulty').value];
  const show = settings.rewardVisuals && !monitoring;
  const scored=take && !demo && !listening;
  const tier = scored ? energy.level : 0;
  showEnergy(tier);
  if (concert.canvas.hidden===show) concert.canvas.hidden = !show;
  const nova=show && status!=='finished' && !!starRun?.active;
  const galaxy=!!(show && scored && energy.fullGalaxy);
  $('stage').toggleAttribute('data-galaxy',galaxy);
  if (show) concert.draw(now,w,h,hit,isMatching && displayPitch!==null ? y(displayPitch) : null,
    tier,status==='playing',reduceMotion.matches,nova,nova ? 1-starRun.remaining/NOVA_SECONDS : 0,
    nova ? CHARGE_MAX : starRun?.charge || 0,scored ? energy.matchedPercent : 0,starRun?.chain || 0);
  ctx.clearRect(0,0,w,h);

  const labelSize = h < 180 ? 8 : 10;
  ctx.font = `${labelSize}px "DM Sans",sans-serif`;
  ctx.textBaseline = 'middle';
  const notePixels = (h-59)/(max-min);
  // Thin the labels before adjacent naturals (B/C and E/F) start to overlap.
  // Keep C as the octave landmark when only a few names will fit.
  const labelStep = Math.ceil((labelSize+2)/notePixels);
  const landmarks = labelStep <= 1 ? null : labelStep === 2 ? [0,2,5,7,9] :
    labelStep === 3 ? [0,4,7] : labelStep <= 5 ? [0,5] : [0];
  for (let note = Math.ceil(min); hasRange && note <= max; note++) {
    const yy = y(note);
    const pitchClass = (note%12+12)%12;
    const accidental = [1,3,6,8,10].includes(pitchClass);
    // Show chromatic detail when there is room; keep broad ranges legible.
    if (notePixels < labelSize*1.6 && accidental) continue;
    ctx.strokeStyle = accidental ? '#b59bc00d' : '#b59bc020';
    ctx.lineWidth = 1;
    ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(w,yy);ctx.stroke();
    if (landmarks && !landmarks.includes(pitchClass)) continue;
    ctx.fillStyle = note%12===0 ? '#c2adc9' : accidental ? '#82728e' : '#a596af';
    ctx.fillText(noteName(note),12,yy);
  }
  // The imported BPM can be a placeholder. Draw one-second subdivisions.
  const viewTime = status === 'idle' && !section ? stagePreview : time;
  const beat = 1;
  const startBeat = Math.floor((viewTime-(hit-left)/speed)/beat);
  const endBeat = Math.ceil((viewTime+secondsVisible)/beat);
  for (let b=startBeat;!song.noTrack && b<=endBeat;b++) {
    const x=hit+(b*beat-viewTime)*speed;
    if (x<left || x>w || b<0) continue;
    ctx.strokeStyle = b%4===0 ? '#c5aed014' : '#c5aed007';
    ctx.setLineDash(b%4===0 ? [] : [2,6]);ctx.beginPath();ctx.moveTo(x,28);ctx.lineTo(x,h-10);ctx.stroke();ctx.setLineDash([]);
  }
  const glow=ctx.createLinearGradient(hit-24,0,hit+24,0);glow.addColorStop(0,'#d4f88b00');glow.addColorStop(.5,isMatching?'#d4f88b18':'#d4f88b08');glow.addColorStop(1,'#d4f88b00');ctx.fillStyle=glow;ctx.fillRect(hit-24,25,48,h-35);

  if (song.pitchContour) {
    const segments = contourSegments(song.pitchContour,viewTime-(hit-left)/speed,viewTime+secondsVisible);
    ctx.save();
    ctx.beginPath();ctx.rect(left,27,w-left,h-42);ctx.clip();
    ctx.beginPath();
    for (const segment of segments) {
      if (segment.length === 1) {
        const frame=segment[0], x=hit+(frame.time-viewTime)*speed, yy=y(frame.midi+guideOffset);
        ctx.moveTo(x-song.pitchContour.hopSeconds*speed/2,yy);
        ctx.lineTo(x+song.pitchContour.hopSeconds*speed/2,yy);
        continue;
      }
      segment.forEach((frame,index) => {
        const x=hit+(frame.time-viewTime)*speed, yy=y(frame.midi+guideOffset);
        if (!index) ctx.moveTo(x,yy); else ctx.lineTo(x,yy);
      });
    }
    ctx.lineCap='round';ctx.lineJoin='round';
    // The wide band is the selected pitch tolerance, not quantized note rectangles.
    ctx.strokeStyle='#c8afe9';
    ctx.lineWidth=Math.max(4,2*TOLERANCE[$('difficulty').value]*(h-59)/(max-min));
    ctx.globalAlpha=.18;ctx.stroke();
    // Keep the melody distinct over lit planets and the Supernova.
    if (show && (nova || concert.nova>.08 || concert.planets.visible)) {
      ctx.strokeStyle='#130e29';ctx.lineWidth=5;ctx.globalAlpha=.76;ctx.stroke();
    }
    const color=ctx.createLinearGradient(left,0,w,0);
    const position=Math.max(0,Math.min(1,(hit-left)/(w-left)));
    color.addColorStop(0,'#786489');color.addColorStop(position,'#c8afe9');color.addColorStop(1,nova ? '#f0dcff' : '#c8afe9');
    ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.globalAlpha=1;ctx.stroke();
    ctx.restore();
    const current = getReferencePitch(viewTime);
    if (current !== null) {
      ctx.beginPath();ctx.arc(hit,y(current+shift),3.5,0,Math.PI*2);ctx.fillStyle='#d8c5ef';ctx.fill();
    }
  } else song.notes.forEach((note,i) => {
    const x = hit+(note.start-viewTime)*speed;
    const width = note.duration*speed;
    if (x+width < left || x > w+5) return;
    const yy = y(note.midi+guideOffset)-barHeight/2;
    const passed = note.start+note.duration < viewTime;
    const success = (take?.held[i] || 0) >= note.duration*.45;
    const active = status==='playing' && note===currentTarget;
    const matched = passed ? success : active && isMatching;
    ctx.globalAlpha = passed ? success ? .72 : .26 : 1;
    ctx.fillStyle = matched ? '#ccefa1' : active ? '#c8afe9' : '#a587c0';
    ctx.strokeStyle = matched ? '#e2ffb7' : '#cfb7e47a';
    ctx.lineWidth = 1;
    if (active && matched) { ctx.shadowColor='#c8fa85';ctx.shadowBlur=13; }
    const clippedX=Math.max(left,x);const clippedW=Math.min(width-(clippedX-x),w-clippedX+5);
    roundedRect(clippedX,yy,clippedW,barHeight,3);ctx.fill();ctx.stroke();ctx.shadowBlur=0;
    ctx.globalAlpha=1;
  });

  if (section) {
    const entrance=Math.max(left,Math.min(w,hit+(section.start-time)*speed));
    const finishX=Math.max(left,Math.min(w,hit+(section.end-time)*speed));
    ctx.fillStyle='#211b28a6';
    ctx.fillRect(left,25,entrance-left,h-32);
    ctx.fillRect(finishX,25,w-finishX,h-32);
    ctx.fillStyle='#dfbbffad';
    if (entrance>left && entrance<w) ctx.fillRect(entrance,27,1.5,h-40);
    if (finishX<w) ctx.fillRect(finishX,27,1.5,h-40);
  }
  // Sync the row beneath the transparent canvas to the same playback clock.
  chartWords.render(ctx,song,{
    time:viewTime, delay:editsFor(song).delayMs/1000, hit, left, speed, width:w,
    section, preview:status==='idle'
  });
  if (!monitoring) quick.draw(ctx,{time:viewTime,hit,left,speed,width:w,height:h,y,offset:guideOffset,notePixels});
  const useRocket=settings.rewardVisuals && !quick.mode && !listening;
  const motion=useRocket && status==='playing' && !reduceMotion.matches;
  drawVoiceTrail(ctx,{trail,hit,left,speed,time,y,height:h,rocket:useRocket,motion});
  ctx.strokeStyle='#d4f88b88';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(hit,25);ctx.lineTo(hit,h-10);ctx.stroke();
  ctx.fillStyle='#d4f88b';ctx.beginPath();ctx.moveTo(hit-3,25);ctx.lineTo(hit+3,25);ctx.lineTo(hit,30);ctx.closePath();ctx.fill();
  const previewing=!take && settings.starGame && (status==='idle' || status==='paused');
  if (!monitoring && !demo && !listening && !quick.mode && status!=='finished' &&
      (previewing || starRun && engine.hasMicrophone)) {
    starEffects.draw(ctx,{now,stars:starRun?.stars || previewStars(),cursor:starRun?.cursor || 0,
      time:viewTime,left,hit,speed,width:w,height:h,
      motion:show && status==='playing' && !reduceMotion.matches,
      pitchY:at=>{const midi=getReferencePitch(at);return midi===null ? null : y(midi+shift);}});
  }
  const yy=displayPitch===null ? null : Math.max(30,Math.min(h-15,y(displayPitch)));
  if (yy!==null && motion && (award || isMatching && rewards.level)) {
    drawNoteEffects(ctx,hit,yy,now,h,isMatching ? Math.min(rewards.level,tier) : 0,award);
  }
  if (useRocket) {
    rocket.draw(ctx,{now,time,hit,yy,width:w,height:h,motion,opacity:visualPitch?.opacity ?? 1,
      matching:monitoring || isMatching,level:tier,nova});
  } else if (yy!==null) {
    ctx.globalAlpha=visualPitch?.opacity ?? 1;
    ctx.shadowColor='#d4f88b';ctx.shadowBlur=16;ctx.beginPath();ctx.arc(hit,yy,5,0,Math.PI*2);ctx.fillStyle='#e2ffb4';ctx.fill();ctx.shadowBlur=0;ctx.strokeStyle='#f7ffe9';ctx.lineWidth=1.5;ctx.stroke();ctx.globalAlpha=1;
  }
  if (yy===null && status==='idle' && !section && !stagePreview && song.notes.length) {
    const yy=y(song.notes[0].midi+guideOffset);
    ctx.strokeStyle='#d4f88b66';ctx.lineWidth=1;ctx.setLineDash([2,3]);ctx.beginPath();ctx.arc(hit,yy,8,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);
  }
  const fade=ctx.createLinearGradient(w-65,0,w,0);fade.addColorStop(0,'#241e2b00');fade.addColorStop(1,'#241e2b');ctx.fillStyle=fade;ctx.fillRect(w-65,25,65,h-35);
}

function editsFor(track) {
  if (!practiceEdits.has(track.id)) {
    const saved = load('karaoke-coach.edits.v1.'+track.id,null);
    practiceEdits.set(track.id,{...readEdits(track,saved),pitch:readPitchEdits(saved?.pitch,track.duration)});
  }
  return practiceEdits.get(track.id);
}

function referenceVersion(track) {
  const {rests,pitch}=editsFor(track);
  return pitch.length ? JSON.stringify({rests,pitch}) : rests.length ? JSON.stringify(rests) : '';
}

function saveEdits() {
  if (encryptedMode) return 'Saved until you lock this songbook.';
  try {
    const {rests,lines,pitch,delayMs,explicitDelay}=editsFor(song);
    localStorage.setItem('karaoke-coach.edits.v1.'+song.id,JSON.stringify({rests,lines,pitch,...(explicitDelay ? {delayMs} : {})}));
    return 'Saved in this browser.';
  } catch { return 'Storage is unavailable. Your changes apply in this tab only.'; }
}

function applyNoteEdits(track) {
  const {pitch,rests}=editsFor(track);
  track.notes=maskNotes(applyPitchNotes(track.originalNotes,pitch),rests);
}

function commitCorrection(key,value,undo) {
  const edit=editsFor(song);
  edit[key]=value;
  const changingPitch=key==='pitch';
  const clearTake=changingPitch && take;
  if (changingPitch) {
    resetScore();
    trail=[];
    lastAttempt=null;
    $('section-result').textContent='';
    if (song.rawPitchContour) applyReferenceWindow(song);
    else applyNoteEdits(song);
    guideViewport.select(song);
    drawSongMap();
    renderSongbook();
    updateStats();
  } else {
    song.phrases=displayLines(song.originalLines,edit.lines,song.duration);
    if (take) take.lines=[];
    stagePreview=Math.max(0,(song.phrases[0]?.start ?? 0)-.65);
  }
  updateControls();
  setMessage((undo ? 'Correction undone. ' : changingPitch ? 'Pitch updated. ' : 'Lyric updated. ')+
    (clearTake ? 'This take was cleared. ' : '')+saveEdits());
}

function showDelay() {
  const ms=editsFor(song).delayMs;
  $('lyrics-delay').textContent = (ms>0 ? '+' : '') + ms + ' ms';
  $('lyrics-delay').title = 'Positive values show lyrics later. Audio and scoring stay on the recording clock.';
  $('lyrics-earlier').disabled = ms <= -3000;
  $('lyrics-later').disabled = ms >= 3000;
  $('lyrics-reset').disabled = !ms;
}
function setDelay(delta) {
  if (quick.mode==='lyrics') quick.close();
  const edit=editsFor(song);
  edit.explicitDelay = true;
  edit.delayMs = delta ? Math.max(-3000,Math.min(3000,edit.delayMs+delta)) : 0;
  showDelay();
  refreshStage=true;
  setMessage('Only the words move. '+saveEdits());
}
$('lyrics-earlier').onclick=()=>setDelay(-50);
$('lyrics-later').onclick=()=>setDelay(50);
$('lyrics-reset').onclick=()=>setDelay(0);

// The small song overview encodes actual voiced time. Gaps, including manual
// rests, are visible without loading the original audio into memory.
function drawSongMap() {
  const map = $('song-map');
  const bins=360;
  map.width=bins*3;
  map.height=34;
  const pen=map.getContext('2d');
  if (song.noTrack) return;
  const density = new Float32Array(bins);
  const width=song.duration/bins;
  for (const {start,duration} of song.notes) {
    for (let i=Math.floor(start/width); i<bins && i*width<start+duration; i++) {
      density[i]+=Math.max(0,Math.min(start+duration,(i+1)*width)-Math.max(start,i*width))/width;
    }
  }
  pen.fillStyle='#bb9ae4';
  density.forEach((value,index)=>{
    if (value>0) pen.fillRect(index*3,16-Math.max(2,value*15),2,Math.max(4,value*30));
  });
}

function scoreRange() { return section || {start:0,end:song.duration}; }
function playbackOrigin() { return practiceOrigin(section); }
function clearSection() {
  section = lastAttempt = null;
  $('section-result').textContent='';
  $('section-name').textContent='';
  $('repeat-section').checked=false;
}

function clearEditor() {
  resetPreview();
  if ($('practice-dialog').open) $('practice-dialog').close();
  for (const id of ['line-list','saved-rests','review-gaps','range-notice']) $(id).replaceChildren();
  $('range-from').value=$('range-to').value='';
  $('rest-panel').open=false;
  $('line-panel').open=false;
  $('line-text').value='';
  $('rest-summary').textContent='Correct the pitch guide';
  $('cue-value').textContent='';
  $('next-cue').textContent='Check entrances';
  $('next-cue').hidden=true;
  selectedLine=-1;
  updateCueSuggestion();
  $('range-repeat').checked=false;
  $('range-pickup').checked=false;
}

function handlePracticeEnd() {
  if (!section || time < section.end) return false;
  if (!finishScoreReady(section.end)) return true;
  const result = scoreSummary(section.end);
  const key=JSON.stringify([performanceKey(song),section,Math.round(1000*micDelay)]);
  if (!listening && (result.missingInput || result.score===null)) lastAttempt=null;
  let message, tip='';
  if (listening) message='Listening pass. The mic was off.';
  else if (!engine.hasMicrophone && result.score === null) message='No pitch score. The mic was off for this pass.';
  else if (result.missingInput) message=missingReading(result)+' Retry for a complete take.';
  else if (result.score === null) message=result.total ? 'Too little singing to score. Try a longer phrase.' : 'No pitch targets here. Try a different section.';
  else {
    const compare = lastAttempt?.key===key;
    const delta = compare ? result.score-lastAttempt.score : 0;
    const pass = compare ? lastAttempt.pass+1 : 1;
    const parts=['Take '+pass,result.accuracy+'% in tune',result.coverage+'% coverage'];
    if (compare) parts.push(delta ? (delta>0 ? '+' : '−')+Math.abs(delta)+' pitch points' : 'Same pitch score');
    const cents=result.coachingCents;
    if (result.coverage < 50) tip='Try singing through the whole line';
    else if (Number.isFinite(cents))
      tip=Math.abs(cents)+' cents '+(cents<0 ? 'low · Aim higher ↑' : 'high · Aim lower ↓');
    else if (result.accuracy>=85 && result.coverage>=75 && settings.vocalVolume>0) tip='Try a quieter guide';
    else if (result.accuracy<50 && !settings.vocalVolume) tip='Try Soft guide';
    message=parts.join(' · ');
    lastAttempt = {key,pass,score:result.score};
  }
  if (take?.mixedDifficulty && result.score!==null) {
    lastAttempt=null;
    message='Mixed difficulty · '+result.accuracy+'% in tune · '+result.coverage+'% coverage';
  }
  if (starRun?.bonus) message+=' · +'+starRun.bonus.toLocaleString()+' star bonus';
  $('section-result').textContent=message;
  if (tip) {
    const hint=document.createElement('strong');
    hint.textContent=tip;
    $('section-result').append(hint);
  }
  if ($('repeat-section').checked) {
    time = playbackOrigin();
    trail = [];
    feedback = '';
    resetScore();
    schedulePlayback(time);
  } else {
    engine.stop();
    status='finished';
    listening=false;
    resetLivePitch();
    setMessage('Section complete. Practice takes stay separate from full-song scores.');
    updateControls();
  }
  updateStats();
  return true;
}

const preview=new LinePreview(engine,$('cue-wave'),state=>{
  $('cue-mark').disabled=state!=='playing';
  $('cue-play').textContent=state==='loading' ? 'Cancel' : state==='playing' ? 'Stop' : preview.levels ? 'Replay vocal' : 'Play vocal';
  $('cue-play').setAttribute('aria-pressed',String(state==='playing'));
  if(state==='playing') $('line-panel').scrollIntoView({block:'nearest',behavior:'instant'});
});
let cueHistory=[];
function resetPreview() {
  preview.stop(true);
  firstContact=null;
  cueHistory=[];
  $('cue-undo').disabled=true;
  $('cue-status').textContent='';
  $('line-notice').textContent='';
}

function updateCueSuggestion() {
  const suggestion=selectedLine<0 ? null : suggestedEntrance(song,selectedLine,editsFor(song));
  const button=$('cue-suggest');
  button.hidden=suggestion===null || rangeDraftChanged;
  button.textContent=button.hidden ? '' : 'Guide comes in later · Try '+formatPosition(suggestion);
  button.onclick=button.hidden ? null : ()=>setCue(suggestion);
}
function cueValue() {
  const at=parsePosition($('range-from').value);
  $('cue-value').textContent=Number.isFinite(at) ? formatPosition(at) : '—';
  $('cue-undo').disabled=!cueHistory.length;
  if (Number.isFinite(at)) {
    preview.cue=at;
    preview.draw(preview.time());
  }
}

function setCue(at) {
  const delay=editsFor(song).delayMs;
  const {min,max}=entranceLimits(song.originalLines,song.phrases,selectedLine,song.duration,delay);
  const next=Math.round(at*1000)/1000;
  if (max<min) {
    $('cue-status').textContent='This cue falls outside the track. Reset the song’s lyric delay first.';
    return;
  }
  if(!Number.isFinite(next)||next<min||next>max) {
    $('cue-status').textContent='Keep the first word between '+formatPosition(min)+' and '+formatPosition(max)+'.';
    return;
  }
  cueHistory.push([$('range-from').value,$('range-to').value]);
  if(cueHistory.length>100)cueHistory.shift();
  $('range-from').value=formatPosition(next);
  if (parsePosition($('range-to').value)<next+.25) {
    const line=song.originalLines[selectedLine];
    const end=Math.min(song.duration,next+Math.max(.5,line.end-line.start),max+.04);
    $('range-to').value=formatPosition(Math.min(song.duration,Math.max(next+.25,end)));
  }
  $('range-from').dispatchEvent(new Event('input'));
  $('line-notice').textContent='';
  $('cue-status').textContent='Draft · '+formatPosition(next)+' · Replay to check, then save.';
}

$('cue-play').onclick=async()=>{
  if(preview.loading || preview.source) { preview.stop(); return; }
  const at=parsePosition($('range-from').value);
  if (!Number.isFinite(at) || at<0 || at>=song.duration) {
    $('cue-status').textContent='Enter a valid start time in From.';return;
  }
  $('cue-status').textContent='';
  try { await preview.play(song,at); }
  catch { $('cue-status').textContent='Couldn’t load the guide vocal. Try again or enter the start time above.'; }
};
$('cue-earlier').onclick=()=>setCue(parsePosition($('range-from').value)-.05);
$('cue-later').onclick=()=>setCue(parsePosition($('range-from').value)+.05);
$('cue-undo').onclick=()=>{
  if(!cueHistory.length)return;
  [$('range-from').value,$('range-to').value]=cueHistory.pop();
  $('range-from').dispatchEvent(new Event('input'));
  if (!cueHistory.length && selectedLine>=0) {
    const range=lineSection(song.phrases[selectedLine],editsFor(song).delayMs,song.duration);
    if ($('range-from').value===formatPosition(range.start) && $('range-to').value===formatPosition(range.end)) {
      rangeDraftChanged=false;
      $('line-list').children[selectedLine]?.setAttribute('aria-pressed','true');
      updateCueSuggestion();
    }
  }
  $('cue-status').textContent='Last timing change undone.';
};
function markFirstWord(event) {
  const at=preview.time(event.timeStamp);
  if (at!==null)setCue(at);
}
// Timestamp first contact, not release. A cancelled gesture makes no edit.
let firstContact=null;
$('cue-mark').onpointerdown=e=>{ firstContact=e.isPrimary ? preview.time(e.timeStamp) : null; };
$('cue-mark').onpointercancel=()=>{firstContact=null;};
$('cue-mark').onclick=e=>{
  if (e.detail && firstContact!==null) setCue(firstContact);
  else markFirstWord(e);
  firstContact=null;
};
$('practice-dialog').addEventListener('keydown',e=>{
  if (preview.source && e.code==='Space' && !['INPUT','TEXTAREA'].includes(e.target.tagName)) {
    e.preventDefault(); if(!e.repeat)markFirstWord(e);
  }
});
$('practice-dialog').addEventListener('close',()=>preview.stop(true));
$('line-panel').addEventListener('toggle',()=>{
  if (!$('line-panel').open) preview.stop(true);
  else {
    const selected=$('line-list').children[selectedLine];
    if (selected) $('line-list').scrollTop=selected.offsetTop-$('line-list').offsetTop;
    $('line-panel').scrollIntoView({block:'nearest'});
  }
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)preview.stop(true);});
window.addEventListener('pagehide',()=>preview.stop(true));

function updateCheckCues() {
  const buttons=$('line-list').children;
  let n=0;
  for(const [i,button] of [...buttons].entries()){
    const flag=checkEntrance(song.phrases,i);
    button.classList.toggle('check-entry',flag);
    if(flag)n++;
  }
  $('next-cue').hidden=!n;
  $('next-cue').textContent='Check entrances · '+n;
}
$('next-cue').onclick=()=>{
  const lines=[...$('line-list').children];
  const includeCurrent=!$('line-panel').open;
  const next=lines.find((el,i)=>(i>selectedLine || includeCurrent && i===selectedLine) && el.classList.contains('check-entry')) ||
    lines.find(el=>el.classList.contains('check-entry'));
  if (!next)return;
  next.click();
  next.scrollIntoView({block:'nearest'});
  $('line-panel').open=true;
  $('cue-status').textContent='Check the first word after the pause. It may already be right.';
  $('cue-play').focus({preventScroll:true});
  $('line-panel').scrollIntoView({block:'nearest'});
};

function setDraft(range, index=-1) {
  resetPreview();
  selectedLine=index;
  const phrase=song.phrases[index];
  $('line-panel').hidden=!phrase;
  if (!phrase) $('line-panel').open=false;
  $('line-text').value=phrase?.text || '';
  $('restore-line').disabled=!phrase?.corrected;
  $('range-from').value=formatPosition(range.start);
  $('range-to').value=formatPosition(range.end);
  cueValue();
  $('range-notice').textContent='';
  for (const [i,button] of [...$('line-list').children].entries()) {
    button.setAttribute('aria-pressed',String(i===index));
  }
  rangeDraftChanged=false;
  updateCueSuggestion();
}

function changeLine(restore) {
  if (selectedLine<0) return;
  $('line-notice').textContent='';
  const original=song.originalLines[selectedLine];
  const key=lineKey(original);
  const {lines,delayMs}=editsFor(song);
  if (restore) delete lines[key];
  else {
    const text=$('line-text').value.replace(/\s+/g,' ').trim();
    const start=Math.round((parsePosition($('range-from').value)-delayMs/1000)*1000)/1000;
    const {min,max}=entranceLimits(song.originalLines,song.phrases,selectedLine,song.duration,delayMs);
    const requested=parsePosition($('range-from').value);
    if (!text || text.length>240) { $('range-notice').textContent='Enter a lyric of up to 240 characters.'; return; }
    if (max<min) {
      $('range-notice').textContent='Reset the song’s lyric delay before adjusting this line.';
      return;
    }
    if (!Number.isFinite(requested) || requested<min-1e-6 || requested>max+1e-6) {
      $('range-notice').textContent='Set From between '+formatPosition(min)+' and '+formatPosition(max)+'.';
      return;
    }
    lines[key]={text,start};
  }
  quick.clearHistory();
  song.phrases=displayLines(song.originalLines,lines,song.duration);
  if (take) take.lines=[]; // Existing score remains valid, retry timestamps may be stale.
  const phrase=song.phrases[selectedLine];
  const button=$('line-list').children[selectedLine];
  const range=lineSection(phrase,delayMs,song.duration);
  button.firstElementChild.textContent=formatTime(range.start);
  button.lastElementChild.textContent=phrase.text;
  button.classList.toggle('corrected',!!phrase.corrected);
  updateCheckCues();
  setDraft(range,selectedLine);
  $('line-notice').textContent=(restore ? 'Original line restored. ' : 'Line updated. ')+saveEdits();
  $('line-notice').scrollIntoView({block:'nearest'});
  stagePreview=Math.max(0,(song.phrases[0]?.start ?? 0)-.65);
  updateControls();
}
$('line-text').oninput=()=>{ $('line-notice').textContent=''; };
$('save-line').onclick=()=>changeLine(false);
$('restore-line').onclick=()=>changeLine(true);

function draftRange() {
  const range=validSection(parsePosition($('range-from').value),parsePosition($('range-to').value),song.duration);
  if (!range) $('range-notice').textContent='Choose at least 0.25 seconds between 0:00 and '+formatPosition(song.duration)+'.';
  return range;
}

function editRests(rests) {
  if (rests.length>100) { $('range-notice').textContent='Remove a rest before adding another.'; return; }
  if (status!=='idle') stop();
  lastAttempt=null;
  $('section-result').textContent='';
  quick.clearHistory();
  editsFor(song).rests=rests;
  if (song.rawPitchContour) applyReferenceWindow(song);
  else applyNoteEdits(song);
  resetScore();
  guideViewport.select(song);
  drawSongMap();
  refreshStage=true;
  renderSongbook();
  showRests();
  $('range-notice').textContent='Pitch guide updated. '+saveEdits();
}

function showRests() {
  const {rests} = editsFor(song);
  updateCueSuggestion();
  $('rest-summary').textContent='Correct the pitch guide'+(rests.length ? ' · '+rests.length+' marked' : '');
  $('saved-rests').replaceChildren();
  for (const [index,rest] of rests.entries()) {
    const button=document.createElement('button');
    button.type='button';
    button.textContent='Restore '+formatPosition(rest.start)+' – '+formatPosition(rest.end);
    button.onclick=()=>editRests(rests.filter((_,i)=>i!==index));
    $('saved-rests').append(button);
  }
  const offset=editsFor(song).delayMs/1000;
  const displayed=song.phrases.map(({start,end})=>({start:start+offset,end:end+offset}));
  const gaps=reviewGaps(displayed,song.notes,song.duration);
  $('review-gaps').replaceChildren();
  if (gaps.length) {
    const intro=document.createElement('p');
    intro.textContent='Melody without lyrics. Select a gap, then listen before marking it.';
    $('review-gaps').append(intro);
    for (const gap of gaps) {
      const button=document.createElement('button');
      button.type='button';
      button.textContent=formatPosition(gap.start)+' – '+formatPosition(gap.end);
      button.onclick=()=>{setDraft(gap);$('range-listen').focus();};
      $('review-gaps').append(button);
    }
  }
}

function openPractice(useCurrentLine = false, suggestedIndex = null) {
  if (song.noTrack || status === 'requesting') return;
  if (quick.mode) quick.close();
  showDialog('practice-dialog');
  $('practice-dialog').scrollTop=0;
  $('line-panel').open=$('rest-panel').open=false;
  $('range-repeat').checked = $('repeat-section').checked;
  $('range-pickup').checked = !!section?.leadIn;
  const {delayMs} = editsFor(song);
  const selectedTime=section ? Math.max(section.start+.00001,Math.min(section.end-.001,time)) : time;
  const current = suggestedIndex ?? lyricPosition(song.phrases,selectedTime-delayMs/1000).index;
  const lines = $('line-list');
  lines.hidden=!song.phrases.length;
  lines.replaceChildren(...song.phrases.map((phrase,i)=>{
    const button=document.createElement('button');
    button.type='button';
    const range=lineSection(phrase,delayMs,song.duration);
    const stamp=document.createElement('time');
    stamp.textContent=formatTime(range.start);
    const label=document.createElement('span');
    label.textContent=phrase.text;
    button.append(stamp,label);
    button.classList.toggle('corrected',!!phrase.corrected);
    button.onclick=()=>setDraft(lineSection(song.phrases[i],editsFor(song).delayMs,song.duration),i);
    return button;
  }));
  if (section && !useCurrentLine) setDraft(section,song.phrases.findIndex(phrase=>{
    const range=lineSection(phrase,delayMs,song.duration);
    return Math.abs(section.start-range.start)<.001 && Math.abs(section.end-range.end)<.001;
  }));
  else if (current>=0) setDraft(lineSection(song.phrases[current],delayMs,song.duration),current);
  else setDraft({start:Math.max(0,Math.min(time,song.duration-8)),end:Math.min(song.duration,time+8)});
  showRests();
  updateCheckCues();
  const focused=lines.children[selectedLine>=0 ? selectedLine : current];
  if (focused) lines.scrollTop=focused.offsetTop-lines.offsetTop-lines.clientHeight/2+focused.clientHeight/2;
}

function beginSection(listen) {
  const range = draftRange();
  if (!range) return;
  if (range.start!==section?.start || range.end!==section?.end) clearSection();
  section={...range,leadIn:$('range-pickup').checked};
  $('repeat-section').checked=$('range-repeat').checked;
  resetPreview();
  $('practice-dialog').close();
  stop({keepMicRequest:!listen});
  $('stage').scrollIntoView({block:'start'});
  if (listen) void start(false,true); else requestPlay();
}

$('practice-button').onclick=()=>openPractice();
// A short word can move past the fingertip between press and release.
$('lyrics').addEventListener('pointerdown',event=>{
  if (event.target.matches('.chart-word') && event.isPrimary) event.target.setPointerCapture(event.pointerId);
});
$('lyrics').addEventListener('click',event=>{
  const button=event.target.closest('.chart-word');
  if (button && quick.mode!=='pitch') quick.lyric(Number(button.dataset.line),button);
});
$('edit-section').onclick=()=>openPractice();
$('range-listen').onclick=()=>beginSection(true);
$('range-sing').onclick=()=>beginSection(false);
$('repeat-section').onchange=updateControls;
$('retry-section').onclick=()=>{ stop({keepMicRequest:true}); requestPlay(); };
$('exit-section').onclick=()=>{
  const resume=status==='playing', wasListening=listening;
  const here=time;
  clearSection();
  stop();
  if (here>0 && here<song.duration) {
    beginSeek(); seekTo(here); endSeek();
    listening=wasListening;
    updateControls();
    if (resume) void start(false,wasListening);
  }
};
for (const id of ['range-from','range-to']) $(id).oninput=()=>{
  if (!rangeDraftChanged) $('line-list').querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
  rangeDraftChanged=true;
  $('line-notice').textContent='';
  if(id==='range-from')cueValue();
  updateCueSuggestion();
  $('range-notice').textContent='';
};
$('mark-rest').onclick=()=>{
  const range=draftRange();
  if (!range) return;
  const {rests}=editsFor(song);
  if (rests.some(rest=>rest.start<=range.start && rest.end>=range.end)) {
    $('range-notice').textContent='Already marked as a rest.';
    return;
  }
  editRests([...rests,range].sort((a,b)=>a.start-b.start));
};

function saveSettings() { save('encore.settings.v1',settings); }
function showDialog(id) {
  if (status==='playing') pause();
  if (status==='requesting') stop();
  $(id).showModal();
}
// Only explicit singing actions ask. Listening, resuming a scrub and repeating
// a loop must never stop to ask for a microphone partway through playback.
const playDialog = $('play-mic-dialog');
let playPrompt = null;

function requestPlay() {
  if (playDialog.open || status === 'requesting') return;
  if (status === 'playing') { pause(); return; }
  if (engine.hasMicrophone || (status === 'paused' && (listening || demo))) {
    void start();
    return;
  }
  const from = status === 'paused' && time < scoreRange().end ? time : playbackOrigin();
  $('play-mic-position').textContent = song.noTrack ? 'OPEN PRACTICE' : 'PLAY FROM '+formatPosition(from);
  $('play-mic-detail').textContent = song.noTrack ?
    'Turn it on to see your pitch. Without a mic, only the practice timer will run.' :
    'Turn it on to see your pitch and get a score. Your voice stays in this browser.';
  $('play-mic-error').hidden = true;
  $('play-mic-error').textContent = '';
  playPrompt = {ownsMic:false};
  showMicProgress(false);
  playDialog.showModal();
  if (microphoneRequest) void playWithMic();
}

function showMicProgress(busy) {
  $('play-with-mic').disabled = busy;
  $('play-with-mic').querySelector('span').textContent = busy ? 'Connecting mic…' : 'Turn on mic & play';
}

function cancelPlayMic() {
  // The permission dialog may resolve after Escape or Play without mic.
  // Invalidate that request so it can neither reopen the mic nor start audio.
  monitorEnabled = false;
  microphoneRequest = null;
  engine.releaseMicrophone();
  updateControls();
}

async function playWithMic() {
  const prompt = playPrompt;
  if (!prompt || !playDialog.open || $('play-with-mic').disabled) return;
  prompt.ownsMic = !microphoneRequest;
  $('play-mic-error').hidden = true;
  showMicProgress(true);
  try {
    await acquireMicrophone();
    if (playPrompt !== prompt || !playDialog.open) return;
    playPrompt = null;
    playDialog.close();
    void start();
  } catch (error) {
    if (playPrompt !== prompt || !playDialog.open) return;
    prompt.ownsMic = false;
    showMicProgress(false);
    updateControls();
    $('play-mic-error').textContent = error.name === 'AbortError' ?
      'Mic connection cancelled. Try again or play without it.' : error.message;
    $('play-mic-error').hidden = false;
  }
}

playDialog.addEventListener('close',()=>{
  if (playDialog.open) return;
  if (playPrompt?.ownsMic) cancelPlayMic();
  playPrompt = null;
});
$('play-with-mic').addEventListener('click',playWithMic);
$('play-without-mic').addEventListener('click',()=>{
  if (!playPrompt) return;
  if (microphoneRequest || engine.hasMicrophone) cancelPlayMic();
  playPrompt = null;
  playDialog.close();
  void start();
});
$('start-button').addEventListener('click',requestPlay);
$('demo-button').addEventListener('click',()=>start(true));
$('listen-button').addEventListener('click',()=>start(false,true));
$('reset-button').addEventListener('click',()=>{
  stop();
  lastAttempt=null;
  $('section-result').textContent='';
  voiceViewport.reset();
  setMessage(section ? 'Line reset. Ready to try again.' : 'Reset to the beginning. Ready to play.');
});
async function toggleMicrophone() {
  if (microphoneRequest) return;
  $('mic-error').textContent = '';
  microphoneNotice = '';
  if (engine.hasMicrophone) {
    clearDelayTest();
    monitorEnabled = false;
    engine.releaseMicrophone();
    resetLivePitch();
    updateControls();
    setMessage(['playing','requesting'].includes(status) ? playbackMessage() : 'Microphone off. Playback is always available.');
    return;
  }
  try {
    await acquireMicrophone();
    setMessage('Your microphone is on. Sing or hum to see your pitch, even while the song is stopped.');
  } catch (error) {
    if (error.name !== 'AbortError') {
      microphoneNotice = error.message;
      $('mic-error').textContent = microphoneNotice;
    }
  } finally { updateControls(); }
}
for (const id of ['monitor-button','range-mic','mic-test-button']) {
  $(id).addEventListener('click',toggleMicrophone);
}
function previewPosition(event) {
  const slider = $('seek');
  if (song.noTrack || slider.disabled) return;
  const bounds = slider.getBoundingClientRect();
  const thumb = parseFloat(getComputedStyle(slider).getPropertyValue('--thumb'));
  const span = Math.max(1,bounds.width-thumb);
  const fraction = seeking ? slider.valueAsNumber/song.duration :
    Math.min(1,Math.max(0,(event.clientX-bounds.left-thumb/2)/span));
  const preview = $('seek-preview');
  preview.style.setProperty('--point',(thumb/2+fraction*span)+'px');
  preview.textContent = formatPosition(Math.round(fraction*song.duration*100)/100);
  preview.hidden = false;
}
$('seek').addEventListener('pointermove',previewPosition);
$('seek').addEventListener('pointerleave',()=>{ $('seek-preview').hidden=true; });
$('seek').addEventListener('pointerdown',beginSeek);
$('seek').addEventListener('input',event=>{
  seekTo(event.target.value);
  previewPosition(event);
});
$('seek').addEventListener('change',endSeek);
$('seek').addEventListener('pointerup',endSeek);
$('seek').addEventListener('pointercancel',endSeek);
$('seek').addEventListener('blur',endSeek);
$('seek').addEventListener('keydown',event=>{
  if (event.code==='Space' || event.code==='Enter') {
    event.preventDefault();
    if (!event.repeat) requestPlay();
    return;
  }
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
  if (status === 'playing' || status === 'paused') {
    resetRewards();
    take?.changeDifficulty({tolerance:TOLERANCE[$('difficulty').value],windowMs:pitchWindowMs(),reference:getReferencePitch});
    advanceStars();
    // Restart live averaging without interrupting the audio, mic or visible trail.
    livePitchWindow.reset();
    pitchAdvice.reset();
    pitch = null;
    feedback = '';
  }
  renderSongbook();
  updatePitchWindowNote();
  updateStats();
  const mode=$('difficulty').selectedOptions[0].text;
  setMessage(take?.mixedDifficulty && ['playing','paused'].includes(status) ?
    `${mode} from here. Mixed-difficulty takes keep your points and leave your best unchanged.` :
    `${mode} mode · ${pitchWindowMs()} ms smoothing · match within ±${Math.round(TOLERANCE[$('difficulty').value]*100)} cents.`);
});
$('transpose').addEventListener('change',()=>{transpose=Number($('transpose').value);displayPitch=null;setMessage(transpose ? 'The melody and backing track will follow your selected key.' : privacyMessage);});
$('how-button').addEventListener('click',()=>showDialog('help-dialog'));
$('settings-button').addEventListener('click',()=>showDialog('settings-dialog'));
document.querySelectorAll('.dialog-close,.dialog-done').forEach(button=>button.addEventListener('click',()=>button.closest('dialog').close()));
document.querySelectorAll('dialog').forEach(dialog=>dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}}));
$('settings-dialog').addEventListener('close',()=>{if(!monitorEnabled&&!['playing','paused'].includes(status)){engine.releaseMicrophone();pitch=displayPitch=null;updateMicrophone();}});
function updateRewardControls() {
  $('reward-volume').value = settings.rewardVolume;
  $('reward-volume-output').textContent = $('reward-volume').value+'%';
  $('crowd-volume').value = settings.crowdVolume;
  $('crowd-volume-output').textContent = $('crowd-volume').value+'%';
  $('star-game').checked=settings.starGame;
  $('reward-visuals').checked = settings.rewardVisuals;
  $('stage').toggleAttribute('data-effects',settings.rewardVisuals);
}
updateRewardControls();
$('reward-volume').addEventListener('input',event=>{
  settings.rewardVolume = event.target.valueAsNumber;
  if (!settings.rewardVolume) engine.stopRewards();
  updateRewardControls();
  saveSettings();
});
$('crowd-volume').addEventListener('input',event=>{
  settings.crowdVolume=event.target.valueAsNumber;
  if (!settings.crowdVolume) engine.stopCrowd();
  else if (engine.context) void engine.prepareCrowd();
  updateRewardControls();
  saveSettings();
});
$('star-game').addEventListener('change',event=>{
  settings.starGame=event.target.checked;
  saveSettings();
  updateStarBank();
  refreshStage=true;
});
reduceMotion.addEventListener('change',()=>{concert.reset();rocket.reset();refreshStage=true;});
$('reward-visuals').addEventListener('change',event=>{
  settings.rewardVisuals = event.target.checked;
  concert.reset();
  rocket.reset();
  clearAward();
  updateRewardControls();
  saveSettings();
  refreshStage=true;
});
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
$('chart-octave').value=guideOctave.mode;
$('chart-octave').addEventListener('change',event=>{
  guideOctave.setMode(event.target.value);
  settings.chartOctave=guideOctave.mode;
  saveSettings();
  refreshStage=true;
});
// Delay is an explicit setting. A test never changes a take or saves audio.
const micOffset = $('mic-offset');
let delayEstimate=null;
function clearDelayTest() {
  engine.soundcheck?.stop();
  delayEstimate=null;
  $('apply-delay').hidden=true;
  $('delay-result').textContent='';
}
$('settings-dialog').addEventListener('close',clearDelayTest);
document.addEventListener('visibilitychange',()=>{ if(document.hidden)clearDelayTest(); });
$('test-delay').onclick=()=>{
  if (engine.soundcheck) { engine.soundcheck.stop(); return; }
  clearDelayTest();
  $('test-delay').textContent='Cancel test';
  $('delay-result').textContent='Listening for three tones…';
  try {
    measureDelay(engine,ms=>{
      $('test-delay').textContent='Play test tones';
      if (ms===undefined) { $('delay-result').textContent='Test stopped. Delay unchanged.'; return; }
      if (ms===null) {
        $('delay-result').textContent='No consistent return. Move the earpiece closer to the mic and try again. Delay unchanged.';
        return;
      }
      delayEstimate=ms;
      $('delay-result').textContent='Estimated round trip · '+ms+' ms. Repeat if you change headphones.';
      $('apply-delay').hidden=false;
      $('apply-delay').textContent='Use '+ms+' ms';
    });
  } catch {
    $('test-delay').textContent='Play test tones';
    $('delay-result').textContent='Test unavailable. Set the delay manually or try enabling the mic again.';
  }
};
$('apply-delay').onclick=()=>{
  if (!Number.isFinite(delayEstimate) || !engine.hasMicrophone)return;
  micOffset.value=String(delayEstimate);
  micOffset.dispatchEvent(new Event('change'));
  $('delay-result').textContent='Using '+micOffset.value+' ms from the next take.';
};

if (micOffset) {
  micOffset.value = String(settings.micOffset || 0);
  micOffset.addEventListener('change',() => {
    clearDelayTest();
    settings.micOffset = Math.max(-150,Math.min(500,Math.round((Number(micOffset.value)||0)/5)*5));
    micOffset.value = String(settings.micOffset);
    saveSettings();
  });
}
function setBacking(value) {
  settings.volume = Number(value);
  engine.setVolume(settings.volume/100);
  $('volume').value = $('backing-level').value = settings.volume;
  $('volume-output').textContent = $('backing-level-output').textContent = `${settings.volume}%`;
  updateMix();
  saveSettings();
}
$('volume').addEventListener('input',event=>setBacking(event.target.value));
$('backing-level').addEventListener('input',event=>setBacking(event.target.value));
$('vocal-level').addEventListener('input',event=>{
  settings.vocalVolume=Number(event.target.value);
  engine.setVocalVolume(settings.vocalVolume/100);
  $('vocal-level-output').textContent=`${settings.vocalVolume}%`;
  updateMix();
  saveSettings();
});
function updateMix() {
  for (const button of document.querySelectorAll('[data-mix]')) {
    const value = {full:settings.volume,soft:softLevel(settings.volume),solo:0}[button.dataset.mix];
    button.setAttribute('aria-pressed',String(value===settings.vocalVolume && (button.dataset.mix!=='full' || settings.volume>0)));
  }
}
for (const button of document.querySelectorAll('[data-mix]')) {
  button.onclick = ()=>{
    if (!settings.volume) setBacking(55);
    $('vocal-level').value = {full:settings.volume,soft:softLevel(settings.volume),solo:0}[button.dataset.mix];
    $('vocal-level').dispatchEvent(new Event('input'));
  };
}
updateMix();
$('guide').addEventListener('change',event=>{settings.guide=event.target.checked;engine.setGuide(settings.guide);saveSettings();});
$('octave').addEventListener('change',event=>{settings.octave=event.target.checked;resetScore();saveSettings();renderSongbook();updateStats();updatePitchWindowNote();});
$('play-again').addEventListener('click',()=>{const isDemo=demo;$('result-dialog').close();stop();if (isDemo) void start(true); else requestPlay();});
$('another-song').addEventListener('click',()=>{$('result-dialog').close();stop();$('song-library').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});
$('review-song').addEventListener('click',()=>{$('result-dialog').close();$('seek').focus();});
document.addEventListener('keydown',event=>{
  if (document.querySelector('dialog[open]') || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  if (['INPUT','SELECT','TEXTAREA','BUTTON','A'].includes(document.activeElement.tagName)) return;
  if(event.code==='Space'||event.code==='Enter'){event.preventDefault();requestPlay();}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&status==='playing')pause();});
window.addEventListener('pagehide',()=>{
  if (playDialog.open) playDialog.close();
  if (encryptedMode) lockSongbook(false);
  if(status==='playing')pause();
  if(status==='requesting')stop();
  monitorEnabled=false;
  engine.releaseMicrophone();
  updateMicrophone();
});
document.fonts.ready.then(()=>{ chartWords.clear(); refreshStage=true; });
new ResizeObserver(()=>{
  resizePending=true;
  refreshStage=true;
}).observe(canvas);
const chartLayoutObserver = new ResizeObserver(scheduleChartLayout);
for (const selector of ['.site-header','#stage','.now-playing','.player-bottom','.monitor-row']) {
  chartLayoutObserver.observe(document.querySelector(selector));
}
window.addEventListener('resize',scheduleChartLayout);
window.visualViewport?.addEventListener('resize',scheduleChartLayout);
updatePitchWindowNote();
selectSong(song.id);
fitChartToWindow();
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
  library = tracks.filter(isPreparedSong).map(normalizeSong).filter(Boolean)
    .map(track => {
      if (track.id === song.id) return song;
      track.originalLines=groupLines(track.phrases);
      track.phrases=displayLines(track.originalLines,editsFor(track).lines,track.duration);
      return track;
    });
}

async function refreshLibrary(selectId) {
  if (encryptedMode) { renderSongbook(); return; }
  updateLibrary(await api('/api/songs'));
  renderSongbook();
  if (selectId && !section && library.some(track => track.id === selectId) && ['idle','finished'].includes(status) &&
      !engine.hasMicrophone && !microphoneRequest && !document.querySelector('dialog[open]')) chooseTrack(selectId);
  else if (!songSelected && library.length && status === 'idle' && (!engine.hasMicrophone || $('settings-dialog').open)) {
    const recent = load('karaoke-coach.last-song',null);
    const first = [NO_SONG,...library].find(track=>track.id===recent) || library[0];
    selectSong(first.id,{initial:true});
    songSelected = true;
  }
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
let processorHealth = null;
let readyTrack = null;
const separationNotes = {
  viperx:'ViperX · Focus on vocal isolation.',
  kim:'Kim · Faster preparation on this computer.',
  htdemucs_ft:'Demucs FT · Same guide as the original songbook.'
};

function updateProcessorChoice() {
  const id=$('upload-separator').value;
  const option=processorHealth?.separators?.[id];
  processorReady = option?.ready === true;
  $('separator-note').textContent=separationNotes[id] || '';
  const gpu=processorHealth?.gpu;
  const gpuName=gpu?.name?.replace(/^NVIDIA GeForce /,'') || '';
  $('processor-badge').textContent=processorReady
    ? 'Ready · '+separatorNames[id]+(gpuName ? ' · '+gpuName : '') : 'Processor needs attention';
  $('processor-badge').classList.toggle('needs-setup',!processorReady);
  $('processor-retry').hidden = processorReady;
  if (!uploadBusy) uploadMessage(processorReady ? (selectedFile ? 'Song selected. Ready to prepare.' :
    'Choose a file to get started.') : option?.error || processorHealth?.error || 'No local separator is ready. Check model setup.',!processorReady);
  updateUploadControls();
}

$('upload-separator').addEventListener('change',()=>{
  save('karaoke-coach.separator',$('upload-separator').value);
  updateProcessorChoice();
});
$('upload-language').addEventListener('change',updateUploadControls);
$('upload-ready-link').addEventListener('click',()=>{
  if (readyTrack && readyTrack!==song.id) chooseTrack(readyTrack);
});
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
  $('upload-separator').disabled = uploadBusy || !processorHealth?.ready;
  const canRefine=$('upload-language').value==='en' && processorHealth?.aligners?.ctc?.ready;
  $('extra-timing').hidden = !canRefine;
  if (!canRefine) $('upload-ctc').checked = false;
  $('upload-ctc').disabled = uploadBusy || !canRefine;
  $('file-drop-zone').classList.toggle('is-busy', uploadBusy);
  $('upload-form').setAttribute('aria-busy', String(uploadBusy));
  $('cancel-job').hidden = !watchingJob;
}

function showUploadStage(stage, failed = false) {
  if (stage === 'align') stage = 'transcribe';
  if (stage === 'backing') stage = 'separating';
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

$('cancel-job').addEventListener('click',async()=>{
  if (!watchingJob || encryptedMode) return;
  const id=watchingJob;
  $('cancel-job').disabled=true;
  $('cancel-job').textContent='Cancelling…';
  try {
    await api('/api/jobs/'+encodeURIComponent(id)+'/cancel',{method:'POST'});
    // The poller owns the terminal state even if publication won the race.
  } catch (error) {
    if (watchingJob===id) {
      uploadMessage(error.message,true);
      $('cancel-job').disabled=false;
      $('cancel-job').textContent='Cancel preparation';
    }
  }
});

async function watchJob(id) {
  if (encryptedMode) return;
  watchingJob = id;
  $('cancel-job').disabled=false;
  $('cancel-job').textContent='Cancel preparation';
  save('karaoke-coach.pending-job', id);
  uploadBusy = true;
  updateUploadControls();
  $('upload-ready-link').hidden = true;
  $('upload-progress').hidden = false;
  let failures = 0;
  while (watchingJob === id) {
    try {
      const job = await api(`/api/jobs/${encodeURIComponent(id)}`);
      const progress = Math.max(0, Math.min(100, Number(job.progress) || 0));
      $('upload-progress').value = progress;
      $('upload-progress-label').textContent = `${Math.round(progress)}%`;
      showUploadStage(job.stage || job.status);
      uploadMessage(job.message || (job.stage === 'align' ? 'Aligning lyric words' : job.stage === 'backing' ? 'Restoring stereo backing' : job.status === 'queued' ? 'Queued. Your track will be processed next.' : 'Preparing your track…'));
      if (job.status === 'ready') {
        readyTrack=job.songId || job.song?.id;
        await refreshLibrary(readyTrack);
        if (!library.some(track=>track.id===readyTrack)) throw new Error('Your track is missing from the songbook. Check the processor and try again.');
        $('upload-progress').value = 100;
        $('upload-progress-label').textContent = '100%';
        showUploadStage('ready');
        $('upload-ready-link').hidden = false;
        uploadMessage(song.id===readyTrack ? 'Ready on the stage. Press Listen to check your mix.' : 'Ready in your songbook. Finish your current take, then switch songs.');
        selectedFile=null;
        $('song-file').value='';
        $('file-summary').textContent=defaultFileSummary;
        $('file-drop-zone').classList.remove('has-file');
        save('karaoke-coach.pending-job', null);
        break;
      }
      if (job.stage==='cancelled') {
        save('karaoke-coach.pending-job',null);
        showUploadStage('');
        $('upload-progress').hidden=true;
        $('upload-progress-label').textContent='';
        uploadMessage('Preparation cancelled. Your songbook is unchanged.');
        break;
      }
      if (job.status === 'error') {
        save('karaoke-coach.pending-job', null);
        throw Object.assign(new Error(job.error || job.message || 'Processing failed. Please try another audio file.'),{terminal:true});
      }
      failures=0;
    } catch (error) {
      failures++;
      const networkError = !error.terminal && (error.name==='TypeError' || /fetch|respond|network|reconnect/i.test(error.message));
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
  form.append('separator',$('upload-separator').value);
  form.append('alignment',$('upload-ctc').checked ? 'ctc' : 'native');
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
    processorHealth = await api('/api/health');
    const available = processorHealth.separators;
    const choice=chooseSeparator(available,load('karaoke-coach.separator',null));
    const options=Object.entries(uploadSeparators).map(([id,label])=>{
      const missing=!available?.[id]?.ready;
      const entry=new Option(label+(missing ? ' · Unavailable' : ''),id,false,id===choice);
      entry.disabled=missing;
      entry.title=available?.[id]?.error || available?.[id]?.label || '';
      return entry;
    });
    $('upload-separator').replaceChildren(...options);
    updateProcessorChoice();
  } catch (error) {
    processorReady = false;
    processorHealth = null;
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
  lights.disconnect();
  unlockTicket++;
  librarySession++;
  unlockBusy = false;
  vault?.lock();
  for (const request of referenceRequests.values()) request.abort();
  referenceRequests.clear();
  contourLoads.clear();
  monitorEnabled = false;
  microphoneNotice = '';
  engine.releaseMicrophone();
  engine.releaseSong();
  clearDelayTest();
  library = [];
  importBatches = [];
  records = {};
  practiceEdits.clear();
  $('songbook-password').value = '';
  for (const id of ['result-dialog','settings-dialog','play-mic-dialog']) if ($(id).open) $(id).close();
  $('result-song').textContent = '';
  $('practice-result').hidden=true;
  $('practice-result').onclick=null;
  for (const id of ['practice-result-title','practice-result-lyric','practice-result-hint']) $(id).textContent='';
  $('result-note').textContent = '';
  $('result-score').textContent = '0';
  $('score-breakdown').textContent='OUT OF 10,000';
  $('star-result').textContent='';
  $('result-accuracy').textContent = '0%';
  $('result-streak').textContent = '—';
  $('result-notes').textContent = '0 s';
  selectSong(NO_SONG.id);
  practiceEdits.clear();
  $('lyrics-delay').textContent='0 ms';
  $('seek').max='0';
  $('seek').value='0';
  $('seek').removeAttribute('aria-valuetext');
  $('current-time').textContent='0:00';
  $('progress-fill').style.width='0%';
  $('section-span').removeAttribute('style');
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
  // A direct soundcheck link opens controls only. Mic and tones require separate gestures.
  function openSoundcheck() {
    if(location.hash==='#soundcheck' && !document.querySelector('dialog[open]')) {
      showDialog('settings-dialog');
      history.replaceState(null,'',location.pathname+location.search);
    }
  }
  window.addEventListener('hashchange',openSoundcheck);
  openSoundcheck();
  try { await refreshLibrary(); }
  catch (error) { uploadMessage(error.message, true); }
  await refreshImports();
  await checkProcessor();
  const pending = load('karaoke-coach.pending-job', null);
  if (pending) await watchJob(pending);
})();
