import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameClock } from '../js/analysis/rsi.js';

test('an even rate gives frames / fps exactly', () => {
  const ts = Array.from({ length: 500 }, (_, i) => i / 240), span = frameClock(ts, 240);
  assert.ok(Math.abs(span(191, 230) - (40 / 240) * 1000) < 1e-9);
  assert.equal(span(231, 230), 0);                                   // no frame between: no flight
  assert.ok(Math.abs(span(495, 499) - (5 / 240) * 1000) < 1e-9);     // the last frame lasts one frame
});

test('dropped frames: the time is the timestamps, not the average rate', () => {
  // every third gap is a missing frame (8.33 ms), like slow motion from Photos
  const ts = [0]; for (let i = 1; i < 300; i++) ts.push(ts[i - 1] + (i % 3 === 0 ? 2 : 1) / 240);
  const fps = (ts.length - 1) / (ts.at(-1) - ts[0]), span = frameClock(ts, fps);
  assert.ok(Math.abs(span(30, 59) - (ts[60] - ts[30]) * 1000) < 1e-9);
});
