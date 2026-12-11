/**
 * v0.12 – Eigen ploeg oprichten.
 * Je begint op 1 januari 2027 met een nieuwe Italiaanse Continental-ploeg: een paar oprichtingsrenners uit je regio,
 * een keuze uit drie startpakketten (hoofdsponsor + doelen) en tot 31 januari om de selectie aan te vullen tot
 * minimaal 8 renners (UCI-minimum voor een Continental-ploeg). Lukt dat niet, dan vult het bestuur zelf aan.
 */
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, clamp, type Rng } from '../import/util.ts';
import { salaryFor } from '../import/derive.ts';
import { NAMES } from './world.ts';
import { budgetBreakdown, goalLabel, type Goal } from './manager.ts';
import { setupEconomy } from './economy.ts';
import type { Season } from './season.ts';
import { trust, setTrust } from './board.ts';

export const FOUND_DEADLINE = '2027-01-31';
export const FOUND_MIN = 8;

export const IT_REGIONS: Record<string, { name: string; towns: string[] }> = {
  lombardia: { name: 'Lombardije', towns: ['Bergamo', 'Brescia', 'Varese', 'Como', 'Lecco'] },
  veneto: { name: 'Veneto', towns: ['Treviso', 'Vicenza', 'Padova', 'Verona', 'Bassano'] },
  piemonte: { name: 'Piëmont', towns: ['Cuneo', 'Biella', 'Novara', 'Asti', 'Alba'] },
  emilia: { name: 'Emilia-Romagna', towns: ['Forlì', 'Cesena', 'Reggio Emilia', 'Faenza', 'Imola'] },
  toscana: { name: 'Toscane', towns: ['Lucca', 'Pistoia', 'Arezzo', 'Prato', 'Siena'] },
  friuli: { name: 'Friuli-Venezia Giulia', towns: ['Udine', 'Pordenone', 'Gorizia', 'Sacile', 'Codroipo'] },
  trentino: { name: 'Trentino-Zuid-Tirol', towns: ['Trento', 'Rovereto', 'Bolzano', 'Merano', 'Arco'] },
  marche: { name: 'Marche', towns: ['Pesaro', 'Fano', 'Macerata', 'Ascoli', 'Fermo'] },
  lazio: { name: 'Lazio', towns: ['Latina', 'Viterbo', 'Frosinone', 'Rieti', 'Tivoli'] },
  campania: { name: 'Campanië', towns: ['Salerno', 'Avellino', 'Caserta', 'Benevento', 'Sorrento'] },
  puglia: { name: 'Apulië', towns: ['Bari', 'Lecce', 'Taranto', 'Foggia', 'Brindisi'] },
  sicilia: { name: 'Sicilië', towns: ['Catania', 'Palermo', 'Ragusa', 'Siracusa', 'Trapani'] },
};

export interface Package { key: string; brand: string; title: string; cash: number; total: number; goals: Goal[]; note: string }

const slug = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'eigen-ploeg';

const COMPANY = ['Costruzioni', 'Serramenti', 'Arredamenti', 'Trasporti', 'Caseificio', 'Cantina', 'Elettroimpianti', 'Ceramiche', 'Meccanica', 'Assicurazioni'];
const SURN = ['Bonetti', 'Ferraro', 'Galli', 'Marchetti', 'Rinaldi', 'Sala', 'Testa', 'Valli', 'Zanetti', 'Pozzi', 'Colombo', 'Moretti'];

/** Maakt de ploeg, de oprichtingsrenners en een groepje regionale vrije renners aan. Roept geen setupEconomy aan. */
export function createOwnTeam(db: DatabaseSync, seed: number, o: { name: string; region: string; color: string }) {
  const R = rng(hashSeed(`own-${seed}`));
  let id = `eigen-${slug(o.name)}`;
  while (db.prepare('SELECT 1 FROM teams WHERE id = ?').get(id)) id += '-x';
  db.prepare("INSERT INTO teams (id, name, class, country, src_slug) VALUES (?, ?, 'CT', 'it', NULL)").run(id, o.name.trim().slice(0, 60));
  const region = IT_REGIONS[o.region] ? o.region : 'lombardia';
  const set = db.prepare('INSERT OR REPLACE INTO game (key, value) VALUES (?, ?)');
  set.run('own_team', JSON.stringify({ id, region, color: /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : '#2a7de1', founded: '2027-01-01' }));
  // 4 oprichtingsrenners (jong, uit de regio, al onder contract) + 14 vrije renners uit de regio
  const made = { founders: 0, free: 0 };
  for (let i = 0; i < 18; i++) {
    const founder = i < 4;
    insertRider(db, R, founder ? id : null, founder ? clamp(R.normal(41, 4), 32, 50) : clamp(R.normal(i < 9 ? 44 : 38, 5), 28, 56), founder ? R.int(19, 22) : R.int(19, 27));
    founder ? made.founders++ : made.free++;
  }
  return { id, ...made };
}

function insertRider(db: DatabaseSync, R: Rng, teamId: string | null, level: number, age: number) {
  const keys = ['flat', 'cobble', 'hill', 'mountain', 'sprint', 'tt_long', 'tt_short', 'prologue', 'gc', 'oneday', 'leadout'];
  const donors = db.prepare(`SELECT r.* FROM riders r JOIN teams t ON t.id = r.team_id WHERE t.class = 'CT' AND t.country = 'it' LIMIT 300`).all() as any[];
  const pool = NAMES.it ?? NAMES._;
  const used = new Set((db.prepare('SELECT full_name FROM riders').all() as any[]).map(r => r.full_name));
  let first = '', last = '', full = '';
  for (let k = 0; k < 30; k++) { first = R.pick(pool.f); last = R.pick(pool.l); full = `${first} ${last}`; if (!used.has(full)) break; }
  const d = R.pick(donors);
  const rt: any = {};
  for (const k of keys) rt[k] = clamp(level + (d[k] - d.average) + R.normal(0, 3), 15, 90);
  const growth = age <= 20 ? R.range(6, 18) : age <= 23 ? R.range(3, 11) : age <= 26 ? R.range(0, 4) : 0;
  const by = 2027 - age - 1;
  db.prepare(`INSERT INTO riders (first_name, last_name, full_name, nation, birthdate, height, weight, team_id, contract_until, contract_known, src_points,
    flat, cobble, hill, mountain, sprint, tt_long, tt_short, prologue, gc, oneday, leadout, average, rating_source, aggression, positioning, recovery, crash_risk, potential, salary)
    VALUES (?, ?, ?, 'it', ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'generated', ?, ?, ?, ?, ?, ?)`).run(
    first, last, full, `${by}-${String(R.int(1, 12)).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`, R.int(168, 192), R.int(58, 79),
    teamId, teamId ? 2028 : null, ...keys.map(k => rt[k]), Math.round(level),
    clamp(R.normal(55, 14)), clamp(R.normal(42, 10)), clamp(R.normal(50, 10)), clamp(R.normal(32, 10), 5, 80), clamp(level + growth), salaryFor(level, 'CT', R, age));
}

/** Drie startpakketten: veilig (weinig geld, makkelijke doelen), midden, ambitieus. */
export function foundingPackages(db: DatabaseSync, seed: number): Package[] {
  const own = JSON.parse((db.prepare("SELECT value FROM game WHERE key = 'own_team'").get() as any).value);
  const R = rng(hashSeed(`pkg-${seed}`));
  const town = () => R.pick(IT_REGIONS[own.region].towns);
  const brand = () => `${R.pick(COMPANY)} ${R.pick(SURN)}`;
  const base = (strong: number) => budgetBreakdown(Math.round((8 + strong * 4) * 16000), 10 + Math.round(strong * 4), strong, R);
  const mk = (key: string, title: string, strong: number, goals: [number, number, number, number], note: string): Package => {
    const b = base(strong);
    const g: Goal[] = [{ type: 'wins', target: goals[0], label: '' }, { type: 'ita_rank', target: goals[1], label: '' }, { type: 'pro_races', target: goals[2], label: '' }, { type: 'breaks', target: goals[3], label: '' }];
    g.forEach(x => x.label = goalLabel(x));
    return { key, brand: `${brand()} ${town()}`, title, cash: b.total, total: b.total, goals: g, note };
  };
  const n = (db.prepare("SELECT count(*) n FROM teams WHERE class = 'CT' AND country = 'it'").get() as any).n as number;   // inclusief de eigen ploeg
  return [
    mk('veilig', 'Regionaal familiebedrijf', 0.05, [1, Math.max(2, n - 1), 0, 6], 'Kleine begroting, maar het bestuur is geduldig: het eerste jaar draait om bestaan en de vlucht.'),
    mk('midden', 'Ambitieuze regionale ondernemer', 0.3, [2, Math.max(2, Math.ceil(n * 0.6)), 1, 9], 'Een gezonde begroting voor een nieuwe ploeg. Er wordt wel iets verwacht.'),
    mk('ambitieus', 'Grote sponsor met haast', 0.6, [3, Math.max(2, Math.ceil(n * 0.35)), 3, 12], 'Veel geld en een hoofdsponsor die snel resultaat wil. Haal je de doelen niet, dan zakt de tevredenheid snel.'),
  ];
}

/** Kies een startpakket: contract, economie, sponsors, bestuur. */
export function acceptFounding(db: DatabaseSync, seed: number, key: string) {
  const pkg = foundingPackages(db, seed).find(p => p.key === key); if (!pkg) return null;
  const own = JSON.parse((db.prepare("SELECT value FROM game WHERE key = 'own_team'").get() as any).value);
  const set = db.prepare('INSERT OR REPLACE INTO game (key, value) VALUES (?, ?)');
  const R = rng(hashSeed(`pkg-${seed}`));
  const strong = key === 'veilig' ? 0.05 : key === 'midden' ? 0.3 : 0.6;
  const b = budgetBreakdown(Math.round((8 + strong * 4) * 16000), 10 + Math.round(strong * 4), strong, R);
  const contract = { team: own.id, until: 2027, salary: 30000, budget: pkg.total, goals: pkg.goals, breakdown: b, founded: true, package: key };
  set.run('focus_team', own.id); set.run('control', 'speler'); set.run('phase', 'spel'); set.run('contract', JSON.stringify(contract));
  setupEconomy(db, seed, own.id, contract);
  db.prepare("UPDATE sponsors SET brand = ? WHERE slot = 'hoofd'").run(pkg.brand);
  set.run('board_trust', String(key === 'ambitieus' ? 50 : 60));
  const date = (db.prepare("SELECT value FROM game WHERE key = 'date'").get() as any).value;
  const t = db.prepare('SELECT name FROM teams WHERE id = ?').get(own.id) as any;
  db.prepare('INSERT INTO messages (date, kind, title, body, ref) VALUES (?, ?, ?, ?, ?)').run(date, 'info', `${t.name} is opgericht!`,
    `Hoofdsponsor: ${pkg.brand}. Je hebt 4 renners onder contract. Een Continental-ploeg heeft minimaal ${FOUND_MIN} renners nodig: teken vóór 31 januari renners op de transfermarkt (er zijn vrije renners uit ${IT_REGIONS[own.region].name}). Zolang je er minder dan ${FOUND_MIN} hebt, kun je je nergens aanmelden. Je ploeg is nieuw en heeft weinig aanzien: grote koersen nodigen je niet snel uit.`, 'transfermarkt');
  return own.id as string;
}

export const ownTeam = (s: Season) => { const v = (s.db.prepare("SELECT value FROM game WHERE key = 'own_team'").get() as any)?.value; return v ? JSON.parse(v) as { id: string; region: string; color: string; founded: string } : null; };
export const riderCount = (s: Season) => (s.db.prepare('SELECT count(*) n FROM riders WHERE team_id = ?').get(s.focus) as any).n as number;
export function registrationBlock(s: Season): string | null {
  const o = ownTeam(s); if (!o || o.id !== s.focus) return null;
  const n = riderCount(s);
  return n < FOUND_MIN ? `je ploeg is nog niet geregistreerd: je hebt ${n} van de minimaal ${FOUND_MIN} renners` : null;
}

/** Dagelijks: herinnering en op de deadline aanvullen door het bestuur. */
export function foundingDaily(s: Season, d: string) {
  const o = ownTeam(s); if (!o || o.id !== s.focus || d > FOUND_DEADLINE) return;
  const n = riderCount(s);
  if (n >= FOUND_MIN) { if (!s.db.prepare("SELECT 1 FROM game WHERE key = 'registered'").get()) { s.db.prepare("INSERT INTO game (key, value) VALUES ('registered', ?)").run(d); s.message('info', 'Ploeg geregistreerd bij de UCI', `Met ${n} renners voldoet je ploeg aan het minimum. Je kunt je nu aanmelden voor koersen.`, 'kalender'); } return; }
  if (d === '2027-01-20') s.message('info', `Nog ${n} renners – deadline 31 januari`, `Je hebt minimaal ${FOUND_MIN} renners nodig. Lukt het niet, dan tekent het bestuur zelf goedkope renners uit de regio.`, 'transfermarkt');
  if (d === FOUND_DEADLINE) {
    const free = s.db.prepare("SELECT id, salary FROM riders WHERE team_id IS NULL AND nation = 'it' AND rating_source = 'generated' ORDER BY salary LIMIT ?").all(FOUND_MIN - n) as any[];
    const t = s.teams.get(s.focus!)!;
    for (const r of free) {
      s.db.prepare('UPDATE riders SET team_id = ?, contract_until = 2027, contract_known = 1 WHERE id = ?').run(s.focus, r.id);
      const sr = s.riders.get(r.id); if (sr) Object.assign(sr, { teamId: s.focus!, teamName: t.name, teamClass: t.class });
      t.riders.push(r.id);
    }
    s.message('info', 'Het bestuur heeft de selectie aangevuld', `${free.length} goedkope renners uit de regio tekenden een contract t/m 2027, zodat de ploeg geregistreerd kon worden. Dat kost tevredenheid.`, 'ploeg');
    setTrust(s, trust(s) - 8, 'selectie niet op tijd rond');
  }
}
