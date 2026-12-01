// One look for every analysis on its way (Stanley 2026-11-29: "nech všetky obrazovky nahrávania videí
// sú rovnaké"): jump, run-up, sprint and drop jump show the same four steps, the video under way.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// stage: the current stage text ("Nahrávam …" means the upload); find / result: what this kind looks
// for and what comes out; pct: progress of the current step; retry: the attribute of the retry button.
// cutStep: the drop jump's clip is cut to the jump on the phone before the upload (rsi-view)
export function analysisSteps({ hasClip = true, stage = '', error = null, find, result, pct = null, retry = '', cutStep = false, note = 'Video si môžeš pozrieť hneď. Čísla sa doplnia samé.' }) {
  const st = stage ?? '', cut = /orez/i.test(st), up = cut || /nahr|posiel/i.test(st);
  const tail = error ? '' : [st, pct != null && pct > 0 ? `${pct} %` : ''].filter(Boolean).join(' · ');
  const step = (cls, txt, sub = '') => `<div class="pd-step ${cls}"><span class="pd-dot">${cls === 'done' ? '✓' : ''}</span>${esc(txt)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
  return `<h2>Analýza</h2>
    ${step(hasClip ? 'done' : 'now', 'Video uložené v telefóne')}
    ${cutStep ? step(error ? 'next' : cut ? 'now' : 'done', 'Orezávam video na skok', cut ? tail : '') : ''}
    ${step(error ? 'next' : cut ? 'next' : up ? 'now' : 'done', 'Nahrávam na server', up && !cut ? tail : '')}
    ${step(error ? 'next' : up ? 'next' : 'now', find, !up ? tail : '')}
    ${step('next', result)}
    ${error ? `<p class="banner bad">${esc(error)}</p>${retry ? `<button class="btn" ${retry}>Skúsiť znova</button>` : ''}` : `<p class="note">${esc(note)}</p>`}`;
}
