/**
 * Correcties op de kalenderdata die zowel bij het bouwen van de startdatabase als bij het laden
 * van een (oudere) save worden toegepast. Idempotent.
 */
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed } from './util.ts';
import { stageUci, finalUci } from '../sim/race.ts';

export const TT_NAME = /\b(ITT|TT)\b|time trial|chrono|cronometro individuale|contre[- ]la[- ]montre|contrarreloj/i;
export const TTT_NAME = /\bTTT\b|cronometro a squadre|team time trial|chrono par équipes/i;

/** Eendagstijdritten die als wegrit zijn ingelezen (afstand/profiel kwamen vaak van de wegrit) */
export function fixOneDayTimeTrials(db: DatabaseSync) {
  const rows = db.prepare(`SELECT s.id, s.race_id, r.name, s.kind, s.distance_km, s.profile FROM stages s JOIN races r ON r.id = s.race_id WHERE r.is_stage_race = 0`).all() as any[];
  const upd = db.prepare('UPDATE stages SET kind = ?, distance_km = ?, profile = ?, vertical_m = ?, label = ?, cobbles_km = 0, gravel_km = 0 WHERE id = ?');
  let n = 0;
  for (const r of rows) {
    const kind = TTT_NAME.test(r.name) ? 'ttt' : TT_NAME.test(r.name) ? 'itt' : null;
    if (!kind || r.kind === kind) continue;
    const R = rng(hashSeed(`tt-${r.race_id}`));
    const dist = r.distance_km && r.distance_km <= 60 ? r.distance_km : Math.round(R.range(kind === 'ttt' ? 18 : 22, kind === 'ttt' ? 32 : 42));
    const prof = r.profile && r.profile <= 3 ? r.profile : R.next() < 0.7 ? 1 : 2;
    upd.run(kind, dist, prof, Math.round([150, 350, 600][prof - 1] * dist / 30), kind === 'ttt' ? 'Ploegentijdrit' : 'Tijdrit', r.id);
    n++;
  }
  return n;
}

/** v0.11.2: UCI-punten van verreden ploegentijdritten opnieuw berekenen (punten per ploeg, verdeeld over de finishers) */
export function fixTttPoints(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM game WHERE key = 'fix_ttt_points'").get()) return;
  const races = db.prepare(`SELECT DISTINCT r.id, r.class, r.is_stage_race FROM races r JOIN stages s ON s.race_id = r.id JOIN race_state st ON st.race_id = r.id
    WHERE s.kind = 'ttt' AND st.status = 'verreden'`).all() as any[];
  for (const r of races) {
    const date = (db.prepare('SELECT max(date) d FROM uci_points WHERE race_id = ?').get(r.id) as any)?.d;
    if (!date) continue;
    const team = new Map((db.prepare('SELECT rider_id, team_id FROM startlist WHERE race_id = ?').all(r.id) as any[]).map(x => [x.rider_id, x.team_id]));
    const kinds = (db.prepare('SELECT kind FROM stages WHERE race_id = ? ORDER BY stage_no').all(r.id) as any[]).map(x => x.kind);
    const rowsOf = (i: number) => (db.prepare("SELECT rider_id FROM results WHERE race_id = ? AND stage_no = ? AND status = 'ok' ORDER BY rank").all(r.id, i) as any[]).map(x => ({ riderId: x.rider_id, teamId: team.get(x.rider_id) ?? '' }));
    const tot = new Map<number, number>();
    const add = (m: Map<number, number>) => { for (const [id, v] of m) tot.set(id, (tot.get(id) ?? 0) + v); };
    const oneDay = !r.is_stage_race && !String(r.class).startsWith('2.');
    if (oneDay) add(finalUci(r.class, r.id, true, kinds[0] ?? 'road', rowsOf(0)));
    else {
      kinds.forEach((k, i) => add(stageUci(r.class, r.id, k, rowsOf(i))));
      const gc = (db.prepare("SELECT rider_id FROM classifications WHERE race_id = ? AND kind = 'gc' ORDER BY rank").all(r.id) as any[]).map(x => ({ riderId: x.rider_id, teamId: team.get(x.rider_id) ?? '' }));
      add(finalUci(r.class, r.id, false, 'road', gc));
    }
    db.prepare('DELETE FROM uci_points WHERE race_id = ?').run(r.id);
    const ins = db.prepare('INSERT INTO uci_points (rider_id, team_id, race_id, date, points) VALUES (?, ?, ?, ?, ?)');
    for (const [id, v] of tot) if (v > 0) ins.run(id, team.get(id) ?? null, r.id, date, v);
  }
  db.prepare("INSERT OR REPLACE INTO game (key, value) VALUES ('fix_ttt_points', '1')").run();
}
