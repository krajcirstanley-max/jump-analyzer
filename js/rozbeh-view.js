// Rozbeh: a full run-up with its take-off and never a landing (Stanley 2026-11-19: "nikdy inak
// nedopadneme, z celého je tam odraz ale nikdy nie s dopadom"), filmed from the side like an
// acceleration. Its own tab, storage and history, so Skok is never touched: it sends the clip as a
// jump job and reads the answer with the same analyzeJump, as a run-through. Freelap gives the
// splits (cones 1 · 6 · 11 · 21 m from the board), the video the steps and the take-off.
import { analysisSteps } from './progress-steps.js';
import { sameFilm } from './dedupe.js';
import { foldOpen } from './sprint-view.js';
import { analyzeJump } from './analysis/jump.js';
import { detectContacts, approachToeOffs } from './analysis/events.js';
import { NORMS } from './analysis/metrics.js';
import { APPROVED_CUES } from './analysis/coach.js';
import { pairRun } from './analysis/sprint.js';
import { coneTimes } from './analysis/conetimes.js';
import { rozbehTimeline, hudOverlay } from './hud.js';
import { burnAndSave } from './burn.js';
import { scrubAttr } from './scrub.js';
import { whenIdle } from './idle.js';
import { analyzeInCloud, resumeCloudJob, cloudReady, pendingCloudJob, askAboutJump, SERVER_REV } from './cloud.js';
// the same steps as every other analysis on its way (progress-steps.js)
const rbSteps = rec => analysisSteps({ hasClip: rec.hasClip, stage: rec.stage, error: rec.error, find: 'Hľadám kroky a odraz', result: 'Rytmus, posledné kroky, odraz',
  retry: `data-rb-retry="${String(rec.id).replace(/"/g, '')}"` });

const KEY = 'jump.rozbeh';
// Bumped when the reading changes: saved run-ups are read again from their stored answer on start.
const RB_ALGO = 14;   // 14 (2026-12-04): a contact broken up by someone passing in front no longer reads as the mark; 13 (2026-12-04): board estimated from the 10.2-5.2 m cone times when the feet are lost, late sprint-pass touchdowns ignored; 12: 12 (2026-12-04): cones without a runway, the pop-up board rule, a flight flagged as a jump; 11: 10 (2026-11-22): overlay timing and cone places; 9 (2026-11-21): sprint-pass step edges, cone passings at the hips; 8: cone marks read in the picture, the run-through take-off rule; 7: 5 m splits from the cones, steps back 3.4 s; 6: run-up toe-offs at the toe peak
export const RUNUP_STEPS = 18;   // Stanley 2026-11-19: "rozbehy sú vždy 18 krokov"
const MAX = 120;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x, dp) => (Number.isFinite(x) ? Number(x).toFixed(dp).replace('.', ',') : '–');
const n3 = x => num(x, 3).replace(/^0/, '');

// The Freelap splits of a run-up, nearest the board last: [21→11, 11→6, 6→1] with a cone at 6 m,
// [21→11, 11→1] without. Times in s, speeds in m/s; null where a split is missing.
export function splitsOf(legs) {
  const L = (legs ?? []).filter(Number.isFinite);
  if (!L.length) return null;
  if (L.length >= 3) {
    const [a, b, c] = L.slice(-3);
    return { s21_11: a, s11_6: b, s6_1: c, s1_11: b + c, v21_11: 10 / a, v11_6: 5 / b, v6_1: 5 / c, v1_11: 10 / (b + c), keep: (5 / c) / (5 / b) - 1 };
  }
  if (L.length === 2) { const [a, b] = L; return { s21_11: a, s1_11: b, v21_11: 10 / a, v1_11: 10 / b, keep: (10 / b) / (10 / a) - 1 }; }
  return { s1_11: L[0], v1_11: 10 / L[0] };
}

// What a run-up keeps from the jump analysis: the steps it saw, the last two contacts and the
// take-off. A rozbeh never lands, so the answer is read as a run-through whatever the server said.
// The steps of the run-up's end, walked back from the take-off by the running rhythm: a contact one
// step period before the next is the step before; two periods means a step the pose missed (kept as
// "nezachytený" so the numbers from the board stay right). Stops where the rhythm breaks or past
// `backS` seconds before the take-off (the Freelap zone). A single short miss had cut every step
// before it from the jump timeline (2026-11-19, IMG_4656: 3 of about 9 steps shown).
export function stepsBack(clean, first, last, fps, takeoff, pen, { backS = 2.6 } = {}) {
  // the run-up's own toe-offs as in Skok (approachToeOffs: the toe's peak, not the frame before)
  const raw = approachToeOffs(detectContacts(clean, first, last, fps), [pen, takeoff], fps).filter(c => c.to >= c.td && c.td < takeoff.td - 2).sort((a, b) => a.td - b.td);
  const cs = [];
  for (const c of raw) { const p = cs.at(-1); if (p && c.td <= p.to + 1) { if (c.to - c.td > p.to - p.td) cs[cs.length - 1] = c; continue; } cs.push(c); }
  // the running rhythm from the contacts of the last 2.5 s (one pair can be wrong: IMG_4658's pen and
  // take-off were named 18 frames apart for a 28-frame step, and the walk stopped after one step)
  const near = cs.filter(c => (takeoff.td - c.td) / fps < 2.5);
  const gaps = near.slice(1).map((c, i) => c.td - near[i].td).filter(g => g / fps > 0.17 && g / fps < 0.36).sort((a, b) => a - b);
  let period = gaps.length >= 3 ? gaps[gaps.length >> 1] : pen ? takeoff.td - pen.td : Math.round(0.26 * fps);
  const out = [{ td: takeoff.td, to: takeoff.to, foot: takeoff.foot }];
  // the last step is short (IMG_4658: 0.15 s against 0.24 s for the steps before), so the pen counts from half a period
  if (pen && takeoff.td - pen.td > 0.45 * period) out.unshift({ td: pen.td, to: pen.to, foot: pen.foot });
  for (let k = cs.length - 1; k >= 0; k--) {
    const c = cs[k], next = out[0];
    if (c.td >= next.td - 2) continue;
    const gap = next.td - c.td, n = Math.round(gap / period);
    if ((takeoff.td - c.td) / fps > backS) break;
    if (n < 1 || Math.abs(gap - n * period) > 0.35 * period || n > 3) { if (gap < 0.6 * period) continue; break; }
    for (let m = n - 1; m >= 1; m--) out.unshift({ td: Math.round(next.td - m * gap / n), to: null, foot: null, missing: true });
    out.unshift({ td: c.td, to: c.to, foot: c.foot });
    if (n === 1) period = 0.7 * period + 0.3 * gap;
  }
  return out.map((s, i) => ({ ...s, contact: s.to != null ? (s.to - s.td + 1) / fps : null, air: i < out.length - 1 && s.to != null ? (out[i + 1].td - s.to - 1) / fps : null }));
}

// The server's sprint-pass contacts (toe against track, result.motionSteps, 2026-11-21) replace the
// pose's edges of the step they match (touchdown within 3 frames), except a touchdown 3 frames later than
// the pose's. Filmed across the hall, against two blind readers on 108 steps: toe-offs within a frame
// 75 % from the pose, 85 % with these; touchdowns 86 → 90 % (4 Dec 2026), the −0.4 frame toe-off bias gone.
export function withMotion(steps, motion, fps) {
  if (!motion?.length) return steps;
  const out = steps.map(s => {
    if (s.missing || s.to == null) return { ...s };
    const m = motion.filter(q => Math.abs(q[0] - s.td) <= 3).sort((a, b) => Math.abs(a[0] - s.td) - Math.abs(b[0] - s.td))[0];
    // a sprint-pass touchdown 3 frames after the pose's is late (4 Dec 2026, head-on rb…6952: 996 and 1110
    // against 991-992 and 1106 by eye, the pose 993 and 1107, which made a 5.45 / 3.33 kr/s pair); across
    // the hall this rule reads 98/109 touchdowns within a frame, always the pose 94, always the pass 97
    return m && m[1] > s.td ? { ...s, td: m[0] - s.td <= 2 ? m[0] : s.td, to: m[1], motion: true } : { ...s };
  });
  return out.map((s, i) => ({ ...s, contact: s.to != null ? (s.to - s.td + 1) / fps : null, air: i < out.length - 1 && s.to != null ? (out[i + 1].td - s.to - 1) / fps : null }));
}

// Per Freelap split: the steps in it, their rate from the video, the step length from the split's
// speed. The cones are passed by the chip on the hip; the 1 m cone about 1 m before the take-off
// touchdown at the 6-1 m speed. Steps at a boundary can fall either side, so the counts are shown "≈".
// The steps in one stretch of the run-up [a, b] (video clock): every step whose middle falls inside,
// so the Freelap card and the target card read the same steps (2026-11-22: the two showed 4.32 and
// 4.11 steps/s for the same 21-11 m on IMG_5155). The count is rate x time, not the touchdowns seen.
export function zoneSteps(steps, ts, a, b) {
  const dts = [], cts = [];
  for (let i = 0; i < steps.length - 1; i++) {
    if (steps[i].missing || steps[i + 1].missing) continue;
    const t0 = ts[steps[i].td ?? i], t1 = ts[steps[i + 1].td ?? i + 1], mid = (t0 + t1) / 2;
    if (mid > a && mid < b) { dts.push(t1 - t0); if (Number.isFinite(steps[i].contact)) cts.push(steps[i].contact); }
  }
  const rate = dts.length ? dts.length / dts.reduce((x, y) => x + y, 0) : null;
  return { n: dts.length, rate, steps: rate ? Math.round(rate * (b - a)) : null, contact: cts.length ? cts.reduce((x, y) => x + y, 0) / cts.length : null };
}

// Steps per Freelap stretch. The stretches come from the cones read in the picture when there are
// any (marks: the chip passing 21, 11, 6 and 1 m), else back from the take-off at Freelap's speed.
export function splitSteps(steps, ts, splits, marks = null) {
  if (!splits || !steps?.length) return null;
  let segs;
  const M = k => Number.isFinite(marks?.[k]) ? marks[k] : null;
  if (M(21) != null && M(11) != null) {
    segs = [['21–11 m', M(21), M(11), splits.v21_11]];
    if (splits.s11_6 != null && M(6) != null && M(1) != null) segs.push(['11–6 m', M(11), M(6), splits.v11_6], ['6–1 m', M(6), M(1), splits.v6_1]);
    else if (M(1) != null) segs.push(['11–1 m', M(11), M(1), splits.v1_11]);
  } else {
    const take = steps.at(-1), tTD = ts[take.td], v1 = splits.v6_1 ?? splits.v1_11;
    if (!Number.isFinite(tTD) || !Number.isFinite(v1)) return null;
    const t1 = tTD - 1 / v1;
    segs = splits.s11_6 != null
      ? [['21–11 m', t1 - splits.s6_1 - splits.s11_6 - splits.s21_11, t1 - splits.s6_1 - splits.s11_6, splits.v21_11], ['11–6 m', t1 - splits.s6_1 - splits.s11_6, t1 - splits.s6_1, splits.v11_6], ['6–1 m', t1 - splits.s6_1, t1, splits.v6_1]]
      : [['21–11 m', t1 - splits.s1_11 - (splits.s21_11 ?? NaN), t1 - splits.s1_11, splits.v21_11], ['11–1 m', t1 - splits.s1_11, t1, splits.v1_11]];
  }
  return segs.filter(([, a, b]) => Number.isFinite(a) && Number.isFinite(b)).map(([label, a, b, v]) => {
    const z = zoneSteps(steps, ts, a, b);
    const seen = ts[steps[0].td ?? 0] <= a + 0.05;   // the steps go back to the stretch's start
    return { label, a, b, steps: z.steps, rate: z.rate, length: z.rate && v ? v / z.rate : null, seen, contact: z.contact };
  });
}

// The run-up in 5 m pieces (2026-11-21, Stanley: "či každým krokom zrýchľujem alebo nie, či sa niekde
// nedrží rýchlosť"): the video's cone crossings, put on Freelap's clock where Freelap timed the 10 m
// they split (21-11 and 11-1: the video only says how the 10 m divides). 21-26 m and any piece
// without a Freelap leg keep the video's own time (about 1-2 % on the 1-11 m checked against Freelap).
export function fiveMeters(legs, fiveM) {
  const L = (legs ?? []).filter(Number.isFinite), f = splitsOf(L);
  const out = (fiveM ?? []).filter(x => x.to - x.from === 5 && x.s > 0).map(x => ({ ...x, v: 5 / x.s, src: 'video' }));
  for (const [lo, hi, F] of [[1, 11, f?.s1_11], [11, 21, f?.s21_11]]) {
    const h = out.filter(x => x.from >= lo && x.to <= hi);
    if (h.length !== 2 || !(F > 0)) continue;
    const sum = h[0].s + h[1].s;
    for (const x of h) { x.s = F * x.s / sum; x.v = 5 / x.s; x.src = 'freelap'; }
  }
  return out.sort((a, b) => b.from - a.from);   // far to near, the order he runs it
}

// Checked blind on IMG_5151-5158 (2026-11-21, filmed across the hall, 113 steps): touchdowns 89 %
// within a frame, toe-offs 72 % (92 % within two); which foot's step is longer agreed with the hand
// reads on 7 of 8, the per-foot contact and flight were 10-20 ms off on some.
// Left against right foot over the run-up the video saw, the last three steps left out (they are
// shaped for the take-off). Steps are named from the take-off foot back. In 13 of Stanley's 16
// stored run-ups the step off the right foot was longer: 292 against 271 ms, the flight after it
// 152 against 122 ms (2026-11-21).
export function rhythmOf(steps, ts, who) {
  const L = steps?.length ?? 0;
  if (L < 6 || !ts?.length) return null;
  const take = takeoffOf(steps, who).foot;
  const rows = steps.map((st, i) => ({ i, foot: footOf(i, L, who, take), step: i < L - 1 && !st.missing && !steps[i + 1].missing ? ts[i + 1] - ts[i] : null,
    contact: st.missing ? null : st.contact, air: st.missing || i === L - 1 ? null : st.air, fromBoard: L - 1 - i }));
  const side = f => { const r = rows.filter(x => x.foot === f && x.fromBoard > 3 && x.step != null); const av = k => { const v = r.map(x => x[k]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }; return { n: r.length, step: av('step'), contact: av('contact'), air: av('air') }; };
  const R = side('r'), Lf = side('l');
  return { rows, r: R, l: Lf, enough: R.n >= 2 && Lf.n >= 2 };
}

// The 5 m pieces from the cone marks read in the picture (analysis/conetimes.js), on Freelap's clock:
// the picture's times are stretched evenly by the phone's view (8 % on IMG_5155), so they only split
// what Freelap timed. k = Freelap time over picture time between the two Freelap marks seen furthest
// apart; a mark inside a Freelap leg splits it at k times its picture time from the leg's end.
// Without Freelap there is no clock to put them on, so no pieces.
export function fiveFromMarks(legs, marks) {
  const L = (legs ?? []).filter(Number.isFinite);
  if (L.length < 2 || !marks) return [];
  const F = { 1: 0, 11: L.at(-1), 21: L.at(-1) + L.at(-2) };   // true time before the 1 m mark
  const t = m => (Number.isFinite(marks[m]) ? marks[m] : NaN);
  const have = [1, 11, 21].filter(m => Number.isFinite(t(m)));
  if (have.length < 2) return [];
  const a = have[0], b = have.at(-1), k = (F[b] - F[a]) / (t(a) - t(b));
  if (!(k > 0.8 && k < 1.15)) return [];
  const before1 = m => (Number.isFinite(t(m)) ? F[a] + k * (t(a) - t(m)) : NaN);   // true time of mark m before 1 m
  const out = [];
  for (const [lo, mid, hi] of [[1, 6, 11], [11, 16, 21]]) {
    const leg = F[hi] - F[lo], tm = before1(mid);
    if (Number.isFinite(tm) && tm - F[lo] > 0.3 * leg && tm - F[lo] < 0.7 * leg) {
      out.push({ from: lo, to: mid, s: tm - F[lo], src: 'freelap' }, { from: mid, to: hi, s: F[hi] - tm, src: 'freelap' });
    } else out.push({ from: lo, to: hi, s: leg, src: 'freelap' });
  }
  return out.map(x => ({ ...x, s: +x.s.toFixed(3), v: (x.to - x.from) / x.s })).sort((p, q) => q.from - p.from);
}

// The run-up in 5 m pieces for the screen (far to near): the Freelap shares of the cone marks when
// there are marks, else the video's cone pieces (on Freelap's clock where it timed the 10 m they split).
// src: 'marks' | 'cones' | null (nothing to show), why: the line to show when there are none.
export function fivePieces(legs, fiveM, marks = null) {
  const parts = marks ? fiveFromMarks(legs, marks) : fiveMeters(legs, fiveM);
  if (parts.length) return { parts, src: marks ? 'marks' : 'cones' };
  const why = marks ? ((legs ?? []).filter(Number.isFinite).length >= 2 ? 'Vo videu appka nevidela dosť kužeľov (treba pri doske a na 11 alebo 21 m).' : 'Úseky po 5 m appka rozdelí, keď k rozbehu priradí časy z Freelapu: kužele vo videu dávajú len podiel z ich času.')
    : 'Appka potrebuje vo videu kužele každých 5 m: k 1, 11 a 21 m (Freelap) obyčajné kužele na 6, 16 a 26 m. Rýchlosť medzi dvoma kužeľmi zmeria z videa.';
  return { parts: [], src: null, why };
}
// One sentence on how the speed went through the pieces, said as what he does (positive framing), and
// where the times come from.
// Speed is shown as the time over 10 m, as Freelap gives it (Stanley 4 Dec 2026: "neukazuj m/s ale čas
// na 10 m, takže 9,6 m/s je 1,04 s"). Differences are seconds on 10 m too.
const t10 = v => (v > 0 ? `${num(10 / v, 2)} s/10 m` : '–');
export function fiveSay(parts, src) {
  if (!parts?.length) return { say: '', from: '' };
  const top = Math.max(...parts.map(p => p.v)), peak = parts.findIndex(p => p.v === top), after = parts.slice(peak + 1);
  // a change under 1 % between pieces is holding the speed, not gaining or losing it (IMG_5155: 9.55
  // then 9.50 m/s); the 5 m shares are good to about 0.5-1 % (far/near ratio 0-3 % off Freelap's)
  const held = (() => { let k = parts.length - 1; while (k > 0 && Math.abs(parts[k].v / parts[k - 1].v - 1) < 0.01) k--; return k; })();
  const say = after.length && after.at(-1).v < top * 0.99
    ? `Najrýchlejší úsek ${parts[peak].to}–${parts[peak].from} m (${num(10 / top, 2)} s na 10 m). Ak ho udržíš až do dosky, je to o ${num((1 - after.at(-1).v / top) * 100, 1)} % rýchlejšie na konci.`
    : held < parts.length - 1 ? `Od ${parts[held].to} m rýchlosť drží až do dosky (zmena pod 1 %).`
    : peak === parts.length - 1 ? 'Zrýchľuješ až do posledného úseku pred doskou.' : 'Rýchlosť drží až do dosky.';
  const from = src === 'marks' ? 'Čas z Freelapu, rozdelený na 5 m podľa toho, kedy ťa video vidí prejsť okolo klobúčika.'
    : parts.some(p => p.src === 'freelap') ? 'Úseky v 10 m Freelapu: čas z Freelapu, rozdelený podľa prechodu okolo kužeľa vo videu. Ostatné z videa (±1–2 %).' : 'Čas z prechodu okolo kužeľov vo videu (±1–2 %).';
  return { say, from };
}
// Where the speed stops rising (Stanley 2026-12-03: "where we start holding the speed, to know where
// to focus most on accelerating"). parts: the pieces far to near, each { to (far end, m before the
// board), from (near end), v }. A change under 1 % between two pieces is holding (fiveSay above).
//  rise - still gaining into the last piece
//  hold - from `from` metres before the board the speed holds to the board (from = the far end of
//         the first piece: it was built before the stretch the gates see)
//  drop - the fastest piece ends at `from`, the end is `dv` m/s under it
// The place is known to one piece (5 or 10 m): a single step's speed inside a piece is not seen.
export function speedShape(parts) {
  if (!(parts?.length >= 2) || !parts.every(q => q.v > 0)) return null;
  const top = Math.max(...parts.map(q => q.v)), peak = parts.findIndex(q => q.v === top), last = parts.at(-1), far = parts[0].to;
  let k = parts.length - 1; while (k > 0 && Math.abs(parts[k].v / parts[k - 1].v - 1) < 0.01) k--;
  if (peak < parts.length - 1 && last.v < top * 0.99) return { kind: 'drop', from: parts[peak].from, far, peak: parts[peak], dv: top - last.v };
  if (k < parts.length - 1) return { kind: 'hold', from: parts[k].to, far, peak: parts[peak], dv: 0 };
  return { kind: 'rise', from: 0, far, peak: parts[peak], dv: 0 };
}
export function shapeSay(sh) {
  if (!sh) return '';
  return sh.kind === 'rise' ? 'Zrýchľuješ až do dosky.'
    : sh.kind === 'drop' ? `Zrýchľuješ do ${sh.from} m pred doskou, v posledných ${sh.from - 1} m je rezerva ${num(10 / (sh.peak.v - sh.dv) - 10 / sh.peak.v, 2)} s na 10 m.`
    : sh.from >= sh.far ? `Rýchlosť držíš celých posledných ${sh.from} m: postavená je už pred nimi.`
    : `Zrýchľuješ do ${sh.from} m pred doskou, potom rýchlosť držíš.`;
}
// "Ako má vyzerať rýchlejší rozbeh" (Stanley 2026-11-21: "keď chcem bežať rýchlejšie ako to má
// vyzerať… vidieť na krivke"). Research: vault 51 Coaching Library/51 (2026-11-21).
// - Shape: better jumpers run the same curve, higher (Koyama, Muraki & Ae 2011, laser, 965 jumps):
//   21-11 m about 3 % slower than 11-1 m. So the target keeps the athlete's own 21-11 / 11-6 / 6-1
//   shape scaled to the chosen 11-1 time; a dip into the board is not kept (finalists hold the last
//   10 m flat, Berlin 2009 Vloss ≈ 0).
// - Steps: near top speed the extra speed comes mostly from step rate (Kivi 2001; Hunter 2004: same
//   length, higher rate within a person), contact about 13 ms shorter per m/s. The card splits the
//   21-11 m gain 70 % rate / 30 % length and says it is an estimate.
// Options: the athlete's 11-1 m less 2, 4.5 and 7 %.
export const TARGET_SHARE_RATE = 0.7;
export function targetOptions(near) { return [...new Set([0.98, 0.955, 0.93].map(f => Math.round(near * f * 100) / 100))]; }
// Shapes of the target (Stanley 2026-11-21: "môže byť aj iná tá krivka… lepšie zrýchlenie, agresívnejšie
// budovanie rýchlosti"), as the 21-11 m speed over the 11-1 m speed:
//  own   - his own ratio (better jumpers run the same curve higher, Koyama 2011)
//  elite - 0.97, the 8.00-8.10 m group's laser curve (Koyama 2011), last 10 m flat (Berlin 2009)
//  fast  - 0.99, the speed built by 21 m: longer above 95 % of the peak, which goes with distance
//          (r = 0.70 men, Zhou & Kang 2000), at the cost the same authors name: too fast too early
//          spoils the take-off
export const TARGET_SHAPES = { own: null, elite: 0.97, fast: 0.99 };
export function targetPlan(legs, marks, steps, ts, target, shape = 'own', seen = null) {
  // a flat cone at 15.2 m too (the 16 m mark) splits 21-11 m in two: the plan itself works on
  // 21-11 / 11-6 / 6-1, the finer pieces go out as `fine` for "where the speed stops rising"
  const fine = fiveFromMarks(legs, marks), L = (legs ?? []).filter(Number.isFinite), far = L.at(-2), near = L.at(-1);
  const split16 = fine.some(q => q.to === 21 && q.from === 16);
  let pieces = split16 ? [{ to: 21, from: 11, s: far, v: 10 / far, src: 'freelap' }, ...fine.filter(q => q.to <= 11)] : fine;
  // no cone read in the picture (4 Dec 2026: none of the day's run-ups had one): Freelap's own two
  // stretches, 21-11 and 11-1 m, carry the plan alone; the cones only split 11-1 m further
  if (pieces.length !== 3 && far > 0.5 && near > 0.5) pieces = [{ to: 21, from: 11, s: far, v: 10 / far, src: 'freelap' }, { to: 11, from: 1, s: near, v: 10 / near, src: 'freelap' }];
  if (!(pieces.length === 3 || pieces.length === 2) || !(target > 0.5)) return null;
  const now = [...pieces].sort((p, q) => q.to - p.to).map(p => ({ a: p.to, b: p.from, v: p.v }));
  const k = near / target, tgt = now.map(p => ({ ...p, v: p.v * k }));
  const dip = now.length === 3 ? now[2].v / now[1].v - 1 : 0;
  // under 1 % is inside what the 5 m shares can tell (the far/near ratio sat 0-3 % off Freelap's)
  if (dip < -0.01) tgt[1].v = tgt[2].v = 10 / target;
  const ratioNow = (10 / far) / (10 / near), ratio = TARGET_SHAPES[shape] ?? ratioNow;
  if (shape !== 'own' && TARGET_SHAPES[shape]) { tgt[0].v = ratio * 10 / target; for (let i = 1; i < tgt.length; i++) tgt[i].v = 10 / target; }
  // the steps that fall in 21-11 m by the cone marks (video clock, as the steps)
  let rate = null, contact = null;
  if (steps?.length && ts?.length && Number.isFinite(marks?.[21]) && Number.isFinite(marks?.[11])) {
    const z = zoneSteps(steps.map((x, i) => ({ ...x, td: i })), ts, marks[21], marks[11]);
    if (z.n >= 3) { rate = z.rate; contact = z.contact; }
  }
  // seen: the 21-11 m steps as the screen's own table has them ({ rate, length, contact }), so the
  // card says the same frequency and length as the picture and the table beside it
  let len = null;
  if (seen?.rate > 0) { rate = seen.rate; if (seen.length > 0) len = seen.length; if (seen.contact > 0) contact = seen.contact; }
  const v0 = now[0].v, v1 = tgt[0].v, r = v1 / v0;
  return { now, tgt, fine: (fine.length ? fine : pieces).map(q => ({ to: q.to, from: q.from, v: q.v })), far, near, target, t21: 10 / tgt[0].v, dip, v0, v1, shape, ratio, ratioNow,
    rate0: rate, rate1: rate ? rate * r ** TARGET_SHARE_RATE : null, len0: rate ? len ?? v0 / rate : null, len1: rate ? (len ?? v0 / rate) * r ** (1 - TARGET_SHARE_RATE) : null,
    ct0: contact, ct1: contact != null ? contact - 0.013 * (v1 - v0) : null };
}
// The target as the fold "Cieľová rýchlosť" of the run-up screen (css/v2.css): the 11-1 m time and the
// curve's shape to pick, the curve now (ink) and the target (blue, dashed), the times and the steps.
export function targetCard(legs, marks, steps, ts, target, recId = '', shape = 'own', seen = null) {
  const L = (legs ?? []).filter(Number.isFinite);
  if (L.length < 2) return '<p class="inote">Cieľ appka ukáže, keď má rozbeh časy z Freelapu (21–11 a 11–1 m).</p>';
  const opts = targetOptions(L.at(-1)), sel = opts.includes(target) ? target : opts[1];
  const shp = shape in TARGET_SHAPES ? shape : 'own';
  const P = targetPlan(L, marks, steps, ts, sel, shp, seen);
  if (!P) return '<p class="inote">Na krivku treba vo videu kužeľ pri doske, klobúčik na 5,2 m a kužeľ na 10,2 alebo 20,2 m.</p>';
  const INK = '#0b0b0c', BLUE = '#2b59ff', GREY = '#8b8b90', LINE = '#ececee';
  const W = 358, H = 190, x = m => 30 + (21 - m) / 20 * (W - 48);
  const lo = Math.floor(Math.min(...P.now.map(p => p.v)) - 0.4), hi = Math.ceil(Math.max(...P.tgt.map(p => p.v)) + 0.2);
  const y = v => 14 + (hi - v) / (hi - lo) * (H - 44);
  const pts = arr => arr.map(p => [x((p.a + p.b) / 2), y(p.v)]);
  const path = (arr, style) => { const q = pts(arr), s0 = [[x(21), y(arr[0].v * 0.985)], ...q, [x(1), y(arr.at(-1).v)]]; let d = `M${s0[0]}`; for (let i = 1; i < s0.length; i++) { const [a, b] = [s0[i - 1], s0[i]], cx = (a[0] + b[0]) / 2; d += ` C${cx},${a[1]} ${cx},${b[1]} ${b[0]},${b[1]}`; } return `<path d="${d}" fill="none" stroke-linecap="round" ${style}/>`; };
  const grid = []; for (let v = lo; v <= hi + 1e-9; v += 0.5) grid.push(`<line x1="28" x2="${W - 14}" y1="${y(v)}" y2="${y(v)}" stroke="${LINE}"/><text x="0" y="${y(v) + 3.5}" font-size="10.5" fill="${GREY}">${num(10 / v, 2)}</text>`);
  const marksSvg = (P.now.length === 3 ? [21, 11, 6, 1] : [21, 11, 1]).map(m => `<line x1="${x(m)}" x2="${x(m)}" y1="${y(hi)}" y2="${H - 30}" stroke="${LINE}" stroke-dasharray="2 3"/><text x="${x(m)}" y="${H - 14}" font-size="10.5" text-anchor="middle" fill="${GREY}">${m} m</text>`).join('');
  const dots = (arr, c, up) => pts(arr).map(([a, b], i) => `<circle cx="${a}" cy="${b}" r="3.4" fill="${up ? c : '#fff'}" stroke="${c}" stroke-width="2"/><text x="${a}" y="${up ? b - 9 : b + 17}" font-size="10.5" text-anchor="middle" fill="${c}" font-weight="700">${num(10 / arr[i].v, 2)}</text>`).join('');
  const scrub = scrubAttr(P.now.map((p, i) => ({ x: x((p.a + p.b) / 2), ys: [y(p.v), y(P.tgt[i].v)], lines: [`${p.a}–${p.b} m`, `teraz ${num(10 / p.v, 2)} s na 10 m`, `cieľ ${num(10 / P.tgt[i].v, 2)} s na 10 m`] })));
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Rýchlosť teraz a cieľ"${scrub}>${grid.join('')}${marksSvg}${path(P.now, `stroke="${INK}" stroke-width="2.6"`)}${path(P.tgt, `stroke="${BLUE}" stroke-width="2.6" stroke-dasharray="6 4"`)}${dots(P.now, INK, false)}${dots(P.tgt, BLUE, true)}</svg>`;
  const chips = opts.map(t => `<button type="button" class="${t === sel ? 'on' : ''}" data-rb-target="${num(t, 2)}" data-rb-target-rec="${esc(recId)}">${num(t, 2)} s</button>`).join('');
  const shapeChips = [['own', 'Tvoj tvar'], ['elite', 'Ako 8 m skokani'], ['fast', 'Rýchlejší nábeh']].map(([k, lb]) => `<button type="button" class="${k === shp ? 'on' : ''}" data-rb-shape="${k}" data-rb-target-rec="${esc(recId)}">${lb}</button>`).join('');
  const d = P.dip * 100;
  const pct = q => num(Math.abs(1 - q) * 100, 0);
  const shapeTxt = shp === 'elite' ? `Tvar 8 m skokanov (Koyama 2011, laser): 21–11 m o ${pct(0.97)} % pomalšie ako 11–1 m, posledných 10 m rovno (teraz o ${pct(P.ratioNow)} % pomalšie).`
    : shp === 'fast' ? `Rýchlejší nábeh: rýchlosť postavená už do 21 m, 21–11 m len o ${pct(0.99)} % pomalšie ako 11–1 m (teraz ${pct(P.ratioNow)} %). Za: dlhšie bežíš pri vyše 95 % maxima, a to u mužov súvisí s dĺžkou skoku (r = 0,70, Zhou a Kang 2000). Proti: tí istí autori píšu, že priskoro rýchlo sťažuje odraz a trafenie dosky; viac práce je na prvých krokoch, nie pri doske.`
    : '';
  const hold = shp !== 'own' ? shapeTxt : Math.abs(d) < 1 ? 'Tvar nechaj: od 21 m pridávaš a posledných 10 m držíš, presne ako finalisti.'
    : d < 0 ? `Od 21 do 11 m pridávaš správne. Cieľová krivka drží rýchlosť až do dosky, ako finalisti (teraz posledných 5 m o ${num(-d, 1)} % pod tým).`
    : 'Tvar nechaj: zrýchľuješ až do dosky.';
  const tr = (a, b, c) => `<tr><td>${a}</td><td>${b}</td><td class="k">${c}</td></tr>`;
  const rows = tr('21–11 m <small>s</small>', num(P.far, 2), num(P.t21, 2)) + tr('11–1 m <small>s</small>', num(P.near, 2), num(P.target, 2))
    + (P.rate0 ? tr('krok za sekundu <small>21–11 m</small>', num(P.rate0, 2), `≈ ${num(P.rate1, 2)}`) + tr('dĺžka kroku <small>m</small>', num(P.len0, 2), `≈ ${num(P.len1, 2)}`)
      + (P.ct0 != null ? tr('na zemi <small>ms</small>', Math.round(P.ct0 * 1000), `≈ ${Math.round(P.ct1 * 1000)}`) : '') : '');
  return `<p class="lbl">Čas 11–1 m, ktorý chceš bežať</p><div class="seg">${chips}</div>
    <p class="lbl">Tvar krivky</p><div class="seg many">${shapeChips}</div>
    <div class="curve"><div class="leg"><b style="color:${INK}">━ teraz · ${num(P.far, 2)} / ${num(P.near, 2)} s</b><span style="color:${BLUE}">╍ cieľ · ${num(P.t21, 2)} / ${num(P.target, 2)} s</span></div><div class="plot">${svg}</div></div>
    <p class="cap">Čas na 10 m (s) v úsekoch ${P.now.length === 3 ? '21–11, 11–6 a 6–1 m' : '21–11 a 11–1 m (Freelap)'}.</p>
    <table class="gt wide1 rb-tg"><tr><th></th><th>teraz</th><th>cieľ</th></tr>${rows}</table>
    <p style="margin-top:12px"><b>Ako to má vyzerať.</b> ${hold} Medzi 21 a 11 m z ${num(10 / P.v0, 2)} na ${num(10 / P.v1, 2)} s na 10 m: rýchlosť postavená tam, nie dobehnutá pri doske. Navyše príde hlavne z rýchlejšieho kroku: kratšie na zemi, krok skoro rovnako dlhý.</p>
    <p><b>Povel:</b> „stlač zem pod seba“</p>
    <p class="note">Tvar krivky: Koyama 2011 (965 skokov, laser), 21–11 m asi o 3 % pomalšie ako 11–1 m u teba aj u 8 m skokanov. Krok: odhad z výskumu (Kivi 2001, Hunter 2004: pri vyššej rýchlosti hlavne frekvencia). Tvoj vlastný pomer appka zistí, keď zabehneš rýchlejšie.</p>`;
}

// The blue card of the run-up screen: the chosen 11-1 m target and the 21-11 m it goes with, against
// this run, and what it takes in his own numbers (the step split 70 % rate / 30 % length is an estimate).
export function targetCueHtml(P) {
  if (!P) return '';
  const col = (label, target, now) => `<div><i>${label}</i><span class="tg">${num(target, 2)}<small>s</small></span><em>teraz ${num(now, 2)}&nbsp;s</em></div>`;
  // one quantity a line: now, then the target (an estimate from the research's rate / length split)
  const row = (label, now, tgt, unit) => `<div><span>${label}</span><b>${now} → ≈&nbsp;${tgt}&nbsp;${unit}</b></div>`;
  const steps = P.rate0 ? `<div class="kv"><div class="kh"><span>Krok v úseku 21–11 m</span><i>teraz → cieľ, odhad</i></div>
      ${row('frekvencia', num(P.rate0, 2), num(P.rate1, 2), 'kr/s')}${row('dĺžka kroku', num(P.len0, 2), num(P.len1, 2), 'm')}${P.ct0 != null ? row('na zemi', Math.round(P.ct0 * 1000), Math.round(P.ct1 * 1000), 'ms') : ''}</div>` : '';
  return `<section class="cue"><div class="l">Cieľ z tohto rozbehu</div>
    <div class="two">${col('21–11 m', P.t21, P.far)}${col('11–1 m', P.target, P.near)}</div>
    <div class="w"><b>${shapeSay(speedShape(P.fine ?? P.now.map(q => ({ to: q.a, from: q.b, v: q.v }))))}</b> Na cieľ treba úsek 21–11 m z ${num(10 / P.v0, 2)} na ${num(10 / P.v1, 2)}&nbsp;s: tam sa rýchlosť stavia.</div>${steps}</section>`;
}

// The top card when the speed stops rising before the board (Stanley 4 Dec 2026: "nepíše cue na
// rozbehoch kde už nezrýchľuješ, koľko vieš dosiahnuť"): the 11-1 m time this run-up gives if the
// last 10 m still gain what the 21-11 m showed is possible, from Freelap's two stretches alone (no
// cone in the picture needed). Better jumpers run 21-11 m about 3 % slower than 11-1 m (Koyama,
// Muraki & Ae 2011, laser, 965 jumps), so the reachable 11-1 m is 0.97 x this run's 21-11 m. A run
// that already gains 3 % or more into the board gets the target card instead (targetCueHtml).
// seen: the 11-1 m steps as the screen's table has them ({ rate, length }), for what it takes.
function reachCueHtml(legs, seen = null) {
  const L = (legs ?? []).filter(Number.isFinite);
  if (L.length < 2) return '';
  const far = L.at(-2), near = L.at(-1), v0 = 10 / near, vFar = 10 / far;
  if (!(far > 0.5 && near > 0.5) || v0 / vFar - 1 >= 0.03) return '';
  const tgt = Math.round(far * 0.97 * 100) / 100;
  if (!(tgt < near - 0.005)) return '';
  const v1 = 10 / tgt, r = v1 / v0;
  const sh = speedShape([{ to: 21, from: 11, v: vFar }, { to: 11, from: 1, v: v0 }]);
  const col = (label, t, sub) => `<div><i>${label}</i><span class="tg">${num(t, 2)}<small>s</small></span><em>${sub}</em></div>`;
  const row = (label, now, to, unit) => `<div><span>${label}</span><b>${now} → ≈&nbsp;${to}&nbsp;${unit}</b></div>`;
  const steps = seen?.rate > 0 ? `<div class="kv"><div class="kh"><span>Krok v úseku 11–1 m</span><i>teraz → cieľ, odhad</i></div>
      ${row('frekvencia', num(seen.rate, 2), num(seen.rate * r ** TARGET_SHARE_RATE, 2), 'kr/s')}${seen.length > 0 ? row('dĺžka kroku', num(seen.length, 2), num(seen.length * r ** (1 - TARGET_SHARE_RATE), 2), 'm') : ''}</div>` : '';
  return `<section class="cue"><div class="l">Čo sa dá z tohto rozbehu</div>
    <div class="two">${col('11–1 m', tgt, `teraz ${num(near, 2)}&nbsp;s`)}${col('21–11 m', far, 'rovnako ako teraz')}</div>
    <div class="w"><b>${shapeSay(sh)}</b> Na ${num(tgt, 2)}&nbsp;s treba zrýchľovať aj v posledných 10 m: o ${num((v1 / vFar - 1) * 100, 0)} % rýchlejšie ako 21–11 m (${num(far, 2)}&nbsp;s), ako to robia 8 m skokani.</div>${steps}</section>`;
}

// Right against left by the step time (touchdown to touchdown) over the run-up before the last three
// steps: its side agreed with two blind readers on 7 of 8 run-ups, the per-side flight did not
// (IMG_5158: the app's longer flight was on the other foot).
export function rhythmVerdict(R) {
  if (!R?.enough) return 'Na porovnanie treba aspoň 2 kroky z každej nohy pred poslednými tromi.';
  const diff = R.r.step - R.l.step;
  return Math.abs(diff) < 0.008 ? 'Rytmus je vyrovnaný (rozdiel pod 1 snímku).'
    : `Krok z ${diff > 0 ? 'pravej' : 'ľavej'} trvá o ${Math.round(Math.abs(diff) * 1000)} ms dlhšie (${num(Math.abs(diff) / ((R.r.step + R.l.step) / 2) * 100, 0)} %).`;
}

// Both athletes take off from the right foot (Stanley 2026-11-19: "odraz je z pravej"); the pose
// swaps left and right in a side view, so the feet are named from the take-off back, alternating.
export const TAKEOFF_FOOT = { stanley: 'r', miska: 'r' };
// take: the take-off foot to count back from (takeoffOf below), else the profile's.
export const footOf = (i, len, who, take = null) => { const t = take ?? TAKEOFF_FOOT[who] ?? 'r'; return (len - 1 - i) % 2 === 0 ? t : (t === 'r' ? 'l' : 'r'); };
// The take-off foot the picture shows (the board contact's foot in the pose) and whether it is the
// other one than the athlete's own (odd). The feet are counted back from the picture's take-off, as
// the jump screen keeps its reading since 0.52.0 (jump.js footOdd), with a note when it is odd.
// Checked 4 Dec 2026 on the eight run-ups across the hall (rb21): the pose's feet alternate on every
// contact and the toe on the ground at each touchdown is the named one; only IMG_5155 shows the take-off
// on the left. Named from the profile's right foot its left step read 14 cm longer, against Stanley's
// confirmed shorter left step (12 cm in 32 sprint clips, 13-15 cm in his other two timed run-ups here);
// named from the picture it reads 14 cm shorter. Its board cone is passed 17 frames before that contact
// (2-9 in the other seven), so the take-off there is most likely a contact past the board, not a swap.
export function takeoffOf(steps, who) {
  const own = TAKEOFF_FOOT[who] ?? 'r', seen = steps?.at?.(-1)?.foot;
  const foot = seen === 'l' || seen === 'r' ? seen : own;
  return { foot, odd: foot !== own };
}

// The board contact of a run-up (2026-11-22, the eight across the hall against blind reads): the
// pose's touchdown came 1-3 frames late and the contact 0.02 s short (0.083-0.142 against 0.104-0.146 s);
// the sprint pass's toe-off was right on 6 of 7 and its touchdown 3 early to 2 late. The toe-off from the
// sprint pass and the touchdown halfway between the two put all 7 within a frame of the hand reads.
export function boardContact(j, motion, fallback) {
  const td = j.takeoff?.td, m = Number.isInteger(td) ? (motion ?? []).filter(q => Math.abs(q[0] - td) <= 4).sort((a, b) => Math.abs(a[0] - td) - Math.abs(b[0] - td))[0] : null;
  if (!m || !(m[1] > m[0])) return fallback;
  const tdB = Math.round((m[0] + td) / 2);
  return (m[1] - tdB + 1) / j.fps;
}

// The run-up's steps measured the sprint's way (analysis/steplen.js through analyzeJump, 0.51.0): the
// instants the body is over each planted toe, the metres between them from the Freelap stretches
// (legs: [{ from: 21, to: 11, s }, { from: 11, to: 1, s }], or split: the 1-11 m time alone), else from
// the body's scale for the last three steps (an estimate). Kept per step by its touchdown frame.
// On the eight run-ups across the hall (rb21, 3 Dec) the steps' mean speed came out at Freelap's to
// 0.03 m/s and their mean length within 1.4 cm of speed x touchdown period (the screen's old way).
export function runupOf(R) {
  if (!R?.steps?.length) return null;
  const r3 = x => (Number.isFinite(x) ? +x.toFixed(3) : null);
  return { ref: R.ref, est: !!R.est, lam: R.lam ?? null, behind: R.behind ?? null, change: R.change ?? null,
    steps: R.steps.map(s => ({ n: s.n, td: s.td, len: r3(s.length), pm: r3(s.pm), by: s.lengthBy ?? null, v: r3(s.speed), ms: s.stepMs != null ? +s.stepMs.toFixed(1) : null, ...(s.gap ? { gap: true } : {}) })) };
}

export function rozbehNumbers(result, sex, height, { legs = null, split = null, sideLam = null } = {}) {
  const res = { ...result, events: result?.events ? { ...result.events, kind: 'runthrough' } : result?.events };
  const gates = { legs: legs?.length ? legs : null, split: !legs?.length && split > 0.8 && split < 2.5 ? split : null, sideLam };
  let j = analyzeJump(res, sex, res.ts ?? null, { height, trustTakeoff: true, ...gates });
  // The board cone (0.2 m) is passed within about 0.1 s of the take-off touchdown. When the server's
  // named take-off has no cone passing there but the pose's own run-up pick does, the pose's stands
  // (2026-11-21, IMG_5157 with Claude: named 1178, a step in the sand; the pose and the cone: 1100).
  const cones = result.ground?.cones ?? result.cones ?? null;
  const boardCone = jj => { if (jj.error || !cones) return null; const c = coneTimes(cones, res.smooth, res.ts ?? [], { td: jj.takeoff?.td, sex }); return !c.error && c.crossings.some(x => x.cone === 0.2); };
  if (!j.error && result.events?.TD != null && boardCone(j) === false) {
    const j2 = analyzeJump({ ...res, events: { kind: 'runthrough' } }, sex, res.ts ?? null, { height, trustTakeoff: true, ...gates });
    if (boardCone(j2)) j = j2;
  }
  if (j.error) return { error: j.error };
  const m = Object.fromEntries((j.metrics ?? []).map(x => [x.key, x.status === 'hidden' ? null : x.value]));
  const g = j.flight?.ground && !j.flight.ground.error ? j.flight.ground : null;
  const sp = id => g?.steps?.find(s => s.id === id)?.speed ?? null;
  const t0 = res.ts?.[0] ?? 0;
  const ct = coneTimes(cones, res.smooth, res.ts ?? [], { td: j.takeoff?.td, sex });
  const back = withMotion(stepsBack(res.clean, res.first ?? 0, res.last ?? res.clean.length - 1, j.fps, { ...j.takeoff, foot: j.takeoffFoot }, j.pen, { backS: 3.4 }), result.motionSteps, j.fps);
  // One number per contact on the whole page (2026-11-22, IMG_5155 showed the board 0.100 in the card
  // and 0.108 in the table, the pen 0.108 against 0.125): the board contact from boardContact (within
  // 13 ms of the hand reads, the table's row was up to 29 ms short), the pen from the table's row
  // (both about 12 ms off the hand reads on average, the pose's alone 46 ms short once, IMG_5157).
  const takeC = boardContact(j, result.motionSteps, m.contactTO != null ? m.contactTO / 1000 : null);
  const near = (r, td) => Number.isInteger(td) && !r.missing && Math.abs(r.td - td) <= 3;
  const steps = back.map(r => ({ foot: r.foot, contact: near(r, j.takeoff?.td) && takeC != null ? takeC : r.contact, air: r.air, td: r.td, missing: !!r.missing }));
  let penRow = steps.find(r => near(r, j.pen?.td));
  // The board itself not seen (4 Dec 2026, Miška rb…5840): the pose lost her feet on the plate and the
  // named take-off was the contact before, 3 m short (1193; board 1222-1225 by eye). The cones say so:
  // the hips pass the board cone (0.2 m) within about 0.1 s of the touchdown, and that moment follows
  // from the last two cones passed at their own 5 m pace (the stretch of the picture is in both). When
  // the take-off comes more than 0.12 s before it and the clip runs past it, the board goes in as a
  // step not captured, so the steps count from the real board; its contact and angles are not shown.
  let boardUnseen = null;
  const tAt = i => res.ts?.[i] ?? i / j.fps;
  if (!ct.error && Number.isInteger(j.takeoff?.td) && !ct.crossings.some(c => c.cone === 0.2)) {
    const cr = [...ct.crossings].sort((a, b) => a.cone - b.cone), a = cr[0], b = cr[1];
    if (a && b && Math.abs(a.cone - 5.2) < 0.01 && Math.abs(b.cone - a.cone - 5) < 0.01 && b.t < a.t) {
      const tBoard = a.t + (a.t - b.t) - 0.02, tTake = tAt(j.takeoff.td), period = steps.length >= 3 ? (tAt(back.at(-1).td) - tAt(back.at(-3).td)) / 2 : 0.26;
      const N = res.ts?.length ?? res.clean.length, end = tAt(Math.min(res.last ?? N - 1, N - 1));
      if (tBoard - tTake > 0.12 && tBoard - tTake < 1.6 * period && end > tBoard + 0.05) {
        let f = j.takeoff.td; while (f + 1 < N && tAt(f + 1) <= tBoard) f++;
        if (Math.abs(tAt(f + 1) - tBoard) < Math.abs(tAt(f) - tBoard) && f + 1 < N) f++;
        const last = steps.at(-1);
        // the named take-off is now the last step before the board: its own contact, no take-off pieces
        steps[steps.length - 1] = { ...last, contact: back.at(-1).contact, air: (f - back.at(-1).to - 1) / j.fps };
        steps.push({ foot: last.foot === 'l' ? 'r' : last.foot === 'r' ? 'l' : null, contact: null, air: null, td: f, missing: true });
        penRow = steps.at(-2);
        boardUnseen = { td: f, t: +tBoard.toFixed(3), named: j.takeoff.td };
      }
    }
  }
  const bTD = boardUnseen ? boardUnseen.td : j.takeoff?.td;
  return {
    steps,
    ts: steps.map(r => res.ts?.[r.td] ?? r.td / j.fps),
    stepCount: j.stepCount?.count != null ? j.stepCount.count + (boardUnseen ? 1 : 0) : null, stepSeen: !!j.stepCount?.seen,
    pen: boardUnseen ? { contact: penRow?.contact ?? null, knee: null } : { contact: penRow?.contact ?? (m.contactPen != null ? m.contactPen / 1000 : null), knee: m.penKnee },
    take: boardUnseen ? { contact: null, kneeTD: null, kneeTO: null, angle: null } : { contact: takeC, kneeTD: m.kneeTD, kneeTO: m.kneeTO, angle: m.takeoffAngle },
    ...(boardUnseen ? { boardUnseen } : {}),
    speeds: g ? { third: sp('third'), pen: sp('pen'), take: sp('take') } : null,
    // 1-6 and 6-11 m only from a cone seen at the 6 m mark (ground.js): without one the mark came
    // out 1.8 m off on IMG_4677 (2026-11-14), too loose to split anything
    videoSplits: g?.splits?.s1to6 != null && g?.splits?.s6to11 != null ? { s1to6: g.splits.s1to6, s6to11: g.splits.s6to11 } : null,
    // 5 m (and 10 m) times between neighbouring cones as the video saw the hip pass them
    fiveM: g?.splits?.fiveM?.length ? g.splits.fiveM : null,
    // the cone marks read in the picture (2026-11-21: filmed across the hall the runway's metres
    // can't place the cones), the 5 m card's source whenever any were passed
    marks: ct.error ? null : ct.marks,
    // for the overlay (hud.js): the same moments from the clip's first frame, and each cone's place in
    // the frames around its passing (frame pixels of the server's W)
    overlay: ct.error ? null : { t0, W: result.W ?? null, marks: Object.fromEntries(Object.entries(ct.marks).map(([k, v]) => [k, +(v - t0).toFixed(4)])),
      gates: ct.crossings.map(c => ({ mark: c.mark, at: (c.at ?? []).map(([i, x, y]) => [+((res.ts?.[i] ?? i / j.fps) - t0).toFixed(4), Math.round(x), Math.round(y)]) })) },
    tdT: Number.isInteger(bTD) ? +((tAt(bTD) - t0)).toFixed(4) : null,
    frames: boardUnseen ? { penTD: j.takeoff.td, TD: boardUnseen.td, TO: null } : { penTD: j.pen?.td ?? null, TD: j.takeoff?.td ?? null, TO: j.takeoff?.to ?? null },
    // a flight that lands in the pit: the clip is a jump filmed as a run-up (4 Dec 2026, rb…5566)
    flightS: Number.isInteger(j.landing) && Number.isInteger(j.takeoff?.to) && j.landing > j.takeoff.to ? +((res.ts?.[j.landing] ?? j.landing / j.fps) - (res.ts?.[j.takeoff.to] ?? j.takeoff.to / j.fps)).toFixed(3) : null,
    // with the board unseen the measured steps are one further from it than the analysis counted
    runup: (() => { const R = runupOf(j.runupSteps); return R && boardUnseen ? { ...R, steps: R.steps.map(x => ({ ...x, n: x.n + 1 })) } : R; })(),
  };
}

// The splits shown for a run-up: Freelap's (21-11 and 11-1; Stanley 2026-11-19: Freelap measures
// only those two), with 11-1 divided at 6 m in the proportion the video's cone crossings give.
export function splitsWithVideo(legs, video) {
  const L = (legs ?? []).filter(Number.isFinite);
  if (L.length === 2 && video?.s1to6 > 0 && video?.s6to11 > 0) {
    const r = video.s1to6 / (video.s1to6 + video.s6to11), F = L[1];
    return { ...splitsOf([L[0], F * (1 - r), F * r]), from6: 'video' };
  }
  return splitsOf(L);
}

// The steps of one stretch [a, b] of the video clock: their rate, how many fit its time, and their
// length (the measured ones' mean, else the stretch's speed over the rate, "≈").
export function stretchSteps(L, a, b, v) {
  if (!L || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  const S = L.rows.filter(r => r.rate != null && !r.missing && !r.takeoff && Number.isFinite(r.t1) && (r.t + r.t1) / 2 > a && (r.t + r.t1) / 2 < b);
  if (!S.length) return null;
  const rate = S.length / S.reduce((x, r) => x + 1 / r.rate, 0), lens = S.filter(r => r.measured).map(r => r.length);
  const seen = L.rows[0].t <= a + 0.05;
  const cts = S.map(r => r.contact).filter(x => x > 0);
  return { rate, steps: seen ? Math.round(rate * (b - a)) : null, seen, length: lens.length >= 2 ? lens.reduce((x, y) => x + y, 0) / lens.length : v ? v / rate : null, approx: lens.length < 2, contact: cts.length ? cts.reduce((x, y) => x + y, 0) / cts.length : null };
}
// The steps of one Freelap stretch by the gates' own clock (the rows' zone: '21' = 21-11 m, '11' and
// '6' the two halves of 11-1 m). The cone times read in the picture run about 8 % long across the
// hall, so a window cut by them took in steps from before the stretch: IMG_5155, 21-11 m read
// 4.11 kr/s with the two steps before the gate in it, 4.32 by the gates (3 Dec 2026).
// v: the stretch's speed, secs: its time. → the same fields as stretchSteps, or null under two steps.
export function zoneRows(L, zones, v = null, secs = null) {
  const S = (L?.rows ?? []).filter(r => zones.includes(r.zone) && r.rate != null && !r.missing && !r.takeoff);
  if (S.length < 2) return null;
  const rate = S.length / S.reduce((x, r) => x + 1 / r.rate, 0), lens = S.filter(r => r.measured).map(r => r.length), cts = S.map(r => r.contact).filter(x => x > 0);
  const seen = L.rows.some(r => !r.missing && r.t < S[0].t - 1e-6);
  return { rate, steps: seen && secs > 0 ? Math.round(rate * secs) : null, seen, length: lens.length >= 2 ? lens.reduce((x, y) => x + y, 0) / lens.length : v ? v / rate : null, approx: lens.length < 2,
    contact: cts.length ? cts.reduce((x, y) => x + y, 0) / cts.length : null };
}
export const zonesOf = (to, from, L) => (to === 21 && from === 11 ? ['21'] : to === 11 && from === 6 ? ['11'] : to === 6 && from === 1 ? ['6'] : to === 11 && from === 1 ? ['11', '6'] : null);
export const PICTURE_CUT = 'Úseky sú podľa kužeľov v obraze, približne.';
// The rows of the stretch table (Freelap time, speed, change and the steps in each). The steps go into a
// stretch by the Freelap gates' clock wherever the record has gate times (L.sp: the rows' zones), with
// or without 5 m pieces (4 Dec 2026: the table without pieces still cut by the picture's cone marks,
// about 8 % long across the hall). Only without gate times are they cut by the cones in the picture:
// byPicture then, and the table says so (PICTURE_CUT).
// L: lastSteps (rows with zone, t, t1, rate), s: splitsWithVideo, five: fivePieces, steps / ts: the record's.
export function stretchRows(L, s, five, marks0, steps, ts) {
  const parts = five?.parts ?? [], marks = marks0 ?? {};
  let byPicture = false;
  // the pieces' ends on the gates' clock: back from the 1 m instant (L.t1) by the pieces' Freelap times
  const T = { 1: L?.t1 };
  for (const p of [...parts].reverse()) if (Number.isFinite(T[p.from]) && p.s > 0) T[p.to] = T[p.from] - p.s;
  // the rows' zones where they are the piece itself ('11' is 11-6 only when the gates' 11-1 m is split at 6 m)
  const halves = L?.sp?.s11_6 != null;
  const zoneOk = (to, from) => zonesOf(to, from) && (halves || !((to === 11 && from === 6) || (to === 6 && from === 1)));
  const clock = (to, from, v, secs) => {
    if (!L?.sp) return null;
    const z = zoneOk(to, from) ? zoneRows(L, zonesOf(to, from), v, secs) : null;
    if (z) return z;
    return Number.isFinite(T[to]) && Number.isFinite(T[from]) ? stretchSteps(L, T[to], T[from], v) : null;
  };
  const picture = (a, b, v) => { const st = stretchSteps(L, a, b, v); if (st) byPicture = true; return st; };
  let rows = parts.map((p, i) => ({ label: `${p.to}–${p.from}`, s: p.s, v: p.v, chg: i ? (p.v / parts[i - 1].v - 1) * 100 : null,
    st: clock(p.to, p.from, p.v, p.s) ?? (five.src === 'marks' || Number.isFinite(marks[p.to]) ? picture(marks[p.to], marks[p.from], p.v) : null) }));
  if (!rows.length && s && steps?.length) {
    const fromMarks = Number.isFinite(marks[21]) && Number.isFinite(marks[11]);   // splitSteps cut by the cones read in the picture
    rows = (splitSteps(steps.map((x, i) => ({ ...x, td: i })), ts ?? [], s, marks0) ?? []).map(z => {
      const secs = z.label === '21–11 m' ? s.s21_11 : z.label === '11–6 m' ? s.s11_6 : z.label === '6–1 m' ? s.s6_1 : s.s1_11;
      const [to, from] = z.label.replace(' m', '').split('–').map(Number), v = secs > 0 ? (to - from) / secs : null;
      return { label: z.label.replace(' m', ''), s: secs, v, chg: null, st: clock(to, from, v, secs) ?? (fromMarks ? picture(z.a, z.b, v) : stretchSteps(L, z.a, z.b, v)) };
    });
  }
  return { rows, byPicture };
}

export function initRozbeh({ root, athletes, freelap, getAthlete, roster, inspect, onProgress = () => {}, onChange = () => {}, onDeleted = () => {}, saveClip, loadClip, loadOriginal, dropClip, storePose, loadPose, makePlayer, onAsk = null, legsOf = () => null, onRetype = null }) {
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
  const store = l => { try { localStorage.setItem(KEY, JSON.stringify(l.slice(0, MAX))); } catch { /* storage full or blocked */ } };
  const patch = (id, f) => { const l = load(), x = l.find(r => r.id === id); if (x) { f(x); store(l); } onChange(); return x; };
  const inFlight = new Set();
  const queue = [];
  let running = 0, current = null, player = null;

  const runOf = rec => {
    if (rec.typed?.length) return { legs: rec.typed, typed: true };
    if (rec.noFreelap) return null;
    const all = freelap?.runs?.() ?? [];
    const byKey = rec.runKey ? all.find(r => r.key === rec.runKey) : null;
    if (byKey) return byKey;
    const ups = all.filter(r => r.type === 'rozbeh');
    return pairRun(ups.length ? ups : all, { recordedAt: rec.recordedAt, duration: rec.duration ?? 0 }, rec.who) ?? null;
  };
  // The Freelap stretches the run-up's step lengths are measured on (rozbehNumbers): legsOf is app.js's
  // own (runLegs / runSplit, the same as a jump paired with its run); who ran gives the view term.
  const gatesFor = rec => { const run = runOf(rec), g = run ? legsOf(run) : null; return { legs: g?.legs ?? null, split: g?.split ?? null, sideLam: athletes[rec.who]?.sideLam ?? null }; };
  const runupSig = rec => JSON.stringify([gatesFor(rec), rec.who ?? null]);

  // ---------- upload ----------
  // onRecord(id): called as soon as the run-up has its record, before the clip is stored, so the
  // screen can open at once (2026-12-04)
  async function upload(file, { quiet = false, onRecord = null } = {}) {
    if (!cloudReady()) { onProgress('Najprv ulož prístupový kľúč v nastaveniach.'); return; }
    let info = null;
    try { info = await inspect(file); } catch { onProgress(`Video ${file.name} sa nedá prečítať.`); return; }
    if (info.fps < 100) { onProgress(`${file.name}: video má len ${num(info.fps, 0)} fps, rozbeh potrebuje spomalené (120 fps).`); return; }
    const me = getAthlete();
    // the same clip uploaded again: its record, not a second one (dedupe.js, 2026-12-01)
    const dup = load().find(r => (!r.pending || r.error) && !inFlight.has(r.id) && sameFilm(r.recordedAt, info.recordedAt ?? file.lastModified ?? null));
    if (dup) {
      // the player lets go of the stored clip before it is written over; it plays again once saved
      if (current === dup.id) { player = null; draw(); }
      patch(dup.id, x => { x.uploads = (x.uploads ?? 1) + 1; x.pending = true; x.stage = 'čaká v rade'; x.error = null; x.jobId = null; x.hasClip = false; });
      onChange();
      onRecord?.(dup.id);
      try { await saveClip(dup.id, file); patch(dup.id, x => { x.hasClip = true; }); } catch { /* the upload still goes */ }
      queue.push({ id: dup.id, file, quiet });
      pump();
      return dup.id;
    }
    const id = `rb${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const rec = { id, at: Date.now(), recordedAt: info.recordedAt ?? file.lastModified ?? Date.now(), duration: info.duration ?? null, file: file.name, size: file.size, who: me?.id ?? null, pending: true, stage: 'čaká v rade', jobId: null };
    const l = load(); l.unshift(rec);
    for (const old of l.slice(MAX)) if (old.hasClip) dropClip?.(old.id);
    store(l); onChange();
    onRecord?.(id);
    try { await saveClip(id, file); patch(id, x => { x.hasClip = true; }); } catch { /* the upload still goes */ }
    queue.push({ id, file, quiet });
    pump();
    return id;
  }
  // Every clip goes to the server at once and waits in its queue there (2026-11-19: sent two at a
  // time, three run-ups waited half an hour on a locked phone while the server sat idle).
  function pump() {
    while (running < 8 && queue.length) {
      const job = queue.shift();
      running++;
      run(job).finally(() => { running--; pump(); });
    }
  }
  async function run({ id, file, jobId = null }) {
    if (inFlight.has(id)) return;
    inFlight.add(id);
    const rec0 = load().find(r => r.id === id);
    const me = athletes[rec0?.who] ? { id: rec0.who, ...athletes[rec0.who] } : getAthlete();
    let saved = false;
    const take = result => {
      if (saved || !result) return;
      saved = true;
      const who = result.who?.id in athletes ? result.who.id : me.id, a = athletes[who];
      const r0 = { ...(load().find(x => x.id === id) ?? {}), who }, nums = rozbehNumbers(result, a.sex, a.height, gatesFor(r0));
      storePose?.(id, result).catch(() => {});
      patch(id, x => Object.assign(x, nums.error
        ? { who, pending: false, error: 'Odraz sa vo videu nenašiel. Ťukni a skús znova.', stage: null, hasPose: true, algo: RB_ALGO, srv: SERVER_REV }
        : { who, pending: false, error: null, stage: null, ...nums, runupSig: runupSig(r0), hasPose: true, algo: RB_ALGO, srv: SERVER_REV }));
      if (!nums.error) comment(load().find(x => x.id === id));
    };
    try {
      patch(id, x => { x.stage = jobId ? 'server počíta' : 'posiela sa'; x.error = null; });
      const opts = {
        onJob: j => patch(id, x => { x.jobId = j; x.stage = 'čaká na server'; }),
        onProgress: q => { if (!saved) patch(id, x => { x.stage = q?.stage === 'queued' ? 'čaká na server' : 'server počíta'; }); },
        onResult: ({ result }) => take(result),
      };
      let out;
      if (jobId) out = await resumeCloudJob(jobId, opts);
      else {
        const all = await roster();
        out = await analyzeInCloud(file, { sex: me.sex, name: me.name, height: me.height, history: [], athletes: all, mode: 'rozbeh', ...opts });
      }
      take(out?.result);
      patch(id, x => { x.jobId = null; });
    } catch (e) {
      console.warn('Rozbeh failed', e);
      if (!saved) patch(id, x => { x.pending = false; x.stage = null; x.error = 'Analýza sa nepodarila. Ťukni a skús znova.'; x.jobId = null; x.srv = SERVER_REV; });
    } finally { inFlight.delete(id); }
  }
  // After iOS closed the app: jobs on the server are followed again, clips that never left go now.
  async function resume() {
    for (const r of load().filter(x => x.pending)) {
      if (inFlight.has(r.id)) continue;
      // a job already on the server is followed first: it is the nearest to done
      if (r.jobId && pendingCloudJob(r.jobId)) { queue.unshift({ id: r.id, file: null, jobId: r.jobId }); continue; }
      const file = r.hasClip ? await loadOriginal(r.id) : null;
      if (file) queue.push({ id: r.id, file });
      else patch(r.id, x => { x.pending = false; x.stage = null; x.error = 'Video sa v telefóne nenašlo. Nahraj ho znova.'; });
    }
    pump();
    // read again with today's code from the stored answer (no new upload), one at a time while his
    // finger is off the screen (4 Dec 2026: all of them in one go held the taps for many seconds)
    for (const r of load().filter(x => !x.pending && (x.hasPose || x.error) && (x.algo ?? 1) < RB_ALGO)) {
      await whenIdle();
      const pose = await loadPose?.(r.id).catch(() => null);
      if (!pose) { patch(r.id, x => { x.algo = RB_ALGO; }); continue; }
      const a = athletes[r.who] ?? getAthlete();
      let nums;
      try { nums = rozbehNumbers(pose, a.sex, a.height, gatesFor(r)); } catch { patch(r.id, x => { x.algo = RB_ALGO; }); continue; }
      patch(r.id, x => Object.assign(x, nums.error ? { error: 'Odraz sa vo videu nenašiel. Ťukni a skús znova.', algo: RB_ALGO } : { ...nums, runupSig: runupSig(r), error: null, hasPose: true, algo: RB_ALGO }));
    }
    // a run-up still failed after that goes to the server once more when the server has changed since
    // (SERVER_REV), from its stored clip, while his finger is off the screen: no "Skúsiť znova" to tap
    if (!cloudReady()) return;
    for (const r of load().filter(x => x.error && !x.pending && x.hasClip && (x.srv ?? 0) < SERVER_REV)) {
      await whenIdle();
      if (inFlight.has(r.id) || load().find(x => x.id === r.id)?.pending) continue;
      patch(r.id, x => { x.srv = SERVER_REV; });
      await retry(r.id);
    }
  }
  async function retry(id) {
    const r = load().find(x => x.id === id);
    if (!r || inFlight.has(id) || r.pending) return;
    const file = r.hasClip ? await loadOriginal(id) : null;
    if (!file) { patch(id, x => { x.error = 'Video sa v telefóne nenašlo. Nahraj ho znova.'; }); return; }
    patch(id, x => { x.pending = true; x.error = null; x.stage = 'čaká v rade'; });
    queue.push({ id, file }); pump();
    if (current === id) draw();
  }

  // ---------- list line ----------
  function summary(rec) {
    const name = athletes[rec.who]?.name ?? '';
    const at = rec.recordedAt ?? rec.at;   // when it was filmed, also while waiting or failed (2026-11-29)
    const s = splitsWithVideo(runOf(rec)?.legs, rec.videoSplits);
    // the Freelap time stands on the row at once, while the video is still read
    if (rec.pending || rec.error) return { kind: 'rozbeh', id: rec.id, who: rec.who, at, pending: !!rec.pending, uploads: rec.uploads ?? 1, title: `${name}${name ? ' · ' : ''}rozbeh`, sub: rec.error ? 'nepodarilo sa · ťukni a skús znova' : rec.stage ?? 'analýza beží…', value: rec.error ? '!' : s?.s1_11 != null ? num(s.s1_11, 2) : '…', valueSub: !rec.error && s?.s1_11 != null ? '1–11 m' : '' };
    const n = runOf(rec)?.steps, steps = n ? ` ${n} kr.` : '';
    const sub = [s?.s21_11 != null ? `11–21 ${num(s.s21_11, 2)}` : null, rec.take?.contact != null ? `odraz ${num(rec.take.contact, 3)} s` : null].filter(Boolean).join(' · ');
    return { kind: 'rozbeh', id: rec.id, who: rec.who, at, uploads: rec.uploads ?? 1, title: `${name}${name ? ' · ' : ''}rozbeh${steps}`, sub, value: s?.s1_11 != null ? num(s.s1_11, 2) : '–', valueSub: s?.s1_11 != null ? '1–11 m' : 'bez Freelapu' };
  }

  // ---------- detail ----------
  // The screen in the 0.51.0 look (css/v2.css + css/v2-rozbeh.css), read as an acceleration (Stanley
  // 2026-11-29): the head with the 1-11 m time, the last 21 m drawn to scale with Freelap's pieces and
  // every step's footprint, the blue target card, the video, the take-off tiles, left against right,
  // the steps chart and every step in pairs as the sprint's "Každý krok"; what is secondary in folds.
  // Nothing the old cards showed is gone (the list is in the 0.51.x report).
  const n1 = x => num(x, 1), n2 = x => num(x, 2), ms = x => (Number.isFinite(x) ? String(Math.round(x * 1000)) : '–');
  const kr = n => (n === 1 ? 'krok' : n >= 2 && n < 5 ? 'kroky' : 'krokov');
  const fold = (name, title, small, body, dflt = false) => (body ? `<details class="fold" data-fold="rb-${name}"${foldOpen(`rb-${name}`, dflt) ? ' open' : ''}><summary>${title}${small ? `<small>${small}</small>` : ''}</summary><div class="fold-in">${body}</div></details>` : '');
  const whenOf = t => new Date(t).toLocaleString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
  // the run-up's step lengths stand only when measured on the stretches it has now (typed or paired later: read again)
  const runupNow = rec => (rec.runup && rec.runupSig === runupSig(rec) ? rec.runup : null);

  // Every step of the run-up (2026-11-29: "každý krok vo Freelap dĺžka kroku, kontakt, frekvencia, let"):
  // contact and flight from the video (±1-2 frames), the rate from touchdown to touchdown, the length the
  // sprint's way (steplen.js: body over toe to body over toe, metres from Freelap's stretches) where it
  // reads, else the stretch's Freelap speed x the step time, marked "≈". Before the 21 m cone only time,
  // contact and rate (no metres timed there).
  function lastSteps(rec) {
    const steps = rec.steps ?? [], ts = rec.ts ?? [];
    if (!steps.length) return null;
    const total = runOf(rec)?.steps ?? RUNUP_STEPS, sp = splitsWithVideo(runOf(rec)?.legs, rec.videoSplits);
    const tTake = ts.at(-1);
    const t1 = sp && Number.isFinite(tTake) ? tTake - 1 / (sp.v6_1 ?? sp.v1_11) : null;
    const t6 = t1 != null && sp.s6_1 != null ? t1 - sp.s6_1 : null;
    const t11 = t1 != null ? t1 - (sp.s1_11 ?? NaN) : null;
    const t21 = Number.isFinite(t11) && sp.s21_11 != null ? t11 - sp.s21_11 : null;
    const zoneOf = i => {
      if (!sp || !Number.isFinite(t11)) return tTake - ts[i] <= 1.25 ? 'pen' : 'pre';   // no cone in time: the last 1.25 s as before
      if (ts[i] < t11 - 0.02) return t21 != null && ts[i] >= t21 - 0.02 ? '21' : 'pre';
      return t6 != null && ts[i] >= t6 ? '6' : '11';
    };
    const speedAt = z => (z === 'pre' ? null : z === 'pen' ? (sp ? sp.v6_1 ?? sp.v1_11 : rec.speeds?.pen ?? null) : z === '21' ? sp.v21_11 : z === '11' ? (t6 != null ? sp.v11_6 : sp.v1_11) ?? sp.v1_11 : sp.v6_1 ?? sp.v1_11);
    const tk = takeoffOf(steps, rec.who);
    const R = runupNow(rec), mine = td => (R && Number.isFinite(td) ? R.steps.find(s => !s.gap && s.len != null && Math.abs(s.td - td) <= 3) : null);
    const rows = steps.map((st, i) => {
      const last = i === steps.length - 1, z = zoneOf(i);
      const period = !last && Number.isFinite(ts[i + 1]) ? ts[i + 1] - ts[i] : null;
      const v = speedAt(z), ok = st.contact != null && st.contact >= 0.07 && !st.missing;
      const nu = !last && !st.missing && (z !== 'pre' || !sp) ? mine(st.td) : null;
      const old = period && v ? v * period : null;
      const length = nu ? nu.len : old;
      return { n: total - (steps.length - 1 - i), foot: footOf(i, steps.length, rec.who, tk.foot), contact: ok ? st.contact : null, air: !last && ok ? st.air : null,
        rate: period ? 1 / period : null, length, approx: length != null && (!nu || R.est), measured: !!nu && !R.est, pm: nu?.pm ?? null,
        speed: nu?.v ?? (length != null && period ? length / period : null), takeoff: last, pen: i === steps.length - 2, zone: z, t: ts[i], t1: last ? null : ts[i + 1], missing: !!st.missing, td: Number.isInteger(st.td) ? st.td : null };
    });
    return { total, rows, sp, R, take: tk.foot, footOdd: tk.odd, t1 };
  }
  const SEG = sp => ({
    pre: sp ? ['Pred Freelapom', 'bez dĺžky kroku'] : null,
    21: ['21–11 m', sp ? `${n2(sp.s21_11)} s` : ''],
    11: sp?.s11_6 != null ? ['11–6 m', `${n2(sp.s11_6)} s · ${t10(sp.v11_6)}`] : ['11–1 m', sp ? `${n2(sp.s1_11)} s` : ''],
    6: ['6–1 m', sp?.s6_1 != null ? `${n2(sp.s6_1)} s · ${t10(sp.v6_1)}` : ''],
    pen: sp ? null : ['Posledné kroky', ''],
  });
  // Every step in running order, one row each (4 Dec 2026, Stanley: "prečo tam sú vôbec páry krokov"):
  // the step's number in the 18 and its foot, then the stretch heading inside the table with the
  // stretch's Freelap time and speed and its step rate, so "when is which" reads off one column.
  function stepTable(L, cols) {
    const steps = L.rows.filter(r => !r.missing);
    if (!steps.length) return '';
    const seg = SEG(L.sp), foot = { r: 'P', l: 'Ľ' };
    // a tap on a step's row shows that touchdown in the video (data-rb-seek: its frame)
    const sk = s => (L.seek && s?.td != null ? ` data-rb-seek="${s.td}"` : '');
    const rateOf = z => { const v = steps.filter(r => r.zone === z && r.rate != null && !r.takeoff); return v.length >= 2 ? v.length / v.reduce((x, r) => x + 1 / r.rate, 0) : null; };
    let at = null, out = `<tr><th>krok</th><th>noha</th>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr>`;
    for (const r of steps) {
      if (r.zone !== at && seg[r.zone]) { const rz = rateOf(r.zone); out += `<tr class="grp"><td colspan="${cols.length + 2}">${seg[r.zone][0]}<small>${[seg[r.zone][1], rz ? `${n2(rz)} kr/s` : ''].filter(Boolean).join(' · ')}</small></td></tr>`; }
      at = r.zone;
      out += `<tr${sk(r)}><td>${r.n}</td><td>${foot[r.foot] ?? ''}</td>${cols.map(([, f], k) => `<td${k ? '' : ' class="k"'}>${f(r)}</td>`).join('')}</tr>`;
    }
    return `<table class="gt rb-steps">${out}</table>`;
  }
  // The step rate of every step as a plain picture (4 Dec 2026: "frekvencia strašne ťažko sa číta,
  // neviem kedy je aká"): one dot a step at its number in the run-up, the Freelap stretches as bands
  // with their own rate written in, the board at the right.
  function rateSvg(L) {
    const P = (L?.rows ?? []).filter(r => !r.missing && !r.takeoff && r.rate != null);
    if (P.length < 4) return '';
    const W = 358, H = 170, l = 30, rgt = 12, top = 26, bot = 30, n0 = Math.min(...P.map(r => r.n)), n1 = Math.max(...P.map(r => r.n));
    // the axis in steps of 0.1-1 kr/s so it carries at most 5 lines, whatever the spread
    const vMin = Math.min(...P.map(r => r.rate)), vMax = Math.max(...P.map(r => r.rate));
    const stp = [0.1, 0.2, 0.25, 0.5, 1].find(q => (Math.ceil(vMax / q + 0.5) - Math.floor(vMin / q - 0.5)) <= 4) ?? 1;
    const lo = Math.floor(vMin / stp - 0.5) * stp, hi = Math.ceil(vMax / stp + 0.5) * stp;
    const X = n => (n1 > n0 ? l + ((n - n0) * (W - l - rgt)) / (n1 - n0) : (l + W - rgt) / 2), Y = v => top + ((hi - v) * (H - top - bot)) / (hi - lo);
    const seg = SEG(L.sp), o = [];
    // the stretches as bands: each from its first step to its last, the rate of its steps written above
    const zones = [...new Set(P.map(r => r.zone))];
    zones.forEach((z, i) => {
      const S = P.filter(r => r.zone === z), x0 = X(S[0].n) - 6, x1 = X(S.at(-1).n) + 6, rate = S.length / S.reduce((x, r) => x + 1 / r.rate, 0);
      if (i % 2) o.push(`<rect x="${x0.toFixed(1)}" y="${top - 4}" width="${(x1 - x0).toFixed(1)}" height="${H - top - bot + 8}" rx="8" fill="#f4f4f6"/>`);
      const lab = seg[z]?.[0] ?? '';
      if (x1 - x0 > 44) o.push(`<text x="${((x0 + x1) / 2).toFixed(1)}" y="12" text-anchor="middle" font-size="10" font-weight="700" fill="#8b8b90">${lab.replace(' m', '')} · <tspan fill="#0b0b0c">${n2(rate)}</tspan></text>`);
    });
    for (let v = lo; v <= hi + 1e-9; v += stp) o.push(`<line x1="${l - 2}" x2="${W - rgt}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#ececee"/><text x="0" y="${(Y(v) + 3.5).toFixed(1)}" font-size="10" fill="#8b8b90">${num(v, stp < 0.5 ? 2 : 1).replace(/0$/, '')}</text>`);
    o.push(`<polyline fill="none" stroke="#0b0b0c" stroke-width="2" stroke-linejoin="round" points="${P.map(r => `${X(r.n).toFixed(1)},${Y(r.rate).toFixed(1)}`).join(' ')}"/>`);
    for (const r of P) o.push(r.foot === 'l' ? `<circle cx="${X(r.n).toFixed(1)}" cy="${Y(r.rate).toFixed(1)}" r="3.6" fill="#fff" stroke="#0b0b0c" stroke-width="1.8"/>` : `<circle cx="${X(r.n).toFixed(1)}" cy="${Y(r.rate).toFixed(1)}" r="3.6" fill="#0b0b0c"/>`);
    const every = P.length <= 12 ? 1 : 2;
    P.forEach((r, k) => { if (k % every === 0 || k === P.length - 1) o.push(`<text x="${X(r.n).toFixed(1)}" y="${H - bot + 16}" text-anchor="middle" font-size="10" fill="#8b8b90">${r.n}</text>`); });
    o.push(`<text x="${((l + W - rgt) / 2).toFixed(1)}" y="${H - 2}" text-anchor="middle" font-size="10" fill="#8b8b90">krok v rozbehu → doska</text>`);
    const scrub = scrubAttr(P.map(r => ({ x: X(r.n), ys: [Y(r.rate)], lines: [`krok ${r.n} · ${r.foot === 'l' ? 'ľavá' : 'pravá'}${seg[r.zone]?.[0] ? ` · ${seg[r.zone][0]}` : ''}`,
      `${n2(r.rate)} kr/s`, ...(r.length != null ? [`krok ${r.approx ? '≈' : ''}${n2(r.length)} m`] : []), ...(r.contact > 0 ? [`zem ${Math.round(r.contact * 1000)} ms`] : [])] })));
    return `<div class="curve rb-rate"><div class="plot"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Frekvencia každého kroku"${scrub}>${o.join('')}</svg></div></div>
      <p class="cap">kroky za sekundu · ● z pravej ○ z ľavej · v páse je priemer úseku</p>`;
  }
  // The Freelap pieces of the last 21 m, far to near: 5 m from the cone marks (Freelap's time split by
  // the picture), else the 10 m stretches (11-1 split at 6 m by the video's cone when it saw one).
  function piecesOf(rec, s) {
    const marks = rec.marks ? fiveFromMarks(runOf(rec)?.legs, rec.marks) : [];
    if (marks.length) return marks;
    if (!s) return [];
    return (s.s11_6 != null ? [[11, 21, s.s21_11], [6, 11, s.s11_6], [1, 6, s.s6_1]] : [[11, 21, s.s21_11], [1, 11, s.s1_11]])
      .filter(x => x[2] > 0).map(([from, to, t]) => ({ from, to, s: t, v: (to - from) / t, src: 'freelap' }));
  }
  // The last 21 m to scale: a column per Freelap piece with its time (the fastest tinted), the board at
  // the right, and the steps measured back from the board as footprints at their real spacing
  // (hollow = left, full = right), each with its length where there is room.
  function laneSvg(pieces, L) {
    if (!pieces.length) return null;
    const W = 358, y0 = 22, D = 22, X = d => 8 + ((D - d) * (W - 16)) / D;   // d = metres before the board
    const top = Math.max(...pieces.map(p => p.v)), hi = pieces.length > 1 ? pieces.findIndex(p => p.v === top) : -1;
    // the footprints: the board contact at 0, each measured step back from it
    const P = [{ d: 0, foot: L?.take ?? 'r' }];
    const back = (L?.rows ?? []).filter(r => !r.takeoff).reverse();
    for (const r of back) { if (!r.measured || r.length == null) break; const d = P.at(-1).d + r.length; if (d > D - 0.3) break; P.push({ d, foot: r.foot, len: r.length }); }
    const prints = P.length >= 3, h = prints ? 106 : 60;
    let o = `<defs><clipPath id="rb-lane-c"><rect x="0" y="${y0}" width="${W}" height="${h}" rx="20"/></clipPath></defs>`;
    o += `<g clip-path="url(#rb-lane-c)"><rect x="0" y="${y0}" width="${W}" height="${h}" fill="#f4f4f6"/>`;
    if (hi >= 0) o += `<rect x="${X(pieces[hi].to).toFixed(1)}" y="${y0}" width="${(X(pieces[hi].from) - X(pieces[hi].to)).toFixed(1)}" height="${h}" fill="#e3e9ff"/>`;
    o += `<rect x="${X(1).toFixed(1)}" y="${y0}" width="${(X(0) - X(1)).toFixed(1)}" height="${h}" fill="#fff" opacity=".55"/></g>`;
    o += `<path d="${pieces.map(p => `M${X(p.from).toFixed(1)} ${y0}v${h}`).join('')}" stroke="#fff" stroke-width="2.5"/>`;
    o += `<line x1="${X(0).toFixed(1)}" x2="${X(0).toFixed(1)}" y1="${y0}" y2="${y0 + h}" stroke="#0b0b0c" stroke-width="2.5"/>`;
    o += `<text x="${X(0).toFixed(1)}" y="12" text-anchor="end" font-size="10" font-weight="700" letter-spacing=".6" fill="#8b8b90">doska</text>`;
    pieces.forEach((p, i) => {
      const cx = ((X(p.to) + X(p.from)) / 2).toFixed(1), blue = i === hi, wide = X(p.from) - X(p.to) > 120;
      if (i < pieces.length - 1 || pieces.length < 3 || wide) o += `<text x="${cx}" y="12" text-anchor="middle" font-size="10" font-weight="700" letter-spacing=".6" fill="${blue ? '#2b59ff' : '#8b8b90'}">${p.to}–${p.from} m</text>`;
      else o += `<text x="${(X(p.to) + 3).toFixed(1)}" y="12" font-size="10" font-weight="700" letter-spacing=".6" fill="${blue ? '#2b59ff' : '#8b8b90'}">${p.to}–${p.from}</text>`;
      o += `<text x="${cx}" y="${y0 + 32}" text-anchor="middle" font-size="${wide ? 27 : 22}" font-weight="800" letter-spacing="-.8" fill="${blue ? '#2b59ff' : '#0b0b0c'}">${n2(p.s)}<tspan font-size="11" fill="#8b8b90" letter-spacing="0" dx="1">s</tspan></text>`;
      o += `<text x="${cx}" y="${y0 + h + 16}" text-anchor="middle" font-size="11.5" fill="#8b8b90" font-weight="600">${t10(p.v)}</text>`;
    });
    if (prints) {
      const yy = f => (f === 'l' ? y0 + 58 : y0 + 88), pts = [...P].reverse();
      let g = `<polyline fill="none" stroke="#cfcfd4" stroke-width="1.1" points="${pts.map(p => `${X(p.d).toFixed(1)},${yy(p.foot)}`).join(' ')}"/>`;
      let lastX = 999;
      for (const p of P) {
        if (p.len == null) continue;
        const mx = X(p.d - p.len / 2);
        if (lastX - mx < 21 || mx < 14) continue;   // a number only where it has room; all of them are in the table
        lastX = mx;
        g += `<text x="${mx.toFixed(1)}" y="${y0 + 76}" text-anchor="middle" font-size="8.6" font-weight="${p.foot === 'r' ? 800 : 600}" fill="${p.foot === 'r' ? '#0b0b0c' : '#6b6b70'}" stroke="#f4f4f6" stroke-width="3" paint-order="stroke">${n2(p.len)}</text>`;
      }
      for (const p of pts) { const cx = X(p.d); g += p.foot === 'l' ? `<rect x="${(cx - 5).toFixed(1)}" y="${yy('l') - 3}" width="10" height="6" rx="3" fill="#fff" stroke="#0b0b0c" stroke-width="1.4"/>` : `<rect x="${(cx - 5).toFixed(1)}" y="${yy('r') - 3}" width="10" height="6" rx="3" fill="#0b0b0c"/>`; }
      o += `<g clip-path="url(#rb-lane-c)">${g}</g>`;
    }
    // under the speeds: a line with an arrow while the speed rises, a grey one where it holds
    const sh = speedShape(pieces), yb = y0 + h + 34;
    if (sh) {
      const xa = X(Math.min(D - 0.4, sh.far)) + 2, xe = X(0) - 2, xm = sh.kind === 'rise' ? xe : X(sh.from);
      const lab = (x1, x2, t, c) => (x2 - x1 > 40 ? `<text x="${((x1 + x2) / 2).toFixed(1)}" y="${yb + 15}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${c}">${t}</text>` : '');
      if (xm - xa > 8) o += `<path d="M${xa.toFixed(1)} ${yb}H${(xm - 4).toFixed(1)}m-5 -4l5 4l-5 4" fill="none" stroke="#0b0b0c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${lab(xa, xm, sh.kind === 'rise' ? 'zrýchľuješ až do dosky' : 'zrýchľuješ', '#0b0b0c')}`;
      if (sh.kind !== 'rise') o += `<path d="M${(xm + 4).toFixed(1)} ${yb}H${xe.toFixed(1)}" stroke="#b9b9bf" stroke-width="2" stroke-linecap="round"/>${lab(xm, xe, sh.kind === 'drop' ? `rezerva ${n2(10 / (sh.peak.v - sh.dv) - 10 / sh.peak.v)} s na 10 m` : 'držíš', '#8b8b90')}`;
    }
    // a finger over the lane: each footprint's step, else each piece (scrub.js)
    const pieceAt = d => pieces.find(q => d >= q.from - 1e-6 && d <= q.to + 1e-6);
    const pieceLine = q => (q ? `${q.to}–${q.from} m: ${n2(q.s)} s${q.to - q.from < 9.5 ? ` · ${t10(q.v)}` : ''}` : null);
    const scrub = scrubAttr(prints
      ? P.map((p, k) => ({ x: X(p.d), ys: [p.foot === 'l' ? y0 + 58 : y0 + 88], lines: [k ? `${k}. krok pred doskou · ${p.foot === 'l' ? 'ľavá' : 'pravá'}` : `odraz · ${p.foot === 'l' ? 'ľavá' : 'pravá'}`,
        ...(p.len != null ? [`krok ${n2(p.len)} m`] : []), `${n1(p.d)} m pred doskou`, pieceLine(pieceAt(p.d))].filter(Boolean) }))
      : pieces.map(q => ({ x: (X(q.to) + X(q.from)) / 2, lines: [`${q.to}–${q.from} m`, `${n2(q.s)} s`, ...(q.to - q.from < 9.5 ? [t10(q.v)] : [])] })));
    return { svg: `<svg viewBox="0 0 ${W} ${y0 + h + (sh ? 54 : 22)}" role="img" aria-label="Posledných 21 m: úseky Freelapu a kroky"${scrub}>${o}</svg>`, prints, tint: hi >= 0, n: P.length - 1, shape: sh };
  }
  // The pieces as the sprint's "Desiatky" table: Freelap (time, speed, change) and the steps in each.
  function stretchTable(rec, L, s, five) {
    if (!five.parts.length && !s) return '';
    const { rows, byPicture } = stretchRows(L, s, five, rec.marks, rec.steps, rec.ts);
    if (!rows.length) return '';
    if (s?.s1_11 != null && rows.length > 2) rows.push({ label: '1–11', s: s.s1_11, v: s.v1_11, chg: Number.isFinite(s.keep) ? s.keep * 100 : null, st: null, sum: true });
    const chg = d => (d == null ? '' : `${d >= 0 ? '+' : '−'}${n1(Math.abs(d))}`);
    const anySt = rows.some(r => r.st);
    const body = rows.map(r => `<tr${r.sum ? ' class="rb-total"' : ''}><td>${r.label}</td><td class="k">${n2(r.s)}</td><td>${r.v > 0 ? n2(10 / r.v) : ''}</td><td>${chg(r.chg)}</td>${anySt ? `<td class="gap"></td><td class="k">${r.st?.length != null ? `${r.st.approx ? '≈' : ''}${n2(r.st.length)}` : ''}</td><td>${r.st ? n2(r.st.rate) : ''}</td><td>${r.st?.steps ? `≈${r.st.steps}` : r.st && !r.st.seen ? 'mimo' : ''}</td>` : ''}</tr>`).join('');
    return `<table class="gt wide1 rb-st"><tr><th></th><th class="g" colspan="3">${five.src === 'cones' && !five.parts.some(p => p.src === 'freelap') ? 'Video' : 'Freelap'}</th>${anySt ? '<th class="gap"></th><th class="g" colspan="3">Kroky</th>' : ''}</tr>
      <tr><th>m</th><th>čas s</th><th>na 10 m s</th><th>zmena %</th>${anySt ? '<th class="gap"></th><th>krok m</th><th>kr/s</th><th>počet</th>' : ''}</tr>${body}</table>${anySt && byPicture ? `<p class="note">${PICTURE_CUT}</p>` : ''}`;
  }
  // The Freelap times as typed: the fields of the old card (21-11 and 11-1 m), at the top when the
  // run-up has no time, in "Upraviť rozbeh" when it has.
  const legsForm = (rec, s) => `<div class="rb-form"><div class="rb-legs">${[['21–11 m', 's21_11'], ['11–1 m', 's1_11']].map(([lb, k]) => `<label><span class="lbl">${lb}</span><input class="rb-in" inputmode="decimal" data-rb-leg="${k}" value="${s?.[k] != null ? n2(s[k]) : ''}" placeholder="0,00"></label>`).join('')}</div>
    <p class="note">11–6 a 6–1 rozdelí appka z videa podľa klobúčika 5,2 m od dosky.</p><button class="btn" data-rb-save="${esc(rec.id)}">Uložiť časy</button></div>`;

  function screenHtml(rec) {
    const me = athletes[rec.who], name = esc(me?.name ?? '');
    const run = runOf(rec), s = splitsWithVideo(run?.legs, rec.videoSplits), L = lastSteps(rec);
    const total = run?.steps ?? RUNUP_STEPS, done = !rec.pending && !rec.error;
    // ----- head -----
    const meta = [name, esc(whenOf(rec.recordedAt ?? rec.at)), s ? 'posledných 21 m' : 'bez času z Freelapu'].filter(Boolean).join(' · ');
    const rate6 = (() => { const v = (L?.rows ?? []).filter(r => r.rate != null).slice(-6).map(r => r.rate); return v.length >= 3 ? v.length / v.reduce((x, y) => x + 1 / y, 0) : null; })();
    // Freelap's time at once, while the video is still on its way (4 Dec 2026: "na čas musíš čakať")
    const big = s?.s1_11 != null ? `<div class="big">${n2(s.s1_11)}<small>s</small></div><p class="cap">1–11 m · Freelap${s.s21_11 != null ? ` · 21–11 m ${n2(s.s21_11)} s` : ''}${run?.lap > 0 && run.lap !== s.s1_11 ? ` · spolu ${n2(run.lap)} s` : ''}</p>`
      : !done ? '' : rate6 ? `<div class="big s">${n2(rate6)}<small>kr/s</small></div><p class="cap">posledných ${Math.min(6, L.rows.filter(r => r.rate != null).length)} krokov pred doskou</p>` : '';
    const head = `<header><div class="kick">Rozbeh ${total} krokov</div><div class="meta">${meta}</div>${big}</header>`;
    const video = rec.hasClip ? `<section class="vid"><div class="sp-vbox player" data-rb-clip="${esc(rec.id)}"><p class="note">Načítavam video…</p></div></section>` : '';
    const retype = onRetype && rec.hasClip ? `<button class="btn" data-rb-retype="${esc(rec.id)}">Toto je skok</button>` : '';
    if (!done) {
      // the clip plays while the server reads it (4 Dec 2026: "nevieš si ho najprv ani pozrieť")
      const wait = rec.hasClip ? video : `<section class="vid"><div class="sp-vbox player"><p class="note">Ukladám video…</p></div></section>`;
      return `<div class="v2 v2-rozbeh">${head}${wait}<section class="rb-state" data-rb-state>${rbSteps(rec)}</section>
        <div class="acts">${retype}<button class="btn danger" data-rb-del="${esc(rec.id)}">Zmazať rozbeh</button></div></div>`;
    }
    // ----- the lane, the target card -----
    const five = fivePieces(run?.legs, rec.fiveM, rec.marks ?? null), pieces = s ? piecesOf(rec, s) : [];
    const lane = laneSvg(pieces, L);
    const laneCap = lane ? [lane.prints ? '▭ ľavá &nbsp;▬ pravá' : '', lane.prints ? 'čísla sú dĺžka kroku v metroch' : '', lane.tint ? 'modrý úsek je najrýchlejší' : ''].filter(Boolean).join(' · ') : '';
    const fs = fiveSay(pieces.length >= 2 ? pieces : five.parts, pieces.length >= 2 && rec.marks && pieces.length === 3 ? 'marks' : five.src);
    const keepTxt = Number.isFinite(s?.keep) ? (s.keep >= 0
      ? `Do dosky si zrýchlil o ${n2(Math.abs(s.s11_6 != null ? 10 / s.v6_1 - 10 / s.v11_6 : 10 / s.v1_11 - 10 / s.v21_11))} s na 10 m (${s.s11_6 != null ? 'posledných 5 m' : 'posledných 10 m'} +${n1(s.keep * 100)} %).`
      : `${s.s11_6 != null ? 'Posledných 5 m' : 'Posledných 10 m'} o ${n2(Math.abs(s.s11_6 != null ? 10 / s.v6_1 - 10 / s.v11_6 : 10 / s.v1_11 - 10 / s.v21_11))} s na 10 m pomalšie ako predošlý úsek (−${n1(-s.keep * 100)} %): rýchlosť udržaná až do dosky je cieľ.`) : '';
    const fill = s ? '' : `<div class="fill"><b>Doplň časy z Freelapu</b><p>K tomuto rozbehu sa nenašiel beh z Freelapu. S časmi pribudne dĺžka každého kroku, úseky po 5 m a cieľ.</p>${legsForm(rec, s)}</div>`;
    const cue = cueBoxHtml(rec);
    // ----- take-off tiles -----
    const t = rec.take ?? {};
    const tile = (label, v, unit, sub) => `<div class="t"><i>${label}</i><b>${v}${unit ? `<small>${unit}</small>` : ''}</b>${sub ? `<em>${sub}</em>` : ''}</div>`;
    // with Freelap every speed is Freelap's (2026-11-30); the runway's speeds only without it
    const speedTile = s?.v1_11 != null ? tile('Čas 1–11 m', n2(s.s1_11), 's', 'Freelap')
      : rec.speeds?.pen != null ? tile('Čas na 10 m z videa', n2(10 / rec.speeds.pen), 's', `predposledný · odraz ${rec.speeds.take > 0 ? n2(10 / rec.speeds.take) : '–'} s`) : tile('Rýchlosť', '–', '', 'len keď appka nájde dosku a čiary dráhy');
    const tiles = `<h2 class="h">Odraz <small>krok ${total} na doske</small></h2><div class="tiles">
      ${tile('Na doske', t.contact != null ? num(t.contact, 3) : '–', t.contact != null ? 's' : '', rec.pen?.contact != null ? `predposledný ${num(rec.pen.contact, 3)} s` : '')}
      ${tile('Koleno pri odraze', t.kneeTO != null ? num(t.kneeTO, 0) : '–', t.kneeTO != null ? '°' : '', t.kneeTD != null ? `pri dopade ${num(t.kneeTD, 0)}°` : '')}
      ${tile('Uhol odrazu', t.angle != null ? num(t.angle, 0) : '–', t.angle != null ? '°' : '', t.angle != null ? '' : 'let je príliš krátky')}
      ${speedTile}</div>`;
    // ----- left and right -----
    const R = rhythmOf(rec.steps, rec.ts, rec.who);
    let sides = '';
    if (R) {
      // The lengths come only from the measured steps on Freelap's stretches (2-3 per foot across the hall),
      // the times from every step the video saw (4-5 per foot): the heading says both counts when they differ
      // (4 Dec 2026, rb21: "5 na nohu" stood over a length mean of 3 + 3, on IMG_5158 of 2 + 3).
      const lenOf = f => (L?.rows ?? []).filter(r => r.foot === f && r.measured && !r.takeoff && total - r.n > 3).map(r => r.length);
      const lens = f => { const v = lenOf(f); return v.length >= 2 ? v.reduce((x, y) => x + y, 0) / v.length : null; };
      const ll = lens('l'), rl = lens('r');
      const nl = lenOf('l').length, nr = lenOf('r').length;
      const row = (lv, rv, what, unit, fmt, diff) => {
        if (!Number.isFinite(lv) || !Number.isFinite(rv)) return '';
        const big2 = Math.max(lv, rv), d = rv - lv, eq = fmt(lv) === fmt(rv);
        return `<div class="row"><div class="n"><b>${fmt(lv)}<small>${unit}</small></b><span>${what} · ${eq ? 'rovnako' : `<em>${d > 0 ? 'pravá' : 'ľavá'} +${diff(Math.abs(d))}</em>`}</span><b>${fmt(rv)}<small>${unit}</small></b></div>
          <div class="bars"><div class="a"><u${lv < rv && !eq ? ' class="s"' : ''} style="width:${((100 * lv) / big2).toFixed(1)}%"></u></div><div><u${rv < lv && !eq ? ' class="s"' : ''} style="width:${((100 * rv) / big2).toFixed(1)}%"></u></div></div></div>`;
      };
      const m = x => (Number.isFinite(x) ? Math.round(x * 1000) : NaN);
      const n = Math.min(R.l.n, R.r.n);
      const lenN = Number.isFinite(ll) && Number.isFinite(rl) && (nl !== n || nr !== n) ? ` · dĺžka z ${nl === nr ? nl : `${Math.min(nl, nr)}–${Math.max(nl, nr)}`}` : '';
      sides = R.enough ? `<h2 class="h">Ľavá a pravá <small>${n} na nohu${lenN}</small></h2>
        <div class="lr"><div class="hd"><span>Krok z ľavej</span><span>Krok z pravej</span></div>
          ${row(ll, rl, 'dĺžka', 'm', n2, d => `${Math.round(d * 100)} cm`)}
          ${row(m(R.l.step), m(R.r.step), 'čas kroku', 'ms', String, d => `${d} ms`)}
          ${row(m(R.l.contact), m(R.r.contact), 'na zemi', 'ms', String, d => `${d} ms`)}
          ${row(m(R.l.air), m(R.r.air), 'let po nej', 'ms', String, d => `${d} ms`)}
        </div><p class="say">${esc(rhythmVerdict(R))}</p>` : `<h2 class="h">Ľavá a pravá</h2><p class="say">${esc(rhythmVerdict(R))}</p>`;
    }
    // ----- the chart and the table -----
    const anyMeasured = (L?.rows ?? []).some(r => r.measured);
    const chart = rateSvg(L);
    const shown = L ? L.rows.filter(r => !r.missing).length : 0;
    const stepsCap = `${shown < total ? `posledných ${shown} z ${total}` : `${total}`} ${kr(shown < total ? total : shown)}`;
    const lenCell = r => (r.takeoff ? 'odraz' : r.length != null ? `${r.approx ? '≈' : ''}${n2(r.length)}` : '–');
    const table = L ? stepTable({ ...L, seek: !!rec.hasClip }, [['krok m', lenCell], ['kr/s', r => (r.takeoff || !r.rate ? '' : n2(r.rate))], ['zem', r => ms(r.contact)], ['let', r => (r.takeoff ? '' : ms(r.air))]]) : '';
    const RU = L?.R, pm = RU && !RU.est ? (RU.ref === 'freelap2' ? '±4 cm' : '±7 cm') : null;
    // Left against right on one run-up is not the neighbours' 1-2 cm (4 Dec 2026, rb21): the view term moves
    // it 26-37 cm per unit of lam on these clips, a run-up shows too few steps to read its own lam (own fits
    // 0.06 / 0.64 / 0.42 / -0.19 for Miška, 1.42 / 1.28 / 0.98 for Stanley, which would erase his confirmed
    // ~12 cm), and in the sprints lam ran 0.17-0.63 per clip for one runner (sprint.js MID): +-0.2 x ~30 cm.
    const acc = [anyMeasured ? `krok ${pm}` : (L?.rows ?? []).some(r => r.length != null) ? 'krok ≈ ±5 %' : '', 'zem a let ±10 ms'].filter(Boolean).join(', ');
    const inote = L ? `<details class="inote"><summary>Presnosť: ${acc}. Ťukni pre viac.</summary><div>
        <p>Rozbeh ${total} krokov${run?.steps ? ' (Freelap)' : ''}: ${total} odraz, ${total - 1} predposledný. ${shown < total ? `Na videu je posledných ${shown} krokov. ` : ''}${L.sp ? 'Pred Freelapom (pred 21 m) zem, let a frekvencia, bez dĺžky kroku.' : ''}</p>
        ${anyMeasured ? `<p>Dĺžka kroku ako v šprinte: od chvíle, keď je telo nad špičkou jednej nohy, po chvíľu nad špičkou druhej, a metre medzi nimi z úsekov Freelapu (${RU.ref === 'freelap2' ? 'dva úseky, 21–11 a 11–1 m' : 'jeden úsek 11–1 m'}). Posledný krok na dosku do dotyku na doske. Susedné kroky ±1–2 cm. Rozdiel ľavá a pravá z jedného rozbehu ±6 cm: telefón vidí bežca šikmo a to posúva krok z ľavej a z pravej opačným smerom; priemer z viacerých rozbehov je presnejší.</p>` : ''}
        ${(L.rows ?? []).some(r => r.approx && r.length != null) ? `<p>„≈“: ${L.sp ? 'krok, ktorý sa takto nedal prečítať, je rýchlosť úseku z Freelapu krát čas kroku z videa (±5 %).' : RU?.est ? 'bez Freelapu len posledné kroky z rýchlosti tela vo videu, odhad (±9 cm a viac).' : 'bez Freelapu len z rýchlosti dráhy vo videu, odhad.'}</p>` : ''}
        <p>Zem a let z videa, každý dotyk a odlepenie ±1 snímka (±8 ms) pri 85–87 % krokov; zem a let jedného kroku preto ±10–20 ms, krok z dotyku na dotyk je presnejší a len z neho sa porovnáva rytmus nôh. Kroky sú pomenované od odrazu ${L.take === 'l' ? 'z ľavej' : 'z pravej'} dozadu.</p>
        ${L.footOdd ? '<p>V tomto zázname vyšiel odraz z druhej nohy, než z ktorej skáčeš. Ľavá a pravá sú tu zrejme zamenené, alebo je odraz o jeden dotyk inde: dĺžky ber ako približné.</p>' : ''}</div></details>` : '';
    // ----- folds -----
    const stTab = stretchTable(rec, L, s, five);
    const stretches = stTab || five.why ? `${stTab}${fs.say ? `<p class="say">${esc(fs.say)}</p>` : ''}${keepTxt ? `<p class="say">${esc(keepTxt)}</p>` : ''}
      ${!stTab && five.why ? `<p>${esc(five.why)}</p>` : ''}
      <p class="note">${[fs.from, s?.from6 ? '11–6 a 6–1: čas 11–1 z Freelapu rozdelený podľa prechodu cez kužeľ na 6 m vo videu.' : '', stTab && (L?.rows ?? []).length ? 'Kroky: frekvencia z videa, počet je frekvencia krát čas úseku; dĺžka nameraná ako v tabuľke, „≈“ z rýchlosti úseku a frekvencie.' : ''].filter(Boolean).join(' ')}</p>` : '';
    const editBody = `<p class="lbl">Kto bežal</p><div class="seg">${Object.entries(athletes).map(([id, x]) => `<button type="button" data-rb-who="${esc(id)}"${id === rec.who ? ' class="on"' : ''}>${esc(x.name)}</button>`).join('')}</div>
      ${s ? `<p class="lbl" style="margin-top:16px">Časy z Freelapu</p>${legsForm(rec, s)}` : ''}`;
    const folds = `<div class="folds">
      ${commentHtml(rec)}
      ${fold('target', 'Cieľová rýchlosť', 'čas, tvar krivky', `<div data-rb-target-box>${targetCard(run?.legs, rec.marks ?? null, rec.steps, rec.ts, targetOf(rec), rec.id, shapeOf(rec), seen21(rec))}</div>`)}
      ${fold('stretches', s ? 'Úseky Freelapu' : 'Úseky', five.parts.length ? 'po 5 m, kroky' : 'čas, rýchlosť, kroky', stretches)}
      ${fold('edit', 'Upraviť rozbeh', s ? 'kto, časy' : 'kto', editBody)}</div>`;
    const ask = onAsk && cloudReady() ? `<button class="ask" data-rb-ask="${esc(rec.id)}"><b><span>✦</span>Opýtaj sa Claude na tento rozbeh</b></button>` : '';
    const acts = `<div class="acts">${rec.hasClip ? `<button class="btn" data-rb-burn="${esc(rec.id)}">Uložiť video s overlay do Fotiek</button><button class="btn" data-rb-retry="${esc(rec.id)}">Znovu analyzovať</button>` : ''}${retype}<button class="btn danger" data-rb-del="${esc(rec.id)}">Zmazať rozbeh</button></div>`;
    return `<div class="v2 v2-rozbeh">${head}
      ${lane ? `<div class="lane">${lane.svg}${laneCap ? `<div class="cap">${laneCap}</div>` : ''}</div>` : ''}
      ${fill}${cue}${video}${tiles}${sides}
      ${chart ? `<h2 class="h">Frekvencia <small>${stepsCap}</small></h2>${chart}` : ''}
      ${table ? `<h2 class="h">Každý krok <small>${chart ? 'zem a let v ms' : `${stepsCap} · zem a let v ms`}</small></h2>${table}` : ''}
      ${inote}${ask}${folds}${acts}</div>`;
  }
  // The run-up read again from its stored answer when the stretches its steps were measured on changed
  // (Freelap times typed or paired later, the other athlete chosen): only the step lengths change.
  const rereading = new Set(), reread0 = new Set();
  async function reread(rec) {
    const sig = runupSig(rec);
    if (rereading.has(rec.id) || reread0.has(`${rec.id}|${sig}`)) return;
    rereading.add(rec.id); reread0.add(`${rec.id}|${sig}`);
    try {
      const pose = await loadPose?.(rec.id).catch(() => null);
      if (!pose) return;
      const a = athletes[rec.who] ?? getAthlete(), nums = rozbehNumbers(pose, a.sex, a.height, gatesFor(rec));
      if (nums.error) return;
      patch(rec.id, x => { x.runup = nums.runup; x.runupSig = sig; });
      if (current === rec.id) draw();
    } finally { rereading.delete(rec.id); }
  }

  // The overlay on the video (hud.js): Freelap's clock through the cones, then the board panel. The
  // ring is full for the fastest last 5 m of the athlete's run-ups that day.
  const v61Of = r => { const L = runOf(r)?.legs; const p = fiveFromMarks(L, r.marks); return p.find(x => x.to === 6)?.v ?? (L?.length ? 10 / L.at(-1) : null); };
  function hudTimeline(rec, k = 1) {
    const legs = runOf(rec)?.legs ?? null, ov = rec.overlay ?? null, pieces = fiveFromMarks(legs, rec.marks);
    const day = new Date(rec.at).toDateString();
    const bestV = Math.max(...load().filter(r => r.who === rec.who && new Date(r.at).toDateString() === day && !r.pending && !r.error).map(v61Of).filter(Number.isFinite));
    const p116 = pieces.find(x => x.to === 11 && x.from === 6), p61 = pieces.find(x => x.to === 6 && x.from === 1);
    const d = p116 && p61 ? (p61.v / p116.v - 1) * 100 : null;
    const verdict = d == null ? '' : Math.abs(d) < 1 ? 'drží rýchlosť do dosky' : d > 0 ? `zrýchľuje do dosky +${num(d, 1)} %` : `posledných 5 m −${num(-d, 1)} %`;
    return rozbehTimeline({ legs, pieces, marks: ov?.marks ?? {}, tdT: rec.tdT, contact: rec.take?.contact, verdict, name: athletes[rec.who]?.name ?? '',
      bestV: Number.isFinite(bestV) ? bestV : null, gates: (ov?.gates ?? []).map(g => ({ mark: g.mark, at: g.at.map(([t, x, y]) => [t, x * k, y * k]) })) });
  }
  const TARGET_KEY = who => `jump.rbTarget.${who}`;
  const targetOf = rec => { try { return parseFloat(localStorage.getItem(TARGET_KEY(rec.who))) || null; } catch { return null; } };
  const shapeOf = rec => { try { return localStorage.getItem(`${TARGET_KEY(rec.who)}.shape`) || 'own'; } catch { return 'own'; } };
  // the target fold's body and the blue card, redrawn together when a time or a shape is picked (the video keeps playing)
  // the 21-11 m steps as the stretch table shows them (frequency, measured length, contact)
  const seen21 = rec => { const sp = splitsWithVideo(runOf(rec)?.legs, rec.videoSplits); return zoneRows(lastSteps(rec), ['21'], sp?.v21_11 ?? null, sp?.s21_11 ?? null); };
  const targetHtml = rec => `<div data-rb-target-box>${targetCard(runOf(rec)?.legs, rec.marks ?? null, rec.steps, rec.ts, targetOf(rec), rec.id, shapeOf(rec), seen21(rec))}</div>`;
  const seen11 = rec => { const sp = splitsWithVideo(runOf(rec)?.legs, rec.videoSplits); return zoneRows(lastSteps(rec), ['11', '6'], sp?.v1_11 ?? null, sp?.s1_11 ?? null); };
  const cueBoxHtml = rec => { const L = (runOf(rec)?.legs ?? []).filter(Number.isFinite); if (L.length < 2) return '<div data-rb-cue></div>'; const o = targetOptions(L.at(-1)), t = targetOf(rec);
    // the speed stops rising before the board: what the run-up gives with the last 10 m still gaining
    const reach = reachCueHtml(L, seen11(rec));
    return `<div data-rb-cue>${reach || targetCueHtml(targetPlan(L, rec.marks ?? null, rec.steps, rec.ts, o.includes(t) ? t : o[1], shapeOf(rec), seen21(rec)))}</div>`; };

  // ---------- comment ----------
  // Claude's comment on the run-up (2026-11-19, Stanley: "koment od Clauda že čo je problém"): the
  // numbers go to the server's chat with the run-up rules (server/chat.py RUNUP_SYSTEM), the text is
  // kept on the record and written again when its numbers change (Freelap times added or typed).
  const r2 = x => (Number.isFinite(x) ? +x.toFixed(3) : null);
  function contextOf(rec) {
    const run = runOf(rec), s = splitsWithVideo(run?.legs, rec.videoSplits), L = lastSteps(rec);
    const earlier = load().filter(x => x.who === rec.who && x.id !== rec.id && !x.pending && !x.error).slice(0, 4).map(x => {
      const t = splitsWithVideo(runOf(x)?.legs, x.videoSplits);
      return { den: new Date(x.recordedAt ?? x.at).toLocaleDateString('sk-SK'), s1_11: r2(t?.s1_11), strataNaKonciPct: t?.keep != null ? r2(t.keep * 100) : null, kontaktNaDoske: r2(x.take?.contact) };
    });
    return {
      atlet: athletes[rec.who]?.name ?? null, krokovRozbehu: L?.total ?? RUNUP_STEPS,
      freelap: s ? { s21_11: r2(s.s21_11), s11_6: r2(s.s11_6), s6_1: r2(s.s6_1), s1_11: r2(s.s1_11), v21_11: r2(s.v21_11), v11_6: r2(s.v11_6), v6_1: r2(s.v6_1), v1_11: r2(s.v1_11), zmenaRychlostiNaKonciPct: s.keep != null ? r2(s.keep * 100) : null } : null,
      // values no runner produces are a frame-edge error, not a fault, and never reach the comment
      // (IMG_4658: a 0.025 s flight and 7.5 steps/s on the step into the board from a contact 2-4
      // frames off; the comment built its whole point on them)
      posledneKroky: (L?.rows ?? []).filter(r => r.zone === '11' || r.zone === '6' || r.zone === 'pen').map(r => {
        const okRate = r.rate != null && r.rate >= 3 && r.rate <= 6;
        return { krok: r.n, noha: r.foot === 'r' ? 'pravá' : 'ľavá', zem: r.contact != null && r.contact <= 0.2 ? r2(r.contact) : null,
          let: r.air != null && r.air >= 0.05 && r.air <= 0.25 ? r2(r.air) : null, frekvencia: okRate ? r2(r.rate) : null, dlzka: okRate ? r2(r.length) : null,
          ...(r.takeoff ? { odraz: true } : {}), ...(r.pen ? { predposledny: true } : {}) };
      }),
      povoleneCue: APPROVED_CUES,
      odraz: { kontaktNaDoske: r2(rec.take?.contact), kontaktPredposledny: r2(rec.pen?.contact), kolenoPriDopade: r2(rec.take?.kneeTD), kolenoPriOdraze: r2(rec.take?.kneeTO) },
      predosleRozbehy: earlier,
      // the app's own norms (elite ranges in analysis/metrics.js): the only targets the comment may name
      normy: (() => { const g = athletes[rec.who]?.sex === 'female' ? 'f' : 'm', nr = k => NORMS[k]?.[g] ? { od: NORMS[k][g][0], do: NORMS[k][g][1], jednotka: NORMS[k].unit } : null;
        return { kontaktNaDoskeMs: nr('contactTO'), kontaktPredposlednyMs: nr('contactPen'), kolenoPriOdraze: nr('kneeTO'), kolenoPriDopade: nr('kneeTD') }; })(),
    };
  }
  const commentSig = rec => JSON.stringify([runOf(rec)?.legs ?? null, rec.steps?.length ?? 0, rec.algo ?? 0]);
  const commenting = new Set();
  async function comment(rec) {
    if (!rec || rec.pending || rec.error || commenting.has(rec.id) || !cloudReady()) return;
    const sig = commentSig(rec);
    if (rec.comment?.sig === sig) return;
    commenting.add(rec.id);
    patch(rec.id, x => { x.commentError = null; });
    try {
      const text = await askAboutJump(contextOf(rec), [{ role: 'user', text: 'Napíš krátky komentár k tomuto rozbehu: čo v ňom najviac rozhoduje, ako to vyzerá, ako by to malo byť, a jeden povel.' }], { kind: 'rozbeh' });
      patch(rec.id, x => { x.comment = { text, sig, at: Date.now() }; });
    } catch (e) {
      patch(rec.id, x => { x.commentError = e?.message || 'Komentár sa nepodarilo napísať.'; });
    } finally { commenting.delete(rec.id); onChange(); }
  }
  // Claude's comment as the first fold row, open unless he closed it; none while there is no way to write one
  function commentHtml(rec) {
    const c = rec.comment, fresh = c && c.sig === commentSig(rec);
    if (!c?.text && !rec.commentError && !commenting.has(rec.id) && !cloudReady()) return '<div data-rb-cm></div>';
    const body = c?.text ? `${c.text.split(/\n+/).map(p => `<p class="rb-coach">${esc(p)}</p>`).join('')}${fresh ? '' : '<p class="note">Časy sa zmenili, píšem nový komentár…</p>'}`
      : commenting.has(rec.id) || !rec.commentError ? '<p class="note">◌ Píšem komentár…</p>'
      : `<p class="note">${esc(rec.commentError)}</p><button class="btn" data-rb-comment="${esc(rec.id)}">Skúsiť znova</button>`;
    return `<div data-rb-cm>${fold('comment', 'Komentár', 'Claude', body, true)}</div>`;
  }
  let shownSig = '';
  // what makes the screen draw again: done or not, the clip stored, the Freelap time paired or typed
  const sigOf = r => `${!!r.pending}|${r.error ?? ''}|${(r.typed ?? []).join(',')}|${!!r.hasClip}|${(runOf(r)?.legs ?? []).join(',')}`;
  function draw() {
    const rec = load().find(r => r.id === current);
    if (rec) shownSig = sigOf(rec);
    if (!rec) { root.innerHTML = '<div class="v2 v2-rozbeh"><p class="info"><span>i</span>Rozbeh sa nenašiel.</p></div>'; return; }
    root.innerHTML = screenHtml(rec);
    mountVideo(rec);
    // typed Freelap times or a new reading change the overlay of the video already playing
    if (player?.id === rec.id && player.hud) { player.hud.tl = hudTimeline(rec, player.hud.k); player.p?.player?.refresh?.(); }
    if (!rec.pending && !rec.error && rec.comment?.sig !== commentSig(rec) && !commenting.has(rec.id)) comment(rec);
    // the step lengths measured on other stretches than the run-up has now: read again from the stored answer
    if (!rec.pending && !rec.error && rec.hasPose && rec.runupSig !== runupSig(rec)) reread(rec);
  }
  async function mountVideo(rec) {
    const box = root.querySelector('[data-rb-clip]');
    if (!box) return;
    if (player?.id === rec.id && player.el?.isConnected) return;
    // the same run-up drawn again (its numbers came while the clip was playing): the playing player
    // moves into the new screen and keeps its place, nothing reloads
    if (player?.id === rec.id && player.el && !player.el.isConnected && player.p) {
      box.replaceWith(player.el);
      const src = player.p.player?.src;
      if (player.hud) { player.hud.k = src?.width && rec.overlay?.W ? src.width / rec.overlay.W : player.hud.k; player.hud.tl = hudTimeline(rec, player.hud.k); player.p?.player?.refresh?.(); }
      return;
    }
    // a redraw while the clip loads (the comment, the step lengths read again) puts a new box on the
    // screen: only the box still shown gets the player, or the page's taps went to a detached one (4 Dec)
    const blob = await loadClip(rec.id).catch(() => null);
    if (!box.isConnected) return;
    if (!blob || current !== rec.id) { if (!blob) box.innerHTML = '<p class="note">Video sa v telefóne nenašlo.</p>'; return; }
    if (player?.id === rec.id && player.el?.isConnected) return;
    box.innerHTML = '';
    try {
      const p = await makePlayer(box, blob);
      if (!box.isConnected || current !== rec.id) { p.player?.dispose?.(); return; }
      const src = p.player?.src, k = src?.width && rec.overlay?.W ? src.width / rec.overlay.W : 1;
      const hud = { tl: hudTimeline(rec, k), k };
      if (p.player?.overlays && src) p.player.overlays.push(hudOverlay(t => hud.tl(t), p.player, { W: src.width, H: src.height }));
      player = { id: rec.id, el: box, p, hud };
      // opens at the last steps: the start of the clip is the far, empty run-up
      const at = rec.frames?.penTD ?? rec.frames?.TD;
      if (Number.isFinite(at)) await p.player?.show?.(Math.max(0, at - 90));
    } catch { box.innerHTML = '<p class="note">Video sa nedá prehrať.</p>'; }
  }
  const redrawTarget = rec => { const box = root.querySelector('[data-rb-target-box]'), cue = root.querySelector('[data-rb-cue]'); if (box) box.outerHTML = targetHtml(rec); if (cue) cue.outerHTML = cueBoxHtml(rec); };
  const parse = s => { const v = parseFloat(String(s ?? '').replace(',', '.')); return Number.isFinite(v) && v > 0.3 && v < 3 ? v : null; };
  root.addEventListener('click', e => {
    // a step in the table: the video to a few frames before its touchdown, paused, and scrolled into view
    const sk = e.target.closest('[data-rb-seek]');
    if (sk) {
      const pl = player?.id === current ? player.p?.player : null, f = +sk.dataset.rbSeek;
      if (pl && Number.isFinite(f)) { pl.pause?.(); pl.show(Math.max(0, f - 4)); player.el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }); }
      return;
    }
    const ak = e.target.closest('[data-rb-ask]');
    if (ak && onAsk) { onAsk(ak.dataset.rbAsk); return; }
    const wb = e.target.closest('[data-rb-who]');
    if (wb && current) {
      const rec = load().find(x => x.id === current);
      if (!rec) return;
      const to = wb.dataset.rbWho in athletes ? wb.dataset.rbWho : Object.keys(athletes).find(k => k !== rec.who) ?? rec.who, run = runOf(rec);
      if (to === rec.who) return;
      patch(rec.id, x => { x.who = to; if (run?.key && !run.typed) x.runKey = run.key; });
      if (run?.key && !run.typed) freelap?.setRun?.(run.key, { who: to });
      draw();
      return;
    }
    // the target time: remembered per athlete, only the target card redrawn (the video keeps playing)
    const bn = e.target.closest('[data-rb-burn]');
    if (bn) {
      const rec = load().find(x => x.id === bn.dataset.rbBurn);
      if (rec) loadClip(rec.id).then(blob => { if (!blob) return alert('Video sa v telefóne nenašlo.'); return burnAndSave(bn, blob, hudTimeline(rec, 1), { serverW: rec.overlay?.W ?? null, name: 'rozbeh' }); });
      return;
    }
    const sp = e.target.closest('[data-rb-shape]');
    if (sp) {
      const rec = load().find(x => x.id === sp.dataset.rbTargetRec);
      if (rec) { try { localStorage.setItem(`${TARGET_KEY(rec.who)}.shape`, sp.dataset.rbShape); } catch {} redrawTarget(rec); }
      return;
    }
    const tp = e.target.closest('[data-rb-target]');
    if (tp) {
      const rec = load().find(x => x.id === tp.dataset.rbTargetRec), t = parseFloat(tp.dataset.rbTarget.replace(',', '.'));
      if (rec && t > 0) { try { localStorage.setItem(TARGET_KEY(rec.who), String(t)); } catch {} redrawTarget(rec); }
      return;
    }
    const save = e.target.closest('[data-rb-save]');
    if (save) {
      const v = k => parse(root.querySelector(`[data-rb-leg="${k}"]`)?.value);
      const a = v('s21_11'), c = v('s1_11');
      const legs = c != null ? (a != null ? [a, c] : [c]) : (a != null ? [a] : []);
      patch(save.dataset.rbSave, x => { x.typed = legs.length ? legs : null; });
      draw(); return;
    }
    const cm = e.target.closest('[data-rb-comment]');
    if (cm) { const r = load().find(x => x.id === cm.dataset.rbComment); if (r) { comment(r); onChange(); } return; }
    const ry = e.target.closest('[data-rb-retype]');
    if (ry && onRetype) { const r = load().find(x => x.id === ry.dataset.rbRetype); if (r) onRetype(r); return; }
    const rt = e.target.closest('[data-rb-retry]');
    if (rt) return void retry(rt.dataset.rbRetry);
    const del = e.target.closest('[data-rb-del]');
    if (del) {
      if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.classList.add('armed'); del.textContent = 'Naozaj?'; setTimeout(() => { del.dataset.armed = ''; del.classList.remove('armed'); del.textContent = 'Zmazať rozbeh'; }, 3000); return; }
      const id = del.dataset.rbDel;
      store(load().filter(r => r.id !== id)); dropClip?.(id); current = null; onChange(); onDeleted();
    }
  });

  return {
    upload, resume, retry, summary,
    // a swiped row's Vymazať (app.js)
    remove(id) { const r = load().find(x => x.id === id); if (!r) return; store(load().filter(x => x.id !== id)); if (r.hasClip) dropClip?.(id); if (current === id) current = null; onChange(); },
    // the run-up's numbers for the whole training's chat (session-ctx.js)
    contextOf: id => { const r = load().find(x => x.id === id); try { return r && !r.pending && !r.error ? contextOf(r) : null; } catch { return null; } },
    records: () => load(),
    open(id) { current = id; player = null; draw(); },
    // while it is on its way only the state line changes, so the video keeps playing
    refresh() {
      if (!current || !root.isConnected) return;
      const r = load().find(x => x.id === current);
      if (!r) return;
      const sig = sigOf(r);
      const cm = root.querySelector('[data-rb-cm]');
      if (sig === shownSig && cm && !r.pending && !r.error) { cm.outerHTML = commentHtml(r); return; }
      const line = root.querySelector('[data-rb-state]');
      if (sig === shownSig && r.pending && line) { line.innerHTML = rbSteps(r); return; }
      if (sig !== shownSig) draw();
    },
    busy: () => running > 0 || queue.length > 0,
  };
}
