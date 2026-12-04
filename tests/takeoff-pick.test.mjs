// The take-off among the foot contacts (server/takeoff.mjs chooseTakeoff). The rows are the server's own
// numbers on two real runs where "the first step that rose over 1.7" took the step before the board:
// Stanley's jump of 30 Nov 2026 re-read on 4 Dec (job WTUuA34B: flight 0.93 s, 4.47 m/s upward, no
// landing) and his run-through of 30 Nov (job pEITCkVj). Columns: touchdown frame, toe-off frame,
// rise (torso lengths a second), hips over ankles (torso lengths), torso (px).
import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseTakeoff, RISE_MIN, RISE_SURE } from '../server/takeoff.mjs';

const S = rows => rows.map(([f0, f1, rise, tall, torso]) => ({ f0, f1, rise: rise ?? NaN, tall: tall ?? NaN, torso: torso ?? NaN }));
const JUMP = { dt: 0.008337, rows: [
    [302, 322, 1.31, 2.063, 20],
    [343, 362, 3.86, 1.926, 22],
    [368, 389, 2.41, 1.858, 24.1],
    [411, 428, 0.13, 1.906, 27.4],
    [446, 462, 1.62, 2.003, 29.6],
    [471, 491, 3.28, 1.332, 39.8],
    [498, 518, 1.27, 1.343, 42.2],
    [579, 597, 1.27, 1.878, 63],
    [613, 628, -1.06, 2.029, 70.6],
    [644, 655, 0.08, 1.672, 92.9],
    [672, 687, 1.7, 1.664, 104.2],
    [692, 709, 4.02, 1.374, 111.8],
    [722, 735, 0.03, 1.504, 105.2],
    [746, 768, -2.74, 0.909, 101.6],
    [785, 794, -9.51, 0.274, 71],
    [802, 819, null, 0.837, 67.5],
  ] };
const RUN = { dt: 0.008337, rows: [
    [431, 456, 7.16, 1.591, 24.6],
    [488, 512, 5.3, 1.02, 33.2],
    [573, 589, 0.58, 1.866, 36.6],
    [607, 622, -0.79, 1.72, 45.8],
    [638, 656, -0.01, 1.763, 49.7],
    [670, 680, 1.92, 1.625, 60.2],
    [706, 721, 2.68, 1.933, 66.1],
    [732, 746, -0.34, 1.606, 77.3],
    [763, 779, -2.18, 1.668, 79.5],
    [784, 802, 2.78, 1.545, 75.9],
    [815, 827, -0.56, 1.449, 77.8],
  ] };

test('a step before the board that barely rose gives way to the board contact', () => {
  const j = S(JUMP.rows), i = chooseTakeoff(j, JUMP.dt);
  assert.deepEqual([j[i].f0, j[i].f1], [692, 709]);
  assert.ok(j[i - 1].rise >= RISE_MIN && j[i - 1].rise < RISE_SURE, 'the step before is the borderline one');
  const r = S(RUN.rows), k = chooseTakeoff(r, RUN.dt);
  assert.deepEqual([r[k].f0, r[k].f1], [706, 721]);
});

test('a clear first step stays the take-off even when a later one rose more', () => {
  // the board at 3.3, the step out of the pit at 9.0 (run-through IMG_4653)
  const s = S([[100, 115, 0.4, 2.0, 200], [130, 146, 3.3, 2.0, 200], [165, 180, 9.0, 2.0, 200]]);
  assert.equal(chooseTakeoff(s, 1 / 120), 1);
});

test('a borderline step with no clear step right after it stays', () => {
  const flight = S([[100, 115, 0.4, 2.0, 200], [130, 146, 1.8, 2.0, 200], [160, 172, 0.1, 2.0, 200]]);
  assert.equal(chooseTakeoff(flight, 1 / 120), 1);
  // a clear step, but half a second later: out of the pit, not the board
  const late = S([[100, 115, 0.4, 2.0, 200], [130, 146, 1.8, 2.0, 200], [210, 225, 5.0, 2.0, 200]]);
  assert.equal(chooseTakeoff(late, 1 / 120), 1);
  assert.equal(chooseTakeoff(S([[100, 115, 0.4, 2.0, 200], [130, 146, 1.2, 2.0, 200]]), 1 / 120), -1);
});
