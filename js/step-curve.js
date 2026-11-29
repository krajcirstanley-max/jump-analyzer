// Every step of a run on its own (Stanley 2026-11-29: first "akcel ... má to byť podľa krokov, každý
// krok alebo dvojička", then "možno nie dvojičky, ale reálne každý krok, všade"). One bar per step:
// - the step's time, from the video, good to a frame at each touchdown; its rate is 1 / that time;
// - the contact under it, from the video;
// - the speed where the step has a length (inside the Freelap metres: the 10 m's speed times the
//   step's time, sprint.js; on a run-up the split's speed, rozbeh-view.js): length over time.
// Steps before the first Freelap gate are grey (rate and contact only), the timed ones blue.
const n1 = x => Number(x).toFixed(1).replace('.', ',');
const n2 = x => Number(x).toFixed(2).replace('.', ',');

// rows: [{ freq, contact, speed?, at?, pre? }] in running order
export function stepChartHtml(rows, { how = '' } = {}) {
  const P = rows.filter(p => Number.isFinite(p.freq) && Number.isFinite(p.contact)).map((p, i) => ({ ...p, n: i + 1 }));
  if (P.length < 3) return '';
  const bySpeed = P.every(p => p.speed != null && p.at != null);
  const val = p => (bySpeed ? p.speed : p.freq), unit = bySpeed ? 'm/s' : 'kroky/s';
  const W = 320, H = 150, L = 30, R = 8, T = 16, B = 22, H2 = 70;
  const Dm = bySpeed ? Math.ceil(Math.max(...P.map(p => p.at), 10) / 10) * 10 : P.length;
  const X = bySpeed ? x => L + (x / Dm) * (W - L - R) : k => L + ((k - 0.5) / Dm) * (W - L - R);
  const top = Math.ceil(Math.max(...P.map(val)) + 0.5), lo = bySpeed ? 0 : Math.max(0, Math.floor(Math.min(...P.map(val)) - 0.5));
  const Y = v => T + (1 - (v - lo) / (top - lo)) * (H - T - B);
  const bw = Math.max(3, Math.min(18, ((W - L - R) / P.length) * 0.66));
  const grid = [];
  for (let v = lo; v <= top; v += bySpeed ? 2 : 1) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${v}</text>`);
  if (bySpeed) { for (let x = 0; x <= Dm; x += 10) grid.push(`<line x1="${X(x)}" x2="${X(x)}" y1="${T}" y2="${H - B}" stroke="var(--line)" stroke-dasharray="2 3"/><text x="${X(x)}" y="${H - 6}" text-anchor="${x === 0 ? 'start' : x === Dm ? 'end' : 'middle'}" font-size="10" fill="var(--muted)">${x} m</text>`); }
  else for (const p of P) if (p.n === 1 || (p.n % 5 === 0 && P.length - p.n >= 2) || p.n === P.length) grid.push(`<text x="${X(p.n)}" y="${H - 6}" text-anchor="middle" font-size="9.5" fill="var(--muted)">${p.n}</text>`);
  const cx = p => (bySpeed ? X(p.at) : X(p.n));
  const every = Math.max(1, Math.ceil(P.length / 8));
  const timed = P.filter(p => !p.pre);
  const bars = P.map((p, i) => `<rect x="${(cx(p) - bw / 2).toFixed(1)}" y="${Y(val(p)).toFixed(1)}" width="${bw.toFixed(1)}" height="${(Y(lo) - Y(val(p))).toFixed(1)}" rx="1.5" fill="${p.pre ? '#bdbdbd' : 'var(--accent)'}" opacity="${p.pre ? 1 : 0.5 + 0.5 * (timed.indexOf(p) / Math.max(1, timed.length - 1))}"/>
    ${i % every === 0 || i === P.length - 1 ? `<text x="${cx(p).toFixed(1)}" y="${(Y(val(p)) - 4).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="var(--text)">${bySpeed ? n1(val(p)) : n2(val(p))}</text>` : ''}`).join('');
  // the contact of each step under it, on its own scale (measured, ms)
  const cMax = Math.max(...P.map(p => p.contact)), cMin = Math.min(...P.map(p => p.contact));
  const Yc = c => 8 + (1 - (c - Math.min(cMin, 0.08)) / Math.max(0.02, cMax - Math.min(cMin, 0.08))) * (H2 - 24);
  const cline = P.map((p, i) => `${i ? 'L' : 'M'}${cx(p).toFixed(1)},${Yc(p.contact).toFixed(1)}`).join(' ');
  const cdots = P.map((p, i) => `<circle cx="${cx(p).toFixed(1)}" cy="${Yc(p.contact).toFixed(1)}" r="2.2" fill="${p.pre ? '#9a9a9a' : 'var(--text)'}"/>${i === 0 || i === P.length - 1 ? `<text x="${cx(p).toFixed(1)}" y="${(Yc(p.contact) + 13).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="var(--muted)">${Math.round(p.contact * 1000)}</text>` : ''}`).join('');
  const f = P[0], z = P.at(-1);
  const sum = bySpeed ? `Z ${n1(f.speed)} na ${n1(z.speed)} m/s za ${P.length} krokov` : `Frekvencia z ${n2(f.freq)} na ${n2(z.freq)} kroku/s za ${P.length} krokov`;
  return `<div class="sp-curve"><p class="sp-lb">Každý krok · ${unit}</p>
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Každý krok">${grid.join('')}${bars}</svg>
    <p class="sp-lb">Na zemi · ms, každý krok</p>
    <svg viewBox="0 0 ${W} ${H2}" width="100%" role="img" aria-label="Kontakt každého kroku"><path d="${cline}" fill="none" stroke="var(--muted)" stroke-width="1.5"/>${cdots}</svg>
    <p class="sp-lb"><b>${sum}</b> · na zemi ${Math.round(f.contact * 1000)} → ${Math.round(z.contact * 1000)} ms</p>
    ${how ? `<p class="note">${how}</p>` : ''}</div>`;
}

// A sprint's analysis (sprint.js): its steps as chart rows.
export function stepCurveHtml(a) {
  const S = (a.steps ?? []).filter(s => Number.isFinite(s.step) && Number.isFinite(s.contact));
  const usual = S.map(s => s.step).sort((x, y) => x - y)[Math.floor(S.length / 2)];
  const rows = S.filter(s => s.step <= 1.5 * usual)   // a step spanning a lost one is not a step
    .map(s => ({ at: s.at ?? null, freq: 1 / s.step, contact: s.contact, speed: s.length != null ? s.length / s.step : null, pre: !!s.pre }));
  const pre = rows.some(p => p.pre), bySpeed = rows.length > 0 && rows.every(p => p.speed != null && p.at != null);
  const how = pre ? 'Každý stĺpec je jeden krok, frekvencia z videa. Sivé sú kroky od štartu po prvú bránu Freelapu, modré v úseku Freelapu. Kde stĺpce rastú, zrýchľuješ frekvenciou; kde stoja, držíš. Ľavá a pravá sa môžu striedať, to je rozdiel nôh.'
    : bySpeed ? 'Každý stĺpec je jeden krok. Čas kroku je z videa, presný na snímku. Dĺžku kroku video spredu nedá, berie sa z Freelapu danej desiatky, takže v rámci desiatky sa rýchlosť mení podľa nameraných časov krokov.'
    : 'Každý stĺpec je jeden krok, frekvencia z videa. Rýchlosť po krokoch sa nedá, lebo video nevidelo štart a nemá ani časy z Freelapu.';
  return stepChartHtml(rows, { how });
}
