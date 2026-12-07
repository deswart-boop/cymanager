/**
 * Afleiden van alles wat de bronnen niet leveren:
 *  - ratings voor renners zonder CyclingOracle-data
 *  - verborgen eigenschappen (aanvalslust, positiegevoel, herstel, valrisico)
 *  - potentieel, salaris, contractduur (als de bron die niet geeft)
 */
import { rng, clamp, ageAt, type Rng } from './util.ts';

export const RATING_KEYS = ['flat', 'cobble', 'hill', 'mountain', 'sprint', 'tt_long', 'tt_short', 'prologue', 'gc', 'oneday', 'leadout'] as const;
export type RatingKey = typeof RATING_KEYS[number];
export type Ratings = Record<RatingKey | 'average', number>;

export interface RiderRow {
  src_slug: string; co_id: string | null; first_name: string; last_name: string; full_name: string;
  nation: string | null; birthdate: string | null; height: number | null; weight: number | null;
  team_id: string | null; team_class: string; src_points: number;
  contract_until: number | null; contract_known: number;
  ratings: Ratings | null; specialties: Record<string, number> | null;
  rating_source?: string;
  hidden?: { aggression: number; positioning: number; recovery: number; crash_risk: number; potential: number; salary: number };
}

const SEASON_START = '2027-01-01';
const CLASS_IDX: Record<string, number> = { WT: 2, PRT: 1, CT: 0 };

/** Kleinste-kwadraten fit: average ≈ b0 + b1·ln(1+points) + b2·klasse + b3·leeftijd + b4·leeftijd² */
function fitLevel(sample: RiderRow[]) {
  const X: number[][] = [], y: number[] = [];
  for (const r of sample) {
    const age = ageAt(r.birthdate, SEASON_START) ?? 27;
    X.push([1, Math.log1p(r.src_points), CLASS_IDX[r.team_class] ?? 0, age, age * age]);
    y.push(r.ratings!.average);
  }
  const k = X[0].length;
  const A = Array.from({ length: k }, () => Array(k + 1).fill(0));
  for (let i = 0; i < X.length; i++) for (let a = 0; a < k; a++) {
    for (let b = 0; b < k; b++) A[a][b] += X[i][a] * X[i][b];
    A[a][k] += X[i][a] * y[i];
  }
  for (let c = 0; c < k; c++) { // Gauss-Jordan
    let p = c; for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < k; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j]; }
  }
  const beta = A.map((row, i) => row[k] / row[i]);
  if (beta.some(b => !Number.isFinite(b))) { // te weinig data: eenvoudige terugvaloptie
    const pred = (pts: number, cls: string) => 52 + 4 * Math.log1p(pts) + 4 * (CLASS_IDX[cls] ?? 0);
    return { beta: beta.map(() => 0), pred, rmse: 4 };
  }
  const pred = (pts: number, cls: string, age: number) =>
    beta[0] + beta[1] * Math.log1p(pts) + beta[2] * (CLASS_IDX[cls] ?? 0) + beta[3] * age + beta[4] * age * age;
  let se = 0; for (let i = 0; i < X.length; i++) { const e = y[i] - X[i].reduce((s, x, j) => s + x * beta[j], 0); se += e * e; }
  return { beta, pred, rmse: Math.sqrt(se / X.length) };
}

/** Vorm van een profiel: afwijking van elke rating t.o.v. het gemiddelde van de renner. */
function shapeOf(r: Ratings) { return Object.fromEntries(RATING_KEYS.map(k => [k, r[k] - r.average])) as Record<RatingKey, number>; }

/** specialiteiten -> welke CO-ratings ze het best weerspiegelen */
const SPEC_TO_RATING: Record<string, RatingKey> = { Oneday: 'oneday', GC: 'gc', TT: 'tt_long', Sprint: 'sprint', Climber: 'mountain', Hills: 'hill' };

function chooseShape(r: RiderRow, donorsAll: RiderRow[], level: number, R: Rng) {
  // Donoren op vergelijkbaar niveau, zodat de uitschieters passen bij de schaal van de renner.
  let donors: RiderRow[] = [];
  for (let w = 6; donors.length < 15; w += 4) donors = donorsAll.filter(d => Math.abs(d.ratings!.average - level) <= w);
  const sp = r.specialties;
  const total = sp ? Object.values(sp).reduce((a, b) => a + b, 0) : 0;
  if (!sp || total < 30) return shapeOf(R.pick(donors).ratings!);
  // Kies uit 25 willekeurige donoren de renner wiens profiel het best past bij de specialiteitsverdeling.
  const want = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, v / total]));
  let best: RiderRow | null = null, bestScore = -Infinity;
  for (let i = 0; i < 25; i++) {
    const d = R.pick(donors), s = shapeOf(d.ratings!);
    let score = 0;
    for (const [k, w] of Object.entries(want)) score += w * s[SPEC_TO_RATING[k]];
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return shapeOf(best!.ratings!);
}

/**
 * Salariscurve (euro/jaar) op basis van gemiddelde rating en ploegniveau.
 * Minimumlonen UCI 2026: WorldTour €44.150 (neoprof €35.721), ProTeam €32.000.
 * Continental: geen minimum; in Italië meestal onkostenvergoedingen (enkele duizenden euro's).
 */
export function salaryFor(avg: number, cls: string, R: Rng, age = 26) {
  if (cls === 'CT') {
    const v = 2500 * Math.exp((avg - 35) / 9) * R.range(0.7, 1.3);
    return Math.round(Math.min(30000, Math.max(2000, v)) / 500) * 500;
  }
  const base = 20000 * Math.exp((avg - 50) / 8.5) * R.range(0.8, 1.25);
  const neo = age <= 23;
  const min = cls === 'WT' ? (neo ? 35721 : 44150) : 32000;
  return Math.round(Math.max(min, base) / 1000) * 1000;
}

export function deriveRiders(all: RiderRow[], seed: number) {
  const R = rng(seed);
  const withCo = all.filter(r => r.ratings);
  const fit = fitLevel(withCo.filter(r => r.team_class !== 'FA'));
  const coMin = Math.min(...withCo.map(r => r.ratings!.average));

  let derived = 0;
  for (const r of all) {
    const age = ageAt(r.birthdate, SEASON_START) ?? 24;
    if (r.ratings) { r.rating_source = 'co'; }
    else {
      derived++;
      // Niveau: voorspelling uit de fit, maar renners zonder CO-rating zitten per definitie onder de CO-groep.
      // Niveau uit de fit (CO-schaal loopt ~20-99), met spreiding; begrensd per ploegniveau.
      let level = fit.pred(r.src_points, r.team_class, age) + R.normal(0, fit.rmse * 0.5);
      const [floor, cap] = r.team_class === 'CT' ? [24, 62] : r.team_class === 'PRT' ? [30, 72] : [34, 80];
      level = Math.max(floor, Math.min(cap, level));
      const shape = chooseShape(r, withCo, level, R);
      const squeeze = 1;
      const ratings = {} as Ratings;
      for (const k of RATING_KEYS) ratings[k] = clamp(level + shape[k] * squeeze + R.normal(0, 2.5), 15, 95);
      ratings.average = clamp(level);
      r.ratings = ratings;
      r.rating_source = 'derived';
    }
    const rt = r.ratings!;

    // Potentieel: jong en veel punten voor je leeftijd = talent.
    const talent = Math.log1p(r.src_points) / Math.max(1, age - 16);
    let growth = 0;
    if (age <= 20) growth = R.range(6, 18) + talent * 4;
    else if (age <= 23) growth = R.range(3, 11) + talent * 3;
    else if (age <= 26) growth = R.range(0, 5);
    const potential = clamp(rt.average + growth, 1, 99);

    // Verborgen eigenschappen
    const aggression = clamp(R.normal(50, 14) + (r.team_class === 'CT' ? 6 : 0) + (rt.oneday - rt.average) * 0.3);
    const positioning = clamp(R.normal(50, 10) + ((rt.sprint + rt.cobble + rt.oneday) / 3 - rt.average) * 0.6 + (age - 26) * 0.6);
    const recovery = clamp(R.normal(50, 10) + (rt.gc - rt.average) * 0.6 + (age > 32 ? -(age - 32) * 2 : 0));
    const crash_risk = clamp(R.normal(30, 10) - (positioning - 50) * 0.2, 5, 80);

    // Contract als de bron het niet geeft
    if (!r.contract_until) {
      const p2 = r.team_class === 'CT' ? 0.35 : 0.5;
      r.contract_until = 2027 + (R.next() < p2 ? 1 : 0) + (r.team_class !== 'CT' && R.next() < 0.25 ? 1 : 0);
    } else if (r.contract_until === 2028 && r.contract_known && R.next() < 0.35) {
      r.contract_until = 2029 + (R.next() < 0.3 ? 1 : 0); // loopt minstens t/m 2028; soms langer
    }

    r.hidden = { aggression, positioning, recovery, crash_risk, potential, salary: salaryFor(rt.average, r.team_class === 'FA' ? 'PRT' : r.team_class, R, age) };
  }
  return {
    fitBeta: fit.beta.map(b => +b.toFixed(3)), fitRmse: +fit.rmse.toFixed(2),
    coMinAverage: coMin, derived, withCo: withCo.length,
  };
}
