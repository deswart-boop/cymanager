/**
 * v0.11.2: lokale en nationale ploegen.
 * In het echt bestaat het veld van veel .1- en .2-koersen voor een deel uit nationale selecties, regionale ploegen
 * en clubploegen. De spelwereld kende alleen UCI-ploegen, waardoor koersen (vooral buiten Europa) geen deelnemers hadden.
 * Per land met .1/.2-koersen komt er een nationale selectie en een paar regionale ploegen (gegenereerde renners).
 * Ze rijden alleen koersen in hun eigen land of vlakbij, en alleen om een te klein veld aan te vullen.
 */
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, clamp } from '../import/util.ts';
import { NAMES, countryName, countryDistance } from './world.ts';
import { Y } from './year.ts';

const STRONG = new Set(['be', 'nl', 'fr', 'es', 'it', 'de', 'dk', 'no', 'gb', 'ch', 'at', 'si', 'pl', 'pt', 'co', 'au', 'us', 'cz', 'sk', 'ec']);
const KEYS = ['flat', 'cobble', 'hill', 'mountain', 'sprint', 'leadout', 'tt_long', 'tt_short', 'prologue', 'gc', 'oneday'];
const PROFILES: Partial<Record<string, number>>[] = [
  { mountain: 8, gc: 5, hill: 4, sprint: -7, cobble: -5 }, { sprint: 9, leadout: 6, flat: 4, mountain: -9, gc: -7 },
  { tt_long: 8, tt_short: 7, prologue: 5, flat: 3, mountain: -3 }, { cobble: 7, oneday: 6, flat: 4, mountain: -5 },
  { hill: 8, oneday: 5, sprint: 2, gc: -2 }, { gc: 2, hill: 2, mountain: 2 },
];
const REGIONS = ['Noord', 'Zuid', 'Oost', 'West', 'Centrum', 'Kust'];

/** Maakt de lokale ploegen aan als ze nog ontbreken (idempotent) */
export function ensureLocalTeams(db: DatabaseSync, seed: number) {
  if (db.prepare("SELECT 1 FROM teams WHERE class = 'LOC'").get()) return;
  const R = rng(hashSeed(`${seed}-lokaal`));
  const countries = db.prepare(`SELECT country, count(*) n FROM races WHERE country IS NOT NULL AND country != 'it'
    AND (class LIKE '%.1' OR class LIKE '%.2') AND class NOT LIKE '%Pro%' GROUP BY country`).all() as any[];
  let id = (db.prepare('SELECT COALESCE(max(id), 0) m FROM riders').get() as any).m + 1;
  const insT = db.prepare("INSERT OR IGNORE INTO teams (id, name, class, country, src_slug) VALUES (?, ?, 'LOC', ?, NULL)");
  const insR = db.prepare(`INSERT INTO riders (id, src_slug, first_name, last_name, full_name, nation, birthdate, team_id, contract_until, contract_known, src_points,
    ${KEYS.join(', ')}, average, rating_source, aggression, positioning, recovery, crash_risk, potential, salary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${Y()}, 1, 0, ${KEYS.map(() => '?').join(', ')}, ?, 'lokaal', ?, ?, ?, ?, ?, 0)`);
  const insS = db.prepare("INSERT OR IGNORE INTO rider_state (rider_id, form_base, fatigue, race_days, target_days, leader, peaks, program) VALUES (?, 1, 0, 0, 35, 0, '[]', '[]')");
  const used = new Set<string>();
  for (const { country, n } of countries) {
    const name = countryName(country);
    const teams = [`nat-${country}`, ...Array.from({ length: clamp(Math.ceil(n / 3) + 1, 2, 3) }, (_, i) => `reg-${country}-${i}`)];
    for (const [k, tid] of teams.entries()) {
      insT.run(tid, k === 0 ? `Nationale selectie ${name}` : `Regionale ploeg ${name} ${REGIONS[k - 1]}`, country);
      const base = (STRONG.has(country) ? 46 : 40) + (k === 0 ? 3 : 0);
      const pool = NAMES[country] ?? NAMES._;
      for (let i = 0; i < 9; i++) {
        let first = '', last = '', full = '';
        for (let t = 0; t < 20; t++) { first = R.pick(pool.f); last = R.pick(pool.l); full = `${first} ${last}`; if (!used.has(full)) break; }
        used.add(full);
        const age = R.int(19, 31);
        const avg = clamp(Math.round(R.normal(base, 4.5)), 28, 60);
        const prof = R.pick(PROFILES);
        const vals = KEYS.map(key => clamp(Math.round(avg - 3 + (prof[key] ?? 0) + R.normal(0, 2.5)), 15, 75));
        insR.run(id, `lokaal/${tid}-${i}`, first, last, full, country, `${Y() - age - 1}-${String(R.int(1, 12)).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`, tid,
          ...vals, avg, R.int(40, 80), R.int(30, 65), R.int(40, 70), R.int(30, 60), clamp(avg + (age <= 22 ? R.int(2, 10) : R.int(0, 3)), avg, 70));
        insS.run(id); id++;
      }
    }
  }
}

/** Lokale ploegen (en Italiaanse clubs) die een te klein veld in deze koers mogen aanvullen, dichtstbijzijnde eerst */
export function localCandidates(teams: Iterable<{ id: string; class: string; country: string | null }>, raceCountry: string | null) {
  const out: { id: string; d: number }[] = [];
  for (const t of teams) {
    if (t.class !== 'LOC' && t.class !== 'CLUB') continue;
    if (t.class === 'CLUB' && raceCountry !== 'it') continue;
    const d = t.country === raceCountry ? 0 : countryDistance(t.country ?? 'it', raceCountry ?? 'it');
    if (d <= 900) out.push({ id: t.id, d });
  }
  return out.sort((a, b) => a.d - b.d).map(x => x.id);
}
