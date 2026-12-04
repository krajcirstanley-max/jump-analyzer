// Attempt history per athlete. Metrics + the full jump object live in IndexedDB; the clip
// and pose keypoints live in OPFS (IndexedDB as a fallback), so reopening an attempt shows
// its replay without re-analysis.

import { fromWire } from './cloud.js';
import { sameFilm } from './dedupe.js';
import { sessions, skoky, dayLabel } from './sessions.js';
import { runupTable, FULL } from './analysis/runup.js';
import { scrubAttr } from './scrub.js';

const DB = 'jump-analyzer', STORE = 'attempts', BLOBS = 'blobs', DIR = 'attempts';
export const SCHEMA = 2;   // records without `schema` predate v1: numbers only, no replay

export const PHASE_LABELS = [
  ['pen', 'Predposledný'], ['plant', 'Plant'], ['toeoff', 'Odraz'], ['flight', 'Let'], ['landing', 'Dopad'],
];

let dbp = null;
function open() {
  return dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }).createIndex('athlete', 'athlete');
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbp = null; };
      resolve(db);
    };
    req.onerror = () => { dbp = null; reject(req.error); };
  });
}

async function tx(mode, fn, store = STORE) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);   // a missing key is undefined, not the request
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// ---------- records ----------

// One record per athlete + clip: re-analysing the same clip replaces it.
export const attemptId = (athlete, file) => `${athlete}:${file.name}:${file.size}`;

// The numbers a record keeps from a jump (also after the jump is judged again for its run-up).
export function attemptNumbers(jump) {
  return {
    metrics: Object.fromEntries(jump.metrics.map(m => [m.key, { v: m.value, s: m.status }])),
    score: typeof jump.score === 'number' ? jump.score : jump.score?.score ?? null,
    phases: (jump.phases ?? []).map(p => ({ id: p.id, score: p.score })),
  };
}

export function attemptRecord(jump, { athlete, file, recordedAt }) {
  const { metrics, score } = attemptNumbers(jump);
  const now = new Date().toISOString();
  return {
    schema: SCHEMA,
    id: attemptId(athlete, file),
    athlete, file: file.name, size: file.size, recordedAt: recordedAt || now, analysedAt: now,
    score, phases: (jump.phases ?? []).map(p => ({ id: p.id, score: p.score })),
    metrics, cue: jump.coach?.nextCue ?? null, feel: jump.feel ?? null, runup: jump.runup ?? null, measured: jump.measured ?? null, split: jump.split ?? null, tapeFrom: jump.tapeFrom ?? null,
    jump, media: { clip: null, pose: null },
  };
}

// Writes the record first so the result is safe even if the clip doesn't fit on the phone.
// Returns { ok, media: { clip, pose } }, each 'opfs', 'idb' or null.
export async function saveAttempt(rec, { clip, pose } = {}) {
  await mergeSameClip(rec);
  try {
    await tx('readwrite', s => s.put(cloneable(rec)));
  } catch (e) { console.warn('Attempt not saved', e); return { ok: false, media: {} }; }
  navigator.storage?.persist?.().catch(() => {});
  const media = { ...rec.media };
  if (pose) media.pose = await putMedia(rec.id, 'pose', poseBlob(pose));
  if (clip) { media.clip = await putMedia(rec.id, 'clip', clip); storeView(rec.id, clip); }
  if (await getAttempt(rec.id)) await patchAttempt(rec.id, { media });
  else await removeMedia(rec.id);          // deleted while the clip was being written
  return { ok: true, media };
}

function cloneable(rec) {
  try { structuredClone(rec); return rec; }
  catch { return JSON.parse(JSON.stringify(rec)); }
}

export async function getAttempt(id) {
  try { return (await tx('readonly', s => s.get(id))) ?? null; } catch { return null; }
}

export async function patchAttempt(id, patch) {
  try {
    await tx('readwrite', s => {
      const g = s.get(id);
      g.onsuccess = () => { if (g.result) s.put({ ...g.result, ...patch }); };
    });
    return true;
  } catch { return false; }
}

// Coaching lands after the numbers. `job` guards against a re-analysis of the same clip
// having replaced the record in the meantime.
export async function setCoach(id, coach, job = null) {
  try {
    await tx('readwrite', s => {
      const g = s.get(id);
      g.onsuccess = () => {
        const r = g.result;
        if (!r || (r.coachJob ?? null) !== job) return;
        s.put({ ...r, jump: { ...r.jump, coach }, cue: coach?.nextCue ?? null, coachPending: false, coachJob: null });
      };
    });
    return true;
  } catch { return false; }
}

export async function listAttempts(athlete) {
  try {
    const all = await tx('readonly', s => s.index('athlete').getAll(athlete));
    return (all || []).sort((a, b) => String(a.recordedAt ?? '').localeCompare(String(b.recordedAt ?? '')));
  } catch { return []; }
}

// One record per filmed clip (dedupe.js): an earlier record of the same athlete filmed at the same
// moment (a copy from Photos has another name and size, so another id) gives way to this one. What
// was typed on it stays (run-up steps, tape, how it felt), and the record counts its uploads.
// A record without a real filming time (recordedAt fell back to the analysis time) is left alone.
async function mergeSameClip(rec) {
  const real = r => r?.recordedAt && r.recordedAt !== r.analysedAt;
  if (!real(rec)) return;
  const prev = await getAttempt(rec.id);
  const others = (await listAttempts(rec.athlete)).filter(r => r.id !== rec.id && real(r) && sameFilm(r.recordedAt, rec.recordedAt));
  let uploads = 1;
  if (prev) uploads += (prev.uploads ?? 1) - (prev.analysedAt === rec.analysedAt ? 1 : 0);
  for (const o of others) uploads += o.uploads ?? 1;
  const keep = [prev, ...others].filter(Boolean).sort((a, b) => String(b.analysedAt).localeCompare(String(a.analysedAt)));
  for (const k of ['runup', 'measured', 'tapeFrom', 'feel', 'split']) if (rec[k] == null) { const o = keep.find(r => r[k] != null); if (o) rec[k] = o[k]; }
  // A Freelap time carried over keeps the run it came from, so the screen can still check that the run
  // ends at this reading's take-off (4 Dec 2026: the time came over without its run and stood as typed).
  if (rec.runKey == null && rec.split != null) { const o = keep.find(r => r.runKey && r.split === rec.split); if (o) { rec.runKey = o.runKey; if (rec.jump) rec.jump.runKey = o.runKey; } }
  if (uploads > 1) rec.uploads = uploads;
  for (const o of others) await deleteAttempt(o.id);
}

export async function deleteAttempt(id) {
  await removeMedia(id);
  try { await tx('readwrite', s => s.delete(id)); return true; } catch { return false; }
}

// The server's coach gets the athlete's last 5 attempts, numbers only.
export function coachHistory(records) {
  return records.filter(r => r.score != null).slice(-5).map(r => ({
    date: r.recordedAt, score: r.score, phases: r.phases,
    metrics: Object.fromEntries(Object.entries(r.metrics ?? {}).filter(([, m]) => m.s !== 'hidden').map(([k, m]) => [k, m.v])),
  }));
}


// ---------- clip + pose storage ----------
// Safari before 26 has no createWritable, only sync handles inside a Worker.

const fileName = (id, kind) => `${encodeURIComponent(id).replace(/%/g, '_')}.${kind}`;

async function opfsDir(create) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR, { create });
}

async function putWritable(name, blob) {
  const dir = await opfsDir(true);
  const fh = await dir.getFileHandle(name, { create: true });
  if (!fh.createWritable) throw new Error('createWritable unavailable');
  const w = await fh.createWritable();
  try {
    const rd = blob.stream().getReader();     // chunked: a whole clip never sits in memory
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      await w.write(value);
    }
    await w.close();
  } catch (e) { await w.abort?.().catch(() => {}); throw e; }
  if ((await fh.getFile()).size !== blob.size) throw new Error('Short write');
}

const WORKER_SRC = `self.onmessage = async e => {
  const { dir, name, blob } = e.data;
  let h;
  try {
    const root = await navigator.storage.getDirectory();
    const d = await root.getDirectoryHandle(dir, { create: true });
    const fh = await d.getFileHandle(name, { create: true });
    h = await fh.createSyncAccessHandle();
    h.truncate(0);
    let at = 0;
    const rd = blob.stream().getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      at += h.write(value, { at });
    }
    h.flush();
    h.close();
    self.postMessage({ size: at });
  } catch (err) {
    try { h && h.close(); } catch {}
    self.postMessage({ error: String(err && err.message || err) });
  }
};`;

function putWorker(name, blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    const w = new Worker(url);
    const done = fn => arg => { w.terminate(); URL.revokeObjectURL(url); fn(arg); };
    w.onmessage = done(e => (e.data.error || e.data.size !== blob.size ? reject(new Error(e.data.error || 'Short write')) : resolve()));
    w.onerror = done(e => reject(new Error(e.message)));
    w.postMessage({ dir: DIR, name, blob });
  });
}

async function putMedia(id, kind, blob) {
  const name = fileName(id, kind);
  try {                                      // same clip analysed again: already stored
    const f = await (await (await opfsDir(false)).getFileHandle(name)).getFile();
    if (kind === 'clip' && f.size === blob.size) return 'opfs';
  } catch { /* not stored yet */ }
  for (const put of [putWritable, putWorker]) {
    try { await put(name, blob); return 'opfs'; }
    catch (e) { console.warn(`OPFS ${put.name} failed`, e); }
  }
  try { await tx('readwrite', s => s.put(blob, name), BLOBS); return 'idb'; }
  catch (e) { console.warn('Clip not stored', e); return null; }
}

// The watching copy (js/viewcopy.js), made from the native file in the background: kept beside
// the clip under its own name, so a player reading the clip is never pulled from under it.
function storeView(id, clip) {
  if (!clip?.nativePath) return;
  import('./viewcopy.js').then(m => m.viewCopy(clip.nativePath)).then(v => v && putMedia(id, 'view', v)).catch(() => {});
}

async function getMedia(id, kind) {
  const name = fileName(id, kind);
  try { return await (await (await opfsDir(false)).getFileHandle(name)).getFile(); }
  catch { /* not in OPFS */ }
  try { return (await tx('readonly', s => s.get(name), BLOBS)) ?? null; } catch { return null; }
}

async function removeMedia(id) {
  for (const kind of ['clip', 'view', 'pose']) {
    const name = fileName(id, kind);
    try { await (await opfsDir(false)).removeEntry(name); } catch { /* not there */ }
    try { await tx('readwrite', s => s.delete(name), BLOBS); } catch { /* not there */ }
  }
}

// A clip held for a server job the app may have to resume after being closed.
// view: false when a cut of the clip is coming, whose watching copy is the one to play (rsi-view). A clip
// that is itself a watching copy (trimRange's 'cut.mp4': keyframe every 4 frames) is kept as both, not
// encoded a third time (2026-12-01: a drop jump was encoded three times on the phone while being cut).
export async function storeClip(id, clip, { view = true } = {}) {
  if (clip?.name === 'cut.mp4') { const r = await putMedia(id, 'clip', clip); await putMedia(id, 'view', clip); return r; }
  if (view) storeView(id, clip);
  return putMedia(id, 'clip', clip);
}
export const deleteMedia = id => removeMedia(id);
export const loadClip = async id => (await getMedia(id, 'view')) ?? getMedia(id, 'clip');
// the clip as filmed, for anything that saves or uploads it again (the watching copy is for playing)
export const loadOriginal = id => getMedia(id, 'clip');
// a run-up's server answer, kept beside its clip (rozbeh-view)
export const storePose = (id, pose) => putMedia(id, 'pose', poseBlob(pose));
export async function dropIfOrphan(id) {
  if (!(await getAttempt(id))) await removeMedia(id);
}

// Typed arrays would otherwise serialise as objects with numeric keys.
const poseBlob = pose => new Blob([JSON.stringify(pose, (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v))], { type: 'application/json' });

// The stored pose alone (no clip), for reading a saved jump again with today's code.
export async function loadPose(id) {
  try { const raw = await getMedia(id, 'pose'); return raw ? fromWire(JSON.parse(await raw.text())) : null; } catch { return null; }
}

export async function loadMedia(id) {
  const [clip, raw] = await Promise.all([loadClip(id), getMedia(id, 'pose')]);
  let pose = null;
  try { pose = raw ? fromWire(JSON.parse(await raw.text())) : null; } catch (e) { console.warn('Pose unreadable', e); }
  return { clip, pose };
}

// ---------- Progres screen ----------
// The jump's own progress under Progres → Skok, in the 0.52 look (css/v2.css + css/v2-lists.css):
// every attempt's score as a chart to read off by finger, PB and goal, run-up length against
// distance in a "Každý krok" table, the phases, and every training with its jumps as calm rows.

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const fmtDate = iso => {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '–';
  return `${d.getDate()}. ${d.getMonth() + 1}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const metres = x => `${x.toFixed(2).replace('.', ',')} m`;
const m2 = x => x.toFixed(2).replace('.', ',');

// The bar spans the last 2 m below the goal: from zero, every athlete sits at 90 %.
export function pbBarHtml({ pb, goal }, emptyNote) {
  if (pb == null || goal == null) return `<div class="pb-track"></div><div class="pb-ends"></div><p class="pb-note">${esc(emptyNote)}</p>`;
  const lo = Math.min(goal - 2, pb - 0.5);
  const pct = Math.max(0, Math.min(100, (100 * (pb - lo)) / (goal - lo)));
  const gap = goal - pb;
  return `<div class="pb-track"><div style="width:${pct.toFixed(1)}%"></div></div>
    <div class="pb-ends"><span>${metres(lo)}</span><span>${metres(goal)}</span></div>
    <p class="pb-note">${gap > 0.004 ? `Do cieľa chýba <b>${metres(gap)}</b>.` : 'Cieľ je splnený.'}</p>`;
}

function sparkline(values, dates = []) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (pts.length < 2) return '<span class="spark-none">málo pokusov</span>';
  const W = 120, H = 32;
  const x = i => (i / (values.length - 1)) * (W - 8) + 4, y = v => H - 4 - (v / 100) * (H - 8);
  const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const [li, lv] = pts.at(-1);
  const scrub = scrubAttr(pts.map(([i, v]) => ({ x: x(i), ys: [y(v)], lines: [dates[i] ?? `${i + 1}. pokus`, `skóre ${Math.round(v)}`] })));
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"${scrub}><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(li).toFixed(1)}" cy="${y(lv).toFixed(1)}" r="4" fill="currentColor" stroke="var(--card)" stroke-width="2"/></svg>`;
}

// Score over attempts on a fixed 0-100 axis, so two weeks can be compared by eye. The newest big;
// a finger on the chart reads off any attempt (wireTrend).
function trendChart(records) {
  const pts = records.map(r => ({ v: r.score, t: fmtDate(r.recordedAt) }));
  const readout = p => `<b>${Math.round(p.v)}</b><span>${esc(p.t)}</span>`;
  const last = pts.at(-1);
  if (pts.length < 2) return `<div class="trend-read">${last ? readout(last) : ''}</div><p class="lnote">Po druhom pokuse tu pribudne krivka.</p>`;
  const W = 340, H = 132, L = 26, R = 10, T = 8, B = 8;
  const x = i => L + (i / (pts.length - 1)) * (W - L - R), y = v => T + (1 - v / 100) * (H - T - B);
  const grid = [0, 50, 100].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 7}" y="${y(v) + 3.5}" text-anchor="end" class="axis">${v}</text>`).join('');
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const data = pts.map((p, i) => ({ x: +x(i).toFixed(1), y: +y(p.v).toFixed(1), v: Math.round(p.v), t: p.t }));
  return `<div class="trend-read" data-read>${readout(last)}</div>
    <div class="trend-chart" data-pts="${esc(JSON.stringify(data))}" data-w="${W}">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Skóre podľa pokusov, posledné ${Math.round(last.v)}">
        ${grid}
        <path d="${d}" fill="none" class="ln"/>
        <line class="guide" x1="${x(pts.length - 1)}" x2="${x(pts.length - 1)}" y1="${T}" y2="${H - B}"/>
        <circle class="pick" cx="${x(pts.length - 1)}" cy="${y(last.v)}" r="5.5"/>
      </svg>
    </div>
    <p class="cap">Ťahaj prstom po grafe, ukáže skóre každého pokusu.</p>`;
}

// Finger or mouse over the chart reads off the nearest attempt.
export function wireTrend(root) {
  const el = root.querySelector('.trend-chart');
  if (!el) return;
  const pts = JSON.parse(el.dataset.pts), W = +el.dataset.w;
  const read = root.querySelector('[data-read]'), guide = el.querySelector('.guide'), pick = el.querySelector('.pick');
  const move = e => {
    const r = el.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W;
    const p = pts.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
    guide.setAttribute('x1', p.x); guide.setAttribute('x2', p.x);
    pick.setAttribute('cx', p.x); pick.setAttribute('cy', p.y);
    read.innerHTML = `<b>${p.v}</b><span>${esc(p.t)}</span>`;
  };
  el.addEventListener('pointerdown', move);
  el.addEventListener('pointermove', move);
}

const fmtTime = iso => { const d = new Date(iso); return Number.isNaN(+d) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// Time in the air, on every row so it shows without opening the jump (Stanley, 2026-11-23). Older
// records carry it too: the flight metric has been kept since the first schema. A run-through lands
// on one foot and runs out, so it has no full flight.
export function airLabel(r) {
  if (r.jump?.kind === 'runthrough') return 'výbeh';
  const ms = r.metrics?.flight?.v ?? r.jump?.metrics?.find?.(m => m.key === 'flight')?.value;
  return Number.isFinite(ms) && ms > 0 ? `let ${(ms / 1000).toFixed(2).replace('.', ',')} s` : '';
}

// n: the attempt's number in its training day. A calm row: what and when on the left, the score
// bold on the right, Zmazať after it (two taps, app.js confirmDelete).
function attemptRow(r, n) {
  const legacy = !(r.schema >= SCHEMA);
  const sub = [r.runup ? `${r.runup} ${r.runup <= 4 ? "kroky" : "krokov"}` : null, legacy ? 'starší pokus, bez záznamu' : null, r.cue ? `„${r.cue}“` : null].filter(Boolean).join(' · ');
  const body = `<span class="att-meta"><span>${n}. skok${fmtTime(r.recordedAt) ? ` · ${esc(fmtTime(r.recordedAt))}` : ''}${airLabel(r) ? ` · <b class="att-air">${esc(airLabel(r))}</b>` : ''}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
    <b class="att-score">${r.score == null ? '–' : Math.round(r.score)}<small>skóre</small></b>`;
  return `<div class="att">
    ${legacy ? `<div class="att-open">${body}</div>` : `<button class="att-open" data-open="${esc(r.id)}">${body}<span class="att-go" aria-hidden="true">›</span></button>`}
    <button class="att-del" data-del="${esc(r.id)}" aria-label="Zmazať pokus">Zmazať</button>
  </div>`;
}

const metresField = x => (x == null ? '' : x.toFixed(2).replace('.', ','));

// Run-up length against distance, the athlete's own short-run-up curve (Béres 2014 method): best and
// mean per step count, as % of PB next to what the study expects, and the full run-up it points to.
// Two column groups as the sprint's "Každý krok": the distance (best bold, mean and jumps grey) and
// the share of PB (his bold, the study's grey).
function runupCard(records, pb) {
  const t = runupTable(records, pb);
  const head = `<p class="h">Rozbeh a dĺžka<small>podľa počtu krokov</small></p>`;
  if (!t.rows.length) return `${head}<p class="lnote">Keď potvrdíš počet krokov pri skokoch, tu sa ukáže, koľko skáčeš z ktorého rozbehu.</p>`;
  const pct = x => (x == null ? '–' : `${Math.round(x * 100)}`);
  const rows = t.rows.map(r => `<tr><td>${r.steps}</td><td class="k">${m2(r.best)}</td><td>${m2(r.mean)}</td><td>${r.jumps}</td><td class="gap"></td><td class="k">${pct(r.pctPb)}</td><td>${pct(r.expectedPct)}</td></tr>`).join('');
  const full = t.full ? `<p class="say">Plný rozbeh (${FULL} krokov) z týchto skokov: <b>≈ ${metres(t.full)}</b>${pb ? ` (PB ${metres(pb)})` : ''}.</p>` : '';
  const src = t.rows.some(r => r.taped) ? 'Dĺžka z pásma, kde je zapísaná, inak z videa.' : 'Dĺžka z videa; nameranú z pásma zapíšeš pri skoku.';
  return `${head}
    <table class="gt"><thead><tr><th></th><th class="g" colspan="3">Dĺžka m</th><th class="gap"></th><th class="g" colspan="2">% PB</th></tr>
      <tr><th>kr.</th><th>najlepší</th><th>priemer</th><th>skokov</th><th class="gap"></th><th>tvoje</th><th>čakať</th></tr></thead><tbody>${rows}</tbody></table>
    ${full}<details class="inote"><summary>${esc(src)} Ťukni pre viac.</summary><div>${t.full ? `<p>Plný rozbeh je odhad podľa krivky z výskumu, spresní sa s každým ďalším rozbehom.</p>` : ''}<p>„Čakať“ je podiel plného výkonu, ktorý z toho rozbehu dosiahli skokani vo výskume (naplno).</p></div></details>`;
}

// One athlete's block on Progres → Skok. id: the athlete's key, for the PB and goal fields.
export function progressHtml(records, profile, name, id) {
  const seen = records;
  const scored = seen.filter(r => r.score != null);
  const rows = PHASE_LABELS.map(([id, label]) => {
    const vals = seen.map(r => r.phases?.find(p => p.id === id)?.score ?? null);
    const last = vals.findLast(v => v != null);
    return `<div class="trend"><span>${label}</span><span class="sp-w">${sparkline(vals, seen.map(r => fmtDate(r.recordedAt)))}</span><b>${last == null ? '–' : Math.round(last)}</b></div>`;
  }).join('');
  // Newest training first, one heading per day with its jump count.
  const list = records.length
    ? sessions(records).reverse().map(s => `<div class="sess"><b>${esc(dayLabel(s.day))}</b><span>${skoky(s.records.length)}</span></div>`
      + s.records.map((r, i) => attemptRow(r, i + 1)).reverse().join('')).join('')
    : `<p class="lnote">${esc(name)} zatiaľ nemá žiadny pokus.</p>`;
  const field = (key, label) => `<label><span>${label}</span><input data-pb="${esc(id)}" data-key="${key}" type="text" inputmode="decimal" autocomplete="off" placeholder="zadaj" value="${metresField(profile[key])}"></label>`;
  const note = profile.goal == null ? `${name}, aký je tvoj cieľ? Zapíš ho sem.` : 'Zapíš PB a uvidíš, koľko chýba.';
  return `<section class="stack ath v2 v2-lists" data-ath="${esc(id)}">
    <p class="h">Každý pokus<small>skóre 0–100</small></p>${trendChart(scored)}
    <p class="h">PB a cieľ<small>${esc(name)}</small></p><div class="pbx"><div class="pb-fields">${field('pb', 'PB (m)')}${field('goal', 'Cieľ (m)')}</div>${pbBarHtml(profile, note)}</div>
    ${runupCard(records, profile.pb)}
    <p class="h">Fázy<small>posledný pokus</small></p><div class="trends">${rows}</div>
    <p class="h">Tréningy<small>${skoky(records.length)}</small></p><div class="atts">${list}</div>
  </section>`;
}
