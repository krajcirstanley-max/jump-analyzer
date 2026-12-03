// The RSI screen's blue card (js/analysis/rsi-advice.js): contact under 200 ms first, height after,
// only from numbers the athlete has shown. The series are the phone's own of 2 Dec 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rsiWhatIf, rsiCard, rsiStrength, estRsi, sameDrill, drillKind, whenSay, GOAL_MS } from '../js/analysis/rsi-advice.js';

const J = rows => rows.map(([contactMs, heightCm, rsi]) => ({ contactMs, heightCm, rsi }));
const day = (h, m, d = 2) => new Date(2026, 11, d, h, m).toISOString();   // local time, as the phone shows it
const hurdles = (id, at, rows, extra = {}) => ({ id, at, exercise: 'hurdle_hops', leg: 'both', jumps: J(rows), standing: [], ...extra });
// Stanley, hurdle hops, 2 Dec 2026
const S1455 = hurdles('a', day(14, 55), [[229, 38.3, 1.67], [208, 40.5, 1.95], [200, 38.8, 1.94], [179, 42.4, 2.37], [196, 41.8, 2.13], [192, 36, 1.88], [200, 38.9, 1.94], [200, 39.4, 1.97], [204, 37.7, 1.85]]);
const S1627 = hurdles('b', day(16, 27), [[300, 45, 1.5], [246, 53.1, 2.16], [260, 50, 1.92], [255, 49, 1.92]]);
const S1640 = hurdles('e', day(16, 40), [[421, 49.3, 1.17], [267, 45.4, 1.7], [225, 48.5, 2.16], [246, 57.3, 2.33]]);
const STAN = [S1455, S1627, S1640];
// Miška, hurdle hops, the same day
const M1625 = hurdles('m1', day(16, 25), [[263, 36.5, 1.39], [213, 36.6, 1.72], [175, 37.2, 2.12]]);
const M1628 = hurdles('m2', day(16, 28), [[200, 38.9, 1.94], [183, 37.1, 2.02]]);
const M1639 = hurdles('m3', day(16, 39), [[271, 35.5, 1.31], [225, 37.7, 1.67], [196, 39.4, 2.01]]);
const M1642 = hurdles('m4', day(16, 42), [[250, 40.6, 1.62], [250, 38.8, 1.55], [213, 35.4, 1.66], [237, 43, 1.81]]);
const MISKA = [M1625, M1628, M1639, M1642];
const now = new Date(2026, 11, 2, 18, 0);

test('the goal is a contact under 200 ms', () => { assert.equal(GOAL_MS, 200); });

test('48,5 cm over 200 ms is RSI 2,43, not 2,42', () => {
  assert.equal(estRsi(48.5, 200), 2.43);
  assert.equal(estRsi(53.1, 200), 2.66);
});

test('16:40, no rebound under 200 ms: the shortest contact keeps its height and gets 200 ms', () => {
  const w = rsiWhatIf(S1640, STAN);
  assert.equal(w.state, 'contact');
  assert.deepEqual(w.best, { k: 3, contactMs: 246, heightCm: 57.3, rsi: 2.33 });
  assert.deepEqual(w.shortest, { k: 2, contactMs: 225, heightCm: 48.5, rsi: 2.16 });
  assert.equal(w.est, 2.43);
  assert.deepEqual(w.pb, { kind: 'below', other: 2.37, at: S1455.at });
  assert.equal(w.fastBefore.at, S1455.at);
  const c = rsiCard(w, { at: S1640.at, now });
  assert.equal(c.label, 'Čo sa dá z tejto série');
  assert.deepEqual(c.left, { label: 'Kontakt', pre: 'pod', big: '200', unit: 'ms', line: 'teraz 246 pri najlepšom', strong: 'najkratší 225' });
  assert.deepEqual(c.right, { label: 'RSI', big: '2,43', line: 'teraz 2,33', strong: 'osobák 2,37' });
  assert.equal(c.lead, 'Čo treba: najprv kontakt pod 200 ms, až potom výška.');
  assert.equal(c.text, 'Pri výške 48,5 cm z 3. odrazu dáva kontakt 200 ms RSI 2,43. Pod 200 ms si bol dnes o 14:55.');
});

test('read on a later day the other series is "that day", and a series of another day is its date', () => {
  const later = new Date(2026, 11, 5, 9, 0);
  assert.match(rsiCard(rsiWhatIf(S1640, STAN), { at: S1640.at, now: later }).text, /Pod 200 ms si bol v ten deň o 14:55\.$/);
  assert.equal(whenSay(day(9, 5, 1), { recAt: S1640.at, now: later }), '1. 12.');
  assert.equal(whenSay(day(9, 5, 5), { recAt: S1640.at, now: later }), 'dnes o 9:05');
});

test('no history: the same rule, no personal best and no "you were under 200 ms" claimed', () => {
  const w = rsiWhatIf(S1640, [S1640]);
  assert.equal(w.est, 2.43);
  assert.equal(w.pb.kind, 'first');
  assert.equal(w.fastBefore, null);
  const c = rsiCard(w, { at: S1640.at, now });
  assert.equal(c.right.strong, 'prvé meranie cviku');
  assert.equal(c.text, 'Pri výške 48,5 cm z 3. odrazu dáva kontakt 200 ms RSI 2,43.');
});

test('an estimate that is not above the best RSI of the series is not shown', () => {
  const w = rsiWhatIf(M1642, MISKA);   // shortest 213 ms at 35,4 cm: 1,77 under her 1,81
  assert.equal(w.state, 'contact');
  assert.equal(w.est, null);
  const c = rsiCard(w, { at: M1642.at, now, female: true });
  assert.equal(c.right.big, '1,81');
  assert.equal(c.right.line, 'najlepší odraz');
  assert.equal(c.text, 'Najkratší kontakt série je 213 ms. Pod 200 ms si bola dnes o 16:39.');
});

test('a rebound under 200 ms: height is the lever, the greatest she has shown under 200 ms', () => {
  const w = rsiWhatIf(M1625, MISKA);
  assert.equal(w.state, 'height');
  assert.deepEqual(w.anchor, { k: 2, contactMs: 175, heightCm: 37.2, rsi: 2.12 });
  assert.deepEqual(w.target, { heightCm: 39.4, contactMs: 196, k: null, at: M1639.at });
  assert.equal(w.est, 2.25);   // 0,394 m / 0,175 s
  const c = rsiCard(w, { at: M1625.at, now, female: true });
  assert.deepEqual(c.left, { label: 'Výška pod 200 ms', big: '39,4', unit: 'cm', line: 'teraz 37,2 pri 175 ms', strong: 'pod 200 ms: 1 z 3' });
  assert.deepEqual(c.right, { label: 'RSI', big: '2,25', line: 'teraz 2,12', strong: 'tvoj osobák' });   // 2,12 is her best of the day
  assert.equal(c.lead, 'Čo treba: kontakt pod 200 ms máš, teraz výška.');
  assert.equal(c.text, 'Pri kontakte 175 ms z 3. odrazu dáva výška 39,4 cm RSI 2,25. Tak vysoko si pod 200 ms skočila dnes o 16:39.');
  assert.ok(!/najprv kontakt/.test(c.lead + c.text));
});

test('the height can come from another rebound of the same series', () => {
  const rec = hurdles('x', day(10, 0), [[150, 30, 2], [195, 36, 1.85], [240, 40, 1.67]]);
  const w = rsiWhatIf(rec, [rec]);
  assert.equal(w.state, 'height');
  assert.equal(w.target.k, 1);
  assert.equal(w.est, 2.4);
  assert.match(rsiCard(w, { at: rec.at, now }).text, /Tak vysoko si pod 200 ms skočil v 2\. odraze\.$/);
});

test('14:55: under 200 ms and his highest there, so the card says what he has', () => {
  const w = rsiWhatIf(S1455, STAN);
  assert.equal(w.state, 'top');
  assert.equal(w.fastN, 3);
  assert.equal(w.target, null);
  assert.equal(w.pb.kind, 'new');
  const c = rsiCard(w, { at: S1455.at, now });
  assert.equal(c.label, 'Táto séria');
  assert.deepEqual(c.left, { label: 'Kontakt', big: '179', unit: 'ms', line: 'pod 200 ms', strong: '3 z 9 odrazov' });
  assert.deepEqual(c.right, { label: 'RSI', big: '2,37', line: 'najlepší odraz', strong: 'tvoj osobák' });
  assert.equal(c.text, '42,4 cm zo 4. odrazu je najviac, čo si pod 200 ms v tomto cviku skočil.');
});

test('one rebound (a drop jump): the same rule without "of the series"', () => {
  const dj = (id, at, c, h, rsi) => ({ id, at, exercise: 'drop_jump', leg: 'lr', jumps: J([[c, h, rsi]]), standing: [] });
  const a = dj('d1', day(14, 22, 1), 233, 53.8, 2.31), b = dj('d2', day(14, 27, 1), 183, 47.8, 2.61), c0 = dj('d3', day(14, 31, 1), 183, 40.4, 2.21);
  const w = rsiWhatIf(a, [a, b, c0]);
  assert.equal(w.state, 'contact');
  assert.equal(w.est, 2.69);
  const c = rsiCard(w, { at: a.at, now });
  assert.equal(c.label, 'Čo sa dá z tohto odrazu');
  assert.deepEqual(c.left, { label: 'Kontakt', pre: 'pod', big: '200', unit: 'ms', line: 'teraz 233', strong: '' });
  assert.equal(c.text, 'Pri výške 53,8 cm dáva kontakt 200 ms RSI 2,69. Pod 200 ms si bol v ten deň o 14:31.');
  // a date brings its own full stop
  assert.match(rsiCard(rsiWhatIf({ ...a, at: day(9, 0, 3) }, [a, b, c0]), { at: day(9, 0, 3), now }).text, /Pod 200 ms si bol 1\. 12\.$/);
  assert.match(rsiCard(w, { at: a.at, now: new Date(2026, 11, 1, 20, 0) }).text, /Pod 200 ms si bol dnes o 14:31\.$/);
  // under 200 ms already: the height he has shown there, at this contact
  const w2 = rsiWhatIf(c0, [a, b, c0]);
  assert.equal(w2.state, 'height');
  assert.equal(w2.est, 2.61);
  assert.equal(rsiCard(w2, { at: c0.at, now }).left.strong, '');
  // and the best of them
  const w3 = rsiWhatIf(b, [a, b, c0]);
  assert.equal(w3.state, 'top');
  assert.equal(rsiCard(w3, { at: b.at, now }).text, '47,8 cm je najviac, čo si pod 200 ms v tomto cviku skočil.');
});

test('a jump from standing has no contact goal: the height against his highest', () => {
  const cmj = (id, at, hs) => ({ id, at, exercise: 'cmj', leg: 'both', jumps: [], standing: hs.map(heightCm => ({ heightCm, flightMs: 500 })) });
  const a = cmj('c1', day(10, 0, 1), [41.2]), b = cmj('c2', day(10, 5), [38.4, 39.9]);
  assert.equal(drillKind('cmj'), 'standing');
  assert.equal(drillKind('squat_jump'), 'standing');
  const w = rsiWhatIf(b, [a, b]);
  assert.deepEqual(w, { state: 'standing', n: 2, nowCm: 39.9, pb: { kind: 'below', other: 41.2, at: a.at } });
  const c = rsiCard(w, { at: b.at, now });
  assert.equal(c.left.big, '41,2');
  assert.equal(c.left.line, 'teraz 39,9');
  assert.ok(!/200/.test(JSON.stringify(c)), 'no contact goal on a jump from standing');
  assert.equal(rsiCard(rsiWhatIf(a, [a]), { at: a.at, now }), null, 'a first jump of the drill: no card');
  assert.equal(c.left.strong, 'osobák, 1. 12.');
  assert.equal(rsiCard(rsiWhatIf(a, [a, b]), { at: a.at, now }).left.strong, 'tvoj osobák');
});

test('no card for a drill the app could not name, or with nothing measured', () => {
  assert.equal(rsiWhatIf({ id: 'o', exercise: 'other', jumps: J([[230, 30, 1.3]]) }, []).state, 'none');
  assert.equal(rsiWhatIf({ id: 'u', exercise: 'unknown', jumps: [] }, []).state, 'none');
  assert.equal(rsiWhatIf({ id: 'd', exercise: 'drop_jump', jumps: [], standing: [{ heightCm: 30 }] }, []).state, 'none');
  assert.equal(rsiCard({ state: 'none' }), null);
});

test('history is the same drill on the same legs, measured clips only', () => {
  assert.ok(sameDrill({ exercise: 'drop_jump', leg: 'lr' }, { exercise: 'drop_jump', leg: 'both' }));
  assert.ok(!sameDrill({ exercise: 'drop_jump_single', leg: 'l' }, { exercise: 'drop_jump_single', leg: 'r' }));
  assert.ok(!sameDrill({ exercise: 'pogo', leg: 'both' }, { exercise: 'hurdle_hops', leg: 'both' }));
  const pogo = { id: 'p', at: day(13, 0), exercise: 'pogo', leg: 'both', jumps: J([[150, 30, 3.0]]) };
  const pending = hurdles('q', day(13, 5), [[150, 60, 4.0]], { pending: true });
  const w = rsiWhatIf(S1640, [...STAN, pogo, pending]);
  assert.equal(w.pb.other, 2.37);
  assert.equal(w.fastBefore.at, S1455.at);
});

test('the strong point is one measured fact', () => {
  assert.equal(rsiStrength(S1640, STAN), 'RSI rástlo každým odrazom, 1,17 → 1,70 → 2,16 → 2,33.');
  assert.equal(rsiStrength(S1455, STAN), 'najlepšie RSI, aké máš v tomto cviku zmerané, 2,37.');
  assert.equal(rsiStrength(M1628, MISKA), '1 z 2 kontaktov pod 200 ms.');
  const pogo = { id: 'p', exercise: 'pogo', leg: 'both', jumps: J([[150, 20, 1.33], [160, 22, 1.38], [155, 21, 1.35]]) };
  assert.equal(rsiStrength(pogo, [pogo]), 'všetky kontakty pod 200 ms, najkratší 150 ms.');
  assert.equal(rsiStrength(S1627, [S1627]), null);
  assert.equal(rsiStrength({ id: 'o', exercise: 'other', jumps: J([[230, 30, 1.3]]) }, []), null);
});

test('no word the screens must not use', () => {
  for (const [rec, all, female] of [[S1640, STAN, false], [S1455, STAN, false], [M1625, MISKA, true], [M1642, MISKA, true]]) {
    const s = JSON.stringify(rsiCard(rsiWhatIf(rec, all), { at: rec.at, now, female })) + (rsiStrength(rec, all) ?? '');
    assert.ok(!/float|pomal|slab|chyb|zle|natoč|natáč/i.test(s), s);
  }
});
