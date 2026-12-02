// 2 Dec 2026 (Stanley: "dnes extrémne nepresne"): the day's numbers, as the server gave them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenRsi, bestOfJumps } from '../js/analysis/rsi.js';

const J = (c, f) => { const h = 9.81 * (f / 1000) ** 2 / 8; return { contactMs: c, flightMs: f, heightCm: h * 100, rsi: h / (c / 1000), ri: f / c }; };
const row = pairs => pairs.map(([c, f]) => J(c, f));

test('impossible rebounds leave the numbers; real ones stay', () => {
  // Stanley's hurdle hops: a 83 ms contact before 2.2 s of flight (RSI 72), a 934 ms flight (landing 1545 read at 1620)
  // (the 546 ms one is real: a deep first landing, frames 620-766)
  const hurdles = screenRsi(row([[83, 2214], [546, 625], [254, 617], [258, 642], [225, 934]]), 'hurdle_hops');
  assert.deepEqual(hurdles.jumps.map(j => j.contactMs), [546, 254, 258]);
  assert.equal(hurdles.unread, 2);
  assert.ok(bestOfJumps(hurdles.jumps).best.rsi < 3);
  // Miška's pogo over the cones: 75 and 79 ms contacts that are the next flight's start found early
  const pogo = screenRsi(row([[225, 484], [146, 484], [75, 575], [154, 513], [79, 575], [150, 513], [146, 505]]), 'pogo_cones');
  assert.equal(pogo.unread, 2);
  assert.ok(pogo.jumps.every(j => j.contactMs >= 100));
  // a contact missed inside a flight (1180 ms), then a late toe-off (358 / 296)
  const missed = screenRsi(row([[163, 521], [183, 484], [154, 1180], [358, 296], [175, 533]]), 'pogo_cones');
  assert.deepEqual(missed.jumps.map(j => j.flightMs), [521, 484, 533]);
  // a clean row is left alone, and so is a drop jump's long first contact
  assert.equal(screenRsi(row([[188, 592], [188, 600], [171, 563], [171, 592], [192, 575], [175, 609]]), 'pogo_cones').unread, 0);
  assert.equal(screenRsi(row([[413, 542], [154, 567], [129, 571]]), 'drop_jump').unread, 0);
  // hand-read hurdle hops have real 470-550 ms contacts among 250 ms ones
  assert.equal(screenRsi(row([[260, 600], [467, 567], [250, 610], [240, 590]]), 'hurdle_hops').unread, 0);
});
