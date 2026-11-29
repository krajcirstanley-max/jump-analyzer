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
  speed: { name: 'Rýchlosť', unit: 'm/s', val: p => p.speed, fmt: x => Number(x).toFixed(1).replace('.', ','), min: 1.5, byStretch: true,
    how: 'Freelap meria celú desiatku, preto jedna rýchlosť na desiatku.' },
  length: { name: 'Dĺžka kroku', short: 'Dĺžka', unit: 'm', val: p => p.length, fmt: n2, min: 0.4,
    how: 'Nie je zmeraná: rýchlosť desiatky z Freelapu × čas kroku z videa, takže v desiatke len zrkadlí frekvenciu.' },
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
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${m.name}, každý krok">${svg.join('')}</svg>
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
export function stepCurveHtml(a) {
  const S = (a.steps ?? []).map((s, i) => ({ ...s, no: i + 1 })).filter(s => Number.isFinite(s.step));
  const usual = S.map(s => s.step).sort((x, y) => x - y)[Math.floor(S.length / 2)];
  const rows = S.filter(s => s.step <= 1.5 * usual)   // a step spanning a lost one is not a step
    // a contact or flight only estimated ("–" in the table) is no point either
    .map(s => ({ freq: 1 / s.step, contact: s.estContact ? null : s.contact, flight: s.estFlight ? null : s.flight ?? null,
      length: s.length ?? null, speed: s.length != null ? s.length / s.step : null, seg: s.leg ?? null, pre: !!s.pre, no: s.no }));
  const pre = rows.some(p => p.pre);
  // an acceleration says what its cards say: the analysis' own start-to-end rate
  const preRows = rows.filter(p => p.pre);
  const sum = !pre && a.kind === 'accel' && a.freqFrom != null
    ? `prvé 4 kroky <b>${n2(a.freqFrom)}</b> → posledné 4 <b>${n2(a.freqTo)}</b> kr/s`
    : pre && preRows.length >= 2 && a.freq != null
    ? `pred Freelapom <b>${n2(rateOf(preRows))}</b> → vo Freelape <b>${n2(a.freq)}</b> kr/s` : null;
  return stepChartHtml(rows, { sum });
}
