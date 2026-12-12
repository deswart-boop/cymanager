/**
 * v0.13 – de jaarwissel (nacht van 31 december op 1 januari).
 * Archief van het seizoen, renners (vertrek/komst, aflopende contracten, stoppers, nieuwe lichting), winter-transfermarkt
 * van de AI-ploegen, staf, sponsors, bestuur en begroting, en de kalender van het nieuwe jaar (zelfde koersen, 52 weken later).
 */
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, clamp, addDays, daysBetween, type Rng } from '../import/util.ts';
import { salaryFor } from '../import/derive.ts';
import type { Season } from './season.ts';
import { NAMES } from './world.ts';
import { initRiderState } from './setup.ts';
import { seasonReport } from './rankings.ts';
import { developMonthly } from './development.ts';
import { monthReportDaily } from './monthreport.ts';
import { trust, setTrust } from './board.ts';
import { reputation } from './reputation.ts';
import { goalProgress, budgetBreakdown, type Goal } from './manager.ts';
import { goalsFor, logCareer, contractOf, managerOffer, answerManagerOffer, takeJob } from './career.ts';
import { makeStaff, type Role } from './economy.ts';
import { setYear } from './year.ts';

const eur = (n: number) => `€ ${Math.round(n).toLocaleString('nl-NL')}`;
const KEYS = ['flat', 'cobble', 'hill', 'mountain', 'sprint', 'tt_long', 'tt_short', 'prologue', 'gc', 'oneday', 'leadout'];
export const RETIRED = '_gestopt';
const ARCHIVE = ['results', 'classifications', 'reports', 'uci_points', 'startlist', 'entries', 'race_state', 'race_plan', 'player_roles', 'stage_plan'];
const CLEAR = ['player_requests', 'player_selection', 'rider_flags', 'race_live', 'transfer_bids', 'contract_offers', 'leaving', 'incoming', 'contract_next',
  'contract_refused', 'released', 'stage_away', 'stagiaires', 'staff_offers', 'staff_next', 'staff_leaving', 'pending_moves', 'board_requests'];
const ROSTER: Record<string, [number, number]> = { WT: [27, 30], PRT: [21, 26], CT: [12, 16], LOC: [8, 10], CLUB: [8, 12] };

const ageAt = (birth: string | null, year: number) => birth ? year - +birth.slice(0, 4) - (birth.slice(5) > '01-01' ? 1 : 0) : 26;

// ------------------------------------------------------------------ hulpfuncties
function archiveTable(db: DatabaseSync, t: string, year: number) {
  const cols = (db.prepare(`PRAGMA table_info(${t})`).all() as any[]).map(c => c.name);
  db.exec(`CREATE TABLE IF NOT EXISTS hist_${t} AS SELECT 0 AS year, * FROM ${t} WHERE 0`);
  const hcols = new Set((db.prepare(`PRAGMA table_info(hist_${t})`).all() as any[]).map(c => c.name));
  for (const c of cols) if (!hcols.has(c)) db.exec(`ALTER TABLE hist_${t} ADD COLUMN ${c}`);
  db.exec(`INSERT INTO hist_${t} (year, ${cols.join(', ')}) SELECT ${year}, ${cols.join(', ')} FROM ${t}`);
  db.exec(`DELETE FROM ${t}`);
}

export function genRider(db: DatabaseSync, R: Rng, o: { nation: string; age: number; level: number; potential?: number; teamId: string | null; until: number | null; cls: string; year: number }, used: Set<string>) {
  const donors = (genRider as any)._d ??= db.prepare(`SELECT r.* FROM riders r JOIN teams t ON t.id = r.team_id WHERE t.class IN ('CT', 'CLUB') LIMIT 400`).all() as any[];
  const pool = NAMES[o.nation] ?? NAMES._;
  let first = '', last = '', full = '';
  for (let k = 0; k < 40; k++) { first = R.pick(pool.f); last = R.pick(pool.l); full = `${first} ${last}`; if (!used.has(full)) break; }
  used.add(full);
  const d: any = R.pick(donors as any[]);
  const rt: Record<string, number> = {};
  for (const k of KEYS) rt[k] = clamp(o.level + (d[k] - d.average) + R.normal(0, 3), 12, 90);
  const growth = o.age <= 19 ? R.range(10, 24) : o.age <= 21 ? R.range(7, 18) : o.age <= 23 ? R.range(3, 10) : 0;
  const talent = R.next() < 0.05 ? R.int(6, 14) : 0;   // af en toe een groot talent
  const pot = clamp(Math.round(o.potential ?? o.level + growth + talent), o.level + 1, 88);
  const by = o.year - o.age - 1;
  const res = db.prepare(`INSERT INTO riders (first_name, last_name, full_name, nation, birthdate, height, weight, team_id, contract_until, contract_known, src_points,
    ${KEYS.join(', ')}, average, rating_source, aggression, positioning, recovery, crash_risk, potential, salary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ${KEYS.map(() => '?').join(', ')}, ?, 'generated', ?, ?, ?, ?, ?, ?)`).run(
    first, last, full, o.nation, `${by}-${String(R.int(1, 12)).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`, R.int(166, 192), R.int(57, 80),
    o.teamId, o.until, ...KEYS.map(k => rt[k]), Math.round(o.level),
    clamp(R.normal(55, 14)), clamp(R.normal(42, 10)), clamp(R.normal(50, 10)), clamp(R.normal(32, 10), 5, 80), pot, salaryFor(o.level, o.cls === 'WT' || o.cls === 'PRT' ? o.cls : 'CT', R, o.age));
  return Number(res.lastInsertRowid);
}

/** Zelfde koers, 52 of 53 weken later: zo dicht mogelijk bij dezelfde kalenderdatum en op dezelfde weekdag */
function shiftOffset(start: string) {
  const target = `${+start.slice(0, 4) + 1}${start.slice(4)}`;
  const t = Date.parse(target.endsWith('02-29') ? target.replace('02-29', '02-28') : target);
  return [364, 371].sort((a, b) => Math.abs(Date.parse(addDays(start, a)) - t) - Math.abs(Date.parse(addDays(start, b)) - t))[0];
}

// ------------------------------------------------------------------ de jaarwissel
export function newSeason(s: Season) {
  const db = s.db; const y = s.year, ny = y + 1;
  const R = rng(hashSeed(`${s.seed}-jaar-${ny}`));
  const used = new Set((db.prepare('SELECT full_name FROM riders').all() as any[]).map(r => r.full_name));
  const news: string[] = [];
  const me = () => s.manual ? s.focus : null;

  // 0. laatste rapporten, je contract en de keuze van een nieuwe ploeg
  if (s.manual) {
    monthReportDaily(s, `${ny}-01-01`);
    if (managerOffer(s)) answerManagerOffer(s, true, true);
    if (s.phase === 'aanbod') {   // geen keuze gemaakt: de beste aanbieding
      const best = db.prepare("SELECT id FROM offers WHERE status = 'open' ORDER BY budget DESC LIMIT 1").get() as any;
      if (best) { takeJob(s, best.id); news.push('Je koos geen nieuwe ploeg; je tekende bij de ploeg met het grootste budget.'); }
    }
    if (!db.prepare('SELECT 1 FROM career WHERE year = ? AND team_id = ?').get(y, s.focus)) logCareer(s, y, 'seizoen voltooid');
  }
  const own = me();
  const rep = own ? reputation(s).score : 0;
  const goalsDone = own ? ((contractOf(s).goals ?? []) as Goal[]).filter(g => goalProgress(s, g).done).length : 0;
  db.prepare('INSERT OR REPLACE INTO season_archive (year, team_id, data, html) VALUES (?, ?, ?, COALESCE((SELECT html FROM season_archive WHERE year = ?), NULL))')
    .run(y, own, JSON.stringify({ world: seasonReport(db), rep, trust: own ? trust(s) : null, goals: own ? (contractOf(s).goals ?? []).map((g: Goal) => ({ ...g, ...goalProgress(s, g) })) : [] }), y);

  // 1. winterontwikkeling (jong groeit, oud gaat achteruit)
  developMonthly(s, `${ny}-01-01`);

  // 2. archief
  db.exec(`INSERT OR REPLACE INTO hist_races (year, id, name, class, country, start_date, end_date, is_stage_race, stage_count) SELECT ${y}, id, name, class, country, start_date, end_date, is_stage_race, stage_count FROM races`);
  db.exec(`INSERT OR REPLACE INTO hist_teams (year, id, name, class, country) SELECT ${y}, id, name, class, country FROM teams`);
  for (const t of ARCHIVE) archiveTable(db, t, y);
  try { db.exec('CREATE INDEX IF NOT EXISTS hist_results_rider ON hist_results(rider_id, year)'); db.exec('CREATE INDEX IF NOT EXISTS hist_uci_rider ON hist_uci_points(rider_id, year)'); db.exec('CREATE INDEX IF NOT EXISTS hist_startlist_rider ON hist_startlist(rider_id, year)'); } catch { /* */ }

  // 3. overgangen die al vastlagen
  const teamCls = new Map((db.prepare('SELECT id, class FROM teams').all() as any[]).map(t => [t.id, t.class as string]));
  const setRider = db.prepare('UPDATE riders SET team_id = ?, salary = ?, contract_until = ?, contract_known = 1 WHERE id = ?');
  const row = (id: number) => db.prepare('SELECT * FROM riders WHERE id = ?').get(id) as any;
  const left: string[] = [], came: string[] = [];
  for (const l of db.prepare('SELECT * FROM leaving').all() as any[]) {
    const r = row(l.rider_id); if (!r) continue;
    const cls = teamCls.get(l.team_id) ?? 'CT';
    setRider.run(l.team_id, Math.max(r.salary ?? 0, salaryFor(r.average, cls, R, ageAt(r.birthdate, ny))), ny + R.int(0, 2), r.id);
    if (r.team_id === own) left.push(`${r.full_name} → ${(db.prepare('SELECT name FROM teams WHERE id = ?').get(l.team_id) as any)?.name ?? ''}`);
  }
  for (const x of db.prepare('SELECT * FROM incoming').all() as any[]) { setRider.run(own, x.salary, x.until, x.rider_id); came.push(row(x.rider_id)?.full_name); }
  for (const x of db.prepare('SELECT * FROM contract_next').all() as any[]) { const r = row(x.rider_id); if (r) setRider.run(r.team_id, x.salary, x.until, r.id); }
  for (const x of db.prepare('SELECT * FROM pending_moves').all() as any[]) setRider.run(x.team_id, x.salary, x.until, x.rider_id);
  for (const x of db.prepare('SELECT * FROM stagiaires').all() as any[]) {   // stagiaires zonder neoprofcontract terug naar hun club
    const r = row(x.rider_id); if (r && r.team_id === own && (r.contract_until ?? 0) <= y) setRider.run(x.club_id, 0, null, r.id);
  }

  // 4. aflopende contracten
  const freed: string[] = [];
  for (const r of db.prepare(`SELECT r.*, t.class cls FROM riders r JOIN teams t ON t.id = r.team_id WHERE r.contract_until IS NOT NULL AND r.contract_until <= ?`).all(y) as any[]) {
    if (r.team_id === own) { db.prepare('UPDATE riders SET team_id = NULL, contract_until = NULL WHERE id = ?').run(r.id); freed.push(r.full_name); continue; }
    if (r.cls === 'LOC' || r.cls === 'CLUB') { db.prepare('UPDATE riders SET contract_until = ? WHERE id = ?').run(ny + R.int(0, 1), r.id); continue; }
    const age = ageAt(r.birthdate, ny);
    const mates = db.prepare('SELECT average FROM riders WHERE team_id = ? ORDER BY average DESC').all(r.team_id) as any[];
    const median = mates[Math.floor(mates.length / 2)]?.average ?? r.average;
    const p = age >= 34 ? 0.3 : r.average >= median - 4 ? 0.72 : 0.42;
    if (R.next() < p) setRider.run(r.team_id, Math.max(r.salary ?? 0, salaryFor(r.average, r.cls, R, age)), ny + R.int(0, 2), r.id);
    else db.prepare('UPDATE riders SET team_id = NULL, contract_until = NULL WHERE id = ?').run(r.id);
  }

  // beloften die te oud worden voor hun club
  for (const r of db.prepare("SELECT r.id, r.birthdate FROM riders r JOIN teams t ON t.id = r.team_id WHERE t.class = 'CLUB'").all() as any[])
    if (ageAt(r.birthdate, ny) > 22) db.prepare('UPDATE riders SET team_id = NULL, contract_until = NULL WHERE id = ?').run(r.id);

  // 5. stoppers
  db.prepare("INSERT OR IGNORE INTO teams (id, name, class, country) VALUES (?, 'Gestopt', 'RET', NULL)").run(RETIRED);
  const retiredOwn: string[] = []; let retired = 0;
  const retire = db.prepare(`UPDATE riders SET team_id = '${RETIRED}', contract_until = NULL WHERE id = ?`);
  for (const r of db.prepare(`SELECT r.*, COALESCE(t.class, 'FA') cls FROM riders r LEFT JOIN teams t ON t.id = r.team_id WHERE r.team_id IS NULL OR r.team_id != '${RETIRED}'`).all() as any[]) {
    const age = ageAt(r.birthdate, ny);
    const free = !r.team_id;
    let p = age >= 39 ? 0.9 : age >= 37 ? 0.5 : age >= 35 ? 0.25 : age >= 33 ? 0.1 : 0;
    if (free) p = Math.max(p * 2.2, age >= 30 ? 0.35 : r.average < 34 && age >= 23 ? 0.3 : 0);
    else if ((r.contract_until ?? 0) > ny) p *= 0.3;   // met een lopend contract stop je zelden
    if (r.team_id === own) p *= 0.6;
    if (R.next() < p) { retire.run(r.id); retired++; if (r.team_id === own) retiredOwn.push(`${r.full_name} (${age})`); }
  }

  // 6. nieuwe lichting
  const nations = db.prepare(`SELECT nation, count(*) n FROM riders WHERE nation IS NOT NULL AND team_id != '${RETIRED}' GROUP BY nation`).all() as any[];
  const totalN = nations.reduce((a, x) => a + x.n, 0);
  const pickNation = () => { let v = R.next() * totalN; for (const x of nations) { v -= x.n; if (v <= 0) return x.nation as string; } return 'it'; };
  const fresh = Math.round(retired * 1.05) + 20;
  for (let i = 0; i < fresh; i++) {
    const nat = R.next() < 0.22 ? 'it' : pickNation();
    const age = R.int(18, 20);
    const level = clamp(R.normal(37, 6), 24, 56);
    // potentie: de meesten worden Continental-renner, een deel prof, een enkeling een kopman
    const x = R.next();
    const pot = x < 0.03 ? R.int(80, 90) : x < 0.15 ? R.int(68, 80) : x < 0.4 ? R.int(58, 68) : R.int(42, 58);
    genRider(db, R, { nation: nat, age, level, potential: Math.max(level + 3, pot), teamId: null, until: null, cls: 'CLUB', year: ny }, used);
  }

  // 7. winter-transfermarkt van de AI-ploegen
  const teams = db.prepare(`SELECT t.id, t.class, t.country, count(r.id) n, COALESCE(avg(r.average), 40) avg FROM teams t LEFT JOIN riders r ON r.team_id = t.id GROUP BY t.id`).all() as any[];
  const freeRiders = () => db.prepare(`SELECT id, nation, average, potential, birthdate FROM riders WHERE team_id IS NULL ORDER BY average DESC`).all() as any[];
  let pool = freeRiders();
  const takeFrom = (t: any, filter: (r: any) => boolean, score: (r: any) => number) => {
    const c = pool.filter(filter).map(r => ({ r, v: score(r) + R.normal(0, 2) })).sort((a, b) => b.v - a.v)[0]?.r;
    if (!c) return false;
    const age = ageAt(c.birthdate, ny);
    setRider.run(t.id, t.class === 'LOC' || t.class === 'CLUB' ? 0 : salaryFor(c.average, t.class, R, age), t.class === 'LOC' || t.class === 'CLUB' ? ny : ny + R.int(t.class === 'WT' ? 1 : 0, 2), c.id);
    pool = pool.filter(x => x.id !== c.id); t.n++;
    return true;
  };
  for (const cls of ['WT', 'PRT', 'CT', 'CLUB', 'LOC']) {
    const list = teams.filter(t => t.class === cls && t.id !== own && t.id !== RETIRED).sort((a, b) => b.avg - a.avg);
    const [min, max] = ROSTER[cls];
    // te veel: de zwakste gaan eruit
    for (const t of list) if (t.n > max) {
      for (const r of db.prepare('SELECT id FROM riders WHERE team_id = ? ORDER BY average LIMIT ?').all(t.id, t.n - max) as any[]) db.prepare('UPDATE riders SET team_id = NULL, contract_until = NULL WHERE id = ?').run(r.id);
      t.n = max; pool = freeRiders();
    }
    // te weinig: om beurten de beste beschikbare (met wat toeval), per klasse een eigen voorkeur
    let more = true;
    while (more) {
      more = false;
      for (const t of list) {
        if (t.n >= min + (cls === 'CT' ? 1 : 0)) continue;
        const lvl = t.avg;
        const young = (r: any, a: number, p: number, lv: number) => ageAt(r.birthdate, ny) <= a && r.potential >= p && r.average >= lv;
        const ok = cls === 'WT' ? (r: any) => r.average >= 58 || young(r, 22, 72, 44) : cls === 'PRT' ? (r: any) => r.average >= 50 || young(r, 23, 64, 40) : cls === 'CT' ? (r: any) => r.average >= 32
          : cls === 'CLUB' ? (r: any) => r.nation === 'it' && ageAt(r.birthdate, ny) <= 22 : (r: any) => r.nation === t.country;
        const sc = cls === 'CT' ? (r: any) => -Math.abs(r.average - lvl) * 0.5 + (r.nation === t.country ? 6 : 0) + (r.potential - r.average) * 0.3
          : cls === 'CLUB' || cls === 'LOC' ? (r: any) => r.potential : (r: any) => r.average + (r.potential - r.average) * (ageAt(r.birthdate, ny) <= 23 ? 0.45 : 0.15);
        if (takeFrom(t, ok, sc) || ((cls === 'WT' || cls === 'PRT') && takeFrom(t, () => true, (r: any) => r.average))) more = true;
      }
    }
  }

  // 7b. eigen ploeg: te weinig renners → de ploegleider (gedelegeerd) of het bestuur (minimum 8) vult aan met vrije renners
  if (own) {
    const n = (db.prepare('SELECT count(*) n FROM riders WHERE team_id = ?').get(own) as any).n as number;
    const deleg = (db.prepare("SELECT mode FROM delegation WHERE task = 'contracten'").get() as any)?.mode === 'automatisch';
    const want = deleg ? 12 : 8;
    if (n < want) {
      const lvl = (db.prepare('SELECT COALESCE(avg(average), 42) a FROM riders WHERE team_id = ?').get(own) as any).a as number;
      const cand = db.prepare('SELECT id, full_name, average, potential, birthdate FROM riders WHERE team_id IS NULL AND average BETWEEN ? AND ? ORDER BY average + (potential - average) * 0.3 DESC LIMIT ?').all(lvl - 12, lvl + 6, want - n) as any[];
      for (const c of cand) setRider.run(own, salaryFor(c.average, 'CT', R, ageAt(c.birthdate, ny)), ny, c.id);
      if (cand.length) news.push(`${deleg ? 'De ploegleider' : 'Het bestuur'} tekende ${cand.length} vrije renner${cand.length > 1 ? 's' : ''} (contract t/m ${ny}) om de selectie aan te vullen: ${cand.map(c => c.full_name).join(', ')}.`);
      if (!deleg && cand.length) setTrust(s, trust(s) - 4, 'selectie niet op orde bij de jaarwissel');
    }
  }

  // 8. staf
  const staffMsgs: string[] = [];
  for (const x of db.prepare('SELECT * FROM staff_next').all() as any[]) db.prepare('UPDATE staff SET until = ?, salary = ? WHERE id = ?').run(x.until, x.salary, x.staff_id);
  for (const x of db.prepare('SELECT * FROM staff_leaving').all() as any[]) db.prepare('UPDATE staff SET team_id = NULL, until = NULL WHERE id = ?').run(x.staff_id);
  if (own) for (const x of db.prepare('SELECT * FROM staff WHERE team_id = ? AND until IS NOT NULL AND until <= ?').all(own, y) as any[]) {
    db.prepare('UPDATE staff SET team_id = NULL, until = NULL WHERE id = ?').run(x.id); staffMsgs.push(`${x.name} (${x.role}) vertrekt: zijn contract liep af`);
  }
  db.prepare('UPDATE staff SET age = age + 1').run();
  db.prepare('DELETE FROM staff WHERE team_id IS NULL AND age >= 67').run();
  if (own) for (const role of ['ploegleider', 'trainer', 'soigneur', 'mecanicien'] as Role[]) {   // het bestuur zorgt voor het minimum
    if (db.prepare('SELECT 1 FROM staff WHERE team_id = ? AND role = ?').get(own, role)) continue;
    const c = db.prepare('SELECT * FROM staff WHERE team_id IS NULL AND role = ? ORDER BY salary LIMIT 1').get(role) as any;
    if (c) { db.prepare('UPDATE staff SET team_id = ?, until = ? WHERE id = ?').run(own, ny, c.id); staffMsgs.push(`Het bestuur nam ${c.name} aan als ${role}, want je had er geen`); }
  }
  for (let i = 0; i < 12; i++) {   // nieuwe mensen op de stafmarkt
    const roles: Role[] = ['ploegleider', 'trainer', 'soigneur', 'dokter', 'mecanicien', 'scout', 'commercieel'];
    const st = makeStaff(R, roles[i % roles.length], clamp(R.normal(50, 16), 12, 95), R.next() < 0.6 ? 'it' : R.pick(['fr', 'es', 'be', 'nl', 'de', 'gb']));
    db.prepare('INSERT INTO staff (name, nation, age, role, quality, spec, salary, team_id, until, min_level) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)').run(st.name, st.nation, st.age, st.role, st.quality, st.spec, st.salary, st.min_level);
  }

  // 9. sponsors
  const sponsorMsgs: string[] = [];
  if (own) {
    for (const sp of db.prepare("SELECT * FROM sponsors WHERE status = 'actief' AND until <= ?").all(y) as any[]) {
      const p = clamp(0.3 + rep / 160 + goalsDone * 0.07 + (sp.slot === 'hoofd' ? 0.15 : 0), 0.1, 0.95);
      if (R.next() < p) {
        const f = clamp(0.92 + rep / 400 + goalsDone * 0.02 + R.range(-0.05, 0.05), 0.8, 1.25);
        db.prepare('UPDATE sponsors SET until = ?, cash = ? WHERE id = ?').run(ny + R.int(0, 1), Math.round(sp.cash * f / 1000) * 1000, sp.id);
        sponsorMsgs.push(`${sp.brand} verlengt${sp.cash ? ` (${f >= 1 ? '+' : ''}${Math.round((f - 1) * 100)}%)` : ''}`);
      } else {
        db.prepare("UPDATE sponsors SET status = 'beeindigd' WHERE id = ?").run(sp.id);
        sponsorMsgs.push(`${sp.brand} stopt`);
        if (sp.slot === 'hoofd') {   // meteen twee kandidaat-hoofdsponsors
          for (let k = 0; k < 2; k++) db.prepare(`INSERT INTO sponsors (slot, brand, quality, cash, material, bonus_win, bonus_pro, until, status, offered, expires, advice)
            VALUES ('hoofd', ?, 3, ?, 0, 2000, 0, ?, 'aanbod', ?, ?, 'Zonder hoofdsponsor mis je het grootste deel van je inkomsten: teken er één.')`)
            .run(`${R.pick(['Costruzioni', 'Trasporti', 'Ceramiche', 'Meccanica', 'Assicurazioni', 'Arredamenti'])} ${R.pick(NAMES.it.l)}`, Math.round(sp.cash * R.range(0.75, 1.05) / 1000) * 1000, ny + R.int(0, 2), `${ny}-01-01`, `${ny}-01-21`);
        }
      }
    }
  }

  // 10. kalender: zelfde koersen, 52/53 weken later
  for (const r of db.prepare('SELECT id, start_date FROM races').all() as any[]) {
    const off = shiftOffset(r.start_date);
    db.prepare(`UPDATE races SET start_date = date(start_date, '+${off} days'), end_date = date(end_date, '+${off} days') WHERE id = ?`).run(r.id);
    db.prepare(`UPDATE stages SET date = date(date, '+${off} days') WHERE race_id = ? AND date IS NOT NULL`).run(r.id);
  }
  db.exec('INSERT INTO race_state (race_id) SELECT id FROM races');

  // 11. opruimen
  for (const t of CLEAR) try { db.exec(`DELETE FROM ${t}`); } catch { /* */ }
  db.exec(`DELETE FROM training_blocks WHERE end < '${ny}-01-01'`);
  db.exec(`DELETE FROM buyout_clause WHERE rider_id NOT IN (SELECT id FROM riders WHERE team_id = '${(own ?? '').replace(/'/g, "''")}')`);
  db.exec("DELETE FROM offers WHERE status != 'open'");

  // 12. renners: toestand en programma's voor het nieuwe jaar (blessures lopen door)
  const inj = db.prepare('SELECT rider_id, injury_until, injury FROM rider_state WHERE injury_until IS NOT NULL AND injury_until > ?').all(`${ny}-01-01`) as any[];
  db.exec('DELETE FROM rider_state');
  initRiderState(db, R);
  for (const x of inj) db.prepare('UPDATE rider_state SET injury_until = ?, injury = ? WHERE rider_id = ?').run(x.injury_until, x.injury, x.rider_id);

  // 13. bestuur, begroting en doelen
  const set = db.prepare('INSERT OR REPLACE INTO game (key, value) VALUES (?, ?)');
  set.run('season', String(ny)); set.run('rep_prev', String(rep));
  setYear(ny); s.year = ny;
  if (own) {
    const k = contractOf(s);
    const pay = (db.prepare('SELECT COALESCE(sum(salary), 0) p, count(*) n FROM riders WHERE team_id = ?').get(own) as any);
    const g = goalsFor(db, own, R, goalsDone >= 3 ? 1 : 0);
    const b: any = budgetBreakdown(Math.max(pay.p, g.budget.riders), Math.max(pay.n, 10), g.strong, R);
    // de begroting volgt de inkomsten: sponsorgeld voor het nieuwe jaar + verwacht startgeld en prijzen
    const income = (db.prepare("SELECT COALESCE(sum(cash), 0) c FROM sponsors WHERE status = 'actief' AND until >= ?").get(ny) as any).c + 50000;
    const f = clamp(income / b.total, 0.6, 1.2);
    for (const kk of ['staff', 'travel', 'material', 'vehicles', 'insurance']) b[kk] = Math.round(b[kk] * f / 1000) * 1000;
    b.riders = Math.max(pay.p, Math.round(b.riders * f / 1000) * 1000);
    b.total = b.riders + b.staff + b.travel + b.material + b.vehicles + b.licence + b.insurance;
    Object.assign(k, { goals: g.goals, breakdown: b, budget: b.total });
    // tekort: het bestuur vult (een deel) aan, maar is daar niet blij mee
    const bal = (db.prepare('SELECT COALESCE(sum(amount), 0) b FROM finance').get() as any).b as number;
    if (bal < 0) {
      const cover = Math.round(Math.min(-bal, 150000) * (trust(s) >= 50 ? 1 : 0.6) / 1000) * 1000;
      db.prepare('INSERT INTO finance (date, category, amount, description) VALUES (?, ?, ?, ?)').run(`${ny}-01-01`, 'sponsors', cover, `Bijdrage van het bestuur (tekort ${y})`);
      setTrust(s, trust(s) - (cover >= 50000 ? 8 : 4), `tekort van ${eur(-bal)} aangevuld`);
      news.push(`Het bestuur vulde ${eur(cover)} van het tekort aan. Houd de uitgaven in de gaten.`);
    }
    set.run('contract', JSON.stringify(k));
    set.run('board_trust', String(Math.round(55 + (trust(s) - 55) * 0.6)));
    db.prepare('INSERT INTO board_log (date, value, why) VALUES (?, ?, ?)').run(`${ny}-01-01`, Math.round(55 + (trust(s) - 55) * 0.6), 'nieuw seizoen');
  }

  // 14. opnieuw inlezen en het welkomstbericht
  s.load();
  if (own) {
    const k = contractOf(s);
    const lines = [
      `Selectie ${ny}: ${s.teams.get(own)?.riders.length ?? 0} renners.`,
      came.length ? `Nieuw: ${came.join(', ')}.` : '',
      left.length ? `Vertrokken: ${left.join(', ')}.` : '',
      freed.length ? `Contract afgelopen (nu vrije renner): ${freed.join(', ')}.` : '',
      retiredOwn.length ? `Gestopt: ${retiredOwn.join(', ')}.` : '',
      staffMsgs.length ? `Staf: ${staffMsgs.join('; ')}.` : '',
      sponsorMsgs.length ? `Sponsors: ${sponsorMsgs.join(', ')}.` : '',
      `Begroting ${ny}: ${eur(k.budget)}. Doelen: ${(k.goals as Goal[]).map(g => g.label.toLowerCase()).join('; ')}.`,
      ...news,
    ].filter(Boolean);
    s.message('info', `Gelukkig nieuwjaar: seizoen ${ny} begint`, lines.join(' '), `rapport-jaar:${y}`);
    if ((s.teams.get(own)?.riders.length ?? 0) < 8) s.message('bestuur', 'Te weinig renners', `Je hebt minder dan 8 renners. Teken snel vrije renners op de transfermarkt.`, 'transfermarkt');
  }
  return { retired, fresh, year: ny };
}
