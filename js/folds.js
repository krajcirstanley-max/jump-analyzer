// The sections of a run's screen open and close on their title, like a toggle list (Stanley 2026-11-29:
// "mali by to byť toggle, že sa otvorí karta smerom dole alebo zavrie"). Any card with a title of its
// own folds; the run's own header (class no-fold) never does. What he opened or closed is remembered
// per section name for every run; long lists start closed.
const KEY = 'jump.folds';
// "Každý krok" holds the chart now, so it starts open
const CLOSED_FIRST = [/^Rytmus/, /^Kde zrýchľovanie/, /^Odkiaľ/, /^Potom/, /^Cieľová/];
let saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })();
const nameOf = h => h.textContent.split(' · ')[0].replace(/\s+/g, ' ').trim().slice(0, 40);

// everything under the title goes into one box that slides open and shut (2026-11-29: "je pri toggle
// aj jemná animácia?"); a card redrawn from inside gets its box again
function wrap(card, h) {
  if (card.querySelector(':scope > .fold-body')) return;
  const body = document.createElement('div');
  body.className = 'fold-body';
  const inner = document.createElement('div');
  inner.className = 'fold-in';
  for (const n of [...card.childNodes]) if (n !== h) inner.appendChild(n);
  body.appendChild(inner);
  card.appendChild(body);
}
function foldCards(root) {
  for (const card of root.querySelectorAll('.card')) {
    if (card.classList.contains('no-fold')) continue;
    const h = card.querySelector(':scope > h2');
    if (!h) continue;
    if (card.dataset.fold == null) {
      const k = nameOf(h);
      card.dataset.fold = k;
      card.classList.add('foldable', 'fold-still');   // no slide on the first draw
      card.classList.toggle('folded', k in saved ? !!saved[k] : CLOSED_FIRST.some(r => r.test(k)));
      requestAnimationFrame(() => requestAnimationFrame(() => card.classList.remove('fold-still')));
    }
    wrap(card, h);
  }
}

document.addEventListener('click', e => {
  const h = e.target.closest('.card.foldable > h2');
  if (!h) return;
  const c = h.parentElement;
  c.classList.toggle('folded');
  saved = { ...saved, [c.dataset.fold]: c.classList.contains('folded') };
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* just not remembered */ }
});

export function watchFolds(...roots) {
  for (const r of roots.filter(Boolean)) {
    new MutationObserver(() => foldCards(r)).observe(r, { childList: true, subtree: true });
    foldCards(r);
  }
}
