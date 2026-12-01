// The three tabs since 2026-11-14 (Stanley approved the mockup: "prerob to"): Tréning (pick Skok /
// Šprint / RSI, film or upload, Freelap, today's analyses), História (every analysis, filtered),
// Progres (trends for the athlete chosen in the header, then PB and goal). Every row opens its
// detail screen. The capture and analysis code stays in each module; this file only lists and
// routes.
import { modeOfRun } from './analysis/sprint.js';
import { airLabel } from './history.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x, dp) => (Number.isFinite(x) ? Number(x).toFixed(dp).replace('.', ',') : '–');
const dayKey = t => new Date(t).toLocaleDateString('sv-SE');
const hm = t => new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' });
const dayName = t => new Date(t).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric' });
const LABEL = { sprint: 'ŠP', rsi: 'RSI', skok: 'SK', rozbeh: 'RB' };
const PHASE = { pen: 'predposl.', plant: 'plant', takeoff: 'odraz', flight: 'let', landing: 'dopad' };

// The jump attempts as list lines.
export function jumpSummary(r, athletes) {
  // a distance the analysis withheld (no runway measured: IMG_5166 read 2.74 m from the arc) is not shown
  const est = r.metrics?.estDistance?.s !== 'hidden' ? r.metrics?.estDistance?.v : undefined;
  const weak = (r.phases ?? []).filter(p => Number.isFinite(p.score)).sort((a, b) => a.score - b.score)[0];
  return {
    kind: 'skok', id: r.id, who: r.athlete, at: Date.parse(r.recordedAt || r.analysedAt), order: Date.parse(r.analysedAt) || 0, uploads: r.uploads ?? 1,
    title: `${athletes[r.athlete]?.name ?? ''} · skok${r.runup ? ` z ${r.runup} krokov` : ''}`,
    sub: weak ? `najslabšie ${PHASE[weak.id] ?? weak.id} ${Math.round(weak.score)}` : '',
    air: airLabel(r),   // time in the air, first on the line (Stanley, 2026-11-23)
    value: Number.isFinite(r.score) ? String(Math.round(r.score)) : '–', valueSub: r.measured > 0 ? `${num(r.measured, 2)} m` : Number.isFinite(est) ? `≈ ${num(est, 2)} m` : 'skóre',   // the tape without ≈
  };
}

// a sprint set to Rozbeh counts as a run-up in the lists and the filter (Stanley 2026-11-29: "zmenil som
// šprint na rozbeh, ale vo filtri mi ho neukáže ako rozbeh"); it still opens as the sprint it was filmed as
const shownKind = it => (it.kind === 'sprint' && it.mode === 'rozbeh' ? 'rozbeh' : it.kind);

// A row slides left to show Vymazať, as in iPhone lists (Stanley, 2026-12-01). A row still on its
// way to the server (bg:) has nothing to delete yet.
// Best first (2026-12-01, Stanley: "zoradiť napríklad podľa najvyššieho RSI"): rows of one kind and
// unit together, groups in the order of their newest row, the best value first in each (a time: the
// lowest), rows still running or without a number last.
const rowValue = it => { const v = parseFloat(String(it.value ?? '').replace(',', '.')); return it.pending || !Number.isFinite(v) ? null : v; };
const lowerBetter = it => it.valueSub === 's' || it.valueSub === '1–11 m';
const groupOf = it => (shownKind(it) === 'skok' ? 'skok' : `${shownKind(it)}|${it.valueSub ?? ''}`);
// the list's heading with the switch between newest and best first
const headHtml = (label, sort) => `<div class="feed-head"><p class="feed-day">${label}</p><button class="sort-go" data-sortf="${sort === 'best' ? 'time' : 'best'}">⇅ ${sort === 'best' ? 'Najnovšie hore' : 'Najlepšie hore'}</button></div>`;
export function bestFirst(list) {
  const order = new Map();
  for (const it of [...list].sort((a, b) => b.at - a.at)) if (!order.has(groupOf(it))) order.set(groupOf(it), order.size);
  return [...list].sort((a, b) => {
    const g = order.get(groupOf(a)) - order.get(groupOf(b));
    if (g) return g;
    const va = rowValue(a), vb = rowValue(b);
    if (va == null || vb == null) return (va == null) - (vb == null) || b.at - a.at;
    return (lowerBetter(a) ? va - vb : vb - va) || b.at - a.at;
  });
}
export function itemHtml(it, opts = {}) {
  const row = rowHtml(it, opts);
  if (String(it.id).startsWith('bg:')) return row;
  const same = JSON.stringify(it.same ?? [{ kind: it.kind, id: it.id, who: it.who ?? null }]);
  return `<div class="swipe-row" data-del-items="${esc(same)}"><button class="feed-del" type="button" data-feed-del>Vymazať</button>${row}</div>`;
}
// Whose row, at a glance (2026-12-01, Stanley: "Miška nech má inú farbu aj ja"): a stripe in the
// athlete's colour and the name in it. The badge keeps the kind's colour.
const whoClass = it => (it.who ? ` who-${String(it.who).replace(/[^a-z0-9_-]/gi, '')}` : '');
function titleHtml(it) {
  const m = it.who ? /^(.+?) · (.*)$/.exec(it.title ?? '') : null;
  return m ? `<span class="who-n">${esc(m[1])}</span> · ${esc(m[2])}` : esc(it.title);
}
function rowHtml(it, { showTime = true, showDay = false } = {}) {
  return `<button class="feed-item${whoClass(it)}" data-item="${esc(it.kind)}" data-id="${esc(it.id)}" data-who="${esc(it.who ?? '')}">
    <span class="feed-ic k-${shownKind(it)}">${LABEL[shownKind(it)]}</span>
    <span class="feed-t"><b>${titleHtml(it)}</b><small>${showTime ? `${showDay ? `${esc(dayName(it.at))} ` : ''}${hm(it.at)}${it.air || it.sub ? ' · ' : ''}` : ''}${it.air ? `<b class="feed-air">${esc(it.air)}</b>${it.sub ? ' · ' : ''}` : ''}${esc(it.sub)}${it.uploads > 1 ? `${it.air || it.sub || showTime ? ' · ' : ''}nahrané ${it.uploads}×` : ''}</small></span>
    <span class="feed-v">${esc(it.value)}<small>${esc(it.valueSub)}</small></span></button>`;
}

// Who the lists show, and the way into picking several rows (Stanley 2026-11-29: "filtrovať aj podľa
// atléta" and "viacero zápisov selectnúť a zmeniť napríklad fly na rozbeh").
export function whoBarHtml(athletes, who, picking = false) {
  const b = (v, l) => `<button data-whof="${esc(v)}" class="${who === v ? 'on' : ''}">${esc(l)}</button>`;
  return `<div class="who-bar"><div class="filt">${b('', 'Obaja')}${Object.entries(athletes).map(([k, a]) => b(k, a.name)).join('')}</div>`
    + `<button class="sel-go" data-sel="start">${picking ? 'Hotovo' : 'Vybrať'}</button></div>`;
}

// All analyses, newest first; filter: 'all' | 'skok' | 'sprint' | 'rsi'; who: an athlete or '' for both.
export function listHtml(items, filter = 'all', dayExtra = null, who = '', sort = 'time') {
  const list = items.filter(it => (filter === 'all' || shownKind(it) === filter) && (!who || it.who === who)).sort((a, b) => b.at - a.at);
  if (!list.length) return '<p class="note">Zatiaľ tu nič nie je.</p>';
  // best first across all days: one list, each row with its day
  if (sort === 'best') return `${headHtml('Všetko · najlepšie hore', sort)}${bestFirst(list).map(it => itemHtml(it, { showDay: true })).join('')}`;
  let day = '', out = headHtml('Najnovšie hore', sort);
  for (const it of list) {
    const d = dayKey(it.at);
    if (d !== day) { day = d; out += `<p class="feed-day">${d === dayKey(Date.now()) ? 'Dnes' : esc(dayName(it.at))}</p>${dayExtra && (filter === 'all' || filter === 'skok') ? dayExtra(d) : ''}`; }
    out += itemHtml(it);
  }
  return out;
}

export function todayHtml(items, dayExtra = null, { who = '', bar = '', sort = 'time' } = {}) {
  const all = items.filter(it => dayKey(it.at) === dayKey(Date.now())), mine = all.filter(it => !who || it.who === who).sort((a, b) => b.at - a.at);
  const today = sort === 'best' ? bestFirst(mine) : mine;
  return `${headHtml(`Dnes · ${sort === 'best' ? 'najlepšie' : 'najnovšie'} hore`, sort)}${dayExtra ? dayExtra(dayKey(Date.now())) : ''}${all.length ? bar : ''}${today.length ? today.map(it => itemHtml(it)).join('') : `<p class="note">${all.length ? 'Dnes od tohto atléta nič.' : 'Dnes ešte nič. Natoč alebo nahraj video.'}</p>`}`;
}

// ---------- Progres ----------
function spark(v, lowerBetter) {
  if (v.length < 2) return '';
  const a = Math.min(...v), b = Math.max(...v), W = 120, H = 34;
  const y = x => (lowerBetter ? 5 + ((x - a) / (b - a || 1)) * (H - 10) : H - 5 - ((x - a) / (b - a || 1)) * (H - 10));
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${y(x).toFixed(1)}`);
  const [lx, ly] = pts.at(-1).split(',');
  return `<svg class="trend-spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline points="${pts.join(' ')}"/><circle cx="${lx}" cy="${ly}" r="3.5"/></svg>`;
}
// Per day: the day's best value.
function byDay(points, lowerBetter) {
  const m = new Map();
  for (const { at, v } of points) {
    if (!Number.isFinite(v)) continue;
    const d = dayKey(at), prev = m.get(d);
    if (prev == null || (lowerBetter ? v < prev.v : v > prev.v)) m.set(d, { at, v });
  }
  return [...m.values()].sort((x, y) => x.at - y.at);
}
function trendCard(label, series, { unit = '', dp = 2, lowerBetter = false, color = 'g' } = {}) {
  if (!series.length) return '';
  const v = series.map(p => p.v), best = lowerBetter ? Math.min(...v) : Math.max(...v);
  const bestAt = series.find(p => p.v === best)?.at;
  return `<div class="card trend-card t-${color}"><div><p class="trend-l">${esc(label)}</p>
    <p class="trend-v">${num(v.at(-1), dp)}<span>${unit ? ` ${unit}` : ''}</span></p>
    <p class="trend-l">najlepšie ${num(best, dp)}${unit ? ` ${unit}` : ''}${bestAt ? ` · ${esc(dayName(bestAt))}` : ''} · ${series.length} ${series.length === 1 ? 'deň' : series.length < 5 ? 'dni' : 'dní'}</p></div>${spark(v, lowerBetter)}</div>`;
}

// modes: Freelap run key -> fly / accel / rozbeh as set on its analysis (the lists show that one; a
// typed run kept no type of its own and Progres guessed "fly" from its times, 2026-12-01, Stanley:
// "keď zmením fly na rozbeh, nech sa to odzrkadlí aj tu")
export function trendsHtml({ who, name, runs, attempts, rsi, rozbeh = [], modes = new Map() }) {
  const modeOf = r => modes.get(r.key) ?? modeOfRun(r);
  const mine = runs.filter(r => r.who === who && r.legs?.length >= 2);
  const fly = byDay(mine.filter(r => modeOf(r) === 'fly').map(r => ({ at: r.at, v: Math.min(...r.legs) })), true);
  const acc = byDay(mine.filter(r => modeOf(r) === 'accel').map(r => ({ at: r.at, v: r.legs[0] })), true);
  const score = byDay(attempts.map(r => ({ at: Date.parse(r.recordedAt || r.analysedAt), v: r.score })), false);
  const rsiDays = byDay(rsi.filter(x => x.who === who).flatMap(({ rec }) => (rec.jumps ?? []).map(j => ({ at: Date.parse(rec.at), v: j.rsi }))), false);
  const vert = byDay(rsi.filter(x => x.who === who && !(x.rec.jumps ?? []).length).flatMap(({ rec }) => (rec.standing ?? []).map(j => ({ at: Date.parse(rec.at), v: j.heightCm }))), false);
  // Run-ups, one pair of cards per number of steps: 1-11 m and 11-21 m before the board. With a cone
  // at 6 m the last two splits make 1-11 (2026-11-19, cones 1 · 6 · 11 · 21 m); a 5 m split alone
  // was shown as "the last 10 m" before.
  const ups = runs.filter(r => r.who === who && modeOf(r) === 'rozbeh' && r.legs?.length);
  const s1 = r => (r.legs.length >= 3 ? r.legs.at(-1) + r.legs.at(-2) : r.legs.at(-1));
  const s2 = r => (r.legs.length >= 3 ? r.legs.at(-3) : r.legs.length === 2 ? r.legs[0] : null);
  const upCards = [...new Set(ups.map(r => r.steps ?? 0))].sort((a, b) => b - a).flatMap(n => {
    const mine = ups.filter(r => (r.steps ?? 0) === n), lb = `Rozbeh${n ? ` ${n} krokov` : ''}`;
    return [trendCard(`${lb} · 1–11 m`, byDay(mine.map(r => ({ at: r.at, v: s1(r) })), true), { unit: 's', lowerBetter: true }),
      trendCard(`${lb} · 11–21 m`, byDay(mine.filter(r => s2(r) != null).map(r => ({ at: r.at, v: s2(r) })), true), { unit: 's', lowerBetter: true })];
  });
  // the take-off of the run-ups analysed from video, the day's mean
  const rbDay = (key) => { const m = new Map(); for (const r of (rozbeh ?? []).filter(x => x.who === who && x[key.split('.')[0]]?.contact != null)) { const d = new Date(r.recordedAt ?? r.at).toLocaleDateString('sv-SE'); (m.get(d) ?? m.set(d, []).get(d)).push({ at: r.recordedAt ?? r.at, v: r[key.split('.')[0]].contact }); } return [...m.values()].map(l => ({ at: l[0].at, v: l.reduce((a, x) => a + x.v, 0) / l.length })).sort((a, b) => a.at - b.at); };
  upCards.push(trendCard('Rozbeh · kontakt na doske (priemer dňa)', rbDay('take.contact'), { unit: 's', dp: 3, lowerBetter: true }));
  const cards = [
    trendCard('Letmá desiatka (najlepšia z dňa)', fly, { unit: 's', lowerBetter: true }),
    trendCard('0–10 m z rúk', acc, { unit: 's', lowerBetter: true }),
    ...upCards,
    trendCard('Skóre techniky skoku', score, { dp: 0, color: 'p' }),
    trendCard('RSI (najlepšie z dňa)', rsiDays, { color: 'o' }),
    trendCard('Výskok z miesta', vert, { unit: 'cm', dp: 1, color: 'o' }),
  ].join('');
  return `<div class="card"><h2>Progres</h2><p class="note">${esc(name)} · prepni atléta hore.</p></div>${cards || '<div class="card"><p class="note">Zatiaľ žiadne merania. Pribudnú s Freelapom, skokmi a RSI.</p></div>'}`;
}
