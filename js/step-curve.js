// Every step of a run on its own (Stanley 2026-11-29: first "akcel ... má to byť podľa krokov, každý
// krok alebo dvojička", then "možno nie dvojičky, ale reálne každý krok, všade"). One dot per step:
// - the step's time, from the video, good to a frame at each touchdown; its rate is 1 / that time;
// - its contact and flight, from the video;
// - its length and speed where the step lies inside the Freelap metres (the 10 m's speed times the
//   step's time, sprint.js; on a run-up the split's speed, rozbeh-view.js).
// The chart switches between them (2026-11-29: "nech viem prepínať na rýchlosť, frekvencia, dĺžka kroku,
// čas kontaktu, čas letu, v podstate všetko"); the choice is remembered. The step table sits right under
// it in the same card ("tie kroky nech sú priamo pod tým").
// Steps before the first Freelap gate are grey. The dots' colour is inline: the old chart's
// `.sp-curve circle` rule painted them all blue, so the grey never showed (2026-11-29, "toto nesedí").
// No number on the points (2026-11-29, "pozri na čísla pri grafe"): labels sat over their neighbours
// and read as theirs. The numbers under the chart are means of steps, the same ones the cards show;
// every single value is in the table.
import { scrubAttr } from './scrub.js';
const n2 = x => Number(x).toFixed(2).replace('.', ',');
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
// a rate over several steps is steps over their time (as the analysis counts it), not the mean of the rates
const rateOf = list => list.length / list.reduce((s, p) => s + 1 / p.freq, 0);
const KEY = 'jump.curveMetric';

// min: the least span the value axis shows, so a frame of noise does not fill the chart (2026-11-29:
// "hrozné a neprehľadné"; a 0,01 m/s wobble filled 8,70-8,80)
const METRICS = {
  freq: { name: 'Frekvencia', unit: 'kr/s', val: p => p.freq, fmt: n2, avg: rateOf, min: 0.8,
    how: 'Kde čiara stúpa, zrýchľuješ frekvenciou; kde je rovná, držíš.' },
  // shown as the time over 10 m, Freelap's way (Stanley 4 Dec 2026: "9,6 m/s je 1,04 s"); plotted as
  // speed so faster still sits higher
  speed: { name: 'Čas na 10 m', short: 'Čas/10 m', unit: 's', val: p => p.speed, fmt: x => (x > 0 ? n2(10 / x) : '–'), min: 1.5, byStretch: true,
    how: 'Freelap meria celú desiatku, preto jeden čas na desiatku. Vyššie je rýchlejšie.' },
  length: { name: 'Dĺžka kroku', short: 'Dĺžka', unit: 'm', val: p => p.length, fmt: n2, min: 0.4,
    how: 'Rýchlosť desiatky z Freelapu krát čas kroku z videa.' },
  contact: { name: 'Na zemi', unit: 'ms', val: p => (p.contact != null ? p.contact * 1000 : null), fmt: x => String(Math.round(x)), min: 60,
    how: 'Z videa, ±8 ms (jedna snímka).' },
  flight: { name: 'Let', unit: 'ms', val: p => (p.flight != null ? p.flight * 1000 : null), fmt: x => String(Math.round(x)), min: 60,
    how: 'Z videa, ±8 ms (jedna snímka).' },
};
const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

// a grid step that gives 2-4 lines over the range
function niceStep(range) {
  for (const s of [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100]) if (range / s <= 4) return s;
  return 200;
}
// a smooth line through the points (Catmull-Rom as cubic Béziers), so the trend reads as one curve
function smooth(pts) {
  if (pts.length < 3) return `M${pts.map(p => p.join(',')).join(' L')}`;
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1.map(v => v.toFixed(1)).join(',')} ${c2.map(v => v.toFixed(1)).join(',')} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

// One metric's chart over the steps P (each with n, its place, and no, its table number). Clean on
// purpose (2026-11-29: "hrozné a neprehľadné, aj tie čiary"): one bold curve, the mean of 4 steps; each
// step a pale dot with no line through them; no line per step; a grey band where Freelap did not time.
// A metric measured only inside Freelap shows only those steps. Speed is one level per 10 m, labelled.
function chart(P, m, { sum = null } = {}) {
  const V0 = P.filter(p => Number.isFinite(m.val(p)));
  if (V0.length < 4) return '';
  const S = P.slice(P.indexOf(V0[0]), P.indexOf(V0.at(-1)) + 1);   // the steps from the first with this value to the last
  const W = 320, H = 180, L = 34, R = 8, T = 18, B = 22;
  const X = k => L + ((k - S[0].n + 0.5) / S.length) * (W - L - R);
  const vals = V0.map(m.val), vMax = Math.max(...vals), vMin = Math.min(...vals);
  const span = Math.max(vMax - vMin, m.min), mid = (vMax + vMin) / 2;
  const st = niceStep(span);
  let lo = Math.floor((mid - span * 0.62) / st) * st, top = Math.ceil((mid + span * 0.62) / st) * st;
  if (lo < 0) { top -= lo; lo = 0; }
  const Y = v => T + (1 - (v - lo) / (top - lo)) * (H - T - B);
  const dp = st >= 1 ? 0 : st === 0.5 || st === 0.1 || st === 0.2 ? 1 : 2;
  const svg = [];
  // where Freelap did not time: a pale band, named
  const pre = S.filter(p => p.pre);
  if (pre.length && pre.length < S.length) {
    const x1 = (X(pre.at(-1).n) + X(pre.at(-1).n + 1)) / 2;
    svg.push(`<rect x="${L}" y="${T - 14}" width="${(x1 - L).toFixed(1)}" height="${H - B - T + 14}" fill="var(--soft)"/>`,
      `<text x="${L + 4}" y="${T - 4}" font-size="9.5" fill="var(--muted)">pred Freelapom</text>`,
      `<text x="${(x1 + 4).toFixed(1)}" y="${T - 4}" font-size="9.5" fill="var(--muted)">Freelap</text>`);
  }
  for (let v = lo; v <= top + 1e-9; v += st) svg.push(`<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${L - 5}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${v.toFixed(dp).replace('.', ',')}</text>`);
  // step numbers: every step up to 10, every 2nd up to 20, else every 3rd; always the last
  const every = S.length <= 10 ? 1 : S.length <= 20 ? 2 : 3;
  S.forEach((p, i) => { if (i % every === 0 || i === S.length - 1) svg.push(`<text x="${X(p.n).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="var(--muted)">${p.no ?? p.n}</text>`); });
  let line;
  if (m.byStretch) {
    // only where each 10 m has its own steps (the phone heard the finish); an uploaded clip has one speed for all
    if (new Set(V0.map(p => p.seg).filter(x => x != null)).size < 2) return '';
    // one level per 10 m (its steps share the split's speed), its value written on it
    const groups = [];
    for (const p of V0) { const g = groups.at(-1); if (g && g.seg === p.seg) g.ps.push(p); else groups.push({ seg: p.seg, ps: [p] }); }
    for (const g of groups) {
      const v = mean(g.ps.map(m.val)), x0 = X(g.ps[0].n) - 6, x1 = X(g.ps.at(-1).n) + 6;
      svg.push(`<line x1="${x0.toFixed(1)}" x2="${x1.toFixed(1)}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--accent)" stroke-width="4" stroke-linecap="round"/>`,
        `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(Y(v) - 8).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">${m.fmt(v)}</text>`);
    }
    line = sum ?? `${m.name} ${groups.map(g => `<b>${m.fmt(mean(g.ps.map(m.val)))}</b>`).join(' → ')} ${m.unit}`;
  } else {
    svg.push(V0.map(p => `<circle cx="${X(p.n).toFixed(1)}" cy="${Y(m.val(p)).toFixed(1)}" r="3" style="fill:${p.pre ? '#c9c9c9' : '#bccaf6'};stroke:none"/>`).join(''));
    // the curve: 4 steps in a row (two of each leg), centred between the 2nd and the 3rd
    const pts = [];
    for (let i = 0; i + 4 <= V0.length; i++) {
      const w = V0.slice(i, i + 4);
      if (w.at(-1).n - w[0].n !== 3) continue;   // a step without this value breaks the run
      pts.push([X(w[1].n + 0.5), Y(m.avg ? m.avg(w) : mean(w.map(m.val)))]);
    }
    if (pts.length >= 2) svg.push(`<path d="${smooth(pts)}" fill="none" stroke="var(--accent)" stroke-width="3.2" stroke-linecap="round"/>`);
    // the summary: before Freelap vs inside it, else the first 4 steps vs the last 4
    const vp = V0.filter(p => p.pre), vt = V0.filter(p => !p.pre);
    const split = vp.length >= 2 && vt.length >= 2;
    const [a0, a1] = split ? [vp, vt] : [V0.slice(0, 4), V0.slice(-4)];
    const where = split ? ['pred Freelapom', 'vo Freelape'] : ['prvé 4 kroky', 'posledné 4'];
    const f = list => m.fmt(m.avg ? m.avg(list) : mean(list.map(m.val)));
    line = sum ?? `${where[0]} <b>${f(a0)}</b> → ${where[1]} <b>${f(a1)}</b> ${m.unit}`;
  }
  // a finger over the chart: each step's own value (scrub.js)
  const scrub = scrubAttr(V0.map(p => ({ x: X(p.n), ys: [Y(m.val(p))], lines: [`krok ${p.no ?? p.n}${p.pre ? ' · pred Freelapom' : ''}`, `${m.fmt(m.val(p))} ${m.unit}`] })));
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${m.name}, každý krok"${scrub}>${svg.join('')}</svg>
    <p class="sp-sum">${line}</p>`;
}

// rows: [{ freq, contact?, flight?, length?, speed?, pre?, no? }] in running order; no: the step's number
// in the table under the chart, so the axis counts the same steps. sum: the frequency line, when the
// analysis has its own numbers for it (so the chart and the cards say the same). how: said under every
// metric (what grey means).
export function stepChartHtml(rows, { how = '', sum = null } = {}) {
  const P = rows.filter(p => Number.isFinite(p.freq)).map((p, i) => ({ ...p, n: i + 1 }));
  const views = Object.entries(METRICS).map(([k, m]) => [k, m, chart(P, m, { sum: k === 'freq' ? sum : null })]).filter(v => v[2]);
  if (!views.length) return '';
  const pick = views.some(v => v[0] === saved()) ? saved() : views[0][0];
  const pills = views.length > 1 ? `<div class="filt sp-met">${views.map(([k, m]) => `<button data-met="${k}"${k === pick ? ' class="on"' : ''}>${m.short ?? m.name}</button>`).join('')}</div>` : '';
  return `<div class="sp-curve">${pills}${views.map(([k, m, html]) => `<div class="sp-mv" data-mv="${k}"${k === pick ? '' : ' hidden'}>${html}<p class="sp-lb">${m.how}${m.byStretch ? '' : ' Bodka = krok, čiara = priemer 4 krokov.'}</p></div>`).join('')}</div>`;
}

// switching the metric: every chart on the screen follows, and the next run opens on it
if (typeof document !== 'undefined') document.addEventListener('click', e => {
  const b = e.target.closest?.('.sp-met button[data-met]');
  if (!b) return;
  const k = b.dataset.met;
  try { localStorage.setItem(KEY, k); } catch {}
  for (const box of document.querySelectorAll('.sp-curve')) {
    if (!box.querySelector(`[data-mv="${k}"]`)) continue;
    box.querySelectorAll('.sp-met button').forEach(x => x.classList.toggle('on', x.dataset.met === k));
    box.querySelectorAll('.sp-mv').forEach(x => { x.hidden = x.dataset.mv !== k; });
  }
});

// A sprint's analysis (sprint.js): its steps as chart rows.
export function stepRows(a) {
  const S = (a.steps ?? []).map((s, i) => ({ ...s, no: i + 1 })).filter(s => Number.isFinite(s.step));
  const usual = S.map(s => s.step).sort((x, y) => x - y)[Math.floor(S.length / 2)];
  return S.filter(s => s.step <= 1.5 * usual)   // a step spanning a lost one is not a step
    // a contact or flight only estimated ("–" in the table) is no point either
    .map(s => ({ foot: s.foot, freq: 1 / s.step, contact: s.estContact ? null : s.contact, flight: s.estFlight ? null : s.flight ?? null,
      length: s.length ?? null, speed: s.speed ?? (s.length != null ? s.length / s.step : null), seg: s.leg ?? null, pre: !!s.pre, no: s.no }));
}
export function stepCurveHtml(a) {
  const rows = stepRows(a).map(p => ({ ...p, speed: p.length != null ? p.length * p.freq : null }));
  const pre = rows.some(p => p.pre);
  // an acceleration says what its cards say: the analysis' own start-to-end rate
  const preRows = rows.filter(p => p.pre);
  const sum = !pre && a.kind === 'accel' && a.freqFrom != null
    ? `prvé 4 kroky <b>${n2(a.freqFrom)}</b> → posledné 4 <b>${n2(a.freqTo)}</b> kr/s`
    : pre && preRows.length >= 2 && a.freq != null
    ? `pred Freelapom <b>${n2(rateOf(preRows))}</b> → vo Freelape <b>${n2(a.freq)}</b> kr/s` : null;
  return stepChartHtml(rows, { sum });
}

// ---------- the new result screen's chart (css/v2.css, 2026-12-03) ----------
// The approved mockup (tools/_preview/navrh-sprint-v2.html): the steps in pairs, one point a pair, and
// two switches over the chart. What is drawn: Frekvencia · Dĺžka · Na zemi · Let (and Rýchlosť where each
// 10 m has its own steps). Against what: "Ľavá a pravá", the step from the right foot and the one from
// the left as two lines, or "S najlepším", this run's pairs against his best other run of the same kind
// and distance. Both choices are remembered (the metric under the old chart's key).
const CMP_KEY = 'jump.curveCompare';
const V2 = { W: 358, H: 170, L: 34, R: 22, T: 12, B: 40 };
const V2_MIN = { freq: 0.3, speed: 0.6, length: 0.15, contact: 20, flight: 20 };
const INK = '#0b0b0c', GREY = '#8b8b90', MID = '#c8c8cd', BLUE = '#2b59ff', LINE = '#ececee';
const sk = (x, dp) => Number(x).toFixed(dp).replace('.', ',');

// Steps in running order as pairs: the step from the foot that came first, then the one from the other.
// A step whose partner was lost stands alone in its pair.
export function pairSteps(steps) {
  const f0 = steps[0]?.foot, rows = [];
  for (const s of steps) {
    const slot = s.foot === f0 ? 'a' : 'b', cur = rows.at(-1);
    if (!cur || slot === 'a' || cur.b) rows.push({ a: slot === 'a' ? s : null, b: slot === 'b' ? s : null });
    else cur.b = s;
  }
  return { first: f0, rows };
}
const valOf = (m, list) => { const v = list.filter(p => p && Number.isFinite(m.val(p))); return v.length ? (m.avg ? m.avg(v) : mean(v.map(m.val))) : null; };
// the mockup's curve: level through every point, an S between two
const ease = pts => pts.map((p, i) => { if (!i) return `M${p[0].toFixed(1)} ${p[1].toFixed(1)}`; const xm = ((pts[i - 1][0] + p[0]) / 2).toFixed(1); return `C${xm} ${pts[i - 1][1].toFixed(1)} ${xm} ${p[1].toFixed(1)} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`; }).join('');

// series: [{ pts: [[pair, value]], color, dots: 'ring' | 'full', width, area?, label, end? }]
function plot(series, m, { pairs, preTo = 0 }) {
  const all = series.flatMap(s => s.pts.map(p => p[1]));
  if (all.length < 2) return '';
  const { W, H, L, R, T, B } = V2;
  const vMin = Math.min(...all), vMax = Math.max(...all), pad = Math.max(0, (V2_MIN[m.key] - (vMax - vMin)) / 2);
  let lo = 0, top = 1, st = 1;
  for (st of [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200]) {
    lo = Math.floor((vMin - pad + 1e-9) / st) * st; top = Math.ceil((vMax + pad - 1e-9) / st) * st;
    if (top - lo < st / 2) top = lo + st;
    if ((top - lo) / st <= 3 + 1e-9) break;
  }
  const dp = m.key === 'contact' || m.key === 'flight' ? 0 : st >= 1 ? 0 : m.key === 'speed' ? 1 : 2;
  const X = k => (pairs > 1 ? L + (k * (W - L - R)) / (pairs - 1) : (L + W - R) / 2), Y = v => H - B - ((v - lo) / (top - lo)) * (H - B - T);
  const o = [];
  if (preTo > 0 && preTo < pairs) {
    const x1 = (X(preTo - 1) + X(preTo)) / 2;
    o.push(`<rect x="${L - 6}" y="${T - 4}" width="${(x1 - L + 6).toFixed(1)}" height="${H - B - T + 8}" rx="8" fill="#f4f4f6"/>`,
      `<text x="${L}" y="${H - B - 4}" font-size="9.5" font-weight="600" fill="${GREY}">pred Freelapom</text>`);
  }
  for (let v = lo; v <= top + 1e-9; v += st) o.push(`<line x1="${L - 4}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${LINE}"/><text x="0" y="${(Y(v) + 3.5).toFixed(1)}" font-size="10.5" fill="${GREY}">${sk(v, dp)}</text>`);
  for (const s of series.filter(x => x.area)) { const P = s.pts.map(p => [X(p[0]), Y(p[1])]); if (P.length > 1) o.push(`<path d="${ease(P)}L${P.at(-1)[0].toFixed(1)} ${Y(lo)}L${P[0][0].toFixed(1)} ${Y(lo)}Z" fill="${s.color}" opacity=".07"/>`); }
  for (const s of series) { const P = s.pts.map(p => [X(p[0]), Y(p[1])]); if (P.length > 1) o.push(`<path d="${ease(P)}" fill="none" stroke="${s.color}" stroke-width="${s.width}" stroke-linecap="round"/>`); }
  for (const s of series) for (const p of s.pts) o.push(`<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="${s.width > 2.8 ? 3.6 : 3.2}" fill="${s.dots === 'full' ? s.color : '#fff'}" stroke="${s.color}" stroke-width="${s.width > 2.8 ? 2.4 : 2}"/>`);
  const every = pairs <= 12 ? 1 : pairs <= 24 ? 2 : 5;
  for (let k = 0; k < pairs; k++) if (k % every === 0 || k === pairs - 1) o.push(`<text x="${X(k).toFixed(1)}" y="${H - B + 18}" text-anchor="middle" font-size="10.5" fill="${GREY}">${k + 1}</text>`);
  o.push(`<text x="${((L + W - R) / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle" font-size="10.5" fill="${GREY}">krok</text>`);
  // the key sits over the picture as text, so two long labels go on two lines and never over each other
  const [s0, s1] = series;
  const key = `<div class="leg"><b style="color:${s0.color}">${s0.label}</b>${s1 ? `<span>${s1.label}</span>` : ''}</div>`;
  // a finger over the chart: that step's value in every line (scrub.js)
  const at = [];
  for (const s of series) for (const p of s.pts) (at[p[0]] ??= []).push([s, p[1]]);
  const scrub = scrubAttr(at.map((list, k) => list && { x: X(k), ys: list.map(([, v]) => Y(v)),
    lines: [`krok ${k + 1}${k < preTo ? ' · pred Freelapom' : ''}`, ...list.map(([s, v]) => `${s.name ? `${s.name} ` : ''}${m.fmt(v)} ${m.unit}`)] }).filter(Boolean));
  return `${key}<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${m.name}, každý krok"${scrub}>${o.join('')}</svg>`;
}

// rows: stepRows(a) of this run; best: { rows, label } of the run it is set against (label "najlepší ·
// 13:44 · 3,05 s"), or null. Returns the two switches and every chart, the chosen one shown.
export function stepChartV2Html(rows, { best = null } = {}) {
  const P = rows.filter(p => Number.isFinite(p.freq));
  if (P.length < 4) return '';
  // one point per step at its place in the run (Stanley 2026-12-04: "skôr každý krok ako páry krokov")
  const bp = best?.rows?.length >= 4 ? best.rows.filter(p => Number.isFinite(p.freq)) : null;
  const preTo = P.filter(p => p.pre).length;
  const foot = { r: 'pravá', l: 'ľavá' };
  const views = [];
  for (const [key, m0] of Object.entries(METRICS)) {
    const m = { ...m0, key }, vals = P.filter(p => Number.isFinite(m.val(p)));
    if (vals.length < 4) continue;
    if (m.byStretch && new Set(vals.map(p => p.seg).filter(x => x != null)).size < 2) continue;
    const u = v => `${m.fmt(v)} ${m.unit}`;
    const ser = (get, list) => list.map((r, k) => [k, get(r)]).filter(p => p[1] != null);
    // left and right: the foot with the right in ink, the left in grey (as the footprints and the bars)
    const R = ser(r => (r.foot === 'r' ? valOf(m, [r]) : null), P), Lf = ser(r => (r.foot === 'l' ? valOf(m, [r]) : null), P);
    const mk = (pts, f) => ({ pts, color: f === 'r' ? INK : GREY, dots: f === 'r' ? 'full' : 'ring', width: 2.6, name: foot[f], label: `${f === 'r' ? '▬' : '▭'} ${foot[f]} · ${u(valOf(m, P.filter(p => p.foot === f)))}` });
    const lr = R.length >= 2 && Lf.length >= 2 ? plot([mk(R, 'r'), mk(Lf, 'l')], m, { pairs: P.length, preTo })
      : plot([{ pts: ser(r => valOf(m, [r]), P), color: INK, dots: 'full', width: 2.6, label: `tento beh · ${u(valOf(m, vals))}` }], m, { pairs: P.length, preTo });
    let vs = '';
    if (bp) {
      const mine = ser(r => valOf(m, [r]), P), his = ser(r => valOf(m, [r]), bp), hv = best.rows.filter(p => Number.isFinite(m.val(p)));
      vs = plot([{ pts: mine, color: BLUE, dots: 'ring', width: 3, area: true, name: 'tento', label: `tento beh · ${u(valOf(m, vals))}` },
        ...(his.length >= 2 ? [{ pts: his, color: MID, dots: 'ring', width: 2.6, name: best.label.split(' · ')[0], label: `${best.label} · ${u(valOf(m, hv))}` }] : [{ pts: [], color: MID, label: `${best.label} · bez tohto čísla` }])].sort((x, y) => (y.area ? 1 : 0) - (x.area ? 1 : 0)), m, { pairs: Math.max(P.length, his.length ? his.at(-1)[0] + 1 : 0), preTo });
    }
    if (lr || vs) views.push({ key, m, lr, vs });
  }
  if (!views.length) return '';
  const sm = saved(), met = views.some(v => v.key === sm) ? sm : views[0].key;
  let sc = null; try { sc = localStorage.getItem(CMP_KEY); } catch {}
  const cmp = bp && sc !== 'lr' ? 'best' : 'lr';
  const btn = (v, on, t) => `<button type="button" data-v="${v}"${on ? ' class="on"' : ''}>${t}</button>`;
  return `<div class="curve" data-curve>
    ${views.length > 1 ? `<div class="seg${views.length > 4 ? ' many' : ''}" data-seg="met">${views.map(v => btn(v.key, v.key === met, v.m.short ?? v.m.name)).join('')}</div>` : ''}
    ${bp ? `<div class="seg" data-seg="cmp">${btn('lr', cmp === 'lr', 'Ľavá a pravá')}${btn('best', cmp === 'best', 'S najlepším')}</div>` : ''}
    ${views.map(v => `${v.lr ? `<div class="plot" data-plot="${v.key}:lr"${v.key === met && (cmp === 'lr' || !v.vs) ? '' : ' hidden'}>${v.lr}</div>` : ''}${v.vs ? `<div class="plot" data-plot="${v.key}:best"${v.key === met && (cmp === 'best' || !v.lr) ? '' : ' hidden'}>${v.vs}</div>` : ''}`).join('')}
  </div>`;
}

// the two switches: every chart on the page follows, and the next run opens the same way
if (typeof document !== 'undefined') document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-curve] .seg[data-seg] button[data-v]');
  if (!b) return;
  const what = b.parentElement.dataset.seg;
  try { localStorage.setItem(what === 'met' ? KEY : CMP_KEY, b.dataset.v); } catch {}
  for (const box of document.querySelectorAll('[data-curve]')) {
    const seg = box.querySelector(`.seg[data-seg="${what}"]`);
    if (seg?.querySelector(`button[data-v="${b.dataset.v}"]`)) seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === b.dataset.v));
    const met = box.querySelector('.seg[data-seg="met"] button.on')?.dataset.v ?? box.querySelector('.plot')?.dataset.plot.split(':')[0];
    const cmp = box.querySelector('.seg[data-seg="cmp"] button.on')?.dataset.v ?? 'lr';
    const plots = [...box.querySelectorAll('.plot')];
    const show = plots.find(p => p.dataset.plot === `${met}:${cmp}`) ?? plots.find(p => p.dataset.plot.startsWith(`${met}:`)) ?? plots[0];
    plots.forEach(p => { p.hidden = p !== show; });
  }
});
