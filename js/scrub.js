// A finger over any chart shows its numbers (Stanley 2026-12-04: "každá krivka nech viem po nej
// prechádzať prstom a vidím aké čísla").
// Each chart generator writes its points on the svg as data-scrub (scrubAttr below): per point its x in
// the viewBox, optional y's for the dots, and the label lines (the first is the place: step, date).
// One delegated handler (initScrub, set up once by app.js) does the rest: a horizontal drag, a press and
// hold or a tap snaps a vertical line to the nearest point and shows its label; a vertical move scrolls
// the page as before (touch-action: pan-y on the charts, css/scrub.css). The label stays after the finger
// lifts, until a tap elsewhere or a scroll.

const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const r1 = v => Math.round(v * 10) / 10;

// pts: [{ x, ys?: [y, …], lines: [text, …] }] in viewBox units. → ' data-scrub="…"' (or '' when empty)
export function scrubAttr(pts) {
  const p = (pts ?? []).filter(q => Number.isFinite(q?.x) && q.lines?.length).sort((a, b) => a.x - b.x)
    .map(q => [r1(q.x), (q.ys ?? []).filter(Number.isFinite).map(r1), q.lines.map(String)]);
  return p.length ? ` data-scrub="${esc(JSON.stringify(p))}"` : '';
}

// Slovak number helpers for the labels
export const sk = (v, dp = 2) => (Number.isFinite(v) ? v.toFixed(dp).replace('.', ',') : '–');

const NS = 'http://www.w3.org/2000/svg';
let cur = null;   // { svg, g, tip }

function clear() {
  if (!cur) return;
  cur.g.remove(); cur.tip.remove(); cur = null;
}

function pointsOf(svg) {
  if (svg._scrubSrc === svg.getAttribute('data-scrub')) return svg._scrubPts;
  let p = [];
  try { p = JSON.parse(svg.getAttribute('data-scrub')) ?? []; } catch { p = []; }
  svg._scrubSrc = svg.getAttribute('data-scrub'); svg._scrubPts = p;
  return p;
}

function show(svg, clientX) {
  const pts = pointsOf(svg);
  if (!pts.length) return;
  const m = svg.getScreenCTM?.();
  if (!m) return;
  const inv = m.inverse(), x = inv.a * clientX + inv.c * 0 + inv.e;   // the viewBox x under the finger (no skew in our charts)
  let best = pts[0];
  for (const q of pts) if (Math.abs(q[0] - x) < Math.abs(best[0] - x)) best = q;
  const vb = svg.viewBox?.baseVal;
  const y0 = vb && vb.height ? vb.y : 0, y1 = vb && vb.height ? vb.y + vb.height : 100;
  if (!cur || cur.svg !== svg) {
    clear();
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'scrub-g');
    g.setAttribute('pointer-events', 'none');
    const tip = document.createElement('div');
    tip.className = 'scrub-tip';
    document.body.appendChild(tip);
    svg.appendChild(g);
    cur = { svg, g, tip, key: null };
  }
  const key = best[0];
  if (cur.key !== key) {
    cur.key = key;
    cur.g.innerHTML = `<line x1="${best[0]}" x2="${best[0]}" y1="${y0}" y2="${y1}" class="scrub-line"/>`
      + best[1].map(y => `<circle cx="${best[0]}" cy="${y}" r="4.5" class="scrub-dot"/>`).join('');
    cur.tip.innerHTML = best[2].map((t, i) => (i ? `<span>${esc(t)}</span>` : `<b>${esc(t)}</b>`)).join('');
    navigator.vibrate?.(4);
  }
  // the label above the chart, centred on the line, kept inside the screen
  const r = svg.getBoundingClientRect(), sx = m.a * best[0] + m.e;
  const tw = cur.tip.offsetWidth, th = cur.tip.offsetHeight, vw = document.documentElement.clientWidth;
  const left = Math.max(6, Math.min(vw - tw - 6, sx - tw / 2));
  const top = r.top - th - 6 >= 4 ? r.top - th - 6 : r.top + 4;
  cur.tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

export function initScrub(root = document) {
  if (root._scrubOn) return;
  root._scrubOn = true;
  let st = null;   // { svg, x, y, id, mode: 'wait' | 'scrub', hold }
  const end = () => { if (st?.hold) clearTimeout(st.hold); st = null; };
  root.addEventListener('pointerdown', e => {
    const svg = e.target.closest?.('svg[data-scrub]');
    if (!svg) { if (!e.target.closest?.('.scrub-tip')) clear(); return; }
    end();
    st = { svg, x: e.clientX, y: e.clientY, id: e.pointerId, mode: e.pointerType === 'mouse' ? 'scrub' : 'wait', hold: null };
    if (st.mode === 'scrub') show(svg, e.clientX);
    else st.hold = setTimeout(() => { if (st?.mode === 'wait') { st.mode = 'scrub'; show(svg, st.x); } }, 260);
  }, { passive: true });
  root.addEventListener('pointermove', e => {
    if (!st) {
      // a mouse hovering a chart scrubs without a press (desktop)
      if (e.pointerType === 'mouse') { const svg = e.target.closest?.('svg[data-scrub]'); if (svg) show(svg, e.clientX); }
      return;
    }
    if (e.pointerId !== st.id) return;
    const dx = Math.abs(e.clientX - st.x), dy = Math.abs(e.clientY - st.y);
    if (st.mode === 'wait') {
      if (dx > 6 && dx >= dy) { st.mode = 'scrub'; clearTimeout(st.hold); }
      else if (dy > 8) { end(); return; }
      else return;
    }
    show(st.svg, e.clientX);
  }, { passive: true });
  root.addEventListener('pointerup', e => {
    if (st && e.pointerId === st.id && st.mode === 'wait') show(st.svg, e.clientX);   // a tap shows that point
    end();
  }, { passive: true });
  root.addEventListener('pointercancel', end, { passive: true });
  // the label is placed on the screen, so a scroll takes it away
  window.addEventListener('scroll', () => { if (!st) clear(); }, { passive: true, capture: true });
}
