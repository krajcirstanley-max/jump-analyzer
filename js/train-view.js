// The three tabs since 2026-11-14 (Stanley approved the mockup: "prerob to"): Tréning (pick Skok /
// Šprint / RSI, film or upload, Freelap, today's analyses), História (every analysis, filtered),
// Progres (trends for the athlete chosen in the header, then PB and goal). Every row opens its
// detail screen. The capture and analysis code stays in each module; this file only lists and
// routes.
import { modeOfRun, isFlyRun } from './analysis/sprint.js';
import { airLabel } from './history.js';
import { scrubAttr } from './scrub.js';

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
    sub: r.jump?.error ? 'odraz sa vo videu nenašiel' : r.jump?.score?.unseen ? 'let a dopad vo videu nevidno, skóre sa neráta' : weak ? `najviac rezervy: ${PHASE[weak.id] ?? weak.id} ${Math.round(weak.score)}` : '',
    air: airLabel(r),   // time in the air, first on the line (Stanley, 2026-11-23)
    value: Number.isFinite(r.score) ? String(Math.round(r.score)) : '–', valueSub: r.measured > 0 ? `${num(r.measured, 2)} m` : Number.isFinite(est) ? `≈ ${num(est, 2)} m` : 'skóre',   // the tape without ≈
  };
}

// a sprint set to Rozbeh counts as a run-up in the lists and the filter (Stanley 2026-11-29: "zmenil som
// šprint na rozbeh, ale vo filtri mi ho neukáže ako rozbeh"); it still opens as the sprint it was filmed as
const shownKind = it => (it.kind === 'sprint' && it.mode === 'rozbeh' ? 'rozbeh' : it.kind);

// ---------- the lists (0.52 look, css/v2.css + css/v2-lists.css) ----------
// Calm rows: what and when on the left in grey, one bold number on the right with its unit under it.
// Everything is rendered inside <div class="v2 v2-lists">, the containers in index.html stay as
// they are. The hooks app.js reads stay: .feed-item[data-item/-id/-who], .swipe-row[data-del-items],
// [data-feed-del], [data-whof], [data-sortf], [data-sel="start"], .sel-go, .db-link[data-item].

// A row slides left to show Vymazať, as in iPhone lists (Stanley, 2026-12-01). A row still on its
// way to the server (bg:) has nothing to delete yet.
// Best first (2026-12-01, Stanley: "zoradiť napríklad podľa najvyššieho RSI"): rows of one kind and
// unit together, groups in the order of their newest row, the best value first in each (a time: the
// lowest), rows still running or without a number last.
const rowValue = it => { const v = parseFloat(String(it.value ?? '').replace(',', '.')); return it.pending || !Number.isFinite(v) ? null : v; };
const lowerBetter = it => it.valueSub === 's' || it.valueSub === '1–11 m';
const groupOf = it => (shownKind(it) === 'skok' ? 'skok' : `${shownKind(it)}|${it.valueSub ?? ''}`);
const V2 = inner => `<div class="v2 v2-lists">${inner}</div>`;
// the list's heading with the switch between newest and best first
const headHtml = (label, sort, small = false) => `<div class="feed-head"><p class="lh${small ? ' s' : ''}">${label}</p><button class="sort-go" data-sortf="${sort === 'best' ? 'time' : 'best'}">⇅ ${sort === 'best' ? 'Najnovšie hore' : 'Najlepšie hore'}</button></div>`;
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
// Whose row, at a glance (2026-12-01, Stanley: "Miška nech má inú farbu aj ja"): a small dot in the
// athlete's colour before the name (0.52: a dot, not a stripe, so the one blue stays the accent).
const whoSafe = w => String(w ?? '').replace(/[^a-z0-9_-]/gi, '');
const whoClass = it => (it.who ? ` who-${whoSafe(it.who)}` : '');
const dotHtml = who => (who ? `<i class="wd who-${whoSafe(who)}"></i>` : '');
function titleHtml(it) {
  const m = it.who ? /^(.+?) · (.*)$/.exec(it.title ?? '') : null;
  return m ? `${dotHtml(it.who)}<span class="who-n">${esc(m[1])}</span> ${esc(m[2])}` : esc(it.title);
}
function rowHtml(it, { showTime = true, showDay = false, rank = null } = {}) {
  const parts = [];
  if (showTime) parts.push(esc(`${showDay ? `${dayName(it.at)} ` : ''}${hm(it.at)}`));
  if (it.air) parts.push(`<b class="feed-air">${esc(it.air)}</b>`);   // time in the air first (2026-11-23)
  if (it.sub) parts.push(esc(it.sub));
  if (it.uploads > 1) parts.push(`nahrané ${it.uploads}×`);
  return `<button class="feed-item${whoClass(it)}${it.pending ? ' run' : ''}" data-item="${esc(it.kind)}" data-id="${esc(it.id)}" data-who="${esc(it.who ?? '')}">${rank != null ? `<span class="feed-rank">${rank}</span>` : ''}`
    + `<span class="feed-t"><b>${titleHtml(it)}</b><small>${parts.join(' · ')}</small></span>`
    + `<span class="feed-v">${esc(it.value)}<small>${esc(it.valueSub)}</small></span></button>`;
}

// Who the lists show, and the way into picking several rows (Stanley 2026-11-29: "filtrovať aj podľa
// atléta" and "viacero zápisov selectnúť a zmeniť napríklad fly na rozbeh").
export function whoBarHtml(athletes, who, picking = false) {
  const b = (v, l) => `<button data-whof="${esc(v)}" class="${who === v ? 'on' : ''}${v ? ` who-${esc(v)}` : ''}">${v ? dotHtml(v) : ''}${esc(l)}</button>`;
  return V2(`<div class="who-bar"><div class="seg wseg">${b('', 'Obaja')}${Object.entries(athletes).map(([k, a]) => b(k, a.name)).join('')}</div>`
    + `<button class="sel-go" data-sel="start">${picking ? 'Hotovo' : 'Vybrať'}</button></div>`);
}

// All analyses, newest first; filter: 'all' | 'skok' | 'sprint' | 'rsi'; who: an athlete or '' for both.
export function listHtml(items, filter = 'all', dayExtra = null, who = '', sort = 'time') {
  const list = items.filter(it => (filter === 'all' || shownKind(it) === filter) && (!who || it.who === who)).sort((a, b) => b.at - a.at);
  if (!list.length) return V2('<p class="lnote">Zatiaľ tu nič nie je.</p>');
  // best first across all days: one list, each row with its day
  // ranked within each kind and unit, so a 1 is that drill's best (2026-12-01 design)
  if (sort === 'best') { let g = null, n = 0; return V2(`${headHtml('Všetko · najlepšie hore', sort, true)}${bestFirst(list).map(it => { if (groupOf(it) !== g) { g = groupOf(it); n = 0; } n++; return itemHtml(it, { showDay: true, rank: rowValue(it) != null ? n : null }); }).join('')}`); }
  let day = '', out = headHtml('Najnovšie hore', sort, true);
  const perDay = new Map();
  for (const it of list) perDay.set(dayKey(it.at), (perDay.get(dayKey(it.at)) ?? 0) + 1);
  for (const it of list) {
    const d = dayKey(it.at);
    if (d !== day) { day = d; out += `<p class="feed-day"><span>${d === dayKey(Date.now()) ? 'Dnes' : esc(dayName(it.at))}</span><small>${videos(perDay.get(d))}</small></p>${dayExtra && (filter === 'all' || filter === 'skok') ? dayExtra(d) : ''}`; }
    out += itemHtml(it);
  }
  return V2(out);
}
const videos = n => `${n} ${n === 1 ? 'video' : n < 5 ? 'videá' : 'videí'}`;

// The day at a glance (2026-12-01 design): each athlete's best of the kind picked above (else of what
// they did most), and how many clips there are. Tiles of css/v2.css (.t).
const tilesWrap = cells => `<div class="tiles lt n${Math.min(cells.length, 4)}">${cells.join('')}</div>`;
function dayBestHtml(all, athletes, kind) {
  if (!athletes || !all.length) return '';
  const done = all.filter(it => !it.pending && rowValue(it) != null);
  const cells = Object.entries(athletes).map(([id, a]) => {
    const mine = done.filter(it => it.who === id);
    if (!mine.length) return '';
    const of = mine.filter(it => shownKind(it) === kind);
    const pool = of.length ? of : mine;
    const best = bestFirst(pool)[0];
    return `<button class="t db-cell db-link who-${esc(id)}" data-item="${esc(best.kind)}" data-id="${esc(best.id)}" data-who="${esc(best.who ?? '')}"><i>${dotHtml(id)}${esc(a.name)}</i><b>${esc(best.value)}</b><em>najlepšie · ${esc(best.valueSub || LABEL[shownKind(best)])}</em></button>`;
  }).filter(Boolean);
  if (!cells.length) return '';
  return tilesWrap([...cells, `<div class="t db-cell"><i>Spolu</i><b>${all.length}</b><em>${all.length === 1 ? 'video' : all.length < 5 ? 'videá' : 'videí'}</em></div>`]);
}
// One athlete picked (2026-12-01, Stanley: "keď prepnem na Stanley, nech je počet videí len mojich a len
// moje stats"): that athlete's own tiles for the kind picked above (stats from the app) and their clips.
function myDayHtml(who, athletes, mine, stats, day) {
  const tiles = (stats?.(who, day) ?? []).filter(t => t && t.value != null);
  const n = mine.length;
  // a tile against last time: blue ▲ when better, grey otherwise (what improved is what gets named)
  // a tile with its clip opens it (the list's own tap handler reads data-item / data-id / data-who)
  const tag = t => (t.open ? `button class="t db-cell db-link who-${esc(who)}" data-item="${esc(t.open.item)}" data-id="${esc(t.open.id)}" data-who="${esc(t.open.who ?? '')}"` : `div class="t db-cell who-${esc(who)}"`);
  const cells = [...tiles.map(t => `<${tag(t)}><i>${esc(t.label)}</i><b>${esc(t.value)}${t.unit ? `<small>${esc(t.unit)}</small>` : ''}</b>${t.prev ? `<em class="${t.better ? 'up' : ''}">${t.better ? '▲ ' : ''}minule ${esc(t.prev)}</em>` : t.sub ? `<em>${esc(t.sub)}</em>` : ''}</${t.open ? 'button' : 'div'}>`),
    `<div class="t db-cell"><i>Videá</i><b>${n}</b><em>${esc(athletes?.[who]?.name ?? '')}${day === dayKey(Date.now()) ? ' dnes' : ''}</em></div>`];
  return tilesWrap(cells);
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
  return V2(`${headHtml(`${label}${sort === 'best' ? ' · najlepšie hore' : ''}`, sort)}${who && mine.length ? myDayHtml(who, athletes, mine, stats, day) : dayBestHtml(all, athletes, kind)}${dayExtra ? dayExtra(day) : ''}${all.length || who ? bar : ''}${shown.length ? `<div class="rows">${shown.map(it => itemHtml(it)).join('')}</div>` : `<p class="lnote">${all.length ? 'Od tohto atléta tu nič.' : `Zatiaľ žiadny ${what}. Natoč alebo nahraj video.`}</p>`}`);
}

// ---------- Progres ----------
// One block per trend (0.52 look): the label, the newest day big, the best beside it, a chart of every
// day (the line in the one blue, the best so far as a grey dashed line it is set against), and every
// day in a "Každý krok" table under a fold. What it shows is what was measured: no targets.
const shortDay = t => { const d = new Date(t); return `${d.getDate()}. ${d.getMonth() + 1}.`; };
// Per day: the day's best value (the point it came from kept, with how many there were that day).
function byDay(points, lowerBetter) {
  const m = new Map();
  for (const p of points) {
    if (!Number.isFinite(p.v)) continue;
    const d = dayKey(p.at), prev = m.get(d);
    if (prev == null || (lowerBetter ? p.v < prev.v : p.v > prev.v)) m.set(d, { ...p, n: (prev?.n ?? 0) + 1 });
    else prev.n++;
  }
  return [...m.values()].sort((x, y) => x.at - y.at);
}
function chartSvg(series, lowerBetter, dp, unit = '') {
  if (series.length < 2) return '';
  const v = series.map(p => p.v), W = 340, H = 124, L = 38, R = 10, T = 10, B = 24;
  let a = Math.min(...v), b = Math.max(...v);
  // at least 3 % of the value (and two last digits) top to bottom, so a hundredth does not fill the chart
  const minSpan = Math.max(2 * 10 ** -dp, Math.abs((a + b) / 2) * 0.03);
  if (b - a < minSpan) { const c = (a + b) / 2; a = c - minSpan / 2; b = c + minSpan / 2; }
  const pad = (b - a) * 0.12; a -= pad; b += pad;
  const t0 = series[0].at, t1 = series.at(-1).at, span = t1 - t0;
  const x = (p, i) => L + (span > 0 ? (p.at - t0) / span : i / (series.length - 1)) * (W - L - R);
  const y = val => (lowerBetter ? T + ((val - a) / (b - a)) * (H - T - B) : H - B - ((val - a) / (b - a)) * (H - T - B));
  const best = lowerBetter ? Math.min(...v) : Math.max(...v);
  const pts = series.map((p, i) => [x(p, i), y(p.v)]);
  const f = n => n.toFixed(1);
  const top = lowerBetter ? Math.min(...v) : Math.max(...v), bot = lowerBetter ? Math.max(...v) : Math.min(...v);
  // a finger over the chart: that day's number (scrub.js)
  const scrub = scrubAttr(series.map((p, i) => ({ x: pts[i][0], ys: [pts[i][1]], lines: [shortDay(p.at), `${num(p.v, dp)}${unit ? ` ${unit}` : ''}${p.v === best ? ' · najlepšie' : ''}`, ...(p.n > 1 ? [`${p.n}× v ten deň`] : [])] })));
  return `<svg class="tb-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Graf po dňoch"${scrub}>`
    + `<line class="ax" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`
    + `<text class="yl" x="${L - 7}" y="${f(y(top) + 4)}" text-anchor="end">${num(top, dp)}</text>`
    + (Math.abs(y(bot) - y(top)) > 14 ? `<text class="yl" x="${L - 7}" y="${f(y(bot) + 4)}" text-anchor="end">${num(bot, dp)}</text>` : '')
    + `<line class="best" x1="${L}" x2="${W - R}" y1="${f(y(best))}" y2="${f(y(best))}"/>`
    + `<polyline points="${pts.map(p => p.map(f).join(',')).join(' ')}"/>`
    + pts.slice(0, -1).map(([px, py]) => `<circle cx="${f(px)}" cy="${f(py)}" r="3"/>`).join('')
    + `<circle class="last" cx="${f(pts.at(-1)[0])}" cy="${f(pts.at(-1)[1])}" r="5.5"/>`
    + `<text class="xl" x="${L}" y="${H - 6}">${esc(shortDay(t0))}</text><text class="xl" x="${W - R}" y="${H - 6}" text-anchor="end">${esc(shortDay(t1))}</text>`
    + '</svg>';
}
const dni = n => `${n} ${n === 1 ? 'deň' : n < 5 ? 'dni' : 'dní'}`;
// label: what; per: how a day's number is made ('best' | 'mean'); cols: two grey columns of the day
// table (default: the change against the day before and how many there were that day); more: the
// newest day's own grey line (RSI: the contact and height of the day's best rebound).
function trendBlock(label, series, { unit = '', dp = 2, lowerBetter = false, per = 'best', cols = null, more = null, count = 'počet' } = {}) {
  if (!series.length) return '';
  const v = series.map(p => p.v), best = lowerBetter ? Math.min(...v) : Math.max(...v);
  const bestAt = series.find(p => p.v === best)?.at, last = series.at(-1);
  const fresh = series.length > 1 && last.v === best && v.slice(0, -1).every(x => (lowerBetter ? x > best : x < best));
  const side = fresh ? `<em class="up">▲ nový najlepší</em>` : series.length > 1 ? `<em>najlepšie <b>${num(best, dp)}</b>${bestAt ? ` · ${esc(shortDay(bestAt))}` : ''}</em>` : '';
  const when = `${esc(dayName(last.at))}${more ? ` · ${more(last)}` : ''}`;
  const c = cols ?? [
    { h: 'zmena', f: (p, i, s) => (i ? `${p.v - s[i - 1].v > 0 ? '+' : p.v - s[i - 1].v < 0 ? '−' : '±'}${num(Math.abs(p.v - s[i - 1].v), dp)}` : '') },
    { h: count, f: p => String(p.n ?? 1) }];
  const rows = series.map((p, i) => ({ p, i })).reverse().map(({ p, i }) => `<tr><td>${esc(shortDay(p.at))}</td><td class="k">${num(p.v, dp)}</td>${c.map(col => `<td>${col.f(p, i, series)}</td>`).join('')}</tr>`).join('');
  const table = `<table class="gt wide1"><thead><tr><th>deň</th><th>${unit || 'hodnota'}</th>${c.map(col => `<th>${col.h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
  return `<section class="tb"><p class="tb-l">${esc(label)}<small>${per === 'mean' ? 'priemer dňa' : 'najlepší v deň'}</small></p>`
    + `<div class="tb-n"><b class="tb-v">${num(last.v, dp)}${unit ? `<small>${unit}</small>` : ''}</b>${side}</div>`
    + `<p class="tb-m">${when}</p>`
    + (series.length > 1 ? chartSvg(series, lowerBetter, dp, unit) : '<p class="tb-one">Krivka pribudne s ďalším dňom.</p>')
    + `<details class="fold tb-days"><summary>Každý deň<small>${dni(series.length)}</small></summary><div class="fold-in">${table}</div></details></section>`;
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
  const vert = byDay(rsi.filter(x => x.who === who && !(x.rec.jumps ?? []).length).flatMap(({ rec }) => (rec.standing ?? []).map(j => ({ at: Date.parse(rec.at), v: j.heightCm, fl: j.flightMs }))), false);
  // Run-ups, one pair per number of steps: 1-11 m and 11-21 m before the board. With a cone at 6 m
  // the last two splits make 1-11 (2026-11-19, cones 1 · 6 · 11 · 21 m); a 5 m split alone was shown
  // as "the last 10 m" before.
  const ups = runs.filter(r => r.who === who && modeOf(r) === 'rozbeh' && r.legs?.length);
  const s1 = r => (r.legs.length >= 3 ? r.legs.at(-1) + r.legs.at(-2) : r.legs.at(-1));
  const s2 = r => (r.legs.length >= 3 ? r.legs.at(-3) : r.legs.length === 2 ? r.legs[0] : null);
  const run = { unit: 's', lowerBetter: true, count: 'behov' };
  const upBlocks = [...new Set(ups.map(r => r.steps ?? 0))].sort((a, b) => b - a).flatMap(n => {
    const mine = ups.filter(r => (r.steps ?? 0) === n), lb = `Rozbeh${n ? ` ${n} kr.` : ''}`;
    return [trendBlock(`${lb} · 1–11 m`, byDay(mine.map(r => ({ at: r.at, v: s1(r) })), true), run),
      trendBlock(`${lb} · 11–21 m`, byDay(mine.filter(r => s2(r) != null).map(r => ({ at: r.at, v: s2(r) })), true), run)];
  });
  // the take-off of the run-ups analysed from video, the day's mean
  const rbDay = () => { const m = new Map(); for (const r of (rozbeh ?? []).filter(x => x.who === who && x.take?.contact != null)) { const d = new Date(r.recordedAt ?? r.at).toLocaleDateString('sv-SE'); (m.get(d) ?? m.set(d, []).get(d)).push({ at: r.recordedAt ?? r.at, v: r.take.contact }); } return [...m.values()].map(l => ({ at: l[0].at, v: l.reduce((a, x) => a + x.v, 0) / l.length, n: l.length })).sort((a, b) => a.at - b.at); };
  // RSI one block per drill; reactive work reads contact first, height after: the table and the
  // newest day's line carry the contact and the height of the day's best rebound
  const drills = [...new Set(rsi.filter(x => x.who === who && (x.rec.jumps ?? []).length).map(x => x.rec.exercise ?? 'other'))];
  const rsiOf = ex => byDay(rsi.filter(x => x.who === who && (x.rec.exercise ?? 'other') === ex).flatMap(({ rec }) => (rec.jumps ?? []).map(j => ({ at: Date.parse(rec.at), v: j.rsi, c: j.contactMs, h: j.heightCm }))), false);
  const ms = x => (Number.isFinite(x) ? String(Math.round(x)) : '–');
  const rsiOpts = { dp: 2, unit: 'RSI', cols: [{ h: 'zem ms', f: p => ms(p.c) }, { h: 'výška cm', f: p => num(p.h, 1) }], more: p => (Number.isFinite(p.c) ? `zem ${ms(p.c)} ms${Number.isFinite(p.h) ? ` · ${num(p.h, 1)} cm` : ''}` : '') };
  const blocks = {
    speed: [trendBlock('Letmá desiatka', fly, run), trendBlock('0–10 m z rúk', acc, run), ...upBlocks,
      trendBlock('Kontakt na doske', rbDay(), { unit: 's', dp: 3, lowerBetter: true, per: 'mean', count: 'rozbehov' })],
    rsi: [...drills.map(ex => trendBlock(`RSI · ${DRILL[ex] ?? ex}`, rsiOf(ex), rsiOpts)),
      trendBlock('Výskok z miesta', vert, { unit: 'cm', dp: 1, cols: [{ h: 'let ms', f: p => ms(p.fl) }, { h: 'skokov', f: p => String(p.n ?? 1) }] })],
    jump: [trendBlock('Skóre techniky skoku', score, { dp: 0, unit: 'skóre', count: 'skokov' })],
  };
  const g = blocks[group] ? group : 'speed', shown = blocks[g].filter(Boolean);
  const tab = (k, l) => `<button data-tg="${k}" class="${g === k ? 'on' : ''}">${l}</button>`;
  const whoSw = athletes ? `<div class="seg tr-who">${Object.entries(athletes).map(([id, a]) => `<button data-tw="${esc(id)}" class="who-${esc(id)}${id === who ? ' on' : ''}">${dotHtml(id)}${esc(a.name)}</button>`).join('')}</div>` : '';
  return V2(`<div class="lp-top"><h2 class="lp-h">Progres</h2>${whoSw}</div><div class="seg tr-groups">${tab('speed', 'Rýchlosť')}${tab('rsi', 'Odrazy')}${tab('jump', 'Skok')}</div>`
    // Skok keeps the jump's own progress under the blocks, so an empty list says nothing there
    + (shown.length ? `<div class="tbs">${shown.join('')}</div>` : g === 'jump' ? '' : `<p class="info"><span>i</span>${esc(name)}: v tejto skupine zatiaľ nič nie je.</p>`));
}
