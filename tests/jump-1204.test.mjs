// 4 Dec 2026 jumps (Stanley and Miška, phone following, Freelap 11-1 m): board toe-offs named late and
// the take-off check on a following phone. Hand truth from zoomed frames (td = first frame on the
// board, to = last). Local clips only (tests/real/_work/p1204).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { analyzeJump, lateToeOff } from '../js/analysis/jump.js';
import { fromWire } from '../js/cloud.js';
import { J } from '../js/pose/models.js';

const dir = new URL('./real/_work/p1204/att/', import.meta.url);
const pose = id => { try { const f = readdirSync(dir).find(x => x.includes(id) && x.endsWith('.pose')); return f ? fromWire(JSON.parse(readFileSync(new URL(f, dir)))) : null; } catch { return null; } };

// 14:50, 6,70 m, Freelap 1,08: refused as "no take-off" on the phone (vx -11,9, vy -0,18 m/s). The
// server named the toe-off 1121; the toe is on the board through 1116 and up from 1117.
test('Stanley 14:50: the late toe-off is moved and the jump is found, with and without Freelap', { skip: !existsSync(dir) || !pose('1796392227') }, () => {
  const r = pose('1796392227');
  for (const split of [null, 1.08]) {
    const j = analyzeJump(r, 'male', r.ts, { height: 186, takeoffFoot: 'r', sideLam: 0.45, split });
    assert.equal(j.error, undefined, `split ${split}: ${j.error} ${JSON.stringify(j.noTakeoff)}`);
    assert.ok(Math.abs(j.takeoff.td - 1099) <= 1 && Math.abs(j.takeoff.to - 1116) <= 1, `${j.takeoff.td}-${j.takeoff.to}`);
    assert.equal(j.takeoffFoot, 'r');
    assert.ok(j.flight.vyTO > 2 && j.flight.vyTO < 3.2, `vy ${j.flight.vyTO}`);
  }
});

// 13:59 (1796387549): named 1013, on the frames the toe leaves the board at 1009-1010.
test('Stanley 13:59: the toe-off named 4 frames late comes back to the hand frames', { skip: !existsSync(dir) || !pose('1796387549') }, () => {
  const r = pose('1796387549'), j = analyzeJump(r, 'male', r.ts, { height: 186, takeoffFoot: 'r', sideLam: 0.45, split: 1.07, legs: [{ from: 21, to: 11, s: 1.07 }, { from: 11, to: 1, s: 1.07 }] });
  assert.ok(j.takeoff.to >= 1009 && j.takeoff.to <= 1010, `${j.takeoff.to}`);
  // his steps alternate 0.3-0.45 m left/right here, and that much moves with the view term: the
  // left/right difference carries 9 cm, the farthest step 10 (it was 4 for every step)
  const R = j.runupSteps, far = R.steps.filter(x => x.length != null).sort((a, b) => b.n - a.n)[0];
  assert.ok(R.lrPm > 0.06, `lrPm ${R.lrPm}`); assert.ok(far.pm > 0.08 && far.viewPm > 0.05, `${far.pm} ${far.viewPm}`);
});

// A foot under 0.3 torso up at the named toe-off stays (1796391423: 0.19 from the phone tilting, toe
// down to 806 by eye, named 804).
test('lateToeOff moves only a foot clearly in the air', () => {
  const N = 40, torso = 200;
  const kp = (footY, swingY) => {
    const k = new Array(J.length * 3).fill(0);
    const put = (n, x, y) => { const i = J.indexOf(n) * 3; k[i] = x; k[i + 1] = y; k[i + 2] = 0.9; };
    put('lsho', 500, 500); put('rsho', 510, 500); put('lhip', 500, 500 + torso); put('rhip', 510, 500 + torso);
    for (const n of ['rheel', 'rbigtoe']) put(n, 520, footY);
    for (const n of ['lheel', 'lbigtoe']) put(n, 480, swingY);
    return k;
  };
  // on the ground at 1000 for frames 10-25, then up 15 px a frame
  const track = Array.from({ length: N }, (_, i) => kp(i <= 25 ? 1000 : 1000 - 15 * (i - 25), 900));
  assert.equal(lateToeOff(track, { TD: 10, TO: 31 }).TO, 26);   // 90 px = 0.45 torso up at 31: back to 26 (15 px)
  assert.equal(lateToeOff(track, { TD: 10, TO: 28 }).TO, 28);   // 45 px = 0.23 torso: left as named
  assert.equal(lateToeOff(track, { TD: 10, TO: 25 }).TO, 25);
});
