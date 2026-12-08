/**
 * Opslagmomenten: kopieën van het actieve spel met een naam, onbeperkt, in saves/momenten/.
 * Het actieve spel zelf (saves/<naam>.db) wordt nog steeds automatisch bijgewerkt.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SAVES, savePath } from './setup.ts';
import type { Season } from './season.ts';
import { balance } from './economy.ts';

export const MOMENTS = path.join(SAVES, 'momenten');
export interface Moment { id: string; name: string; game_date: string; team: string | null; manager: string | null; saved_at: string; balance: number | null; wins: number; version: string }

const metaPath = (id: string) => path.join(MOMENTS, `${id}.json`);
const dbPath = (id: string) => path.join(MOMENTS, `${id}.db`);
const safeId = (id: string) => /^[a-z0-9-]+$/.test(id) ? id : null;
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

export function listMoments(): Moment[] {
  if (!fs.existsSync(MOMENTS)) return [];
  return fs.readdirSync(MOMENTS).filter(f => f.endsWith('.json')).map(f => {
    try { return JSON.parse(fs.readFileSync(path.join(MOMENTS, f), 'utf8')) as Moment; } catch { return null; }
  }).filter((m): m is Moment => !!m && fs.existsSync(dbPath(m.id))).sort((a, b) => b.saved_at.localeCompare(a.saved_at));
}

export function createMoment(s: Season, name: string, version: string): Moment {
  fs.mkdirSync(MOMENTS, { recursive: true });
  s.save();
  const id = `${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`;
  s.db.exec(`VACUUM INTO '${dbPath(id).replace(/'/g, "''")}'`);   // consistente kopie, ook terwijl het spel open is
  const team = s.focus ? s.teams.get(s.focus)?.name ?? null : null;
  const manager = (s.db.prepare("SELECT value FROM game WHERE key = 'manager'").get() as any)?.value ?? null;
  const wins = s.focus ? (s.db.prepare("SELECT count(*) n FROM results r JOIN startlist sl ON sl.race_id = r.race_id AND sl.rider_id = r.rider_id WHERE sl.team_id = ? AND r.rank = 1 AND r.status = 'ok'").get(s.focus) as any).n : 0;
  const m: Moment = {
    id, name: name.trim().slice(0, 80) || `${+s.date.slice(8)} ${MONTHS[+s.date.slice(5, 7) - 1]} ${s.date.slice(0, 4)}${team ? ' – ' + team : ''}`,
    game_date: s.date, team, manager, saved_at: new Date().toISOString(), balance: s.manual ? balance(s.db) : null, wins, version,
  };
  fs.writeFileSync(metaPath(id), JSON.stringify(m, null, 2));
  return m;
}

/** Zet een opslagmoment terug als actief spel. Het actieve spel moet vooraf gesloten zijn. */
export function restoreMoment(id: string, saveName: string) {
  const sid = safeId(id); if (!sid || !fs.existsSync(dbPath(sid))) return 'opslagmoment niet gevonden';
  const target = savePath(saveName);
  for (const ext of ['-wal', '-shm']) fs.rmSync(target + ext, { force: true });
  fs.copyFileSync(dbPath(sid), target);
  // controle: is het een geldige save?
  try { const db = new DatabaseSync(target, { readOnly: true }); db.prepare("SELECT value FROM game WHERE key = 'date'").get(); db.close(); }
  catch { return 'het opslagmoment is beschadigd'; }
  return null;
}

export function renameMoment(id: string, name: string) {
  const sid = safeId(id); if (!sid || !fs.existsSync(metaPath(sid))) return 'niet gevonden';
  const m = JSON.parse(fs.readFileSync(metaPath(sid), 'utf8')) as Moment;
  m.name = name.trim().slice(0, 80) || m.name;
  fs.writeFileSync(metaPath(sid), JSON.stringify(m, null, 2));
  return null;
}

export function deleteMoment(id: string) {
  const sid = safeId(id); if (!sid) return 'niet gevonden';
  fs.rmSync(dbPath(sid), { force: true }); fs.rmSync(metaPath(sid), { force: true });
  return null;
}

export const momentSize = (id: string) => { try { return fs.statSync(dbPath(id)).size; } catch { return 0; } };
