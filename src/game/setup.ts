/**
 * Nieuw spel: kopie van de startdata + speltabellen, selecties aanvullen, NK's, doelen per renner.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, clamp, type Rng } from '../import/util.ts';
import { salaryFor } from '../import/derive.ts';
import { NAMES, raceDayTarget, importance } from './world.ts';
import { raceFit, loadRaceSpecs } from './fit.ts';
import { createOffers } from './manager.ts';
import { createOwnTeam } from './founding.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
export const SAVES = path.join(ROOT, 'saves');
export const START_DB = path.join(ROOT, 'data/cymanager.db');
export const SEASON_START = '2027-01-01';
export const NC_DATE = '2027-06-27';

export function savePath(name: string) { return path.join(SAVES, `${name.replace(/[^a-z0-9_-]/gi, '_')}.db`); }

export function newGame(name: string, opts: { seed?: number; focusTeam?: string; manager?: string; own?: { name: string; region: string; color: string } } = {}) {
  fs.mkdirSync(SAVES, { recursive: true });
  const file = savePath(name);
  for (const f of [file, `${file}-wal`, `${file}-shm`]) if (fs.existsSync(f)) fs.rmSync(f);   // ook oude WAL-bestanden, anders 'malformed'
  fs.copyFileSync(START_DB, file);
  const db = new DatabaseSync(file);
  db.exec(fs.readFileSync(path.join(import.meta.dirname, 'schema.sql'), 'utf8'));
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const R = rng(seed);
  const setKey = db.prepare('INSERT OR REPLACE INTO game (key, value) VALUES (?, ?)');
  setKey.run('name', name); setKey.run('seed', String(seed)); setKey.run('date', SEASON_START); setKey.run('season', '2027');
  if (opts.focusTeam) { setKey.run('focus_team', opts.focusTeam); setKey.run('control', 'volgen'); setKey.run('phase', 'spel'); }
  if (opts.manager) setKey.run('manager', opts.manager);
  db.exec('BEGIN');
  const gen = fillRosters(db, R);
  if (opts.own) createOwnTeam(db, seed, opts.own);
  const nc = addNationalChampionships(db, R);
  initRiderState(db, R);
  db.prepare("INSERT INTO race_state (race_id) SELECT id FROM races").run();
  if (opts.own) setKey.run('phase', 'oprichting');
  else if (!opts.focusTeam) { createOffers(db, seed); setKey.run('phase', 'aanbod'); }
  db.exec('COMMIT');
  db.close();
  return { file, seed, generated: gen, nationalChampionships: nc };
}

// ------------------------------------------------ selecties aanvullen
function fillRosters(db: DatabaseSync, R: Rng) {
  const teams = db.prepare(`SELECT t.id, t.class, t.country, count(r.id) n FROM teams t LEFT JOIN riders r ON r.team_id = t.id GROUP BY t.id`).all() as any[];
  const donors = db.prepare(`SELECT r.* FROM riders r JOIN teams t ON t.id = r.team_id WHERE t.class = 'CT'`).all() as any[];
  const ins = db.prepare(`INSERT INTO riders (src_slug, co_id, first_name, last_name, full_name, nation, birthdate, height, weight, team_id,
    contract_until, contract_known, src_points, flat, cobble, hill, mountain, sprint, tt_long, tt_short, prologue, gc, oneday, leadout, average,
    rating_source, aggression, positioning, recovery, crash_risk, potential, salary)
    VALUES (NULL, NULL, @first_name, @last_name, @full_name, @nation, @birthdate, @height, @weight, @team_id, @contract_until, 0, 0,
    @flat, @cobble, @hill, @mountain, @sprint, @tt_long, @tt_short, @prologue, @gc, @oneday, @leadout, @average, 'generated',
    @aggression, @positioning, @recovery, @crash_risk, @potential, @salary)`);
  const used = new Set((db.prepare('SELECT full_name FROM riders').all() as any[]).map(r => r.full_name));
  const keys = ['flat', 'cobble', 'hill', 'mountain', 'sprint', 'tt_long', 'tt_short', 'prologue', 'gc', 'oneday', 'leadout'];
  let made = 0;
  for (const t of teams) {
    const min = t.class === 'CT' ? 11 + R.int(0, 3) : t.class === 'PRT' ? 22 : 27;
    for (let n = t.n; n < min; n++) {
      const nat = R.next() < 0.78 ? (t.country ?? 'it') : R.pick(['it', 'fr', 'be', 'es', 'nl', 'de', 'dk', 'gb']);
      const pool = NAMES[nat] ?? NAMES._;
      let full = '', first = '', last = '';
      for (let k = 0; k < 20; k++) { first = R.pick(pool.f); last = R.pick(pool.l); full = `${first} ${last}`; if (!used.has(full)) break; }
      used.add(full);
      const age = t.class === 'CT' ? R.int(19, 25) : R.int(21, 30);
      const by = 2027 - age - 1, bd = `${by}-${String(R.int(1, 12)).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`;
      const level = clamp(t.class === 'CT' ? R.normal(40, 6) : t.class === 'PRT' ? R.normal(55, 6) : R.normal(62, 6), 25, 75);
      const d = R.pick(donors.length ? donors : [{ average: 50, ...Object.fromEntries(keys.map(k => [k, 50])) }]);
      const rt: any = { average: Math.round(level) };
      for (const k of keys) rt[k] = clamp(level + (d[k] - d.average) + R.normal(0, 3), 15, 92);
      const growth = age <= 20 ? R.range(6, 16) : age <= 23 ? R.range(3, 10) : age <= 26 ? R.range(0, 4) : 0;
      ins.run({
        first_name: first, last_name: last, full_name: full, nation: nat, birthdate: bd, height: R.int(168, 192), weight: R.int(58, 80),
        team_id: t.id, contract_until: 2027 + (R.next() < 0.4 ? 1 : 0), ...rt,
        aggression: clamp(R.normal(55, 14)), positioning: clamp(R.normal(45, 10)), recovery: clamp(R.normal(50, 10)), crash_risk: clamp(R.normal(32, 10), 5, 80),
        potential: clamp(level + growth), salary: salaryFor(level, t.class, R, age),
      });
      made++;
    }
  }
  return made;
}

// ------------------------------------------------ nationale kampioenschappen
const HILLY = new Set(['it', 'es', 'fr', 'ch', 'at', 'si', 'pt', 'co', 'ec', 'no', 'cz', 'sk']);
function addNationalChampionships(db: DatabaseSync, R: Rng) {
  const nations = db.prepare(`SELECT nation, count(*) n FROM riders WHERE nation IS NOT NULL AND team_id IS NOT NULL GROUP BY nation HAVING n >= 20`).all() as any[];
  const insR = db.prepare(`INSERT INTO races (id, name, class, circuit, country, start_date, end_date, date_source, is_stage_race, stage_count, profile_source)
    VALUES (?, ?, 'NC', 'NC', ?, ?, ?, 'spel', 0, 1, 'generated')`);
  const insS = db.prepare(`INSERT INTO stages (race_id, stage_no, label, date, kind, distance_km, profile, vertical_m) VALUES (?, 1, 'Eendagskoers', ?, 'road', ?, ?, ?)`);
  for (const { nation } of nations) {
    const id = `nk-${nation}`;
    const prof = HILLY.has(nation) ? R.pick([2, 3, 3, 4]) : R.pick([1, 1, 2, 2, 3]);
    insR.run(id, `Nationaal kampioenschap ${nameOf(nation)}`, nation, NC_DATE, NC_DATE);
    insS.run(id, NC_DATE, Math.round(R.range(170, 230)), prof, Math.round([600, 1600, 2400, 3300, 3900][prof - 1] * R.range(0.8, 1.2)));
  }
  return nations.length;
}
import { countryName as nameOf } from './world.ts';

// ------------------------------------------------ toestand en doelen per renner
export function initRiderState(db: DatabaseSync, R: Rng) {
  const riders = db.prepare(`SELECT r.id, r.average, r.team_id, COALESCE(t.class, 'FA') cls FROM riders r LEFT JOIN teams t ON t.id = r.team_id WHERE r.team_id IS NULL OR r.team_id != '_gestopt'`).all() as any[];
  // kopmannen: per WT/PRT-ploeg de beste 3, plus iedereen met gemiddeld >= 85
  const byTeam = new Map<string, any[]>();
  for (const r of riders) if (r.team_id) (byTeam.get(r.team_id) ?? byTeam.set(r.team_id, []).get(r.team_id)!).push(r);
  const leaders = new Set<number>();
  for (const [, rs] of byTeam) { rs.sort((a, b) => b.average - a.average); rs.slice(0, rs[0]?.cls === 'CT' ? 2 : 3).forEach(r => leaders.add(r.id)); }
  for (const r of riders) if (r.average >= 85) leaders.add(r.id);

  const specs = loadRaceSpecs(db);
  const simRiders = new Map((db.prepare(`SELECT * FROM riders`).all() as any[]).map(r => [r.id, r]));
  const ins = db.prepare('INSERT INTO rider_state (rider_id, form_base, fatigue, race_days, target_days, leader, peaks, program) VALUES (?, ?, 0, 0, ?, ?, ?, ?)');
  const DAY = 86400000;
  for (const r of riders) {
    const isLeader = leaders.has(r.id);
    const target = raceDayTarget(r.cls, isLeader, R.next());
    let peaks: { date: string; race: string }[] = [];
    let program: string[] = [];
    if (isLeader && r.cls !== 'CT' && r.cls !== 'FA') {
      const row = simRiders.get(r.id);
      const cands = specs.filter(s => /UWT|Pro|\.1$/.test(s.race.class) && s.stages.length)
        .map(s => ({ s, imp: importance(s.race.class, s.race.id), f: raceFit(row, s) }))
        .map(x => ({ ...x, score: x.f + 2.2 * x.imp + R.normal(0, 2) + (x.s.race.country === row.nation ? 2 : 0) }))
        .sort((a, b) => b.score - a.score);
      const days = (s: any) => Math.round((Date.parse(s.race.end_date) - Date.parse(s.race.start_date)) / DAY) + 1;
      const taken: { a: number; b: number }[] = [];
      const free = (s: any) => {
        const a = Date.parse(s.race.start_date), b = Date.parse(s.race.end_date);
        return taken.every(t => b + 2 * DAY < t.a || a > t.b + 2 * DAY);
      };
      const take = (s: any) => {
        const a = Date.parse(s.race.start_date), b = Date.parse(s.race.end_date), n = days(s);
        taken.push({ a, b: b + (n >= 15 ? 12 : n >= 5 ? 4 : 1) * DAY }); program.push(s.race.id);
      };
      // 1. twee hoofddoelen (grote koersen, ver uit elkaar)
      for (const c of cands.filter(c => c.imp >= 7)) {
        if (peaks.length >= 2) break;
        if (peaks.some(p => Math.abs(Date.parse(p.date) - Date.parse(c.s.race.start_date)) < 50 * DAY) || !free(c.s)) continue;
        peaks.push({ date: c.s.race.end_date, race: c.s.race.id }); take(c.s);
      }
      // 2. aanvullen tot het streefaantal koersdagen
      let total = program.reduce((a, id) => a + days(specs.find(s => s.race.id === id)), 0);
      for (const c of cands) {
        if (total >= target - 3) break;
        if (program.includes(c.s.race.id) || !free(c.s)) continue;
        if (days(c.s) >= 15) continue; // hooguit de grote ronde(s) uit de doelen
        take(c.s); total += days(c.s);
      }
    }
    ins.run(r.id, 1 + R.normal(0, 0.012), target, isLeader ? 1 : 0, JSON.stringify(peaks), JSON.stringify(program));
  }
}
