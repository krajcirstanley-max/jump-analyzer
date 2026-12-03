// Jump measurement audit (3 Dec 2026): cross-checks on the stored server answers of real jumps
// (no clip is decoded here). Step lengths have their own file, steplen.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { analyzeJump } from '../js/analysis/jump.js';
import { lowering, flightAnalysis } from '../js/analysis/flight.js';
import { comAboveFootLow } from '../js/analysis/kinematics.js';
import { fromWire } from '../js/cloud.js';

const real = p => new URL(`./real/${p}`, import.meta.url);
const have = (...ps) => ps.every(p => existsSync(real(p)));
const wire = p => { const d = JSON.parse(readFileSync(real(p))); return fromWire(d.result ?? d); };
const hist = id => { try { return readdirSync(real('bench/history/')).filter(f => f.startsWith(id + '-')).sort().map(f => 'bench/history/' + f); } catch { return []; } };
const row = (j, k) => j.metrics.find(m => m.key === k);
const G = 9.81;

// 22 Nov 2026, Stanley, the phone follows him and finds no runway: the arc gave a rise and a vertical
// speed that cannot both be true (IMG_5242: 58 cm with 2.37 m/s, which is 29 cm).
test('no runway: the rise and the vertical speed are one flight, and it fits the time in the air', { skip: !have('skoky22/out/5242.json', 'skoky22/out/5245.json', 'skoky22/out/5238.json') }, () => {
  for (const id of ['5242', '5245', '5238']) {
    const r = wire(`skoky22/out/${id}.json`), j = analyzeJump(r, 'male', r.ts, { height: 186, takeoffFoot: 'r' });
    const vy = row(j, 'vyTO'), pk = row(j, 'peakHeight'), T = r.ts[j.landing] - r.ts[j.takeoff.to];
    assert.equal(j.flight.vyFrom, 'time'); assert.equal(vy.from, 'time'); assert.ok(vy.pm > 0 && pk.pm > 0);
    assert.ok(Math.abs(pk.value - (vy.value ** 2 / (2 * G)) * 100) < 0.5, `IMG_${id}: ${pk.value} cm with ${vy.value} m/s`);
    // the centre of mass meets the sand 0.2-0.8 m below where it left the board (runway jumps: 0.48-0.72)
    const drop = G * T * T / 2 - vy.value * T;
    assert.ok(drop > 0.2 && drop < 0.8, `IMG_${id}: drop ${drop}`);
    // the arc's own pair, kept for the record, did not agree with itself
    assert.ok(Math.abs(j.flight.peakArc - (j.flight.vyArc ** 2 / (2 * G)) * 100) > 8, `IMG_${id}: arc ${j.flight.peakArc} cm, ${j.flight.vyArc} m/s`);
  }
});

// Jumps with a runway have the vertical speed timed over it (flight time + the landing height on the
// runway's scale). The same from the leg's angles alone must come close to it; the arc's does not.
const RUNWAY = [['r4677.json', 'male', 186, 1.10], ...['4930', '4933', '4950', '4954', '5162', '5164'].map(id => [hist(id)[0], 'male', 186, null]), ...['4951', '4953', '5163', '5165'].map(id => [hist(id)[0], 'female', 171, null])];
test('the angle-chain landing drop against the runway-timed vertical speed, 11 jumps', { skip: RUNWAY.some(x => !x[0] || !have(x[0])) }, () => {
  const eChain = [], eArc = [];
  for (const [p, sex, height, split] of RUNWAY) {
    const r = wire(p), j = analyzeJump(r, sex, r.ts, { height, split, takeoffFoot: 'r' });
    assert.equal(j.flight.scaleSource, 'board', p); assert.ok(Number.isFinite(j.flight.vyTOtime), p);
    const T = r.ts[j.landing] - r.ts[j.takeoff.to], H = height / 100, med = v => v.filter(Number.isFinite).sort((a, b) => a - b)[1];
    const hTO = med([-1, 0, 1].map(q => comAboveFootLow(r.smooth[j.takeoff.to + q], j.takeoffFoot, H, sex)));
    const hL = med([-1, 0, 1].map(q => Math.max(...['l', 'r'].map(x => comAboveFootLow(r.smooth[j.landing + q], x, H, sex)).filter(Number.isFinite))));
    eChain.push((G * T * T / 2 - (hTO - hL)) / T - j.flight.vyTOtime);
    eArc.push(flightAnalysis(r.smooth, j, r.ts, sex, j.dir, height).vyTO - j.flight.vyTOtime);
  }
  const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
  assert.ok(rms(eChain) < 0.28, `chain rms ${rms(eChain)}`);
  assert.ok(Math.max(...eChain.map(Math.abs)) < 0.5, `chain max ${Math.max(...eChain.map(Math.abs))}`);
  assert.ok(rms(eArc) > 2 * rms(eChain), `arc rms ${rms(eArc)} against chain ${rms(eChain)}`);
});

test('the lowerings carry their own +- and repeat between two server readings', { skip: hist('5164').length < 2 || hist('5166').length < 2 }, () => {
  for (const [id, sex, height] of [['5164', 'male', 186], ['5166', 'male', 186], ['5165', 'female', 171], ['5167', 'female', 171]]) {
    const runs = hist(id).map(p => { const r = wire(p); return analyzeJump(r, sex, r.ts, { height, takeoffFoot: 'r' }); }).filter(j => !j.error);
    for (const k of ['hipDrop', 'comDropBoard']) {
      const v = runs.map(j => row(j, k)).filter(Boolean);
      assert.ok(v.length >= 2, `IMG_${id} ${k}`);
      for (const m of v) { assert.ok(m.pm >= 1 && m.pm <= 3, `IMG_${id} ${k} pm ${m.pm}`); assert.ok(m.parts && ['shank', 'thigh', 'foot', 'top'].every(q => Number.isFinite(m.parts[q])), 'the breakdown stays'); }
      const a = v.map(m => m.value); assert.ok(Math.max(...a) - Math.min(...a) <= 1.5, `IMG_${id} ${k} over the readings: ${a.map(x => x.toFixed(1))}`);
    }
  }
  // Stanley's lowering into the penultimate on 20 Nov inside the 5-10 cm of the study's eight men
  const r = wire(hist('5164')[0]), j = analyzeJump(r, 'male', r.ts, { height: 186, takeoffFoot: 'r' });
  assert.ok(row(j, 'hipDrop').value > 5 && row(j, 'hipDrop').value < 10);
});

test('lowering: other frame windows move it by under its +-', { skip: !have('r4677.json') }, () => {
  const r = wire('r4677.json'), j = analyzeJump(r, 'male', r.ts, { height: 186, split: 1.10, takeoffFoot: 'r' });
  const base = lowering(r.smooth, j, 'male', 186);
  for (const o of [{ mid: 0, td: [0, 1, 2] }, { mid: 2, td: [0, 1, 2] }, { mid: 1, td: [0, 1] }, { mid: 1, td: [1, 2, 3] }]) {
    const v = lowering(r.smooth, j, 'male', 186, o);
    assert.ok(Math.abs(v.hipDrop - base.hipDrop) <= base.hipDropPm, `hipDrop ${v.hipDrop} against ${base.hipDrop} ± ${base.hipDropPm}`);
    assert.ok(Math.abs(v.comDropBoard - base.comDropBoard) <= base.comDropBoardPm, `comDropBoard ${v.comDropBoard} against ${base.comDropBoard} ± ${base.comDropBoardPm}`);
  }
});

test('the last step against the penultimate comes from the instants and repeats', { skip: hist('5165').length < 2 || !have('r4677.json') }, () => {
  const r = wire('r4677.json'), j = analyzeJump(r, 'male', r.ts, { height: 186, split: 1.10, takeoffFoot: 'r' }), m = row(j, 'stepChange');
  assert.equal(m.from, 'instants'); assert.ok(Math.abs(m.value - -6.8) < 1.5, `IMG_4677 ${m.value}`); assert.equal(m.unit, '%');
  // two readings of IMG_5165: the runway's toes gave -4.0 and +4.2 %
  const v = hist('5165').map(p => { const q = wire(p); return row(analyzeJump(q, 'female', q.ts, { height: 171, takeoffFoot: 'r' }), 'stepChange')?.value; }).filter(Number.isFinite);
  assert.ok(Math.max(...v) - Math.min(...v) < 2, `IMG_5165 over the readings: ${v}`);
});

test('an unconfirmed step count: norms move to the counted steps, runupJudged stays empty', { skip: !have('r4677.json') }, () => {
  const r = wire('r4677.json');
  const j = analyzeJump(r, 'male', r.ts, { height: 186, split: 1.10 });
  assert.equal(j.stepCount.seen, false); assert.equal(j.runupJudged, null); assert.equal(j.runupAssumed, true);
  assert.equal(row(j, 'speedApproach').runup, Math.max(j.stepCount.count, j.stepCount.range?.[0] ?? 0));
  const c = analyzeJump(r, 'male', r.ts, { height: 186, split: 1.10, runup: 18 });
  assert.equal(c.runupJudged, 18); assert.equal(c.runupAssumed, false);
  // a count with the start in view is judged as before, nothing assumed
  if (have('r4676.json')) { const q = wire('r4676.json'), k = analyzeJump(q, 'male', q.ts, { height: 186, split: 1.09 }); assert.equal(k.stepCount.seen, true); assert.equal(k.runupJudged, k.stepCount.count); assert.equal(k.runupAssumed, false); }
});
