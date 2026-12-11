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

/** Ploegentijdrit (UCI art. 2.10.008): de punten van een plaats gaan naar de ploeg en worden gelijk verdeeld
 *  over de renners van die ploeg die finishen, naar boven afgerond. `rows` = finishers in volgorde. */
export function tttSplit(rows: { riderId: number; teamId: string }[], table: number[], mult = 1) {
  const order: string[] = []; const members = new Map<string, number[]>();
  for (const r of rows) { if (!members.has(r.teamId)) { members.set(r.teamId, []); order.push(r.teamId); } members.get(r.teamId)!.push(r.riderId); }
  const out = new Map<number, number>();
  order.slice(0, table.length).forEach((tm, k) => { const ids = members.get(tm)!; const each = Math.ceil(table[k] * mult / ids.length); for (const id of ids) out.set(id, each); });
  return out;
}
/** UCI-punten voor één rit van een rittenkoers */
export function stageUci(cls: string, raceId: string, kind: string, rows: { riderId: number; teamId: string }[]) {
  const table = UCI_STAGE[cls]; if (!table) return new Map<number, number>();
  const mult = GT.test(raceId) ? 3 : 1;
  if (kind === 'ttt') return tttSplit(rows, table, mult);
  return new Map(rows.slice(0, table.length).map((r, k) => [r.riderId, table[k] * mult] as [number, number]));
}
/** UCI-punten voor de uitslag van een eendagskoers of het eindklassement */
export function finalUci(cls: string, raceId: string, oneDay: boolean, kind: string, rows: { riderId: number; teamId: string }[]) {
  const table = oneDay ? UCI_ONEDAY[cls] : UCI_GC[cls]; if (!table) return new Map<number, number>();
  const mult = !oneDay && GT.test(raceId) ? 2.2 : 1;
  if (oneDay && kind === 'ttt') return tttSplit(rows, table, mult);
  return new Map(rows.slice(0, table.length).map((r, k) => [r.riderId, Math.round(table[k] * mult)] as [number, number]));
}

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

export interface StagePlan { tactics?: Record<string, Tactic>; roles?: Record<number, string>; leave?: number[] }

/**
 * Een koers die rit voor rit gereden kan worden (de speler kan tussen de ritten zijn plan aanpassen).
 * De toestand is serialiseerbaar, zodat een lopende koers een herstart van de server overleeft.
 */
export class RaceSim {
  input: RaceInput; p: Params;
  oneDay: boolean; riders: SimRider[];
  gcTime: Record<number, number> = {}; points: Record<number, number> = {}; kom: Record<number, number> = {};
  teamTime: Record<string, number> = {}; uci: Record<number, number> = {}; out: number[] = [];
  stages: StageResult[] = []; gcAfter: ClassRow[][] = [];
  constructor(input: RaceInput, p: Params = DEFAULT) {
    this.input = input; this.p = p;
    this.oneDay = input.stages.length === 1 && !input.class.startsWith('2.');
    this.riders = input.startlist.map(r => ({ ...r }));
    for (const r of this.riders) this.gcTime[r.id] = 0;
  }
  get next() { return this.stages.length; }
  get done() { return this.stages.length >= this.input.stages.length || !this.riders.some(r => !this.out.includes(r.id)); }

  /** Rijd de volgende rit, eventueel met een aangepast plan (tactiek per ploeg, rollen per renner) voor deze rit */
  step(R: Rng, plan: StagePlan = {}) {
    const i = this.stages.length, spec = this.input.stages[i], p = this.p, input = this.input, oneDay = this.oneDay;
    const out = new Set(this.out);
    const byId = new Map(this.riders.map(r => [r.id, r]));
    const addUci = (id: number, v: number) => { this.uci[id] = (this.uci[id] ?? 0) + v; };
    const bonus = /UWT|Pro|\.1/.test(input.class) && !oneDay;
    const active = this.riders.filter(r => !out.has(r.id)).map(r => plan.roles?.[r.id] ? { ...r, role: plan.roles[r.id] as any } : r);
    if (!active.length) { this.stages.push({ spec, rows: [], events: [], winnerTime: 0, finishKind: 'sprint' } as any); return; }
    const leaders = new Set(active.filter(r => r.role === 'kopman').map(r => r.id));
    const opts: StageOptions = {
      oneDay, raceClass: input.class, tactics: { ...(input.tactics ?? {}), ...(plan.tactics ?? {}) }, leaders: leaders.size ? leaders : input.leaders, weather: input.weather?.[i], stageIndex: i, stageCount: input.stages.length,
      gcContext: i > 0 ? { leaderId: null, gcGaps: new Map(active.map(r => [r.id, this.gcTime[r.id]])) } : undefined,
    };
    const res = simulateStage(spec, active, opts, R, p);
    this.stages.push(res);
    for (const row of res.rows) {
      if (row.status !== 'ok') { out.add(row.riderId); continue; }
      let t = row.gap;
      if (bonus && spec.kind === 'road' && row.rank <= 3) t -= [10, 6, 4][row.rank - 1];
      this.gcTime[row.riderId] += t;
    }
    const ok = res.rows.filter(r => r.status === 'ok');
    const scale = spec.kind !== 'road' ? PTS_MOUNTAIN.slice(0, 10) : spec.profile <= 1 ? PTS_FLAT : spec.profile <= 3 ? PTS_HILLY : PTS_MOUNTAIN;
    ok.slice(0, scale.length).forEach((r, k) => { this.points[r.riderId] = (this.points[r.riderId] ?? 0) + scale[k]; });
    if (spec.kind === 'road' && spec.profile >= 3) {
      const climbs = spec.profile === 3 ? 2 : spec.profile === 4 ? 4 : 5;
      const breakers = ok.filter(r => r.inBreak);
      for (let c = 0; c < climbs; c++) {
        const pool = c < climbs - 1 && breakers.length ? breakers : ok.slice(0, 10);
        const top = pool.slice().sort(() => R.next() - 0.5).slice(0, 3);
        const val = spec.profile >= 4 ? [10, 6, 4] : [5, 3, 1];
        top.forEach((r, k) => { this.kom[r.riderId] = (this.kom[r.riderId] ?? 0) + val[k]; });
      }
      if (spec.profile >= 4) ok.slice(0, 5).forEach((r, k) => { this.kom[r.riderId] = (this.kom[r.riderId] ?? 0) + [20, 15, 12, 10, 8][k]; });
    }
    const perTeam = new Map<string, number[]>();
    for (const r of ok) { const tm = byId.get(r.riderId)!.teamId; (perTeam.get(tm) ?? perTeam.set(tm, []).get(tm)!).push(r.time); }
    for (const [tm, ts] of perTeam) if (ts.length >= 3) this.teamTime[tm] = (this.teamTime[tm] ?? 0) + ts.slice(0, 3).reduce((a, b) => a + b, 0);
    if (!oneDay) for (const [id, v] of stageUci(input.class, input.id, spec.kind, ok.map(r => ({ riderId: r.riderId, teamId: byId.get(r.riderId)!.teamId })))) addUci(id, v);
    this.gcAfter.push(Object.entries(this.gcTime).map(([id, value]) => ({ riderId: +id, value })).filter(x => !out.has(x.riderId)).sort((a, b) => a.value - b.value));   // volledig: AK na elke rit
    const load = spec.kind !== 'road' ? 0.035 : [0, 0.03, 0.05, 0.06, 0.09, 0.11][spec.profile] ?? 0.05;
    for (const r of this.riders) {
      if (out.has(r.id) && !res.rows.some(x => x.riderId === r.id)) continue;
      const row = res.rows.find(x => x.riderId === r.id);
      r.fatigue = Math.min(1, Math.max(0, r.fatigue + load * (1.15 - r.h.recovery / 100) + (row?.inBreak ? 0.025 : 0) - 0.03));
    }
    for (const id of plan.leave ?? []) out.add(id);   // gepland: verlaat de koers na deze rit
    this.out = [...out];
  }

  /** Tussenstand (na de gereden ritten) */
  standings() {
    const out = new Set(this.out);
    const byId = new Map(this.riders.map(r => [r.id, r]));
    const finishers = this.riders.filter(r => !out.has(r.id)).map(r => r.id);
    const lastOrder = new Map((this.stages.at(-1)?.rows ?? []).map((r, i) => [r.riderId, i]));
    const gc = finishers.map(id => ({ riderId: id, value: this.gcTime[id] ?? 0 })).sort((a, b) => a.value - b.value || ((lastOrder.get(a.riderId) ?? 0) - (lastOrder.get(b.riderId) ?? 0)));
    const youth = gc.filter(r => byId.get(r.riderId)!.age <= 25);
    const desc = (m: Record<number, number>) => Object.entries(m).map(([id, value]) => ({ riderId: +id, value })).filter(x => !out.has(x.riderId)).sort((a, b) => b.value - a.value);
    return { gc, youth, points: desc(this.points), kom: desc(this.kom), teams: Object.entries(this.teamTime).map(([teamId, time]) => ({ teamId, time })).sort((a, b) => a.time - b.time) };
  }

  result(): RaceResult {
    const st = this.standings();
    const uci = new Map(Object.entries(this.uci).map(([k, v]) => [+k, v]));
    const team = new Map(this.riders.map(r => [r.id, r.teamId]));
    const rows = (this.oneDay ? this.stages[0].rows.filter(r => r.status === 'ok') : st.gc).map(r => ({ riderId: r.riderId, teamId: team.get(r.riderId)! }));
    for (const [id, v] of finalUci(this.input.class, this.input.id, this.oneDay, this.input.stages[0]?.kind ?? 'road', rows)) uci.set(id, (uci.get(id) ?? 0) + v);
    return { raceId: this.input.id, name: this.input.name, class: this.input.class, oneDay: this.oneDay, stages: this.stages, gcAfter: this.gcAfter, gc: st.gc, points: st.points, kom: st.kom, youth: st.youth, teams: st.teams, uci, abandons: this.out };
  }

  toJSON() { const { input, p, ...rest } = this as any; void p; return { ...rest, input: { ...input, leaders: input.leaders ? [...input.leaders] : undefined } }; }
  static fromJSON(o: any, p: Params = DEFAULT) {
    const sim = new RaceSim({ ...o.input, leaders: o.input.leaders ? new Set(o.input.leaders) : undefined }, p);
    Object.assign(sim, { ...o, input: sim.input, p });
    return sim;
  }
}

export function simulateRace(input: RaceInput, R: Rng, p: Params = DEFAULT): RaceResult {
  const sim = new RaceSim(input, p);
  while (!sim.done) sim.step(R);
  return sim.result();
}
