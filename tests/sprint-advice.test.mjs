// Advice under a sprint (js/analysis/sprint-advice.js): how it looks, how it should, one external cue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sprintAdvice, SPRINT_CUES } from '../js/analysis/sprint-advice.js';
import { stepLooks } from '../js/analysis/sprint.js';

const leg = (time, stepLength, freq) => ({ time, speed: 10 / time, stepLength, freq, steps: 4 });
const steps = (k, contact) => Array.from({ length: 4 }, (_, i) => ({ foot: i % 2 ? 'l' : 'r', leg: k, contact, flight: 0.12, step: contact + 0.12 }));
const fly = (L, extra = {}) => ({ kind: 'fly', distance: 20, legs: L.map(l => l.time), legStats: L, steps: [...steps(0, 0.1), ...steps(1, 0.1)], freq: 4.5, contact: 0.1, flight: 0.12, sides: { l: { n: 4, contact: 0.1, flight: 0.12 }, r: { n: 4, contact: 0.1, flight: 0.12 } }, ...extra });

test('shorter steps at a quicker rate in the slower 10 at top speed: hit down, not push back', () => {
  const a = fly([leg(1.01, 2.25, 4.39), leg(1.04, 2.08, 4.62)], { looks: { all: { aheadCm: 36 }, legs: [{ aheadCm: 31 }, { aheadCm: 39 }] } });
  const adv = sprintAdvice(a);
  assert.equal(adv.fix.cue, SPRINT_CUES.bag.cue);
  assert.equal(SPRINT_CUES.bag.phase, 'maxv');
  assert.ok(!/dozadu/.test(adv.fix.should), 'no push-back at top speed: the force there is vertical');
  assert.match(adv.fix.looks, /2\. desiatke nohy točia rýchlejšie \(4,62 kroku\/s\) a krok je kratší \(2,08 m\), chodidlo dopadá 39 cm pred bokmi \(v 1\. desiatke 31 cm\)/);
  assert.match(adv.fix.should, /Ako v 1\. desiatke: krok 2,25 m z pružného tlaku dole do zeme pod bokmi\./);
  assert.match(adv.take, /Letmých 20 m za 2,05 s/);
  assert.ok(!/vysoké koleno|toč nohami/.test(JSON.stringify(adv)), 'no joint cues');
});

test('a longer contact in the slower 10: hot sand', () => {
  const a = fly([leg(1.0, 2.2, 4.55), leg(1.04, 2.18, 4.4)]);
  a.steps = [...steps(0, 0.098), ...steps(1, 0.112)];
  assert.equal(sprintAdvice(a).fix.cue, SPRINT_CUES.hot.cue);
});

test('an even run: no fix, said so; left and right noted only when they differ', () => {
  const a = fly([leg(1.02, 2.2, 4.45), leg(1.03, 2.19, 4.43)]);
  const adv = sprintAdvice(a);
  assert.equal(adv.fix, null);
  assert.match(adv.strength, /Ľavá a pravá rovnako/);
  a.sides.r.flight = 0.14;
  const adv2 = sprintAdvice(a, { others: [{ flightLR: 0.02 }, { flightLR: 0.018 }] });
  assert.match(adv2.then[0].title, /Po pravej letíš o 0,02 s dlhšie/);
  assert.match(adv2.then[0].body, /2 predošlých behoch/);
});

test('a standing start slower than the best 0-10 m: the first steps push back', () => {
  const a = { kind: 'accel', distance: 20, legs: [1.99, 1.3], legStats: [{ time: 1.99, speed: 5, steps: 7.5, stepLength: 1.33 }, { time: 1.3, speed: 7.7, steps: 5.3, stepLength: 1.88 }], steps: steps(0, 0.15), contactFrom: 0.19, contactTo: 0.13, sides: {} };
  const adv = sprintAdvice(a, { bestFirst10: 1.94 });
  assert.equal(adv.fix.cue, SPRINT_CUES.push.cue);
  assert.match(adv.fix.looks, /0–10 m za 1,99 s, tvoj najlepší je 1,94 s/);
  assert.match(adv.strength, /Kontakt sa skracuje/);
});

test('the foot against the hips is read only from the side', () => {
  // keypoints: 21 x (x, y, score); a side-on stance: foot from about 60 px ahead of the hips to 60 behind
  const kp = (hipX, footX) => { const k = new Float32Array(63).fill(NaN); const set = (i, x, y) => { k[i * 3] = x; k[i * 3 + 1] = y; k[i * 3 + 2] = 1; };
    set(3, hipX + 5, 100); set(4, hipX + 8, 100); set(9, hipX, 200); set(10, hipX + 3, 200); set(11, hipX + 20, 260); set(12, hipX - 10, 255); set(13, footX, 330); set(14, hipX - 40, 300);
    set(15, footX - 8, 332); set(17, footX + 12, 332); set(16, hipX - 48, 302); set(18, hipX - 30, 302); return k; };
  const side = stepLooks(kp(100, 160), kp(100, 40), 10, 22, null);   // 120 px sweep on a 100 px torso
  assert.ok(side && side.aheadShare > 0.42 && side.aheadShare < 0.55, JSON.stringify(side));
  const front = stepLooks(kp(100, 104), kp(100, 98), 10, 22, null);   // the foot barely moves across: seen from the front
  assert.equal(front, null);
});

const accel = (looks, extra = {}) => ({ kind: 'accel', distance: 20, legs: [1.95, 1.3], legStats: [{ time: 1.95, speed: 5.1, steps: 7.5, stepLength: 1.33 }, { time: 1.3, speed: 7.7, steps: 5.3, stepLength: 1.88 }], steps: steps(0, 0.15), contactFrom: 0.19, contactTo: 0.17, sides: {}, looks, ...extra });

test('a standing start stepping out in front of the knee: push back, said from the shin', () => {
  const adv = sprintAdvice(accel({ legs: [{ n: 4, shin: 7.6, trunk: 38 }, { n: 3, shin: 4, trunk: 22 }] }));
  assert.equal(adv.fix.cue, SPRINT_CUES.push.cue);
  assert.match(adv.fix.looks, /chodidlo dopadá pred kolenom: holeň je pri dopade 8° dozadu/);
});

test('upright already in the first 10 m: rise like a plane taking off (transition)', () => {
  const adv = sprintAdvice(accel({ legs: [{ n: 4, shin: -6, trunk: 19 }, { n: 3, shin: 2, trunk: 12 }] }), { bestFirst10: 1.9 });
  assert.equal(adv.fix.cue, SPRINT_CUES.plane.cue);
  assert.match(adv.fix.looks, /^0–10 m za 1,95 s, tvoj najlepší je 1,90 s\. V 0–10 m je telo už skoro vzpriamené: trup 19° v predklone, v 10–20 m 12°\.$/);
});

test('a gradual rise is the strong point; without side views the advice falls back to the times', () => {
  const adv = sprintAdvice(accel({ legs: [{ n: 4, shin: -8, trunk: 41 }, { n: 3, shin: 1, trunk: 24 }] }));
  assert.equal(adv.fix, null);
  assert.match(adv.strength, /Postupné vzpriamenie: trup 41° v 0–10 m, 24° v 10–20 m/);
  const blind = sprintAdvice(accel(null), { bestFirst10: 1.9 });
  assert.equal(blind.fix.cue, SPRINT_CUES.push.cue);
  assert.match(blind.fix.looks, /^0–10 m za 1,95 s, tvoj najlepší je 1,90 s\. Na 10 m 7,5 kroku\.$/);
});

test('every cue is an image or an outside target, never a joint', () => {
  for (const c of Object.values(SPRINT_CUES)) assert.ok(!/koleno|kolená|členok|bok|nohami|stehno/.test(c.cue), c.cue);
});


// ----- what this run could give: the blue card (2026-12-03, the agreed rule) -----
import { flyWhatIf, accelWhatIf, whatIfText, whenShown, sidesNote, runSummary, WHATIF } from '../js/analysis/sprint-advice.js';
const day = (d, h, m) => new Date(2026, 10, d, h, m).getTime();   // November 2026, local time
const ten = (time, stepLength, freq, steps, at) => ({ time, stepLength, freq, steps, at });
// Stanley's analysed flying 10s to 29 Nov as the app reads them (tests/real/_work/ls4.json): time, step, rate, steps seen
const T2240 = day(22, 13, 40), T1316 = day(29, 13, 16), T1324 = day(29, 13, 24), T1336 = day(29, 13, 36), T1344 = day(29, 13, 44);
const RUN1336 = fly([{ ...leg(1.0, 2.126, 4.703), steps: 14 }, { ...leg(1.06, 2.006, 4.703), steps: 14 }, { ...leg(0.99, 2.148, 4.703), steps: 14 }], { distance: 30 });
const RUN1344 = fly([{ ...leg(0.98, 2.221, 4.595), steps: 14 }, { ...leg(1.04, 2.093, 4.595), steps: 14 }, { ...leg(1.03, 2.113, 4.595), steps: 14 }], { distance: 30 });
const TENS = {
  n22: [ten(0.97, 2.232, 4.619, 4, T2240), ten(1.02, 2.108, 4.651, 5, T2240), ten(1.11, 2.176, 4.141, 4, day(22, 14, 25)), ten(1.12, 2.146, 4.16, 5, day(22, 14, 25)), ten(1.03, 2.102, 4.619, 4, day(22, 13, 32))],
  r1316: [ten(1.02, 2.088, 4.695, 9, T1316), ten(1.06, 2.009, 4.695, 9, T1316)],
  r1324: [ten(1.03, 2.169, 4.477, 14, T1324), ten(1.03, 2.169, 4.477, 14, T1324), ten(1.05, 2.127, 4.477, 14, T1324)],
  r1336: RUN1336.legStats.map(l => ({ ...l, at: T1336 })), r1344: RUN1344.legStats.map(l => ({ ...l, at: T1344 })),
};
const PB = { time: 0.97, at: T2240 };

test('his run of 29 Nov 13:36: 2,23 m × 4,70 kr/s = 0,95 s, and 0,95 + 0,99 + 0,99 = 2,93 s', () => {
  const w = flyWhatIf(RUN1336, { tens: [...TENS.n22, ...TENS.r1316, ...TENS.r1324, ...TENS.r1344], pbTen: PB, pbLap: 3.05 });
  assert.equal(w.leg, 2, 'the fastest 10 m of the run');
  assert.equal(w.now, 0.99); assert.equal(w.step, 2.15); assert.equal(w.freq, 4.7);
  assert.equal(w.bestStep.value, 2.23); assert.equal(w.bestStep.at, T2240); assert.equal(w.bestStep.atPb, true);
  assert.equal(w.bestFreq.value, 4.7); assert.equal(w.bestFreq.self, true, 'the quickest rate is this run\'s own');
  assert.equal(w.state, 'target'); assert.equal(w.target, 0.95); assert.equal(w.lever, 'step');
  assert.equal(w.pb, 0.97); assert.equal(w.lapNow, 3.05); assert.equal(w.lapTarget, 2.93); assert.equal(w.lapPb, 3.05);
  const t = whatIfText(w, { at: T1336 });
  assert.deepEqual(t.need, ['Čo treba: krok 2,23 m pri tejto frekvencii.', 'Teraz 2,15 m pri 4,70 kr/s. Krok 2,23 m si mal 22. 11. pri osobáku.']);
  assert.deepEqual(t.lap, ['Na 30 m:', 'jedna desiatka za 0,95 s a ďalšie dve za 0,99 s, ako tvoja najlepšia v tomto behu.']);
});

test('the same day\'s 13:44 run is short of both: the rate first, then the step, each with when he had it', () => {
  const w = flyWhatIf(RUN1344, { tens: [...TENS.n22, ...TENS.r1316, ...TENS.r1324, ...TENS.r1336], pbTen: PB, pbLap: 3.05 });
  assert.equal(w.leg, 0); assert.equal(w.target, 0.95); assert.equal(w.lever, 'both'); assert.equal(w.first, 'freq');
  assert.equal(w.lapTarget, 2.91, '0,95 + 0,98 + 0,98');
  const t = whatIfText(w, { at: T1344 });
  assert.equal(t.need[0], 'Čo treba: frekvencia 4,70 kr/s a krok 2,23 m.');
  assert.equal(t.need[1], 'Teraz 2,22 m pri 4,59 kr/s. Frekvenciu 4,70 kr/s si mal v behu o 13:36, krok 2,23 m 22. 11. pri osobáku.');
});

test('only what he has run is used: the longest step and the quickest rate come from his own 10s', () => {
  const tens = [...TENS.n22, ...TENS.r1316, ...TENS.r1324, ...TENS.r1344];
  const w = flyWhatIf(RUN1336, { tens, pbTen: PB });
  const all = [...tens, ...RUN1336.legStats];
  assert.ok(all.some(t => Math.round(t.stepLength * 100) / 100 === w.bestStep.value));
  assert.ok(all.some(t => Math.round(t.freq * 100) / 100 === w.bestFreq.value));
  assert.equal(w.target, Math.round(1000 / (w.bestStep.value * w.bestFreq.value)) / 100, 'the card adds up from the numbers it prints');
  // a 10 m with 2 steps seen is no measure of a rate (Miška 22 Nov: 2,03 m at 4,28 kr/s from 2 steps)
  assert.equal(WHATIF.minSteps, 4);
  const shaky = flyWhatIf(RUN1336, { tens: [...tens, ten(1.15, 2.03, 5.2, 2, T1316)], pbTen: PB });
  assert.equal(shaky.bestFreq.value, 4.7); assert.equal(shaky.target, 0.95);
});

test('the quicker rate alone, when the step is already his longest', () => {
  const a = fly([{ ...leg(0.97, 2.232, 4.619), steps: 4 }, { ...leg(1.02, 2.108, 4.651), steps: 5 }]);
  const w = flyWhatIf(a, { tens: [...TENS.r1316, ...TENS.r1336], pbTen: PB, pbLap: 1.99 });
  assert.equal(w.lever, 'freq'); assert.equal(w.target, 0.95); assert.equal(w.lapTarget, 1.92, '0,95 + 0,97');
  const t = whatIfText(w, { at: T2240 });
  assert.deepEqual(t.need, ['Čo treba: frekvencia 4,70 kr/s pri tomto kroku.', 'Teraz 2,23 m pri 4,62 kr/s. Frekvenciu 4,70 kr/s si mal 29. 11.']);
  assert.deepEqual(t.lap, ['Na 20 m:', 'jedna desiatka za 0,95 s a druhá za 0,97 s, ako tvoja najlepšia v tomto behu.']);
  // the run's own other 10 m counts as shown: the rate of its 2nd 10 m, with no other run at all
  const own = flyWhatIf(a, { pbTen: PB });
  assert.equal(own.bestFreq.value, 4.65); assert.equal(own.bestFreq.self, true); assert.equal(own.target, 0.96);
  assert.match(whatIfText(own, { at: T2240 }).need[1], /Frekvenciu 4,65 kr\/s si mal v 2\. desiatke tohto behu\.$/);
});

test('his longest step and quickest rate at once: said so, no target made up', () => {
  const a = fly([{ ...leg(0.95, 2.24, 4.7), steps: 5 }, { ...leg(1.0, 2.13, 4.7), steps: 5 }]);
  const w = flyWhatIf(a, { tens: [...TENS.n22, ...TENS.r1336], pbTen: PB, pbLap: 1.99 });
  assert.equal(w.state, 'top'); assert.equal(w.target, null); assert.equal(w.lever, null);
  assert.equal(w.pb, 0.95, 'this 10 m is the best now'); assert.equal(w.lapPb, 1.95);
  assert.equal(w.lapTarget, 1.9, 'both 10s at this run\'s best one: run in this run, not estimated');
  const t = whatIfText(w, { at: T1336 });
  assert.equal(t.need[0], 'Najdlhší krok aj najrýchlejšia frekvencia naraz.');
  assert.match(t.need[1], /^Krok 2,24 m pri 4,70 kr\/s: to je tvoje najlepšie v oboch číslach/);
  assert.deepEqual(t.lap, ['Na 20 m:', 'obe desiatky za 0,95 s, ako tvoja najlepšia v tomto behu.']);
});

test('a centimetre from his longest step gives no faster hundredth: no target, said as level with his best', () => {
  const a = fly([{ ...leg(0.99, 2.14, 4.7), steps: 5 }]);
  const w = flyWhatIf(a, { tens: [ten(1.0, 2.15, 4.65, 5, T1316)], pbTen: { time: 0.99 } });
  assert.equal(w.state, 'near'); assert.equal(w.target, null); assert.equal(w.lapTarget, null);
  assert.match(whatIfText(w).need[1], /Tvoj najdlhší krok je 2,15 m, najrýchlejšia frekvencia 4,70 kr\/s\.$/);
});

test('too little history: the first measured 10 m says what it is, nothing invented', () => {
  const lone = flyWhatIf(fly([{ ...leg(1.02, 2.1, 4.67), steps: 5 }]), {});
  assert.equal(lone.state, 'first'); assert.equal(lone.target, null); assert.equal(lone.pb, null); assert.equal(lone.lapTarget, null);
  assert.deepEqual(whatIfText(lone).need, ['Prvá desiatka s nameranými krokmi.', 'Krok 2,10 m pri 4,67 kr/s. Od ďalšieho behu tu bude, čo sa dá pridať.']);
  // an uploaded run has one rate for all its 10s, so its fastest 10 m holds both: still no target from itself
  const first30 = flyWhatIf(RUN1336, {});
  assert.equal(first30.state, 'first'); assert.equal(first30.target, null);
  assert.equal(first30.lapTarget, 2.97, 'three 10s at the 0,99 he ran in this run');
});

test('a run whose steps were not read: the times, and the target from the steps he has shown elsewhere', () => {
  const blind = { kind: 'fly', legs: [1.04, 1.02], legStats: [{ time: 1.04, speed: 9.6, stepLength: null }, { time: 1.02, speed: 9.8, stepLength: null }], steps: [], tooFew: true };
  const w = flyWhatIf(blind, { tens: [...TENS.n22, ...TENS.r1336], pbTen: PB, pbLap: 1.99 });
  assert.equal(w.now, 1.02); assert.equal(w.step, null); assert.equal(w.target, 0.95); assert.equal(w.lapTarget, 1.97); assert.equal(w.lapPb, 1.99);
  const t = whatIfText(w, { at: day(22, 13, 22) });
  assert.equal(t.need[0], 'Čo treba: krok 2,23 m pri frekvencii 4,70 kr/s.');
  assert.equal(t.need[1], 'Krok 2,23 m si mal v behu o 13:40 pri osobáku, frekvenciu 4,70 kr/s 29. 11.');
  assert.equal(flyWhatIf(blind, {}).state, 'times');
  assert.equal(whatIfText(flyWhatIf(blind, {})), null, 'nothing measured to say: no card');
  assert.equal(flyWhatIf({ kind: 'accel', legStats: [leg(1.8, 1.5, 4)] }), null);
  assert.equal(flyWhatIf(fly([])), null);
});

test('Miška: her own history, and "si mala"', () => {
  const a = fly([{ ...leg(1.15, 2.118, 4.106), steps: 14 }, { ...leg(1.11, 2.194, 4.106), steps: 14 }, { ...leg(1.14, 2.137, 4.106), steps: 14 }]);
  const w = flyWhatIf(a, { tens: [ten(1.08, 2.226, 4.16, 5, day(22, 13, 19)), ten(1.15, 2.03, 4.283, 2, day(22, 13, 19)), ten(1.09, 2.194, 4.182, 9, day(29, 13, 1))], pbTen: { time: 1.08, at: day(22, 13, 19) }, pbLap: 3.39 });
  assert.equal(w.target, 1.07, '2,23 m × 4,18 kr/s; the 4,28 from two steps is not used');
  assert.equal(w.lapTarget, 3.29);
  assert.equal(whatIfText(w, { at: day(29, 13, 33), female: true }).need[1], 'Teraz 2,19 m pri 4,11 kr/s. Krok 2,23 m si mala 22. 11. pri osobáku, frekvenciu 4,18 kr/s v behu o 13:01.');
});

test('a standing start: the first 10 m at his best, the rest as run', () => {
  const bests = [{ time: 1.81, at: day(29, 13, 51) }, { time: 1.18, at: day(29, 13, 59) }, { time: 1.05, at: day(29, 13, 51) }];
  const acc = { kind: 'accel', legs: [1.87, 1.19, 1.06], steps: [1] };
  const w = accelWhatIf(acc, { bests, pbLap: 4.08, others: 6 });
  assert.deepEqual([w.state, w.leg, w.now, w.target, w.lapNow, w.lapTarget, w.lapPb], ['target', 0, 1.87, 1.81, 4.12, 4.06, 4.08]);
  const t = whatIfText(w, { at: day(22, 13, 51) });
  assert.deepEqual(t.need, ['Čo treba: prvých 10 m za 1,81 s.', 'Teraz 1,87 s. Čas 1,81 s si mal 29. 11.']);
  assert.deepEqual(t.lap, ['Na 30 m:', 'prvá desiatka za 1,81 s a ostatné desiatky ako v tomto behu.']);
  // the first 10 m already his best: the 10 m with the most to take
  const w2 = accelWhatIf({ kind: 'accel', legs: [1.81, 1.22, 1.05] }, { bests, pbLap: 4.08, others: 6 });
  assert.deepEqual([w2.leg, w2.zone, w2.target, w2.lapTarget], [1, [10, 20], 1.18, 4.04]);
  assert.equal(whatIfText(w2, { at: day(29, 13, 51) }).need[0], 'Čo treba: úsek 10–20 m za 1,18 s.');
  // every 10 m at his best, and a first run: said, no target
  const top = accelWhatIf({ kind: 'accel', legs: [1.81, 1.18, 1.05] }, { bests, others: 6 });
  assert.equal(top.state, 'top'); assert.equal(top.target, null); assert.equal(top.lapTarget, null);
  assert.equal(whatIfText(top).need[0], 'Každá desiatka na úrovni tvojej najlepšej.');
  assert.equal(accelWhatIf({ kind: 'accel', legs: [1.9, 1.3] }, { bests: [{ time: 1.9 }, { time: 1.3 }], others: 0 }).state, 'first');
  // the first 10 m not timed: the 10s are counted from where the timing began
  const late = accelWhatIf({ kind: 'accel', from: 10, legs: [1.21, 1.07] }, { bests: [{ time: 1.81 }, { time: 1.18, at: day(29, 13, 59) }, { time: 1.05 }], others: 3 });
  assert.deepEqual([late.zone, late.target, late.lapTarget], [[10, 20], 1.18, 2.25]);
  assert.equal(accelWhatIf(fly([leg(1, 2, 5)]), {}), null);
});

test('when he showed it, against the run on screen', () => {
  assert.equal(whenShown({ self: true, leg: 0 }, T1336), 'v 1. desiatke tohto behu');
  assert.equal(whenShown({ at: T1344 }, T1336), 'v behu o 13:44');
  assert.equal(whenShown({ at: T2240, atPb: true }, T1336), '22. 11. pri osobáku');
  assert.equal(whenShown({ at: day(29, 9, 5) }, T2240), '29. 11.');
});

test('left and right in one sentence, in the bars\' units', () => {
  const a = fly([leg(1.0, 2.1, 4.7)]);
  a.sides = { l: { n: 7, contact: 0.107, flight: 0.1, length: 2.03 }, r: { n: 7, contact: 0.101, flight: 0.117, length: 2.17 } };
  assert.equal(sidesNote(a, { others: [{ lengthLR: 0.12 }, { lengthLR: 0.1 }] }), 'Krok z pravej je o 14 cm dlhší, rovnaký smer ako v tvojich predošlých behoch.');
  delete a.sides.l.length; delete a.sides.r.length;
  assert.equal(sidesNote(a, { others: [{ flightLR: 0.019 }] }), 'Po pravej letíš o 17 ms dlhšie, rovnako ako v predošlom behu.');
  assert.equal(sidesNote(a), 'Po pravej letíš o 17 ms dlhšie. Zatiaľ len v tomto behu.');
  a.sides.r.flight = 0.104;
  assert.equal(sidesNote(a), 'Ľavá a pravá rovnako: na zemi aj vo vzduchu do 10 ms.');
  assert.equal(sidesNote({ sides: { l: { n: 1 }, r: { n: 4 } } }), null);
  assert.equal(runSummary({ kind: 'fly', sides: { l: { n: 3, flight: 0.1, length: 2.0 }, r: { n: 3, flight: 0.12, length: 2.1 } } }, { at: 5 }).lengthLR.toFixed(2), '0.10');
});

test('the strong point against the same kind of run on the same day', () => {
  const a = fly([leg(1.0, 2.13, 4.7), leg(1.06, 2.01, 4.7)], { contact: 0.104, sides: { l: { n: 7, contact: 0.107, flight: 0.1 }, r: { n: 7, contact: 0.101, flight: 0.117 } } });
  const others = [{ kind: 'fly', at: T1316, contact: 0.108 }, { kind: 'fly', at: T1324, contact: 0.109 }, { kind: 'fly', at: T2240, contact: 0.1 }, { kind: 'accel', at: day(29, 14, 0), contact: 0.09 }];
  assert.equal(sprintAdvice(a, { others, at: T1336 }).strength, 'Na zemi 0,104 s, ostatné letmé v ten deň 0,108–0,109 s.');
  assert.doesNotMatch(sprintAdvice(a, { others: others.slice(0, 1), at: T1336 }).strength ?? '', /v ten deň/, 'one other run is no comparison');
});

test('cues stay positive: no heavy-bag image (2026-12-03), never "float", the top-speed hit is the hard spring', () => {
  for (const c of Object.values(SPRINT_CUES)) {
    assert.doesNotMatch(c.cue + c.why, /vrece|taška|float/i, c.cue);
    assert.ok(c.cue.split(' ').length <= 5, `short: ${c.cue}`);
  }
  assert.equal(SPRINT_CUES.bag.cue, 'tvrdá pružina');
  const a = fly([leg(1.01, 2.25, 4.39), leg(1.04, 2.08, 4.62)]);
  assert.doesNotMatch(JSON.stringify(sprintAdvice(a).fix), /vrece|nie z naťahovania|nie na nej stáť/);
});

// ----- the card's pool: only runs up to the one on screen (2026-12-03) -----
import { upTo } from '../js/analysis/sprint-advice.js';
test('an old run\'s card never cites a later date; the newest run\'s card is unchanged', () => {
  const all = [...TENS.n22, ...TENS.r1316, ...TENS.r1324, ...TENS.r1344];
  // the 13:36 run: the 13:44 run (later) drops out, and the card is the same as with it (it gave nothing)
  const now = flyWhatIf(RUN1336, { tens: upTo(all, T1336), pbTen: PB, pbLap: 3.05 }), was = flyWhatIf(RUN1336, { tens: all, pbTen: PB, pbLap: 3.05 });
  assert.equal(upTo(all, T1336).length, all.length - TENS.r1344.length);
  assert.deepEqual([now.target, now.lapTarget, now.bestStep.value, now.bestFreq.value], [0.95, 2.93, 2.23, 4.7]);
  assert.deepEqual(now, was);
  // the 13:44 run (newest) sees everything, as before
  assert.equal(upTo([...all, ...TENS.r1336], T1344).length, all.length + TENS.r1336.length);
  // a run of 22 Nov 14:25 may not use the 4,70 kr/s of 29 Nov
  const old = fly([leg(1.11, 2.176, 4.141), leg(1.12, 2.146, 4.16)]);
  const w = flyWhatIf(old, { tens: upTo([...all, ...TENS.r1336], day(22, 14, 25)), pbTen: PB });
  assert.ok(w.bestFreq.at <= day(22, 14, 25) && w.bestStep.at <= day(22, 14, 25), 'nothing from later');
  assert.equal(w.bestFreq.value, 4.65);
  assert.doesNotMatch(whatIfText(w, { at: day(22, 14, 25) }).need.join(' '), /29\. 11\./);
  // no time for the run on screen (the jump's top-speed ten): everything; an item with no time stays in
  assert.equal(upTo(all, null).length, all.length);
  assert.equal(upTo([{ at: null }, { at: T1344 }], T1336).length, 1);
});

// ----- an analysis read before the toe-to-toe step lengths -----
test('older step reading: no mid and no sideFit on the stored steps', async () => {
  const { olderSteps } = await import('../js/sprint-view.js');
  const st = [{ foot: 'r', td: 1, to: 1.1, step: 0.22, contact: 0.1, flight: 0.12, frames: [120, 132] }];
  assert.equal(olderSteps({ steps: st }), true);
  assert.equal(olderSteps({ steps: [{ ...st[0], mid: 1.05, midC: 0.01 }] }), false);
  assert.equal(olderSteps({ steps: st, sideFit: { v: 2, n: 4, sxx: 1e-3, sxy: 4e-4 } }), false);
  assert.equal(olderSteps({ steps: [] }), false);
});

// ----- the history under an old run: only runs up to it (2026-12-04) -----
test('an old run\'s "predošlé behy" and its best run never include a later run; no time cuts nothing', async () => {
  const { historyOf } = await import('../js/sprint-view.js');
  const L = t => [leg(t, 2.2, 4.5), leg(t, 2.2, 4.5)];
  const item = (id, at, t, aheadCm) => ({ r: { id, at }, a: { ...fly(L(t)), looks: { all: { aheadCm } } }, run: { legs: [t, t] } });
  const T = day(22, 14, 0);
  const mine = [item('later', T + 3600e3, 0.95, 50), item('earlier', T - 3600e3, 1.02, 30), item('notime', null, 1.05, 31)];
  const rec = { id: 'now', at: T }, a = fly(L(1.0)), run = { legs: [1.0, 1.0] };
  const h = historyOf(rec, a, run, mine);
  assert.equal(h.others.length, 2, 'the later run is out, the one without a time stays');
  assert.ok(!h.others.some(o => o.at === T + 3600e3));
  assert.equal(h.best.at, T - 3600e3, 'the best run is the best one up to this run, not the faster later one');
  assert.ok(h.tens.every(x => !Number.isFinite(x.at) || x.at <= T));
  // the later run's foot reading would have fired "v tvojich predošlých behoch" with its 50 cm
  assert.ok(!JSON.stringify(sprintAdvice({ ...a, looks: { all: { aheadCm: 45 } } }, { others: h.others })).includes('50 cm'));
  const all = historyOf({ id: 'now', at: null }, a, run, mine);
  assert.equal(all.others.length, 3);
  assert.equal(all.best.at, T + 3600e3);
});

test('a record saved by this app is never "older" though every hip reading failed', async () => {
  const { olderSteps } = await import('../js/sprint-view.js');
  const st = [{ foot: 'r', td: 1, to: 1.1, step: 0.22, contact: 0.1, flight: 0.12, frames: [120, 132] }];
  assert.equal(olderSteps({ steps: st, algo: 7 }), true, 'an older record: no stamp, no mid');
  assert.equal(olderSteps({ steps: st, algo: 7, hips: 1 }), false, 'the current reading found no hips');
});
