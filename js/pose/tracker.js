// Finding and following the jumper. Pure functions, unit-tested in Node.

export const boxH = b => b[3] - b[1];
export const boxW = b => b[2] - b[0];
const cx = b => (b[0] + b[2]) / 2;
const cy = b => (b[1] + b[3]) / 2;

export function iou(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  return inter / (boxW(a) * boxH(a) + boxW(b) * boxH(b) - inter || 1);
}

// Similarity of two boxes allowing for movement: centre distance relative to size.
// missed: the person went unseen for at least one sample. Movement over the gap is still
// allowed, but a size jump is not: on IMG_4594 the jumper vanished in the sand for two
// samples and the track jumped to a smaller bystander behind the pit (cost 1.02 < 1.2).
// col: weight of the clothing colour (boxColors, at box[5..10] when the detections carry it).
function linkCost(a, b, frames, missed = false, col = 0, aCol = null) {
  const s = Math.max(boxH(a), boxH(b));
  const d = Math.hypot(cx(a) - cx(b), cy(a) - cy(b)) / s;
  const size = Math.abs(Math.log(boxH(a) / boxH(b)));
  const c = col ? colorGap(aCol ?? a.slice(5, 11), b.slice(5, 11)) : 0;
  return d / Math.max(1, frames / 8) + size * (missed ? 2 : 1) + col * c; // allow more movement over longer gaps
}

// Mean difference of two clothing colours (torso RGB, legs RGB), 0-1; 0 when either is missing.
export function colorGap(a, b) {
  if (!a || !b || a.length < 6 || b.length < 6) return 0;
  let s = 0;
  for (let k = 0; k < 6; k++) { const v = Math.abs(a[k] - b[k]); if (!Number.isFinite(v)) return 0; s += v; }
  return s / 6 / 255;
}
const hasColor = b => b.length >= 11;
// A track's clothing colour, slow to follow, so a blurred frame doesn't redefine the person.
const blendColor = (t, b) => { if (!hasColor(b)) return; const c = b.slice(5, 11); t.col = t.col ? t.col.map((v, k) => 0.7 * v + 0.3 * c[k]) : c; };

// Colour weight used when detections carry colours (2026-11-30, Ostrava, a full hall): in flight
// and at the landing the jumper's box changed shape and the link went to a coach or a child standing
// behind the pit (4 of 15 jumps, cost 0.83-1.17 < 1.2). Stanley in black against the child: colour
// gap 0.29, while one person changes 0.064 (median) to 0.137 (95th percentile) from sample to sample
// on the verified runners. Weight 1.5 adds about 0.1-0.2 to a true link and 0.45 to that swap. Checked
// on the full guide (Modal) of those 13 clips: weight 1.5 kept the jumper through the landing on 4
// clips where 0 lost him and lost none; 3 broke Stanley's 18:38 run (his own links fell apart and a
// chain of dark-clothed bystanders won).
export const COLOR_WEIGHT = 1.5;

// Links per-frame detections into tracks. samples: [{ frame, boxes: [[x1,y1,x2,y2,s]] }].
export function linkTracks(samples, maxCost = 1.2, maxGapSamples = 3, { color = COLOR_WEIGHT } = {}) {
  const tracks = [];
  for (const { frame, boxes } of samples) {
    const used = new Set();
    // Greedy by cost: good enough for a handful of people per frame.
    const pairs = [];
    tracks.forEach((t, ti) => {
      const last = t.points[t.points.length - 1];
      const gap = frame - last.frame;
      if (gap > maxGapSamples * (t.step || 8)) return;
      const missed = gap > 1.5 * (t.step || 8);
      boxes.forEach((b, bi) => pairs.push([linkCost(last.box, b, gap, missed, color, t.col), ti, bi]));
    });
    pairs.sort((a, b) => a[0] - b[0]);
    const taken = new Set();
    for (const [c, ti, bi] of pairs) {
      if (c > maxCost || taken.has(ti) || used.has(bi)) continue;
      const t = tracks[ti];
      t.step = frame - t.points[t.points.length - 1].frame;
      t.points.push({ frame, box: boxes[bi] });
      blendColor(t, boxes[bi]);
      taken.add(ti); used.add(bi);
    }
    boxes.forEach((b, bi) => { if (!used.has(bi)) { const t = { points: [{ frame, box: b }] }; blendColor(t, b); tracks.push(t); } });
  }
  return tracks;
}

// A detection that can't be the athlete (2026-11-22, the hall with the yellow pillars): the detector
// took the whole top half of the picture (the duct, the lights, a pillar) for a person, 0.8-1.0 of the
// frame wide from the top edge down to the middle, on 4 of Miška's 11 jumps. It was the biggest
// "person" there, the pick took it, and the track ended before the board ("no take-off found").
// Measured on those 21 jumps: the 266 dropped boxes were 0.81-1.0 wide and began at the top edge;
// the jumpers' boxes were up to 0.75 wide (in the air beside the phone) and never touched the top.
export const personBox = (b, W, H) => !(boxW(b) > 0.85 * W || (b[1] <= 0.02 * H && boxW(b) > 0.6 * W));

// The jumper: the person who is big in frame, near the centre, and moving.
// Panning keeps the athlete central; spectators are small, off-centre or static.
export function athleteScore(track, W, H) {
  let sum = 0;
  for (const { box } of track.points) {
    const centr = 1 - Math.min(1, Math.abs(cx(box) - W / 2) / (W / 2));
    sum += (boxH(box) / H) * (0.5 + 0.5 * centr);
  }
  const p = track.points;
  const growth = p.length > 1 ? Math.abs(Math.log(boxH(p[p.length - 1].box) / boxH(p[0].box))) : 0;
  const moved = p.length > 1 ? Math.hypot(cx(p[p.length - 1].box) - cx(p[0].box), cy(p[p.length - 1].box) - cy(p[0].box)) / H : 0;
  return sum * (1 + growth + moved);
}

// The clothing colour of a detected person: mean RGB of the torso (20-45 % down the box) and the
// legs (55-85 %), over the middle 40 % of its width, on a sparse grid. rgba: W*H*4 bytes.
export function boxColors(rgba, W, H, b) {
  const part = (y0, y1) => {
    const xa = Math.max(0, Math.round(b[0] + 0.3 * boxW(b))), xb = Math.min(W - 1, Math.round(b[2] - 0.3 * boxW(b)));
    const ya = Math.max(0, Math.round(b[1] + y0 * boxH(b))), yb = Math.min(H - 1, Math.round(b[1] + y1 * boxH(b)));
    const sx = Math.max(1, Math.round((xb - xa) / 6)), sy = Math.max(1, Math.round((yb - ya) / 6));
    let r = 0, g = 0, bl = 0, n = 0;
    for (let y = ya; y <= yb; y += sy) for (let x = xa; x <= xb; x += sx) { const k = (y * W + x) * 4; r += rgba[k]; g += rgba[k + 1]; bl += rgba[k + 2]; n++; }
    return n ? [r / n, g / n, bl / n].map(Math.round) : [NaN, NaN, NaN];
  };
  return [...part(0.2, 0.45), ...part(0.55, 0.85)];
}

// How the camera moved between two samples: the median shift of every person linked across them.
// A crowd stands still in the hall, so its median shift is the pan; null with fewer than 3 people.
export function cameraShifts(tracks, minPeople = 3) {
  const by = new Map();
  for (const t of tracks) for (let i = 1; i < t.points.length; i++) {
    const a = t.points[i - 1], b = t.points[i];
    const k = `${a.frame}>${b.frame}`;
    (by.get(k) ?? by.set(k, []).get(k)).push([cx(b.box) - cx(a.box), cy(b.box) - cy(a.box)]);
  }
  const med = v => { const s = [...v].sort((x, y) => x - y); return s[s.length >> 1]; };
  const out = new Map();
  for (const [k, v] of by) if (v.length >= minPeople) out.set(k, [med(v.map(d => d[0])), med(v.map(d => d[1]))]);
  return out;
}

// How fast a person moves through the hall, in body heights per second (80th percentile over the
// track, so a runner who first stands at the start still counts). null when the pan is unknown.
export function hallSpeed(track, cam, fps) {
  const v = [];
  for (let i = 1; i < track.points.length; i++) {
    const a = track.points[i - 1], b = track.points[i], c = cam.get(`${a.frame}>${b.frame}`);
    if (!c) continue;
    const d = Math.hypot(cx(b.box) - cx(a.box) - c[0], cy(b.box) - cy(a.box) - c[1]) / Math.max(boxH(a.box), boxH(b.box));
    v.push(d * fps / (b.frame - a.frame));
  }
  if (v.length < 4) return null;
  v.sort((x, y) => x - y);
  return v[Math.floor(0.8 * v.length)];
}

// With opts.fps, a person who stands still in the hall scores less (2026-11-30, Ostrava, a full
// hall, the phone following the run from far away: on 5 of 15 jumps the pick was a child or a
// coach standing near the phone, big for the whole clip, while the runner was small and in several
// short tracks). Measured on those 13 clips: the wrongly picked bystanders moved 0.35-1.05 body
// heights/s (80th percentile), the runners 1.2-5.2. Below 0.6 the score drops to a tenth; from
// 1.6 up it is unchanged.
export function scoreTracks(tracks, W, H, { fps = null } = {}) {
  const cam = fps > 0 ? cameraShifts(tracks) : null;
  return tracks.map(t => {
    const base = athleteScore(t, W, H), v = cam ? hallSpeed(t, cam, fps) : null;
    return { t, base, v, s: v != null ? base * Math.min(1, Math.max(0.1, v - 0.6)) : base };
  });
}
export function pickAthlete(tracks, W, H, opts = {}) {
  let best = null, bestScore = -1;
  for (const { t, s } of scoreTracks(tracks, W, H, opts)) if (s > bestScore) { bestScore = s; best = t; }
  return best;
}
// Pieces of one person's track joined before the pick (2026-12-04, Miška's run-up 12:42: a man with a
// vacuum hose walked close past the phone, big for 1.2 s, while the phone followed her small and in two
// pieces, 752-1088 and 1112-1472, split where he passed in front of her. Each piece alone scored under
// him and he was posed instead of her; joined, she wins). A piece joins when it starts within maxGap
// frames after another ended, within 0.6 body heights to the side, under 2.5 times bigger or smaller (as rejoinTracks: a box
// clipped by the person passing in front is small at the join).
export function chainTracks(tracks, maxGap) {
  const sorted = [...tracks].sort((a, b) => a.points[0].frame - b.points[0].frame), used = new Set(), out = [];
  for (const t of sorted) {
    if (used.has(t)) continue;
    used.add(t);
    const pts = [...t.points];
    for (;;) {
      const end = pts[pts.length - 1];
      const next = sorted.find(u => !used.has(u) && u.points[0].frame > end.frame && u.points[0].frame - end.frame <= maxGap
        && Math.abs(cx(u.points[0].box) - cx(end.box)) < 0.6 * Math.max(boxH(end.box), boxH(u.points[0].box))
        && Math.abs(Math.log(boxH(u.points[0].box) / boxH(end.box))) < Math.log(2.5));
      if (!next) break;
      used.add(next);
      pts.push(...next.points);
    }
    out.push(pts.length === t.points.length ? t : { ...t, points: pts });
  }
  return out;
}

// What the pick saw, for the server's stats: the best few tracks with their span and size.
export function pickSummary(tracks, W, H, opts = {}, n = 6) {
  const med = v => { const a = [...v].sort((x, y) => x - y); return a[a.length >> 1]; };
  return scoreTracks(tracks, W, H, opts).sort((a, b) => b.s - a.s).slice(0, n).map(({ t, base, v, s }) => ({
    from: t.points[0].frame, to: t.points.at(-1).frame, n: t.points.length, h: +(med(t.points.map(p => boxH(p.box))) / H).toFixed(3), h0: +(boxH(t.points[0].box) / H).toFixed(3), h1: +(boxH(t.points.at(-1).box) / H).toFixed(3),
    x0: Math.round(cx(t.points[0].box)), x1: Math.round(cx(t.points.at(-1).box)), y: Math.round(med(t.points.map(p => p.box[3]))),
    base: +base.toFixed(2), v: v == null ? null : +v.toFixed(2), s: +s.toFixed(2) }));
}

// Joins to the athlete's track the tracks that pick up where it was lost, within maxGap frames
// and about one body width to the side: a drop jump filmed low loses the head out of the top of
// the picture in the air, the detector loses the person, and the landing came back as a new
// track that the athlete pick left out (2026-11-17, Stanley 15:18: no landing, no RSI).
// back = false joins only the tracks after it (a jump: the landing; the far start is left as it was).
export function rejoinTracks(athlete, tracks, maxGap, { back = true } = {}) {
  const pts = athlete.points;
  for (;;) {
    const end = pts[pts.length - 1];
    const next = tracks
      .filter(t => t !== athlete && t.points[0].frame > end.frame && t.points[0].frame - end.frame <= maxGap)
      .filter(t => Math.abs(cx(t.points[0].box) - cx(end.box)) < 0.6 * boxH(end.box)
        && Math.abs(Math.log(boxH(t.points[0].box) / boxH(end.box))) < Math.log(2.5))
      .sort((a, b) => a.points[0].frame - b.points[0].frame)[0];
    if (!next) break;
    pts.push(...next.points);
    tracks.splice(tracks.indexOf(next), 1);
  }
  // and the other way, when the pick was the landing part
  for (;;) {
    if (!back) return athlete;
    const start = pts[0];
    const prev = tracks
      .filter(t => t !== athlete && t.points.at(-1).frame < start.frame && start.frame - t.points.at(-1).frame <= maxGap)
      .filter(t => Math.abs(cx(t.points.at(-1).box) - cx(start.box)) < 0.6 * boxH(start.box)
        && Math.abs(Math.log(boxH(t.points.at(-1).box) / boxH(start.box))) < Math.log(2.5))
      .sort((a, b) => b.points.at(-1).frame - a.points.at(-1).frame)[0];
    if (!prev) return athlete;
    pts.unshift(...prev.points);
    tracks.splice(tracks.indexOf(prev), 1);
  }
}

// Constant-velocity guess of where the athlete's box will be at `frame`,
// from the two nearest known points on the side we're extending from.
export function predictBox(points, frame) {
  const n = points.length;
  if (n === 1) return points[0].box.slice(0, 4);
  const [a, b] = frame < points[0].frame ? [points[1], points[0]] : [points[n - 2], points[n - 1]];
  const t = (frame - b.frame) / (b.frame - a.frame);
  return [0, 1, 2, 3].map(k => b.box[k] + (b.box[k] - a.box[k]) * t);
}

// Search window around a predicted box: big enough to re-find a small, moving athlete.
export function searchRoi(box, W, H, grow = 3) {
  const w = Math.max(boxW(box) * grow, boxH(box) * grow * 0.8, 160);
  const h = Math.max(boxH(box) * grow, 160);
  const x = Math.max(0, Math.min(W - w, cx(box) - w / 2));
  const y = Math.max(0, Math.min(H - h, cy(box) - h / 2));
  return [x, y, Math.min(w, W), Math.min(h, H)];
}

// Box for every frame from first to last known point, linearly interpolated.
export function interpolateBoxes(points, first, last) {
  const out = new Map();
  let k = 0;
  for (let f = first; f <= last; f++) {
    while (k < points.length - 2 && points[k + 1].frame < f) k++;
    const a = points[k], b = points[Math.min(k + 1, points.length - 1)];
    if (f <= a.frame || a === b) { out.set(f, a.box.slice(0, 4)); continue; }
    if (f >= b.frame) { out.set(f, b.box.slice(0, 4)); continue; }
    const t = (f - a.frame) / (b.frame - a.frame);
    out.set(f, [0, 1, 2, 3].map(i => a.box[i] + (b.box[i] - a.box[i]) * t));
  }
  return out;
}

// Tight box around confident keypoints, or null if too few are confident.
export function boxFromKeypoints(kp, minScore, minCount = 8) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, n = 0;
  for (let j = 0; j < kp.length / 3; j++) {
    if (kp[j * 3 + 2] < minScore) continue;
    const x = kp[j * 3], y = kp[j * 3 + 1];
    x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); n++;
  }
  if (n < minCount) return null;
  // Keypoints sit inside the body outline: add a margin for head top and limbs.
  const mw = (x2 - x1) * 0.1, mh = (y2 - y1) * 0.12;
  return [x1 - mw, y1 - mh, x2 + mw, y2 + mh * 0.5];
}

// Picks the detection that best continues the track.
// col: the athlete's clothing colour (a track's .col), weighed as in linkTracks when given.
export function bestMatch(boxes, predicted, col = null, w = COLOR_WEIGHT) {
  let best = null, bestCost = Infinity;
  for (const b of boxes) {
    const c = linkCost(predicted, b, 8, false, col && hasColor(b) ? w : 0, col);
    if (c < bestCost) { bestCost = c; best = b; }
  }
  return bestCost < 1.2 ? best : null;
}
