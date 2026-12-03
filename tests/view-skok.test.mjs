// The jump result screen's own text (js/analysis/view.js), on stored jumps: the centimetre ranges, the
// blue card's source ("O koľko ďalej"), the confirm row and the run-up steps' lengths. No DOM, no clips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { analyzeJump } from '../js/analysis/jump.js';
import { whatIf } from '../js/analysis/whatif.js';
import { cmRange, cmText, whatIfHtml, runupHtml } from '../js/analysis/view.js';
import { profileHtml } from '../js/analysis/charts.js';

const at = p => new URL(p, import.meta.url);
const have = existsSync(at('./real/r4677.json')), haveRun = existsSync(at('./real/lj19/IMG_1085.json'));
const load = (p, sex, height, o = {}) => { const d = JSON.parse(readFileSync(at(p))), pose = d.result ?? d; return analyzeJump(pose, sex, pose.ts, { height, ...o }); };
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('centimetres: one number within 2 cm, a range above, and every number signed when the band crosses zero', () => {
  assert.equal(cmRange([0.139, 0.184]), '+14–18');
  assert.equal(cmRange([0.136, 0.136]), '+14');
  assert.equal(cmRange([0.10, 0.12]), '+11');
  assert.equal(cmRange([-0.16, -0.12]), '−16 až −12');
  assert.equal(cmRange([-0.04, 0.12]), '−4 až +12');
  assert.equal(cmRange([-0.16, 0.12]), '−16 až +12', 'never "−16 až 12"');
  assert.equal(cmText([-0.03, -0.03]), '−3 cm');
  assert.equal(cmRange([0.139, 0.184], false), '14–18');
});

test('"O koľko ďalej": one soft card a change, the pick first, each with its own centimetres and one source line', { skip: !have }, () => {
  const j = load('./real/r4677.json', 'male', 186, { runup: 10, split: 1.10 });
  const w = whatIf(j, 'male', { height: 186, topTen: 0.95 });
  const html = whatIfHtml(w, { name: 'Stanley' }), t = text(html);
  assert.equal((html.match(/class="wi/g) ?? []).length, w.items.length);
  assert.equal((html.match(/Teraz zlepšuj toto/g) ?? []).length, 1);
  assert.ok(html.indexOf('class="wi pick') < html.indexOf(w.items[1].title), 'the pick stands first');
  assert.match(t, /Freelap 1–11 m: 1,10 → 1,0\d s/);
  assert.ok(!/naplno|strop|z plného rozbehu|spolu/i.test(t), 'no total, no full run-up number');
  assert.ok(!/až \d/.test(t), 'a range across zero prints both signs');
  assert.ok(!/float/i.test(t));
  for (const c of html.split('<div class="wi').slice(1)) assert.ok((c.match(/class="sr"/g) ?? []).length <= 1, 'one source line a card');
});

test('a run-through says "prebeh bez doskoku" once, and never beside "nedajú vyčísliť"', { skip: !haveRun }, () => {
  const j = load('./real/lj19/IMG_1085.json', 'male', 186);
  assert.equal(j.kind, 'runthrough');
  const t = text(whatIfHtml(whatIf(j, 'male', { height: 186 }), { name: 'Stanley', rt: true }));
  assert.equal((t.match(/Prebeh bez doskoku/g) ?? []).length, 1, t);
  assert.ok(!/nedajú vyčísliť/.test(t), t);
  assert.ok(!/\d cm/.test(t), 'no centimetres on a run-through');
});

test('the confirm row: what is open, the assumed step count said plainly, no length on a run-through', () => {
  const c = { count: 10, seen: false, why: 'blind', range: [10, 18] };
  const open = text(runupHtml(c, { value: 10, from: 'range', judged: null, assumed: true, videoSplit: 1.11, videoDist: 6.67, tapeFrom: 'toe' }));
  assert.match(open, /Potvrď 3 údaje/); assert.match(open, /10 krokov z videa/); assert.match(open, /Počítané z videa, potvrď\./);
  assert.match(open, /dĺžka ≈ 6,67 m/);
  const done = text(runupHtml(c, { value: 10, confirmed: true, judged: 10, assumed: false, split: 1.10, videoSplit: 1.11, measured: 6.85, videoDist: 6.67, tapeFrom: 'toe' }));
  assert.match(done, /Údaje potvrdené/); assert.ok(!/Počítané z videa/.test(done)); assert.match(done, /dĺžka 6,85 m ✓/); assert.match(done, /Zapísané z Freelapu\./);
  const rt = text(runupHtml({ count: 18, seen: true }, { value: 18, from: 'count', judged: 18, videoSplit: 1.02, runthrough: true }));
  assert.match(rt, /Potvrď 2 údaje/); assert.ok(!/dĺžka (≈ )?[\d–]/.test(rt.split('Čas 1–11 m')[0]), 'no length among the things to confirm');
  assert.ok(!/strop|naplno/i.test(open + done + rt));
});

test('run-up steps: lengths by the instants where there are any, each with a ± of at most 0,15 m', { skip: !have }, () => {
  const j = load('./real/r4677.json', 'male', 186, { runup: 10, split: 1.10 });
  const S = j.runupSteps?.steps ?? [];
  assert.ok(S.length >= 3, 'the clip shows run-up steps');
  assert.equal(j.runupSteps.est, false, 'a Freelap time stands behind the lengths');
  for (const id of ['pen', 'third']) { const s = S.find(x => x.id === id); assert.ok(s?.length > 1.5 && s.length < 2.6 && s.pm <= 0.15, `${id}: ${s?.length} ±${s?.pm}`); }
  assert.ok(S.every(s => ['l', 'r'].includes(s.foot)), 'every step has its foot');
});

// The 1-11 m time's source comes from whatif.js (time.typed / freelap.typed) alone since 2026-12-03.
test('the 1-11 m source: "Freelap" only for a Freelap time, "z videa" for the video\'s, no flag from the caller', { skip: !have }, () => {
  const fl = text(whatIfHtml(whatIf(load('./real/r4677.json', 'male', 186, { runup: 10, split: 1.10 }), 'male', { height: 186, topTen: 0.95 }), { name: 'Stanley' }));
  assert.match(fl, /Freelap 1–11 m: 1,10 →/); assert.ok(!/z videa/.test(fl));
  const vid = text(whatIfHtml(whatIf(load('./real/r4677.json', 'male', 186, { runup: 10 }), 'male', { height: 186, topTen: 0.95 }), { name: 'Stanley' }));
  assert.match(vid, /1–11 m z videa: 1,1\d →/); assert.ok(!/Freelap|ručne/.test(vid));
});

// One step, one length on the screen: the profile captions a step with the screen's length from the
// instants when it has one (≈ when its speed is the video's), else the runway's toe-to-toe.
test('profile step captions: the instants\' length when given, else toe-to-toe', { skip: !have }, () => {
  const j = load('./real/r4677.json', 'male', 186);
  const toes = j.profile.toes.filter(t => Number.isFinite(t.x)), num = v => v.toFixed(2).replace('.', ',');
  const caps = html => [...html.matchAll(/path class="viz-bracket"[^>]*><\/path>|<path class="viz-bracket"[^>]*\/><text class="viz-tick"[^>]*>([^<]*)<\/text>/g)].map(m => m[1]).filter(Boolean);
  const plain = caps(profileHtml(j.profile));
  assert.deepEqual(plain, toes.slice(0, -1).map((t, k) => `${num(t.x - toes[k + 1].x)} m`));
  const own = caps(profileHtml(j.profile, { lengths: { third: { v: 2.111, est: true, instants: true }, pen: { v: 1.987, est: false, instants: true } } }));
  assert.deepEqual(own, ['≈ 2,11 m', '1,99 m']);
  const old = caps(profileHtml(j.profile, { lengths: { third: { v: 2.111, est: true, instants: false }, pen: null } }));
  assert.deepEqual(old, plain, 'a length not from the instants leaves the runway\'s');
});
