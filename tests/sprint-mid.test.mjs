// The hips-over-toe instant (withMid): finer than a frame and unmoved by a touchdown read late.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withMid, analyzeSprint, odometer, sideLamOf } from '../js/analysis/sprint.js';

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

const midStep = (s, lam = 0) => s.mid2 - lam * s.midC2 - (s.mid - lam * s.midC);

test('hips-over-toe instants give even steps where late touchdowns alternate', () => {
  const { steps, motion, ts, T } = scene();
  const out = withMid(steps, motion, ts);
  const byTd = out.slice(0, 8).map(s => s.step), byMid = out.slice(0, 8).map(s => midStep(s));
  assert.ok(Math.max(...byTd) - Math.min(...byTd) > 0.025, 'the touchdowns alternate');
  for (const m of byMid) assert.ok(Math.abs(m - T) < 0.002, `mid step ${m} vs ${T}`);
});

test('no hips in the motion: the steps are left as they were', () => {
  const { steps, motion, ts } = scene();
  for (const m of motion) delete m.hx;
  assert.deepEqual(withMid(steps, motion, ts), steps);
});

// Seen from the front-side: the hips 20 px apart in the picture, each foot 0.4 of half that to its side.
test('seen at an angle, the foot to the side of the hips shifts the instants; lam takes it out', () => {
  const { steps, motion, ts, T } = scene({ late: 0 });
  for (const s of steps) for (let f = s.frames[0]; f <= s.frames[1]; f++) { const m = motion[f]; if (m?.hx == null) continue; m.hs = 20; m[s.foot][3] += (s.foot === 'l' ? 1 : -1) * 0.4 * 10; }
  const out = withMid(steps, motion, ts);
  const raw = out.slice(0, 8).map(s => midStep(s, 0)), fixed = out.slice(0, 8).map(s => midStep(s, 0.4));
  assert.ok(Math.max(...raw) - Math.min(...raw) > 0.012, `uncorrected steps alternate: ${raw}`);
  for (const m of fixed) assert.ok(Math.abs(m - T) < 0.002, `corrected step ${m} vs ${T}`);
});

// The clip's own view term: the angle changes along the run (the hips 60 px apart seen from the front,
// overlapping side-on, -60 px from behind), each foot 0.6 of half that to its side.
function oblique({ lam = 0.6, gapAt = null } = {}) {
  const sc = scene({ late: 0 });
  sc.steps.forEach((s, k) => { for (let f = s.frames[0]; f <= s.frames[1]; f++) { const m = sc.motion[f]; if (m?.hx == null) continue; m.hs = 60 - 13.3 * k; m[s.foot][3] += (s.foot === 'l' ? 1 : -1) * lam * m.hs / 2; } });
  if (gapAt != null) { sc.steps.splice(gapAt, 2); sc.steps.forEach((s, i) => { const n = sc.steps[i + 1]; s.step = n ? +(n.td - s.td).toFixed(3) : null; }); }
  return sc;
}
test('each clip reads its own view term, whatever the runner usually has', () => {
  const { steps, motion, ts, T } = oblique({ lam: 0.6 });
  const out = withMid(steps, motion, ts), lam = sideLamOf(out.sideFit, 0.2);
  assert.equal(out.sideFit.v, 2);
  assert.ok(Math.abs(lam - 0.6) < 0.05, `lam ${lam} from the clip, not the runner's 0.2`);
  for (const s of out.slice(1, 8)) assert.ok(Math.abs(midStep(s, lam) - T) < 0.002, `step ${midStep(s, lam)} vs ${T}`);
  // a fit made before the clip decided (no v) keeps its old pull to the runner's value
  assert.ok(Math.abs(sideLamOf({ n: out.sideFit.n, sxx: out.sideFit.sxx, sxy: out.sideFit.sxy }, 0.2) - 0.2) < 0.1);
});
test('a step with missed contacts inside stays out of the view term', () => {
  const whole = oblique({ lam: 0.6 }), holed = oblique({ lam: 0.6, gapAt: 5 });
  const a = withMid(whole.steps, whole.motion, whole.ts), b = withMid(holed.steps, holed.motion, holed.ts);
  assert.ok(b.some(s => s.mid2 != null && s.mid2 - s.mid > 0.6), 'the long step is there');
  const la = sideLamOf(a.sideFit, 0.2), lb = b.sideFit ? sideLamOf(b.sideFit, 0.2) : 0.2;
  assert.ok(lb > 0 && lb < 0.9 && (b.sideFit == null || Math.abs(lb - la) < 0.25), `lam ${lb} with the gap, ${la} without`);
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

test('the odometer: every 10 m in its own time, no jump of speed at the gate', () => {
  const w = [{ a: 1, b: 1.97, v: 10 / 0.97 }, { a: 1.97, b: 2.99, v: 10 / 1.02 }], X = odometer(w);
  assert.ok(Math.abs(X(1)) < 1e-9 && Math.abs(X(1.97) - 10) < 1e-9 && Math.abs(X(2.99) - 20) < 1e-9);
  const v = t => (X(t + 0.001) - X(t - 0.001)) / 0.002;
  assert.ok(Math.abs(v(1.969) - v(1.971)) < 0.02, 'speed is continuous at the gate');
  assert.ok(v(1.2) > v(1.97) && v(1.97) > v(2.8), 'slowing evenly');
  const one = odometer([{ a: 0, b: 1, v: 10 }]);
  assert.ok(Math.abs(one(0.5) - 5) < 1e-9 && Math.abs(one(1.5) - 15) < 1e-9);
});
