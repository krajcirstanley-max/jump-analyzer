// The truth set: whole training sessions with what was really measured there (tape, Freelap, the
// step count Stanley ran), read with today's code. Every release has to keep what passes here
// (agreed 4 Dec 2026, after a session where the app showed distances, step counts and cones that
// were wrong). A number the app shows must match the truth or not be shown at all.
// The sessions are local (tests/real/truth/*.json, clips under tests/real): skipped without them.
// KNOWN lists the checks still failing: they report as todo, so a fix shows up and a new failure
// anywhere else fails the run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { analyzeJump } from '../js/analysis/jump.js';
import { rozbehNumbers } from '../js/rozbeh-view.js';
import { fromWire } from '../js/cloud.js';

const root = new URL('./real/', import.meta.url), dir = new URL('./truth/', root);
const ATH = { stanley: { sex: 'male', height: 186, sideLam: 0.45 }, miska: { sex: 'female', height: 171, sideLam: 0.2 } };
const TAPE_TOL = 0.25;   // m: a shown distance further than this from the tape is wrong

// "<pose file> <check>" still failing on the date the set was made
export const KNOWN = new Set([
]);

const legsOf = l => (l?.length === 2 ? [{ from: 21, to: 11, s: l[0] }, { from: 11, to: 1, s: l[1] }] : null);
const load = p => fromWire(JSON.parse(readFileSync(new URL(p, root), 'utf8')));
const name = p => p.split('/').pop().replace(/\.pose$/, '');
// the step count is right, or the app says it can't see the start and its range holds the truth
const stepsOk = (sc, truth) => sc && (sc.seen ? sc.count === truth : Array.isArray(sc.range) && sc.range[0] <= truth && truth <= sc.range[1]);

export function checkJump(c) {
  const a = ATH[c.who], r = load(c.pose);
  const j = analyzeJump(r, a.sex, r.ts, { height: a.height, takeoffFoot: 'r', sideLam: a.sideLam, split: c.legs?.at(-1) ?? null, legs: legsOf(c.legs) });
  // noneOk: a clip the pose can't read (a run-through whose pop-up it doesn't see): no numbers is right,
  // numbers must still hold (hand.to)
  const out = { found: !j.error || c.noneOk ? null : `no jump: ${j.error}` };
  if (j.error) return out;
  out.steps = stepsOk(j.stepCount, c.steps) ? null : `steps ${j.stepCount?.count} seen ${j.stepCount?.seen} range ${JSON.stringify(j.stepCount?.range)} (truth ${c.steps})`;
  const est = (j.metrics ?? []).find(m => m.key === 'estDistance'), v = est && est.status !== 'hidden' && Number.isFinite(est.value) ? est.value : null;
  if (c.tape != null) out.distance = v == null || Math.abs(v - c.tape) <= TAPE_TOL ? null : `shows ${v.toFixed(2)} m, tape ${c.tape}`;
  if (c.hand?.td != null) out.td = Math.abs(j.takeoff.td - c.hand.td) <= 1 ? null : `board touchdown ${j.takeoff.td}, hand ${c.hand.td}`;
  if (c.hand?.to != null) { const [lo, hi] = [].concat(c.hand.to, c.hand.to).slice(0, 2); out.to = j.takeoff.to >= lo - 1 && j.takeoff.to <= (hi ?? lo) + 1 ? null : `toe-off ${j.takeoff.to}, hand ${c.hand.to}`; }
  // the landing seen by eye: the shown one within 4 frames (0.03 s of flight), or none shown
  if (c.hand?.land != null) { const L = j.timeline?.landingFrame ?? null; out.land = L == null || Math.abs(L - c.hand.land) <= 4 ? null : `landing ${L}, hand ${c.hand.land}`; }
  return out;
}
export function checkRunup(c) {
  const a = ATH[c.who], r = load(c.pose);
  const n = rozbehNumbers(r, a.sex, a.height, { legs: legsOf(c.legs), sideLam: a.sideLam });
  const out = { found: n.error ? `no board: ${n.error}` : null };
  if (n.error) return out;
  // the run-up screen always names the whole run (RUNUP_STEPS or Freelap's) and numbers the steps from
  // the board back: the steps it finds in the video must not be more than were run
  out.steps = n.stepCount != null && n.stepCount <= c.steps ? null : `steps in the video ${n.stepCount} (truth ${c.steps})`;
  return out;
}

const sets = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(new URL(f, dir), 'utf8'))) : [];
if (!sets.length) test('truth set', { skip: 'no local sessions (tests/real/truth)' }, () => {});
for (const s of sets) {
  for (const [kind, list, check] of [['jump', s.jumps ?? [], checkJump], ['runup', s.runups ?? [], checkRunup]]) {
    for (const c of list) {
      if (!existsSync(new URL(c.pose, root))) continue;
      let res = null;
      const get = () => (res ??= check(c));
      for (const k of kind === 'jump' ? ['found', 'steps', 'distance', 'td', 'to', 'land'] : ['found', 'steps']) {
        if ((k === 'distance' && c.tape == null) || (k === 'steps' && c.steps == null)) continue;
        if ((k === 'td' && c.hand?.td == null) || (k === 'to' && c.hand?.to == null) || (k === 'land' && c.hand?.land == null)) continue;
        const id = `${name(c.pose)} ${k}`;
        test(`${s.date} ${kind} ${c.who} ${id}`, KNOWN.has(id) ? { todo: 'known failure' } : {}, () => {
          const r = get();
          if (!(k in r)) return;   // not reached: the clip failed earlier
          assert.equal(r[k], null, r[k] ?? '');
        });
      }
    }
  }
}
