/**
 * Koerssimulatie over meerdere ritten: klassementen, vermoeidheid, opgaves, UCI-punten.
 */
import type { Rng } from '../import/util.ts';
import { simulateStage } from './engine.ts';
import { P as DEFAULT, type Params } from './params.ts';
import type { SimRider, StageOptions, StageResult, StageSpec, Tactic, Weather } from './types.ts';

export interface ClassRow { riderId: number; value: number }   // tijd (s) of punten
export interface RaceResult {
  raceId: string; name: string; class: string; oneDay: boolean;
  stages: StageResult[];
  gcAfter: ClassRow[][];   // top 10 van het klassement na elke rit
  gc: ClassRow[]; points: ClassRow[]; kom: ClassRow[]; youth: ClassRow[];
  teams: { teamId: string; time: number }[];
  uci: Map<number, number>;
  abandons: number[];
}

// UCI-puntenschalen (vereenvoudigd, top 15/10)
const UCI_ONEDAY: Record<string, number[]> = {
  '1.UWT': [500, 400, 325, 275, 225, 175, 150, 125, 100, 85, 70, 60, 50, 40, 35],
  '1.Pro': [200, 150, 125, 100, 85, 70, 60, 50, 40, 35, 30, 25, 20, 15, 10],
  '1.1': [125, 85, 70, 60, 50, 40, 35, 30, 25, 20, 15, 10, 5, 5, 5],
  '1.2': [40, 30, 25, 20, 15, 10, 5, 5, 3, 3],
  'NC': [150, 100, 75, 50, 40, 30, 25, 20, 15, 10],
};
const UCI_GC: Record<string, number[]> = {
  '2.UWT': [500, 400, 325, 275, 225, 175, 150, 125, 100, 85, 70, 60, 50, 40, 35],
  '2.Pro': [200, 150, 125, 100, 85, 70, 60, 50, 40, 35, 30, 25, 20, 15, 10],
  '2.1': [125, 85, 70, 60, 50, 40, 35, 30, 25, 20, 15, 10, 5, 5, 5],
  '2.2': [40, 30, 25, 20, 15, 10, 5, 5, 3, 3],
};
const UCI_STAGE: Record<string, number[]> = {
  '2.UWT': [60, 25, 10], '2.Pro': [20, 10, 5], '2.1': [14, 5, 3], '2.2': [7, 3, 1],
};
const GT = /giro-d-italia|tour-de-france|vuelta-a-espana/;

const PTS_FLAT = [50, 30, 20, 18, 16, 14, 12, 10, 8, 7, 6, 5, 4, 3, 2];
const PTS_HILLY = [30, 25, 22, 19, 17, 15, 13, 11, 9, 7, 6, 5, 4, 3, 2];
const PTS_MOUNTAIN = [20, 17, 15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

export interface RaceInput {
  id: string; name: string; class: string; stages: StageSpec[];
  startlist: SimRider[];
  tactics?: Record<string, Tactic>;
  leaders?: Set<number>;
  weather?: Weather[];
}

export function simulateRace(input: RaceInput, R: Rng, p: Params = DEFAULT): RaceResult {
  const oneDay = input.stages.length === 1 && !input.class.startsWith('2.');
  const riders = input.startlist.map(r => ({ ...r, fatigue: r.fatigue, form: r.form }));
  const byId = new Map(riders.map(r => [r.id, r]));
  const gcTime = new Map<number, number>(riders.map(r => [r.id, 0]));
  const points = new Map<number, number>(), kom = new Map<number, number>();
  const teamTime = new Map<string, number>();
  const uci = new Map<number, number>();
  const out = new Set<number>();
  const stages: StageResult[] = [];
  const gcAfter: ClassRow[][] = [];
  const addUci = (id: number, v: number) => uci.set(id, (uci.get(id) ?? 0) + v);
  const bonus = /UWT|Pro|\.1/.test(input.class) && !oneDay;

  input.stages.forEach((spec, i) => {
    const active = riders.filter(r => !out.has(r.id));
    if (!active.length) return;
    const opts: StageOptions = {
      oneDay, raceClass: input.class, tactics: input.tactics, leaders: input.leaders, weather: input.weather?.[i], stageIndex: i, stageCount: input.stages.length,
      gcContext: i > 0 ? { leaderId: null, gcGaps: new Map(active.map(r => [r.id, gcTime.get(r.id)!])) } : undefined,
    };
    const res = simulateStage(spec, active, opts, R, p);
    stages.push(res);

    // Klassementen bijwerken
    for (const row of res.rows) {
      if (row.status !== 'ok') { out.add(row.riderId); continue; }
      let t = row.gap;
      if (bonus && spec.kind === 'road' && row.rank <= 3) t -= [10, 6, 4][row.rank - 1];
      gcTime.set(row.riderId, gcTime.get(row.riderId)! + t);
    }
    const ok = res.rows.filter(r => r.status === 'ok');
    const scale = spec.kind !== 'road' ? PTS_MOUNTAIN.slice(0, 10) : spec.profile <= 1 ? PTS_FLAT : spec.profile <= 3 ? PTS_HILLY : PTS_MOUNTAIN;
    ok.slice(0, scale.length).forEach((r, k) => points.set(r.riderId, (points.get(r.riderId) ?? 0) + scale[k]));
    // Bergpunten: vluchters en de besten bergop
    if (spec.kind === 'road' && spec.profile >= 3) {
      const climbs = spec.profile === 3 ? 2 : spec.profile === 4 ? 4 : 5;
      const breakers = ok.filter(r => r.inBreak);
      for (let c = 0; c < climbs; c++) {
        const pool = c < climbs - 1 && breakers.length ? breakers : ok.slice(0, 10);
        const top = pool.slice().sort(() => R.next() - 0.5).slice(0, 3);
        const val = spec.profile >= 4 ? [10, 6, 4] : [5, 3, 1];
        top.forEach((r, k) => kom.set(r.riderId, (kom.get(r.riderId) ?? 0) + val[k]));
      }
      if (spec.profile >= 4) ok.slice(0, 5).forEach((r, k) => kom.set(r.riderId, (kom.get(r.riderId) ?? 0) + [20, 15, 12, 10, 8][k]));
    }
    // Ploegenklassement: som van de beste 3 tijden
    const perTeam = new Map<string, number[]>();
    for (const r of ok) { const tm = byId.get(r.riderId)!.teamId; (perTeam.get(tm) ?? perTeam.set(tm, []).get(tm)!).push(r.time); }
    for (const [tm, ts] of perTeam) if (ts.length >= 3) teamTime.set(tm, (teamTime.get(tm) ?? 0) + ts.slice(0, 3).reduce((a, b) => a + b, 0));
    // Ritwinst UCI
    if (!oneDay) (UCI_STAGE[input.class] ?? []).forEach((v, k) => ok[k] && addUci(ok[k].riderId, GT.test(input.id) ? v * 3 : v));

    gcAfter.push([...gcTime.entries()].filter(([id]) => !out.has(id)).map(([riderId, value]) => ({ riderId, value }))
      .sort((a, b) => a.value - b.value).slice(0, 10));
    // Vermoeidheid
    const load = spec.kind !== 'road' ? 0.035 : [0, 0.03, 0.05, 0.06, 0.09, 0.11][spec.profile] ?? 0.05;
    for (const r of active) {
      const row = res.rows.find(x => x.riderId === r.id);
      r.fatigue = Math.min(1, Math.max(0, r.fatigue + load * (1.15 - r.h.recovery / 100) + (row?.inBreak ? 0.025 : 0) - 0.03));
    }
  });

  const sortAsc = (m: Map<number, number>, ids: number[]) => ids.map(id => ({ riderId: id, value: m.get(id) ?? 0 })).sort((a, b) => a.value - b.value);
  const finishers = riders.filter(r => !out.has(r.id)).map(r => r.id);
  // Eindtijd: tie-break op laatste rituitslag
  const lastOrder = new Map((stages.at(-1)?.rows ?? []).map((r, i) => [r.riderId, i]));
  const gc = sortAsc(gcTime, finishers).sort((a, b) => a.value - b.value || (lastOrder.get(a.riderId)! - lastOrder.get(b.riderId)!));
  const youth = gc.filter(r => byId.get(r.riderId)!.age <= 25);
  const desc = (m: Map<number, number>) => [...m.entries()].filter(([id]) => !out.has(id)).map(([riderId, value]) => ({ riderId, value })).sort((a, b) => b.value - a.value);

  // UCI-punten
  const table = oneDay ? UCI_ONEDAY[input.class] : UCI_GC[input.class];
  if (table) {
    const mult = !oneDay && GT.test(input.id) ? 2.2 : 1;
    (oneDay ? stages[0].rows.filter(r => r.status === 'ok') : gc).slice(0, table.length).forEach((r, k) => addUci(r.riderId, Math.round(table[k] * mult)));
  }

  return {
    raceId: input.id, name: input.name, class: input.class, oneDay, stages, gcAfter,
    gc, points: desc(points), kom: desc(kom), youth,
    teams: [...teamTime.entries()].map(([teamId, time]) => ({ teamId, time })).sort((a, b) => a.time - b.time),
    uci, abandons: [...out],
  };
}
