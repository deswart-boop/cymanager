// Laden van renners en koersen uit de database
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { SimRider, StageSpec } from './types.ts';
import { D } from '../game/year.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
export function openDb(file = process.env.CYMANAGER_DB ?? path.join(ROOT, 'data/cymanager.db')) {
  return new DatabaseSync(file, { readOnly: true });
}
type Db = ReturnType<typeof openDb>;

const RIDER_SQL = `SELECT r.*, COALESCE(t.name, 'Zonder ploeg') team_name FROM riders r LEFT JOIN teams t ON t.id = r.team_id`;

export function toSimRider(row: any, seasonStart = D('01-01')): SimRider {
  const age = row.birthdate ? Math.floor((Date.parse(seasonStart) - Date.parse(row.birthdate)) / 31557600000) : 25;
  return {
    id: row.id, name: row.full_name, short: row.last_name || row.full_name.split(' ').slice(-1)[0], nation: row.nation,
    teamId: row.team_id ?? `vrij-${row.id}`, teamName: row.team_name, age,
    r: { flat: row.flat, cobble: row.cobble, hill: row.hill, mountain: row.mountain, sprint: row.sprint, tt_long: row.tt_long,
      tt_short: row.tt_short, prologue: row.prologue, gc: row.gc, oneday: row.oneday, leadout: row.leadout, average: row.average },
    h: { aggression: row.aggression, positioning: row.positioning, recovery: row.recovery, crash_risk: row.crash_risk },
    form: 1, fatigue: 0,
  };
}

export function loadRiders(db: Db, where = '1=1', params: any[] = []): SimRider[] {
  return (db.prepare(`${RIDER_SQL} WHERE ${where}`).all(...params) as any[]).map(r => toSimRider(r));
}

export function loadRace(db: Db, raceId: string) {
  const race = db.prepare('SELECT * FROM races WHERE id = ?').get(raceId) as any;
  if (!race) throw new Error(`Koers onbekend: ${raceId}`);
  const stages = (db.prepare('SELECT * FROM stages WHERE race_id = ? ORDER BY stage_no, id').all(raceId) as any[]).map(toSpec);
  return { race, stages };
}

export function toSpec(s: any): StageSpec {
  return {
    label: s.label, date: s.date, kind: s.kind, distance: s.distance_km ?? (s.kind === 'road' ? 170 : 20), profile: s.profile ?? 2,
    vertical: s.vertical_m, finalGradient: s.final_gradient, cobbles: s.cobbles_km ?? 0, gravel: s.gravel_km ?? 0,
    departure: s.departure, arrival: s.arrival,
  };
}

/**
 * Automatische startlijst: ploegen die volgens niveau en land in aanmerking komen.
 * (Fase 3 vervangt dit door echte uitnodigingen en programma's.)
 */
export function autoStartlist(db: Db, race: any, perTeam = 7, seed = 1): SimRider[] {
  const cls: string = race.class;
  let teamSql: string;
  if (/UWT/.test(cls)) teamSql = `class = 'WT' OR (class = 'PRT' AND id IN (SELECT team_id FROM riders GROUP BY team_id ORDER BY avg(average) DESC LIMIT 25))`;
  else if (/Pro/.test(cls)) teamSql = `class IN ('WT','PRT')`;
  else teamSql = `class IN ('PRT','CT')`;
  let teams = (db.prepare(`SELECT id, class, country FROM teams WHERE ${teamSql}`).all() as any[]);
  // Voorkeur voor ploegen uit hetzelfde land; maximaal ~25 ploegen
  let x = seed; const rnd = () => ((x = Math.imul(x ^ (x >>> 15), 2654435761) >>> 0) / 4294967296);
  teams = teams.map(t => ({ t, k: (t.country === race.country ? 2 : 0) + (t.class === 'WT' ? 1 : t.class === 'PRT' ? 0.6 : 0) + rnd() }))
    .sort((a, b) => b.k - a.k).slice(0, /UWT/.test(cls) ? 25 : 22).map(x => x.t);
  const n = /UWT|Pro/.test(cls) ? perTeam : Math.min(perTeam, 6);
  const out: SimRider[] = [];
  for (const t of teams) {
    const rs = loadRiders(db, 'r.team_id = ?', [t.id]).sort((a, b) => b.r.average - a.r.average);
    // niet altijd de beste 7: wat variatie
    out.push(...rs.slice(0, n + 2).sort(() => rnd() - 0.5).slice(0, n));
  }
  return out;
}
