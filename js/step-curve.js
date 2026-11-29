// Every step of a run on its own (Stanley 2026-11-29: first "akcel ... má to byť podľa krokov, každý
// krok alebo dvojička", then "možno nie dvojičky, ale reálne každý krok, všade"). One bar per step:
// - the step's time, from the video, good to a frame at each touchdown; its rate is 1 / that time;
// - the contact under it, from the video;
// - the speed where the step has a length (inside the Freelap metres: the 10 m's speed times the
//   step's time, sprint.js; on a run-up the split's speed, rozbeh-view.js): length over time.
// Steps before the first Freelap gate are grey (rate and contact only), the timed ones blue.
// The dots' colour is inline: the old chart's `.sp-curve circle` rule painted them all blue, so the grey
// before Freelap never showed (2026-11-29, "toto nesedí").
// No number on the points (2026-11-29, "pozri na čísla pri grafe"): labels sat over their neighbours
// and read as theirs. The numbers under the chart are means of steps, the same ones the cards show;
// every single value is in the table.
const n1 = x => Number(x).toFixed(1).replace('.', ',');
const n2 = x => Number(x).toFixed(2).replace('.', ',');
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
// a rate over several steps is steps over their time (as the analysis counts it), not the mean of the rates
const rateOf = list => list.length / list.reduce((s, p) => s + 1 / p.freq, 0);

// rows: [{ freq, contact, speed?, at?, pre?, no? }] in running order; no: the step's number in the table
// under the chart, so the axis counts the same steps. sum: the summary line, when the
// analysis has its own numbers for it (so the chart and the cards say the same).
export function stepChartHtml(rows, { how = '', sum = null } = {}) {
  // one bigger curve (2026-11-29: "namiesto stĺpcov krivka, tým pádom nemusí byť nič pod tým a vie to byť
  // väčšie; na zemi každý krok netreba"): each step a dot, a thin line through them, the bold line the
  // mean of 4 steps (two of each leg)
  // a step whose contact was only estimated ("–" in the table) keeps its dot, not its contact
  const P = rows.filter(p => Number.isFinite(p.freq)).map((p, i) => ({ ...p, n: i + 1 }));
  const cMean = list => mean(list.map(p => p.contact).filter(Number.isFinite));
  if (P.length < 4) return '';
  const bySpeed = P.every(p => p.speed != null && p.at != null);
  const val = p => (bySpeed ? p.speed : p.freq), unit = bySpeed ? 'm/s' : 'kr/s';
  const W = 320, H = 210, L = 30, R = 10, T = 10, B = 22;
  const Dm = bySpeed ? Math.ceil(Math.max(...P.map(p => p.at), 10) / 10) * 10 : P.length;
  const X = bySpeed ? x => L + (x / Dm) * (W - L - R) : k => L + ((k - 0.5) / Dm) * (W - L - R);
  const vMax = Math.max(...P.map(val)), vMin = Math.min(...P.map(val));
  const stepY = bySpeed ? (vMax - vMin <= 4 ? 1 : 2) : vMax - vMin <= 2 ? 0.25 : 0.5;
  const top = Math.ceil((vMax + stepY * 0.4) / stepY) * stepY, lo = Math.max(0, Math.floor((vMin - stepY * 0.4) / stepY) * stepY);
  const Y = v => T + (1 - (v - lo) / (top - lo)) * (H - T - B);
  const grid = [];
  for (let v = lo; v <= top + 1e-9; v += stepY) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${L - 4}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${stepY < 1 ? n2(v) : v}</text>`);
  if (bySpeed) for (let x = 0; x <= Dm; x += 10) grid.push(`<text x="${X(x).toFixed(1)}" y="${H - 6}" text-anchor="${x === 0 ? 'start' : x === Dm ? 'end' : 'middle'}" font-size="10" fill="var(--muted)">${x} m</text>`);
  else {
    // every step numbered on a run-up, every 2nd on a long run (2026-11-29: "po 5 nestačí, potrebujem
    // vidieť častejšie"); a faint line at each step so a dot can be read off its number
    const no = p => p.no ?? p.n, every = P.length <= 16 ? 1 : 2;
    P.forEach((p, i) => {
      grid.push(`<line x1="${X(p.n).toFixed(1)}" x2="${X(p.n).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="var(--line)" stroke-width="0.6"/>`);
      if ((i % every === 0 && P.length - 1 - i >= every) || i === P.length - 1) grid.push(`<text x="${X(p.n).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="${every === 1 && P.length > 12 ? 9 : 9.5}" fill="var(--muted)">${no(p)}</text>`);
    });
  }
  const cx = p => (bySpeed ? X(p.at) : X(p.n));
  const pre = P.filter(p => p.pre), timed = P.filter(p => !p.pre);
  // where Freelap starts: a dashed line and its name
  const gate = pre.length && timed.length ? (cx(pre.at(-1)) + cx(timed[0])) / 2 : null;
  const gateSvg = gate != null ? `<line x1="${gate.toFixed(1)}" x2="${gate.toFixed(1)}" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 3"/><text x="${(gate + 4).toFixed(1)}" y="${T + 10}" font-size="10" fill="var(--muted)">Freelap</text>` : '';
  const thin = `<polyline points="${P.map(p => `${cx(p).toFixed(1)},${Y(val(p)).toFixed(1)}`).join(' ')}" fill="none" stroke="#b9c6f5" stroke-width="1.3" stroke-linejoin="round"/>`;
  const dots = P.map(p => `<circle cx="${cx(p).toFixed(1)}" cy="${Y(val(p)).toFixed(1)}" r="2.8" style="fill:${p.pre ? '#a8a8a8' : '#6f88ea'};stroke:none"/>`).join('');
  const avg = P.map((p, i) => (i < 1 || i > P.length - 3 ? null : `${(bySpeed ? X(mean(P.slice(i - 1, i + 3).map(q => q.at))) : X(p.n + 0.5)).toFixed(1)},${Y(bySpeed ? mean(P.slice(i - 1, i + 3).map(val)) : rateOf(P.slice(i - 1, i + 3))).toFixed(1)}`)).filter(Boolean);
  const bold = avg.length >= 2 ? `<polyline points="${avg.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  // the summary: before Freelap vs inside it, else the first 4 steps vs the last 4
  const [a0, a1] = pre.length >= 2 && timed.length >= 2 ? [pre, timed] : [P.slice(0, 4), P.slice(-4)];
  const where = pre.length >= 2 && timed.length >= 2 ? ['pred Freelapom', 'v úseku Freelapu'] : ['prvé 4 kroky', 'posledné 4'];
  const fmt = list => (bySpeed ? n1(mean(list.map(val))) : n2(rateOf(list)));
  const line = sum ?? `${bySpeed ? 'Rýchlosť' : 'Frekvencia'} ${where[0]} <b>${fmt(a0)}</b>, ${where[1]} <b>${fmt(a1)}</b> ${unit} · na zemi <b>${Math.round(cMean(a0) * 1000)}</b> → <b>${Math.round(cMean(a1) * 1000)}</b> ms`;
  return `<div class="sp-curve"><p class="sp-lb">${bySpeed ? 'Rýchlosť, m/s' : 'Frekvencia, kr/s'} · bodka = krok, hrubá čiara = priemer 4 krokov</p>
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Každý krok">${grid.join('')}${gateSvg}${thin}${dots}${bold}</svg>
    <p class="sp-lb">${line}</p>
    ${how ? `<p class="note">${how}</p>` : ''}</div>`;
}

// A sprint's analysis (sprint.js): its steps as chart rows.
export function stepCurveHtml(a) {
  const S = (a.steps ?? []).map((s, i) => ({ ...s, no: i + 1 })).filter(s => Number.isFinite(s.step));
  const usual = S.map(s => s.step).sort((x, y) => x - y)[Math.floor(S.length / 2)];
  const rows = S.filter(s => s.step <= 1.5 * usual)   // a step spanning a lost one is not a step
    .map(s => ({ at: s.at ?? null, freq: 1 / s.step, contact: s.estContact ? null : s.contact, speed: s.length != null ? s.length / s.step : null, pre: !!s.pre, no: s.no }));
  const pre = rows.some(p => p.pre), bySpeed = rows.length > 0 && rows.every(p => p.speed != null && p.at != null);
  // an acceleration says what its cards say: the analysis' own start-to-end rate and contact
  const preRows = rows.filter(p => p.pre), preC = preRows.map(p => p.contact).filter(Number.isFinite);
  const sum = !pre && !bySpeed && a.kind === 'accel' && a.freqFrom != null && a.contactFrom != null
    ? `Frekvencia prvé 4 kroky <b>${n2(a.freqFrom)}</b>, posledné 4 <b>${n2(a.freqTo)}</b> kr/s · na zemi <b>${Math.round(a.contactFrom * 1000)}</b> → <b>${Math.round(a.contactTo * 1000)}</b> ms`
    : pre && preRows.length >= 2 && a.freq != null && a.contact != null
    ? `Frekvencia pred Freelapom <b>${n2(rateOf(preRows))}</b>, v úseku Freelapu <b>${n2(a.freq)}</b> kr/s · na zemi <b>${Math.round(mean(preC) * 1000)}</b> → <b>${Math.round(a.contact * 1000)}</b> ms` : null;
  const how = pre ? 'Sivé sú kroky pred prvou bránou Freelapu, modré v úseku Freelapu. Kde hrubá čiara stúpa, zrýchľuješ frekvenciou; kde je rovná, držíš. Bodky skáču, lebo sa strieda ľavá a pravá.'
    : bySpeed ? 'Čas kroku je z videa, presný na snímku; dĺžka z Freelapu danej desiatky.'
    : 'Kde hrubá čiara stúpa, zrýchľuješ frekvenciou; kde je rovná, držíš. Bodky skáču, lebo sa strieda ľavá a pravá.';
  return stepChartHtml(rows, { how, sum });
}
