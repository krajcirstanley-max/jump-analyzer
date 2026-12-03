// "O koľko ďalej" (whatif.js): three levers side by side (speed into the board, the take-off upward,
// the landing), each with its own centimetres and never a total; the speed target from HIS top speed
// and the run-up's steps; every target max(anchor, value + one finalists' spread) (COEF.step), so no
// lever stops at "in the norm" or jumps with the reading; cue only; different changes never summed.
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
  flight: { vxTO: 7.902, vyTO: 2.855, approach: 9.01, approachFrom: 'video', speedLast: 8.806, ground: { flightTime: 0.734, approachFrom: 'video', steps: [] } },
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

test('IMG_4677 from 10 steps with a 0.95 s top-speed ten: speed +13 to 15 cm, take-off upward +16 to 22 cm, landing +9 cm', () => {
  const w = whatIf(jump4677(), 'male', { height: 186, topTen: 0.95 });
  const s = lever(w, 'speed'), t = lever(w, 'takeoff'), l = lever(w, 'landing');
  near(s.time.now, 1.11, 0.005); near(s.time.target, 0.95 / 0.885, 1e-9);
  assert.deepEqual(cm(s.total), [13, 15]);
  // 2.855 is 0.245 under the weak edge (3.10), less than a finalists' spread (0.29): his value + 0.29
  near(t.now, 2.855); near(t.target, 2.855 + 0.29); assert.equal(t.mark, 'step'); assert.equal(t.markText, 'o toľko viac, o koľko sa medzi sebou líšia finalisti');
  assert.deepEqual(cm(t.total), [16, 22]);
  // landing 0.514 + 0.09 (WA 2018 men 0.674 ± 0.091), not the middle of the band (0.65) any more
  near(l.target, 0.604); assert.equal(l.mark, 'step'); assert.deepEqual(cm(l.total), [9, 9]);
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

test('speed without a top speed: the finalists\' band moved to the run-up, else one finalists\' spread at its share', () => {
  const s = lever(whatIf(jump4677(), 'male', { height: 186 }), 'speed');
  // 9.01 m/s sits on the 10-step weak edge (10.17 x 0.885 = 9.00): 0.18 m/s (Berlin 2009 SD) x 0.885 more
  near(s.target, 9.01 + COEF.step.speed.m * speedFraction(10), 1e-9);
  assert.equal(s.mark, 'step'); assert.ok(s.total[0] > 0.05);
  const j = jump4677(); j.metrics[0] = metric('speedApproach', 8.0);   // the full run-up band, moved to the 10 counted steps by whatIf
  const e = lever(whatIf(j, 'male', { height: 186 }), 'speed');
  near(e.target, NORMS.speedApproach.m[0] * speedFraction(10), 1e-9); assert.equal(e.mark, 'edge'); assert.match(e.markText, /dolný okraj finalistov z 10 krokov/);
});

test('faster than his own target: still a next step, one finalists\' spread quicker, and the note says where he is', () => {
  const j = jump4677(); j.metrics[0] = metric('speedApproach', 9.6);
  const w = whatIf(j, 'male', { topTen: 0.95 }), s = lever(w, 'speed');
  near(s.target, 9.6 + COEF.step.speed.m * speedFraction(10)); assert.equal(s.mark, 'step');
  assert.ok(s.total[0] >= 0.06, `${s.total}`);
  assert.match(w.items.find(x => x.id === 'speedLow').note, /na úrovni svojej top rýchlosti/);
});

test('take-off upward: the finalists\' vertical speed at the finalists\' price in horizontal speed (Berlin 2009), flown out to his own landing', () => {
  const w = whatIf(jump4677(), 'male', { height: 186, topTen: 0.95 });
  const it = w.items.find(x => x.id === 'flat'), t = lever(w, 'takeoff');
  assert.equal(it.title, 'Odraz nahor'); assert.equal(it.metricKey, 'vyTO'); assert.equal(it.basis, 'fyzika');
  const vx = 7.902, vy = 2.855, T = 0.734, vy1 = 2.855 + COEF.step.vy.m, drop = ((G * T - vy) ** 2 - vy * vy) / (2 * G);
  const T1 = (vy1 + Math.sqrt(vy1 * vy1 + 2 * G * drop)) / G;
  near(T1, 0.783, 0.001);
  const [up, fwd, dist] = it.effects;
  near(up.cm[0], vx * (T1 - T), 1e-9);                       // +39 cm when the horizontal speed is free
  assert.equal(Math.round(up.cm[0] * 100), 39);
  const rate = COEF.vxPerVy.m.map(c => c * lossShare(10) * (vy1 - vy));
  near(fwd.cm[0], -((rate[0] + rate[1]) / 2) * T1, 1e-9);   // it is not free: 0.66-0.91 m/s per m/s, x 0.95 from 10 steps
  assert.equal(fwd.kind, 'down'); assert.equal(dist.kind, 'down');
  near(it.total[0], up.cm[0] - rate[1] * T1 + dist.cm[0], 1e-9); near(it.total[1], up.cm[0] - rate[0] * T1 + dist.cm[0], 1e-9);
  assert.ok(it.total[1] - it.total[0] < 0.06, 'the range stays narrow');
  // the same take-off at a steeper angle alone (the old "Strmší odraz +1 cm") is said, not hidden
  assert.match(it.note, /Samotný strmší uhol z toho istého odrazu dá \+1 cm/);
  // what moves with it, for the card
  const by = Object.fromEntries(t.with.map(x => [x.unit, x]));
  near(by['°'].now, 19.865, 0.01); assert.ok(by['°'].target > 21.8 && by['°'].target < 22.8);
  near(by.cm.target, (vy1 * vy1 / (2 * G)) * 100, 1e-6);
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

test('the target rule: max(weak edge, value + one finalists\' spread); no ceiling past the strong edge', () => {
  // the vertical speed moved with his own drop to the sand, so the flight time follows it
  const drop = ((G * 0.734 - 2.855) ** 2 - 2.855 ** 2) / (2 * G);
  const at = (vy, reach) => { const j = jump4677(); j.metrics = j.metrics.map(m => (m.key === 'vyTO' ? metric('vyTO', vy) : m.key === 'landingReach' ? metric('landingReach', reach) : m)); j.flight.vyTO = vy; j.flight.ground.flightTime = (vy + Math.sqrt(vy * vy + 2 * G * drop)) / G; return whatIf(j, 'male', { height: 186, topTen: 0.95 }); };
  // more than a spread under the weak edge: the edge
  const lo = at(2.7, 0.40);
  near(lever(lo, 'takeoff').target, 3.1); assert.equal(lever(lo, 'takeoff').mark, 'edge'); assert.equal(lever(lo, 'takeoff').markText, 'dolný okraj finalistov');
  near(lever(lo, 'landing').target, 0.58); assert.equal(lever(lo, 'landing').mark, 'edge');   // the band's weak edge: finalists' mean − 1 SD (WA 2018), metrics.js
  // nearer than a spread to the edge, inside the band, past the strong edge: his value plus a spread
  for (const [vy, reach] of [[2.99, 0.49], [3.05, 0.52], [3.2, 0.58], [3.8, 0.68], [4.25, 0.76], [4.6, 0.9]]) {
    const w = at(vy, reach), t = lever(w, 'takeoff'), l = lever(w, 'landing');
    near(t.target, vy + COEF.step.vy.m); near(l.target, reach + COEF.step.landing.m);
    assert.equal(t.mark, 'step'); assert.equal(l.mark, 'step');
    assert.ok(t.total[0] > 0.1 && t.total[1] < 0.35, `${vy} ${t.total}`); assert.deepEqual(cm(l.total), [9, 9]);
  }
});

// The rule's promise (COEF.step): a reading that moves within its own scatter changes a lever's gain at
// most 2x, no lever ever shows under a finalists' spread, and every step is at least the scatter.
test('targets do not jump: gain within 2x over the reading\'s scatter, never trivial, steps >= scatter', () => {
  for (const k of ['vy', 'landing', 'speed']) for (const g of ['m', 'f']) assert.ok(COEF.step[k][g] * (k === 'speed' ? speedFraction(6) : 1) >= COEF.scatter[k], `${k} ${g}`);
  const sweep = (key, id, from, to, by, top = 0.95) => {
    const out = [];
    for (let v = from; v <= to + 1e-9; v += by) {
      const j = jump4677(); j.metrics = j.metrics.map(m => (m.key === key ? metric(key, v) : m));
      if (key === 'vyTO') { const T = 0.734, vy = 2.855, drop = ((G * T - vy) ** 2 - vy * vy) / (2 * G); j.flight.vyTO = v; j.flight.ground.flightTime = (v + Math.sqrt(v * v + 2 * G * drop)) / G; }
      const t = lever(whatIf(j, 'male', { height: 186, topTen: top }), id).total; out.push({ v, g: (t[0] + t[1]) / 2 });
    }
    return out;
  };
  const check = (rows, scatter, min, what) => {
    for (const r of rows) assert.ok(r.g >= min, `${what} ${r.v.toFixed(2)}: ${r.g}`);
    for (const a of rows) for (const b of rows) if (b.v > a.v && b.v - a.v <= scatter + 1e-9) assert.ok(Math.max(a.g, b.g) / Math.min(a.g, b.g) <= 2, `${what} ${a.v.toFixed(2)} -> ${b.v.toFixed(2)}: ${a.g} / ${b.g}`);
  };
  check(sweep('vyTO', 'takeoff', 2.3, 4.4, 0.05), COEF.scatter.vy, 0.12, 'take-off');
  check(sweep('landingReach', 'landing', 0.2, 0.95, 0.01), COEF.scatter.landing, 0.085, 'landing');
  check(sweep('speedApproach', 'speed', 8.0, 10.2, 0.05), COEF.scatter.speed, 0.06, 'speed, his top');
  check(sweep('speedApproach', 'speed', 8.0, 10.2, 0.05, null), COEF.scatter.speed, 0.06, 'speed, finalists');
});

test('women: the price is all 16 Berlin finalists\' rate, the marks are the women\'s bands', () => {
  const f = k => metric(k.key, k.value, { norm: NORMS[k.key].f });
  const j = jump4677({ stepCount: { count: 12, seen: true }, runupJudged: 12 });
  j.metrics = [{ key: 'speedApproach', value: 8.0 }, { key: 'vyTO', value: 1.9 }, { key: 'landingReach', value: 0.40 }].map(f);
  Object.assign(j.flight, { vxTO: 7.2, vyTO: 1.9 }); j.flight.ground.flightTime = 0.62;
  const w = whatIf(j, 'female', { height: 171 });
  near(lever(w, 'takeoff').target, NORMS.vyTO.f[0]); near(lever(w, 'landing').target, NORMS.landingReach.f[0]);
  const it = w.items.find(x => x.id === 'flat'), drop = ((G * 0.62 - 1.9) ** 2 - 1.9 * 1.9) / (2 * G), T1 = (2.3 + Math.sqrt(2.3 * 2.3 + 2 * G * drop)) / G;
  near(it.effects[1].cm[0], -((COEF.vxPerVy.f[0] + COEF.vxPerVy.f[1]) / 2) * lossShare(12) * 0.4 * T1, 1e-9);
  // the women's spread past the edge (0.32 m/s, 0.09 m)
  const j2 = jump4677({ stepCount: { count: 12, seen: true }, runupJudged: 12 });
  j2.metrics = [{ key: 'vyTO', value: 2.5 }, { key: 'landingReach', value: 0.55 }].map(f); Object.assign(j2.flight, { vxTO: 7.2, vyTO: 2.5 });
  const w2 = whatIf(j2, 'female', { height: 171 });
  near(lever(w2, 'takeoff').target, 2.5 + COEF.step.vy.f); near(lever(w2, 'landing').target, 0.55 + COEF.step.landing.f);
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
    assert.ok(t.total[0] > 0.12 && t.total[1] < 0.25, `take-off ${t.total}`);
    near(t.target, t.now + COEF.step.vy.m);
    near(l.target, l.now + COEF.step.landing.m); assert.deepEqual(cm(l.total), [9, 9]);
    assert.equal(s.time.typed, false, 'no Freelap time given: the 1-11 m time is the video\'s');
    assert.equal(w.items.some(x => x.total && (x.total[0] < 0 || x.total[1] > 0.8)), false);
  }
});
test('IMG_4594 (Miška, no top speed given): finalists\' marks, nothing negative or over 80 cm', { skip: !existsSync(real('r4594')) }, () => {
  const pose = JSON.parse(readFileSync(real('r4594'))).result;
  const w = whatIf(analyzeJump(pose, 'female', pose.ts, { height: 171, split: null }), 'female', { height: 171 });
  assert.deepEqual(w.levers.map(l => l.id), ['speed', 'takeoff', 'landing']);
  for (const l of w.levers) assert.ok(l.total && l.total[0] > 0 && l.total[1] < 0.8, `${l.id} ${l.total}`);
});

// time.typed: the 1-11 m time is Freelap's exactly when analyzeJump got a Freelap split (jump.js
// approachFrom), with or without a runway in the clip; until 2026-12-03 a clip without a runway counted
// any video time as Freelap's.
test('speed time.typed says Freelap only for a Freelap time, runway or not', () => {
  const t = flight => lever(whatIf(jump4677({ flight: { vxTO: 7.902, vyTO: 2.855, approach: 9.01, speedLast: 8.806, ...flight } }), 'male', { height: 186, topTen: 0.95 }), 'speed');
  assert.equal(t({ approachFrom: 'video', ground: { flightTime: 0.734, approachFrom: 'video', steps: [] } }).time.typed, false);
  assert.equal(t({ approachFrom: 'freelap', ground: { flightTime: 0.734, approachFrom: 'freelap', steps: [] } }).time.typed, true);
  assert.equal(t({ approachFrom: 'video' }).time.typed, false, 'no runway, the video\'s own time');
  assert.equal(t({ approachFrom: 'freelap' }).time.typed, true, 'no runway, a Freelap time');
  const w = whatIf(jump4677({ flight: { vxTO: 7.902, vyTO: 2.855, approach: 9.01, speedLast: 8.806, approachFrom: 'freelap', ground: { flightTime: 0.734, approachFrom: 'freelap', steps: [] } } }), 'male', { height: 186, topTen: 0.95 });
  assert.equal(w.items.find(x => x.id === 'speedLow').freelap.typed, true);
});
test('IMG_4677 with a Freelap 1.10 s through the app\'s analysis: typed', { skip: !existsSync(real('r4677')) }, () => {
  const pose = JSON.parse(readFileSync(real('r4677'))).result;
  const w = whatIf(analyzeJump(pose, 'male', pose.ts, { height: 186, split: 1.10 }), 'male', { height: 186, topTen: 0.95 });
  const s = lever(w, 'speed'); assert.equal(s.time.typed, true); near(s.time.now, 1.10, 0.001);
});
