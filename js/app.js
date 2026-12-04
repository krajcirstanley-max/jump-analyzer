import * as mb from '../vendor/mediabunny.min.mjs';
import { oneRowPerClip } from './dedupe.js';
import { withPath } from './viewcopy.js';
import { inspectClip, VERDICT } from './footage.js';
import { FrameSource } from './frames.js';
import { Player } from './player.js';
import { skeletonOverlay } from './pose/overlay.js';
import { analyzeJump, cleanEdges } from './analysis/jump.js';
import { expectedDistance } from './analysis/runup.js';
import { coaching, coachFits, unifiedScore, approachSpeed, historyPoint } from './analysis/coach.js';
import { jointLabels, idealOverlay, flightOverlay } from './analysis/labels.js';
import { centreOfMass } from './analysis/kinematics.js';
import { idealsFor } from './analysis/ideal.js';
import { renderResult, showCoach, runupHtml, firstCellHtml, stopEdit, cmText } from './analysis/view.js';
import { initRsi } from './rsi-view.js';
import { initRozbeh, splitsOf } from './rozbeh-view.js';
import { initFreelap } from './freelap-view.js';
import { initSprint, sprintHistory } from './sprint-view.js';
import { pairRun, modeOfRun, isFlyRun, runMetres } from './analysis/sprint.js';
import { flyWhatIf } from './analysis/sprint-advice.js';
import { cleanLegs } from './freelap/frame.js';
import { CHIPS } from './freelap/listen.js';
import { runOwner as chipOwner, pickAthlete, probableOwner, hintText } from './who-check.js';
import { initCompare } from './compare-view.js';
let compareView = null;   // two jumps side by side (compare-view.js), set up below
import { jumpSummary, listHtml, todayHtml, trendsHtml, whoBarHtml } from './train-view.js';
import { analysisSteps } from './progress-steps.js';
import { watchFolds } from './folds.js';
import { initRecap, recapButtons } from './recap-view.js';
import { sessionContext, fitContext } from './session-ctx.js';
import { CLOUD_URL } from './config.js';
import { md } from './md.js';
import { whenIdle } from './idle.js';
import { cloudReady, getCloudToken, setCloudToken, analyzeInCloud, enableNotifications, pendingCloudJob, resumeCloudJob, warmCloud, askAboutJump, askStart, askResult, SERVER_REV } from './cloud.js';
import { whatIf, idealTakeoff } from './analysis/whatif.js';
import { jumpTimeline, hudOverlay } from './hud.js';
import { burnAndSave } from './burn.js';
import { initScrub } from './scrub.js';
// a finger over any chart shows its numbers (scrub.js, 2026-12-04)
initScrub();
import * as hist from './history.js';
import { sessions, sessionPlace, skoky } from './sessions.js';

const APP_VERSION = '0.55.2';
let inBatch = false;   // a later clip of several picked at once: its screen does not open
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x, d = 1) => (x == null || Number.isNaN(x) ? '–' : Number(x).toFixed(d));

$('ver').textContent = `Verzia ${APP_VERSION}`;

// No offline cache on localhost, so edits show up on reload while developing.
const isDev = ['localhost', '127.0.0.1'].includes(location.hostname);
if (isDev) navigator.serviceWorker?.getRegistrations().then(rs => rs.forEach(r => r.unregister()));
else if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW registration failed', err));
}

// ---------- athletes and their PB / goal ----------
const ATHLETES = {
  stanley: { name: 'Stanley', sex: 'male', goal: 8, height: 186, takeoffFoot: 'r', sideLam: 0.45 },   // both always take off from the right (Stanley, 30 Nov)
  // sideLam: how far to the side of the hips' midline the foot lands, as a share of half the hips'
  // width in the pose (sprint.js withMid). Each clip reads its own; this is the runner's usual value
  // (the middle of 32 clips, 3 Dec 2026) for a clip with too little to go on
  miska: { name: 'Miška', sex: 'female', goal: null, height: 171, takeoffFoot: 'r', sideLam: 0.2 },
};
// the lists' athlete filter and the rows picked at once (both below, at refreshFeeds)
const WHO_F = 'jump.whoFilter';
let whoF = (() => { try { return localStorage.getItem(WHO_F) || ''; } catch { return ''; } })();
// newest or best first in the lists, remembered (2026-12-01)
const SORT_F = 'jump.sortFilter';
let sortF = (() => { try { return localStorage.getItem(SORT_F) === 'best' ? 'best' : 'time'; } catch { return 'time'; } })();
if (!ATHLETES[whoF]) whoF = '';
const sel = { on: false, scope: 'feed', ids: new Set() };
const profileKey = a => `jump.profile.${a}`;
const profiles = {};
for (const a of Object.keys(ATHLETES)) {
  profiles[a] = { pb: null, goal: ATHLETES[a].goal };
  try { Object.assign(profiles[a], JSON.parse(localStorage.getItem(profileKey(a)) || '{}')); } catch { /* storage blocked */ }
}
// Each athlete's earlier jumps as { id, T, V } for the jump score's expectation (coach.js unifiedScore).
const outcomeHist = Object.fromEntries(Object.keys(ATHLETES).map(a => [a, []]));
async function refreshOutcomeHist(a) {
  try { outcomeHist[a] = (await hist.listAttempts(a)).map(historyPoint).filter(h => h.T != null); } catch { /* storage blocked */ }
}
function scoreJump(j, a, id) {
  return unifiedScore(j, { sex: ATHLETES[a].sex, V: approachSpeed(j), history: outcomeHist[a].filter(h => h.id !== id) });
}
function saveProfile(a) {
  try { localStorage.setItem(profileKey(a), JSON.stringify(profiles[a])); } catch { /* storage blocked: kept for this session */ }
}

// No athlete switch (Stanley, 2026-11-12): the server tells who is in each clip. `athlete` is only
// the guess until it answers, or when it can't tell: whoever was in the last clip.
let athlete = 'stanley';
try { const a = localStorage.getItem('athlete'); if (a in ATHLETES) athlete = a; } catch { /* storage blocked */ }
function rememberAthlete(a) {
  athlete = a;
  try { localStorage.setItem('athlete', a); } catch { /* storage blocked */ }
}
const otherAthlete = a => Object.keys(ATHLETES).find(x => x !== a);
// the Progres group shown, remembered (2026-12-01 design)
let trendGroup = (() => { try { return localStorage.getItem('jump.trendGroup') || 'speed'; } catch { return 'speed'; } })();

// Everyone who may be in a clip, with the numbers-only history the coach gets.
async function roster() {
  return Promise.all(Object.entries(ATHLETES).map(async ([id, a]) => ({
    id, sex: a.sex, name: a.name, height: a.height, pb: profiles[id].pb ?? null, history: hist.coachHistory(await hist.listAttempts(id)),
  })));
}

// The jumps' own player for a stored clip (RSI, sprint): it decodes the clip itself, so it plays
// where a plain <video> would not (a struck-out play button on the phone, 2026-11-15).
async function clipPlayer(root, blob) {
  const r = await inspectClip(blob, mb, { name: 'clip.mov' });
  const p = new Player(root, new FrameSource(mb, r.track, r.packetTimestamps, r.keyTimestamps));
  await p.show(0);
  p.attachVideo(blob); // smooth playback; the canvas keeps steps and pause
  return { player: p, input: r.input };
}

// RSI tab: its own screen and storage.
const rsiView = initRsi({
  root: document.getElementById('rsi'), athletes: ATHLETES, bare: true,
  getAthlete: () => ({ id: athlete, ...ATHLETES[athlete] }), roster, rememberAthlete,
  onProgress: t => trainProgress(t),
  onRedo: ({ left, total }) => redoLine(left ? `Prepočítavam staršie RSI videá novým meraním · ostáva ${left} z ${total}` : ''),
  onDone: ({ rec, who }, o) => { refreshFeeds(); if (!o?.quiet && !inBatch) openDetail('rsi', rec.id, who); },
  onDeleted: () => { refreshFeeds(); renderLists(); showTab(backTo); },
  saveClip: (id, f, o) => { navigator.storage?.persist?.().catch(() => {}); return hist.storeClip(id, f, o); }, loadClip: hist.loadClip, dropClip: hist.deleteMedia,
  makePlayer: clipPlayer,
  onAsk: id => openFocusChat('rsi', id),
});

// Freelap tab: Start listens for the chips, Stop takes nothing in.
const freelapView = initFreelap({
  root: document.getElementById('freelap'), athletes: ATHLETES, detailRoot: document.getElementById('fl-run'),
  onOpen: key => openRun(key),
  onChange: () => { sprintView.shown(); refreshFeeds(); drawFreelapMini(); },
});
// Sprint tab: film in the app; Freelap runs heard while filming go onto the video.
const sprintView = initSprint({
  root: document.getElementById('sprint'), athletes: ATHLETES, freelap: freelapView, bare: true,
  getAthlete: () => ({ id: athlete, ...ATHLETES[athlete] }), roster,
  onProgress: t => trainProgress(t),
  onDone: (rec, o) => { refreshFeeds(); if (!o?.quiet && !inBatch) openDetail('sprint', rec.id); },
  onDeleted: () => { refreshFeeds(); renderLists(); showTab(backTo); },
  saveClip: (id, f, o) => { navigator.storage?.persist?.().catch(() => {}); return hist.storeClip(id, f, o); }, loadClip: hist.loadClip, dropClip: hist.deleteMedia,
  makePlayer: clipPlayer,
  onAsk: id => openFocusChat('sprint', id),
});
const sprintOfRun = key => sprintView.records().find(r => r.runKey === key)?.id ?? null;
// A run's type follows what its analysis was set to (the lists show that): typed runs of 29 Nov had
// "akcel" on the analysis and no type on the run, so the Freelap list and Progres guessed fly (2026-12-01).
for (const r of sprintView.records()) {
  if (!r.mode || !r.runKey) continue;
  const run = freelapView.runs().find(x => x.key === r.runKey);
  if (run && run.type !== r.mode) freelapView.setRun(r.runKey, { type: r.mode });
}
// Rozbeh tab (2026-11-19): a full run-up with its take-off, never a landing. Own screen and storage.
let rbFeedTimer = null;
const rozbehView = initRozbeh({
  root: document.getElementById('rozbeh'), athletes: ATHLETES, freelap: freelapView,
  getAthlete: () => ({ id: athlete, ...ATHLETES[athlete] }), roster,
  inspect: async file => {
    const r = await inspectClip(file, mb);
    r.input.dispose?.();
    const ts = r.packetTimestamps ?? [];
    return { fps: r.timing.fpsFromGap, recordedAt: Date.parse(r.tags.creationTime) || null, duration: ts.length ? ts.at(-1) - ts[0] : null };
  },
  onProgress: t => trainProgress(t),
  onChange: () => { clearTimeout(rbFeedTimer); rbFeedTimer = setTimeout(() => { refreshFeeds(); rozbehView.refresh(); }, 250); },
  onDeleted: () => { refreshFeeds(); renderLists(); showTab(backTo); },
  saveClip: (id, f, o) => { navigator.storage?.persist?.().catch(() => {}); return hist.storeClip(id, f, o); },
  loadClip: hist.loadClip, loadOriginal: hist.loadOriginal, dropClip: hist.deleteMedia, storePose: hist.storePose, loadPose: id => hist.loadMedia(id).then(m => m.pose),
  makePlayer: clipPlayer,
  onAsk: id => openFocusChat('rozbeh', id),
  // the run-up's step lengths on the same Freelap stretches as a jump's (runLegs, runSplit below)
  legsOf: run => ({ legs: runLegs(run), split: runSplit(run) }),
  // "Toto je skok" on a run-up's screen: the same clip analysed as a jump (retypeToJump)
  onRetype: rec => retypeToJump(rec),
});
// Two jumps side by side: each its own player with its skeleton and angles, lined up on the jump.
// the day's video reads the same speed target as the jump's card: each athlete with his top-speed ten
initRecap({ hist, athletes: Object.fromEntries(Object.keys(ATHLETES).map(a => [a, { ...ATHLETES[a], get topTen() { return topTenOf(a); } }])), profiles,
  legsOf: r => pairedLegs({ runKey: r.runKey ?? null }, r.split ?? null) });
compareView = initCompare({
  root: document.getElementById('compare'), athletes: ATHLETES,
  listAll: async () => (await Promise.all(Object.keys(ATHLETES).map(a => hist.listAttempts(a)))).flat(),
  loadOne: async id => { const rec = await hist.getAttempt(id); if (!rec) return null; const m = await hist.loadMedia(id); return { rec, clip: m.clip, pose: m.pose }; },
  makePane: async (el, x) => {
    const r = await inspectClip(x.clip, mb, { name: x.rec.file });
    const p = new Player(el, new FrameSource(mb, r.track, r.packetTimestamps, r.keyTimestamps));
    const k = p.src.width / x.pose.W;
    p.overlays.push(skeletonOverlay(x.pose, k));
    if (!x.rec.jump.error) p.overlays.push(jointLabels(x.rec.jump, x.pose, k));
    await p.show(0);
    return { player: p, input: r.input };
  },
});
// The test phone (www/fake.html on a *.localhost dev origin) drives these directly.
if (/\.localhost$/.test(location.hostname) && globalThis.__fake) globalThis.__app = { freelapView, sprintView, compareView, openDetail, showTab };
$('res-compare').addEventListener('click', async () => {
  if (!resultId) return;
  await saved;   // a jump just analysed is written to the history first
  player?.pause();
  openDetail('compare');
  compareView.pick(resultId);
});
freelapView.setLinker(sprintOfRun);
watchFolds($('sprint'), $('rozbeh'));
// the recorder's lens angle (2026-11-30): a step's metres come from the runner's bearing, which needs it
try {
  const C = globalThis.Capacitor;
  if (C?.isNativePlatform?.()) C.nativePromise('SprintCamera', 'cameraInfo', { fps: 120 }).then(i => { try { localStorage.setItem('jump.cameraInfo', JSON.stringify({ ...i, at: Date.now() })); } catch {} }).catch(() => {});
} catch {}   // a run's sections open and close on their title

// Blank clears the field; anything outside a plausible jump is ignored.
function parseMetres(s) {
  const x = parseFloat(String(s).trim().replace(',', '.'));
  return x >= 1 && x <= 12 ? x : null;
}
const metresField = x => (x == null ? '' : x.toFixed(2).replace('.', ','));

// PB and goal are edited on Progres, one pair per athlete.
document.addEventListener('change', e => {
  const f = e.target.closest('[data-pb]');
  if (!f) return;
  const a = f.dataset.pb, key = f.dataset.key;
  if (!(a in ATHLETES) || !['pb', 'goal'].includes(key)) return;
  profiles[a][key] = parseMetres(f.value);
  f.value = metresField(profiles[a][key]);
  saveProfile(a);
  renderLists();
});

// ---------- tabs ----------
// Three tabs (Tréning, História, Progres) and three detail screens reached from them: a jump
// result, a sprint or RSI analysis, the settings. A detail screen has a back button.
let tab = 'train', backTo = 'train';
const tabScroll = {};
const TABS = ['train', 'history', 'chats', 'progress'], DETAILS = ['result', 'detail', 'settings', 'chat'];
function showTab(name) {
  if (name === tab) return;
  tabScroll[tab] = scrollY;
  if (TABS.includes(tab)) backTo = tab;
  tab = name;
  for (const t of [...TABS, ...DETAILS]) $(`view-${t}`).classList.toggle('hidden', t !== name);
  $('back').classList.toggle('hidden', !DETAILS.includes(name));
  // the athlete switch only picks whose Progres is shown; runs and jumps each have their own (2026-11-29:
  // "toto tlačidlo je obsolete" on a sprint's screen)
  // Progres has its own athlete switch in the page since the 2026-12-01 design
  $('who').classList.add('hidden');
  $('gear').classList.toggle('hidden', DETAILS.includes(name));
  if (name === 'train' || name === 'history') refreshFeeds();
  if (name === 'progress') renderLists();
  if (name === 'chats') drawThreads();
  if (name === 'history' && histFilter === 'freelap') freelapView.shown();
  document.querySelectorAll('.tab').forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  syncWhoPill();
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === name || (DETAILS.includes(name) && b.dataset.tab === backTo)));
  if (name !== 'result') player?.pause();
  if (name !== 'detail') compareView?.close();
  scrollTo(0, tabScroll[name] ?? 0);
}
function openResultTab() {
  tabScroll.result = 0;
  showTab('result');
  scrollTo(0, 0);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (b) showTab(b.dataset.tab);
});

// ---------- Výsledok states ----------
// The slots of the result screen (index.html #res-after, filled by analysis/view.js): the head, the jump's
// picture, the phase tiles, the blue card (take), the strong point, the numbers to confirm, the player,
// the moments (chips), the picked phase (detail), the last contacts (steps) and the fold rows' bodies.
const els = {
  after: $('res-after'), kick: $('res-kick'), score: $('res-score'), pic: $('res-pic'), tiles: $('res-tiles'), take: $('res-take'), strong: $('res-strong'),
  confirm: $('res-confirm'), playerCard: $('player-card'), noclip: $('res-noclip'), chips: $('res-chips'), detail: $('res-detail'), steps: $('res-steps'), runsteps: $('res-runsteps'),
  speed: $('res-speed'), rhythm: $('res-rhythm'), timeline: $('res-timeline'), profile: $('res-profile'), whatif: $('res-whatif'), coach: $('res-coach'), all: $('res-all'), foot: $('res-foot'),
};

// The video plays while it uploads and the server works (Stanley 2026-11-16: "počas nahrávania to
// ani neviem vidieť v appke"): the player card sits above the progress card until the numbers land,
// then goes back to its place in the result.
const playerHome = { parent: els.playerCard.parentNode, next: els.playerCard.nextSibling };
function playerToProgress() {
  if (!player || els.playerCard.nextSibling === $('res-progress')) return;
  $('res-progress').before(els.playerCard);
  els.playerCard.classList.remove('hidden');
}
function playerBackHome() {
  if (els.playerCard.parentNode !== playerHome.parent) playerHome.parent.insertBefore(els.playerCard, playerHome.next);
}

let current = null;          // inspectClip result of the clip on screen
let currentFile = null;
let currentClip = null;      // { file: { name, size }, recordedAt }
let resultAthlete = null;
// Why there is no video (a saved attempt whose clip is gone), kept while that attempt is on screen: the
// result is drawn again after every re-read of its numbers, and the note went missing on the second draw.
let replayNote = null;
let resultId = null;         // saved attempt on screen
let saved = Promise.resolve();
let player = null;
let pose = null;
let jump = null;
let cloudCoach = null;
let awaitingCoach = false;   // cloud: numbers are up, the coach is still being written
let runId = 0;
let abort = null;
let poseWorker = null;

// Whose attempt it is: in the header while the clip is still being read, then the grey line under the
// result's kicker (the new screen's meta, 2026-12-03). Both are the same button.
function drawWhoLine(html) {
  $('res-who').innerHTML = html;
  $('res-meta').innerHTML = html;
  syncWhoPill();
}
function syncWhoPill() {
  $('res-who').classList.toggle('hidden', tab !== 'result' || !resultAthlete || !$('res-after').classList.contains('hidden'));
}
function setWho(a) {
  resultAthlete = a;
  drawWhoLine(a ? whoHtml(a) : '');
}

// "Stanley · 3. skok z 5": where the attempt on screen sits in its training day. The name is a
// button: one tap gives the attempt to the other athlete when the server got it wrong.
const whoHtml = (a, tail = '') => `${esc(ATHLETES[a].name)}${tail}<span class="who-swap" aria-hidden="true">⇄</span>`;
async function showPlace(id, a) {
  const p = sessionPlace(await hist.listAttempts(a), id);
  if (id !== resultId || a !== resultAthlete) return;
  drawWhoLine(whoHtml(a, p ? ` · ${p.n}. skok z ${p.total}` : ''));
}

// The server found someone else than the guess: the attempt is theirs. The clip stored under the
// guess goes once the attempt is saved under the right name.
let staleClip = null;
// Without a reading from the server (it was unsure, or the analysis ran on the phone) the chip that
// timed the run while the app filmed it says who ran; only then the guess (who-check.js).
const athleteIds = Object.keys(ATHLETES);
function adoptWho(result) {
  const run = filmedRuns.get(currentClip?.file?.name) ?? null;
  const id = pickAthlete({ serverWho: result?.who?.id ?? null, runWho: chipOwner(run, CHIPS, athleteIds), guess: null, ids: athleteIds });
  if (!(id in ATHLETES)) return;
  rememberAthlete(id);
  if (id === resultAthlete) return;
  // the clip stays stored under the guess's id (clipId): a resume after the app was closed reads it there
  if (held) { staleClip = held.clipId ?? held.id; hold({ ...held, id: hist.attemptId(id, held.file), athlete: id, clipId: held.clipId ?? held.id }); }
  setWho(id);
}

$('res-who').addEventListener('click', () => swapAthlete());
$('res-meta').addEventListener('click', () => swapAthlete());

// One line under the name when the attempt's own evidence names the other athlete (who-check.js):
// the server's reading stored with its pose, or the chip of the Freelap run timed at its take-off.
// Nothing moves by itself: the button runs the same swap as a tap on the name, and a tap on the name
// swaps it back. An attempt the athlete has moved by hand (whoBy) is left alone.
function whoCheckBox() {
  let el = $('res-whocheck');
  if (!el) {
    el = document.createElement('div');
    el.id = 'res-whocheck';
    $('res-meta').after(el);
    el.addEventListener('click', e => { if (e.target.closest('button')) swapAthlete(); });
  }
  return el;
}
async function drawWhoCheck() {
  const el = whoCheckBox(), id = resultId, a = resultAthlete;
  el.innerHTML = '';
  if (!id || !a || !jump || jump.error) return;
  const rec = await hist.getAttempt(id);
  if (id !== resultId || a !== resultAthlete || !rec || rec.whoBy === 'hand') return;
  const clip = currentClip ?? { file: { name: rec.file, size: rec.size }, recordedAt: rec.recordedAt };
  const key = jump.runKey ?? rec.runKey ?? null;
  let run = key ? freelapView.runs().find(r => r.key === key) ?? null : null;
  // not paired (a run of the other chip never pairs with this athlete): the one run timed at its take-off
  if (!run) run = jumpRun(clip, null, takeoffTime(jump, pose, player?.ts ?? pose?.ts ?? null), id);
  const hint = hintText(probableOwner({ athlete: a, serverWho: pose?.who?.id ?? null, runWho: chipOwner(run, CHIPS, athleteIds), ids: athleteIds }), ATHLETES);
  if (!hint) return;
  el.innerHTML = `<div class="stale"><span>${esc(hint.line)}</span><button type="button">${esc(hint.button)}</button></div>`;
}
async function swapAthlete() {
  if (!resultId || !pose || !jump || jump.error || isBusy) return;
  const oldId = resultId, to = otherAthlete(resultAthlete);
  await saved;
  const old = await hist.getAttempt(oldId);
  if (!old) return;
  rememberAthlete(to);
  setWho(to);
  if (!currentFile) {            // opened from Progres: the clip is the stored one
    currentFile = await hist.loadOriginal(oldId);   // not the watching copy: it would replace the original
    currentClip = { file: { name: old.file, size: old.size }, recordedAt: old.recordedAt };
  }
  // The numbers again with the other athlete's sex; the coaching from the server named the wrong
  // person, so the template stands in.
  cloudCoach = null; awaitingCoach = false;
  await refreshRunOwner();
  swapping = oldId;
  try {
    if (!showJump()) return;
    await saved;
  } finally { swapping = null; }
  const newId = resultId;
  const corrected = old.measured != null || old.split != null || !!cleanEdges(old.edges);
  if (old.feel != null || old.runup != null || corrected || old.tapeFrom != null || old.edges) await hist.patchAttempt(newId, { feel: old.feel ?? null, runup: old.runup ?? null, measured: old.measured ?? null, split: old.split ?? null, tapeFrom: old.tapeFrom ?? null, edges: cleanEdges(old.edges) });
  if (newId !== oldId) await hist.patchAttempt(newId, { whoBy: 'hand' });   // the athlete decided: no "is it hers?" line on it any more
  if (newId === oldId) { if (corrected) { Object.assign(jump, { measured: old.measured ?? null, split: old.split ?? null, tapeFrom: old.tapeFrom ?? null, edges: cleanEdges(old.edges) }); rejudge(newId, old.runup ?? null, true); } return; }
  // The player still reads the old clip: let go of it, drop the old attempt, open the new one.
  runId++;
  clearResult();
  await hist.deleteAttempt(oldId);
  await openAttempt(newId);
  // the tape and the Freelap time correct the video: run the numbers again with them
  if (corrected && resultId === newId) rejudge(newId, old.runup ?? null, true);
}

let isBusy = false;
function setBusy(on) {
  isBusy = on;
  document.querySelector('.tab[data-tab=train]').classList.toggle('busy', on);
}

// One state at a time: idle, progress, message, or the result itself.
function clearResult() {
  replayNote = null;
  stopEdit();
  abort?.abort(); abort = null;
  dropHeld();
  poseWorker?.terminate(); poseWorker = null;
  setBusy(false);
  player?.dispose(); player = null;
  $('player').innerHTML = '';
  current?.input?.dispose?.(); current = null;
  pose = null; jump = null; cloudCoach = null; awaitingCoach = false; resultId = null;
  for (const id of ['res-progress', 'res-msg', 'res-after']) $(id).classList.add('hidden');
  whoCheckBox().innerHTML = '';
  syncWhoPill();
  playerBackHome();
  $('res-empty').classList.remove('hidden');
}

// The local worker reports English stage names.
const STAGES = {
  'Loading models': 'Pripravujem analýzu',
  'Finding the jumper': 'Hľadám skokana',
  'Following the jumper': 'Sledujem skokana',
  'Tracking pose': 'Sledujem pohyb',
  'Precise pose': 'Spresňujem pohyb',
  'Cleaning the track': 'Čistím údaje',
};

function showProgress(stage, pct = null) {
  $('res-empty').classList.add('hidden');
  $('res-progress').classList.remove('hidden');
  $('pose-steps').innerHTML = analysisSteps({ stage, pct, find: 'Hľadám postavu a fázy skoku', result: 'Fázy, uhly, rýchlosť, rada', note: 'Výsledok sa ukáže sám, keď rozbor dobehne.' })
    .replace('</h2>', `</h2>${pendingRunHtml()}`);
  playerToProgress();
}
// The Freelap time of the jump on its way, on the screen at once (2026-12-04, Stanley: "na čas musíš
// čakať ako dement"): the run the camera heard while filming, else the one run of this athlete that
// came in during the clip. The jump's own pairing (jumpRun, by the take-off) still decides afterwards.
function pendingRun() {
  if (!current || !currentClip) return null;   // the clip on screen is read (not the one before)
  const filmed = filmedRuns.get(currentClip.file?.name);
  if (filmed) return filmed;
  const t = typeof currentClip.recordedAt === 'string' ? Date.parse(currentClip.recordedAt) : currentClip.recordedAt, dur = currentClip.duration;
  if (!t || !(dur > 0)) return null;
  const near = freelapView.runs().filter(r => r.type !== 'accel' && r.type !== 'fly' && r.legs?.length && (!resultAthlete || !r.who || r.who === resultAthlete)
    && r.at >= t && r.at <= t + (dur + 20) * 1000 && !runOwner.has(r.key));
  return near.length === 1 ? near[0] : null;
}
function pendingRunHtml() {
  const s = splitsOf(pendingRun()?.legs), c = x => x.toFixed(2).replace('.', ',');
  if (!(s?.s1_11 > 0)) return '';
  return `<div class="pd-step done"><span class="pd-dot">✓</span>Freelap 11–1 m: ${c(s.s1_11)} s${s.s21_11 > 0 ? `<small>21–11 m: ${c(s.s21_11)} s</small>` : ''}</div>`;
}
function progressFrom({ stage, done, total }) {
  const pct = total ? Math.min(100, Math.round((100 * done) / total)) : 0;
  showProgress(STAGES[stage] ?? stage ?? 'Analyzujem', pct);   // the cloud client's stages are already Slovak
}

function showMsg(kind, title, text, actions = '') {
  $('res-progress').classList.add('hidden');
  $('res-empty').classList.add('hidden');
  setBusy(false);
  const m = $('res-msg');
  m.classList.remove('hidden');
  // a run-up filmed as a jump often ends here (no landing to find): it can still become a run-up
  if (kind === 'bad' && current && currentFile) actions += RETYPE_BTN;
  m.innerHTML = `<div class="banner ${kind}"><strong>${esc(title)}</strong>${esc(text)}</div>${actions ? `<div class="row msg-actions">${actions}</div>` : ''}`;
}

const ROUTE = globalThis.Capacitor?.isNativePlatform?.() ? 'Vyber ho cez Nahrať v appke: z galérie sa vezme tak, ako bolo natočené.' : 'Vo Photos daj Share → Export Unmodified Original, ulož do Files a tu vyber Choose File.';
const NOT_FOUND = ['Skok sa nepodarilo nájsť', 'Skontroluj, či je v zábere odraz a aspoň posledné kroky, a skús to znova.'];

$('res-cancel').addEventListener('click', () => {
  runId++;
  clearResult();
  setWho(null);
  showTab('train');
});
$('res-notify').addEventListener('click', async () => {
  $('res-notify').hidden = true;
  await enableNotifications().catch(() => false);
});
$('res-msg').addEventListener('click', e => {
  const b = e.target.closest('[data-retry]');
  if (!b || !currentFile) return;
  $('res-msg').classList.add('hidden');
  runAnalysis(currentFile, runId, b.dataset.retry === 'local');
});

// ---------- a clip of the wrong kind ----------
// Stanley 2026-12-04: a run-up filmed as a jump by mistake "označiť a vybrať a zmeniť ho sa absolútne
// nedá". The jump's screen (on its way, failed or done) has "Toto je rozbeh": the same clip goes to the
// run-up analysis under the same athlete and the jump goes away. The run-up's screen has "Toto je skok"
// (rozbeh-view onRetype) for the other way. Either is the athlete's own tap, so the clip goes to the
// server for it like an upload.
const RETYPE_BTN = '<button class="btn" data-retype="rozbeh">Toto je rozbeh, nie skok</button>';
$('res-del').insertAdjacentHTML('beforebegin', RETYPE_BTN);
$('res-cancel').insertAdjacentHTML('beforebegin', RETYPE_BTN);
document.addEventListener('click', e => {
  const b = e.target.closest('[data-retype="rozbeh"]');
  if (b && !b.disabled) { b.disabled = true; retypeToRozbeh().catch(err => alert(`Rozbeh sa nepodarilo spraviť: ${err?.message ?? err}`)).finally(() => { b.disabled = false; }); }
});
// the stored clip read into memory: deleting its record removes the stored file under the Blob
const inMemory = async (blob, name, t) => new File([await blob.arrayBuffer()], name, { type: blob.type || 'video/quicktime', lastModified: t || Date.now() });
async function retypeToRozbeh() {
  const a = resultAthlete ?? athlete, oldId = resultId;
  let file = null;
  if (oldId) {
    await saved;
    const rec = await hist.getAttempt(oldId), blob = await hist.loadOriginal(oldId);
    if (!blob) return alert('Video tohto skoku už v telefóne nie je, rozbeh sa z neho spraviť nedá.');
    const nm = (typeof rec?.file === 'string' ? rec.file : rec?.file?.name) ?? 'skok.mov', t = typeof rec?.recordedAt === 'string' ? Date.parse(rec.recordedAt) : rec?.recordedAt;
    file = await inMemory(blob, nm.replace(/^skok-/, 'rozbeh-'), t);
  } else if (currentFile) {
    file = new File([currentFile], currentFile.name.replace(/^skok-/, 'rozbeh-'), { type: currentFile.type || 'video/quicktime', lastModified: currentFile.lastModified });
  }
  if (!file) return;
  runId++;
  clearResult();   // stops following the jump's server job and drops its unsaved clip
  setWho(null);
  if (oldId) { await hist.deleteAttempt(oldId); refreshRunOwner(); }
  // the run-up takes the athlete of the header (getAthlete): the jump's athlete until its record exists
  const keep = athlete;
  let back = false;
  const restore = () => { if (!back) { back = true; athlete = keep; } };
  athlete = a;
  trainProgress('Otváram rozbeh…');
  try {
    await rozbehView.upload(file, { onRecord: id => { restore(); trainProgress(''); openDetail('rozbeh', id); } });
  } finally { restore(); }
  refreshFeeds(); renderLists();
}
async function retypeToJump(rec) {
  if (!rec?.id) return;
  const blob = (await hist.loadOriginal(rec.id)) ?? (await hist.loadClip(rec.id));
  if (!blob) return alert('Video tohto rozbehu už v telefóne nie je, skok sa z neho spraviť nedá.');
  const name = String(rec.file ?? `skok-${rec.recordedAt ?? Date.now()}.mov`).replace(/^(rozbeh|sprint)-/, 'skok-');
  const file = await inMemory(blob, name, rec.recordedAt);
  // its Freelap run, when the run-up had one, pairs with the jump as a filmed one does
  const run = rec.runKey ? freelapView.runs().find(r => r.key === rec.runKey) : null;
  if (run) filmedRuns.set(name, run);
  rozbehView.remove(rec.id);
  analyzeFile(file, rec.who ?? athlete);
}

// ---------- analysis ----------
async function analyzeFile(file, who = athlete) {
  detachRunning();   // a jump still on its way keeps going in the background
  const run = ++runId;
  screenJob = null;
  clearResult();
  setWho(who);
  openResultTab();
  showProgress('Kontrolujem video');

  const t0 = performance.now();
  let r;
  try {
    r = await inspectClip(file, mb);
  } catch (e) {
    if (run !== runId) return { superseded: true };
    console.warn('Clip unreadable', e);
    showMsg('bad', 'Toto video sa nedá prečítať', ROUTE);
    return { error: e.message };
  }
  r.readMs = performance.now() - t0;
  r.canDecode = await r.track.canDecode().catch(() => false);
  if (run !== runId) { r.input.dispose?.(); return { superseded: true }; }
  current = r;
  currentFile = file;
  currentClip = { file: { name: file.name, size: file.size }, recordedAt: r.tags.creationTime || null, duration: r.timing?.duration ?? null };

  // Silent when the clip is fine; speaks only when it can't give true timings.
  if (r.verdict === VERDICT.RENDERED) {
    // a normal-speed video lands here too, not only a baked copy (2026-11-19: a 30 fps long jump was called a copy)
    const f = fmt(r.timing.fpsFromGap, 0);
    showMsg('bad', `Video má len ${f} fps`, `Na skok treba spomalené video (120 fps). Pri ${f} fps padne odraz na doske medzi snímky. Ak bolo natočené spomalene: ${ROUTE}`);
    return summaryOf(r);
  }
  if (!r.canDecode) {
    showMsg('bad', 'Toto video sa tu nedá prehrať', 'Tento prehliadač nepozná jeho formát. Otvor aplikáciu v Safari na iPhone.');
    return summaryOf(r);
  }
  await openPlayer(r, () => run === runId, file);
  if (run !== runId) return { superseded: true };
  if (player && !window.__noPose) runAnalysis(file, run, false);
  return summaryOf(r);
}

let shownClip = null;   // the clip in the player, for the copy with the overlay burned in
async function openPlayer(r, stillCurrent, blob = null) {
  shownClip = blob;
  try {
    const src = new FrameSource(mb, r.track, r.packetTimestamps, r.keyTimestamps);
    if (!stillCurrent()) { src.dispose(); return; }
    player = new Player($('player'), src);
    const t0 = performance.now();
    await player.show(0);
    r.firstFrameMs = performance.now() - t0;
    // the phone's own decoder for dragging the timeline (the canvas keeps steps, pause and the drawings)
    if (blob) { try { player.attachVideo(blob); } catch (e) { console.warn('no native video', e); } }
  } catch (e) {
    if (!stillCurrent()) return;
    console.warn('Decode failed', e);
    player?.dispose(); player = null;
    r.decodeError = e.message;
    showMsg('bad', 'Toto video sa tu nedá prehrať', 'Tento prehliadač ho nevie dekódovať. Otvor aplikáciu v Safari na iPhone.');
  }
}

async function runAnalysis(file, run, forceLocal) {
  const stillCurrent = () => run === runId;
  $('res-notify').hidden = true;
  setBusy(true);
  // The published site carries no models (414 MB), so with a server configured the only way
  // to analyse is through it: without the access code there is nothing to fall back to.
  if (!forceLocal && CLOUD_URL && !cloudReady()) {
    setBusy(false);
    return showMsg('bad', 'Chýba prístupový kľúč', 'Vlož svoj kľúč v nastaveniach na karte Domov a skús to znova.');
  }
  if (forceLocal || !cloudReady()) return analyzePose(file, stillCurrent);

  const who = ATHLETES[resultAthlete];
  showProgress('Posielam video', 0);
  staleClip = null;
  refreshRunOwner();   // the screen pairs the Freelap run as soon as the numbers come
  // The clip goes on the phone first: if the app is closed after the upload, the job can
  // be picked up again and still has its replay.
  // A newer clip can take the screen during the awaits below; this one then finishes in the
  // background with its own clip instead of being dropped (2026-11-19, ten long jumps picked at once).
  const clip0 = currentClip, a0 = resultAthlete;
  const id = hist.attemptId(a0, clip0.file);
  await hist.storeClip(id, file);
  if (!stillCurrent()) return void cloudJumpInBackground(file, clip0, a0);
  hold({ id, athlete: a0, ...clip0 });
  const athletes = await roster();
  if (!stillCurrent()) return void cloudJumpInBackground(file, clip0, a0);
  const history = athletes.find(a => a.id === a0).history;
  // the job id goes with the held clip: a resume after iOS closed the app follows this clip's own
  // job, never "the newest one" (2026-11-19: IMG_2435 came back with IMG_2434's numbers)
  const onJob = j => { if (!stillCurrent()) return; screenJob = j; if (held && held.file?.name === clip0.file.name && held.file?.size === clip0.file.size) hold({ ...held, jobId: j }); };
  const fl = filmedRuns.get(clip0?.file?.name) ?? null;   // a gallery clip pairs once its touchdown is known
  return followCloud(run, opts => analyzeInCloud(file, { sex: who.sex, name: who.name, height: who.height, history, athletes, onJob, split: runSplit(fl), who: fl?.who ?? null, ...opts }));
}

async function followCloud(run, start) {
  const stillCurrent = () => run === runId;
  abort = new AbortController();
  const signal = abort.signal;
  $('res-notify').hidden = !(window.Notification?.permission === 'default');
  let numbersUp = false, attempt = null, p = null;
  const onResult = ({ result }) => {
    if (numbersUp || !stillCurrent()) return;
    numbersUp = true;
    if (detachable?.promise === p) detachable = null;   // saved below; the coach lands on its own
    abort = null;              // from here the job outlives this screen: only the coach is left
    adoptWho(result);
    pose = result;
    awaitingCoach = true;
    attempt = finishPose();
  };
  try {
    // Once the numbers are up the result screen shows its own "coaching on the way" slot; the
    // progress card must not come back on top of it for the coaching stage.
    p = start({ signal, onResult, onProgress: q => { if (stillCurrent() && !numbersUp) progressFrom(q); } });
    detachable = { promise: p, ctx: { id: held?.id ?? null, athlete: resultAthlete, file: currentFile, clip: currentClip } };
    const out = await p;
    if (detachable?.promise === p) detachable = null;
    if (numbersUp) return void landCoach(attempt, out.coach);
    if (!stillCurrent()) return;
    adoptWho(out.result);
    pose = out.result;
    cloudCoach = out.coach ?? null;
    finishPose();
  } catch (e) {
    if (detachable?.promise === p) detachable = null;
    if (numbersUp) return void landCoach(attempt, null);
    if (!stillCurrent() || signal.aborted) return;
    console.warn('Cloud analysis failed', e);
    if (/no person found/i.test(e.message)) return showMsg('bad', ...NOT_FOUND);
    showMsg('bad', 'Server teraz neodpovedá', e.name === 'CloudError' ? e.message : 'Skús to znova, alebo to nechaj prepočítať v telefóne, trvá to niekoľko minút.',
      '<button class="btn" data-retry="cloud">Skúsiť znova</button><button class="btn" data-retry="local">Analyzovať v telefóne</button>');
  }
}

// A jump still uploading or being analysed when the next one starts keeps going and lands in the
// history on its own (Stanley 2026-11-16: "keď sa nedokončí analýza, môžem začať nové natáčať a na
// pozadí sa tamto analyzuje"). The Tréning tab says how many are still on their way.
let detachable = null;            // the cloud job on screen: { promise, ctx }
let bgWatch = null, bgWatchUrl = null, bgWatchVid = null;   // the background jump whose screen is open
const background = new Map();     // clip id -> ctx, jumps finishing in the background
function bgStatus(msg = '') {
  const n = background.size;
  trainProgress(n ? `${n === 1 ? 'Jeden skok sa' : `${n} skoky sa`} dokončuje na pozadí…${msg ? ` ${msg}` : ''}` : msg);
}
function detachRunning() {
  const d = detachable;
  if (!d || !abort || !d.ctx.id) return;
  detachable = null;
  abort = null;                   // clearResult must not cancel the upload or the job
  held = null;                    // nor drop its clip
  // it gets its row in the lists like any background jump, and the same saving: numbers, then coach
  bgSet(d.ctx.id, { athlete: d.ctx.athlete, clip: d.ctx.clip, at: Date.parse(d.ctx.clip?.recordedAt) || Date.now(), stage: 'server počíta', error: false });
  followBackground(d.ctx, () => d.promise);
}

// The coach for a saved attempt, whether or not it is still on screen. No coach from the
// server means the template for that jump.
async function landCoach(a, coach) {
  if (!a) return;
  const who = ATHLETES[a.athlete];
  const final = coach ?? coaching(a.jump.metrics, who.sex, { name: who.name });
  await a.saved;
  await hist.setCoach(a.id, final, a.job);
  if (resultId === a.id && awaitingCoach) {
    awaitingCoach = false;
    jump.coach = final;
    showCoach(els, final);
  }
  renderLists();
}

// App opened again with an attempt whose coach never landed: pick the job up if it is the
// one still outstanding, otherwise give that attempt the template.
async function resumeCoaches() {
  for (const a of Object.keys(ATHLETES)) {
    for (const r of await hist.listAttempts(a)) {
      if (!r.coachPending) continue;
      const t = { id: r.id, athlete: r.athlete, jump: r.jump, job: r.coachJob ?? null, saved: Promise.resolve() };
      const job = pendingCloudJob(r.coachJob ?? null);
      if (job && cloudReady()) {
        resumeCloudJob(job.jobId).then(o => landCoach(t, o.coach), () => landCoach(t, null));
      } else landCoach(t, null);
    }
  }
}

// A cloud job in flight: what the app needs to finish it after being closed.
const HOLD_KEY = 'jump.held';
let held = null;
let screenJob = null;   // the server job of the jump on the screen
function hold(h) {
  held = h;
  try { localStorage.setItem(HOLD_KEY, JSON.stringify(h)); } catch { /* storage blocked: no resume */ }
}
function releaseHeld() {
  held = null;
  try { localStorage.removeItem(HOLD_KEY); } catch { /* storage blocked */ }
}
function dropHeld() {
  if (held) { hist.dropIfOrphan(held.id); if (held.clipId && held.clipId !== held.id) hist.dropIfOrphan(held.clipId); }
  // The clip stored under the guess before the server named the other athlete (adoptWho): when no
  // attempt was saved (the jump could not be measured, or the screen was left) it went nowhere and
  // stayed on the phone under the wrong name (30 Nov 2026, 18:00:20 and 18:27:03).
  if (staleClip) { hist.dropIfOrphan(staleClip); staleClip = null; }
  releaseHeld();
}

// One clip, one jump (4 Dec 2026: 13:53:34 was on the phone under both athletes, Stanley's attempt and
// a clip left under Miška's id from the guess). Once an attempt is saved, the same file under the other
// athlete goes: its attempt (the analysis named this athlete, or the athlete moved it) and its media.
let swapping = null;   // the attempt a swap is moving away from: the swap deletes it itself, after the player let go
async function dropTwins(rec) {
  const file = { name: rec.file?.name ?? rec.file, size: rec.size ?? rec.file?.size };
  if (!file.name || !(file.size > 0)) return;
  for (const a of athleteIds) {
    const id = hist.attemptId(a, file);
    if (id === rec.id || id === swapping || id === held?.id || id === held?.clipId || background.has(id)) continue;
    if (await hist.getAttempt(id)) await hist.deleteAttempt(id);
    else await hist.dropIfOrphan(id);
  }
}
// At start, the clips already left that way: media under another athlete's id of a saved attempt's
// file, with no attempt of its own. Only such twins go; a clip with no attempt anywhere stays.
async function sweepTwins() {
  try {
    const keep = new Set([held?.id, held?.clipId].filter(Boolean));
    try { const h = JSON.parse(localStorage.getItem(HOLD_KEY)); if (h) { keep.add(h.id); if (h.clipId) keep.add(h.clipId); } } catch { /* storage blocked */ }
    for (const r of await hist.listAttempts()) {
      const file = { name: r.file?.name ?? r.file, size: r.size ?? r.file?.size };
      if (!file.name || !(file.size > 0)) continue;
      for (const a of athleteIds) { const id = hist.attemptId(a, file); if (id !== r.id && !keep.has(id)) await hist.dropIfOrphan(id); }
    }
  } catch (e) { console.warn('Twin sweep failed', e); }
}

// Opened again from the push (or after iOS killed the app) while a job was still running.
async function resumeHeld() {
  let h = null;
  try { h = JSON.parse(localStorage.getItem(HOLD_KEY)); } catch { /* storage blocked */ }
  if (!h) return;
  // 4 Dec 2026, Stanley's jump 14:50:27: filmed under Miška, the server named Stanley, adoptWho moved the
  // held id to his while the clip stayed stored under hers; the job finished while the app was in the
  // background, and on the next start the clip "was not there" and the jump was dropped. The clip is
  // looked for under every athlete's id of that file, and a job that finished meanwhile (gone from the
  // pending list) is fetched by its id: nothing is uploaded again, only the stored answer read.
  let clip = null, clipId = null;
  if (cloudReady()) for (const cid of new Set([h.clipId, h.id, ...athleteIds.map(a => hist.attemptId(a, h.file))].filter(Boolean))) {
    clip = await hist.loadOriginal(cid);
    if (clip) { clipId = cid; break; }
  }
  const recent = Date.now() - (Date.parse(h.recordedAt) || 0) < 3 * 86400e3;
  const job = h.jobId ? pendingCloudJob(h.jobId) ?? (recent ? { jobId: h.jobId } : null) : null;
  // closed before its upload went out: it goes now, in the background, from the stored clip
  if (clip && !h.jobId) { releaseHeld(); background.set(h.id, null); return void runQueue([{ id: h.id, file: clip, clip: { file: h.file, recordedAt: h.recordedAt }, athlete: h.athlete }]); }
  if (!clip || !job) { held = h; dropHeld(); return; }
  // The job finishes in the background and the jump lands in the list: the screen stays where he is
  // (4 Dec 2026: on every start the app opened "Preberám analýzu" and then the jump over whatever he
  // had tapped, so Späť looked dead). The clip under another athlete's id goes with the next twin sweep.
  releaseHeld();
  const ctx = { id: h.id, athlete: h.athlete, file: clip, clip: { file: h.file, recordedAt: h.recordedAt } };
  bgSet(h.id, { athlete: h.athlete, clip: ctx.clip, at: Date.parse(h.recordedAt) || Date.now(), stage: 'server počíta', error: false });
  await followBackground(ctx, opts => resumeCloudJob(job.jobId, opts));
}

// Local path: the pose pipeline in a fresh worker per clip (Safari keeps WASM memory otherwise).
function analyzePose(file, stillCurrent, opts = {}) {
  poseWorker?.terminate();
  pose = null;
  showProgress('Pripravujem analýzu', 0);
  return new Promise(resolve => {
    const w = poseWorker = new Worker(new URL('./pose/worker.js', import.meta.url), { type: 'module' });
    w.onmessage = e => {
      if (!stillCurrent() || w !== poseWorker) { w.terminate(); return resolve({ superseded: true }); }
      const { progress, result, error } = e.data;
      if (progress) return progressFrom(progress);
      w.terminate();
      poseWorker = null;
      if (error) {
        console.warn('Pose failed', error);
        showMsg('bad', 'Analýza zlyhala', 'Video sa nepodarilo spracovať. Skús to znova.', '<button class="btn" data-retry="local">Skúsiť znova</button>');
        return resolve({ error });
      }
      pose = result;
      adoptWho(result);   // no server reading here: the chip heard while filming, if any
      finishPose();
      resolve(result);
    };
    w.onerror = e => {
      if (!stillCurrent()) return resolve({ superseded: true });
      console.warn('Worker failed', e.message);
      showMsg('bad', 'Analýza zlyhala', 'Video sa nepodarilo spracovať. Skús to znova.', '<button class="btn" data-retry="local">Skúsiť znova</button>');
      resolve({ error: e.message });
    };
    w.postMessage({ file, opts });
  });
}

function finishPose() {
  setBusy(false);
  $('res-progress').classList.add('hidden');
  if (pose.error) {
    console.warn('No athlete', pose.error);
    showMsg('bad', ...NOT_FOUND);
    return null;
  }
  return showJump();
}

// "Ty / + Ideál" on every phase frame that has norms (penultimate, board touchdown, deepest knee,
// toe-off, landing): the athlete's own skeleton with the angles that miss the elite norms moved
// into them, drawn as a ghost (ideal.js, labels.js). The switch shows on those frames and stays
// on while stepping between them.
const idealState = { on: false };
let ideals = [], ideal = null, flightIdeal = null;   // flightIdeal: { frame, you, ideal } take-off angle   // ideal: the one on the frame being shown
function idealToggle() {
  const stage = player?.stage;
  if (!stage) return null;
  let el = stage.querySelector('.ideal-toggle');
  if (!el) {
    el = document.createElement('div');
    el.className = 'ideal-toggle hidden';
    el.setAttribute('role', 'radiogroup');
    el.setAttribute('aria-label', 'Porovnanie s ideálom');
    el.innerHTML = '<button data-ideal="0" role="radio">Ty</button><button data-ideal="1" role="radio">+ Ideál</button><span class="ideal-note"></span>';
    el.onclick = e => {
      const b = e.target.closest('[data-ideal]');
      if (!b) return;
      idealState.on = b.dataset.ideal === '1';
      syncIdeal(player.index);
      player.refresh();
    };
    stage.appendChild(el);
    const legend = document.createElement('div');
    legend.className = 'ideal-legend hidden';
    stage.after(legend);
    player.frameHooks.push(i => syncIdeal(i));
  }
  return el;
}
function syncIdeal(i) {
  const el = idealToggle();
  if (!el) return;
  ideal = ideals.find(x => x.frame === i) ?? null;
  const here = !!ideal || !!(flightIdeal && i === flightIdeal.frame);
  el.classList.toggle('hidden', !here);
  el.querySelectorAll('[data-ideal]').forEach(b => {
    const on = (b.dataset.ideal === '1') === idealState.on;
    b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on));
  });
  el.querySelector('.ideal-note').textContent = '';
  const legend = player.stage.parentNode.querySelector('.ideal-legend');
  if (legend) {
    const show = here && idealState.on;
    legend.classList.toggle('hidden', !show);
    const deg = v => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}°`;
    const moved = (ideal?.items ?? []).filter(it => it.set);
    // the take-off angle's ideal path is drawn on this frame too
    const atTO = flightIdeal && i === flightIdeal.frame;
    // the same take-off the blue card's lever aims at, with the same centimetres
    if (atTO && !flightIdeal.ok) moved.push({ label: `${flightIdeal.label} (${cmText(flightIdeal.total)})`, ideal: flightIdeal.ideal, you: flightIdeal.you, oneDp: true });
    const okNote = atTO && flightIdeal.ok ? `<small class="sty-note">Uhol odrazu ${flightIdeal.you.toFixed(1).replace('.', ',')}°. ${esc(flightIdeal.note)}</small>` : '';
    legend.innerHTML = !show ? '' : moved.length
      ? `<b>${esc(ideal?.name ?? 'Ideál')} · priemer finalistov</b>${moved.map(it => `<span class="${it.oneDp || it.matters ? 'mat' : 'sty'}">${esc(it.label)} <strong>${it.oneDp ? `${it.ideal.toFixed(1).replace('.', ',')}°` : deg(it.ideal)}</strong> <em>ty ${it.oneDp ? `${it.you.toFixed(1).replace('.', ',')}°` : deg(it.you)}</em></span>`).join('')}${moved.some(it => !it.oneDp && !it.matters) ? '<small class="sty-note">Sivé je v rozptyle finalistov, to je tvoj štýl, nie chyba.</small>' : ''}${okNote}`
      : `<b>${esc(ideal?.name ?? '')}: postava je v norme finalistov</b>${okNote}`;
  }
}
function setOverlays() {
  player.overlays.length = 0;
  const k = player.src.width / pose.W;
  ideals = jump.error ? [] : idealsFor(jump, pose, ATHLETES[resultAthlete ?? athlete].sex);
  flightIdeal = null;
  ideal = null;
  // drawn up to just after the landing (the track may hop to a bystander once the jumper is down in the sand)
  const landAt = jump.error ? null : pose.events?.landing;
  player.overlays.push(skeletonOverlay(pose, k, { until: Number.isFinite(landAt) ? landAt + Math.round((pose.fps || 120) * 0.08) : null }));   // the ghost draws over it, never in place of it
  idealState.on = false;
  if (!jump.error) player.overlays.push(jointLabels(jump, pose, k, { skip: i => idealState.on && ideals.some(x => x.frame === i) }));
  if (ideals.length) player.overlays.push(idealOverlay(ideals, k, idealState));
  if (!jump.error) {
    // take-off arrow and flight path; the ideal one when the take-off angle is out of its norm
    const sex = ATHLETES[resultAthlete ?? athlete].sex, to = jump.takeoff?.to, kp = pose.smooth?.[to];
    // the green path: the take-off the blue card's lever aims at (takeoffIdeal below), so the drawing
    // and the card show the same angle
    const best = takeoffIdeal(resultAthlete ?? athlete);
    const idTO = ideals.find(x => x.frame === to);
    // drawn only when it is a degree or more away; closer than that the legend just says so
    // (Stanley, 2026-11-14: "nechaj tak, len nech je poznámka, že ideál to je")
    const ideal = best && !best.ok ? best : null;
    flightIdeal = best ? { frame: to, you: best.you, ideal: best.angle ?? best.you, total: best.total ?? null, label: best.label ?? '', note: best.note ?? '', ok: !!best.ok } : null;
    player.overlays.push(flightOverlay(jump, pose, k, idealState, { com: kp && centreOfMass(kp, sex), idealCom: idTO?.kp ? centreOfMass(idTO.kp, sex) : null, ideal }));
    // the jump's panel over the video (hud.js), the same as burned into the copy for Photos
    player.overlays.push(hudOverlay(jumpTimeline(jumpHudData()), player, { W: player.src.width, H: player.src.height }, jumpHit));
    hookRingTap();
  }
  syncIdeal(player.index);
}
// The take-off the green path draws. Until 2026-12-03 it was bestAngle (the same take-off moved along one
// athlete's speed-angle curve: 20,6° on IMG_4677) while the card's lever aimed higher (21,9°): two
// "ideals" on one screen. Now it is the card's own lever (whatif.js): a finalist's vertical speed at the
// finalists' price in horizontal speed, or, for a take-off above the angle band, his best angle on the
// curve. { you, angle, vx, vy, total, label } to draw, or { you, ok, note } when there is nothing to aim
// at (the lever's own sentence says why) or the target is under a degree away.
function takeoffIdeal(a) {
  const who = ATHLETES[a], fl = jump?.flight;
  if (!Number.isFinite(fl?.vxTO) || !Number.isFinite(fl?.vyTO)) return null;
  const you = (Math.atan2(fl.vyTO, fl.vxTO) * 180) / Math.PI;
  const L = whatIf(jump, who.sex, { height: who.height, topTen: topTenOf(a) })?.levers?.find(l => l.id === 'takeoff');
  if (!L) return null;
  const deg = v => v.toFixed(1).replace('.', ',');
  let t = null;
  if (L.target != null && L.total && L.unit === '°') t = { ...idealTakeoff(fl.vxTO, fl.vyTO, L.target), label: 'uhol odrazu' };
  else if (L.target != null && L.total) {
    const angle = L.with?.find(x => x.unit === '°')?.target;
    if (Number.isFinite(angle)) t = { angle, vy: L.target, vx: L.target / Math.tan((angle * Math.PI) / 180), label: 'odraz nahor, uhol odrazu' };
  }
  if (!t) return { you, ok: true, note: L.note ?? 'Odraz nahor je na úrovni finalistov.' };
  if (Math.abs(t.angle - you) < 1) return { you, ok: true, note: `Cieľ ${deg(t.angle)}° je do jedného stupňa.` };
  return { you, ...t, total: L.total };
}
// The athlete's top-speed ten in seconds, for the jump's speed lever (whatif.js topTen): the sprint
// screen's estimate of his best possible 10 m, the longest step he has shown times the quickest rate he
// has shown over his analysed flying tens (sprint-advice.js flyWhatIf picks the two; 0,95 s for Stanley on
// 3 Dec 2026). With no analysed ten, his fastest Freelap flying ten; with neither, null, and the lever
// aims at the finalists' band instead. Never slower than a ten he has really run. Kept until his runs change.
const topTenMemo = {};
function topTenOf(a) {
  let recs = [], runs = [];
  try { recs = sprintView.records(); runs = freelapView.runs(); } catch { return null; }
  const sig = `${recs.length}|${recs[0]?.id ?? ''}|${runs.length}|${runs[0]?.key ?? ''}`;
  if (topTenMemo[a]?.sig === sig) return topTenMemo[a].value;
  let value = null;
  try {
    const legs = runs.filter(r => r && r.who === a).map(cleanLegs).filter(r => runMetres(r) && isFlyRun(r)).flatMap(r => r.legs).filter(t => t > 0.8 && t < 1.6);
    const pb = legs.length ? Math.min(...legs) : null;
    const tens = sprintHistory({ id: null }, a, { kind: 'fly' }, null, { list: recs, runs, athletes: ATHLETES }).tens;
    const w = flyWhatIf({ kind: 'fly', legStats: [{ time: pb ?? 9 }] }, { tens });
    const est = w?.bestStep && w?.bestFreq ? Math.round(1000 / (w.bestStep.value * w.bestFreq.value)) / 100 : null;
    value = est != null && pb != null ? Math.min(est, pb) : est ?? pb;
  } catch (e) { console.warn('top-speed ten', e); }
  topTenMemo[a] = { sig, value };
  return value;
}
// "Znovu analyzovať" (Stanley, 2026-11-23: "daj tam tlačidlo všade"): the stored clip goes to the
// server again as a background jump under the same id, so the new reading replaces this one and
// the typed fields stay (saveNumbers). The row in Tréning / História shows it on its way.
document.addEventListener('click', async e => {
  const b = e.target.closest('#res-again');
  if (!b || !resultId || background.has(resultId)) return;
  if (!cloudReady()) return alert('Chýba spojenie so serverom.');
  const id = resultId, rec = await hist.getAttempt(id), blob = rec && await hist.loadOriginal(id);
  if (!blob) return alert('Video tohto skoku už v telefóne nie je.');
  const file = blob instanceof File ? blob : new File([blob], rec.file, { type: blob.type || 'video/quicktime', lastModified: Date.parse(rec.recordedAt) || Date.now() });
  const clip = { file: { name: rec.file, size: rec.size }, recordedAt: rec.recordedAt ?? null, duration: null };
  b.disabled = true; b.textContent = 'Posiela sa na server…';
  bgSet(id, { athlete: rec.athlete, clip, at: Date.parse(rec.recordedAt) || Date.now(), stage: 'posiela sa', error: false });
  showTab(backTo ?? 'history');
  runQueue([{ id, file, clip, athlete: rec.athlete }]).finally(() => { b.disabled = false; b.textContent = 'Znovu analyzovať'; });
});
// The copy for Photos with the jump's panel burned in, from the numbers of this moment (tape, Freelap).
document.addEventListener('click', e => {
  const b = e.target.closest('#res-burn');
  if (!b || !shownClip || !jump || jump.error) return;
  burnAndSave(b, shownClip, jumpTimeline(jumpHudData()), { name: 'skok' });
});
// What the jump's overlay shows: the tape when typed, else the estimate; Freelap's speed when paired.
const jumpHit = { ring: null };
function jumpHudData() {
  const m = Object.fromEntries((jump.metrics ?? []).filter(x => x.status !== 'hidden').map(x => [x.key, x.value]));
  const ts = player?.ts ?? [], at = i => (Number.isInteger(i) && ts[i] != null ? ts[i] - ts[0] : null);
  const split = jump.split ?? null;
  return { name: ATHLETES[resultAthlete ?? athlete]?.name ?? '', split, toT: at(jump.takeoff?.to), landT: at(jump.landing),
    approach: split > 0 ? 10 / split : m.speedApproach ?? m.speedLast ?? null, contact: m.contactTO != null ? m.contactTO / 1000 : null,
    angle: m.takeoffAngle ?? null, height: m.peakHeight ?? null, tape: jump.measured ?? null, est: m.estDistance ?? null, flight: m.flight != null ? m.flight / 1000 : null };
}
// A tap on the ring opens the tape field (Stanley, 2026-11-22: "musím vedieť prísť a zmeniť ten
// odhad vzdialenosti"): a typed distance re-runs every number and the overlay with it.
let ringHooked = null;
function hookRingTap() {
  const c = player?.canvas; if (!c || ringHooked === c) return;
  ringHooked = c;
  let down = null;
  c.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  c.addEventListener('pointerup', e => {
    const r = jumpHit.ring; if (!r || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return;
    const box = c.getBoundingClientRect(), sx = c.width / box.width, sy = c.height / box.height;
    const x = (e.clientX - box.left) * sx, y = (e.clientY - box.top) * sy;
    if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) return;
    const f = document.querySelector('[data-measured]');
    if (f) { f.closest('details')?.setAttribute('open', ''); f.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => f.focus(), 350); }
  });
}

function showJump() {
  const a = resultAthlete ?? athlete, who = ATHLETES[a];
  const ts = player?.ts ?? pose?.ts ?? null;   // a saved attempt whose clip is gone has no player (the athlete swap reads it again)
  jump = analyzeJump(pose, who.sex, ts, { height: who.height, takeoffFoot: who.takeoffFoot, pb: profiles[a].pb, sideLam: who.sideLam ?? null });
  const self = currentClip?.file ? hist.attemptId(a, currentClip.file) : null;
  const fl = jumpRun(currentClip, a, takeoffTime(jump, pose, ts), self), split = runSplit(fl);
  if (split && self) runOwner.set(fl.key, self);
  if (split) { jump = analyzeJump(pose, who.sex, ts, { height: who.height, takeoffFoot: who.takeoffFoot, pb: profiles[a].pb, split, legs: runLegs(fl), sideLam: who.sideLam ?? null }); if (!jump.error) { jump.split = split; jump.runKey = fl.key; } }
  if (!jump.error) scoreJump(jump, a, self);
  if (player) { setOverlays(); player.refresh(); }
  if (jump.error) {
    console.warn('No jump', jump.error);
    showMsg('bad', ...(/nedá zmerať/.test(jump.error)
      ? ['Skok sa nedá zmerať', 'V zábere chýba doska alebo čiary dráhy, z ktorých sa počítajú metre a rýchlosť. Video si môžeš pozrieť.']
      : NOT_FOUND));
    return null;
  }
  jump.coach = cloudCoach ?? (awaitingCoach ? null : coaching(jump.metrics, who.sex, { name: who.name }));   // analyzeJump doesn't know the name
  releaseHeld();                 // the clip now belongs to the attempt
  $('res-empty').classList.add('hidden');
  $('res-msg').classList.add('hidden');
  const rec = hist.attemptRecord(jump, { athlete: resultAthlete, ...currentClip });
  rec.algo = JUMP_ALGO;
  if (jump.runKey) rec.runKey = jump.runKey;
  rec.serverWho = pose?.who?.id ?? null;   // whom the server saw, for the lists' "whose is it?" mark (who-check.js)
  rec.coachPending = awaitingCoach;
  rec.coachJob = awaitingCoach ? screenJob : null;
  resultId = rec.id;
  $('res-del').dataset.del = rec.id;
  const stale = staleClip !== rec.id ? staleClip : null;
  staleClip = null;
  saved = hist.saveAttempt(rec, { clip: currentFile, pose }).then(async out => {
    if (stale) hist.dropIfOrphan(stale);
    if (out.ok) await dropTwins(rec);
    renderLists();
    if (out.ok) showPlace(rec.id, rec.athlete);
    if (out.ok && !out.media.clip) console.warn('Replay not kept: no space for the clip');
  });
  present(null);
  return { id: rec.id, athlete: resultAthlete, jump, job: rec.coachJob, saved };
}

// ---------- run-up steps: prefilled, confirmed or changed by the athlete ----------
// The athlete's last confirmed run-up, kept fresh by renderLists.
const lastRunup = {};
let runup = null;            // { value, confirmed, from } for the attempt on screen
function prefillRunup() {
  const c = jump?.stepCount, a = resultAthlete ?? athlete, last = lastRunup[a] ?? null;
  const pick = () => {
    if (jump?.runup != null) return { value: jump.runup, confirmed: true };
    if (c?.seen) return { value: c.count, from: 'count' };
    // Start not seen: the same run-up as last time when it fits what the video shows.
    if (c?.range) return last != null && last >= c.range[0] && last <= c.range[1] ? { value: last, from: 'last' } : { value: c.range[0], from: 'range' };
    return last != null ? { value: last, from: 'last' } : { value: null };
  };
  return withExpected(pick());
}
// What a full effort from that run-up should reach, from the athlete's PB (runup.js).
function withExpected(r) {
  const pb = profiles[resultAthlete ?? athlete]?.pb ?? null;
  const sp = jump?.speed, toe = sp?.jumpFromToe, est = (jump?.metrics ?? []).find?.(m => m.key === 'estDistance' && m.status !== 'hidden')?.value;
  // The video's own distance, before any tape correction (every metre scaled by tapeFix.k), measured
  // the way the athlete measures: from the take-off line, or from the toe.
  const line = toe > 0 && Number.isFinite(sp?.toeToLine), tf = sp?.tapeFix;
  const from = jump?.tapeFrom ?? tf?.from ?? 'toe';   // they always measure from the toe
  const k = tf?.applied ? tf.k : 1;
  const videoDist = toe > 0 ? (from === 'board' && line ? toe - sp.toeToLine : toe) / k : est > 0 ? est : null;
  return { ...r, pb, judged: jump?.runupJudged ?? null, measured: jump?.measured ?? null, split: jump?.split ?? null, runthrough: jump?.kind === 'runthrough' || jump?.landingLost != null, assumed: jump?.runupAssumed ?? undefined,
    videoSplit: sp?.split1to11 ?? null, videoDist, tapeFrom: line ? from : null, tapeFix: tf ?? null, expected: r.value != null && r.value < 18 ? expectedDistance(r.value, pb) : null };
}
const redrawRunup = () => {
  runup = withExpected(runup ?? {});
  const el = $('runup'); if (el) el.outerHTML = runupHtml(jump?.stepCount, runup, { open: el.open });   // the row he is typing in stays open
  const f = $('sp-first'); if (f && jump?.speed) f.outerHTML = firstCellHtml(jump.speed, runup);
};

// The confirmed run-up differs from the one the numbers were judged at: judge them again (the
// speed-dependent norms move with it). The coaching text stays as it was written while it still fits.
// Only a time the athlete typed is Freelap truth; confirming the video's own 1-11 m time adds nothing.
const typedSplit = j => (j?.split != null && !(Math.abs(j.split - (j.speed?.split1to11 ?? -1)) < 0.006) ? j.split : null);
// force: run again although the run-up is the same (a new tape distance rescales the metres).
// The Freelap stretches of the run this jump is paired with, while its time is still that run's
// (a time he typed over it stands alone).
function pairedLegs(j, split = j?.split ?? null) {
  const run = j?.runKey ? freelapView.runs().find(r => r.key === j.runKey) : null, b = runSplit(run);
  return b != null && split != null && Math.abs(b - split) < 0.006 ? runLegs(run) : null;
}
async function rejudge(id, v, force = false) {
  if (!pose || !jump || jump.error || (!force && (jump.runupJudged ?? null) === v)) return;
  const a = resultAthlete, who = ATHLETES[a];
  if (!outcomeHist[a].length) await refreshOutcomeHist(a);
  // a Freelap time paired before 2026-11-25 without the take-off check: kept only if it ends at the take-off
  if (jump.runKey) {
    const run = freelapView.runs().find(r => r.key === jump.runKey), rec0 = await hist.getAttempt(id);
    const t0 = Date.parse(rec0?.recordedAt ?? ''), tt = player?.ts?.[jump.takeoff?.td];
    if (run && Number.isFinite(t0) && Number.isFinite(tt) && !runFits(run, t0 + tt * 1000)) {
      runOwner.delete(jump.runKey); jump.split = null; jump.runKey = null;
      await hist.patchAttempt(id, { split: null, runKey: null });
    }
  }
  const next = analyzeJump(pose, who.sex, player?.ts ?? null, { height: who.height, takeoffFoot: who.takeoffFoot, pb: profiles[a].pb, runup: v, tape: jump.measured, tapeFrom: jump.tapeFrom ?? null, split: typedSplit(jump), edges: jump.edges ?? null,
    legs: pairedLegs(jump), sideLam: who.sideLam ?? null });
  if (next.error || id !== resultId) return;
  // the written coaching stays unless today's numbers contradict it; then the template speaks
  const coach = coachFits(jump.coach, next.metrics) || jump.coach == null ? jump.coach : coaching(next.metrics, who.sex, { name: who.name });
  jump = Object.assign(next, { coach, feel: jump.feel, measured: jump.measured, split: jump.split, tapeFrom: jump.tapeFrom ?? null, runup: v, edges: jump.edges ?? null });
  scoreJump(jump, a, id);
  if (player) { setOverlays(); player.refresh(); }
  await hist.patchAttempt(id, { ...hist.attemptNumbers(jump), jump, algo: JUMP_ALGO });
  if (id === resultId) present(jump.feel ?? null);
  renderLists();
}

// The jump length and the 1-11 m time: prefilled from the video, confirmed with the button or
// typed over (tape, Freelap). Typing saves on its own; blank clears it.
const CONFIRM = {
  measured: { field: 'measured', lo: 1, hi: 12 },
  split: { field: 'split', lo: 0.8, hi: 2.5 },
};
async function saveConfirm(k, raw) {
  if (!resultId || !jump) return;
  const { field, lo, hi } = CONFIRM[k];
  const x = parseFloat(String(raw ?? '').trim().replace(',', '.'));
  const v = x >= lo && x <= hi ? Math.round(x * 100) / 100 : null;
  const changed = jump[field] !== v;
  jump[field] = v;
  redrawRunup();
  const id = resultId;
  await saved;
  await hist.patchAttempt(id, { [field]: v });
  renderLists();
  // A tape distance or a Freelap time corrects the video: run every number again with it, so the
  // phases, the main point and O koľko ďalej all follow (Stanley, 2026-11-14).
  if (changed) rejudge(id, jump.runup ?? null, true);
}
// Where the tape was laid from: the take-off line (default) or the take-off toe.
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-tape-from]');
  if (!b || !resultId || !jump || jump.tapeFrom === b.dataset.tapeFrom) return;
  jump.tapeFrom = b.dataset.tapeFrom;
  redrawRunup();
  const id = resultId;
  await saved;
  await hist.patchAttempt(id, { tapeFrom: jump.tapeFrom });
  if (jump.measured != null) rejudge(id, jump.runup ?? null, true);
});
document.addEventListener('change', e => {
  const f = e.target.closest('[data-measured], [data-split]');
  if (f) saveConfirm('measured' in f.dataset ? 'measured' : 'split', f.value);
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-measured-ok], [data-split-ok]');
  if (!b) return;
  const k = 'measuredOk' in b.dataset ? 'measured' : 'split';
  saveConfirm(k, document.querySelector(k === 'measured' ? '[data-measured]' : '[data-split]')?.value);
});
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-runup]');
  if (!b || !runup || !resultId) return;
  if (b.dataset.runup === 'ok') {
    if (runup.value == null) return;
    const id = resultId, a = resultAthlete;
    runup = { ...runup, confirmed: true };
    jump.runup = runup.value;
    lastRunup[a] = runup.value;
    redrawRunup();
    await saved;
    await hist.patchAttempt(id, { runup: runup.value });
    rejudge(id, runup.value);
    return;
  }
  const v = Math.max(2, Math.min(18, (runup.value ?? 12) + Number(b.dataset.runup)));
  runup = withExpected({ value: v, confirmed: false, from: 'edit' });
  redrawRunup();
});

function present(feel, noReplayNote) {
  playerBackHome();
  if (noReplayNote !== undefined) replayNote = noReplayNote;
  noReplayNote = player ? null : replayNote;
  runup = prefillRunup();
  renderResult(els, jump, player, {
    noReplayNote, awaitingCoach, runup, sex: ATHLETES[resultAthlete ?? athlete].sex, name: ATHLETES[resultAthlete ?? athlete].name, height: ATHLETES[resultAthlete ?? athlete].height,
    topTen: topTenOf(resultAthlete ?? athlete),
    // a contact frame set by hand (frame) or given back to the analysis (null): saved on the
    // attempt and every number read again with it
    onEdge: async (key, frame) => {
      const id = resultId;
      if (!id || !jump || jump.error) return;
      await saved;
      const edges = { ...(jump.edges ?? {}) };
      if (frame == null) delete edges[key]; else edges[key] = frame;
      jump.edges = cleanEdges(edges);
      await hist.patchAttempt(id, { edges: jump.edges });
      await rejudge(id, jump.runup ?? null, true);
      if (frame != null && jump.edgesUsed?.[key] !== frame) showMsg('warn', 'Túto snímku nejde použiť. ', 'Dotyk a odraz by išli mimo poradia.');
    },
  });
  $('res-ask').classList.toggle('hidden', !cloudReady() || !jump || !!jump.error);
  $('res-again').classList.toggle('hidden', !cloudReady() || !resultId);
  syncWhoPill();
  saved.then(drawWhoCheck).catch(() => {});
}

// Reopens a saved attempt: its clip, keypoints and numbers, no re-analysis.
async function openAttempt(id) {
  if (isBusy) return showTab('result');   // one result slot: reopening must not kill a running analysis
  const rec = await hist.getAttempt(id);
  if (!rec?.jump) return;
  const run = ++runId;
  clearResult();
  setWho(rec.athlete);
  openResultTab();
  showProgress('Otváram pokus');
  const media = await hist.loadMedia(id);
  if (run !== runId) return;
  jump = rec.jump;
  jump.feel = rec.feel;
  jump.runup = rec.runup ?? null;
  jump.measured = rec.measured ?? null;
  jump.split = rec.split ?? null;
  jump.runKey = rec.runKey ?? jump.runKey ?? null;   // the run the time came from (saved on the record, not always in its jump)
  jump.tapeFrom = rec.tapeFrom ?? null;
  jump.edges = cleanEdges(rec.edges);
  awaitingCoach = !!rec.coachPending;
  resultId = id;
  showPlace(id, rec.athlete);
  pose = media.pose;
  $('res-del').dataset.del = id;
  let note = null;
  if (media.clip && media.pose) {
    try {
      const r = await inspectClip(media.clip, mb, { name: rec.file });
      if (run !== runId) { r.input.dispose?.(); return; }
      current = r;
      await openPlayer(r, () => run === runId, media.clip);
      if (run !== runId) return;
      $('res-msg').classList.add('hidden');
      if (player) setOverlays();
    } catch (e) { console.warn('Saved clip unreadable', e); }
  }
  if (!player) note = 'Video tohto pokusu už v telefóne nie je, čísla ostali.';
  $('res-progress').classList.add('hidden');
  $('res-empty').classList.add('hidden');
  present(rec.feel, note);
  // A saved jump is read again with today's code, so the score, the phases and O koľko ďalej
  // follow every fix (2026-11-14: the score stopped counting flight time and distance).
  if (pose && !jump.error) rejudge(id, jump.runup ?? null, true);
}

// ---------- Progres ----------
// Both athletes, one after the other.
async function renderLists() {
  const ids = Object.keys(ATHLETES);
  const all = await Promise.all(ids.map(a => hist.listAttempts(a)));
  ids.forEach((a, i) => { lastRunup[a] = all[i].findLast(r => r.runup != null)?.runup ?? null; outcomeHist[a] = all[i].map(historyPoint).filter(h => h.T != null); });
  const i = ids.indexOf(athlete);
  const modes = new Map(sprintView.records().filter(r => r.mode && r.runKey).map(r => [r.runKey, r.mode]));
  $('trends').innerHTML = trendsHtml({ who: athlete, name: ATHLETES[athlete].name, runs: freelapView.runs(), attempts: all[i], rsi: rsiView.records(), rozbeh: rozbehView.records(), modes, group: trendGroup, athletes: ATHLETES });
  const root = $('progress');
  root.classList.toggle('hidden', trendGroup !== 'jump');   // the jump's own progress belongs to Skok
  root.innerHTML = hist.progressHtml(all[i], profiles[athlete], ATHLETES[athlete].name, athlete);
  root.querySelectorAll('[data-ath]').forEach(hist.wireTrend);
}

// Progres: the group shown (remembered), whose, and a tile opening its chart (2026-12-01 design)
$('trends').addEventListener('click', e => {
  const g = e.target.closest('[data-tg]'), w = e.target.closest('[data-tw]'), t = e.target.closest('[data-tile]');
  if (g) { trendGroup = g.dataset.tg; try { localStorage.setItem('jump.trendGroup', trendGroup); } catch { /* not remembered */ } return renderLists(); }
  if (w) { rememberAthlete(w.dataset.tw); drawWho(); return renderLists(); }
  if (t) t.classList.toggle('open');
});

// ---------- Tréning and História ----------
const KINDS = {
  skok: { hint: 'Kto skáče, appka zistí z videa sama. Natočené v appke ide 120 fps; Nahrať otvorí galériu a vezme video ako je natočené, aj viac naraz.' },
  rozbeh: { hint: 'Celý rozbeh s odrazom, bez dopadu. Natoč zboku ako akceleráciu. Časy 21–11 a 11–1 m z Freelapu (typ Rozbeh), 11–6 a 6–1 m ich rozdelí klobúčik na 5,2 m vo videu; kroky a odraz z videa.' },
  sprint: { hint: 'Natočené v appke ide 120 fps a s Freelapom aj s časmi vo videu. Rozbor príde sám.' },
  rsi: { hint: 'Drop jump, odrazy, prekážky aj výskok z miesta. Natáčaj spredu, celé chodidlá v zábere. Natočené v appke sa uloží s časmi.' },
};
let kind = 'skok', histFilter = 'all';
try { const k = localStorage.getItem('jump.kind'); if (k in KINDS) kind = k; } catch { /* storage blocked */ }
function drawKind() {
  document.querySelectorAll('.segc [data-kind]').forEach(b => b.classList.toggle('on', b.dataset.kind === kind));
  $('train-hint').textContent = KINDS[kind].hint;
  $('train-film').classList.toggle('hidden', !jumpCam);
}
// The RSI recalculation's own line under the progress line (never the progress line itself: that one is
// the upload's). Made on first use; empty text hides it.
function redoLine(t) {
  let el = document.getElementById('rsi-redo');
  if (!el) { el = document.createElement('p'); el.id = 'rsi-redo'; el.className = 'note hidden'; $('train-progress').after(el); }
  el.textContent = t || '';
  el.classList.toggle('hidden', !t);
}
function trainProgress(t) {
  $('train-progress').textContent = t || '';
  $('train-progress').classList.toggle('hidden', !t);
}
// The app's own camera, for jumps (sprint and RSI open it from their modules). null in Safari.
const jumpCam = (() => {
  const cap = globalThis.Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.nativePromise || !cap.addListener) return null;
  return { open: o => cap.nativePromise('SprintCamera', 'open', o), on: (ev, f) => cap.addListener('SprintCamera', ev, d => d && f(d)) };
})();
// The Freelap run of a jump (Stanley, 2026-11-20: "zapnúť tiež Freelap meranie"): heard while the
// app filmed it, or on the Freelap list within the clip's time. Its last 10 m before the board is the
// 1-11 m time the jump otherwise only gets typed. who: the athlete when known (null: any chip).
// One run only: two athletes' runs in the window and no athlete known means no pairing.
// tTake: seconds into the clip of the board touchdown, once the analysis has it. The run is heard as
// the chip passes the 1 m cone, a moment before the board, and reaches the phone up to ~2 s later,
// so it has to land from 1.5 s before to 3 s after the touchdown. The whole clip is too loose: clips
// copied or edited together carry one time (IMG_5162-5166 all 11:08:49-50, 2026-11-20 test).
// A run is this jump's when it ends at the take-off: the last gate stands at the board. One heard while
// filming is no exception (2026-11-24, Miška 19:18: her chip sent 1.78, 3.06, 1.08, 2.24, 0.86 ... s
// passing gates off the runway, and the 1.08 heard as the recording began became her 1-11 m, 9.26 m/s).
const RUN_AT_TAKEOFF = { before: 1500, after: 3000 };
// When the jump's own take-off is known its time pairs the Freelap run; a jump refused only for the
// arc's speed (noTakeoff) pairs by the server's named touchdown, and Freelap's speed then stands in
// for the arc (jump.js freelapV: three real jumps of 30 Nov were refused under a following phone).
function takeoffTime(j, res, ts) {
  if (!j?.error) return ts?.[j.takeoff.td] ?? null;
  return j.noTakeoff && Number.isInteger(res?.events?.TD) ? ts?.[res.events.TD] ?? null : null;
}
function runFits(run, at) { return !!run && Number.isFinite(at) && run.at >= at - RUN_AT_TAKEOFF.before && run.at <= at + RUN_AT_TAKEOFF.after; }
function jumpRun(clip, who = null, tTake = null, self = null) {
  const t = typeof clip?.recordedAt === 'string' ? Date.parse(clip.recordedAt) : clip?.recordedAt;
  const at = t && Number.isFinite(tTake) ? t + tTake * 1000 : NaN;
  const filmed = filmedRuns.get(clip?.file?.name);
  if (filmed && runFits(filmed, at) && (!who || !filmed.who || filmed.who === who)) return filmed;
  if (!t || !Number.isFinite(tTake)) return null;
  // a run already on another jump stays there (one run, one jump)
  const free = r => !runOwner.has(r.key) || runOwner.get(r.key) === self;
  const near = freelapView.runs().filter(r => r.type !== 'accel' && r.type !== 'fly' && r.legs?.length && runFits(r, at) && (!who || !r.who || r.who === who) && free(r));
  return near.length === 1 ? near[0] : null;   // two runs that close: not ours to pick
}
// Runs the app's own camera heard, by the clip's file name: those need no time window.
const filmedRuns = new Map();
// Which jump each Freelap run went to (runKey -> attempt id), read again from the stored jumps before
// every pairing. Read once at the app's start it went stale: an attempt deleted, merged into another
// record of the same clip or moved to the other athlete kept "its" run, and the run then never paired
// again (4 Dec 2026: Stanley's jump of 30 Nov 18:38 re-sent twice came back with 1-11 m 1,00 s "z videa"
// while Freelap had 1,13 s at its take-off; reproduced with an owner record deleted after the start).
const runOwner = new Map();
function refreshRunOwner() {
  return hist.listAttempts().then(l => { runOwner.clear(); for (const r of l) if (r.runKey) runOwner.set(r.runKey, r.id); }).catch(() => {});
}
refreshRunOwner();
const runSplit = run => { const s = splitsOf(run?.legs)?.s1_11; return s > 0.8 && s < 2.5 ? +s.toFixed(3) : null; };
// The paired run's two timed stretches before the board, for the run-up's step lengths (jump.js legs):
// 21 -> 11 m and 11 -> 1 m, each in its own time. null with one stretch (the 1-11 m time alone does it).
const runLegs = run => {
  const s = splitsOf(run?.legs), b = runSplit(run);
  return b && s?.s21_11 > 0.8 && s.s21_11 < 2.5 ? [{ from: 21, to: 11, s: +s.s21_11.toFixed(3) }, { from: 11, to: 1, s: b }] : null;
};
const chipNames = () => Object.fromEntries(Object.entries(CHIPS).map(([chip, w]) => [chip, ATHLETES[w]?.name ?? chip]));
const chipWho = name => Object.entries(ATHLETES).find(([, v]) => v.name === name)?.[0] ?? null;

// A jump filmed in the app: saved to Photos as filmed, and analysed like an upload.
let filmFor = 'skok';
jumpCam?.on('saved', async d => {
  if (d.mode !== 'jump' || !d.raw) return;
  // The runs the recorder heard go on the Freelap list first, so the jump pairs with its own run.
  const heard = d.freelap !== false && d.times?.length ? d.times.map(t => freelapView.addHeard({ key: t.key, chip: String(t.key).split(':')[0], who: chipWho(t.name), lap: t.lap, legs: t.legs, raw: t.raw ?? null, at: (d.recordedAt ?? Date.now()) + (t.arrived ?? 0) * 1000, type: 'rozbeh' })).filter(Boolean) : [];
  const name = `${filmFor === 'rozbeh' ? 'rozbeh' : 'skok'}-${d.recordedAt ?? Date.now()}.mov`;
  if (heard.length === 1) filmedRuns.set(name, heard[0]);   // one run while filming: that jump's
  try {
    const src = globalThis.Capacitor?.convertFileSrc?.(d.raw) ?? d.raw;
    const blob = await (await fetch(src)).blob();
    if (filmFor === 'rozbeh') return void uploadRozbeh(withPath(new File([blob], name, { type: 'video/quicktime', lastModified: d.recordedAt ?? Date.now() }), d.raw));
    analyzeFile(withPath(new File([blob], name, { type: 'video/quicktime', lastModified: d.recordedAt ?? Date.now() }), d.raw));
  } catch (e) { trainProgress(`Natočený skok sa nepodarilo otvoriť: ${e?.message ?? e}`); }
});
document.querySelector('.segc').addEventListener('click', e => {
  const b = e.target.closest('[data-kind]');
  if (!b) return;
  kind = b.dataset.kind;
  try { localStorage.setItem('jump.kind', kind); } catch { /* storage blocked */ }
  drawKind(); drawFreelapMini(); refreshFeeds();   // the day's tiles follow the kind
});
$('train-film').addEventListener('click', () => {
  if (cloudReady()) warmCloud();   // the server boots (~3 min) while the athlete films
  if (kind === 'sprint') return sprintView.film();
  if (kind === 'rsi') return rsiView.film();
  filmFor = kind;   // a run-up films with the jump camera and goes to Rozbeh when saved
  // 120 fps: the jump analysis is proven there; Miška's two 240 fps jumps (2026-11-16) failed
  // (Stanley: "vypni 240 fps v appke").
  jumpCam?.open({ fps: 120, mode: 'jump', freelap: freelapView.listening(), chips: chipNames() }).catch(err => alert(`Kameru sa nepodarilo otvoriť: ${err?.message ?? err}`));
});

// Freelap at a glance on Tréning; its runs, by training, under História → Freelap.
function drawFreelapMini() {
  const el = $('fl-mini'), s = freelapView.listener.state, on = s === 'on' || s === 'starting';
  const today = freelapView.runs().filter(r => new Date(r.at).toDateString() === new Date().toDateString()).length;
  el.classList.toggle('hidden', !freelapView.listener || (kind !== 'sprint' && kind !== 'rozbeh' && kind !== 'skok' && !on));
  // one line (2026-12-01 design): the state and today's runs open all times, Start/Stop at the end
  el.innerHTML = `<button class="fl-line" data-fl-mini="list"><i class="fl-dot${s === 'on' ? ' on' : ''}"></i><span><b>Freelap</b> ${s === 'on' ? 'počúva' : s === 'starting' ? 'zapína sa…' : 'vypnutý'} · ${today ? `${today} ${today === 1 ? 'beh' : today < 5 ? 'behy' : 'behov'} dnes` : 'dnes nič'}</span><em>›</em></button>
    <button class="fl-go${on ? ' on' : ''}" data-fl-mini="${on ? 'stop' : 'start'}">${on ? 'Stop' : 'Start'}</button>
    ${on ? `<div class="fl-plan"><p class="sp-lb">Ďalšie behy</p>${freelapView.planHtml()}</div>` : ''}`;
}
$('fl-mini').addEventListener('change', e => { if (freelapView.planEvent(e)) drawFreelapMini(); });
$('fl-mini').addEventListener('click', e => {
  if (freelapView.planEvent(e)) return drawFreelapMini();
  const b = e.target.closest('[data-fl-mini]');
  if (!b) return;
  if (b.dataset.flMini === 'list') { showTab('history'); return document.querySelector('#hist-filter [data-f="freelap"]').click(); }
  freelapView.turn(b.dataset.flMini === 'start');
  setTimeout(drawFreelapMini, 300); setTimeout(drawFreelapMini, 1500);
});
freelapView.onRun(() => { drawFreelapMini(); refreshFeeds(); });
setTimeout(drawFreelapMini, 1500);   // a Start left on comes back on by itself

// One athlete's tiles for today and the kind picked above (2026-12-01): drop jumps their best RSI,
// shortest contact and highest rebound; sprints the best flying 10 and 0-10 m; run-ups 21-11 and 11-1 m;
// jumps the best score and the longest tape.
function dayStats(who, items, day) {
  const dk = t => new Date(t).toLocaleDateString('sv-SE');
  const n2s = (x, dp = 2) => (Number.isFinite(x) ? x.toFixed(dp).replace('.', ',') : null);
  const short = d => { const [, m, dd] = d.split('-'); return `${+dd}. ${+m}.`; };
  const modes = new Map(sprintView.records().filter(r => r.mode && r.runKey).map(r => [r.runKey, r.mode]));
  // a Freelap run's video, when one was filmed with it
  const videoOf = r => { const id = r && sprintOfRun(r.key); return id ? { item: 'sprint', id, who } : null; };
  // one day's numbers: { label, v, value, unit, lower } (lower: a smaller number is better)
  const on = d => {
    if (kind === 'rsi') {
      // the real rebounds: a slow (over 250 ms) or impossible (under 80 ms) contact is no rebound
      const js = rsiView.records().filter(x => x.who === who && dk(x.rec.at) === d).flatMap(x => (x.rec.jumps ?? []).map(j => ({ ...j, rid: x.rec.id }))).filter(j => j.contactMs >= 80 && !j.slow);
      if (!js.length) return [];
      // each tile opens the clip it comes from (2026-12-01, Stanley: "keď kliknem na dlaždicu, nech otvorí dané video")
      const top = f => js.reduce((a, b) => (f(b, a) ? b : a)), go = j => ({ item: 'rsi', id: j.rid, who });
      const best = top((b, a) => b.rsi > a.rsi), cj = top((b, a) => b.contactMs < a.contactMs), hj = top((b, a) => b.heightCm > a.heightCm);
      return [{ label: 'Najlepšie RSI', v: best.rsi, value: n2s(best.rsi), sub: `zem ${best.contactMs} ms`, open: go(best) },
        { label: 'Najkratšia zem', v: cj.contactMs, value: String(cj.contactMs), unit: 'ms', lower: true, open: go(cj) },
        { label: 'Najvyšší odraz', v: hj.heightCm, value: n2s(hj.heightCm, 1), unit: 'cm', open: go(hj) }];
    }
    if (kind === 'sprint' || kind === 'rozbeh') {
      const runs = freelapView.runs().filter(r => r.who === who && dk(r.at) === d && r.legs?.length);
      const of = m => runs.filter(r => (modes.get(r.key) ?? modeOfRun(r)) === m);
      if (kind === 'sprint') {
        const fly = runs.filter(r => isFlyRun(r, modes.get(r.key))), acc = of('accel').filter(r => r.legs.length >= 2);
        const fr = fly.length ? fly.reduce((x, y) => (Math.min(...y.legs) < Math.min(...x.legs) ? y : x)) : null, ar = acc.length ? acc.reduce((x, y) => (y.legs[0] < x.legs[0] ? y : x)) : null;
        const f = fr ? Math.min(...fr.legs) : null, a = ar ? ar.legs[0] : null;
        return [f != null ? { label: 'Letmá 10 m', v: f, value: n2s(f), unit: 's', lower: true, open: videoOf(fr) } : null, a != null ? { label: '0–10 m', v: a, value: n2s(a), unit: 's', lower: true, open: videoOf(ar) } : null].filter(Boolean);
      }
      const ups = of('rozbeh');
      const s1 = r => (r.legs.length >= 3 ? r.legs.at(-1) + r.legs.at(-2) : r.legs.at(-1)), s2 = r => (r.legs.length >= 3 ? r.legs.at(-3) : r.legs.length === 2 ? r.legs[0] : null);
      const pick = f => { const ok = ups.filter(r => Number.isFinite(f(r))); return ok.length ? ok.reduce((x, y) => (f(y) < f(x) ? y : x)) : null; };
      const ra = pick(s2), rb = pick(s1);
      return [ra ? { label: '21–11 m', v: s2(ra), value: n2s(s2(ra)), unit: 's', lower: true, open: videoOf(ra) } : null,
        rb ? { label: '11–1 m', v: s1(rb), value: n2s(s1(rb)), unit: 's', lower: true, open: videoOf(rb) } : null].filter(Boolean);
    }
    const jumps = items.filter(it => it.kind === 'skok' && it.who === who && dk(it.at) === d && !it.pending);
    const sc = it => parseFloat(String(it.value).replace(',', '.')), tp = it => (/^\d/.test(it.valueSub ?? '') ? parseFloat(it.valueSub.replace(',', '.')) : NaN);
    const pick = f => { const ok = jumps.filter(it => Number.isFinite(f(it))); return ok.length ? ok.reduce((x, y) => (f(y) > f(x) ? y : x)) : null; };
    const js = pick(sc), jt = pick(tp);
    return [js ? { label: 'Najlepšie skóre', v: sc(js), value: String(sc(js)), open: { item: 'skok', id: js.id, who } } : null,
      jt ? { label: 'Najdlhší skok', v: tp(jt), value: n2s(tp(jt)), unit: 'm', open: { item: 'skok', id: jt.id, who } } : null].filter(Boolean);
  };
  const cur = on(day);
  // last time: the day before this one with numbers of the same kind (2026-12-01: "čo by bolo ešte lepšie")
  const fl = kind === 'sprint' || kind === 'rozbeh' ? freelapView.runs().filter(r => r.who === who).map(r => r.at) : [];   // Freelap days without a video count too
  const before = [...new Set([...items.filter(it => it.who === who).map(it => it.at), ...fl].map(dk).filter(d => d < day))].sort().reverse();
  let prevDay = null, prev = [];
  for (const d of before.slice(0, 30)) { const p = on(d); if (p.length) { prevDay = d; prev = p; break; } }
  return cur.map(t => {
    const p = prev.find(x => x.label === t.label);
    if (!p) return t;
    return { ...t, prev: `${p.value}${t.unit ? ` ${t.unit}` : ''} · ${short(prevDay)}`, better: t.lower ? t.v < p.v : t.v > p.v };
  });
}

async function feedItems() {
  const jumps = (await Promise.all(Object.keys(ATHLETES).map(a => hist.listAttempts(a)))).flat().map(r => jumpSummary(r, ATHLETES));
  // one row per filmed clip, also for duplicates saved before 2026-12-01 (dedupe.js)
  return oneRowPerClip([...jumps, ...bgRows(), ...rozbehView.records().map(r => rozbehView.summary(r)), ...sprintView.records().map(r => sprintView.summary(r)), ...rsiView.records().map(r => rsiView.summary(r))]
    .filter(it => Number.isFinite(it.at)));
}
async function refreshFeeds() {
  const items = await feedItems();
  // "Video z tréningu" for every athlete who jumped that day
  // the training review and the training video: small buttons on the day's line (2026-11-29: "nie takto veľké")
  const recapOf = day => { const h = sessionButton(items, day) + recapButtons(items, day); return h ? `<div class="day-acts">${h}</div>` : ''; };
  $('today').innerHTML = todayHtml(items, recapOf, { who: whoF, bar: whoBarHtml(ATHLETES, whoF, sel.on), sort: sortF, athletes: ATHLETES, kind, stats: (who, day) => dayStats(who, items, day) });
  $('hist-who').closest('.card').classList.add('v2', 'v2-lists', 'v2-hist');   // the heading and the kind filter in the 0.52 look too
  $('hist-who').innerHTML = whoBarHtml(ATHLETES, whoF, sel.on);
  if (histFilter !== 'freelap') $('hist-list').innerHTML = listHtml(items, histFilter, recapOf, whoF, sortF);
}

// Whose rows the lists show: Tréning, História and the Freelap times alike, remembered.
freelapView.setWho(whoF);
document.addEventListener('click', e => {
  const b = e.target.closest('[data-whof]');
  if (!b) return;
  whoF = b.dataset.whof;
  try { localStorage.setItem(WHO_F, whoF); } catch { /* the filter just isn't remembered */ }
  freelapView.setWho(whoF); refreshFeeds();
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-sortf]');
  if (!b) return;
  sortF = b.dataset.sortf === 'best' ? 'best' : 'time';
  try { localStorage.setItem(SORT_F, sortF); } catch { /* not remembered */ }
  refreshFeeds();
});

// Several runs at once (Stanley 2026-11-29: "viacero zápisov selectnúť a zmeniť napríklad fly na
// rozbeh"): "Vybrať" or a long press on a run, tap the others, then what they were or whose. Sprint
// rows on Tréning and História, or Freelap times; the two lists are not mixed.
const PICKABLE = '.feed-item[data-item="sprint"], #freelap .fl-rep[data-key]';
const rowId = el => el.dataset.key ?? el.dataset.id;
const rowScope = el => (el.dataset.key ? 'freelap' : 'feed');
function selDraw() {
  document.body.classList.toggle('sel-mode', sel.on);
  document.body.classList.toggle('sel-fl', sel.on && sel.scope === 'freelap');
  $('sel-bar').classList.toggle('hidden', !sel.on);
  for (const el of document.querySelectorAll('.feed-item, #freelap .fl-rep')) el.classList.toggle('picked', sel.on && sel.ids.has(rowId(el)));
  for (const el of document.querySelectorAll('.sel-go')) el.textContent = sel.on ? 'Hotovo' : 'Vybrať';
  const n = sel.ids.size;
  $('sel-n').textContent = n ? `${n} ${n === 1 ? 'vybraný' : n < 5 ? 'vybrané' : 'vybraných'}` : 'Ťukni na behy';
  for (const b of $('sel-bar').querySelectorAll('[data-sel-type], [data-sel-who]')) b.disabled = !n;
}
function selStart(scope, id) { sel.on = true; sel.scope = scope; sel.ids = new Set(id ? [id] : []); selDraw(); }
function selEnd() { if (!sel.on) return; sel.on = false; sel.ids.clear(); selDraw(); }
function selVisible() {
  if (sel.scope === 'freelap') return [...document.querySelectorAll('#freelap .fl-rep[data-key]')];
  return [...document.querySelectorAll(`#${tab === 'history' ? 'hist-list' : 'today'} .feed-item[data-item="sprint"]`)];
}
// lists redraw themselves (a new Freelap time, an analysis landing): the ticks go back on
for (const id of ['today', 'hist-list', 'freelap']) new MutationObserver(() => { if (sel.on) selDraw(); }).observe($(id), { childList: true });
// while picking, a tap on a row picks it instead of opening it
let swallow = false;
document.addEventListener('click', e => {
  if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); return; }
  const go = e.target.closest('[data-sel="start"]');
  if (go) { e.stopPropagation(); return sel.on ? selEnd() : selStart(tab === 'history' && histFilter === 'freelap' ? 'freelap' : 'feed'); }
  if (!sel.on) return;
  if (e.target.closest('.tabs, #back')) return selEnd();
  const row = e.target.closest('.feed-item, #freelap .fl-rep');
  if (!row) return;
  e.preventDefault(); e.stopPropagation();
  if (!row.matches(PICKABLE) || rowScope(row) !== sel.scope) return;
  const id = rowId(row);
  if (sel.ids.has(id)) sel.ids.delete(id); else sel.ids.add(id);
  selDraw();
}, true);
// a long press on a run starts picking with it
let lp = null, lpFired = false;
document.addEventListener('pointerdown', e => {
  const row = !sel.on && e.target.closest?.(PICKABLE);
  if (!row) return;
  lp = { x: e.clientX, y: e.clientY, t: setTimeout(() => { lp = null; lpFired = true; navigator.vibrate?.(10); selStart(rowScope(row), rowId(row)); }, 450) };
});
const lpCancel = () => { if (lp) { clearTimeout(lp.t); lp = null; } };
document.addEventListener('pointermove', e => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) lpCancel(); });
document.addEventListener('pointercancel', lpCancel);
document.addEventListener('pointerup', () => {
  lpCancel();
  if (lpFired) { lpFired = false; swallow = true; setTimeout(() => { swallow = false; }, 400); }   // the tap that ends the press
});
document.addEventListener('contextmenu', e => { if (e.target.closest?.(PICKABLE)) e.preventDefault(); });
$('sel-bar').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.sel === 'cancel') return selEnd();
  if (b.dataset.sel === 'all') {
    const ids = selVisible().map(rowId), all = ids.length && ids.every(id => sel.ids.has(id));
    sel.ids = new Set(all ? [] : ids);
    return selDraw();
  }
  const type = b.dataset.selType, who = b.dataset.selWho;
  if ((!type && !who) || !sel.ids.size) return;
  const ids = [...sel.ids];
  if (sel.scope === 'freelap') {
    freelapView.setMany(ids, { type, who });
    const sp = ids.map(sprintOfRun).filter(Boolean);   // the analysis of a run says the same
    if (sp.length) sprintView.setMany(sp, { mode: type, who });
  } else sprintView.setMany(ids, { mode: type, who });
  selEnd(); refreshFeeds(); drawFreelapMini();
});
$('hist-filter').addEventListener('click', e => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  histFilter = b.dataset.f;
  document.querySelectorAll('#hist-filter [data-f]').forEach(x => x.classList.toggle('on', x === b));
  const fl = histFilter === 'freelap';
  $('freelap').classList.toggle('hidden', !fl);
  $('hist-list').classList.toggle('hidden', fl);
  if (fl) freelapView.shown(); else refreshFeeds();
});

// A row opens its detail screen.
function openDetail(k, id, who) {
  $('compare').classList.toggle('hidden', k !== 'compare');
  $('bgjump').classList.toggle('hidden', k !== 'bgjump');
  if (k !== 'bgjump') bgWatchStop();
  if (k === 'compare' || k === 'bgjump') {
    for (const el of ['fl-run', 'sprint', 'rsi', 'rozbeh']) $(el).classList.add('hidden');
    if (k === 'bgjump') { bgWatch = id; drawBgWatch(); }
    tabScroll.detail = 0; showTab('detail'); scrollTo(0, 0);
    return;
  }
  compareView?.close();
  const runKey = k === 'sprint' ? sprintView.records().find(r => r.id === id)?.runKey : null;
  $('fl-run').classList.toggle('hidden', !(runKey && freelapView.openRun(runKey, { folded: true })));
  $('sprint').classList.toggle('hidden', k !== 'sprint');
  $('rsi').classList.toggle('hidden', k !== 'rsi');
  $('rozbeh').classList.toggle('hidden', k !== 'rozbeh');
  if (k === 'sprint') sprintView.open(id); else if (k === 'rozbeh') rozbehView.open(id); else rsiView.open(id, who);
  tabScroll.detail = 0;
  showTab('detail');
  scrollTo(0, 0);
}
// A Freelap time opens its run, with the video and the analysis when one goes with it.
function openRun(key) {
  const id = sprintOfRun(key);
  if (id) return openDetail('sprint', id);
  $('fl-run').classList.toggle('hidden', !freelapView.openRun(key));
  $('sprint').classList.add('hidden');
  $('rsi').classList.add('hidden');
  $('rozbeh').classList.add('hidden');
  tabScroll.detail = 0;
  showTab('detail');
  scrollTo(0, 0);
}
document.addEventListener('click', e => {
  const it = e.target.closest('[data-item]');
  if (!it) return;
  if (it.dataset.item === 'skok' && it.dataset.id.startsWith('bg:')) return void bgTap(it.dataset.id.slice(3));
  if (it.dataset.item === 'skok') return void openAttempt(it.dataset.id);
  openDetail(it.dataset.item, it.dataset.id, it.dataset.who);
});
$('back').addEventListener('click', () => showTab(tab === 'chat' ? chatBack : backTo));
$('gear').addEventListener('click', () => showTab('settings'));

// The athlete in the header: who Progres shows, and the guess for a clip until the server tells.
function drawWho() { $('who').innerHTML = `${esc(ATHLETES[athlete].name)}<span class="who-swap" aria-hidden="true">⇄</span>`; }
$('who').addEventListener('click', () => { rememberAthlete(otherAthlete(athlete)); drawWho(); if (tab === 'progress') renderLists(); });

document.addEventListener('click', e => {
  const open = e.target.closest('[data-open]');
  if (open && !open.disabled) return void openAttempt(open.dataset.open);
  const del = e.target.closest('[data-del]');
  if (del && del.dataset.del) confirmDelete(del);
});

// Two taps, no dialog: the first arms the button for 3 s.
const delLabels = new WeakMap();
async function confirmDelete(btn) {
  if (!delLabels.has(btn)) {
    delLabels.set(btn, btn.textContent);
    btn.textContent = 'Naozaj?';
    btn.classList.add('armed');
    setTimeout(() => {
      if (!delLabels.has(btn)) return;
      btn.textContent = delLabels.get(btn);
      btn.classList.remove('armed');
      delLabels.delete(btn);
    }, 3000);
    return;
  }
  const id = btn.dataset.del;
  btn.textContent = delLabels.get(btn);
  btn.classList.remove('armed');
  delLabels.delete(btn);
  if (id === resultId) {          // the player must let go of the clip before it is removed
    await saved;
    runId++;
    clearResult();
    setWho(null);
    if (tab === 'result') showTab(backTo);
  }
  await hist.deleteAttempt(id);
  renderLists();
}

// ---------- swipe a row left to delete (Stanley, 2026-12-01: "slide na riadku doľava a delete") ----------
// The row follows the finger; past a third of the button it stays open and Vymazať shows, the way
// iPhone lists do. One row open at a time; a tap anywhere else closes it. Vymazať removes every
// record behind the row (a collapsed row hides older uploads of the same clip, dedupe.js).
const SWIPE_W = 96;
let swipe = null;   // { row, x0, y0, dx, on }
const openRow = () => document.querySelector('.swipe-row.open');
const closeRows = except => { for (const r of document.querySelectorAll('.swipe-row.open')) if (r !== except) { r.classList.remove('open'); r.querySelector('.feed-item').style.transform = ''; } };
document.addEventListener('touchstart', e => {
  const row = e.target.closest('.swipe-row');
  if (!row || sel.on || e.target.closest('[data-feed-del]')) return;
  swipe = { row, x0: e.touches[0].clientX, y0: e.touches[0].clientY, dx: 0, on: false, base: row.classList.contains('open') ? -SWIPE_W : 0 };
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!swipe) return;
  const dx = e.touches[0].clientX - swipe.x0, dy = e.touches[0].clientY - swipe.y0;
  if (!swipe.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; }   // a scroll
    if (Math.abs(dx) < 10) return;
    swipe.on = true; closeRows(swipe.row); swipe.row.classList.add('sliding');
    swipe.row.querySelector('.feed-item').style.transition = 'none';
  }
  swipe.dx = dx;
  swipe.row.querySelector('.feed-item').style.transform = `translateX(${Math.min(0, Math.max(-SWIPE_W * 1.4, swipe.base + dx))}px)`;
}, { passive: true });
document.addEventListener('touchend', () => {
  if (!swipe) return;
  const s = swipe; swipe = null;
  if (!s.on) return;
  const item = s.row.querySelector('.feed-item'), open = s.base + s.dx < -SWIPE_W / 3;
  item.style.transition = ''; item.style.transform = open ? `translateX(${-SWIPE_W}px)` : '';
  s.row.classList.toggle('open', open);
  if (!open) setTimeout(() => s.row.classList.remove('sliding'), 220); else s.row.classList.remove('sliding');
  swallowRowTap = true; setTimeout(() => { swallowRowTap = false; }, 350);   // the lift is not a tap
});
let swallowRowTap = false;
document.addEventListener('click', e => {
  if (e.target.closest('[data-feed-del]')) { e.preventDefault(); e.stopPropagation(); return void deleteRow(e.target.closest('.swipe-row')); }
  const open = openRow();
  if (swallowRowTap || (open && e.target.closest('.feed-item'))) { e.preventDefault(); e.stopPropagation(); closeRows(); return; }
  if (open) closeRows();
}, true);
async function deleteRow(row) {
  if (!row) return;
  let items = [];
  try { items = JSON.parse(row.dataset.delItems || '[]'); } catch { /* nothing to delete */ }
  row.classList.add('gone');
  for (const it of items) {
    try {
      if (it.kind === 'skok') await deleteJump(it.id);
      else if (it.kind === 'sprint') sprintView.remove(it.id);
      else if (it.kind === 'rozbeh') rozbehView.remove(it.id);
      else if (it.kind === 'rsi') rsiView.remove(it.id, it.who);
    } catch (e) { console.warn('delete failed', it, e); }
  }
  refreshFeeds(); renderLists();
}
// a jump: the player lets go of its clip first, as the Zmazať button on its screen does
async function deleteJump(id) {
  if (id === resultId) {
    await saved;
    runId++;
    clearResult();
    setWho(null);
    if (tab === 'result') showTab(backTo);
  }
  await hist.deleteAttempt(id);
}

// ---------- settings ----------
function renderCloud() {
  $('cloud-state').textContent = cloudReady() ? 'Analýza pobeží na serveri.'
    : CLOUD_URL ? 'Vlož svoj prístupový kľúč, bez neho analýza nepobeží.' : 'Analýza pobeží v telefóne, trvá to niekoľko minút.';
}
// The native build for one person's phone carries their access code (tools/build-www.mjs
// --token-for); the web app has no such file and the fetch just fails.
fetch('build-config.json').then(r => (r.ok ? r.json() : null)).then(c => {
  if (!c?.token || getCloudToken()) return;
  setCloudToken(c.token);
  $('cloud-token').value = getCloudToken();
  renderCloud();
}).catch(() => {});
$('cloud-token').value = getCloudToken() ?? '';
$('cloud-save').addEventListener('click', () => {
  setCloudToken($('cloud-token').value.trim());
  $('cloud-save').textContent = 'Uložené';
  setTimeout(() => { $('cloud-save').textContent = 'Uložiť kľúč'; }, 1500);
  renderCloud();
});
renderCloud();

// Before the picker: the upload takes about as long as a cold start of the server.
$('train-pick').addEventListener('click', e => {
  if (cloudReady()) warmCloud();
  if (!jumpCam) return;            // Safari: the file input as before
  e.preventDefault();              // the app: straight from Photos, the original file
  pickFromGallery();
});

// Videos picked in Photos come as the original files (the native picker, SprintCamera.pickVideo):
// no "Export Unmodified Original → Files" any more (Stanley 2026-11-16). Several at once: the first
// jump opens on the screen, the others go straight to the background, each with its own clip and
// result, two at a time (2026-11-19: of ten long jumps picked at once only the first and the last
// were saved, the last with the ninth one's numbers: each new clip took over the screen's clip
// before the one before had left, and the one before was dropped or saved under the new clip).
// Sprints and RSI queue on their own.
// A picked or filmed run-up opens its own screen at once, where the steps of the analysis show
// (2026-12-04, Stanley: "chcel som nahrať rozbeh a nič sa nedeje": the clip was on its way and done in
// 82 s, but nothing opened, and its row sat under the other athlete's filter until the server said
// who ran). The first of a batch opens; the others wait in the list, as sprints do.
async function uploadRozbeh(file, quiet = false) {
  if (!quiet) trainProgress('Otváram rozbeh…');
  // the screen opens as soon as the record exists, not after the clip is stored (0.52.3)
  return rozbehView.upload(file, { quiet, onRecord: quiet ? null : id => { trainProgress(''); openDetail('rozbeh', id); } });
}
let picking = 0;   // gallery batches still sending their clips (keeps the screen on)
async function pickFromGallery() {
  picking++; keepAwakeWhileBusy();
  try { await pickBatch(); } finally { picking--; }
}
async function pickBatch() {
  let files;
  // no limit (0): a whole training at once (2026-11-29, Stanley: "chcem celý tréning"; it was 10)
  try { files = (await globalThis.Capacitor.nativePromise('SprintCamera', 'pickVideo', { limit: 0 }))?.files ?? []; }
  catch (err) { return alert(`Galériu sa nepodarilo otvoriť: ${err?.message ?? err}`); }
  const picked = kind;   // the switch can change while the clips wait their turn
  // in the order they were filmed (2026-12-01, Stanley: the list jumped up and down)
  files.sort((a, b) => (Number(a.recordedAt) || 0) - (Number(b.recordedAt) || 0));
  // drop jumps: all listed at once and read one after another (rsi-view enqueue)
  if (picked === 'rsi') return void await rsiView.enqueue(files);
  const pickedFor = athlete, rest = [];
  for (const [k, f] of files.entries()) {
    // background jumps are read one by one when listed, not all into memory here
    if (!['rozbeh', 'sprint', 'rsi'].includes(picked) && k > 0 && cloudReady()) { rest.push(f); continue; }
    let file;
    if (picked === 'rozbeh' && k === 0) trainProgress('Otváram rozbeh…');
    try {
      const blob = await (await fetch(globalThis.Capacitor.convertFileSrc(f.path))).blob();
      file = withPath(new File([blob], f.name || `video-${Date.now()}.mov`, { type: blob.type || 'video/quicktime', lastModified: f.recordedAt || Date.now() }), f.path);
    } catch (err) { trainProgress(`Video ${f.name ?? ''} sa nepodarilo otvoriť.`); continue; }
    // Sprint and RSI take one upload at a time and drop a second one while busy (2026-11-17: of
    // several drop jumps picked at once only the first was analysed), so each waits its turn.
    if (picked === 'rozbeh') { await uploadRozbeh(file, k > 0); continue; }
    if (picked === 'sprint' || picked === 'rsi') {
      const view = picked === 'sprint' ? sprintView : rsiView;
      while (view.busy()) await new Promise(r => setTimeout(r, 500));
      // only the first clip opens its screen: the next ones wait in the list, so the video being
      // watched is not swapped for the next upload (2026-11-17)
      inBatch = k > 0;
      try { await (picked === 'sprint' ? view.upload(file, null, null, null, false, inBatch) : view.analyze(file, null, null, inBatch)); } finally { inBatch = false; }
    } else {
      const run = runId + 1;
      analyzeFile(file);
      if (k < files.length - 1 && !cloudReady()) await onItsWay(run);
    }
  }
  if (rest.length) {
    for (const f of rest) background.set(`wait:${f.name}:${f.size}`, null);   // counted from the start
    bgStatus();
    // every waiting clip is stored and listed first, so it still goes out if iOS closes the app
    const ready = [];
    // a stored clip leaves memory until its turn: a big batch held every video in memory at once
    for (const f of rest) {
      let file = null;
      try { const blob = await (await fetch(globalThis.Capacitor.convertFileSrc(f.path))).blob(); file = withPath(new File([blob], f.name || `video-${Date.now()}.mov`, { type: blob.type || 'video/quicktime', lastModified: f.recordedAt || Date.now() }), f.path); }
      catch { bgStatus(`Video ${f.name ?? ''} sa nepodarilo otvoriť.`); }
      const w = file && await waitInBackground(file, pickedFor);
      background.delete(`wait:${f.name}:${f.size}`);
      // stored and listed: the clip leaves memory until its turn and is read again from the picked file
      if (w) { w.path = f.path; w.name = file.name; w.recordedAt = f.recordedAt; w.file = null; background.set(w.id, null); ready.push(w); }
    }
    bgStatus();
    await runQueue(ready);
  }
}
// Two background jumps at a time from a list of stored, listed clips.
// All of them go to the server at once and wait in its queue (2026-11-19: two at a time, the rest
// waited on a locked phone while the server sat idle).
async function runQueue(list) {
  const worker = async () => {
    for (let w; (w = list.shift());) {
      background.delete(w.id);
      let file = w.file;
      if (!file && w.path) {
        try { const blob = await (await fetch(globalThis.Capacitor.convertFileSrc(w.path))).blob(); file = withPath(new File([blob], w.name || 'video.mov', { type: blob.type || 'video/quicktime', lastModified: w.recordedAt || Date.now() }), w.path); }
        catch { bgStatus(`Video ${w.name ?? ''} sa nepodarilo otvoriť.`); continue; }
      }
      await cloudJumpInBackground(file, w.clip, w.athlete);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, list.length) }, worker));
}
// The screen stays on while anything is on its way, so iOS does not pause the app mid-upload.
let awake = false;
function keepAwakeWhileBusy() {
  // RSI and sprint too (2026-11-25: two drop-jump clips picked together took 5 min, the first upload
  // stood 2 min and the second waited 1.5 min in line: the phone locked itself mid-upload, while
  // the server needed 25 s for each), and a gallery batch until its last clip has gone out
  const busy = background.size > 0 || picking > 0 || rsiView.busy() || sprintView.busy()
    || rozbehView.busy() || rozbehView.records().some(r => r.pending);
  if (busy === awake) return;
  awake = busy;
  globalThis.Capacitor?.nativePromise?.('SprintCamera', 'keepAwake', { on: busy }).catch(() => {});
}
setInterval(keepAwakeWhileBusy, 3000);
// A jump that never takes the screen (a batch past its first clip): read the clip, store it on the
// phone and list it as waiting. null when it can't be analysed.
async function waitInBackground(file, a) {
  let r;
  try { r = await inspectClip(file, mb); } catch { bgStatus(`Video ${file.name} sa nedá prečítať.`); return null; }
  r.input.dispose?.();
  if (r.verdict === VERDICT.RENDERED) { bgStatus(`${file.name}: video má len ${fmt(r.timing.fpsFromGap, 0)} fps, skok potrebuje spomalené.`); return null; }
  const clip = { file: { name: file.name, size: file.size }, recordedAt: r.tags.creationTime || null, duration: r.timing?.duration ?? null };
  const id = hist.attemptId(a, clip.file);
  bgSet(id, { athlete: a, clip, at: Date.parse(clip.recordedAt) || Date.now(), stage: 'čaká v rade', error: false });
  try { await hist.storeClip(id, file); } catch { /* the upload still goes; only a resume needs the stored clip */ }
  bgJobs.add({ id, athlete: a, clip, jobId: null });
  return { id, file, clip, athlete: a };
}
async function cloudJumpInBackground(file, clip, a) {
  const id = hist.attemptId(a, clip.file), ctx = { id, athlete: a, file, clip };
  bgSet(id, { athlete: a, clip, at: Date.parse(clip.recordedAt) || Date.now(), stage: 'posiela sa', error: false });
  try { await hist.storeClip(id, file); } catch { /* only a resume needs it */ }
  const who = ATHLETES[a], athletes = await roster();
  const fl = filmedRuns.get(clip?.file?.name) ?? null;
  await followBackground(ctx, opts => analyzeInCloud(file, { sex: who.sex, name: who.name, height: who.height, history: athletes.find(x => x.id === a)?.history ?? [], athletes, split: runSplit(fl), who: fl?.who ?? null, ...opts }));
}
// A background jump from its job to the history: the numbers are saved as soon as the server has
// them, and the coaching text lands on the saved jump when it comes (it is written on its own
// container since 2026-11-19, so it can be a minute or two behind). start(opts) is the upload or
// the resume of a job; opts carries onJob, onProgress and onResult.
async function followBackground(ctx, start) {
  const { id, athlete: a } = ctx;
  background.set(id, ctx);
  bgStatus();
  let jobId = null, saving = null;
  const saveOnce = result => (saving ??= saveNumbers(ctx, result, jobId));
  try {
    const out = await start({
      onJob: j => { jobId = j; bgJobs.add({ id, athlete: a, clip: ctx.clip, jobId: j }); bgSet(id, { stage: 'čaká na server' }); },
      onProgress: q => { if (!saving) bgSet(id, { stage: q?.stage === 'queued' ? 'čaká na server' : 'server počíta', progress: q ?? null }); },
      onResult: ({ result }) => { saveOnce(result); },
    });
    const t = await saveOnce(out?.result);
    if (t) await landCoach(t, out?.coach ?? null);
  } catch (e) {
    console.warn('Background jump failed', e);
    const t = saving ? await saving : null;
    if (t) await landCoach(t, null);
    else bgSet(id, { stage: 'nepodarilo sa · ťukni a skús znova', error: true });
  } finally {
    background.delete(id);
    // a failed one is kept with its stored clip, so its row is there after a restart and it goes again
    // by itself once the server has changed (resumeBackground)
    const s = bgState.get(id);
    if (s?.error) bgJobs.add({ id, athlete: s.athlete ?? a, clip: ctx.clip, jobId: null, failed: true, srv: SERVER_REV, at: Date.now() });
    else bgJobs.drop(id);
    bgStatus();
  }
}
// The numbers of a background jump saved as an attempt, its coaching still to come. null when no
// jump came out: the row stays, with its stored clip, so it can be tried again.
async function saveNumbers(ctx, result, jobId) {
  // the server's reading, else the chip heard while filming, else the guess (who-check.js)
  const a = pickAthlete({ serverWho: result?.who?.id ?? null, runWho: chipOwner(filmedRuns.get(ctx.clip?.file?.name), CHIPS, athleteIds), guess: ctx.athlete, ids: athleteIds }), who = ATHLETES[a];
  let j = result && !result.error ? analyzeJump(result, who.sex, result.ts ?? null, { height: who.height, takeoffFoot: who.takeoffFoot, pb: profiles[a].pb, sideLam: who.sideLam ?? null }) : { error: 'no result' };
  await refreshRunOwner();
  const fl = jumpRun(ctx.clip, a, takeoffTime(j, result, result?.ts), hist.attemptId(a, ctx.clip.file)), split = runSplit(fl);
  if (split) runOwner.set(fl.key, hist.attemptId(a, ctx.clip.file));
  if (split) j = analyzeJump(result, who.sex, result.ts ?? null, { height: who.height, takeoffFoot: who.takeoffFoot, pb: profiles[a].pb, split, legs: runLegs(fl), sideLam: who.sideLam ?? null });
  // the row says whose it is by the reading too, and a retry goes under that name
  if (j.error) { bgSet(ctx.id, { athlete: a, stage: 'skok sa nenašiel · ťukni a skús znova', error: true }); return null; }
  j.coach = null;
  if (split) { j.split = split; j.runKey = fl.key; }   // Freelap's time stands like a typed one, with its run
  scoreJump(j, a, hist.attemptId(a, ctx.clip.file));
  const rec = hist.attemptRecord(j, { athlete: a, ...ctx.clip });
  rec.algo = JUMP_ALGO;
  if (split) rec.runKey = fl.key;
  rec.serverWho = result?.who?.id ?? null;   // whom the server saw (who-check.js)
  // A re-analysis keeps what was typed for this jump (feel, run-up steps, the tape); the hand-moved
  // contacts go, since redoing the reading is the point (2026-11-23, "Znovu analyzovať").
  const old = await hist.getAttempt(rec.id);
  for (const k of ['feel', 'runup', 'measured', 'tapeFrom']) if (old?.[k] != null && rec[k] == null) { rec[k] = old[k]; rec.jump[k] = old[k]; }
  rec.coachPending = true;
  rec.coachJob = jobId;
  await hist.saveAttempt(rec, { clip: ctx.file, pose: result });
  if (rec.id !== ctx.id) hist.dropIfOrphan(ctx.id);
  await dropTwins(rec);
  const watched = bgWatch === ctx.id;
  bgDone(ctx.id);
  if (watched) { bgWatchStop(); if (tab === 'detail') openAttempt(rec.id); }
  renderLists();
  bgStatus(`Skok (${who.name}) je hotový.`);
  return { id: rec.id, athlete: a, jump: j, job: jobId, saved: Promise.resolve() };
}
// Rows for jumps on their way, in Tréning and História like sprint's and RSI's: one per clip,
// saying where it is. A failed one stays with "skúsiť znova" instead of vanishing.
const bgState = new Map();   // clip id -> { id, athlete, clip, at, stage, error }
let feedTimer = null;
const feedSoon = () => { clearTimeout(feedTimer); feedTimer = setTimeout(refreshFeeds, 250); };
function bgSet(id, patch) { bgState.set(id, { ...(bgState.get(id) ?? { id, added: Date.now() }), ...patch }); feedSoon(); if (bgWatch === id) drawBgWatch(); }
// The screen of a background jump on its way: its video and the analysis steps, live; when the numbers
// are saved it becomes the jump's own result.
function bgWatchStop() { bgWatch = null; if (bgWatchUrl) URL.revokeObjectURL(bgWatchUrl); bgWatchUrl = null; bgWatchVid = null; }
function drawBgWatch() {
  const id = bgWatch, s = id && bgState.get(id), el = $('bgjump');
  if (!s) return;
  const q = s.progress, pct = q?.total ? Math.min(100, Math.round((100 * q.done) / q.total)) : null;
  const stage = q?.stage && q.stage !== 'queued' ? (STAGES[q.stage] ?? q.stage) : s.stage;
  const d = new Date(Date.parse(s.clip?.recordedAt) || s.added);
  const steps = analysisSteps({ stage: /posiela|nahr/i.test(s.stage) ? 'Nahrávam video' : stage, pct, error: s.error ? s.stage : null,
    find: 'Hľadám postavu a fázy skoku', result: 'Fázy, uhly, rýchlosť, rada', note: 'Výsledok sa otvorí sám, keď rozbor dobehne.' });
  if (bgWatchVid !== id) {
    bgWatchVid = id;
    el.innerHTML = `<div class="card"><h2>Skok · ${esc(ATHLETES[s.athlete]?.name ?? '')}<small>${d.getDate()}. ${d.getMonth() + 1}. ${d.toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })}</small></h2>
      <div class="sp-vbox bg-vid"><p class="note">Načítavam video…</p></div></div><div class="card" id="bg-steps"></div>`;
    hist.loadClip(id).then(blob => {
      if (bgWatch !== id || !blob) return;
      bgWatchUrl = URL.createObjectURL(blob);
      const box = el.querySelector('.bg-vid');
      if (box) box.innerHTML = `<video src="${bgWatchUrl}" controls playsinline muted preload="metadata"></video>`;
    }).catch(() => {});
  }
  const st = $('bg-steps');
  if (st) st.innerHTML = steps;
}
if (['localhost', '127.0.0.1'].includes(location.hostname)) window.__bgSet = (id, patch) => bgSet(id, patch);   // localhost only: a background jump for testing its screen
function bgDone(id) { bgState.delete(id); feedSoon(); }
function bgRows() {
  return [...bgState.values()].filter(s => s.clip).map(s => ({
    // listed at the upload, so it shows under Dnes while it is on its way (the saved jump then
    // sits on the day it was filmed)
    kind: 'skok', id: `bg:${s.id}`, who: s.athlete, at: s.added,
    title: `Skok · ${s.clip.file.name}`, sub: s.stage, value: s.error ? '!' : '…', valueSub: s.error ? 'znova' : '',
  }));
}
async function bgTap(id) {
  const s = bgState.get(id);
  // on its way: its screen with the video and where the analysis is (2026-12-01, Stanley: "keď naň
  // kliknem, mal by sa dať otvoriť a vidieť priebeh analýzy")
  if (s && !s.error) return openDetail('bgjump', id);
  if (!s?.error || background.has(id)) return;
  const file = cloudReady() ? await hist.loadOriginal(id) : null;
  if (!file) { bgSet(id, { stage: 'video sa v telefóne nenašlo, nahraj ho znova' }); return; }
  bgSet(id, { stage: 'posiela sa', error: false });
  await runQueue([{ id, file, clip: s.clip, athlete: s.athlete }]);
}
// Background jumps in flight, kept so they finish after iOS closed the app: a batch of ten waits
// up to 25 min for the server, longer than the phone stays awake.
const BG_KEY = 'jump.bg';
const bgJobs = {
  list() { try { return JSON.parse(localStorage.getItem(BG_KEY)) || []; } catch { return []; } },
  write(l) { try { localStorage.setItem(BG_KEY, JSON.stringify(l)); } catch { /* storage blocked: no resume */ } },
  add(e) { this.write([...this.list().filter(x => x.id !== e.id), e]); },
  drop(id) { this.write(this.list().filter(x => x.id !== id)); },
};
async function resumeBackground() {
  const waiting = [], failed = [];
  for (const e of bgJobs.list()) {
    if (background.has(e.id)) continue;
    if (e.failed) { failed.push(e); continue; }
    if (!e.jobId) {   // never sent: send it now from the stored clip
      const file = cloudReady() ? await hist.loadOriginal(e.id) : null;
      if (file) { background.set(e.id, null); waiting.push({ id: e.id, file, clip: e.clip, athlete: e.athlete }); } else bgJobs.drop(e.id);
      continue;
    }
    const job = cloudReady() ? pendingCloudJob(e.jobId) : null;
    const file = job ? await hist.loadOriginal(e.id) : null;
    if (!file) { bgJobs.drop(e.id); hist.dropIfOrphan(e.id); continue; }
    const ctx = { id: e.id, athlete: e.athlete, file, clip: e.clip };
    bgSet(e.id, { athlete: e.athlete, clip: e.clip, at: Date.parse(e.clip?.recordedAt) || Date.now(), stage: 'server počíta', error: false });
    followBackground(ctx, opts => resumeCloudJob(e.jobId, opts));
  }
  for (const w of waiting) bgSet(w.id, { athlete: w.athlete, clip: w.clip, at: Date.parse(w.clip?.recordedAt) || Date.now(), stage: 'čaká v rade', error: false });
  if (waiting.length) { bgStatus(); runQueue(waiting); }
  // Failed jumps: their rows come back, and one that failed under an older server goes again from its
  // stored clip, once, while his finger is off the screen (2026-12-04, Stanley: "len otvorím appku a
  // všetko sa prepočíta správne"). Kept two weeks.
  for (const e of failed) {
    const file = await hist.loadOriginal(e.id).catch(() => null);
    if (!file || Date.now() - (e.at ?? 0) > 14 * 86400_000) { bgJobs.drop(e.id); if (file) hist.dropIfOrphan(e.id); continue; }
    bgSet(e.id, { athlete: e.athlete, clip: e.clip, at: Date.parse(e.clip?.recordedAt) || Date.now(), stage: 'nepodarilo sa · ťukni a skús znova', error: true });
  }
  if (!cloudReady()) return;
  for (const e of failed.filter(x => (x.srv ?? 0) < SERVER_REV)) {
    await whenIdle();
    const s = bgState.get(e.id);
    if (!s?.error || background.has(e.id)) continue;
    const file = await hist.loadOriginal(e.id).catch(() => null);
    if (!file) continue;
    bgJobs.add({ ...e, srv: SERVER_REV });
    bgSet(e.id, { stage: 'posiela sa znova', error: false });
    runQueue([{ id: e.id, file, clip: e.clip, athlete: e.athlete }]);
  }
}
// Until jump run `run` is uploading (it can then finish in the background) or is over.
async function onItsWay(run) {
  for (let t = 0; t < 600; t++) {
    if (run !== runId || (detachable && abort) || !isBusy && t > 3) return;
    await new Promise(r => setTimeout(r, 200));
  }
}

$('file').addEventListener('change', e => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  if (kind === 'sprint') sprintView.upload(f);
  else if (kind === 'rozbeh') uploadRozbeh(f);
  else if (kind === 'rsi') rsiView.analyze(f);
  else analyzeFile(f);
});
drawKind(); drawWho(); drawFreelapMini(); refreshFeeds();

renderLists();
resumeCoaches();
resumeHeld().finally(() => sweepTwins());
resumeBackground();
rozbehView.resume();

function summaryOf(r) {
  const t = r.timing;
  return {
    app: APP_VERSION, verdict: r.verdict, file: r.file, container: r.container, codec: r.codecString ?? r.codec,
    size: `${r.width}x${r.height}`, rotation: r.rotation, fps: +fmt(t.fpsFromGap, 2), fpsSpan: +fmt(t.fpsFromSpan, 2),
    frames: t.frames, duration: +fmt(t.duration, 3), gapMs: [+fmt(t.minGapMs, 2), +fmt(t.medianGapMs, 2), +fmt(t.maxGapMs, 2)],
    irregularGaps: t.irregularGaps, keyframes: t.keyframes, maxGop: t.maxGop, reordering: t.hasReordering,
    canDecode: r.canDecode, readMs: Math.round(r.readMs), firstFrameMs: r.firstFrameMs && Math.round(r.firstFrameMs),
    playerStats: player?.src.stats, decodeError: r.decodeError, tags: r.tags, ua: navigator.userAgent,
  };
}

// ---------- Opýtaj sa: a chat about the jump on screen ----------
// The server sees this jump (numbers against the norms, the O koľko ďalej card, the earlier jumps)
// plus a digest of the athletes' own notes (server/chat.py). The conversation is kept on the attempt.
let chat = { id: null, kind: 'jump', messages: [], busy: false };
const n2 = (v, d = 2) => (Number.isFinite(v) ? Number(v).toFixed(d).replace('.', ',') : null);
async function chatContext() {
  const a = resultAthlete ?? athlete, who = ATHLETES[a];
  const wi = whatIf(jump, who.sex, { height: who.height, topTen: topTenOf(a) });
  const shown = (jump.metrics ?? []).filter(m => m.status !== 'hidden' && Number.isFinite(m.value))
    .map(m => ({ key: m.key, label: m.label, value: +Number(m.value).toFixed(2), unit: m.unit, norm: m.norm, status: m.status }));
  const past = (await hist.listAttempts(a)).filter(r => r.id !== resultId).slice(0, 6).map(r => ({
    date: (r.recordedAt || r.analysedAt || '').slice(0, 10), score: Number.isFinite(r.score) ? Math.round(r.score) : null,
    runup: r.runup ?? null, measured: r.measured ?? null, cue: r.cue ?? null,
  }));
  return {
    athlete: who.name, sex: who.sex, heightCm: who.height, pb: profiles[a]?.pb ?? null, goal: who.goal ?? null,
    recordedAt: currentClip?.recordedAt ?? null, runupSteps: jump.runup ?? null, measuredLength: jump.measured ?? null, split1to11: jump.split ?? jump.speed?.split1to11 ?? null,
    score: Number.isFinite(jump.score?.score) ? Math.round(jump.score.score) : null, mainPoint: els.pickTake ?? jump.coach?.take ?? null,
    metrics: shown,
    whatIf: (wi?.items ?? []).map(x => ({ fault: x.title, metric: x.label, now: x.now, norm: x.target, unit: x.unit, cmTotal: x.total?.map(v => Math.round(v * 100)) ?? null, cue: x.cue,
      effects: x.effects.map(e => ({ what: e.label, change: e.value, cm: e.cm?.map(v => Math.round(v * 100)) ?? null })) })),
    earlierJumps: past,
  };
}
function chatSuggestions() {
  if (chat.thread && loadThreads().find(t => t.id === chat.id)?.focus) {
    const k = loadThreads().find(t => t.id === chat.id).focus.kind;
    if (k === 'rsi') return ['Zhodnoť tento cvik', 'Ako je to oproti predošlým?', 'Čo zlepšiť na odraze?'];
    return k === 'skok' ? ['Zhodnoť tento skok', 'Čo by mi najviac pridalo?', 'Ako je to oproti predošlým?']
      : ['Zhodnoť tento ' + (k === 'rozbeh' || /rozbeh/.test(loadThreads().find(t => t.id === chat.id).focus.label) ? 'rozbeh' : 'beh'), 'Kde zrýchľujem a kde držím?', 'Ako je to oproti predošlým?'];
  }
  if (chat.kind === 'session') return ['Zhodnoť celý tréning a porovnaj ho s predošlými.', 'Ako sme na tom oproti minulým tréningom?', 'Čo na budúci tréning?'];
  if (chat.kind === 'sprint') {
    const c = sprintView.contextOf(chat.id)?.ctx, t = c?.tens ?? [], out = [];
    if (t.length >= 2 && t[1].time > t[0].time + 0.015) out.push('Prečo bola druhá desiatka pomalšia?');
    if (c?.sides?.l?.n >= 2 && c?.sides?.r?.n >= 2 && Math.abs(c.sides.r.flight - c.sides.l.flight) >= 0.015) out.push('Čo s rozdielom ľavá a pravá?');
    if (c?.looks?.aheadCm != null) out.push('Ako vyzerá môj dopad?');
    return [...out.slice(0, 2), 'Zlepšujem sa?'];
  }
  const wi = whatIf(jump, ATHLETES[resultAthlete ?? athlete].sex, { height: ATHLETES[resultAthlete ?? athlete].height, topTen: topTenOf(resultAthlete ?? athlete) });
  const Q = { speedLow: 'Ako prísť do dosky rýchlejšie?', flat: 'Ako na strmší odraz?', steep: 'Ako na plochší odraz?', hipDropHigh: 'Čo s bokmi v predposlednom?',
    sitting: 'Ako prebehnúť predposledný?', longContact: 'Ako byť kratšie na doske?', overReach: 'Ako nenaťahovať posledný krok?', landing: 'Ako na lepší doskok?' };
  const s = (wi?.items ?? []).slice(0, 2).map(x => Q[x.id] ?? `Čo s tým: ${x.title.toLowerCase()}?`);
  return [...s, 'Zlepšujem sa?'];
}
// The answer's light markdown: **bold**, the cue in „…“, paragraphs; anything else stays text.
// The chat reads like Claude (2026-12-01 design): answers as text with a small mark, lists, tables and
// links rendered (md.js), the reply shown while it is written, with what it is doing (web, agents).
function drawChat() {
  const list = $('ch-list');
  const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 160;
  const count = list.querySelectorAll('.msg').length;
  const bot = html => `<div class="msg bot"><span class="bot-av" aria-hidden="true">✦</span><div class="bot-body">${html}</div></div>`;
  const p = chat.partial;
  const live = !chat.busy ? '' : p?.text ? bot(`${md(p.text)}${p.status ? `<p class="thinking">${esc(p.status)}</p>` : '<span class="caret"></span>'}`)
    : bot(`<p class="thinking">${esc(p?.status || 'Premýšľam…')}</p>`);
  list.innerHTML = chat.messages.map(m => (m.role === 'user' ? `<div class="msg me">${esc(m.text)}</div>` : bot(md(m.text)))).join('')
    + live + (chat.error ? `<p class="banner bad">${esc(chat.error)}</p>` : '');
  $('ch-sugg').innerHTML = chat.messages.length ? '' : chatSuggestions().map(q => `<button type="button" data-q="${esc(q)}">${esc(q)}</button>`).join('');
  $('ch-input').disabled = chat.busy && !chat.thread;
  // follow the reply only when the page is at its end or a new message came (reading higher up stays put)
  if (atEnd || list.querySelectorAll('.msg').length !== count) list.lastElementChild?.scrollIntoView({ block: 'end' });
}
// The same chat about a sprint run: its 10s, steps, the foot from the side, left and right, the
// advice and the athlete's earlier runs (sprint-view.js contextOf); kept on the run.
function openSprintChat(id) {
  const c = sprintView.contextOf(id);
  if (!c) return;
  if (!(chat?.id === id && chat.busy)) chat = { id, kind: 'sprint', messages: sprintView.chatOf(id), busy: false, error: null };
  const d = new Date(c.rec.at);
  $('ch-sub').textContent = `${c.ctx.athlete ?? ''} · šprint ${d.getDate()}. ${d.getMonth() + 1}. ${d.toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })}`;
  const bits = [c.ctx.freelap ? `Freelap ${n2(c.ctx.freelap.lap)} s` : null, c.ctx.run?.freq ? `${n2(c.ctx.run.freq)} kr/s` : null, c.ctx.run?.contact ? `zem ${n2(c.ctx.run.contact, 3)} s` : null].filter(Boolean);
  $('ch-ctx').innerHTML = `Vidí tento beh${bits.length ? `: <b>${esc(bits.join(' · '))}</b>` : ''}, každý krok, tvoje predošlé behy a tvoje poznámky.`;
  chatBack = 'detail';
  showTab('chat');
  drawChat();
}
// ---------- Chat: its own tab (Stanley, 2026-11-29) ----------
// "Chatbot má mať vlastný tab a má tam byť aj história ... viem začať nový chat alebo pokračovať v starom
// a povedať mu čo chcem". A chat sees one training day whole (every jump, sprint, run-up, drop jump and
// Freelap time of both athletes, session-ctx.js) and the earlier days; the day can be changed. The
// answer is made on the server and fetched whenever the app is open (askStart / askResult), so closing
// the app doesn't lose it. Chats are kept on the phone, newest first.
const CHATS = 'jump.chats', SESSION_CHATS = 'jump.session.chats';
const loadThreads = () => { try { return JSON.parse(localStorage.getItem(CHATS) || '[]'); } catch { return []; } };
const saveThreads = l => { try { localStorage.setItem(CHATS, JSON.stringify(l.slice(0, 60))); } catch { /* storage full: the chat still works */ } };
const putThread = t => { const l = loadThreads().filter(x => x.id !== t.id); l.unshift({ ...t, updated: Date.now() }); saveThreads(l); };
// the training reviews of 0.40 (one per day) become chats of the list, once
(() => {
  try {
    const old = JSON.parse(localStorage.getItem(SESSION_CHATS) || 'null');
    if (!old) return;
    const l = loadThreads();
    for (const [day, messages] of Object.entries(old)) if (messages?.length && !l.some(t => t.id === `day-${day}`)) l.push({ id: `day-${day}`, day, title: `Hodnotenie tréningu ${dayLabel(day)}`, created: Date.parse(`${day}T20:00:00`), updated: Date.parse(`${day}T20:00:00`), messages });
    l.sort((x, y) => (y.updated ?? 0) - (x.updated ?? 0));
    saveThreads(l); localStorage.removeItem(SESSION_CHATS);
  } catch { /* nothing to move */ }
})();
function dayLabel(day) { const d = new Date(`${day}T12:00:00`); return `${d.getDate()}. ${d.getMonth() + 1}.`; }
async function trainingDays() {
  return [...new Set((await feedItems()).map(it => new Date(it.at).toLocaleDateString('sv-SE')))].sort().reverse();
}
async function drawThreads() {
  const l = loadThreads();
  $('ch-threads').innerHTML = l.length ? l.map(t => {
    const last = t.messages.at(-1);
    const sub = t.pending ? '◌ odpoveď sa píše…' : t.error ? `⚠ ${t.error}` : last ? `${last.role === 'user' ? 'Ty: ' : ''}${last.text.replace(/\s+/g, ' ').slice(0, 70)}` : 'prázdny';
    return `<button class="feed-item ch-thread" data-thread="${esc(t.id)}"><span class="feed-ic">✦</span><span class="feed-t"><b>${esc(t.title || 'Nový chat')}</b><small>${esc(sub)}</small></span><span class="feed-v"><small>${esc(dayLabel(new Date(t.updated ?? t.created).toLocaleDateString('sv-SE')))}</small></span></button>`;
  }).join('') : '<p class="note">Zatiaľ žiadny chat. Začni nový a napíš, čo chceš vedieť: zhodnotiť tréning, porovnať s minulými, čo ďalej.</p>';
}
let chatBack = 'result';
async function openThread(id) {
  const t = loadThreads().find(x => x.id === id);
  if (!t) return;
  if (!(chat?.id === id && chat.busy)) chat = { id, kind: 'session', day: t.day, messages: t.messages, busy: !!t.pending, error: t.error ?? null, thread: true };
  $('ch-title').textContent = t.title || 'Nový chat';
  $('ch-sub').textContent = '';
  const days = await trainingDays();
  if (!days.includes(t.day)) days.unshift(t.day);
  if (t.focus) $('ch-ctx').innerHTML = `Vidí <b>${esc(t.focus.label)}</b> so všetkými číslami, celý ten tréning, predošlé tréningy a tvoje poznámky.`;
  else $('ch-ctx').innerHTML = `Vidí tréning <select id="ch-day" aria-label="Tréning">${days.slice(0, 30).map(d => `<option value="${d}"${d === t.day ? ' selected' : ''}>${new Date(`${d}T12:00:00`).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric' })}</option>`).join('')}</select> celý, predošlé tréningy a tvoje poznámky.`;
  chatBack = 'chats';
  showTab('chat');
  drawChat();
  if (t.pending) pollThread(t.id);
}
async function newThread(day = null, ask = null) {
  const d = day ?? (await trainingDays())[0] ?? new Date().toLocaleDateString('sv-SE');
  const t = { id: `c${Date.now()}`, day: d, title: '', created: Date.now(), messages: [] };
  putThread(t);
  await openThread(t.id);
  if (ask) sendChat(ask);
}
$('ch-new').addEventListener('click', () => newThread());
document.addEventListener('click', e => { const b = e.target.closest('[data-thread]'); if (b) openThread(b.dataset.thread); });
document.addEventListener('change', e => {
  if (e.target.id !== 'ch-day' || !chat?.thread) return;
  const t = loadThreads().find(x => x.id === chat.id);
  if (t) { t.day = chat.day = e.target.value; putThread(t); }
});
// "Zhodnotiť tréning" on a day: that day's review chat, made and asked the first time
function sessionButton(items, day) {
  const n = items.filter(it => new Date(it.at).toLocaleDateString('sv-SE') === day).length;
  if (!n || !cloudReady()) return '';
  const had = loadThreads().some(t => t.id === `day-${day}` && t.messages.length);
  return `<button class="day-act" data-session="${esc(day)}"><span>✦</span>${had ? 'Hodnotenie tréningu' : 'Zhodnotiť tréning'}</button>`;
}
async function openSessionChat(day) {
  const id = `day-${day}`;
  if (!loadThreads().some(t => t.id === id)) putThread({ id, day, title: `Hodnotenie tréningu ${dayLabel(day)}`, created: Date.now(), messages: [] });
  await openThread(id);
  if (!chat.messages.length && !chat.busy) sendChat('Zhodnoť celý tréning a porovnaj ho s predošlými.');
}
async function sessionCtx(day, max = 110000) {
  const items = await feedItems();
  const attempts = (await Promise.all(Object.keys(ATHLETES).map(a => hist.listAttempts(a)))).flat();
  return fitContext(sessionContext(day, { items, attempts, views: { sprint: sprintView, rozbeh: rozbehView, rsi: rsiView, freelap: freelapView }, athletes: ATHLETES, profiles }), max);
}
// "Opýtaj sa Claude" on a run, a run-up or a jump: a chat of the Chat tab about that one, with its own
// numbers in full, its training day and the earlier ones around it. One chat per record, reopened.
async function openFocusChat(kind, id) {
  const it = (await feedItems()).find(x => x.id === id && (x.kind === kind || kind === 'sprint'));
  if (!it) return;
  const tid = `f-${kind}-${id}`, day = new Date(it.at).toLocaleDateString('sv-SE');
  const hm = new Date(it.at).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' });
  if (!loadThreads().some(t => t.id === tid)) putThread({ id: tid, day, title: `${it.title} · ${dayLabel(day)} ${hm}`, created: Date.now(), messages: [], focus: { kind, id, label: `${it.title} o ${hm}` } });
  await openThread(tid);
  chatBack = kind === 'skok' ? 'result' : 'detail';   // back to the screen it was asked from
}
function focusData(f) {
  try {
    if (f.kind === 'sprint') return sprintView.contextOf(f.id)?.ctx ?? null;
    if (f.kind === 'rozbeh') return rozbehView.contextOf(f.id) ?? null;
    if (f.kind === 'rsi') return rsiView.contextOf(f.id) ?? null;
    if (f.kind === 'skok' && f.id === resultId && jump && !jump.error) return chatContext();
  } catch { /* the day's row still has its numbers */ }
  return null;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-session]'); if (b) openSessionChat(b.dataset.session); });
// A question of a chat: started on the server, its id kept on the chat, the answer fetched until it is
// there (also after the app was closed and opened again).
// Typing goes on while an answer is on its way (Stanley 2026-11-29: "keď píšem odpoveď a čakám, tak mám
// vedieť písať ďalšiu"): a message sent meanwhile waits in the chat and goes with the next question,
// the answer to the first one slotted in above it.
async function sendThread(text) {
  const c = chat, t = loadThreads().find(x => x.id === c.id) ?? { id: c.id, day: c.day, created: Date.now(), messages: [] };
  c.messages.push({ role: 'user', text });
  c.error = null;
  if (!t.title) { t.title = text.length > 42 ? `${text.slice(0, 40)}…` : text; $('ch-title').textContent = t.title; }
  t.messages = c.messages; t.error = null;
  putThread(t);
  drawChat();
  if (t.pending) return;   // waits for the answer on its way
  startThread(t.id);
}
async function startThread(id) {
  const t = loadThreads().find(x => x.id === id);
  if (!t || t.pending || t.messages.at(-1)?.role !== 'user') return;
  if (chat?.id === id) { chat.busy = true; if (tab === 'chat') drawChat(); }
  try {
    const ctx = await sessionCtx(t.day, t.focus ? 80000 : 110000);
    if (t.focus) ctx.vybranyZaznam = { co: t.focus.label, cisla: await focusData(t.focus) };
    if (t.focus && JSON.stringify(ctx).length > 115000) ctx.vybranyZaznam.cisla = null;   // under the server's limit; its row is in the day
    t.pending = { callId: await askStart(ctx, t.messages.slice(-12), { kind: 'session' }), text: t.messages.at(-1).text, at: Date.now(), upto: t.messages.length };
    const now = loadThreads().find(x => x.id === id);   // messages typed during the start stay
    if (now) t.messages = now.messages;
    putThread(t);
    pollThread(id);
  } catch (err) {
    failThread(id, err?.message || 'Odpoveď sa nepodarilo získať.', t.messages.at(-1)?.text);
  }
}
function failThread(id, msg, text) {
  const t = loadThreads().find(x => x.id === id);
  if (!t) return;
  // the question that failed goes back into the field; messages typed after it stay in the chat
  const at = t.pending?.upto ?? t.messages.length;
  if (t.messages[at - 1]?.role === 'user' && at === t.messages.length) t.messages.pop(); else text = '';
  t.pending = null; t.error = msg;
  if (chat?.id === id) chat.partial = null;
  putThread(t);
  if (chat?.id === id) { chat.messages = t.messages; chat.busy = false; chat.error = msg; if (tab === 'chat') { if (text && !$('ch-input').value) $('ch-input').value = text; drawChat(); } }
  if (tab === 'chats') drawThreads();
}
const polling = new Set();
async function pollThread(id) {
  if (polling.has(id)) return;
  polling.add(id);
  try {
    for (;;) {
      const t = loadThreads().find(x => x.id === id);
      if (!t?.pending) return;
      let r;
      try { r = await askResult(t.pending.callId); } catch { r = null; }   // offline for a moment: try again
      // the reply so far, while it is written
      if (r?.state === 'running' && chat?.id === id && (r.partial != null || r.status)) {
        const was = chat.partial;
        chat.partial = { text: r.partial || '', status: r.status || null };
        if (tab === 'chat' && (was?.text !== chat.partial.text || was?.status !== chat.partial.status)) drawChat();
      }
      if (r?.state === 'done') {
        if (chat?.id === id) chat.partial = null;
        t.messages.splice(t.pending.upto ?? t.messages.length, 0, { role: 'assistant', text: r.answer });
        t.pending = null; t.error = null;
        putThread(t);
        const more = t.messages.at(-1)?.role === 'user';   // typed while waiting: asked now
        if (chat?.id === id) { chat.messages = t.messages; chat.busy = more; chat.error = null; if (tab === 'chat') drawChat(); }
        if (tab === 'chats') drawThreads();
        if (more) setTimeout(() => startThread(id), 0);
        refreshFeeds();
        return;
      }
      if (r?.state === 'error') return failThread(id, r.detail || 'Odpoveď sa nepodarilo získať.', t.pending.text);
      if (Date.now() - t.pending.at > 10 * 60 * 1000) return failThread(id, 'Odpoveď neprišla, opýtaj sa znova.', t.pending.text);
      await new Promise(res => setTimeout(res, chat?.id === id && tab === 'chat' ? 900 : 2500));
    }
  } finally { polling.delete(id); }
}
// answers still on their way when the app opens or comes back to the front
const resumeThreads = () => { if (cloudReady()) for (const t of loadThreads()) if (t.pending) pollThread(t.id); };
setTimeout(resumeThreads, 1500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) resumeThreads(); });

async function openChat() {
  if (!jump || jump.error || !resultId) return;
  const rec = await hist.getAttempt(resultId);
  const who = ATHLETES[resultAthlete ?? athlete];
  chatBack = 'result';
  // an answer still on its way for this jump: keep that chat, don't drop the pending reply
  if (!(chat?.id === resultId && chat.busy)) chat = { id: resultId, kind: 'jump', messages: rec?.chat ?? [], busy: false, error: null };
  const d = new Date(rec?.recordedAt || rec?.analysedAt || Date.now());
  $('ch-sub').textContent = `${who.name} · skok ${d.getDate()}. ${d.getMonth() + 1}.${rec?.file ? ` · ${rec.file.replace(/\.[^.]+$/, '')}` : ''}`;
  const by = Object.fromEntries((jump.metrics ?? []).map(m => [m.key, m]));
  const bits = [['contactTO', 0, 'kontakt', 'ms'], ['takeoffAngle', 1, 'uhol', '°'], ['speedLast', 2, 'rýchlosť', 'm/s'], ['hipDrop', 1, 'boky', 'cm']]
    .filter(([k]) => by[k] && by[k].status !== 'hidden' && Number.isFinite(by[k].value)).map(([k, d2, l, u]) => `${l} ${n2(by[k].value, d2)}${u === '°' ? '°' : ` ${u}`}`);
  $('ch-ctx').innerHTML = `Vidí tento skok${bits.length ? `: <b>${esc(bits.join(' · '))}</b>` : ''}, kartu O koľko ďalej, tvoje predošlé skoky a tvoje poznámky.`;
  showTab('chat');
  drawChat();
}
async function sendChat(text) {
  text = String(text ?? '').trim();
  if (!text) return;
  if (chat.thread) return sendThread(text);
  if (chat.busy) return;
  // this chat object, also when the screen moves to another one meanwhile: a training's answer takes a
  // minute, and it is kept on the day even when the athlete has gone back to the list
  const c = chat, id = c.id;
  c.messages.push({ role: 'user', text });
  c.busy = true; c.error = null;
  drawChat();
  try {
    const ctx = c.kind === 'session' ? await sessionCtx(c.day) : c.kind === 'sprint' ? sprintView.contextOf(id)?.ctx : await chatContext();
    if (!ctx) throw new Error(c.kind === 'session' ? 'Tréning sa nenašiel.' : 'Tento beh sa nenašiel.');
    const answer = await askAboutJump(ctx, c.messages.slice(-12), { kind: c.kind });
    if (chat !== c && c.kind !== 'session') return;
    c.messages.push({ role: 'assistant', text: answer });
  } catch (err) {
    c.messages.pop();
    if (chat !== c) { c.busy = false; return; }
    c.error = err?.message || 'Odpoveď sa nepodarilo získať.';
    $('ch-input').value = text;
  }
  c.busy = false;
  if (chat === c) drawChat();
  if (c.kind === 'sprint') sprintView.saveChat(id, c.messages);
  else await hist.patchAttempt(id, { chat: c.messages.slice(-30) }).catch(() => {});
}
$('res-ask').addEventListener('click', () => { if (resultId) openFocusChat('skok', resultId); });
$('ch-form').addEventListener('submit', e => { e.preventDefault(); const v = $('ch-input').value; $('ch-input').value = ''; sendChat(v); });
$('ch-sugg').addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b) sendChat(b.dataset.q); });

// Test hooks: feed a clip or a saved pose result without the picker or the models.
window.__analyzeFile = analyzeFile;
window.__player = () => player;
window.__pose = () => pose;
window.__jump = () => jump;
window.__loadPose = result => { pose = result; cloudCoach = null; $('res-progress').classList.add('hidden'); showJump(); };
window.__analyzePose = (file, opts) => analyzePose(file, () => true, opts);
// Test hook: runs the cloud flow against a fake job ({ signal, onResult, onProgress }) => Promise.
window.__followCloud = start => followCloud(runId, start);
window.__sessionCtx = day => sessionCtx(day);   // test hook: the whole training's context
if (TABS.includes(window.__bootTab)) { tab = null; showTab(window.__bootTab); } // tapped before the app had loaded
// The app starts in a few hundred ms from the phone's own files, which made the splash a flicker.
// Keep it about a second from launch so it reads as a loading screen.
const splash = $('splash');
if (splash) setTimeout(() => { splash.classList.add('gone'); setTimeout(() => splash.remove(), 300); }, Math.max(0, 1000 - performance.now()));
// Saved jumps are read again with today's code from their stored pose, as Rozbeh does, so the list's
// scores follow every fix without opening each jump (2026-11-25, Stanley: "znovu dať analýzy by malo
// byť aj pri skokoch"). On the phone, from the stored pose: no server, no upload. Bumped with the reading.
const JUMP_ALGO = 14;   // 14 (2026-12-04): a jump whose flight the video doesn't show gets no total score (Miška 14:08 showed 96); 13 (2026-12-04): the same reading, run once more so the new progress line shows it; 12 (2026-12-04): a take-off named on a run-up step is dropped, dropped names take their "výbeh" along, a far step is never the board, no take-off clears old numbers (14:08, 14:19, 13:53); 11 (2026-12-04): a sand frame well before gravity's landing no longer pulls the landing to the tucked feet (Miška 14:43, flight 0,39 for 0,58 s); 10 (2026-12-04): the other foot down too soon before the first step leaves the start unseen; 9 (2026-12-04): a one-frame flicker at a gap no longer splits the step count; 8 (2026-12-04): a toe-off named with the foot in the air moved back (lateToeOff), camera-free take-off check with a following phone, left/right ± in step lengths; 7: 7 (2026-12-04): named take-off checked (left foot falls back), runway range gate, distance withheld without the board line, step count cut at the clip's start, pixel contact edges; 6: 6 (2026-12-04): the step count survives a leg-swap flicker (Miška's "2 kroky"); 5 (2026-12-01): a landing read on someone else after the take-off is left out; Freelap + flight estimates without the runway;  4 (2026-11-27): 1-11 m from the video's steps with the phone's angle; 3 (2026-11-25): last-step speed from the body scale without the runway; 2 (2026-11-25): the Let tile is the result, phases from 2 numbers; 1 (2026-11-25): one score, the board touchdown never moved later, Freelap at the take-off only
// The re-read shows on the Tréning screen (Stanley, 4 Dec 2026: "otvorím appku a nič nevidím že sa
// robí"): how far it is, then how many jumps it changed. Its line is cleared only while it is still its own.
let rereadNote = '';
function rereadSay(t) {
  const cur = $('train-progress')?.textContent || '';
  if (t || cur === rereadNote) trainProgress(t);
  rereadNote = t;
}
async function rereadJumps() {
  const lists = {};
  for (const a of Object.keys(ATHLETES)) lists[a] = (await hist.listAttempts(a)).filter(r => (r.algo ?? 0) < JUMP_ALGO && r.media?.pose);
  const total = Object.values(lists).reduce((n, l) => n + l.length, 0);
  let seen = 0, changed = 0;
  const differs = (o, j) => !!o?.error !== !!j?.error || o?.takeoff?.td !== j?.takeoff?.td || o?.timeline?.landingFrame !== j?.timeline?.landingFrame || Math.round(o?.score?.score ?? -1) !== Math.round(j?.score?.score ?? -1);
  if (total) rereadSay(`Prepočítavam uložené skoky novou verziou… 0/${total}`);
  for (const a of Object.keys(ATHLETES)) {
    const who = ATHLETES[a], list = lists[a];
    const done = [];
    // one that can't be read with today's code is marked too, or it was read again on every start
    const skip = r => hist.patchAttempt(r.id, { algo: JUMP_ALGO }).catch(() => {});
    for (const r of list) {
      await whenIdle();   // his taps first (4 Dec 2026)
      rereadSay(`Prepočítavam uložené skoky novou verziou… ${++seen}/${total}`);
      const p = await hist.loadPose(r.id);
      if (!p?.ts) { await skip(r); continue; }
      const old = r.jump ?? {};
      // a Freelap pairing that doesn't end at the take-off goes (0.34.1)
      let split = r.split ?? null, runKey = r.runKey ?? null;
      const run = runKey ? freelapView.runs().find(x => x.key === runKey) : null, t0 = Date.parse(r.recordedAt ?? '');
      if (run && Number.isFinite(t0) && Number.isFinite(p.ts?.[old.takeoff?.td]) && !runFits(run, t0 + p.ts[old.takeoff.td] * 1000)) { runOwner.delete(runKey); split = null; runKey = null; }
      let j;
      try { j = analyzeJump(p, who.sex, p.ts, { height: who.height, takeoffFoot: who.takeoffFoot, pb: profiles[a].pb, runup: r.runup ?? null, tape: r.measured ?? null, tapeFrom: r.tapeFrom ?? null, split, edges: old.edges ?? null,
        legs: pairedLegs({ runKey }, split), sideLam: who.sideLam ?? null }); } catch { await skip(r); continue; }
      // today's code finds no take-off where an older one did (2026-12-04, Stanley 13:53: a run-up step far
      // up the runway read as the board, score 37): the old numbers go, the row says so
      if (j.error) {
        if (!old.error && old.takeoff) { changed++; await hist.patchAttempt(r.id, { metrics: {}, score: null, phases: [], jump: { error: j.error }, algo: JUMP_ALGO }).catch(() => {}); }
        else await skip(r);
        continue;
      }
      const coach = coachFits(old.coach, j.metrics) || old.coach == null ? old.coach ?? null : coaching(j.metrics, who.sex, { name: who.name });
      Object.assign(j, { coach, feel: old.feel ?? r.feel ?? null, measured: r.measured ?? null, split, runKey, tapeFrom: r.tapeFrom ?? null, runup: r.runup ?? null, edges: old.edges ?? null });
      done.push({ r, j });
    }
    if (!done.length) continue;
    // each jump's result half against the athlete's other jumps, all read with today's code
    outcomeHist[a] = [...done.map(({ r, j }) => historyPoint({ id: r.id, ...hist.attemptNumbers(j), split: j.split })), ...outcomeHist[a].filter(h => !done.some(d => d.r.id === h.id))].filter(h => h.T != null);
    for (const { r, j } of done) {
      scoreJump(j, a, r.id);
      if (differs(r.jump, j)) changed++;
      await hist.patchAttempt(r.id, { ...hist.attemptNumbers(j), jump: j, split: j.split, runKey: j.runKey, algo: JUMP_ALGO }).catch(() => {});
    }
  }
  renderLists();
  if (!total) return;
  const msg = `Hotovo: ${total} ${total === 1 ? 'skok prepočítaný' : total < 5 ? 'skoky prepočítané' : 'skokov prepočítaných'}, ${changed ? `zmenené ${changed}` : 'nič sa nezmenilo'}.`;
  rereadSay(msg);
  setTimeout(() => { if (rereadNote === msg) rereadSay(''); }, 8000);
}
setTimeout(() => { rereadJumps().catch(e => console.warn('Re-reading saved jumps failed', e)); }, 2500);
window.__appReady = true; // index.html shows a red bar if this line is never reached
