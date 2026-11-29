// An acceleration step by step, in pairs of steps (Stanley, 2026-11-29: "akcel ukazuje zrýchlenie podľa
// Freelap času, je to absolútne zbytočné, má to byť podľa krokov, každý krok alebo dvojička"). It
// replaces the curve fitted to the Freelap splits, which is smooth by construction.
// A pair is a left and a right step back to back, so the two legs' difference cancels out. Per pair:
// - the time of the two steps, from the video, good to a frame at each touchdown;
// - the contact (mean of the two), from the video;
// - the speed: the two steps' lengths over their time. The video doesn't give a step's length (filmed
//   from behind or head-on), so the length is the one sprint.js gives each step: its 10 m's Freelap
//   speed times its mean step time, running linearly between the 10 m centres. Inside a 10 m the speed
//   therefore moves with the measured step times; the level comes from Freelap.
// Without the lengths (the start not seen, the finish not heard) the pairs show step rate instead.
const n1 = x => Number(x).toFixed(1).replace('.', ',');
const n2 = x => Number(x).toFixed(2).replace('.', ',');

export function stepPairs(a) {
  const S = (a.steps ?? []).filter(s => Number.isFinite(s.step) && Number.isFinite(s.contact));
  const usual = S.map(s => s.step).sort((x, y) => x - y)[Math.floor(S.length / 2)];
  const out = [];
  for (let i = 0; i + 1 < S.length; i += 2) {
    const p = S[i], q = S[i + 1];
    // a left and a right, neither spanning a lost step; else start the pairing again one step on
    if (p.foot === q.foot || p.step > 1.5 * usual || q.step > 1.5 * usual || Math.abs(q.td - (p.td + p.step)) > 0.02) { i--; continue; }
    const t = p.step + q.step, hasLen = p.length != null && q.length != null;
    out.push({ n: out.length + 1, at: p.at != null && q.at != null ? (p.at + q.at) / 2 : null, leg: p.leg ?? null, pre: !!(p.pre || q.pre),
      time: t, freq: 2 / t, contact: (p.contact + q.contact) / 2, speed: hasLen ? (p.length + q.length) / t : null });
  }
  return out;
}

export function stepCurveHtml(a) {
  const P = stepPairs(a);
  if (P.length < 3) return '';
  const bySpeed = P.every(p => p.speed != null && p.at != null);
  const val = p => (bySpeed ? p.speed : p.freq), unit = bySpeed ? 'm/s' : 'kroku/s';
  const W = 320, H = 150, L = 30, R = 8, T = 16, B = 22, H2 = 70;
  const D = bySpeed ? Math.max(a.distance ?? 0, Math.ceil(P.at(-1).at / 10) * 10) : P.length;
  const X = bySpeed ? x => L + (x / D) * (W - L - R) : k => L + ((k - 0.5) / D) * (W - L - R);
  const top = Math.ceil(Math.max(...P.map(val)) + 0.5), lo = bySpeed ? 0 : Math.max(0, Math.floor(Math.min(...P.map(val)) - 0.5));
  const Y = v => T + (1 - (v - lo) / (top - lo)) * (H - T - B);
  const bw = Math.max(4, Math.min(22, ((W - L - R) / (bySpeed ? D / 2.2 : D)) * 0.62));
  const grid = [];
  for (let v = lo; v <= top; v += bySpeed ? 2 : 1) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${v}</text>`);
  if (bySpeed) for (let x = 0; x <= D; x += 10) grid.push(`<line x1="${X(x)}" x2="${X(x)}" y1="${T}" y2="${H - B}" stroke="var(--line)" stroke-dasharray="2 3"/><text x="${X(x)}" y="${H - 6}" text-anchor="${x === 0 ? 'start' : x === D ? 'end' : 'middle'}" font-size="10" fill="var(--muted)">${x} m</text>`);
  const cx = p => (bySpeed ? X(p.at) : X(p.n));
  const bars = P.map((p, i) => `<rect x="${(cx(p) - bw / 2).toFixed(1)}" y="${Y(val(p)).toFixed(1)}" width="${bw.toFixed(1)}" height="${(Y(lo) - Y(val(p))).toFixed(1)}" rx="2" fill="${p.pre ? '#bdbdbd' : 'var(--accent)'}" opacity="${p.pre ? 1 : 0.45 + 0.55 * (i / Math.max(1, P.length - 1))}"/>
    ${i % 2 === 0 || i === P.length - 1 ? `<text x="${cx(p).toFixed(1)}" y="${(Y(val(p)) - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--text)">${bySpeed ? n1(val(p)) : n2(val(p))}</text>` : ''}`).join('');
  // the contact of each pair under it, on its own scale (measured, ms)
  const cMax = Math.max(...P.map(p => p.contact)), cMin = Math.min(...P.map(p => p.contact));
  const Yc = c => 8 + (1 - (c - Math.min(cMin, 0.08)) / Math.max(0.02, cMax - Math.min(cMin, 0.08))) * (H2 - 24);
  const cline = P.map((p, i) => `${i ? 'L' : 'M'}${cx(p).toFixed(1)},${Yc(p.contact).toFixed(1)}`).join(' ');
  const cdots = P.map((p, i) => `<circle cx="${cx(p).toFixed(1)}" cy="${Yc(p.contact).toFixed(1)}" r="2.6" fill="var(--text)"/>${i === 0 || i === P.length - 1 ? `<text x="${cx(p).toFixed(1)}" y="${(Yc(p.contact) + 13).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="var(--muted)">${Math.round(p.contact * 1000)}</text>` : ''}`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Zrýchlenie po dvojiciach krokov">${grid.join('')}${bars}</svg>
    <p class="sp-lb">Na zemi · ms, každá dvojica</p>
    <svg viewBox="0 0 ${W} ${H2}" width="100%" role="img" aria-label="Kontakt po dvojiciach krokov"><path d="${cline}" fill="none" stroke="var(--muted)" stroke-width="1.5"/>${cdots}</svg>`;
  const f = P[0], z = P.at(-1);
  const sum = bySpeed ? `Z ${n1(f.speed)} na ${n1(z.speed)} m/s za ${P.length} dvojíc krokov` : `Frekvencia z ${n2(f.freq)} na ${n2(z.freq)} kroku/s za ${P.length} dvojíc krokov`;
  const how = P.some(p => p.pre)
    ? 'Každý stĺpec je dvojica krokov (ľavý + pravý), frekvencia z videa. Sivé sú kroky od štartu po prvú bránu Freelapu, modré v úseku Freelapu. Kde stĺpce rastú, zrýchľuješ frekvenciou; kde stoja, držíš.'
    : bySpeed
    ? 'Každý stĺpec je dvojica krokov (ľavý + pravý). Čas dvojice je z videa, presný na snímku. Dĺžky krokov video spredu nedá, berú sa z Freelapu daných 10 m, takže v rámci desiatky sa rýchlosť mení podľa nameraných časov krokov.'
    : 'Každý stĺpec je dvojica krokov (ľavý + pravý), frekvencia z videa. Rýchlosť po krokoch sa nedá, lebo video nevidelo štart a nemá ani časy z Freelapu.';
  return `<div class="sp-curve"><p class="sp-lb">Zrýchlenie po dvojiciach krokov · ${unit}</p>${svg}
    <p class="sp-lb"><b>${sum}</b> · na zemi ${Math.round(f.contact * 1000)} → ${Math.round(z.contact * 1000)} ms</p>
    <p class="note">${how}</p></div>`;
}
