// Whose jump it is (who-check.js): the server's reading, then the Freelap chip, then the guess.
// The two cases of 30 Nov 2026 (18:00:20 Miška stored as Stanley, 18:27:03 Stanley stored as Miška).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runOwner, pickAthlete, probableOwner, hintText } from '../js/who-check.js';

const CHIPS = { 'BA-8358': 'stanley', 'BD-4125': 'miska' };
const ids = ['stanley', 'miska'];
const ATHLETES = { stanley: { name: 'Stanley', sex: 'male' }, miska: { name: 'Miška', sex: 'female' } };
// the runs heard on 30 Nov (tests/real/_work/ls4.json, jump.freelap)
const run1800 = { key: 'BD-4125:2759606:2760880', chip: 'BD-4125', who: 'miska', legs: [1.24] };
const run1827 = { key: 'BA-8358:4398509:4399669', chip: 'BA-8358', who: 'stanley', legs: [1.13] };

test('a run belongs to its chip, else to the name heard, else nobody', () => {
  assert.equal(runOwner(run1800, CHIPS, ids), 'miska');
  assert.equal(runOwner({ chip: 'XX-0000', who: 'stanley' }, CHIPS, ids), 'stanley');
  assert.equal(runOwner({ chip: 'XX-0000', who: null }, CHIPS, ids), null);
  assert.equal(runOwner({ chip: 'XX-0000', who: 'coach' }, CHIPS, ids), null, 'not on the roster');
  assert.equal(runOwner(null, CHIPS, ids), null);
});

test('a new attempt goes to the server reading, else the chip, else the guess', () => {
  assert.equal(pickAthlete({ serverWho: 'miska', runWho: 'stanley', guess: 'stanley', ids }), 'miska', 'the picture wins over the chip');
  assert.equal(pickAthlete({ serverWho: null, runWho: 'miska', guess: 'stanley', ids }), 'miska', 'server unsure: the chip wins over the guess');
  assert.equal(pickAthlete({ serverWho: null, runWho: null, guess: 'stanley', ids }), 'stanley');
  assert.equal(pickAthlete({ serverWho: 'nobody', runWho: null, guess: 'miska', ids }), 'miska', 'an id off the roster is no reading');
  assert.equal(pickAthlete({ serverWho: null, runWho: null, guess: null, ids }), null);
});

test('30 Nov 18:00:20: stored as Stanley, chip and server say Miška', () => {
  const h = probableOwner({ athlete: 'stanley', serverWho: 'miska', runWho: runOwner(run1800, CHIPS, ids), ids });
  assert.deepEqual(h, { to: 'miska', by: 'server' });
  assert.deepEqual(probableOwner({ athlete: 'stanley', serverWho: null, runWho: 'miska', ids }), { to: 'miska', by: 'chip' });
});

test('30 Nov 18:27:03: stored as Miška, chip and server say Stanley', () => {
  assert.deepEqual(probableOwner({ athlete: 'miska', serverWho: 'stanley', runWho: runOwner(run1827, CHIPS, ids), ids }), { to: 'stanley', by: 'server' });
  assert.deepEqual(probableOwner({ athlete: 'miska', runWho: 'stanley', ids }), { to: 'stanley', by: 'chip' });
});

test('nothing against the stored athlete: no line', () => {
  assert.equal(probableOwner({ athlete: 'stanley', serverWho: 'stanley', runWho: 'stanley', ids }), null);
  assert.equal(probableOwner({ athlete: 'stanley', serverWho: null, runWho: null, ids }), null);
  assert.equal(probableOwner({ athlete: 'stanley', serverWho: 'stanley', runWho: 'miska', ids }), null, 'the picture agrees: a lent chip does not overrule it');
  assert.equal(probableOwner({ athlete: null, serverWho: 'miska', ids }), null);
});

test('the line in Slovak, with each name in its own case and gender', () => {
  assert.deepEqual(hintText({ to: 'miska', by: 'chip' }, ATHLETES), { line: 'Čas rozbehu je z čipu Mišky. Je to jej skok?', button: 'Presunúť k Miške' });
  assert.deepEqual(hintText({ to: 'stanley', by: 'chip' }, ATHLETES), { line: 'Čas rozbehu je z čipu Stanleyho. Je to jeho skok?', button: 'Presunúť k Stanleymu' });
  assert.deepEqual(hintText({ to: 'miska', by: 'server' }, ATHLETES), { line: 'Rozbor spoznal na videu Mišku. Je to jej skok?', button: 'Presunúť k Miške' });
  assert.equal(hintText(null, ATHLETES), null);
});
