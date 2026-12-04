// Foot contacts and the long-jump key frames, from the cleaned keypoint track.
// A foot is on the ground when it sits on the ground line (lowest foot level nearby)
// and has stopped moving vertically. Touchdown is refined to the foot's deceleration
// peak (Handsaker 2016); the jump is the last contact before a long flight.
import { P, has, torsoLength, footLow, centreOfMass, angle3, subFrame, mid } from './kinematics.js';
import { fitParabola } from './flight.js';

export const DEFAULTS = {
  groundTol: 0.12,   // foot within this many torso lengths of the ground line
  maxVy: 2.0,        // and moving vertically slower than this many torso lengths per second
  minContact: 0.04,  // s: shorter "contacts" are noise
  envWindow: 0.15,   // s: half-width of the window that defines the local ground line
  jumpFlight: 0.3,   // s: a flight at least this long is the jump
  slideFrac: 0.35,   // planted foot slides back faster than this share of running speed
  minAccel: 1.0,     // vertical refinement only counts a clear acceleration peak
  jumpRise: 0.6,     // torso lengths the centre of mass rises after the takeoff contact
  riseWindow: 0.35,  // s: window after a contact in which that rise is measured
  landFall: 2.0,     // torso lengths/s: feet must be falling at least this fast before landing
  toShift: -1,       // frames from the toe's upward-acceleration peak to the last frame on the ground
  splitGap: 0.15,    // s: the same foot again sooner than this, with no other step between, is the same stance
};

// Per-foot series over the analysed range: lowest foot point y and torso scale.
function footSeries(track, first, last) {
  const n = last - first + 1;
  const y = { l: new Float64Array(n).fill(NaN), r: new Float64Array(n).fill(NaN) };
  const torso = new Float64Array(n).fill(NaN);
  for (let i = first; i <= last; i++) {
    const kp = track[i];
    if (!kp || !has(kp, 'lsho', 'rsho', 'lhip', 'rhip')) continue;
    torso[i - first] = torsoLength(kp);
    for (const s of ['l', 'r']) { const p = footLow(kp, s); if (p) y[s][i - first] = p[1]; }
  }
  return { y, torso };
}

const deriv = (y, fps) => y.map((v, i) => (i === 0 || i === y.length - 1 ? NaN : ((y[i + 1] - y[i - 1]) * fps) / 2));

// Light smoothing (centred moving average) for derivative signals.
function smoothSeries(y, half) {
  return y.map((_, i) => {
    let s = 0, n = 0;
    for (let j = i - half; j <= i + half; j++) if (j >= 0 && j < y.length && !Number.isNaN(y[j])) { s += y[j]; n++; }
    return n ? s / n : NaN;
  });
}

// Stance from horizontal motion: a planted foot is still in the world, so relative to
// the hips it slides backwards at running speed while the swinging foot moves forwards.
// This survives the camera tilting during the pan, which breaks purely vertical tests.
// Touchdown/toe-off are then refined with the vertical signal where it is clear:
// touchdown = the foot's fall stopping (upward-acceleration peak, Handsaker 2016),
// toe-off = the toe's upward-acceleration peak as it leaves the ground.
export function detectContacts(track, first, last, fps, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const n = last - first + 1;
  const at = (i, name, c) => { const kp = track[i + first]; return kp && has(kp, name) ? P(kp, name)[c] : NaN; };
  const torso = Float64Array.from({ length: n }, (_, i) => {
    const kp = track[i + first];
    return kp && has(kp, 'lsho', 'rsho', 'lhip', 'rhip') ? torsoLength(kp) : NaN;
  });
  const hipX = Float64Array.from({ length: n }, (_, i) => (at(i, 'lhip', 0) + at(i, 'rhip', 0)) / 2);
  const sig = {};
  for (const s of ['l', 'r']) {
    const fx = Float64Array.from({ length: n }, (_, i) => (at(i, s + 'heel', 0) + at(i, s + 'bigtoe', 0)) / 2);
    const rel = smoothSeries(Float64Array.from(fx, (v, i) => v - hipX[i]), 1);
    const relV = deriv(rel, fps).map((v, i) => v / torso[i]);
    const low = Float64Array.from({ length: n }, (_, i) => Math.max(at(i, s + 'heel', 1), at(i, s + 'bigtoe', 1)));
    const toe = smoothSeries(Float64Array.from({ length: n }, (_, i) => at(i, s + 'bigtoe', 1)), 1);
    const lowS = smoothSeries(low, 1);
    sig[s] = { relV, low, ayLow: deriv(deriv(lowS, fps), fps), ayToe: deriv(deriv(toe, fps), fps) };
  }
  // Direction of travel: the nose points the way the athlete runs (side view). Fallback
  // when the face gives no clear answer: the lower (planted) foot slides opposite to it.
  // Only where the athlete is near full size (torso at least 0.6 of its largest): a phone that
  // follows the run from far away sees the face head-on for most of the clip, and there the nose
  // against the ears is noise (2026-11-30: two of 13 jumps read +1 against −1 at the board, and the
  // free leg was then graded as the take-off leg, knee drive −73° and −83°).
  const big = Math.max(0, ...Array.from(torso).filter(Number.isFinite));
  const face = [];
  for (let i = 0; i < n; i++) {
    const kp = track[i + first];
    if (kp && has(kp, 'nose', 'lear', 'rear') && torso[i] >= 0.6 * big) face.push((P(kp, 'nose')[0] - (P(kp, 'lear')[0] + P(kp, 'rear')[0]) / 2) / torso[i]);
  }
  face.sort((a, b) => a - b);
  const faceMed = face.length ? face[face.length >> 1] : 0;
  const votes = [];
  for (let i = 0; i < n; i++) {
    const s = sig.l.low[i] > sig.r.low[i] ? 'l' : 'r';
    if (!Number.isNaN(sig[s].relV[i])) votes.push(Math.sign(sig[s].relV[i]));
  }
  const dir = Math.abs(faceMed) > 0.05 ? Math.sign(faceMed) : -Math.sign(votes.reduce((a, b) => a + b, 0)) || 1;
  // Running speed scale: typical backward slide of the planted foot (torso lengths/s).
  const slides = [];
  for (const s of ['l', 'r']) sig[s].relV.forEach(v => { if (-v * dir > 0) slides.push(-v * dir); });
  slides.sort((a, b) => a - b);
  const vRun = slides[Math.floor(slides.length * 0.8)] || 1;
  const sideOn = vRun > 3; // head-on footage shows little horizontal slide

  const contacts = [];
  for (const s of ['l', 'r']) {
    const { relV, ayLow, ayToe } = sig[s];
    const other = s === 'l' ? 'r' : 'l';
    const on = i => -relV[i] * dir > o.slideFrac * vRun && !(-sig[other].relV[i] * dir > -relV[i] * dir);
    let i = 0;
    while (i < n) {
      if (!sideOn || !on(i)) { i++; continue; }
      let j = i;
      // One frame off inside a stance is the swing foot passing it, not a toe-off: on Stanley's
      // IMG_5166 (2026-11-20, raised take-off plank) its toe point jumped to the passing foot at
      // 995 and 998, and the board contact ended at 995 for a hand-checked 1000.
      for (;;) {
        while (j + 1 < n && on(j + 1)) j++;
        if (j + 2 < n && !on(j + 1) && on(j + 2)) j += 2; else break;
      }
      if ((j - i + 1) / fps >= o.minContact) {
        const peak = (ay, lo, hi) => {
          let k = -1, best = -o.minAccel * vRun * fps * torso[Math.min(n - 1, Math.max(0, i))] / 10;
          for (let t = Math.max(1, lo); t <= Math.min(n - 2, hi); t++) if (ay[t] < best) { best = ay[t]; k = t; }
          return k;
        };
        // The slide starts while the foot is still in the air (it swings back before it
        // lands), so touchdown is searched well inside the window: on IMG_2674 the slide
        // began at 703 but the foot only met its shadow at 713-714 (checked at high zoom).
        const reach = Math.max(4, Math.round(0.5 * (j - i)));
        const tdV = peak(ayLow, i - 3, i + reach);
        const toV = peak(ayToe, j - 5, j + 3);
        const td = tdV >= 0 ? tdV : i;
        let to = toV >= 0 ? toV + o.toShift : j;
        // A toe peak before the touchdown is noise, not a contact of 0 ms (IMG_4676 before the
        // foot-collapse fix: 543-542 on the board); the slide's own end stands instead.
        if (to <= td) to = Math.max(j, td + 1);
        // The trailing leg keeps sliding back after toe-off, so the slide can outlast the
        // contact (IMG_4596: slide to 1019, toe up at 1013). The toe rising well clear of its own
        // level earlier in the stance ends the contact; this only ever shortens it. Within one
        // contact the camera barely tilts, so a local vertical test holds here. The margin is
        // wide because the toe rolls forward through push-off: 0.06 torso cut IMG_2674 by 6 frames, and
        // 0.15 cut the take-offs from a raised plank by 3-5 (IMG_5168, 5169, 2026-11-20).
        const toeY = k => at(k, s + 'bigtoe', 1);
        const base = [];
        for (let k = td + 2; k <= td + Math.floor((to - td) / 2); k++) if (Number.isFinite(toeY(k))) base.push(toeY(k));
        if (base.length >= 3) {
          base.sort((a, b) => a - b);
          const level = base[base.length >> 1], clear = 0.2 * torso[Math.max(0, Math.min(n - 1, td))];
          for (let k = td + Math.ceil(o.minContact * fps); k <= to; k++) {
            if (toeY(k) < level - clear) { to = Math.max(td + 1, k - 1); break; }
          }
        }
        contacts.push({
          foot: s, td: td + first, to: to + first,
          tdAgree: tdV >= 0 && Math.abs(tdV - i) <= 2, toAgree: toV >= 0 && Math.abs(toV - 1 - j) <= 2, toPeak: toV >= 0 && to === toV + o.toShift,
          tdSlide: i + first, toSlide: j + first,
        });
      }
      i = j + 1;
    }
  }
  if (!sideOn) return detectContactsVertical(track, first, last, fps, opts);
  contacts.sort((a, b) => a.td - b.td);
  return mergeSplit(contacts, fps, o).map(c => ({ ...c, dir, contactTime: (c.to - c.td + 1) / fps }));
}

// The run-up's own steps (not the penultimate or the board contact, which the server names and
// hand frames check): their last frame on the ground is the toe's upward-acceleration peak itself,
// not the frame before it. Blind reads of every run-up contact of 29 jumps (2026-11-21): toe-offs
// within a frame 209 -> 241 of 273, the mean error -0.60 -> +0.08 frame. The penultimate and board
// contacts keep toShift (truth.json, read on 3x crops, agrees with it there).
export const APPROACH_TO = 1;
export function approachToeOffs(contacts, keep, fps) {
  // only steps that end before the first kept contact starts (the server's naming passes run this
  // too, and a penultimate contact it has not named yet must not move)
  const before = Math.min(...keep.filter(Boolean).map(k => k.td - 3));
  if (!Number.isFinite(before)) return contacts;
  return contacts.map(c => (c.toPeak && c.to + APPROACH_TO < before ? { ...c, to: c.to + APPROACH_TO, contactTime: (c.to + APPROACH_TO - c.td + 1) / fps } : c));
}

// One stance read as two: the same foot twice in a row with no step of the other foot between and
// under o.splitGap s apart is one contact (blind reads of every run-up contact, 2026-11-21: 12 such
// pairs in 29 jumps, e.g. IMG_1085 l 551-558 + 564-568 where the shoe stood 550-564; the swing foot
// passing it or the pose jumping to it cut the stance). A real missed step is a step time apart.
function mergeSplit(contacts, fps, o) {
  const out = [];
  for (const c of contacts) {
    const p = out.at(-1);
    if (p && p.foot === c.foot && (c.td - p.to - 1) / fps < o.splitGap) { out[out.length - 1] = { ...p, to: Math.max(p.to, c.to), toAgree: c.toAgree, toSlide: c.toSlide, merged: true }; continue; }
    out.push(c);
  }
  return out;
}

// Fallback for head-on footage: ground line + vertical stillness.
export function detectContactsVertical(track, first, last, fps, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const { y, torso } = footSeries(track, first, last);
  const n = last - first + 1;
  const W = Math.max(2, Math.round(o.envWindow * fps));
  const env = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    for (let j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) {
      if (!Number.isNaN(y.l[j])) m = Math.max(m, y.l[j]);
      if (!Number.isNaN(y.r[j])) m = Math.max(m, y.r[j]);
    }
    env[i] = m === -Infinity ? NaN : m;
  }
  const contacts = [];
  for (const s of ['l', 'r']) {
    const vy = deriv(y[s], fps), ay = deriv(vy, fps);
    const on = i => {
      const t = torso[i];
      return !Number.isNaN(y[s][i]) && y[s][i] >= env[i] - o.groundTol * t && Math.abs(vy[i]) < o.maxVy * t;
    };
    let i = 0;
    while (i < n) {
      if (!on(i)) { i++; continue; }
      let j = i;
      // One frame off inside a stance is the swing foot passing it, not a toe-off: on Stanley's
      // IMG_5166 (2026-11-20, raised take-off plank) its toe point jumped to the passing foot at
      // 995 and 998, and the board contact ended at 995 for a hand-checked 1000.
      for (;;) {
        while (j + 1 < n && on(j + 1)) j++;
        if (j + 2 < n && !on(j + 1) && on(j + 2)) j += 2; else break;
      }
      if ((j - i + 1) / fps >= o.minContact) {
        // Touchdown: strongest upward acceleration (the foot's fall being stopped) near the start.
        let td = i, best = Infinity;
        for (let k = Math.max(1, i - 3); k <= Math.min(j, i + 2); k++) if (ay[k] < best) { best = ay[k]; td = k; }
        contacts.push({ foot: s, td: td + first, to: j + first, tdSub: subFrame(ay, td) + first });
      }
      i = j + 1;
    }
  }
  contacts.sort((a, b) => a.td - b.td);
  // Overlapping same-foot runs split by a 1-frame dropout: merge.
  const merged = [];
  for (const c of contacts) {
    const prev = merged.findLast(m => m.foot === c.foot);
    if (prev && c.td - prev.to <= 2) prev.to = Math.max(prev.to, c.to);
    else merged.push({ ...c });
  }
  return merged.map(c => ({ ...c, contactTime: (c.to - c.td + 1) / fps }));
}

// Key frames named from the video itself (on the server, by Claude looking at the frames)
// replace the detected contacts around the jump. Each forced contact takes its foot from the
// detected contact it overlaps most, else from the lower ankle. Detected "contacts" after
// toe-off are leg swing in the air and are dropped. e: { td3, penTD, penTO, TD, TO, landing }.
// takeoffFoot: the athlete's take-off leg ('r' / 'l', from the profile), used when the picture
// itself doesn't decide.
export function withEvents(track, contacts, e, fps, takeoffFoot = null) {
  if (e?.TD == null || e?.TO == null) return contacts;
  const dir = contacts[0]?.dir ?? 1;
  const overlap = (td, to) => {
    let best = null, most = -1;
    for (const c of contacts) { const o = Math.min(c.to, to) - Math.max(c.td, td); if (o > most) { most = o; best = c; } }
    return most >= 0 ? best : null;
  };
  const lower = i => { const kp = track[i]; return kp && has(kp, 'lank', 'rank') ? (P(kp, 'lank')[1] > P(kp, 'rank')[1] ? 'l' : 'r') : null; };
  // The stance leg in the middle of the board contact: the lower ankle and the straighter knee,
  // when both say the same leg. The detected contact's own label lost to it on 2 of 11 jumps of
  // 30 Nov (both take off from the right: label left, the left knee at 34-38° swinging, the right
  // at 135-142° on the board, the right ankle lower), and the free leg was graded as the stance leg.
  const midF = Math.round((e.TD + e.TO) / 2), kp = track[midF];
  const kneeOf = s => (kp && has(kp, s + 'hip', s + 'knee', s + 'ank') ? angle3(P(kp, s + 'hip'), P(kp, s + 'knee'), P(kp, s + 'ank')) : NaN);
  const kl = kneeOf('l'), kr = kneeOf('r'), low = lower(midF);
  const straighter = Math.abs(kl - kr) >= 20 ? (kr > kl ? 'r' : 'l') : null;
  const seen = low && straighter === low ? low : null;
  const foot = seen ?? takeoffFoot ?? overlap(e.TD, e.TO)?.foot ?? low ?? 'l';
  const other = foot === 'l' ? 'r' : 'l';
  const make = (f, td, to, tag) => ({ foot: f, td, to, dir, contactTime: (to - td + 1) / fps, forced: tag });
  const forced = [];
  // The third-last contact's toe-off isn't asked for; the detected contact supplies it.
  // A touchdown set by hand can sit further from the detected one: the nearest contact within 0.15 s.
  const near3 = Math.max(4, Math.round(0.15 * fps));
  const t3 = e.td3 != null ? contacts.filter(c => Math.abs(c.td - e.td3) <= near3 && c.to > e.td3).sort((a, b) => Math.abs(a.td - e.td3) - Math.abs(b.td - e.td3))[0] ?? null : null;
  if (t3) forced.push(make(foot, e.td3, t3.to, 'td3'));
  if (e.penTD != null && e.penTO != null) forced.push(make(other, e.penTD, e.penTO, 'pen'));
  forced.push(make(foot, e.TD, e.TO, 'TO'));
  const start = forced[0].td;
  return [...contacts.filter(c => c.to < start - 1), ...forced];
}

// Labels the key frames of the jump. The takeoff is the first contact after which the
// centre of mass rises well above running height (approach steps barely move it);
// "contacts" while the body is airborne are leg swing, not ground, and are dropped.
// Landing is the feet's sharp stop in the sand after the peak of the flight.
export function keyFrames(track, contacts, fps, sex = 'male', opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const N = track.length;
  const com = Array.from({ length: N }, (_, i) => (track[i] ? centreOfMass(track[i], sex) : null));
  const torso = i => (track[i] && has(track[i], 'lsho', 'rsho', 'lhip', 'rhip') ? torsoLength(track[i]) : NaN);
  const comY = i => com[i]?.[1] ?? NaN;

  // Rise of the centre of mass after a contact, in torso lengths (image y points down).
  // Measured only up to the next contact, so a step before the jump isn't credited
  // with the jump's rise.
  const rise = (c, k) => {
    const next = contacts.slice(k + 1).find(d => d.td > c.to);
    const end = Math.min(N - 1, c.to + Math.round(o.riseWindow * fps), next ? next.td : Infinity);
    let top = Infinity;
    for (let i = c.to + 1; i <= end; i++) if (comY(i) < top) top = comY(i);
    return (comY(c.td) - top) / torso(c.td);
  };
  // A run-up (Rozbeh) with no named take-off: a run-through barely rises, so the board is also the
  // first contact followed by a flight 1.6 times the run-up's usual one (2026-11-21, eight run-ups
  // filmed across the hall: the run-through IMG_5155 rose 0.01 torso and flew 25 frames against 14;
  // the rise rule alone picked a step 3 s early there and a sand step on two others).
  const flightAfter = k => { const n = contacts.slice(k + 1).find(d => d.td > contacts[k].to); return n ? n.td - contacts[k].to - 1 : NaN; };
  const longFlight = k => {
    if (!o.runup || k < 4) return false;
    // against the last 8 flights: the run-up's rhythm changes from the start (IMG_4656: a 76-frame gap
    // before the second step pulled the median of every flight up to 16, the board's 25 fell short)
    const f = contacts.slice(Math.max(0, k - 8), k).map((_, j) => flightAfter(Math.max(0, k - 8) + j)).filter(Number.isFinite).sort((a, b) => a - b);
    return f.length >= 4 && flightAfter(k) >= 1.6 * f[f.length >> 1];
  };
  // ... and only where the athlete is near full size: far up the run-up (torso 25-40 px against 64-78
  // at the board, IMG_5155 and 5158) the pose's noise alone rose 0.76-0.86 torso after a step.
  const big = Math.max(...contacts.map(c => torso(c.td)).filter(Number.isFinite));
  const nearSize = c => !o.runup || !(big > 0) || torso(c.td) >= 0.7 * big;
  // A jump with no named take-off: the board is near full size (2026-12-04, Stanley 13:53: a step at
  // 786-792, far up the runway at a third of the board's size, rose like a jump in the pose's noise; the
  // board was 929-947). Not by the foot: a profile naming the other leg leaves the picture's reading.
  const jumpOk = c => o.runup || !(big > 0) || torso(c.td) >= 0.6 * big;
  let ti = o.events ? contacts.findIndex(c => c.forced === 'TO') : contacts.findIndex((c, k) => nearSize(c) && jumpOk(c) && (rise(c, k) >= o.jumpRise || longFlight(k)));
  if (ti < 0) return { error: 'No takeoff found: the body never rises like a jump.', contacts };
  // A run-up ending in a pop-up into the sand: the board, then a step too long (the flight), then one
  // too short (the landing and the first run-out step), and the rise rule fires on the sand step after
  // (2026-12-04, Miška's rb…155: board 761 by eye, flight to about 806, the sand step 824 picked; the
  // steps then read 5,00 / 2,79 / 6,32 kr/s against 3,9 for the run-up). Against the run-up's own
  // touchdown-to-touchdown period, the pair is ≥ 1.25 and ≤ 0.8 of it; a step by step run-up never is.
  if (o.runup && !o.events && ti >= 8) {
    const td = k => contacts[k].td;
    const per = Array.from({ length: 6 }, (_, j) => td(ti - 2 - j) - td(ti - 3 - j)).sort((a, b) => a - b);
    const P = (per[2] + per[3]) / 2;
    if (td(ti - 1) - td(ti - 2) >= 1.25 * P && td(ti) - td(ti - 1) <= 0.8 * P && nearSize(contacts[ti - 2])) ti -= 2;
  }
  const takeoff = contacts[ti];
  const approach = contacts.slice(0, ti).filter(c => c.to < takeoff.td);
  const pen = approach.at(-1), third = approach.at(-2);
  const s = takeoff.foot;

  // Max knee flexion of the takeoff leg during the takeoff contact.
  const knee = [];
  for (let i = takeoff.td; i <= takeoff.to; i++) {
    const kp = track[i];
    knee.push(kp && has(kp, s + 'hip', s + 'knee', s + 'ank') ? angle3(P(kp, s + 'hip'), P(kp, s + 'knee'), P(kp, s + 'ank')) : NaN);
  }
  // The free leg crossing the stance knee can make the knee point jump for a frame (IMG_4596:
  // 86° at 1006 between 130° and 141°). A frame more than 10° off the median of its five
  // neighbours is such a jump and can't be the minimum; the others compete as measured.
  const med5 = knee.map((_, k) => {
    const w = knee.slice(Math.max(0, k - 2), k + 3).filter(Number.isFinite).sort((a, b) => a - b);
    return w.length ? w[w.length >> 1] : NaN;
  });
  const real = knee.map((v, k) => (Math.abs(v - med5[k]) <= 10 ? v : NaN));
  let kmin = 0;
  real.forEach((v, k) => { if (v < real[kmin] || Number.isNaN(real[kmin])) kmin = k; });

  // Apex: highest centre of mass in the flight.
  // Before a known landing: after it the athlete gets up, and with the phone tilting the centre
  // of mass can then look higher than in the flight (IMG_4594: "apex" 577, landing 512).
  const searchEnd = Math.min(N - 1, takeoff.to + Math.round(1.2 * fps), o.events?.landing != null ? o.events.landing - 1 : Infinity);
  let apex = null;
  for (let i = takeoff.to + 1; i <= searchEnd; i++) if (!Number.isNaN(comY(i)) && (apex == null || comY(i) < comY(apex))) apex = i;

  // Landing: after the apex, the lowest foot point is falling and then stops sharply
  // (largest upward-acceleration peak of the falling foot) - heels hitting the sand.
  // A landing named from the frames (Claude, on the server) is only where to look: it came 5-7
  // frames late on Miška's jump (2026-11-14 22:40: 624, heels stopped in the sand at 617-619, she
  // was already sitting, knee 36°, reach 0.17 m), and every landing number was read there. The
  // pose decides within 0.12 s before to 0.05 s after it; with no clear stop there it stands.
  let named = o.events?.landing ?? null;
  // Where gravity puts the landing (2026-11-16): the time to the apex comes from the first 0.45 s
  // of the flight, which is always in the air and needs no scale (rise = g·t²/2), and the fall
  // goes from the apex to a third of the athlete's height below the take-off. Checked by eye on
  // five 5 cm box jumps: 801/800, 729/733, 629/627, 787/789, and 962 for 973. The pose's own
  // search had come 20-27 frames off on three of them (a panning, tilting phone moves the
  // centre of mass in the image), and Claude's sand frame was 22 frames early on IMG_4954.
  const physLanding = (() => {
    const t = [], y = [];
    for (let i = takeoff.to + 3; i <= Math.min(N - 1, takeoff.to + Math.round(0.45 * fps)); i++) {
      const v = comY(i); if (Number.isFinite(v)) { t.push((i - takeoff.to) / fps); y.push(v); }
    }
    if (t.length < 0.3 * fps) return null;
    const f = fitParabola(t, y), tUp = -f.b / (2 * f.a), pxPerM = (2 * f.a) / 9.81;
    if (!(f.a > 0 && tUp > 0.08 && tUp < 0.4 && f.rms < 0.03 * pxPerM)) return null;
    const drop = 0.33 * ((o.height ?? (sex === 'female' ? 168 : 180)) / 100);
    const L = takeoff.to + Math.round((tUp + Math.sqrt(tUp * tUp + (2 * drop) / 9.81)) * fps);
    // A landing the video doesn't show stays unknown (IMG_4390: 0.27 s of flight seen).
    return L < N && com[L] ? L : null;
  })();
  // 0.15 s: IMG_4954's sand frame was 0.19 s early; on IMG_4676 (body moving away from the phone,
  // so the image arc is biased) gravity said 633, the sand frame 649 and the feet stopped at 644
  // for about 640 by eye, so a server frame within 0.15 s still decides where to look.
  const near = Math.round(0.15 * fps);
  // A sand frame from the server that gravity can't reach is dropped. With no sand frame, the
  // feet's stop counts only within 0.05 s of gravity's frame, which stands otherwise: searched
  // 0.1 s wide it picked 952 for 973 on IMG_4951; IMG_2674's clean stop (838) is 2 frames off.
  // Claude's sand frame, when wrong, has been early (IMG_4954 778 for 800, a rerun of IMG_4677 780
  // for 799: feet over the sand before they touch it), and gravity's frame was never more than 2
  // frames late on 11 checked jumps (up to 13 early), so the frame may sit 0.1 s before gravity's.
  // A run-through comes down on one foot and runs on: gravity's landing (a fall to a third of the
  // height below the take-off) and the feet's stop belong to a full jump. There the first touch of
  // the sand is the landing (2026-11-19, Miška's IMG_1084: sand 1067, moved to 1105 in the running
  // out, and the flight fit over it gave a 4.5° take-off for about 17°).
  const popUp = o.events?.kind === 'runthrough' && named != null;
  // 0.075 s, not 0.1 (2026-12-04, Miška 14:43: sand 934, gravity 946, by eye 946-948 with her still in the
  // air at 943; kept at 0.1 s, the feet's stop searched before 934 found the tuck at 923 and the flight
  // showed 0,39 s for 0,58 s). Right sand frames sat at most 6 frames before gravity's (IMG_5163 765/771).
  if (!popUp && named != null && physLanding != null && (named < physLanding - Math.round(0.075 * fps) || named > physLanding + near)) named = null;
  let landing = named ?? physLanding;
  const tight = Math.round(0.05 * fps);
  if (apex != null && !popUp) {
    const low = i => { const kp = track[i]; if (!kp) return NaN; const a = footLow(kp, 'l'), b = footLow(kp, 'r'); return Math.max(a?.[1] ?? -Infinity, b?.[1] ?? -Infinity); };
    const ys = [];
    for (let i = apex; i <= Math.min(N - 1, apex + Math.round(0.8 * fps)); i++) ys.push(low(i));
    const v = ys.map((_, k) => (k === 0 || k === ys.length - 1 ? NaN : ((ys[k + 1] - ys[k - 1]) * fps) / 2));
    let best = 0, found = null;
    // Not before the centre of mass is back down to its takeoff height: earlier, the feet
    // "stop" when the athlete tucks them up in the air (IMG_4596: 1065 instead of ~1100).
    let back = 0;
    while (back < ys.length && !(comY(apex + back) >= comY(takeoff.to))) back++;
    const lo = named != null ? named - Math.round(0.12 * fps) : physLanding != null ? physLanding - tight : -Infinity;
    const hi = named != null ? named + Math.round(0.05 * fps) : physLanding != null ? physLanding + tight : Infinity;
    for (let k = Math.max(2, back); k < ys.length - 2; k++) {
      if (apex + k < lo || apex + k > hi) continue;
      const stop = v[k - 2] - v[k + 2]; // downward speed lost over 4 frames
      if (v[k - 2] > o.landFall * torso(apex + k) && stop > best) { best = stop; found = apex + k; }
    }
    if (found != null) landing = found;
  }
  // A landing frame set by hand on the replay wins over every rule above.
  if (Number.isInteger(o.events?.landHand) && o.events.landHand > takeoff.to) landing = o.events.landHand;

  // Lowest centre of mass over the last two contacts (penultimate lowering).
  let lowCom = null;
  if (pen) for (let i = pen.td; i <= takeoff.to; i++) if (!Number.isNaN(comY(i)) && (lowCom == null || comY(i) > comY(lowCom))) lowCom = i;

  const kf = [
    third && { id: 'td3', label: '3rd-last touchdown', frame: third.td },
    pen && { id: 'penTD', label: 'Penultimate touchdown', frame: pen.td },
    pen && { id: 'penTO', label: 'Penultimate toe-off', frame: pen.to },
    { id: 'TD', label: 'Takeoff touchdown', frame: takeoff.td },
    { id: 'maxFlex', label: 'Max knee flexion', frame: takeoff.td + kmin, sub: takeoff.td + subFrame(knee, kmin) },
    { id: 'TO', label: 'Toe-off', frame: takeoff.to },
    apex != null && { id: 'apex', label: 'Peak height', frame: apex },
    landing != null && { id: 'land', label: 'Landing', frame: landing },
  ].filter(Boolean);
  return { takeoff, pen, third, approach, landing, apex, lowCom, takeoffFoot: s, keyFrames: kf, contacts, com };
}

export { mid };
