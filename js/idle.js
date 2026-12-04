// Work the phone does on its own (old records read again with today's code) waits while he is using
// the screen: one item, then a pause until his finger has been off the glass for a moment (4 Dec 2026:
// Späť "nejde" — re-reading every saved jump and run-up after an update held the page for tens of
// seconds, and his taps waited behind it).
let lastTouch = 0;
if (typeof addEventListener === 'function') {
  for (const ev of ['pointerdown', 'touchstart', 'keydown', 'scroll']) addEventListener(ev, () => { lastTouch = performance.now(); }, { capture: true, passive: true });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function whenIdle(quiet = 1500) {
  await sleep(40);
  while (performance.now() - lastTouch < quiet || (typeof document !== 'undefined' && document.hidden)) await sleep(250);
}
