import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameFilm, oneRowPerClip } from '../js/dedupe.js';

test('the same clip is known by when it was filmed, within 1.5 s', () => {
  assert.equal(sameFilm('2026-11-30T17:38:25.000Z', Date.parse('2026-11-30T17:38:26.200Z')), true);
  assert.equal(sameFilm('2026-11-30T17:38:25.000Z', '2026-11-30T17:38:27.000Z'), false);
  assert.equal(sameFilm(null, 5), false);
});

test('rows of one clip collapse to the newest analysis and count the uploads', () => {
  const t = Date.parse('2026-11-30T17:38:25Z');
  const rows = oneRowPerClip([
    { kind: 'skok', id: 'stanley:skok-1.mov:20', who: 'stanley', at: t, order: 100, value: '44' },
    { kind: 'skok', id: 'stanley:IMG_1.MOV:30', who: 'stanley', at: t + 400, order: 200, value: '61' },
    { kind: 'skok', id: 'miska:x', who: 'miska', at: t + 300, order: 150 },               // another athlete
    { kind: 'sprint', id: 'sp1', who: 'stanley', at: t + 200 },                            // another kind
    { kind: 'skok', id: 'stanley:later', who: 'stanley', at: t + 60000, order: 300 },      // another clip
  ]);
  const s = rows.filter(r => r.kind === 'skok' && r.who === 'stanley');
  assert.equal(s.length, 2);
  const same = s.find(r => r.at <= t + 400);
  assert.equal(same.value, '61');
  assert.equal(same.uploads, 2);
  assert.equal(rows.length, 4);
});

test('a running analysis is the row shown, and stored counts add up', () => {
  const rows = oneRowPerClip([
    { kind: 'rsi', id: 'rsi100', who: 'miska', at: 1000, uploads: 2 },
    { kind: 'rsi', id: 'rsi200', who: 'miska', at: 1500, pending: true },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'rsi200');
  assert.equal(rows[0].uploads, 3);
});
