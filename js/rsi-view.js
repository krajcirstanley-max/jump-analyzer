// The RSI tab: pick a clip of a plyometric drill, the server finds every contact and flight and
// names the drill, and the screen shows contact time, flight, jump height and both RSI forms.
// Results are kept per athlete in this browser (numbers only, no video) for the trend. The server
// tells who is in the clip (no athlete switch since 2026-11-12); a tap on the name moves a result.
import { analysisSteps } from './progress-steps.js';
import { sameFilm } from './dedupe.js';
import { marksTimeline } from './hud.js';
import { burnAndSave } from './burn.js';
import { scrubAttr } from './scrub.js';
import { withPath, trimJump, pickOriginals, trimRange } from './viewcopy.js';
import { analyzeInCloud, cloudReady, CloudError, warmCloud, SERVER_REV } from './cloud.js';
import { whenIdle } from './idle.js';
import { screenRsi } from './analysis/rsi.js';
import { rsiWhatIf, rsiCard, rsiStrength, drillHistory, drillKind, zo, GOAL_MS } from './analysis/rsi-advice.js';
// 2: contact edges against the frames by hand, the stand's last piece on the box (2026-11-18)
// 3: both feet counted within 12 cm (a side view read single-leg), the landing found after the feet left the picture (2026-11-18 evening)
// 4: a CMJ filmed from the front is not a box stand, two feet planted in sync count from the side (2026-11-18 late)
// 7 (2026-12-02 evening): the final server result kept (the drill's name, no box read on hurdle hops), not the first numbers
const RSI_ALGO = 7;   // 5 (2026-11-21): toe-off from the peak rise, edges rounded (blind reads of every contact)
// 6 (2026-12-02, 0.50.14): camera at 60 Hz, pogo hops no longer merged, contacts no longer 3 frames short

const NAMES = {
  drop_jump: 'Drop jump', drop_jump_single: 'Drop jump jednonož', pogo: 'Pogo', pogo_cones: 'Pogo cez klobúčiky', repeated_hops: 'Opakované odrazy',
  hops: 'Odrazy', hurdle_hops: 'Odrazy cez prekážky', cmj: 'Výskok z podrepu (CMJ)', squat_jump: 'Výskok z drepu (SJ)',
  single_leg_hops: 'Odrazy jednonož', unknown: 'Neznámy cvik', other: 'Iný cvik',
};
const LEG = { both: 'obe nohy', lr: 'obe nohy', left: 'ľavá', right: 'pravá', l: 'ľavá', r: 'pravá' };
const num = (x, dp) => (Number.isFinite(x) ? Number(x).toFixed(dp).replace('.', ',') : '–');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const key = a => `jump.rsi.${a}`;
const asHops = r => (r.exercise === 'other' && (r.jumps?.length ?? 0) >= 3 ? { ...r, exercise: 'repeated_hops' } : r);
const load = a => { try { return JSON.parse(localStorage.getItem(key(a)) || '[]').map(asHops); } catch { return []; } };
const save = (a, list) => { try { localStorage.setItem(key(a), JSON.stringify(list.slice(-200))); } catch { /* storage blocked */ } };

// Every drop jump, pogo and hop clip of an athlete as one line per day and drill: the best RSI with
// its contact and height, how many rebounds (for the chats; 2026-12-01).
function rsiHistory(who) {
  const m = new Map();
  for (const r of load(who)) {
    if (r.pending || r.error || !(r.jumps?.length || r.standing?.length)) continue;
    const day = new Date(r.at).toLocaleDateString('sv-SE'), cvik = NAMES[r.exercise] ?? r.exercise ?? '?', k = `${day}|${cvik}`;
    const o = m.get(k) ?? { den: day, cvik, klipy: 0, odrazy: 0, najRsi: null, zemMs: null, vyskaCm: null, najVyskokCm: null };
    o.klipy++; o.odrazy += r.jumps?.length ?? 0;
    for (const j of r.jumps ?? []) if (o.najRsi == null || j.rsi > o.najRsi) { o.najRsi = j.rsi; o.zemMs = j.contactMs; o.vyskaCm = j.heightCm; }
    for (const s of r.standing ?? []) if (o.najVyskokCm == null || s.heightCm > o.najVyskokCm) o.najVyskokCm = s.heightCm;
    m.set(k, o);
  }
  return [...m.values()].sort((a, b) => a.den.localeCompare(b.den));
}

// Keep only what the screen and the trend need.
// Rebounds no body makes left out of a record's numbers (screenRsi, 2 Dec 2026): best5 from the rest.
// The rebounds as read stay in rawJumps, so a later screen starts from them again.
const SCREEN = 4;   // 4: a rebound needs a hop into it, row flights within 25 %, no lost feet after the last landing; 3: a late toe-off (long contact + short flight) dropped; 2: contacts up to 2.5x the row's usual kept (1: 2x)
function screened(rec) {
  const raw = rec.rawJumps ?? rec.jumps ?? [], s = screenRsi(raw, rec.exercise), js = s.jumps;
  const top5 = js.length >= 5 ? [...js].sort((a, b) => b.rsi - a.rsi).slice(0, 5) : null;
  return { ...rec, jumps: js, rawJumps: raw, standing: (rec.standing ?? []).filter(j => j.flightMs <= 800), unread: (rec.rawJumps ? 0 : rec.unread ?? 0) + s.unread, screened: SCREEN,
    best5: top5 ? { rsi: +(top5.reduce((a, j) => a + j.rsi, 0) / 5).toFixed(2), ri: +(top5.reduce((a, j) => a + j.ri, 0) / 5).toFixed(2), contactMs: Math.round(top5.reduce((a, j) => a + j.contactMs, 0) / 5) } : null };
}
function record(r, file) { return screened(record0(r, file)); }
function record0(r, file) {
  // Which foot: the pose's own when it saw one foot on every rebound (left/right keypoints don't
  // mirror); Claude's reading of the frames otherwise.
  const leg = r.singleLeg ? r.leg : (r.named?.leg ?? r.leg);
  return {
    id: `${Date.now()}`, at: new Date().toISOString(), file: file?.name ?? '', fps: Math.round(r.fps), marks: rsiMarks(r),
    exercise: r.exercise, leg, noRebound: !!r.noRebound, boxCm: r.boxCm ?? null, boxFrom: r.boxFrom ?? null, boxEstCm: r.boxEstCm == null ? null : Math.round(r.boxEstCm),
    askBox: r.askBox, rsiErrPct: r.rsiErrPct, camera: r.camera ?? null,
    jumps: r.jumps.map(j => ({ td: j.td, t: +((r.ts?.[j.td] ?? j.td / (r.fps || 120)) - (r.ts?.[0] ?? 0)).toFixed(3), contactMs: Math.round(j.contactMs), flightMs: Math.round(j.flightMs), heightCm: +j.heightCm.toFixed(1), rsi: +j.rsi.toFixed(2), ri: +j.ri.toFixed(2), slow: j.slow, landingFlexed: j.landingFlexed, ...(j.flightIn != null ? { flightIn: Math.round(j.flightIn) } : {}) })),
    standing: (r.standing ?? []).map(j => ({ td: j.td, to: j.to, flightMs: Math.round(j.flightMs), heightCm: +j.heightCm.toFixed(1) })),
    best5: r.best5 ? { rsi: +r.best5.rsi.toFixed(2), ri: +r.best5.ri.toFixed(2), contactMs: Math.round(r.best5.contactMs) } : null,
    unread: r.unread ?? 0,
  };
}
const bestOf = rec => (rec.jumps ?? []).reduce((b, j) => (!b || j.rsi > b.rsi ? j : b), null);

// The athlete's own box, typed once (Claude's estimates of one 30 cm box ran 15-45 cm, 2026-11-17).
const BOX_KEY = who => `rsiBox:${who}`;
export function lastBox(who) { try { const v = +localStorage.getItem(BOX_KEY(who)); return v >= 5 && v <= 120 ? v : null; } catch { return null; } }
function rememberBox(who, cm) { try { localStorage.setItem(BOX_KEY(who), String(cm)); } catch {} }
// An estimate from an older analysis is not shown: it was off by up to 15 cm.
const boxShown = r => (r.boxCm && r.boxFrom !== 'estimate' ? r.boxCm : null);

// ---------- The result screen ----------
// The look approved on 2026-12-03 (mockup tools/_preview/navrh-v2-dalsie.html?s=rsi; the shared styles
// are css/v2.css, the RSI-only ones css/v2-rsi.css, everything under .v2). Top to bottom: the head (the
// drill and legs, whose and when, the best RSI), the series as a picture (an arc per rebound, a pill per
// ground contact), the blue card (analysis/rsi-advice.js: contact under 200 ms first, height after), the
// strong point, the video, the best rebound's tiles, the day's series of the same drill, every rebound,
// the (i) note. What is secondary sits in fold rows, the record's own buttons at the foot; nothing the
// old screen showed is gone.
const DAYS = ['ne', 'po', 'ut', 'st', 'št', 'pi', 'so'];
const hm = d => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
const whenV2 = at => { const d = new Date(at); return `${DAYS[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}. ${hm(d)}`; };
const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
const topStanding = rec => (rec.standing ?? []).reduce((x, y) => (!x || y.heightCm > x.heightCm ? y : x), null);
// a fold row, open or shut as he left it (the key and the listener that saves it are sprint-view.js's)
function foldOpen(name) { try { return !!JSON.parse(localStorage.getItem('jump.v2folds') || '{}')[name]; } catch { return false; } }
const fold = (name, title, small, body) => (body ? `<details class="fold" data-fold="${name}"${foldOpen(name) ? ' open' : ''}><summary>${title}${small ? `<small>${small}</small>` : ''}</summary><div class="fold-in">${body}</div></details>` : '');
const info = t => `<div class="info"><span>i</span><div>${t}</div></div>`;

// The series as a picture: time runs left to right, to scale. Each flight is an arc as high as the
// rebound, each ground contact a pill as long as it lasted, hollow from 200 ms up; under it the
// contact in ms and the RSI. The best rebound is the blue one. More than 6 rebounds go on two lines.
const INK = '#0b0b0c', BLUE = '#2b59ff', ARC = '#b9b9bf', SUB = '#55555a', MUTE = '#8b8b90';
const PER_LINE = 6, GAP = 16;
function hopsSvg(rec, bk) {
  const jumps = rec.jumps, n = jumps.length, fps = rec.fps || 0, W = 358, g = 92;
  // the flight into the first rebound, when it came from a stand (hurdle hops, hops)
  const st = (rec.standing ?? []).filter(s => (s.to ?? s.td) < jumps[0].td).at(-1) ?? null;
  const start = st && (!fps || Math.abs(st.to + (st.flightMs / 1000) * fps - jumps[0].td) <= 0.1 * fps) ? st : null;
  // a rebound left out between two (not read): a break in the line
  const joined = k => k === 0 || jumps[k].t == null || jumps[k - 1].t == null || Math.abs(jumps[k].t - (jumps[k - 1].t + (jumps[k - 1].contactMs + jumps[k - 1].flightMs) / 1000)) <= 0.08;
  const linesN = Math.ceil(n / PER_LINE), per = Math.ceil(n / linesN);
  const lines = Array.from({ length: linesN }, (_, r) => jumps.slice(r * per, (r + 1) * per).map((j, i) => ({ j, k: r * per + i })));
  const gaps = line => line.filter(({ k }, i) => i > 0 && !joined(k)).length * GAP;
  const ms = (line, r) => (r === 0 && start ? start.flightMs : 0) + line.reduce((a, { j }) => a + j.contactMs + j.flightMs, 0);
  const box = String(rec.exercise ?? '').startsWith('drop_jump') && !start ? boxShown(rec) : null, lead0 = box ? 64 : 0;
  const k = Math.min(0.115, ...lines.map((line, r) => (340 - gaps(line) - (r === 0 ? lead0 : 0)) / ms(line, r)));
  const maxH = Math.max(...jumps.map(j => j.heightCm), start?.heightCm ?? 0, box ?? 0), s = 70 / Math.max(maxH, 30);
  const top = Math.max(0, Math.floor(g - maxH * s - 24));
  const arc = (x, w, h, best, dashed) => `<path d="M${x.toFixed(1)} ${g - 2} Q${(x + w / 2).toFixed(1)} ${(g - 2 - 2 * h).toFixed(1)} ${(x + w).toFixed(1)} ${g - 2}" fill="none" stroke="${best ? BLUE : ARC}" stroke-width="${best ? 2.8 : 1.8}"${dashed ? ' stroke-dasharray="1 6"' : ''} stroke-linecap="round"/>`;
  const svgs = lines.map((line, r) => {
    const width = (r === 0 ? lead0 : 0) + ms(line, r) * k + gaps(line);
    let x = linesN === 1 && width < 300 ? (W - width) / 2 : 9;
    let o = `<rect x="0" y="${g}" width="${W}" height="3" rx="1.5" fill="${INK}"/>`;
    const sp = [];   // a finger over the series: each rebound's numbers (scrub.js)
    if (r === 0 && box) {
      const bh = box * s;
      o += `<rect x="${x.toFixed(1)}" y="${(g - bh).toFixed(1)}" width="30" height="${bh.toFixed(1)}" rx="4" fill="#e4e4e8"/>`
        + `<path d="M${(x + 30).toFixed(1)} ${(g - bh - 2).toFixed(1)} Q${(x + 60).toFixed(1)} ${(g - bh - 2).toFixed(1)} ${(x + 64).toFixed(1)} ${g - 2}" fill="none" stroke="${ARC}" stroke-width="1.8" stroke-dasharray="1 6" stroke-linecap="round"/>`
        + `<text x="${(x + 15).toFixed(1)}" y="${g + 19}" text-anchor="middle" font-size="9.5" fill="${MUTE}">debna ${box}</text>`;
      x += 64;
    }
    if (r === 0 && start) {
      const w = start.flightMs * k, h = start.heightCm * s;
      o += arc(x, w, h, false, true)
        + `<text x="${(x + w / 2).toFixed(1)}" y="${(g - h - 8).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${SUB}">${num(start.heightCm, 1)}</text>`
        + `<text x="${(x + w / 2).toFixed(1)}" y="${g + 19}" text-anchor="middle" font-size="9.5" fill="${MUTE}">štart</text>`;
      x += w;
    }
    line.forEach(({ j, k: idx }, i) => {
      if (i > 0 && !joined(idx)) { o += `<rect x="${(x + 3).toFixed(1)}" y="${g - 1}" width="${GAP - 6}" height="5" fill="#fff"/>`; x += GAP; }
      const best = idx === bk, c = Math.max(8, j.contactMs * k), w = j.flightMs * k, h = j.heightCm * s, hollow = j.contactMs >= GOAL_MS, col = best ? BLUE : INK;
      o += `<rect x="${x.toFixed(1)}" y="${g - 3}" width="${c.toFixed(1)}" height="9" rx="4.5" fill="${hollow ? '#fff' : col}" stroke="${hollow ? col : 'none'}" stroke-width="1.6"/>`
        + `<text x="${(x + c / 2).toFixed(1)}" y="${g + 21}" text-anchor="middle" font-size="10" font-weight="600" fill="${SUB}">${j.contactMs}</text>`
        + `<text x="${(x + c / 2).toFixed(1)}" y="${g + 38}" text-anchor="middle" font-size="12.5" font-weight="800" fill="${col}">${num(j.rsi, 2)}</text>`;
      x += j.contactMs * k;
      sp.push({ x: x + w / 2, ys: [g - 2 - h], lines: [`${idx + 1}. odraz${best ? ' · najlepší' : ''}`, `RSI ${num(j.rsi, 2)}`, `zem ${j.contactMs} ms`, `výška ${num(j.heightCm, 1)} cm`, `let ${j.flightMs} ms`] });
      o += arc(x, w, h, best, false)
        + `<text x="${(x + w / 2).toFixed(1)}" y="${(g - h - 8).toFixed(1)}" text-anchor="middle" font-size="${best ? 12 : 10.5}" font-weight="${best ? 800 : 600}" fill="${best ? BLUE : SUB}">${num(j.heightCm, 1)}</text>`;
      x += w;
    });
    return `<svg viewBox="0 ${top} ${W} ${150 - top}" role="img" aria-label="Odrazy série: výška, čas na zemi a RSI"${scrubAttr(sp)}>${o}</svg>`;
  }).join('');
  const broken = lines.some(line => gaps(line) > 0);
  const cap = `oblúk je výška odrazu v cm · pásik je čas na zemi v ms, plný pod ${GOAL_MS} ms · pod ním RSI${broken ? ' · medzera je neprečítaný odraz' : ''}`;
  return `<div class="lane hops">${svgs}<div class="cap">${cap}</div></div>`;
}
// Jumps from standing: an arc each, its height over it and its flight under it.
function standSvg(all, top) {
  const W = 358, g = 92, GAPS = 26, n = all.length;
  const k = Math.min(0.115, (340 - (n - 1) * GAPS) / all.reduce((a, j) => a + j.flightMs, 0));
  const maxH = Math.max(...all.map(j => j.heightCm)), s = 70 / Math.max(maxH, 30), y0 = Math.max(0, Math.floor(g - maxH * s - 24));
  const width = all.reduce((a, j) => a + j.flightMs * k, 0) + (n - 1) * GAPS;
  let x = (W - width) / 2, o = `<rect x="0" y="${g}" width="${W}" height="3" rx="1.5" fill="${INK}"/>`;
  const sp = [];
  for (const j of all) {
    const w = j.flightMs * k, h = j.heightCm * s, best = j === top;
    sp.push({ x: x + w / 2, ys: [g - 2 - h], lines: [`${sp.length + 1}. výskok${best ? ' · najvyšší' : ''}`, `výška ${num(j.heightCm, 1)} cm`, `let ${j.flightMs} ms`] });
    o += `<path d="M${x.toFixed(1)} ${g - 2} Q${(x + w / 2).toFixed(1)} ${(g - 2 - 2 * h).toFixed(1)} ${(x + w).toFixed(1)} ${g - 2}" fill="none" stroke="${best ? BLUE : ARC}" stroke-width="${best ? 2.8 : 1.8}" stroke-linecap="round"/>`
      + `<text x="${(x + w / 2).toFixed(1)}" y="${(g - h - 8).toFixed(1)}" text-anchor="middle" font-size="${best ? 12 : 10.5}" font-weight="${best ? 800 : 600}" fill="${best ? BLUE : SUB}">${num(j.heightCm, 1)}</text>`
      + `<text x="${(x + w / 2).toFixed(1)}" y="${g + 21}" text-anchor="middle" font-size="10" font-weight="600" fill="${SUB}">${j.flightMs}</text>`;
    x += w + GAPS;
  }
  return `<div class="lane hops"><svg viewBox="0 ${y0} ${W} ${122 - y0}" role="img" aria-label="Výskoky: výška a čas letu"${scrubAttr(sp)}>${o}</svg><div class="cap">oblúk je výška výskoku v cm · pod ním let v ms</div></div>`;
}

function cueHtml(c) {
  if (!c) return '';
  const lines = x => `<em>${esc(x.line ?? '')}${x.line && x.strong ? '<br>' : ''}${x.strong ? `<b>${esc(x.strong)}</b>` : ''}</em>`;
  const tg = x => `<span class="tg">${x.pre ? `<span class="pre">${esc(x.pre)} </span>` : ''}${esc(x.big)}${x.unit ? `<small>${esc(x.unit)}</small>` : ''}</span>`;
  const body = c.one ? `<div class="one">${tg(c.left)}${lines(c.left)}</div>` : `<div class="two">${[c.left, c.right].map(x => `<div><i>${esc(x.label)}</i>${tg(x)}${lines(x)}</div>`).join('')}</div>`;
  return `<div class="cue"><div class="l">${esc(c.label)}</div>${body}<div class="w"><b>${esc(c.lead)}</b>${c.text ? ` ${esc(c.text)}` : ''}</div></div>`;
}

// The day's clips of the same drill as bars: the best rebound of each, this one in blue.
function dayHtml(rec, all, now, value, standing) {
  const rows = [rec, ...drillHistory(rec, all)].filter(r => sameDay(r.at, rec.at)).map(r => ({ r, v: value(r) })).filter(x => Number.isFinite(x.v))
    .sort((a, b) => String(a.r.at).localeCompare(String(b.r.at)));
  if (rows.length < 2) return '';
  const max = Math.max(...rows.map(x => x.v)), d = new Date(rec.at), today = sameDay(rec.at, now), on = ` ${d.getDate()}. ${d.getMonth() + 1}.`;
  const series = rows.some(x => (x.r.jumps?.length ?? 0) > 1);
  const [title, cap] = standing ? [today ? 'Dnešné výskoky' : `Výskoky${on}`, 'najvyšší z klipu, cm'] : series ? [today ? 'Dnešné série' : `Série${on}`, 'najlepší odraz každej'] : [today ? 'Dnešné skoky' : `Skoky${on}`, 'RSI každého'];
  return `<h2 class="h">${title} <small>${cap}</small></h2><div class="ser">${rows.map(({ r, v }) => `<div${r.id === rec.id ? ' class="me"' : ''}><span>${hm(new Date(r.at))}</span><u style="width:${((100 * v) / max).toFixed(1)}%"></u><b>${num(v, standing ? 1 : 2)}</b></div>`).join('')}</div>`;
}
// The drill over the days: the best rebound of each day (a jump from standing: the highest).
function daysHtml(rec, all, standing) {
  const m = new Map();
  for (const r of [rec, ...drillHistory(rec, all)]) {
    const day = new Date(r.at).toLocaleDateString('sv-SE'), o = m.get(day) ?? { day, at: r.at, n: 0, b: null, box: null };
    const b = standing ? topStanding(r) : bestOf(r);
    if (!b) continue;
    o.n++;
    if (!o.b || (standing ? b.heightCm > o.b.heightCm : b.rsi > o.b.rsi)) { o.b = b; o.box = boxShown(r); }
    m.set(day, o);
  }
  const days = [...m.values()].sort((a, b) => a.day.localeCompare(b.day));
  if (days.length < 2) return '';
  const vals = days.map(o => (standing ? o.b.heightCm : o.b.rsi)), lo = Math.min(...vals), hi = Math.max(...vals), w = 326, h = 44;
  const dm = o => { const d = new Date(o.at); return `${d.getDate()}. ${d.getMonth() + 1}.`; };
  const mine = new Date(rec.at).toLocaleDateString('sv-SE');
  // the days left to right, oldest first; the dot of this clip's day is blue
  const pts = vals.map((v, i) => [6 + (i / (vals.length - 1)) * (w - 12), h - 7 - ((v - lo) / (hi - lo || 1)) * (h - 14)]);
  const daySp = scrubAttr(pts.map((p, i) => { const o = days[i]; return { x: p[0], ys: [p[1]], lines: standing ? [dm(o), `${num(o.b.heightCm, 1)} cm`, `let ${o.b.flightMs} ms`] : [`${dm(o)}${o.box ? ` · ${o.box} cm` : ''}`, `RSI ${num(o.b.rsi, 2)}`, `zem ${o.b.contactMs} ms`, `výška ${num(o.b.heightCm, 1)} cm`] }; }));
  const spark = days.length > 2 ? `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"${daySp}><polyline fill="none" stroke="${ARC}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}"/>${pts.map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4" fill="${days[i].day === mine ? BLUE : INK}"/>`).join('')}</svg>` : '';
  const body = days.slice(-8).reverse().map(o => (standing
    ? `<tr><td>${dm(o)}</td><td class="k${o.day === mine ? ' best' : ''}">${num(o.b.heightCm, 1)}</td><td>${o.b.flightMs}</td><td>${o.n}</td></tr>`
    : `<tr><td>${dm(o)}${o.box ? ` · ${o.box} cm` : ''}</td><td class="k${o.day === mine ? ' best' : ''}">${num(o.b.rsi, 2)}</td><td>${o.b.contactMs}</td><td>${num(o.b.heightCm, 1)}</td><td>${o.n}</td></tr>`)).join('');
  return `${spark}<table class="gt wide1 days"><tr><th>deň</th>${standing ? '<th>výška</th><th>let</th>' : '<th>RSI</th><th>zem</th><th>výška</th>'}<th>klipov</th></tr>${body}</table>
    <p class="note">${standing ? 'Najvyšší výskok dňa, výška v cm, let v ms.' : 'Najlepší odraz dňa: RSI, zem v ms, výška v cm.'} Modrý je deň tohto klipu.</p>`;
}

// The box of a drop jump. RSI is jump height / contact time, the box never enters it (Stanley). Its
// height is only noted: read off the video, or typed in when the video could not show it. Confirmed
// with the button or by typing (2026-12-01, Stanley: "pri zadávaní debničky má byť Potvrdiť"); a
// height carried over from the last jump waits for it. Asked at the top until confirmed, then under
// "Upraviť".
const boxConfirmed = rec => !!rec.boxCm && rec.boxFrom === 'typed' && rec.boxOk !== false;
function boxRow(rec) {
  const ok = boxConfirmed(rec);
  return `<div class="conf-row"><input data-rsi-box type="text" inputmode="numeric" autocomplete="off" placeholder="napr. 30" value="${rec.boxCm ?? ''}" aria-label="Výška debničky v cm"><span class="runup-u">cm</span>
    ${ok ? '<span class="runup-ok">✓ potvrdené</span>' : '<button class="btn small primary" data-rsi-box-ok>Potvrdiť</button>'}</div>`;
}

const whoSeg = (who, athletes) => `<p class="lbl">Kto skákal</p><div class="seg">${Object.entries(athletes).map(([id, x]) => `<button type="button" data-rsi-who="${esc(id)}"${id === who ? ' class="on"' : ''}>${esc(x.name)}</button>`).join('')}</div>`;
function actsHtml(rec, old) {
  if (rec.pending) return '<div class="acts"><button class="btn danger" data-rsi-del>Zmazať</button></div>';
  // analysed before the newest measuring (2026-11-18): one tap analyses the saved clip again, and on
  // every analysis with its clip, "Znovu analyzovať" (Stanley, 2026-11-23)
  return `<div class="acts">
    ${rec.hasClip && old && !rec.error ? `<button class="btn main" data-rsi-retry="${esc(rec.id)}">Prepočítať s novým meraním</button>` : ''}
    ${rec.marks?.length ? `<button class="btn" data-rsi-burn="${esc(rec.id)}">Uložiť video s overlay do Fotiek</button>` : ''}
    ${rec.hasClip && (!old || rec.error) ? `<button class="btn" data-rsi-retry="${esc(rec.id)}">Znovu analyzovať</button>` : ''}
    <button class="btn danger" data-rsi-del>Zmazať</button></div>`;
}

// ctx: { athletes, all (this athlete's records), now, canAsk, old (measured before the newest
// reading), naming (the drill's name is still on its way), hasPlayer }
export function rsiScreenHtml(rec, who, ctx = {}) {
  const { athletes = {}, all = [], now = Date.now(), canAsk = false, old = false, naming = false, hasPlayer = HAS_PLAYER } = ctx;
  const b = bestOf(rec), jumps = rec.jumps ?? [], n = jumps.length, many = n > 1, bk = b ? jumps.indexOf(b) : -1;
  const female = athletes[who]?.sex === 'female', box = boxShown(rec);
  const kick = `${esc(NAMES[rec.exercise] ?? rec.exercise ?? 'Odrazy')}${LEG[rec.leg] ? ` · ${esc(LEG[rec.leg])}` : ''}`;
  const meta = [esc(athletes[who]?.name ?? ''), rec.at ? whenV2(rec.at) : '', box ? `debna ${box} cm` : ''].filter(Boolean).join(' · ');
  const acc = rec.rsiErrPct ? `presnosť ±${rec.rsiErrPct[0]}–${rec.rsiErrPct[1]} %` : '';
  const head = (big, sub) => `<header><div class="kick">${kick}</div><div class="meta">${meta}</div>${big}${sub ? `<div class="sub">${sub}</div>` : ''}</header>`;
  const askBox = rec.askBox && !boxConfirmed(rec) ? `<div class="fill"><b>Výška debničky</b><p>${!rec.boxCm ? 'Výšku debničky z videa neviem. Dopíš ju raz, ďalšie skoky si ju pamätajú.' : 'Z minulého skoku. Potvrď, alebo prepíš.'}</p>${boxRow(rec)}</div>` : '';
  const notes = [
    rec.exercise === 'other' && info('Toto nevyzerá ako drop jump, odrazy ani výskok. Čísla nižšie sú len z dotykov, ktoré som našiel.'),
    naming && info('Čísla sú hotové, názov cviku sa ešte dopĺňa.'),
    rec.error && info('Posledný rozbor sa nepodaril, čísla sú z predošlého.'),
  ].filter(Boolean).join('');
  // The card's personal best and "what you have shown" come only from clips read since algo 6
  // (2026-12-02): before it contacts read 3 frames short and pogo hops merged, so old RSI is
  // inflated (Stanley's pogo over cones 5,55 on 24 Nov against 2,72 on 2 Dec).
  const fair = all.filter(r => r.id === rec.id || (r.algo ?? 1) >= 6);
  const w = rsiWhatIf(rec, fair), cue = cueHtml(rsiCard(w, { at: rec.at, now, female }));
  const strong = rsiStrength(rec, fair), plus = strong ? `<div class="plus"><span>↑</span><div><b>Silná stránka:</b> ${esc(strong)}</div></div>` : '';
  const ask = canAsk ? `<button class="ask" data-rsi-ask="${esc(rec.id)}"><b><span>✦</span>Opýtaj sa Claude na tento cvik</b></button>` : '';
  const edit = `${whoSeg(who, athletes)}${rec.askBox && boxConfirmed(rec) ? `<p class="lbl">Výška debničky</p>${boxRow(rec)}` : ''}`;
  const editFold = fold('rsi-edit', 'Upraviť', rec.askBox && boxConfirmed(rec) ? 'kto, debnička' : 'kto', edit);
  const wrap = (body, folds) => `<div class="v2 v2-rsi">${body}${ask}<div class="folds">${folds}${editFold}</div>${actsHtml(rec, old)}</div>`;

  // ----- no rebound: what the screen has to say, or the jumps from standing -----
  if (!b && rec.noRebound) {
    return wrap(`${head('', '')}${askBox}${notes}${info('Appka našla zoskok a dopad, ale odraz po ňom nenašla, takže RSI nevyrátala. Ak bol výskok vo videu, je to chyba rozboru.')}${videoHtml(rec, hasPlayer)}`, '');
  }
  if (!b && rec.unread > 0 && !rec.standing?.length) {
    return wrap(`${head('', '')}${askBox}${notes}${info('Odrazy v tomto videu sa nedali spoľahlivo prečítať: appka nenašla všetky dotyky so zemou, takže čísla by boli nezmyselné. Je to chyba rozboru, nie tvoja.')}${videoHtml(rec, hasPlayer)}`, '');
  }
  if (!b) {
    // Vertical jumps from standing (CMJ, squat jump): every one in the clip, the best on top.
    const st = rec.standing ?? [], top = topStanding(rec);
    const big = `<div class="big">${top ? num(top.heightCm, 1) : '–'}<small>cm</small></div>`;
    const sub = [st.length > 1 ? `najvyšší výskok ${zo(st.length)} ${st.length}` : top ? 'výška výskoku' : '', top ? `let ${top.flightMs} ms` : ''].filter(Boolean).join(' · ');
    // one jump: its height and flight are the head already
    const tiles = st.length > 1 ? `<h2 class="h">Najvyšší výskok <small>${st.indexOf(top) + 1}. ${zo(st.length)} ${st.length}</small></h2>
      <div class="tiles"><div class="t"><i>Výška výskoku</i><b>${num(top.heightCm, 1)}<small>cm</small></b></div><div class="t"><i>Let</i><b>${top.flightMs}<small>ms</small></b></div></div>` : '';
    const table = st.length > 1 ? `<h2 class="h">Každý výskok <small>let v ms · výška v cm</small></h2><table class="gt n one"><tr><th>výskok</th><th>výška</th><th>let</th></tr>
      ${st.map((j, k) => `<tr><td>${k + 1}</td><td class="k${j === top ? ' best' : ''}">${num(j.heightCm, 1)}</td><td>${j.flightMs}</td></tr>`).join('')}</table>` : '';
    const inote = `<details class="inote"><summary>RSI sa z výskoku z miesta nepočíta. Ťukni pre viac.</summary><div>
      <p>RSI je výška odrazu delená časom na zemi pred ním. Výskok z miesta taký kontakt nemá.</p>
      <p>Výška je z času letu (h = g·t²/8): odraz a dopad musia byť na rovných nohách, dopad na pokrčené nohy ju nadsadí.</p></div></details>`;
    const days = daysHtml(rec, all, true);
    return wrap(`${head(big, sub)}${st.length ? standSvg(st, top) : ''}${askBox}${cue}${plus}${notes}${videoHtml(rec, hasPlayer)}${tiles}
      ${dayHtml(rec, all, now, r => ((r.jumps?.length ?? 0) ? NaN : topStanding(r)?.heightCm), true)}${table}${inote}`, fold('rsi-days', 'Vývoj cviku', 'najvyšší výskok dňa', days));
  }

  // ----- rebounds -----
  const big = `<div class="big">${num(b.rsi, 2)}<small>RSI</small></div>`;
  const sub = [many ? `najlepší odraz ${zo(n)} ${n}` : 'jeden odraz', acc].filter(Boolean).join(' · ');
  const seek = j => (rec.hasClip && j.t != null ? ` data-seek="${j.t}"` : '');
  const video = videoHtml(rec, hasPlayer, rec.hasClip && many && jumps.some(j => j.t != null) ? 'ťukni na odraz v tabuľke, video naň skočí' : '');
  const tiles = `<h2 class="h">${many ? 'Najlepší odraz' : 'Odraz'}${many ? ` <small>${bk + 1}. ${zo(n)} ${n}</small>` : ''}</h2><div class="tiles">
    <div class="t"><i>Na zemi</i><b>${b.contactMs}<small>ms</small></b></div><div class="t"><i>Výška</i><b>${num(b.heightCm, 1)}<small>cm</small></b></div>
    <div class="t w"><div><i>Let ÷ kontakt</i><b>${num(b.ri, 2)}</b></div><div><i>Let</i><b>${b.flightMs}<small>ms</small></b></div><div class="cap2"><span>let ÷ kontakt počíta aj My Jump</span><span></span></div></div>
    ${rec.best5 ? `<div class="t w"><div><i>Priemer 5 najlepších</i><b>${num(rec.best5.rsi, 2)}<small>RSI</small></b></div><div><i>Na zemi</i><b>${rec.best5.contactMs}<small>ms</small></b></div><div class="cap2"><span>let ÷ kontakt ${num(rec.best5.ri, 2)}</span><span></span></div></div>` : ''}</div>`;
  // every flight from a stand before the rebounds, then every rebound (which of them are fast ones,
  // up to 250 ms on the ground, is in the note: the old ⚠, said as what he has)
  const before = (rec.standing ?? []).filter(x => (x.to ?? x.td) < jumps[0].td);
  const rows = before.map((x, i) => `<tr><td>${i === before.length - 1 ? 'štart' : 'státie'}</td><td class="k d">–</td><td>${x.flightMs}</td><td>${num(x.heightCm, 1)}</td><td class="gap"></td><td class="k d">–</td><td class="d">–</td></tr>`).join('')
    + jumps.map((j, k) => `<tr${seek(j)}><td>${k + 1}</td><td class="k">${j.contactMs}</td><td>${j.flightMs}</td><td>${num(j.heightCm, 1)}</td><td class="gap"></td><td class="k${j === b ? ' best' : ''}">${num(j.rsi, 2)}</td><td>${num(j.ri, 2)}</td></tr>`).join('');
  const table = `<h2 class="h">${many ? 'Každý odraz' : 'Odraz v tabuľke'} <small>zem a let v ms · výška v cm</small></h2><table class="gt n">
    <tr><th></th><th class="g" colspan="3">Odraz</th><th class="gap"></th><th class="g" colspan="2">Výsledok</th></tr>
    <tr><th>odraz</th><th>zem</th><th>let</th><th>výška</th><th class="gap"></th><th>RSI</th><th>let ÷ zem</th></tr>${rows}</table>`;
  const cs = jumps.map(j => j.contactMs), lo = Math.min(...cs), fastN = cs.filter(c => c < GOAL_MS).length;
  const quick = jumps.map((j, k) => (j.slow ? null : `${k + 1}.`)).filter(Boolean), slowN = n - quick.length;
  const list = v => (v.length > 1 ? `${v.slice(0, -1).join(', ')} a ${v.at(-1)}` : v[0]);
  const goal = drillKind(rec.exercise) !== 'reactive' ? 'RSI je výška odrazu delená časom na zemi.'
    : !many ? `Cieľ je kontakt pod ${GOAL_MS} ms. Tento odraz ${lo < GOAL_MS ? `ho má: ${lo} ms` : `mal ${lo} ms`}.`
    : fastN ? `Cieľ je kontakt pod ${GOAL_MS} ms. V tejto sérii: ${fastN} ${zo(n)} ${n} odrazov, najkratší ${lo} ms.` : `Cieľ je kontakt pod ${GOAL_MS} ms. V tejto sérii bol najkratší ${lo} ms.`;
  const inote = `<details class="inote"><summary>${goal} Ťukni pre viac.</summary><div>
    <p>RSI je výška odrazu v metroch delená časom na zemi v sekundách. Výška je z času letu (h = g·t²/8).</p>
    <p>Let ÷ zem je čas letu delený časom na zemi, počíta ho aj My Jump.</p>
    ${acc ? `<p>Presnosť RSI pri ${rec.fps} fps: ±${rec.rsiErrPct[0]}–${rec.rsiErrPct[1]} %.</p>` : ''}
    ${slowN ? `<p>Rýchly odraz je do 250 ms na zemi${many && quick.length ? `: v tejto sérii ${list(quick)} odraz` : ''}.</p>` : ''}
    ${before.length ? `<p>Štart je let zo státia pred prvým odrazom, RSI sa z neho nepočíta.${before.length > 1 ? ' Státie je skok zo státia pred ním.' : ''}</p>` : ''}
    ${w.est != null ? `<p>Modrá karta: RSI ${num(w.est, 2)} je výpočet z tvojej výšky a kontaktu (výška ÷ čas na zemi), nie zmerané číslo.</p>` : ''}
    ${rec.best5 ? '<p>Priemer 5 najlepších: päť odrazov s najvyšším RSI v sérii.</p>' : ''}</div></details>`;
  // the caveats of the measurement, folded (2026-12-01 design)
  const flags = [
    rec.unread > 0 && `${rec.unread} ${rec.unread === 1 ? 'odraz sa nedal' : rec.unread < 5 ? 'odrazy sa nedali' : 'odrazov sa nedalo'} spoľahlivo prečítať (chýbajúci alebo zlúčený dotyk), v číslach nie ${rec.unread === 1 ? 'je' : 'sú'}.`,
    rec.camera?.used && rec.camera.tracked < 0.9 && 'Telefón sa hýbal a pozadie som nevedel sledovať celé video: kontakty na konci môžu byť nepresné.',
    jumps.some(j => j.landingFlexed) && 'Pri dopade boli boky nižšie než pri odraze: let a výška môžu byť trochu nadhodnotené.',
  ].filter(Boolean);
  const folds = fold('rsi-days', 'Vývoj cviku', 'najlepší odraz dňa', daysHtml(rec, all, false))
    + fold('rsi-notes', 'Poznámky k meraniu', String(flags.length), flags.length ? `${flags.map(f => `<p>${f}</p>`).join('')}${rec.fps < 200 ? '<p>Pri 240 fps je presnosť polovičná.</p>' : ''}` : '');
  return wrap(`${head(big, sub)}${hopsSvg(rec, bk)}${askBox}${cue}${plus}${notes}${video}${tiles}
    ${dayHtml(rec, all, now, r => bestOf(r)?.rsi, false)}${table}${inote}`, folds);
}

// A clip on its way: the video at once, the steps of the analysis under it.
export function rsiPendingHtml(rec, who, { athletes = {}, hasPlayer = HAS_PLAYER } = {}) {
  const meta = [esc(athletes[who]?.name ?? ''), rec.at ? whenV2(rec.at) : '', rec.error ? 'analýza zlyhala' : 'analýza beží'].filter(Boolean).join(' · ');
  return `<div class="v2 v2-rsi"><header><div class="kick">Odrazy</div><div class="meta">${meta}</div></header>
    ${videoHtml(rec, hasPlayer)}<div class="rsi-prog" data-rsi-prog="${esc(rec.id)}">${pendingSteps(rec)}</div>${actsHtml(rec, false)}</div>`;
}

// The old history list (the RSI tab on its own, not in the app's Tréning tab).
function historyHtml(list) {
  if (!list.length) return '';
  const byEx = {};
  for (const r of list) if (!r.pending) (byEx[`${r.exercise}|${r.leg}`] ??= []).push(r);
  const groups = Object.entries(byEx).map(([k, rs]) => {
    const [ex, leg] = k.split('|');
    const vals = rs.map(r => r.best5?.rsi ?? bestOf(r)?.rsi).filter(Number.isFinite);
    const items = rs.slice(-8).reverse().map(r => {
      const b = bestOf(r), d = new Date(r.at);
      return `<li><span>${d.getDate()}. ${d.getMonth() + 1}.${boxShown(r) ? ` · ${boxShown(r)} cm` : ''}</span><b>${b ? num(r.best5?.rsi ?? b.rsi, 2) : `${num(r.standing?.[0]?.heightCm, 1)} cm`}</b><small>${b ? `${r.best5?.contactMs ?? b.contactMs} ms` : 'výška'}</small></li>`;
    }).join('');
    const spark = vals.length > 1 ? (() => { const lo = Math.min(...vals), hi = Math.max(...vals), w = 120, h = 28;
      const P = vals.map((v, i) => [(i / (vals.length - 1)) * w, h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6)]);
      const pts = P.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
      const dated = rs.filter(r => Number.isFinite(r.best5?.rsi ?? bestOf(r)?.rsi)).map(r => { const d = new Date(r.at); return `${d.getDate()}. ${d.getMonth() + 1}.`; });
      return `<svg class="rsi-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"${scrubAttr(P.map((p, i) => ({ x: p[0], ys: [p[1]], lines: [dated[i] ?? '', `RSI ${num(vals[i], 2)}`] })))}><polyline points="${pts}"/></svg>`; })() : '';
    return `<div class="rsi-group"><div class="rsi-gh"><b>${esc(NAMES[ex] ?? ex)}</b><small>${esc(LEG[leg] ?? '')}</small>${spark}</div><ul>${items}</ul></div>`;
  }).join('');
  return groups;
}

// The app's own camera (ios/App/App/SprintCamera.swift), in its RSI mode. null in Safari.
function camera(cap = globalThis.Capacitor) {
  if (!cap?.isNativePlatform?.() || !cap.nativePromise || !cap.addListener) return null;
  return {
    open: o => cap.nativePromise('SprintCamera', 'open', o),
    finalize: o => cap.nativePromise('SprintCamera', 'finalize', o),
    on: (ev, f) => cap.addListener('SprintCamera', ev, d => d && f(d)),
  };
}

// What goes onto the filmed clip, each while it applies: the contact, the flight, then the result.
// Times in seconds from the start of the clip.
const s2 = x => num(x, 2), s3 = x => num(x, 3), cm = x => `${num(x, 0)} cm`, cm1 = x => `${num(x, 1)} cm`;
const odrazy = n => `${n} ${n >= 2 && n <= 4 ? 'odrazy' : 'odrazov'}`;
const prekazok = n => `${n} ${n === 1 ? 'prekážka' : n >= 2 && n <= 4 ? 'prekážky' : 'prekážok'}`;
// Two taps to delete, like the jumps (Stanley 2026-11-16: "mal by som byť schopný zmazať hociakú analýzu").
const armed = new WeakMap();
function armOrGo(btn) {
  if (armed.has(btn)) { clearTimeout(armed.get(btn)); armed.delete(btn); return true; }
  const label = btn.textContent;
  btn.textContent = 'Naozaj?'; btn.classList.add('armed');
  armed.set(btn, setTimeout(() => { armed.delete(btn); btn.textContent = label; btn.classList.remove('armed'); }, 3000));
  return false;
}

export function rsiMarks(r) {
  const ts = r.ts, t0 = ts?.[0] ?? 0, dt = 1 / (r.fps || 120), at = f => (ts?.[f] ?? f * dt) - t0;
  const out = [], jumps = r.jumps ?? [], many = jumps.length > 1;
  // Hurdle hops (Stanley, 2026-11-14: "prekážky chceme každý jeden"): the flight over the first
  // hurdle comes from a standing start, so it is no rebound, but it is a hurdle: shown too.
  const hurdles = r.exercise === 'hurdle_hops';
  // Every flight from a stop before the rebounds start is shown: over hurdles that is each hurdle
  // jumped after a re-set (Stanley's hurdle hops 2026-11-16: two stops before the rebounds, the
  // overlay began at the 3rd hurdle and called it the 1st). Elsewhere only the last one.
  const before = (r.standing ?? []).filter(st => jumps.length && st.to < jumps[0].td);
  const starts = hurdles ? before : before.slice(-1);
  starts.forEach((start, k) => {
    const up = at(start.to) + dt, fl = start.flightMs / 1000, n = k + 1;
    const nx = starts[k + 1] ?? jumps[0];
    const next = nx ? at(nx.to) + dt : up + fl;
    out.push({ from: up, to: next, title: hurdles ? `${n}. prekážka · let` : '1. skok · let', big: cm1(start.heightCm), small: `let ${s3(fl)} s · zo státia`,
      hud: { top: hurdles ? `${n}. prekážka` : '1. skok', left: { cap: 'výška', v: num(start.heightCm, 1), u: 'cm' }, right: { cap: 'let', v: s3(fl), u: 's' }, ring: { v: '–', u: 'zo státia', fill: 0 } } });
  });
  const off = starts.length;
  // The numbers ride on the video like a scoreboard (Stanley, 2026-11-14, a screenshot of another
  // app: "takto overlay"): the height on the left, the contact on the right, the RSI in a ring in
  // the middle, full for the best rebound of the clip. `hud` is that; title/big/small say the same
  // in one line for anything that can only draw text.
  // Vertical jumps from standing (no rebounds): the height in the ring, from take-off to 3 s after landing.
  if (!jumps.length) {
    const st = r.standing ?? [], top = Math.max(...st.map(j => j.heightCm));
    st.forEach((j, k) => {
      const up = at(j.to) + dt, fl = j.flightMs / 1000, n = st.length > 1 ? `${k + 1}. výskok` : 'Výskok';
      out.push({ from: up, to: up + fl + 3, title: n, big: cm1(j.heightCm), small: `let ${s3(fl)} s`,
        hud: { top: n, left: { cap: 'let', v: s3(fl), u: 's' }, right: null, ring: { v: num(j.heightCm, 1), u: 'cm', fill: j.heightCm / top, best: j.heightCm === top && st.length > 1 } } });
    });
    return out.sort((a, b) => a.from - b.from);
  }
  // A series (hops, hurdle hops, hops over cones): each rebound from its take-off to the next one's,
  // then the best rebound and the averages for 3 s (Stanley, 2026-11-14: "výšku aj kontakt pre
  // každý a aj RSI").
  const best = Math.max(...jumps.map(j => j.rsi));
  jumps.forEach((j, k) => {
    const c = j.contactMs / 1000, fl = j.flightMs / 1000, h = j.heightCm;
    const up = at(j.to) + dt, land = up + fl, nx = jumps[k + 1];
    const name = hurdles ? `${k + 1 + off}. prekážka` : many ? `${k + 1}. odraz` : 'Odraz';
    out.push({ from: up, to: nx ? at(nx.to) + dt : land + (many || hurdles ? 0 : 2.5), title: name, big: `RSI ${s2(j.rsi)}`, small: `zem ${s3(c)} s · ${cm1(h)}`,
      hud: { top: many || hurdles ? `${name} z ${jumps.length + (hurdles ? off : 0)}` : name, left: { cap: 'výška', v: num(h, 1), u: 'cm' }, right: { cap: 'na zemi', v: s3(c), u: 's' },
        ring: { v: s2(j.rsi), u: 'RSI', fill: j.rsi / best, best: many && j.rsi === best } } });
  });
  if (many || hurdles) {
    const last = jumps.at(-1), end = at(last.to) + dt + last.flightMs / 1000;
    const mean = k => jumps.reduce((a, j) => a + j[k], 0) / jumps.length;
    const bi = jumps.reduce((b, j, k) => (j.rsi > jumps[b].rsi ? k : b), 0);
    const title = `${hurdles ? prekazok(jumps.length + off) : odrazy(jumps.length)} · najlepší ${bi + 1 + (hurdles ? off : 0)}.`;
    out.push({ from: end, to: end + 3, title, big: `RSI ${s2(jumps[bi].rsi)}`, small: `priemer: zem ${s3(mean('contactMs') / 1000)} s · ${cm1(mean('heightCm'))} · RSI ${s2(mean('rsi'))}`,
      hud: { top: title, left: { cap: 'priemer', v: num(mean('heightCm'), 1), u: 'cm' }, right: { cap: 'priemer', v: s3(mean('contactMs') / 1000), u: 's' }, ring: { v: s2(jumps[bi].rsi), u: 'najlepšie RSI', fill: 1, best: true } } });
  }
  return out.sort((a, b) => a.from - b.from);
}

// The clip with the marks over it, as on the video in Photos: one box that changes with the
// moment (on the ground, in the air, the summary), and a strip with one piece per rebound, the best
// one green (Stanley, 2026-11-14: "nech je to vidno na overlay ako sprint").
let HAS_PLAYER = false;   // set by initRsi when the app's own player is there
const RATES = '<div class="filt sp-rate"><button data-rate="1" class="on">1×</button><button data-rate="0.5">½×</button><button data-rate="0.25">¼×</button><button data-rate="0.1">⅒×</button></div>';
function videoHtml(rec, hasPlayer = HAS_PLAYER, cap = '') {
  if (!rec.hasClip) return '';
  const b = bestOf(rec), n = rec.jumps?.length ?? 0;
  const strip = n > 1 ? `<div class="rsi-strip">${rec.jumps.map((j, k) => `<span data-k="${k}"${j === b ? ' class="best"' : ''}></span>`).join('')}</div>` : '';
  return `<section class="vid"><div class="sp-video rsi-video"><div class="sp-vbox player rsi-player" data-rsi-clip="${esc(rec.id)}"><p class="note">Načítavam video…</p></div>
    ${rec.pending ? `<span class="pd-chip">${rec.error ? '⚠ analýza zlyhala' : '◌ analýza beží'}</span>` : '<div class="rsi-ov hidden"></div>'}${strip}</div>${hasPlayer ? '' : RATES}${cap ? `<div class="cap">${cap}</div>` : ''}</section>`;
}
// The scoreboard over the video: height left, contact right, RSI in the ring (full = the best).
const RING = 2 * Math.PI * 44;
function hudHtml(h) {
  const tile = (t, side) => (t ? `<div class="hud-tile ${side}"><small>${esc(t.cap)}</small><b>${esc(t.v)}</b><i>${esc(t.u)}</i></div>` : '<div class="hud-tile empty"></div>');
  const fill = Math.max(0, Math.min(1, h.ring?.fill ?? 0));
  // no line above (Stanley, 2026-11-14: „3. odraz z 5 netreba“)
  return `<div class="hud-row">${tile(h.left, 'l')}
    <div class="hud-ring${h.ring?.best ? ' best' : ''}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="hud-track" cx="50" cy="50" r="44"/><circle class="hud-arc" cx="50" cy="50" r="44" stroke-dasharray="${RING.toFixed(1)}" style="stroke-dashoffset:${RING.toFixed(1)}" data-to="${(RING * (1 - fill)).toFixed(1)}"/></svg>
      <div class="hud-val"><b>${esc(h.ring?.v ?? '')}</b><i>${esc(h.ring?.u ?? '')}</i></div></div>${tile(h.right, 'r')}</div>`;
}
const pendingSteps = rec => analysisSteps({ hasClip: rec.hasClip, stage: rec.stage, error: rec.error, cutStep: true, find: 'Hľadám dotyky a lety', result: 'Zem, let, výška, RSI pre každý odraz',
  retry: rec.hasClip ? `data-rsi-retry="${esc(rec.id)}"` : '', note: 'Video si môžeš pozrieť hneď. Čísla a overlay sa doplnia samé.' });

// bare: the Tréning tab owns the buttons and the lists; this root shows only the open result.
export function initRsi({ root, athletes, getAthlete, roster, rememberAthlete, cam = camera(), bare = false, onProgress = () => {}, onRedo = () => {}, onDone = () => {},
  saveClip = null, loadClip = null, dropClip = null, makePlayer = null, onDeleted = () => {}, onAsk = null }) {
  root.innerHTML = `
    <div class="card${bare ? ' hidden' : ''}"><h2>RSI</h2>
      <p class="note">Natáčaj <b>spredu</b>, pokojne aj z ruky (pohyb telefónu odrátam podľa pozadia), v zábere celé chodidlá a kus okolia. Najlepšie <b>240 fps</b> (Slo-mo). Cvik rozpoznám sám.</p>
      <div class="sp-btns">
        <label class="btn big-btn" id="rsi-pick">Analyzovať RSI<input type="file" accept="video/*" hidden id="rsi-file"></label>
        ${cam ? '<button class="btn big-btn" id="rsi-film">Natočiť</button>' : ''}
      </div>
      ${cam ? '<p class="note">Natočené v appke (240 fps) sa rozoberie samo a do Fotiek sa uloží jedno video, už s časom na zemi, letom a RSI.</p>' : ''}
      <p class="note hidden" id="rsi-progress" aria-live="polite"></p>
    </div>
    <div class="card v2 rsi-card hidden" id="rsi-result"></div>
    <div class="card hidden${bare ? ' bare' : ''}" id="rsi-history"></div>`;
  const $ = id => root.querySelector(`#${id}`);
  let current = null, busy = false;
  HAS_PLAYER = !!makePlayer;

  // Both athletes' histories, each under its name.
  const renderHistory = () => {
    if (bare) return;
    const parts = Object.keys(athletes).map(a => [a, load(a)]).filter(([, list]) => list.length);
    $('rsi-history').classList.toggle('hidden', !parts.length);
    $('rsi-history').innerHTML = '<h2>História</h2>' + parts.map(([a, list]) => `<p class="rsi-who">${esc(athletes[a].name)}</p>${historyHtml(list)}`).join('');
  };
  // The same record drawn again while it is analysed (clip saved, cut, numbers in): the screen keeps
  // its height until the player is back, so the page does not shrink and jump to the top (2026-12-01,
  // Stanley: "keď scrollnem dole a skončí daný krok, celý screen preblikne a scrollne ma hore").
  let holdT = 0;
  const release = () => { clearTimeout(holdT); $('rsi-result').style.minHeight = ''; };
  const show = (rec, who) => {
    const el = $('rsi-result'), again = current?.rec.id === rec.id && !el.classList.contains('hidden') && el.offsetHeight > 0;
    const y = again ? window.scrollY : null;
    if (again) { el.style.minHeight = `${el.offsetHeight}px`; clearTimeout(holdT); holdT = setTimeout(release, 4000); }
    current = { rec, who };
    $('rsi-result').classList.remove('hidden');
    // a chat about this clip with all its rebounds and the athlete's earlier ones (2026-12-01, Stanley:
    // "Claude by mal mať aj o opakovaných odrazoch, RSI a všetkom"); old: analysed before the 0.26.0
    // contact edges (2026-11-18) or any later reading, so "Prepočítať s novým meraním" is offered
    $('rsi-result').innerHTML = rec.pending ? rsiPendingHtml(rec, who, { athletes })
      : rsiScreenHtml(rec, who, { athletes, all: load(who), now: Date.now(), old: (rec.algo ?? 1) < RSI_ALGO, naming: !!rec.naming && busy, canAsk: !rec.error && !!onAsk && cloudReady() });
    if (y != null) window.scrollTo(0, y);
    // let go of the height once the player is back, staying wherever the page is then
    attachClip(rec).finally(() => { if (y == null) return; const at = window.scrollY; release(); if (Math.abs(window.scrollY - at) > 1) window.scrollTo(0, at); });
  };
  // A list kept to 200; the clips of records that fall off go too.
  const put = (a, list) => { const keep = list.slice(-200); for (const r of list.slice(0, list.length - keep.length)) if (r.hasClip) dropClip?.(r.id); save(a, keep); };
  // Measurements that look misread (2026-12-01, Stanley: "nech sa celé premeria to chybné meranie pri
  // otvorení appky a nech sa to neopakuje"): a contact under 80 ms; in a drop jump a first contact over
  // 280 ms (a touchdown read while the feet were still in the air: 304 ms for 250) or a long contact after
  // the landing (standing up out of the squat read as a second jump). Each such clip is analysed once
  // more with the server's current reading, on opening the app and after a new analysis; once only, so a
  // real slow contact stays as measured.
  function suspect(r) {
    const js = r?.jumps ?? [];
    if (!js.length || r.pending || r.error) return false;
    if (js.some(j => j.contactMs < 80)) return true;
    if (!String(r.exercise ?? '').startsWith('drop_jump')) return false;
    return js[0].contactMs > 280 || js.slice(1).some(j => j.contactMs >= 400);
  }
  const rechecks = [];
  let rechecking = false;
  // force: analysed again because the measuring changed, not because the numbers look misread
  function recheck(id, who, force = false) {
    if (!loadClip || !cloudReady() || rechecks.some(x => x.id === id)) return;
    rechecks.push({ id, who, force });
    if (!rechecking) runRechecks();
  }
  let redoTotal = 0, redoLeft = 0;   // the recalculation's clips, said on the list (onRedo) until the last
  // How often the recalculation has taken this clip. The mark is written before the clip goes out, so a
  // clip the app was closed on is never sent over and over; it gets one more go and then stays on its
  // button (4 Dec 2026: 9 of 24 clips, all six drop jumps of 1 Dec among them, carried the mark from runs
  // the app was closed on, the server had read every one, and the recalculation passed them by).
  const redoTries = r => r.redoTries ?? (r.redone >= RSI_ALGO ? 1 : 0);
  async function redoOne({ id, who, force }) {
    if (force === 'srv') await whenIdle();
    while (busy) await new Promise(r => setTimeout(r, 800));
    const r = load(who).find(x => x.id === id);
    // a failed clip (pending with its error, no numbers) once more after a server change (SERVER_REV, 2026-12-04)
    if (!r || !r.hasClip || (force === 'srv' ? !r.error : r.pending || r.error)) return;
    if (force === 'srv') { if ((r.srv ?? 0) >= SERVER_REV) return; patch(who, id, x => { x.srv = SERVER_REV; x.error = null; x.stage = 'Posielam znova na server'; }); renderHistory(); }
    else if (force === 'leg' ? false : force ? (r.algo ?? 1) >= RSI_ALGO || redoTries(r) >= 2 : (r.rechecked ?? 0) >= 1 || !suspect(r)) return;
    if (force !== 'leg') patch(who, id, x => { if (force) { x.redoTries = redoTries(x) + 1; x.redone = RSI_ALGO; } else x.rechecked = (x.rechecked ?? 0) + 1; });
    const blob = await loadClip(id).catch(() => null);
    if (!blob) { if (force === 'srv') { patch(who, id, x => { x.error = 'Video sa v telefóne nenašlo.'; x.stage = null; }); renderHistory(); } return; }
    await analyze(new File([blob], 'rsi.mov', { type: blob.type || 'video/quicktime' }), null, { id, who }, true).catch(() => {});
  }
  async function runRechecks() {
    rechecking = true;
    try {
      while (rechecks.length) {
        const job = rechecks.shift();
        try { await redoOne(job); } finally { if (job.force === true && redoLeft > 0) { redoLeft--; onRedo({ left: redoLeft, total: redoTotal }); } }
      }
    } finally { rechecking = false; }
  }
  // on opening the app: every stored clip that looks misread, one after another. A re-measure the app was
  // closed in the middle of (still "pending" with its old numbers, 2026-12-01: the server had answered,
  // the phone never took it in) goes again.
  for (const a of Object.keys(athletes)) {
    const list = load(a);
    let changed = false;
    for (const r of list) if (r.pending && (r.rechecked >= 1 || r.redone >= 1 || !r.error || String(r.error).includes('prerušila')) && (r.jumps?.length || r.standing?.length)) { r.pending = false; r.stage = null; r.error = null; r.rechecked = 0; changed = true; }
    if (changed) save(a, list);
  }
  // No clip goes to the server on its own when the app opens (2026-12-04, Stanley: "Zastav tie videá").
  // Until 0.53.0 three things did, one clip after another: stored clips that looked misread, every clip
  // from 18 Nov on read before RSI_ALGO 7 (0.50.16, his "áno, prepočítaj" of 2 Dec; 11 of 29 were still
  // to go), and clips whose leg was Claude's word (0.50.18). Nothing on the screen said so, and he found
  // server jobs he had not started. A record read before the newest measuring keeps its button
  // "Prepočítať s novým meraním" (old: algo < RSI_ALGO); recheck() stays for the clip just analysed.
  // The same day he asked the recalculation back ("pridaj naspäť to prepočítanie tých rsi"): every clip
  // from 18 Nov on read before RSI_ALGO goes again, once each, newest first, and this time the list says
  // so with a count (onRedo) until the last one is in. The two other start-up re-reads stay out.
  // A clip gets two goes at most (redoTries), and a re-measure the app was closed on shows its old
  // numbers again (the loop above) instead of "Analýza sa prerušila", so it is in the count too.
  setTimeout(() => {
    if (!loadClip || !cloudReady()) return;
    const todo = Object.keys(athletes).flatMap(a => load(a).map(r => ({ r, a })))
      .filter(({ r }) => String(r.at) >= '2026-11-18' && (r.algo ?? 1) < RSI_ALGO && r.hasClip && !r.pending && !r.error && redoTries(r) < 2)
      .sort((x, y) => String(y.r.at).localeCompare(String(x.r.at)));
    // failed clips too, once per server change (SERVER_REV)
    Object.keys(athletes).forEach(a => load(a).filter(r => r.error && r.hasClip && r.pending && !(r.jumps?.length || r.standing?.length) && (r.srv ?? 0) < SERVER_REV).forEach(r => recheck(r.id, a, 'srv')));
    if (!todo.length) return;
    redoTotal = redoLeft = todo.length;
    onRedo({ left: redoLeft, total: redoTotal });
    todo.forEach(({ r, a }) => recheck(r.id, a, true));
  }, 6000);
  // Rows of 4+ rebounds saved as drop jumps (24 Nov: 11 rebounds on the track, no box; a panning phone
  // made the first stand look like a box): repeated hops, and no box height asked. Once, on start.
  for (const a of Object.keys(athletes)) {
    const list = load(a);
    let changed = false;
    for (const r of list) if (String(r.exercise ?? '').startsWith('drop_jump') && (r.jumps?.length ?? 0) >= 4) { r.exercise = 'repeated_hops'; r.askBox = false; r.boxEstCm = null; changed = true; }
    if (changed) save(a, list);
  }
  // Records from before the screen (2 Dec 2026: RSI 72, 600 cm, 75 ms contacts on the day's hurdle
  // hops and pogo): their impossible rebounds leave the numbers once, on the phone, no new analysis.
  for (const a of Object.keys(athletes)) {
    const list = load(a); let ch = false;
    const out = list.map(r => ((r.screened ?? 0) >= SCREEN || r.pending || !(r.rawJumps ?? r.jumps)?.length ? r : (ch = true, screened(r))));
    if (ch) save(a, out);
  }
  // The 24 Nov rows were pogo over the cones (Stanley, 1 Dec: "Pogo cez klobúčiky nech sa to volá").
  for (const [a, id] of [['miska', 'rsi1795543127286'], ['miska', 'rsi1795543424837'], ['stanley', 'rsi1795543791234'], ['stanley', 'rsi1795544042422']]) {
    const list = load(a), r = list.find(x => x.id === id);
    if (r && r.exercise !== 'pogo_cones' && (r.exercise === 'repeated_hops' || String(r.exercise).startsWith('drop_jump'))) { r.exercise = 'pogo_cones'; r.askBox = false; r.boxEstCm = null; save(a, list); }
  }
  // Two drop jumps of 1 Dec got the analysis time (18:25, 19:00) over their filming time; the clips'
  // own creation dates say 14:36:24 and 14:35:41. Put back once.
  for (const [id, at] of [['rsi1796145403172', '2026-12-01T13:36:24.000Z'], ['rsi1796147987675', '2026-12-01T13:35:41.000Z']]) {
    const list = load('stanley'), r = list.find(x => x.id === id);
    if (r && r.at !== at && Date.parse(r.at) > Date.parse('2026-12-01T17:00:00Z')) { r.at = at; list.sort((x, y) => String(x.at).localeCompare(String(y.at))); save('stanley', list); }
  }
  const patch = (a, id, f) => { const list = load(a), x = list.find(r => r.id === id); if (x) { f(x); save(a, list); } return x; };

  // The open record's video in the app's own player (the one the jumps use: frames decoded onto a
  // canvas, step by step, ½× to ⅒×). A plain <video> showed a struck-out play button on the phone
  // (2026-11-15, cone hops at 60 fps). The marks are drawn over it frame by frame.
  let live = null;   // { id, box, player, input, v, seek, rate }
  const drop = () => { if (!live) return; live.player?.dispose?.(); live.input?.dispose?.(); live = null; };
  // The whole clip on screen becomes its cut while the analysis runs (2026-12-01, Stanley: "a čo
  // prehrávanie počas toho, ako prebiehajú kroky"): the new player is made beside the old one from the
  // cut in memory, then takes its place at the same moment (shift: the cut's start in the whole clip),
  // speed and playing or paused. The stored clip is written after, when nothing reads it any more.
  // false when the record is not on screen or has no player: the caller stores and redraws as before.
  async function swapClip(id, who, blob, shift) {
    const old = live;
    if (!makePlayer || old?.id !== id || !old.player || !old.box?.isConnected || current?.rec.id !== id) return false;
    const was = { t: (old.player.ts[old.player.index] ?? 0) - (old.player.ts[0] ?? 0) - shift, playing: old.player.playing, speed: old.player.speed };
    const nb = old.box.cloneNode(false), hold = old.box.getBoundingClientRect();
    nb.style.cssText = `position:absolute;left:-10000px;top:0;width:${hold.width}px;height:${hold.height}px;visibility:hidden`;
    document.body.appendChild(nb);
    let made;
    try { made = await makePlayer(nb, blob); } catch (e) { nb.remove(); console.warn('RSI clip swap failed', e); return false; }
    if (live !== old || !old.box.isConnected || current?.rec.id !== id) { made.player?.dispose?.(); made.input?.dispose?.(); nb.remove(); return false; }
    nb.style.cssText = '';
    old.box.replaceWith(nb);
    old.player.pause?.(); old.player.dispose?.(); old.input?.dispose?.();
    live = { id, box: nb, ...made };
    const p = made.player;
    nb.querySelector(`[data-speed="${was.speed}"]`)?.click();
    const ts = p.ts ?? [], t0 = ts[0] ?? 0;
    let i = 0; while (i < ts.length - 1 && ts[i] - t0 < was.t) i++;
    await p.show(Math.max(0, i));
    if (was.playing && was.t >= 0 && i < ts.length - 1) p.play();
    const rec = load(who).find(r => r.id === id);
    if (rec) wire(rec, live);
    return true;
  }
  async function attachClip(rec) {
    if (!rec?.hasClip || !loadClip) return;
    const box = root.querySelector(`[data-rsi-clip="${CSS.escape(rec.id)}"]`);
    if (!box) return;
    // The same record drawn again (its clip saved, its result in, a box height typed): the player
    // already there moves into the new screen and keeps playing. A new one each time restarted the
    // video and decoded the clip again while the analysis ran (2026-11-17: "prehrávanie seká").
    if (live?.id === rec.id && live.box && live.box !== box && (live.player || live.v)) {
      box.replaceWith(live.box);
      wire(rec, live);
      return;
    }
    drop();
    const id = rec.id, mine = { id, box };
    live = mine;
    const blob = await loadClip(id).catch(() => null);
    if (live !== mine || !box.isConnected) return;
    if (!blob) { box.innerHTML = '<p class="note">Video sa nenašlo v telefóne.</p>'; return; }
    if (makePlayer) {
      try {
        box.innerHTML = '';
        const made = await makePlayer(box, blob);
        if (live !== mine || !box.isConnected) { made.player?.dispose?.(); made.input?.dispose?.(); return; }
        Object.assign(mine, made);
      } catch (e) { console.warn('RSI clip: own player failed', e); mine.player = null; }
    }
    if (!mine.player) {
      box.innerHTML = `<video src="${URL.createObjectURL(blob)}" controls playsinline muted preload="metadata"></video>`;
      mine.v = box.querySelector('video');
    }
    wire(rec, mine);
  }
  // Seeking, speed and the scoreboard over the picture, for the record on the screen now.
  function wire(rec, mine) {
    const { player, v } = mine;
    const ts = player?.ts ?? [], t0 = ts[0] ?? 0;
    const timeAt = i => (ts[i] ?? 0) - t0;
    const frameAt = t => { let i = 0; while (i < ts.length - 1 && ts[i] - t0 < t) i++; return i; };
    mine.seek = t => { if (player) { player.pause(); player.show(frameAt(t)); } else if (v) { v.pause(); v.currentTime = t; } };
    mine.rate = r => { if (v) { v.playbackRate = r; v.defaultPlaybackRate = r; } };
    if (player) { player.frameHooks.length = 0; player.stage.querySelectorAll('.rsi-ov').forEach(el => el.remove()); }
    if (rec.pending) return;
    const ov = root.querySelector('.rsi-ov'), strip = [...root.querySelectorAll('.rsi-strip span')];
    // over the picture itself, not over the player's buttons
    if (ov && player) { player.stage.classList.add('rsi-stage'); player.stage.appendChild(ov); }
    const marks = rec.marks ?? [], times = (rec.jumps ?? []).map(j => j.t);
    let lastKey = '';
    const tick = t => {
      const m = marks.find(x => t >= x.from && t < x.to);
      const key = m ? `${m.title}|${m.big}` : '';
      if (ov && key !== lastKey) {
        lastKey = key;
        ov.classList.toggle('hidden', !m);
        ov.classList.toggle('hud', !!m?.hud);
        ov.innerHTML = !m ? '' : m.hud ? hudHtml(m.hud) : `<small>${esc(m.title)}</small><b>${esc(m.big)}</b>${m.small ? `<i>${esc(m.small)}</i>` : ''}`;
        // the ring fills when a new rebound comes up
        const arc = ov.querySelector('.hud-arc');
        if (arc) requestAnimationFrame(() => requestAnimationFrame(() => { arc.style.strokeDashoffset = arc.dataset.to; }));
      }
      strip.forEach((el, k) => el.classList.toggle('on', times[k] != null && t >= times[k]));
    };
    if (player) { player.frameHooks.push(i => tick(timeAt(i))); tick(timeAt(player.index)); return; }
    mine.tick = tick;
    if (mine.wired) { tick(v.currentTime); return; }   // the plain <video> keeps its listeners: they read the newest tick
    mine.wired = true;
    const loop = () => { if (!v.isConnected) return; mine.tick(v.currentTime); v.requestVideoFrameCallback?.(loop); };
    v.addEventListener('timeupdate', () => mine.tick(v.currentTime)); v.addEventListener('seeked', () => mine.tick(v.currentTime));
    v.requestVideoFrameCallback?.(loop);
    tick(0);
  }
  // The box height typed in when the video could not show it.
  const saveBox = input => {
    if (!input || !current) return;
    const cm = Math.round(parseFloat(String(input.value).replace(',', '.')));
    if (!(cm >= 5 && cm <= 120)) { input.value = ''; input.focus(); return; }
    const { rec, who } = current;
    rec.boxCm = cm; rec.boxFrom = 'typed'; rec.boxOk = true; rememberBox(who, cm);
    save(who, load(who).map(r => (r.id === rec.id ? rec : r)));
    show(rec, who); renderHistory();
  };
  root.addEventListener('change', e => { if (e.target.matches('[data-rsi-box]')) saveBox(e.target); });
  root.addEventListener('click', e => { if (e.target.closest('[data-rsi-box-ok]')) saveBox(root.querySelector('[data-rsi-box]')); });
  root.addEventListener('click', e => { const b = e.target.closest('[data-rsi-ask]'); if (b) onAsk?.(b.dataset.rsiAsk); });
  root.addEventListener('click', e => {
    // the scoreboard burned into a copy for Photos (an RSI clip filmed in the app already has it)
    const bn = e.target.closest('[data-rsi-burn]');
    if (bn) {
      const rec = Object.keys(athletes).flatMap(a => load(a)).find(r => r.id === bn.dataset.rsiBurn);
      if (rec && loadClip) loadClip(rec.id).then(blob => { if (!blob) return alert('Video sa v telefóne nenašlo.'); return burnAndSave(bn, blob, marksTimeline(rec.marks), { name: 'rsi' }); });
      return;
    }
    const rt = e.target.closest('[data-rate]');
    if (rt) {
      live?.rate?.(+rt.dataset.rate);
      root.querySelectorAll('[data-rate]').forEach(x => x.classList.toggle('on', x === rt));
      return;
    }
    // a row of the table: the video jumps to that rebound
    const sk = e.target.closest('[data-seek]');
    if (sk) {
      live?.seek?.(Math.max(0, +sk.dataset.seek - 0.05));
      root.querySelector('[data-rsi-clip]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const re = e.target.closest('[data-rsi-retry]');
    if (re && current && loadClip) {
      const { rec, who } = current;
      loadClip(rec.id).then(blob => { if (blob) analyze(new File([blob], 'rsi.mov', { type: blob.type || 'video/quicktime' }), null, { id: rec.id, who }); else alert('Video sa v telefóne nenašlo.'); });
    }
  });
  root.addEventListener('click', e => {
    const del = e.target.closest('[data-rsi-del]');
    if (!del || !current || !armOrGo(del)) return;
    const { rec, who } = current;
    drop();
    save(who, load(who).filter(r => r.id !== rec.id));
    if (rec.hasClip) dropClip?.(rec.id);
    current = null;
    $('rsi-result').classList.add('hidden'); $('rsi-result').innerHTML = '';
    renderHistory(); onDeleted(rec);
  });
  // Wrong person: the result moves to the other athlete's history ("Upraviť", "Kto skákal").
  root.addEventListener('click', e => {
    const to = e.target.closest('[data-rsi-who]')?.dataset.rsiWho;
    if (!to || !current || !athletes[to] || to === current.who) return;
    const { rec, who } = current;
    save(who, load(who).filter(r => r.id !== rec.id));
    const list = load(to); list.push(rec); list.sort((x, y) => String(x.at).localeCompare(String(y.at))); save(to, list);
    rememberAthlete(to);
    show(rec, to); renderHistory();
  });

  // The record exists from the moment the clip is in (pending, with its video), so it can be
  // watched at once; the numbers and the overlay fill it in when the analysis lands (Stanley,
  // 2026-11-14: "video hneď a čísla neskôr", as for the sprint). retry: { id, who } of a pending one.
  // The pending record with its video, on screen at once (1 Dec, Stanley: after filming a drop jump
  // nothing showed for 3, then 10 minutes, unlike a jump). The cut and the upload come after it, and a
  // clip filmed while another is still being read shows at once too, waiting its turn.
  let lastPid = 0;
  // the whole clip's save, per record: the cut's copy is written only after it (2026-12-01: a save of the
  // whole clip finishing last would leave it under numbers that sit on the cut)
  const saving = new Map();
  // A clip from the phone is cut before the upload: its watching copy comes from the cut, so none is
  // encoded from the whole clip meanwhile (it competed with the cut for the phone; 2026-12-01).
  const willCut = file => !!file?.nativePath && cloudReady();
  function addPending(file, pwho, stage = 'Nahrávam video', quiet = false) {
    const opts = { view: !willCut(file) };
    // the same clip uploaded again: its record, under whoever it was saved for (dedupe.js, 2026-12-01)
    for (const w of Object.keys(athletes)) {
      const dup = load(w).find(r => (!r.pending || r.error) && sameFilm(r.at, file?.lastModified ?? null));
      if (!dup) continue;
      // the player must let go of the stored clip before it is written over (1 Dec: a re-upload
      // replaced the file under the playing video and every frame failed "object can not be found")
      if (current?.rec.id === dup.id) drop();
      const x = patch(w, dup.id, r => { r.uploads = (r.uploads ?? 1) + 1; r.pending = true; r.error = null; r.stage = stage; r.hasClip = false; });
      if (saveClip) saving.set(dup.id, saveClip(dup.id, file, opts).then(() => { const y = patch(w, dup.id, r => { r.hasClip = true; }); if (y && current?.rec.id === dup.id) show(y, w); }).catch(() => {}));
      if (!quiet || !current) show(x, w);
      onDone({ rec: x, who: w }, quiet ? { quiet: true } : undefined);
      return { id: dup.id, who: w };
    }
    lastPid = Math.max(Date.now(), lastPid + 1);
    const pid = `rsi${lastPid}`;
    const pend = { id: pid, at: new Date(file?.lastModified || Date.now()).toISOString(),   // filmed, not uploaded (2026-11-29)
      file: file?.name ?? '', pending: true, stage, hasClip: false, jumps: [], standing: [] };
    const list = load(pwho); list.push(pend); put(pwho, list);
    if (saveClip) saving.set(pid, saveClip(pid, file, opts).then(() => { const x = patch(pwho, pid, r => { r.hasClip = true; }); if (x && current?.rec.id === pid) show(x, pwho); }).catch(() => {}));
    // a later clip of several picked at once waits in the list: the screen keeps the one being watched
    if (!quiet || !current) show(pend, pwho);
    onDone({ rec: pend, who: pwho }, quiet ? { quiet: true } : undefined);   // opens the screen now: the video first
    return { id: pid, who: pwho };
  }

  // pre: { id, who } of a pending record addPending already made for this clip (a filmed one)
  async function analyze(file, filmed = null, retry = null, quiet = false, pre = null) {
    if (busy && !filmed && !retry) return;
    // A background re-analysis (recheck) is silent: no progress line, the pick button stays live and
    // the athlete's own clip never waits on it (2026-12-03, 0.50.17's queue of ~60 old clips showed
    // "Nahrávam video…" over and over and disabled the button, so his new clips went nowhere).
    const bg = quiet && !!retry && !filmed && !pre;
    const who = getAthlete(), el = $('rsi-progress');
    // the progress line, here and on the Tréning tab
    const prog = bg ? { classList: { add() {}, remove() {} }, set textContent(t) {} }
      : { classList: el.classList, set textContent(t) { el.textContent = t; onProgress(t); } };
    if (!cloudReady()) {
      const msg = 'Najprv ulož prístupový kľúč v nastaveniach.';
      prog.classList.remove('hidden'); prog.textContent = msg;
      if (pre) { const x = patch(pre.who, pre.id, r => { r.error = msg; r.stage = null; }); if (x && current?.rec.id === pre.id) show(x, pre.who); }
      if (filmed) cam.finalize({ id: filmed.id, marks: [] }).catch(() => {});
      return;
    }
    if (!bg) { busy = true; $('rsi-pick').classList.add('disabled'); }
    prog.classList.remove('hidden'); prog.textContent = filmed ? 'Rozoberám natočené video…' : 'Nahrávam video…';
    // a long clip goes to the server as the jump alone (2026-11-18: "orezať pred serverom"); the
    // whole clip follows only when no jump comes back from the cut one
    let full = null, cutFrom = 0, viewP = null, usedFull = false;
    let pid = retry?.id ?? pre?.id ?? null, pwho = retry?.who ?? pre?.who ?? who.id;
    if (!pid) ({ id: pid, who: pwho } = addPending(file, pwho, 'Nahrávam video', quiet));
    else if (!bg) {
      const x = patch(pwho, pid, r => { r.error = null; r.stage = 'Nahrávam video'; r.pending = true; });
      if (x && current?.rec.id === pid) show(x, pwho);
    }
    if ((!retry || pre) && file?.nativePath) {
      // the cut is its own step with a percentage (2026-12-01: it takes a while on a long clip)
      const cutStage = p => {
        const t = `Orezávam video${p > 0 ? ` ${p} %` : ''}`;
        const x = patch(pwho, pid, r => { r.stage = t; });
        prog.textContent = t;
        const box = current?.rec.id === pid && root.querySelector(`[data-rsi-prog="${CSS.escape(pid)}"]`);
        if (box && x) box.innerHTML = pendingSteps(x);
      };
      cutStage(0);
      const t = await trimJump(file.nativePath, undefined, cutStage, file.lastModified);
      // not cut (short clip, a series, or the cut failed): the whole clip is the one to watch
      if (!t) Promise.resolve(saving.get(pid)).then(() => saveClip?.(pid, file)).catch(() => {});
      if (t) {
        full = file; file = t.file; cutFrom = t.from;
        // The record's video is the cut, so the numbers' frames sit on it; its watching copy (keyframe
        // every 4 frames, for smooth scrubbing) is written now beside the upload instead of before it
        // (2026-12-01: the cut itself became a fast copy of the filmed frames).
        const src = full.nativePath, a = t.from, b = t.to;
        viewP = trimRange(src, a, b, undefined, full.lastModified).then(async v => {
          if (!v || usedFull) return;
          await saving.get(pid);
          // on screen: the player moves to the cut at the same moment and keeps playing
          if (await swapClip(pid, pwho, v.file, v.from)) { await saveClip?.(pid, v.file); return; }
          if (current?.rec.id === pid) drop();
          patch(pwho, pid, r => { r.hasClip = false; });
          await saveClip?.(pid, v.file);
          const x = patch(pwho, pid, r => { r.hasClip = true; });
          if (x && current?.rec.id === pid) show(x, pwho);
        }).catch(() => {});
      }
      const x = patch(pwho, pid, r => { r.stage = 'Nahrávam video'; });
      const box = current?.rec.id === pid && root.querySelector(`[data-rsi-prog="${CSS.escape(pid)}"]`);
      if (box && x) box.innerHTML = pendingSteps(x);
    }
    let lastStage = '';
    try {
      const athletesNow = await roster();
      // the numbers as soon as they exist (2026-11-18); the drill's name follows in the final result
      const early = ({ result }) => {
        if (!result?.naming || !(result.jumps?.length || result.standing?.length)) return;
        // the time stays the filming time (2026-12-01: the first numbers wrote the analysis time over it,
        // "má tam byť čas videa, nie 19:00")
        const x = patch(pwho, pid, r => Object.assign(r, record(result, file), { id: pid, at: r.at, pending: false, naming: true, error: null, algo: RSI_ALGO }));
        if (x && current?.rec.id === pid) show(x, pwho);
      };
      const cloud = f => analyzeInCloud(f, {
        sex: who.sex, name: who.name, height: who.height, mode: 'rsi', boxCm: null, athletes: athletesNow, onResult: early,
        onProgress: p => {
          const t = `${p.stage}${p.total > 1 ? ` ${Math.round((100 * p.done) / p.total)} %` : ''}…`;
          if (t === lastStage) return;
          lastStage = t; prog.textContent = t;
          // only the steps are redrawn, so the video keeps playing
          const box = current?.rec.id === pid && root.querySelector(`[data-rsi-prog="${CSS.escape(pid)}"]`);
          if (box) box.innerHTML = pendingSteps({ ...current.rec, stage: t });
        },
      });
      let { result } = await cloud(file);
      // the cut clip came back without a jump: the whole clip, kept as the clip from now on
      if (full && (result?.error || !(result?.jumps?.length || result?.standing?.length))) {
        file = full; cutFrom = 0; usedFull = true;
        ({ result } = await cloud(full));
        if (viewP) await viewP;
        if (current?.rec.id === pid) drop();
        if (saveClip) await saveClip(pid, full).catch(() => {});
      }
      // the cut's watching copy is the record's video before the numbers land on it
      if (viewP && !usedFull) await viewP;
      if (result?.error) throw new CloudError(result.error);
      const old = load(pwho).find(r => r.id === pid);
      const rec = { ...record(result, file), id: pid, at: old?.at ?? new Date().toISOString(), hasClip: !!old?.hasClip, algo: RSI_ALGO,
        ...(old?.uploads > 1 ? { uploads: old.uploads } : {}), ...(old?.rechecked ? { rechecked: old.rechecked } : {}), ...(old?.boxFrom === 'typed' ? { boxCm: old.boxCm, boxFrom: 'typed', ...(old.boxOk != null ? { boxOk: old.boxOk } : {}) } : {}) };
      const id = result.who?.id in athletes ? result.who.id : pwho;
      if (rec.askBox && !rec.boxCm && lastBox(id)) { rec.boxCm = lastBox(id); rec.boxFrom = 'typed'; rec.boxOk = false; }
      rememberAthlete(id);
      // the pending record becomes the result, under whoever the server saw
      save(pwho, load(pwho).filter(r => r.id !== pid));
      const list = load(id); list.push(rec); list.sort((x, y) => String(x.at).localeCompare(String(y.at))); put(id, list);
      prog.classList.add('hidden'); if (!bg) onProgress('');
      if (!current || current.rec.id === pid) show(rec, id);
      renderHistory();
      onDone({ rec, who: id }, { quiet: true });
      // numbers that look like a misread are measured once more on their own (the pose varies run to run)
      if (suspect(rec) && !(rec.rechecked >= 1)) recheck(rec.id, id);
      // the filmed clip goes to Photos now, once, with the numbers on it
      // the marks go on the whole recording: times in a cut clip start cutFrom later there
      if (filmed) cam.finalize({ id: filmed.id, marks: rsiMarks(result).map(m => ({ ...m, from: m.from + cutFrom, to: m.to + cutFrom })) }).catch(() => {});
    } catch (err) {
      const msg = err?.message || 'Analýza zlyhala. Skús to znova.';
      // a background re-analysis that fails leaves the record exactly as it was
      if (bg) return;
      prog.textContent = msg;
      // a clip uploaded again keeps the numbers it had when the new reading fails
      const x = patch(pwho, pid, r => { r.error = msg; r.stage = null; r.srv = SERVER_REV; if (r.jumps?.length || r.standing?.length) r.pending = false; });
      if (x && current?.rec.id === pid) show(x, pwho);
      onDone({ rec: x, who: pwho }, { quiet: true });
      if (filmed) cam.finalize({ id: filmed.id, marks: [] }).catch(() => {});   // saved as filmed, never lost
    } finally {
      if (!bg) { busy = false; $('rsi-pick').classList.remove('disabled'); }
    }
  }
  // Several clips picked at once (2026-12-01, Stanley: "nech vidím všetky videá v zozname v poradí
  // ... a nech sa robia jeden po druhom, lebo potom to skáče hore dole"): every clip is listed at once
  // with its video, oldest filmed first, the rest "Čaká na rozbor"; they are read one after another in
  // that order. picked: Files, or the picker's { path, name, recordedAt } (read again at their turn,
  // so a whole training is never in memory at once). The first clip's screen opens.
  const filmedAt = f => (f instanceof File ? f.lastModified : Number(f?.recordedAt)) || 0;
  async function readPicked(f) {
    if (f instanceof File) return f;
    try {
      const blob = await (await fetch(globalThis.Capacitor.convertFileSrc(f.path))).blob();
      return withPath(new File([blob], f.name || `video-${Date.now()}.mov`, { type: blob.type || 'video/quicktime', lastModified: f.recordedAt || Date.now() }), f.path);
    } catch { return null; }
  }
  let queued = Promise.resolve();
  function enqueue(picked) {
    const list = [...(picked ?? [])].sort((a, b) => filmedAt(a) - filmedAt(b));
    const run = queued.then(async () => {
      const jobs = [];
      for (const [k, f] of list.entries()) {
        const file = await readPicked(f);
        if (!file) continue;
        jobs.push({ f, file: k === 0 ? file : null, pre: addPending(file, getAthlete().id, jobs.length ? 'Čaká na rozbor' : 'Nahrávam video', jobs.length > 0) });
      }
      for (const [k, job] of jobs.entries()) {
        while (busy) await new Promise(r => setTimeout(r, 500));
        const file = job.file ?? await readPicked(job.f);
        if (!file) { const x = patch(job.pre.who, job.pre.id, r => { r.error = 'Video sa nepodarilo otvoriť.'; r.stage = null; }); if (x && current?.rec.id === job.pre.id) show(x, job.pre.who); continue; }
        job.file = null;
        await analyze(file, null, null, k > 0, job.pre).catch(() => {});
      }
    });
    queued = run.catch(() => {});
    return run;
  }
  // on the phone the button opens Photos for the original files (the input's copy would be 30 fps)
  $('rsi-pick').addEventListener('click', async e => {
    if (!globalThis.Capacitor?.isNativePlatform?.() || $('rsi-pick').classList.contains('disabled')) return;
    e.preventDefault();
    let files;
    try { files = await pickOriginals(); } catch (err) { return alert(`Galériu sa nepodarilo otvoriť: ${err?.message ?? err}`); }
    await enqueue(files ?? []);
  });
  $('rsi-file').addEventListener('change', e => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (file) analyze(file);
  });
  if (cam) {
    // the server starts while the athlete films, so the numbers don't wait for it (2026-11-18)
    $('rsi-film').addEventListener('click', () => { if (cloudReady()) warmCloud(); cam.open({ fps: 240, mode: 'rsi', freelap: false }).catch(err => alert(`Kameru sa nepodarilo otvoriť: ${err?.message ?? err}`)); });
    // Filmed clips, one at a time; the camera can stay open meanwhile.
    const queue = [];
    cam.on('recorded', async d => {
      if (d.mode !== 'rsi' || !d.raw) return;
      let file;
      try {
        const src = globalThis.Capacitor?.convertFileSrc?.(d.raw) ?? d.raw;
        const blob = await (await fetch(src)).blob();
        file = withPath(new File([blob], 'rsi.mov', { type: 'video/quicktime', lastModified: d.recordedAt ?? Date.now() }), d.raw);
      } catch { cam.finalize({ id: d.id, marks: [] }).catch(() => {}); return; }
      // on screen now, like a filmed jump; the reading itself goes one clip at a time
      const pre = addPending(file, getAthlete().id, queue.length ? 'Čaká na rozbor' : 'Nahrávam video');
      queue.push({ d, file, pre });
      if (queue.length > 1) return;
      while (queue.length) {
        const job = queue[0];
        try { await analyze(job.file, job.d, null, false, job.pre); }
        catch { cam.finalize({ id: job.d.id, marks: [] }).catch(() => {}); }
        queue.shift();
      }
    });
    cam.on('saved', d => { if (d.mode === 'rsi') { const prog = $('rsi-progress'); prog.classList.remove('hidden'); prog.textContent = d.message ?? ''; onProgress(d.message ?? ''); } });
  }
  // localhost only: lets a developer render a stored result without a server run
  if (['localhost', '127.0.0.1'].includes(location.hostname)) { window.__rsiShow = (rec, who = getAthlete().id) => { show(rec, who); renderHistory(); }; window.__rsiEnqueue = enqueue; }
  const film = () => cam?.open({ fps: 240, mode: 'rsi', freelap: false }).catch(err => alert(`Kameru sa nepodarilo otvoriť: ${err?.message ?? err}`));
  // A clip left pending by a closed app has no upload behind it any more: say so, keep the video.
  for (const a of Object.keys(athletes)) {
    const list = load(a); let ch = false;
    for (const r of list) if (r.pending && !r.error) { r.error = 'Analýza sa prerušila (appka sa zavrela). Video je uložené, skús znova.'; ch = true; }
    if (ch) save(a, list);
  }
  return {
    shown() { renderHistory(); },
    film, analyze, enqueue, busy: () => busy,
    nameOf: k => NAMES[k] ?? k ?? null,
    // One clip for a chat: every rebound, and the athlete's best per day and drill before it.
    contextOf(id) {
      const hit = Object.keys(athletes).flatMap(a => load(a).map(rec => ({ rec, who: a }))).find(x => x.rec.id === id);
      if (!hit) return null;
      const { rec, who } = hit;
      return { cvik: NAMES[rec.exercise] ?? rec.exercise ?? null, kto: athletes[who]?.name ?? null, natocene: rec.at, noha: LEG[rec.leg] ?? rec.leg ?? null,
        debnaCm: rec.boxCm ?? null, fps: rec.fps ?? null, presnostRsiPct: rec.rsiErrPct ?? null,
        odrazy: (rec.jumps ?? []).map((j, k) => ({ c: k + 1, zemMs: j.contactMs, letMs: j.flightMs, vyskaCm: j.heightCm, rsi: j.rsi, letDelenoZem: j.ri, pomaly: !!j.slow, dopadVPodrepe: !!j.landingFlexed })),
        najlepsich5: rec.best5 ?? null, vyskokyZMiesta: rec.standing ?? [], historia: rsiHistory(who) };
    },
    history: who => rsiHistory(who),
    records: () => Object.keys(athletes).flatMap(a => load(a).map(rec => ({ rec, who: a }))),
    open(id, who) { const rec = load(who).find(r => r.id === id); if (rec) show(rec, who); },
    // a swiped row's Vymazať (app.js)
    remove(id, who) {
      for (const w of who && athletes[who] ? [who] : Object.keys(athletes)) {
        const rec = load(w).find(r => r.id === id);
        if (!rec) continue;
        if (current?.rec.id === id) { drop(); current = null; $('rsi-result').classList.add('hidden'); $('rsi-result').innerHTML = ''; }
        save(w, load(w).filter(r => r.id !== id));
        if (rec.hasClip) dropClip?.(id);
      }
      renderHistory();
    },
    // One line for the Tréning and História lists.
    summary({ rec, who }) {
      if (rec.pending) return { kind: 'rsi', id: rec.id, who, at: Date.parse(rec.at), pending: true, uploads: rec.uploads ?? 1, title: `${athletes[who]?.name ?? ''} · odrazy`, sub: rec.error ? 'analýza zlyhala' : 'analýza beží…', value: '…', valueSub: '' };
      const b = bestOf(rec), st = (rec.standing ?? []).reduce((x, y) => (!x || y.heightCm > x.heightCm ? y : x), null);
      const name = NAMES[rec.exercise] ?? rec.exercise, leg = rec.leg && rec.leg !== 'both' && rec.leg !== 'lr' ? ` ${LEG[rec.leg] ?? ''}` : '';
      return {
        kind: 'rsi', id: rec.id, who, at: Date.parse(rec.at), uploads: rec.uploads ?? 1,
        title: `${athletes[who]?.name ?? ''} · ${name}${leg}${boxShown(rec) ? ` ${boxShown(rec)} cm` : ''}`,
        sub: b ? `zem ${num((rec.best5?.contactMs ?? b.contactMs) / 1000, 3)} · let ${num(b.flightMs / 1000, 3)}` : st ? `let ${num(st.flightMs / 1000, 3)} s` : '',
        value: b ? num(rec.best5?.rsi ?? b.rsi, 2) : st ? num(st.heightCm, 1) : '–', valueSub: b ? 'RSI' : st ? 'cm' : '',
      };
    },
  };
}
