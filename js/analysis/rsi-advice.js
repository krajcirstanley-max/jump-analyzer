// The blue card of the RSI screen: what this series could give, from numbers the athlete has already
// shown and nothing else (Stanley 2026-12-03: "Cieľ je vždy kontakt pod 0,2 s, až potom je to výška,
// na RSI a hocičom"). No norm and no invented target is in here: the only fixed number is his own
// goal for the ground contact, 200 ms.
//
// RSI = rebound height / ground contact (m/s).
//
// The rule, by what the series holds:
//   'contact'   no rebound of the series is under 200 ms. The contact comes first: the rebound with
//               the shortest contact keeps its height and gets a 200 ms contact (0,485 m / 0,200 s =
//               2,43). The card cites his most recent series of the same drill that had a rebound
//               under 200 ms, when there is one.
//   'height'    the series has a rebound under 200 ms, so height is the lever: the best of those
//               rebounds keeps its contact and gets the greatest height he has shown at a contact under
//               200 ms in this drill (in this series or another one).
//   'top'       under 200 ms and nothing he has shown would lift it: the card says what he has.
//   'standing'  a jump from standing (CMJ, squat jump) has no ground contact to shorten and no RSI:
//               the height against his highest in the same drill.
//   'none'      a drill the app could not name, or nothing measured: no card.
// An estimate is given only when it is above the best RSI of the series.
export const GOAL_MS = 200;

const STANDING = new Set(['cmj', 'squat_jump']);
// every drill with a rebound off the ground (js/analysis/rsi.js names drop_jump, drop_jump_single,
// repeated_hops and hops itself; the server's reading of the frames adds the rest)
const REACTIVE = new Set(['drop_jump', 'drop_jump_single', 'pogo', 'pogo_cones', 'repeated_hops', 'hops', 'hurdle_hops', 'single_leg_hops']);
export const drillKind = ex => (STANDING.has(ex) ? 'standing' : REACTIVE.has(ex) ? 'reactive' : 'none');

const legGroup = l => (l === 'l' || l === 'left' ? 'left' : l === 'r' || l === 'right' ? 'right' : 'both');
// the same drill on the same legs ("both" and "lr" are both legs)
export const sameDrill = (a, b) => (a?.exercise ?? '') === (b?.exercise ?? '') && legGroup(a?.leg) === legGroup(b?.leg);
// the athlete's other measured clips of the drill
export function drillHistory(rec, all = []) {
  return all.filter(r => r && r.id !== rec.id && !r.pending && sameDrill(r, rec) && ((r.jumps?.length ?? 0) || (r.standing?.length ?? 0)));
}

// height in cm with one decimal and a contact in ms give the RSI to two decimals without the
// binary rounding of 2.425 (48,5 cm over 200 ms is 2,43)
export const estRsi = (heightCm, contactMs) => Math.round((Math.round(heightCm * 10) * 100) / contactMs) / 100;

const pick = (j, k) => ({ k, contactMs: j.contactMs, heightCm: j.heightCm, rsi: j.rsi });
const bestRebound = jumps => jumps.reduce((b, j, k) => (b == null || j.rsi > jumps[b].rsi ? k : b), null);

function pbOf(now, others, value) {
  let top = null;
  for (const r of others) for (const v of value(r)) if (top == null || v > top.v) top = { v, at: r.at };
  if (!top) return { kind: 'first' };
  return now > top.v ? { kind: 'new', other: top.v, at: top.at } : now === top.v ? { kind: 'equal', other: top.v, at: top.at } : { kind: 'below', other: top.v, at: top.at };
}

export function rsiWhatIf(rec, all = []) {
  const kind = drillKind(rec?.exercise), jumps = rec?.jumps ?? [], others = drillHistory(rec ?? {}, all);
  if (kind === 'standing') {
    const st = rec.standing ?? [];
    if (!st.length) return { state: 'none' };
    const nowCm = Math.max(...st.map(j => j.heightCm));
    return { state: 'standing', n: st.length, nowCm, pb: pbOf(nowCm, others, r => (r.standing ?? []).map(j => j.heightCm)) };
  }
  if (kind !== 'reactive' || !jumps.length) return { state: 'none' };
  const n = jumps.length, bk = bestRebound(jumps), best = pick(jumps[bk], bk);
  const pb = pbOf(best.rsi, others, r => (r.jumps ?? []).map(j => j.rsi));
  const fast = jumps.map(pick).filter(j => j.contactMs < GOAL_MS);
  if (!fast.length) {
    // the shortest contact; of two equal ones the higher rebound
    const shortest = jumps.map(pick).reduce((a, j) => (j.contactMs < a.contactMs || (j.contactMs === a.contactMs && j.heightCm > a.heightCm) ? j : a));
    const est = estRsi(shortest.heightCm, GOAL_MS);
    const was = others.filter(r => (r.jumps ?? []).some(j => j.contactMs < GOAL_MS)).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] ?? null;
    return { state: 'contact', n, best, shortest, est: est > best.rsi ? est : null, pb, fastBefore: was ? { at: was.at } : null };
  }
  const anchor = fast.reduce((a, j) => (j.rsi > a.rsi ? j : a));
  // the greatest height at a contact under 200 ms: this series first, then his other series
  let target = null;
  for (const j of fast) if (j !== anchor && (!target || j.heightCm > target.heightCm)) target = { heightCm: j.heightCm, contactMs: j.contactMs, k: j.k, at: null };
  for (const r of others) for (const j of r.jumps ?? []) if (j.contactMs < GOAL_MS && (!target || j.heightCm > target.heightCm)) target = { heightCm: j.heightCm, contactMs: j.contactMs, k: null, at: r.at };
  if (target && !(target.heightCm > anchor.heightCm)) target = null;
  const est = target ? estRsi(target.heightCm, anchor.contactMs) : null;
  const out = { n, fastN: fast.length, best, anchor, target, pb };
  return est != null && est > best.rsi ? { state: 'height', ...out, est } : { state: 'top', ...out, est: null };
}

// ---------- the words ----------
const num = (x, dp) => Number(x).toFixed(dp).replace('.', ',');
const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
const hm = d => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
// when another series was, said from the day the screen is read on
export function whenSay(at, { recAt = null, now = Date.now() } = {}) {
  const d = new Date(at);
  if (sameDay(d, now)) return `dnes o ${hm(d)}`;
  if (recAt != null && sameDay(d, recAt)) return `v ten deň o ${hm(d)}`;
  return `${d.getDate()}. ${d.getMonth() + 1}.`;
}
// "zo 4. odrazu", "z 3. odrazu"; "vo 4. odraze", "v 2. odraze"
export const zo = n => (/^(4|6|7|14|16|17|[467]\d|100)$/.test(String(n)) ? 'zo' : 'z');
const vo = n => (n === 4 ? 'vo' : 'v');
const pbLine = (pb, f = x => num(x, 2)) => (pb.kind === 'first' ? 'prvé meranie cviku' : pb.kind === 'new' ? 'tvoj osobák' : pb.kind === 'equal' ? 'vyrovnaný osobák' : `osobák ${f(pb.other)}`);

// The card as words. Each column: { label, pre, big, unit, line, strong }; `lead` is the bold
// sentence, `text` the rest. Numbers come formatted (decimal comma).
export function rsiCard(w, { at = null, now = Date.now(), female = false } = {}) {
  if (!w || w.state === 'none') return null;
  // a date ends in a full stop of its own ("18. 11."): none is added after it
  const a = female ? 'a' : '', say = t => whenSay(t, { recAt: at, now }), end = t => (t.endsWith('.') ? t : `${t}.`);
  if (w.state === 'standing') {
    // a first jump of the drill has nothing to be set against: the head says it all, no card
    if (w.pb.kind === 'first') return null;
    const below = w.pb.kind === 'below';
    return {
      label: below ? 'Čo sa dá z tohto výskoku' : 'Tento výskok', one: true,
      left: { label: 'Výška', big: num(below ? w.pb.other : w.nowCm, 1), unit: 'cm', line: below ? `teraz ${num(w.nowCm, 1)}` : w.n > 1 ? `najvyšší ${zo(w.n)} ${w.n}` : '', strong: below ? `osobák, ${say(w.pb.at)}` : pbLine(w.pb, x => num(x, 1)) },
      lead: below ? `${num(w.pb.other, 1)} cm si v tomto cviku už vyskočil${a}.` : 'Najvyšší výskok, aký máš v tomto cviku zmeraný.',
      text: below ? `Tento výskok má ${num(w.nowCm, 1)} cm.` : w.pb.kind === 'new' ? `Druhý najvyšší má ${num(w.pb.other, 1)} cm.` : '',
    };
  }
  const many = w.n > 1, label = many ? 'Čo sa dá z tejto série' : 'Čo sa dá z tohto odrazu';
  const of = j => (many ? ` ${zo(j.k + 1)} ${j.k + 1}. odrazu` : '');
  const rsiNow = { label: 'RSI', big: num(w.best.rsi, 2), line: many ? 'najlepší odraz' : 'tento odraz', strong: pbLine(w.pb) };
  const rsiEst = { label: 'RSI', big: num(w.est ?? 0, 2), line: `teraz ${num(w.best.rsi, 2)}`, strong: pbLine(w.pb) };
  if (w.state === 'contact') {
    const same = w.best.k === w.shortest.k;
    return {
      label,
      left: { label: 'Kontakt', pre: 'pod', big: String(GOAL_MS), unit: 'ms', line: many && !same ? `teraz ${w.best.contactMs} pri najlepšom` : `teraz ${w.best.contactMs}`, strong: !many ? '' : same ? 'najkratší v sérii' : `najkratší ${w.shortest.contactMs}` },
      right: w.est != null ? rsiEst : rsiNow,
      lead: `Čo treba: najprv kontakt pod ${GOAL_MS} ms, až potom výška.`,
      text: [w.est != null ? `Pri výške ${num(w.shortest.heightCm, 1)} cm${of(w.shortest)} dáva kontakt ${GOAL_MS} ms RSI ${num(w.est, 2)}.` : `Najkratší kontakt ${many ? 'série ' : ''}je ${w.shortest.contactMs} ms.`,
        w.fastBefore ? end(`Pod ${GOAL_MS} ms si bol${a} ${say(w.fastBefore.at)}`) : ''].filter(Boolean).join(' '),
    };
  }
  const count = many ? `${w.fastN} z ${w.n}` : '';
  if (w.state === 'height') {
    return {
      label,
      left: { label: `Výška pod ${GOAL_MS} ms`, big: num(w.target.heightCm, 1), unit: 'cm', line: `teraz ${num(w.anchor.heightCm, 1)} pri ${w.anchor.contactMs} ms`, strong: count ? `pod ${GOAL_MS} ms: ${count}` : '' },
      right: rsiEst,
      lead: `Čo treba: kontakt pod ${GOAL_MS} ms máš, teraz výška.`,
      text: `Pri kontakte ${w.anchor.contactMs} ms${of(w.anchor)} dáva výška ${num(w.target.heightCm, 1)} cm RSI ${num(w.est, 2)}. ${end(`Tak vysoko si pod ${GOAL_MS} ms skočil${a} ${w.target.at ? say(w.target.at) : `${vo(w.target.k + 1)} ${w.target.k + 1}. odraze`}`)}`,
    };
  }
  // 'top'
  return {
    label: many ? 'Táto séria' : 'Tento odraz',
    left: { label: 'Kontakt', big: String(w.anchor.contactMs), unit: 'ms', line: `pod ${GOAL_MS} ms`, strong: count ? `${count} odrazov` : '' },
    right: rsiNow,
    lead: `Kontakt pod ${GOAL_MS} ms máš, teraz výška.`,
    text: w.target ? end(`Najvyššie si pod ${GOAL_MS} ms skočil${a} ${num(w.target.heightCm, 1)} cm, ${w.target.at ? say(w.target.at) : `${vo(w.target.k + 1)} ${w.target.k + 1}. odraze`}`)
      : `${num(w.anchor.heightCm, 1)} cm${of(w.anchor)} je najviac, čo si pod ${GOAL_MS} ms v tomto cviku skočil${a}.`,
  };
}

// The strong point of the series: one measured fact, the first that holds. null when none does.
export function rsiStrength(rec, all = []) {
  const kind = drillKind(rec?.exercise), jumps = rec?.jumps ?? [], others = drillHistory(rec ?? {}, all);
  if (kind === 'standing') {
    const st = rec.standing ?? [];
    if (!st.length || !others.length) return null;
    const now = Math.max(...st.map(j => j.heightCm)), was = Math.max(...others.flatMap(r => (r.standing ?? []).map(j => j.heightCm)), -Infinity);
    return now > was ? `najvyšší výskok, aký máš v tomto cviku zmeraný, ${num(now, 1)} cm.` : null;
  }
  if (kind !== 'reactive' || !jumps.length) return null;
  const n = jumps.length, cs = jumps.map(j => j.contactMs), rs = jumps.map(j => j.rsi), lo = Math.min(...cs), hi = Math.max(...cs);
  if (hi < GOAL_MS) return n > 1 ? `všetky kontakty pod ${GOAL_MS} ms, najkratší ${lo} ms.` : `kontakt ${lo} ms, pod ${GOAL_MS} ms.`;
  const before = others.flatMap(r => r.jumps ?? []);
  if (before.length && Math.max(...rs) > Math.max(...before.map(j => j.rsi))) return `najlepšie RSI, aké máš v tomto cviku zmerané, ${num(Math.max(...rs), 2)}.`;
  if (n >= 3 && rs.every((r, k) => k === 0 || r > rs[k - 1])) return `RSI rástlo každým odrazom, ${n <= 5 ? rs.map(r => num(r, 2)).join(' → ') : `z ${num(rs[0], 2)} na ${num(rs[n - 1], 2)}`}.`;
  const fastN = cs.filter(c => c < GOAL_MS).length;
  if (n >= 2 && fastN * 2 >= n) return `${fastN} z ${n} kontaktov pod ${GOAL_MS} ms.`;
  if (n >= 3 && (hi - lo) / (cs.reduce((x, y) => x + y, 0) / n) <= 0.12) return `vyrovnané kontakty, ${lo}–${hi} ms.`;
  if (before.length && lo < Math.min(...before.map(j => j.contactMs))) return `najkratší kontakt, aký máš v tomto cviku zmeraný, ${lo} ms.`;
  const top = Math.max(...jumps.map(j => j.heightCm));
  if (before.length && top > Math.max(...before.map(j => j.heightCm))) return `najvyšší odraz, aký máš v tomto cviku zmeraný, ${num(top, 1)} cm.`;
  return null;
}
