// Run-up step count: every foot contact from the first step after the start up to and including
// the board, the way Stanley counts it (2026-11-12): the run-in or skip onto the mark is not
// counted, and the count is always even.
//
// Signal: which foot is lower in the picture. While one foot is on the ground the other is up,
// and the lower one changes once per step. That holds side-on and also head-on, far down the
// runway, where the side-on contact detector sees nothing. Measured in torso lengths, so it
// doesn't care how big the athlete is.
//
// Walking back from the board, phases count as long as they alternate feet at a running rhythm.
// Checked against Stanley's own counts (2026-11-12): IMG_4677 14, IMG_4594 8, IMG_4596 10,
// IMG_2674 10, IMG_4676 14.
//  - The run-in onto the mark is often in the same rhythm (IMG_4596, IMG_2674, IMG_4676: 4-5 jog
//    steps), so the mark is found by the feet lifting: low in the run-in, high from the mark.
//  - A slow contact (walking in, IMG_4594) or a quick one on the take-off foot is the mark.
//  - No mark contact in view (the far start of IMG_4677 is unreadable: four steps where the feet
//    never come apart in the picture), the first tracked frame, or a hole that breaks the
//    rhythm: start not seen, and the card gives the range the whole run-up can be.
import { has, torsoLength, footLow } from './kinematics.js';

export const STEP = {
  lowGap: 0.2,     // torso lengths one foot must sit below the other
  merge: 0.12,     // s: same-foot phases closer than this are one contact
  minStep: 0.17,   // s: faster than this is a skip or a hop, not a run-up step
  maxStep: 0.45,   // s: slower than this is walking in
  hole: 0.15,      // s: missing track longer than this breaks the count
  max: 18,         // steps: "nikdy nechodíme viac ako 18 krokov" (Stanley, 2026-11-12), both athletes
  blip: 0.08,      // s: a lower-foot phase shorter than this is pose noise, not a contact
  runInPeak: 0.8,  // torso lengths: mean foot gap of a run-in stays under this (0.5-0.7 on our clips)
  runInGap: 0.4,   // torso lengths: the run-up from the mark lifts the feet at least this much more
  markPeak: 1.0,   // torso lengths: the first phase this high is the mark contact
  lateStart: 0.1,  // s: a phase starting this soon after the track does may be cut by it (a step is 0.22-0.33)
  cutPeak: 0.35,   // torso lengths: a one-frame phase at a gap in the track counts only this far apart
};

// Phases of one foot being clearly lower, up to the board touchdown.
export function lowFootPhases(track, from, to, fps, o = STEP) {
  const out = [];
  let cur = null, lastSeen = null;
  for (let i = from; i <= to; i++) {
    const kp = track[i];
    if (!kp || !has(kp, 'lsho', 'rsho', 'lhip', 'rhip')) continue;
    const l = footLow(kp, 'l'), r = footLow(kp, 'r');
    if (!l || !r) continue;
    // Missing frames make the phase edges next to them unreliable (cut), and a long run of them
    // could hide a step.
    const gap = lastSeen != null ? i - lastSeen - 1 : 0, hole = gap > o.hole * fps;
    if (gap > 1 && cur) cur.cutAfter = true;
    lastSeen = i;
    const g = (l[1] - r[1]) / torsoLength(kp);
    if (!(Math.abs(g) >= o.lowGap)) continue;
    const foot = g > 0 ? 'l' : 'r';
    if (cur && !hole && cur.foot === foot && i - cur.b <= o.merge * fps) { cur.b = i; cur.peak = Math.max(cur.peak, Math.abs(g)); }
    else { cur = { foot, a: i, b: i, peak: Math.abs(g), holeBefore: hole, cutBefore: gap > 1 }; out.push(cur); }
  }
  return out;
}

// The mark contact splits a run-in from the run-up when both are in the chain: the run-in is a
// relaxed jog with the feet low (peak foot gap 0.3-0.9 torso), and from the mark they drive high.
// The first phase at 1.0 or more was the mark contact itself on every clip Stanley counted
// (IMG_4596 1.10, IMG_2674 1.33, IMG_4676 1.41, IMG_4594 1.03: the free leg drives up for the first
// step while the take-off foot is on the mark). Later run-up steps can dip under 1.0 (IMG_4596:
// 0.74, 0.92 right after the mark), so it is the first high phase, not a best split. When that
// first high phase is the first step instead, the mark is the contact before it.
// Returns the chain index of the mark contact, or null when no run-in is in the chain.
function runInSplit(chain, foot, o) {
  const k = chain.findIndex(p => p.peak >= o.markPeak);
  if (k < 2 || k > chain.length - 5) return null;              // a run-in is at least two contacts
  const mean = (a, b) => chain.slice(a, b).reduce((t, p) => t + p.peak, 0) / (b - a);
  const lo = mean(0, k), hi = mean(k, chain.length - 3);         // the last steps lean in and lift less
  if (lo > o.runInPeak || hi - lo < o.runInGap) return null;
  return chain[k].foot === foot ? k : k - 1;
}

// track: cleaned keypoints. td: board touchdown frame, foot: take-off foot.
// Counting starts at the mark (Stanley, 2026-11-12: "vždy začíname ako je značka, pred ňou nerátaj
// kroky"). They run or skip onto it and land on the take-off foot, so the mark contact is a
// take-off-foot phase and the steps after it are even. A seen start needs that contact in view.
// Returns { count, seen, first, contacts: [{ foot, frame }], why, range } or null when the board
// phase isn't the take-off foot or the count is more than the longest run-up (a miscount).
// range: [lo, hi] for the whole run-up when the start isn't seen. It is even, at least what the
// video shows and at most o.max; when that pins it (17 or 18 visible) the start counts as seen.
export function countSteps(track, { td, foot, fps, first = 0 }, o = STEP) {
  if (td == null || !(fps > 0)) return null;
  let start = first;
  while (start < td && !(track[start] && has(track[start], 'lsho', 'rsho', 'lhip', 'rhip'))) start++;
  const all = lowFootPhases(track, start, td + 2, fps, o);
  if (!all.length) return null;
  // Flickers where the feet only just come apart (IMG_4677 at 399 and 409, as the far athlete
  // becomes readable) are not contacts. A phase cut by missing frames (IMG_4676 at 85-92, before
  // a hole) or by the touchdown (the board) is short for that reason, so it stays.
  // A one-frame flicker at a gap is still noise (2026-12-04, Miška 1796389736: l 612 at peak 0.22 next to
  // a dropped frame split the chain, and "8 steps, start seen" showed where she ran 14).
  const cutKept = p => (p.cutBefore || p.cutAfter) && (p.b > p.a || p.peak >= o.cutPeak);
  const kept = all.filter((p, i) => i === all.length - 1 || cutKept(p) || (p.b - p.a + 1) / fps >= o.blip);
  // A dropped flicker leaves the contact it cut through in two pieces of the same foot: one contact
  // again (2026-12-04, Miška's sprint-1795549785: a 4-frame leg swap at 826-829 split the third
  // contact from the board into r 813-825 + r 830-841, and the count stopped there at "2 kroky").
  const ph = [];
  for (const p of kept) {
    const c = ph.at(-1);
    if (c && c.foot === p.foot && !p.holeBefore && (p.a - c.b) / fps <= o.blip) ph[ph.length - 1] = { ...c, b: p.b, peak: Math.max(c.peak, p.peak), cutAfter: p.cutAfter };
    else ph.push(p);
  }
  const board = ph.at(-1);
  if (board.foot !== foot || board.b < td - Math.round(0.1 * fps)) return null;
  let k = ph.length - 1, why = 'start';
  // A phase that begins soon after the track does begins where the athlete became readable, not
  // where the foot landed (2026-12-04: the far athlete first tracked 4-6 frames before the first
  // phase on 1796387549, 1796391423 and 1796389736; a phase timed from there passed for the landing
  // on the mark, and 8, 10 and 12 steps showed as seen where all of them ran 14).
  const cut = p => p.a - start < o.lateStart * fps;
  while (k > 0) {
    const p = ph[k - 1], q = ph[k];
    if (cut(p)) { why = 'clip'; break; }                 // phase cut by the start of the track
    // Step time from the phase starts, or from the ends when a start was cut by missing frames.
    const step = (!p.cutBefore && !q.cutBefore ? q.a - p.a : !p.cutAfter && !q.cutAfter ? q.b - p.b : (q.a + q.b - p.a - p.b) / 2) / fps;
    // A short hole in the track is fine while the rhythm carries across it (IMG_4676 loses the
    // far athlete for 0.18 s at 92-114): a whole hidden step would break the rhythm. When the
    // rhythm does break at a hole, the start can't be told from a lost step.
    if (p.foot === q.foot || step < o.minStep || step > o.maxStep) {
      if (q.holeBefore) why = 'hole';
      // A slow or quick contact on the take-off foot right before the first step is the landing on
      // the mark (walking in, a skip).
      else if (p.foot === foot && q.foot !== foot) k--;
      // the other foot down too soon before the first step is a contact broken up by someone passing
      // in front or missing frames, not a mark: the start is not seen (2026-12-04, Miška's run-up 12:42:
      // a man walked past the phone, her left contact came out as 0.12 s, and "2 steps, start seen" showed)
      else if (step < o.minStep && p.foot !== foot) why = 'hole';
      break;
    }
    k--;
  }
  if (k === 0 && cut(ph[0])) why = 'clip';
  let chain = ph.slice(k);
  if (why === 'clip' && cut(chain[0])) chain = chain.slice(1);
  let seen = false;
  // A run-in in view gives the mark however the chain ended (IMG_4676 opens on the run-in).
  const m = runInSplit(chain, foot, o);
  if (m != null) { chain = chain.slice(m + 1); seen = true; why = 'mark'; }
  else if (why === 'start' && chain[0].foot === foot) { chain = chain.slice(1); seen = true; }   // the chain starts on the mark
  else if (why === 'start') why = 'blind';               // first step in view, no mark contact before it
  const contacts = chain.map(p => ({ foot: p.foot, frame: p.a }));
  if (contacts.length > o.max) return null;
  const out = { count: contacts.length, seen, first: contacts[0]?.frame ?? null, contacts, why, range: null };
  if (!seen) {
    const lo = contacts.length + (contacts.length % 2);
    if (lo >= o.max) Object.assign(out, { count: o.max, seen: true, why: 'max' });
    else out.range = [lo, o.max];
  }
  return out;
}
