// The three tabs since 2026-11-14 (Stanley approved the mockup: "prerob to"): Tréning (pick Skok /
// Šprint / RSI, film or upload, Freelap, today's analyses), História (every analysis, filtered),
// Progres (trends for the athlete chosen in the header, then PB and goal). Every row opens its
// detail screen. The capture and analysis code stays in each module; this file only lists and
// routes.
import { modeOfRun, isFlyRun } from './analysis/sprint.js';
import { airLabel } from './history.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x, dp) => (Number.isFinite(x) ? Number(x).toFixed(dp).replace('.', ',') : '–');
const dayKey = t => new Date(t).toLocaleDateString('sv-SE');
const hm = t => new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' });
const dayName = t => new Date(t).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric' });
const LABEL = { sprint: 'ŠP', rsi: 'RSI', skok: 'SK', rozbeh: 'RB' };
// drill names for the Progres tiles (as rsi-view names them)
const DRILL = { drop_jump: 'drop jump', drop_jump_single: 'drop jump jednonož', pogo: 'pogo', pogo_cones: 'pogo cez klobúčiky', repeated_hops: 'opakované odrazy', hops: 'odrazy', hurdle_hops: 'odrazy cez prekážky', single_leg_hops: 'odrazy jednonož', cmj: 'CMJ', squat_jump: 'SJ', other: 'iný cvik', unknown: 'neznámy cvik' };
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
function rowHtml(it, { showTime = true, showDay = false, rank = null } = {}) {
  return `<button class="feed-item${whoClass(it)}" data-item="${esc(it.kind)}" data-id="${esc(it.id)}" data-who="${esc(it.who ?? '')}">${rank != null ? `<span class="feed-rank">${rank}</span>` : ''}
    <span class="feed-ic k-${shownKind(it)}">${LABEL[shownKind(it)]}</span>
    <span class="feed-t"><b>${titleHtml(it)}</b><small>${showTime ? `${showDay ? `${esc(dayName(it.at))} ` : ''}${hm(it.at)}${it.air || it.sub ? ' · ' : ''}` : ''}${it.air ? `<b class="feed-air">${esc(it.air)}</b>${it.sub ? ' · ' : ''}` : ''}${esc(it.sub)}${it.uploads > 1 ? `${it.air || it.sub || showTime ? ' · ' : ''}nahrané ${it.uploads}×` : ''}</small></span>
    <span class="feed-v">${esc(it.value)}<small>${esc(it.valueSub)}</small></span></button>`;
}

// Who the lists show, and the way into picking several rows (Stanley 2026-11-29: "filtrovať aj podľa
// atléta" and "viacero zápisov selectnúť a zmeniť napríklad fly na rozbeh").
export function whoBarHtml(athletes, who, picking = false) {
  // each athlete's chip in their colour (2026-12-01 design)
  const b = (v, l) => `<button data-whof="${esc(v)}" class="${who === v ? 'on' : ''}${v ? ` who-${esc(v)}` : ''}">${v ? '<i class="who-dot"></i>' : ''}${esc(l)}</button>`;
  return `<div class="who-bar"><div class="filt">${b('', 'Obaja')}${Object.entries(athletes).map(([k, a]) => b(k, a.name)).join('')}</div>`
    + `<button class="sel-go" data-sel="start">${picking ? 'Hotovo' : 'Vybrať'}</button></div>`;
}

// All analyses, newest first; filter: 'all' | 'skok' | 'sprint' | 'rsi'; who: an athlete or '' for both.
export function listHtml(items, filter = 'all', dayExtra = null, who = '', sort = 'time') {
  const list = items.filter(it => (filter === 'all' || shownKind(it) === filter) && (!who || it.who === who)).sort((a, b) => b.at - a.at);
  if (!list.length) return '<p class="note">Zatiaľ tu nič nie je.</p>';
  // best first across all days: one list, each row with its day
  // ranked within each kind and unit, so a 1 is that drill's best (2026-12-01 design)
  if (sort === 'best') { let g = null, n = 0; return `${headHtml('Všetko · najlepšie hore', sort)}${bestFirst(list).map(it => { if (groupOf(it) !== g) { g = groupOf(it); n = 0; } n++; return itemHtml(it, { showDay: true, rank: rowValue(it) != null ? n : null }); }).join('')}`; }
  let day = '', out = headHtml('Najnovšie hore', sort);
  for (const it of list) {
    const d = dayKey(it.at);
    if (d !== day) { day = d; out += `<p class="feed-day">${d === dayKey(Date.now()) ? 'Dnes' : esc(dayName(it.at))}</p>${dayExtra && (filter === 'all' || filter === 'skok') ? dayExtra(d) : ''}`; }
    out += itemHtml(it);
  }
  return out;
}

// The day at a glance (2026-12-01 design): each athlete's best of the kind picked above (else of what
// they did most), in their colour, and how many clips there are.
function dayBestHtml(all, athletes, kind) {
  if (!athletes || !all.length) return '';
  const done = all.filter(it => !it.pending && rowValue(it) != null);
  const cells = Object.entries(athletes).map(([id, a]) => {
    const mine = done.filter(it => it.who === id);
    if (!mine.length) return '';
    const of = mine.filter(it => shownKind(it) === kind);
    const pool = of.length ? of : mine;
    const best = bestFirst(pool)[0];
    return `<button class="db-cell db-link who-${esc(id)}" data-item="${esc(best.kind)}" data-id="${esc(best.id)}" data-who="${esc(best.who ?? '')}"><span>${esc(a.name)}</span><b>${esc(best.value)}</b><small>najlepšie · ${esc(best.valueSub || LABEL[shownKind(best)])}</small></button>`;
  }).filter(Boolean);
  if (!cells.length) return '';
  return `<div class="day-best">${cells.join('')}<div class="db-cell"><span>Spolu</span><b>${all.length}</b><small>${all.length === 1 ? 'video' : all.length < 5 ? 'videá' : 'videí'}</small></div></div>`;
}
// One athlete picked (2026-12-01, Stanley: "keď prepnem na Stanley, nech je počet videí len mojich a len
// moje stats"): that athlete's own tiles for the kind picked above (stats from the app) and their clips.
function myDayHtml(who, athletes, mine, stats, day) {
  const tiles = (stats?.(who, day) ?? []).filter(t => t && t.value != null);
  const n = mine.length;
  // a tile against last time: green when better, grey otherwise (what improved is what gets named)
  // a tile with its clip opens it (the list's own tap handler reads data-item / data-id / data-who)
  const tag = t => (t.open ? `button class="db-cell db-link who-${esc(who)}" data-item="${esc(t.open.item)}" data-id="${esc(t.open.id)}" data-who="${esc(t.open.who ?? '')}"` : `div class="db-cell who-${esc(who)}"`);
  const cells = [...tiles.map(t => `<${tag(t)}><span>${esc(t.label)}</span><b>${esc(t.value)}${t.unit ? `<small class="db-u"> ${esc(t.unit)}</small>` : ''}</b>${t.prev ? `<small class="${t.better ? 'db-up' : ''}">${t.better ? '▲ ' : ''}minule ${esc(t.prev)}</small>` : t.sub ? `<small>${esc(t.sub)}</small>` : ''}</${t.open ? 'button' : 'div'}>`),
    `<div class="db-cell"><span>Videá</span><b>${n}</b><small>${esc(athletes?.[who]?.name ?? '')}${day === dayKey(Date.now()) ? ' dnes' : ''}</small></div>`];
  return `<div class="day-best${cells.length === 4 ? ' four' : ''}">${cells.join('')}</div>`;
}
// The Tréning list is the kind picked above (2026-12-01, Stanley: "keď som na Rozbehu, nemali by sa
// ukazovať len rozbehy? a ak dnes nič, tak z minula"): today's rows of that kind, or the last day that
// had any, named by its date.
export function todayHtml(items, dayExtra = null, { who = '', bar = '', sort = 'time', athletes = null, kind = null, stats = null } = {}) {
  const ofKind = kind ? items.filter(it => shownKind(it) === kind) : items;
  const now = dayKey(Date.now());
  const days = [...new Set(ofKind.filter(it => !who || it.who === who).map(it => dayKey(it.at)))].sort();
  const day = days.includes(now) || !days.length ? now : days.at(-1);
  const all = ofKind.filter(it => dayKey(it.at) === day), mine = all.filter(it => !who || it.who === who).sort((a, b) => b.at - a.at);
  const shown = sort === 'best' ? bestFirst(mine) : mine;
  const label = day === now ? 'Dnes' : `Naposledy · ${dayName(all[0]?.at ?? Date.now())}`;
  const what = { skok: 'skok', rozbeh: 'rozbeh', sprint: 'šprint', rsi: 'cvik na odrazy' }[kind] ?? 'video';
  return `${headHtml(`${label} · ${sort === 'best' ? 'najlepšie' : 'najnovšie'} hore`, sort)}${who && mine.length ? myDayHtml(who, athletes, mine, stats, day) : dayBestHtml(all, athletes, kind)}${dayExtra ? dayExtra(day) : ''}${all.length || who ? bar : ''}${shown.length ? shown.map(it => itemHtml(it)).join('') : `<p class="note">${all.length ? 'Od tohto atléta tu nič.' : `Zatiaľ žiadny ${what}. Natoč alebo nahraj video.`}</p>`}`;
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
// A tile of the Progres grid (2026-12-01 design): latest, a small line, the best; a tap opens the chart
// of every day with its value.
function bigChart(series, lowerBetter, dp, unit) {
  const v = series.map(p => p.v);
  if (v.length < 2) return '';
  const a = Math.min(...v), b = Math.max(...v), W = 300, H = 120, P = 10;
  const y = x => (lowerBetter ? P + ((x - a) / (b - a || 1)) * (H - 2 * P) : H - P - ((x - a) / (b - a || 1)) * (H - 2 * P));
  const pts = v.map((x, i) => [P + (i / (v.length - 1)) * (W - 2 * P), y(x)]);
  return `<svg class="tr-big" viewBox="0 0 ${W} ${H}" role="img" aria-label="Graf po dňoch"><polyline points="${pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ')}"/>${pts.map(([px, py]) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.5"/>`).join('')}</svg>`;
}
function trendTile(label, series, { unit = '', dp = 2, lowerBetter = false } = {}) {
  if (!series.length) return '';
  const v = series.map(p => p.v), best = lowerBetter ? Math.min(...v) : Math.max(...v);
  const bestAt = series.find(p => p.v === best)?.at, last = v.at(-1);
  const fresh = series.length > 1 && last === best && v.slice(0, -1).every(x => (lowerBetter ? x > best : x < best));
  const foot = fresh ? `<small class="tr-new">nový najlepší · ${esc(dayName(series.at(-1).at))}</small>`
    : `<small>najlepšie ${num(best, dp)}${bestAt ? ` · ${esc(dayName(bestAt))}` : ''}</small>`;
  const days = [...series].reverse().map(p => `<li><span>${esc(dayName(p.at))}</span><b>${num(p.v, dp)}${unit ? ` ${unit}` : ''}</b></li>`).join('');
  return `<button class="tr-tile" data-tile><span class="tr-l">${esc(label)}</span><b class="tr-v">${num(last, dp)}${unit ? `<span> ${unit}</span>` : ''}</b>${spark(v, lowerBetter)}${foot}
    <span class="tr-more">${bigChart(series, lowerBetter, dp, unit)}<ul>${days}</ul></span></button>`;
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
export function trendsHtml({ who, name, runs, attempts, rsi, rozbeh = [], modes = new Map(), group = 'speed', athletes = null }) {
  const modeOf = r => modes.get(r.key) ?? modeOfRun(r);
  const mine = runs.filter(r => r.who === who && r.legs?.length >= 2);
  const fly = byDay(mine.filter(r => isFlyRun(r, modes.get(r.key))).map(r => ({ at: r.at, v: Math.min(...r.legs) })), true);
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
    const mine = ups.filter(r => (r.steps ?? 0) === n), lb = `Rozbeh${n ? ` ${n} kr.` : ''}`;
    return [trendTile(`${lb} · 1–11 m`, byDay(mine.map(r => ({ at: r.at, v: s1(r) })), true), { unit: 's', lowerBetter: true }),
      trendTile(`${lb} · 11–21 m`, byDay(mine.filter(r => s2(r) != null).map(r => ({ at: r.at, v: s2(r) })), true), { unit: 's', lowerBetter: true })];
  });
  // the take-off of the run-ups analysed from video, the day's mean
  const rbDay = (key) => { const m = new Map(); for (const r of (rozbeh ?? []).filter(x => x.who === who && x[key.split('.')[0]]?.contact != null)) { const d = new Date(r.recordedAt ?? r.at).toLocaleDateString('sv-SE'); (m.get(d) ?? m.set(d, []).get(d)).push({ at: r.recordedAt ?? r.at, v: r[key.split('.')[0]].contact }); } return [...m.values()].map(l => ({ at: l[0].at, v: l.reduce((a, x) => a + x.v, 0) / l.length })).sort((a, b) => a.at - b.at); };
  // Groups (2026-12-01 design): speed, rebounds, the jump; RSI one tile per drill
  const drills = [...new Set(rsi.filter(x => x.who === who && (x.rec.jumps ?? []).length).map(x => x.rec.exercise ?? 'other'))];
  const rsiOf = ex => byDay(rsi.filter(x => x.who === who && (x.rec.exercise ?? 'other') === ex).flatMap(({ rec }) => (rec.jumps ?? []).map(j => ({ at: Date.parse(rec.at), v: j.rsi }))), false);
  const tiles = {
    speed: [trendTile('Letmá desiatka', fly, { unit: 's', lowerBetter: true }), trendTile('0–10 m z rúk', acc, { unit: 's', lowerBetter: true }), ...upCards,
      trendTile('Kontakt na doske', rbDay('take.contact'), { unit: 's', dp: 3, lowerBetter: true })],
    rsi: [...drills.map(ex => trendTile(`RSI · ${DRILL[ex] ?? ex}`, rsiOf(ex))), trendTile('Výskok z miesta', vert, { unit: 'cm', dp: 1 })],
    jump: [trendTile('Skóre techniky skoku', score, { dp: 0 })],
  };
  const g = tiles[group] ? group : 'speed', shown = tiles[g].filter(Boolean);
  const tab = (k, l) => `<button data-tg="${k}" class="${g === k ? 'on' : ''}">${l}</button>`;
  const whoSw = athletes ? `<div class="tr-who">${Object.entries(athletes).map(([id, a]) => `<button data-tw="${esc(id)}" class="who-${esc(id)}${id === who ? ' on' : ''}"><i class="who-dot"></i>${esc(a.name)}</button>`).join('')}</div>` : '';
  return `<div class="card tr-head"><div class="tr-top"><h2>Progres</h2>${whoSw}</div><div class="filt tr-groups">${tab('speed', 'Rýchlosť')}${tab('rsi', 'Odrazy')}${tab('jump', 'Skok')}</div></div>`
    // Skok keeps the jump's own progress under the tiles, so an empty grid says nothing there
    + (shown.length ? `<div class="tr-grid">${shown.join('')}</div>` : g === 'jump' ? '' : `<div class="card"><p class="note">${esc(name)}: v tejto skupine zatiaľ nič nie je.</p></div>`);
}
