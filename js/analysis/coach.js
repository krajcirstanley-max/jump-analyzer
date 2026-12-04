// Technique score and coaching feedback from the measurements.
// Shape of the feedback: docs/v1-contract.md, `jump.coach`. Rules from the pair's Coaching SOP (vault: 50 Training/52 Sessions and
// Protocols/Coaching SOP - skok a rychlost.md): ONE external cue for the next jump,
// max 5 words, only from the approved list, quoted in the original Slovak; banned:
// „zdvihni koleno", „natiahni krok", „cykluj nohu", „odraz silnejšie", „vyššie".
// Faults → fixes from the SOP's short-approach section and doc 08 (technical model).

import { scoreMetric } from './metrics.js';

// Phases and the measurements that score them (weights: how much each phase counts).
export const PHASES = [
  { id: 'pen', label: 'Predposledný', weight: 0.2, keys: ['contactPen', 'flightToBoard', 'hipDrop', 'comDropBoard', 'stepChange', 'speedKeep'] },
  { id: 'plant', label: 'Plant', weight: 0.35, keys: ['contactTO', 'kneeTD', 'legTD', 'inclTD', 'kneeMin', 'kneeVel', 'touchdownDist', 'speedLossTO'] },
  { id: 'toeoff', label: 'Odraz', weight: 0.25, keys: ['kneeTO', 'hipTO', 'takeoffAngle', 'kneeDrive', 'freeDrop', 'trunkTO', 'trunkRotBoard', 'toHeight'] },
  { id: 'flight', label: 'Let', weight: 0.05, keys: ['trunkStability'] },
  { id: 'landing', label: 'Dopad', weight: 0.15, keys: ['legsOut', 'landingReach', 'kneeLand', 'hipLand'] },
];
// Flight time, the rise of the centre of mass and the estimated distance are results, not
// technique: they follow from speed and take-off, and our clips are submaximal (sneakers, half
// run-up), so against finalists they scored 0-30 and pulled the technique score down for effort
// (Stanley, 2026-11-14: "neni skóre prísne?" on Let 35 and Dopad 28). They are still shown and
// still feed O koľko ďalej; the score is technique only.

// The same per-metric score as jump.js gives (metrics.js scoreMetric), for metrics that come
// without one.
export const metricScore = scoreMetric;

// A phase is its average pulled toward its worst metric (70 / 30), so one clear fault isn't
// averaged away by five measurements that were fine; the overall score weights the phases.
// A phase scored from fewer than 3 graded numbers gets no score and stays out of the total (2026-11-25,
// Stanley: "skóre je príliš dobré, chýbajú tam údaje": the take-off phase scored 100 from the knee drive
// and the trunk alone, its angle hidden without the runway; the flight phase from nothing).
export const MIN_GRADED = 2;   // 3 left the women's take-off and a landing without the runway at 'málo údajov' (2026-11-25)
export function techniqueScore(metrics) {
  const by = Object.fromEntries(metrics.filter(m => m.status !== 'hidden' && m.status !== 'info').map(m => [m.key, m]));
  let total = 0, wsum = 0, n = 0;
  const phases = PHASES.map(p => {
    // the flight phase has no number with a published norm: its tile carries the jump's result (unifiedScore)
    if (p.id === 'flight') return { ...p, score: null, graded: 0 };
    const ms = p.keys.map(k => by[k]).filter(Boolean);
    if (ms.length < MIN_GRADED) return { ...p, score: null, graded: ms.length, thin: true };
    n += ms.length;
    const sc = ms.map(m => m.score ?? metricScore(m));   // m.score: from jump.js
    const score = 0.7 * (sc.reduce((a, b) => a + b, 0) / sc.length) + 0.3 * Math.min(...sc);
    total += score * p.weight; wsum += p.weight;
    return { ...p, score, graded: ms.length };
  });
  return { score: wsum ? total / wsum : null, phases, graded: n, phasesScored: phases.filter(p => p.score != null).length };
}

// Titles and takes say what to do and what it brings, never what is wrong (Stanley, 2026-11-14:
// "pozitívne cues pomáhajú … zlepšenie, nie že si pomalý").
// Faults in priority order (coaching order from Training Priorities: precise takeoff,
// then full approach, then vertical, then speed). Coaching text is Slovak, written to
// be spoken: no gendered past tense, so it reads right for both athletes.

// Coaching SOP §2, verbatim, for the next jump. Left out on purpose: „tlač dozadu" (SOP:
// acceleration only), „ponad" (bounds only), and the two cues over the SOP's own 5-word
// limit, „očami na značku, nie na dosku" and „ruky dole pri dotyku, hore cez odraz".
// 2026-11-14: one cue per fault where research found one (Stanley approved the list with his own
// Slovak wording: „drž vysoké boky do dosky", „dopredu cez dosku", „odraz ako na schod",
// „oči na koniec doskočiska", „päty za čiaru", „zrýchľuj každým krokom do dosky").
export const APPROVED_CUES = ['vysoké boky', 'stlač zem pod seba', 'tvrdá pružina', 'predposledný naplocho', 'boky hore cez dosku',
  'rýchly posledný', 'prebehni predposledný', 'drž vysoké boky do dosky', 'dlhý – krátky', 'dopredu cez dosku', 'prebehni cez dosku', 'odraz ako na schod',
  'oči na koniec doskočiska', 'švih a stop', 'zrýchľuj každým krokom do dosky', 'päty za čiaru', 'nohy von až pri piesku'];
// The Miška-only „predposledný je float, nie krok" is gone (2026-11-16, Stanley: neither of them
// understands it). She gets the same cues as Stanley.
export const PHASE_IDS = ['pen', 'plant', 'toeoff', 'flight', 'landing'];

const COMMA = v => v.replace('.', ',').replace('-', '−');
const DEC = { 'm/s': 1, m: 2 };
const num = (v, u) => COMMA(v.toFixed(DEC[u] ?? 0));
const unit = (s, u) => (u === '°' ? `${s}°` : u ? `${s} ${u}` : s);
const val = m => unit(num(m.value, m.unit), m.unit);
const norm = m => {
  const [lo, hi] = m.norm.map(x => num(x, m.unit));
  return unit(m.norm[0] < 0 ? `${lo} až ${hi}` : `${lo}–${hi}`, m.unit);
};

// How much to trust the order: full approach and vertical count less than the board.
const TIER = { board: 1, approach: 0.85, vertical: 0.7, rest: 0.5 };

// Margins are the old thresholds: out of the norm by less than the video can resolve
// (one frame is 8 ms at 120 fps) is no fault. Sides: which status counts.
const FAULTS = [
  {
    id: 'longContact', tier: 'board', phase: 'plant', cue: 'tvrdá pružina',
    img: 'Si napnutá pružina, ktorá od dosky odskočí ostrým cvaknutím.',
    keys: [['contactTO', 'high', 10]],
    title: 'Kratší kontakt na doske',
    take: 'z kratšieho kontaktu na doske si odnesieš viac rýchlosti',
    body: m => `Kontakt ${val(m)}, finalisti majú ${norm(m)}. Členok napnutý už pred dopadom ťa od zeme odhodí skôr.`,
    why: 'Pri 0,12 s je odraz rozhodnutý ešte pred dotykom. Napätie v členku príde pred doskou a dá sa počuť: krátky, ostrý dopad.',
  },
  {
    id: 'overReach', tier: 'board', phase: 'plant', cue: 'rýchly posledný',
    img: 'Posledný krok je krátky a rýchly, ako úder do bubna, a hneď si cez dosku.',
    keys: [['legTD', 'low', 1], ['inclTD', 'low', 1]],
    title: 'Chodidlo bližšie pod telo',
    take: 'keď chodidlo dopadne bližšie pod telo, doska ťa nebude brzdiť',
    body: m => m.key === 'legTD'
      ? `Uhol nohy pri dotyku ${val(m)}, finalisti majú ${norm(m)}. Chodidlo patrí bližšie pod telo.`
      : `Telo je pri dotyku ${val(m)} za chodidlom, finalisti majú ${norm(m)}. Chodidlo patrí bližšie pod telo.`,
    why: 'Chodidlo bližšie pod telom nechá rýchlosť z rozbehu prejsť doskou.',
  },
  {
    id: 'collapse', tier: 'board', phase: 'plant', cue: 'tvrdá pružina',
    img: 'Noha na doske je napnutá pružina, ktorá ťa odpáli.',
    keys: [['flexion', 'high', 0], ['kneeMin', 'low', 4]],
    title: 'Pevnejšie koleno na doske',
    take: 'pevnejšie koleno na doske dá odrazu viac pružiny',
    body: m => m.key === 'flexion'
      ? `Koleno na doske povolí o ${val(m)}, finalisti majú ${norm(m)}. Pevnejšie koleno nechá nohu pružiť.`
      : `Najmenší uhol kolena na doske ${val(m)}, finalisti držia ${norm(m)}. Pevnejšie koleno nechá nohu pružiť.`,
    why: 'Pevné koleno drží kontakt krátky a rýchlosť ide do odrazu. Po dobrom predposlednom kroku koleno na doske skoro nepracuje.',
  },
  {
    id: 'stiffKneeTD', tier: 'board', phase: 'plant', cue: 'stlač zem pod seba',
    img: 'Zem je pedál pod tebou, šliapneš naň dolu a dozadu.',
    keys: [['kneeTD', 'low', 6]],
    title: 'Vystretejšia noha na dosku',
    take: 'vystretejšia noha pri dotyku prenesie viac rýchlosti do odrazu',
    body: m => `Koleno pri dotyku ${val(m)}, finalisti majú ${norm(m)}. Vystretejšia noha udrží záťaž dopadu.`,
    why: 'Vystretá a napätá noha prenesie do odrazu celú rýchlosť.',
  },
  {
    id: 'sitting', tier: 'approach', phase: 'pen', cue: 'prebehni predposledný',
    img: 'Predposledný krok sa odvalí ako koleso.',
    keys: [['contactPen', 'high', 15]],
    title: 'Prebehni predposledný krok',
    take: 'keď predposledný krok prebehneš, rytmus do dosky ostane rýchly',
    body: m => `Kontakt na predposlednom ${val(m)}, finalisti majú ${norm(m)}.`,
    why: 'Predposledný pripraví odraz. Prebehnutý s krátkym kontaktom nesie rýchlosť ďalej do dosky a telo pritom klesne len o pár centimetrov.',
  },
  // 2026-11-23 (Stanley: „vymaž to a choď podľa finalistov a iných štúdií“): no cue on lowering into
  // the penultimate. Its only source was Shimizu & Ae 2016 (6 university men) and its biggest part on a
  // phone is the shoe's heel and toe points. No fix is built on it (NO_FIX_KEYS), here or by the server.
  {
    id: 'flightToBoard', tier: 'approach', phase: 'pen', cue: 'dlhý – krátky',
    img: 'Posledné dva kroky znejú ta-dam: dlhé „ta“, krátke rýchle „dam“.',
    keys: [['flightToBoard', 'high', 10], ['flightToBoard', 'low', 10]],
    title: 'Rytmus dlhý – krátky',
    take: 'rytmus dlhý – krátky v posledných dvoch krokoch udrží rýchlosť až do dosky',
    body: m => `Let do dosky trvá ${val(m)}, finalisti majú ${norm(m)}.`,
    why: 'Dlhší predposledný a kratší posledný krok držia rýchlosť až do dosky. Čistý rytmus ta-dam dá odrazu celú rýchlosť.',
  },
  {
    id: 'steep', tier: 'vertical', phase: 'toeoff', cue: 'dopredu cez dosku',
    img: 'Doska je mostík, ktorý ťa pošle dopredu do piesku.',
    keys: [['takeoffAngle', 'high', 0]],
    title: 'Viac dopredu cez dosku',
    take: 'odraz viac dopredu premení rýchlosť na dĺžku namiesto výšky',
    body: m => `Uhol odrazu ${val(m)}, cieľ je ${norm(m)}.`,
    why: 'Odraz viac dopredu drží kontakt krátky a rýchlosť ostane v skoku. Väčší zisk je cez dosku než nad ňou.',
  },
  {
    id: 'flat', tier: 'vertical', phase: 'toeoff', cue: 'odraz ako na schod',
    img: 'Doskou vystúpiš hore na vysoký schod.',
    keys: [['takeoffAngle', 'low', 1]],
    title: 'Strmší odraz',
    take: 'strmší odraz ti dá viac času vo vzduchu',
    body: m => `Uhol odrazu ${val(m)}, cieľ je ${norm(m)}.`,
    why: 'Strmší odraz dá čas vo vzduchu, aby sa rýchlosť z rozbehu premenila na dĺžku.',
  },
  {
    id: 'diving', tier: 'vertical', phase: 'toeoff', cue: 'oči na koniec doskočiska',
    img: 'Pozeráš na koniec doskočiska a nesieš sa hrdo, ako čašník s plným podnosom.',
    keys: [['trunkTO', 'high', 5]],
    title: 'Vzpriamený trup cez dosku',
    take: 'vzpriamený trup cez dosku ti udrží let pokojný',
    body: m => `Trup pri odraze ${val(m)} vpred, finalisti majú ${norm(m)}.`,
    why: 'Vzpriamený trup cez dosku nechá let pokojný a nohy majú čas ísť pri doskoku ďaleko dopredu.',
  },
  {
    id: 'extension', tier: 'vertical', phase: 'toeoff', cue: 'stlač zem pod seba',
    img: 'Dosku dotlačíš do konca, ako keď odkopneš loďku od mola.',
    keys: [['kneeTO', 'low', 4], ['hipTO', 'low', 5]],
    title: 'Dotiahnutý odraz',
    take: 'dotiahnutý odraz s vystretou nohou pridá rýchlosť z dosky',
    body: m => m.key === 'kneeTO'
      ? `Koleno pri odraze ${val(m)}, finalisti majú ${norm(m)}.`
      : `Bok pri odraze ${val(m)}, finalisti majú ${norm(m)}.`,
    why: 'Dotiahnutý odraz dá z tej istej dosky viac rýchlosti smerom hore.',
  },
  {
    id: 'freeSide', tier: 'vertical', phase: 'toeoff', cue: 'švih a stop',
    img: 'Ruky a voľná noha sú kladivo, ktoré tvrdo zastaví o nákovu, a ten úder ťa vymrští hore.',
    keys: [['kneeDrive', 'low', 3], ['thighTO', 'low', 3]],
    title: 'Švih a blok voľnej strany',
    take: 'švih a blok voľnej strany pridá odrazu výšku bez dlhšieho kontaktu',
    body: m => m.key === 'kneeDrive'
      ? `Švih voľnej nohy pri odraze ${val(m)}, finalisti majú ${norm(m)}.`
      : `Stehno voľnej nohy pri odraze ${val(m)}, finalisti majú ${norm(m)}.`,
    why: 'Blok voľnej strany pridá rýchlosť nahor bez predĺženia kontaktu.',
  },
  {
    id: 'blockEarly', tier: 'vertical', phase: 'toeoff', cue: 'švih a stop',
    img: 'Ruky a voľná noha sú kladivo, ktoré tvrdo zastaví o nákovu až v momente odrazu.',
    keys: [['freeDrop', 'high', 2]],
    title: 'Blok voľnej strany až do odrazu',
    take: 'keď voľnú stranu zastavíš až tesne pred odlepením, odraz dostane viac hore',
    body: m => `Švihové stehno vrcholí ${Math.round(m.peakMs ?? 0)} ms pred odrazom a do odlepenia klesne o ${val(m)}. Pri dlhších skokoch sa zastaví neskôr.`,
    why: 'Neskoré a tvrdé zastavenie voľnej strany išlo v štúdii na skokanoch s dlhšími skokmi (7,48 m oproti 7,26 m). Švih, ktorý dobehne až s odrazom, mu pridá rýchlosť nahor.',
  },
  {
    id: 'earlyExtension', tier: 'rest', phase: 'landing', cue: 'nohy von až pri piesku',
    img: 'Po vrchole letu sa nesieš vystretý a nohy vystrelíš dopredu až tesne nad pieskom.',
    keys: [['legsOut', 'low', 30]], requires: [['landingReach', 'low']],
    title: 'Nohy dopredu až po vrchole letu',
    take: 'keď vystrelíš nohy až po vrchole letu, päty doletia ďalej',
    body: m => `Nohy idú dopredu ${Math.abs(Math.round(m.value))} ms pred vrcholom letu, správne je až po ňom.`,
    why: 'Keď sa zložíš až po vrchole, telo sa pretáča pomalšie a päty doletia ďalej.',
  },
  {
    id: 'keepSpeed', tier: 'approach', phase: 'pen', cue: 'zrýchľuj každým krokom do dosky',
    img: 'Doska sa k tebe blíži s každým krokom rýchlejšie, posledné kroky sú najrýchlejšie z celého rozbehu.',
    keys: [['speedKeep', 'low', 0.5]],
    title: 'Udrž rýchlosť až do dosky',
    take: 'keď rýchlosť z rozbehu udržíš až do dosky, odrazíš sa z vyššej',
    body: m => `Rýchlosť do dosky je ${COMMA(Math.abs(m.value).toFixed(0))} % pod úsekom 1–11 m. Finalisti ju do dosky držia.`,
    why: 'Rýchlosť udržaná v posledných krokoch ide celá do odrazu. Pomôže plochý, rýchly predposledný krok.',
  },
  {
    id: 'speedLow', tier: 'rest', phase: 'pen', cue: 'zrýchľuj každým krokom do dosky',
    img: 'Doska sa k tebe blíži s každým krokom rýchlejšie, posledné kroky sú najrýchlejšie z celého rozbehu.',
    keys: [['speedApproach', 'low', 0.1], ['speedLast', 'low', 0.1], ['speedTD', 'low', 0.1]], firstPresent: true,
    title: 'Rýchlejšie do dosky',
    take: 'rýchlejší príchod do dosky ti pridá dĺžku',
    body: m => `Rýchlosť na konci rozbehu ${val(m)}, cieľ je ${norm(m)}. Je to odhad z videa.`,
    why: 'Rýchlosť z rozbehu dáva skoku dĺžku. Pridáva ju sprint, cue na doske ju udrží.',
  },
  {
    id: 'trunkAir', tier: 'rest', phase: 'flight', cue: null,
    img: 'Po odraze si napnutá struna od špičiek po prsty, dlhá a pokojná.',
    keys: [['trunkStability', 'high', 0]],
    title: 'Pokojný trup v lete',
    take: 'pokojnejší trup v lete ťa pripraví na dlhší doskok',
    body: m => `Trup sa v lete pohne o ${val(m)}, cieľ je ${norm(m)}.`,
    why: 'Pokojný trup v lete drží telo v polohe na dlhý doskok.',
  },
  {
    id: 'landing', tier: 'rest', phase: 'landing', cue: 'päty za čiaru',
    img: 'V piesku je čiara kúsok za tvojím obvyklým dopadom a päty ju musia preletieť.',
    keys: [['landingReach', 'low', 0.05], ['kneeLand', 'high', 5], ['hipLand', 'high', 5]],
    title: 'Dlhší doskok',
    take: 'nohy ďalej dopredu pri doskoku ti pridajú centimetre, ktoré už máš z odrazu',
    body: m => m.key === 'landingReach'
      ? `Päty sú pri doskoku ${val(m)} pred bokmi, finalisti majú ${norm(m)}.`
      : m.key === 'kneeLand'
        ? `Koleno pri doskoku ${val(m)}, finalisti majú ${norm(m)}. Pružnejšie koleno pustí boky dopredu cez päty.`
        : `Bok pri doskoku ${val(m)}, finalisti majú ${norm(m)}. Boky nech idú dopredu cez päty.`,
    why: 'Nohy idú vpred a boky za nimi cez päty, tak ostane každý centimeter z letu.',
  },
];

// Strengths: in-range measurements worth saying, in order of how much they matter.
const STRENGTHS = [
  ['legTD', m => `Noha dopadá pod správnym uhlom, ${val(m)}, presne ako u finalistov.`],
  ['contactTO', m => `Kontakt na doske ${val(m)}, to je rýchla noha.`],
  ['flexion', m => `Koleno na doske povolí len o ${val(m)}, odraz má pružinu.`],
  ['kneeMin', m => `Koleno na doske drží ${val(m)}, noha pruží.`],
  ['inclTD', m => `Poloha tela pri dotyku ${val(m)} sedí s finalistami.`],
  ['contactPen', m => `Predposledný kontakt ${val(m)}, prebehneš ho plynulo.`],
  ['hipDrop', m => `Boky pred doskou klesnú o ${val(m)}, akurát na odraz.`],
  ['takeoffAngle', m => `Uhol odrazu ${val(m)}, cez dosku ideš tak, ako máš.`],
  ['kneeTO', m => `Koleno pri odraze ${val(m)}, odraz dotiahneš do konca.`],
  ['kneeDrive', m => `Švih voľnej nohy ${val(m)}, voľná strana robí svoju prácu.`],
  ['kneeLand', m => `Koleno pri doskoku ${val(m)}, piesok pohltíš ako finalisti.`],
];

const FEEL = ' Po pokuse najprv povedz, aký to bol pocit, až potom pozri čísla.';

// 0-1: the metric's own score when the metrics agent has set it, else distance from the norm.
const severity = m => {
  if (Number.isFinite(m.score)) return 1 - m.score / 100;
  const [lo, hi] = m.norm;
  const miss = m.value < lo ? lo - m.value : m.value - hi;
  return Math.min(1, miss / (2 * (hi - lo || 1)));
};
const phaseWeight = id => PHASES.find(p => p.id === id)?.weight ?? 0.1;

// A metric counts only when visible and beyond the norm by more than the margin.
function offending(fault, by) {
  // a fault that only counts together with another measurement out of its norm
  // (a side may be a list: any of them)
  const is = (k, side) => by[k] && [].concat(side).includes(by[k].status);
  if (fault.requires && !fault.requires.every(([k, side]) => is(k, side))) return [];
  // and one that a measurement in that state rules out
  if (fault.unless && fault.unless.some(([k, side]) => is(k, side))) return [];
  const hits = [];
  // firstPresent: judge only by the first of the keys that was measured (approach speed over 1-11 m
  // when known, the last step otherwise), never by whichever looks worst
  const keys = fault.firstPresent ? fault.keys.filter(([k]) => by[k] && by[k].status !== 'hidden' && Number.isFinite(by[k].value)).slice(0, 1) : fault.keys;
  for (const [key, side, margin] of keys) {
    const m = by[key];
    if (!m || m.status !== side || !m.norm || !Number.isFinite(m.value)) continue;
    const miss = side === 'high' ? m.value - m.norm[1] : m.norm[0] - m.value;
    if (miss > margin) hits.push(m);
  }
  return hits;
}

// A saved coaching text still fits today's numbers: every fix it names is measured, shown and still
// out of its norm. Norms and metrics change (2026-11-23: lowering into the penultimate went from a
// 2-6 cm band to 5-10, the extra knee bend was dropped), and a stored text then argues with the
// numbers on the same screen ("kleslo o 8,4 cm, cieľ je 2-6 cm" above a 5-10 cm bar).
export function coachFits(coach, metrics = []) {
  if (!coachShowable(coach, metrics)) return false;
  const by = Object.fromEntries(metrics.filter(m => m && m.key).map(m => [m.key, m]));
  return coach.fixes.every(f => {
    if (f.metricKey == null) return true;
    const m = by[f.metricKey];
    return !!m && m.status !== 'hidden' && m.status !== 'ok' && m.status !== 'info';
  });
}

// Words that make a title or a take read as the fault instead of the improvement (2026-12-04: a stored
// server text was titled „Predposledný ide príliš hlboko"). Matched on lowercased text without
// diacritics, whole words or word starts, so „zlepší" and „rýchle" never trip „zle". Checked on titles
// and takes only: a body or a why may still describe the measurement.
export const FAULT_MARKERS = [/\bprilis\b/, /\bmalo\b/, /\bnedostatocn/, /\bslab/, /\bchyba/, /\bzle\b/, /\bsedis\b/, /\bbrzdis\b/, /\bstracas\b/];
const plainSk = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const faultFirst = text => FAULT_MARKERS.some(re => re.test(plainSk(text)));

// Readings no fix is built on, though they may be shown: lowering into the penultimate (2026-11-23,
// Stanley: „vymaž to a choď podľa finalistov a iných štúdií": no cue on it) and the extra knee bend in
// the penultimate (not shown since 2026-11-23, no finalists' or study band).
export const NO_FIX_KEYS = ['hipDrop', 'penKnee'];

// A stored coaching text may still be shown: every fix it names is a metric the app shows today and may
// build a fix on, and no title or take reads as a fault. Unlike coachFits it does not ask the fix's
// number to still be out of its norm.
export function coachShowable(coach, metrics = []) {
  if (!coach || !Array.isArray(coach.fixes)) return false;
  if (faultFirst(coach.take)) return false;
  const by = Object.fromEntries((metrics ?? []).filter(m => m && m.key).map(m => [m.key, m]));
  return coach.fixes.every(f => {
    if (!f || faultFirst(f.title)) return false;
    if (f.metricKey == null) return true;
    const m = by[f.metricKey];
    return !!m && m.status !== 'hidden' && !NO_FIX_KEYS.includes(f.metricKey);
  });
}

export function coaching(metrics = [], sex = 'male', { name, all = false } = {}) {
  const who = name || (sex === 'female' ? 'Miška' : 'Stanley');
  const list = Array.isArray(metrics) ? metrics.filter(m => m && m.key) : [];
  const by = Object.fromEntries(list.map(m => [m.key, m]));
  const visible = list.filter(m => m.status !== 'hidden');

  const found = FAULTS.map(f => {
    const hits = offending(f, by);
    if (!hits.length) return null;
    const m = hits.reduce((a, b) => (severity(b) > severity(a) ? b : a));
    return { f, m, cost: severity(m) * phaseWeight(f.phase) * TIER[f.tier] };
  }).filter(Boolean).sort((a, b) => b.cost - a.cost);

  // The first fix carries the runway cue, so it has to be one that has a cue.
  const cued = found.findIndex(x => x.f.cue);
  if (cued > 0) found.unshift(found.splice(cued, 1)[0]);
  const top = found.slice(0, 3);

  const fixes = top.map(({ f, m }, i) => {
    const cue = f.cue;
    return {
      title: f.title, body: f.body(m), phase: f.phase, metricKey: m.key,
      cue: i === 0 ? cue ?? null : null,   // one cue at a time, SOP §1
      why: i === 0 ? f.why + FEEL : f.why,
    };
  });

  const s = STRENGTHS.find(([k]) => by[k]?.status === 'ok' && Number.isFinite(by[k].value));
  let take;
  if (fixes.length) take = `${who}, ${top[0].f.take}.`;
  else if (visible.length) take = `${who}, v tomto skoku nie je nič mimo normy, cue nechaj taký, aký máš.`;
  else take = `${who}, z tohto záberu sa nedá nič spoľahlivo zmerať.`;

  return {
    source: 'template', take,
    strength: s ? s[1](by[s[0]]) : null,
    fixes,
    nextCue: fixes[0]?.cue ?? null,
    // every fault found, in the same order, for the what-if card (whatif.js)
    ...(all ? { ranked: found.map(({ f, m }) => ({ id: f.id, m, cue: f.cue ?? null })) } : {}),
  };
}

// Title per fault id, for the what-if card.
export const FAULT_INFO = Object.fromEntries(FAULTS.map(f => [f.id, { title: f.title, phase: f.phase, take: f.take, img: f.img ?? null }]));

// ---------- One score for the jump (2026-11-25, Stanley: "jednotné skóre a keď nie je Freelap nech sa to
// prispôsobí"; research the same day: speed and the touchdown carry almost all of the distance, posture
// angles among finalists correlate with it at |r| <= 0.28, so a score of angles alone flattered) ----------
// Two halves, each 0-100: what the jump produced (its flight time, frame-exact) against what was to be
// expected, and the technique numbers against their norms (techniqueScore). Whichever is missing, the
// other one is the score, and the score says so.
// The expectation, best first:
//  - with the approach speed (Freelap 1-11 m, or the video's) and 6+ of the athlete's own jumps with one:
//    their own line flight time ~ speed (least squares), sigma its residual SD (floor 0.025 s)
//  - without a speed, 5+ of their own jumps: their median flight time and its SD
//  - with a speed and no history: the published distance line (Bayraktar & Cilli 2018, 73 men:
//    D = 1.067 V - 3.184, SD 0.35 m; Bayraktar, Cilli & Ors 2021, 156 women: sqrt D = 0.7833 + 0.008058 age
//    + 0.17031 V, SD 0.27 m, age taken as 25) turned into a flight time with T = (D - L1L3) / (0.845 V),
//    L1+L3 1.0 / 0.8 m and vx at take-off 0.845 of the last stride (Berlin 2009) - derived, so 'orientačne'
// 70 at the expectation, 20 points a standard deviation, 0-100.
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const sd = a => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)); };
export function outcomeScore({ T, V = null, sex = 'male', history = [] }) {
  if (!(T > 0.2 && T < 1.3)) return null;
  const H = history.filter(h => h.T > 0.2 && h.T < 1.3);
  const withV = H.filter(h => h.V > 4 && h.V < 12);
  let Texp, sig, basis, n = 0;
  if (V > 4 && withV.length >= 6) {
    const mx = withV.reduce((s, h) => s + h.V, 0) / withV.length, my = withV.reduce((s, h) => s + h.T, 0) / withV.length;
    const b = withV.reduce((s, h) => s + (h.V - mx) * (h.T - my), 0) / Math.max(1e-9, withV.reduce((s, h) => s + (h.V - mx) ** 2, 0));
    Texp = my + b * (V - mx); sig = Math.max(0.025, sd(withV.map(h => h.T - (my + b * (h.V - mx))))); basis = 'speed-own'; n = withV.length;
  } else if (H.length >= 5) {
    Texp = med(H.map(h => h.T)); sig = Math.max(0.025, sd(H.map(h => h.T))); basis = 'own'; n = H.length;
  } else if (V > 4) {
    const D = sex === 'female' ? (0.7833 + 0.008058 * 25 + 0.17031 * V) ** 2 : 1.067 * V - 3.184;
    Texp = (D - (sex === 'female' ? 0.8 : 1.0)) / (0.845 * V); sig = sex === 'female' ? 0.040 : 0.044; basis = 'population';
  } else return null;
  const z = (T - Texp) / sig;
  return { score: Math.max(0, Math.min(100, 70 + 20 * z)), z, T, Texp, sigma: sig, basis, n, V: V ?? null };
}

// The jump's score object gets the two halves and their mix: technique = the phases as before.
export function unifiedScore(jump, { sex = 'male', V = null, history = [] } = {}) {
  if (!jump || jump.error || !jump.score) return jump;
  const tech = jump.score.technique ?? jump.score.score;
  const fl = (jump.metrics ?? []).find(m => m.key === 'flight' && m.status !== 'hidden');
  const out = jump.kind === 'runthrough' ? null : outcomeScore({ T: fl ? fl.value / 1000 : null, V, sex, history });
  const parts = [out?.score, tech].filter(x => x != null);
  // A jump whose flight the video doesn't show (landing behind a hurdle or out of the picture) gets no
  // total: the run-up and take-off alone gave Miška's 14:08 a 96, the day's best, with half the jump
  // unseen (Stanley, 2026-12-04). Its phases still show; a run-through is scored on its run-up as before.
  const unseen = jump.kind !== 'runthrough' && !fl;
  jump.score = { ...jump.score, technique: tech ?? null, outcome: out, unseen, score: unseen || !parts.length ? null : parts.reduce((s, x) => s + x, 0) / parts.length };
  // the Let tile: the jump's result
  for (const ph of jump.phases ?? []) if (ph.id === 'flight') { ph.score = out ? out.score : null; ph.result = !!out; delete ph.thin; }
  return jump;
}
// The approach speed a jump brought: Freelap's 1-11 m (typed or heard), else the video's 1-11 m.
export function approachSpeed(jump) {
  if (jump?.split > 0.6 && jump.split < 2.5) return 10 / jump.split;
  const shown = k => (jump?.metrics ?? []).find(x => x.key === k && x.status !== 'hidden')?.value ?? null;
  // without Freelap or the cones, the penultimate step (Berlin 2009 finalists: last stride / 11-1 m 0.998)
  return shown('speedApproach') ?? shown('speedLast');
}
// A stored record as one point of the athlete's history.
export function historyPoint(rec) {
  const f = rec?.metrics?.flight, a = rec?.metrics?.speedApproach, l = rec?.metrics?.speedLast;
  const T = f && f.s !== 'hidden' && f.v != null ? f.v / 1000 : null;
  const V = rec?.split > 0.6 && rec.split < 2.5 ? 10 / rec.split : a && a.s !== 'hidden' ? a.v : l && l.s !== 'hidden' && l.v != null ? l.v : null;
  return { id: rec?.id, T, V };
}
