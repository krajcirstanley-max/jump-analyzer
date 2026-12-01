// A whole training for Claude (Stanley, 2026-11-29: "Claude by mal vedieť zhodnotiť aj celý tréning ...
// porovnať to s minulými a aj sa ho môžem opýtať na hocičo a mať všetky dáta"). One day: every jump,
// sprint, run-up, drop jump and Freelap time of both athletes with its numbers, in time order; and the
// earlier training days, each as its rows, to compare with. The server's chat answers on it
// (server/chat.py SESSION_SYSTEM).
const dayKey = t => new Date(t).toLocaleDateString('sv-SE');
const hm = t => new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' });
const r3 = x => (Number.isFinite(x) ? +(+x).toFixed(3) : null);
// numbers kept, the rest left out, nested objects to two levels: a record as compact JSON
const nums = (o, depth = 0) => {
  if (Array.isArray(o)) return o.map(x => nums(x, depth + 1));
  if (!o || typeof o !== 'object') return typeof o === 'number' ? r3(o) : o;
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (v == null || k === 'id' || k === 'td' || k === 'frames') continue;
    if (typeof v === 'number') out[k] = r3(v);
    else if (typeof v === 'string' || typeof v === 'boolean') out[k] = v;
    else if (depth < 2) out[k] = nums(v, depth + 1);
  }
  return out;
};

// The day's load per athlete (Stanley, 2026-11-29: "aj CNS fatigue"): metres run flying and from a
// standing start (each counted separately, as the athletes' ranges are: fly 50-150 m without the run-in,
// accel 200-300 m), full run-ups, jumps, drop-jump contacts. From the rows' own titles, so earlier days
// count the same way.
export function loadOf(items, day, rsiRecords = []) {
  const out = {};
  for (const it of items) {
    if (dayKey(it.at) !== day || !it.who) continue;
    const o = out[it.who] ??= { letmoM: 0, letmoBehov: 0, akcelM: 0, akcelBehov: 0, sprintBezDlzky: 0, rozbehy: 0, skoky: 0, odrazyKontakty: 0 };
    const t = it.title ?? '', m = +(t.match(/(\d+) m\b/)?.[1] ?? 0);
    if (it.kind === 'sprint') {
      if (/akcel/.test(t)) { o.akcelM += m; o.akcelBehov++; if (!m) o.sprintBezDlzky++; }
      else if (/letm/.test(t)) { o.letmoM += m; o.letmoBehov++; if (!m) o.sprintBezDlzky++; }
      else if (/rozbeh/.test(t)) o.rozbehy++;
      else o.sprintBezDlzky++;
    } else if (it.kind === 'rozbeh') o.rozbehy++;
    else if (it.kind === 'skok') o.skoky++;
    else if (it.kind === 'rsi') o.odrazyKontakty += rsiRecords.find(r => r.rec.id === it.id)?.rec?.jumps?.length ?? 0;
  }
  return out;
}

// items: the feed rows (kind, id, who, at, title, sub, value, valueSub); attempts: the stored jumps of
// both athletes; views: { sprint, rozbeh, rsi, freelap }.
export function sessionContext(day, { items, attempts, views, athletes, profiles = {}, earlierDays = 6 }) {
  const ofDay = items.filter(it => dayKey(it.at) === day).sort((a, b) => a.at - b.at);
  const who = new Set(ofDay.map(it => it.who).filter(Boolean));
  const entries = ofDay.map(it => {
    const base = { cas: hm(it.at), kto: athletes[it.who]?.name ?? null, co: it.title, riadok: [it.sub, it.value && it.value !== '–' ? `${it.value}${it.valueSub ? ` ${it.valueSub}` : ''}` : null].filter(Boolean).join(' · ') };
    try {
      if (it.kind === 'sprint') {
        const c = views.sprint.contextOf(it.id)?.ctx;
        if (c) return { ...base, druh: c.kind === 'rozbeh' ? 'rozbeh na dráhe (bez piesku)' : c.kind === 'accel' ? 'akcelerácia z miesta' : 'letmý', metrov: c.distanceM, freelap: c.freelap, desiatky: c.tens, beh: c.run, lavaPrava: c.sides,
          dopad: c.looks, kroky: c.steps, rada: c.advice };
      }
      if (it.kind === 'skok') {
        const r = attempts.find(a => a.id === it.id);
        if (r) return { ...base, skore: r.score ?? null, rozbehKrokov: r.runup ?? null, namerane: r.measured ?? null, freelap1_11: r.split ?? null,
          metriky: Object.fromEntries(Object.entries(r.metrics ?? {}).filter(([, m]) => m && m.s !== 'hidden' && Number.isFinite(m.v)).map(([k, m]) => [k, r3(m.v)])),
          fazy: (r.phases ?? []).map(p => ({ faza: p.id, skore: Number.isFinite(p.score) ? Math.round(p.score) : null })), hlavnaVec: r.cue ?? r.take ?? null };
      }
      if (it.kind === 'rozbeh') { const c = views.rozbeh.contextOf?.(it.id); if (c) return { ...base, rozbeh: nums(c) }; }
      if (it.kind === 'rsi') {
        const x = views.rsi.records().find(o => o.rec.id === it.id)?.rec;
        if (x) return { ...base, cvik: views.rsi.nameOf?.(x.exercise) ?? x.exercise ?? null, noha: x.leg ?? null, boxCm: x.boxCm ?? null, odrazy: (x.jumps ?? []).map(j => ({ zemMs: j.contactMs, letMs: j.flightMs, vyskaCm: j.heightCm, rsi: j.rsi })), stojac: nums(x.standing ?? []) };
      }
    } catch { /* a row whose numbers can't be read still goes as its line */ }
    return base;
  });
  // Freelap times of the day that no video goes with (the rest are in their sprint)
  const paired = new Set(views.sprint.records().map(r => r.runKey).filter(Boolean));
  const freelap = views.freelap.runs().filter(r => dayKey(r.at) === day && !paired.has(r.key))
    .sort((a, b) => a.at - b.at).map(r => ({ cas: hm(r.at), kto: athletes[r.who]?.name ?? r.chip ?? null, druh: r.type ?? null, spolu: r.lap, desiatky: r.legs }));
  // earlier training days, newest first: their rows as the lists show them
  const days = [...new Set(items.map(it => dayKey(it.at)).filter(d => d < day))].sort().reverse().slice(0, earlierDays);
  const rsiRecs = views.rsi.records();
  const named = l => Object.fromEntries(Object.entries(l).map(([k, v]) => [athletes[k]?.name ?? k, v]));
  const earlier = days.map(d => ({ den: d, zataz: named(loadOf(items, d, rsiRecs)), riadky: items.filter(it => dayKey(it.at) === d).sort((a, b) => a.at - b.at)
    .map(it => `${hm(it.at)} ${it.title}${it.sub ? ` · ${it.sub}` : ''}${it.value && it.value !== '–' ? ` · ${it.value}${it.valueSub ? ` ${it.valueSub}` : ''}` : ''}`) }));
  return {
    den: day,
    atleti: [...who].map(a => ({ meno: athletes[a]?.name, pohlavie: athletes[a]?.sex, vyskaCm: athletes[a]?.height, osobak: profiles[a]?.pb ?? null, ciel: athletes[a]?.goal ?? null })),
    zataz: named(loadOf(items, day, rsiRecs)),
    trening: entries, freelapBezVidea: freelap, predosleTreningy: earlier,
    // drop jumps, pogo and hops of every day so far, the best per day and drill (2026-12-01)
    odrazyHistoria: Object.fromEntries(Object.keys(athletes).map(a => [athletes[a]?.name ?? a, views.rsi.history?.(a) ?? []])),
  };
}

// Under the server's limit: the per-step lists go first, then the oldest earlier days.
export function fitContext(ctx, max = 110000) {
  const size = () => JSON.stringify(ctx).length;
  if (size() <= max) return ctx;
  for (const e of ctx.trening) delete e.kroky;
  while (size() > max && ctx.predosleTreningy.length) ctx.predosleTreningy.pop();
  for (const k of Object.keys(ctx.odrazyHistoria ?? {})) while (size() > max && ctx.odrazyHistoria[k].length > 10) ctx.odrazyHistoria[k].shift();
  for (const e of ctx.trening) if (size() > max) { delete e.odrazy; delete e.rozbeh; }
  return ctx;
}
