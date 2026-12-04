// Cone times read in the picture (conetimes.js). 4 Dec 2026: seven run-ups filmed from further back
// across the hall, where every time before the board came out 10-15 % long (the 10.2 m Freelap cone
// passed 1.19 s before the board for Freelap's 1.06 s). The old window of ±12 % around the unstretched
// times kept only the board cone and the 5.2 m disc; one stretch fitted to all crossings keeps them all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { coneTimes } from '../js/analysis/conetimes.js';
import { JI } from '../js/pose/models.js';

const FPS = 120;
// an athlete running left at a steady picture speed, hips at x(t), feet on y = 1000, torso 100 px;
// a static camera and cones standing on his line (base y 1010)
function scene({ v = 9.43, far = 9.17, stretch = 1.12, cones = [0.2, 5.2, 10.2, 15.2], tBoard = 4, missBoard = false }) {
  const N = Math.round(5 * FPS), ts = Array.from({ length: N }, (_, i) => i / FPS);
  // picture time before the board for a point D m before it (stretched by one factor)
  const before = D => stretch * (D <= 10.2 ? (D - 0.2) / v : 10 / v + (D - 10.2) / far);
  // the hips' x in the picture: 1000 px at the board's moment, 60 px per picture second... any monotone
  // map works; a cone at D stands where the hips are at tBoard - before(D)
  const hx = t => 1000 - 60 * t;
  const track = ts.map(t => {
    const kp = new Array(Object.keys(JI).length * 3).fill(0);
    const set = (n, x, y) => { kp[JI[n] * 3] = x; kp[JI[n] * 3 + 1] = y; kp[JI[n] * 3 + 2] = 0.9; };
    const x = hx(t);
    set('lhip', x, 900); set('rhip', x, 900); set('lsho', x, 800); set('rsho', x, 800);
    for (const n of ['lbigtoe', 'rbigtoe', 'lheel', 'rheel']) if (n in JI) set(n, x, 1000);
    return kp;
  });
  const det = {};
  for (let i = 0; i < N; i++) det[i] = cones.filter(D => !(missBoard && D === 0.2)).map(D => [hx(tBoard - before(D)), 1010, 8, 10]);
  return { det, track, ts, td: Math.round(tBoard * FPS) };
}

test('cone times: every cone kept when the picture stretches the times 12 %', () => {
  const s = scene({});
  const c = coneTimes(s.det, s.track, s.ts, { td: s.td, legs: [1.09, 1.06] });
  assert.deepEqual(c.crossings.map(x => x.cone), [0.2, 5.2, 10.2, 15.2]);
  assert.deepEqual(Object.keys(c.marks).map(Number).sort((a, b) => a - b), [1, 6, 11, 16]);
  assert.ok(Math.abs(c.stretch - 1.12) < 0.02, `stretch ${c.stretch}`);
});

test('cone times: no stretch and the 8 % of 20 Nov still give the same cones', () => {
  for (const stretch of [1.0, 1.08]) {
    const s = scene({ stretch, cones: [0.2, 5.2, 10.2, 20.2] });
    const c = coneTimes(s.det, s.track, s.ts, { td: s.td, legs: [1.09, 1.06] });
    assert.deepEqual(c.crossings.map(x => x.cone), [0.2, 5.2, 10.2, 20.2], `stretch ${stretch}`);
  }
});

test('cone times: no board cone seen and the take-off a quarter second early, the rest still placed', () => {
  // the touchdown named 0.25 s before the board (rb…5840 on 4 Dec: 0.27 s)
  const s = scene({ missBoard: true });
  const c = coneTimes(s.det, s.track, s.ts, { td: s.td - Math.round(0.25 * FPS), legs: [1.18, 1.15] });
  assert.deepEqual(c.crossings.map(x => x.cone), [5.2, 10.2, 15.2]);
});
