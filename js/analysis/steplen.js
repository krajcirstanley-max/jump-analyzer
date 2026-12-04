// Step length of a run-up the way the sprint measures it (sprint.js withMid / odometer, 0.50.20-22),
// from the jump's own pose track: no floor tracking, no runway lines.
//
// 1. The instant the body is over the planted toe: a line through (body's x - toe's x) over the frames
//    around the crossing, where it crosses zero. The body point is the hips' midpoint in the sprint and
//    the whole body's centre of mass in the jump (bodyX below says why). Both points are in the same
//    picture, so a phone that follows the jumper cancels; it is read from several frames of the
//    contact, so it is finer than a frame and a touchdown read a frame or two late cannot move it.
//    From one such instant to the next the body travels exactly from one toe to the next: the step's
//    length is the distance run in that time.
//    Two server readings of the same clip (25 clips whose poses differ, 46 pairs, 276 steps, 3 Dec):
//    the step time by these instants repeats to 1.0 ms rms (0.9 cm at 9 m/s), by touchdowns 6.2 ms (5.6 cm).
// 2. The view term: seen from the front-side the planted foot is beside the hips' midline, towards its
//    own hip, and the instant shifts opposite ways for left and right. The foot stands lam x (own hip's
//    x - hips' midpoint x) to its side. A sprint clip reads its own lam from how the left/right pattern
//    of the step times follows the view; a jump clip shows too few steady steps for that (3-5 points:
//    it read 0.85 and 0.9 on two clips of one session), so the runner's usual lam (0.35) stands and the
//    clip only nudges it (ridge 0.03). Checked on Stanley's known left/right difference (the step from
//    the left ~12 cm shorter, sprint.js): at lam 0.35 four sessions read -15.5 / -19.6 / -9.8 / -9.0 cm,
//    one of them filmed from the other side; at lam 0 they read +0.1 / -35.0 / -1.5 / +2.0 cm.
// 3. The distance: the body's travel between two instants from the best reference there is - the
//    Freelap gates (each timed stretch in its own time, the speed changing evenly and without a jump at
//    a gate, the edge speed carried to the board), else one speed measured on the video (estimate, and
//    then only the last three steps: that speed is measured at the penultimate contact).
// 4. The last step ends on the board, where the body slows down before it is over the toe (it pivots
//    over the braking foot). It is read to the board touchdown instead: the time from the body over
//    the penultimate toe to the touchdown frames at the run's speed, plus how far the board toe is
//    ahead of the body in those frames, on the body's own scale (torso + leg = 0.779 of height).
//    Against the board's toe-to-toe on 19 runway clips: -0.8 cm mean, sd 7.8 (by time alone +4.9 cm).
//
// What one phone cannot give: the speed of one step inside a Freelap stretch (the picture's own speed
// per contact scatters 5-7 %), so every length carries the stretch's speed shape as its error (pm).
// Differences between neighbouring steps (left/right, long penultimate / short last) do not: they
// rest on the instants alone and repeat to 1-2 cm.
import { P, has, dist, torsoLength, centreOfMass } from './kinematics.js';

const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };

// rms: the line's misfit, in torso lengths, past which a stance is not read (the foot point jumped).
// Over the last three run-up contacts of 47 stored jumps (141 contacts, 3 Dec) the misfit is 0.004
// at the median and 0.022 at the 95th percentile (1 cm of run); the three contacts whose toe point was
// mistracked read 0.11, 0.15 and 0.18. Any gate from 0.05 to 0.10 gives the same lengths on the jumps;
// a run-up filmed across the hall (torso 30-70 px) has contacts at 0.03-0.09 that still read, and
// their misfit goes into the length's pm (2-8 cm).
// lam0 / ridge: a runner not measured yet and the pull towards it when the clip says little (sprint.js MID).
// near: stances seen at under this share of the clip's best side-on rate stay out of the lam fit.
// even: a step time this far off its neighbours' mean has a missed contact inside.
// tdFrames: the board touchdown frames the last step is read at (0 = the touchdown frame).
// half: the line is fitted this many seconds either side of the crossing (the foot is planted there
// whatever the contact's edges were read as, and the board stance, where the body slows, is not a line).
// sideBack / sideOn / sideRel: without Freelap, among this many last contacts the one nearest the phone
// gives the speed in full when the penultimate's torso is at sideOn of its torso or under (in part
// between that and equal torsos); every contact between adds sideRel to the lengths' relative error.
// noGates: without Freelap only this many last steps get a length.
// rel / base: a length's error (pm, metres) = sqrt((rel x length)^2 + base^2). rel is the reference's
// speed error at one step: two Freelap stretches 1.5 % (one stretch against two on the 20 Nov run-ups:
// lengths within 3 cm), one stretch 3 % (the speed inside 10 m is not seen; 16 steps of IMG_4677 /
// 4676 by the board's scale ran 8.5-9.3 m/s against the stretch's 9.1), the body's scale 4 % (rms
// 3.0 % against Freelap on six side-on jumps, plus the same unseen shape), the board's scale 6 %
// (five clips against Freelap: +4.9, +3.0, -2.4, +3.3, +10.6 %). base: the instants and the view term.
// lamSd: how far the clip's own view term can be from the one used (2026-12-04). A clip's own sums
// are 0.0003-0.002 against ridge 0.03, so a jump's lam is the runner's usual value, but the clip's
// real one moves: sprint.js MID measured Stanley's 0.17-0.63 from clip to clip, and on the 12 jumps of
// 4 Dec the lam that gives each runner's known left/right step difference ran 0.37-0.87 (Stanley) and
// 0.10-0.58 (Miška). A step's length moves by lam x its two instants' view shift x the speed, so a
// step seen from the front-side carries lamSd x |c2 - c1| x speed in its pm (Stanley's far steps:
// up to 13 cm, a left/right difference 10-18 cm). Those steps go over the screen's 0.15 m and are
// hidden rather than shown with a left/right pattern the view can make on its own.
export const STEPLEN = { minPts: 5, half: 0.042, rms: 0.1, lam0: 0.35, ridge: 0.03, near: 0.4, even: 0.3, lamRange: [-0.2, 0.9], tdFrames: [0, 1, 2], tdSlope: [-1, 0, 1, 2, 3], tdJitter: 1.5, tdNear: 3, tdNearPm: 0.3, tdFar: 2, step: [0.15, 0.45],
  sideBack: 5, sideOn: 0.9, sideRel: 0.02, off: 0.08,
  noGates: 3, rel: { freelap2: 0.015, freelap: 0.03, body: 0.04, board: 0.06, video: 0.06 }, base: 0.02, lamSd: 0.2 };
// torso + hip-knee-ankle as a share of standing height (Drillis & Contini 1966; flight.js lastStepByBody)
const BODY_OF_HEIGHT = 0.288 + 0.245 + 0.246;

const hipsX = k => (P(k, 'lhip')[0] + P(k, 'rhip')[0]) / 2;
// The body point that is followed over the toe: the hips' midpoint (what the sprint has), or the whole
// body's centre of mass (sex given). The jump uses the centre of mass: its speed changes only by what
// the ground does to the body, while the hips move against it when the posture changes into the
// take-off (19 runway clips, 3 Dec: the penultimate step by the hips read 2-6 cm longer than by the
// centre of mass on Stanley's jumps, and a line through the hips over the board foot missed twice by 40 cm).
const bodyX = (k, sex) => (sex ? centreOfMass(k, sex)?.[0] ?? NaN : hipsX(k));
const legPx = (k, s) => (has(k, s + 'hip', s + 'knee', s + 'ank') ? dist(P(k, s + 'hip'), P(k, s + 'knee')) + dist(P(k, s + 'knee'), P(k, s + 'ank')) : NaN);
const bodyPx = k => (k && has(k, 'lsho', 'rsho', 'lhip', 'rhip') ? torsoLength(k) + median([legPx(k, 'l'), legPx(k, 'r')]) : NaN);

// One stance { foot, td, to }: t = the instant at lam 0 (clip seconds), c = how far it moves per unit
// of lam (the instant is t - lam x c), k = the hips' rate over the toe in torso lengths per second
// (how side-on the stance was seen), b = that rate in px/s (signed by the run's direction).
export function stanceInstant(track, c, ts, o = STEPLEN, sex = null) {
  const p = [];
  for (let f = c.td; f <= c.to; f++) {
    const k = track[f];
    if (!k || !has(k, 'lhip', 'rhip', c.foot + 'bigtoe')) continue;
    const hx = hipsX(k), x = bodyX(k, sex);
    if (!Number.isFinite(x)) continue;
    p.push([ts[f], x - P(k, c.foot + 'bigtoe')[0], P(k, c.foot + 'hip')[0] - hx, has(k, 'lsho', 'rsho') ? torsoLength(k) : NaN]);
  }
  if (p.length < o.minPts) return null;
  // around the crossing only: the first frame the body is past the toe (in the run's direction)
  const sgn = Math.sign(p.at(-1)[1] - p[0][1]) || 1, z = p.findIndex((q, i) => i > 0 && p[i - 1][1] * sgn < 0 && q[1] * sgn >= 0);
  if (z > 0 && o.half > 0) {
    const tz = p[z][0], near = p.filter(q => Math.abs(q[0] - tz) <= o.half + 1e-6);
    if (near.length >= o.minPts) p.splice(0, p.length, ...near);
  }
  const tb = mean(p.map(q => q[0])), yb = mean(p.map(q => q[1]));
  const b = p.reduce((a, q) => a + (q[0] - tb) * (q[1] - yb), 0) / p.reduce((a, q) => a + (q[0] - tb) ** 2, 0);
  const tor = median(p.map(q => q[3]));
  const rms = Math.sqrt(mean(p.map(q => (q[1] - yb - b * (q[0] - tb)) ** 2))), t = tb - yb / b;
  if (!Number.isFinite(t) || !(tor > 0) || !(rms < o.rms * tor) || !(t > ts[c.td] - 0.03 && t < ts[c.to] + 0.03)) return null;
  return { t, c: median(p.map(q => q[2])) / b, k: Math.abs(b) / tor, b, rms: rms / tor, n: p.length, tor };
}

// The clip's own view term from its stances (in run order, alternating feet): each step time against
// the mean of its neighbours (the trend of an accelerating run-up drops out), signed by foot, is the
// runner's own left/right difference plus lam x the same thing made of c. skipLast: steps at the end
// kept out (the jump's last two). Returns the sums (sprint.js sideFit, v 2) or null.
export function viewFit(inst, { skipLast = 2, o = STEPLEN } = {}) {
  const T = [], D = [];
  for (let i = 0; i + 1 < inst.length; i++) { const ok = inst[i] && inst[i + 1] && !inst[i].gap; T.push(ok ? inst[i + 1].t - inst[i].t : null); D.push(ok ? inst[i + 1].c - inst[i].c : null); }
  const kmax = Math.max(0, ...inst.filter(Boolean).map(x => x.k)), near = i => inst[i] && inst[i].k >= o.near * kmax;
  const xs = [], ys = [];
  for (let i = 1; i + 1 < T.length - skipLast; i++) {
    if (T[i - 1] == null || T[i] == null || T[i + 1] == null) continue;
    const tn = (T[i - 1] + T[i + 1]) / 2;
    if (Math.abs(T[i] - tn) > o.even * tn || !(near(i - 1) && near(i) && near(i + 1) && near(i + 2))) continue;
    const side = i % 2 ? 1 : -1;
    xs.push(side * (D[i] - (D[i - 1] + D[i + 1]) / 2)); ys.push(side * (T[i] - tn));
  }
  if (xs.length < 3) return null;
  const mx = mean(xs), my = mean(ys);
  return { v: 2, n: xs.length, sxx: xs.reduce((a, x) => a + (x - mx) ** 2, 0), sxy: xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) };
}
export const viewLam = (fit, lam0 = STEPLEN.lam0, o = STEPLEN) => Math.max(o.lamRange[0], Math.min(o.lamRange[1], fit ? (fit.sxy + o.ridge * lam0) / (fit.sxx + o.ridge) : lam0));

// Metres run at a clip time, from timed stretches [{ a, b, m }] in run order (a, b = clip seconds at
// the two gates, m = metres between them): every stretch in its own time, the speed changing evenly
// inside each and without a jump at a gate (sprint.js odometer, for stretches of any length). Before
// the first gate and after the last the speed at the edge goes on. One stretch: its mean speed.
export function gateOdometer(windows) {
  const n = windows.length, L = windows.map(w => w.b - w.a), V = windows.map((w, j) => w.m / L[j]);
  const A = [0]; for (let j = 1; j <= n; j++) A.push(2 * V[j - 1] - A[j - 1]);
  const Pq = [], Q = []; for (let j = 1; j <= n; j++) { Pq.push((A[j] - A[j - 1]) / L[j - 1]); Q.push(2 * (j % 2 ? -1 : 1) / L[j - 1]); }
  let num = 0, den = 0; for (let j = 0; j + 1 < n; j++) { num += (Pq[j] - Pq[j + 1]) * (Q[j] - Q[j + 1]); den += (Q[j] - Q[j + 1]) ** 2; }
  const t = n > 1 && den > 0 ? -num / den : V[0];
  const u = A.map((a, j) => a + (j % 2 ? -1 : 1) * t);
  // a wild fit (uneven times): each stretch at its own speed instead
  const wild = u.some((x, j) => { const v = V[Math.min(j, n - 1)], w = V[Math.max(0, j - 1)]; return !(x > 0.7 * Math.min(v, w) && x < 1.3 * Math.max(v, w)); });
  const start = windows.map((_, j) => windows.slice(0, j).reduce((s, w) => s + w.m, 0)), total = start[n - 1] + windows[n - 1].m;
  const X = time => {
    if (time <= windows[0].a) return (wild ? V[0] : u[0]) * (time - windows[0].a);
    if (time >= windows[n - 1].b) return total + (wild ? V[n - 1] : u[n]) * (time - windows[n - 1].b);
    const j = windows.findIndex(w => time < w.b), tau = time - windows[j].a;
    return start[j] + (wild ? V[j] * tau : u[j] * tau + ((u[j + 1] - u[j]) / L[j]) * tau * tau / 2);
  };
  X.edge = wild ? V[n - 1] : u[n]; X.first = wild ? V[0] : u[0]; X.wild = wild;
  return X;
}

// The run-up's contacts in order up to the board contact, alternating feet, with the frames of the
// last three taken from the jump's own key frames (those are the refined ones).
// contacts: every pose contact; takeoff / pen / third: the jump's contacts { foot, td, to }.
export function runupContacts(contacts, takeoff, pen = null, third = null, fps = 120) {
  const T = { foot: takeoff.foot, td: takeoff.td, to: takeoff.to, id: 'take' };
  let cs = (contacts ?? []).filter(c => c.foot && c.to >= c.td && c.td < T.td - 2 && (c.to - c.td + 1) / fps >= 0.07).map(c => ({ foot: c.foot, td: c.td, to: c.to, id: null })).sort((a, b) => a.td - b.td);
  for (const [id, k] of [['pen', pen], ['third', third]]) {
    if (!k || !k.foot) continue;
    const m = cs.filter(c => Math.abs(c.td - k.td) <= 4).sort((a, b) => Math.abs(a.td - k.td) - Math.abs(b.td - k.td))[0];
    if (m) Object.assign(m, { foot: k.foot, td: k.td, to: k.to, id }); else cs.push({ foot: k.foot, td: k.td, to: k.to, id });
  }
  cs.sort((a, b) => a.td - b.td);
  // back from the board: contacts that overlap, or the same foot again within 0.15 s, are one stance
  // read twice (the named one stays, else the longer); the same foot later than that is a missed
  // contact between them, kept so the steps before it still show (runupSteps marks the gap)
  const out = [T];
  for (let i = cs.length - 1; i >= 0; i--) {
    const c = cs[i], nx = out[0];
    const twice = c.to >= nx.td || (c.foot === nx.foot && (nx.td - c.td) / fps < 0.15);
    if (!twice) { out.unshift(c); continue; }
    if (!nx.id && (c.id || c.to - c.td > nx.to - nx.td) && c.to < (out[1]?.td ?? Infinity)) out[0] = c;
  }
  return out;
}

// Every visible step of a run-up, last one first in `n` (1 = the step onto the board).
// track: the smoothed pose; seq: runupContacts(); ts: frame times (s).
// gates: Freelap stretches before the board in run order, [{ from, to, s }] with from / to the metres
// before the take-off line where the chip fires (11 -> 1 for the usual cones at 10.2 and 0.2 m) and s
// the time; or null. speed: { v, from } one speed measured on the video (m/s), used without gates.
// toeToLine: the take-off toe before the line in metres (0 when not known: it only places the gates,
// 0.3 m of it moves a gate by 0.03 s). height: cm, for the last step's body scale. lam0: the runner's
// usual view term. With one gate a `speed` is the check: when the video's own speed at the board is over
// 8 % off the gate's (a short run-up still accelerating through the stretch), the lengths' pm widens
// to that difference. Returns { steps, lam, fit, ref, est, edge } or { steps: [], why }.
// A step: n (1 = onto the board), foot / td / to / id of the contact it starts from, contactMs,
// flightMs, tdStepMs (touchdown to touchdown), stepMs (instant to instant), length (m), pm (m),
// lengthBy 'mid' (instant to instant) | 'board' (the last step) | 'td' (touchdowns, no instant read),
// speed (m/s over the step), ref, gap (a contact was missed: no length).
export function runupSteps(track, seq, ts, { gates = null, speed = null, toeToLine = 0, height = null, sex = null, lam0 = undefined, o = STEPLEN } = {}) {
  if (!seq || seq.length < 2) return { steps: [], why: 'contacts' };
  const inst = seq.map(c => stanceInstant(track, c, ts, o, sex));
  // a gap: the next contact is not the next step (a contact was missed between them)
  seq.forEach((c, i) => { const nx = seq[i + 1]; if (inst[i] && nx) { const dt = ts[nx.td] - ts[c.td]; if (!(dt >= o.step[0] && dt <= o.step[1]) || nx.foot === c.foot) inst[i].gap = true; } });
  const fit = viewFit(inst, { o }), lam = viewLam(fit, lam0, o);
  const at = i => (inst[i] ? inst[i].t - lam * inst[i].c : null);
  const nB = seq.length - 1, tB = at(nB) ?? ts[seq[nB].td] + 0.6 * (ts[seq[nB].to] - ts[seq[nB].td]);
  const dir = Math.sign(inst.filter(Boolean).reduce((s, x) => s + x.b, 0)) || 1;
  // the reference: Freelap gates placed in clip time back from the board, or one speed
  let X = null, ref = null, far = -Infinity, side = null;
  const ref0 = speed?.from ?? 'video';
  const gs = (gates ?? []).filter(g => g && g.s > 0 && g.from > g.to).sort((a, b) => b.from - a.from);
  if (gs.length) {
    const last = gs.at(-1), vLast = (last.from - last.to) / last.s;
    // the hips pass the last gate (last.to metres before the line) this long before they are over the board toe
    const tGate = tB - Math.max(0, last.to - toeToLine) / vLast;
    let b = tGate; const win = [];
    for (let i = gs.length - 1; i >= 0; i--) { win.unshift({ a: b - gs[i].s, b, m: gs[i].from - gs[i].to }); b -= gs[i].s; }
    X = gateOdometer(win); far = win[0].a; ref = gs.length > 1 ? 'freelap2' : 'freelap';
  } else if (speed && speed.v > 3 && speed.v < 13) {
    let v = speed.v;
    // The body's scale holds side-on. A phone that follows the jumper from before the board sees the
    // last contacts from behind: the body is past it and looks smaller again, and the forward motion
    // shrinks with it (22 Nov, six of Stanley's jumps: the penultimate contact read 7.0-7.8 m/s with
    // the torso at 80-95 % of its largest, the contact nearest the phone 8.25-8.48). There the speed
    // is the nearest contact's, and each contact between it and the board adds to the error.
    if (ref0 === 'body' && height > 100) {
      const cand = []; for (let i = nB - 1; i >= Math.max(0, nB - o.sideBack); i--) if (inst[i] && !inst[i].gap) cand.push(i);
      const top = cand.reduce((a, i) => (a == null || inst[i].tor > inst[a].tor ? i : a), null);
      if (top != null && inst[nB - 1] && top !== nB - 1 && inst[nB - 1].tor < inst[top].tor) {
        const c = seq[top], px = median(Array.from({ length: c.to - c.td + 7 }, (_, q) => bodyPx(track[c.td - 3 + q]))) / (BODY_OF_HEIGHT * height / 100);
        const vTop = Math.abs(inst[top].b) / px, share = inst[nB - 1].tor / inst[top].tor;
        // from the penultimate's speed (torso as large) to the nearest contact's (torso at sideOn of it
        // or under), evenly: no jump at a threshold (two readings of IMG_5248 sat at 0.92 and 0.93)
        const w = Math.min(1, (1 - share) / (1 - o.sideOn));
        if (vTop > v && vTop < 12) { v += w * (vTop - v); side = { n: nB - top, share: +share.toFixed(2), w: +w.toFixed(2) }; }
      }
    }
    X = t => v * t; X.edge = v; ref = ref0;
  }
  let rel = (o.rel[ref] ?? o.rel.video) + (side ? o.sideRel * (side.n - 1) * side.w : 0);
  // one stretch only (two show the speed's change themselves), and past 8 %: the body's scale is 3 % rms
  const off = gs.length === 1 && speed?.v > 3 && X.edge > 0 ? Math.abs(speed.v / X.edge - 1) : 0;
  if (off > o.off) rel = Math.max(rel, off);
  // a step's number from the board; a missed contact (the same foot twice, or too long a time) is two
  // steps, so the ones before it keep their true number
  const two = i => { const dt = ts[seq[i + 1].td] - ts[seq[i].td]; return seq[i + 1].foot === seq[i].foot || dt > o.step[1]; };
  const num = []; for (let i = nB - 1, n = 1; i >= 0; i--) { num[i] = n; n += two(i) ? 2 : 1; }
  // the board contact's torso against the largest of the last contacts: under 1 when the jumper is past the phone
  const tors = []; for (let i = nB; i >= Math.max(0, nB - o.sideBack); i--) if (inst[i]) tors.push(inst[i].tor);
  const torB = inst[nB]?.tor ?? median([0, 1, 2, 3].map(q => (track[seq[nB].td + q] && has(track[seq[nB].td + q], 'lsho', 'rsho', 'lhip', 'rhip') ? torsoLength(track[seq[nB].td + q]) : NaN)));
  const behind = tors.length && torB > 0 ? Math.min(1, torB / Math.max(...tors)) : 1;
  const steps = [], dLam = [];
  for (let i = 0; i < nB; i++) {
    const c = seq[i], nx = seq[i + 1], a = inst[i], t1 = at(i), t2 = at(i + 1), n = num[i];
    const tdStep = ts[nx.td] - ts[c.td], gap = !!a?.gap || !(tdStep >= o.step[0] && tdStep <= o.step[1]) || nx.foot === c.foot;
    const st = { n, foot: c.foot, td: c.td, to: c.to, id: c.id ?? null, contactMs: (ts[c.to] - ts[c.td] + (ts[c.td + 1] - ts[c.td])) * 1000, flightMs: (ts[nx.td] - ts[c.to] - (ts[c.td + 1] - ts[c.td])) * 1000, tdStepMs: tdStep * 1000 };
    if (gap) { st.gap = true; steps.push(st); continue; }
    // the step onto the board: the body is over the board toe late in that contact, so its time by the
    // instants runs longer than touchdown to touchdown, and the hybrid below needs only the first instant
    // The instants stand when their step time agrees with the touchdowns' (25 %), or with the steps by
    // the instants around it (a touchdown read 10 frames early moves no instant: IMG_4677, 5th-last step).
    const around = median([i - 2, i - 1, i + 1, i + 2].map(q => (q >= 0 && q + 1 < nB && at(q) != null && at(q + 1) != null && !two(q) ? at(q + 1) - at(q) : NaN)));
    const byMid = t1 != null && t2 != null && (Math.abs(t2 - t1 - tdStep) <= (n === 1 ? 0.45 : 0.25) * tdStep || (n > 1 && Math.abs(t2 - t1 - around) <= 0.2 * around));
    // by touchdowns only when the two contacts look like a runner's (a contact read 10 frames early
    // gave "steps" of 1.44 and 2.40 m on IMG_4677); otherwise the step has its time and no length
    const tdOk = [c, nx].every(q => { const ct = ts[q.to] - ts[q.td]; return ct >= 0.06 && ct <= 0.18; });
    const ta = byMid ? t1 : ts[c.td], dt = byMid ? t2 - t1 : tdStep;
    if (byMid) { st.mid = +t1.toFixed(5); st.stepMs = +(dt * 1000).toFixed(2); }
    if (inst[i]) st.side = +inst[i].k.toFixed(2);
    const timed = X && (gs.length ? ta + dt / 2 >= far - 1e-6 : n <= o.noGates);
    if (timed && (byMid || tdOk)) { st.length = X(ta + dt) - X(ta); st.lengthBy = byMid ? 'mid' : 'td'; st.speed = st.length / dt; st.ref = ref; }
    // the last step: to the board touchdown at the run's speed, then the board toe ahead of the body there
    if (timed && n === 1 && t1 != null && height > 100) {
      // The board toe's place by the run's speed, at one frame after the touchdown. Around the touchdown
      // this reading still moves 1-3 cm a frame (the toe travels on before the foot is planted, then the
      // reading creeps by what the body has slowed), and the touchdown frame itself moves by up to 2-3
      // frames between two server readings. So the last step carries its own slope as error: 1.5 frames
      // of it. A reading that falls from frame to frame is not a planted foot (the toe point is off):
      // there the error is the whole fall. Reading it at "the stillest three frames" instead repeated
      // better (0.6-1.0 cm rms against 1.8 on 29-34 pairs) but moved every last step 3-6 cm longer,
      // by an amount that followed the search range, so it was not taken (24 + 30 Nov, 3 Dec).
      const at1 = d => {
        const f = nx.td + d, k = track[f]; if (f > nx.to - 2 || !k || !has(k, 'lhip', 'rhip', nx.foot + 'bigtoe')) return NaN;
        const px = median([-3, -2, -1, 0, 1, 2, 3].map(q => bodyPx(track[f + q]))) / (BODY_OF_HEIGHT * height / 100);
        const hx = hipsX(k), x = bodyX(k, sex), ahead = ((P(k, nx.foot + 'bigtoe')[0] - x) - lam * (P(k, nx.foot + 'hip')[0] - hx)) * dir;
        return px > 0 && ahead > 0 && Number.isFinite(ahead) ? X(ts[f]) - X(t1) + ahead / px : NaN;
      };
      const ls = o.tdFrames.map(at1).filter(Number.isFinite);
      const G = o.tdSlope.map(at1), inc = G.slice(1).map((v, q) => v - G[q]).filter(Number.isFinite);
      const fall = ls.length > 1 ? ls[0] - ls.at(-1) : 0;
      const tdPm = fall > 0.02 ? Math.max(...ls) - Math.min(...ls) : inc.length ? o.tdJitter * median(inc.map(Math.abs)) : 0.05;
      if (ls.length) {
        if (st.lengthBy === 'mid') st.lengthByTime = +st.length.toFixed(3);
        st.length = median(ls); st.lengthBy = 'board'; st.tdPm = +tdPm.toFixed(3); st.speed = (X(ts[nx.td]) - X(t1)) / (ts[nx.td] - t1); st.ref = ref;
        if (st.mid == null) st.mid = +t1.toFixed(5);
      }
    }
    if (st.length != null) {
      // Touchdowns instead of instants. Over the last three steps the foot lands at another place
      // against the body from contact to contact (long penultimate, short last), so touchdown to
      // touchdown is not toe to toe there: against the instants' reading of the same clip it was
      // 22 / 25 / 28 / 40 cm off (four steps, Miška 24 Nov, 3 Dec) and such a length is not shown
      // (the screen hides any length worse than 0.15 m). Further out the feet land alike and the
      // error is the touchdown frames': two frames of run between two server readings.
      const tdM = st.lengthBy !== 'td' ? 0 : n <= o.tdNear ? o.tdNearPm : o.tdFar * (ts[c.td + 1] - ts[c.td]) * st.speed;
      // seen from behind the board toe's reach ahead of the body (about 0.5 m) shrinks like the torso did
      const reach = st.lengthBy === 'board' && behind < 1 ? (1 - behind) * 0.5 : 0;
      // the two lines' own misfit as metres of run, and the board touchdown frame for the last step
      // (read at the frames 0 / 0-2 / 1-3 after the touchdown it moves 2.5 cm rms on 47 jumps)
      const fitM = st.lengthBy === 'td' ? 0 : Math.hypot(...[inst[i], st.lengthBy === 'mid' ? inst[i + 1] : null].map(q => (q ? (q.rms / q.k) * st.speed : 0)));
      // the view term's own uncertainty (lamSd above): the board step's start instant only, a step
      // between two instants both of them (the board toe's own side shift is left out)
      const viewM = st.lengthBy === 'mid' && inst[i] && inst[i + 1] ? o.lamSd * Math.abs(inst[i + 1].c - inst[i].c) * st.speed
        : st.lengthBy === 'board' && inst[i] ? o.lamSd * Math.abs(inst[i].c) * st.speed : 0;
      if (viewM > 0) st.viewPm = +viewM.toFixed(3);
      if (st.lengthBy === 'mid' && inst[i] && inst[i + 1]) dLam.push([st.foot, -(inst[i + 1].c - inst[i].c) * st.speed]);
      st.pm = +Math.hypot(rel * st.length, o.base, tdM, reach, fitM, viewM, st.lengthBy === 'board' ? Math.max(0.025, st.tdPm ?? 0) : 0).toFixed(3);
      st.length = +st.length.toFixed(3); st.speed = +st.speed.toFixed(3);
    }
    steps.push(st);
  }
  // lrPm: the left/right difference of the step lengths moves with lam too, every left step one way and
  // every right one the other, so it is no smaller than the steps' own pm: lamSd x how much the mean
  // left minus the mean right step changes per unit of lam (null with one foot's steps missing)
  const mean = a => a.reduce((t, x) => t + x, 0) / a.length;
  const dl = f => dLam.filter(q => q[0] === f).map(q => q[1]);
  const lrPm = dl('l').length && dl('r').length ? +(o.lamSd * Math.abs(mean(dl('l')) - mean(dl('r')))).toFixed(3) : null;
  return { steps, lam: +lam.toFixed(2), lrPm, fit, ref, est: !gs.length, side, behind: +behind.toFixed(2), speedOff: off > o.off ? +off.toFixed(3) : null, edge: X?.edge ?? null, far: Number.isFinite(far) ? far : null, tBoard: tB, inst };
}
