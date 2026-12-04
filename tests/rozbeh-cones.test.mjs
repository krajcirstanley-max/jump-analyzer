// Eight run-ups filmed from across the hall on 20 Nov 2026 (IMG_5151-5158, Stanley and Miška in turn,
// cones at 0.2, 10.2 and 20.2 m from the board, a flat disc at 5.2 m), with Freelap's 21-11 and 11-1 m
// times as Stanley wrote them down. The server answers are gitignored (tests/real/rb21).
// Checks: the take-off is the board contact with no Claude reading (two run-throughs and a sand step
// had fooled the rise rule), every cone and the disc are passed in the picture, the picture's share of
// the far 10 m against the near 10 m agrees with Freelap's, and the 5 m pieces add up to Freelap's 10 m.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fromWire } from '../js/cloud.js';
import { rozbehNumbers, fiveFromMarks, targetPlan, targetOptions, targetCard, initRozbeh, splitsOf, speedShape, shapeSay, targetCueHtml } from '../js/rozbeh-view.js';

const R = new URL('./real/rb21/', import.meta.url);
const WHO = { 5151: 'stanley', 5152: 'miska', 5153: 'stanley', 5154: 'miska', 5155: 'stanley', 5156: 'miska', 5157: 'stanley', 5158: 'miska' };
const FL = { 5152: [1.21, 1.20], 5153: [1.07, 1.05], 5154: [1.19, 1.17], 5155: [1.08, 1.05], 5156: [1.21, 1.20], 5157: [1.12, 1.08], 5158: [1.21, 1.19] };
// the board contact's touchdown read blind on foot crops (2026-11-21; 5155 and 5157 by eye frame by frame,
// the blind crop had lost the foot there). The app: 928 1111 1216 834 1176 779 1100 1695.
const BOARD = { 5151: 927, 5152: 1109, 5153: 1216, 5154: 833, 5155: 1174, 5156: 779, 5157: 1099, 5158: 1694 };
const have = Object.keys(WHO).every(id => existsSync(new URL(`IMG_${id}.json`, R)));
const nums = id => { const r = fromWire(JSON.parse(readFileSync(new URL(`IMG_${id}.json`, R))).result), m = WHO[id] === 'miska'; return rozbehNumbers(r, m ? 'female' : 'male', m ? 171 : 186); };

test('run-ups across the hall: board contact, every cone passed, shares agree with Freelap', { skip: !have }, () => {
  const off = [];
  for (const id of Object.keys(WHO)) {
    const n = nums(id);
    assert.ok(!n.error, `${id} ${n.error}`);
    assert.ok(Math.abs(n.frames.TD - BOARD[id]) <= 3, `${id} take-off ${n.frames.TD}, board ${BOARD[id]}`);
    for (const m of [1, 6, 11, 21]) assert.ok(Number.isFinite(n.marks?.[m]), `${id} mark ${m} missing`);
    if (!FL[id]) continue;
    const [far, near] = FL[id], v = n.marks;
    // the picture stretches both 10 m evenly (about 8 %), so only their ratio is compared
    off.push(((v[11] - v[21]) / (v[1] - v[11])) / (far / near) - 1);
    const p = fiveFromMarks(FL[id], v);
    assert.deepEqual(p.map(x => `${x.to}-${x.from}`), ['21-11', '11-6', '6-1'], `${id} pieces`);
    assert.ok(Math.abs(p[1].s + p[2].s - near) < 0.002, `${id} halves sum`);
    assert.ok(p[1].s / near > 0.45 && p[1].s / near < 0.55, `${id} 11-6 share ${p[1].s / near}`);
  }
  // 2026-11-21: +0.0 to +3.1 %, mean +1.5 % (Freelap's 0.01 s rounding alone is about ±0.8 %)
  const mean = off.reduce((a, b) => a + b, 0) / off.length;
  assert.ok(off.every(x => Math.abs(x) < 0.04), `ratio off ${off.map(x => (x * 100).toFixed(1)).join(' ')}`);
  assert.ok(Math.abs(mean) < 0.025, `mean ${mean}`);
});

test('fiveFromMarks: no Freelap, no pieces; a missing 11 m mark splits by the 1-21 m share', () => {
  assert.deepEqual(fiveFromMarks(null, { 1: 10, 6: 9.4, 21: 7.7 }), []);
  const p = fiveFromMarks([1.1, 1.0], { 1: 10, 6: 9.45, 21: 7.7 });   // picture 2.30 s for Freelap's 2.10
  const k = 2.1 / 2.3;
  assert.equal(p.length, 3);
  assert.ok(Math.abs(p.find(x => x.from === 1).s - 0.55 * k) < 0.002);
  assert.ok(Math.abs(p.find(x => x.from === 6).s - (1.0 - 0.55 * k)) < 0.002);
  assert.equal(p.find(x => x.from === 11).s, 1.1);
});

// Every step the Rozbeh shows on those eight, read blind (rozbeh-blind.json: clip -> [index, TD, TO],
// the index counted over the steps shown, "a/b" either frame, "<f"/">f" outside the frames, "?").
test('blind hand reads: every run-up step across the hall', { skip: !have }, () => {
  const H = JSON.parse(readFileSync(new URL('./rozbeh-blind.json', import.meta.url)));
  const parse = v => (!v || v === '?' || v[0] === '<' || v[0] === '>' ? null : (p => ({ lo: Math.min(...p), hi: Math.max(...p) }))(v.split('/').map(Number)));
  const E = { td: [], to: [] };
  for (const [clip, rows] of Object.entries(H)) {
    const n = nums(clip.slice(4)), r = fromWire(JSON.parse(readFileSync(new URL(`${clip}.json`, R))).result);
    const S = n.steps.filter(s => !s.missing).map(s => ({ td: s.td, to: Math.round(s.td + s.contact * r.fps - 1) }));
    for (const [k, tdS, toS] of rows) for (const [key, v] of [['td', tdS], ['to', toS]]) {
      const w = parse(v), a = S[k]?.[key]; if (!w || a == null) continue;
      E[key].push(a < w.lo ? a - w.lo : a > w.hi ? a - w.hi : 0);
    }
  }
  const within = (a, f) => a.filter(x => Math.abs(x) <= f).length / a.length;
  // 2026-11-21, truth = first blind read, a second blind reader on every disputed or unreadable edge
  // (agreeing within a frame, else the edge left out), the two board contacts by eye frame by frame.
  // Pose edges alone: TD 86 %, TO 75 % within a frame. With the sprint pass's edges (withMotion):
  // TD 95/109, TO 93/109 within a frame, 105 and 103 within two. 4 Dec 2026, a pass touchdown 3+ frames
  // after the pose's left out: TD 98/109, 105 within two.
  assert.ok(within(E.td, 1) >= 0.84 && within(E.td, 2) >= 0.93, `TD ${within(E.td, 1)} / ${within(E.td, 2)}`);
  assert.ok(within(E.to, 1) >= 0.82 && within(E.to, 2) >= 0.92, `TO ${within(E.to, 1)} / ${within(E.to, 2)}`);
});

// The target card (2026-11-21): the athlete's own 21-11 / 11-6 / 6-1 shape scaled to the chosen 11-1 m
// time, the last 10 m held where the run dips by 1 % or more, the 21-11 m gain split 70 % rate.
test('target plan: options, shape kept, times add up, steps from the 21-11 m zone', () => {
  assert.deepEqual(targetOptions(1.05), [1.03, 1, 0.98]);
  assert.deepEqual(targetOptions(1.17), [1.15, 1.12, 1.09]);
  const marks = { 1: 10, 6: 9.475, 11: 8.95, 21: 7.87 };            // 1.08 s / 1.05 s legs, an even split at 6 m
  const ts = [], steps = []; for (let t = 7.6; t < 10.05; t += 0.24) { ts.push(t); steps.push({ contact: 0.12, air: 0.12, td: 0, missing: false }); }
  const P = targetPlan([1.08, 1.05], marks, steps, ts, 0.98);
  assert.ok(Math.abs(P.t21 - 1.08 * 0.98 / 1.05) < 1e-9);
  assert.ok(Math.abs(P.tgt[0].v / P.now[0].v - 1.05 / 0.98) < 1e-9);
  assert.ok(Math.abs(P.rate0 - 1 / 0.24) < 0.01 && P.rate1 > P.rate0 && P.len1 > P.len0);
  assert.ok(Math.abs(P.rate1 * P.len1 - P.v1) < 1e-9);
  assert.ok(P.ct1 < P.ct0);
  assert.equal(targetPlan(null, marks, steps, ts, 0.98), null);
  // no cone in the picture: Freelap's 21-11 and 11-1 m carry the plan alone (4 Dec 2026)
  const P2 = targetPlan([1.08, 1.05], null, null, null, 0.98);
  assert.equal(P2.now.length, 2); assert.ok(Math.abs(P2.t21 - 1.08 * 0.98 / 1.05) < 1e-9);
  assert.match(targetCard([1.08, 1.05], null, steps, ts, 0.98), /21–11 a 11–1 m \(Freelap\)/);
  assert.match(targetCard(null, marks, steps, ts, 0.98), /časy z Freelapu/);
});

test('target plan on the run-ups across the hall: every one with Freelap gets a curve and steps', { skip: !have }, () => {
  for (const id of Object.keys(FL)) {
    const n = nums(id), [far, near] = FL[id], P = targetPlan(FL[id], n.marks, n.steps, n.ts, targetOptions(near)[2]);
    assert.ok(P, `${id} no plan`);
    assert.ok(P.rate0 > 3.4 && P.rate0 < 4.8, `${id} rate ${P.rate0}`);
    assert.ok(P.len0 > 1.9 && P.len0 < 2.5, `${id} step ${P.len0}`);
    assert.ok(Math.abs(P.t21 / P.target - far / near) < 1e-9, `${id} shape`);
  }
});

test('target shapes: own ratio, the 8 m group 0.97, a faster build-up 0.99, the last 10 m flat', () => {
  const marks = { 1: 10, 6: 9.475, 11: 8.95, 21: 7.87 };
  const ts = [], steps = []; for (let t = 7.6; t < 10.05; t += 0.24) { ts.push(t); steps.push({ contact: 0.12, air: 0.12, td: 0, missing: false }); }
  const own = targetPlan([1.08, 1.05], marks, steps, ts, 0.98, 'own');
  const elite = targetPlan([1.08, 1.05], marks, steps, ts, 0.98, 'elite');
  const fast = targetPlan([1.08, 1.05], marks, steps, ts, 0.98, 'fast');
  assert.ok(Math.abs(own.t21 - 1.08 * 0.98 / 1.05) < 1e-9);
  assert.ok(Math.abs(elite.t21 - 0.98 / 0.97) < 1e-9 && Math.abs(fast.t21 - 0.98 / 0.99) < 1e-9);
  for (const P of [elite, fast]) assert.ok(Math.abs(P.tgt[1].v - 10 / 0.98) < 1e-9 && Math.abs(P.tgt[2].v - 10 / 0.98) < 1e-9);
  assert.ok(fast.rate1 > elite.rate1 && fast.ct1 < elite.ct1);
  assert.match(targetCard([1.08, 1.05], marks, steps, ts, 0.98, 'x', 'fast'), /Zhou a Kang/);
});

// The board contact (boardContact, 2026-11-22) against the blind reads of the board step: the pose alone
// was 0.02 s short on average (up to 25 ms); now within 13 ms, 8 ms on average.
const HAND_BOARD = { 5151: 0.146, 5152: 0.129, 5153: 0.142, 5154: 0.125, 5155: 0.104, 5156: 0.129, 5157: 0.104, 5158: 0.129 };
test('board contact of the run-ups across the hall within 1.5 frames of the hand reads', { skip: !have }, () => {
  const err = Object.keys(HAND_BOARD).map(id => nums(id).take.contact - HAND_BOARD[id]);
  assert.ok(err.every(e => Math.abs(e) <= 0.014), err.map(e => Math.round(e * 1000)).join(' '));
  assert.ok(err.reduce((a, e) => a + Math.abs(e), 0) / err.length <= 0.01);
});

// The run-up's steps measured the sprint's way (steplen.js through rozbehNumbers, 0.51.x): with the two
// Freelap stretches every step in them has a length, their mean speed is Freelap's, the rest of the
// reading does not move, and left against right (steps named from the right take-off back, the last two
// left out) reads Miška's small difference. Measured 3 Dec: Miška −12.7 / −4.4 / −5.2 / −9.3 cm;
// Stanley −12.6 (5153), −22.4 (5157) and +21.8 cm on 5155, the one clip whose pose names the board foot left.
const gatesOf = id => ({ legs: [{ from: 21, to: 11, s: FL[id][0] }, { from: 11, to: 1, s: FL[id][1] }], sideLam: WHO[id] === 'miska' ? 0.2 : 0.45 });
test('run-up step lengths on the Freelap stretches across the hall', { skip: !have }, () => {
  const lr = {};
  for (const id of Object.keys(FL)) {
    const r = fromWire(JSON.parse(readFileSync(new URL(`IMG_${id}.json`, R))).result), m = WHO[id] === 'miska';
    const a = rozbehNumbers(r, m ? 'female' : 'male', m ? 171 : 186), b = rozbehNumbers(r, m ? 'female' : 'male', m ? 171 : 186, gatesOf(id));
    assert.deepEqual([b.frames, b.take, b.steps.length], [a.frames, a.take, a.steps.length], `${id} reading moved`);
    assert.equal(b.runup.ref, 'freelap2', `${id} ref`);
    const S = b.runup.steps.filter(s => s.len != null);
    assert.ok(S.length >= 7, `${id} ${S.length} lengths`);
    assert.ok(S.every(s => s.len > 1.85 && s.len < 2.6 || s.n === 1), `${id} lengths ${S.map(s => s.len)}`);
    const v = S.reduce((x, s) => x + s.v, 0) / S.length, fl = 20 / (FL[id][0] + FL[id][1]);
    assert.ok(Math.abs(v - fl) < 0.05, `${id} mean speed ${v} against Freelap ${fl}`);
    const T = S.filter(s => s.n >= 3 && s.by === 'mid'), side = f => { const q = T.filter(s => (s.n % 2 ? 'l' : 'r') === f).map(s => s.len); return q.reduce((x, y) => x + y, 0) / q.length; };
    lr[id] = side('l') - side('r');
  }
  for (const id of ['5154', '5156']) assert.ok(lr[id] < 0 && lr[id] > -0.08, `Miška ${id} ${lr[id]}`);
  for (const id of ['5153', '5157']) assert.ok(lr[id] < -0.08, `Stanley ${id} ${lr[id]}`);
});

// The screen itself (initRozbeh, 0.51.x look) on IMG_5155 with its Freelap run: drawn without a browser
// (a stand-in root and storage); the step lengths come in once the view has read the stored pose again.
test('run-up screen: head, lane, target, tiles, sides, every step in pairs, folds; lengths after the re-read', { skip: !have }, async () => {
  const mem = new Map(), was = globalThis.localStorage;
  globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  try {
    const pose = fromWire(JSON.parse(readFileSync(new URL('IMG_5155.json', R))).result), n = rozbehNumbers(pose, 'male', 186);
    const run = { key: 'fl:5155', who: 'stanley', type: 'rozbeh', legs: FL[5155], steps: 18, at: 1 };
    mem.set('jump.rozbeh', JSON.stringify([{ id: 'rb5155', at: 1, recordedAt: 1, who: 'stanley', pending: false, error: null, hasClip: false, hasPose: true, algo: 11, runKey: run.key, ...n }]));
    const root = { innerHTML: '', addEventListener() {}, querySelector: () => null, isConnected: true };
    const split = r => splitsOf(r.legs)?.s1_11;
    const view = initRozbeh({ root, athletes: { stanley: { name: 'Stanley', sex: 'male', height: 186, sideLam: 0.45 }, miska: { name: 'Miška', sex: 'female', height: 171, sideLam: 0.2 } },
      freelap: { runs: () => [run] }, getAthlete: () => ({ id: 'stanley' }), loadPose: async () => pose, loadClip: async () => null,
      legsOf: r => ({ legs: [{ from: 21, to: 11, s: r.legs[0] }, { from: 11, to: 1, s: split(r) }], split: split(r) }) });
    view.open('rb5155');
    const before = root.innerHTML;
    assert.match(before, /class="v2 v2-rozbeh"/); assert.match(before, /1,05<small>s<\/small>/); assert.match(before, /Cieľ z tohto rozbehu/);
    assert.match(before, /Každý krok/); assert.match(before, /class="gt rb-steps"/); assert.match(before, /Ľavá a pravá/); assert.match(before, /data-fold="rb-target"/);
    assert.match(before, /≈2,/);   // before the re-read: the stretch speed x step time, marked
    for (let i = 0; i < 50 && !JSON.parse(mem.get('jump.rozbeh'))[0].runupSig; i++) await new Promise(r => setTimeout(r, 20));
    const rec = JSON.parse(mem.get('jump.rozbeh'))[0];
    assert.equal(rec.runup?.ref, 'freelap2');
    assert.match(root.innerHTML, /aria-label="Posledných 21 m: úseky Freelapu a kroky"/);
    assert.match(root.innerHTML, /<td class="k">2,05<\/td>/);   // a measured length, no "≈"
    assert.match(root.innerHTML, /krok ±4 cm/);
  } finally { globalThis.localStorage = was; }
});

// Left and right on the seven timed run-ups (4 Dec 2026): Miška's −15 (5152) and −12 (5158) against her
// 3-6 cm from the sprints are no reading error. Every step in both means is read by the instants (pm
// 3.7-4.0 cm), the pattern holds step by step (5152: each left step shorter than both right neighbours),
// the last three steps are out, pairing each step with its neighbours moves the means by at most 2 cm,
// and the reads that need no view term agree: the side-on pair just before the take-off steps −19 / −12
// and touchdown periods −18 / −11 cm. What the heading must say is how many steps the lengths came
// from (2-3 per foot) next to the times' count, and the note that one run-up's difference is ±6 cm.
test('run-up screen: left and right on all seven timed run-ups, lengths counted in the heading', { skip: !have }, async () => {
  const mem = new Map(), was = globalThis.localStorage;
  globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const athletes = { stanley: { name: 'Stanley', sex: 'male', height: 186, sideLam: 0.45 }, miska: { name: 'Miška', sex: 'female', height: 171, sideLam: 0.2 } };
  const split = r => splitsOf(r.legs)?.s1_11;
  // what the screen read before this change (the L/R row of tools/_preview/app-rozbeh.html), in cm, and the heading now
  const WANT = { 5152: [-15, '5 na nohu · dĺžka z 3'], 5153: [-13, '5 na nohu · dĺžka z 3'], 5154: [-3, '5 na nohu · dĺžka z 3'], 5155: [-14, '5 na nohu · dĺžka z 3'],
    5156: [-5, '4 na nohu · dĺžka z 3'], 5157: [-15, '5 na nohu · dĺžka z 2–3'], 5158: [-12, '4 na nohu · dĺžka z 2–3'] };
  try {
    for (const id of Object.keys(FL)) {
      mem.clear();
      const pose = fromWire(JSON.parse(readFileSync(new URL(`IMG_${id}.json`, R))).result), a = athletes[WHO[id]], n = rozbehNumbers(pose, a.sex, a.height);
      const run = { key: `fl:${id}`, who: WHO[id], type: 'rozbeh', legs: FL[id], steps: 18, at: 1 };
      mem.set('jump.rozbeh', JSON.stringify([{ id: `rb${id}`, at: 1, recordedAt: 1, who: WHO[id], pending: false, error: null, hasClip: false, hasPose: true, algo: 11, runKey: run.key, ...n }]));
      const root = { innerHTML: '', addEventListener() {}, querySelector: () => null, isConnected: true };
      const view = initRozbeh({ root, athletes, freelap: { runs: () => [run] }, getAthlete: () => ({ id: WHO[id] }), loadPose: async () => pose, loadClip: async () => null,
        legsOf: r => ({ legs: [{ from: 21, to: 11, s: r.legs[0] }, { from: 11, to: 1, s: split(r) }], split: split(r) }) });
      view.open(`rb${id}`);
      for (let i = 0; i < 100 && !JSON.parse(mem.get('jump.rozbeh'))[0].runupSig; i++) await new Promise(r => setTimeout(r, 20));
      await new Promise(r => setTimeout(r, 20));
      const html = root.innerHTML, [cm, head] = WANT[id];
      assert.ok(html.includes(`Ľavá a pravá <small>${head}</small>`), `${id} heading ${html.match(/Ľavá a pravá <small>[^<]*/)?.[0]}`);
      const lr = html.match(/<div class="lr">[\s\S]*?<span>dĺžka · <em>(pravá|ľavá) \+(\d+) cm<\/em>/);
      assert.ok(lr, `${id} no length row`);
      assert.equal((lr[1] === 'pravá' ? -1 : 1) * +lr[2], cm, `${id} L−R`);
      assert.match(html, /Rozdiel ľavá a pravá z jedného rozbehu ±6 cm/);
    }
  } finally { globalThis.localStorage = was; }
});

// 3 Dec 2026, Stanley: "where we start holding the speed to know where to focus most on accelerating"
test('where the speed stops rising: rising, holding from a mark, easing off, known to one piece', () => {
  const P = (...v) => [[21, 11], [11, 6], [6, 1]].map(([to, from], i) => ({ to, from, v: v[i] }));
  // IMG_5155: 9.26, 9.55, 9.50 m/s: the last two within 1 %, so the speed holds from 11 m
  const hold = speedShape(P(9.26, 9.55, 9.50));
  assert.equal(hold.kind, 'hold'); assert.equal(hold.from, 11);
  assert.equal(shapeSay(hold), 'Zrýchľuješ do 11 m pred doskou, potom rýchlosť držíš.');
  const rise = speedShape(P(9.0, 9.3, 9.6)); assert.equal(rise.kind, 'rise'); assert.equal(shapeSay(rise), 'Zrýchľuješ až do dosky.');
  const drop = speedShape(P(8.4, 8.62, 8.5)); assert.equal(drop.kind, 'drop'); assert.equal(drop.from, 6); assert.ok(Math.abs(drop.dv - 0.12) < 1e-9);
  assert.equal(shapeSay(drop), 'Zrýchľuješ do 6 m pred doskou, v posledných 5 m je rezerva 0,02 s na 10 m.');   // 10/8.5 - 10/8.62
  // all three alike: built before the gates see it
  const flat = speedShape(P(9.5, 9.52, 9.5)); assert.equal(flat.kind, 'hold'); assert.equal(flat.from, 21);
  assert.match(shapeSay(flat), /celých posledných 21 m/);
  // the 1 % line is not a cliff for the wording's place: just under and just over name neighbouring marks
  assert.equal(speedShape(P(9.26, 9.55, 9.55 * 0.9905)).from, 11); assert.equal(speedShape(P(9.26, 9.55, 9.55 * 0.9895)).from, 6);
  assert.equal(speedShape([{ to: 11, from: 1, v: 9 }]), null);
});

test('the blue card: each step quantity on its own line, from the steps the gates timed', () => {
  const marks = { 1: 9.6616, 6: 9.0915, 11: 8.5311, 21: 7.3552 };
  const seen = { rate: 4.32, length: 2.14, contact: 0.121 };
  const P = targetPlan([1.08, 1.05], marks, null, null, 1.0, 'own', seen);
  assert.equal(P.rate0, 4.32); assert.equal(P.len0, 2.14);
  // 70 % of the gain by rate, 30 % by length, and the two together give the target speed
  const r = P.v1 / P.v0; assert.ok(Math.abs(P.rate1 * P.len1 - 4.32 * 2.14 * r) < 1e-9);
  assert.ok(P.len1 > P.len0 && P.len1 - P.len0 < 0.06);
  const html = targetCueHtml(P);
  assert.ok(html.indexOf('21–11 m') < html.indexOf('11–1 m'), 'the stretches in the order he runs them');
  assert.match(html, /frekvencia<\/span><b>4,32 → ≈&nbsp;4,4\d&nbsp;kr\/s/); assert.match(html, /dĺžka kroku<\/span><b>2,14 → ≈&nbsp;2,1\d&nbsp;m/); assert.match(html, /na zemi<\/span><b>121 → ≈&nbsp;11\d&nbsp;ms/);
  assert.ok(!/Krok ≈/.test(html), 'no step labelled with a rate');
  assert.match(html, /Zrýchľuješ do 11 m pred doskou/);
});

test('a flat cone at 15,2 m too: the card stays, and the place is named to 5 m', () => {
  // 21-11 m in 1.08 s split 0.56 + 0.52 (still gaining), 11-1 m in 1.05 s split evenly (holding)
  const marks = { 1: 10, 6: 9.475, 11: 8.95, 16: 8.43, 21: 7.87 };
  const P = targetPlan([1.08, 1.05], marks, null, null, 1.0);
  assert.ok(P, 'the plan works with four pieces'); assert.equal(P.now.length, 3); assert.equal(P.fine.length, 4);
  assert.ok(Math.abs(P.now[0].v - 10 / 1.08) < 1e-9);
  const sh = speedShape(P.fine); assert.equal(sh.kind, 'hold'); assert.equal(sh.from, 16);
  assert.match(targetCueHtml(P), /Zrýchľuješ do 16 m pred doskou/);
});

// The stretch table without 5 m pieces (4 Dec 2026): the steps go into 21-11 / 11-1 m by the Freelap
// gates' clock (the rows' zones), not by the cone marks read in the picture, which run about 8 % long
// across the hall; only a record without gate times keeps the picture's cut, and says so.
test('stretch table: steps by the gates\' clock with or without pieces, the picture\'s cut only without gates', async () => {
  const { stretchRows, PICTURE_CUT } = await import('../js/rozbeh-view.js');
  // 12 touchdowns every 0.25 s, take-off at 2.75 s; the gates put 21-11 m on steps 2-5, 11-1 m on 6-10
  const zone = i => (i < 2 ? 'pre' : i < 6 ? '21' : '11');
  const rows = Array.from({ length: 12 }, (_, i) => ({ t: i * 0.25, t1: i < 11 ? (i + 1) * 0.25 : null, rate: i < 11 ? 4 : null, missing: false, takeoff: i === 11, zone: zone(i), measured: false, length: null, contact: 0.11 }));
  const s = splitsOf([1.08, 1.05]), L = { rows, sp: s, t1: 2.75 - 1 / s.v1_11 };
  // the picture's marks a step early and 8 % long: 21 m at 0.2 s, 11 m at 1.3 s, 1 m at 2.45 s
  const marks = { 21: 0.2, 11: 1.3, 1: 2.45 };
  const steps = rows.map((r, i) => ({ td: i, contact: 0.11 })), ts = rows.map(r => r.t);
  const a = stretchRows(L, s, { parts: [], src: null }, marks, steps, ts);
  assert.equal(a.byPicture, false);
  assert.deepEqual(a.rows.map(r => r.label), ['21–11', '11–1']);
  assert.equal(+a.rows[0].v.toFixed(2), +(10 / 1.08).toFixed(2));
  // by the clock: the four 21-11 m steps, about 4 kr/s x 1.08 s; the picture's window took 4 from 0.2-1.3 s too, but starting a step early
  assert.equal(a.rows[0].st.rate, 4); assert.equal(a.rows[0].st.steps, 4);
  assert.ok(Math.abs(a.rows[0].st.length - 10 / 1.08 / 4) < 1e-9 && a.rows[0].st.approx);
  // the same table with no gate times (no L.sp): cut by the picture's marks, flagged
  const b = stretchRows({ rows, sp: null }, null, { parts: [{ to: 21, from: 11, s: 1.1, v: 10 / 1.1, src: 'video' }, { to: 11, from: 1, s: 1.15, v: 10 / 1.15, src: 'video' }], src: 'cones' }, marks, steps, ts);
  assert.equal(b.byPicture, true);
  assert.ok(b.rows[0].st && b.rows[1].st);
  assert.equal(PICTURE_CUT, 'Úseky sú podľa kužeľov v obraze, približne.');
  // gates and pieces: the clock, never the picture
  const c = stretchRows(L, s, { parts: fiveFromMarks([1.08, 1.05], { 21: 0.2, 11: 1.3, 6: 1.9, 1: 2.45 }), src: 'marks' }, { 21: 0.2, 11: 1.3, 6: 1.9, 1: 2.45 }, steps, ts);
  assert.equal(c.byPicture, false);
  // 11-6 and 6-1 by the gates' clock (the 1 m instant back by Freelap's share), not 11-6 taking all of 11-1
  assert.deepEqual(c.rows.map(r => r.label), ['21–11', '11–6', '6–1']);
  assert.ok(c.rows[1].st && c.rows[2].st && c.rows[1].st.steps + c.rows[2].st.steps <= 5, `${c.rows[1].st?.steps} + ${c.rows[2].st?.steps}`);
});

test('stretch table on the run-ups across the hall: with Freelap never the picture\'s cut, without it said', { skip: !have }, async () => {
  const { stretchRows, fivePieces, splitsWithVideo } = await import('../js/rozbeh-view.js');
  for (const id of Object.keys(WHO)) {
    const n = nums(id), s = splitsWithVideo(FL[id] ?? null, n.videoSplits);
    // the screen's zones as lastSteps gives them (by the gates' clock back from the take-off)
    const tT = n.ts.at(-1), t1 = s ? tT - 1 / (s.v6_1 ?? s.v1_11) : null, t11 = s ? t1 - s.s1_11 : null, t21 = s ? t11 - s.s21_11 : null;
    const rows = n.steps.map((st, i) => ({ t: n.ts[i], t1: n.ts[i + 1] ?? null, rate: i < n.steps.length - 1 ? 1 / (n.ts[i + 1] - n.ts[i]) : null, missing: !!st.missing, takeoff: i === n.steps.length - 1,
      zone: !s ? 'pre' : n.ts[i] < t11 - 0.02 ? (n.ts[i] >= t21 - 0.02 ? '21' : 'pre') : '11', measured: false, length: null, contact: st.contact }));
    const five = fivePieces(FL[id] ?? null, n.fiveM, n.marks), out = stretchRows({ rows, sp: s, t1 }, s, five, n.marks, n.steps, n.ts);
    if (s) assert.equal(out.byPicture, false, `${id} with Freelap cut by the picture`);
    else assert.ok(!out.rows.some(r => r.st) || out.byPicture, `${id} without Freelap not flagged`);
  }
});
