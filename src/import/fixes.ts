/**
 * Correcties op de kalenderdata die zowel bij het bouwen van de startdatabase als bij het laden
 * van een (oudere) save worden toegepast. Idempotent.
 */
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed } from './util.ts';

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
