// The hips-over-toe instant (withMid): finer than a frame and unmoved by a touchdown read late.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withMid, analyzeSprint } from '../js/analysis/sprint.js';

// A runner at 10 m/s seen side-on, 100 px per metre, 120 fps, steps of 0.22 s; the hips pass over each
// planted toe at tMid. Touchdowns of the right foot are read two frames late.
function scene({ late = 2 } = {}) {
  const fps = 120, ts = Array.from({ length: 400 }, (_, i) => i / fps), v = 10, ppm = 100, T = 0.2217, motion = ts.map((_, f) => ({ f, h: 180, g: [0, 0] })), steps = [];
  for (let k = 0; k < 10; k++) {
    const foot = k % 2 ? 'r' : 'l', tMid = 0.3 + k * T, td = tMid - 0.045, to = tMid + 0.06;
    const a = Math.ceil(td * fps) + (foot === 'r' ? late : 0), b = Math.floor(to * fps);
    for (let f = Math.ceil(td * fps); f <= b; f++) { motion[f].hx = 500 + v * ppm * (ts[f] - tMid); motion[f][foot] = [0, 0, 0.9, 500, 900]; }
    steps.push({ foot, td: ts[a], to: ts[b], frames: [a, b], contact: ts[b] - ts[a] });
  }
  steps.forEach((s, i) => { const n = steps[i + 1]; s.step = n ? +(n.td - s.td).toFixed(3) : null; s.flight = n ? +(n.td - s.to).toFixed(3) : null; });
  return { steps, motion, ts, T, fps };
}

test('hips-over-toe instants give even steps where late touchdowns alternate', () => {
  const { steps, motion, ts, T } = scene();
  const out = withMid(steps, motion, ts);
  const byTd = out.slice(0, 8).map(s => s.step), byMid = out.slice(0, 8).map(s => s.stepMid);
  assert.ok(Math.max(...byTd) - Math.min(...byTd) > 0.025, 'the touchdowns alternate');
  for (const m of byMid) assert.ok(Math.abs(m - T) < 0.002, `mid step ${m} vs ${T}`);
});

test('no hips in the motion: the steps are left as they were', () => {
  const { steps, motion, ts } = scene();
  for (const m of motion) delete m.hx;
  assert.deepEqual(withMid(steps, motion, ts), steps);
});

test('a fly with Freelap: lengths from the instants, the left/right card gets the step from each foot', () => {
  const { steps, motion, ts } = scene();
  const video = { steps: withMid(steps, motion, ts), finishAt: 2.3, modeGuess: 'fly' };
  const a = analyzeSprint(video, { legs: [1.0, 1.0], lap: 2.0 }, { who: 'stanley', height: 186 });
  const mid = a.steps.filter(s => s.lengthBy === 'mid');
  assert.ok(mid.length >= 5, `${mid.length} steps by the instants`);
  for (const s of mid) assert.ok(Math.abs(s.length - 2.217) < 0.03, `length ${s.length}`);
  assert.ok(a.sides.l.length != null && a.sides.r.length != null);
  assert.ok(Math.abs(a.sides.l.length - a.sides.r.length) < 0.03);
});
