import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, sessions, sessionPlace, skoky, dayLabel } from '../js/sessions.js';

const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const rec = (id, iso) => ({ id, recordedAt: iso });

test('sessions: one per calendar day, in time order whatever the input order', () => {
  const r = [rec('c', at(2026, 11, 12, 18, 40)), rec('a', at(2026, 11, 10, 17)), rec('b', at(2026, 11, 12, 18, 5)), rec('d', at(2026, 11, 12, 19))];
  const s = sessions(r);
  assert.deepEqual(s.map(x => x.day), ['2026-11-10', '2026-11-12']);
  assert.deepEqual(s[1].records.map(x => x.id), ['b', 'c', 'd']);
});

test('sessionPlace: number within the day and the day total', () => {
  const r = [rec('a', at(2026, 11, 10, 17)), rec('b', at(2026, 11, 12, 18)), rec('c', at(2026, 11, 12, 18, 30))];
  assert.deepEqual(sessionPlace(r, 'c'), { n: 2, total: 2, day: '2026-11-12' });
  assert.deepEqual(sessionPlace(r, 'a'), { n: 1, total: 1, day: '2026-11-10' });
  assert.equal(sessionPlace(r, 'x'), null);
});

test('a clip filmed late in the evening counts to that local day', () => {
  assert.equal(dayKey(at(2026, 11, 12, 23, 50)), '2026-11-12');
  assert.equal(dayKey(null), null);
});

test('Slovak counts and day labels', () => {
  assert.deepEqual([1, 2, 4, 5, 11].map(skoky), ['1 skok', '2 skoky', '4 skoky', '5 skokov', '11 skokov']);
  const now = new Date(2026, 10, 12, 20);
  assert.equal(dayLabel('2026-11-12', now), 'dnes');
  assert.equal(dayLabel('2026-11-11', now), 'včera');
  assert.equal(dayLabel('2026-11-08', now), 'nedeľa 8. 11.');
});

// The lists and Progres in the 0.52 look keep every hook app.js reads (renderLists, refreshFeeds,
// the row picking and the swipe-to-delete): data-item/-id/-who on rows, .swipe-row with its
// records, [data-whof], [data-sortf], [data-sel="start"], [data-tg], [data-tw].
test('lists and Progres keep the hooks app.js reads', async () => {
  const tv = await import('../js/train-view.js');
  const A = { stanley: { name: 'Stanley' }, miska: { name: 'Miška' } };
  const t = Date.now();
  const items = [
    { kind: 'sprint', id: 'sp1', who: 'stanley', at: t, title: 'Stanley · letmých 30 m', sub: '1,00 + 1,02', value: '3,05', valueSub: 's', mode: 'fly' },
    { kind: 'rsi', id: 'r1', who: 'miska', at: t - 1000, title: 'Miška · drop jump', sub: 'zem 0,180', value: '2,10', valueSub: 'RSI' },
    { kind: 'skok', id: 'bg:x', who: 'stanley', at: t - 2000, title: 'Skok · IMG.MOV', sub: 'posiela sa', value: '…', valueSub: '', pending: true },
  ];
  const list = tv.listHtml(items, 'all', null, '', 'time');
  assert.match(list, /class="v2 v2-lists"/);
  assert.match(list, /<button class="feed-item who-stanley" data-item="sprint" data-id="sp1" data-who="stanley">/);
  assert.match(list, /class="swipe-row" data-del-items="\[\{&quot;kind&quot;:&quot;sprint&quot;,&quot;id&quot;:&quot;sp1&quot;/);
  assert.match(list, /data-feed-del>Vymazať/);
  assert.ok(!/data-del-items="[^"]*bg:x/.test(list), 'a row on its way has nothing to delete');
  assert.match(list, /data-sortf="best"/);
  assert.match(list, /<span class="feed-v">3,05<small>s<\/small><\/span>/);
  const best = tv.listHtml(items, 'all', null, '', 'best');
  assert.match(best, /class="feed-rank">1</);
  const bar = tv.whoBarHtml(A, 'miska', true);
  assert.match(bar, /data-whof="" class=""/);
  assert.match(bar, /data-whof="miska" class="on who-miska"/);
  assert.match(bar, /class="sel-go" data-sel="start">Hotovo</);
  const today = tv.todayHtml(items, d => `<div class="day-acts" data-d="${d}"></div>`, { athletes: A, kind: 'sprint', bar });
  assert.match(today, /class="t db-cell db-link who-stanley" data-item="sprint" data-id="sp1" data-who="stanley"/);
  assert.match(today, /class="day-acts"/);
  const tr = tv.trendsHtml({ who: 'stanley', name: 'Stanley', runs: [{ key: 'a', who: 'stanley', legs: [1.0, 0.98], at: t - 86400e3 }, { key: 'b', who: 'stanley', legs: [0.99, 0.97], at: t }], attempts: [], rsi: [], modes: new Map([['a', 'fly'], ['b', 'fly']]), group: 'speed', athletes: A });
  assert.match(tr, /data-tg="speed" class="on"/);
  assert.match(tr, /data-tg="rsi"/);
  assert.match(tr, /data-tg="jump"/);
  assert.match(tr, /data-tw="miska" class="who-miska"/);
  assert.match(tr, /<b class="tb-v">0,97<small>s<\/small><\/b>/, 'the newest day big');
  assert.match(tr, /nový najlepší/);
  assert.match(tr, /<svg class="tb-chart"/);
});
