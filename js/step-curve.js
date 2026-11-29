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

const METRICS = {
  freq: { name: 'Frekvencia', unit: 'kr/s', val: p => p.freq, fmt: n2, avg: rateOf,
    how: 'Kde hrubá čiara stúpa, zrýchľuješ frekvenciou; kde je rovná, držíš. Bodky skáču, lebo sa strieda ľavá a pravá a jedna snímka videa je ±0,13 kr/s.' },
  speed: { name: 'Rýchlosť', unit: 'm/s', val: p => p.speed, fmt: x => Number(x).toFixed(1).replace('.', ','),   // as the 10 m cards say it
    how: 'Rýchlosť kroku je rýchlosť desiatky z Freelapu, v ktorej krok leží. Freelap meria celú desiatku, preto je v nej rovná.' },
  length: { name: 'Dĺžka kroku', short: 'Dĺžka', unit: 'm', val: p => p.length, fmt: n2,
    how: 'Dĺžka kroku je rýchlosť desiatky z Freelapu krát čas kroku z videa.' },
  contact: { name: 'Na zemi', unit: 'ms', val: p => (p.contact != null ? p.contact * 1000 : null), fmt: x => String(Math.round(x)),
    how: 'Čas na zemi pri každom kroku, z videa ±8 ms (jedna snímka).' },
  flight: { name: 'Let', unit: 'ms', val: p => (p.flight != null ? p.flight * 1000 : null), fmt: x => String(Math.round(x)),
    how: 'Čas vo vzduchu po každom kroku, z videa ±8 ms (jedna snímka).' },
};
const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

// a grid step that gives 3-5 lines over the range
function niceStep(range) {
  for (const s of [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100]) if (range / s <= 5) return s;
  return 200;
}

// one metric's chart over the steps P (each with n, its place on the axis, and no, its table number)
function chart(P, m, { sum = null } = {}) {
  const V = P.filter(p => Number.isFinite(m.val(p)));
  if (V.length < 4) return '';
  const W = 320, H = 210, L = 34, R = 10, T = 10, B = 22;
  const X = k => L + ((k - 0.5) / P.length) * (W - L - R);
  const vMax = Math.max(...V.map(m.val)), vMin = Math.min(...V.map(m.val));
  const st = niceStep(Math.max(vMax - vMin, 1e-6) * 1.2);
  const top = Math.ceil((vMax + st * 0.3) / st) * st, lo = Math.max(0, Math.floor((vMin - st * 0.3) / st) * st);
  const Y = v => T + (1 - (v - lo) / (top - lo)) * (H - T - B);
  const dp = st >= 1 ? 0 : st === 0.5 || st === 0.1 ? 1 : 2;
  const grid = [];
  for (let v = lo; v <= top + 1e-9; v += st) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${L - 4}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${v.toFixed(dp).replace('.', ',')}</text>`);
  // every step numbered on a run-up, every 2nd on a long run (2026-11-29: "po 5 nestačí, potrebujem
  // vidieť častejšie"); a faint line at each step so a dot can be read off its number
  const every = P.length <= 16 ? 1 : 2;
  P.forEach((p, i) => {
    grid.push(`<line x1="${X(p.n).toFixed(1)}" x2="${X(p.n).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="var(--line)" stroke-width="0.6"/>`);
    if ((i % every === 0 && P.length - 1 - i >= every) || i === P.length - 1) grid.push(`<text x="${X(p.n).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="${every === 1 && P.length > 12 ? 9 : 9.5}" fill="var(--muted)">${p.no ?? p.n}</text>`);
  });
  const pre = P.filter(p => p.pre), timed = P.filter(p => !p.pre);
  // where Freelap starts: a dashed line and its name
  const gate = pre.length && timed.length ? (X(pre.at(-1).n) + X(timed[0].n)) / 2 : null;
  const gateSvg = gate != null ? `<line x1="${gate.toFixed(1)}" x2="${gate.toFixed(1)}" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 3"/><text x="${(gate + 4).toFixed(1)}" y="${T + 10}" font-size="10" fill="var(--muted)">Freelap</text>` : '';
  const thin = `<polyline points="${V.map(p => `${X(p.n).toFixed(1)},${Y(m.val(p)).toFixed(1)}`).join(' ')}" fill="none" stroke="#b9c6f5" stroke-width="1.3" stroke-linejoin="round"/>`;
  const dots = V.map(p => `<circle cx="${X(p.n).toFixed(1)}" cy="${Y(m.val(p)).toFixed(1)}" r="2.8" style="fill:${p.pre ? '#a8a8a8' : '#6f88ea'};stroke:none"/>`).join('');
  // the bold line: 4 steps in a row (two of each leg), centred between the 2nd and the 3rd
  const avg = [];
  for (let i = 0; i + 4 <= V.length; i++) {
    const w = V.slice(i, i + 4);
    if (w.at(-1).n - w[0].n !== 3) continue;   // a step without this value breaks the run
    avg.push(`${X(w[1].n + 0.5).toFixed(1)},${Y(m.avg ? m.avg(w) : mean(w.map(m.val))).toFixed(1)}`);
  }
  const bold = avg.length >= 2 ? `<polyline points="${avg.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  // the summary: before Freelap vs inside it, else the first 4 steps vs the last 4
  const vp = V.filter(p => p.pre), vt = V.filter(p => !p.pre);
  const split = vp.length >= 2 && vt.length >= 2;
  const [a0, a1] = split ? [vp, vt] : [V.slice(0, 4), V.slice(-4)];
  const where = split ? ['pred Freelapom', 'v úseku Freelapu'] : ['prvé 4 kroky', 'posledné 4'];
  const f = list => m.fmt(m.avg ? m.avg(list) : mean(list.map(m.val)));
  const line = sum ?? `${m.name} ${where[0]} <b>${f(a0)}</b>, ${where[1]} <b>${f(a1)}</b> ${m.unit}`;
  return `<p class="sp-lb">${m.name}, ${m.unit} · bodka = krok, hrubá čiara = priemer 4 krokov</p>
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${m.name}, každý krok">${grid.join('')}${gateSvg}${thin}${dots}${bold}</svg>
    <p class="sp-lb">${line}</p>`;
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
  return `<div class="sp-curve">${pills}${views.map(([k, m, html]) => `<div class="sp-mv" data-mv="${k}"${k === pick ? '' : ' hidden'}>${html}<p class="note">${how}${m.how}</p></div>`).join('')}</div>`;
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
      length: s.length ?? null, speed: s.length != null ? s.length / s.step : null, pre: !!s.pre, no: s.no }));
  const pre = rows.some(p => p.pre);
  // an acceleration says what its cards say: the analysis' own start-to-end rate
  const preRows = rows.filter(p => p.pre);
  const sum = !pre && a.kind === 'accel' && a.freqFrom != null
    ? `Frekvencia prvé 4 kroky <b>${n2(a.freqFrom)}</b>, posledné 4 <b>${n2(a.freqTo)}</b> kr/s`
    : pre && preRows.length >= 2 && a.freq != null
    ? `Frekvencia pred Freelapom <b>${n2(rateOf(preRows))}</b>, v úseku Freelapu <b>${n2(a.freq)}</b> kr/s` : null;
  return stepChartHtml(rows, { how: pre ? 'Sivé sú kroky pred prvou bránou Freelapu, modré v úseku Freelapu. ' : '', sum });
}
