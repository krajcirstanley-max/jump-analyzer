// The Freelap tab: Start listens for the chips, Stop stops taking anything in, and every run a chip
// sends shows up at the top with whose chip it is. Runs are grouped into trainings: one runs until
// "Ukončiť tréning" or the next day (Stanley, 2026-11-13: "koniec tréningu, vymazať všetko, a
// jednotlivé časy nech sa dajú vymazať tiež"). Kept in this phone (times only).
import { createListener, nativeBle } from './freelap/listen.js';
import { cleanLegs } from './freelap/frame.js';
import { modeOfRun, runMetres } from './analysis/sprint.js';

const KEY = 'jump.freelap';
const SESSION_KEY = 'jump.freelap.session';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sec = x => Number(x).toFixed(2).replace('.', ',');
const hm = t => new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' });
const hms = t => new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dayName = t => new Date(t).toLocaleDateString('sk-SK', { weekday: 'long', day: 'numeric', month: 'numeric' });
const dayKey = t => new Date(t).toLocaleDateString('sv-SE');
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };
const behy = n => `${n} ${n === 1 ? 'beh' : n < 5 ? 'behy' : 'behov'}`;
const FILTER_KEY = 'jump.freelap.filter';
// On or off as he left it (2026-11-15: the app reloaded mid-training, the listener came back off,
// and runs stopped reaching the history while the camera still timed them).
const ON_KEY = 'jump.freelap.on';

// What a run was (Stanley 2026-11-14: "filtrovať akcel, letmý úsek, rozbeh… koľko krokov rozbeh").
// Akcel and letmý are told apart from the splits; a run-up only he can name, with its steps.
export const TYPES = { accel: 'Akcel', fly: 'Letmý', rozbeh: 'Rozbeh' };
export const STEP_CHOICES = Array.from({ length: 21 }, (_, i) => i + 4);   // 4–24 steps
// a run-up is 18 steps unless he picks otherwise (Stanley 2026-11-19 and 11-29: "vždy 18 krokov, nie 14 alebo 12")
const RUNUP = 18;
export function typeLabel(r) {
  const t = modeOfRun(r);
  return t === 'rozbeh' ? `rozbeh${r.steps ? ` ${r.steps} kr.` : ''}` : t === 'accel' ? 'akcel' : 'letmý';
}
// filter: { type: 'all' | 'accel' | 'fly' | 'rozbeh', steps: number | null }
export function matches(r, f) {
  if (!f || f.type === 'all') return true;
  if (modeOfRun(r) !== f.type) return false;
  return f.type !== 'rozbeh' || f.steps == null || r.steps === f.steps;
}

const STATE = {
  none: 'Freelap ide len v appke Skok v iPhone. Safari nemá Bluetooth.',
  off: 'Nepočúva. Časy z čipov sa neprijímajú.',
  starting: 'Zapínam Bluetooth…',
  on: 'Počúvam čipy. Časy sa ukážu nižšie a pri natáčaní aj vo videu.',
};

// The plugin's messages, in words.
const ERRORS = {
  'BLE powered off': 'Bluetooth je vypnutý. Zapni ho v Ovládacom centre a stlač Start znova.',
  'BLE permission denied': 'Skok nemá povolený Bluetooth. Zapni ho v Nastavenia → Skok → Bluetooth.',
  'BLE unsupported': 'Toto zariadenie nemá Bluetooth.',
};
const errorText = e => ERRORS[e] ?? `Bluetooth sa nepodarilo zapnúť (${e}).`;

// The training a new run joins: the open one, unless it was ended or is from another day.
export function sessionFor(open, at) {
  if (open && !open.ended && dayKey(open.start) === dayKey(at)) return open;
  return { id: `s${at}`, start: at, ended: false };
}

// Runs grouped by training, newest training first, each with the best run per athlete and type
// (a run-up and a fly are different efforts, 2026-11-14), keyed "who|type".
export const bestKey = r => `${r.who ?? r.chip}|${typeLabel(r)}`;
export function trainings(reps) {
  const map = new Map();
  for (const r of reps) {
    const id = r.session ?? `d${dayKey(r.at)}`;   // runs from before trainings existed: one per day
    if (!map.has(id)) map.set(id, { id, runs: [] });
    map.get(id).runs.push(r);
  }
  return [...map.values()].map(t => {
    const best = {}, count = {};
    for (const r of t.runs) {
      const k = bestKey(r);
      count[k] = (count[k] ?? 0) + 1;
      if (!best[k] || r.lap < best[k].lap) best[k] = r;
    }
    const ats = t.runs.map(r => r.at);
    return { ...t, from: Math.min(...ats), to: Math.max(...ats), best, count };
  }).sort((a, b) => b.to - a.to);
}

// Splits typed by hand (Stanley, 2026-11-15: "viem upraviť splity po videu alebo doplniť"): one
// field per 10 m, the lap is their sum. It saves once every field holds a time.
// from: metres not timed at the start (their fields stay empty); vals: the fields as typed, kept while
// fields are added or removed (2026-11-29: "− 10 m" redrew from the saved times and wiped the rest)
export function legsFormHtml(legs, { extra = 0, orig = false, attr = 'data-leg', title = 'Úseky po 10 m · uprav alebo doplň', from = 0, vals: typed = null } = {}) {
  const vals = typed ? [...typed] : [...Array(Math.round(from / 10)).fill(''), ...legs.map(sec), ...Array(extra).fill('')];
  if (!vals.length) vals.push('');
  const sum = legs.reduce((a, b) => a + b, 0);
  return `<div class="fl-edit">
    <p class="sp-lb">${esc(title)}</p>
    <div class="fl-edit-row">${vals.map((v, i) => `<label><small>${i * 10}–${i * 10 + 10} m</small><input ${attr}="${i}" type="text" inputmode="decimal" autocomplete="off" placeholder="1,05" value="${v}"></label>`).join('')}</div>
    <div class="filt"><button ${attr}-add>+ 10 m</button>${vals.length > 1 ? `<button ${attr}-del>− 10 m</button>` : ''}${orig ? `<button ${attr}-reset>Časy z chipu</button>` : ''}</div>
    ${legs.length > 1 ? `<p class="note">Spolu ${sec(sum)} s</p>` : ''}
  </div>`;
}
// The fields as typed: empty ones first are 10 m not timed (from), empty ones last are left out; a gap
// between two times, a field that is no time, or no time at all gives null.
export function parseLegs(vals) {
  const v = vals.map(x => String(x ?? '').trim());
  let a = 0, b = v.length;
  while (a < b && !v[a]) a++;
  while (b > a && !v[b - 1]) b--;
  if (a === b) return null;
  const legs = v.slice(a, b).map(x => (/^\d{1,2}([.,]\d{1,3})?$/.test(x) ? parseFloat(x.replace(',', '.')) : NaN));
  return legs.every(x => x >= 0.7 && x <= 4) ? { legs: legs.map(x => Math.round(x * 100) / 100), from: a * 10 } : null;
}
export const fieldVals = (box, attr) => [...box.querySelectorAll(`[${attr}]`)].filter(i => /^\d+$/.test(i.getAttribute(attr))).map(i => i.value);
// The typed splits, or null while a field is empty or not a 10 m time.
export function readLegs(box, attr = 'data-leg') {
  // a whole number with at most one decimal comma or point; "1,2,3" or "1.05s" is not a time
  const v = [...box.querySelectorAll(`[${attr}]`)].filter(i => /^\d+$/.test(i.getAttribute(attr)))
    .map(i => String(i.value).trim()).map(x => (/^\d{1,2}([.,]\d{1,3})?$/.test(x) ? parseFloat(x.replace(',', '.')) : NaN));
  return v.length && v.every(x => x >= 0.7 && x <= 4) ? v.map(x => Math.round(x * 100) / 100) : null;
}
const sumLegs = l => Math.round(l.reduce((a, b) => a + b, 0) * 100) / 100;
// A 10 m nobody here runs: faster than 0.90 s (11.1 m/s, world-class; Stanley's best flying 10 m 0.97) or slower
// than 3 s (a jog). Walking past the cones the
// chip catches gates in any order and sends laps of 0.86, 3.4, 4.5 ... 90 s (2026-11-24, Stanley: "nereálne
// časy vymaž, nech sa ani nezachytia"). Those are never stored, and the stored ones go. Typed runs stay.
export const LEG_OK = [0.90, 3.0];
export const legOk = l => l >= LEG_OK[0] && l <= LEG_OK[1];
export const runPlausible = r => !!r && (r.edited || ((r.legs?.length ? r.legs : [r.lap]).every(legOk)));
// Leading legs nobody runs are the walk to the first gate ([278.67, 1.13]: the 1.13 is a run): cut, the rest kept.
export function trimRun(r) {
  if (!r || r.edited || !(r.legs?.length > 1)) return r;
  const legs = [...r.legs];
  while (legs.length > 1 && !legOk(legs[0])) legs.shift();
  return legs.length === r.legs.length ? r : { ...r, legs, lap: sumLegs(legs) };
}

export function initFreelap({ root, athletes, ble = nativeBle(), detailRoot = null, onOpen = () => {}, onChange = () => {} }) {
  let reps = load(KEY, []).map(cleanLegs), open = load(SESSION_KEY, null);
  const before = JSON.stringify(reps.map(r => r.legs)); reps = reps.map(trimRun).filter(runPlausible);
  if (JSON.stringify(reps.map(r => r.legs)) !== before) store(KEY, reps.slice(0, 500));
  let filter = { type: 'all', steps: null, ...load(FILTER_KEY, {}) };
  // once (0.44): the 24 Nov runs he turned into run-ups took the old default 12 (or a 14 plan); they were 18
  if (!load('freelap.fix18', false)) {
    let n = 0;
    reps = reps.map(r => (modeOfRun(r) === 'rozbeh' && new Date(r.at).toLocaleDateString('sv-SE') === '2026-11-24' && (r.steps === 12 || r.steps === 14) ? (n++, { ...r, steps: RUNUP }) : r));
    if (n) store(KEY, reps.slice(0, 500));
    store('freelap.fix18', true);
  }
  if (open?.plan?.type === 'rozbeh' && open.plan.steps !== RUNUP && (open.plan.steps === 12 || open.plan.steps === 14)) { open = { ...open, plan: { ...open.plan, steps: RUNUP } }; store(SESSION_KEY, open); }
  let linker = () => null;             // run key → its sprint analysis (with the video), set by the app
  let detailKey = null;                // the run open on the detail screen
  let detailFolded = false;            // shown under a sprint's analysis: one folded line
  let draftExtra = 0;                  // empty 10 m fields added on it, not saved until filled
  let error = null, packets = 0, lastHex = '', heard = null, lastChip = '';
  let armed = null, armTimer = null;   // the delete button waiting for its second tap
  let whoF = '';                       // whose runs the list shows, set by the app's athlete filter
  const subs = new Set();              // the Sprint tab listens for runs while it films
  const save = () => store(KEY, reps.slice(0, 500));

  const seen = new Map(reps.map(r => [r.key, r.legs?.length ?? 0]));
  const pendingRaw = new Map();   // frames of a run not stored yet (the frame came before the rep)
  const listener = createListener(ble, {
    rep(r0) {
      const r = trimRun(r0);
      if (!runPlausible(r)) return;
      open = sessionFor(open, r.at);
      store(SESSION_KEY, open);
      const run = { chip: r.chip, who: r.who, lap: r.lap, legs: r.legs, at: r.at, key: r.key, session: open.id, ...(r.cut ? { cut: true } : {}) };
      if (pendingRaw.has(r.key)) { run.raw = pendingRaw.get(r.key); pendingRaw.delete(r.key); }
      if (open.plan?.type) { run.type = open.plan.type; if (open.plan.type === 'rozbeh') run.steps = open.plan.steps; }
      reps.unshift(run);
      save();
      draw();
      navigator.vibrate?.(60);
      for (const f of subs) f('run', run);
    },
    update(r0) {   // the same run, now with its intermediate
      const r = trimRun(r0);
      const i = reps.findIndex(x => x.key === r.key);
      if (i < 0 || reps[i].edited) return;   // splits typed by hand win
      if (!runPlausible(r)) { reps.splice(i, 1); save(); draw(); return; }   // its intermediate showed it was no run
      reps[i] = { ...reps[i], lap: r.lap, legs: r.legs, cut: r.cut || undefined };
      save();
      draw();
      for (const f of subs) f('update', reps[i]);
    },
    packet(n, hex) { packets = n; lastHex = hex; drawCount(); },
    raw(key, list) {   // the run's frames as received, for working out the multi-split layout
      const i = reps.findIndex(x => x.key === key);
      if (i >= 0) { reps[i] = { ...reps[i], raw: list }; save(); } else pendingRaw.set(key, list);
    },
    heard(h) {
      heard = h;
      if (h.md !== undefined) lastChip = JSON.stringify(h.md);
      drawCount();
    },
    state(s, err) { error = err; if (s === 'on') { packets = 0; heard = null; } draw(); },
  }, seen);

  const name = r => (r.who ? athletes[r.who]?.name : null) ?? r.chip;

  // The legs as one bar, each part as wide as its share of the run; the split under each joint.
  function legsHtml(r) {
    if (!(r.legs?.length > 1)) return '';
    let acc = 0;
    const parts = r.legs.map((l, i) => {
      acc += l;
      const last = i === r.legs.length - 1;
      return `<div class="fl-leg" style="flex:${l}"><b>${sec(l)}</b>${last ? '' : `<small>${sec(acc)}</small>`}</div>`;
    }).join('');
    return `<div class="fl-legs" aria-label="Úseky">${parts}</div>`;
  }

  function runHtml(r, best, count) {
    const isBest = best[bestKey(r)] === r && count[bestKey(r)] > 1;   // a lone run of its type is no contest
    const del = armed === r.key
      ? `<button class="fl-del armed" data-fl="del" data-key="${esc(r.key)}">Zmazať</button>`
      : `<button class="fl-del" data-fl="del" data-key="${esc(r.key)}" aria-label="Zmazať čas">×</button>`;
    const video = linker(r.key);
    return `<div class="fl-rep${isBest ? ' best' : ''}" data-fl="open" data-key="${esc(r.key)}">
      <div class="fl-row">
        <div class="fl-who"><b>${esc(name(r))}</b><small>${hms(r.at)}${r.who ? '' : ` · ${esc(r.chip)}`} · <span class="fl-type${r.type ? '' : ' auto'}">${esc(typeLabel(r))}</span>${video ? ' · <span class="fl-vid">▶ video</span>' : ''}</small></div>
        <div class="fl-time"><b>${sec(r.lap)}</b><span>s</span></div>
        ${del}
      </div>
      ${legsHtml(r)}
    </div>`;
  }

  // whose run it is, or what kind; a run-up keeps its steps or takes the planned ones
  function setOne(key, { who, type } = {}) {
    const i = reps.findIndex(x => x.key === key);
    if (i < 0) return null;
    const r = { ...reps[i], ...(who ? { who } : {}) };
    if (type) { r.type = type; if (type === 'rozbeh') r.steps = r.steps ?? open?.plan?.steps ?? RUNUP; else delete r.steps; }
    reps[i] = r;
    return r;
  }

  function trainingsHtml() {
    if (!reps.length) return '<div class="card"><p class="note">Zatiaľ žiadny čas.</p></div>';
    const shown = reps.filter(r => matches(r, filter) && (!whoF || r.who === whoF));
    if (!shown.length) return '<div class="card"><p class="note">Žiadny beh tohto typu.</p></div>';
    return trainings(shown).map(t => {
      const current = open && !open.ended && t.id === open.id;
      const people = [...new Set(t.runs.map(r => r.who ?? r.chip))];
      const summary = people.map(p => {
        const mine = t.runs.filter(r => (r.who ?? r.chip) === p);
        const tops = Object.entries(t.best).filter(([k]) => k.startsWith(`${p}|`)).map(([, b]) => b).sort((a, z) => a.lap - z.lap);
        return `<span><b>${esc(name(mine[0]))}</b> ${behy(mine.length)} · ${tops.map(b => `${esc(typeLabel(b))} ${sec(b.lap)}`).join(' · ')}</span>`;
      }).join('');
      const delT = armed === `t:${t.id}`;
      return `<section class="card fl-training${current ? ' current' : ''}">
        <header class="fl-thead">
          <div><h2>${current ? 'Tento tréning' : esc(dayName(t.from))}</h2>
            <small>${current ? esc(dayName(t.from)) + ' · ' : ''}${hm(t.from)}–${hm(t.to)} · ${behy(t.runs.length)}</small></div>
        </header>
        <div class="fl-sum">${summary}</div>
        ${current ? `<div class="fl-plan"><p class="sp-lb">Ďalšie behy v tomto tréningu</p>${planHtml()}</div>` : ''}
        ${t.runs.map(r => runHtml(r, t.best, t.count)).join('')}
        <div class="row fl-tactions">
          ${current ? '<button class="btn" data-fl="end">Ukončiť tréning</button>' : ''}
          ${filter.type === 'all' && !whoF ? `<button class="btn danger${delT ? ' armed' : ''}" data-fl="del-t" data-id="${esc(t.id)}">${delT ? 'Naozaj zmazať tréning?' : 'Zmazať tréning'}</button>` : ''}
        </div>
      </section>`;
    }).join('');
  }

  // What the next runs are, set once for a block of run-ups instead of on every run.
  function planHtml() {
    const p = open && !open.ended ? open.plan ?? null : null, t = p?.type ?? 'auto';
    const b = (v, l) => `<button data-plan-type="${v}" class="${t === v ? 'on' : ''}">${l}</button>`;
    return `<div class="filt">${b('auto', 'Rozpoznať')}${Object.entries(TYPES).map(([v, l]) => b(v, l)).join('')}</div>
      ${t === 'rozbeh' ? `<label class="fl-steps">Krokov <select data-plan-steps>${STEP_CHOICES.map(n => `<option${n === p.steps ? ' selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}`;
  }
  function setPlan(type, steps) {
    open = sessionFor(open, Date.now());
    const prev = open.plan;
    open = { ...open, plan: type === 'auto' ? null : { type, steps: type === 'rozbeh' ? steps ?? prev?.steps ?? RUNUP : null } };
    store(SESSION_KEY, open);
    draw();
  }
  // Clicks and changes on a plan control, wherever it is drawn (also the Tréning card).
  function planEvent(e) {
    const t = e.target.closest?.('[data-plan-type]');
    if (t && e.type === 'click') { setPlan(t.dataset.planType); return true; }
    if (e.target.matches?.('[data-plan-steps]') && e.type === 'change') { setPlan('rozbeh', +e.target.value); return true; }
    return false;
  }

  function filterHtml() {
    const b = (v, l) => `<button data-fl="f" data-v="${v}" class="${filter.type === v ? 'on' : ''}">${l}</button>`;
    const steps = [...new Set(reps.filter(r => modeOfRun(r) === 'rozbeh' && r.steps).map(r => r.steps))].sort((a, z) => a - z);
    const sb = (v, l) => `<button data-fl="fs" data-v="${v}" class="${(filter.steps ?? 'all') === v ? 'on' : ''}">${l}</button>`;
    return `<div class="card"><div class="filt">${b('all', 'Všetko')}${Object.entries(TYPES).map(([v, l]) => b(v, l)).join('')}</div>
      ${filter.type === 'rozbeh' && steps.length ? `<div class="filt">${sb('all', 'všetky')}${steps.map(n => sb(n, `${n} krokov`)).join('')}</div>` : ''}</div>`;
  }

  // One run on the detail screen: its time and splits, and what it was.
  function drawDetail() {
    if (!detailRoot) return;
    const r = reps.find(x => x.key === detailKey);
    if (!r) { detailRoot.innerHTML = ''; return; }
    const t = r.type ?? 'auto', auto = modeOfRun({ ...r, type: undefined });
    const b = (v, l) => `<button data-run-type="${v}" class="${t === v ? 'on' : ''}">${l}</button>`;
    // under a sprint's analysis it folds into one line at the bottom (design D, 2026-11-29); kept open across redraws
    const wasOpen = !!detailRoot.querySelector('details.fl-fold[open]');
    detailRoot.innerHTML = `${detailFolded ? `<details class="card fl-detail fl-fold"${wasOpen ? ' open' : ''}><summary>Časy z Freelapu<small>upraviť · druh behu</small></summary>` : '<section class="card fl-detail">'}
      <p class="sp-bar-top"><span>Freelap</span><span>${esc(dayName(r.at))} · ${hms(r.at)}</span></p>
      <div class="fl-row"><div class="fl-who"><b>${esc(name(r))}</b><small>${esc(typeLabel(r))} · ${runMetres(r) ? `${runMetres(r)} m` : ''}</small></div>
        <div class="fl-time"><b>${sec(r.lap)}</b><span>s</span></div></div>
      ${legsHtml(r)}
      ${r.cut && !r.edited ? '<p class="banner warn">Chip poslal viac medzičasov, ako sa zmestilo do signálu: posledný úsek je dlhší ako 10 m. Doplň ho z MyFreelap.</p>' : ''}
      ${legsFormHtml(r.legs?.length ? r.legs : [r.lap], { extra: draftExtra, orig: !!r.orig })}
      <p class="sp-lb">Čo to bol za beh</p>
      <div class="filt">${b('auto', `Rozpoznať (${TYPES[auto].toLowerCase()})`)}${Object.entries(TYPES).map(([v, l]) => b(v, l)).join('')}</div>
      ${modeOfRun(r) === 'rozbeh' ? `<label class="fl-steps">Krokov rozbehu <select data-run-steps>${STEP_CHOICES.map(n => `<option${n === r.steps ? ' selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}
      ${linker(r.key) ? '' : '<p class="note">K tomuto behu nie je video. Šprint natočený v appke pri zapnutom Freelape sa s časom spojí sám.</p>'}
    ${detailFolded ? '</details>' : '</section>'}`;
  }
  function editRun(key, patch) {
    const i = reps.findIndex(x => x.key === key);
    if (i < 0) return;
    const r = { ...reps[i], ...patch };
    for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
    reps[i] = r;
    save(); draw(); drawDetail(); onChange(r);
  }
  const typed = (key, legs) => {
    const r = reps.find(x => x.key === key);
    if (!r) return;
    draftExtra = 0;
    editRun(key, { legs, lap: sumLegs(legs), edited: true, cut: undefined, orig: r.orig ?? { lap: r.lap, legs: r.legs, ...(r.cut ? { cut: true } : {}) } });
  };
  detailRoot?.addEventListener('click', e => {
    const r = reps.find(x => x.key === detailKey);
    if (r && e.target.closest('[data-leg-add]')) { draftExtra++; drawDetail(); return; }
    if (r && e.target.closest('[data-leg-del]')) {
      if (draftExtra) { draftExtra--; drawDetail(); } else if (r.legs?.length > 1) typed(r.key, r.legs.slice(0, -1));
      return;
    }
    if (r?.orig && e.target.closest('[data-leg-reset]')) { draftExtra = 0; editRun(r.key, { lap: r.orig.lap, legs: r.orig.legs, cut: r.orig.cut, orig: undefined, edited: undefined }); return; }
    const b = e.target.closest('[data-run-type]');
    if (!b) return;
    const v = b.dataset.runType;
    if (v === 'auto') editRun(detailKey, { type: undefined, steps: undefined });
    else editRun(detailKey, { type: v, steps: v === 'rozbeh' ? r?.steps ?? open?.plan?.steps ?? RUNUP : undefined });
  });
  detailRoot?.addEventListener('change', e => {
    if (e.target.matches('[data-run-steps]')) editRun(detailKey, { type: 'rozbeh', steps: +e.target.value });
    if (e.target.matches('[data-leg]')) { const l = readLegs(detailRoot); if (l) typed(detailKey, l); }
  });

  function draw() {
    const s = listener.state, on = s === 'on' || s === 'starting';
    const allArmed = armed === 'all';
    root.innerHTML = `
      <div class="card fl-head">
        <h2>Freelap</h2>
        <div class="fl-status"><span class="fl-dot${s === 'on' ? ' live' : ''}"></span><span>${esc(STATE[s])}</span></div>
        ${error ? `<p class="banner bad">${esc(errorText(error))}</p>` : ''}
        ${ble ? `<button class="btn ${on ? 'fl-stop' : 'fl-start'}" data-fl="${on ? 'stop' : 'start'}">${on ? 'Stop' : 'Start'}</button>` : ''}
        <p class="note" id="fl-count"></p>
      </div>
      ${reps.length ? filterHtml() : ''}
      ${trainingsHtml()}
      ${reps.length ? `<button class="btn danger${allArmed ? ' armed' : ''}" data-fl="clear">${allArmed ? 'Naozaj vymazať všetky časy?' : 'Vymazať všetky časy'}</button>` : ''}
      <details class="card"><summary>Posledné vysielanie z čipu</summary><p class="fl-hex">${esc(lastHex || 'žiadne prečítané')}</p><p class="fl-hex" id="fl-raw">${esc(lastChip)}</p></details>`;
    drawCount();
  }
  function drawCount() {
    const el = root.querySelector('#fl-count');
    if (el) el.textContent = listener.state === 'on'
      ? `Bluetooth zariadení v okolí: ${heard?.devices ?? 0} · vysielaní Freelap: ${heard?.named ?? 0} · prečítaných: ${packets}` : '';
    const raw = root.querySelector('#fl-raw');
    if (raw && lastChip) raw.textContent = lastChip;
  }

  // Deleting takes two taps on the same button; the first one arms it for 4 s.
  function confirm(what) {
    if (armed === what) { armed = null; clearTimeout(armTimer); return true; }
    armed = what;
    clearTimeout(armTimer);
    armTimer = setTimeout(() => { armed = null; draw(); }, 4000);
    draw();
    return false;
  }

  // The keys of deleted runs stay remembered by the listener, so a chip still repeating its last
  // run doesn't bring it back.
  root.addEventListener('change', e => { planEvent(e); });
  root.addEventListener('click', e => {
    if (planEvent(e)) return;
    const b = e.target.closest('[data-fl]');
    if (!b) return;
    const act = b.dataset.fl;
    if (act === 'open') return onOpen(b.dataset.key);
    if (act === 'f' || act === 'fs') {
      if (act === 'f') filter = { type: b.dataset.v, steps: null };
      else filter = { ...filter, steps: b.dataset.v === 'all' ? null : +b.dataset.v };
      store(FILTER_KEY, filter);
      return draw();
    }
    if (act === 'start') turn(true);
    else if (act === 'stop') turn(false);
    else if (act === 'end') {
      if (open) { open = { ...open, ended: true }; store(SESSION_KEY, open); }
      draw();
    } else if (act === 'del') {
      if (!confirm(b.dataset.key)) return;
      reps = reps.filter(r => r.key !== b.dataset.key); save(); draw();
    } else if (act === 'del-t') {
      if (!confirm(`t:${b.dataset.id}`)) return;
      reps = reps.filter(r => (r.session ?? `d${dayKey(r.at)}`) !== b.dataset.id); save(); draw();
    } else if (act === 'clear') {
      if (!confirm('all')) return;
      reps = []; save(); draw();
    }
  });

  // Start and Stop remember themselves; a Start left on comes back after the app reloads.
  function turn(on) { store(ON_KEY, on); return on ? listener.start() : listener.stop(); }
  if (load(ON_KEY, false)) listener.start();

  // A run the camera heard while filming, when this page did not (its listener was off or
  // asleep under the camera): it goes into the history all the same.
  function addHeard(r) {
    if (!r?.key || !(r.lap > 0)) return null;
    const run0 = cleanLegs({ chip: r.chip ?? null, who: r.who ?? null, lap: r.lap, legs: r.legs?.length ? r.legs : [r.lap], at: r.at ?? Date.now(), key: r.key });
    if (!r.edited && !runPlausible(trimRun(run0))) return null;
    if (!r.edited) Object.assign(run0, trimRun(run0));
    if (r.raw?.length) run0.raw = r.raw;
    if (r.edited) run0.edited = true;
    if (r.from) run0.from = r.from;   // metres not timed at the start (typed runs)
    const i = reps.findIndex(x => x.key === run0.key);
    if (i >= 0) {
      // a run typed by hand takes every edit (a time corrected, a 10 m added or taken off); a heard one only grows
      if (!r.edited && run0.legs.length <= (reps[i].legs?.length ?? 0)) { if (run0.raw && !reps[i].raw) { reps[i] = { ...reps[i], raw: run0.raw }; save(); } return reps[i]; }
      reps[i] = { ...reps[i], lap: run0.lap, legs: run0.legs, ...(run0.raw && !reps[i].raw ? { raw: run0.raw } : {}) };
      if (r.edited) { reps[i].from = run0.from || undefined; if (r.who) reps[i].who = r.who; }
    } else {
      open = sessionFor(open, run0.at); store(SESSION_KEY, open);
      const run = { ...run0, session: open.id };
      if (open.plan?.type) { run.type = open.plan.type; if (open.plan.type === 'rozbeh') run.steps = open.plan.steps; }
      else if (r.type) run.type = r.type;   // heard while a jump or run-up was filmed
      reps.unshift(run); reps.sort((a, b) => b.at - a.at);
    }
    seen.set(run0.key, Math.max(seen.get(run0.key) ?? 0, run0.legs.length));
    save(); draw();
    return reps.find(x => x.key === run0.key);
  }

  draw();
  return {
    shown: draw, listener, addHeard,
    turn,
    listening: () => listener.state === 'on',
    runs: () => reps.slice(),   // the Sprint tab pairs uploaded videos with these
    onRun(f) { subs.add(f); return () => subs.delete(f); },
    setLinker(f) { linker = f; draw(); },
    // A run typed by hand for a video Freelap did not time.
    addTyped({ who, at, legs, from = 0 }) { return addHeard({ key: `hand:${at}`, who, lap: sumLegs(legs), legs, from, at, edited: true }); },
    // whose run it is, or what kind (accel / fly), set by hand from the Sprint screen
    setRun(key, { who, type } = {}) {
      const r = setOne(key, { who, type });
      if (r) { save(); draw(); }
      return r;
    },
    // several runs at once, picked on the list (Stanley 2026-11-29: "zmeniť napríklad fly na rozbeh")
    setMany(keys, { who, type } = {}) {
      const out = keys.map(k => setOne(k, { who, type })).filter(Boolean);
      if (out.length) { save(); draw(); drawDetail(); onChange(out[0]); }
      return out;
    },
    // whose runs the list shows ('' = both)
    setWho(w) { whoF = w || ''; draw(); },
    openRun(key, { folded = false } = {}) { draftExtra = 0; detailKey = key; detailFolded = folded; drawDetail(); return !!reps.find(x => x.key === key); },
    planHtml, planEvent,
  };
}
