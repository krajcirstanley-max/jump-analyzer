// Run-up step lengths the sprint's way (js/analysis/steplen.js, 3 Dec 2026): drawn runners with known
// steps, then the stored server answers of real jumps and run-ups (no clip is decoded here).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { STEPLEN, stanceInstant, gateOdometer, runupContacts, runupSteps } from '../js/analysis/steplen.js';
import { analyzeJump } from '../js/analysis/jump.js';
import { fromWire } from '../js/cloud.js';
import { JI } from '../js/pose/models.js';

// A runner going right at v m/s, drawn at pxPerM, whose toes land at the given metres. Each foot is
// planted while the body is from 0.35 m behind its toe to 0.45 m past it. `hips` (m) turns the view:
// the left hip is drawn that far ahead of the midline and the right as far behind, and each foot
// stands lam x that to its own side (what a phone ahead of the runner sees).
function runner({ v = 9, toes, first = 'l', fps = 120, pxPerM = 150, H = 186, hips = 0, lam = 0.35, pan = 0 }) {
  const h = H / 100, torso = 0.288 * h, thigh = 0.245 * h, shank = 0.246 * h, hipY = thigh + shank + 0.05;
  const t0 = (toes[0] - 1) / v, t1 = (toes.at(-1) + 1) / v, out = [], ts = [], contacts = [];
  const foot = i => ((i % 2 === 0) === (first === 'l') ? 'l' : 'r');
  for (let f = 0, t = t0; t <= t1; f++, t = t0 + f / fps) {
    const x = v * t, cam = pan * (t - t0), kp = new Float32Array(Object.keys(JI).length * 3).fill(NaN);
    const put = (name, mx, my) => { const j = JI[name]; kp[j * 3] = 300 + (mx - cam - toes[0]) * pxPerM; kp[j * 3 + 1] = 1500 - my * pxPerM; kp[j * 3 + 2] = 0.9; };
    for (const s of ['l', 'r']) {
      const off = s === 'l' ? hips : -hips;
      put(s + 'sho', x, hipY + torso); put(s + 'hip', x + off, hipY); put(s + 'knee', x, hipY - thigh); put(s + 'ank', x, 0.05); put(s + 'ear', x, hipY + torso + 0.2);
      const i = toes.findIndex((p, q) => foot(q) === s && x >= p - 0.35 && x <= p + 0.45);
      if (i >= 0) {
        const p = toes[i] + lam * off;
        put(s + 'bigtoe', p, 0); put(s + 'heel', p - 0.25, 0);
        const c = contacts.find(q => q.i === i); if (c) c.to = f; else contacts.push({ i, foot: s, td: f, to: f });
      } else { put(s + 'bigtoe', x + 0.15, 0.3); put(s + 'heel', x - 0.1, 0.3); }
    }
    put('nose', x + 0.1, hipY + torso + 0.2);
    out.push(kp); ts.push(t - t0);
  }
  return { out, ts, contacts: contacts.sort((a, b) => a.td - b.td), t0 };
}
// toes from step lengths, the last toe (the board) at 0 = the take-off line
const toesOf = lens => { const p = [0]; for (const L of [...lens].reverse()) p.unshift(p[0] - L); return p; };
const close = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b} (±${tol})`);

test('a drawn runner: every step comes out at the length it was drawn with', () => {
  const lens = [2.10, 2.22, 2.10, 2.22, 2.10, 2.30, 2.00], v = 9;
  const { out, ts, contacts } = runner({ v, toes: toesOf(lens) });
  const seq = runupContacts(contacts.slice(0, -1), contacts.at(-1));
  const R = runupSteps(out, seq, ts, { gates: [{ from: 11, to: 1, s: 10 / v }] });
  assert.equal(R.ref, 'freelap');
  const got = R.steps.filter(s => s.lengthBy === 'mid');
  assert.ok(got.length >= 5, `steps read: ${got.length}`);
  for (const s of got) close(s.length, lens[lens.length - s.n], 0.01, `step ${s.n}`);
});

test('a phone that follows the runner changes nothing', () => {
  const lens = [2.10, 2.22, 2.10, 2.22, 2.10, 2.30, 2.00], v = 9, gates = [{ from: 11, to: 1, s: 10 / v }];
  const a = runner({ v, toes: toesOf(lens) }), b = runner({ v, toes: toesOf(lens), pan: 7 });
  const A = runupSteps(a.out, runupContacts(a.contacts.slice(0, -1), a.contacts.at(-1)), a.ts, { gates });
  const B = runupSteps(b.out, runupContacts(b.contacts.slice(0, -1), b.contacts.at(-1)), b.ts, { gates });
  for (const s of A.steps) if (s.length != null) close(B.steps.find(x => x.n === s.n).length, s.length, 0.005, `step ${s.n}`);
});

test('seen from ahead the view term keeps even steps even; without it left and right read 11 cm apart', () => {
  // even steps of 2.16 m drawn with the hips turned 8 cm: the foot's side shift is 0.35 x 8 = 2.8 cm
  const lens = Array(9).fill(2.16), v = 9, gates = [{ from: 11, to: 1, s: 10 / v }];
  const { out, ts, contacts } = runner({ v, toes: toesOf(lens), hips: 0.08, lam: 0.35 });
  const seq = runupContacts(contacts.slice(0, -1), contacts.at(-1));
  const diff = R => { const m = f => { const a = R.steps.filter(s => s.lengthBy === 'mid' && s.foot === f && s.n > 2).map(s => s.length); return a.reduce((x, y) => x + y, 0) / a.length; }; return m('l') - m('r'); };
  // the true term gives even steps; 0.1 off it moves the two sides 3.2 cm apart (4 x 0.1 x 8 cm)
  close(diff(runupSteps(out, seq, ts, { gates, lam0: 0.35, o: { ...STEPLEN, ridge: 1e6 } })), 0, 0.005, 'left - right at lam 0.35');
  for (const lam0 of [0.25, 0.45]) close(Math.abs(diff(runupSteps(out, seq, ts, { gates, lam0, o: { ...STEPLEN, ridge: 1e6 } }))), 0.032, 0.006, `left - right at lam ${lam0}`);
  // with no view term the even steps read about 11 cm apart (4 x 2.8 cm)
  const none = Math.abs(diff(runupSteps(out, seq, ts, { gates, lam0: 0, o: { ...STEPLEN, ridge: 1e6 } })));
  assert.ok(none > 0.08 && none < 0.14, `without the view term: ${none}`);
});

test('the gates carry the distance: two stretches at two speeds, no jump at the gate', () => {
  const X = gateOdometer([{ a: 0, b: 1.25, m: 10 }, { a: 1.25, b: 2.25, m: 10 }]);
  close(X(1.25) - X(0), 10, 1e-9, 'first stretch'); close(X(2.25) - X(1.25), 10, 1e-9, 'second stretch');
  const before = (X(1.25) - X(1.24)) / 0.01, after = (X(1.26) - X(1.25)) / 0.01;
  close(before, after, 0.1, 'speed either side of the gate');
  assert.ok(X.edge > 10 && X.edge < 12.5, `edge speed ${X.edge}`);
});

test('a missed contact is a gap: no length there, and the steps before it keep their number', () => {
  const lens = [2.1, 2.2, 2.1, 2.2, 2.1, 2.2, 2.0], v = 9;
  const { out, ts, contacts } = runner({ v, toes: toesOf(lens) });
  const cs = contacts.slice(0, -1); cs.splice(3, 1);                        // the 4th-last run-up contact is lost
  const R = runupSteps(out, runupContacts(cs, contacts.at(-1)), ts, { gates: [{ from: 11, to: 1, s: 10 / v }] });
  const gap = R.steps.find(s => s.gap); assert.ok(gap, 'a gap is marked'); assert.equal(gap.length, undefined);
  for (const s of R.steps.filter(x => x.lengthBy === 'mid')) close(s.length, lens[lens.length - s.n], 0.01, `step ${s.n}`);
});

test('without Freelap only the last three steps get a length, and it says it is an estimate', () => {
  const lens = [2.1, 2.2, 2.1, 2.2, 2.1, 2.3, 2.0], v = 9;
  const { out, ts, contacts } = runner({ v, toes: toesOf(lens) });
  const R = runupSteps(out, runupContacts(contacts.slice(0, -1), contacts.at(-1)), ts, { speed: { v, from: 'body' }, height: 186 });
  assert.equal(R.est, true); assert.equal(R.ref, 'body');
  assert.deepEqual(R.steps.filter(s => s.length != null).map(s => s.n), [3, 2, 1]);
  for (const s of R.steps.filter(x => x.length != null)) assert.ok(s.pm >= 0.08, `pm ${s.pm}`);
});

// ---- the stored answers of real clips ----
const real = p => new URL(`./real/${p}`, import.meta.url);
const wire = p => { const d = JSON.parse(readFileSync(real(p))); return fromWire(d.result ?? d); };
const have = (...ps) => ps.every(p => existsSync(real(p)));
const byN = j => Object.fromEntries((j.runupSteps?.steps ?? []).map(s => [s.n, s]));

// 11 Nov 2026, Stanley, Freelap 1-11 m 1.10 s (IMG_4677) and 1.09 s (IMG_4676).
test('11 Nov, two jumps with Freelap: five steps each, the old fields untouched', { skip: !have('r4677.json', 'r4676.json') }, () => {
  const r = wire('r4677.json'), j = analyzeJump(r, 'male', r.ts, { height: 186, split: 1.10, takeoffFoot: 'r' });
  assert.equal(j.runupSteps.ref, 'freelap'); assert.equal(j.runupSteps.est, false);
  const s = byN(j);
  // step 5 and 3 from the left foot, 4 and 2 from the right, 1 the step onto the board
  // pm up to 9 cm: the far steps carry the view term's own uncertainty (lamSd, 4 Dec: 4-5 cm here)
  for (const [n, L] of [[5, 2.19], [4, 2.33], [3, 1.94], [2, 2.12], [1, 1.98]]) { close(s[n].length, L, 0.03, `IMG_4677 step ${n}`); assert.ok(s[n].pm <= 0.09, `${n} ${s[n].pm}`); }
  assert.ok(s[5].viewPm > s[2].viewPm && j.runupSteps.lrPm > 0.03 && j.runupSteps.lrPm < 0.1, `${s[5].viewPm} ${s[2].viewPm} ${j.runupSteps.lrPm}`);
  assert.deepEqual([5, 4, 3, 2, 1].map(n => s[n].foot), ['l', 'r', 'l', 'r', 'l']);
  assert.equal(s[2].id, 'third'); assert.equal(s[1].id, 'pen'); assert.equal(s[1].lengthBy, 'board');
  // the steps inside the stretch run at the stretch's speed: length = 9.09 m/s x the time between instants
  for (const n of [5, 4, 3, 2]) close(s[n].length, (10 / 1.10) * s[n].stepMs / 1000, 0.002, `step ${n} against speed x time`);
  // the runway's own lengths and ids are still there, as before
  assert.deepEqual(j.steps.map(x => x.id), ['third', 'pen', 'take']);
  close(j.steps[0].length, 1.98, 0.04, 'old penultimate step'); close(j.steps[1].length, 1.96, 0.04, 'old last step');
  // the same rhythm on the second jump of the session (no runway found there: the old way gave nothing)
  const r2 = wire('r4676.json'), j2 = analyzeJump(r2, 'male', r2.ts, { height: 186, split: 1.09, takeoffFoot: 'r' }), s2 = byN(j2);
  for (const [n, L] of [[5, 2.22], [4, 2.32], [3, 1.92], [2, 2.22], [1, 1.89]]) close(s2[n].length, L, 0.03, `IMG_4676 step ${n}`);
  assert.equal(j2.steps, null);
  // both jumps: the step from the left before the board shorter than its neighbours from the right
  for (const q of [s, s2]) { assert.ok(q[3].length < q[2].length - 0.1); assert.ok(q[3].length < q[4].length - 0.1); assert.ok(q[5].length < q[4].length); }
});

test('the method holds over a range of its settings (IMG_4677)', { skip: !have('r4677.json') }, () => {
  const r = wire('r4677.json'), j = analyzeJump(r, 'male', r.ts, { height: 186, split: 1.10, takeoffFoot: 'r' });
  const seq = runupContacts(j.contacts, { ...j.takeoff, foot: j.takeoffFoot }, j.pen, j.third, j.fps), gates = [{ from: 11, to: 1, s: 1.10 }];
  const run = (lam0, o = {}) => Object.fromEntries(runupSteps(r.smooth, seq, r.ts, { gates, height: 186, sex: 'male', lam0, o: { ...STEPLEN, ...o } }).steps.map(s => [s.n, s.length]));
  const base = run(0.35);
  for (const [lam0, o] of [[0.25, {}], [0.45, {}], [0.35, { half: 0.033 }], [0.35, { half: 0.058 }], [0.35, { rms: 0.05 }], [0.35, { ridge: 0.01 }], [0.35, { ridge: 0.1 }]]) {
    const v = run(lam0, o);
    for (const n of [5, 4, 3, 2, 1]) close(v[n], base[n], 0.04, `step ${n} at lam ${lam0} ${JSON.stringify(o)}`);
  }
});

// 20 Nov 2026, run-ups filmed across the hall with two Freelap stretches (21-11 / 11-1 m), and
// 19 Nov (IMG_4658, the phone on the other side of the runway).
const RB = { 5152: ['female', 171, 1.21, 1.20], 5153: ['male', 186, 1.07, 1.05], 5154: ['female', 171, 1.19, 1.17], 5156: ['female', 171, 1.21, 1.20], 4658: ['male', 186, 1.07, 1.06] };
const rbFile = id => (id === '4658' ? 'rb19/IMG_4658.json' : `rb21/IMG_${id}.json`);
const rbRun = (id, one = false) => {
  const [sex, height, s2, s1] = RB[id], r = wire(rbFile(id));
  const legs = one ? [{ from: 11, to: 1, s: s1 }] : [{ from: 21, to: 11, s: s2 }, { from: 11, to: 1, s: s1 }];
  return analyzeJump({ ...r, events: r.events ? { ...r.events, kind: 'runthrough' } : r.events }, sex, r.ts, { height, trustTakeoff: true, takeoffFoot: 'r', legs });
};
test('20 Nov, run-ups with two Freelap stretches: 8 or more steps, one stretch agrees with two', { skip: !have(...Object.keys(RB).map(rbFile)) }, () => {
  for (const id of ['5152', '5153', '5154', '5156']) {
    const two = rbRun(id), one = rbRun(id, true);
    assert.equal(two.runupSteps.ref, 'freelap2');
    const got = two.runupSteps.steps.filter(s => s.length != null);
    assert.ok(got.length >= 8, `IMG_${id}: ${got.length} steps`);
    for (const s of got) { assert.ok(s.length > 1.8 && s.length < 2.6, `IMG_${id} step ${s.n}: ${s.length}`); assert.ok(s.pm <= 0.10, `IMG_${id} step ${s.n} pm ${s.pm}`); }
    const o = byN(one);
    for (const s of got) if (o[s.n]?.length != null) close(o[s.n].length, s.length, 0.03, `IMG_${id} step ${s.n}, one stretch against two`);
    // the steps inside the two stretches add up to the metres between the instants' places: about 2 m a step
    const inside = got.filter(s => s.n >= 2), sum = inside.reduce((a, s) => a + s.length, 0), time = inside.reduce((a, s) => a + s.stepMs / 1000, 0);
    const [, , s2, s1] = RB[id]; assert.ok(sum / time > 10 / s2 - 0.15 && sum / time < two.runupSteps.speed + 0.05, `IMG_${id}: ${sum / time} m/s over the steps`);
  }
});

test('Stanley\'s step from the left is the shorter one on three sessions, filmed from both sides', { skip: !have('r4677.json', 'r4676.json', ...Object.keys(RB).map(rbFile)) }, () => {
  const diff = j => { const st = j.runupSteps.steps.filter(s => s.lengthBy === 'mid' && s.n >= 3 && s.n <= 9); const m = f => { const a = st.filter(s => s.foot === f).map(s => s.length); return a.reduce((x, y) => x + y, 0) / a.length; }; return m('l') - m('r'); };
  const r7 = wire('r4677.json'), r6 = wire('r4676.json');
  const d = {
    '11 Nov IMG_4677': diff(analyzeJump(r7, 'male', r7.ts, { height: 186, split: 1.10, takeoffFoot: 'r' })),
    '11 Nov IMG_4676': diff(analyzeJump(r6, 'male', r6.ts, { height: 186, split: 1.09, takeoffFoot: 'r' })),
    '19 Nov IMG_4658': diff(rbRun('4658')),
    '20 Nov IMG_5153': diff(rbRun('5153')),
  };
  // the sprint's own measure of it: about 12 cm (9.5 to 14.5 on four sessions); never smoothed away here
  for (const [k, v] of Object.entries(d)) assert.ok(v < -0.04 && v > -0.35, `${k}: left - right ${v.toFixed(3)} m`);
  // Miška's two sides stay within 10 cm of each other on the same day and place
  for (const id of ['5152', '5154', '5156']) assert.ok(Math.abs(diff(rbRun(id))) < 0.12, `IMG_${id}: ${diff(rbRun(id))}`);
});

// Two server readings of one clip (different poses and key frames).
const H = 'bench/history/';
const hist = id => (existsSync(real(H)) ? JSON.parse(JSON.stringify(readdirSyncSafe(real(H)).filter(f => f.startsWith(id + '-')).sort())) : []);
import { readdirSync } from 'node:fs';
function readdirSyncSafe(u) { try { return readdirSync(u); } catch { return []; } }
test('two server readings of one clip give the same steps (the runway\'s toe-to-toe did not)', { skip: hist('5164').length < 2 || hist('5165').length < 2 }, () => {
  for (const [id, sex, height] of [['5164', 'male', 186], ['5165', 'female', 171], ['5167', 'female', 171]]) {
    const runs = hist(id).map(f => { const r = wire(H + f); return analyzeJump(r, sex, r.ts, { height, takeoffFoot: 'r' }); }).filter(j => !j.error);
    if (runs.length < 2) continue;
    const lens = n => runs.map(j => byN(j)[n]?.length).filter(Number.isFinite), spread = a => Math.max(...a) - Math.min(...a);
    for (const n of [3, 2]) assert.ok(spread(lens(n)) <= 0.03, `IMG_${id} step ${n}: ${lens(n)}`);
    assert.ok(spread(lens(1)) <= 0.06, `IMG_${id} last step: ${lens(1)}`);
    for (const j of runs) { assert.equal(j.runupSteps.est, true); assert.equal(j.runupSteps.ref, 'body'); }
  }
  // the runway's penultimate step on the same readings of IMG_5165: 2.03 and 1.84 m
  const old = hist('5165').map(f => { const r = wire(H + f); const j = analyzeJump(r, 'female', r.ts, { height: 171, takeoffFoot: 'r' }); return j.steps?.find(s => s.id === 'third')?.length; }).filter(Number.isFinite);
  assert.ok(Math.max(...old) - Math.min(...old) > 0.1, `old penultimate step over the readings: ${old}`);
});

// 22 Nov 2026: the phone follows from before the board, so the last contacts are seen from behind.
test('a jumper already past the phone: the speed comes from the contact nearest it, and the +- says so', { skip: !have('skoky22/out/5245.json', 'skoky22/out/5230.json') }, () => {
  for (const id of ['5245', '5230']) {
    const r = wire(`skoky22/out/${id}.json`), j = analyzeJump(r, 'male', r.ts, { height: 186, takeoffFoot: 'r' }), rs = j.runupSteps;
    assert.ok(rs.behind < 0.93, `IMG_${id} behind ${rs.behind}`);
    assert.ok(rs.side && rs.side.n >= 2, `IMG_${id}: nearest contact ${JSON.stringify(rs.side)}`);
    assert.ok(rs.speed > j.flight.speedLastBody + 0.4, `IMG_${id}: ${rs.speed} against ${j.flight.speedLastBody}`);
    assert.equal(rs.change, null);
    for (const s of rs.steps.filter(x => x.length != null)) assert.ok(s.pm >= 0.12, `IMG_${id} step ${s.n} pm ${s.pm}`);
  }
});

test('stanceInstant: no instant from a contact with too few frames', () => {
  const { out, ts, contacts } = runner({ toes: toesOf([2.1, 2.1, 2.1]) });
  assert.equal(stanceInstant(out, { ...contacts[1], to: contacts[1].td + 2 }, ts), null);
  assert.ok(stanceInstant(out, contacts[1], ts));
});

// ---- 3 Dec 2026, the check on the 24 + 30 Nov jumps (two server readings each) ----
test('touchdowns instead of instants: the last three steps carry an error that keeps them off the screen', () => {
  const lens = [2.1, 2.2, 2.1, 2.2, 2.1, 2.2, 2.0], v = 9;
  const { out, ts, contacts } = runner({ v, toes: toesOf(lens) });
  // no instant is read anywhere: every step falls back to its touchdowns
  const R = runupSteps(out, runupContacts(contacts.slice(0, -1), contacts.at(-1)), ts, { gates: [{ from: 11, to: 1, s: 10 / v }], o: { ...STEPLEN, minPts: 999 } });
  const td = R.steps.filter(s => s.lengthBy === 'td');
  assert.ok(td.length >= 5, `steps by touchdowns: ${td.length}`);
  for (const s of td) if (s.n <= 3) assert.ok(s.pm >= 0.3, `step ${s.n}: ±${s.pm}`); else assert.ok(s.pm >= 0.14 && s.pm <= 0.2, `step ${s.n}: ±${s.pm} (two frames of run)`);
});

test('the last step carries the slope of its own reading, and a take-off from the other foot is flagged', { skip: !have('r4677.json') }, () => {
  const r = wire('r4677.json'), j = analyzeJump(r, 'male', r.ts, { height: 186, split: 1.10, takeoffFoot: 'r' }), s1 = byN(j)[1];
  assert.equal(s1.lengthBy, 'board');
  assert.ok(s1.tdPm > 0 && s1.tdPm < 0.06, `tdPm ${s1.tdPm}`);
  assert.ok(s1.pm >= Math.max(0.025, s1.tdPm), `±${s1.pm} holds the touchdown's share ${s1.tdPm}`);
  assert.equal(j.runupSteps.footOdd, false);
  // the profile says the other leg: the picture's own reading stands, and the steps say so
  const k = analyzeJump(r, 'male', r.ts, { height: 186, split: 1.10, takeoffFoot: 'l' });
  assert.equal(k.runupSteps.footOdd, true);
  close(byN(k)[1].length, s1.length, 0.001, 'the lengths stay');
});
