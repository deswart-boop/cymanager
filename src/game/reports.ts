/**
 * v0.11.2: scoutrapporten (ook van eigen renners) en de onzekere potentie.
 * - Van eigen renners zijn de huidige ratings exact, de potentie is een inschatting van de trainer:
 *   breder bij een zwakke trainer en bij renners die nog maar kort bij de ploeg zijn.
 * - Een scoutrapport geeft de potentie tot op ±2, met type, plafond, piekleeftijd, sterke/zwakke punten en advies.
 *   Na ±6 maanden veroudert het rapport en wordt de bandbreedte weer breder.
 */
import { rng, hashSeed, clamp, daysBetween } from '../import/util.ts';
import type { Season } from './season.ts';
import { staffQ } from './economy.ts';
import { D } from './year.ts';

export const REPORT_FRESH_DAYS = 183;
const LABEL: Record<string, string> = { flat: 'vlak', cobble: 'kasseien', hill: 'heuvels', mountain: 'bergen', sprint: 'sprint', leadout: 'aanzetten', tt_long: 'lange tijdrit', tt_short: 'korte tijdrit', prologue: 'proloog', gc: 'klassement', oneday: 'eendagskoersen' };
const TYPE: Record<string, { l: string; keys: string[]; peak: number }> = {
  klimmer: { l: 'klimmer', keys: ['mountain', 'gc'], peak: 28 }, sprinter: { l: 'sprinter', keys: ['sprint', 'leadout'], peak: 27 },
  tijdrijder: { l: 'tijdrijder', keys: ['tt_long', 'tt_short'], peak: 29 }, klassiek: { l: 'klassiekerrenner', keys: ['cobble', 'oneday'], peak: 29 },
  puncheur: { l: 'puncheur', keys: ['hill', 'oneday'], peak: 28 }, allround: { l: 'allrounder', keys: ['gc', 'hill', 'mountain'], peak: 28 },
};

export const latestReport = (s: Season, id: number) => s.db.prepare('SELECT * FROM scout_reports WHERE rider_id = ? ORDER BY date DESC, id DESC LIMIT 1').get(id) as any;
export const reportFresh = (s: Season, rep: any) => !!rep && daysBetween(rep.date, s.date) <= REPORT_FRESH_DAYS;

/** Bandbreedte van de potentie van een eigen renner (inschatting trainer) */
export function ownPotentialWidth(s: Season, id: number) {
  const rep = latestReport(s, id);
  if (reportFresh(s, rep)) return 2;
  const q = staffQ(s, 'trainer');
  const joined = (s.db.prepare("SELECT max(d) d FROM (SELECT decide d FROM contract_offers WHERE rider_id = ? AND status = 'getekend' AND kind IN ('vrij', 'koop') UNION SELECT since FROM stagiaires WHERE rider_id = ?)").get(id, id) as any)?.d ?? D('01-01');
  const months = Math.max(0, daysBetween(joined < D('01-01') ? D('01-01') : joined, s.date) / 30);
  return clamp(Math.round(9 - q / 15 - months * 0.35), rep ? 3 : 3, 9);
}

function plafond(p: number) {
  return p >= 82 ? 'een toprenner, een van de besten ter wereld' : p >= 76 ? 'een sterke WorldTour-renner' : p >= 70 ? 'een goede prof, minstens ProTeam-niveau' : p >= 63 ? 'een degelijke renner op Continental-niveau, met uitschieters'
    : p >= 56 ? 'een knecht op Continental-niveau' : 'beperkt; hij haalt het profniveau waarschijnlijk niet';
}

/** Maakt een rapport van een renner, zoals een scout het zou schrijven */
export function makeReport(s: Season, id: number, scoutQ: number, staffId: number | null) {
  const row = s.db.prepare('SELECT * FROM riders WHERE id = ?').get(id) as any;
  const r = s.riders.get(id)!;
  const R = rng(hashSeed(`${s.seed}-rapport-${id}-${s.date}`));
  const err = scoutQ >= 70 ? 2 : scoutQ >= 50 ? 3 : 4;
  const est = clamp(Math.round(row.potential + R.range(-err, err)), 20, 99);
  const keys = Object.keys(LABEL);
  const tp = Object.entries(TYPE).map(([k, t]) => ({ k, ...t, v: t.keys.reduce((a, x) => a + row[x], 0) / t.keys.length })).sort((a, b) => b.v - a.v)[0];
  const sorted = keys.map(k => ({ k, v: row[k] as number })).sort((a, b) => b.v - a.v);
  const strong = sorted.slice(0, 2).map(x => LABEL[x.k]), weak = sorted.slice(-2).map(x => LABEL[x.k]);
  const growth = Math.max(0, est - row.average);
  const age = r.age;
  const yearsToPeak = Math.max(0, tp.peak - age);
  const mine = r.teamId === s.focus;
  let advice: string;
  if (mine) {
    if (age <= 23 && growth >= 6) advice = 'Houden en zijn contract verlengen. Laat hem groeien in .1- en .2-koersen; over een paar jaar is hij veel meer waard.';
    else if (age >= 30 && growth <= 2) advice = 'Hij heeft zijn beste jaren gehad of zit erin. Komt er een goed bod, dan zou ik verkopen.';
    else if (growth <= 2 && row.average < 55) advice = 'Weinig groei meer te verwachten. Een nuttige knecht, maar geen speerpunt.';
    else advice = 'Houden. Een waardevolle renner voor deze ploeg.';
  } else {
    const ids = s.teams.get(s.focus!)?.riders ?? [];
    const teamAvg = ids.reduce((a, x) => a + (s.riders.get(x)?.avg ?? 0), 0) / Math.max(1, ids.length);
    advice = row.average >= teamAvg + 4 ? 'Direct een versterking voor ons.' : est >= teamAvg + 6 && age <= 23 ? 'Nu nog niet beter dan onze renners, maar een talent om in de gaten te houden.' : 'Geen meerwaarde voor onze ploeg.';
  }
  const text = [
    `${r.name} (${age}) is een ${tp.l}. Zijn sterke punten: ${strong.join(' en ')}; minder goed: ${weak.join(' en ')}.`,
    growth >= 8 ? `Er zit nog veel rek in: ik schat zijn plafond op ${est} – ${plafond(est)}.` : growth >= 3 ? `Hij kan nog groeien, tot ongeveer ${est}: ${plafond(est)}.` : `Veel groei zit er niet meer in (plafond ± ${est}): ${plafond(est)}.`,
    yearsToPeak > 0 ? `Zijn beste jaren verwacht ik rond ${tp.peak} jaar, over ${yearsToPeak} ${yearsToPeak === 1 ? 'jaar' : 'jaar'}.` : age > tp.peak + 2 ? 'Hij is over zijn piek heen; reken op langzame achteruitgang.' : 'Hij zit nu in zijn beste jaren.',
    `Advies: ${advice}`,
  ].join(' ');
  const data = { type: tp.l, potential: est, err, growth, peak: tp.peak, strong, weak, ratings: Object.fromEntries(keys.map(k => [k, row[k]])), average: row.average };
  s.db.prepare('INSERT INTO scout_reports (rider_id, date, staff_id, potential, text, data) VALUES (?, ?, ?, ?, ?, ?)').run(id, s.date, staffId, est, text, JSON.stringify(data));
  return { est, text };
}
export { LABEL as RATING_NL };
