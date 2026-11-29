// Every step of a run on its own (Stanley 2026-11-29: first "akcel ... má to byť podľa krokov, každý
// krok alebo dvojička", then "možno nie dvojičky, ale reálne každý krok, všade"). One bar per step:
// - the step's time, from the video, good to a frame at each touchdown; its rate is 1 / that time;
// - the contact under it, from the video;
// - the speed where the step has a length (inside the Freelap metres: the 10 m's speed times the
//   step's time, sprint.js; on a run-up the split's speed, rozbeh-view.js): length over time.
// Steps before the first Freelap gate are grey (rate and contact only), the timed ones blue.
// No number on the bars (2026-11-29, "pozri na čísla pri grafe"): a label on every third bar sat over
// its neighbours and read as theirs, and left and right legs alternate, so one step's value says
// little. The line is the running mean of 4 steps (two of each leg); the numbers under the chart are
// means of steps, the same ones the screen shows elsewhere; every single value is in the table.
const n1 = x => Number(x).toFixed(1).replace('.', ',');
const n2 = x => Number(x).toFixed(2).replace('.', ',');
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
// a rate over several steps is steps over their time (as the analysis counts it), not the mean of the rates
const rateOf = list => list.length / list.reduce((s, p) => s + 1 / p.freq, 0);

// rows: [{ freq, contact, speed?, at?, pre?, no? }] in running order; no: the step's number in the table
// under the chart, so the axis counts the same steps. sum: the summary line, when the
// analysis has its own numbers for it (so the chart and the cards say the same).
export function stepChartHtml(rows, { how = '', sum = null } = {}) {
  const P = rows.filter(p => Number.isFinite(p.freq) && Number.isFinite(p.contact)).map((p, i) => ({ ...p, n: i + 1 }));
  if (P.length < 4) return '';
  const bySpeed = P.every(p => p.speed != null && p.at != null);
  const val = p => (bySpeed ? p.speed : p.freq), unit = bySpeed ? 'm/s' : 'kr/s';
  const W = 320, H = 150, L = 30, R = 8, T = 10, B = 20, H2 = 64;
  const Dm = bySpeed ? Math.ceil(Math.max(...P.map(p => p.at), 10) / 10) * 10 : P.length;
  const X = bySpeed ? x => L + (x / Dm) * (W - L - R) : k => L + ((k - 0.5) / Dm) * (W - L - R);
  const vMax = Math.max(...P.map(val)), vMin = Math.min(...P.map(val));
  const stepY = bySpeed ? 2 : vMax - vMin <= 2 ? 0.5 : 1;
  const top = Math.ceil((vMax + stepY * 0.3) / stepY) * stepY, lo = bySpeed ? 0 : Math.max(0, Math.floor((vMin - stepY * 0.3) / stepY) * stepY);
  const Y = v => T + (1 - (v - lo) / (top - lo)) * (H - T - B);
  const bw = Math.max(3, Math.min(16, ((W - L - R) / P.length) * 0.62));
  const grid = [];
  for (let v = lo; v <= top + 1e-9; v += stepY) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${L - 4}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${stepY < 1 ? n1(v) : v}</text>`);
  if (bySpeed) for (let x = 0; x <= Dm; x += 10) grid.push(`<text x="${X(x).toFixed(1)}" y="${H - 5}" text-anchor="${x === 0 ? 'start' : x === Dm ? 'end' : 'middle'}" font-size="10" fill="var(--muted)">${x} m</text>`);
  else {
    const no = p => p.no ?? p.n, last = no(P.at(-1));
    for (const p of P) if (p.n === 1 || (no(p) % 5 === 0 && last - no(p) >= 2 && no(p) - no(P[0]) >= 2) || p.n === P.length) grid.push(`<text x="${X(p.n).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="10" fill="var(--muted)">${no(p)}.</text>`);
  }
  const cx = p => (bySpeed ? X(p.at) : X(p.n));
  const bars = P.map(p => `<rect x="${(cx(p) - bw / 2).toFixed(1)}" y="${Y(val(p)).toFixed(1)}" width="${bw.toFixed(1)}" height="${(Y(lo) - Y(val(p))).toFixed(1)}" rx="1.5" fill="${p.pre ? '#c4c4c4' : '#a9bcff'}"/>`).join('');
  // running mean of 4 steps, from the 2nd step to the one before last
  const avg = P.map((_, i) => (i < 1 || i > P.length - 3 ? null : mean(P.slice(i - 1, i + 3).map(val))));
  const trend = P.map((p, i) => (avg[i] == null ? null : `${cx({ ...p, n: p.n + 0.5, at: p.at })},${Y(avg[i]).toFixed(1)}`)).filter(Boolean);
  const trendSvg = trend.length >= 2 ? `<polyline points="${trend.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  // the contact of each step under it, its own scale, the same running mean
  const cMax = Math.max(...P.map(p => p.contact)), cMin = Math.min(...P.map(p => p.contact));
  const Yc = c => 6 + (1 - (c - cMin) / Math.max(0.02, cMax - cMin)) * (H2 - 16);
  const cdots = P.map(p => `<circle cx="${cx(p).toFixed(1)}" cy="${Yc(p.contact).toFixed(1)}" r="2.2" fill="${p.pre ? '#a8a8a8' : '#7f8db8'}"/>`).join('');
  const cavg = P.map((p, i) => (i < 1 || i > P.length - 3 ? null : `${cx({ ...p, n: p.n + 0.5, at: p.at })},${Yc(mean(P.slice(i - 1, i + 3).map(q => q.contact))).toFixed(1)}`)).filter(Boolean);
  const cSvg = cavg.length >= 2 ? `<polyline points="${cavg.join(' ')}" fill="none" stroke="var(--text)" stroke-width="1.8" stroke-linejoin="round"/>` : '';
  // the summary: before Freelap vs inside it, else the first 4 steps vs the last 4 (means)
  const pre = P.filter(p => p.pre), timed = P.filter(p => !p.pre);
  const [a0, a1] = pre.length >= 2 && timed.length >= 2 ? [pre, timed] : [P.slice(0, 4), P.slice(-4)];
  const where = pre.length >= 2 && timed.length >= 2 ? ['pred Freelapom', 'v úseku Freelapu'] : ['prvé 4 kroky', 'posledné 4'];
  const fmt = list => (bySpeed ? n1(mean(list.map(val))) : n2(rateOf(list)));
  const line = sum ?? `${bySpeed ? 'Rýchlosť' : 'Frekvencia'} ${where[0]} <b>${fmt(a0)}</b>, ${where[1]} <b>${fmt(a1)}</b> ${unit} · na zemi <b>${Math.round(mean(a0.map(p => p.contact)) * 1000)}</b> → <b>${Math.round(mean(a1.map(p => p.contact)) * 1000)}</b> ms`;
  return `<div class="sp-curve"><p class="sp-lb">Každý krok · ${bySpeed ? 'rýchlosť, m/s' : 'frekvencia, kr/s'}${pre.length ? ' · sivé pred Freelapom' : ''}</p>
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Každý krok">${grid.join('')}${bars}${trendSvg}</svg>
    <p class="sp-lb">Na zemi, ms · každý krok (bodky) a priemer 4 krokov (čiara)</p>
    <svg viewBox="0 0 ${W} ${H2}" width="100%" role="img" aria-label="Kontakt každého kroku"><text x="${L - 4}" y="${(Yc(cMax) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${Math.round(cMax * 1000)}</text><text x="${L - 4}" y="${(Yc(cMin) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${Math.round(cMin * 1000)}</text>${cdots}${cSvg}</svg>
    <p class="sp-lb">${line}</p>
    ${how ? `<p class="note">${how}</p>` : ''}</div>`;
}

// A sprint's analysis (sprint.js): its steps as chart rows.
export function stepCurveHtml(a) {
  const S = (a.steps ?? []).map((s, i) => ({ ...s, no: i + 1 })).filter(s => Number.isFinite(s.step) && Number.isFinite(s.contact));
  const usual = S.map(s => s.step).sort((x, y) => x - y)[Math.floor(S.length / 2)];
  const rows = S.filter(s => s.step <= 1.5 * usual)   // a step spanning a lost one is not a step
    .map(s => ({ at: s.at ?? null, freq: 1 / s.step, contact: s.contact, speed: s.length != null ? s.length / s.step : null, pre: !!s.pre, no: s.no }));
  const pre = rows.some(p => p.pre), bySpeed = rows.length > 0 && rows.every(p => p.speed != null && p.at != null);
  // an acceleration says what its cards say: the analysis' own start-to-end rate and contact
  const preRows = rows.filter(p => p.pre), preC = preRows.map(p => p.contact);
  const sum = !pre && !bySpeed && a.kind === 'accel' && a.freqFrom != null && a.contactFrom != null
    ? `Frekvencia na začiatku <b>${n2(a.freqFrom)}</b>, na konci <b>${n2(a.freqTo)}</b> kr/s · na zemi <b>${Math.round(a.contactFrom * 1000)}</b> → <b>${Math.round(a.contactTo * 1000)}</b> ms`
    : pre && preRows.length >= 2 && a.freq != null && a.contact != null
    ? `Frekvencia pred Freelapom <b>${n2(rateOf(preRows))}</b>, v úseku Freelapu <b>${n2(a.freq)}</b> kr/s · na zemi <b>${Math.round(mean(preC) * 1000)}</b> → <b>${Math.round(a.contact * 1000)}</b> ms` : null;
  const how = pre ? 'Každý stĺpec je jeden krok (frekvencia z videa), čiara je priemer 4 krokov. Sivé sú kroky od štartu po prvú bránu Freelapu, modré v úseku Freelapu. Kde čiara stúpa, zrýchľuješ frekvenciou; kde je rovná, držíš. Ľavá a pravá sa striedajú, preto stĺpce skáču. Presné čísla každého kroku sú v tabuľke Každý krok.'
    : bySpeed ? 'Každý stĺpec je jeden krok, čiara je priemer 4 krokov. Čas kroku je z videa, presný na snímku; dĺžka z Freelapu danej desiatky. Presné čísla sú v tabuľke Každý krok.'
    : 'Každý stĺpec je jeden krok (frekvencia z videa), čiara je priemer 4 krokov. Ľavá a pravá sa striedajú, preto stĺpce skáču. Presné čísla každého kroku sú v tabuľke Každý krok.';
  return stepChartHtml(rows, { how, sum });
}
