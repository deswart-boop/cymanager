/**
 * Startlijstkwaliteit: hoe sterk is het deelnemersveld, op basis van openbare informatie (UCI-punten).
 * Vroeg in het seizoen tellen de punten van vorig seizoen mee (aflopend tot mei).
 */
import type { Season } from './season.ts';
import { fieldSize } from './world.ts';
import { rng, hashSeed } from '../import/util.ts';

function pointsMap(s: Season) {
  const key = `q-${s.date}`;
  const c = (s as any)._qp;
  if (c?.key === key) return c.map as Map<number, number>;
  const season = new Map((s.db.prepare('SELECT rider_id, sum(points) p FROM uci_points GROUP BY rider_id').all() as any[]).map(r => [r.rider_id, r.p]));
  const month = +s.date.slice(5, 7) + (+s.date.slice(8) / 31);
  const w = Math.max(0, 1 - (month - 1) / 4);   // jan: 1, mei: 0
  const map = new Map<number, number>();
  // vorig seizoen: vanaf het tweede jaar de punten uit het archief, in het eerste jaar de echte punten van 2026
  let prev: Map<number, number> | null = null;
  try { const rows = s.db.prepare('SELECT rider_id, sum(points) p FROM hist_uci_points WHERE year = ? GROUP BY rider_id').all(s.year - 1) as any[]; if (rows.length) prev = new Map(rows.map(r => [r.rider_id, r.p * 0.6])); } catch { /* nog geen archief */ }
  for (const r of s.db.prepare('SELECT id, src_points FROM riders').all() as any[]) map.set(r.id, (season.get(r.id) ?? 0) + (prev ? prev.get(r.id) ?? 0 : (r.src_points ?? 0) * 0.1) * w);
  (s as any)._qp = { key, map };
  return map;
}

/** Renners op de startlijst (verreden: echt; anders: per ploeg de sterkste renners, als verwachting) */
export function startRiders(s: Season, raceId: string): { ids: number[]; expected: boolean } {
  const real = (s.db.prepare('SELECT rider_id FROM startlist WHERE race_id = ?').all(raceId) as any[]).map(r => r.rider_id);
  if (real.length) return { ids: real, expected: false };
  // nog niet verreden: per ploeg de renners die de ploegleider waarschijnlijk meeneemt (niet simpelweg de sterksten)
  const spec = s.specById.get(raceId)!;
  const per = fieldSize(spec.race.class, raceId, !!spec.race.is_stage_race).perTeam || 6;
  const ids: number[] = [];
  for (const t of s.entries.get(raceId)?.keys() ?? []) ids.push(...s.selectRiders(spec, t, per, rng(hashSeed(`q-${raceId}-${t}`))));
  return { ids, expected: true };
}

export function quality(s: Season, raceId: string) {
  const pts = pointsMap(s);
  const { ids, expected } = startRiders(s, raceId);
  const top = ids.map(id => pts.get(id) ?? 0).sort((a, b) => b - a).slice(0, 30);
  const score = Math.round(top.reduce((a, p, i) => a + p * (1 - i / 60), 0));
  return { score, expected, n: ids.length, top: ids.slice().sort((a, b) => (pts.get(b) ?? 0) - (pts.get(a) ?? 0)).slice(0, 5) };
}

/** Percentiel t.o.v. andere koersen van dezelfde klasse waarvan de deelnemers bekend zijn */
export function qualityPercentile(s: Season, raceId: string) {
  const cls = s.specById.get(raceId)!.race.class;
  const key = `qp-${s.date}-${cls}`;
  const c = (s as any)._qpc ??= {};
  // vergelijken met koersen van dezelfde klasse die al verreden zijn (echte startlijsten)
  if (!c[key]) c[key] = s.specs.filter(sp => sp.race.class === cls && s.status.get(sp.race.id) === 'verreden').map(sp => quality(s, sp.race.id).score);
  const all: number[] = c[key]; const me = quality(s, raceId).score;
  if (all.length < 3) return null;
  return Math.round(100 * all.filter(x => x < me).length / all.length);
}
