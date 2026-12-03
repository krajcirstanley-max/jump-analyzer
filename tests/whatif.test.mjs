// "O koľko ďalej" (whatif.js): three levers side by side (speed into the board, the take-off upward,
// the landing), each with its own centimetres and never a total; the speed target from HIS top speed
// and the run-up's steps; no lever stops at "in the norm"; cue only; different changes never summed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { whatIf, bestAngle, COEF } from '../js/analysis/whatif.js';
import { NORMS, bandStatus } from '../js/analysis/metrics.js';
import { APPROVED_CUES } from '../js/analysis/coach.js';
import { speedFraction, lossShare } from '../js/analysis/runup.js';
import { analyzeJump } from '../js/analysis/jump.js';

const G = 9.81;
const metric = (key, value, o = {}) => {
  const n = NORMS[key], norm = o.norm ?? n.m;
  return { key, label: n.label, unit: n.unit, value, norm, good: n.good, status: o.status ?? bandStatus(value, norm, n.good), frame: 1 };
};
// IMG_4677 as the app reads it on 2026-12-03: 10 steps counted with the start out of view, 1-11 m
// 9.01 m/s, take-off 7.90 / 2.855 m/s (19.9 degrees), flight 0.734 s, 10.3 % lost on the board,
// landing reach 0.51 m. Norms as jump.js leaves them without a confirmed count: the full run-up's.
const jump4677 = (o = {}) => ({
  kind: 'jump', runupJudged: null, stepCount: { count: 10, seen: false, range: [10, 18] },
  metrics: [metric('speedApproach', 9.01), metric('speedLast', 9.21), metric('vyTO', 2.855), metric('takeoffAngle', 19.865),
    metric('speedLossTO', -10.262), metric('landingReach', 0.514), metric('contactTO', 141.7), metric('peakHeight', 41.5)],
  flight: { vxTO: 7.902, vyTO: 2.855, approach: 9.01, speedLast: 8.806, ground: { flightTime: 0.734, approachFrom: 'video', steps: [] } },
  ...o,
});
const lever = (w, id) => w.levers.find(l => l.id === id);
const cm = t => t.map(v => Math.round(v * 100));
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test('levers: always speed, take-off, landing in that order, each with its own centimetres and its item; no total', () => {
  const w = whatIf(jump4677(), 'male', { height: 186, topTen: 0.95 });
  assert.deepEqual(w.levers.map(l => l.id), ['speed', 'takeoff', 'landing']);
  for (const l of w.levers) {
    assert.ok(typeof l.title === 'string' && l.title.length > 3);
    assert.ok(Array.isArray(l.total) && l.total[0] > 0 && l.total[1] >= l.total[0] && l.total[1] < 0.8, `${l.id} ${l.total}`);
    assert.deepEqual(w.items.find(x => x.id === l.item).total, l.total, `${l.id} and its item say the same`);
    assert.ok(l.now < l.target);
  }
  assert.equal(w.together, null, 'no "všetky naraz" figure');
  assert.equal(w.levers.filter(l => l.pick).length, 1);
  assert.equal(w.pick, w.items[0].id);
  // nothing on the result is a sum of two levers
  const sums = [0, 1, 2].flatMap(i => [0, 1, 2].filter(j => j > i).map(j => w.levers[i].total[1] + w.levers[j].total[1]));
  for (const x of w.items) assert.ok(!sums.some(s => Math.abs(s - x.total[1]) < 1e-9));
});

test('IMG_4677 from 10 steps with a 0.95 s top-speed ten: speed +13 to 15 cm, take-off upward +14 to 18 cm, landing +14 cm', () => {
  const w = whatIf(jump4677(), 'male', { height: 186, topTen: 0.95 });
  const s = lever(w, 'speed'), t = lever(w, 'takeoff'), l = lever(w, 'landing');
  near(s.time.now, 1.11, 0.005); near(s.time.target, 0.95 / 0.885, 1e-9);
  assert.deepEqual(cm(s.total), [13, 15]);
  near(t.now, 2.855); near(t.target, 3.1);
  assert.deepEqual(cm(t.total), [14, 18]);
  near(l.target, 0.65); assert.deepEqual(cm(l.total), [14, 14]);
});

test('speed: the target is his top-speed ten over the share a run-up of that many steps reaches, not the finalists\' norm', () => {
  const j = jump4677();
  const s = lever(whatIf(j, 'male', { height: 186, topTen: 0.95 }), 'speed');
  near(s.target, (10 / 0.95) * speedFraction(10)); assert.equal(s.mark, 'own'); assert.match(s.markText, /tvoja top rýchlosť z 10 krokov/);
  assert.ok(s.target < NORMS.speedApproach.m[0], 'the full run-up norm (0,98 s) is not the target');
  // a quicker top speed moves the target, the transfer share of the gain reaches take-off (Béres 2014) over his own flight
  const s2 = lever(whatIf(j, 'male', { height: 186, topTen: 0.93 }), 'speed');
  assert.ok(s2.target > s.target && s2.total[0] > s.total[0]);
  const it = whatIf(j, 'male', { height: 186, topTen: 0.95 }).items.find(x => x.id === 'speedLow'), miss = s.target - 9.01;
  near(it.effects[0].cm[0], COEF.transfer[0] * miss * 0.734, 1e-9); near(it.effects[0].cm[1], COEF.transfer[1] * miss * 0.734, 1e-9);
  near(it.freelap.now, 10 / 9.01); near(it.freelap.target, 0.95 / 0.885);
  assert.match(it.note, /≈ 0,95 s/, 'the top speed is an estimate and is marked so');
});

test('speed: confirmed steps are used as confirmed, counted ones as the working assumption with a note, none means no target', () => {
  const conf = whatIf(jump4677({ runupJudged: 12, stepCount: { count: 10, seen: false } }), 'male', { topTen: 0.95 });
  near(lever(conf, 'speed').time.target, 0.95 / speedFraction(12)); assert.equal(conf.steps.assumed, false); assert.equal(conf.note, null);
  const ass = whatIf(jump4677(), 'male', { topTen: 0.95 });
  assert.deepEqual(ass.steps, { steps: 10, assumed: true });
  assert.match(ass.note, /Počítam s 10 krokmi/); assert.match(lever(ass, 'speed').note, /potvrď počet/);
  const none = whatIf(jump4677({ stepCount: null }), 'male', { topTen: 0.95 }), s = lever(none, 'speed');
  assert.equal(s.target, null); assert.equal(s.total, null); assert.equal(s.item, null); near(s.now, 9.01);
  assert.match(s.note, /Potvrď počet krokov/);
  assert.equal(none.items.find(x => x.id === 'speedLow'), undefined, 'never judged against the full run-up norm by default');
});

test('speed without a top speed: the finalists\' band moved to the run-up, the next mark above him', () => {
  const s = lever(whatIf(jump4677(), 'male', { height: 186 }), 'speed');
  // 9.01 m/s sits on the 10-step weak edge (10.17 x 0.885 = 9.00): the middle of the band is next
  near(s.target, ((NORMS.speedApproach.m[0] + NORMS.speedApproach.m[1]) / 2) * 0.885, 1e-9);
  assert.equal(s.mark, 'mid'); assert.ok(s.total[0] > 0.05);
});

test('faster than his own target: the lever says so and adds nothing', () => {
  const j = jump4677(); j.metrics[0] = metric('speedApproach', 9.6);
  const s = lever(whatIf(j, 'male', { topTen: 0.95 }), 'speed');
  assert.equal(s.total, null); assert.equal(s.item, null); assert.match(s.note, /top rýchlosti/);
});

test('take-off upward: the finalists\' vertical speed at the finalists\' price in horizontal speed (Berlin 2009), flown out to his own landing', () => {
  const w = whatIf(jump4677(), 'male', { height: 186, topTen: 0.95 });
  const it = w.items.find(x => x.id === 'flat'), t = lever(w, 'takeoff');
  assert.equal(it.title, 'Odraz nahor'); assert.equal(it.metricKey, 'vyTO'); assert.equal(it.basis, 'fyzika');
  const vx = 7.902, vy = 2.855, T = 0.734, vy1 = 3.1, drop = ((G * T - vy) ** 2 - vy * vy) / (2 * G);
  const T1 = (vy1 + Math.sqrt(vy1 * vy1 + 2 * G * drop)) / G;
  near(T1, 0.7757, 0.001);
  const [up, fwd, dist] = it.effects;
  near(up.cm[0], vx * (T1 - T), 1e-9);                       // +33 cm when the horizontal speed is free
  assert.equal(Math.round(up.cm[0] * 100), 33);
  const rate = COEF.vxPerVy.m.map(c => c * lossShare(10) * (vy1 - vy));
  near(fwd.cm[0], -((rate[0] + rate[1]) / 2) * T1, 1e-9);   // it is not free: 0.66-0.91 m/s per m/s, x 0.95 from 10 steps
  assert.equal(fwd.kind, 'down'); assert.equal(dist.kind, 'down');
  near(it.total[0], up.cm[0] - rate[1] * T1 + dist.cm[0], 1e-9); near(it.total[1], up.cm[0] - rate[0] * T1 + dist.cm[0], 1e-9);
  assert.ok(it.total[1] - it.total[0] < 0.06, 'the range stays narrow');
  // the same take-off at a steeper angle alone (the old "Strmší odraz +1 cm") is said, not hidden
  assert.match(it.note, /Samotný strmší uhol z toho istého odrazu dá \+1 cm/);
  // what moves with it, for the card
  const by = Object.fromEntries(t.with.map(x => [x.unit, x]));
  near(by['°'].now, 19.865, 0.01); assert.ok(by['°'].target > 21.5 && by['°'].target < 22.5);
  near(by.cm.target, (3.1 * 3.1 / (2 * G)) * 100, 1e-6);
  assert.ok(by['%'].target > by['%'].now && by['%'].target < 13);
  assert.ok(!/strácaš/.test(t.note ?? ''), 'the inexact speed-loss reading is not quoted as a fact');
});

test('take-off upward does not hang on the loss reading: the same jump with the loss read at 14 % or not at all', () => {
  const base = cm(lever(whatIf(jump4677(), 'male', { height: 186 }), 'takeoff').total);
  for (const v of [-14.2, 0.9, null]) {
    const j = jump4677(); j.metrics = j.metrics.filter(m => m.key !== 'speedLossTO'); if (v != null) j.metrics.push(metric('speedLossTO', v));
    assert.deepEqual(cm(lever(whatIf(j, 'male', { height: 186 }), 'takeoff').total), base);
  }
});

test('no ceiling: a value inside the finalists\' band aims at the next mark, and only past the strong edge is there nothing to add', () => {
  const at = (vy, reach) => { const j = jump4677(); j.metrics = j.metrics.map(m => (m.key === 'vyTO' ? metric('vyTO', vy) : m.key === 'landingReach' ? metric('landingReach', reach) : m)); j.flight.vyTO = vy; return whatIf(j, 'male', { height: 186, topTen: 0.95 }); };
  // under the band: its weak edge
  assert.equal(lever(at(2.855, 0.40), 'takeoff').mark, 'edge'); near(lever(at(2.855, 0.40), 'landing').target, 0.55);
  // in the weak end of the band ("v norme"): the middle, with centimetres
  const mid = at(3.2, 0.58), t = lever(mid, 'takeoff'), l = lever(mid, 'landing');
  near(t.target, 3.65); assert.equal(t.mark, 'mid'); assert.ok(t.total[0] > 0.15 && t.total[1] < 0.8, `${t.total}`);
  near(l.target, 0.65); assert.deepEqual(cm(l.total), [7, 7]);
  // a mark nearer than the reading error counts as reached
  near(lever(at(3.05, 0.52), 'takeoff').target, 3.65); near(lever(at(3.05, 0.52), 'landing').target, 0.65);
  near(lever(at(2.99, 0.49), 'takeoff').target, 3.1); near(lever(at(2.99, 0.49), 'landing').target, 0.55);
  // above the middle: the strong edge; past it nothing, and it says where he is
  near(lever(at(3.8, 0.68), 'takeoff').target, 4.2); near(lever(at(3.8, 0.68), 'landing').target, 0.75);
  const top = at(4.25, 0.76);
  for (const id of ['takeoff', 'landing']) { assert.equal(lever(top, id).total, null); assert.match(lever(top, id).note, /hornom okraji finalistov/); }
  // nothing negative or absurd on the way up
  for (const vy of [2.2, 2.6, 3.0, 3.4, 3.8, 4.1]) for (const l2 of at(vy, 0.5).levers) if (l2.total) assert.ok(l2.total[0] > 0 && l2.total[1] < 0.8, `${vy} ${l2.id} ${l2.total}`);
});

test('women: the price is all 16 Berlin finalists\' rate, the marks are the women\'s bands', () => {
  const f = k => metric(k.key, k.value, { norm: NORMS[k.key].f });
  const j = jump4677({ stepCount: { count: 12, seen: true }, runupJudged: 12 });
  j.metrics = [{ key: 'speedApproach', value: 8.0 }, { key: 'vyTO', value: 2.0 }, { key: 'landingReach', value: 0.40 }].map(f);
  Object.assign(j.flight, { vxTO: 7.2, vyTO: 2.0 }); j.flight.ground.flightTime = 0.62;
  const w = whatIf(j, 'female', { height: 171 });
  near(lever(w, 'takeoff').target, NORMS.vyTO.f[0]); near(lever(w, 'landing').target, NORMS.landingReach.f[0]);
  const it = w.items.find(x => x.id === 'flat'), drop = ((G * 0.62 - 2) ** 2 - 4) / (2 * G), T1 = (2.3 + Math.sqrt(2.3 * 2.3 + 2 * G * drop)) / G;
  near(it.effects[1].cm[0], -((COEF.vxPerVy.f[0] + COEF.vxPerVy.f[1]) / 2) * lossShare(12) * 0.3 * T1, 1e-9);
});

test('a run-through has no landing: targets stay, nothing is put in centimetres', () => {
  const j = jump4677({ kind: 'runthrough' }); j.metrics = j.metrics.filter(m => m.key !== 'landingReach');
  const w = whatIf(j, 'male', { height: 186, topTen: 0.95 });
  for (const l of w.levers) assert.equal(l.total, null, l.id);
  near(lever(w, 'speed').time.target, 0.95 / 0.885);
  for (const x of w.items) assert.equal(x.total, null, x.id);
});

test('too steep: the take-off lever is the speed-angle curve item (Linthorne 2005), forward not upward', () => {
  const j = jump4677({ runupJudged: 18, stepCount: { count: 18, seen: true } });
  j.metrics = j.metrics.map(m => (m.key === 'takeoffAngle' ? metric('takeoffAngle', 30.5) : m.key === 'vyTO' ? metric('vyTO', 4.1) : m));
  Object.assign(j.flight, { vxTO: 6.96, vyTO: 4.1 }); j.flight.ground.flightTime = 0.95;
  const w = whatIf(j, 'male', { height: 186, topTen: 0.95 }), t = lever(w, 'takeoff'), it = w.items.find(x => x.id === 'steep');
  assert.equal(t.item, 'steep'); assert.equal(t.unit, '°'); assert.ok(t.target < t.now);
  assert.deepEqual(t.total, it.total); assert.ok(it.total[0] > 0);
  assert.equal(w.items.find(x => x.id === 'flat'), undefined);
});

test('ranked by cost, one pick, the cue only and from the approved list', () => {
  const w = whatIf(jump4677(), 'male', { height: 186, topTen: 0.95 });
  const mids = w.items.filter(x => x.total).map(x => (x.total[0] + x.total[1]) / 2);
  assert.deepEqual(mids, [...mids].sort((a, b) => b - a));
  for (const x of w.items) assert.ok(x.cue === null || APPROVED_CUES.includes(x.cue), `${x.id}: ${x.cue}`);
  for (const l of w.levers) assert.ok(APPROVED_CUES.includes(w.items.find(x => x.id === l.item).cue));
  // a board contact over the norm is still its own item, valued as before (Czech men, 2.4 cm per 10 ms)
  const j = jump4677(); j.metrics = j.metrics.map(m => (m.key === 'contactTO' ? metric('contactTO', 150) : m));
  const c = whatIf(j, 'male', { height: 186, topTen: 0.95 }).items.find(x => x.id === 'longContact');
  assert.ok(c && Math.abs(c.total[0] - (150 - 135) * COEF.contactCmPerMs.m[0] / 100) < 1e-9);
  assert.ok(!w.levers.some(l => l.item === 'longContact'));
});

test('nothing measured: three empty levers that say why, no items, no pick', () => {
  const w = whatIf({ metrics: [metric('takeoffAngle', 21)], flight: {} }, 'male');
  assert.equal(w.items.length, 0); assert.equal(w.pick, null);
  assert.deepEqual(w.levers.map(l => [l.id, l.now, l.total, l.pick]), [['speed', null, null, false], ['takeoff', null, null, false], ['landing', null, null, false]]);
  for (const l of w.levers) assert.ok(l.note.length > 10);
  assert.equal(whatIf(null), null); assert.equal(whatIf({ error: 'x' }), null);
});

test('best angle: the most distance on the speed-angle curve (still drawn as the ideal path)', () => {
  const T = 0.7, vy = 2.22, drop = ((G * T - vy) ** 2 - vy * vy) / (2 * G);
  const b = bestAngle(7.9, vy, drop, 1.86);
  assert.ok(b.angle > 19 && b.angle < 21.5, `${b.angle}`);
  assert.ok(b.gain > 0.2 && b.gain < 0.3, `${b.gain}`);
});

// The stored server poses of two real jumps (no video decoded): Stanley's IMG_4677, Miška's IMG_4594.
const real = id => new URL(`./real/${id}.json`, import.meta.url);
test('IMG_4677 through the app\'s own analysis: the three levers of the brief', { skip: !existsSync(real('r4677')) }, () => {
  const pose = JSON.parse(readFileSync(real('r4677'))).result;
  for (const runup of [null, 10]) {
    const j = analyzeJump(pose, 'male', pose.ts, { height: 186, split: null, runup });
    const w = whatIf(j, 'male', { height: 186, topTen: 0.95 });
    assert.equal(w.steps.steps, 10); assert.equal(w.steps.assumed, runup == null);
    const s = lever(w, 'speed'), t = lever(w, 'takeoff'), l = lever(w, 'landing');
    assert.ok(s.total[0] > 0.12 && s.total[1] < 0.17, `speed ${s.total}`);
    near(s.time.target, 1.073, 0.002);
    assert.ok(t.total[0] > 0.12 && t.total[1] < 0.20, `take-off ${t.total}`);
    near(t.target, 3.1);
    assert.ok(l.total[0] > 0.02 && l.total[1] < 0.25, `landing ${l.total}`);
    assert.equal(w.items.some(x => x.total && (x.total[0] < 0 || x.total[1] > 0.8)), false);
  }
});
test('IMG_4594 (Miška, no top speed given): finalists\' marks, nothing negative or over 80 cm', { skip: !existsSync(real('r4594')) }, () => {
  const pose = JSON.parse(readFileSync(real('r4594'))).result;
  const w = whatIf(analyzeJump(pose, 'female', pose.ts, { height: 171, split: null }), 'female', { height: 171 });
  assert.deepEqual(w.levers.map(l => l.id), ['speed', 'takeoff', 'landing']);
  for (const l of w.levers) assert.ok(l.total && l.total[0] > 0 && l.total[1] < 0.8, `${l.id} ${l.total}`);
});
