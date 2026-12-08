import { fixOneDayTimeTrials } from './fixes.ts';
/**
 * Bouwt data/cymanager.db uit de ruwe bestanden in data/raw/:
 *   - cymanager-co-riders.json  (CyclingOracle-ratings)
 *   - bron-ploegen-kalender.json        (ploegen, selecties, kalender, profielen, Italiaanse renners)
 *
 * Gebruik: npx tsx src/import/build.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { NATION_ISO, birthFromAge, norm, tokens, splitSourceName, hashSeed } from './util.ts';
import { deriveRiders, type RiderRow } from './derive.ts';
import { buildCalendar } from './calendar.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DATA = process.env.CYMANAGER_DATA ?? path.join(ROOT, 'data');
const RAW = path.join(DATA, 'raw');
const DB_PATH = path.join(DATA, 'cymanager.db');

const co = JSON.parse(fs.readFileSync(path.join(RAW, 'cymanager-co-riders.json'), 'utf8'));
const src = JSON.parse(fs.readFileSync(path.join(RAW, 'bron-ploegen-kalender.json'), 'utf8'));
const stagesFile = path.join(RAW, 'bron-ritten-2026.json');
src.stageTables = fs.existsSync(stagesFile) ? JSON.parse(fs.readFileSync(stagesFile, 'utf8')) : {};
const SCRAPE_DATE = new Date(src.fetched ?? '2026-12-05T12:00:00Z');

// ---------- CyclingOracle ----------
type CoRider = Record<string, any>;
const coRiders: CoRider[] = co.rows.map((r: any[]) => Object.fromEntries(co.cols.map((c: string, i: number) => [c, r[i]])));

// ---------- ploegen uit de bron ----------
const cleanName = (s: string) => s.replace(/\s*\(\d+\)\s*$/, '').trim();
const cleanFlag = (s: string) => (s || '').split(/\s+/).find(x => /^[a-z]{2}$/.test(x)) ?? null;
const COUNTRY_GROUP_ISO: Record<string, string> = { ...NATION_ISO };

interface Team { id: string; name: string; cls: string; country: string | null; src_slug: string; riders: Record<string, any>; }
const teams: Team[] = Object.entries<any>(src.teams).map(([slug, t]) => ({
  id: slug.replace(/^team\//, '').replace(/-2027$/, ''),
  name: cleanName(t.name) || slug.replace(/^team\//, '').replace(/-2027$/, '').split('-').map((w: string) => w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(' '),
  cls: t.cls === 'PT' ? 'PRT' : t.cls,
  country: cleanFlag(t.flag) ?? (t.group ? COUNTRY_GROUP_ISO[t.group] ?? null : null),
  src_slug: slug,
  riders: t.riders,
}));
const teamBySlug = new Map(teams.map(t => [t.src_slug, t]));

// ---------- Renners uit selecties ----------
const riders = new Map<string, RiderRow>();
for (const t of teams) {
  for (const [slug, r] of Object.entries<any>(t.riders)) {
    if (riders.has(slug)) continue; // renner in twee lijsten (zeldzaam): eerste ploeg wint
    const { first, last } = splitSourceName(r.name);
    riders.set(slug, {
      src_slug: slug, co_id: null, first_name: first, last_name: last,
      full_name: `${first} ${last}`.trim(), nation: cleanFlag(r.flag),
      birthdate: birthFromAge(r.age, SCRAPE_DATE), height: null, weight: null,
      team_id: t.id, team_class: t.cls, src_points: r.points ?? 0,
      contract_until: null, contract_known: 0, ratings: null, specialties: null,
    });
  }
}

// Italiaanse Continental-renners: extra info van rennerspagina
for (const [slug, txt] of Object.entries<string>(src.riders ?? {})) {
  const r = riders.get(slug); if (!r) continue;
  const num = (re: RegExp) => { const m = txt.match(re); return m ? +m[1] : null; };
  r.weight ??= num(/Weight:\s*(\d+)/);
  const h = txt.match(/Height:\s*([\d.]+)\s*m/); if (h) r.height = Math.round(+h[1] * 100);
  const sp: Record<string, number> = {};
  for (const k of ['Oneday', 'GC', 'TT', 'Sprint', 'Climber', 'Hills']) {
    const m = txt.match(new RegExp(`(\\d+)\\s*${k}\\b`)); sp[k] = m ? +m[1] : 0;
  }
  r.specialties = sp;
}

// ---------- CO koppelen aan bron ----------
// Sleutels: geboortedatum (±2 dagen) + naamoverlap, of exacte naamtokens.
const byBirth = new Map<string, RiderRow[]>();
for (const r of riders.values()) if (r.birthdate) {
  for (let d = -2; d <= 2; d++) {
    const k = new Date(new Date(r.birthdate).getTime() + d * 86400000).toISOString().slice(0, 10);
    (byBirth.get(k) ?? byBirth.set(k, []).get(k)!).push(r);
  }
}
const byNameKey = new Map<string, RiderRow[]>();
const nameKey = (s: string) => [...tokens(s)].sort().join(' ');
for (const r of riders.values()) (byNameKey.get(nameKey(r.full_name)) ?? byNameKey.set(nameKey(r.full_name), []).get(nameKey(r.full_name))!).push(r);

const overlap = (a: string, b: string) => { const A = tokens(a), B = tokens(b); let n = 0; for (const x of A) if (B.has(x)) n++; return n; };
let matched = 0; const unmatchedCo: CoRider[] = [];
for (const c of coRiders) {
  let hit: RiderRow | undefined;
  const cands: RiderRow[] = (c.dob && byBirth.get(c.dob)) || [];
  hit = cands.filter(r => !r.co_id).sort((a, b) => overlap(b.full_name, c.fullName) - overlap(a.full_name, c.fullName))
    .find(r => overlap(r.full_name, c.fullName) >= 1);
  if (!hit) hit = (byNameKey.get(nameKey(c.fullName)) ?? []).find(r => !r.co_id);
  if (!hit) { unmatchedCo.push(c); continue; }
  matched++;
  hit.co_id = String(c.id);
  if (c.firstName && String(c.fullName).startsWith(c.firstName)) {
    hit.first_name = c.firstName; hit.last_name = String(c.fullName).slice(c.firstName.length).trim(); hit.full_name = c.fullName;
  }
  hit.birthdate = c.dob || hit.birthdate;
  hit.height = c.length || hit.height; hit.weight = c.weight || hit.weight;
  hit.nation = NATION_ISO[c.nation] ?? hit.nation;
  hit.ratings = {
    flat: c.flat, cobble: c.cobble, hill: c.hill, mountain: c.mountain, sprint: c.sprint,
    tt_long: c.ttlong, tt_short: c.ttshort, prologue: c.prologue, gc: c.gc, oneday: c.oneday,
    leadout: c.leadout, average: c.average,
  };
}

// ---------- Vrije renners: CO-renners zonder ploeg in 2027 ----------
for (const c of unmatchedCo) {
  const parts = String(c.fullName).split(' ');
  const firstLen = String(c.firstName || parts[0]).split(' ').length;
  riders.set(`co/${c.id}`, {
    src_slug: null as any, co_id: String(c.id), first_name: parts.slice(0, firstLen).join(' '), last_name: parts.slice(firstLen).join(' '),
    full_name: c.fullName, nation: NATION_ISO[c.nation] ?? null, birthdate: c.dob || null, height: c.length || null, weight: c.weight || null,
    team_id: null, team_class: 'FA', src_points: 0, contract_until: 2026, contract_known: 1, specialties: null,
    ratings: { flat: c.flat, cobble: c.cobble, hill: c.hill, mountain: c.mountain, sprint: c.sprint, tt_long: c.ttlong, tt_short: c.ttshort,
      prologue: c.prologue, gc: c.gc, oneday: c.oneday, leadout: c.leadout, average: c.average },
  });
}

// ---------- Contracten ----------
for (const t of teams) {
  const fut: string[] | null | undefined = src.future?.[t.src_slug];
  const futSet = new Set(fut ?? []);
  const futureKnown = Array.isArray(fut) && fut.length >= 8; // lijst 2028 bruikbaar
  for (const slug of Object.keys(t.riders)) {
    const r = riders.get(slug); if (!r || r.team_id !== t.id) continue;
    if (futureKnown) { r.contract_until = futSet.has(slug) ? 2028 : 2027; r.contract_known = 1; }
  }
}

// ---------- Afleiden (ratings, verborgen eigenschappen, potentieel, salaris, contract) ----------
const all = [...riders.values()];
const stats = deriveRiders(all, hashSeed('cymanager-2027'));

// ---------- Kalender ----------
const cal = buildCalendar(src);

// ---------- Database schrijven ----------
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
if (fs.existsSync(DB_PATH)) fs.rmSync(DB_PATH);
const db = new DatabaseSync(DB_PATH);
// node:sqlite accepteert geen undefined: alles naar null
const nn = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === undefined ? null : v]));
db.exec(fs.readFileSync(path.join(ROOT, 'src/db/schema.sql'), 'utf8'));

const tx = () => {
  const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  meta.run('season', '2027');
  meta.run('built_at', new Date().toISOString());
  meta.run('co_fetched', co.fetched);
  meta.run('src_fetched', src.fetched ?? '');

  const it = db.prepare('INSERT INTO teams (id, name, class, country, src_slug) VALUES (?, ?, ?, ?, ?)');
  for (const t of teams) it.run(t.id, t.name, t.cls, t.country, t.src_slug);

  const ir = db.prepare(`INSERT INTO riders (src_slug, co_id, first_name, last_name, full_name, nation, birthdate, height, weight,
    team_id, contract_until, contract_known, src_points, flat, cobble, hill, mountain, sprint, tt_long, tt_short, prologue, gc, oneday,
    leadout, average, rating_source, aggression, positioning, recovery, crash_risk, potential, salary)
    VALUES (@src_slug, @co_id, @first_name, @last_name, @full_name, @nation, @birthdate, @height, @weight, @team_id, @contract_until,
    @contract_known, @src_points, @flat, @cobble, @hill, @mountain, @sprint, @tt_long, @tt_short, @prologue, @gc, @oneday, @leadout,
    @average, @rating_source, @aggression, @positioning, @recovery, @crash_risk, @potential, @salary)`);
  for (const r of all) {
    const { ratings, hidden, specialties, team_class, ...base } = r;
    ir.run(nn({ ...base, ...ratings!, ...hidden! }));
  }

  const ira = db.prepare(`INSERT INTO races (id, name, class, circuit, country, start_date, end_date, date_source, is_stage_race, stage_count, profile_source)
    VALUES (@id, @name, @class, @circuit, @country, @start_date, @end_date, @date_source, @is_stage_race, @stage_count, @profile_source)`);
  const ist = db.prepare(`INSERT INTO stages (race_id, stage_no, label, date, kind, distance_km, profile, parcours_type, profile_score, vertical_m,
    final_gradient, gravel_km, cobbles_km, departure, arrival) VALUES (@race_id, @stage_no, @label, @date, @kind, @distance_km, @profile, @parcours_type,
    @profile_score, @vertical_m, @final_gradient, @gravel_km, @cobbles_km, @departure, @arrival)`);
  for (const race of cal.races) {
    const { stages: _s, ...raceBase } = race;
    ira.run(nn({ ...raceBase, stage_count: race.stages.length }));
    for (const s of race.stages) ist.run(nn({ race_id: race.id, ...s }));
  }
};
db.exec('BEGIN');
tx();
console.log(`Tijdritten gecorrigeerd: ${fixOneDayTimeTrials(db)}`);
db.exec('COMMIT');
db.close();

console.log(`Ploegen: ${teams.length} (WT ${teams.filter(t => t.cls === 'WT').length}, PRT ${teams.filter(t => t.cls === 'PRT').length}, CT ${teams.filter(t => t.cls === 'CT').length})`);
console.log(`Renners: ${all.length} — gekoppeld aan CyclingOracle: ${matched}/${coRiders.length}, afgeleid: ${all.length - matched}`);
console.log(`Vrije renners (CO-renners zonder ploeg 2027): ${unmatchedCo.length}`);
console.log(`Afleiding:`, stats);
console.log(`Koersen: ${cal.races.length} (${cal.stats})`);
fs.writeFileSync(path.join(DATA, 'import-report.json'), JSON.stringify({
  unmatchedCo: unmatchedCo.map(c => `${c.fullName} (${c.team}, ${c.dob})`), derive: stats, calendar: cal.stats,
}, null, 2));
console.log(`Klaar: ${DB_PATH}`);
