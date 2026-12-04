// The Výsledok screen in the new look (Stanley 2026-12-03, mockup tools/_preview/navrh-v2-dalsie.html
// ?s=skok; css/v2.css + css/v2-skok.css): the head with the distance and the score ring, the jump drawn
// to scale, the phase tiles, the blue card (the three levers of whatif.js, each with its own
// centimetres), the strong point, the three numbers to confirm, the video with its moments, the picked
// phase against the finalists, the last three contacts, and fold rows for the rest. Renders a finished
// jump into the slots of index.html; nothing the old screen showed is gone, secondary things sit in folds.
import { scrubAttr } from '../scrub.js';
import { profileHtml, rhythmHtml, wireCharts } from './charts.js';
import { MAX_YAW } from './metrics.js';
import { whatIf } from './whatif.js';
import { workingSteps } from './runup.js';
import { coaching, coachShowable } from './coach.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (x, dp) => Number(x).toFixed(dp).replace('.', ',').replace(/^-/, '−');
const decimals = m => (m.unit === 'm' || m.unit === 'm/s' ? 2 : m.key === 'takeoffAngle' ? 1 : 0);
const withUnit = (m, s) => (m.unit === '°' ? `${s}°` : `${s} ${m.unit}`);
const value = (m, v) => withUnit(m, num(v, decimals(m)));
// the number with its unit a size down (the mockup's 133<small>ms</small>); degrees stay on the number
const valueSm = (m, s) => (m.unit === '°' ? `${s}°` : `${s}<small>${esc(m.unit)}</small>`);
const shown = m => m && m.status !== 'hidden' && m.value != null;
const scoreOf = jump => (typeof jump.score === 'number' ? jump.score : jump.score?.score ?? null);
const byKey = jump => Object.fromEntries((jump?.metrics ?? []).map(m => [m.key, m]));
const lower = t => t.charAt(0).toLocaleLowerCase('sk') + t.slice(1);
const isRunThrough = jump => jump?.kind === 'runthrough' || jump?.landingLost != null;

// A fold row remembers whether he left it open (the same store as the sprint screen: sprint-view.js
// foldOpen writes it on every toggle of a .v2 details[data-fold]).
function foldOpen(name) { try { return !!JSON.parse(localStorage.getItem('jump.v2folds') || '{}')[name]; } catch { return false; } }
const foldOf = el => el?.closest?.('details.fold') ?? null;
function setFold(el, title, small = '', has = true) {
  const d = foldOf(el); if (!d) return;
  if (!d.dataset.init) { d.dataset.init = '1'; d.open = foldOpen(d.dataset.fold); }
  d.hidden = !has;
  d.querySelector('summary').innerHTML = `${esc(title)}${small ? `<small>${esc(small)}</small>` : ''}`;
}

function rangeText(m) {
  const [lo, hi] = m.norm, dp = decimals(m);
  const joined = lo < 0 || hi < 0 ? `${num(lo, dp)} až ${num(hi, dp)}` : `${num(lo, dp)}–${num(hi, dp)}`;
  return withUnit(m, joined) + (m.runup ? ` · pre ${kroky(m.runup)}` : '');
}

function hiddenReason(m) {
  if (m.reason) return `${m.reason[0].toUpperCase()}${m.reason.slice(1)}${/[.!?]$/.test(m.reason) ? '' : '.'}`;
  if (Number.isFinite(m.yaw)) return `Kamera bola ${Math.round(m.yaw)}° od bočného pohľadu, limit je ${MAX_YAW}°.`;
  return 'Z tohto záberu sa to nedá spoľahlivo zmerať.';
}

// Outside its band by less than its own ± : not shown as outside.
function nearBand(m, pm) {
  if (pm == null || !Array.isArray(m.norm) || !Number.isFinite(m.value)) return false;
  const lo = Math.min(...m.norm), hi = Math.max(...m.norm), out = m.value < lo ? lo - m.value : m.value > hi ? m.value - hi : 0;
  return out > 0 && out < pm;
}
// One number against its band (the mockup's "Predposledný krok" rows): the name, the number, the
// finalists' range as a grey stretch with his value as a dot on it, and under it whose range it is.
// A row jumps the video to the frame the number was read on. An ungraded number has a hollow dot.
function metricRow(m, on) {
  if (!shown(m)) {
    return `<div class="r st-hidden" data-key="${esc(m.key)}"><div class="n"><span>${esc(m.label)}</span><b class="no">–</b></div><div class="c">${esc(hiddenReason(m))}</div></div>`;
  }
  // a number with its own ± (the two lowerings, a take-off read from the flight time): the ± stands by
  // the number, and a value outside its band by less than that is shown as on the band's edge, with no
  // target (display only: the score is coach.js's)
  const pm = Number.isFinite(m.pm) && m.pm > 0 ? m.pm : null, edge = nearBand(m, pm);
  const st = edge && m.status !== 'info' ? 'ok' : m.status;
  const off = m.target != null && st !== 'ok' && !m.range;
  const pre = (m.estimate || pm != null) && !m.range ? '≈ ' : '';
  const go = m.frame != null ? ` data-frame="${m.frame}"` : '';
  const v = m.range ? valueSm(m, `${num(m.range[0], 0)}–${num(m.range[1], 0)}`) : valueSm(m, num(m.value, decimals(m)));
  const pmText = pm != null && !m.range ? `<em>±${num(pm, pm >= 1 ? 0 : pm >= 0.1 ? 1 : 2)}</em>` : '';
  const how = [m.from === 'time' ? 'z času letu' : null, edge ? 'na hrane pásma, v presnosti merania' : null].filter(Boolean).map(t => ` · ${t}`).join('');
  return `<div class="r st-${st}${on ? ' on' : ''}" data-key="${esc(m.key)}"${go}>
    <div class="n"><span>${esc(m.label)}</span><b>${pre}${v}${pmText}${off ? `<i>→ ${value(m, m.target)}</i>` : ''}</b></div>
    ${m.noRef ? '' : bandHtml(m)}
    <div class="c">${normLine(m)}${how}${partsHtml(m)}</div>
    ${poseHtml(m)}
  </div>`;
}

// The band's source under the value. Not every band is the finalists' (legTD is Nemtsev's sub-elite
// jumpers, kneeTO one study), and an info-only metric says it isn't graded and why (audit 2026-11-24).
function normLine(m) {
  const why = m.why ? `nehodnotí sa: ${esc(m.why)}` : 'nehodnotí sa';
  if (m.status === 'info' && m.noRef) return `bez publikovanej normy, ${why}`;
  const src = m.ref ? `${esc(m.ref)}:` : 'finalisti';
  return `${src} ${rangeText(m)}${m.status === 'info' ? ` · ${why}` : ''}`;
}

// Where a lowering is read (2026-11-23, Stanley: „správnu pózu … a píš to tam presne“): the two poses,
// each a button to that frame, and what the range means.
function poseHtml(m) {
  if (!m.frames || !['hipDrop', 'comDropBoard'].includes(m.key)) return '';
  const [a, b] = m.frames, go = (f, t) => `<button class="pose-go" data-frame="${f}">${t} ▸</button>`;
  const where = m.key === 'hipDrop'
    ? `v póze, keď je ťažisko presne nad členkom stojnej nohy: ${go(a, '3. posledný krok')} → ${go(b, 'predposledný')}`
    : `od dotyku predposledného kroku po dotyk na doske: ${go(a, 'predposledný')} → ${go(b, 'doska')}`;
  return `<div class="c pose">Výška ťažiska nad zemou z celého tela (aj chodidla), ako v 3D štúdiách, ${where}.</div>`;
}

// Where a lowering comes from (2026-11-23, Stanley: „tie cm“): each part's share in cm, biggest first.
const PART_LABEL = { thigh: 'stehno', shank: 'predkolenie', foot: 'chodidlo', top: 'trup a ruky' };
function partsHtml(m) {
  if (!m.parts) return '';
  const bits = Object.entries(m.parts).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([k, v]) => `${PART_LABEL[k]} ${num(Math.round(v * 10) / 10 || 0, 1)}`);
  return ` · ${bits.join(' · ')}`;
}

// The finalists' range as a band and the athlete as a dot on it (design approved by Stanley,
// 2026-11-14): what is outside the norm shows at a glance.
function bandHtml(m) {
  if (!Array.isArray(m.norm) || !Number.isFinite(m.value)) return '';
  const [lo, hi] = m.norm, span = Math.abs(hi - lo) || 1, a = Math.min(lo, hi) - span * 0.6, b = Math.max(lo, hi) + span * 0.6;
  const at = v => Math.max(2, Math.min(98, ((v - a) / (b - a)) * 100));
  const l = at(Math.min(lo, hi)), w = at(Math.max(lo, hi)) - l;
  return `<div class="tr"><u style="left:${l.toFixed(1)}%;width:${w.toFixed(1)}%"></u><s${m.status === 'info' ? ' class="g"' : ''} style="left:${at(m.value).toFixed(1)}%"></s></div>`;
}

// The five phases as tiles: the score and a bar of it. The lowest one is the blue one (the mockup's
// "Let 76"); a tap picks the phase for the video, the moments and the numbers under it.
function tile(p, weak) {
  const s = p.score == null ? null : Math.round(p.score);
  return `<button class="phb${weak ? ' wk' : ''}" data-phase="${p.id}" aria-pressed="false">
    <i>${p.id === 'pen' ? 'Predposl.' : esc(p.label)}</i><b>${s ?? '–'}</b><u><s style="width:${s ?? 0}%"></s></u>${p.result ? '<small>výsledok</small>' : ''}
  </button>`;
}
function tilesHtml(phases) {
  const scored = phases.filter(p => p.score != null);
  const min = scored.length > 1 ? scored.reduce((b, p) => (p.score < b.score ? p : b), scored[0]) : null;
  const weak = min && Math.round(min.score) < 100 && scored.filter(p => Math.round(p.score) === Math.round(min.score)).length === 1 ? min.id : null;
  return phases.map(p => tile(p, p.id === weak)).join('');
}

// 1 krok, 2-4 kroky, 5+ krokov
const kroky = n => `${n} ${n === 1 ? 'krok' : n >= 2 && n <= 4 ? 'kroky' : 'krokov'}`;

// ---------- "Potvrď 3 údaje": the 1-11 m time, the run-up steps, the jump's length ----------
// Each is prefilled from the video and the athlete confirms it or types the real number over it
// (Stanley, 2026-11-12: "nech je predvyplnené a ja len potvrdím alebo zmením"; 2026-11-14: "musím vedieť
// potvrdiť aj rýchlosť alebo napísať a aj dĺžku"). One soft row says what is still open; a tap opens the
// three fields. Run-ups are even, at most 18, counted the way Stanley does: every contact from the mark
// to the board.
// c: the detected count (stepcount.js). r: { value, confirmed, from, expected, pb, judged, measured,
// split, videoSplit, videoDist, tapeFrom, tapeFix, runthrough, assumed }: assumed is jump.runupAssumed (the
// counted steps are only the working assumption); from says where the prefilled steps came
// from ('count', 'range', 'last' = the athlete's last confirmed run-up); expected: runup.js
// expectedDistance; split / measured the saved numbers (null = not yet confirmed), videoSplit /
// videoDist what the video read. open: the row stays open across a redraw.
const metres = x => `${num(x, 2)} m`;
export function runupHtml(c, r, { open = false } = {}) {
  const v = r?.value ?? null;
  const seenLine = c?.seen ? `Appka napočítala ${kroky(c.count)}.`
    : c?.count ? `${{ blind: 'Začiatok je príliš ďaleko na prečítanie', hole: 'Časť rozbehu v zábere chýba' }[c.why] ?? 'Štart nie je v zábere'}, vidno posledných ${kroky(c.count)}${c.range ? `, celý rozbeh ${c.range[0] === c.range[1] - 2 ? `${c.range[0]} alebo ${c.range[1]}` : `${c.range[0]} až ${c.range[1]}`}` : ''}.`
    : 'Appka kroky z videa nespočítala.';
  const fromLine = r?.confirmed ? '' : r?.from === 'last' ? ' Predvyplnené podľa posledného potvrdeného rozbehu.' : '';
  // the count the targets are worked at until he confirms (runup.js workingSteps): said plainly
  const ws = r?.confirmed ? null : workingSteps(r?.judged ?? null, c);
  const isAssumed = !r?.confirmed && ws?.steps != null && (r?.assumed ?? ws.assumed);
  const assumed = isAssumed ? `<p class="note"><b>Počítané z videa, potvrď.</b> Kým počet nepotvrdíš, ciele sa počítajú s ${ws.steps} krokmi, ktoré vidno na videu.</p>` : '';
  const sp = r?.split ?? r?.videoSplit ?? null, len = r?.measured ?? r?.videoDist ?? null;
  const rows = [
    { ok: r?.split != null, text: sp != null ? `1–11 m ${num(sp, 2)} s` : '1–11 m –' },
    { ok: !!r?.confirmed, text: v != null ? `${kroky(v)}${isAssumed ? ' z videa' : ''}` : 'kroky ?' },
    ...(r?.runthrough ? [] : [{ ok: r?.measured != null, text: len != null ? `dĺžka ${r?.measured == null ? '≈ ' : ''}${num(len, 2)} m` : 'dĺžka –' }]),
  ];
  const left = rows.filter(x => !x.ok).length;
  const title = left ? `Potvrď ${left} ${left === 1 ? 'údaj' : 'údaje'}` : 'Údaje potvrdené';
  return `<details class="conf" id="runup"${open ? ' open' : ''}>
    <summary><div><b>${title}</b><span>${rows.map(x => `<i>${x.text}${x.ok ? ' ✓' : ''}</i>`).join(' · ')}</span></div></summary>
    <div class="conf-in">
    ${splitRowHtml(r)}
    <div class="runup-row">
      <span class="runup-l">Rozbeh</span>
      <button class="runup-step" data-runup="-2" aria-label="O 2 kroky menej"${v != null && v <= 2 ? ' disabled' : ''}>−</button>
      <b class="runup-n">${v ?? '?'}</b><span class="runup-u">${v == null ? 'krokov' : kroky(v).split(' ')[1]}</span>
      <button class="runup-step" data-runup="2" aria-label="O 2 kroky viac"${v != null && v >= 18 ? ' disabled' : ''}>+</button>
      ${r?.confirmed ? '<span class="runup-ok">✓ potvrdené</span>' : `<button class="btn small primary" data-runup="ok"${v == null ? ' disabled' : ''}>Potvrdiť</button>`}
    </div>
    ${assumed}<p class="note">${seenLine}${fromLine} Počíta sa od značky po dosku vrátane.</p>
    ${r?.expected ? `<p class="note runup-exp">Tvoje PB ${metres(r.expected.pb)} prepočítané na ${kroky(r.expected.steps)}: okolo <b>${metres(r.expected.mid)}</b> (${num(r.expected.lo, 2)}–${num(r.expected.hi, 2)} m), ${Math.round(r.expected.pct * 100)} %.${r.judged === r.value ? ' Uhol odrazu, koleno a rýchlosti sú posudzované pre tento rozbeh.' : ' Po potvrdení sa uhol odrazu, koleno a rýchlosti posúdia pre tento rozbeh.'}</p>`
      : v >= 6 && v < 18 && !(r?.pb > 0) ? '<p class="note runup-exp">Zapíš PB v Progrese a appka povie, koľko meria tvoje PB prepočítané na tento rozbeh.</p>' : ''}
    ${lengthRowHtml(r)}
    </div>
  </details>`;
}

const same = (a, b) => a != null && b != null && Math.abs(a - b) < 0.005;
const okBtn = (done, attr) => (done ? '<span class="runup-ok">✓ potvrdené</span>' : `<button class="btn small primary" ${attr}>Potvrdiť</button>`);
function splitRowHtml(r) {
  const saved = r?.split ?? null, video = r?.videoSplit ?? null, v = saved ?? video;
  const note = saved != null ? (same(saved, video) ? 'Potvrdené z videa.' : 'Zapísané z Freelapu.')
    : video != null ? 'Z videa. Potvrď ho, alebo prepíš časom z Freelapu.' : 'Video tento čas neurčilo. Zapíš ho z Freelapu.';
  return `<div class="conf-row"><span class="runup-l">Čas 1–11 m</span>
      <input data-split type="text" inputmode="decimal" autocomplete="off" placeholder="napr. 1,10" value="${v != null ? num(v, 2) : ''}"><span class="runup-u">s</span>
      ${okBtn(saved != null, 'data-split-ok')}</div>
    <p class="note">${note}</p>`;
}
// The tape also corrects the video's metres (jump.js tapeFix): the line under the row says by how
// much, or why not.
function lengthRowHtml(r) {
  const saved = r?.measured ?? null, video = r?.videoDist ?? null, v = saved ?? video, from = r?.tapeFrom;
  const where = from === 'toe' ? 'od odrazovej špičky' : from === 'board' ? 'od čiary dosky' : 'odhad z videa';
  const tf = r?.tapeFix, pct = k => `${k > 1 ? '+' : '−'}${num(Math.abs((k - 1) * 100), 1)} %`;
  const fixLine = saved == null || !tf || same(saved, video) ? ''
    : tf.applied ? ` Rýchlosť v lete spresnená o ${pct(tf.kFlight ?? tf.k)}: nad pieskom nie sú čiary dráhy, rozbeh a kroky ostávajú.`
    : tf.tooFar ? ` Video ukázalo ${metres(tf.video)}, rozdiel ${pct(tf.k)} je priveľký na chybu mierky. Asi je zle prečítaná stopa v piesku, nič som neprepočítal.` : '';
  const note = saved != null ? (same(saved, video) ? `Potvrdené z videa, ${where}.` : `Zapísané z pásma, ${where}.${fixLine}`)
    : video != null ? `Z videa, ${where}. Potvrď, alebo prepíš dĺžkou z pásma.` : 'Video dĺžku neurčilo. Zapíš ju z pásma.';
  const chips = from ? `<div class="filt conf-from"><button data-tape-from="toe" class="${from === 'toe' ? 'on' : ''}">od špičky</button><button data-tape-from="board" class="${from === 'board' ? 'on' : ''}">od dosky</button></div>` : '';
  return `<div class="conf-row"><span class="runup-l">Dĺžka skoku</span>
      <input data-measured type="text" inputmode="decimal" autocomplete="off" placeholder="napr. 6,50" value="${v != null ? num(v, 2) : ''}"><span class="runup-u">m</span>
      ${okBtn(saved != null, 'data-measured-ok')}</div>
    ${chips}<p class="note">${note}</p>`;
}

// ---------- "Rýchlosť": the fold with the 1-11 m time, the take-off speed and what the board took ----------
// The 1-11 m tile: the confirmed or typed time once there is one, else the video's.
const tileV = (label, big, sub = '', id = '') => `<div class="t"${id ? ` id="${id}"` : ''}><i>${label}</i><b>${big}</b>${sub ? `<em>${sub}</em>` : ''}</div>`;
const speedTile = (label, m, sub = '', id = '') => tileV(label, shown(m) ? `${num(Math.abs(m.value), decimals(m))}<small>${esc(m.unit)}</small>` : '–', sub, id);
export function firstCellHtml(s, ru) {
  const t = ru?.split ?? s?.split1to11 ?? null;
  if (t == null) return speedTile('Do odrazu', s?.last, '', 'sp-first');
  const typed = ru?.split != null && !same(ru.split, s?.split1to11);
  const big = `${num(t, 2)}<small>s</small>`;
  // a Freelap time: its speed under it, the only speed shown
  if (s?.freelap > 0) return tileV('1–11 m', big, `Freelap · ${num(s.freelap, 2)} m/s`, 'sp-first');
  return tileV('1–11 m', big, typed ? 'z Freelapu' : shown(s?.last) ? `posledný krok ${value(s.last, Math.abs(s.last.value))}` : '', 'sp-first');
}

function speedHtml(s, ru) {
  if (!s) return '<p class="note">Z tohto záberu sa rýchlosť nedá odhadnúť.</p>';
  // The percentage survives a bad metre scale: it is a ratio of two speeds.
  const pctText = s.lossPct == null ? null : `${num(Math.abs(s.lossPct), 0)} %`;
  const loss = shown(s.loss)
    ? `<div class="t w"><div><i>Strata na doske</i><b>${num(Math.abs(s.loss.value), 2)}<small>m/s</small></b></div><div><i>z rýchlosti</i><b>${pctText ?? '–'}</b></div></div>`
    : `<div class="t w"><div><i>Strata na doske</i><b>${pctText ?? '–'}</b></div><div></div></div>`;
  const hiddenOne = [s.last, s.takeoff, s.loss].find(m => m && !shown(m));
  const sec = v => `${num(v, 2)} s`;
  const halves = s.split6to11 != null && s.split1to6 != null
    ? `<p class="note">11–6 m: <b>${sec(s.split6to11)}</b> · 6–1 m: <b>${sec(s.split1to6)}</b>${s.split1to6 > s.split6to11 * 1.02 ? ` · posledných 5 m o ${num((s.split1to6 / s.split6to11 - 1) * 100, 0)} % pomalšie` : ''}</p>` : '';
  const split2 = (s.split11to21 != null ? `<p class="note">11–21 m: <b>${sec(s.split11to21)}</b></p>` : '') + halves;
  const jumpLine = s.jumpFromToe != null ? `<p class="note">Skok od odrazovej špičky po prvú stopu v piesku: <b>${num(s.jumpFromToe, 2)} m</b></p>` : '';
  return `<div class="tiles">${firstCellHtml(s, ru)}${speedTile('Odraz', s.takeoff)}${loss}</div>${split2}${jumpLine}
    ${hiddenOne ? `<p class="note">${esc(hiddenReason(hiddenOne))}</p>` : ''}
    <details class="inote"><summary>Istota: ${esc(s.sure)}. Ťukni pre viac.</summary><div><p>${esc(s.note)}</p></div></details>`;
}

// ---------- "Rytmus rozbehu" ----------
// Every run-up step's time, from the counted contacts: shortening steps into the board, and a
// longer last one, show without reading a table.
function rhythmBars(c, fps) {
  const f = c?.contacts?.map(x => x.frame).filter(Number.isFinite);
  if (!(f?.length >= 4) || !(fps > 0)) return '';
  const t = f.slice(1).map((x, i) => (x - f[i]) / fps), lo = Math.min(...t) * 0.85, hi = Math.max(...t);
  const bars = t.map((v, i) => `<div><i style="height:${(12 + ((v - lo) / (hi - lo || 1)) * 52).toFixed(0)}px"${i === t.length - 1 ? ' class="last"' : ''}></i><small>${i + 2}</small></div>`).join('');
  const n2 = v => num(v, 2);
  return `<div class="rhythm"><span class="rhythm-l">Čas každého kroku rozbehu</span><div class="rhythm-bars">${bars}</div>
    <p class="note">Kroky ${n2(t[0])} → ${n2(Math.min(...t.slice(-3, -1)))} s, posledný do dosky ${n2(t.at(-1))} s.</p></div>`;
}

// ---------- "Posledné tri dotyky" ----------
// The last three foot contacts, named the way the coach says it (3rd-last, penultimate, take-off), in
// the grouped table of the sprint screen's "Každý krok": the step (its length, the time on the ground and
// in the air after it) and the speed with where the foot lands and leaves. A row jumps the video there.
const f0 = (v, dp) => (Number.isFinite(v) ? num(v, dp) : '<span class="d">–</span>');
// A run-up step's length. First the reading by the instants the body is over each toe (jump.runupSteps,
// steplen.js: it repeats to about a centimetre and carries its own ±), then the runway's toe-to-toe
// (jump.steps), which is an estimate for the step before the penultimate. id: 'pen' the last step,
// 'third' the one before it. A length known worse than ±0,15 m is not shown. → { v, pm, est } or null.
const PM_MAX = 0.15;
const lenOk = s => Number.isFinite(s?.length) && !s.gap && !(s.pm > PM_MAX);
function stepLen(jump, id) {
  const R = jump.runupSteps, r = R?.steps?.find(s => s.id === id), old = jump.steps?.find(s => s.id === id);
  if (r && (Number.isFinite(r.length) || r.gap)) return lenOk(r) ? { v: r.length, pm: r.pm ?? null, est: !!R.est, instants: true } : null;
  return Number.isFinite(old?.length) ? { v: old.length, pm: null, est: id === 'third', instants: false } : null;
}
// "±0,07 m" or "±0,04–0,07 m" over the lengths shown
function pmText(list) {
  const p = list.filter(x => Number.isFinite(x) && x > 0).map(x => Math.round(x * 100) / 100);
  if (!p.length) return null;
  const a = Math.min(...p), b = Math.max(...p);
  return a === b ? `±${num(a, 2)} m` : `±${num(a, 2)}–${num(b, 2)} m`;
}
// The profile chart (charts.js) captions each step with this length (one step, one length on the screen).
const profileLengths = jump => ({ third: stepLen(jump, 'third'), pen: stepLen(jump, 'pen') });
const REF_TEXT = { freelap2: 'pri rýchlosti z dvoch úsekov Freelapu', freelap: 'pri rýchlosti z času 1–11 m', body: 'pri rýchlosti z videa', board: 'pri rýchlosti z videa' };
function stepsHtml(jump) {
  const steps = jump.steps;
  if (!steps?.length) return '';
  const name = { third: '3. od konca', pen: 'predposl.', take: 'odraz' };
  const rows = ['third', 'pen', 'take'].map(id => steps.find(s => s.id === id)).filter(Boolean);
  const fl = byKey(jump).flight, jumpFlight = shown(fl) ? fl.value : NaN;
  const far = s => (s.id === 'third' ? '≈ ' : '');
  const cm = (s, v) => (s.id === 'third' || !Number.isFinite(v) ? '<span class="d">–</span>' : num(v * 100, 0));
  const lens = Object.fromEntries(rows.map(s => [s.id, s.id === 'take' ? null : stepLen(jump, s.id)]));
  const L = Object.values(lens).filter(Boolean), instants = L.some(x => x.instants), pm = pmText(L.map(x => x.pm));
  const len = s => (lens[s.id] ? `${lens[s.id].est ? '≈ ' : ''}${num(lens[s.id].v, 2)}` : '<span class="d">–</span>');
  const tr = s => `<tr${s.td != null ? ` data-frame="${s.td}"` : ''}><td>${name[s.id]}</td>
    <td class="k">${len(s)}</td><td>${f0(s.contactMs, 0)}</td><td>${f0(s.id === 'take' ? jumpFlight : s.flightMs, 0)}</td><td class="gap"></td>
    <td class="k">${Number.isFinite(s.speed) ? far(s) : ''}${f0(s.speed, 1)}</td><td>${cm(s, s.tdDist)}</td><td>${cm(s, s.toDist)}</td></tr>`;
  const lowering = jump.lowering, low = lowering && [
    Number.isFinite(lowering.intoPen) && `do predposledného <b>${num(lowering.intoPen, 1)} cm</b> (dotyk 3. od konca → dotyk predposledného)`,
    Number.isFinite(lowering.intoBoard) && `do odrazu <b>${num(lowering.intoBoard, 1)} cm</b> (odlepenie z predposledného → najnižší bod na doske, ako World Athletics)`,
  ].filter(Boolean);
  return `<h2 class="h">${rows.length === 3 ? 'Posledné tri dotyky' : 'Posledné dotyky'} <small>zem a let v ms</small></h2>
    <table class="gt sk3"><colgroup><col style="width:70px"><col style="width:62px"><col style="width:36px"><col style="width:36px"><col style="width:12px"><col style="width:50px"><col style="width:44px"><col style="width:48px"></colgroup>
      <tr><th></th><th class="g" colspan="3">Krok</th><th class="gap"></th><th class="g" colspan="3">Rýchlosť a poloha</th></tr>
      <tr><th>dotyk</th><th>krok m</th><th>zem</th><th>let</th><th class="gap"></th><th>m/s</th><th>došľap</th><th>ťažisko</th></tr>
      ${rows.map(tr).join('')}
    </table>
    <details class="inote"><summary>Došľap a ťažisko v cm: chodidlo pred ťažiskom pri dopade, ťažisko pred chodidlom pri odlepení. Ťukni pre viac.</summary><div>
      <p>${instants
        ? `Krok je dĺžka od špičky po špičku ďalšieho dotyku: dráha tela od chvíle, keď je nad jednou špičkou, po chvíľu nad ďalšou, ${REF_TEXT[jump.runupSteps?.ref] ?? 'pri rýchlosti rozbehu'}.${pm ? ` Dĺžka je presná na ${pm}` : ''}${pm ? (jump.runupSteps?.lrPm > 0 ? `, rozdiel ľavá a pravá na ±${Math.round(jump.runupSteps.lrPm * 100)} cm (uhol pohľadu kamery).` : '.') : ''}${L.some(x => x.est) ? ' ≈ pri dĺžke: rýchlosť je odhad z videa.' : ''}`
        : 'Krok je dĺžka od špičky po špičku ďalšieho dotyku. ≈ pri 3. kroku od konca: je ďaleko od dosky, dĺžka asi ±0,15 m.'}
        Zem je čas na zemi, let čas od odlepenia jednej nohy po dotyk druhej. Pri odraze je let celý let skoku.</p>
      <p>Rýchlosť je rýchlosť ťažiska v tom istom úseku, pri 3. kroku od konca asi ±0,3 m/s (≈). Došľap je päta pred ťažiskom pri dotyku; pri 3. kroku od konca sa neukazuje, lebo je ďaleko od dosky. Časy sú presné na snímku.</p>
      ${low?.length ? `<p>Zníženie ťažiska: ${low.join('; ')}. Publikované hodnoty sú 1–9 cm a chyba merania aj v laboratóriu je okolo 3 cm.</p>` : ''}
      <p>Ťukni na riadok a video skočí na ten dotyk.</p>
    </div></details>`;
}
// ---------- "Kroky rozbehu": every run-up step the clip shows ----------
// One row a step, in the order run, counted from the board (1 = the step onto the board), each with the
// foot it leaves from exactly as read (never evened out), in the grouped table: the step (length, ground,
// air) and its rhythm (time from the body over one toe to over the next, steps a second). A length is
// shown only where it is known to ±0,15 m or better; "≈" when the speed behind it is the video's.
function runStepsHtml(jump) {
  const R = jump.runupSteps, S = R?.steps;
  if (!(S?.length >= 2)) return '';
  const d = '<span class="d">–</span>', foot = f => (f === 'l' ? 'Ľ' : f === 'r' ? 'P' : '–');
  const len = s => (lenOk(s) ? `${R.est ? '≈ ' : ''}${num(s.length, 2)}` : d);
  const ms = s => (Number.isFinite(s.stepMs) ? s.stepMs : s.gap ? NaN : s.tdStepMs);
  const tr = s => `<tr${s.td != null ? ` data-frame="${s.td}"` : ''}><td>${s.n}</td><td>${foot(s.foot)}</td>
    <td class="k">${len(s)}</td><td>${f0(s.contactMs, 0)}</td><td>${s.gap ? d : f0(s.flightMs, 0)}</td><td class="gap"></td>
    <td class="k">${f0(ms(s), 0)}</td><td>${Number.isFinite(ms(s)) ? num(1000 / ms(s), 1) : d}</td></tr>`;
  const shownLen = S.filter(lenOk), pm = pmText(shownLen.map(s => s.pm)), gaps = S.some(s => s.gap);
  return `<table class="gt sk3 run"><colgroup><col style="width:40px"><col style="width:40px"><col style="width:64px"><col style="width:44px"><col style="width:44px"><col style="width:14px"><col style="width:58px"><col style="width:54px"></colgroup>
      <tr><th></th><th></th><th class="g" colspan="3">Krok</th><th class="gap"></th><th class="g" colspan="2">Rytmus</th></tr>
      <tr><th>krok</th><th>noha</th><th>dĺžka m</th><th>zem</th><th>let</th><th class="gap"></th><th>krok ms</th><th>kr/s</th></tr>
      ${S.map(tr).join('')}
    </table>
    <details class="inote"><summary>Krok 1 je posledný krok na dosku, noha je tá, z ktorej krok vychádza. Ťukni pre viac.</summary><div>
      <p>Dĺžka je dráha tela od chvíle, keď je nad jednou špičkou, po chvíľu nad ďalšou, ${REF_TEXT[R.ref] ?? 'pri rýchlosti rozbehu'}.${pm ? ` Presnosť ${pm}.${R.lrPm > 0 ? ` Rozdiel ľavá a pravá je presný len na ±${Math.round(R.lrPm * 100)} cm: posúva ho uhol pohľadu kamery, ktorý sa z jedného skoku nedá zmerať.` : ''}` : ''}${R.est ? ' ≈: rýchlosť je odhad z videa, s časom z Freelapu sa dĺžky spresnia.' : ''}</p>
      ${shownLen.length < S.length ? `<p>Dĺžka je len pri krokoch, kde ju vieme na ±0,15 m alebo lepšie${R.ref === 'freelap' || R.ref === 'freelap2' ? ': v úseku, ktorý meral Freelap' : ': bez Freelapu pri posledných troch'}.${gaps ? ' Kde medzi dvoma dotykmi jeden chýba, dĺžka ani let sa neukazujú.' : ''}</p>` : ''}
      ${R.footOdd ? '<p>V tomto zázname vyšiel odraz z druhej nohy, než z ktorej skáčeš. Ľavá a pravá sú tu zrejme zamenené, alebo je odraz o jeden dotyk inde: dĺžky ber ako približné.</p>' : ''}
      <p>Zem a let sú v ms. Krok ms je čas od tela nad jednou špičkou po telo nad ďalšou; kr/s je z neho. Ťukni na riadok a video skočí na ten dotyk.</p>
    </div></details>`;
}
const runStepsCount = jump => jump.runupSteps?.steps?.length ?? 0;

// What happens between the contacts (the rhythm numbers of the old "Medzi dotykmi" table): the step's
// rate, its time from touchdown to touchdown and the flight against the contact before it.
function gapsHtml(steps) {
  const order = ['third', 'pen', 'take'].map(id => steps?.find(s => s.id === id)).filter(Boolean);
  const gaps = order.slice(0, -1).filter(a => Number.isFinite(a.freqHz) || Number.isFinite(a.flightRatio));
  if (!gaps.length) return '';
  const short = { third: '3. od konca', pen: 'predposl.', take: 'odraz' };
  const next = a => order[order.indexOf(a) + 1];
  return `<h3 class="sub-h">Medzi dotykmi <small>krok v ms</small></h3>
    <table class="gt wide1"><tr><th>úsek</th><th>kr/s</th><th>krok</th><th>let ÷ kontakt</th></tr>
    ${gaps.map(a => `<tr data-frame="${a.td}"><td>${short[a.id]} → ${short[next(a).id]}</td><td class="k">${f0(a.freqHz, 1)}</td><td>${f0(a.stepMs, 0)}</td><td>${f0(a.flightRatio, 2)}</td></tr>`).join('')}
    </table>
    <p class="note">Krok je čas od dotyku po ďalší dotyk. Riadok predposl. → odraz je let do dosky.</p>`;
}

// ---------- "Rada trénera": the written coaching ----------
function fixHtml(f, first) {
  return `<article class="fix${first ? ' first' : ''}">
    ${first ? '<div class="tag">Na ďalší rozbeh</div>' : ''}
    ${first && f.cue ? `<p class="q">„${esc(f.cue)}“</p>` : ''}
    <h3>${esc(f.title)}</h3>
    <p>${esc(f.body)}</p>
    <details class="inote"><summary>Prečo</summary><div><p>${esc(f.why)}</p></div></details>
    <button class="linkish" data-go-phase="${esc(f.phase)}" data-go-metric="${esc(f.metricKey ?? '')}">Pozrieť v zázname ›</button>
  </article>`;
}
function coachHtml(c) {
  if (!c) return '';
  const fixes = c.fixes ?? [];
  return `${c.take ? `<p class="take">${esc(c.take)}</p>` : ''}
    ${fixes[0] ? fixHtml(fixes[0], true) : '<p class="note">Všetko je v rozsahu. Na ďalší skok nič nemeň.</p>'}
    ${fixes.length > 1 ? `<h3 class="sub-h">Potom</h3>${fixes.slice(1).map(f => fixHtml(f, false)).join('')}` : ''}`;
}
const COACH_WAIT = '<p class="note">Koučing sa ešte píše…</p>';
// A stored text is shown only while it still fits the screen (coach.js coachShowable): a fix built on a
// metric the app no longer shows, or a title that names the fault (2026-12-04: „Predposledný ide príliš
// hlboko"), gives way to the template coach from today's numbers. The stored text itself is left as it is.
export function coachFor(coach, jump, sex = 'male', name = '') {
  if (!coach || coachShowable(coach, jump?.metrics ?? [])) return coach;
  return coaching(jump?.metrics ?? [], sex, { name: name || undefined });
}
// The strong point under the blue card; while the server still writes, the row says so.
function strongHtml(coach, awaiting) {
  if (awaiting) return '<div class="info"><span>i</span><div>Koučing sa ešte píše…</div></div>';
  return coach?.strength ? `<div class="plus"><span>↑</span><div><b>Silná stránka:</b> ${esc(lower(coach.strength))}</div></div>` : '';
}

// ---------- "Všetky čísla" ----------
// What the one score is made of (coach.js unifiedScore): the jump's result against its expectation and the
// technique, each with what it rests on; a half that could not be judged says why.
const BASIS = { 'speed-own': n => `podľa tvojej rýchlosti a ${n} skokov`, own: n => `oproti tvojim ${n} skokom`, population: () => 'podľa rýchlosti, orientačne' };
const WORD = s => (s == null ? '' : s >= 85 ? 'výborná' : s >= 70 ? 'dobrá' : s >= 55 ? 'priemerná' : 'slabá');
function scoreParts(sc) {
  if (!sc || typeof sc !== 'object' || (sc.technique === undefined && sc.outcome === undefined)) return '';   // a score not split yet (before app.js scoreJump)
  const o = sc.outcome, t = sc.technique;
  const res = o ? `<p class="note">Výsledok <b>${Math.round(o.score)}</b> · let ${num(o.T, 2)} s, čakané ${num(o.Texp, 2)} (${BASIS[o.basis](o.n)})</p>`
    : '<p class="note">Výsledok bez hodnotenia: chýba čas letu alebo porovnanie</p>';
  const tec = t != null ? `<p class="note">Technika <b>${Math.round(t)}</b> · z ${sc.graded ?? '?'} čísel</p>`
    : '<p class="note">Technika bez hodnotenia: málo zmeraných čísel</p>';
  return res + tec;
}
function allNumbers(jump) {
  const seen = new Set(), s = scoreOf(jump);
  const group = (title, rows) => (rows.length ? `<h3 class="sub-h">${esc(title)}</h3><div class="nb">${rows.map(m => metricRow(m)).join('')}</div>` : '');
  const byPhase = (jump.phases ?? []).map(p => {
    p.metrics.forEach(m => seen.add(m.key));
    return group(p.label, p.metrics);
  }).join('');
  const score = `<h3 class="sub-h">Skóre skoku${s == null ? '' : ` <small>${Math.round(s)} zo 100 · ${WORD(s)}</small>`}</h3>${scoreParts(jump.score)}`;
  return score + byPhase + group('Ostatné', (jump.metrics ?? []).filter(m => !seen.has(m.key)));
}
const countNumbers = jump => (jump.metrics ?? []).filter(shown).length;

// ---------- the head: the distance and the score ----------
// The big number is the jump: the tape when he typed it, else the video's estimate with "≈". A
// run-through has no distance, so its 1-11 m time stands there. The ring is the one score; what it is
// made of is the line under it (and in full in "Všetky čísla").
function headHtml(jump, s, runup) {
  const by = byKey(jump), rt = isRunThrough(jump);
  const est = shown(by.estDistance) ? by.estDistance.value : null, tape = jump.measured ?? runup?.measured ?? null;
  const dist = rt ? null : tape ?? est;
  const video = jump.speed?.split1to11 ?? null, split = runup?.split ?? jump.split ?? video;
  const typed = split != null && !same(split, video);
  const flight = shown(by.flight) ? by.flight.value / 1000 : null, sc = jump.score;
  const big = dist != null ? `${tape == null ? '<sup>≈</sup>' : ''}${num(dist, 2)}<small>m</small>`
    : split != null ? `${num(split, 2)}<small>s</small>` : '–';
  const time = split != null ? `1–11 m ${typed ? 'z Freelapu' : 'z videa'}` : null;
  const bits = [
    rt ? (jump.landingLost != null ? 'dopad sa nedal prečítať' : 'prebeh bez doskoku') : null,
    !rt && tape != null ? `z pásma${est != null && !same(est, tape) ? ` · video ≈ ${num(est, 2)} m` : ''}` : null,
    !rt && dist == null ? 'dĺžka sa z videa nezmerala' : null,
    dist == null ? time : null,
    sc?.technique != null ? `Technika ${Math.round(sc.technique)}` : null,
    sc?.outcome ? `Výsledok ${Math.round(sc.outcome.score)}` : null,
    dist != null && split != null ? `1–11 m za ${num(split, 2)} s` : null,
    flight != null ? `let ${num(flight, 2)} s` : null,
  ].filter(Boolean);
  const pct = s == null ? 0 : Math.max(0, Math.min(100, s));
  return `<div class="hero"><div class="big m">${big}</div>
      <div class="ring" role="img" aria-label="Skóre skoku ${s == null ? 'bez hodnotenia' : `${Math.round(s)} zo 100, ${WORD(s)}`}" style="background:conic-gradient(var(--text) 0 ${pct.toFixed(1)}%, var(--line) 0)"><div><span><b>${s == null ? '–' : Math.round(s)}</b><small>zo 100</small></span></div></div></div>
    <div class="sub">${bits.join(' · ')}</div>`;
}

// ---------- the jump as a picture ----------
// The last three contacts, the steps between them, the flight and the landing on one line of ground.
// Lengths along the ground are to scale (the step lengths against the jump); the height of the arcs is
// not, it only says "a step" and "the flight". A run-through's flight fades out: it has no landing.
function pictureSvg(jump, runup) {
  const st = id => jump.steps?.find(s => s.id === id) ?? null, take = st('take');
  if (!take) return '';
  // each contact with the length of the step that follows it (stepLen: the new reading first)
  const withLen = id => { const s = st(id), l = s ? stepLen(jump, id) : null; return l && l.v > 0.4 && l.v < 3.6 ? { ...s, length: l.v, est: l.est } : null; };
  const pen = withLen('pen'), third = pen ? withLen('third') : null;
  const chain = [third, pen].filter(Boolean);
  const by = byKey(jump), rt = isRunThrough(jump);
  const est = shown(by.estDistance) ? by.estDistance.value : null, tape = jump.measured ?? runup?.measured ?? null;
  const dist = rt ? null : tape ?? est, flight = shown(by.flight) ? by.flight.value / 1000 : null;
  const span = dist ?? (rt ? 2.6 : 5);
  const W = 358, H = 158, g = 104, x0 = 30, m = (W - x0 - 14) / (chain.reduce((a, s) => a + s.length, 0) + span);
  const xs = []; let x = x0;
  for (const s of chain) { xs.push(x); x += s.length * m; }
  const x1 = x, xl = x1 + span * m, f = v => v.toFixed(1);
  const BLUE = '#2b59ff', INK = '#0b0b0c';
  let o = `<rect x="0" y="${g}" width="${W}" height="3" rx="1.5" fill="${INK}"/>`;
  // the flight
  if (dist != null) {
    o += `<path d="M${f(x1)} ${g - 4} Q${f((x1 + xl) / 2)} ${g - 150} ${f(xl)} ${g - 2}" fill="none" stroke="${BLUE}" stroke-width="2.6" stroke-dasharray="1 7" stroke-linecap="round"/>`;
    if (flight != null) o += `<text x="${f((x1 + xl) / 2)}" y="18" text-anchor="middle" font-size="11.5" font-weight="700" fill="${BLUE}">let ${num(flight, 2)} s</text>`;
  } else {
    o += `<defs><linearGradient id="sk-fade" gradientUnits="userSpaceOnUse" x1="${f(x1)}" y1="0" x2="${f(xl)}" y2="0"><stop offset="0" stop-color="${BLUE}"/><stop offset=".85" stop-color="${BLUE}" stop-opacity="0"/></linearGradient></defs>
      <path d="M${f(x1)} ${g - 4} Q${f(x1 + (xl - x1) * 0.55)} ${g - 78} ${f(xl)} ${g - 46}" fill="none" stroke="url(#sk-fade)" stroke-width="2.6" stroke-dasharray="1 7" stroke-linecap="round"/>
      <text x="${W - 4}" y="${g + 48}" text-anchor="end" font-size="10.5" font-weight="700" fill="#8b8b90">${rt ? (jump.landingLost != null ? 'dopad neprečítaný' : 'prebeh, bez doskoku') : 'dĺžka nezmeraná'}</text>`;
  }
  // the steps between the contacts
  chain.forEach((s, k) => {
    const a = xs[k], b = xs[k + 1] ?? x1;
    o += `<path d="M${f(a)} ${g - 4} Q${f((a + b) / 2)} ${g - 34} ${f(b)} ${g - 4}" fill="none" stroke="#b9b9bf" stroke-width="1.6" stroke-dasharray="1 5" stroke-linecap="round"/>
      <text x="${f((a + b) / 2)}" y="${g - 27}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${INK}">${s.est ? '≈ ' : ''}${num(s.length, 2)} m</text>`;
  });
  // the contacts: time on the ground and the name; the take-off is the blue one
  const tight = chain.length && (xs[1] ?? x1) - xs[0] < 50;
  const name = { third: tight ? '3.' : '3. od konca', pen: 'predposl.', take: 'odraz' };
  [...chain, take].forEach((s, k) => {
    const cx = k < chain.length ? xs[k] : x1;
    o += `<rect x="${f(cx - 7)}" y="${g - 4}" width="14" height="8" rx="4" fill="${s.id === 'take' ? BLUE : INK}"/>
      ${Number.isFinite(s.contactMs) ? `<text x="${f(cx)}" y="${g + 21}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${INK}">${Math.round(s.contactMs)} ms</text>` : ''}
      <text x="${f(cx)}" y="${g + 34}" text-anchor="middle" font-size="9.5" fill="#8b8b90">${name[s.id]}</text>`;
  });
  if (dist != null) {
    o += `<circle cx="${f(xl)}" cy="${g + 1}" r="6" fill="#fff" stroke="${BLUE}" stroke-width="3"/>
      <path d="M${f(x1)} ${g + 44}H${f(xl)}M${f(x1)} ${g + 39}v10M${f(xl)} ${g + 39}v10" stroke="#c8c8cd" stroke-width="1.4" fill="none"/>
      <text x="${f((x1 + xl) / 2)}" y="${g + 30}" text-anchor="middle" font-size="19" font-weight="800" letter-spacing="-.4" fill="${INK}">${tape == null ? '≈ ' : ''}${num(dist, 2)} m</text>`;
  }
  const label = `Skok: ${[...chain, take].map(s => `${name[s.id]} ${Number.isFinite(s.contactMs) ? `${Math.round(s.contactMs)} ms` : ''}`).join(', ')}${flight != null ? `, let ${num(flight, 2)} s` : ''}${dist != null ? `, dĺžka ${num(dist, 2)} m` : ''}`;
  // a finger over the picture: each contact with its ground time and the step after it, then the landing
  const pts = [...chain, take].map((s, k) => {
    const cx = k < chain.length ? xs[k] : x1;
    return { x: cx, ys: [g], lines: [name[s.id] === '3.' ? '3. od konca' : name[s.id] === 'predposl.' ? 'predposledný' : name[s.id],
      ...(Number.isFinite(s.contactMs) ? [`zem ${Math.round(s.contactMs)} ms`] : []),
      ...(k < chain.length ? [`krok ${s.est ? '≈ ' : ''}${num(s.length, 2)} m`] : flight != null ? [`let ${num(flight, 2)} s`] : [])] };
  });
  if (dist != null) pts.push({ x: xl, ys: [g], lines: ['dopad', `${tape == null ? '≈ ' : ''}${num(dist, 2)} m${tape != null ? ' z pásma' : ''}`] });
  return `<svg class="jump-pic" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"${scrubAttr(pts)}>${o}</svg>`;
}

// ---------- the blue card: what this jump can still give ----------
// Stanley, 2026-12-03, on the mockup's card ("Rozbeh 1,07 s / Skok ≈ 6,81 m"): "akoby som mal limit a 7 m
// neskočím". So no single total and never a "from a full run-up" number: the three levers of whatif.js
// side by side, each a row with what it is, now → target and its own centimetres. The one worth the most
// stands first with its tag. Speed is the 1-11 m time. A lever with nothing to aim at, or with no
// centimetres, says why in its own line. Under the rows: what it takes (no cue here: the cue is in
// "O koľko ďalej" and in the coach's advice).
const DP = { '°': 1, cm: 1, ms: 0, 'm/s': 2, m: 2, '%': 0, s: 2 };
const withU = (v, u) => `${num(v, DP[u] ?? 1)}${u === '°' ? '°' : u ? ` ${u}` : ''}`;
const cm1 = v => Math.round(v * 100);
// Centimetres of a band, a range only when it is wider than 2 cm (Stanley: "5-25 je priveľa"):
// "+14", "+14–18", "−3", and with every number's own sign when the band is below or across zero
// ("−16 až −12", "−4 až +12"; never "−16 až 12").
export function cmRange(g, signed = true) {
  const [a, b] = g.map(cm1).sort((x, y) => x - y), s = v => (signed && v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : `${v}`);
  if (b - a <= 2) return s(Math.round((a + b) / 2));
  return a >= 0 ? `${s(a)}–${b}` : `${s(a)} až ${s(b)}`;
}
export const cmText = (g, signed = true) => `${cmRange(g, signed)} cm`;

// In a run-through every lever's own note says "prebeh bez doskoku": the card says it once, under the rows.
const RT_NOTE = { speed: null, takeoff: 'v prebehu sa nehodnotí', landing: 'bez doskoku' };
function leverRow(L, tag, rt = false) {
  const asTime = L.id === 'speed' && L.time && L.label === 'Rozbeh 1–11 m';
  const now = asTime ? L.time.now : L.now, target = asTime ? L.time.target : L.target, unit = asTime ? 's' : L.unit;
  const dp = DP[unit] ?? 1, n = v => num(v, dp), u = unit === '°' ? '°' : `<small>${unit}</small>`;
  const moves = now != null && target != null && n(now) !== n(target);
  const nt = now == null ? '–' : moves ? `${n(now)} → ${n(target)}${u}` : `${n(now)}${u}`;
  // whatif.js time.typed: the 1-11 m time is Freelap's (typed or paired), not the video's
  const what = asTime ? `1–11 m ${L.time.typed ? 'z Freelapu' : 'z videa'}` : lower(L.label ?? '');
  const angle = L.with?.find(x => x.unit === '°');
  const why = moves && L.total ? [what, L.markText, angle ? `uhol ${num(angle.now, 1)}° → ${num(angle.target, 1)}°` : null]
    : rt ? [what, moves ? L.markText : null, RT_NOTE[L.id]]
    : [what, L.note ?? (moves ? L.markText : null)];
  return `<div class="lv${tag ? ' pick' : ''}">
      <div class="a">${tag ? '<u>teraz zlepšuj toto</u>' : ''}<i>${esc(L.title)}</i><span class="nt">${nt}</span></div>
      ${moves && L.total ? `<span class="tg${/[–a]/.test(cmRange(L.total)) ? ' rg' : ''}">${cmRange(L.total)}<small>cm</small></span>` : ''}
      <em>${why.filter(Boolean).map(esc).join(' · ')}</em>
    </div>`;
}
// "Čo treba": the picked change as a number to hit, then one sentence of where that number comes from.
function needText(wi) {
  const it = wi.items[0], L = wi.levers.find(l => l.pick);
  if (!it) return null;
  const own = (it.note ?? '').replace(wi.note ?? '\u0000', '').trim();
  if (L?.id === 'speed') {
    const t = L.time?.target != null && L.label === 'Rozbeh 1–11 m';
    return [`rýchlejšie do dosky, ${t ? `1–11 m za ${num(L.time.target, 2)} s` : `${num(L.target, 2)} m/s`}.`, own];
  }
  if (L?.id === 'takeoff' && L.unit === 'm/s') return [`odraz viac nahor, zvislá rýchlosť z dosky ${num(L.target, 2)} m/s.`, L.note ?? (L.markText ? `To je ${L.markText}.` : '')];
  if (L?.id === 'landing') return [`nohy ďalej dopredu pri doskoku, dosah ${num(L.target, 2)} m.`, L.markText ? `To je ${L.markText}.` : ''];
  const goal = it.numText ? '' : it.target != null ? `, ${lower(it.label)} ${withU(it.target, it.unit)}` : '';
  return [`${lower(it.title)}${goal}.`, it.numText ?? (it.now != null ? `Teraz ${withU(it.now, it.unit)}.` : '')];
}
function cardHtml(wi, jump, { coach = null } = {}) {
  if (!wi) return coach?.take ? `<div class="info"><span>i</span><div>${esc(coach.take)}</div></div>` : '';
  const pick = wi.levers.find(l => l.pick), rows = [pick, ...wi.levers.filter(l => l !== pick)].filter(Boolean);
  const rt = isRunThrough(jump), need = needText(wi)?.map(t => (rt ? (t ?? '').replace(/\s*Prebeh bez doskoku[^.]*\./, '').trim() : t));
  const once = rt ? 'Prebeh bez doskoku: centimetre sa nepočítajú.' : wi.note;
  const w = need ? `<p class="w"><b>Čo treba: ${esc(need[0])}</b>${need[1] ? ` ${esc(need[1])}` : ''}</p>`
    : coach?.take ? `<p class="w">${esc(coach.take)}</p>` : '';
  return `<section class="cue"><div class="l">${rt ? 'Čo sa dá z tohto prebehu' : 'Čo sa dá z tohto skoku'}</div>
    <div class="lvs">${rows.map(L => leverRow(L, L === pick, rt)).join('')}</div>
    ${w}${once ? `<p class="w${w ? ' w2' : ''}">${esc(once)}</p>` : ''}</section>`;
}

// ---------- "O koľko ďalej" (whatif.js) ----------
// One soft card per change, ranked by its centimetres (the first is the one thing to work on now): what
// changes and to what, then what moves with it as diverging bars (black adds, grey takes away, all cards
// on one scale), what is already inside the number, and the cue. Different changes are never summed.
export function whatIfHtml(w, { name = '', rt = false } = {}) {
  if (!w) return '';
  // a run-through: every note says so; it is said once, on top, and the cards keep only their own line
  const RT = /\s*Prebeh bez doskoku[^.]*\./g, own = t => (rt ? (t ?? '').replace(RT, '').trim() : t ?? '');
  const top = rt ? '<p class="note">Prebeh bez doskoku: centimetre sa nepočítajú. Zmeny sú zoradené podľa toho, čo meranie ukázalo.</p>' : '';
  const notes = (w.levers ?? []).filter(l => own(l.note) && !l.item).map(l => `<p class="note"><b>${esc(l.title)}:</b> ${esc(own(l.note))}</p>`).join('');
  if (!w.items.length) return `<p class="note">V tomto skoku je všetko, čo sa dá vyčísliť, na úrovni finalistov.</p>${notes}`;
  const HALF = 46, max = Math.max(1e-9, ...w.items.flatMap(x => x.effects.filter(e => e.cm).map(e => Math.abs((e.cm[0] + e.cm[1]) / 2))));
  const eff = e => {
    const v = (e.cm[0] + e.cm[1]) / 2, c = cm1(v), px = Math.max(3, Math.round((Math.abs(v) / max) * HALF));
    const zero = !cm1(e.cm[0]) && !cm1(e.cm[1]);
    return `<div class="rw"><div class="tx"><b>${esc(e.label)}</b><i>${esc(e.value)}</i></div>
      <div class="bar">${zero ? '' : `<u class="${c < 0 ? 'm' : 'p'}" style="width:${px}px"></u>`}</div><div class="cm${c < 0 ? ' neg' : ''}">${zero ? '0 cm' : cmText(e.cm)}</div></div>`;
  };
  const inside = list => {
    if (!list.length) return '';
    const t = list.map((e, i) => `${i ? lower(e.label) : e.label} ${e.value}`).join(' a ');
    return `<div class="gr">${esc(t)} ${list.length > 1 ? 'sú' : 'je'} už v tom čísle.</div>`;
  };
  const BASIS_NOTE = { fyzika: 'Prepočet z tvojho odrazu.', 'štúdie': 'Z meraní v štúdiách pri rovnakej rýchlosti, štatisticky neisté.', odhad: 'Odhad z fyziky otáčania v lete, nie z merania.' };
  const card = (x, i) => {
    const L = (w.levers ?? []).find(l => l.item === x.id);
    const nm = x.freelap ? `${x.freelap.typed ? 'Freelap 1–11 m' : '1–11 m z videa'}: ${num(x.freelap.now, 2)} → ${num(x.freelap.target, 2)} s`
      : x.numText ? x.numText : x.target != null ? `${x.label}: ${withU(x.now, x.unit)} → ${withU(x.target, x.unit)}` : `${x.label}: ${withU(x.now, x.unit)}`;
    const along = L?.with?.length ? L.with.map(q => `${lower(q.label)} ${num(q.now, DP[q.unit] ?? 1)} → ${withU(q.target, q.unit)}`).join(' · ') : '';
    // one source line: where the centimetres come from, or (a run-through, a change with no number) why there are none
    const src = [x.basis ? BASIS_NOTE[x.basis] : x.note || rt ? '' : 'Centimetre sa pre túto zmenu nedajú vyčísliť.', own(x.note), L?.note && L.note !== x.note && !(x.note ?? '').includes(L.note) ? own(L.note) : ''].filter(Boolean).join(' ');
    const wide = x.effects.some(e => e.cm && /[–a]/.test(cmRange(e.cm)));
    return `<div class="wi${i === 0 ? ' pick' : ''}${wide ? ' rg' : ''}">
      ${i === 0 ? '<div class="tag">Teraz zlepšuj toto</div>' : ''}
      <div class="hd"><b>${esc(x.title)}</b>${x.total ? `<span${i === 0 ? ' class="k"' : ''}>${cmText(x.total)}</span>` : ''}</div>
      <div class="nm">${esc(nm)}${along ? `<br>${esc(along)}` : ''}</div>
      ${x.effects.filter(e => e.cm).map(eff).join('')}
      ${inside(x.effects.filter(e => !e.cm))}
      ${i === 0 && x.take && name ? `<div class="cu">${esc(name)}, ${esc(x.take)}.</div>` : ''}
      ${x.cue ? `<div class="cu"><b>Cue:</b> „${esc(x.cue)}“</div>` : ''}
      ${x.img ? `<div class="cu im"><b>Predstav si:</b> ${esc(x.img)}</div>` : ''}
      ${src ? `<div class="sr">${esc(src)}</div>` : ''}
    </div>`;
  };
  const anyCm = w.items.some(x => x.total || x.effects.some(e => e.cm));
  if (!anyCm) return `${top}${w.items.map(card).join('')}${notes}`;
  return `${top}${w.items.map(card).join('')}${notes}
    <details class="inote"><summary>Čierne pridá, sivé uberie. Rôzne zmeny sa nesčítajú, lebo jedna posunie druhú. Ťukni pre viac.</summary><div>
      <p>Každá karta je jedna zmena sama: čo by pridala tomuto skoku, keby ostatné ostalo, ako bolo. Zoradené podľa centimetrov. Vyber jednu, ďalšie video môže ukázať inú.</p>
      <p>Riadky pod zmenou sú to, čo sa pohne s ňou, každý so svojimi centimetrami. Čo je napísané sivou vetou, je už započítané v čísle nad ňou.</p>
      <p>Rozsah (napr. +14–18 cm) je neistota prepočtu, jedno číslo je rozsah do 2 cm.</p>
      ${w.note ? `<p>${esc(w.note)}</p>` : ''}
    </div></details>`;
}

// ---------- "Zem, vzduch, let": every contact and flight, like the sprint view; a row jumps the video there ----------
const n3 = v => num(v, 3).replace(/^0/, '');
export function timelineHtml(jump) {
  const t = jump?.timeline;
  if (!t?.rows?.length) return '';
  const by = byKey(jump);
  const FOOT = { l: 'Ľ', r: 'P' }, NAME = { third: '3. od konca', pen: 'predposl.', take: 'odraz' };
  const bad = k => (by[k] && (by[k].status === 'low' || by[k].status === 'high') ? ' bad' : '');
  const px = 480, rows = t.rows.map((r, i) => {
    const take = r.id === 'take', air = take ? `<span class="air"></span>` : r.air != null ? `<span class="fl" style="width:${Math.round(r.air * px)}px"></span>` : '';
    const ck = take ? bad('contactTO') : r.id === 'pen' ? bad('contactPen') : '';
    return `<button class="tl-row${take ? ' key' : ''}" data-frame="${r.td}"><span>${i + 1}</span><span>${NAME[r.id] ? `<b>${NAME[r.id]}</b> ` : ''}${FOOT[r.foot] ?? ''}</span>
      <span class="tl-bar"><span class="c" style="width:${Math.round(r.contact * px)}px"></span>${air}</span><span class="tl-n${ck}">${n3(r.contact)}</span><span class="tl-n">${r.air != null ? n3(r.air) : '–'}</span></button>`;
  }).join('');
  const land = t.landingFrame != null ? `<button class="tl-row key" data-frame="${t.landingFrame}"><span></span><span><b>dopad</b></span><span class="tl-go">${t.apex != null ? `vrchol letu +${num(t.apex, 2)} s · ` : ''}dopad +${num(t.landing, 2)} s ▸</span><span></span><span></span></button>` : '';
  const box = (label, m, val, norm) => `<div><span>${label}</span><b class="${m && (m.status === 'low' || m.status === 'high') ? 'bad' : ''}">${val}</b>${norm ? `<small>${norm}</small>` : ''}</div>`;
  const ct = by.contactTO, fl = by.flight, pen = t.rows.find(r => r.id === 'pen'), take = t.rows.find(r => r.id === 'take');
  return `<h3 class="sub-h">Zem, vzduch, let <small>každý dotyk, v sekundách</small></h3>
    <div class="tl-legend"><span><i class="c"></i>na zemi</span><span><i class="fl"></i>vo vzduchu</span></div>
    <div class="tl-row head"><span>#</span><span>krok</span><span></span><span class="tl-n">zem</span><span class="tl-n">vzd.</span></div>
    ${rows}${land}
    <div class="tl-sum">
      ${ct && shown(ct) ? box('Odraz na zemi', ct, `${num(ct.value / 1000, 3)} s`, `finalisti ${num(ct.norm[0] / 1000, 3)}–${num(ct.norm[1] / 1000, 3)}`) : ''}
      ${fl && shown(fl) ? box('Let', fl, `${num(fl.value / 1000, 2)} s`, `${fl.ref ? 'odvodené' : 'finalisti'} ${num(fl.norm[0] / 1000, 2)}–${num(fl.norm[1] / 1000, 2)}`) : ''}
      ${pen && take ? box('Rytmus', null, `${n3(pen.contact)} → ${n3(take.contact)}`, 'predposl. → odraz') : ''}
    </div>
    <p class="note">Ťukni na riadok a video skočí na ten záber, nech si to overíš.</p>`;
}

// The (i) note that closes the screen: what "≈" means here and where the bands come from.
function footNote(jump) {
  const lens = ['third', 'pen'].map(id => stepLen(jump, id)).filter(Boolean), pm = pmText(lens.map(x => x.pm));
  const old = lens.some(x => !x.instants && x.est);
  return `<details class="inote"><summary>≈ je odhad z videa${pm ? `, dĺžky krokov ${pm}` : old ? ', pri 3. kroku od konca dĺžka ±0,15 m' : ''}. Ťukni pre viac.</summary><div>
    <p>Dĺžka skoku s ≈ je z videa, od odrazovej špičky po prvú stopu v piesku. Dĺžka z pásma ju nahradí: zapíš ju v riadku s údajmi na potvrdenie.</p>
    <p>Pásma pri číslach sú finalisti majstrovstiev sveta alebo publikované štúdie; pri každom čísle je napísané, čie pásmo to je, a číslo bez pásma sa nehodnotí.</p>
    <p>Na obrázku skoku sú dĺžky po zemi v mierke, výška oblúkov nie.</p>
  </div></details>`;
}

// The short names of the moments under the video.
const KF_SHORT = { td3: '3. od konca', penTD: 'Predposl. dotyk', penTO: 'Predposl. odlepenie', TD: 'Dotyk na doske', maxFlex: 'Najväčší ohyb', TO: 'Odraz', apex: 'Vrchol', land: 'Dopad' };

// Coaching can land while the athlete reads further down: only its slots change (the strong point, the
// coach's fold, the card's sentence), and the page is shifted by what they grew, so nothing moves under
// the part he is looking at.
export function showCoach(els, coach0) {
  const coach = els.card?.jump ? coachFor(coach0, els.card.jump, els.card.sex, els.card.name) : coach0;
  const kids = [...els.after.children].filter(k => k.offsetParent !== null);
  const anchor = kids.find(k => k.getBoundingClientRect().bottom > 0) ?? null;
  const top0 = anchor?.getBoundingClientRect().top ?? 0;
  els.coach.innerHTML = coachHtml(coach);
  setFold(els.coach, 'Rada trénera', coach?.fixes?.[0]?.title ?? '', !!coach);
  if (els.strong) els.strong.innerHTML = strongHtml(coach, false);
  if (els.card && els.take) els.take.innerHTML = cardHtml(els.card.wi, els.card.jump, { coach });
  if (anchor) { const d = anchor.getBoundingClientRect().top - top0; if (d) scrollBy(0, d); }
}

// els: slots from index.html. player: null when the clip is no longer on the phone.
// Hand-set contact frames (2026-11-15, Stanley: an "Upraviť" button first, then "Dotyk je tu").
// Editing stays on across the re-render that follows a change, off for a new attempt.
const EDGE_SET = { td3: 'Dotyk 3. od konca', penTD: 'Dotyk predposledného', penTO: 'Odlepenie predposledného', TD: 'Dotyk', TO: 'Odraz', land: 'Dopad' };
const EDGE_HINT = { td3: 'prvú snímku, keď je chodidlo na zemi', land: 'prvú snímku, keď sa päty dotknú piesku', penTD: 'prvú snímku, keď je chodidlo na zemi', penTO: 'poslednú snímku, keď je špička ešte na zemi', TD: 'prvú snímku, keď je chodidlo na doske', TO: 'poslednú snímku, keď je špička ešte na doske' };
// '+1 snímka', '−2 snímky': the player counts frames from the start of its cut, so the bar speaks in steps
const steps = n => `${n > 0 ? '+' : '−'}${Math.abs(n)} ${Math.abs(n) === 1 ? 'snímka' : Math.abs(n) < 5 ? 'snímky' : 'snímok'}`;
// How far from the analysis' frame a hand edit may go: 0,1 s (12 frames at 120 fps). It was 3
// frames, and IMG_4933's toe-off came 7 frames early (2026-11-16): it could not be fixed by hand.
const EDGE_REACH_S = 0.25;   // 2026-12-04: 0,1 s was too short to fix a contact read a step off
let editOn = false, editSel = null;   // the phase being edited stays selected after the numbers are read again
export const stopEdit = () => { editOn = false; editSel = null; };
// opts.topTen: the athlete's top-speed ten in seconds (app.js topTenOf), the speed lever's own target.
export function renderResult(els, jump, player, { noReplayNote, awaitingCoach = false, runup = null, sex = 'male', name = '', height = null, topTen = null, onEdge = null } = {}) {
  // The what-if pick is the one thing: the card's "Čo treba" and the first card of "O koľko ďalej".
  const wi = whatIf(jump, sex, { height, topTen });
  const pickTake = wi?.items?.[0]?.take;
  els.pickTake = pickTake && name ? `${name}, ${pickTake}.` : null;
  els.card = { wi, jump, sex, name };
  const coach = coachFor(jump.coach, jump, sex, name);
  const phases = jump.phases ?? [];
  const firstFix = coach?.fixes?.[0]?.phase;
  let sel = (editOn && phases.find(p => p.id === editSel)?.id) || (phases.find(p => p.id === firstFix)?.id ?? phases.find(p => p.id === 'plant')?.id ?? phases[0]?.id);
  let chipFrame = null;
  const rt = isRunThrough(jump);

  const s = scoreOf(jump);
  if (els.kick) els.kick.textContent = rt ? 'Skok do diaľky · prebeh' : 'Skok do diaľky';
  els.score.innerHTML = headHtml(jump, s, runup);
  if (els.pic) els.pic.innerHTML = pictureSvg(jump, runup);
  els.tiles.innerHTML = tilesHtml(phases);
  if (els.take) els.take.innerHTML = cardHtml(wi, jump, { coach });
  if (els.strong) els.strong.innerHTML = strongHtml(coach, awaitingCoach);
  if (els.confirm) els.confirm.innerHTML = runupHtml(jump.stepCount, runup, { open: !!els.confirm.querySelector('details')?.open });
  if (els.steps) els.steps.innerHTML = stepsHtml(jump);
  if (els.runsteps) { els.runsteps.innerHTML = runStepsHtml(jump); setFold(els.runsteps, 'Kroky rozbehu', `${kroky(runStepsCount(jump))} na videu`, !!els.runsteps.innerHTML); }

  const sp = jump.speed;
  els.speed.innerHTML = speedHtml(sp, runup);
  setFold(els.speed, `Rýchlosť${!sp ? '' : sp.cones ? ' z kužeľov' : sp.board ? ' z dosky' : ''}`, sp && !sp.cones && !sp.board ? 'odhad' : '');
  const rhythm = rhythmBars(jump.stepCount, jump.fps) + rhythmHtml(jump.profile) + gapsHtml(jump.steps);
  if (els.rhythm) els.rhythm.innerHTML = rhythm;
  if (els.timeline) { els.timeline.innerHTML = timelineHtml(jump); els.timeline.classList.toggle('hidden', !jump.timeline?.rows?.length); }
  setFold(els.rhythm ?? els.timeline, 'Rytmus rozbehu', jump.timeline?.rows?.length ? `${jump.timeline.rows.length} dotykov` : '', !!rhythm || !!jump.timeline?.rows?.length);
  if (els.profile) { els.profile.innerHTML = profileHtml(jump.profile, { lengths: profileLengths(jump) }); wireCharts(els.profile); setFold(els.profile, 'Profil ťažiska', '', !!els.profile.innerHTML); }
  if (els.whatif) { els.whatif.innerHTML = whatIfHtml(wi, { name, rt }); setFold(els.whatif, 'O koľko ďalej', '', !!wi); }
  els.coach.innerHTML = awaitingCoach ? COACH_WAIT : coachHtml(coach);
  setFold(els.coach, 'Rada trénera', awaitingCoach ? 'píše sa…' : coach?.fixes?.[0]?.title ?? '', awaitingCoach || !!coach);
  els.all.innerHTML = allNumbers(jump);
  setFold(els.all, 'Všetky čísla', `${countNumbers(jump)} čísel`);
  if (els.foot) els.foot.innerHTML = footNote(jump);
  if (els.noclip) els.noclip.innerHTML = noReplayNote ? `<div class="vid none">${esc(noReplayNote)}</div>` : '';

  els.playerCard.classList.toggle('hidden', !player);
  if (player) {
    if (jump.replay) player.setRange(jump.replay.from, jump.replay.to);
    player.setLoop(true);
  }

  const markChip = () => els.chips.querySelectorAll('.kf[data-frame]').forEach(b => b.classList.toggle('on', +b.dataset.frame === chipFrame));
  if (player) player.onFrame = f => { chipFrame = f; markChip(); drawBar(); };
  // "Upraviť" and its bar: one "… je tu · frame" button per contact edge of the phase, live only
  // within 0,25 s of the analysis' frame, so a slip of the finger can't move it far.
  const EDGE_REACH = Math.max(3, Math.round(EDGE_REACH_S * (jump.fps > 0 ? jump.fps : 120)));
  const edgesOf = p => (p?.keyFrames ?? []).filter(k => k.frame != null && EDGE_SET[k.id]);
  function editHtml(p) {
    if (!onEdge || !player || !edgesOf(p).length) return '';
    return `<button class="kf kf-edit" data-edit>${editOn ? 'Hotovo' : '✎ Posunúť dotyk'}</button>`;
  }
  // On the video: which frame the analysis has, and "… je tu · frame" for the one on screen.
  function drawBar() {
    const stage = player?.stage;
    if (!stage) return;
    // Under the ‹ › buttons, not on the video: on a close portrait clip the panels covered the foot
    // being set (2026-11-23).
    const host = stage.parentElement, anchor = host.querySelector('.controls') ?? stage;
    let bar = host.querySelector('.kf-bar');
    const p = phases.find(x => x.id === sel), list = editOn ? edgesOf(p) : [];
    if (!list.length) { bar?.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.className = 'kf-bar'; anchor.after(bar); }
    const cur = player.index;
    bar.innerHTML = list.map(k => {
      const ok = cur !== k.frame && Math.abs(cur - k.frame) <= EDGE_REACH;
      const off = cur - k.frame;
      return `<div class="kf-edge"><p><b>${esc(EDGE_SET[k.id])}</b>${k.hand ? ' · upravené ručne' : ''} · ${off ? `teraz ${steps(off)}` : 'si na ňom'}</p>
        ${ok ? '' : `<small>Šípkami ‹ › nájdi ${EDGE_HINT[k.id]} (do ${EDGE_REACH} snímok).</small>`}
        <div class="kf-btns"><button class="kf-set" data-edge-set="${k.id}"${ok ? '' : ' disabled'}>${esc(EDGE_SET[k.id])} je tu${off && ok ? ` (${steps(off)})` : ''}</button>${k.hand ? `<button class="kf-undo" data-edge-reset="${k.id}">Vrátiť</button>` : ''}</div></div>`;
    }).join('');
  }

  // The moments under the video: every key frame of the jump as a pill, the picked phase's ones darker,
  // the one on screen black. A tap shows that frame and picks its phase. Under them, how long before or
  // after the touchdown on the board each moment of the picked phase is.
  function drawChips(p) {
    const ts = player?.ts, tdTime = ts?.[jump.takeoff?.td];
    const all = phases.flatMap(x => (x.keyFrames ?? []).filter(k => k.frame != null).map(k => ({ ...k, phase: x.id })));
    const ms = k => { const v = (ts[k.frame] - tdTime) * 1000; return Math.abs(v) < 0.5 ? '0 ms' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(0)} ms`; };
    const mine = all.filter(k => k.phase === p.id);
    const cap = tdTime != null && mine.length ? `<p class="cap">od dotyku na doske: ${mine.map(k => `${esc(lower(KF_SHORT[k.id] ?? k.label))} <b>${ms(k)}</b>`).join(' · ')}</p>` : '';
    els.chips.innerHTML = all.map(k => `<button class="kf${k.phase === p.id ? ' in' : ''}${k.hand ? ' hand' : ''}" data-frame="${k.frame}" data-kf-phase="${k.phase}">${esc(KF_SHORT[k.id] ?? k.label)}${k.hand ? ' ✎' : ''}</button>`).join('') + editHtml(p) + cap;
  }

  function select(id, { metric = null, scroll = false, frame = null } = {}) {
    const p = phases.find(x => x.id === id);
    if (!p) return;
    sel = id;
    if (editOn) editSel = id;
    els.tiles.querySelectorAll('.phb').forEach(t => {
      const on = t.dataset.phase === id;
      t.classList.toggle('on', on);
      t.setAttribute('aria-pressed', String(on));
    });
    drawChips(p);
    const rows = (p.metrics ?? []).map(m => metricRow(m, m.key === metric)).join('');
    const title = p.id === 'pen' ? 'Predposledný krok' : esc(p.label);
    els.detail.innerHTML = `<h2 class="h">${title} <small>${p.score != null ? `${Math.round(p.score)} zo 100` : 'bez hodnotenia'}</small></h2>
      ${rows ? `<div class="nb">${rows}</div>` : `<p class="note">${esc(p.note ?? (p.id === 'landing' ? 'Dopad nie je v zábere, táto fáza sa nedá zmerať.' : 'Táto fáza nie je na videu vidieť.'))}</p>`}
      ${rows && p.note ? `<p class="note">${esc(p.note)}</p>` : ''}${noReplayNote && !els.noclip ? `<p class="note">${esc(noReplayNote)}</p>` : ''}`;
    if (player) {
      const f = frame ?? p.frame;
      if (f != null) { player.pause(); player.show(f); }
      player.setBands(phases.map(x => ({ from: x.from, to: x.to, id: x.id, on: x.id === id })));
    }
    markChip();
    drawBar();
    // the video (or, without it, the moments) in view: the tiles and the coach's link sit far above it
    if (scroll) (player ? els.playerCard : els.chips).scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  els.after.onclick = e => {
    if (e.target.closest('[data-edit]')) {
      editOn = !editOn; editSel = editOn ? sel : null; select(sel);
      // the video and its arrows in view, the frame on the analysis' contact
      if (editOn && player) { const k = edgesOf(phases.find(x => x.id === sel))[0]; if (k) { player.pause(); player.show(k.frame); } requestAnimationFrame(() => els.playerCard.scrollIntoView({ block: 'end' })); }
      return;
    }
    const set = e.target.closest('[data-edge-set]');
    if (set && player && !set.disabled) return onEdge?.(set.dataset.edgeSet, player.index);
    const reset = e.target.closest('[data-edge-reset]');
    if (reset) return onEdge?.(reset.dataset.edgeReset, null);
    const tileBtn = e.target.closest('[data-phase]');
    if (tileBtn) return select(tileBtn.dataset.phase, { scroll: true });
    const link = e.target.closest('[data-go-phase]');
    if (link) return select(link.dataset.goPhase, { metric: link.dataset.goMetric || null, scroll: true });
    const chip = e.target.closest('.kf[data-kf-phase]');
    if (chip && chip.dataset.kfPhase !== sel) return select(chip.dataset.kfPhase, { frame: +chip.dataset.frame });
    const go = e.target.closest('[data-frame]');
    if (go && player) {
      // a run-up step before the replay's first frame: the player's range opens to it (2026-12-04: every
      // such row landed on the range's first frame)
      const f = +go.dataset.frame, rg = player.range;
      if (rg && Number.isFinite(f) && (f < rg.from || f > rg.to)) player.setRange(Math.min(f, rg.from), Math.max(f, rg.to));
      player.pause(); player.show(f);
    }
  };

  // The numbers at once. The 1-5 "how did it feel" question that stood before them is gone (Stanley,
  // 2026-12-03: "vymaž ten pocit koľko z 5 to bolo"); old records keep their feel, nothing shows it.
  els.after.classList.remove('hidden');
  select(sel);
  player?.refresh();
}
