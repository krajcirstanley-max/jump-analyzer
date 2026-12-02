// Pogo over cones and hurdle hops of 2 Dec 2026 (Stanley: "dnes extrémne nepresne"), both athletes,
// 240 fps, the phone following: every touchdown and toe-off read blind from the frames (tests/real/
// rsi-2dec/hand, 17 clips, 95 rebounds), the dumps re-run with the camera at 60 Hz (out60).
// 2026-12-02 after the fixes: 79 of 95 rebounds found (the 16 missed: stops of 0.6-7 s, which are
// not rebounds, and the contact after the walk-in lead-in hop), 9 extra shown (mostly the contact after a positioning hop, which the readers left
// out), contacts 1 frame short on average (3 before the trim floor).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { rsiAnalysis, pixelEdges, phoneFollows, screenRsi } from '../js/analysis/rsi.js';
import { fromWire } from '../js/cloud.js';

const DIR = new URL('./real/rsi-2dec/', import.meta.url);
const have = existsSync(new URL('out60/rsi1796219626422.json', DIR)) && existsSync(new URL('hand/', DIR));
const parse = v => (v == null || v === '?' ? null : (p => ({ lo: Math.min(...p), hi: Math.max(...p) }))(String(v).split('/').map(Number)));

function replay(file, who) {
  const d = JSON.parse(readFileSync(file)), fem = who === 'woman', sex = fem ? 'female' : 'male', height = fem ? 171 : 186;
  const camera = d.camera, cam = camera && camera.moved >= 1.5 ? camera : null;
  const edges = r => (!r.error && !phoneFollows(camera, r.events, d.meta.W, d.meta.H) && d.motion ? pixelEdges(r, d.motion, d.meta.fps) : r);
  let r = edges(rsiAnalysis(fromWire(d.wire), d.ts, { sex, height, cam }));
  if (!r.error && (r.events ?? []).some(e => e.onBox)) { const again = rsiAnalysis(fromWire(d.wire), d.ts, { sex, height, cam, noBox: true }); if (!again.error) r = edges(again); }
  return { r, fps: d.meta.fps };
}

test('2 Dec pogo and hurdle hops: rebounds found, few extra, contacts not short', { skip: !have }, () => {
  const off = (a, w) => (a < w.lo ? a - w.lo : a > w.hi ? a - w.hi : 0);
  let hand = 0, found = 0, shownExtra = 0; const dc = [];
  for (const f of readdirSync(new URL('hand/', DIR)).filter(x => x.endsWith('.json'))) {
    const h = JSON.parse(readFileSync(new URL(`hand/${f}`, DIR))), file = new URL(`out60/${f}`, DIR);
    if (!existsSync(file)) continue;
    const { r } = replay(file, h.who), used = new Set(), C = h.contacts;
    for (let k = 0; k < C.length - 1; k++) {
      const td = parse(C[k].TD), to = parse(C[k].TO); if (!td || !to || !parse(C[k + 1].TD)) continue;
      hand++;
      const m = (r.jumps ?? []).find(a => !used.has(a) && Math.abs(off(a.td, td)) <= 12 && Math.abs(off(a.to, to)) <= 12);
      if (!m) continue;
      used.add(m); found++; dc.push(off(m.to, to) - off(m.td, td));
    }
    const shown = new Set(screenRsi(r.jumps ?? [], 'hops').jumps);
    shownExtra += (r.jumps ?? []).filter(a => !used.has(a) && shown.has(a)).length;
  }
  const bias = dc.reduce((s, x) => s + x, 0) / dc.length;
  assert.ok(hand >= 90, `${hand} hand rebounds`);
  assert.ok(found >= 76, `found ${found} of ${hand}`);
  assert.ok(shownExtra <= 10, `${shownExtra} extra rebounds shown`);
  assert.ok(Math.abs(bias) <= 1.5, `contact bias ${bias.toFixed(2)} frames`);
});
