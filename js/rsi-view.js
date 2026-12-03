// The RSI tab: pick a clip of a plyometric drill, the server finds every contact and flight and
// names the drill, and the screen shows contact time, flight, jump height and both RSI forms.
// Results are kept per athlete in this browser (numbers only, no video) for the trend. The server
// tells who is in the clip (no athlete switch since 2026-11-12); a tap on the name moves a result.
import { analysisSteps } from './progress-steps.js';
import { sameFilm } from './dedupe.js';
import { marksTimeline } from './hud.js';
import { burnAndSave } from './burn.js';
import { withPath, trimJump, pickOriginals, trimRange } from './viewcopy.js';
import { analyzeInCloud, cloudReady, CloudError, warmCloud } from './cloud.js';
import { screenRsi } from './analysis/rsi.js';
// 2: contact edges against the frames by hand, the stand's last piece on the box (2026-11-18)
// 3: both feet counted within 12 cm (a side view read single-leg), the landing found after the feet left the picture (2026-11-18 evening)
// 4: a CMJ filmed from the front is not a box stand, two feet planted in sync count from the side (2026-11-18 late)
// 7 (2026-12-02 evening): the final server result kept (the drill's name, no box read on hurdle hops), not the first numbers
const RSI_ALGO = 7;   // 5 (2026-11-21): toe-off from the peak rise, edges rounded (blind reads of every contact)
// 6 (2026-12-02, 0.50.14): camera at 60 Hz, pogo hops no longer merged, contacts no longer 3 frames short

const NAMES = {
  drop_jump: 'Drop jump', drop_jump_single: 'Drop jump jednonož', pogo: 'Pogo', pogo_cones: 'Pogo cez klobúčiky', repeated_hops: 'Opakované odrazy',
  hops: 'Odrazy', hurdle_hops: 'Odrazy cez prekážky', cmj: 'Výskok z podrepu (CMJ)', squat_jump: 'Výskok z drepu (SJ)',
  single_leg_hops: 'Odrazy jednonož', unknown: 'Neznámy cvik', other: 'Iný cvik',
};
const LEG = { both: 'obe nohy', lr: 'obe nohy', left: 'ľavá', right: 'pravá', l: 'ľavá', r: 'pravá' };
const num = (x, dp) => (Number.isFinite(x) ? Number(x).toFixed(dp).replace('.', ',') : '–');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const key = a => `jump.rsi.${a}`;
const asHops = r => (r.exercise === 'other' && (r.jumps?.length ?? 0) >= 3 ? { ...r, exercise: 'repeated_hops' } : r);
const load = a => { try { return JSON.parse(localStorage.getItem(key(a)) || '[]').map(asHops); } catch { return []; } };
const save = (a, list) => { try { localStorage.setItem(key(a), JSON.stringify(list.slice(-200))); } catch { /* storage blocked */ } };

// Every drop jump, pogo and hop clip of an athlete as one line per day and drill: the best RSI with
// its contact and height, how many rebounds (for the chats; 2026-12-01).
function rsiHistory(who) {
  const m = new Map();
  for (const r of load(who)) {
    if (r.pending || r.error || !(r.jumps?.length || r.standing?.length)) continue;
    const day = new Date(r.at).toLocaleDateString('sv-SE'), cvik = NAMES[r.exercise] ?? r.exercise ?? '?', k = `${day}|${cvik}`;
    const o = m.get(k) ?? { den: day, cvik, klipy: 0, odrazy: 0, najRsi: null, zemMs: null, vyskaCm: null, najVyskokCm: null };
    o.klipy++; o.odrazy += r.jumps?.length ?? 0;
    for (const j of r.jumps ?? []) if (o.najRsi == null || j.rsi > o.najRsi) { o.najRsi = j.rsi; o.zemMs = j.contactMs; o.vyskaCm = j.heightCm; }
    for (const s of r.standing ?? []) if (o.najVyskokCm == null || s.heightCm > o.najVyskokCm) o.najVyskokCm = s.heightCm;
    m.set(k, o);
  }
  return [...m.values()].sort((a, b) => a.den.localeCompare(b.den));
}

// Keep only what the screen and the trend need.
// Rebounds no body makes left out of a record's numbers (screenRsi, 2 Dec 2026): best5 from the rest.
// The rebounds as read stay in rawJumps, so a later screen starts from them again.
const SCREEN = 4;   // 4: a rebound needs a hop into it, row flights within 25 %, no lost feet after the last landing; 3: a late toe-off (long contact + short flight) dropped; 2: contacts up to 2.5x the row's usual kept (1: 2x)
function screened(rec) {
  const raw = rec.rawJumps ?? rec.jumps ?? [], s = screenRsi(raw, rec.exercise), js = s.jumps;
  const top5 = js.length >= 5 ? [...js].sort((a, b) => b.rsi - a.rsi).slice(0, 5) : null;
  return { ...rec, jumps: js, rawJumps: raw, standing: (rec.standing ?? []).filter(j => j.flightMs <= 800), unread: (rec.rawJumps ? 0 : rec.unread ?? 0) + s.unread, screened: SCREEN,
    best5: top5 ? { rsi: +(top5.reduce((a, j) => a + j.rsi, 0) / 5).toFixed(2), ri: +(top5.reduce((a, j) => a + j.ri, 0) / 5).toFixed(2), contactMs: Math.round(top5.reduce((a, j) => a + j.contactMs, 0) / 5) } : null };
}
function record(r, file) { return screened(record0(r, file)); }
function record0(r, file) {
  // Which foot: the pose's own when it saw one foot on every rebound (left/right keypoints don't
  // mirror); Claude's reading of the frames otherwise.
  const leg = r.singleLeg ? r.leg : (r.named?.leg ?? r.leg);
  return {
    id: `${Date.now()}`, at: new Date().toISOString(), file: file?.name ?? '', fps: Math.round(r.fps), marks: rsiMarks(r),
    exercise: r.exercise, leg, noRebound: !!r.noRebound, boxCm: r.boxCm ?? null, boxFrom: r.boxFrom ?? null, boxEstCm: r.boxEstCm == null ? null : Math.round(r.boxEstCm),
    askBox: r.askBox, rsiErrPct: r.rsiErrPct, camera: r.camera ?? null,
    jumps: r.jumps.map(j => ({ td: j.td, t: +((r.ts?.[j.td] ?? j.td / (r.fps || 120)) - (r.ts?.[0] ?? 0)).toFixed(3), contactMs: Math.round(j.contactMs), flightMs: Math.round(j.flightMs), heightCm: +j.heightCm.toFixed(1), rsi: +j.rsi.toFixed(2), ri: +j.ri.toFixed(2), slow: j.slow, landingFlexed: j.landingFlexed, ...(j.flightIn != null ? { flightIn: Math.round(j.flightIn) } : {}) })),
    standing: (r.standing ?? []).map(j => ({ td: j.td, to: j.to, flightMs: Math.round(j.flightMs), heightCm: +j.heightCm.toFixed(1) })),
    best5: r.best5 ? { rsi: +r.best5.rsi.toFixed(2), ri: +r.best5.ri.toFixed(2), contactMs: Math.round(r.best5.contactMs) } : null,
    unread: r.unread ?? 0,
  };
}
const bestOf = rec => (rec.jumps ?? []).reduce((b, j) => (!b || j.rsi > b.rsi ? j : b), null);

// The athlete's own box, typed once (Claude's estimates of one 30 cm box ran 15-45 cm, 2026-11-17).
const BOX_KEY = who => `rsiBox:${who}`;
export function lastBox(who) { try { const v = +localStorage.getItem(BOX_KEY(who)); return v >= 5 && v <= 120 ? v : null; } catch { return null; } }
function rememberBox(who, cm) { try { localStorage.setItem(BOX_KEY(who), String(cm)); } catch {} }
// An estimate from an older analysis is not shown: it was off by up to 15 cm.
const boxShown = r => (r.boxCm && r.boxFrom !== 'estimate' ? r.boxCm : null);

function tile(label, value, sub = '') { return `<div><span>${label}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`; }

function resultHtml(rec) {
  const b = bestOf(rec), st = rec.standing?.[0];
  const odd = rec.exercise === 'other' ? '<p class="note">Toto nevyzerá ako drop jump, odrazy ani výskok. Čísla nižšie sú len z dotykov, ktoré som našiel.</p>' : '';
  const head = odd;   // the drill, legs and box are in the screen's header (2026-12-01 design)
  // RSI is jump height / contact time, the box never enters it (Stanley). Its height is only
  // noted: read off the video, or typed in when the video could not show it.
  // Confirmed with the button or by typing, as the jump's length and time (2026-12-01, Stanley:
  // "pri zadávaní debničky má byť Potvrdiť"). A height carried over from the last jump waits for it.
  const boxOk = !!rec.boxCm && rec.boxFrom === 'typed' && rec.boxOk !== false;
  const boxNote = !rec.boxCm ? 'Výšku debničky z videa neviem. Dopíš ju raz, ďalšie skoky si ju pamätajú.'
    : boxOk ? '' : 'Z minulého skoku. Potvrď, alebo prepíš.';
  const box = rec.askBox ? `<div class="conf-row"><span class="runup-l">Výška debničky</span>
      <input data-rsi-box type="text" inputmode="numeric" autocomplete="off" placeholder="napr. 30" value="${rec.boxCm ?? ''}"><span class="runup-u">cm</span>
      ${boxOk ? '<span class="runup-ok">✓ potvrdené</span>' : '<button class="btn small primary" data-rsi-box-ok>Potvrdiť</button>'}</div>
    ${boxNote ? `<p class="note">${boxNote}</p>` : ''}` : '';
  if (!b && rec.noRebound) {
    return `${head}${box}<p class="banner warn">Appka našla zoskok a dopad, ale odraz po ňom nenašla, takže RSI nevyrátala. Ak bol výskok vo videu, je to chyba rozboru.</p>`;
  }
  if (!b && rec.unread > 0 && !rec.standing?.length) {
    return `${head}${box}<p class="banner warn">Odrazy v tomto videu sa nedali spoľahlivo prečítať: appka nenašla všetky dotyky so zemou, takže čísla by boli nezmyselné. Je to chyba rozboru, nie tvoja.</p>`;
  }
  if (!b) {
    // Vertical jumps from standing (CMJ, squat jump): every one in the clip, the best on top.
    const all = rec.standing ?? [], top = all.reduce((x, y) => (!x || y.heightCm > x.heightCm ? y : x), null);
    const list = all.length > 1 ? `<table class="steps rsi-table"><thead><tr><th></th><th>Let<br><small>ms</small></th><th>Výška<br><small>cm</small></th></tr></thead><tbody>${all.map((j, k) => `<tr class="${j === top ? 'on' : ''}"><th>${k + 1}.</th><td>${j.flightMs}</td><td><b>${num(j.heightCm, 1)}</b></td></tr>`).join('')}</tbody></table>` : '';
    return `${head}${box}<div class="big">${tile('Výška výskoku', top ? `${num(top.heightCm, 1)} cm` : '–', all.length > 1 ? `najlepší z ${all.length}` : '')}${tile('Let', top ? `${top.flightMs} ms` : '–')}${tile('RSI', '–', 'z výskoku z miesta sa nepočíta')}</div>
      ${list}<p class="note">Výška je z času letu (h = g·t²/8): odraz a dopad musia byť na rovných nohách, dopad na pokrčené nohy ju nadsadí.</p>`;
  }
  const many = rec.jumps.length > 1;
  const st0 = (rec.standing ?? []).find(x => x.td < rec.jumps[0].td && (x.to ?? x.td) < rec.jumps[0].td) ?? null;
  const startRow = st0 ? `<tr><th>štart</th><td>–</td><td>${st0.flightMs}</td><td>${num(st0.heightCm, 1)}</td><td>–</td><td>–</td></tr>` : '';
  const rows = startRow + rec.jumps.map((j, k) => `<tr class="${j === b ? 'on' : ''}"${rec.hasClip && j.t != null ? ` data-seek="${j.t}"` : ''}><th>${k + 1}.</th><td>${j.contactMs}${j.slow ? '⚠' : ''}</td><td>${j.flightMs}</td><td>${num(j.heightCm, 1)}</td><td><b>${num(j.rsi, 2)}</b></td><td>${num(j.ri, 2)}</td></tr>`).join('');
  // RSI of every rebound as a line with its own scale (a bar from zero would hide 1.3 vs 1.6)
  const bars = many ? (() => {
    const v = rec.jumps.map(j => j.rsi), lo = Math.min(...v), hi = Math.max(...v), pad = (hi - lo) * 0.15 || 0.1;
    const y0 = lo - pad, y1 = hi + pad, W = 320, H = 110, L = 30, R = 8, T = 10, B = 20;
    const X = k => L + (k / (v.length - 1)) * (W - L - R), Y = r => T + ((y1 - r) / (y1 - y0)) * (H - T - B);
    const ticks = [lo, (lo + hi) / 2, hi];
    return `<svg class="viz-svg rsi-line" viewBox="0 0 ${W} ${H}" role="img" aria-label="RSI každého odrazu">
      ${ticks.map(t => `<line class="viz-grid" x1="${L}" x2="${W - R}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}"/><text class="viz-tick" x="${L - 5}" y="${(Y(t) + 3).toFixed(1)}" text-anchor="end">${num(t, 2)}</text>`).join('')}
      <polyline class="viz-line" points="${v.map((r, k) => `${X(k).toFixed(1)},${Y(r).toFixed(1)}`).join(' ')}"/>
      ${v.map((r, k) => `<circle class="viz-dot" cx="${X(k).toFixed(1)}" cy="${Y(r).toFixed(1)}" r="4"><title>${k + 1}. odraz: RSI ${num(r, 2)}</title></circle><text class="viz-tick" x="${X(k).toFixed(1)}" y="${H - 5}" text-anchor="middle">${k + 1}</text>`).join('')}
    </svg>`;
  })() : '';
  const flags = [
    rec.unread > 0 && `${rec.unread} ${rec.unread === 1 ? 'odraz sa nedal' : rec.unread < 5 ? 'odrazy sa nedali' : 'odrazov sa nedalo'} spoľahlivo prečítať (chýbajúci alebo zlúčený dotyk), v číslach nie ${rec.unread === 1 ? 'je' : 'sú'}.`,
    rec.jumps.some(j => j.slow) && '⚠ kontakt nad 250 ms: to už nie je rýchly odraz.',
    rec.camera?.used && rec.camera.tracked < 0.9 && 'Telefón sa hýbal a pozadie som nevedel sledovať celé video: kontakty na konci môžu byť nepresné.',
    rec.jumps.some(j => j.landingFlexed) && 'Pri dopade boli boky nižšie než pri odraze: let a výška môžu byť trochu nadhodnotené.',
  ].filter(Boolean);
  // one blue line with what the numbers say, the two side numbers as rows, the caveats folded (2026-12-01 design)
  const bi = rec.jumps.indexOf(b);
  const insight = many ? `Najlepší je <b>${bi + 1}. odraz</b> z ${rec.jumps.length}: RSI ${num(b.rsi, 2)}, na zemi ${b.contactMs} ms.`
    : `<b>Let ${num(b.flightMs / 1000, 3)} s</b> po ${num(b.contactMs / 1000, 3)} s na zemi${b.contactMs <= 250 ? ': rýchly odraz' : ''}.`;
  const kv = `<div class="rsi-kv"><div><span>Let ÷ kontakt (My Jump)</span><b>${num(rec.best5?.ri ?? b.ri, 2)}</b></div><div><span>Presnosť RSI pri ${rec.fps} fps</span><b>±${rec.rsiErrPct?.[0]}–${rec.rsiErrPct?.[1]} %</b></div></div>`;
  const notes = flags.length ? `<details class="sp-fold rsi-notes"><summary>Poznámky k meraniu <small>${flags.length}</small></summary><p class="note">${flags.join(' ')}${rec.fps < 200 ? ' Pri 240 fps je presnosť polovičná.' : ''}</p></details>` : '';
  return `${head}${box}
    <div class="big rsi-strip3">${tile('RSI', num(rec.best5?.rsi ?? b.rsi, 2), rec.best5 ? 'priemer 5 najlepších' : '')}${tile('Na zemi', `${rec.best5?.contactMs ?? b.contactMs}<small> ms</small>`)}${tile('Výška', `${num(b.heightCm, 1)}<small> cm</small>`, many ? 'pri najlepšom RSI' : '')}</div>
    <p class="rsi-insight">${insight}</p>
    ${kv}
    ${bars}
    <table class="steps rsi-table"><thead><tr><th></th><th>Kontakt<br><small>ms</small></th><th>Let<br><small>ms</small></th><th>Výška<br><small>cm</small></th><th>RSI<br><small>m/s</small></th><th>Let÷<br>kont.</th></tr></thead><tbody>${rows}</tbody></table>
    ${notes}`;
}

function historyHtml(list) {
  if (!list.length) return '';
  const byEx = {};
  for (const r of list) if (!r.pending) (byEx[`${r.exercise}|${r.leg}`] ??= []).push(r);
  const groups = Object.entries(byEx).map(([k, rs]) => {
    const [ex, leg] = k.split('|');
    const vals = rs.map(r => r.best5?.rsi ?? bestOf(r)?.rsi).filter(Number.isFinite);
    const items = rs.slice(-8).reverse().map(r => {
      const b = bestOf(r), d = new Date(r.at);
      return `<li><span>${d.getDate()}. ${d.getMonth() + 1}.${boxShown(r) ? ` · ${boxShown(r)} cm` : ''}</span><b>${b ? num(r.best5?.rsi ?? b.rsi, 2) : `${num(r.standing?.[0]?.heightCm, 1)} cm`}</b><small>${b ? `${r.best5?.contactMs ?? b.contactMs} ms` : 'výška'}</small></li>`;
    }).join('');
    const spark = vals.length > 1 ? (() => { const lo = Math.min(...vals), hi = Math.max(...vals), w = 120, h = 28;
      const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6)).toFixed(1)}`).join(' ');
      return `<svg class="rsi-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}"/></svg>`; })() : '';
    return `<div class="rsi-group"><div class="rsi-gh"><b>${esc(NAMES[ex] ?? ex)}</b><small>${esc(LEG[leg] ?? '')}</small>${spark}</div><ul>${items}</ul></div>`;
  }).join('');
  return groups;
}

// The app's own camera (ios/App/App/SprintCamera.swift), in its RSI mode. null in Safari.
function camera(cap = globalThis.Capacitor) {
  if (!cap?.isNativePlatform?.() || !cap.nativePromise || !cap.addListener) return null;
  return {
    open: o => cap.nativePromise('SprintCamera', 'open', o),
    finalize: o => cap.nativePromise('SprintCamera', 'finalize', o),
    on: (ev, f) => cap.addListener('SprintCamera', ev, d => d && f(d)),
  };
}

// What goes onto the filmed clip, each while it applies: the contact, the flight, then the result.
// Times in seconds from the start of the clip.
const s2 = x => num(x, 2), s3 = x => num(x, 3), cm = x => `${num(x, 0)} cm`, cm1 = x => `${num(x, 1)} cm`;
const odrazy = n => `${n} ${n >= 2 && n <= 4 ? 'odrazy' : 'odrazov'}`;
const prekazok = n => `${n} ${n === 1 ? 'prekážka' : n >= 2 && n <= 4 ? 'prekážky' : 'prekážok'}`;
// Two taps to delete, like the jumps (Stanley 2026-11-16: "mal by som byť schopný zmazať hociakú analýzu").
const armed = new WeakMap();
function armOrGo(btn) {
  if (armed.has(btn)) { clearTimeout(armed.get(btn)); armed.delete(btn); return true; }
  const label = btn.textContent;
  btn.textContent = 'Naozaj?'; btn.classList.add('armed');
  armed.set(btn, setTimeout(() => { armed.delete(btn); btn.textContent = label; btn.classList.remove('armed'); }, 3000));
  return false;
}

export function rsiMarks(r) {
  const ts = r.ts, t0 = ts?.[0] ?? 0, dt = 1 / (r.fps || 120), at = f => (ts?.[f] ?? f * dt) - t0;
  const out = [], jumps = r.jumps ?? [], many = jumps.length > 1;
  // Hurdle hops (Stanley, 2026-11-14: "prekážky chceme každý jeden"): the flight over the first
  // hurdle comes from a standing start, so it is no rebound, but it is a hurdle: shown too.
  const hurdles = r.exercise === 'hurdle_hops';
  // Every flight from a stop before the rebounds start is shown: over hurdles that is each hurdle
  // jumped after a re-set (Stanley's hurdle hops 2026-11-16: two stops before the rebounds, the
  // overlay began at the 3rd hurdle and called it the 1st). Elsewhere only the last one.
  const before = (r.standing ?? []).filter(st => jumps.length && st.to < jumps[0].td);
  const starts = hurdles ? before : before.slice(-1);
  starts.forEach((start, k) => {
    const up = at(start.to) + dt, fl = start.flightMs / 1000, n = k + 1;
    const nx = starts[k + 1] ?? jumps[0];
    const next = nx ? at(nx.to) + dt : up + fl;
    out.push({ from: up, to: next, title: hurdles ? `${n}. prekážka · let` : '1. skok · let', big: cm1(start.heightCm), small: `let ${s3(fl)} s · zo státia`,
      hud: { top: hurdles ? `${n}. prekážka` : '1. skok', left: { cap: 'výška', v: num(start.heightCm, 1), u: 'cm' }, right: { cap: 'let', v: s3(fl), u: 's' }, ring: { v: '–', u: 'zo státia', fill: 0 } } });
  });
  const off = starts.length;
  // The numbers ride on the video like a scoreboard (Stanley, 2026-11-14, a screenshot of another
  // app: "takto overlay"): the height on the left, the contact on the right, the RSI in a ring in
  // the middle, full for the best rebound of the clip. `hud` is that; title/big/small say the same
  // in one line for anything that can only draw text.
  // Vertical jumps from standing (no rebounds): the height in the ring, from take-off to 3 s after landing.
  if (!jumps.length) {
    const st = r.standing ?? [], top = Math.max(...st.map(j => j.heightCm));
    st.forEach((j, k) => {
      const up = at(j.to) + dt, fl = j.flightMs / 1000, n = st.length > 1 ? `${k + 1}. výskok` : 'Výskok';
      out.push({ from: up, to: up + fl + 3, title: n, big: cm1(j.heightCm), small: `let ${s3(fl)} s`,
        hud: { top: n, left: { cap: 'let', v: s3(fl), u: 's' }, right: null, ring: { v: num(j.heightCm, 1), u: 'cm', fill: j.heightCm / top, best: j.heightCm === top && st.length > 1 } } });
    });
    return out.sort((a, b) => a.from - b.from);
  }
  // A series (hops, hurdle hops, hops over cones): each rebound from its take-off to the next one's,
  // then the best rebound and the averages for 3 s (Stanley, 2026-11-14: "výšku aj kontakt pre
  // každý a aj RSI").
  const best = Math.max(...jumps.map(j => j.rsi));
  jumps.forEach((j, k) => {
    const c = j.contactMs / 1000, fl = j.flightMs / 1000, h = j.heightCm;
    const up = at(j.to) + dt, land = up + fl, nx = jumps[k + 1];
    const name = hurdles ? `${k + 1 + off}. prekážka` : many ? `${k + 1}. odraz` : 'Odraz';
    out.push({ from: up, to: nx ? at(nx.to) + dt : land + (many || hurdles ? 0 : 2.5), title: name, big: `RSI ${s2(j.rsi)}`, small: `zem ${s3(c)} s · ${cm1(h)}`,
      hud: { top: many || hurdles ? `${name} z ${jumps.length + (hurdles ? off : 0)}` : name, left: { cap: 'výška', v: num(h, 1), u: 'cm' }, right: { cap: 'na zemi', v: s3(c), u: 's' },
        ring: { v: s2(j.rsi), u: 'RSI', fill: j.rsi / best, best: many && j.rsi === best } } });
  });
  if (many || hurdles) {
    const last = jumps.at(-1), end = at(last.to) + dt + last.flightMs / 1000;
    const mean = k => jumps.reduce((a, j) => a + j[k], 0) / jumps.length;
    const bi = jumps.reduce((b, j, k) => (j.rsi > jumps[b].rsi ? k : b), 0);
    const title = `${hurdles ? prekazok(jumps.length + off) : odrazy(jumps.length)} · najlepší ${bi + 1 + (hurdles ? off : 0)}.`;
    out.push({ from: end, to: end + 3, title, big: `RSI ${s2(jumps[bi].rsi)}`, small: `priemer: zem ${s3(mean('contactMs') / 1000)} s · ${cm1(mean('heightCm'))} · RSI ${s2(mean('rsi'))}`,
      hud: { top: title, left: { cap: 'priemer', v: num(mean('heightCm'), 1), u: 'cm' }, right: { cap: 'priemer', v: s3(mean('contactMs') / 1000), u: 's' }, ring: { v: s2(jumps[bi].rsi), u: 'najlepšie RSI', fill: 1, best: true } } });
  }
  return out.sort((a, b) => a.from - b.from);
}

// The clip with the marks over it, as on the video in Photos: one box that changes with the
// moment (on the ground, in the air, the summary), and a strip with one piece per rebound, the best
// one green (Stanley, 2026-11-14: "nech je to vidno na overlay ako sprint").
let HAS_PLAYER = false;   // set by initRsi when the app's own player is there
const RATES = '<div class="filt sp-rate"><button data-rate="1" class="on">1×</button><button data-rate="0.5">½×</button><button data-rate="0.25">¼×</button><button data-rate="0.1">⅒×</button></div>';
function videoHtml(rec) {
  if (!rec.hasClip) return '';
  const b = bestOf(rec), n = rec.jumps?.length ?? 0;
  const strip = n > 1 ? `<div class="rsi-strip">${rec.jumps.map((j, k) => `<span data-k="${k}"${j === b ? ' class="best"' : ''}></span>`).join('')}</div>` : '';
  return `<div class="sp-video rsi-video"><div class="sp-vbox player rsi-player" data-rsi-clip="${esc(rec.id)}"><p class="note">Načítavam video…</p></div>
    ${rec.pending ? `<span class="pd-chip">${rec.error ? '⚠ analýza zlyhala' : '◌ analýza beží'}</span>` : '<div class="rsi-ov hidden"></div>'}${strip}</div>${HAS_PLAYER ? '' : RATES}`;
}
// The scoreboard over the video: height left, contact right, RSI in the ring (full = the best).
const RING = 2 * Math.PI * 44;
function hudHtml(h) {
  const tile = (t, side) => (t ? `<div class="hud-tile ${side}"><small>${esc(t.cap)}</small><b>${esc(t.v)}</b><i>${esc(t.u)}</i></div>` : '<div class="hud-tile empty"></div>');
  const fill = Math.max(0, Math.min(1, h.ring?.fill ?? 0));
  // no line above (Stanley, 2026-11-14: „3. odraz z 5 netreba“)
  return `<div class="hud-row">${tile(h.left, 'l')}
    <div class="hud-ring${h.ring?.best ? ' best' : ''}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="hud-track" cx="50" cy="50" r="44"/><circle class="hud-arc" cx="50" cy="50" r="44" stroke-dasharray="${RING.toFixed(1)}" style="stroke-dashoffset:${RING.toFixed(1)}" data-to="${(RING * (1 - fill)).toFixed(1)}"/></svg>
      <div class="hud-val"><b>${esc(h.ring?.v ?? '')}</b><i>${esc(h.ring?.u ?? '')}</i></div></div>${tile(h.right, 'r')}</div>`;
}
const pendingSteps = rec => analysisSteps({ hasClip: rec.hasClip, stage: rec.stage, error: rec.error, cutStep: true, find: 'Hľadám dotyky a lety', result: 'Zem, let, výška, RSI pre každý odraz',
  retry: rec.hasClip ? `data-rsi-retry="${esc(rec.id)}"` : '', note: 'Video si môžeš pozrieť hneď. Čísla a overlay sa doplnia samé.' });

// bare: the Tréning tab owns the buttons and the lists; this root shows only the open result.
export function initRsi({ root, athletes, getAthlete, roster, rememberAthlete, cam = camera(), bare = false, onProgress = () => {}, onDone = () => {},
  saveClip = null, loadClip = null, dropClip = null, makePlayer = null, onDeleted = () => {}, onAsk = null }) {
  root.innerHTML = `
    <div class="card${bare ? ' hidden' : ''}"><h2>RSI</h2>
      <p class="note">Natáčaj <b>spredu</b>, pokojne aj z ruky (pohyb telefónu odrátam podľa pozadia), v zábere celé chodidlá a kus okolia. Najlepšie <b>240 fps</b> (Slo-mo). Cvik rozpoznám sám.</p>
      <div class="sp-btns">
        <label class="btn big-btn" id="rsi-pick">Analyzovať RSI<input type="file" accept="video/*" hidden id="rsi-file"></label>
        ${cam ? '<button class="btn big-btn" id="rsi-film">Natočiť</button>' : ''}
      </div>
      ${cam ? '<p class="note">Natočené v appke (240 fps) sa rozoberie samo a do Fotiek sa uloží jedno video, už s časom na zemi, letom a RSI.</p>' : ''}
      <p class="note hidden" id="rsi-progress" aria-live="polite"></p>
    </div>
    <div class="card hidden" id="rsi-result"></div>
    <div class="card hidden${bare ? ' bare' : ''}" id="rsi-history"></div>`;
  const $ = id => root.querySelector(`#${id}`);
  let current = null, busy = false;
  HAS_PLAYER = !!makePlayer;

  // Both athletes' histories, each under its name.
  const renderHistory = () => {
    if (bare) return;
    const parts = Object.keys(athletes).map(a => [a, load(a)]).filter(([, list]) => list.length);
    $('rsi-history').classList.toggle('hidden', !parts.length);
    $('rsi-history').innerHTML = '<h2>História</h2>' + parts.map(([a, list]) => `<p class="rsi-who">${esc(athletes[a].name)}</p>${historyHtml(list)}`).join('');
  };
  // The same record drawn again while it is analysed (clip saved, cut, numbers in): the screen keeps
  // its height until the player is back, so the page does not shrink and jump to the top (2026-12-01,
  // Stanley: "keď scrollnem dole a skončí daný krok, celý screen preblikne a scrollne ma hore").
  let holdT = 0;
  const release = () => { clearTimeout(holdT); $('rsi-result').style.minHeight = ''; };
  const show = (rec, who) => {
    const el = $('rsi-result'), again = current?.rec.id === rec.id && !el.classList.contains('hidden') && el.offsetHeight > 0;
    const y = again ? window.scrollY : null;
    if (again) { el.style.minHeight = `${el.offsetHeight}px`; clearTimeout(holdT); holdT = setTimeout(release, 4000); }
    current = { rec, who };
    $('rsi-result').classList.remove('hidden');
    $('rsi-result').innerHTML = rec.pending
      ? `<h2>${esc(athletes[who]?.name ?? '')} · odrazy</h2>${videoHtml(rec)}<div data-rsi-prog="${esc(rec.id)}">${pendingSteps(rec)}</div>`
      : `${headerHtml(rec, who)}${videoHtml(rec)}${resultHtml(rec)}`;
    // analysed before the 0.26.0 contact edges (2026-11-18): one tap analyses the saved clip again
    // and on every analysis with its clip, "Znovu analyzovať" (Stanley, 2026-11-23); the rare
    // "Prepočítať" stays in sight, the rest sits in the header's ⋯ (2026-12-01 design)
    const old = (rec.algo ?? 1) < RSI_ALGO;
    const recount = !rec.pending && !rec.error && rec.hasClip && old ? `<button class="btn primary" data-rsi-retry="${esc(rec.id)}">Prepočítať s novým meraním</button>` : '';
    // a chat about this clip with all its rebounds and the athlete's earlier ones (2026-12-01, Stanley:
    // "Claude by mal mať aj o opakovaných odrazoch, RSI a všetkom")
    const ask = !rec.pending && !rec.error && onAsk && cloudReady() ? `<button class="btn primary sp-ask" data-rsi-ask="${esc(rec.id)}">✦ Opýtaj sa Claude na tento cvik</button>` : '';
    $('rsi-result').insertAdjacentHTML('beforeend', rec.pending ? `<button class="btn danger" data-rsi-del>Zmazať</button>` : `${recount}${ask}`);
    if (y != null) window.scrollTo(0, y);
    // let go of the height once the player is back, staying wherever the page is then
    attachClip(rec).finally(() => { if (y == null) return; const at = window.scrollY; release(); if (Math.abs(window.scrollY - at) > 1) window.scrollTo(0, at); });
  };
  // The result's header (2026-12-01 design): the drill, whose (tap to swap), when, legs and box, and ⋯
  // with saving to Photos, analysing again and deleting.
  function headerHtml(rec, who) {
    const d = new Date(rec.at), when = `${d.getDate()}. ${d.getMonth() + 1}. ${d.toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })}`;
    const box = boxShown(rec) ? ` · debna ${boxShown(rec)} cm` : '';
    const old = (rec.algo ?? 1) < RSI_ALGO;
    const menu = [
      rec.marks?.length ? `<button data-rsi-burn="${esc(rec.id)}">Uložiť video s overlay do Fotiek</button>` : '',
      !rec.error && rec.hasClip && !old ? `<button data-rsi-retry="${esc(rec.id)}">Znovu analyzovať</button>` : '',
      '<button class="danger" data-rsi-del>Zmazať</button>',
    ].join('');
    return `<div class="rsi-head"><div class="rsi-title"><b>${esc(NAMES[rec.exercise] ?? rec.exercise ?? 'Odrazy')}</b>
      <small><button class="who-pill rsi-swap" data-rsi-swap>${esc(athletes[who]?.name ?? '')}<span class="who-swap" aria-hidden="true">⇄</span></button> ${when} · ${esc(LEG[rec.leg] ?? '')}${box}</small></div>
      <button class="rsi-more" data-rsi-more aria-label="Ďalšie možnosti" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button></div>
      <div class="rsi-menu" hidden>${menu}</div>`;
  }
  root.addEventListener('click', e => {
    const m = e.target.closest('[data-rsi-more]');
    if (!m) return;
    const menu = root.querySelector('.rsi-menu');
    if (!menu) return;
    menu.hidden = !menu.hidden; m.setAttribute('aria-expanded', String(!menu.hidden));
  });
  // A list kept to 200; the clips of records that fall off go too.
  const put = (a, list) => { const keep = list.slice(-200); for (const r of list.slice(0, list.length - keep.length)) if (r.hasClip) dropClip?.(r.id); save(a, keep); };
  // Measurements that look misread (2026-12-01, Stanley: "nech sa celé premeria to chybné meranie pri
  // otvorení appky a nech sa to neopakuje"): a contact under 80 ms; in a drop jump a first contact over
  // 280 ms (a touchdown read while the feet were still in the air: 304 ms for 250) or a long contact after
  // the landing (standing up out of the squat read as a second jump). Each such clip is analysed once
  // more with the server's current reading, on opening the app and after a new analysis; once only, so a
  // real slow contact stays as measured.
  function suspect(r) {
    const js = r?.jumps ?? [];
    if (!js.length || r.pending || r.error) return false;
    if (js.some(j => j.contactMs < 80)) return true;
    if (!String(r.exercise ?? '').startsWith('drop_jump')) return false;
    return js[0].contactMs > 280 || js.slice(1).some(j => j.contactMs >= 400);
  }
  const rechecks = [];
  let rechecking = false;
  // force: analysed again because the measuring changed, not because the numbers look misread
  function recheck(id, who, force = false) {
    if (!loadClip || !cloudReady() || rechecks.some(x => x.id === id)) return;
    rechecks.push({ id, who, force });
    if (!rechecking) runRechecks();
  }
  async function runRechecks() {
    rechecking = true;
    try {
      while (rechecks.length) {
        const { id, who, force } = rechecks.shift();
        while (busy) await new Promise(r => setTimeout(r, 800));
        const r = load(who).find(x => x.id === id);
        if (!r || !r.hasClip || r.pending || r.error) continue;
        if (force === 'leg' ? false : force ? (r.algo ?? 1) >= RSI_ALGO || r.redone >= RSI_ALGO : (r.rechecked ?? 0) >= 1 || !suspect(r)) continue;
        if (force !== 'leg') patch(who, id, x => { if (force) x.redone = RSI_ALGO; else x.rechecked = (x.rechecked ?? 0) + 1; });
        const blob = await loadClip(id).catch(() => null);
        if (!blob) continue;
        await analyze(new File([blob], 'rsi.mov', { type: blob.type || 'video/quicktime' }), null, { id, who }, true).catch(() => {});
      }
    } finally { rechecking = false; }
  }
  // on opening the app: every stored clip that looks misread, one after another. A re-measure the app was
  // closed in the middle of (still "pending" with its old numbers, 2026-12-01: the server had answered,
  // the phone never took it in) goes again.
  for (const a of Object.keys(athletes)) {
    const list = load(a);
    let changed = false;
    for (const r of list) if (r.pending && (r.rechecked >= 1 || r.redone >= 1) && (r.jumps?.length || r.standing?.length)) { r.pending = false; r.stage = null; r.error = null; r.rechecked = 0; changed = true; }
    if (changed) save(a, list);
  }
  setTimeout(() => { for (const a of Object.keys(athletes)) for (const r of load(a)) if (suspect(r) && !(r.rechecked >= 1)) recheck(r.id, a); }, 4000);
  // 2 Dec 2026 (Stanley: "dnes extrémne nepresne", then "dokonči"): that day's clips are analysed
  // again with the 0.50.14 measuring on their own (0.50.16: again, the first run kept the early numbers), once each, oldest first; a failed one keeps its numbers.
  // 0.50.16 (Stanley: "áno, prepočítaj"): every clip from 18 Nov on, saved from the early numbers, goes
  // too, newest first. Older ones keep the "Prepočítať s novým meraním" button.
  setTimeout(() => {
    const all = Object.keys(athletes).flatMap(a => load(a).map(r => ({ r, a })));
    all.filter(({ r }) => String(r.at) >= '2026-11-18' && (r.algo ?? 1) < RSI_ALGO && r.hasClip && !(r.redone >= RSI_ALGO))
      .sort((x, y) => String(y.r.at).localeCompare(String(x.r.at))).forEach(({ r, a }) => recheck(r.id, a, true));
    // 0.50.18: a leg spelled "left"/"right" is Claude's, not the pose's ('l'/'r'); the server now
    // lets the pose's two feet win (Stanley: pogos named single-leg). Those clips go again, once.
    all.filter(({ r }) => (r.leg === 'left' || r.leg === 'right') && r.hasClip && !r.legRedone).forEach(({ r, a }) => {
      patch(a, r.id, x => { x.legRedone = true; });
      recheck(r.id, a, 'leg');
    });
  }, 6000);
  // Rows of 4+ rebounds saved as drop jumps (24 Nov: 11 rebounds on the track, no box; a panning phone
  // made the first stand look like a box): repeated hops, and no box height asked. Once, on start.
  for (const a of Object.keys(athletes)) {
    const list = load(a);
    let changed = false;
    for (const r of list) if (String(r.exercise ?? '').startsWith('drop_jump') && (r.jumps?.length ?? 0) >= 4) { r.exercise = 'repeated_hops'; r.askBox = false; r.boxEstCm = null; changed = true; }
    if (changed) save(a, list);
  }
  // Records from before the screen (2 Dec 2026: RSI 72, 600 cm, 75 ms contacts on the day's hurdle
  // hops and pogo): their impossible rebounds leave the numbers once, on the phone, no new analysis.
  for (const a of Object.keys(athletes)) {
    const list = load(a); let ch = false;
    const out = list.map(r => ((r.screened ?? 0) >= SCREEN || r.pending || !(r.rawJumps ?? r.jumps)?.length ? r : (ch = true, screened(r))));
    if (ch) save(a, out);
  }
  // The 24 Nov rows were pogo over the cones (Stanley, 1 Dec: "Pogo cez klobúčiky nech sa to volá").
  for (const [a, id] of [['miska', 'rsi1795543127286'], ['miska', 'rsi1795543424837'], ['stanley', 'rsi1795543791234'], ['stanley', 'rsi1795544042422']]) {
    const list = load(a), r = list.find(x => x.id === id);
    if (r && r.exercise !== 'pogo_cones' && (r.exercise === 'repeated_hops' || String(r.exercise).startsWith('drop_jump'))) { r.exercise = 'pogo_cones'; r.askBox = false; r.boxEstCm = null; save(a, list); }
  }
  // Two drop jumps of 1 Dec got the analysis time (18:25, 19:00) over their filming time; the clips'
  // own creation dates say 14:36:24 and 14:35:41. Put back once.
  for (const [id, at] of [['rsi1796145403172', '2026-12-01T13:36:24.000Z'], ['rsi1796147987675', '2026-12-01T13:35:41.000Z']]) {
    const list = load('stanley'), r = list.find(x => x.id === id);
    if (r && r.at !== at && Date.parse(r.at) > Date.parse('2026-12-01T17:00:00Z')) { r.at = at; list.sort((x, y) => String(x.at).localeCompare(String(y.at))); save('stanley', list); }
  }
  const patch = (a, id, f) => { const list = load(a), x = list.find(r => r.id === id); if (x) { f(x); save(a, list); } return x; };

  // The open record's video in the app's own player (the one the jumps use: frames decoded onto a
  // canvas, step by step, ½× to ⅒×). A plain <video> showed a struck-out play button on the phone
  // (2026-11-15, cone hops at 60 fps). The marks are drawn over it frame by frame.
  let live = null;   // { id, box, player, input, v, seek, rate }
  const drop = () => { if (!live) return; live.player?.dispose?.(); live.input?.dispose?.(); live = null; };
  // The whole clip on screen becomes its cut while the analysis runs (2026-12-01, Stanley: "a čo
  // prehrávanie počas toho, ako prebiehajú kroky"): the new player is made beside the old one from the
  // cut in memory, then takes its place at the same moment (shift: the cut's start in the whole clip),
  // speed and playing or paused. The stored clip is written after, when nothing reads it any more.
  // false when the record is not on screen or has no player: the caller stores and redraws as before.
  async function swapClip(id, who, blob, shift) {
    const old = live;
    if (!makePlayer || old?.id !== id || !old.player || !old.box?.isConnected || current?.rec.id !== id) return false;
    const was = { t: (old.player.ts[old.player.index] ?? 0) - (old.player.ts[0] ?? 0) - shift, playing: old.player.playing, speed: old.player.speed };
    const nb = old.box.cloneNode(false), hold = old.box.getBoundingClientRect();
    nb.style.cssText = `position:absolute;left:-10000px;top:0;width:${hold.width}px;height:${hold.height}px;visibility:hidden`;
    document.body.appendChild(nb);
    let made;
    try { made = await makePlayer(nb, blob); } catch (e) { nb.remove(); console.warn('RSI clip swap failed', e); return false; }
    if (live !== old || !old.box.isConnected || current?.rec.id !== id) { made.player?.dispose?.(); made.input?.dispose?.(); nb.remove(); return false; }
    nb.style.cssText = '';
    old.box.replaceWith(nb);
    old.player.pause?.(); old.player.dispose?.(); old.input?.dispose?.();
    live = { id, box: nb, ...made };
    const p = made.player;
    nb.querySelector(`[data-speed="${was.speed}"]`)?.click();
    const ts = p.ts ?? [], t0 = ts[0] ?? 0;
    let i = 0; while (i < ts.length - 1 && ts[i] - t0 < was.t) i++;
    await p.show(Math.max(0, i));
    if (was.playing && was.t >= 0 && i < ts.length - 1) p.play();
    const rec = load(who).find(r => r.id === id);
    if (rec) wire(rec, live);
    return true;
  }
  async function attachClip(rec) {
    if (!rec?.hasClip || !loadClip) return;
    const box = root.querySelector(`[data-rsi-clip="${CSS.escape(rec.id)}"]`);
    if (!box) return;
    // The same record drawn again (its clip saved, its result in, a box height typed): the player
    // already there moves into the new screen and keeps playing. A new one each time restarted the
    // video and decoded the clip again while the analysis ran (2026-11-17: "prehrávanie seká").
    if (live?.id === rec.id && live.box && live.box !== box && (live.player || live.v)) {
      box.replaceWith(live.box);
      wire(rec, live);
      return;
    }
    drop();
    const id = rec.id, mine = { id, box };
    live = mine;
    const blob = await loadClip(id).catch(() => null);
    if (live !== mine || !box.isConnected) return;
    if (!blob) { box.innerHTML = '<p class="note">Video sa nenašlo v telefóne.</p>'; return; }
    if (makePlayer) {
      try {
        box.innerHTML = '';
        const made = await makePlayer(box, blob);
        if (live !== mine || !box.isConnected) { made.player?.dispose?.(); made.input?.dispose?.(); return; }
        Object.assign(mine, made);
      } catch (e) { console.warn('RSI clip: own player failed', e); mine.player = null; }
    }
    if (!mine.player) {
      box.innerHTML = `<video src="${URL.createObjectURL(blob)}" controls playsinline muted preload="metadata"></video>`;
      mine.v = box.querySelector('video');
    }
    wire(rec, mine);
  }
  // Seeking, speed and the scoreboard over the picture, for the record on the screen now.
  function wire(rec, mine) {
    const { player, v } = mine;
    const ts = player?.ts ?? [], t0 = ts[0] ?? 0;
    const timeAt = i => (ts[i] ?? 0) - t0;
    const frameAt = t => { let i = 0; while (i < ts.length - 1 && ts[i] - t0 < t) i++; return i; };
    mine.seek = t => { if (player) { player.pause(); player.show(frameAt(t)); } else if (v) { v.pause(); v.currentTime = t; } };
    mine.rate = r => { if (v) { v.playbackRate = r; v.defaultPlaybackRate = r; } };
    if (player) { player.frameHooks.length = 0; player.stage.querySelectorAll('.rsi-ov').forEach(el => el.remove()); }
    if (rec.pending) return;
    const ov = root.querySelector('.rsi-ov'), strip = [...root.querySelectorAll('.rsi-strip span')];
    // over the picture itself, not over the player's buttons
    if (ov && player) { player.stage.classList.add('rsi-stage'); player.stage.appendChild(ov); }
    const marks = rec.marks ?? [], times = (rec.jumps ?? []).map(j => j.t);
    let lastKey = '';
    const tick = t => {
      const m = marks.find(x => t >= x.from && t < x.to);
      const key = m ? `${m.title}|${m.big}` : '';
      if (ov && key !== lastKey) {
        lastKey = key;
        ov.classList.toggle('hidden', !m);
        ov.classList.toggle('hud', !!m?.hud);
        ov.innerHTML = !m ? '' : m.hud ? hudHtml(m.hud) : `<small>${esc(m.title)}</small><b>${esc(m.big)}</b>${m.small ? `<i>${esc(m.small)}</i>` : ''}`;
        // the ring fills when a new rebound comes up
        const arc = ov.querySelector('.hud-arc');
        if (arc) requestAnimationFrame(() => requestAnimationFrame(() => { arc.style.strokeDashoffset = arc.dataset.to; }));
      }
      strip.forEach((el, k) => el.classList.toggle('on', times[k] != null && t >= times[k]));
    };
    if (player) { player.frameHooks.push(i => tick(timeAt(i))); tick(timeAt(player.index)); return; }
    mine.tick = tick;
    if (mine.wired) { tick(v.currentTime); return; }   // the plain <video> keeps its listeners: they read the newest tick
    mine.wired = true;
    const loop = () => { if (!v.isConnected) return; mine.tick(v.currentTime); v.requestVideoFrameCallback?.(loop); };
    v.addEventListener('timeupdate', () => mine.tick(v.currentTime)); v.addEventListener('seeked', () => mine.tick(v.currentTime));
    v.requestVideoFrameCallback?.(loop);
    tick(0);
  }
  // The box height typed in when the video could not show it.
  const saveBox = input => {
    if (!input || !current) return;
    const cm = Math.round(parseFloat(String(input.value).replace(',', '.')));
    if (!(cm >= 5 && cm <= 120)) { input.value = ''; input.focus(); return; }
    const { rec, who } = current;
    rec.boxCm = cm; rec.boxFrom = 'typed'; rec.boxOk = true; rememberBox(who, cm);
    save(who, load(who).map(r => (r.id === rec.id ? rec : r)));
    show(rec, who); renderHistory();
  };
  root.addEventListener('change', e => { if (e.target.matches('[data-rsi-box]')) saveBox(e.target); });
  root.addEventListener('click', e => { if (e.target.closest('[data-rsi-box-ok]')) saveBox(root.querySelector('[data-rsi-box]')); });
  root.addEventListener('click', e => { const b = e.target.closest('[data-rsi-ask]'); if (b) onAsk?.(b.dataset.rsiAsk); });
  root.addEventListener('click', e => {
    // the scoreboard burned into a copy for Photos (an RSI clip filmed in the app already has it)
    const bn = e.target.closest('[data-rsi-burn]');
    if (bn) {
      const rec = Object.keys(athletes).flatMap(a => load(a)).find(r => r.id === bn.dataset.rsiBurn);
      if (rec && loadClip) loadClip(rec.id).then(blob => { if (!blob) return alert('Video sa v telefóne nenašlo.'); return burnAndSave(bn, blob, marksTimeline(rec.marks), { name: 'rsi' }); });
      return;
    }
    const rt = e.target.closest('[data-rate]');
    if (rt) {
      live?.rate?.(+rt.dataset.rate);
      root.querySelectorAll('[data-rate]').forEach(x => x.classList.toggle('on', x === rt));
      return;
    }
    // a row of the table: the video jumps to that rebound
    const sk = e.target.closest('[data-seek]');
    if (sk) {
      live?.seek?.(Math.max(0, +sk.dataset.seek - 0.05));
      root.querySelector('[data-rsi-clip]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const re = e.target.closest('[data-rsi-retry]');
    if (re && current && loadClip) {
      const { rec, who } = current;
      loadClip(rec.id).then(blob => { if (blob) analyze(new File([blob], 'rsi.mov', { type: blob.type || 'video/quicktime' }), null, { id: rec.id, who }); else alert('Video sa v telefóne nenašlo.'); });
    }
  });
  root.addEventListener('click', e => {
    const del = e.target.closest('[data-rsi-del]');
    if (!del || !current || !armOrGo(del)) return;
    const { rec, who } = current;
    drop();
    save(who, load(who).filter(r => r.id !== rec.id));
    if (rec.hasClip) dropClip?.(rec.id);
    current = null;
    $('rsi-result').classList.add('hidden'); $('rsi-result').innerHTML = '';
    renderHistory(); onDeleted(rec);
  });
  // Wrong person: the result moves to the other athlete's history.
  root.addEventListener('click', e => {
    if (!e.target.closest('[data-rsi-swap]') || !current) return;
    const { rec, who } = current, to = Object.keys(athletes).find(a => a !== who);
    save(who, load(who).filter(r => r.id !== rec.id));
    const list = load(to); list.push(rec); list.sort((x, y) => String(x.at).localeCompare(String(y.at))); save(to, list);
    rememberAthlete(to);
    show(rec, to); renderHistory();
  });

  // The record exists from the moment the clip is in (pending, with its video), so it can be
  // watched at once; the numbers and the overlay fill it in when the analysis lands (Stanley,
  // 2026-11-14: "video hneď a čísla neskôr", as for the sprint). retry: { id, who } of a pending one.
  // The pending record with its video, on screen at once (1 Dec, Stanley: after filming a drop jump
  // nothing showed for 3, then 10 minutes, unlike a jump). The cut and the upload come after it, and a
  // clip filmed while another is still being read shows at once too, waiting its turn.
  let lastPid = 0;
  // the whole clip's save, per record: the cut's copy is written only after it (2026-12-01: a save of the
  // whole clip finishing last would leave it under numbers that sit on the cut)
  const saving = new Map();
  // A clip from the phone is cut before the upload: its watching copy comes from the cut, so none is
  // encoded from the whole clip meanwhile (it competed with the cut for the phone; 2026-12-01).
  const willCut = file => !!file?.nativePath && cloudReady();
  function addPending(file, pwho, stage = 'Nahrávam video', quiet = false) {
    const opts = { view: !willCut(file) };
    // the same clip uploaded again: its record, under whoever it was saved for (dedupe.js, 2026-12-01)
    for (const w of Object.keys(athletes)) {
      const dup = load(w).find(r => (!r.pending || r.error) && sameFilm(r.at, file?.lastModified ?? null));
      if (!dup) continue;
      // the player must let go of the stored clip before it is written over (1 Dec: a re-upload
      // replaced the file under the playing video and every frame failed "object can not be found")
      if (current?.rec.id === dup.id) drop();
      const x = patch(w, dup.id, r => { r.uploads = (r.uploads ?? 1) + 1; r.pending = true; r.error = null; r.stage = stage; r.hasClip = false; });
      if (saveClip) saving.set(dup.id, saveClip(dup.id, file, opts).then(() => { const y = patch(w, dup.id, r => { r.hasClip = true; }); if (y && current?.rec.id === dup.id) show(y, w); }).catch(() => {}));
      if (!quiet || !current) show(x, w);
      onDone({ rec: x, who: w }, quiet ? { quiet: true } : undefined);
      return { id: dup.id, who: w };
    }
    lastPid = Math.max(Date.now(), lastPid + 1);
    const pid = `rsi${lastPid}`;
    const pend = { id: pid, at: new Date(file?.lastModified || Date.now()).toISOString(),   // filmed, not uploaded (2026-11-29)
      file: file?.name ?? '', pending: true, stage, hasClip: false, jumps: [], standing: [] };
    const list = load(pwho); list.push(pend); put(pwho, list);
    if (saveClip) saving.set(pid, saveClip(pid, file, opts).then(() => { const x = patch(pwho, pid, r => { r.hasClip = true; }); if (x && current?.rec.id === pid) show(x, pwho); }).catch(() => {}));
    // a later clip of several picked at once waits in the list: the screen keeps the one being watched
    if (!quiet || !current) show(pend, pwho);
    onDone({ rec: pend, who: pwho }, quiet ? { quiet: true } : undefined);   // opens the screen now: the video first
    return { id: pid, who: pwho };
  }

  // pre: { id, who } of a pending record addPending already made for this clip (a filmed one)
  async function analyze(file, filmed = null, retry = null, quiet = false, pre = null) {
    if (busy && !filmed && !retry) return;
    // A background re-analysis (recheck) is silent: no progress line, the pick button stays live and
    // the athlete's own clip never waits on it (2026-12-03, 0.50.17's queue of ~60 old clips showed
    // "Nahrávam video…" over and over and disabled the button, so his new clips went nowhere).
    const bg = quiet && !!retry && !filmed && !pre;
    const who = getAthlete(), el = $('rsi-progress');
    // the progress line, here and on the Tréning tab
    const prog = bg ? { classList: { add() {}, remove() {} }, set textContent(t) {} }
      : { classList: el.classList, set textContent(t) { el.textContent = t; onProgress(t); } };
    if (!cloudReady()) {
      const msg = 'Najprv ulož prístupový kľúč v nastaveniach.';
      prog.classList.remove('hidden'); prog.textContent = msg;
      if (pre) { const x = patch(pre.who, pre.id, r => { r.error = msg; r.stage = null; }); if (x && current?.rec.id === pre.id) show(x, pre.who); }
      if (filmed) cam.finalize({ id: filmed.id, marks: [] }).catch(() => {});
      return;
    }
    if (!bg) { busy = true; $('rsi-pick').classList.add('disabled'); }
    prog.classList.remove('hidden'); prog.textContent = filmed ? 'Rozoberám natočené video…' : 'Nahrávam video…';
    // a long clip goes to the server as the jump alone (2026-11-18: "orezať pred serverom"); the
    // whole clip follows only when no jump comes back from the cut one
    let full = null, cutFrom = 0, viewP = null, usedFull = false;
    let pid = retry?.id ?? pre?.id ?? null, pwho = retry?.who ?? pre?.who ?? who.id;
    if (!pid) ({ id: pid, who: pwho } = addPending(file, pwho, 'Nahrávam video', quiet));
    else if (!bg) {
      const x = patch(pwho, pid, r => { r.error = null; r.stage = 'Nahrávam video'; r.pending = true; });
      if (x && current?.rec.id === pid) show(x, pwho);
    }
    if ((!retry || pre) && file?.nativePath) {
      // the cut is its own step with a percentage (2026-12-01: it takes a while on a long clip)
      const cutStage = p => {
        const t = `Orezávam video${p > 0 ? ` ${p} %` : ''}`;
        const x = patch(pwho, pid, r => { r.stage = t; });
        prog.textContent = t;
        const box = current?.rec.id === pid && root.querySelector(`[data-rsi-prog="${CSS.escape(pid)}"]`);
        if (box && x) box.innerHTML = pendingSteps(x);
      };
      cutStage(0);
      const t = await trimJump(file.nativePath, undefined, cutStage, file.lastModified);
      // not cut (short clip, a series, or the cut failed): the whole clip is the one to watch
      if (!t) Promise.resolve(saving.get(pid)).then(() => saveClip?.(pid, file)).catch(() => {});
      if (t) {
        full = file; file = t.file; cutFrom = t.from;
        // The record's video is the cut, so the numbers' frames sit on it; its watching copy (keyframe
        // every 4 frames, for smooth scrubbing) is written now beside the upload instead of before it
        // (2026-12-01: the cut itself became a fast copy of the filmed frames).
        const src = full.nativePath, a = t.from, b = t.to;
        viewP = trimRange(src, a, b, undefined, full.lastModified).then(async v => {
          if (!v || usedFull) return;
          await saving.get(pid);
          // on screen: the player moves to the cut at the same moment and keeps playing
          if (await swapClip(pid, pwho, v.file, v.from)) { await saveClip?.(pid, v.file); return; }
          if (current?.rec.id === pid) drop();
          patch(pwho, pid, r => { r.hasClip = false; });
          await saveClip?.(pid, v.file);
          const x = patch(pwho, pid, r => { r.hasClip = true; });
          if (x && current?.rec.id === pid) show(x, pwho);
        }).catch(() => {});
      }
      const x = patch(pwho, pid, r => { r.stage = 'Nahrávam video'; });
      const box = current?.rec.id === pid && root.querySelector(`[data-rsi-prog="${CSS.escape(pid)}"]`);
      if (box && x) box.innerHTML = pendingSteps(x);
    }
    let lastStage = '';
    try {
      const athletesNow = await roster();
      // the numbers as soon as they exist (2026-11-18); the drill's name follows in the final result
      const early = ({ result }) => {
        if (!result?.naming || !(result.jumps?.length || result.standing?.length)) return;
        // the time stays the filming time (2026-12-01: the first numbers wrote the analysis time over it,
        // "má tam byť čas videa, nie 19:00")
        const x = patch(pwho, pid, r => Object.assign(r, record(result, file), { id: pid, at: r.at, pending: false, naming: true, error: null, algo: RSI_ALGO }));
        if (x && current?.rec.id === pid) show(x, pwho);
      };
      const cloud = f => analyzeInCloud(f, {
        sex: who.sex, name: who.name, height: who.height, mode: 'rsi', boxCm: null, athletes: athletesNow, onResult: early,
        onProgress: p => {
          const t = `${p.stage}${p.total > 1 ? ` ${Math.round((100 * p.done) / p.total)} %` : ''}…`;
          if (t === lastStage) return;
          lastStage = t; prog.textContent = t;
          // only the steps are redrawn, so the video keeps playing
          const box = current?.rec.id === pid && root.querySelector(`[data-rsi-prog="${CSS.escape(pid)}"]`);
          if (box) box.innerHTML = pendingSteps({ ...current.rec, stage: t });
        },
      });
      let { result } = await cloud(file);
      // the cut clip came back without a jump: the whole clip, kept as the clip from now on
      if (full && (result?.error || !(result?.jumps?.length || result?.standing?.length))) {
        file = full; cutFrom = 0; usedFull = true;
        ({ result } = await cloud(full));
        if (viewP) await viewP;
        if (current?.rec.id === pid) drop();
        if (saveClip) await saveClip(pid, full).catch(() => {});
      }
      // the cut's watching copy is the record's video before the numbers land on it
      if (viewP && !usedFull) await viewP;
      if (result?.error) throw new CloudError(result.error);
      const old = load(pwho).find(r => r.id === pid);
      const rec = { ...record(result, file), id: pid, at: old?.at ?? new Date().toISOString(), hasClip: !!old?.hasClip, algo: RSI_ALGO,
        ...(old?.uploads > 1 ? { uploads: old.uploads } : {}), ...(old?.rechecked ? { rechecked: old.rechecked } : {}), ...(old?.boxFrom === 'typed' ? { boxCm: old.boxCm, boxFrom: 'typed', ...(old.boxOk != null ? { boxOk: old.boxOk } : {}) } : {}) };
      const id = result.who?.id in athletes ? result.who.id : pwho;
      if (rec.askBox && !rec.boxCm && lastBox(id)) { rec.boxCm = lastBox(id); rec.boxFrom = 'typed'; rec.boxOk = false; }
      rememberAthlete(id);
      // the pending record becomes the result, under whoever the server saw
      save(pwho, load(pwho).filter(r => r.id !== pid));
      const list = load(id); list.push(rec); list.sort((x, y) => String(x.at).localeCompare(String(y.at))); put(id, list);
      prog.classList.add('hidden'); if (!bg) onProgress('');
      if (!current || current.rec.id === pid) show(rec, id);
      renderHistory();
      onDone({ rec, who: id }, { quiet: true });
      // numbers that look like a misread are measured once more on their own (the pose varies run to run)
      if (suspect(rec) && !(rec.rechecked >= 1)) recheck(rec.id, id);
      // the filmed clip goes to Photos now, once, with the numbers on it
      // the marks go on the whole recording: times in a cut clip start cutFrom later there
      if (filmed) cam.finalize({ id: filmed.id, marks: rsiMarks(result).map(m => ({ ...m, from: m.from + cutFrom, to: m.to + cutFrom })) }).catch(() => {});
    } catch (err) {
      const msg = err?.message || 'Analýza zlyhala. Skús to znova.';
      // a background re-analysis that fails leaves the record exactly as it was
      if (bg) return;
      prog.textContent = msg;
      // a clip uploaded again keeps the numbers it had when the new reading fails
      const x = patch(pwho, pid, r => { r.error = msg; r.stage = null; if (r.jumps?.length || r.standing?.length) r.pending = false; });
      if (x && current?.rec.id === pid) show(x, pwho);
      onDone({ rec: x, who: pwho }, { quiet: true });
      if (filmed) cam.finalize({ id: filmed.id, marks: [] }).catch(() => {});   // saved as filmed, never lost
    } finally {
      if (!bg) { busy = false; $('rsi-pick').classList.remove('disabled'); }
    }
  }
  // Several clips picked at once (2026-12-01, Stanley: "nech vidím všetky videá v zozname v poradí
  // ... a nech sa robia jeden po druhom, lebo potom to skáče hore dole"): every clip is listed at once
  // with its video, oldest filmed first, the rest "Čaká na rozbor"; they are read one after another in
  // that order. picked: Files, or the picker's { path, name, recordedAt } (read again at their turn,
  // so a whole training is never in memory at once). The first clip's screen opens.
  const filmedAt = f => (f instanceof File ? f.lastModified : Number(f?.recordedAt)) || 0;
  async function readPicked(f) {
    if (f instanceof File) return f;
    try {
      const blob = await (await fetch(globalThis.Capacitor.convertFileSrc(f.path))).blob();
      return withPath(new File([blob], f.name || `video-${Date.now()}.mov`, { type: blob.type || 'video/quicktime', lastModified: f.recordedAt || Date.now() }), f.path);
    } catch { return null; }
  }
  let queued = Promise.resolve();
  function enqueue(picked) {
    const list = [...(picked ?? [])].sort((a, b) => filmedAt(a) - filmedAt(b));
    const run = queued.then(async () => {
      const jobs = [];
      for (const [k, f] of list.entries()) {
        const file = await readPicked(f);
        if (!file) continue;
        jobs.push({ f, file: k === 0 ? file : null, pre: addPending(file, getAthlete().id, jobs.length ? 'Čaká na rozbor' : 'Nahrávam video', jobs.length > 0) });
      }
      for (const [k, job] of jobs.entries()) {
        while (busy) await new Promise(r => setTimeout(r, 500));
        const file = job.file ?? await readPicked(job.f);
        if (!file) { const x = patch(job.pre.who, job.pre.id, r => { r.error = 'Video sa nepodarilo otvoriť.'; r.stage = null; }); if (x && current?.rec.id === job.pre.id) show(x, job.pre.who); continue; }
        job.file = null;
        await analyze(file, null, null, k > 0, job.pre).catch(() => {});
      }
    });
    queued = run.catch(() => {});
    return run;
  }
  // on the phone the button opens Photos for the original files (the input's copy would be 30 fps)
  $('rsi-pick').addEventListener('click', async e => {
    if (!globalThis.Capacitor?.isNativePlatform?.() || $('rsi-pick').classList.contains('disabled')) return;
    e.preventDefault();
    let files;
    try { files = await pickOriginals(); } catch (err) { return alert(`Galériu sa nepodarilo otvoriť: ${err?.message ?? err}`); }
    await enqueue(files ?? []);
  });
  $('rsi-file').addEventListener('change', e => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (file) analyze(file);
  });
  if (cam) {
    // the server starts while the athlete films, so the numbers don't wait for it (2026-11-18)
    $('rsi-film').addEventListener('click', () => { if (cloudReady()) warmCloud(); cam.open({ fps: 240, mode: 'rsi', freelap: false }).catch(err => alert(`Kameru sa nepodarilo otvoriť: ${err?.message ?? err}`)); });
    // Filmed clips, one at a time; the camera can stay open meanwhile.
    const queue = [];
    cam.on('recorded', async d => {
      if (d.mode !== 'rsi' || !d.raw) return;
      let file;
      try {
        const src = globalThis.Capacitor?.convertFileSrc?.(d.raw) ?? d.raw;
        const blob = await (await fetch(src)).blob();
        file = withPath(new File([blob], 'rsi.mov', { type: 'video/quicktime', lastModified: d.recordedAt ?? Date.now() }), d.raw);
      } catch { cam.finalize({ id: d.id, marks: [] }).catch(() => {}); return; }
      // on screen now, like a filmed jump; the reading itself goes one clip at a time
      const pre = addPending(file, getAthlete().id, queue.length ? 'Čaká na rozbor' : 'Nahrávam video');
      queue.push({ d, file, pre });
      if (queue.length > 1) return;
      while (queue.length) {
        const job = queue[0];
        try { await analyze(job.file, job.d, null, false, job.pre); }
        catch { cam.finalize({ id: job.d.id, marks: [] }).catch(() => {}); }
        queue.shift();
      }
    });
    cam.on('saved', d => { if (d.mode === 'rsi') { const prog = $('rsi-progress'); prog.classList.remove('hidden'); prog.textContent = d.message ?? ''; onProgress(d.message ?? ''); } });
  }
  // localhost only: lets a developer render a stored result without a server run
  if (['localhost', '127.0.0.1'].includes(location.hostname)) { window.__rsiShow = (rec, who = getAthlete().id) => { show(rec, who); renderHistory(); }; window.__rsiEnqueue = enqueue; }
  const film = () => cam?.open({ fps: 240, mode: 'rsi', freelap: false }).catch(err => alert(`Kameru sa nepodarilo otvoriť: ${err?.message ?? err}`));
  // A clip left pending by a closed app has no upload behind it any more: say so, keep the video.
  for (const a of Object.keys(athletes)) {
    const list = load(a); let ch = false;
    for (const r of list) if (r.pending && !r.error) { r.error = 'Analýza sa prerušila (appka sa zavrela). Video je uložené, skús znova.'; ch = true; }
    if (ch) save(a, list);
  }
  return {
    shown() { renderHistory(); },
    film, analyze, enqueue, busy: () => busy,
    nameOf: k => NAMES[k] ?? k ?? null,
    // One clip for a chat: every rebound, and the athlete's best per day and drill before it.
    contextOf(id) {
      const hit = Object.keys(athletes).flatMap(a => load(a).map(rec => ({ rec, who: a }))).find(x => x.rec.id === id);
      if (!hit) return null;
      const { rec, who } = hit;
      return { cvik: NAMES[rec.exercise] ?? rec.exercise ?? null, kto: athletes[who]?.name ?? null, natocene: rec.at, noha: LEG[rec.leg] ?? rec.leg ?? null,
        debnaCm: rec.boxCm ?? null, fps: rec.fps ?? null, presnostRsiPct: rec.rsiErrPct ?? null,
        odrazy: (rec.jumps ?? []).map((j, k) => ({ c: k + 1, zemMs: j.contactMs, letMs: j.flightMs, vyskaCm: j.heightCm, rsi: j.rsi, letDelenoZem: j.ri, pomaly: !!j.slow, dopadVPodrepe: !!j.landingFlexed })),
        najlepsich5: rec.best5 ?? null, vyskokyZMiesta: rec.standing ?? [], historia: rsiHistory(who) };
    },
    history: who => rsiHistory(who),
    records: () => Object.keys(athletes).flatMap(a => load(a).map(rec => ({ rec, who: a }))),
    open(id, who) { const rec = load(who).find(r => r.id === id); if (rec) show(rec, who); },
    // a swiped row's Vymazať (app.js)
    remove(id, who) {
      for (const w of who && athletes[who] ? [who] : Object.keys(athletes)) {
        const rec = load(w).find(r => r.id === id);
        if (!rec) continue;
        if (current?.rec.id === id) { drop(); current = null; $('rsi-result').classList.add('hidden'); $('rsi-result').innerHTML = ''; }
        save(w, load(w).filter(r => r.id !== id));
        if (rec.hasClip) dropClip?.(id);
      }
      renderHistory();
    },
    // One line for the Tréning and História lists.
    summary({ rec, who }) {
      if (rec.pending) return { kind: 'rsi', id: rec.id, who, at: Date.parse(rec.at), pending: true, uploads: rec.uploads ?? 1, title: `${athletes[who]?.name ?? ''} · odrazy`, sub: rec.error ? 'analýza zlyhala' : 'analýza beží…', value: '…', valueSub: '' };
      const b = bestOf(rec), st = (rec.standing ?? []).reduce((x, y) => (!x || y.heightCm > x.heightCm ? y : x), null);
      const name = NAMES[rec.exercise] ?? rec.exercise, leg = rec.leg && rec.leg !== 'both' && rec.leg !== 'lr' ? ` ${LEG[rec.leg] ?? ''}` : '';
      return {
        kind: 'rsi', id: rec.id, who, at: Date.parse(rec.at), uploads: rec.uploads ?? 1,
        title: `${athletes[who]?.name ?? ''} · ${name}${leg}${boxShown(rec) ? ` ${boxShown(rec)} cm` : ''}`,
        sub: b ? `zem ${num((rec.best5?.contactMs ?? b.contactMs) / 1000, 3)} · let ${num(b.flightMs / 1000, 3)}` : st ? `let ${num(st.flightMs / 1000, 3)} s` : '',
        value: b ? num(rec.best5?.rsi ?? b.rsi, 2) : st ? num(st.heightCm, 1) : '–', valueSub: b ? 'RSI' : st ? 'cm' : '',
      };
    },
  };
}
