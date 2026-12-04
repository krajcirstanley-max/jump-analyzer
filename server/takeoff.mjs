// The board contact among the sprint pass's foot contacts (2026-11-20). Claude used to read every
// frame around the board to say which contact is the take-off (11-15 s a clip, a wrong answer about
// one run-up in five); the toe-against-track contacts already hold the take-off within a frame on
// every jump checked, so the take-off is picked from them by rule:
//  - near the camera: the athlete's torso at least 0.6 of its largest size in the clip (the far
//    steps are small and their centre of mass jitters, IMG_4954's first step rose "2.8")
//  - the body thrown up right after the toe-off: the centre of mass rises at least 1.7 torso
//    lengths a second over the next 6 frames. Checked on 21 jumps (bench, outdoor 19 Nov, box
//    take-offs): every take-off 2.0-6.9, every other near step under 1.3 (most under 0.6)
//  - not crouched: hips over the ankles at least 0.6 of the run's median (getting up in the sand)
//  - the first such step: after a run-through the athlete runs out of the pit and those steps rise
//    too (run-up IMG_4653: 1580 at 9.0 after the board's 3.3); a first step that barely rose gives
//    way to the next contact when that one clearly did (RISE_SURE below)
// The contacts then go through locate's nameEvents in place of Claude's ground frames, so the
// pose track's edges stand where it found the contact, exactly as before.
import { centreOfMass, has, torsoLength, P } from '../js/analysis/kinematics.js';
import { fromWire } from '../js/cloud.js';
import { stepsOf } from './sprint.mjs';

// RISE_MIN 1.7 (2026-11-21): a server run of Miška's run-through 5167 gave a step before the board 1.33
// and took it; every take-off picked on 79 stored runs rose 2.0 or more.
// NEAR_MIN 0.7 -> 0.6, CROUCH 0.75 -> 0.6 (2026-11-22, 21 jumps filmed from behind the runway): the
// athlete is biggest a few steps before the board and recedes into the pit, so the take-off torso was
// 0.69-0.97 of the largest (5239 missed at 0.69) and its hips-over-ankles 0.72 on 5229 (missed); both
// then went to Claude's frame reading, which merged 5239's last three contacts into one on a rerun.
// Margins over 122 stored answers: the largest high-rise step before a take-off was 0.49 of the torso,
// getting up in the sand 0.30-0.33; the new values change only those two picks, both to the take-off.
export const RISE_MIN = 1.7, NEAR_MIN = 0.6, CROUCH = 0.6;
// The step before the board can rise over RISE_MIN on one server run and under it on the next (the pose
// moves a little run to run): Stanley's jump of 30 Nov (sprint-1796060305) read 1.56 / 1.56 / 1.61 / 1.61
// on four runs and 1.70 on 4 Dec 2026, so "the first such step" took the penultimate contact as the
// take-off (flight 0.93 s, 4.47 m/s upward, no landing: "Toto je nejaký vtip? Že úplne všetko je zle?");
// another clip's step before the board read 1.08 on one run and 1.92 on the next and was taken too.
// On 54 stored runs every take-off rose 2.13 or more and no other near step before one over 1.92. So a
// first step that rose under RISE_SURE gives way to the very next contact when that one rose over it:
// the step that throws the body up is the take-off, the one before it only looked like it.
// NEXT_S: the next contact starts within a running stride of the toe-off (5-26 frames at 120 fps on
// the two clips); a step out of the pit half a second later is not it.
export const RISE_SURE = 2.0, NEXT_S = 0.3;

// S: steps with { f0, f1, rise, tall, torso }; dt seconds a frame. The take-off's index, -1 if none.
export function chooseTakeoff(S, dt) {
  const tl = S.map(s => s.tall).filter(Number.isFinite).sort((a, b) => a - b), med = tl[tl.length >> 1];
  const big = Math.max(...S.map(s => s.torso).filter(Number.isFinite));
  const fits = s => s.torso >= NEAR_MIN * big && !(s.tall < CROUCH * med);
  const i = S.findIndex(s => fits(s) && s.rise >= RISE_MIN);
  const n = S[i + 1];
  if (i >= 0 && S[i].rise < RISE_SURE && n && fits(n) && n.rise >= RISE_SURE && (n.f0 - S[i].f1) * dt <= NEXT_S) return i + 1;
  return i;
}

// steps: [{ td, to }] in seconds (sprintFromMotion). Returns { S, i }: every step with its frames
// and measures, and the take-off's index (-1 if none).
export function pickTakeoff(steps, track, ts, sex) {
  const fr = t => { let lo = 0, hi = ts.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (ts[m] < t) lo = m + 1; else hi = m; } return lo; };
  const dt = (ts.at(-1) - ts[0]) / (ts.length - 1);
  const comY = i => (track[i] ? centreOfMass(track[i], sex)?.[1] ?? NaN : NaN);
  const torso = i => (track[i] && has(track[i], 'lsho', 'rsho', 'lhip', 'rhip') ? torsoLength(track[i]) : NaN);
  const tall = i => {
    const k = track[i]; if (!k || !has(k, 'lhip', 'rhip')) return NaN;
    const a = ['lank', 'rank'].filter(n => has(k, n)); if (!a.length) return NaN;
    return (Math.max(...a.map(n => P(k, n)[1])) - (P(k, 'lhip')[1] + P(k, 'rhip')[1]) / 2) / torso(i);
  };
  const S = steps.map(s => {
    const f0 = fr(s.td), f1 = fr(s.to);
    return { f0, f1, rise: (comY(f1) - comY(f1 + 6)) / torso(f1) / (6 * dt), tall: tall(f0), torso: torso(f0) };
  });
  return { S, i: chooseTakeoff(S, dt) };
}

// The pass on the server: the contacts, the pick, and what nameEvents takes as Claude's reading
// (the last five contacts up to the board as ground frames, T the board touchdown).
export async function stepTakeoff({ frames, meta, res, wire, sex, onProgress }) {
  onProgress?.({ stage: 'contacts', done: 0, total: 1 });
  const timing = {};
  const sp = await stepsOf({ frames, meta, res, wire, timing });
  if (sp.error || !sp.steps?.length) return { error: sp.error ?? 'no steps', timing };
  const pose = fromWire(wire);
  const { S, i } = pickTakeoff(sp.steps, pose.clean ?? pose.smooth, meta.ts, sex);
  const steps = S.map(s => ({ td: s.f0, to: s.f1, rise: Number.isFinite(s.rise) ? +s.rise.toFixed(2) : null }));
  if (i < 0) return { error: 'no take-off among the contacts', steps, timing };
  const span = s => Array.from({ length: s.f1 - s.f0 + 1 }, (_, k) => s.f0 + k);
  return { seen: { ground: S.slice(Math.max(0, i - 4), i + 1).flatMap(span), T: S[i].f0, fromSteps: true }, steps, pick: i, timing };
}
