import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionFor, trainings } from '../js/freelap-view.js';

const at = (h, m = 0, d = 13) => new Date(2026, 10, d, h, m).getTime();

test('freelap trainings: a run joins the open training the same day', () => {
  const open = sessionFor(null, at(14));
  assert.equal(sessionFor(open, at(15)), open);
  assert.notEqual(sessionFor({ ...open, ended: true }, at(15)).id, open.id);   // ended
  assert.notEqual(sessionFor(open, at(9, 0, 14)).id, open.id);                  // next day
});

test('freelap trainings: grouped newest first with the best run per athlete', () => {
  const reps = [
    { key: 'c', who: 'miska', chip: 'BD-4125', lap: 6.95, at: at(15, 5), session: 's2' },
    { key: 'b', who: 'stanley', chip: 'BA-8358', lap: 3.85, at: at(15, 2), session: 's2' },
    { key: 'a', who: 'stanley', chip: 'BA-8358', lap: 3.91, at: at(15, 0), session: 's2' },
    { key: 'z', who: 'stanley', chip: 'BA-8358', lap: 4.10, at: at(10, 0, 12) },   // before trainings: by day
  ];
  const t = trainings(reps);
  assert.deepEqual(t.map(x => x.runs.length), [3, 1]);
  assert.equal(t[0].best['stanley|letmý'].key, 'b');   // no splits: counted as letmý
  assert.equal(t[0].best['miska|letmý'].key, 'c');
  assert.equal(t[1].id, 'd2026-11-12');
});

test('splits typed by hand: one field per 10 m, read only when every field is a time', async () => {
  const { legsFormHtml, readLegs } = await import('../js/freelap-view.js');
  const html = legsFormHtml([1.16, 1.2], { extra: 1, orig: true });
  assert.equal((html.match(/data-leg="\d"/g) ?? []).length, 3);
  assert.ok(html.includes('data-leg-reset') && html.includes('20–30 m'));
  const box = vals => ({ querySelectorAll: () => vals.map((v, i) => ({ value: v, getAttribute: () => String(i) })) });
  assert.deepEqual(readLegs(box(['1,16', '1.20', ' 1,22 '])), [1.16, 1.2, 1.22]);
  assert.equal(readLegs(box(['1,16', ''])), null);        // a field still empty
  assert.equal(readLegs(box(['1,16', '12'])), null);      // not a 10 m time
});

// The tab and a run's screen drawn into stand-in elements: every hook the app and the clicks use stays.
const fakeEl = () => ({ innerHTML: '', querySelector: () => null, addEventListener: () => {}, classList: { toggle() {}, add() {} } });
function withRuns(runs, session = null) {
  const m = new Map([['jump.freelap', JSON.stringify(runs)], ...(session ? [['jump.freelap.session', JSON.stringify(session)]] : [])]);
  globalThis.localStorage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}
const ATH = { stanley: { name: 'Stanley' }, miska: { name: 'Miška' } };
const ble = { initialize: async () => {}, isEnabled: async () => true, onResult: async () => ({ remove() {} }), start: async () => {}, stop: async () => {} };
const RUNS = [
  { key: 'k3', who: 'stanley', chip: 'BA-8358', lap: 5.17, legs: [1.87, 1.21, 1.05, 1.04], at: at(14, 30, 29), session: 's1', type: 'accel' },
  { key: 'k2', who: 'miska', chip: 'BD-4125', lap: 1.24, legs: [1.24], at: at(14, 20, 29), session: 's1' },
  { key: 'k1', who: 'stanley', chip: 'BA-8358', lap: 1.13, legs: [1.13], at: at(14, 10, 29), session: 's1' },
  { key: 'k0', who: 'stanley', chip: 'BA-8358', lap: 1.15, legs: [1.15], at: at(14, 0, 29), session: 's1' },
];

test('freelap tab: new look, with every run a picked/opened row and every action kept', async () => {
  withRuns(RUNS, { id: 's1', start: at(14, 0, 29), ended: false });
  const { initFreelap } = await import('../js/freelap-view.js');
  const root = fakeEl();
  const view = initFreelap({ root, athletes: ATH, ble });
  const h = root.innerHTML;
  assert.ok(h.includes('class="v2 v2-freelap"'));
  for (const r of RUNS) {
    assert.match(h, new RegExp(`class="fl-rep[^"]*" data-fl="open" data-key="${r.key}"`));   // app.js picks '#freelap .fl-rep[data-key]'
    assert.ok(h.includes(`data-fl="del" data-key="${r.key}"`));
  }
  for (const hook of ['data-fl="start"', 'data-fl="end"', 'data-fl="del-t" data-id="s1"', 'data-fl="clear"', 'data-fl="f" data-v="rozbeh"', 'data-plan-type="rozbeh"', 'id="fl-count"', 'id="fl-raw"']) assert.ok(h.includes(hook), hook);
  // the newest run drawn large, the best 10 m fly of Stanley marked, the 4 tens of the accel as a strip with the totals
  assert.match(h, /<div class="big">5,17<small>s<\/small>/);
  assert.match(h, /fl-rep best" data-fl="open" data-key="k1"/);
  assert.ok(h.includes('class="gt fl-gt"') && h.includes('<b>1,04</b>') && h.includes('<small>4,13</small>'));
  assert.equal(view.runs().length, 4);
  await view.turn(true);
  assert.ok(root.innerHTML.includes('data-fl="stop"') && view.listening());
});

test('freelap tab: empty, and a run screen with the edit fields, the kind and the steps', async () => {
  withRuns([]);
  const { initFreelap } = await import('../js/freelap-view.js');
  const root = fakeEl();
  initFreelap({ root, athletes: ATH, ble });
  assert.ok(root.innerHTML.includes('Zatiaľ žiadny čas.') && !root.innerHTML.includes('fl-rep'));
  withRuns([{ ...RUNS[0], type: 'rozbeh', steps: 18, legs: [1.08, 1.11], lap: 2.19 }]);
  const detailRoot = fakeEl(), v = initFreelap({ root: fakeEl(), athletes: ATH, ble, detailRoot });
  assert.equal(v.openRun('k3'), true);
  const d = detailRoot.innerHTML;
  assert.ok(d.includes('v2 v2-freelap') && d.includes('Rozbeh 18 krokov') && d.includes('class="gt wide1"'));
  assert.equal((d.match(/data-leg="\d"/g) ?? []).length, 2);
  for (const hook of ['data-leg-add', 'data-run-type="auto"', 'data-run-type="fly"', 'data-run-steps']) assert.ok(d.includes(hook), hook);
  v.openRun('k3', { folded: true });
  assert.ok(detailRoot.innerHTML.includes('details class="fold fl-fold'));
});
