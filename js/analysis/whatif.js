// "O koľko ďalej": what a change is worth in THIS jump, in centimetres.
// Rules Stanley set on 2026-11-14:
// - no "realistic per season" limits: the target is the norm on the card (he may not have gone
//   flat out, or it is technique that one cue fixes);
// - "ako na to" is the cue only, never an exercise;
// - one thing at a time: ranked by what each change is worth in this jump, the first one is the pick;
// - one change moves the others: every item lists what else moves and what that is worth in cm
//   ("z toho"), and the total for the change is their sum; different changes are never summed;
// - numbers, not guesses ("žiadne asi vyššie"): an effect is listed only when it can be put in cm;
// - a range only when it is narrow (he: "5-25 je priveľa").
// And on 2026-12-03, after the card read "rýchlosť v norme, strmší odraz +1 cm" on IMG_4677 ("to nás
// podceňuješ", "akoby že mám nejaký limit"):
// - three levers side by side, each with its own centimetres and never a total: speed into the
//   board, the take-off upward, the landing (`levers`, always in that order);
// - the speed target is HIS top speed (the caller's `topTen`, his top-speed ten in seconds) times the
//   share a run-up of that many steps reaches (runup.js, Béres 2014), not the finalists' norm and
//   not his acceleration splits; never a "from a full run-up" figure;
// - no ceiling: a value inside a finalists' band is not "nothing left". Each lever aims at the next
//   mark of the finalists' band above his value (weak edge, middle, strong edge; COEF.marks), and a
//   mark nearer than the reading error counts as reached (COEF.reach). Only past the strong edge
//   does a lever have nothing to add;
// - a step count the video could not confirm (start out of view) is used as counted, as the working
//   assumption, and the card says so (runup.js workingSteps).
// Coefficients and their sources: vault "Jump Video Analyzer - speed and distance research",
// What-if levers + verification 2026-11-14. They live in COEF so a correction is one line.
import { coaching, FAULT_INFO } from './coach.js';
import { NORMS } from './metrics.js';
import { speedFraction, lossShare, workingSteps, assumeRunup } from './runup.js';

const G = 9.81;
const rad = d => (d * Math.PI) / 180;

// Verified against the primary sources on 2026-11-14 (vault research note, "Verification"):
export const COEF = {
  // share of an approach-speed gain still there at toe-off: Béres 2014 Table 1, eight men of
  // Stanley's build on short run-ups, vx TD 7.09-8.21 → TO 6.41-7.07 m/s, least squares 0.585;
  // Bridgett & Linthorne 2006 (elite, 10.4 m/s) imply 0.70. Not the 6-8 cm per 0.1 m/s slope:
  // that has a 0.84 s flight built in; his own flight time is used instead.
  // Band: Béres (his build and level, 0.585) ± 0.05; the elite 0.70 is outside his group.
  transfer: [0.55, 0.65],
  // take-off speed against take-off angle, Linthorne, Guzman & Bridgett 2005 eq. 4, Table III,
  // athlete 1 (1.88 m, 92 jumps, best-determined fit): v = (vmax - vmin) / (1 + (θ/θinf)^a) + vmin
  lin: { vmax: 9.9, vmin: 3.9, a: 6.8, inf: 30.2 },
  // a steeper take-off also shortens the take-off and landing distances: Table V C2 0.0053 and
  // D2 0.0020 per degree, times body height
  linDist: 0.0053 + 0.0020,
  // the spread of athlete 1's fitted parameters: interquartile 21-27 cm on 24 for IMG_4677
  linBand: [0.875, 1.125],
  // board contact, cm per ms at the same approach speed: Czech men n=45, 2.4 ± 3.0 cm per 10 ms (not
  // significant). The women's Nemtsev 2016 figure (16.3 per 10 ms, n=21, overfit) gave Miška +40 cm
  // for 24 ms on IMG_4594, which no evidence supports; both use the men's figure until women's data exist.
  contactCmPerMs: { m: [0.24, 0.24], f: [0.24, 0.24] },
  // board contact shortens by 0.6 % per +0.1 m/s of approach speed (contact ∝ v^-0.6)
  contactPerSpeed: 0.06,
  // take-off angle falls 1.5° per +1 m/s approach (Béres 2014), velocity lost rises 4.6 points per m/s
  anglePerSpeed: -1.5, lossPerSpeed: 4.6,
  // penultimate contact: cm per ms at the same speed (Czech n=45)
  penContactCmPerMs: [0.4, 0.55],
  // take-off CoM height norm as a share of body height (toHeight): Linthorne 2005 Table II,
  // 63.8 / 69.4 / 62.9 % for three men at 21-23.5°
  toHeightLo: 0.62,
  // a higher CoM from extending at the same lean also starts 1.0-1.9 cm further forward
  comForward: [0, 0.019],
  // The marks of a finalists' band a lever aims at, as shares of the band from its weak edge: the
  // weak edge, the middle, the strong edge. The bands are the finalists' min-max (metrics.js), so
  // the middle is derived from the two published edges, not a figure of its own.
  marks: [[0, 'edge'], [0.5, 'mid'], [1, 'top']],
  // A mark nearer than the reading error counts as reached, so a lever never aims at a gap the video
  // cannot see. Vertical speed 0.1 m/s (jump.js withGround: the flight time is good to a frame or
  // two and 0.1 m of landing height is about 1 degree, 0.14 m/s); landing reach 0.05 m and approach
  // speed 0.1 m/s (coach.js: the margins under which those two are no fault).
  reach: { vy: 0.1, landing: 0.05, speed: 0.1 },
  // a flying ten in seconds a person can run (a guard on the caller's value, not a norm)
  topTen: [0.8, 1.6],
  // TAKE-OFF UPWARD. The target is a finalist's vertical speed, at the price finalists pay for it in
  // horizontal speed, because nobody gets the first without the second. Berlin 2009 finals, per
  // athlete (Mendoza, Nixdorf, Isele & Günther, DLV final report, tables p. 3 and 12: horizontal
  // speed lost at take-off against vertical speed): men n = 8, r = +0.93, least squares 0.78 m/s
  // lost per +1 m/s upward, standard error 0.13 (Garenamotse 1.25 m/s for 3.17, Rutherford 1.28 for
  // 3.14 ... Lapierre 2.30 for 4.23). Women n = 8: 0.44 ± 0.26, r = +0.56, too loose alone, so women
  // get all 16 finalists: 0.64 ± 0.11, r = +0.84 (dearer than their own figure, so not flattering).
  // Band: the slope ± its standard error. Times the share of that loss a shorter run-up has at the
  // same vertical speed (runup.js lossShare, Béres 2014: 3.4-3.6 m/s upward from every run-up
  // length, the loss growing with it).
  // Why the price is a rate and not "his loss moved to the finalists' smallest loss" (the first
  // hand calculation, +25 cm on IMG_4677): that needs his loss as an absolute number, and it is the
  // weakest reading we have. IMG_4677 loses 10.3 % against the runway's last step (8.81 m/s), 12.3 %
  // against its own 1-11 m (9.01) and 14.2 % against the body-scale last step (9.21); every point is
  // 7 cm. On Miška's IMG_5163 and 5165 the loss reads -0.5 and +0.9 %, and that rule priced a higher
  // take-off below zero. The rate needs only this jump's take-off speeds and flight time.
  // Not Linthorne's speed-angle curve either (lin above): it is one athlete's SAME take-off at other
  // angles, 1.6 m/s lost per m/s upward at 20 degrees, and answers a different question (see the
  // take-off lever in whatIf).
  vxPerVy: { m: [0.66, 0.91], f: [0.53, 0.75] },
  // The flight: a projectile from his own take-off to his own landing height (the drop the flight
  // time and vertical speed of this jump give), so a higher vertical speed is flown out to the same
  // landing. No air drag term: the horizontal speed is the runway's mean over the flight, drag
  // included, and the drag difference between a 0.73 and a 0.78 s flight is under 1 cm.
  // A steeper take-off also shortens the take-off and landing distances (linDist above, counted) and
  // leaves the board a little higher (Linthorne 2005: about 0.5 % of body height per degree, +3 cm
  // of distance on IMG_4677; NOT counted: the vault has it only as a derived figure).
};

const linV = th => { const { vmax, vmin, a, inf } = COEF.lin; return (vmax - vmin) / (1 + (th / inf) ** a) + vmin; };
// The take-off moved along Linthorne's speed-angle curve to a target angle (for the ideal path).
export function idealTakeoff(vx, vy, target) {
  const th0 = (Math.atan2(vy, vx) * 180) / Math.PI, v1 = (Math.hypot(vx, vy) * linV(target)) / linV(th0);
  return { vx: v1 * Math.cos(rad(target)), vy: v1 * Math.sin(rad(target)), angle: target };
}
// The take-off angle that gives the most distance for THIS athlete (Stanley, 2026-11-14: "úplný
// ideál, čo dá najviac cm"): his take-off speed moved along Linthorne's speed-angle curve, the
// flight from his own take-off and landing heights, minus the shorter take-off and landing distances
// of a steeper take-off. Searched over 10-30° in 0.1° steps. drop: take-off minus landing CoM height.
export function bestAngle(vx, vy, drop, heightM = 1.80) {
  if (![vx, vy, drop].every(Number.isFinite)) return null;
  const th0 = (Math.atan2(vy, vx) * 180) / Math.PI;
  const dist = th => { const t = idealTakeoff(vx, vy, th); return t.vx * flightTime(t.vy, drop) - heightM * COEF.linDist * (th - th0); };
  const d0 = dist(th0);
  let best = { angle: th0, gain: 0 };
  for (let th = 10; th <= 30 + 1e-9; th += 0.1) { const g = dist(th) - d0; if (g > best.gain) best = { angle: Math.round(th * 10) / 10, gain: g }; }
  return { ...idealTakeoff(vx, vy, best.angle), gain: best.gain, from: th0 };
}
const flightTime = (vy, drop) => (vy + Math.sqrt(Math.max(0, vy * vy + 2 * G * drop))) / G;
const band = (f, [a, b]) => { const x = f(a), y = f(b); return [Math.min(x, y), Math.max(x, y)]; };
const add = (...bs) => bs.reduce((s, b) => [s[0] + b[0], s[1] + b[1]], [0, 0]);
const mid = b => (b ? (b[0] + b[1]) / 2 : -Infinity);
const fx = (n, d) => Number(n).toFixed(d).replace('.', ',').replace('-', '−');
const sgn = (n, d) => `${n > 0 ? '+' : ''}${fx(n, d)}`;

// The next mark of a finalists' band above a value (COEF.marks, COEF.reach); null past the strong edge.
function nextMark(v, [lo, hi], reach) {
  for (const [p, id] of COEF.marks) { const x = lo + p * (hi - lo); if (x - v > reach) return { id, value: x }; }
  return null;
}
const MARK = { edge: 'dolný okraj finalistov', mid: 'stred finalistov', top: 'horný okraj finalistov' };
// Each lever's fault in coach.js (its title, take and picture) and its cue when this jump has no
// fault of that kind to take the cue from: the same three, on the approved list (coach.js FAULTS).
const LEVER = {
  speed: { fault: 'speedLow', cue: 'zrýchľuj každým krokom do dosky' },
  takeoff: { fault: 'flat', title: 'Odraz nahor', cue: 'odraz ako na schod' },
  landing: { fault: 'landing', cue: 'päty za čiaru' },
};

// whatIf(jump, sex, { height, topTen }) -> { items, levers, pick, together, steps, note } | null
//   height: the athlete's height in cm. topTen: his top-speed ten in seconds (an estimate the caller
//   owns, e.g. 0.95); without it the speed target is the finalists' band for that run-up.
// items: one per change, ranked by cm: { id, title, take, img, metricKey, label, now, target, unit,
//   cue, effects, total, basis, note?, freelap?, numText? }, effects: [{ label, value,
//   cm: [lo, hi] | null, kind: 'up' | 'down' | 'same' }]. total in metres, null when nothing could
//   be put in cm.
// levers: always three, in this order: speed, takeoff, landing:
//   { id, title, label, now, target, unit, time?: { now, target, typed }, total: [lo, hi] | null,
//     mark?: 'own' | 'edge' | 'mid' | 'top', markText?, with?: [{ label, now, target, unit }],
//     note?, item: the id of its entry in items | null, pick: boolean }
//   now / target null when not measured / nothing to aim at; total in metres.
// together: always null since 2026-12-03 (no single "what is possible" figure); the field stays for
//   the card in view.js. steps: { steps, assumed } the run-up the targets were worked at.
export function whatIf(jump, sex = 'male', { height = null, topTen = null } = {}) {
  if (!jump || jump.error) return null;
  const g2 = sex === 'female' ? 'f' : 'm';
  // the run-up the targets are worked at: judged, or as counted when the start was not seen
  const ws = workingSteps(jump.runupJudged ?? null, jump.stepCount);
  const metrics = ws.assumed ? assumeRunup(jump.metrics ?? [], ws.steps) : jump.metrics ?? [];
  const by = Object.fromEntries(metrics.map(m => [m.key, m]));
  const seen = k => (by[k] && by[k].status !== 'hidden' && Number.isFinite(by[k].value) ? by[k] : null);
  const fl = jump.flight ?? {}, gr = fl.ground ?? {};
  const vx = fl.vxTO, vy = fl.vyTO, T = gr.flightTime;
  const drop = Number.isFinite(T) && Number.isFinite(vy) ? ((G * T - vy) ** 2 - vy * vy) / (2 * G) : NaN;
  // A run-through has no landing and no distance: nothing there is put in centimetres (until
  // 2026-12-03 IMG_1084's 0.375 s hop to one foot was read as the flight and a steeper take-off
  // came out at +84 to 108 cm).
  const jumped = jump.kind !== 'runthrough' && jump.landingLost == null;
  const physics = jumped && Number.isFinite(vx) && Number.isFinite(vy) && Number.isFinite(T) && drop > -0.2;
  const h = Number.isFinite(height) ? height / 100 : sex === 'female' ? 1.68 : 1.80;
  const contactTO = by.contactTO?.value;
  const ranked = coaching(metrics, sex, { all: true }).ranked ?? [];
  const cueOf = id => ranked.find(r => r.id === id)?.cue ?? null;
  const blank = (id, m, o = {}) => {
    const info = FAULT_INFO[id] ?? {};
    return { id, title: o.title ?? info.title ?? m.label, take: info.take ?? null, img: info.img ?? null, metricKey: m.key, label: m.label, now: m.value, target: o.target ?? null, unit: m.unit, cue: o.cue ?? null, effects: [], total: null, basis: null };
  };
  const effOf = it => (label, value, cm, kind) => it.effects.push({ label, value, cm, kind: kind ?? (cm && mid(cm) < 0 ? 'down' : cm ? 'up' : 'same') });
  const close = it => {
    const counted = it.effects.filter(e => e.cm && e.kind !== 'same');
    it.total = it.fixedTotal ?? (counted.length ? add(...counted.map(e => e.cm)) : null);
    delete it.fixedTotal;
    return it;
  };
  const stepNote = ws.assumed ? `Počítam s ${ws.steps} krokmi, ktoré vidno na videu. Ak ich bolo viac, potvrď počet a cieľ sa posunie.` : null;
  const noJump = 'Prebeh bez doskoku: centimetre sa nepočítajú.';

  // ---- lever 1: speed into the board ----
  const speed = (() => {
    const L = { id: 'speed', title: FAULT_INFO.speedLow?.title ?? 'Rýchlejšie do dosky', label: 'Rozbeh 1–11 m', now: null, target: null, unit: 'm/s', total: null, item: null };
    // the 1-11 m speed when there is one, else the last stride (Berlin 2009: the two agree to 0.2 %)
    const m = seen('speedApproach') ?? seen('speedLast');
    if (!m || m.unit !== 'm/s' || !(m.value > 0)) return { lever: { ...L, note: 'Rýchlosť rozbehu sa z tohto videa nezmerala.' } };
    // Shown as the Freelap 1-11 m time (Stanley): the speed is 10 / that time. Only a typed time is
    // Freelap; the cones in the video read IMG_4677 at 1.07 s where the chip said 1.10.
    const typed = fl.ground ? fl.ground.approachFrom === 'freelap' : Number.isFinite(fl.approach);
    L.now = m.value; L.label = m.key === 'speedApproach' ? 'Rozbeh 1–11 m' : m.label; L.time = { now: 10 / m.value, target: null, typed };
    if (!ws.steps) return { lever: { ...L, note: 'Potvrď počet krokov rozbehu, cieľ rýchlosti sa počíta z neho.' } };
    const own = topTen > COEF.topTen[0] && topTen < COEF.topTen[1], share = speedFraction(ws.steps);
    let target, mark;
    if (own) { target = (10 / topTen) * share; mark = 'own'; }
    else {
      // no top speed from the caller: the finalists' band for this run-up (already moved to the steps)
      const nm = nextMark(m.value, m.norm, COEF.reach.speed);
      if (!nm) return { lever: { ...L, mark: 'top', note: `Rýchlosť na hornom okraji finalistov z ${ws.steps} krokov.` } };
      target = nm.value; mark = nm.id;
    }
    const markText = own ? `tvoja top rýchlosť z ${ws.steps} krokov` : `${MARK[mark]} z ${ws.steps} krokov`;
    Object.assign(L, { target, mark, markText }); L.time.target = 10 / target;
    const miss = target - m.value;
    if (!(miss > 0.005)) return { lever: { ...L, note: `Z ${ws.steps} krokov už bežíš na úrovni svojej top rýchlosti.` } };
    const it = blank('speedLow', m, { target, cue: cueOf('speedLow') ?? LEVER.speed.cue }), E = effOf(it);
    it.freelap = { now: 10 / m.value, target: 10 / target, typed };
    it.note = [own ? `Cieľ: tvoja top rýchlosť (desiatka ≈ ${fx(topTen, 2)} s) a ${fx(share * 100, 1)} % z nej, čo dá rozbeh z ${ws.steps} krokov.` : `Cieľ: ${markText}.`, stepNote, jumped ? null : noJump].filter(Boolean).join(' ');
    if (physics) {
      const dvx = band(t => t * miss, COEF.transfer);
      E('Vodorovná rýchlosť pri odraze', `${sgn(mid(dvx), 2)} m/s`, dvx.map(v => v * T));
      if (Number.isFinite(contactTO)) {
        const dms = contactTO * COEF.contactPerSpeed * miss;   // 0.6 % per 0.1 m/s
        E('Kontakt na doske', `−${fx(dms, 0)} ms`, COEF.contactCmPerMs[g2].map(c => (c * dms) / 100));
      }
      E('Uhol odrazu', `${sgn(COEF.anglePerSpeed * miss, 1)}°`, null, 'same');
      E('Strata rýchlosti na doske', `${sgn(COEF.lossPerSpeed * miss, 0)} %`, null, 'same');
      it.basis = 'fyzika';
    }
    close(it);
    return { item: it, lever: { ...L, total: it.total, item: it.id, ...(stepNote || !jumped ? { note: [stepNote, jumped ? null : noJump].filter(Boolean).join(' ') } : {}) } };
  })();

  // ---- lever 2: the take-off upward ----
  // Until 2026-12-03 this was "Strmší odraz": his take-off moved along Linthorne's speed-angle curve
  // to the angle that gives him the most (bestAngle). That curve is one athlete jumping at other
  // angles with the SAME take-off, so near his optimum it says "nothing to gain" (IMG_4677: 19.9 ->
  // 20.6 degrees, +10 cm up, -8 cm forward, +1 cm), and it read as his limit. It answers a different
  // question from the one the card asks. What the jump lacks is vertical speed (2.85 m/s, every
  // finalist 3.1+, and by the runway's reading a smaller loss on the board than any of them), so the
  // lever is now the finalists' vertical speed at the finalists' price (COEF, TAKE-OFF UPWARD). The curve's figure is
  // kept in the item's note, since both are true: a steeper angle alone adds nothing, a stronger
  // take-off upward does. bestAngle still draws the ideal path in the player and the recap.
  // A take-off above the angle band keeps the curve (the "steep" item below) and fills this lever.
  const takeoff = (() => {
    const L = { id: 'takeoff', title: LEVER.takeoff.title, label: NORMS.vyTO.label, now: null, target: null, unit: 'm/s', total: null, item: null };
    if (ranked.some(r => r.id === 'steep')) return { lever: L, steep: true };
    const m = seen('vyTO');
    if (!m) return { lever: { ...L, note: 'Zvislá rýchlosť sa z tohto videa nezmerala.' } };
    L.now = m.value;
    if (!jumped) return { lever: { ...L, note: 'Prebeh bez doskoku: odraz nahor sa tu nehodnotí.' } };
    const nm = nextMark(m.value, m.norm, COEF.reach.vy);
    if (!nm) return { lever: { ...L, mark: 'top', note: 'Zvislá rýchlosť na hornom okraji finalistov.' } };
    Object.assign(L, { target: nm.value, mark: nm.id, markText: MARK[nm.id] });
    if (!physics) return { lever: { ...L, note: 'Centimetre sa z tohto videa nedajú vyčísliť.' } };
    // the price in horizontal speed (COEF.vxPerVy), at this run-up's share
    const vy1 = nm.value, k = lossShare(ws.steps), T1 = flightTime(vy1, drop);
    const dvx = COEF.vxPerVy[g2].map(c => -c * k * (vy1 - vy)).sort((a, b) => a - b), vx1 = vx + mid(dvx);
    const th0 = (Math.atan2(vy, vx) * 180) / Math.PI, th1 = (Math.atan2(vy1, vx1) * 180) / Math.PI;
    const up = vx * (T1 - T), fwd = dvx.map(d => d * T1), dist = -h * COEF.linDist * (th1 - th0);
    const total = [up + fwd[0] + dist, up + fwd[1] + dist];
    if (!(mid(total) > 0.005)) return { lever: { ...L, note: 'Viac zvislej rýchlosti by v tomto skoku dĺžku nepridalo.' } };
    const it = blank('flat', m, { title: LEVER.takeoff.title, target: vy1, cue: cueOf('flat') ?? LEVER.takeoff.cue }), E = effOf(it);
    E('Zvislá rýchlosť z dosky', `${sgn(vy1 - vy, 2)} m/s · let ${sgn(T1 - T, 2)} s`, [up, up]);
    // the rate's band belongs to the net result; the row shows its middle
    E('Vodorovná rýchlosť pri odraze', `${sgn(mid(dvx), 2)} m/s`, [mid(fwd), mid(fwd)]);
    E('Kratšia vzdialenosť pri odraze a doskoku', `strmší odraz o ${fx(th1 - th0, 1)}°`, [dist, dist]);
    it.fixedTotal = total;
    it.basis = 'fyzika';
    // what the same take-off at a steeper angle alone would give (Linthorne's curve, see above)
    const alone = bestAngle(vx, vy, drop, h), aloneCm = alone ? Math.round(alone.gain * 100) : 0;
    it.note = `Cieľ: ${MARK[nm.id]}, ${fx(vy1, 2)} m/s. Vodorovná rýchlosť klesne o toľko, koľko za zvislú platia finalisti. `
      + (aloneCm >= 1 ? `Samotný strmší uhol z toho istého odrazu dá +${aloneCm} cm, zisk je vo zvislej rýchlosti.` : 'Samotný strmší uhol z toho istého odrazu nepridá nič, zisk je vo zvislej rýchlosti.');
    close(it);
    // his loss on the board, shown when measured: now and with the price paid
    const Lm = seen('speedLossTO'), L0 = Lm ? -Lm.value : NaN;
    const lb = Lm ? Lm.norm.map(Math.abs).sort((a, b) => a - b) : null;
    const lever = { ...L, total: it.total, item: it.id, with: [
      { label: NORMS.takeoffAngle.label, now: th0, target: th1, unit: '°' },
      { label: NORMS.peakHeight.label, now: ((vy * vy) / (2 * G)) * 100, target: ((vy1 * vy1) / (2 * G)) * 100, unit: 'cm' },
      ...(Lm && L0 < 100 ? [{ label: NORMS.speedLossTO.label, now: L0, target: 100 - ((100 - L0) * vx1) / vx, unit: '%' }] : []),
    ] };
    // No sentence about his speed loss on the board here: that reading moves 8 % points between two
    // server readings of one clip (audit 2026-12-03), so "strácaš 7 %, finalisti 11–21 %" is not a fact.
    return { item: it, lever };
  })();

  // ---- lever 3: the landing ----
  // Distance = take-off distance + vx x flight + landing reach, so a centimetre of reach is a
  // centimetre of distance with the flight as it was. Reaching further also meets the sand a little
  // later and lower, which adds; that is not counted.
  const landing = (() => {
    const L = { id: 'landing', title: FAULT_INFO.landing?.title ?? 'Dlhší doskok', label: NORMS.landingReach.label, now: null, target: null, unit: 'm', total: null, item: null };
    const m = seen('landingReach');
    if (!m) return { lever: { ...L, note: jumped ? 'Dosah pri dopade sa z tohto videa nezmeral.' : 'Prebeh bez doskoku.' } };
    L.now = m.value;
    const nm = nextMark(m.value, m.norm, COEF.reach.landing);
    if (!nm) return { lever: { ...L, mark: 'top', note: 'Dosah pri dopade na hornom okraji finalistov.' } };
    const miss = nm.value - m.value;
    const it = blank('landing', m, { target: nm.value, cue: cueOf('landing') ?? LEVER.landing.cue });
    effOf(it)('Dosah nôh pri doskoku', `+${fx(miss * 100, 0)} cm`, [miss, miss]);
    it.basis = 'fyzika'; it.note = `Cieľ: ${MARK[nm.id]}.`;
    close(it);
    return { item: it, lever: { ...L, target: nm.value, mark: nm.id, markText: MARK[nm.id], total: it.total, item: it.id } };
  })();

  // ---- the jump's other faults (coach.js), each moved to the edge of its norm ----
  const others = ranked.filter(r => !(r.id === 'speedLow' || (r.id === 'flat' && takeoff.item) || (r.id === 'landing' && landing.item))).map(({ id, m, cue }) => {
    const target = m.status === 'high' ? m.norm[1] : m.norm[0];
    const miss = Math.abs(m.value - target);
    const it = blank(id, m, { target, cue }), E = effOf(it);
    if (id === 'keepSpeed' && physics && fl.approach > 0) {
      // speed held to the board within the norm: the last step at (1 + edge) × the 1-11 m speed
      const vTarget = fl.approach * (1 + target / 100), dv = vTarget - fl.speedLast;
      it.numText = `Rýchlosť do dosky: ${fx(fl.speedLast, 2)} → ${fx(vTarget, 2)} m/s (1–11 m bežíš ${fx(fl.approach, 2)} m/s)`;
      if (dv > 0) E('Rýchlosť pri odraze', `${sgn(mid(COEF.transfer) * dv, 2)} m/s`, COEF.transfer.map(t => t * dv * T));
      it.basis = 'fyzika';
    } else if (id === 'steep' && physics) {
      // Too steep: his take-off speed moved along the measured speed-angle curve to his own best
      // angle (the most distance), when it lies on the flatter side; else to the norm edge.
      const best = bestAngle(vx, vy, drop, h);
      let tgt = target;
      if (best && best.angle < m.value - 0.5) { tgt = best.angle; it.target = tgt; it.label = 'Uhol odrazu (najlepší pre teba)'; }
      const th0 = (Math.atan2(vy, vx) * 180) / Math.PI, t1 = idealTakeoff(vx, vy, tgt);
      const T1 = flightTime(t1.vy, drop), [b0, b1] = COEF.linBand, one = d => [d, d];
      const parts = [vx * (T1 - T), (t1.vx - vx) * T1, -h * COEF.linDist * (tgt - th0)];
      E(t1.vy >= vy ? 'Zvislá rýchlosť' : 'Zvislá rýchlosť (menej)', `${sgn(t1.vy - vy, 2)} m/s · let ${sgn(T1 - T, 2)} s`, one(parts[0]));
      E('Vodorovná rýchlosť pri odraze', `${sgn(t1.vx - vx, 2)} m/s`, one(parts[1]));
      E(tgt > th0 ? 'Kratšia vzdialenosť pri odraze a doskoku' : 'Dlhšia vzdialenosť pri odraze a doskoku', `${tgt > th0 ? 'strmší' : 'plochší'} odraz o ${fx(Math.abs(tgt - th0), 1)}°`, one(parts[2]));
      // the band belongs to the net result (the fit's spread moves all three parts together)
      const net = parts.reduce((x, y) => x + y, 0);
      it.fixedTotal = [net * b0, net * b1].sort((p, q) => p - q);
      it.basis = 'fyzika';
    } else if (id === 'hipDropHigh' && physics) {
      // The deep sit keeps the whole board phase low: the take-off CoM rises by the extra drop,
      // up to the take-off height norm, and a flight from a higher CoM is longer.
      const tH = by.toHeight;
      const room = Number.isFinite(height) && tH && Number.isFinite(tH.value) ? Math.max(0, COEF.toHeightLo - tH.value / 100) * (height / 100) : Infinity;
      const dh = Math.min(miss / 100, room);
      if (dh > 0.002) {
        const T1 = flightTime(vy, drop + dh), now = tH?.value;
        E('Ťažisko pri odraze', `vyššie o ${fx(dh * 100, 1)} cm${Number.isFinite(now) ? ` (teraz ${fx(now, 0)} % výšky, norma ${fx(COEF.toHeightLo * 100, 0)} %)` : ''}`,
          COEF.comForward.map(f => vx * (T1 - T) + f));
        it.note = 'Časť tejto výšky príde aj s odrazom viac nahor, preto sa tieto dve zmeny nesčítavajú.';
      }
      // Speed lost through the penultimate in THIS jump (third-last step → last step), regained.
      const st = Object.fromEntries((gr.steps ?? []).map(s => [s.id, s]));
      const v3 = st.third?.speed, v2 = st.pen?.speed;
      if (Number.isFinite(v3) && Number.isFinite(v2)) {
        const lost = v3 - v2;
        if (lost > 0.02) E('Rýchlosť do dosky', `+${fx(lost, 2)} m/s (teraz ${fx(v3, 2)} → ${fx(v2, 2)})`, band(t => t * lost * T, COEF.transfer));
        else E('Rýchlosť do dosky', `bez straty v tomto skoku: ${fx(v3, 2)} → ${fx(v2, 2)} m/s`, [0, 0], 'same');
      }
      it.basis = 'fyzika';
    } else if (id === 'sitting' && m.key === 'contactPen' && jumped) {
      // Czech men: −4.7 ± 4.7 cm per 10 ms at the same speed, not significant.
      E('Kratší predposledný kontakt', `−${fx(miss, 0)} ms`, COEF.penContactCmPerMs.map(c => (c * miss) / 100));
      it.basis = 'štúdie';
    } else if (id === 'longContact' && m.key === 'contactTO' && jumped) {
      E('Menej brzdenia na doske', `−${fx(miss, 0)} ms`, COEF.contactCmPerMs[g2].map(c => (c * miss) / 100));
      it.basis = 'štúdie';
    } else if (id === 'earlyExtension' && Number.isFinite(m.value) && jumped) {
      // ~5 cm per 0.1 s too early (forward rotation of a pike vs a layout, derived 2026-11-14), ±20 %
      const early = Math.abs(Math.min(0, m.value)) / 1000;
      E('Päty doletia ďalej', `nohy dopredu o ${fx(early * 1000, 0)} ms neskôr`, [0.4 * early, 0.6 * early]);
      it.basis = 'odhad';
    }
    if (!jumped) it.note = noJump;
    return close(it);
  });
  // too steep: the take-off lever is that item
  if (takeoff.steep) {
    const it = others.find(x => x.id === 'steep');
    takeoff.lever = { ...takeoff.lever, title: it?.title ?? takeoff.lever.title, label: it?.label ?? NORMS.takeoffAngle.label, now: it?.now ?? null, target: it?.target ?? null, unit: '°', total: it?.total ?? null, item: it ? it.id : null };
  }

  // Ranked by what each change is worth in this jump; those without a number go last, levers first,
  // then in the coaching order (stable sort). The first one is the one thing to work on now.
  const items = [speed.item, takeoff.item, landing.item, ...others].filter(Boolean);
  items.sort((a, b) => mid(b.total) - mid(a.total));
  const pick = items[0]?.id ?? null;
  const levers = [speed.lever, takeoff.lever, landing.lever].map(l => ({ ...l, pick: l.item != null && l.item === pick }));
  // No "všetky naraz asi X" since 2026-12-03 (it was the largest plus a third of the next, an
  // estimate): each lever stands with its own centimetres.
  return { items, levers, pick, together: null, steps: ws, note: stepNote };
}
