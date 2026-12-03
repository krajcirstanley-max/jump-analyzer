import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceFraction, expectedDistance, runupNorm, adjustForRunup, runupTable, fullFrom, judgedSteps, workingSteps, assumeRunup, lossShare, speedFraction } from '../js/analysis/runup.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test('run-up: distance share follows Béres 2014 at 6-12 strides and is 1 at 18', () => {
  near(distanceFraction(6), 0.805); near(distanceFraction(10), 0.878); near(distanceFraction(12), 0.90);
  near(distanceFraction(18), 1); near(distanceFraction(11), 0.889);
  near(distanceFraction(4), 0.805);   // no data under 6: read as 6
});

test('run-up: expected distance from the full run-up PB', () => {
  const e = expectedDistance(10, 7.0);
  near(e.mid, 6.146); near(e.lo, 7.0 * 0.838); near(e.hi, 7.0 * 0.908);
  assert.equal(expectedDistance(4, 7), null);
  assert.equal(expectedDistance(10, null), null);
  near(fullFrom(12, 6.3), 7.0);
});

test('run-up: speed-dependent norms move, the rest stay', () => {
  assert.deepEqual(runupNorm('takeoffAngle', [19, 27], 8), [22, 30]);
  assert.deepEqual(runupNorm('kneeTD', [160, 178], 6), [150, 168]);
  assert.deepEqual(runupNorm('legTD', [55, 65], 6), [55, 65]);
  assert.deepEqual(runupNorm('takeoffAngle', [19, 27], 18), [19, 27]);
  const loss = runupNorm('speedLossTO', [-22, -12], 6);
  near(loss[0], -13.86); near(loss[1], -7.56);
  const dist = runupNorm('estDistance', [7.8, 8.6], 10, { pb: 7.0 });
  near(dist[0], 7.0 * 0.838);
});

test('run-up: a 25° take-off from 8 steps is in range, not a fault', () => {
  const m = [{ key: 'takeoffAngle', value: 28.5, norm: [19, 27], status: 'high' }, { key: 'legTD', value: 60, norm: [55, 65], status: 'ok' }];
  const out = adjustForRunup(m, 8);
  assert.equal(out[0].status, 'ok');
  assert.deepEqual(out[0].fullNorm, [19, 27]);
  assert.equal(out[1], m[1]);
  assert.equal(adjustForRunup(m, null), m);
});

test('run-up: judged steps are the confirmed ones, else only a count with the start seen', () => {
  assert.equal(judgedSteps(14, { seen: false, count: 10 }), 14);
  assert.equal(judgedSteps(null, { seen: true, count: 10 }), 10);
  assert.equal(judgedSteps(null, { seen: false, count: 10 }), null);
});

test('run-up: the what-if works with the judged count, else with the steps counted when the start was out of view', () => {
  assert.deepEqual(workingSteps(12, { count: 10, seen: false }), { steps: 12, assumed: false });
  // IMG_4677: 10 steps on the video, the start not seen: a lower bound, used as counted and flagged
  assert.deepEqual(workingSteps(null, { count: 10, seen: false, range: [10, 18] }), { steps: 10, assumed: true });
  assert.deepEqual(workingSteps(null, { count: 9, seen: false, range: [10, 18] }), { steps: 10, assumed: true });
  // the lowest target of all the counts it could have been
  for (const n of [12, 14, 16, 18]) assert.ok(speedFraction(10) < speedFraction(n));
  // under 6 steps there is no data to assume a run-up from; no count, no assumption
  assert.deepEqual(workingSteps(null, { count: 4, seen: false }), { steps: null, assumed: false });
  assert.deepEqual(workingSteps(null, null), { steps: null, assumed: false });
  // judgedSteps is unchanged: the norms on the screen and the Progres table still ignore a partial count
  assert.equal(judgedSteps(null, { seen: false, count: 10 }), null);
});

test('run-up: finished metrics moved to an assumed count keep hidden and ungraded rows, and the good side is no miss', () => {
  const m = [
    { key: 'speedApproach', value: 9.01, norm: [10.17, 10.78], status: 'low', good: 'high', score: 0 },
    { key: 'speedLast', value: 9.8, norm: [10.17, 10.78], status: 'low', good: 'high', score: 20 },
    { key: 'takeoffAngle', value: 19.9, norm: [19, 28], status: 'ok' },
    { key: 'speedLossTO', value: -10.3, norm: [-22, -12], status: 'high' },
    { key: 'speedTD', value: 9, norm: [9.5, 10.8], status: 'hidden' },
    { key: 'estDistance', value: 6.67, norm: [7.54, 8.65], status: 'info' },
    { key: 'vyTO', value: 2.85, norm: [3.1, 4.2], status: 'low', good: 'high' },
  ];
  const out = assumeRunup(m, 10), by = Object.fromEntries(out.map(x => [x.key, x]));
  near(by.speedApproach.norm[0], 10.17 * 0.885); assert.equal(by.speedApproach.status, 'ok'); assert.equal(by.speedApproach.score, null);
  assert.equal(by.speedLast.status, 'ok', 'faster than the band is not a miss');
  assert.deepEqual(by.takeoffAngle.norm, [21, 30]); assert.equal(by.takeoffAngle.status, 'low');
  near(by.speedLossTO.norm[1], -11.4); assert.equal(by.speedLossTO.status, 'high');
  assert.equal(by.speedTD.status, 'hidden'); assert.equal(by.estDistance.status, 'info');
  assert.equal(by.vyTO, m[6], 'vertical speed does not move with the run-up');
  assert.ok(out.every(x => !x.runup || x.assumed));
  assert.equal(assumeRunup(m, 18), m); assert.equal(assumeRunup(m, null), m);
  // rows already judged at a count are left alone
  const judged = adjustForRunup(m, 12); assert.deepEqual(assumeRunup(judged, 10).map(x => x.norm), judged.map(x => x.norm));
});

test('run-up: the loss on the board from n steps as a share of the full run-up\'s', () => {
  near(lossShare(10), 0.95); near(lossShare(6), 0.63); near(lossShare(18), 1); near(lossShare(null), 1);
});

test('run-up table: best per step count, tape over video, full run-up estimate', () => {
  const rec = (runup, toe, measured) => ({ runup, measured, jump: { speed: { jumpFromToe: toe } } });
  const t = runupTable([rec(10, 6.0), rec(10, 6.2), rec(12, 6.1, 6.3), rec(null, 6.5)], 7.0);
  assert.deepEqual(t.rows.map(r => [r.steps, r.jumps, r.best]), [[10, 2, 6.2], [12, 1, 6.3]]);
  near(t.rows[0].pctPb, 6.2 / 7);
  assert.equal(t.rows[1].taped, 1);
  near(t.full, (6.2 / 0.878 + 6.3 / 0.9) / 2);
});
