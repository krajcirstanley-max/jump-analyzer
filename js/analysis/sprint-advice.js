// Advice under a sprint (Stanley, 2026-11-15, mockup approved): one line on the run, its strong
// point, and one thing for the next run told as how it looks now, how it should look instead and one
// cue to feel it by ("je to aj o vnímaní"). Only from what was measured: the Freelap 10s, the steps,
// contact and flight, the foot against the hips seen from the side, left and right, and the
// athlete's own earlier runs. Cues are external or images, never joints ("vysoké koleno", "točiť
// nohami" focus on the limb and work worse: Wulf; Porter on sprints), one per run (Coaching SOP).
// Said as the improvement, never the fault.

const n2 = x => Number(x).toFixed(2).replace('.', ',');
const n3 = x => Number(x).toFixed(3).replace('.', ',');
const n1 = x => Number(x).toFixed(1).replace('.', ',');
const cm = x => `${Math.round(x)} cm`;
const ord = k => `${k + 1}.`;
// standing start, measured from the side: the ankle this many degrees in front of the knee at
// touchdown is a step out in front; a trunk under this many degrees of lean over the first 10 m is
// already upright (first steps lean about 40-45°, upright by 20-30 m: Nagahara 2014).
const ACCEL = { shinAhead: 3, trunkUp: 25 };

// Cues by phase (research 2026-11-15, vault docs 25, 34, 48): pushing back is the acceleration
// mechanism (Morin, force orientation); at top speed the net horizontal force is about zero and the
// force is vertical, so the max-velocity cues are about hitting down in a short contact, the foot under
// the body. External focus beats internal on average (Li 2022, g 0,28), most of all in less trained
// runners; one cue set before the run, nothing to think about during it.
export const SPRINT_CUES = {
  push: { phase: 'accel', cue: 'tlač zem dozadu', why: 'V akcelerácii rozhoduje smer sily: kto ju dá do zeme viac dozadu, ten zrýchľuje (Morin). Holeň naklonená dopredu a chodidlo pod telom alebo za ním to umožní, chodidlo pred kolenom brzdí. Platí len pre rozbeh z miesta, nie pre maximálnu rýchlosť.' },
  plane: { phase: 'transition', cue: 'ako lietadlo pri vzlete', why: 'Z predklonu sa telo dvíha postupne, krok po kroku, a vzpriamené je až okolo 20–30 m. Kto sa vzpriami hneď, prestane tlačiť dozadu skôr, ako dosiahne rýchlosť. Lietadlo nestúpa kolmo, ale stále rovnomerne.' },
  // the image is his own (2026-11-14: „ťažká taška“ rejected, „tvrdá pružina“ instead); „udri zem ako ťažké
  // vrece“ was the same kind of heavy image and went on 2026-12-03. The key stays `bag` for the callers.
  bag: { phase: 'maxv', cue: 'tvrdá pružina', why: 'Pri maximálnej rýchlosti ide sila do zeme takmer celá zvislo, 4–5-násobok telesnej hmotnosti za 0,08–0,10 s (Weyand 2000; doc 48). Dlhší krok príde z väčšieho tlaku dole pod telo a frekvencia z neho vyplynie sama. Tvrdá pružina sa pri dopade stlačí len málo a hneď vystrelí; počuť to na krátkom, ostrom zvuku dopadu.' },
  hot: { phase: 'maxv', cue: 'bež po horúcom piesku', why: 'Kratší dotyk pri tej istej sile je rýchlejší krok: tuhá noha vráti energiu, mäkká ju stratí. Obraz horúceho piesku skráti dotyk bez toho, aby si myslel na členok.' },
  under: { phase: 'maxv', cue: 'stlač zem pod seba', why: 'Chodidlo ďaleko pred bokmi brzdí každý krok. Pri vzpriamenom behu ide tlak dole, pod telo; dopad bližšie pod bokmi znamená menej brzdenia a kratší kontakt.' },
  spring: { phase: 'maxv', cue: 'tvrdá pružina', why: 'Tuhá noha pri dopade skráti kontakt a vráti viac energie do ďalšieho kroku. Pružina je obraz pre celé telo, nie pre jeden kĺb.' },
};

// a: analyzeSprint(); others: the athlete's earlier analyses' summaries ({ contact, freq, stepLen, aheadCm, flightLR }).
export function sprintAdvice(a, { others = [], bestFirst10 = null, at = null } = {}) {
  if (!a || a.tooFew || !a.steps?.length) return null;
  const L = a.legStats ?? [], looks = a.looks;
  const fly = a.kind === 'fly';
  // ----- the line on the run -----
  let take;
  if (a.legs?.length && L.length) {
    const lap = a.legs.reduce((x, y) => x + y, 0);
    const best = L.reduce((b, l, k) => (l.time < L[b].time ? k : b), 0);
    const bl = L[best];
    take = fly
      ? `${a.mode === 'rozbeh' ? `Rozbeh, posledných ${a.distance} m` : `Letmých ${a.distance} m`} za ${n2(lap)} s.${L.length > 1 && bl.stepLength != null ? ` Najrýchlejšia bola ${ord(best)} desiatka: ${n2(bl.time)} s, krok ${n2(bl.stepLength)} m${bl.freq != null ? ` pri ${n2(bl.freq)} kr/s` : ''}.` : ''}`
      : a.from ? `Akcelerácia, ${a.from}–${a.distance} m za ${n2(lap)} s (prvých ${a.from} m nezmeraných).` : `Akcelerácia ${a.distance} m za ${n2(lap)} s, 0–10 m za ${n2(L[0].time)} s.`;
  } else take = fly ? `Frekvencia ${n2(a.freq)} kroku/s, na zemi ${n3(a.contact)} s, vo vzduchu ${n3(a.flight)} s.` : `Na zemi ${n2(a.contactFrom)} → ${n2(a.contactTo)} s, kroky sa predlžujú.`;

  // ----- the strong point -----
  const med = list => { const s = list.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const myContact = med(others.map(o => o.contact));
  let strength = null;
  // against the same kind of run on the same day (the new screen, 2026-12-03: "na zemi 0,104 s, ostatné
  // letmé v ten deň 0,108–0,109 s"): the hall, the spikes and the day's legs are the same there
  const kindOf = a.mode ?? a.kind, day = t => new Date(t).toDateString();
  const sameDay = Number.isFinite(at) ? others.filter(o => o.kind === kindOf && Number.isFinite(o.at) && day(o.at) === day(at) && Number.isFinite(o.contact)).map(o => o.contact) : [];
  if (fly && Number.isFinite(a.contact) && sameDay.length >= 2 && a.contact <= Math.min(...sameDay) - 0.003) {
    const lo = n3(Math.min(...sameDay)), hi = n3(Math.max(...sameDay));
    strength = `Na zemi ${n3(a.contact)} s, ${a.mode === 'rozbeh' ? 'ostatné rozbehy' : 'ostatné letmé'} v ten deň ${lo === hi ? lo : `${lo}–${hi}`} s.`;
  } else if (fly && Number.isFinite(a.contact) && myContact != null && a.contact <= myContact - 0.004) strength = `Kratší kontakt ako zvyčajne: ${n3(a.contact)} s na zemi (tvoj bežný ${n3(myContact)} s).`;
  else if (a.sides?.l?.n >= 2 && a.sides?.r?.n >= 2 && Math.abs(a.sides.l.flight - a.sides.r.flight) < 0.01 && Math.abs(a.sides.l.contact - a.sides.r.contact) < 0.01) strength = 'Ľavá a pravá rovnako: na zemi aj vo vzduchu do 0,01 s.';
  else if (fly && Number.isFinite(a.contact) && Number.isFinite(a.flight) && a.contact / (a.contact + a.flight) <= 0.46) strength = `Krátky a tuhý kontakt: ${n3(a.contact)} s na zemi, len ${Math.round((100 * a.contact) / (a.contact + a.flight))} % kroku.`;
  else if (!fly && !a.from && looks?.legs?.[0]?.n >= 2 && looks?.legs?.[1]?.n >= 2 && looks.legs[0].trunk >= ACCEL.trunkUp + 5 && looks.legs[1].trunk <= looks.legs[0].trunk - 5) strength = `Postupné vzpriamenie: trup ${Math.round(looks.legs[0].trunk)}° v 0–10 m, ${Math.round(looks.legs[1].trunk)}° v 10–20 m.`;
  else if (!fly && Number.isFinite(a.contactFrom) && Number.isFinite(a.contactTo) && a.contactFrom - a.contactTo >= 0.03) strength = `Kontakt sa skracuje, ako rastie rýchlosť: ${n2(a.contactFrom)} → ${n2(a.contactTo)} s.`;

  // ----- the one thing: the 10 m that gave time away against the faster one -----
  let fix = null;
  if (fly && L.length >= 2 && L.every(l => l.stepLength != null && l.freq != null)) {
    const slow = L.reduce((b, l, k) => (l.time > L[b].time ? k : b), 0), fast = L.reduce((b, l, k) => (l.time < L[b].time ? k : b), 0);
    const S = L[slow], F = L[fast], lS = looks?.legs?.[slow], lF = looks?.legs?.[fast];
    const cS = contactIn(a, slow), cF = contactIn(a, fast);
    if (S.time - F.time >= 0.02) {
      const foot = lS?.aheadCm != null && lF?.aheadCm != null && lS.aheadCm - lF.aheadCm >= 5 ? `, chodidlo dopadá ${cm(lS.aheadCm)} pred bokmi (v ${ord(fast)} desiatke ${cm(lF.aheadCm)})` : '';
      if (S.stepLength < F.stepLength - 0.04 && S.freq > F.freq) {
        fix = { ...SPRINT_CUES.bag, title: `Rovnako silný tlak do zeme aj v ${ord(slow)} desiatke`,
          looks: `V ${ord(slow)} desiatke nohy točia rýchlejšie (${n2(S.freq)} kroku/s) a krok je kratší (${n2(S.stepLength)} m)${foot}.`,
          should: `Ako v ${ord(fast)} desiatke: krok ${n2(F.stepLength)} m z pružného tlaku dole do zeme${foot ? ' pod bokmi' : ''}. Nohy pôsobia pokojnejšie a rýchlosť je vyššia.` };
      } else if (cS != null && cF != null && cS - cF >= 0.008) {
        fix = { ...SPRINT_CUES.hot, title: `Kratší dotyk aj v ${ord(slow)} desiatke`,
          looks: `V ${ord(slow)} desiatke je chodidlo na zemi dlhšie: ${n3(cS)} s oproti ${n3(cF)} s${foot}.`,
          should: `Krátky, tuhý dotyk ako v ${ord(fast)} desiatke: zem len pružne odraziť.` };
      } else if (foot) {
        fix = { ...SPRINT_CUES.under, title: `Dopad bližšie pod boky aj v ${ord(slow)} desiatke`,
          looks: `V ${ord(slow)} desiatke ${foot.slice(2)}.`,
          should: `Ako v ${ord(fast)} desiatke: chodidlo dopadá pod telom a hneď ide dozadu.` };
      } else if (S.stepLength < F.stepLength - 0.04) {
        fix = { ...SPRINT_CUES.bag, title: `Dlhý krok aj v ${ord(slow)} desiatke`,
          looks: `V ${ord(slow)} desiatke je krok kratší (${n2(S.stepLength)} m oproti ${n2(F.stepLength)} m) pri podobnej frekvencii.`,
          should: `Krok ${n2(F.stepLength)} m ako v ${ord(fast)} desiatke: každý dotyk tlačí zem naplno dole, krok sa predĺži sám.` };
      }
    }
  }
  // the foot against the athlete's own runs, when the 10s do not say more
  const myAhead = med(others.map(o => o.aheadCm));
  if (!fix && fly && looks?.all?.aheadCm != null && myAhead != null && looks.all.aheadCm - myAhead >= 6) {
    fix = { ...SPRINT_CUES.under, title: 'Dopad bližšie pod boky',
      looks: `Chodidlo dopadá ${cm(looks.all.aheadCm)} pred bokmi, v tvojich predošlých behoch ${cm(myAhead)}.`,
      should: 'Ako v tvojich lepších behoch: dopad bližšie pod telom, chodidlo hneď ide dozadu.' };
  }
  // standing start, from the side: the first 10 m's touchdowns and trunk (stepLooks)
  const a0 = !fly && !a.from ? looks?.legs?.[0] : null, a1 = !fly && !a.from ? looks?.legs?.[1] : null;
  const slower = !fly && L.length && Number.isFinite(bestFirst10) && L[0].time - bestFirst10 >= 0.03
    ? `0–10 m za ${n2(L[0].time)} s, tvoj najlepší je ${n2(bestFirst10)} s. ` : '';
  if (!fix && a0?.n >= 2 && a0.shin >= ACCEL.shinAhead) {
    // the ankle lands in front of the knee: a brake on every step out of the start
    fix = { ...SPRINT_CUES.push, title: 'Prvé kroky za seba, nie pred seba',
      looks: `${slower}V 0–10 m chodidlo dopadá pred kolenom: holeň je pri dopade ${Math.round(a0.shin)}° dozadu.`,
      should: 'Chodidlo dopadá pod kolenom alebo kúsok za ním, holeň naklonená dopredu, a každý krok tlačí zem dozadu.' };
  } else if (!fix && a0?.n >= 2 && a0.trunk < ACCEL.trunkUp) {
    fix = { ...SPRINT_CUES.plane, title: 'Vzpriamiť sa postupne',
      looks: `${slower}V 0–10 m je telo už skoro vzpriamené: trup ${Math.round(a0.trunk)}° v predklone${a1?.n >= 2 ? `, v 10–20 m ${Math.round(a1.trunk)}°` : ''}.`,
      should: 'Telo vpredu a dvíha sa krok po kroku, ako lietadlo pri vzlete. Vzpriamené až okolo 20–30 m.' };
  } else if (!fix && slower) {
    fix = { ...SPRINT_CUES.push, title: 'Prvé kroky viac dozadu',
      looks: `${slower.trim()}${L[0].steps ? ` Na 10 m ${n1(L[0].steps)} kroku.` : ''}`,
      should: 'Prvé kroky s telom vpredu a tlakom dozadu, každý dotyk posúva telo dopredu.' };
  }

  // ----- then: left and right -----
  const then = [];
  const l = a.sides?.l, r = a.sides?.r;
  if (l?.n >= 2 && r?.n >= 2) {
    const df = r.flight - l.flight, dc = r.contact - l.contact;
    const same = others.filter(o => Number.isFinite(o.flightLR) && Math.sign(o.flightLR) === Math.sign(df) && Math.abs(o.flightLR) >= 0.01).length;
    if (Math.abs(df) >= 0.015) then.push({ title: `Po ${df > 0 ? 'pravej' : 'ľavej'} letíš o ${n2(Math.abs(df))} s dlhšie`, body: same ? `Rovnako to bolo aj v ${same} ${same === 1 ? 'predošlom behu' : 'predošlých behoch'}, takže je to tvoj stály rozdiel. Sleduj, či sa mení.` : 'Zatiaľ len v tomto behu. Sleduj, či sa zopakuje.' });
    else if (Math.abs(dc) >= 0.015) then.push({ title: `Na ${dc > 0 ? 'pravej' : 'ľavej'} si na zemi o ${n2(Math.abs(dc))} s dlhšie`, body: 'Sleduj, či sa zopakuje aj v ďalších behoch.' });
  }
  return { take, strength, fix, then };
}

// mean contact of the steps inside one 10 m
function contactIn(a, k) {
  const s = (a.steps ?? []).filter(x => x.leg === k && Number.isFinite(x.contact));
  return s.length ? s.reduce((x, y) => x + y.contact, 0) / s.length : null;
}

// One earlier analysis as the advice compares it. at: when it was run; kind: fly, accel or rozbeh.
export function runSummary(a, { at = null } = {}) {
  if (!a || a.tooFew) return null;
  const both = a.sides?.l?.n >= 2 && a.sides?.r?.n >= 2;
  return { contact: a.contact ?? null, freq: a.freq ?? null, aheadCm: a.looks?.all?.aheadCm ?? null,
    flightLR: both ? a.sides.r.flight - a.sides.l.flight : null,
    lengthLR: both && a.sides.l.length != null && a.sides.r.length != null ? a.sides.r.length - a.sides.l.length : null,
    kind: a.mode ?? a.kind ?? null, at };
}

// Left against right in one sentence, in the units of the bars above it (ms, cm): the step length where
// both feet have one read toe to toe, else the flight, else the contact; and whether his earlier runs
// lean the same way. Said as what is, not as a fault.
export const SIDES = { length: 0.04, time: 0.015, even: 0.01 };
export function sidesNote(a, { others = [], o = SIDES } = {}) {
  const l = a?.sides?.l, r = a?.sides?.r;
  if (!(l?.n >= 2 && r?.n >= 2)) return null;
  const ms = x => Math.round(Math.abs(x) * 1000);
  const same = (key, d, min) => others.filter(x => Number.isFinite(x?.[key]) && Math.sign(x[key]) === Math.sign(d) && Math.abs(x[key]) >= min).length;
  const tail = n => (n >= 2 ? ', rovnaký smer ako v tvojich predošlých behoch.' : n === 1 ? ', rovnako ako v predošlom behu.' : '. Zatiaľ len v tomto behu.');
  const dl = l.length != null && r.length != null ? r.length - l.length : null, df = r.flight - l.flight, dc = r.contact - l.contact;
  if (dl != null && Math.abs(dl) >= o.length) return `Krok z ${dl > 0 ? 'pravej' : 'ľavej'} je o ${Math.round(Math.abs(dl) * 100)} cm dlhší${tail(same('lengthLR', dl, o.length / 2))}`;
  if (Math.abs(df) >= o.time) return `Po ${df > 0 ? 'pravej' : 'ľavej'} letíš o ${ms(df)} ms dlhšie${tail(same('flightLR', df, o.even))}`;
  if (Math.abs(dc) >= o.time) return `Na ${dc > 0 ? 'pravej' : 'ľavej'} si na zemi o ${ms(dc)} ms dlhšie. Sleduj, či sa zopakuje.`;
  if (Math.abs(df) < o.even && Math.abs(dc) < o.even && (dl == null || Math.abs(dl) < o.length)) return 'Ľavá a pravá rovnako: na zemi aj vo vzduchu do 10 ms.';
  return null;
}

// ---------- what this run could give (the blue card) ----------
// Stanley 2026-12-03, on the new screen's card: "ten cue by mal byť skôr tak myslený ako na diaľke, že aký
// čas sa dá a čo treba", then "skôr 10ka vždy najlepšia a ako môže byť rýchlejšia". A first rule ("his
// best 10 m, or one hundredth under it") he rejected as too timid. The agreed one:
// - the card is about the run's FASTEST 10 m against his best 10 m, and the target lies a bit past that
//   best: 10 m ÷ (the longest step he has shown in any of his flying 10s × the quickest rate he has shown
//   in any of them), the two not necessarily from the same run. On his runs to 29 Nov: 2,23 m (22 Nov, in
//   his best 10 m, 0,97 s) × 4,70 kr/s (29 Nov 13:36) = 0,95 s. A step or a rate he has never run is
//   never used.
// - the whole run: ONE 10 m at that estimate, the others at THIS run's best 10 m (1,00 / 1,06 / 0,99:
//   0,95 + 0,99 + 0,99 = 2,93 s). All of them at the estimate he judged "too much at once".
// - when this 10 m already has both his longest step and his quickest rate, or there is nothing to
//   compare with, the card says that, and no target is made up.
// "Shown" is measured in his own analysed runs of the same kind, per athlete. A 10 m counts when at
// least minSteps of its steps were seen: 10 m hold 4-5 steps, and a rate from 2 of them is ±4 %.
// The numbers are compared and multiplied as the card prints them (two decimals), so the card adds up.
// rounded the way every number on the screen is printed (toFixed), so the card and the tiles agree
const r2 = x => +Number(x).toFixed(2);
// a sentence's end: a date already ends in a full stop ("22. 11.")
const dot = t => (t.endsWith('.') ? t : `${t}.`);
export const WHATIF = { minSteps: 4, gain: 0.01 };

// What a run's card may draw on: his runs up to and including the run on screen (2026-12-03: a run of
// 15 Nov cited "2,23 m from 22 Nov"). at: the run on screen's time (none: everything, as for the jump's
// top-speed ten); timeOf: an item's time. An item with no time stays in: it cannot be placed.
export const upTo = (items, at, timeOf = x => x?.at) => (Number.isFinite(at) ? items.filter(x => { const t = timeOf(x); return !Number.isFinite(t) || t <= at; }) : items);

// a: this run. tens: [{ time, stepLength, freq, steps, at }] his OTHER analysed 10s of the same kind;
// pbTen: { time, at } his fastest Freelap 10 m of that kind, pbLap: his best over the same metres (both
// may include this run).
export function flyWhatIf(a, { tens = [], pbTen = null, pbLap = null, o = WHATIF } = {}) {
  if (!a || a.kind !== 'fly') return null;
  const L = a.legStats ?? [];
  if (!L.length || !L.every(l => l?.time > 0)) return null;
  const k = L.reduce((b, l, i) => (l.time < L[b].time ? i : b), 0), F = L[k], n = L.length;
  const ok = t => t.stepLength > 0 && t.freq > 0 && (t.steps == null || t.steps >= o.minSteps);
  const has = ok(F);
  const pb = Number.isFinite(pbTen?.time) ? Math.min(pbTen.time, F.time) : null;
  const other = tens.filter(ok);
  const pool = [...L.map((l, i) => ({ ...l, leg: i, self: true })).filter(ok), ...other];
  // the longest step and the quickest rate; of equal ones (as printed) this run's own, then the faster 10 m
  const top = key => pool.slice().sort((x, y) => r2(y[key]) - r2(x[key]) || Number(!!y.self && y.leg === k) - Number(!!x.self && x.leg === k) || x.time - y.time)[0] ?? null;
  const mark = (t, key) => (t ? { value: r2(t[key]), time: t.time, at: t.at ?? null, self: !!t.self, leg: t.self ? t.leg : null, atPb: pb != null && t.time <= pb + 1e-9 } : null);
  const bestStep = mark(top('stepLength'), 'stepLength'), bestFreq = mark(top('freq'), 'freq');
  const lapNow = r2(L.reduce((x, l) => x + l.time, 0));
  const out = { kind: 'fly', leg: k, n, now: F.time, step: has ? r2(F.stepLength) : null, freq: has ? r2(F.freq) : null,
    bestStep, bestFreq, pb, pbAt: pbTen?.at ?? null, lapNow, lapPb: Number.isFinite(pbLap) ? Math.min(pbLap, lapNow) : null };
  if (!pool.length) return { ...out, state: 'times', target: null, lever: null, lapTarget: null };
  const est = r2(10 / (bestStep.value * bestFreq.value));
  const dStep = has ? bestStep.value / out.step - 1 : 1, dFreq = has ? bestFreq.value / out.freq - 1 : 1;
  // what this 10 m was short of, as printed; both: the bigger share first
  const lever = dStep > 1e-9 && dFreq > 1e-9 ? 'both' : dStep > 1e-9 ? 'step' : dFreq > 1e-9 ? 'freq' : null;
  const target = lever && est <= r2(F.time) - o.gain + 1e-9 ? est : null;
  const state = target != null ? 'target' : !has ? 'times' : !other.length ? 'first' : lever ? 'near' : 'top';
  // the run: one 10 m at the estimate (or, with none, at this run's best) and the others at this run's best
  const lapT = n > 1 ? r2((target ?? F.time) + (n - 1) * F.time) : null;
  return { ...out, state, target, lever, first: lever === 'both' && dFreq > dStep ? 'freq' : 'step', lapTarget: lapT != null && lapT <= lapNow - o.gain + 1e-9 ? lapT : null };
}

// A standing start (or its timed part): the same idea from what Freelap has shown. The 10 m this run can
// take most from his own best over the same metres, the first 10 m before any other; the run with that
// one 10 m at his best and the others as run. bests: [{ time, at }] by 10 m from the start (0–10 m is 0),
// this run's included; others: how many other accelerations those come from.
export function accelWhatIf(a, { bests = [], pbLap = null, others = 0, o = WHATIF } = {}) {
  if (!a || a.kind !== 'accel' || !a.legs?.length) return null;
  const k0 = Math.round((a.from ?? 0) / 10);
  const gains = a.legs.map((t, i) => ({ leg: i, now: t, best: bests[k0 + i] ?? null, gain: Number.isFinite(bests[k0 + i]?.time) ? r2(t - bests[k0 + i].time) : 0 }));
  const firstTen = !k0 && gains[0].gain >= o.gain ? gains[0] : null;
  const pick = firstTen ?? gains.filter(g => g.gain >= o.gain).sort((x, y) => y.gain - x.gain)[0] ?? null;
  const lapNow = r2(a.legs.reduce((x, y) => x + y, 0));
  const out = { kind: 'accel', n: a.legs.length, from: k0 * 10, lapNow, lapPb: Number.isFinite(pbLap) ? Math.min(pbLap, lapNow) : null };
  if (!pick) return { ...out, state: others ? 'top' : 'first', leg: 0, zone: [k0 * 10, k0 * 10 + 10], now: a.legs[0], target: null, pb: Number.isFinite(bests[k0]?.time) ? bests[k0].time : null, bestAt: null, lapTarget: null };
  return { ...out, state: 'target', leg: pick.leg, zone: [(k0 + pick.leg) * 10, (k0 + pick.leg) * 10 + 10], now: pick.now, target: pick.best.time, pb: pick.best.time, bestAt: pick.best.at ?? null,
    lapTarget: a.legs.length > 1 ? r2(lapNow - pick.gain) : null };
}

// When he showed a number, against the run on screen: "v 1. desiatke tohto behu", "v behu o 13:44" (the
// same day), "22. 11." (another day); "pri osobáku" when that 10 m is his best one.
export function whenShown(x, at) {
  if (!x) return '';
  if (x.self) return `v ${ord(x.leg)} desiatke tohto behu`;
  if (!Number.isFinite(x.at)) return 'v inom behu';
  const d = new Date(x.at), same = Number.isFinite(at) && new Date(at).toDateString() === d.toDateString();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${same ? `v behu o ${hm}` : `${d.getDate()}. ${d.getMonth() + 1}.`}${x.atPb ? ' pri osobáku' : ''}`;
}

// The card's two paragraphs, each a bold lead and the rest: { need: [lead, rest], lap: [lead, rest] | null }.
// at: when the run on screen was run; female: Miška ("si mala").
export function whatIfText(w, { at = null, female = false } = {}) {
  if (!w) return null;
  const had = female ? 'si mala' : 'si mal', m = `${w.n * 10} m`;
  const cnt = k => ['', 'druhá', 'ďalšie dve', 'ďalšie tri', 'ďalšie štyri'][k] ?? `ďalších ${k}`;
  if (w.kind === 'accel') {
    const z = w.from === 0 && w.leg === 0 ? 'prvých 10 m' : `úsek ${w.zone[0]}–${w.zone[1]} m`;
    if (w.state !== 'target') return { need: w.state === 'top' ? ['Každá desiatka na úrovni tvojej najlepšej.', 'V tomto behu máš v každom úseku svoj najlepší čas.'] : ['Prvá akcelerácia na túto vzdialenosť.', 'Od ďalšieho behu tu bude, čo sa dá pridať.'], lap: null };
    return { need: [`Čo treba: ${z} za ${n2(w.target)} s.`, dot(`Teraz ${n2(w.now)} s. Čas ${n2(w.target)} s ${had} ${whenShown({ at: w.bestAt }, at)}`)],
      lap: w.lapTarget != null ? [`Na ${w.from ? `${w.from}–${w.from + w.n * 10} m` : m}:`, `${w.from === 0 && w.leg === 0 ? 'prvá desiatka' : `úsek ${w.zone[0]}–${w.zone[1]} m`} za ${n2(w.target)} s a ${w.n === 2 ? 'druhá desiatka' : 'ostatné desiatky'} ako v tomto behu.`] : null };
  }
  const S = w.bestStep, Fq = w.bestFreq;
  const now = w.step != null ? `Teraz ${n2(w.step)} m pri ${n2(w.freq)} kr/s. ` : '';
  const stepHad = S ? `Krok ${n2(S.value)} m ${had} ${whenShown(S, at)}` : '', freqHad = Fq ? `Frekvenciu ${n2(Fq.value)} kr/s ${had} ${whenShown(Fq, at)}` : '';
  const lapAll = w.lapTarget != null ? [`Na ${m}:`, `${w.n === 2 ? 'obe desiatky' : `všetky ${['', '', '', 'tri', 'štyri'][w.n] ?? w.n} desiatky`} za ${n2(w.now)} s, ako tvoja najlepšia v tomto behu.`] : null;
  if (w.state === 'target') {
    const need = w.lever === 'step' ? [`Čo treba: krok ${n2(S.value)} m pri tejto frekvencii.`, dot(`${now}${stepHad}`)]
      : w.lever === 'freq' ? [`Čo treba: frekvencia ${n2(Fq.value)} kr/s pri tomto kroku.`, dot(`${now}${freqHad}`)]
      : w.first === 'freq' ? [`Čo treba: frekvencia ${n2(Fq.value)} kr/s a krok ${n2(S.value)} m.`, dot(`${now}${freqHad}, ${stepHad.replace(/^K/, 'k').replace(` ${had}`, '')}`)]
      : [`Čo treba: krok ${n2(S.value)} m pri frekvencii ${n2(Fq.value)} kr/s.`, dot(`${now}${stepHad}, ${freqHad.replace(/^F/, 'f').replace(` ${had}`, '')}`)];
    return { need, lap: w.lapTarget != null ? [`Na ${m}:`, `jedna desiatka za ${n2(w.target)} s a ${cnt(w.n - 1)} za ${n2(w.now)} s, ako tvoja najlepšia v tomto behu.`] : null };
  }
  if (w.state === 'top') return { need: ['Najdlhší krok aj najrýchlejšia frekvencia naraz.', `Krok ${n2(w.step)} m pri ${n2(w.freq)} kr/s: to je tvoje najlepšie v oboch číslach zo všetkých desiatok.`], lap: lapAll };
  if (w.state === 'near') return { need: ['Na úrovni tvojho najlepšieho.', `Krok ${n2(w.step)} m pri ${n2(w.freq)} kr/s. Tvoj najdlhší krok je ${n2(S.value)} m, najrýchlejšia frekvencia ${n2(Fq.value)} kr/s.`], lap: lapAll };
  if (w.state === 'first') return { need: ['Prvá desiatka s nameranými krokmi.', `Krok ${n2(w.step)} m pri ${n2(w.freq)} kr/s. Od ďalšieho behu tu bude, čo sa dá pridať.`], lap: lapAll };
  // the time alone (this 10 m's steps were not read) and no faster estimate from his steps
  return S ? { need: ['Rýchlejšie, než dáva tvoj nameraný krok a frekvencia.', `Krok ${n2(S.value)} m pri ${n2(Fq.value)} kr/s dáva ${n2(r2(10 / (S.value * Fq.value)))} s.`], lap: lapAll } : null;
}
