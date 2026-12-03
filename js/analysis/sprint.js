import { P, has, mid, torsoLength } from './kinematics.js';

// Sprint analysis, in two halves.
//  - sprintFromMotion (server): what the video alone shows. Contacts, flights, step times, and
//    for a standing start the moment the athlete moves. Contacts come from each toe's motion
//    relative to the track beside it (server/sprint.mjs), measured in % of the athlete's height
//    per 1/120 s so the thresholds hold whatever the zoom or frame rate.
//  - analyzeSprint (phone): the same steps with the Freelap run filmed, which gives metres. Freelap
//    legs are always exactly 10 m (Stanley, 2026-11-13).
// Checked by hand on IMG_3479 (Stanley, 20 m fly) and IMG_3480 (Miška, 20 m accel), 2026-11-13.

export const SPRINT = {
  planted: 0.55,  // %h per 1/120 s: the toe's vertical motion relative to the track while it is down (0.45 split a GPU-pose contact on 0.46-0.47)
  plantedX: 4,    // the same sideways, loose: only to reject a swinging foot (5-10 %h) when its height pauses; the track match is noisier along the pan
  minContact: 4,  // frames at 120 fps (0.033 s): shorter is a match glitch, not a contact
  longContact: 0.24, // s: a foot down this long is the set position or the push, not a running step
  toFirstStep: 0.35, // s from the Touch Pro release to the first step's touchdown (IMG_3480: 1150 -> 1192)
  d0: 0.5,        // m: the chip behind the start line in the set position (barely matters: ±0.2 m moves steps <0.05 m)
};

// How fast each athlete's acceleration curve approaches its top (mono-exponential tau, s), from
// their 30 m and 40 m Freelap runs on 2026-10-18 (S 1.40/1.52, M 1.54/1.68). A 20 m run has two
// splits, too few to fit it. (A first fit on a grid capped at 9.47 m/s gave Stanley 1.16-1.22:
// wrong, his top speed sat on the cap.)
export const TAU = { stanley: 1.46, miska: 1.61 };
const TAU_DEFAULT = 1.4;

const r3 = x => (x == null || !Number.isFinite(x) ? null : +x.toFixed(3));
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);

// ---------- Video half ----------
function planted(motion, foot, fps, o) {
  const k = 120 / fps, out = [];
  for (const m of motion) {
    if (!m || !m.g || !m[foot]) { out.push(null); continue; }
    const vx = ((m[foot][0] - m.g[0]) / m.h) * 100 * k, vy = ((m[foot][1] - m.g[1]) / m.h) * 100 * k;
    const score = m[foot][2] ?? 1;
    // under a pixel a frame is match noise: a far runner gets 0.8 px (2026-11-15)
    const lim = o.floorPx ? Math.max(o.planted, (o.floorPx / m.h) * 100 * k) : o.planted;
    out.push({ f: m.f, vx, vy, score, down: Math.abs(vy) <= lim && Math.abs(vx) <= o.plantedX });
  }
  return out;
}

// Runs of a planted toe. Up to three frames out of line between planted ones are a match glitch,
// not a lift, when they move little or matched badly: a lift rises fast and keeps rising (on the
// GPU's pose, IMG_3480 step 11 split into 1497-1500 and 1501-1507 without this).
export function footContacts(motion, foot, ts, fps, o = SPRINT) {
  const p = planted(motion, foot, fps, o), runs = [];
  const minLen = Math.max(3, Math.round((o.minContact * fps) / 120));
  const maxGap = Math.max(1, Math.round((3 * fps) / 120));
  const glitch = q => q && (Math.abs(q.vy) <= 2.5 * o.planted || q.score < 0.6);
  let a = null, last = null;
  const close = () => { if (a != null && last - a + 1 >= minLen) runs.push([a, last]); a = null; };
  for (let i = 0; i < p.length; i++) {
    const q = p[i];
    if (q?.down) { if (a == null) a = i; last = i; continue; }
    if (a != null) {
      let j = i; while (j < p.length && j - last <= maxGap && !p[j]?.down && glitch(p[j])) j++;
      if (j < p.length && j - last <= maxGap && p[j]?.down) { i = j - 1; continue; } // bridged
      close();
    }
  }
  close();
  // a run only on toe places the server filled in (lf/rf: the pose had lost the toe) is not a stance
  for (let k = runs.length - 1; k >= 0; k--) if (!realToe(motion, foot, runs[k][0], runs[k][1])) runs.splice(k, 1);
  // A run of motions a..b means the toe stood still from frame a to frame b+1: it landed between
  // a-1 and a, and left between b+1 and b+2. Edges sit half a frame out.
  return runs.map(([i, j]) => {
    const fa = p[i].f, fb = p[j].f + 1, half = 0.5 / fps;
    return { foot, a: fa, b: fb, td: ts[fa] - ts[0] - half, to: (ts[fb] ?? ts[fb - 1] + 1 / fps) - ts[0] + half };
  });
}

// A standing start: the set position and the push hold a foot down a long time (Miška's push
// 0.26 s, her first step 0.21 s). The first step is the first contact after the last long one,
// and the Touch Pro releases about 0.35 s before it lands (IMG_3480: hand off ~1150, first
// touchdown 1192). The hips can't time it: far away at the start, the pose jitters more than the
// set position moves, and it drops out at the instant of the start.
export function startOf(contacts, o = SPRINT) {
  const list = [...contacts].sort((x, y) => x.td - y.td);
  // a long contact counts only before running has begun: three alternating steps of a running
  // stride before it mean it is a misread stance in the run, not the set position
  let run = 0, ended = Infinity;
  for (let i = 1; i < list.length; i++) {
    const st = list[i].td - list[i - 1].td;
    run = list[i].foot !== list[i - 1].foot && st >= 0.17 && st <= 0.35 && list[i - 1].to - list[i - 1].td < o.longContact ? run + 1 : 0;
    if (run >= 3) { ended = list[i - 3].td; break; }
  }
  const long = list.filter(c => c.to - c.td >= o.longContact && c.td < ended);
  if (!long.length) return null;
  const last = long.at(-1);
  const first = list.find(c => c.td >= last.to - 0.05 && c !== last && c.to - c.td < o.longContact);
  if (!first || list.filter(c => c.td >= first.td).length < 4) return null;
  return { firstStep: first.td, release: +(first.td - o.toFirstStep).toFixed(3), estimated: true };
}

// Steps: contacts of both feet in time order, alternating, from the first step on.
export function stepsOf(contacts, start) {
  const list = contacts.filter(c => !start || c.td >= start.firstStep - 1e-6).sort((x, y) => x.td - y.td);
  const out = [];
  const longer = (x, y) => x.to - x.td > y.to - y.td;
  // Head-on, the feet cross and each foot's finder also reads the other foot's stance. A second
  // stance of the same foot that overlaps the next stance of the other foot is that ghost: length
  // alone picked it once a toe-off moved by a frame (2026-11-21, clip 127755 lost its l 453).
  for (let i = 0; i < list.length; i++) {
    const c = list[i], prev = out.at(-1), next = list[i + 1];
    if (prev && c.td < prev.to) { if (longer(c, prev)) out[out.length - 1] = c; continue; } // overlap: keep the longer
    if (prev && prev.foot === c.foot) {
      if (next && next.foot !== c.foot && next.td < c.to) continue;   // a ghost on the next real stance
      if (longer(c, prev)) out[out.length - 1] = c;
      continue;
    }
    out.push(c);
  }
  return out.map((c, i) => {
    const next = out[i + 1];
    return { foot: c.foot, td: r3(c.td), to: r3(c.to), frames: [c.a, c.b], contact: r3(c.to - c.td),
      flight: next ? r3(next.td - c.to) : null, step: next ? r3(next.td - c.td) : null };
  });
}

// Contacts from the foot's speed against the track, with a threshold that holds near and far
// (Stanley, 2026-11-15: "všetko je zreteľné, máme zlý algoritmus"). The fixed 0.55 %h per frame
// above is under one pixel when the runner is 70-130 px tall, so far contacts fell apart into
// pieces and most steps were lost; yet the foot's speed shows every stance as a clear trough
// (13:15 clip: troughs every 24-28 frames from far away to the pass). A stance is a stretch where
// the smoothed speed (median of 5) stays under T, its edges where the speed has climbed a share
// `edge` of the way from the trough's floor to T.
// Bumped when the contact rule changes, so the phone knows which analyses to run again.
// 3 (2026-11-18): the server keeps the phone's bob in the track's motion and fills a lost toe.
// 4 (2026-11-18): 60 fps clips get their own thresholds (STANCE_60).
// 7 (2026-11-22): the track's motion is the camera's, measured on the whole picture (server/camflow.py).
export const SPRINT_ALGO = 7;
const realToe = (motion, foot, a, b) => motion.slice(a, b + 1).some(m => m && m[foot] && !m[`${foot}f`]);
export const STANCE = { T: 2.0, edge: 0.45, minLen: 5, wide: 3.2, xw: 1 };
// 60 fps (2026-11-18, Stanley's runs of 4 July filmed at 60): the thresholds are speeds per 1/120 s
// and a frame's match noise is the same in pixels at any rate, so at 60 it reads twice as fast and
// the 120 fps T found a stance every 2 s. Set on 13 stances read by hand on toe-following crops of
// five clips: 24 of 26 edges within a frame. 120 fps clips keep STANCE as it was.
export const STANCE_60 = { T: 6.0, edge: 0.75, wide: 9.6, noise: 2 };
function footSpeed(motion, foot, fps, xw = STANCE.xw, win = null) {
  const k = 120 / fps;
  const raw = motion.map(m => (m && m.g && m[foot] && (m[foot][2] ?? 1) >= 0.6 && m.h ? Math.hypot(xw * (m[foot][0] - m.g[0]), m[foot][1] - m.g[1]) / m.h * 100 * k : null));
  const w = win ?? Math.max(2, Math.round((2 * fps) / 120));
  return raw.map((_, i) => { const v = raw.slice(Math.max(0, i - w), i + w + 1).filter(x => x != null); return v.length >= 3 ? median(v) : null; });
}
export function footStances(motion, foot, ts, fps, { T = STANCE.T, edge = STANCE.edge, minLen = STANCE.minLen, from = 0, to = Infinity, win = null, noise = 1 } = {}) {
  const m = footSpeed(motion, foot, fps, STANCE.xw, win), out = [];
  const precise = footContacts(motion, foot, ts, fps, { ...SPRINT, planted: SPRINT.planted * noise, floorPx: 0.6 * noise });
  const minN = Math.max(3, Math.round((minLen * fps) / 120));
  for (let i = Math.max(0, from); i < Math.min(m.length, to); i++) {
    if (m[i] == null || m[i] > T) continue;
    let a = i; while (i < m.length && m[i] != null && m[i] <= T) i++;
    const b = i - 1;
    let k = a; for (let j = a; j <= b; j++) if (m[j] < m[k]) k = j;
    const E = m[k] + edge * (T - m[k]);
    let x = k; while (x - 1 >= a && m[x - 1] <= E) x--;
    let y = k; while (y + 1 <= b && m[y + 1] <= E) y++;
    if (y - x + 1 < minN || !motion[x] || !motion[y] || !realToe(motion, foot, x, y)) continue;
    // The edges, where the foot is big enough to read them: the hand-checked rule (vertical
    // speed under 0.55 %h, or under 0.8 px where that is less than a pixel) inside the trough.
    // only when it is the stance and not a piece of it (a far foot's rule breaks into bits)
    let r = refineEdges(precise, motion, x, y);
    if (r && r.b - r.a < 0.7 * (motion[y].f + 1 - motion[x].f)) r = null;
    const half = 0.5 / fps;
    const fa = glitchBack(motion, foot, settleBack(motion, foot, r ? r.a : motion[x].f, fps, noise), fps);
    const fb = toeOff(motion, foot, fa, r ? r.b : motion[y].f + 1, fps);
    out.push({ foot, a: fa, b: fb, floor: m[k], td: ts[fa] - ts[0] - half, to: (ts[fb] ?? ts[fb - 1] + 1 / fps) - ts[0] + half });
  }
  return out;
}

// The toe still settles for a frame or two after the shoe has landed (the foot rolls flat), so
// the strict rule finds the touchdown late. Frames just before it whose toe moves under
// SETTLE.k times the planted limit, at most SETTLE.back s, belong to the stance.
export const SETTLE = { k: 3, back: 0.009 };
function settleBack(motion, foot, fa, fps, noise = 1, o = SPRINT) {
  const max = Math.round(SETTLE.back * fps);
  if (!max || SETTLE.k <= 1) return fa;
  const kk = 120 / fps, byF = new Map(); for (const m of motion) if (m) byF.set(m.f, m);
  const ok = f => {
    const m = byF.get(f); if (!m || !m.g || !m[foot]) return false;
    const lim = SETTLE.k * Math.max(o.planted * noise, ((0.6 * noise) / m.h) * 100 * kk);
    return Math.abs(((m[foot][1] - m.g[1]) / m.h) * 100 * kk) <= lim && Math.abs(((m[foot][0] - m.g[0]) / m.h) * 100 * kk) <= o.plantedX;
  };
  let a = fa; while (fa - (a - 1) <= max && ok(a - 1)) a--;
  return a;
}

// Straight at the camera the legs cross at touchdown and the pose loses the landing toe for a few
// frames or puts it on the other foot (2026-11-22, 13:40 run: the left toe sat on the right foot at
// 287-289, the stance read from 290, the hand 286; twice in that run, and the 10 m split there).
// Those frames, right before a stance, belong to it when the toe was already slowing into them:
// the touchdown goes back to the first of them. Unreliable: the match under GLITCH.score, a motion
// no foot makes (over GLITCH.jump %h a frame at 120 fps: a foot swinging at twice a 10 m/s runner's
// speed moves 9 %h), or the toe within GLITCH.merge %h of the other toe (needs the toe's place: the
// server's full motion).
export const GLITCH = { score: 0.65, jump: 12, merge: 3, max: 5, before: 2 };
function glitchBack(motion, foot, fa, fps) {
  const other = foot === 'l' ? 'r' : 'l', byF = new Map(); for (const m of motion) if (m) byF.set(m.f, m);
  const max = Math.max(1, Math.round((GLITCH.max * fps) / 120));
  const bad = f => {
    const m = byF.get(f), t = m?.[foot];
    if (!m || !t || !m.h) return false;
    if ((t[2] ?? 1) < GLITCH.score) return true;
    if (m.g && (Math.hypot(t[0] - m.g[0], t[1] - m.g[1]) / m.h) * 100 * (120 / fps) > GLITCH.jump) return true;
    const o = m[other];
    return t.length >= 5 && o?.length >= 5 && (Math.hypot(t[3] - o[3], t[4] - o[4]) / m.h) * 100 < GLITCH.merge;
  };
  // only where the toes are held against the camera (sprint jobs): the rozbeh and the jump's board
  // contact keep the rule they were checked with
  if (!byF.get(fa)?.gCam) return fa;
  let a = fa; while (fa - (a - 1) <= max && bad(a - 1)) a--;
  if (a === fa) return fa;
  // the frame before the glitch: the toe slowing down against the track, not swinging through
  const m = byF.get(a - 1), t = m?.[foot];
  if (!m || !t || !m.g || !m.h || (t[2] ?? 1) < GLITCH.score) return fa;
  const v = (Math.hypot(t[0] - m.g[0], t[1] - m.g[1]) / m.h) * 100 * (120 / fps);
  return v <= GLITCH.before * STANCE.T ? a : fa;
}

// The toe-off, from two misreads of the toe's patch (2026-11-21, every toe-off of 17 runs read
// blind, the 34 that disagreed read again on 12-frame crops):
//  - close and with the phone panning fast, the patch locks onto the track under a toe that is
//    already rising: the stance ran 2-4 frames long. The pose's own toe point does rise, so from
//    the stance's middle on the contact ends where that point climbs over TOE.trim %h a frame
//    (120 fps only: at 60 the point jitters too much for it).
//  - rolling off over the tip, the patch (centred behind the tip) climbs slowly while the tip is
//    still down: the stance ended 2-3 frames early. Up to TOE.n frames that climb slowly (under
//    TOE.roll %h a frame, the point not jumping either) still count.
// 120 fps toe-offs within a frame of the hand: 171 -> 188 of 196; 60 fps 99 -> 100 of 104.
export const TOE = { trim: 2, roll: 1.3, n: 2, jump: 1.2 };
function toeOff(motion, foot, fa, fb, fps) {
  const k = 120 / fps, byF = new Map(); for (const m of motion) if (m) byF.set(m.f, m);
  const feat = f => {
    const m = byF.get(f), n = byF.get(f + 1), t = m?.[foot];
    if (!m || !t || !m.g || !m.h) return null;
    const nt = n?.[foot], pt = t.length >= 5 && nt?.length >= 5;
    return { vy: ((t[1] - m.g[1]) / m.h) * 100 * k, vx: ((t[0] - m.g[0]) / m.h) * 100 * k, ky: pt ? ((nt[4] - t[4] - m.g[1]) / m.h) * 100 * k : null };
  };
  let b = fb;
  if (fps >= 90) for (let f = Math.round((fa + fb) / 2); f < fb; f++) { const q = feat(f); if (q?.ky != null && q.ky < -TOE.trim) { b = f; break; } }
  for (let i = 0; i < TOE.n; i++) {
    const q = feat(b);
    // a tip still down does not slide along the track either (cut18 287: 6 %h a frame sideways)
    if (!q || q.vy > 0.3 || q.vy < -TOE.roll * (fps < 90 ? 2 : 1) || (q.ky != null && q.ky < -TOE.jump) || (fps >= 90 && Math.abs(q.vx) > SPRINT.plantedX)) break;
    b++;
  }
  return b;
}

// The edges of a stance found by its trough: the hand-checked rule's contact (vertical speed under
// 0.55 %h, 0.8 px when that is less) that overlaps it most, else the trough's own edges.
function refineEdges(precise, motion, x, y) {
  const fx = motion[x].f, fy = motion[y].f + 1;
  let best = null, ov = 0;
  for (const c of precise) {
    const o = Math.min(fy, c.b) - Math.max(fx, c.a);
    if (o > ov) { ov = o; best = c; }
  }
  return best;
}

// A gap of two steps or more hides stances the first pass missed: look for them there with a
// looser T, both feet, keeping the ones that fit the stride (alternating, at least 0.7 of a step
// from their neighbours), the clearest first.
function fillGaps(contacts, motion, ts, fps, wide = STANCE.wide, lo = null) {
  let list = [...contacts].sort((x, y) => x.td - y.td);
  const gaps = list.slice(1).map((c, i) => c.td - list[i].td).filter(g => g > 0.15 && g < 0.4);
  const T0 = gaps.length >= 3 ? median(gaps) : null;
  if (!T0) return list;
  const idx = f => motion.findIndex(m => m && m.f >= f);
  const add = [];
  for (let i = 0; i + 1 < list.length; i++) {
    const c = list[i], n = list[i + 1];
    if (n.td - c.td < 1.6 * T0 || n.td - c.td > 6 * T0) continue;
    const cand = ['l', 'r'].flatMap(f => footStances(motion, f, ts, fps, { ...(lo ?? {}), T: wide, from: idx(c.b), to: idx(n.a) }))
      .filter(x => x.td > c.to && x.to < n.td).sort((x, y) => x.floor - y.floor);
    const seq = [c, n];
    for (const x of cand) {
      const k = seq.findIndex(q => q.td > x.td), p = seq[k - 1], q = seq[k];
      if (x.td - p.td < 0.7 * T0 || q.td - x.td < 0.7 * T0 || x.foot === p.foot || x.foot === q.foot && q !== n) continue;
      seq.splice(k, 0, x);
    }
    add.push(...seq.slice(1, -1));
  }
  return [...list, ...add].sort((x, y) => x.td - y.td);
}

// The camera's motion (server/camflow.py: corners all over the picture outside the runner, Map or
// list f -> [dx, dy]) as the track's motion the toes are held against (2026-11-22). The toes'
// own motion is unchanged; frames the camera pass missed keep the strips' value.
export function withCamera(motion, cam) {
  const get = cam instanceof Map ? f => cam.get(f) : (m => f => m.get(f))(new Map((cam ?? []).map(([f, all, band]) => [f, band ?? all])));
  if (!cam || (cam instanceof Map ? !cam.size : !cam.length)) return motion;
  return motion.map(m => {
    const g = m && get(m.f);
    return g ? { ...m, gStrip: m.g, g: [...g], gRaw: [...g], gCam: 1 } : m;
  });
}

// The instant the hips are over the planted toe (2026-12-03): a line through (hips' x - toe's x) over
// the stance's frames, where it crosses zero. It is read from every frame of the contact, so it is
// finer than a frame, needs no scale, and a touchdown read a frame or two late cannot move it. The
// time from one such instant to the next is the step from toe to toe at the run's speed.
// Seen from the front-side the foot is not under the hips' midline but to its own side, and the
// instant shifts, opposite for left and right (Stanley's clips: +-15 cm on a step at 65 degrees off
// side-on, nothing side-on). The view is in the hips themselves: left and right hip apart in the
// picture (hs, 0 side-on), and the foot stands lam x half of that to its side. lam is the runner's
// own (Stanley 0.4, Miška 0.1 over 16 fly clips: app.js sideLam) and one clip moves it only a little
// (read per clip alone it ran 0.2-0.8 for Stanley and his left/right difference with it): the value
// at which the left/right pattern of the step times no longer follows the view. With it the steps of one foot
// scatter 4.4 cm (Stanley, 7.1 without, 4.7 by touchdowns) and 2.8 cm (Miška, 13 by touchdowns);
// two thirds of what is left is in both readings alike, so it is the steps themselves.
// motion[].hx / hs: the hips' midpoint x and left minus right hip x (server, from the pose).
// On each step: mid and midC (the instant at lam 0, and how far it moves per unit of lam), mid2 / midC2
// (the next stance's), midK (the hips' speed over the toe in body heights per second, the lower of the
// two stances: how side-on they were seen). The instant is mid - lam x midC.
// lam0: a runner not measured yet. ridge: the clip's own sums (0.001-0.023 over 32 clips) decide, a clip
// with little to go on leans on the runner's usual value. One number per runner was wrong (2026-12-03, 16
// new clips): lam is the clip's own, for Stanley 0.17 at 8.3 m/s up to 0.63 at 10 m/s, and held to his
// 0.4 the steps seen from behind came out 12 cm apart from those seen from the front. ridge1: the pull
// the first fits (no v) were made for. even: a step time this far off the clip's median is a missed
// contact. side: steps seen at 0.4 of the side-on rate or more are read by the instants (0.38 and 0.45
// gave the same scatter within 0.2 cm).
export const MID = { lam0: 0.35, ridge: 0.002, ridge1: 0.1, slip: 0.15, rms: 0.03, side: 0.4, even: 0.3 };
export function withMid(steps, motion, ts, o = MID) {
  if (!motion?.some(m => m?.hx != null)) return steps;
  const M = new Map(); for (const m of motion) if (m) M.set(m.f, m);
  const st = steps.map(s => {
    const p = [], side = s.foot === 'l' ? 1 : -1;
    for (let f = s.frames[0]; f <= s.frames[1]; f++) { const m = M.get(f), toe = m?.[s.foot]; if (m?.hx != null && toe && toe[2] >= 0.5) p.push([ts[f] - ts[0], m.hx - toe[3], m.h, m.hs ?? 0, toe[3], m.g?.[0] ?? 0]); }
    if (p.length < 5) return null;
    const tb = mean(p.map(q => q[0])), yb = mean(p.map(q => q[1]));
    const b = p.reduce((a, q) => a + (q[0] - tb) * (q[1] - yb), 0) / p.reduce((a, q) => a + (q[0] - tb) ** 2, 0);
    const rms = Math.sqrt(mean(p.map(q => (q[1] - yb - b * (q[0] - tb)) ** 2))), t = tb - yb / b, h = mean(p.map(q => q[2]));
    // a planted toe moves with the floor: one that slid against it over the stance was not planted
    const slip = Math.abs(p.at(-1)[4] - p[0][4] - p.slice(0, -1).reduce((a, q) => a + q[5], 0)) / h;
    if (!Number.isFinite(t) || !(rms < o.rms * h) || slip > o.slip) return null;
    // c: how far the instant moves per unit of lam
    return { t, c: side * median(p.map(q => q[3])) / (2 * b), k: Math.abs(b) / h, side };
  });
  // lam: each step time against the mean of its neighbours (the trend drops out), signed by foot, is the
  // runner's own left/right difference plus lam x the same thing made of c.
  const T = [], D = [];
  for (let i = 0; i + 1 < st.length; i++) { const ok = st[i] && st[i + 1] && steps[i].step; T.push(ok ? st[i + 1].t - st[i].t : null); D.push(ok ? st[i + 1].c - st[i].c : null); }
  const xs = [], ys = [];
  // not from stances seen far from side-on: there the shift grows without bound and one of them decides
  const kmax = Math.max(0, ...st.filter(Boolean).map(x => x.k)), near = i => st[i] && st[i].k >= 0.4 * kmax;
  // nor from a step with a missed contact inside (2026-12-03, a run-up with three steps unseen: its 0.69 s
  // "step" alone turned the clip's lam to -4)
  const tm = median(T.filter(x => x != null)), even = i => T[i] != null && Math.abs(T[i] - tm) <= o.even * tm;
  for (let i = 1; i + 1 < T.length; i++) if (even(i - 1) && even(i) && even(i + 1) && near(i - 1) && near(i) && near(i + 1) && near(i + 2)) { xs.push(st[i].side * (D[i] - (D[i - 1] + D[i + 1]) / 2)); ys.push(st[i].side * (T[i] - (T[i - 1] + T[i + 1]) / 2)); }
  // the sums the app reads lam from (sideLamOf), with the runner's own value as the starting point
  const mx = mean(xs), my = mean(ys), fit = xs.length >= 3 ? { v: 2, n: xs.length, sxx: +xs.reduce((a, x) => a + (x - mx) ** 2, 0).toExponential(4), sxy: +xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0).toExponential(4) } : null;
  const r5 = v => +v.toFixed(5);
  const out = steps.map((s, i) => { const x = st[i], n = st[i + 1]; return !x ? s : { ...s, mid: r5(x.t), midC: r5(x.c), ...(n && s.step ? { mid2: r5(n.t), midC2: r5(n.c), midK: r3(Math.min(x.k, n.k)) } : {}) }; });
  out.sideFit = fit;
  return out;
}
// lam for a clip: its own sums, leaning on lam0 (the runner's usual value, or MID.lam0) where they are small
export const sideLamOf = (fit, lam0 = MID.lam0, o = MID) => { const k = fit?.v >= 2 ? o.ridge : o.ridge1; return Math.max(-0.2, Math.min(0.9, fit ? (fit.sxy + k * lam0) / (fit.sxx + k) : lam0)); };

export function sprintFromMotion({ motion, ts, fps, o = SPRINT }) {
  if (!motion?.some(m => m?.g)) return { error: 'Vo videu sa nedala sledovať dráha vedľa bežca.' };
  const lo = fps < 90 ? STANCE_60 : null;
  const contacts = fillGaps(['l', 'r'].flatMap(s => footStances(motion, s, ts, fps, lo ?? {})), motion, ts, fps, lo?.wide ?? STANCE.wide, lo);
  const start = startOf(contacts, o);
  const steps = withMid(stepsOf(contacts, start), motion, ts);
  if (steps.length < 3) return { error: 'Vo videu som nenašiel dosť krokov. V zábere musia byť celé chodidlá aspoň počas štyroch krokov.' };
  return { start, steps: [...steps], modeGuess: start ? 'accel' : 'fly', algo: SPRINT_ALGO, ...(steps.sideFit ? { sideFit: steps.sideFit } : {}) };
}

// Steps a runner can make, and only those (2026-11-15, ten clips from a hand-held pan: the runner
// small and from behind gave contacts of 0.04 s, flights of 0.008 s, the same foot twice and
// missed steps with 0.5-1.1 s "flights"; coming towards the camera or close, the steps were clean).
// A step counts when its contact, its flight to the next touchdown and the step time are all in a
// sprinter's range and the next touchdown is the other foot. Kept: runs of at least three such
// steps in a row, the step time changing by under a quarter from one to the next. The first steps
// of a standing start are longer on the ground and shorter in the air.
// What a sprinter's step can be, for checking a result against reality: frequency per second, and
// length as a share of body height at speed (Bolt 2.44 m at 1.95 m = 1.25; 1.32 leaves room). At
// Stanley's 1.86 m a fly step tops out near 2.45 m, so 3.7 /s with 2.70 m is a misread.
export const SANE = { freq: [3.6, 5.6], length: [0.85, 1.32], height: 1.8 };
export const STEP_RANGE = { contact: [0.07, 0.25], flight: [0.05, 0.22], step: [0.17, 0.33], startContact: 0.32, startStep: 0.42, startFlight: 0.02, jump: 0.25, minRun: 3 };
// fps: under 90 a frame is 17 ms, so a contact or a step reads up to a frame either way: the bounds
// give that one frame (2026-11-18, Stanley's 60 fps runs; 120 fps clips keep the bounds as they were).
export function cleanSteps(steps, { accel = false, o = STEP_RANGE, fps = 120 } = {}) {
  const q = fps < 90 ? 1 / fps : 0;
  const contactOk = (s, i) => s && (s.estContact || (s.contact >= o.contact[0] - q && s.contact <= (accel && i < 3 ? o.startContact : o.contact[1])));
  const ok = (s, i) => {
    const early = accel && i < 3, next = steps[i + 1];
    if (!contactOk(s, i)) return false;
    // the step ends on the next touchdown: a glitch there (0.05 s "contact") makes the step wrong too
    if (next && !contactOk(next, i + 1)) return false;
    if (s.step == null) return false;
    if (!(s.step >= o.step[0] && s.step <= (early ? o.startStep : o.step[1]))) return false;
    if (!s.estFlight && !(s.flight >= (early ? o.startFlight : o.flight[0]) && s.flight <= o.flight[1])) return false;
    return !next || next.foot !== s.foot;
  };
  const runs = [];
  let cur = [];
  steps.forEach((s, i) => {
    const prev = cur.at(-1);
    if (ok(s, i) && (!prev || Math.abs(s.step - prev.step) <= o.jump * prev.step + q)) { cur.push(s); return; }
    if (cur.length) runs.push(cur);
    cur = ok(s, i) ? [s] : [];
  });
  if (cur.length) runs.push(cur);
  // seg: which unbroken run of steps a step belongs to; a gap between two is never one step
  return runs.filter(r => r.length >= o.minRun).flatMap((r, seg) => r.map(x => ({ ...x, seg })));
}

// A touchdown read a few frames off: a "contact" under 0.07 s or a step 25 % off its neighbour, the one
// before or after it off the other way, the two together a normal pair (2026-11-15: Stanley 13:06 at 7.92 s, Miška
// 13:11 at 5.43 s). cleanSteps dropped both, the run broke in two and the second 10 m had no steps
// and no metres. The touchdowns either side are good, so the pair's time is right: each step gets
// half of it. The flight before the moved touchdown and its contact are estimates (estFlight,
// estContact): kept out of the averages and not shown.
export function mendLateTouchdowns(steps, o = STEP_RANGE) {
  const out = steps.map(s => ({ ...s }));
  const typical = i => {
    const v = out.slice(Math.max(0, i - 6), i + 8).filter(s => s.step != null && s.contact >= o.contact[0] && s.step >= o.step[0] && s.step <= o.step[1]).map(s => s.step);
    return v.length >= 4 ? median(v) : null;
  };
  for (let i = 0; i + 2 < out.length; i++) {
    const a = out[i], b = out[i + 1], c = out[i + 2];
    if (a.step == null || b.step == null || a.estFlight || b.estContact || a.foot === b.foot || b.foot === c.foot) continue;
    const m = typical(i);
    if (!m) continue;
    const near = x => Math.abs(x - m) <= 0.1 * m;
    // both steps normal, only the contact between them short: the touchdowns are right, the toe-off
    // was read early. The step times stand; that contact and its flight are not shown.
    if (b.contact < o.contact[0] && near(a.step) && near(b.step)) { out[i + 1] = { ...b, estContact: true, estFlight: true }; continue; }
    const lo = Math.min(a.step, b.step), half = (a.step + b.step) / 2;
    if (!(b.contact < o.contact[0] && a.step > b.step) && !(a.step - b.step > o.jump * lo || b.step - a.step > o.jump * lo)) continue;
    if (!near(half)) continue;
    const td = +(a.td + half).toFixed(3);
    if (td <= a.to || b.to - td < o.contact[0]) continue;
    out[i] = { ...a, step: r3(half), flight: r3(td - a.to), estFlight: true };
    out[i + 1] = { ...b, td, contact: r3(b.to - td), step: r3(half), estContact: true };
  }
  return out;
}

// Metres a Freelap run covered: 10 per leg. A run that kept its lap alone (its splits were not
// real) is 10 m only when the lap could be one; else the distance is not known.
// A run with splits cut off (cut) has a last leg longer than 10 m: its distance is not known.
export const runMetres = run => (run?.cut ? null : run?.legs?.length > 1 || (run?.legs?.length === 1 && run.lap <= 2.2) ? run.legs.length * 10 : null);

// ---------- How the run looks (server, from the pose) ----------
// For the advice "how it looks" (Stanley, 2026-11-15): per step, where the foot lands against the
// hips, the shin at touchdown, the trunk at mid-stance and the other knee at toe-off. Read only when
// the camera sees the step from the side: the stance foot then sweeps from in front of the hips to
// behind them by at least a torso length (13:15 and 13:11 clips: 1.0-1.8 torsos side on, 0.0-0.7
// running at or away from the camera, where the hip-hip width test could not tell them apart).
// aheadShare: the part of that sweep in front of the hips. Times the stance length (Freelap speed x
// contact time) it gives the cm in front, and the camera's angle cancels out.
const TORSO_SHARE = 0.288;
const deg = r => (r * 180) / Math.PI;
export function stepLooks(kp0, kp1, frameTD, frameTO, kpMid) {
  const need = ['lhip', 'rhip', 'lsho', 'rsho', 'lknee', 'rknee', 'lank', 'rank'];
  if (!has(kp0, ...need) || !has(kp1, ...need)) return null;
  // the stance foot is the lower ankle at touchdown
  const s = P(kp0, 'lank')[1] >= P(kp0, 'rank')[1] ? 'l' : 'r', o = s === 'l' ? 'r' : 'l';
  const hip0 = mid(P(kp0, 'lhip'), P(kp0, 'rhip')), hip1 = mid(P(kp1, 'lhip'), P(kp1, 'rhip'));
  const foot = kp => (has(kp, s + 'heel', s + 'bigtoe') ? mid(P(kp, s + 'heel'), P(kp, s + 'bigtoe')) : P(kp, s + 'ank'));
  // running direction from the stance: the foot goes from in front of the hips to behind them
  const d0 = foot(kp0)[0] - hip0[0], d1 = foot(kp1)[0] - hip1[0];
  if (Math.abs(d0 - d1) < 2) return null;
  const dir = Math.sign(d0 - d1);
  const torso = torsoLength(kp0);
  if (!(torso > 10) || Math.abs(d0 - d1) / torso < 1.0) return null;   // not seen from the side
  const knee0 = P(kp0, s + 'knee'), ank0 = P(kp0, s + 'ank');
  const km = kpMid && has(kpMid, 'lsho', 'rsho', 'lhip', 'rhip') ? kpMid : kp0;
  const sh = mid(P(km, 'lsho'), P(km, 'rsho')), hp = mid(P(km, 'lhip'), P(km, 'rhip'));
  const oh = P(kp1, o + 'hip'), ok = P(kp1, o + 'knee');
  return {
    aheadShare: +((d0 * dir) / Math.abs(d0 - d1)).toFixed(3),                               // of the stance sweep, in front of the hips
    ahead: +((d0 * dir) / torso * TORSO_SHARE).toFixed(3),                                 // share of body height (camera angle not removed)
    shin: +deg(Math.atan2((ank0[0] - knee0[0]) * dir, ank0[1] - knee0[1])).toFixed(1),     // + ankle in front of the knee
    trunk: +deg(Math.atan2((sh[0] - hp[0]) * dir, hp[1] - sh[1])).toFixed(1),              // + leaning forward
    thigh: +deg(Math.atan2((ok[0] - oh[0]) * dir, ok[1] - oh[1])).toFixed(1),              // other thigh at toe-off: 0 down, 90 level
    frames: [frameTD, frameTO],
  };
}
// The looks of every step whose frames have a pose.
export function sprintLooks(track, steps) {
  return steps.map(st => {
    const [a, b] = st.frames ?? [];
    if (!(a >= 0) || !(b >= 0)) return null;
    const m = Math.round((a + b) / 2);
    return stepLooks(track[a], track[b], a, b, track[m]);
  });
}

// ---------- Freelap half (phone) ----------
// The Freelap run filmed: heard during the clip (the phone gets it as the chip crosses the last
// cone), nearest to the clip's end. Only the athlete's own runs when known.
export function pairRun(runs, video, who = null) {
  if (!video?.recordedAt) return null;
  const a = video.recordedAt - 2000, b = video.recordedAt + (video.duration ?? 0) * 1000 + 8000;
  const end = video.recordedAt + (video.duration ?? 0) * 1000;
  return runs.filter(r => r.at >= a && r.at <= b && (!who || !r.who || r.who === who) && r.legs?.length)
    .sort((x, y) => Math.abs(x.at - end) - Math.abs(y.at - end))[0] ?? null;
}

// A standing start makes the first 10 m far slower than the next; a fly keeps them close.
// A type set by hand on the Freelap list wins (Stanley 2026-11-14): a long-jump run-up ('rozbeh')
// looks like a fly from its splits alone, so only he can say it was one.
// A flying run for the best-10 m numbers (2026-12-01, Stanley: "toto je nejaký nezmysel ten letmý 10 m"):
// one set to fly, or one only guessed fly whose 10 m splits stay within 12 % of each other. A run-up on a
// jump day with no type (24 Nov, Miška 1,29 + 1,62: slowing into the take-off) was taken for a fly and
// stood as her "last time" 1,29 against a real 1,08.
export const isFlyRun = (run, mode = null) => {
  const set = mode ?? (['accel', 'fly', 'rozbeh'].includes(run?.type) ? run.type : null);
  if (set) return set === 'fly';
  const l = run?.legs ?? [];
  return l.length >= 2 && modeOfRun(run) === 'fly' && Math.max(...l) <= 1.12 * Math.min(...l);
};
export const modeOfRun = run => (['accel', 'fly', 'rozbeh'].includes(run?.type) ? run.type
  // the first 10 m untimed (typed runs): 10-20 m against 20-30 m, a standing start still gains ~12 %
  // there (S 1.21/1.07, M 1.30/1.16 on 29 Nov) while a fly's 10 m differ by 5 % at most
  : run?.from ? (run.legs?.length >= 2 && run.legs[0] >= 1.08 * run.legs[1] ? 'accel' : 'fly')
  : run?.legs?.length >= 2 && run.legs[0] > 1.35 * run.legs[1] ? 'accel' : 'fly');

// Accel or fly from the video when there are no Freelap times (2026-11-29, Stanley: "zle vyhodnocuje u
// Mišky akcel a fly"). The set position seen (a long contact) says accel, as before; but from the far
// end of the hall Miška's start was never seen. Now also: the first three steps on the ground 0.15 s or
// more (a fly's are 0.08-0.135), and else a run within 6 minutes that the video reads as accel (the two
// take turns at the same drill). On all 45 stored runs whose kind is known: 44 right, against 32.
const firstContact = rec => {
  const s = cleanSteps((rec.video?.steps ?? []).filter(x => x.contact != null), { accel: false, fps: rec.video?.fps ?? 120 }).filter(x => x.step);
  return s.length >= 6 ? median(s.slice(0, 3).map(x => x.contact)) : null;
};
const seenAccel = rec => !!rec.video?.start || (firstContact(rec) ?? 0) >= 0.15;
export function guessKind(rec, recs = []) {
  if (!rec?.video) return 'fly';
  if (seenAccel(rec)) return 'accel';
  return recs.some(x => x !== rec && x.id !== rec.id && x.video && Math.abs(x.at - rec.at) <= 6 * 60e3 && seenAccel(x)) ? 'accel' : 'fly';
}

// Mono-exponential speed from a standing start: v = vmax (1 - e^(-t/tau)), the usual sprint
// model. t counts from a virtual onset r seconds before the Touch Pro release; the chip starts d0
// behind the line.
const X = (t, v, tau) => (t > 0 ? v * (t - tau * (1 - Math.exp(-t / tau))) : 0);
export const speedAt = (t, fit) => fit.vmax * (1 - Math.exp(-Math.max(0, t + fit.r) / fit.tau));
export const posAt = (t, fit) => X(t + fit.r, fit.vmax, fit.tau) - fit.d0;

// Least squares on the split times (Gauss-Newton). With two splits tau stays at the athlete's own
// value; with three or more it is fitted too.
export function fitAccel(legs, { tau = TAU_DEFAULT, d0 = SPRINT.d0 } = {}) {
  const cum = legs.map((_, i) => legs.slice(0, i + 1).reduce((s, x) => s + x, 0));
  const free = legs.length >= 3;
  let p = [9, 0.3, tau]; // vmax, r, tau
  const tAt = (x, q) => { // time since release when the chip reaches x metres
    let lo = -q[1], hi = 20;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (X(m + q[1], q[0], q[2]) - d0 < x) lo = m; else hi = m; }
    return lo;
  };
  const res = q => cum.map((c, i) => tAt(10 * (i + 1), q) - c);
  const idx = free ? [0, 1, 2] : [0, 1];
  for (let it = 0; it < 60; it++) {
    const r0 = res(p);
    const J = idx.map(j => { const q = [...p]; q[j] += 1e-4; return res(q).map((v, i) => (v - r0[i]) / 1e-4); });
    // normal equations (J^T J) dp = -J^T r, tiny damping
    const n = idx.length, A = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J[a].reduce((s, v, i) => s + v * J[b][i], 0) + (a === b ? 1e-6 : 0)));
    const g = idx.map((_, a) => -J[a].reduce((s, v, i) => s + v * r0[i], 0));
    for (let c = 0; c < n; c++) { const piv = A[c][c] || 1e-9; for (let rr = 0; rr < n; rr++) if (rr !== c) { const f = A[rr][c] / piv; for (let k = 0; k < n; k++) A[rr][k] -= f * A[c][k]; g[rr] -= f * g[c]; } }
    idx.forEach((j, a) => { p[j] += Math.max(-1, Math.min(1, g[a] / (A[a][a] || 1e-9))); });
    p[0] = Math.max(4, Math.min(13, p[0])); p[1] = Math.max(0, Math.min(1.2, p[1])); p[2] = Math.max(0.5, Math.min(3, p[2]));
  }
  const rms = Math.sqrt(mean(res(p).map(v => v * v)));
  return { vmax: p[0], r: p[1], tau: p[2], d0, rms, fittedTau: free };
}

// The untimed 10 m before `from` (metres) of a standing start, from the legs timed after it: the
// speed curve with the athlete's own tau and only vmax free, so the timed legs come out right.
export function leadLegs(legs, from, tau = TAU_DEFAULT, { r = 0.3, d0 = SPRINT.d0 } = {}) {
  const tAt = (x, v) => { let lo = -r, hi = 20; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (X(m + r, v, tau) - d0 < x) lo = m; else hi = m; } return lo; };
  const err = v => { const t0 = tAt(from, v); let c = 0; return legs.reduce((e, l, i) => { c += l; const d = tAt(from + 10 * (i + 1), v) - t0 - c; return e + d * d; }, 0); };
  let lo = 4, hi = 13;
  for (let i = 0; i < 60; i++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (err(a) < err(b)) hi = b; else lo = a; }
  const v = (lo + hi) / 2, n = Math.round(from / 10);
  return Array.from({ length: n }, (_, j) => r3(tAt(10 * (j + 1), v) - (j ? tAt(10 * j, v) : 0)));
}

// Steps in one leg window [a, b] (clip seconds): fractional, by how much of each step falls in it.
// The first step out of the start (release to first touchdown) counts as a step too.
function stepsIn(steps, a, b) {
  let n = 0;
  for (const s of steps) if (s.step) { const lo = Math.max(a, s.td), hi = Math.min(b, s.td + s.step); if (hi > lo) n += (hi - lo) / s.step; }
  return n;
}

// The timed stretch of an uploaded fly or run-up (no finish heard): the fastest run of steps that fills
// the Freelap time, as many steps as that time takes (2026-11-30, Miška's run-up of 24 Nov uploaded
// again: she ran on past the last gate at an even rate, and the last steady steps put the 20 m four
// steps late, after the finish; the overlay in that video shows the clock running at frames 1058-1333).
function fastestZone(full, lap) {
  const t = median(full.map(s => s.step));
  const n = Math.max(4, Math.round(lap / t));
  if (full.length <= n) return full;
  let best = 0, bestSum = Infinity;
  for (let i = 0; i + n <= full.length; i++) {
    const sum = full.slice(i, i + n).reduce((x, s) => x + s.step, 0);
    if (sum < bestSum - 1e-9) { bestSum = sum; best = i; }
  }
  return full.slice(best, best + n);
}

// The steady stretch of a fly: the longest run of steps within 15 % of the typical step, then, with the
// run's time, its fastest steps, as many as the timed distance takes. Its LAST steps were taken until
// 2026-12-03: on eight 20-30 m flies typed by hand they ran into the slow-down after the finish, whose
// steps stay within 15 % (Stanley's read 2.33-2.50 m among steps of 2.0-2.25; without them each foot's
// steps repeat within 2.8 cm instead of 7.4). Without a time, the last eight.
function flyZone(full, lap) {
  const t = median(full.map(s => s.step));
  let best = [], cur = [];
  for (const s of full) { if (Math.abs(s.step - t) <= 0.15 * t) { cur.push(s); if (cur.length > best.length) best = cur; } else cur = []; }
  return lap ? fastestZone(best, lap) : best.slice(-8);
}

const sidesOf = steps => {
  const side = foot => {
    const m = steps.filter(s => s.foot === foot);
    // the step that starts on this foot, toe to toe (only steps read by the hips-over-toe instants)
    const len = m.filter(s => s.lengthBy === 'mid' && s.length != null).map(s => s.length);
    return { n: m.length, contact: r3(mean(m.filter(s => !s.estContact).map(s => s.contact))), flight: r3(mean(m.filter(s => s.flight != null && !s.estFlight).map(s => s.flight))), ...(len.length >= 2 ? { length: r3(mean(len)), nLength: len.length } : {}) };
  };
  return { l: side('l'), r: side('r') };
};

// Everything the result screens show. video = the server's result, run = the Freelap run (or null).
// How the run looks, per 10 m and for the whole zone, from the side-on steps (sprintLooks). The
// foot in front of the hips in cm: its share of the stance times the stance length (the 10 m's speed
// x the contact), where Freelap timed the step; else the torso-scaled length.
function looksOf(video, out, { hM, windows }) {
  const by = new Map((video.steps ?? []).map((s, i) => [s.frames?.[0], video.looks?.[i] ?? null]));
  const rows = out.steps.map(s => {
    const l = by.get(s.frames?.[0]);
    if (!l) return null;
    const v = s.leg != null && windows?.[s.leg] ? windows[s.leg].v : null;
    const cm = v && s.contact ? l.aheadShare * v * s.contact * 100 : l.ahead * hM * 100;
    return { leg: s.leg, aheadCm: cm, shin: l.shin, trunk: l.trunk, thigh: l.thigh, timed: !!v };
  }).filter(Boolean);
  if (!rows.length) return null;
  const avg = (list, k) => (list.length ? +(list.reduce((a, r) => a + r[k], 0) / list.length).toFixed(k === 'aheadCm' ? 0 : 1) : null);
  const sum = list => (list.length ? { n: list.length, aheadCm: avg(list, 'aheadCm'), shin: avg(list, 'shin'), trunk: avg(list, 'trunk'), thigh: avg(list, 'thigh'), timed: list.every(r => r.timed) } : null);
  return { all: sum(rows), legs: (out.legs ?? []).map((_, k) => sum(rows.filter(r => r.leg === k))) };
}

// Metres run at a time t, from the Freelap 10 m windows [{ a, b, v }]: every 10 m in its own time, the
// speed changing evenly inside each and without a jump at a gate (a 10 m at 10.3 m/s followed by one at
// 9.8 is not a runner who lost 5 % in one frame at the gate; with two 10 m this is one even change of
// speed). Outside the windows the speed at the edge goes on.
export function odometer(windows) {
  const n = windows.length, V = windows.map(w => w.v), L = windows.map(w => w.b - w.a);
  // knot speeds u_j = A_j + (-1)^j t (their mean over each 10 m is its speed); t makes the slopes most alike
  const A = [0]; for (let j = 1; j <= n; j++) A.push(2 * V[j - 1] - A[j - 1]);
  const P = [], Q = []; for (let j = 1; j <= n; j++) { P.push((A[j] - A[j - 1]) / L[j - 1]); Q.push(2 * (j % 2 ? -1 : 1) / L[j - 1]); }
  let num = 0, den = 0; for (let j = 0; j + 1 < n; j++) { num += (P[j] - P[j + 1]) * (Q[j] - Q[j + 1]); den += (Q[j] - Q[j + 1]) ** 2; }
  const t = n > 1 && den > 0 ? -num / den : V[0];
  let u = A.map((a, j) => a + (j % 2 ? -1 : 1) * t);
  // a wild fit (uneven 10 m times): each 10 m at its own speed instead
  const wild = u.some((x, j) => { const v = V[Math.min(j, n - 1)], w = V[Math.max(0, j - 1)]; return !(x > 0.7 * Math.min(v, w) && x < 1.3 * Math.max(v, w)); });
  return time => {
    if (time <= windows[0].a) return (wild ? V[0] : u[0]) * (time - windows[0].a);
    if (time >= windows[n - 1].b) return 10 * n + (wild ? V[n - 1] : u[n]) * (time - windows[n - 1].b);
    const j = windows.findIndex(w => time < w.b), tau = time - windows[j].a;
    return 10 * j + (wild ? V[j] * tau : u[j] * tau + (u[j + 1] - u[j]) / L[j] * tau * tau / 2);
  };
}

export function analyzeSprint(video, run, { mode = null, who = null, height = null, sideLam = null } = {}) {
  const hM = (height ?? SANE.height * 100) / 100;
  const saneLen = len => len >= SANE.length[0] * hM && len <= SANE.length[1] * hM;
  // one step's time is good to a frame either end (about ±5 % at 120 fps): a single step gets room
  const saneStep = len => len >= 0.8 * SANE.length[0] * hM && len <= 1.1 * SANE.length[1] * hM;
  const k0 = mode ?? (run ? modeOfRun(run) : video.modeGuess);
  const kind = k0 === 'rozbeh' ? 'fly' : k0;   // a run-up is analysed like a fly: steady steps at the end
  const raw = video.steps.filter(s => s.contact != null);
  // a late touchdown is mended in an acceleration too (2026-11-24, Miška's 30 m of 22 Nov: l474-482 read 5
  // frames late, the step pair 35 + 23 frames, the run broke and every step after it lost its length)
  const all = cleanSteps(mendLateTouchdowns(raw), { accel: kind === 'accel' && !!video.start, fps: video.fps ?? 120 });
  const legs = runMetres(run) ? run.legs : [];
  // from: metres at the start Freelap did not time (typed runs, 2026-11-29: "prvý úsek sa nezmeral"); the
  // legs given are the ones after it
  const from = legs.length ? run.from || 0 : 0;
  const out = { kind, distance: legs.length ? from + legs.length * 10 : null, legs, ...(from ? { from } : {}), who, dropped: raw.length - all.length };
  if (all.length < 3) return { ...out, steps: [], tooFew: true, legStats: legs.map(l => ({ time: l, speed: r3(10 / l), stepLength: null })), sides: sidesOf([]) };

  if (kind === 'fly') {
    // Top speed: the steps are even, so one frequency for the run, touchdown to touchdown.
    // Filmed in the app: the phone heard the run finish at a known second of the clip, so the timed
    // stretch is exactly the steps before it. Otherwise the steady steps before the slow-down.
    // Only the Freelap stretch is measured, never the run-in (Stanley, 2026-11-18: "nikdy nemeriame
    // nábeh, iba úseky Freelap"): when the phone heard the finish, the steps between start and
    // finish and nothing else, also for a run whose splits did not come (its lap alone); too few
    // seen there means no steps, not the run-in instead. Uploaded without that moment, the steady
    // steps before the slow-down stand in for it.
    const full = all.filter(s => s.step), fin = video.finishAt, lap = run?.lap ?? null;
    const heard = fin != null && lap != null;
    const bySeg = list => Object.values(Object.groupBy(list, s => s.seg)).sort((x, y) => y.length - x.length)[0] ?? [];
    // a step is in the timed stretch when its middle is (2026-11-29, Miška's run-up: 20 m in 2.29 s at
    // 4.0 kr/s is 9 steps, the table showed 8; the step over the first gate, three quarters inside, was
    // put before Freelap). The same rule legOf uses for the 10 m a step belongs to.
    const timed = bySeg(heard ? full.filter(s => s.td + s.step / 2 >= fin - lap && s.td + s.step / 2 < fin) : []);
    if (heard && timed.length < 3) return { ...out, steps: [], tooFew: true, zoneFrom: 'freelap', legStats: legs.map(l => ({ time: l, speed: r3(10 / l), stepLength: null })), sides: sidesOf([]) };
    // a run-up goes on past the last gate at an even rate, so its 20 m is its fastest stretch (checked on the
    // overlay of Miška's run-up); a fly keeps the last steady steps (not checked against a clock yet)
    const zone = heard ? timed : lap && k0 === 'rozbeh' ? fastestZone(bySeg(full), lap) : flyZone(bySeg(full), lap);
    out.zoneFrom = heard ? 'freelap' : 'steps';
    const span = zone.length ? zone.at(-1).td + zone.at(-1).step - zone[0].td : NaN;
    // Metres only where they are measured (Stanley, 2026-11-15: "nech to je reálne, nie 3,7 frekvencia
    // a 2,70 krok"): a step's length is the speed of the Freelap 10 m it lies inside times its own
    // time, and only when the phone heard the finish, so the steps in that 10 m are known. Steps seen
    // outside the timed metres give frequency and contacts, never a length.
    const lap0 = heard ? fin - lap : null;
    const windows = lap0 == null ? [] : legs.map((l, i) => { const a = lap0 + legs.slice(0, i).reduce((x, y) => x + y, 0); return { a, b: a + l, v: 10 / l }; });
    // a step belongs to the 10 m its middle falls in (one crossing the 10 m mark still has a speed)
    const legOf = s => windows.findIndex(w => s.td + s.step / 2 >= w.a && s.td + s.step / 2 < w.b);
    // An uploaded clip (no finish heard): a fly's steps are even, so the run's own speed is used.
    const vRun = legs.length && !windows.length ? (10 * legs.length) / lap : null;
    // Toe to toe by the hips-over-toe instants where both stances were seen side-on enough (the hips
    // pass the toe at MID.side of the side-on rate or more: v / height x 1.1 side-on, withMid); by
    // touchdowns otherwise. Metres from the odometer: the speed has no jump at a gate.
    const X = windows.length ? odometer(windows) : null;
    const lam = sideLamOf(video.sideFit, sideLam ?? undefined);
    if (zone.some(s => s.mid2 != null)) out.sideLam = +lam.toFixed(2);
    out.steps = zone.map(s => {
      const k = legOf(s), v = k >= 0 ? windows[k].v : vRun, m1 = s.mid2 != null ? s.mid - lam * s.midC : null, stepMid = m1 != null ? s.mid2 - lam * s.midC2 - m1 : null;
      const byMid = !!v && stepMid != null && s.midK * hM / v >= MID.side && Math.abs(stepMid - s.step) <= 0.25 * s.step && m1 > s.td - 0.03 && m1 < s.to + 0.03;
      const t1 = byMid ? m1 : s.td, dt = byMid ? stepMid : s.step;
      return { ...s, freq: r3(1 / s.step), leg: k >= 0 ? k : null, length: !v ? null : r3(X && k >= 0 ? X(t1 + dt) - X(t1) : v * dt), ...(byMid ? { lengthBy: 'mid' } : {}) };
    });
    out.freq = r3(zone.length / span);
    out.contact = r3(mean(zone.filter(s => !s.estContact).map(s => s.contact)));
    out.flight = r3(mean(zone.filter(s => !s.estFlight).map(s => s.flight)));
    out.stepTime = r3(span / zone.length);
    out.sides = sidesOf(out.steps);
    // Per 10 m: its own steps' frequency, and the step length that speed and frequency give. A value
    // outside what a sprinter can do means the steps were misread: shown as not measured.
    out.legStats = legs.map((l, k) => {
      const mine = windows.length ? out.steps.filter(s => s.leg === k) : out.steps;
      const f = mine.length >= 2 ? mine.length / mine.reduce((x, s) => x + s.step, 0) : null;
      const len = f ? 10 / l / f : null;
      const real = f && f >= SANE.freq[0] && f <= SANE.freq[1] && saneLen(len);
      return { time: l, speed: r3(10 / l), freq: real ? r3(f) : null, stepLength: real ? r3(len) : null, steps: mine.length };
    });
    // a step whose 10 m came out unreal is not shown with a length either
    for (const s of out.steps) if (s.length != null && (!saneStep(s.length) || (s.leg != null && out.legStats[s.leg]?.stepLength == null) || (s.leg == null && !out.legStats.some(x => x.stepLength != null)))) s.length = null;
    out.sides = sidesOf(out.steps);   // after the unreal lengths are out
    out.measured = out.steps.some(s => s.length != null);
    out.looks = looksOf(video, out, { hM, windows });
    out.perLeg = windows.length > 0;   // each 10 m has its own steps (else one frequency for the run)
    // A run-up is an acceleration (Stanley 2026-11-29: "rozbeh je vlastne akcel, takže môžeme vidieť kde
    // držíme a kde sa zrýchľuje"): the Freelap stretch as above, and every step before it from the
    // start, with its time, contact and frequency (no length: no metres are timed there).
    if (k0 === 'rozbeh') {
      out.mode = 'rozbeh';
      const first = zone[0]?.td ?? Infinity;
      const pre = full.filter(s => s.td + s.step <= first + 0.02 && s.td < first - 0.01);
      while (pre.length && pre[0].step > 0.45) pre.shift();   // walking in, before the run-up
      out.preSteps = pre.length;
      out.steps = [...pre.map(s => ({ ...s, freq: r3(1 / s.step), leg: null, length: null, pre: true })), ...out.steps];
    }
    return out;
  }

  // Acceleration: timer zero is the hand leaving the Touch Pro, about 0.35 s before the first step.
  // When the phone heard the finish (filmed in the app), the Freelap clock gives it too; both are
  // kept so the run-arrival latency can be measured.
  // Only the steps between the start and the finish (2026-11-18): the release seen in the video,
  // else the Freelap clock (the finish the phone heard minus the lap); none after the finish, also
  // when the splits did not come and only the lap is known.
  out.steps = all.map(s => ({ ...s }));
  // an untimed start: its 10 m from the athlete's own curve through the timed ones, only to place the
  // steps in time; the cards and the steps shown are the timed 10 m alone
  const lead = from && legs.length ? leadLegs(legs, from, TAU[who] ?? TAU_DEFAULT) : [];
  const legsT = [...lead, ...legs], lapT = run?.lap ? run.lap + lead.reduce((x, y) => x + y, 0) : null;
  const fromFinish = video.finishAt != null && lapT ? r3(video.finishAt - lapT) : null;
  if (fromFinish != null) out.zeroFromFinish = fromFinish;
  const zero = video.start?.release ?? fromFinish;
  if (zero != null && lapT) out.steps = out.steps.filter(s => s.step != null && s.td >= zero - 0.05 && s.td < zero + lapT);
  // the first step out of the start counts toward the 10 m only when the video saw the start
  const seenStart = zero != null && all.some(s => s.step && s.td - zero <= 0.6);
  if (legs.length && zero != null) {
    const fit = fitAccel(legsT, { tau: TAU[who] ?? TAU_DEFAULT });
    out.fit = { vmax: r3(fit.vmax), tau: r3(fit.tau), r: r3(fit.r), rms: r3(fit.rms) };
    let edge = zero;
    const full = all.filter(s => s.step);
    out.legStats = legsT.map(l => {
      const a = edge, b = edge + l; edge = b;
      const n = seenStart ? stepsIn([{ td: zero, step: full[0].td - zero }, ...full], a, b) : 0;
      // counted steps, and a length only when it is one a runner can make (a standing start's first
      // 10 m has short steps: from 0.5 of body height)
      const len = n ? 10 / n : null;
      return { time: l, speed: r3(10 / l), steps: seenStart ? +n.toFixed(1) : null, stepLength: len && len >= 0.5 * hM && len <= SANE.length[1] * hM ? r3(len) : null, end: r3(b) };
    });
    // Each step's length and speed (Stanley, 2026-11-24: "máš frekvenciu každého kroku a Freelap čas, cez
    // pomer a počet krokov"): the step's measured time on the speed curve that runs through the Freelap
    // gates, so the steps of a 10 m add up to its 10 m. The time is measured to a frame; the speed between
    // two gates is the curve's, smooth, so a stumble inside a 10 m shows in the rate and contact, not here.
    // Not for a step that spans a lost one (over 1.5 times the usual step time): its length would be two.
    // Not from the speed curve: it only rises, and an athlete easing off near the finish got her last
    // steps 2.4 m long (Miška 22 Nov, step time 0.24 -> 0.27 s; her flying runs that day: 2.1 m at the same
    // speed; Stanley: "Miška nemá krok 2.40"). Each 10 m's mean step is its Freelap speed times its mean
    // measured step time; between the 10 m centres it runs linearly; each step's speed is that length over
    // its own measured time, so a slower step shows as slower.
    const usual = median(out.steps.filter(s => s.step != null).map(s => s.step));
    const ok = s => s.step != null && s.step < 1.5 * usual;   // not a step spanning a lost one
    const segL = out.legStats.map((l, k) => {
      const mine = out.steps.filter(s => ok(s) && s.td >= l.end - l.time && s.td < l.end);
      return mine.length >= 2 ? { t: l.end - l.time / 2, L: (10 / l.time) * mean(mine.map(s => s.step)) } : null;
    }).filter(Boolean);
    const lenAt = t => {
      if (!segL.length) return null;
      if (segL.length === 1 || t >= segL.at(-1).t) return segL.at(-1).L;   // past the last 10 m's centre: held, not extended
      let i = segL.findIndex(x => x.t > t); if (i === 0) i = 1;
      const a = segL[i - 1], b = segL[i]; return a.L + ((b.L - a.L) * (t - a.t)) / (b.t - a.t);
    };
    out.steps = out.steps.map(s => {
      if (s.step == null) return s;
      const t1 = s.td - zero, t2 = s.td + s.step - zero, len = posAt(t2, fit) - posAt(t1, fit);
      const L = ok(s) ? lenAt(s.td + s.step / 2) : null;
      return { ...s, modelLength: r3(len), modelSpeed: r3(len / s.step), freq: r3(1 / s.step), at: r3(posAt((t1 + t2) / 2, fit)),
        ...(L != null && L > 0 ? { length: r3(L) } : {}) };
    });
    // A step's speed over it and its two neighbours (lengths over times): one step time is good to a frame
    // at each end (±8 % of a 0.24 s step: Miška's 15th read 10.2 m/s alone) and left and right differ.
    out.steps.forEach((s, i) => {
      if (s.length == null) return;
      const near = out.steps.slice(Math.max(0, i - 1), i + 2).filter(x => x.length != null && x.step != null);
      s.speed = r3(near.reduce((t, x) => t + x.length, 0) / near.reduce((t, x) => t + x.step, 0));
    });
    // Only the steps inside the timed distance, up to the one that crosses its end.
    const endT = out.legStats.at(-1).end, fpsV = video.fps ?? 120;
    // (a touchdown on the finish frame itself starts a step beyond the gate: Miška 22 Nov, r620 at 5.162 s)
    out.steps = out.steps.filter(s => s.td < endT - 0.5 / fpsV && s.step != null);
    out.steps.forEach(s => { s.leg = out.legStats.findIndex(l => s.td < l.end); });
    const tAtX = x => { let lo = 0, hi = 15; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (posAt(m, fit) < x) lo = m; else hi = m; } return lo; };
    out.curve = [2, 5, 10, 15, 20, 30, 40].filter(x => x <= out.distance).map(x => ({ x, v: r3(speedAt(tAtX(x), fit)) }));
    if (lead.length) {
      const k = lead.length;
      out.legStats = out.legStats.slice(k);
      out.steps = out.steps.filter(s => s.leg >= k).map(s => ({ ...s, leg: s.leg - k }));
    }
  }
  // the start not seen and the finish not heard: the Freelap times still stand, only no steps in them
  if (kind === 'accel' && legs.length && !out.legStats) out.legStats = legs.map(l => ({ time: l, speed: r3(10 / l), stepLength: null }));
  out.steps = out.steps.map(s => (s.freq == null && s.step ? { ...s, freq: r3(1 / s.step) } : s));
  if (out.steps.filter(s => s.step).length < 3) return { ...out, steps: [], tooFew: true, sides: sidesOf([]) };
  const st = out.steps, withStep = st.filter(s => s.step);
  // start and end: the first 4 and the last 4 steps (two of each leg), rate as steps over their time
  // (2026-11-29: the start was one step, the end the median of three, so "4,0 → 4,4" disagreed with the
  // step curve drawn as means of 4)
  const rate = l => (l.length ? l.length / l.reduce((x, s) => x + s.step, 0) : NaN);
  const cOk = st.filter(s => Number.isFinite(s.contact) && !s.estContact), fOk = st.filter(s => s.flight != null && !s.estFlight);
  out.freqFrom = r3(rate(withStep.slice(0, 4))); out.freqTo = r3(rate(withStep.slice(-4)));
  out.contactFrom = r3(mean(cOk.slice(0, 4).map(s => s.contact))); out.contactTo = r3(mean(cOk.slice(-4).map(s => s.contact)));
  out.flightFrom = r3(mean(fOk.slice(0, 4).map(s => s.flight)));
  out.flightTo = r3(mean(fOk.slice(-4).map(s => s.flight)));
  out.sides = sidesOf(st.slice(1)); // the first step out of the start is no running step
  // seen from the side: the shin at touchdown and the trunk, per 10 m (the advice reads the first
  // steps out of the start and the rise); no timed window, so no foot-in-front in cm from speed
  out.looks = looksOf(video, out, { hM, windows: null });
  return out;
}

// The athlete's acceleration profile from their own Freelap runs: standing starts of 30 m or
// more (three splits fit the curve without help). F0 = vmax/tau in N/kg, Pmax = F0 vmax / 4.
export function profileFromRuns(runs, who) {
  const mine = runs.filter(r => (!who || r.who === who) && r.legs?.length >= 2 && !r.from);
  const fly = mine.filter(r => modeOfRun(r) === 'fly').map(r => 10 / Math.min(...r.legs));
  const accel = mine.filter(r => r.legs.length >= 3 && modeOfRun(r) === 'accel').sort((a, b) => a.lap / a.legs.length - b.lap / b.legs.length)[0];
  if (!accel) return null;
  const fit = fitAccel(accel.legs);
  const F0 = fit.vmax / fit.tau, flyBest = fly.length ? Math.max(...fly) : null;
  return { run: { at: accel.at, legs: accel.legs }, vmax: r3(fit.vmax), tau: r3(fit.tau), F0: +F0.toFixed(1), Pmax: +((F0 * fit.vmax) / 4).toFixed(1),
    flyBest: r3(flyBest), pctOfFly: flyBest ? Math.round((100 * fit.vmax) / flyBest) : null, rms: r3(fit.rms) };
}
