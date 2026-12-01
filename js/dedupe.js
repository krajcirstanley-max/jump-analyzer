// One record per filmed clip (Stanley, 2026-12-01: "keď znovu nahrám rovnaký skok … nech nevzniknú
// duplikáty", for jumps, run-ups, sprints and drop jumps alike). The same clip is known by when it was
// filmed: a copy from Photos keeps the recording's creation time, while its name and size change (the
// app's own "skok-<ms>.mov" against IMG_xxxx.MOV). No two clips of one athlete start within 1.5 s.

export const FILM_TOL_MS = 1500;

export const filmMs = v => {
  const t = typeof v === 'string' ? Date.parse(v) : v;
  return Number.isFinite(t) ? t : null;
};

export const sameFilm = (a, b) => {
  const x = filmMs(a), y = filmMs(b);
  return x != null && y != null && Math.abs(x - y) <= FILM_TOL_MS;
};

// a sprint set to Rozbeh lists as a run-up, so it collapses with a run-up of the same clip
const kindOf = it => (it.kind === 'sprint' && it.mode === 'rozbeh' ? 'rozbeh' : it.kind);
// which row of a group is newer: an analysis still running, then the later analysis
const orderOf = it => (it.pending ? Infinity : Number.isFinite(it.order) ? it.order : Number(String(it.id ?? '').replace(/\D/g, '').slice(0, 13)) || 0);

// List rows of the same kind, athlete and filming time collapse to the newest; it carries how many
// times the clip was uploaded (`uploads`), counting what each record already remembers.
export function oneRowPerClip(items) {
  const out = [];
  for (const it of [...items].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) {
    const g = out.find(o => kindOf(o.keep) === kindOf(it) && (o.keep.who ?? null) === (it.who ?? null) && sameFilm(o.keep.at, it.at));
    if (!g) { out.push({ keep: it, n: Math.max(1, it.uploads ?? 1), all: [it] }); continue; }
    g.n += Math.max(1, it.uploads ?? 1);
    g.all.push(it);
    if (orderOf(it) > orderOf(g.keep)) g.keep = it;
  }
  // `same`: every record behind the row (a delete takes them all, or the older one would show again)
  return out.map(({ keep, n, all }) => ({ ...keep, ...(n > 1 ? { uploads: n } : {}), same: all.map(x => ({ kind: x.kind, id: x.id, who: x.who ?? null })) }));
}
