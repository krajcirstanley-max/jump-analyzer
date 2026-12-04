import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkTracks, pickAthlete, predictBox, interpolateBoxes, boxFromKeypoints, bestMatch, searchRoi, iou } from '../js/pose/tracker.js';

const W = 1080, H = 1920;
// Athlete runs toward the camera: grows from 40 px to 900 px tall, centred.
// Two spectators stand still, small, off to the side.
function scene(frames) {
  return frames.map(f => {
    const t = f / 880, h = 40 + 860 * t * t, x = 540 + 60 * Math.sin(f / 50);
    return {
      frame: f,
      boxes: [
        [x - h * 0.2, 900 - h * 0.6, x + h * 0.2, 900 + h * 0.4, 0.9],
        [100, 880, 115, 920, 0.6],
        [950, 870, 968, 915, 0.5],
      ],
    };
  });
}

test('links detections into tracks and picks the jumper over spectators', () => {
  const samples = scene(Array.from({ length: 111 }, (_, i) => i * 8));
  const tracks = linkTracks(samples);
  const a = pickAthlete(tracks, W, H);
  assert.ok(a.points.length > 100, `athlete track has ${a.points.length} points`);
  assert.ok(a.points.at(-1).box[3] - a.points.at(-1).box[1] > 800);
});

test('picks the jumper even when he is detected only in the last third', () => {
  const samples = scene(Array.from({ length: 111 }, (_, i) => i * 8)).map(s =>
    s.frame < 600 ? { ...s, boxes: s.boxes.slice(1) } : s);
  const a = pickAthlete(linkTracks(samples), W, H);
  assert.ok(a.points[0].frame >= 600 && a.points.at(-1).box[3] - a.points.at(-1).box[1] > 800);
});

test('does not jump to a smaller bystander after losing the jumper in the sand (IMG_4594)', () => {
  const jumper = { 488: [426, 875, 625, 1205, 1], 496: [461, 997, 620, 1192, 1], 504: [442, 1037, 615, 1207, 1] };
  const bystander = f => [362 + (f - 528) * 4, 897 - (f - 528), 397 + (f - 528) * 4, 993 - (f - 528), 1];
  const samples = [];
  for (let f = 488; f <= 560; f += 8) samples.push({ frame: f, boxes: [jumper[f], f >= 528 ? bystander(f) : null].filter(Boolean) });
  const t = linkTracks(samples).find(tr => tr.points[0].frame === 488);
  assert.equal(t.points.at(-1).frame, 504);
});

test('constant-velocity prediction both ways', () => {
  const pts = [{ frame: 0, box: [0, 0, 10, 10] }, { frame: 8, box: [8, 0, 18, 10] }];
  assert.deepEqual(predictBox(pts, 16), [16, 0, 26, 10]);
  assert.deepEqual(predictBox(pts, -8), [-8, 0, 2, 10]);
});

test('interpolates a box for every frame', () => {
  const m = interpolateBoxes([{ frame: 0, box: [0, 0, 10, 10] }, { frame: 4, box: [4, 0, 14, 10] }], 0, 4);
  assert.equal(m.size, 5);
  assert.deepEqual(m.get(2), [2, 0, 12, 10]);
});

test('box from keypoints needs enough confident points', () => {
  const kp = new Float32Array(21 * 3);
  for (let j = 0; j < 21; j++) { kp[j * 3] = 100 + j; kp[j * 3 + 1] = 200 + j * 10; kp[j * 3 + 2] = j < 5 ? 0.1 : 0.9; }
  const b = boxFromKeypoints(kp, 0.3);
  assert.ok(b[0] < 105 && b[2] > 120 && b[1] < 250);
  assert.equal(boxFromKeypoints(kp, 0.95), null);
});

test('best match rejects a far-away person', () => {
  const pred = [500, 500, 600, 800];
  assert.deepEqual(bestMatch([[510, 505, 610, 805, 0.9], [100, 100, 120, 140, 0.9]], pred).slice(0, 4), [510, 505, 610, 805]);
  assert.equal(bestMatch([[100, 100, 120, 140, 0.9]], pred), null);
});

test('search window stays inside the frame and is not tiny', () => {
  const r = searchRoi([1070, 10, 1080, 30], W, H);
  assert.ok(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= W && r[3] >= 160);
  assert.ok(iou([0, 0, 10, 10], [5, 0, 15, 10]) > 0.3);
});

test('personBox leaves out the top-half "person" of the pillar hall, keeps a jumper beside the phone', async () => {
  const { personBox } = await import('../js/pose/tracker.js');
  const W = 1080, H = 1920;
  assert.equal(personBox([2.8, 5.2, 873.8, 981.2], W, H), false);    // IMG_5244: duct + lights from the top edge
  assert.equal(personBox([-3, 10, 967, 973], W, H), false);          // IMG_5247
  assert.equal(personBox([284, 526, 1094, 1058], W, H), true);       // a jumper in the air, 0.75 wide
  assert.equal(personBox([653, 905, 834, 1417], W, H), true);
});

test('rejoinTracks with back = false joins the landing after the pick, not the start before it', async () => {
  const { rejoinTracks } = await import('../js/pose/tracker.js');
  const t = (f0, f1, x, h) => ({ points: [f0, f1].map(frame => ({ frame, box: [x, 500, x + h / 3, 500 + h] })) });
  const before = t(0, 80, 500, 200), pick = t(100, 300, 520, 300), after = t(330, 400, 540, 320);
  const tracks = [before, pick, after];
  rejoinTracks(pick, tracks, 60, { back: false });
  assert.deepEqual([pick.points[0].frame, pick.points.at(-1).frame], [100, 400]);
  assert.ok(tracks.includes(before));
});

test('a full hall: picks the small runner over a big child standing still, with the phone panning (30 Nov)', () => {
  // the phone pans 6 px per sample from frame 300; everyone standing slides by the pan
  const pan = f => (f < 300 ? 0 : -(f - 300) * 0.75);
  const samples = Array.from({ length: 100 }, (_, i) => i * 8).map(f => {
    const crowd = [[200, 900], [700, 950], [850, 880], [400, 1000]].map(([x, y]) => [x + pan(f), y - 60, x + pan(f) + 30, y + 60, 0.8]);
    const child = [300 + pan(f), 700, 420 + pan(f), 1100, 0.9];          // big, central-ish, never moves in the hall
    const t = Math.min(1, f / 790), h = 60 + 140 * t;                     // the runner: small, comes closer
    const rx = f < 300 ? 340 + f * 0.67 : 540;                            // runs across, then the phone follows him
    const runner = [rx - h * 0.2, 960 - h * 0.6, rx + h * 0.2, 960 + h * 0.4, 0.8];
    return { frame: f, boxes: [...crowd, child, runner] };
  });
  const tracks = () => linkTracks(samples);
  const old = pickAthlete(tracks(), W, H);
  assert.ok(old.points[0].box[1] === 700, 'without the frame rate the big child still wins (unchanged behaviour)');
  const a = pickAthlete(tracks(), W, H, { fps: 120 });
  assert.notEqual(a.points[0].box[1], 700, 'the runner, not the child');
});

// 4 Dec 2026, Miška's run-up 12:42: her two pieces join and outscore a big passer-by.
test('chainTracks joins the pieces of a small runner split by a passer-by', async () => {
  const { chainTracks, pickAthlete } = await import('../js/pose/tracker.js');
  const W = 1080, H = 1920, box = (x, h, y = 1100) => [x - h * 0.2, y - h, x + h * 0.2, y, 0.9];
  const run = (a, b, h0, h1) => ({ points: Array.from({ length: (b - a) / 8 + 1 }, (_, i) => ({ frame: a + 8 * i, box: box(600, H * (h0 + (h1 - h0) * i / ((b - a) / 8))) })) });
  const man = { points: Array.from({ length: 19 }, (_, i) => ({ frame: 1024 + 8 * i, box: box(1050 - 55 * i, 0.214 * H, 1404) })) };
  const tracks = [run(752, 1088, 0.04, 0.06), man, run(1112, 1472, 0.062, 0.09)];
  assert.equal(pickAthlete(tracks, W, H), man);   // the pieces alone lose
  const chained = chainTracks(tracks, 60);
  assert.equal(chained.length, 2);
  const pick = pickAthlete(chained, W, H);
  assert.equal(pick.points[0].frame, 752); assert.equal(pick.points.at(-1).frame, 1472);
});
