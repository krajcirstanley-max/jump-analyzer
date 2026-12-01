import { test } from 'node:test';
import assert from 'node:assert/strict';
import { md } from '../js/md.js';

test('paragraphs, bold, cues and lists', () => {
  const h = md('Ahoj **Stanley**.\n\nSkús „tvrdá pružina“.\n\n- prvé\n- druhé\n\n1. a\n2. b');
  assert.match(h, /<p>Ahoj <b>Stanley<\/b>\.<\/p>/);
  assert.match(h, /<span class="cue">„tvrdá pružina“<\/span>/);
  assert.match(h, /<ul><li>prvé<\/li><li>druhé<\/li><\/ul>/);
  assert.match(h, /<ol><li>a<\/li><li>b<\/li><\/ol>/);
});

test('links open outside, only http(s), and html is escaped', () => {
  const h = md('Zdroj: [World Athletics](https://worldathletics.org/records) a https://www.ncbi.nlm.nih.gov/pmc/x <script>alert(1)</script> [zlé](javascript:alert(1))');
  assert.match(h, /<a href="https:\/\/worldathletics.org\/records" target="_blank" rel="noopener noreferrer">World Athletics<\/a>/);
  assert.match(h, />ncbi\.nlm\.nih\.gov<\/a>/);
  assert.ok(!h.includes('<script>') && h.includes('&lt;script&gt;'));
  assert.ok(!/href="javascript/.test(h));
});

test('a table and a heading', () => {
  const h = md('### Porovnanie\n\n| | Stanley | Miška |\n|---|---|---|\n| RSI | **2,68** | 2,01 |');
  assert.match(h, /<h4>Porovnanie<\/h4>/);
  assert.match(h, /<table><thead><tr><th><\/th><th>Stanley<\/th><th>Miška<\/th><\/tr><\/thead><tbody><tr><td>RSI<\/td><td><b>2,68<\/b><\/td><td>2,01<\/td><\/tr><\/tbody><\/table>/);
});
