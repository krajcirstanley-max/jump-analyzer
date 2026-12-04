// The Sprint tab, top part: film a sprint in the app at 120 fps, or upload one filmed before. If
// Freelap is listening (its card sits right under this one, Stanley 2026-11-13: "tie podstatné
// veci vedľa seba"), every run it hears while filming goes onto the video as a ring timer. The
// camera and the overlay are native (ios/App/App/SprintCamera.swift).
//
// An uploaded clip goes to the server, which finds every contact (server/sprint.mjs); this page
// pairs it with the Freelap run heard while it was filmed and draws the analysis
// (js/analysis/sprint.js). Freelap times stay in the phone.

import { analysisSteps } from './progress-steps.js';
import { sameFilm } from './dedupe.js';
import { withPath, trimRange, pickOriginals } from './viewcopy.js';
import { CHIPS } from './freelap/listen.js';
import { cleanLegs } from './freelap/frame.js';
import { legsFormHtml, parseLegs, fieldVals } from './freelap-view.js';
import { sprintTimeline, hudOverlay } from './hud.js';
import { burnAndSave } from './burn.js';
import { scrubAttr } from './scrub.js';
import { sprintAdvice, runSummary, flyWhatIf, accelWhatIf, whatIfText, sidesNote, upTo } from './analysis/sprint-advice.js';
import { analyzeInCloud, cloudReady, CloudError, warmCloud, SERVER_REV } from './cloud.js';
import { whenIdle } from './idle.js';
import { analyzeSprint, pairRun, modeOfRun, isFlyRun, runMetres, cleanSteps, guessKind, SPRINT_ALGO } from './analysis/sprint.js';
import { stepChartV2Html, stepRows } from './step-curve.js';
import { accelStallHtml, bandsHtml } from './analysis/accel-stall.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n2 = x => (x == null ? '–' : Number(x).toFixed(2).replace('.', ','));
const n1 = x => (x == null ? '–' : Number(x).toFixed(1).replace('.', ','));
const n3 = x => (x == null ? '–' : Number(x).toFixed(3).replace('.', ','));
const when = t => new Date(t).toLocaleString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
// Own key: 'jump.sprint' already held something else on Stanley's phone, and reading it as
// analyses broke the app at start (r.video undefined, 2026-11-13). Anything malformed is skipped.
const KEY = 'jump.sprint.analyses';
try { // keep the analyses made under the old key, drop whatever else was there
  const old = JSON.parse(localStorage.getItem('jump.sprint') || 'null');
  if (Array.isArray(old) && !localStorage.getItem('jump.sprint.analyses')) localStorage.setItem('jump.sprint.analyses', JSON.stringify(old.filter(r => r?.id && Array.isArray(r.video?.steps))));
} catch { /* storage blocked or not a list */ }
// pending: a run whose video is already saved and watchable while the analysis still runs (0.15.0)
const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter(r => r?.id && (Array.isArray(r.video?.steps) || r.pending)) : []; } catch { return []; } };
const MAX = 60;
const store = v => { try { localStorage.setItem(KEY, JSON.stringify(v.slice(0, MAX))); } catch { /* storage blocked */ } };
const KIND = { accel: 'akcelerácia', fly: 'letmých', rozbeh: 'rozbeh' };
// the cut around the Freelap stretch: before the start (a standing start's first move and the
// hearing's delay, which is a guess) and after the finish
const CUT_BEFORE = 0.8, CUT_AFTER = 0.5;
const LATENCY = 0.2; // s from the chip crossing the last cone to the phone hearing it (SprintOverlay, a guess until measured)
const CHIPS_BY_NAME = athletes => Object.fromEntries(Object.entries(athletes).map(([id, a]) => [a.name, id]));

// The app's own camera plugin, through Capacitor's bridge. null in Safari.
function camera(cap = globalThis.Capacitor) {
  if (!cap?.isNativePlatform?.() || !cap.nativePromise || !cap.addListener) return null;
  return {
    open: o => cap.nativePromise('SprintCamera', 'open', o),
    run: r => cap.nativePromise('SprintCamera', 'run', r),
    on: (ev, f) => cap.addListener('SprintCamera', ev, d => d && f(d)),
  };
}

// ---------- Screens ----------
// The result screen in the look approved on 2026-12-03 (mockup tools/_preview/navrh-sprint-v2.html, styles
// css/v2.css, everything under .v2). Top to bottom: the head (what was run, when, the time), the lane
// (each 10 m with its Freelap time and the run's footprints to scale), the blue card (what this run could
// give, sprint-advice.js), the strong point, the video, the tiles, left against right, the steps chart
// with its two switches (step-curve.js), every step in pairs, the (i) note. What is secondary sits in
// fold rows under that; nothing the old screen showed is gone.
const ms = x => Math.round(x * 1000);
const lower = t => t.charAt(0).toLocaleLowerCase('sk') + t.slice(1);
const whenV2 = t => when(t).replace(',', '');
const avg = v => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : null);
function legName(a, k) {
  const k0 = (a.from ?? 0) / 10;
  return a.kind === 'accel' ? `${(k0 + k) * 10}–${(k0 + k) * 10 + 10} m` : `${k0 + k + 1}. desiatka`;
}
// A fold row remembers whether he left it open, per name, on every v2 screen (details[data-fold]).
const FOLDS = 'jump.v2folds';
export function foldOpen(name, dflt = false) { try { const v = JSON.parse(localStorage.getItem(FOLDS) || '{}')[name]; return v == null ? dflt : !!v; } catch { return dflt; } }
if (typeof document !== 'undefined') document.addEventListener('toggle', e => {
  const d = e.target;
  if (!d?.matches?.('.v2 details[data-fold]')) return;
  try { const all = JSON.parse(localStorage.getItem(FOLDS) || '{}'); all[d.dataset.fold] = d.open; localStorage.setItem(FOLDS, JSON.stringify(all)); } catch { /* just not remembered */ }
}, true);
const fold = (name, title, small, body, dflt = false) => (body ? `<details class="fold" data-fold="${name}"${foldOpen(name, dflt) ? ' open' : ''}><summary>${title}${small ? `<small>${small}</small>` : ''}</summary><div class="fold-in">${body}</div></details>` : '');
// a card made by a shared helper (accel-stall.js) as a fold row: its title and what is under it
const refold = (name, html) => { const m = /^\s*<section class="card[^"]*">\s*<h2>([\s\S]*?)<\/h2>([\s\S]*)<\/section>\s*$/.exec(html ?? ''); return m ? fold(name, m[1], '', m[2]) : html ?? ''; };

// the athlete's best Freelap 0-10 m from a standing start (the chat uses it)
const bestFirst10Of = (a, run, runs) => (a.kind === 'accel' && run && !a.from ? Math.min(...runs.filter(r => r.who === a.who && r.legs?.length >= 2 && !r.from && modeOfRun(r) === 'accel').map(r => r.legs[0])) : null);

// His Freelap bests for the card, this run's own times among them: the fastest 10 m and the best time
// over the same metres of the same kind of run; for a standing start the best of each 10 m from the line.
// Only runs up to this one (upTo): an old run's card says what was his best then.
function freelapBests(a, run, runs, at = null) {
  const kind = a.mode ?? a.kind, n = a.legs.length, from = a.from ?? 0;
  const mine = upTo(runs, at).filter(r => r && r.who === a.who).map(cleanLegs).filter(r => runMetres(r) && r.key !== run?.key
    && (kind === 'fly' ? isFlyRun(r) : modeOfRun(r) === kind));
  const lapOf = r => r.legs.reduce((x, y) => x + y, 0);
  const same = mine.filter(r => r.legs.length === n && (r.from ?? 0) === from);
  const pbLap = same.length ? Math.min(...same.map(lapOf)) : null;
  if (kind === 'accel') {
    const bests = [];
    for (const r of [...mine, { legs: a.legs, from, at: run?.at ?? null }]) r.legs.forEach((t, i) => { const k = Math.round((r.from ?? 0) / 10) + i; if (!bests[k] || t < bests[k].time) bests[k] = { time: t, at: r.at ?? null }; });
    return { bests, pbLap, others: mine.length };
  }
  const tens = mine.flatMap(r => r.legs.map(t => ({ time: t, at: r.at ?? null }))).sort((x, y) => x.time - y.time);
  return { pbTen: tens[0] ?? null, pbLap };
}

// The lane: the timed metres as one strip, a column per 10 m with its Freelap time, the fastest tinted,
// and the steps as footprints at their real spacing (hollow = left, full = right) with each step's length.
function laneSvg(a, hi) {
  const L = a.legStats ?? [], n = L.length;
  if (!n) return null;
  const W = 358, y0 = 22, D = n * 10, m = W / D, from = a.from ?? 0, px = d => 9 + (d * (W - 18)) / D;
  // where each step lands, in metres from the start of the timed stretch
  let P = [];
  if (a.kind === 'accel') {
    // a standing start: on the speed curve through the Freelap gates (sprint.js)
    const S = (a.steps ?? []).filter(s => Number.isFinite(s.at) && Number.isFinite(s.modelLength));
    P = S.map(s => ({ x: s.at - s.modelLength / 2 - from, foot: s.foot, len: s.length ?? null, end: s.at + s.modelLength / 2 - from }));
  } else {
    // a fly: the steps one after another; in the 10 m Freelap put them in when it heard the finish, else centred
    const all = (a.steps ?? []).filter(s => !s.pre);
    let S = [], cur = [];
    for (const s of all) { if (s.length != null) { cur.push(s); if (cur.length > S.length) S = cur; } else cur = []; }
    let x = 0, lo = -Infinity, up = Infinity;
    for (const s of S) { const mid = x + s.length / 2; if (s.leg != null) { lo = Math.max(lo, s.leg * 10 - mid); up = Math.min(up, s.leg * 10 + 10 - mid); } P.push({ x, foot: s.foot, len: s.length, end: x + s.length }); x += s.length; }
    const centre = (D - x) / 2, off = lo > -Infinity ? (lo <= up ? Math.min(Math.max(centre, lo), up) : (lo + up) / 2) : centre;
    P = P.map(p => ({ ...p, x: p.x + off, end: p.end + off }));
  }
  const prints = P.length >= 2, h = prints ? 106 : 56, tint = hi >= 0 && n > 1;
  let o = `<defs><clipPath id="lane-c"><rect x="0" y="${y0}" width="${W}" height="${h}" rx="20"/></clipPath></defs>`;
  o += `<g clip-path="url(#lane-c)"><rect x="0" y="${y0}" width="${W}" height="${h}" fill="#f4f4f6"/>${tint ? `<rect x="${hi * 10 * m}" y="${y0}" width="${10 * m}" height="${h}" fill="#e3e9ff"/>` : ''}</g>`;
  if (n > 1) o += `<path d="${Array.from({ length: n - 1 }, (_, i) => `M${((i + 1) * 10 * m).toFixed(1)} ${y0}v${h}`).join('')}" stroke="#fff" stroke-width="2.5"/>`;
  L.forEach((l, i) => {
    const cx = ((i * 10 + 5) * m).toFixed(1), blue = tint && i === hi;
    o += `<text x="${cx}" y="12" text-anchor="middle" font-size="10" font-weight="700" letter-spacing=".6" fill="${blue ? '#2b59ff' : '#8b8b90'}">${from + i * 10}–${from + i * 10 + 10} m</text>`;
    o += `<text x="${cx}" y="${y0 + 34}" text-anchor="middle" font-size="27" font-weight="800" letter-spacing="-.8" fill="${blue ? '#2b59ff' : '#0b0b0c'}">${n2(l.time)}<tspan font-size="12" fill="#8b8b90" letter-spacing="0" dx="2">s</tspan></text>`;
    o += `<text x="${cx}" y="${y0 + h + 17}" text-anchor="middle" font-size="11.5" fill="#8b8b90" font-weight="600">${l.stepLength != null ? `krok ${n2(l.stepLength)} m` : `${n1(l.speed)} m/s`}</text>`;
  });
  if (prints) {
    const yy = f => (f === 'l' ? y0 + 60 : y0 + 88), last = P.at(-1), pts = [...P, { x: last.end, foot: last.foot === 'l' ? 'r' : 'l' }];
    let g = `<polyline fill="none" stroke="#cfcfd4" stroke-width="1.1" points="${pts.map(p => `${px(p.x).toFixed(1)},${yy(p.foot)}`).join(' ')}"/>`;
    let lastX = -99;
    for (const p of P) {
      if (p.len == null) continue;
      const mid = (p.x + p.end) / 2, mx = px(mid);
      if (mx - lastX < 19 || mx < 12 || mx > W - 12) continue;   // a number only where it has room; all of them are in the table
      lastX = mx;
      g += `<text x="${mx.toFixed(1)}" y="${y0 + 77}" text-anchor="middle" font-size="8.6" font-weight="${p.foot === 'r' ? 800 : 600}" fill="${p.foot === 'r' ? '#0b0b0c' : '#6b6b70'}" stroke="${tint && Math.floor(mid / 10) === hi ? '#e3e9ff' : '#f4f4f6'}" stroke-width="3" paint-order="stroke">${n2(p.len)}</text>`;
    }
    // a foot that landed outside the timed stretch is not drawn half cut by the edge: its line runs out
    for (const p of pts) { const cx = px(p.x); if (cx < 7 || cx > W - 7) continue; g += p.foot === 'l' ? `<rect x="${(cx - 5).toFixed(1)}" y="${yy('l') - 3}" width="10" height="6" rx="3" fill="#fff" stroke="#0b0b0c" stroke-width="1.4"/>` : `<rect x="${(cx - 5).toFixed(1)}" y="${yy('r') - 3}" width="10" height="6" rx="3" fill="#0b0b0c"/>`; }
    o += `<g clip-path="url(#lane-c)">${g}</g>`;
  }
  // a finger over the lane: each footprint's step, else each 10 m (scrub.js)
  const tenLine = d => { const i = Math.floor(d / 10), l = L[i]; return l ? `${from + i * 10}–${from + i * 10 + 10} m: ${n2(l.time)} s · ${n1(l.speed)} m/s` : null; };
  const scrub = scrubAttr(prints
    ? P.filter(p => px(p.x) >= 7 && px(p.x) <= W - 7).map(p => ({ x: px(p.x), ys: [p.foot === 'l' ? y0 + 60 : y0 + 88], lines: [`krok ${P.indexOf(p) + 1} · ${p.foot === 'l' ? 'ľavá' : 'pravá'}`,
      ...(p.len != null ? [`krok ${n2(p.len)} m`] : []), tenLine((p.x + p.end) / 2)].filter(Boolean) }))
    : L.map((l, i) => ({ x: (i * 10 + 5) * m, lines: [`${from + i * 10}–${from + i * 10 + 10} m`, `${n2(l.time)} s`, `${n1(l.speed)} m/s`, ...(l.stepLength != null ? [`krok ${n2(l.stepLength)} m`] : [])] })));
  return { svg: `<svg viewBox="0 0 ${W} ${y0 + h + 22}" role="img" aria-label="Úseky po 10 m s časmi a krokmi"${scrub}>${o}</svg>`, prints, tint, labels: prints && P.some(p => p.len != null) };
}

// the mockup's sparkline: the values in running order, the last one a blue dot
function spark(v, unit = '', dp = 2) {
  v = v.filter(Number.isFinite);
  if (v.length < 3) return '';
  const lo = Math.min(...v), hi = Math.max(...v), X = i => 4 + (i * 142) / (v.length - 1), Y = q => 29 - ((q - lo) / (hi - lo || 1)) * 24;
  const scrub = scrubAttr(v.map((q, i) => ({ x: X(i), ys: [Y(q)], lines: [`krok ${i + 1}`, `${q.toFixed(dp).replace('.', ',')} ${unit}`] })));
  return `<svg viewBox="0 0 150 34" aria-hidden="true"${scrub}><polyline fill="none" stroke="#0b0b0c" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" points="${v.map((q, i) => `${X(i).toFixed(1)},${Y(q).toFixed(1)}`).join(' ')}"/><circle cx="${X(v.length - 1).toFixed(1)}" cy="${Y(v.at(-1)).toFixed(1)}" r="3" fill="#2b59ff"/></svg>`;
}

// The blue card (sprint-advice.js flyWhatIf / accelWhatIf): the 10 m and the run, each as what it could
// be, what it is now and his best; under them what it takes, in his own numbers.
// a number stays on one line with its unit, and a date with its month ("1,16 s", "4,70 kr/s", "22. 11.")
const nb = t => String(t).replace(/(\d) (?=(?:s|m|ms|cm|kr\/s|%)(?![\wáäčďéíľĺňóôŕšťúýž]))/g, '$1\u00a0').replace(/(\d\.) (?=\d)/g, '$1\u00a0');
function cueHtml(w, text, a) {
  if (!w || !text) return '';
  const col = (label, target, now, pb) => `<div><i>${label}</i><span class="tg">${n2(target ?? now)}<small>s</small></span><em>${target != null ? `teraz ${n2(now)}` : 'v tomto behu'}${pb != null ? `<br><b>${target == null && now <= pb + 1e-9 ? 'to je osobák' : `osobák ${n2(pb)}`}</b>` : ''}</em></div>`;
  const span = w.kind === 'accel' && w.from ? `${w.from}–${w.from + w.n * 10} m` : `${w.n * 10} m`;
  const ten = w.kind === 'accel' ? (w.from === 0 && w.leg === 0 ? 'Prvých 10 m' : `${w.zone[0]}–${w.zone[1]} m`) : w.n > 1 ? 'Najlepšia desiatka' : a.mode === 'rozbeh' ? 'Desiatka' : '10 m';
  return `<section class="cue"><div class="l">${w.state === 'target' ? 'Čo sa dá z tohto behu' : 'Čo ukázal tento beh'}</div>
    <div class="two">${col(ten, w.target, w.now, w.pb)}${w.n > 1 ? col(span, w.lapTarget, w.lapNow, w.lapPb) : ''}</div>
    <div class="w"><b>${nb(esc(text.need[0]))}</b> ${nb(esc(text.need[1]))}</div>
    ${text.lap ? `<div class="w w2"><b>${nb(esc(text.lap[0]))}</b> ${nb(esc(text.lap[1]))}</div>` : ''}</section>`;
}

// Left against right as mirrored bars: the longer bar full and black, the other grey and to scale.
function sidesHtml(a, say) {
  const { l, r } = a.sides ?? {};
  if (!(l?.n >= 2 && r?.n >= 2)) return '';
  const row = (lv, rv, what, unit, fmt, diff) => {
    const big = Math.max(lv, rv), d = rv - lv, eq = fmt(lv) === fmt(rv);
    return `<div class="row"><div class="n"><b>${fmt(lv)}<small>${unit}</small></b><span>${what} · ${eq ? 'rovnako' : `<em>${d > 0 ? 'pravá' : 'ľavá'} +${diff(Math.abs(d))}</em>`}</span><b>${fmt(rv)}<small>${unit}</small></b></div>
      <div class="bars"><div class="a"><u${lv < rv && !eq ? ' class="s"' : ''} style="width:${((100 * lv) / big).toFixed(1)}%"></u></div><div><u${rv < lv && !eq ? ' class="s"' : ''} style="width:${((100 * rv) / big).toFixed(1)}%"></u></div></div></div>`;
  };
  const n = Math.min(l.n, r.n), kr = n === 1 ? 'krok' : n < 5 ? 'kroky' : 'krokov';
  // a run-up's sides are its Freelap steps (sprint.js sidesOf(zone)): said, so they add up with the table
  return `<h2 class="h">Ľavá a pravá <small>${n} ${kr} na nohu${a.mode === 'rozbeh' && a.preSteps ? ' · v úseku Freelapu' : ''}</small></h2>
    <div class="lr"><div class="hd"><span>Krok z ľavej</span><span>Krok z pravej</span></div>
      ${l.length != null && r.length != null ? row(l.length, r.length, 'dĺžka', 'm', n2, d => `${Math.round(d * 100)} cm`) : ''}
      ${row(ms(l.contact), ms(r.contact), 'na zemi', 'ms', String, d => `${d} ms`)}
      ${row(ms(l.flight), ms(r.flight), 'let po nej', 'ms', String, d => `${d} ms`)}
    </div>${say ? `<p class="say">${nb(esc(say))}</p>` : ''}`;
}

// Every step in running order, one row each (Stanley 2026-12-04: "skôr každý krok ako páry krokov"):
// its number, the foot, a bold number and grey ones (the table rule, RULES 2026-12-03).
// cols: [[heading, step => text], …], the first bold.
function pairTable(a, cols, { groups = true } = {}) {
  const steps = (a.steps ?? []).map((s, i) => ({ ...s, i }));
  if (!steps.length) return '';
  const name = { r: 'pravá', l: 'ľavá' };
  // a tap on a step's cells shows that touchdown in the video (data-sp-seek: its frame in the clip)
  const sk = s => (Number.isFinite(s?.frames?.[0]) ? ` data-sp-seek="${s.frames[0]}"` : '');
  const cells = s => cols.map(([, f], k) => `<td${k ? '' : ' class="k"'}${sk(s)}>${f(s)}</td>`).join('');
  let at = null, out = `<tr><th>krok</th><th>noha</th>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr>`;
  steps.forEach((s, k) => {
    const here = s.pre ? 'pre' : s.leg ?? null;
    if (groups && here !== at && here != null) {
      const L = here === 'pre' ? null : a.legStats?.[here];
      out += `<tr class="grp"><td colspan="${cols.length + 2}">${here === 'pre' ? 'Pred Freelapom<small>bez dĺžky kroku</small>' : `${legName(a, here)}${L ? `<small>${n2(L.time)} s · ${n1(L.speed)} m/s</small>` : ''}`}</td></tr>`;
    }
    at = here;
    out += `<tr><td>${k + 1}</td><td>${name[s.foot] ?? '–'}</td>${cells(s)}</tr>`;
  });
  return `<table class="gt">${out}</table>`;
}

// An analysis made before the step lengths were read toe to toe by the hips (0.50.21, 2026-12-03): the
// server's steps then carried no mid / sideFit. Its lengths cannot be redone in the phone (that needs the
// hips and toes of every frame, which a record does not keep), so the steps table says so in one grey
// line with "Znovu analyzovať" beside it; nothing re-runs by itself. The 10 m step lengths the blue card
// uses do not depend on it (Freelap speed over the 10 m's step rate): on the 16 clips with a saved server
// dump the two readings differ there by -0,1 cm on average (sd 1,3 cm, n 35 tens), each step by +0,5 cm
// (sd 4,7 cm, n 164: the new one shows the left/right difference), so such runs stay in the card's pool.
// A record saved by this app (hips: 1, stamped when the server's answer is stored) is never "older", even
// when every hip reading of the clip failed and no step carries a mid: that is the current reading finding
// nothing, not an older one (2026-12-04). Records saved between 0.50.21 and the stamp with every hip reading
// failed cannot be told from older ones (the server drops sideFit when it is null, and the phone never
// stored it) and still show the line.
export const olderSteps = v => !!v?.steps?.length && !v.hips && !v.sideFit && !v.steps.some(s => s.mid != null);

// opts: vals = the split fields as typed; others, tens, best, bestAccel = the athlete's other runs
// (sprintHistory below); canAsk = the chat is there.
export function resultHtml(rec, a, run, runs, athletes, { vals = null, others = [], canAsk = false, bestAccel = null, tens = [], best = null } = {}) {
  const me = athletes[a.who] ?? null, name = esc(me?.name ?? ''), female = me?.sex === 'female';
  const fly = a.kind === 'fly', up = a.mode === 'rozbeh', L = a.legStats ?? [], k0 = (a.from ?? 0) / 10;
  const firstBest = bestFirst10Of(a, run, runs);
  const steps = a.steps ?? [], rows = stepRows(a);
  // ----- head -----
  const kick = up ? `Rozbeh${run?.steps ? ` ${run.steps} krokov` : ''}` : fly ? (a.distance ? `Letmých ${a.distance} m` : 'Letmý beh') : a.distance ? `Akcelerácia ${a.from ? `${a.from}–` : ''}${a.distance} m` : 'Akcelerácia';
  const meta = [name, rec.at ? esc(whenV2(rec.at)) : '', up && a.distance ? `posledných ${a.distance} m` : '', !fly && rec.video.start?.estimated ? 'štart z rúk' : '', run ? '' : 'bez času z Freelapu'].filter(Boolean).join(' · ');
  const rate = fly ? a.freq : a.freqTo;
  const big = run?.lap ? `<div class="big">${n2(run.lap)}<small>s</small></div>` : Number.isFinite(rate) ? `<div class="big s">${n2(rate)}<small>kr/s</small></div>` : '';
  // ----- the lane -----
  const hi = fly && L.length > 1 ? L.reduce((b, l, i) => (l.time < L[b].time ? i : b), 0) : -1;
  const lane = run ? laneSvg(a, hi) : null;
  const laneCap = lane ? [lane.prints ? '▭ ľavá &nbsp;▬ pravá' : '', lane.labels ? 'čísla sú dĺžka kroku v metroch' : '', lane.tint ? 'modrá desiatka je najrýchlejšia' : '', up && a.preSteps ? `${a.preSteps} ${a.preSteps < 5 ? 'kroky' : 'krokov'} pred Freelapom je v tabuľke` : ''].filter(Boolean).join(' · ') : '';
  // ----- the blue card and the strong point -----
  // the Freelap runs up to this one: its own Freelap time (heard a few seconds after the clip began), else the clip's
  const until = Math.max(...[rec.at, run?.at].filter(Number.isFinite));
  const pbs = run && a.legs.length ? freelapBests(a, run, runs, Number.isFinite(until) ? until : null) : null;
  const w = !pbs ? null : fly ? flyWhatIf(a, { tens, pbTen: pbs.pbTen, pbLap: pbs.pbLap }) : accelWhatIf(a, pbs);
  const cue = cueHtml(w, whatIfText(w, { at: rec.at, female }), a);
  const adv = sprintAdvice(a, { others, bestFirst10: Number.isFinite(firstBest) ? firstBest : null, at: rec.at });
  const plus = adv?.strength ? `<div class="plus"><span>↑</span><div><b>Silná stránka:</b> ${nb(esc(lower(adv.strength)))}</div></div>` : '';
  // times typed in the app stay editable (2026-11-29: the form went away after the first time, so a
  // second 10 m could never be added); a run with no time gets the fields at the top
  const typed = String(run?.key ?? '').startsWith('hand:');
  const fill = run ? '' : `<div class="fill"><b>Doplň časy z Freelapu</b><p>Bez nich sú tu len kroky, kontakty a frekvencia. S časmi pribudne dĺžka kroku a rýchlosť.</p>
    ${legsFormHtml([], { vals, attr: 'data-sl', title: 'Úseky po 10 m · nezmeraný nechaj prázdny' })}</div>`;
  // Only steps seen clearly are shown (a far runner from behind gives impossible ones); say so.
  // Only the measured stretch (2026-11-18: "nikdy nemeriame nábeh"); no advice on how to film. The start
  // and every step are always in the picture (Stanley, same day): steps not found are the analysis's fault.
  // a run-up has its steps on the Freelap run (18 unless set otherwise); fewer in the table means the clip began later
  const upAll = up ? run?.steps ?? 18 : 0;
  const timedZone = a.zoneFrom === 'freelap' || (a.kind === 'accel' && run?.lap && (rec.video.start || a.zeroFromFinish != null));
  const tooFew = a.tooFew ? `<div class="info"><span>i</span><div>${timedZone ? 'Appka v úseku Freelapu nenašla dosť krokov za sebou.' : 'Appka vo videu nenašla dosť krokov za sebou.'} Video je v poriadku, je to chyba rozboru.</div></div>` : '';
  const zoneNote = a.tooFew ? '' : up ? `${upAll > steps.length ? `Na videu je posledných ${steps.length} z ${upAll} krokov rozbehu` : 'Všetky kroky rozbehu'}: ${a.preSteps ? `${a.preSteps} pred Freelapom (zem, let, frekvencia), potom ` : ''}úsek Freelapu aj s dĺžkou kroku.`
    : timedZone ? (a.kind === 'accel' ? 'Len kroky od štartu po cieľ Freelapu.' : 'Len kroky v úseku Freelapu, rozbeh pred ním sa nemeria.')
    : fly ? 'Bez času cieľa z Freelapu neviem, kde úsek začal. Ukazujem rovnomerné kroky pred spomalením.' : '';
  const outside = fly && steps.length && a.legs.length && !a.measured ? 'Kroky vo videu nie sú z úseku, ktorý meral Freelap, preto bez dĺžky kroku.' : '';
  // ----- video -----
  const video = rec.hasClip ? `<section class="vid"><div class="sp-vbox" data-clip="${esc(rec.id)}"><p class="note">Načítavam video…</p></div>
    <div class="filt sp-rate"><button data-rate="1" class="on">1×</button><button data-rate="0.5">½×</button><button data-rate="0.25">¼×</button><button data-rate="0.1">⅒×</button></div></section>`
    : '<section class="vid none">Video sa k rozboru ukladá od verzie 0.9. Pri starších rozboroch ostalo len vo Fotkách.</section>';
  // ----- tiles: the run's means; a standing start as its last 4 steps against its first 4 -----
  let tiles = '';
  if (steps.length) {
    const lens = steps.filter(s => !s.pre && s.length != null).map(s => s.length), times = steps.filter(s => !s.pre && s.step).map(s => s.step);
    const tile = (label, v, unit, sub, sp) => `<div class="t"><i>${label}</i><b>${v}<small>${unit}</small></b>${sub ? `<em>${sub}</em>` : ''}${spark(sp, unit, unit === 's' ? 3 : 2)}</div>`;
    const t4 = v => [avg(v.slice(0, 4)), avg(v.slice(-4))];
    const second = lens.length >= 2
      ? (fly ? tile('Krok', n2(avg(lens)), 'm', '', lens) : tile('Krok', n2(t4(lens)[1]), 'm', `z ${n2(t4(lens)[0])} na štarte`, lens))
      : fly ? tile('Čas kroku', n3(a.stepTime), 's', '', times) : tile('Čas kroku', n3(t4(times)[1]), 's', `z ${n3(t4(times)[0])} na štarte`, times);
    const c = fly ? a.contact : a.contactTo, f = fly ? a.flight : a.flightTo, split = c && f ? Math.round((100 * c) / (c + f)) : null;
    // said the way the numbers go (it said "kratšie … dlhšie" whatever they did), in ms
    const way = (x, y, less, more) => (ms(y) < ms(x) ? less : ms(y) > ms(x) ? more : 'rovnako');
    const shorter = !fly && a.contactFrom && a.contactTo ? `<p class="say">Na zemi ${way(a.contactFrom, a.contactTo, 'kratšie', 'dlhšie')} (${ms(a.contactFrom)} → ${ms(a.contactTo)} ms)${a.flightFrom && a.flightTo ? `, vo vzduchu ${way(a.flightFrom, a.flightTo, 'kratšie', 'dlhšie')} (${ms(a.flightFrom)} → ${ms(a.flightTo)} ms)` : ''}, prvé 4 kroky oproti posledným 4.</p>` : '';
    tiles = `<h2 class="h">Čísla <small>${fly ? 'priemer úseku' : 'posledné 4 kroky'}</small></h2><div class="tiles">
      ${fly ? tile('Frekvencia', n2(a.freq), 'kr/s', '', rows.filter(p => !p.pre).map(p => p.freq)) : tile('Frekvencia', n2(a.freqTo), 'kr/s', `z ${n2(a.freqFrom)} na štarte`, rows.map(p => p.freq))}
      ${second}
      ${c && f ? `<div class="t w"><div><i>Na zemi</i><b>${n3(c)}<small>s</small></b>${fly ? '' : `<em>z ${n3(a.contactFrom)}</em>`}</div><div><i>Let</i><b>${n3(f)}<small>s</small></b>${fly ? '' : `<em>z ${n3(a.flightFrom)}</em>`}</div>
        <div class="bar"><u style="width:${split}%"></u></div><div class="cap2"><span>${split} % na zemi</span>${fly && a.stepTime && lens.length >= 2 ? `<span>jeden krok ${n3(a.stepTime)} s</span>` : ''}<span>${100 - split} % vo vzduchu</span></div></div>` : ''}
    </div>${shorter}`;
  }
  // ----- the chart and the table -----
  const lapOf = r => r.legs.reduce((x, y) => x + y, 0);
  const sameDay = t => new Date(t).toDateString() === new Date(rec.at).toDateString();
  const bestLabel = best && run ? `${lapOf(best.run) <= lapOf(run) + 1e-9 ? 'najlepší' : 'druhý'} · ${sameDay(best.at) ? new Date(best.at).toLocaleTimeString('sk-SK', { hour: 'numeric', minute: '2-digit' }) : `${new Date(best.at).getDate()}. ${new Date(best.at).getMonth() + 1}.`} · ${n2(lapOf(best.run))} s` : '';
  const chart = steps.length ? stepChartV2Html(rows, { best: best ? { rows: stepRows(best.a), label: bestLabel } : null }) : '';
  const nSteps = steps.length, kr = n => (n === 1 ? 'krok' : n < 5 ? 'kroky' : 'krokov');
  const stepsCap = `${nSteps}${upAll > nSteps ? ` z ${upAll}` : ''} ${kr(upAll > nSteps ? upAll : nSteps)}${a.distance && !up ? ` na ${a.from ? `${a.from}–` : ''}${a.distance} m` : ''}`;
  const metres = steps.some(s => s.length != null), speeds = steps.some(s => s.speed != null);
  const zem = s => (s.estContact ? '–' : ms(s.contact)), let_ = s => (s.flight != null && !s.estFlight ? ms(s.flight) : '–');
  const table = nSteps ? pairTable(a, [metres ? ['krok m', s => (s.length != null ? n2(s.length) : '–')] : ['kr/s', s => (s.freq != null ? n2(s.freq) : '–')], ['zem', zem], ['let', let_]]) : '';
  const byMid = steps.some(s => s.lengthBy === 'mid'), few = !a.tooFew && nSteps < 5;
  const older = metres && olderSteps(rec.video) ? `<p class="stale"><span>Dĺžky zo staršieho merania.</span>${rec.hasClip ? `<button type="button" data-sp-again="${esc(rec.id)}">Znovu analyzovať</button>` : ''}</p>` : '';
  const acc = [metres ? (byMid ? 'krok ±2–3 cm' : 'krok ±5 %') : 'frekvencia ±5 %', 'zem a let ±10 ms'].join(', ');
  const inote = nSteps ? `<details class="inote"><summary>Presnosť: ${acc}. Ťukni pre viac.</summary><div>
      ${zoneNote ? `<p>${zoneNote}</p>` : ''}${outside ? `<p>${outside}</p>` : ''}
      <p>${a.kind === 'accel' && a.fit ? 'Dĺžky krokov 1–4 ±0,15 m, od 5. ±0,05 m. ' : ''}Zem a let ±10 ms. Frekvencia a dĺžka jedného kroku ±5 %, za desiatku presnejšie.${few ? ' Z mála krokov je frekvencia a dĺžka ±4 %.' : ''}</p>
      <p>${metres ? 'Dĺžka kroku je rýchlosť desiatky z Freelapu krát čas kroku z videa. ' : ''}Zem a let sú z videa, jedna snímka je 8 ms. V grafe je bod každý krok.</p>
      ${w?.state === 'target' && fly ? '<p>Modrá karta: desiatka je 10 m delené najdlhším krokom krát najrýchlejšou frekvenciou, aké máš zmerané v desiatkach rovnakého behu. Je to odhad z tvojich čísel, nie zmeraný čas.</p>' : w?.state === 'target' ? '<p>Modrá karta: jedna desiatka za tvoj najlepší čas z Freelapu, ostatné ako v tomto behu.</p>' : ''}
    </div></details>` : '';
  // ----- fold rows: what is secondary -----
  // which of two 10s was the faster one, by the longer step or the quicker one, as measured
  let insight = '';
  if (fly && a.perLeg && L.length === 2 && L.every(l => l.stepLength != null && l.freq != null) && Math.abs(a.legs[0] - a.legs[1]) >= 0.02) {
    const f = a.legs[1] < a.legs[0] ? 1 : 0, o = 1 - f, dl = L[f].stepLength - L[o].stepLength, df = L[f].freq - L[o].freq;
    insight = `<p>${k0 + f + 1}. desiatka rýchlejšia ${Math.abs(dl / L[o].stepLength) >= Math.abs(df / L[o].freq) ? `dlhším krokom (${n2(L[f].stepLength)} m)` : `rýchlejšou frekvenciou (${n2(L[f].freq)} kr/s)`}.</p>`;
  }
  const dash = (x, f) => (x != null ? f(x) : '–');
  // the step columns only where a 10 m has a step number of its own (no column of dashes)
  const tenSteps = L.some(l => l.stepLength != null || (fly && l.freq != null) || (a.perLeg !== false && l.steps != null));
  const counted = a.perLeg !== false && L.some(l => l.steps != null);
  const tensTab = !L.length ? '' : !tenSteps ? `${insight}<table class="gt wide1"><tr><th>úsek</th><th>čas s</th><th>m/s</th></tr>
    ${L.map((l, i) => `<tr><td>${legName(a, i)}</td><td class="k">${n2(l.time)}</td><td>${n1(l.speed)}</td></tr>`).join('')}</table>`
    : `${insight}<table class="gt wide1"><tr><th></th><th class="g" colspan="2">Freelap</th><th class="gap"></th><th class="g" colspan="${(fly ? 2 : 1) + (counted ? 1 : 0)}">Kroky</th></tr>
    <tr><th>úsek</th><th>čas s</th><th>m/s</th><th class="gap"></th><th>krok m</th>${fly ? '<th>kr/s</th>' : ''}${counted ? '<th>počet</th>' : ''}</tr>
    ${L.map((l, i) => `<tr><td>${legName(a, i)}</td><td class="k">${n2(l.time)}</td><td>${n1(l.speed)}</td><td class="gap"></td><td class="k">${dash(l.stepLength, n2)}</td>${fly ? `<td>${dash(l.freq, n2)}</td>` : ''}${counted ? `<td>${dash(l.steps, x => (Number.isInteger(x) ? x : n1(x)))}</td>` : ''}</tr>`).join('')}</table>
    ${a.perLeg === false ? '<p class="note">Kroky sú z celého úseku naraz, preto má každá desiatka rovnakú frekvenciu a krok vyjde z jej času.</p>' : ''}`;
  const rateTab = nSteps && (metres || speeds) ? pairTable(a, [['kr/s', s => (s.freq != null ? n2(s.freq) : '–')], ['krok ms', s => (s.step ? ms(s.step) : '–')], ...(speeds ? [['m/s', s => (s.speed != null ? n1(s.speed) : '–')]] : [])], { groups: false }) : '';
  const next = adv ? `<p>${esc(adv.take)}</p>${adv.fix ? `<p class="q">„${esc(adv.fix.cue)}“</p><h3>${esc(adv.fix.title)}</h3>
      <p class="sp-lb">Ako to vyzerá</p><p>${esc(adv.fix.looks)}</p><p class="sp-lb">Malo by to byť skôr tak</p><p>${esc(adv.fix.should)}</p>
      <p class="sp-lb">Prečo</p><p>${esc(adv.fix.why)}</p>` : '<p>Rovnomerný beh. Na ďalší beh nič nemeň.</p>'}
      ${adv.then.map(t => `<h3>${esc(t.title)}</h3><p>${esc(t.body)}</p>`).join('')}` : '';
  // Only what is measured (Stanley, 2026-11-15): the acceleration profile (F0, Pmax) stays out.
  const sex = female ? 'female' : 'male', hM = (me?.height ?? null) / 100 || null;
  const stall = a.kind === 'accel' && run ? refold('stall', accelStallHtml(a, bestAccel)) + refold('bands', bandsHtml(a, { sex, heightM: hM })) : '';
  const mode = a.mode ?? a.kind, who = a.who;
  const edit = `<p class="lbl">Kto bežal</p><div class="seg">${Object.entries(athletes).map(([id, x]) => `<button type="button" data-sp-who="${esc(id)}"${id === who ? ' class="on"' : ''}>${esc(x.name)}</button>`).join('')}</div>
    <p class="lbl">Typ behu</p><div class="seg">${[['accel', 'Akcelerácia'], ['fly', 'Letmý'], ['rozbeh', 'Rozbeh']].map(([k, t]) => `<button type="button" data-sp-kind="${k}"${k === mode ? ' class="on"' : ''}>${t}</button>`).join('')}</div>
    ${typed ? legsFormHtml(run.legs ?? [], { vals, from: run.from ?? 0, attr: 'data-sl', title: 'Časy po 10 m · nezmeraný úsek nechaj prázdny' }) : ''}`;
  const folds = `<div class="folds">
    ${fold('next', 'Na ďalší beh', adv?.fix ? 'jedna vec' : '', next)}
    ${fold('tens', 'Desiatky', tenSteps ? 'čas, rýchlosť, krok' : 'čas, rýchlosť', tensTab)}
    ${fold('rates', 'Frekvencia každého kroku', speeds ? 'aj rýchlosť' : '', rateTab)}
    ${stall}
    ${fold('edit', 'Upraviť beh', typed ? 'kto, typ, časy' : 'kto, typ', edit)}</div>`;
  // questions go to the Chat tab (Stanley 2026-11-29: the chat at each video "je hlúposť"); this opens
  // a chat about this run there
  const ask = canAsk ? `<button class="ask" data-sp-ask="${esc(rec.id)}"><b><span>✦</span>Opýtaj sa Claude na tento ${up ? 'rozbeh' : 'beh'}</b></button>` : '';
  return `<div class="v2 v2-sprint">
    <header><div class="kick">${kick}</div><div class="meta">${meta}</div>${big}</header>
    ${lane ? `<div class="lane">${lane.svg}${laneCap ? `<div class="cap">${laneCap}</div>` : ''}</div>` : ''}
    ${fill}${cue}${plus}${tooFew}
    ${video}
    ${tiles}
    ${nSteps ? sidesHtml(a, sidesNote(a, { others })) : ''}
    ${chart ? `<h2 class="h">Kroky <small>${stepsCap}</small></h2>${chart}` : ''}
    ${table ? `<h2 class="h">Každý krok <small>${chart ? 'zem a let v ms' : `${stepsCap} · zem a let v ms`}</small></h2>${older}${table}` : ''}
    ${inote}${ask}${folds}
  </div>`;
}

// The athlete's other analysed runs as this screen uses them: others (the advice's summaries), tens (his
// other 10s of the same kind of run, for the blue card), best (his fastest other run of the same kind
// over the same metres, for the chart's "S najlepším") and bestAccel (that run when it is an acceleration
// and faster, for "kde zrýchľovanie stráca"). An analysis is kept until its record or its run changes.
const memo = new Map();
function analysed(r, runs, list, athletes) {
  const run = cleanLegs(r.runKey ? runs.find(x => x.key === r.runKey) ?? r.run ?? null : null);
  const who = run?.who ?? r.who ?? r.video?.who?.id ?? null;
  const mode = r.mode ?? (run ? null : guessKind(r, list));
  const sig = [r.runKey, mode, who, r.video?.algo, r.video?.steps?.length, r.video?.finishAt, run?.legs?.join('+'), run?.from, run?.type, athletes[who]?.height, athletes[who]?.sideLam].join('|');
  const hit = memo.get(r.id);
  if (hit?.sig === sig) return hit;
  let a = null;
  try { a = analyzeSprint(r.video, run, { mode, who, height: athletes[who]?.height ?? null, sideLam: athletes[who]?.sideLam ?? null }); } catch { /* a record that can't be read is no history */ }
  if (memo.size > 300) memo.clear();
  const out = { sig, a, run, who };
  memo.set(r.id, out);
  return out;
}
export function sprintHistory(rec, who, a, run, { list, runs, athletes }) {
  const mine = list.filter(r => r.id !== rec.id && !r.pending && r.video?.steps).map(r => ({ r, ...analysed(r, runs, list, athletes) })).filter(x => x.a && x.who === who);
  return historyOf(rec, a, run, mine);
}
// The history from his other analysed runs ([{ r, a, run }]): only runs up to the one on screen (upTo on
// the record's time), so an old run's sentences about "predošlé behy", its best run and its blue card
// never draw on a later run (2026-12-04; the card's pool since 0.52.0). A record without a time cuts nothing.
export function historyOf(rec, a, run, mine0) {
  const mine = upTo(mine0, rec?.at, x => x.r.at);
  const kind = a.mode ?? a.kind, lapOf = x => x.legs.reduce((s, y) => s + y, 0);
  const same = mine.filter(x => (x.a.mode ?? x.a.kind) === kind);
  const best = run?.legs?.length ? same.filter(x => !x.a.tooFew && x.a.steps?.length && x.run?.legs?.length === run.legs.length && (x.run.from ?? 0) === (run.from ?? 0))
    .sort((x, y) => lapOf(x.run) - lapOf(y.run))[0] ?? null : null;
  return {
    others: mine.slice(0, 12).map(x => runSummary(x.a, { at: x.r.at })).filter(Boolean),
    tens: same.filter(x => x.a.kind === 'fly').flatMap(x => (x.a.legStats ?? []).map(l => ({ time: l.time, stepLength: l.stepLength, freq: l.freq, steps: l.steps, at: x.r.at }))),
    best: best ? { a: best.a, run: best.run, at: best.r.at } : null,
    bestAccel: best && a.kind === 'accel' && lapOf(best.run) < lapOf(run) ? best.a : null,
  };
}

// The video first, the numbers when they come (Stanley, 2026-11-14: "video si viem pozrieť hneď po
// behu bez overlay"). Shown from the moment the clip is saved until the analysis lands, in the result
// screen's look (2026-12-03, css/v2.css): the head with what is known already (who, when, the kind of run,
// the Freelap time and its 10s when the run was heard), the analysis on its way in the blue card's place,
// the video, and what the screen will show once the numbers are in. Its functions as before: the video
// plays at once (attachClip moves the same player into the result), the steps redraw in place on every
// tick (data-pd-prog, upload's onProgress), a waiting clip says so, a failed one says why and gets
// "Skúsiť znova" (data-sp-retry), and "Zmazať beh" sits under it (delHtml). The record's own stage is
// shown here; the user's progress line (say / onProgress) and busy stay apart as they were.
function pendingHtml(rec, athletes) {
  const who = athletes[rec.run?.who ?? rec.who]?.name ?? '';
  const run = rec.run ? cleanLegs(rec.run) : null, kind = rec.mode ?? (run ? modeOfRun(run) : null), m = runMetres(run);
  const kick = kind === 'rozbeh' ? `Rozbeh${run?.steps ? ` ${run.steps} krokov` : ''}` : kind === 'fly' ? (m ? `Letmých ${m} m` : 'Letmý beh')
    : kind === 'accel' ? (m ? `Akcelerácia ${run.from ? `${run.from}–${run.from + m}` : m} m` : 'Akcelerácia') : 'Šprint';
  const meta = [esc(who), rec.at ? esc(whenV2(rec.at)) : ''].filter(Boolean).join(' · ');
  const big = run?.lap ? `<div class="big">${n2(run.lap)}<small>s</small></div>` : '';
  // the Freelap 10s as the result's lane, without the steps yet (the fastest 10 m of a fly tinted)
  const L = run?.legs?.length ? run.legs.map(t => ({ time: t, speed: 10 / t })) : [];
  const lane = L.length ? laneSvg({ legStats: L, kind: kind === 'accel' ? 'accel' : 'fly', from: run.from ?? 0, steps: [] }, kind !== 'accel' && L.length > 1 ? L.reduce((b, l, i) => (l.time < L[b].time ? i : b), 0) : -1) : null;
  const state = rec.error ? 'Analýza sa nedokončila' : /čaká/i.test(rec.stage ?? '') ? 'Analýza čaká v poradí' : 'Analýza beží';
  // what comes with the numbers: the result's tiles, empty for now (the step length only with Freelap times)
  const ghost = (label, unit) => `<div class="t ghost"><i>${label}</i><b>–<small>${unit}</small></b></div>`;
  const soon = `<h2 class="h">Pribudne <small>po rozbore</small></h2><div class="tiles">${ghost('Frekvencia', 'kr/s')}${run ? ghost('Krok', 'm') : ghost('Čas kroku', 's')}${ghost('Na zemi', 's')}${ghost('Let', 's')}</div>
    <p class="say">${run ? 'Každý krok s dĺžkou, ľavá a pravá, desiatky s krokom a frekvenciou a čo sa dá z tohto behu.' : 'Každý krok, ľavá a pravá. S časmi z Freelapu pribudne aj dĺžka kroku a rýchlosť.'}</p>`;
  return `<div class="v2 v2-sprint v2-pending">
    <header><div class="kick">${kick}</div><div class="meta">${meta}</div>${big}</header>
    ${lane ? `<div class="lane">${lane.svg}${lane.tint ? '<div class="cap">modrá desiatka je najrýchlejšia</div>' : ''}</div>` : ''}
    <section class="prog${rec.error ? ' err' : ''}"><div class="l">${state}</div><div data-pd-prog="${esc(rec.id)}">${pendingSteps(rec)}</div></section>
    <section class="vid"><div class="sp-vbox" data-clip="${esc(rec.id)}"><p class="note">${rec.hasClip ? 'Načítavam video…' : 'Ukladám video…'}</p></div>
      <div class="filt sp-rate"><button data-rate="1" class="on">1×</button><button data-rate="0.5">½×</button><button data-rate="0.25">¼×</button><button data-rate="0.1">⅒×</button></div></section>
    ${rec.error ? '' : soon}
  </div>`;
}
// The analysis steps alone, redrawn in place on every progress tick so the video keeps playing; the
// stage's percentage as a bar over them.
function pendingSteps(rec) {
  const pct = rec.error ? null : Number(/(\d+(?:[.,]\d+)?)\s*%/.exec(rec.stage ?? '')?.[1]?.replace(',', '.'));
  const bar = Number.isFinite(pct) ? `<div class="pbar" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><u style="width:${Math.max(2, Math.min(100, pct)).toFixed(0)}%"></u></div>` : '';
  return bar + analysisSteps({ hasClip: rec.hasClip, stage: rec.stage, error: rec.error, find: 'Hľadám kroky a postavu', result: 'Zem, vzduch, rýchlosť',
    retry: `data-sp-retry="${esc(rec.id)}"`, note: 'Môžeš ísť na ďalší beh. Výsledok sa doplní sám.' });
}


// Two taps to delete, like the jumps (Stanley 2026-11-16: "mal by som byť schopný zmazať hociakú analýzu").
const armed = new WeakMap();
function armOrGo(btn) {
  if (armed.has(btn)) { clearTimeout(armed.get(btn)); armed.delete(btn); return true; }
  const label = btn.textContent;
  btn.textContent = 'Naozaj?'; btn.classList.add('armed');
  armed.set(btn, setTimeout(() => { armed.delete(btn); btn.textContent = label; btn.classList.remove('armed'); }, 3000));
  return false;
}

// ---------- Tab ----------
// bare: the app's Tréning tab owns the buttons and the list; this root then shows only the open
// analysis (the detail screen). onProgress(text) and onDone(rec) report back to it.
export function initSprint({ root, athletes, freelap, getAthlete = () => null, roster = async () => [], cam = camera(), bare = false, onProgress = () => {}, onDone = () => {},
  saveClip = null, loadClip = null, dropClip = null, makePlayer = null, onAsk = null, onDeleted = () => {} }) {
  let unsub = null, last = '', busy = 0, progress = '', current = null;   // busy: uploads running
  let clipUrl = null, clipId = null, clipP = null;   // the open analysis's video as an object URL
  let live = null;   // the app's own player on the open clip: { id, player, input }
  let slDraft = null;   // the "doplň časy" fields as typed, { id, vals }, kept while fields come and go
  const inFlight = new Set();   // records uploading now: a second tap on "Skúsiť znova" does nothing
  const say = t => { progress = t; onProgress(t); };

  const name = r => (r.who ? athletes[r.who]?.name : null) ?? r.chip ?? '';
  const send = (_, run) => cam.run({ key: run.key, name: name(run), lap: run.lap, legs: run.legs ?? [] }).catch(() => {});
  const runs = () => freelap?.runs?.() ?? [];

  // Filmed here: the clean clip (no ring over the feet) goes for analysis at once, paired with the
  // run the recorder heard when Freelap was on. One at a time; filming can go on meanwhile.
  // Uploads go one at a time, but the next one starts as soon as the last is on the server, not
  // when its analysis ends (2026-11-15: a run waited up to 5 minutes behind the one before).
  const queue = [], started = new Set();
  const cutWindow = d => {
    const heard = d.freelap !== false ? (d.times ?? []).filter(t => t.arrived != null && t.lap > 0) : [];
    if (!heard.length) return null;
    // a run-up keeps its whole start (2026-11-29: "mal by aj mimo Freelap"): 18 steps take about 2-3 s
    // before the first gate, so 4 s more of the clip go along
    const up = heard.some(t => runs().find(r => r.key === t.key)?.type === 'rozbeh');
    const from = Math.min(...heard.map(t => t.arrived - LATENCY - t.lap)) - CUT_BEFORE - (up ? 4 : 0);
    const to = Math.max(...heard.map(t => t.arrived - LATENCY)) + CUT_AFTER;
    return to > from ? { from: Math.max(0, from), to } : null;
  };
  async function autoAnalyze(d) {
    if (started.has(d.raw)) return;
    started.add(d.raw);
    queue.push(d);
    if (queue.length > 1) return;
    while (queue.length) {
      const job = queue[0];
      try {
        const src = globalThis.Capacitor?.convertFileSrc?.(job.raw) ?? job.raw;
        const blob = await (await fetch(src)).blob();
        let file = withPath(new File([blob], 'sprint.mov', { type: 'video/quicktime', lastModified: job.recordedAt ?? Date.now() }), job.raw);
        // Only the Freelap stretch goes to the server when the run was heard before Stop (2026-11-18,
        // Stanley: "orezanie videa predtým ako ide na server"): from the start, which is the finish
        // heard minus the lap, to just after the finish, with room for the hearing's delay and a
        // standing start's first move. A 13 s clip becomes 2-4 s. Heard later or not at all: whole.
        const cut = cutWindow(job);
        if (cut) {
          const t = await trimRange(job.raw, cut.from, cut.to, undefined, file.lastModified);
          if (t) { file = t.file; job.cut = t.from; }
        }
        let onServer;
        const sent = new Promise(res => { onServer = res; });
        const done = upload(file, job, null, onServer);
        await Promise.race([sent, done]);
      } catch (e) { say(`Rozbor natočeného videa zlyhal: ${e?.message ?? e}`); draw(); }
      queue.shift();
    }
  }
  // The times the camera heard, when they come after the upload began: onto the waiting record.
  // Also when the analysis already finished (a long clip's save to Photos can outlast it): then the
  // run and the finish go straight onto the analysis.
  function timesHeard(d) {
    const l = load(), x = l.find(r => d.raw && (r.raw === d.raw || r.filmed?.raw === d.raw));
    if (!x || !d.times?.length || d.freelap === false) return;
    const t = d.times.find(y => CHIPS_BY_NAME(athletes)[y.name] === (x.video?.who?.id ?? x.who)) ?? d.times[0];
    if (x.pending || x.filmed) x.filmed = { ...(x.filmed ?? {}), times: d.times, freelap: true, raw: d.raw };
    if (!x.run) {
      x.run = runs().find(r => r.key === t.key) ?? cleanLegs({ key: t.key, lap: t.lap, legs: t.legs ?? [], who: CHIPS_BY_NAME(athletes)[t.name] ?? null });
      x.runKey = x.run.key; x.who = x.run.who ?? x.who;
    }
    if (!x.pending && x.video && x.video.finishAt == null && t.arrived != null) x.video.finishAt = +(t.arrived - LATENCY - (x.cut ?? 0)).toFixed(3);
    store(l);
    if (current === x.id) draw();
  }

  if (cam) {
    cam.on('saved', d => {
      last = d.message ?? ''; draw();
      if (d.mode && d.mode !== 'sprint') return;   // RSI and jump clips have their own flow
      // Runs the camera heard go into the Freelap history too, whether or not the page heard them.
      if (d.freelap !== false && d.times?.length && freelap?.addHeard) {
        for (const t of d.times) freelap.addHeard({ key: t.key, chip: String(t.key).split(':')[0], who: CHIPS_BY_NAME(athletes)[t.name] ?? null, lap: t.lap, legs: t.legs, raw: t.raw ?? null, at: (d.recordedAt ?? Date.now()) + (t.arrived ?? 0) * 1000 });
      }
      if (d.raw && cloudReady()) { timesHeard(d); autoAnalyze(d); } // with or without Freelap: without it, steps and contacts only
    });
    // Sprint: the clip as filmed, at Stop: the upload starts before the save to Photos.
    cam.on('recorded', d => { if (d.mode === 'sprint' && d.raw && cloudReady()) autoAnalyze(d); });
    cam.on('closed', () => { unsub?.(); unsub = null; draw(); });
  }

  async function film() {
    const on = freelap.listening();
    unsub?.();
    if (on) unsub = freelap.onRun(send);   // runs heard while the camera is open go to it
    // The recorder also hears the chips itself, to time each run exactly; it names them from this.
    const chips = Object.fromEntries(Object.entries(CHIPS).map(([chip, who]) => [chip, athletes[who]?.name ?? chip]));
    if (cloudReady()) warmCloud();   // the server starts while the athlete runs (2026-11-18)
    try { await cam.open({ fps: 120, freelap: on, chips }); } catch (e) { unsub?.(); unsub = null; alert(`Kameru sa nepodarilo otvoriť: ${e?.message ?? e}`); }
  }

  // One stored analysis, drawn with today's Freelap data (a run picked by hand wins).
  function view(rec) {
    if (rec.pending) return { a: null, run: rec.run ?? null, html: pendingHtml(rec, athletes) };
    const all = runs();
    const run = cleanLegs(rec.runKey ? all.find(r => r.key === rec.runKey) ?? rec.run ?? null : null);
    const who = run?.who ?? rec.who ?? rec.video.who?.id ?? getAthlete()?.id ?? null;
    // Akcel / Fly set by hand wins, also over the Freelap run (2026-11-29: a typed acceleration without
    // its first 10 m read as a fly)
    const a = analyzeSprint(rec.video, run, { mode: rec.mode ?? (run ? null : guessKind(rec, load())), who, height: athletes[who]?.height ?? null, sideLam: athletes[who]?.sideLam ?? null });
    // his other runs: the advice's summaries, his other 10s for the blue card, the run the chart is set against
    const h = sprintHistory(rec, who, a, run, { list: load(), runs: all, athletes });
    return { a, run, html: resultHtml(rec, a, run, all, athletes, { vals: slDraft?.id === rec.id ? slDraft.vals : null, canAsk: !!onAsk && cloudReady(), ...h }) };
  }
  // The athlete's earlier runs, as the advice compares them (their own usual contact, foot, sides).
  const othersOf = (rec, who) => { const { a, run } = view(rec); return sprintHistory(rec, who, a, run, { list: load(), runs: runs(), athletes }).others; };
  // for the chat: the analysis on screen, as numbers
  function contextOf(id) {
    const rec = load().find(r => r.id === id);
    if (!rec || rec.pending) return null;
    const { a, run } = view(rec), who = run?.who ?? rec.who ?? rec.video?.who?.id ?? null;
    const best = bestFirst10Of(a, run, runs());
    const adv = sprintAdvice(a, { others: othersOf(rec, who), bestFirst10: Number.isFinite(best) ? best : null, at: rec.at });
    return { rec, who, ctx: {
      athlete: athletes[who]?.name ?? null, sex: athletes[who]?.sex ?? null, heightCm: athletes[who]?.height ?? null,
      recordedAt: rec.at ? new Date(rec.at).toISOString() : null, kind: a.mode ?? a.kind, distanceM: a.distance,
      ...(a.mode === 'rozbeh' ? { kde: 'rozbeh na dráhe, bez doskočiska a piesku', krokovPredFreelapom: a.preSteps ?? 0 } : {}),
      freelap: run ? { lap: run.lap, legs: run.legs } : null,
      tens: (a.legStats ?? []).map((l, k) => ({ m: `${k * 10}-${k * 10 + 10}`, time: l.time, speed: l.speed, stepLength: l.stepLength, freq: l.freq, steps: l.steps,
        footInFrontCm: a.kind === 'fly' && a.looks?.legs?.[k]?.timed ? a.looks.legs[k].aheadCm : null,
        shinAtTouchdownDeg: a.looks?.legs?.[k]?.shin ?? null, trunkLeanDeg: a.looks?.legs?.[k]?.trunk ?? null })),
      phase: a.mode === 'rozbeh' ? 'rozbeh: akcelerácia od štartu do rýchlosti pred doskou' : a.kind === 'fly' ? 'maximálna rýchlosť' : 'akcelerácia z miesta a prechod',
      bestFirst10: Number.isFinite(best) ? best : null,
      run: { freq: a.freq ?? null, contact: a.contact ?? null, flight: a.flight ?? null, stepTime: a.stepTime ?? null, contactFromTo: a.contactFrom != null ? [a.contactFrom, a.contactTo] : null },
      looks: a.looks?.all ?? null, sides: a.sides ?? null,
      steps: (a.steps ?? []).map(s => ({ foot: s.foot, contact: s.contact, flight: s.flight, freq: s.freq ?? null, length: s.length ?? null, ...(s.pre ? { predFreelapom: true } : {}) })),
      advice: adv ? { take: adv.take, strength: adv.strength, cue: adv.fix?.cue ?? null, looks: adv.fix?.looks ?? null, should: adv.fix?.should ?? null } : null,
      earlierRuns: othersOf(rec, who).slice(0, 6),
    } };
  }

  // The run's record exists from the start (pending), with its clip, so the video plays at once.
  const patch = (id, f) => { const l = load(), x = l.find(r => r.id === id); if (x) { f(x); store(l); } return x; };
  // silent: a re-send the app started by itself (SERVER_REV): only its own row says how it goes, no line
  // on the training screen (4 Dec 2026: a failed sprint of 18 Nov put its error over the Skok tab)
  async function upload(file, filmed = null, retryId = null, onServer = null, fresh = false, quiet = false, silent = false) {
    const tell = silent ? () => {} : say;
    if (busy > 0 && !filmed && !retryId) return;
    if (retryId && inFlight.has(retryId)) return;
    if (!cloudReady()) { tell('Najprv ulož prístupový kľúč v nastaveniach.'); draw(); return; }
    busy++; tell(filmed ? 'Rozoberám natočený šprint…' : 'Nahrávam video…');
    let pid = retryId;
    // the same clip uploaded again: its record, not a second one (dedupe.js, 2026-12-01)
    if (!pid) {
      const at0 = filmed?.recordedAt ?? file.lastModified ?? null;
      const dup = load().find(r => (!r.pending || r.error) && !inFlight.has(r.id) && sameFilm(r.video?.recordedAt ?? r.at, at0));
      if (dup) {
        pid = dup.id;
        // the player lets go of the stored clip before it is written over; it plays again once saved
        if (live?.id === pid) { live.player?.dispose?.(); live.input?.dispose?.(); live = null; }
        patch(pid, x => { x.uploads = (x.uploads ?? 1) + 1; x.hasClip = false; });
        if (saveClip) saveClip(pid, file).then(() => { patch(pid, x => { x.hasClip = true; }); if (current === pid) draw(); }).catch(() => {});
        if (!quiet || !current) current = pid;
        onDone(load().find(r => r.id === pid));
      }
    }
    if (!pid) {
      const heard = filmed?.freelap !== false ? filmed?.times?.[0] : null;
      const run0 = heard ? runs().find(r => r.key === heard.key) ?? cleanLegs({ key: heard.key, lap: heard.lap, legs: heard.legs ?? [], who: CHIPS_BY_NAME(athletes)[heard.name] ?? null }) : null;
      const at = filmed?.recordedAt ?? file.lastModified ?? Date.now();
      // what the recorder heard stays on the record, so a retry pairs the run the same way
      const pend = { id: `sp${Date.now()}`, at, pending: true, stage: 'Nahrávam video', video: null, run: run0, runKey: run0?.key ?? null, who: run0?.who ?? getAthlete()?.id ?? null, mode: null,
        filmed: filmed ? { times: filmed.times ?? null, recordedAt: filmed.recordedAt ?? null, freelap: filmed.freelap !== false, raw: filmed.raw ?? null } : null,
        raw: filmed?.raw ?? null,   // the camera's path for this clip: late times find the record by it
        cut: filmed?.cut ?? 0 };     // s cut off the start of the clip: clip times are that much earlier
      const l = load(); l.unshift(pend);
      for (const old of l.slice(MAX)) if (old.hasClip) dropClip?.(old.id);
      store(l.slice(0, MAX));
      pid = pend.id;
      if (saveClip) saveClip(pid, file).then(() => { patch(pid, x => { x.hasClip = true; }); if (current === pid) draw(); }).catch(() => {});
      // a later clip of several picked at once waits in the list: the screen keeps the one being watched
      if (!quiet || !current) current = pid;
      onDone(pend);   // opens the run's screen now: the video first
    } else patch(pid, x => { x.error = null; x.stage = 'Nahrávam video'; });
    inFlight.add(pid);
    draw();
    let lastStage = '', lastSave = 0;
    const x0 = load().find(r => r.id === pid);
    try {
      const me = getAthlete() ?? {};
      const { result } = await analyzeInCloud(file, {
        sex: me.sex, name: me.name, height: me.height, mode: 'sprint', athletes: await roster(),
        clip: pid, fresh, who: (() => { const f = load().find(r => r.id === pid)?.filmed ?? filmed; const n = f?.freelap !== false && f?.times?.length === 1 ? f.times[0].name : null; return n ? CHIPS_BY_NAME(athletes)[n] ?? null : null; })(),
        onJob: jobId => { patch(pid, x => { x.jobId = jobId; }); onServer?.(); },
        onProgress: p => {
          const t = `${p.stage}${p.total > 1 ? ` ${Math.round((100 * p.done) / p.total)} %` : ''}…`;
          if (t === lastStage) return;
          lastStage = t; if (!silent) onProgress(t);
          const now = Date.now();
          const x = now - lastSave > 1000 ? (lastSave = now, patch(pid, r => { r.stage = t; })) : Object.assign(load().find(r => r.id === pid) ?? {}, { stage: t });
          // only the steps are redrawn: a full draw() would rebuild the <video> and restart it
          const box = current === pid && root.querySelector(`[data-pd-prog="${CSS.escape(pid)}"]`);
          if (box && x) box.innerHTML = pendingSteps({ ...x, stage: t });
        },
      });
      if (result?.error) throw new CloudError(result.error);
      const video = { steps: result.steps, looks: result.looks ?? null, start: result.start, modeGuess: result.modeGuess, algo: result.algo ?? 1, hips: 1, ...(result.sideFit ? { sideFit: result.sideFit } : {}), recordedAt: filmed?.recordedAt ?? result.recordedAt ?? file.lastModified ?? null, duration: result.duration, fps: result.fps, who: result.who ?? null };
      let run = null;
      // the times may have come in after the upload began: the record has the latest
      filmed = load().find(r => r.id === pid)?.filmed ?? filmed;
      if (filmed && filmed.freelap === false) run = null;   // Freelap was off: no times, none paired later
      else if (filmed?.times?.length) {
        // the run the recorder heard: the athlete's own when two ran, else the first
        const who = result.who?.id, heard = filmed.times;
        const t = heard.find(x => who && CHIPS_BY_NAME(athletes)[x.name] === who) ?? heard[0];
        video.finishAt = +(t.arrived - LATENCY - (x0?.cut ?? 0)).toFixed(3);
        run = runs().find(r => r.key === t.key) ?? cleanLegs({ key: t.key, lap: t.lap, legs: t.legs, who: CHIPS_BY_NAME(athletes)[t.name] ?? who ?? null, at: video.recordedAt + t.arrived * 1000 });
      } else run = pairRun(runs(), video, null);
      // run again: the run already paired and the finish already heard stay as they were
      const old = load().find(r => r.id === pid);
      if (video.finishAt == null && old?.video?.finishAt != null) video.finishAt = old.video.finishAt;
      if (retryId && old?.runKey && !(filmed?.times?.length)) run = runs().find(r => r.key === old.runKey) ?? old.run ?? run;
      // Freelap off stays off, also when run again later (filmed is gone by then): only splits typed
      // by hand (a hand: run) are kept
      const off = (filmed?.freelap === false || x0?.filmed?.freelap === false || old?.noFreelap) && !String(old?.runKey ?? '').startsWith('hand:');
      // the pending record becomes the analysis; its clip is already stored under the same id
      const rec = patch(pid, x => Object.assign(x, { at: video.recordedAt ?? x.at, video, runKey: off ? null : run?.key ?? x.runKey ?? null, run: off ? null : run ?? x.run ?? null, noFreelap: off || undefined, jobId: undefined, who: run?.who ?? x.run?.who ?? result.who?.id ?? me.id ?? null, pending: false, stage: null, error: null, filmed: null }));
      tell('');
      // the screen was opened when the run was filmed: only refresh the lists now, no jump
      if (rec) onDone(rec, { quiet: true });
    } catch (err) {
      const msg = err?.message || 'Analýza zlyhala. Skús to znova.';
      tell(msg); patch(pid, x => { x.error = msg; x.stage = null; x.srv = SERVER_REV; });
    } finally {
      busy = Math.max(0, busy - 1); inFlight.delete(pid); draw();
    }
  }

  function draw() {
    const list = load(), rec = list.find(r => r.id === current);
    if (bare) { root.innerHTML = rec ? view(rec).html + delHtml(rec) : ''; attachClip(rec); return; }
    const head = `
      <div class="card sp-go">
        <div class="sp-btns">
          ${cam ? '<button class="btn go primary" data-sp="film">Natáčať šprint</button>' : ''}
          <label class="btn go${busy > 0 ? ' disabled' : ''}">Nahrať video<input type="file" accept="video/*" hidden data-sp="file"></label>
        </div>
        <p class="note">${cam ? '120 snímok za sekundu, uloží sa do Fotiek. Keď Freelap nižšie počúva, vo videu bežia stopky. ' : ''}Nahraté video rozoberiem po krokoch: kontakt, let, frekvencia, a s časom z Freelapu aj dĺžka kroku a rýchlosť.</p>
        ${progress ? `<p class="note" aria-live="polite">${esc(progress)}</p>` : ''}
        ${last ? `<p class="sp-last">${esc(last)}</p>` : ''}
      </div>`;
    const body = rec ? view(rec).html + delHtml(rec) : '';
    const past = list.length ? `<div class="card"><h2>Rozbory</h2><ul class="sp-list">${list.map(r => {
      const who = athletes[r.run?.who ?? r.who]?.name ?? '';
      const k = r.pending ? null : r.mode ?? (r.run ? modeOfRun(r.run) : guessKind(r, load()));
      if (r.pending) return `<li><button class="sp-item${r.id === current ? ' on' : ''}" data-sp-open="${esc(r.id)}"><b>${esc(who)} · šprint · ${r.error ? 'analýza zlyhala' : 'analýza beží…'}</b><small>${esc(when(r.at))}</small></button></li>`;
      return `<li><button class="sp-item${r.id === current ? ' on' : ''}" data-sp-open="${esc(r.id)}"><b>${esc(who)} · ${KIND[k]}${r.run ? `${runMetres(cleanLegs(r.run)) ? ` ${runMetres(cleanLegs(r.run))} m` : ''} · ${n2(r.run.lap)}` : ''}</b><small>${esc(when(r.at))}</small></button></li>`;
    }).join('')}</ul></div>` : '';
    root.innerHTML = head + body + past;
    attachClip(rec);
  }

  // The app's own player (the jumps' one: decodes the clip itself) where it is there: a plain
  // <video> showed a struck-out play button on the phone (2026-11-15, RSI); same storage here.
  async function attachClip(rec) {
    const box = root.querySelector('[data-clip]');
    if (!rec?.hasClip || !box || !loadClip) return;
    if (makePlayer) {
      if (live?.id === rec.id && live.root === box) { syncHud(rec); return; }
      // The same run drawn again (its clip saved, its result in): the player already there moves
      // into the new screen and keeps playing. A new one each time restarted the video and decoded
      // the clip again while the analysis ran (2026-11-17: "prehrávanie seká").
      if (live?.id === rec.id && live.player && live.root && live.root !== box) {
        box.replaceWith(live.root);
        live.root.closest('section')?.querySelector('.sp-rate')?.classList.add('hidden');
        syncHud(rec);
        return;
      }
      live?.player?.dispose?.(); live?.input?.dispose?.();
      const mine = { id: rec.id, root: box }; live = mine;
      const blob = await loadClip(rec.id).catch(() => null);
      if (live !== mine || !box.isConnected) return;
      if (!blob) { box.innerHTML = '<p class="note">Video sa nenašlo v telefóne.</p>'; return; }
      try {
        box.innerHTML = ''; box.classList.add('player');
        const made = await makePlayer(box, blob);
        if (live !== mine || !box.isConnected) { made.player?.dispose?.(); made.input?.dispose?.(); return; }
        Object.assign(mine, made);
        syncHud(rec);
        box.closest('section')?.querySelector('.sp-rate')?.classList.add('hidden');   // the player has its own speeds
        return;
      } catch (e) { console.warn('Sprint clip: own player failed', e); box.classList.remove('player'); }
    }
    if (clipId !== rec.id) {
      if (clipUrl) URL.revokeObjectURL(clipUrl);
      clipUrl = null; clipId = rec.id;
      clipP = loadClip(rec.id).catch(() => null).then(blob => {
        if (clipId === rec.id) clipUrl = blob ? URL.createObjectURL(blob) : null;
      });
    }
    await clipP;
    if (clipId !== rec.id) return;
    const now = root.querySelector(`[data-clip="${CSS.escape(rec.id)}"]`);
    if (!now) return;
    now.innerHTML = clipUrl ? `<video src="${clipUrl}" controls playsinline muted preload="metadata"></video>` : '<p class="note">Video sa nenašlo v telefóne.</p>';
  }

  // the copy for Photos with Freelap burned in: only for a clip from the gallery (one filmed in the app
  // was written with it already)
  function burnTl(rec) { const { run, a } = view(rec); return run && rec.video?.finishAt == null ? sprintTimeline({ legs: cleanLegs(run).legs, lap: run.lap, zero: a?.kind === 'accel' ? rec.video?.start?.release ?? null : null, name: name(run) }) : null; }
  // Freelap over an uploaded clip in the player (filmed in the app it is already burned in: finishAt
  // heard), redone on every draw: times typed or corrected after the player was made (2026-11-22, a
  // fly given 0.95 / 0.94 later showed no panel) replace the old panel.
  function syncHud(rec) {
    const p = live?.id === rec.id ? live.player : null;
    if (!p?.overlays || !p.src) return;
    if (live.hud) { const i = p.overlays.indexOf(live.hud); if (i >= 0) p.overlays.splice(i, 1); live.hud = null; }
    const tl = burnTl(rec);
    if (tl) { live.hud = hudOverlay(tl, p, { W: p.src.width, H: p.src.height }); p.overlays.push(live.hud); }
    p.refresh?.();
  }
  const delHtml = rec => `<div class="v2 v2-sprint"><div class="acts">${rec.hasClip && !rec.pending && burnTl(rec) ? `<button class="btn" data-sp-burn="${esc(rec.id)}">Uložiť video s overlay do Fotiek</button>` : ''}${rec.hasClip && !rec.pending ? `<button class="btn" data-sp-again="${esc(rec.id)}">Znovu analyzovať</button>` : ''}<button class="btn danger" data-sp-del="${esc(rec.id)}">Zmazať beh</button></div></div>`;
  function remove(id) {
    const list = load(), r = list.find(x => x.id === id);
    if (!r) return;
    if (live?.id === id) { live.player?.dispose?.(); live.input?.dispose?.(); live = null; }
    store(list.filter(x => x.id !== id));
    if (r.hasClip) dropClip?.(id);
    if (current === id) current = null;
    draw(); onDeleted(r);
  }
  root.addEventListener('click', e => {
    // a step in the table: the video to a few frames before its touchdown, paused, scrolled into view
    const sk = e.target.closest('[data-sp-seek]');
    if (sk) {
      const pl = live?.id === current ? live.player : null, f = +sk.dataset.spSeek;
      if (pl && Number.isFinite(f)) { pl.pause?.(); pl.show(Math.max(0, f - 4)); live.root?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }); }
      return;
    }
    const bn = e.target.closest('[data-sp-burn]');
    if (bn) {
      const rec = load().find(x => x.id === bn.dataset.spBurn), tl = rec && burnTl(rec);
      if (tl && loadClip) loadClip(rec.id).then(blob => { if (!blob) return alert('Video sa v telefóne nenašlo.'); return burnAndSave(bn, blob, tl, { name: 'sprint' }); });
      return;
    }
    const del = e.target.closest('[data-sp-del]');
    if (del) { if (armOrGo(del)) remove(del.dataset.spDel); return; }
    if (e.target.closest('[data-sp="film"]')) return film();
    const rt = e.target.closest('[data-rate]');
    if (rt) {
      const v = root.querySelector('.sp-vbox video');
      if (v) { v.playbackRate = +rt.dataset.rate; v.defaultPlaybackRate = +rt.dataset.rate; }
      root.querySelectorAll('[data-rate]').forEach(x => x.classList.toggle('on', x === rt));
      return;
    }
    // splits typed for a video Freelap did not time: they become its run
    // the fields as typed go into the draft first, so adding or taking away a field never loses a time
    const slAdd = e.target.closest('[data-sl-add]'), slDel = e.target.closest('[data-sl-del]');
    if ((slAdd || slDel) && current) {
      const vals = fieldVals(root, 'data-sl');
      if (slAdd) vals.push(''); else if (vals.length > 1) vals.pop();
      slDraft = { id: current, vals };
      const rec = load().find(r => r.id === current), p = parseLegs(vals);
      if (slDel && rec && p && String(rec.runKey ?? '').startsWith('hand:')) saveTyped(rec, p); else draw();
      return;
    }
    const wb = e.target.closest('[data-sp-who]');
    if (wb && current) {
      const rec = load().find(r => r.id === current);
      if (!rec) return;
      // the name tapped on the new screen; a bare data-sp-who still swaps to the other athlete
      const now = rec.run?.who ?? rec.who, to = athletes[wb.dataset.spWho] ? wb.dataset.spWho : Object.keys(athletes).find(x => x !== now) ?? now;
      if (to === now) return;
      const run = rec.runKey && freelap?.setRun ? freelap.setRun(rec.runKey, { who: to }) : null;
      patch(current, x => { x.who = to; if (x.run) x.run = { ...x.run, ...(run ?? {}), who: to }; });
      draw(); onDone(load().find(r => r.id === current), { quiet: true });
      return;
    }
    const o = e.target.closest('[data-sp-open]');
    if (o) { current = o.dataset.spOpen === current ? null : o.dataset.spOpen; slDraft = null; draw(); if (current && cloudReady()) rerunOld(current); root.scrollIntoView?.({ behavior: 'smooth' }); return; }
    // "Znovu analyzovať": the stored clip to the server as a new job (fresh), the old numbers stay on
    // screen until the new ones land, as with an algorithm update (rerunOld)
    const ag = e.target.closest('[data-sp-again]');
    if (ag && loadClip) {
      const id = ag.dataset.spAgain, r0 = load().find(r => r.id === id);
      if (!r0 || inFlight.has(id)) return;
      ag.disabled = true; ag.textContent = 'Analyzujem znova…';
      loadClip(id).then(blob => {
        if (!blob) return alert('Video sa v telefóne nenašlo.');
        const file = new File([blob], 'sprint.mov', { type: blob.type || 'video/quicktime', lastModified: r0.at ?? Date.now() });
        return upload(file, r0.filmed ?? (r0.run ? { times: null, recordedAt: r0.video?.recordedAt ?? r0.at, freelap: true } : null), id, null, true);
      }).catch(() => {}).finally(() => draw());
      return;
    }
    const rt2 = e.target.closest('[data-sp-retry]');
    if (rt2 && loadClip) {
      retry(rt2.dataset.spRetry).then(ok => { if (!ok) alert('Video sa v telefóne nenašlo.'); });
      return;
    }
    const ak = e.target.closest('[data-sp-ask]');
    if (ak && onAsk) { onAsk(ak.dataset.spAsk); return; }
    const k = e.target.closest('[data-sp-kind]');
    if (k && current) {
      const list = load(), r = list.find(x => x.id === current);
      if (!r || k.classList.contains('on')) return;   // the kind it already is
      r.mode = k.dataset.spKind; store(list);
      if (r.runKey) freelap?.setRun?.(r.runKey, { type: r.mode });   // the Freelap list and Progres count it the same way
      draw(); onDone(r, { quiet: true });
    }
  });
  // on the phone the button opens Photos for the original files (the input's copy would be 30 fps)
  root.addEventListener('click', async e => {
    const lab = e.target.closest('label');
    if (!lab?.querySelector('[data-sp="file"]') || !globalThis.Capacitor?.isNativePlatform?.() || lab.classList.contains('disabled')) return;
    e.preventDefault();
    let files;
    try { files = await pickOriginals(); } catch (err) { return alert(`Galériu sa nepodarilo otvoriť: ${err?.message ?? err}`); }
    for (const [k, f] of (files ?? []).entries()) {
      while (busy > 0) await new Promise(r => setTimeout(r, 500));
      await upload(f, null, null, null, false, k > 0);
    }
  });
  root.addEventListener('change', e => {
    if (e.target.matches('[data-sp="file"]')) { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }
    if (e.target.matches('[data-sl]') && current && freelap?.addTyped) {
      const vals = fieldVals(root, 'data-sl'), p = parseLegs(vals), rec = load().find(r => r.id === current);
      slDraft = { id: current, vals };
      if (!p || !rec) return;
      saveTyped(rec, p);
    }
  });
  function saveTyped(rec, { legs, from = 0 }) {
    const run = freelap.addTyped({ who: rec.run?.who ?? rec.who ?? rec.video?.who?.id ?? getAthlete()?.id ?? null, at: rec.at, legs, from });
    if (!run) return;
    patch(rec.id, x => { x.runKey = run.key; x.run = run; x.noFreelap = undefined; });
    draw(); onDone(load().find(r => r.id === rec.id), { quiet: true });
  }

  // localhost only: lets a developer render a stored result without a server run
  if (['localhost', '127.0.0.1'].includes(globalThis.location?.hostname)) globalThis.__sprintShow = rec => { const list = load(); list.unshift(rec); store(list); current = rec.id; draw(); };

  // A run left pending by a reloaded app picks up where it was (2026-11-15: three runs were left
  // as "zlyhala" though the server had one of them done): the clip is in the phone and the server
  // finds a job it already made from it, so this only uploads what never arrived.
  function retry(id, silent = false) {
    const r0 = load().find(r => r.id === id);
    if (inFlight.has(id)) return Promise.resolve(true);
    if (!r0 || !loadClip) return Promise.resolve(false);
    return loadClip(id).then(blob => {
      if (!blob) return false;
      return upload(new File([blob], 'sprint.mov', { type: blob.type || 'video/quicktime', lastModified: r0.at ?? Date.now() }), r0.filmed ?? null, id, null, false, silent, silent).then(() => true);
    }).catch(() => false);
  }
  async function resumeAll() {
    // twice at most by itself: a clip the server can't read must not go up on every start. A run cut
    // off with no error (the app closed or was updated mid-upload) gets a third go; past that, or with
    // no clip, it shows its retry button instead of "analýza beží" for ever (2026-11-29, Stanley 15:36
    // stood on "Nahrávam video" with nothing to tap)
    const cut = r => r.pending && !r.error && !inFlight.has(r.id);
    for (const r of load().filter(r => cut(r) && (!r.hasClip || (r.tries ?? 0) >= 3))) patch(r.id, x => { x.error = 'Rozbor sa prerušil, keď sa appka zavrela.'; });
    const ids = load().filter(r => r.pending && r.hasClip && ((r.tries ?? 0) < 2 || (cut(r) && (r.tries ?? 0) < 3))).map(r => r.id);
    for (const id of ids) {
      patch(id, x => { x.error = null; x.stage = 'Pokračujem v analýze'; x.tries = (x.tries ?? 0) + 1; });
      if (!(await retry(id))) patch(id, x => { x.error = 'Video sa v telefóne nenašlo.'; });
    }
    // a run still failed goes once more when the server has changed since it failed (SERVER_REV,
    // 2026-12-04: "len otvorím appku a všetko sa prepočíta správne"), while his finger is off the screen
    for (const r of load().filter(r => r.pending && r.error && r.hasClip && (r.srv ?? 0) < SERVER_REV)) {
      await whenIdle();
      if (inFlight.has(r.id)) continue;
      patch(r.id, x => { x.srv = SERVER_REV; x.error = null; x.stage = 'Pokračujem v analýze'; });
      if (!(await retry(r.id, true))) patch(r.id, x => { x.error = 'Video sa v telefóne nenašlo.'; });
    }
  }
  // Analyses made with an older contact rule, from the last three days and with their clip in the
  // phone, go to the server once more (2026-11-15: the new rule finds the far steps the old one
  // lost). The old numbers stay on screen until the new ones land.
  // Only the analysis opened (2026-11-15 review: all of them at start meant ~250 MB on mobile data).
  async function rerunOld(only) {
    const since = Date.now() - 7 * 86400_000;
    // uploaded in the last week (the id is the upload time; `at` is when it was filmed, and a clip of
    // 4 July uploaded today never ran again: 2026-11-18)
    const added = r => Number(String(r.id).slice(2)) || r.at;
    const ids = load().filter(r => r.id === only && !r.pending && r.hasClip && r.video && (r.video.algo ?? 1) < SPRINT_ALGO && added(r) >= since && !r.rerun).map(r => r.id);
    for (const id of ids) {
      patch(id, x => { x.rerun = SPRINT_ALGO; });
      const r0 = load().find(r => r.id === id), blob = await loadClip?.(id).catch(() => null);
      if (!blob) continue;
      const file = new File([blob], 'sprint.mov', { type: blob.type || 'video/quicktime', lastModified: r0.at ?? Date.now() });
      await upload(file, r0.filmed ?? (r0.run ? { times: null, recordedAt: r0.video.recordedAt ?? r0.at, freelap: true } : null), id, null, true).catch(() => {});
    }
  }
  // The access code of a fresh install comes from build-config.json a moment after start: wait
  // for it up to 10 s before calling the waiting runs failed.
  (async () => {
    for (let i = 0; i < 20 && !cloudReady(); i++) await new Promise(r => setTimeout(r, 500));
    if (cloudReady()) return resumeAll();
    const l = load(); let ch = false;
    for (const r of l) if (r.pending && !r.error) { r.error = 'Analýza sa prerušila. Video je uložené, skús znova.'; ch = true; }
    if (ch) { store(l); draw(); }
  })();
  draw();
  return {
    shown: draw, film, upload, records: load, contextOf, remove,
    chatOf: id => load().find(r => r.id === id)?.chat ?? [],
    saveChat: (id, messages) => patch(id, x => { x.chat = messages.slice(-30); }),
    open(id) { current = id; slDraft = null; draw(); if (cloudReady()) rerunOld(id); },
    // several runs at once, picked on the list: what they were and whose (Stanley 2026-11-29). The
    // Freelap run goes along, so the Freelap list and Progres count it the same way.
    setMany(ids, { mode, who } = {}) {
      const list = load();
      for (const r of list) {
        if (!ids.includes(r.id)) continue;
        if (mode) { r.mode = mode; if (r.runKey) freelap?.setRun?.(r.runKey, { type: mode }); }
        if (who) { r.who = who; const run = r.runKey ? freelap?.setRun?.(r.runKey, { who }) : null; if (r.run) r.run = { ...r.run, ...(run ?? {}), who }; }
      }
      store(list); draw();
    },
    busy: () => busy > 0,
    // One line for the Tréning and História lists.
    summary(rec) {
      if (rec.pending) {
        const who = rec.run?.who ?? rec.who ?? null;
        return { kind: 'sprint', id: rec.id, at: rec.at, who, pending: true, uploads: rec.uploads ?? 1, title: `${athletes[who]?.name ?? ''}${who ? ' · ' : ''}šprint`, sub: rec.error ? 'analýza zlyhala' : 'analýza beží…', value: rec.run ? n2(rec.run.lap) : '…', valueSub: rec.run ? 's' : '' };
      }
      const run = cleanLegs(rec.runKey ? runs().find(r => r.key === rec.runKey) ?? rec.run ?? null : rec.run ?? null);
      const who = run?.who ?? rec.who ?? null, k = rec.mode ?? (run ? modeOfRun(run) : guessKind(rec, load()));
      // the steps the result screen shows (impossible ones dropped), so list and screen agree
      const steps = cleanSteps((rec.video.steps ?? []).filter(x => x.contact != null), { accel: k === 'accel' && !!rec.video.start, fps: rec.video.fps ?? 120 });
      const contact = steps.length ? steps.reduce((a, x) => a + (x.contact ?? 0), 0) / steps.length : null;
      return {
        kind: 'sprint', id: rec.id, at: rec.at, who, mode: k, uploads: rec.uploads ?? 1,
        title: `${athletes[who]?.name ?? ''}${who ? ' · ' : ''}${k === 'rozbeh' ? `rozbeh${run?.steps ? ` ${run.steps} kr.` : ''}` : `${k === 'accel' ? 'akcel' : 'letmých'}${runMetres(run) ? ` ${(run.from ?? 0) + runMetres(run)} m` : ''}`}`,
        sub: run ? (run.legs.length > 1 || run.from ? [...Array(Math.round((run.from ?? 0) / 10)).fill('–'), ...run.legs.map(n2)].join(' + ') : 'Freelap') : `zem ${contact != null ? n3(contact) : '–'} s · bez Freelapu`,
        value: run ? n2(run.lap) : `${steps.length}`, valueSub: run ? 's' : 'krokov',
      };
    },
  };
}
