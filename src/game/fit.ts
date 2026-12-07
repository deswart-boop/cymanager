// Geschiktheid van een renner voor een koers (gemiddeld over de ritten)
import type { DatabaseSync } from 'node:sqlite';
import { toSpec, toSimRider } from '../sim/load.ts';
import { finishKindFor, terrainStrength, finishStrength } from '../sim/engine.ts';
import { P } from '../sim/params.ts';
import type { StageSpec } from '../sim/types.ts';

export interface RaceSpec { race: any; stages: StageSpec[]; oneDay: boolean; flatStages: number; }

export function loadRaceSpecs(db: DatabaseSync): RaceSpec[] {
  const races = db.prepare('SELECT * FROM races ORDER BY start_date').all() as any[];
  const stagesBy = new Map<string, StageSpec[]>();
  for (const s of db.prepare('SELECT * FROM stages ORDER BY race_id, stage_no, id').all() as any[]) {
    (stagesBy.get(s.race_id) ?? stagesBy.set(s.race_id, []).get(s.race_id)!).push(toSpec(s));
  }
  return races.map(race => {
    const stages = stagesBy.get(race.id) ?? [];
    return { race, stages, oneDay: stages.length === 1 && !race.class.startsWith('2.'), flatStages: stages.filter(s => s.kind === 'road' && s.profile <= 2).length };
  });
}

/** Score 0..99: hoe goed past de renner bij deze koers (rij uit riders-tabel of SimRider). */
export function raceFit(row: any, spec: RaceSpec): number {
  const r = row.r ? row : toSimRider(row);
  let sum = 0, n = 0;
  for (const s of spec.stages) {
    if (s.kind === 'itt' || s.kind === 'prologue') { sum += s.distance <= 25 ? r.r.tt_short : r.r.tt_long; n += 0.6; continue; }
    if (s.kind === 'ttt') continue;
    const k = finishKindFor(s);
    sum += 0.5 * terrainStrength(r, s, spec.oneDay, P) + 0.5 * finishStrength(r, k, s, spec.oneDay); n++;
  }
  // rittenkoersen: klassementscapaciteit telt mee
  const base = n ? sum / n : r.r.average;
  return spec.oneDay ? base : 0.7 * base + 0.3 * (0.6 * r.r.gc + 0.4 * r.r.mountain);
}

/** Beste sprinter-score voor koersen met vlakke ritten */
export const sprintFit = (r: any) => 0.75 * r.r.sprint + 0.25 * r.r.flat;
