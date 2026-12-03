// Whose jump it is, from the evidence on the attempt (2026-12-04). Two athletes share the app; the
// app's guess (whoever was in the last clip) only stands until something better says otherwise:
//   1. the server's reading of the picture (result.who: man or woman, server/identify.mjs),
//   2. the Freelap chip that timed the run-up (CHIPS: chip -> athlete),
//   3. the guess.
// 30 Nov 2026: two clips (18:00:20 Miška, 18:27:03 Stanley) were stored under the guess while the
// server and the chip both named the other athlete.

// The athlete a Freelap run belongs to: its chip on the roster, else the name the recorder heard.
export function runOwner(run, chips = {}, ids = null) {
  if (!run) return null;
  const id = chips[run.chip] ?? run.who ?? null;
  return id && (!ids || ids.includes(id)) ? id : null;
}

// Who a new attempt goes to: the server's reading, else the chip, else the guess.
export function pickAthlete({ serverWho = null, runWho = null, guess = null, ids = null } = {}) {
  const ok = id => !!id && (!ids || ids.includes(id));
  return ok(serverWho) ? serverWho : ok(runWho) ? runWho : guess;
}

// A stored attempt that the evidence gives to someone else: { to, by: 'server' | 'chip' }, or null
// when nothing speaks against its athlete. The server's reading wins over the chip when both are
// there (a chip lent to the other athlete, or a run heard from the other lane, must not overrule
// what the picture shows).
export function probableOwner({ athlete, serverWho = null, runWho = null, ids = null } = {}) {
  const ok = id => !!id && (!ids || ids.includes(id));
  if (!athlete) return null;
  if (ok(serverWho)) return serverWho !== athlete ? { to: serverWho, by: 'server' } : null;
  if (ok(runWho) && runWho !== athlete) return { to: runWho, by: 'chip' };
  return null;
}

// Slovak forms of the names: genitive (z čipu Mišky), accusative (spoznal Mišku), dative (k Miške),
// possessive (jej / jeho).
const FORMS = {
  miska: { gen: 'Mišky', acc: 'Mišku', dat: 'Miške', poss: 'jej' },
  stanley: { gen: 'Stanleyho', acc: 'Stanleyho', dat: 'Stanleymu', poss: 'jeho' },
};
function forms(id, athlete = {}) {
  return FORMS[id] ?? { gen: athlete.name ?? id, acc: athlete.name ?? id, dat: athlete.name ?? id, poss: athlete.sex === 'female' ? 'jej' : 'jeho' };
}

// The one line on the result screen and its button. athletes: { id: { name, sex } }.
export function hintText(hint, athletes = {}) {
  if (!hint?.to) return null;
  const f = forms(hint.to, athletes[hint.to]);
  const line = hint.by === 'server' ? `Rozbor spoznal na videu ${f.acc}. Je to ${f.poss} skok?` : `Čas rozbehu je z čipu ${f.gen}. Je to ${f.poss} skok?`;
  return { line, button: `Presunúť k ${f.dat}` };
}
