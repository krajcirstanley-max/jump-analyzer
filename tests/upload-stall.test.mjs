// A weak signal (2 Dec 2026, one bar in the hall) stalled an upload with no error and the next clip
// waited behind it: an upload that makes no progress is given up and sent again.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const fakeKey = 'test-only';
globalThis.localStorage = { getItem: k => (/token/i.test(k) ? fakeKey : null), setItem() {}, removeItem() {} };
const sent = [];
class FakeXHR {
  constructor() { this.upload = {}; this.status = 0; this.responseText = ''; sent.push(this); }
  open() {} setRequestHeader() {}
  abort() { this.onabort?.(); }
  send() {
    if (sent.length === 1) { this.upload.onprogress?.({ lengthComputable: true, loaded: 10, total: 100 }); return; }  // then silence
    setTimeout(() => { this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 }); this.status = 200; this.responseText = '{"jobId":"j1"}'; this.onload?.(); }, 10);
  }
}
globalThis.XMLHttpRequest = FakeXHR;
globalThis.fetch = async url => {
  if (String(url).includes('/jobs/j1')) return new Response(JSON.stringify({ state: 'error', error: 'stop here' }), { status: 200 });
  return new Response('{}', { status: 404 });
};

test('a stalled upload is sent again, not waited on forever', { timeout: 60_000 }, async () => {
  const { analyzeInCloud } = await import('../js/cloud.js');
  const t = Date.now();
  await assert.rejects(analyzeInCloud(new Blob([new Uint8Array(100)]), { mode: 'rsi' }), /stop here/);
  assert.equal(sent.length, 2, 'one stalled try, one that went through');
  const s = (Date.now() - t) / 1000;
  assert.ok(s > 24 && s < 35, `given up after ~25 s of silence, took ${s}`);
});
