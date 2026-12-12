/**
 * Fase 5: financiën, sponsors (materiaal met echte merken), staf, delegeren en trainingskampen.
 * Alleen de spelersploeg heeft een eigen boekhouding; AI-ploegen krijgen standaardwaarden.
 */
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, addDays, daysBetween, clamp, type Rng } from '../import/util.ts';
import type { Season } from './season.ts';
import type { RaceSpec } from './fit.ts';
import { NAMES, continentOf, fieldSize, countryDistance } from './world.ts';
import { Y, NY, D } from './year.ts';

// ================================================================ merken
export type Slot = 'hoofd' | 'co' | 'fiets' | 'onderdelen' | 'banden' | 'kleding' | 'helm' | 'voeding' | 'bidon' | 'auto' | 'bus' | 'shirt_borst' | 'shirt_mouw' | 'shirt_rug' | 'shirt_broek';
export const SLOT_NL: Record<Slot, string> = { hoofd: 'Hoofdsponsor', co: 'Co-sponsor', fiets: 'Fiets', onderdelen: 'Groepset & wielen', banden: 'Banden', kleding: 'Kleding', helm: 'Helmen', voeding: 'Voeding',
  bidon: 'Bidons', auto: "Auto's", bus: 'Bus / camper', shirt_borst: 'Shirt – borst/kraag', shirt_mouw: 'Shirt – mouwen', shirt_rug: 'Shirt – rug', shirt_broek: 'Shirt – broek' };
/** v0.12: shirtplekken (alleen geld; de UCI schrijft geen aantal voor, alleen dat de hoofdpartner bovenaan het meest opvalt) */
export const SHIRT_SLOTS: Slot[] = ['shirt_borst', 'shirt_mouw', 'shirt_rug', 'shirt_broek'];
const SHIRT_BASE: Record<string, number> = { shirt_borst: 12000, shirt_mouw: 6000, shirt_rug: 8000, shirt_broek: 5000 };
/** Bus/camper naar kwaliteit: 1–2 camper, 3 kleine teambus, 4–5 echte teambus */
export const BUS_KIND = (q: number) => q >= 4 ? 'teambus' : q >= 3 ? 'kleine teambus' : 'camper';
/** Herstelfactor van de bus (lager = minder vermoeidheid na koersen) */
export const busFactor = (q: number | undefined) => !q ? 1 : q >= 4 ? 0.9 : q >= 3 ? 0.94 : 0.97;
/** Deel van de voertuigkosten dat de autosponsor dekt */
export const autoCover = (q: number | undefined) => !q ? 0 : clamp(0.3 + q * 0.14, 0, 1);
export const MATERIAL_SLOTS: Slot[] = ['fiets', 'onderdelen', 'banden', 'kleding', 'helm', 'voeding'];

/** Echte materiaalmerken met kwaliteit (1..5) */
export const BRANDS: Record<string, [string, number][]> = {
  fiets: [['Pinarello', 5], ['Colnago', 5], ['Bianchi', 4], ['Wilier Triestina', 4], ['De Rosa', 4], ['Basso', 3], ['Cipollini', 3], ['Guerciotti', 3], ['Fantic', 2], ['Olympia', 2], ['Daccordi', 2], ['Kuota', 2]],
  onderdelen: [['Shimano', 5], ['SRAM', 5], ['Campagnolo', 4], ['DT Swiss', 4], ['Vision', 3], ['Fulcrum', 3], ['Miche', 2]],
  banden: [['Continental', 5], ['Vittoria', 4], ['Pirelli', 4], ['Challenge', 3], ['Hutchinson', 3], ['Maxxis', 2]],
  kleding: [['Castelli', 5], ['Q36.5', 4], ['Sportful', 4], ['Santini', 4], ['Bioracer', 4], ['Alé', 3], ['Nalini', 3], ['Kalas', 2]],
  helm: [['Kask', 5], ['MET', 4], ['Giro', 4], ['Abus', 4], ['Lazer', 4], ['Rudy Project', 3], ['Limar', 3], ['Ekoi', 3], ['Briko', 2]],
  voeding: [['Enervit', 4], ['Etixx', 4], ['Named Sport', 3], ['Ethic Sport', 3], ['+Watt', 2], ['Ultimate Italia', 2]],
  bidon: [['Elite', 4], ['Tacx', 4], ['CamelBak', 3], ['Zefal', 3], ['Polisport', 2]],
  auto: [['Škoda', 5], ['Toyota', 4], ['Ford', 4], ['Renault', 3], ['Volkswagen', 4], ['Fiat', 3], ['Kia', 3]],
  bus: [['Mercedes-Benz Tourismo', 5], ['Setra', 5], ['MAN', 4], ['VDL', 4], ['Iveco Daily', 3], ['Mercedes-Benz Sprinter', 3], ['Laika', 2], ['Adria', 2], ['Knaus', 1]],
};
/** Jaarlijkse materiaalbehoefte van een Continental-ploeg per slot (als je het zelf moet kopen) */
export const MATERIAL_NEED: Record<string, number> = { fiets: 70000, onderdelen: 40000, banden: 9000, kleding: 22000, helm: 6000, voeding: 15000, bidon: 3000 };

const COMPANY_A = ['Pastificio', 'Ceramiche', 'Acciaierie', 'Cantine', 'Caseificio', 'Gruppo', 'Officine', 'Logistica', 'Termoidraulica', 'Mobilificio', 'Prosciuttificio', 'Edilizia', 'Assicurazioni', 'Tessitura', 'Oleificio'];
const COMPANY_B = ['Moretti', 'Valdarno', 'Ferretti', 'del Garda', 'Brianza', 'Santoro', 'Bellini', 'Valtellina', 'Romagnoli', 'Marchetti', 'delle Langhe', 'Pellegrini', 'Monferrato', 'Rinaldi', 'Adriatica'];
export const companyName = (R: Rng) => `${R.pick(COMPANY_A)} ${R.pick(COMPANY_B)}`;

// ================================================================ staf
export type Role = 'ploegleider' | 'trainer' | 'soigneur' | 'dokter' | 'mecanicien' | 'scout' | 'commercieel';
export const ROLE_NL: Record<Role, string> = { ploegleider: 'Ploegleider', trainer: 'Trainer', soigneur: 'Soigneur / fysio', dokter: 'Dokter', mecanicien: 'Mecanicien', scout: 'Scout', commercieel: 'Commercieel medewerker' };
export const ROLE_EFFECT: Record<Role, string> = {
  ploegleider: 'tactiek en beslissingen in koers; kiest selectie als je delegeert; één per koers tegelijk nodig',
  trainer: 'vorm van de renners; organiseert trainingskampen', soigneur: 'herstel tussen koersen en ritten', dokter: 'kortere blessures en ziektes',
  mecanicien: 'minder materiaalpech', scout: 'hoe nauwkeurig je ratings van andere renners ziet', commercieel: 'meer en betere sponsoraanbiedingen',
};
const SPECS: Record<Role, string[]> = {
  ploegleider: ['klassiekers', 'rittenkoersen', 'sprints', 'jonge renners'], trainer: ['klimmen', 'tijdrijden', 'uithouding', 'jeugd'], soigneur: ['massage', 'voeding'],
  dokter: ['sportgeneeskunde', 'orthopedie'], mecanicien: ['tijdritmateriaal', 'wegfietsen'], scout: ['Italië', 'Europa', 'beloften'], commercieel: ['Italiaanse markt', 'internationaal'],
};
export function staffSalary(role: Role, q: number) {
  const base = role === 'ploegleider' ? 32000 : role === 'dokter' ? 30000 : role === 'commercieel' ? 30000 : role === 'trainer' ? 28000 : 22000;
  return Math.round(base * Math.exp((q - 50) / 40) / 500) * 500;
}

export function makeStaff(R: Rng, role: Role, q: number, nation = 'it') {
  const pool = NAMES[nation] ?? NAMES._;
  return { name: `${R.pick(pool.f)} ${R.pick(pool.l)}`, nation, age: R.int(29, 64), role, quality: clamp(q, 5, 97), spec: R.pick(SPECS[role]),
    salary: staffSalary(role, q), min_level: q >= 78 ? 2 : q >= 65 ? 1 : 0 };
}

// ================================================================ instellen bij tekenen
export function setupEconomy(db: DatabaseSync, seed: number, teamId: string, contract: any) {
  const R = rng(hashSeed(`eco-${seed}`));
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as any;
  const date = (db.prepare("SELECT value FROM game WHERE key = 'date'").get() as any).value as string;
  // --- staf van de ploeg: 2 ploegleiders, trainer, 2 soigneurs, 2 mecaniciens, dokter (deeltijd)
  const insS = db.prepare('INSERT INTO staff (name, nation, age, role, quality, spec, salary, team_id, until, min_level) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const own: [Role, number][] = [['ploegleider', 52], ['ploegleider', 40], ['trainer', 42], ['soigneur', 45], ['soigneur', 35], ['mecanicien', 48], ['mecanicien', 36], ['dokter', 38]];
  own.forEach(([role, q], k) => { const s = makeStaff(R, role, q + R.int(-8, 8)); const pt = role === 'dokter' || (role === 'soigneur' && k === 4) ? 1 : 0;
    const res = insS.run(s.name, s.nation, s.age, role, s.quality, s.spec, pt ? Math.round(s.salary * PARTTIME / 500) * 500 : s.salary, teamId, Y() + (R.next() < 0.4 ? 1 : 0), 0);
    if (pt) db.prepare('UPDATE staff SET parttime = 1 WHERE id = ?').run(Number(res.lastInsertRowid)); });
  // --- markt: ±70 vrije stafleden
  const roles: Role[] = ['ploegleider', 'trainer', 'soigneur', 'dokter', 'mecanicien', 'scout', 'commercieel'];
  const freeStaff = (db.prepare('SELECT count(*) n FROM staff WHERE team_id IS NULL').get() as any).n as number;
  for (let i = freeStaff; i < 70; i++) {
    const role = roles[i % roles.length];
    const q = clamp(R.normal(52, 17), 12, 96);
    const nat = R.next() < 0.6 ? 'it' : R.pick(['fr', 'es', 'be', 'nl', 'de', 'gb', 'dk', 'pt']);
    const s = makeStaff(R, role, q, nat);
    insS.run(s.name, s.nation, s.age, role, s.quality, s.spec, s.salary, null, null, s.min_level);
  }
  // --- huidige sponsors: hoofd/co uit de ploegnaam, materiaal van middenmoters
  const parts = String(team.name).replace(/^Team\s+/i, '').split(/\s+[-–|]\s+|\s+#|\s+(?=Caff|p\/b)/).map((x: string) => x.trim()).filter(Boolean);
  const hoofd = parts[0] ?? team.name, co = parts.slice(1).join(' ').replace(/^#/, '') || companyName(R);
  const insP = db.prepare(`INSERT INTO sponsors (slot, brand, quality, cash, material, bonus_win, bonus_pro, start, until, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'actief')`);
  let materialValue = 0;
  for (const slot of ['fiets', 'onderdelen', 'kleding'] as Slot[]) {
    const [brand, q] = R.pick(BRANDS[slot].filter(b => b[1] <= 3));
    const mat = Math.round(MATERIAL_NEED[slot] * (0.6 + 0.1 * q) / 1000) * 1000;
    materialValue += mat;
    insP.run(slot, brand, q, 0, mat, 0, 0, date, Y() + (R.next() < 0.5 ? 1 : 0));
  }
  const b = contract.breakdown;
  const totalCost = b ? b.total : contract.budget;
  const need = totalCost + (MATERIAL_NEED.banden + MATERIAL_NEED.voeding);   // banden/voeding worden ingekocht
  const cash = Math.max(200000, (need - materialValue) * 0.92);   // het bestuur rekent op een klein beetje eigen inkomsten (startgeld, prijzen)
  insP.run('hoofd', hoofd, 3, Math.round(cash * 0.64 / 1000) * 1000, 0, 2500, 0, date, NY());
  insP.run('co', co, 2, Math.round(cash * 0.36 / 1000) * 1000, 0, 1000, 500, date, Y());
  // --- delegeren: standaard zelf
  const insD = db.prepare('INSERT OR IGNORE INTO delegation (task, mode) VALUES (?, ?)');
  for (const t of ['selectie', 'programma', 'sponsors', 'training']) insD.run(t, 'zelf');
  // --- startkas: 12% van de begroting
  db.prepare('INSERT INTO finance (date, category, amount, description) VALUES (?, ?, ?, ?)').run(date, 'sponsors', Math.round(contract.budget * 0.08), 'Startkapitaal (reserve van het bestuur)');
}

// ================================================================ hulpfuncties
export const balance = (db: DatabaseSync) => (db.prepare('SELECT COALESCE(sum(amount), 0) b FROM finance').get() as any).b as number;
export function book(db: DatabaseSync, date: string, category: string, amount: number, description: string, raceId: string | null = null) {
  if (!amount) return;
  db.prepare('INSERT INTO finance (date, category, amount, description, race_id) VALUES (?, ?, ?, ?, ?)').run(date, category, Math.round(amount), description, raceId);
}
export function delegationMode(db: DatabaseSync, task: string): 'zelf' | 'voorstel' | 'automatisch' {
  return ((db.prepare('SELECT mode FROM delegation WHERE task = ?').get(task) as any)?.mode ?? 'zelf') as any;
}
export function teamStaff(db: DatabaseSync, teamId: string) { return db.prepare('SELECT * FROM staff WHERE team_id = ? ORDER BY role, quality DESC').all(teamId) as any[]; }
/** Beste kwaliteit per rol (0 als niemand) */
/**
 * Beste (effectieve) kwaliteit per rol. Parttime staf is bij ongeveer de helft van de koersen (raceId) aanwezig;
 * buiten koersen werkt parttime staf met ongeveer 60% van het effect.
 */
export function staffQ(s: Season, role: Role, raceId?: string): number {
  if (!s.manual || !s.focus) return 0;
  const k = `staffQ-${role}-${raceId ?? ''}`;
  const cached = (s as any)._cache?.[k];
  if (cached != null) return cached;
  let v = 0;
  for (const st of s.db.prepare('SELECT id, quality, parttime FROM staff WHERE team_id = ? AND role = ?').all(s.focus, role) as any[]) {
    const q = !st.parttime ? st.quality : raceId ? (hashSeed(`${raceId}-${st.id}`) % 2 === 0 ? st.quality : 0) : Math.round(st.quality * 0.6);
    v = Math.max(v, q);
  }
  ((s as any)._cache ??= {})[k] = v;
  return v;
}
export const PARTTIME = 0.55;   // salaris parttime t.o.v. voltijds
export const clearStaffCache = (s: Season) => { (s as any)._cache = {}; };

/** Materiaal van een ploeg (kwaliteit 1..5 per slot) */
export function materialOf(s: Season, teamId: string): Record<string, number> {
  const def = (q: number) => Object.fromEntries(MATERIAL_SLOTS.map(sl => [sl, q]));
  if (!(s.manual && teamId === s.focus)) {
    const t = s.teams.get(teamId); return def(t?.class === 'WT' ? 4.5 : t?.class === 'PRT' ? 3.8 : 2.5);
  }
  const out = def(2);   // zelf gekocht: degelijk maar basic
  for (const sp of s.db.prepare("SELECT slot, quality FROM sponsors WHERE status = 'actief' AND slot IN ('fiets','onderdelen','banden','kleding','voeding')").all() as any[]) out[sp.slot] = sp.quality;
  return out;
}
/** Ratingbonus door materiaal (op SimRider-kopie toepassen) */
/** Alleen voor de spelersploeg, relatief t.o.v. het gemiddelde Continental-materiaal (2,5) — de rest van het veld is zo gekalibreerd */
export function applyMaterial<T extends { r: any }>(rider: T, m: Record<string, number>, dsBonus = 0): T {
  const B = 2.5;
  const tt = (m.fiets - B) * 1.0 + (m.onderdelen - B) * 0.8 + (m.kleding - B) * 0.3 + ((m.helm ?? B) - B) * 0.25;
  const climb = (m.fiets - B) * 0.5;
  const flat = (m.onderdelen - B) * 0.3;
  const r = { ...rider.r };
  for (const k of Object.keys(r)) if (typeof r[k] === 'number' && k !== 'average') r[k] += dsBonus;
  r.tt_long += tt; r.tt_short += tt; r.prologue += tt; r.mountain += climb; r.hill += climb; r.flat += flat;
  return { ...rider, r };
}
/** Ploegleider: kleine bonus op alles (beter koersinzicht), t.o.v. een gemiddelde ploegleider (50) */
export const dsBonusOf = (q: number) => q ? clamp((q - 50) / 30, -1.2, 1.5) : -1.5;
export const mechFactorOf = (m: Record<string, number>, mechanicQ: number) => (1.3 - 0.15 * m.banden) * (mechanicQ ? 1.25 - mechanicQ / 200 : 1.1);
export const recoveryFactorOf = (m: Record<string, number>, soigneurQ: number) => (1.1 - 0.05 * m.voeding) * (soigneurQ ? 1.12 - soigneurQ / 400 : 1.1);

// ================================================================ geld per koers
const PRIZE: Record<string, { one: [number, number]; stage: [number, number] }> = {   // [totaal, winnaar]
  UWT: { one: [40000, 16000], stage: [10000, 4000] }, Pro: { one: [18800, 7515], stage: [9090, 3615] },
  '1': { one: [14520, 5785], stage: [7710, 3060] }, '2': { one: [6050, 2425], stage: [3005, 1205] }, NC: { one: [6050, 2425], stage: [3005, 1205] },
};
const prizeKey = (cls: string) => /UWT/.test(cls) ? 'UWT' : /Pro/.test(cls) ? 'Pro' : /\.1$/.test(cls) ? '1' : cls === 'NC' ? 'NC' : '2';
/** Prijzengeld voor plaats k (1..20) op een ladder [totaal, winnaar] */
export function prizeFor(k: number, [total, winner]: [number, number]) {
  if (k < 1 || k > 20) return 0;
  if (k === 1) return winner;
  const rest = total - winner;
  const w = (i: number) => Math.pow(0.82, i - 2);
  let sum = 0; for (let i = 2; i <= 20; i++) sum += w(i);
  return Math.round(rest * w(k) / sum);
}
/** Startgeld per koersdag (vereenvoudigd; organisatoren betalen "enkele duizenden euro's") */
const ALLOWANCE: Record<string, number> = { UWT: 3500, Pro: 2500, '1': 900, '2': 350, NC: 0 };

/**
 * Reis en verblijf (UCI-regels): bij rittenkoersen betaalt de organisator het verblijf vanaf de avond voor de start;
 * bij eendagskoersen betaalt de ploeg zelf. Vervoer betaalt de ploeg altijd: tot ±900 km met eigen wagens en bus,
 * verder vliegen de renners en staf (materiaal per vrachtwagen binnen het continent, mee in het vliegtuig daarbuiten).
 */
export function travelPlan(s: Season, spec: RaceSpec, nRiders: number) {
  const race = spec.race, days = spec.stages.length;
  const me = s.teams.get(s.focus!)!;
  const d = countryDistance(me.country ?? "it", race.country ?? "it");
  const sameCont = continentOf(race.country ?? "it") === continentOf(me.country ?? "it");
  const staff = Math.ceil(nRiders / 2) + 2;          // ploegleider(s), soigneurs, mecaniciens
  const people = nRiders + staff;
  const mode: 'weg' | 'vlucht' | 'intercontinentaal' = d <= 1300 ? 'weg' : sameCont ? 'vlucht' : 'intercontinentaal';
  let transport = 0;
  if (mode === 'weg') transport = d * 2 * (3 * 0.55 + 0.45) + 250;                              // bus + 2 ploegwagens + materiaalwagen: brandstof, tol, slijtage, chauffeurs
  else if (mode === 'vlucht') transport = people * (140 + 0.11 * d) + nRiders * 60 + d * 2 * 1.1;   // vluchten, fietsbagage, vrachtwagen met materiaal
  else transport = people * (350 + 0.09 * d) + nRiders * 150 + 1800 + (days + 3) * 220;           // vluchten, fietskoffers, huurwagens ter plaatse
  if (mode === 'intercontinentaal' && days > 1) transport *= 0.6;                                  // buitenlandse organisatoren dragen vaak een deel van de vluchten
  const daysBefore = mode === 'weg' ? (d > 250 ? 1 : 0) + (d > 800 ? 1 : 0) : mode === 'vlucht' ? 1 : 2;
  const nightRate = race.country === me.country ? 80 : continentOf(race.country) === 'EU' ? 95 : 120;
  const ownNights = days > 1 ? (mode === 'intercontinentaal' ? 1 : d > 800 ? 1 : 0) : daysBefore + (mode === 'weg' && d <= 600 ? 0 : 1);
  const hotels = people * ownNights * nightRate;
  const food = people * (days > 1 ? 0 : days + daysBefore) * 30;
  return { distance: d, mode, transport: Math.round(transport), hotels, food, total: Math.round(transport + hotels + food), daysBefore, ownNights, people, jetlag: mode === 'intercontinentaal' };
}

/** Kosten en inkomsten van één koers voor de spelersploeg */
export function raceFinances(s: Season, spec: RaceSpec, riderIds: number[], stageRanks: { k: number; rank: number }[], gcRanks: number[], wins: number) {
  const race = spec.race, date = race.end_date, days = spec.stages.length, key = prizeKey(race.class);
  const tp = travelPlan(s, spec, riderIds.length);
  const how = tp.mode === 'weg' ? `${tp.distance} km over de weg` : tp.mode === 'vlucht' ? `vlucht (${tp.distance} km)` : `intercontinentale vlucht (${tp.distance} km)`;
  book(s.db, date, 'reizen', -tp.transport, `${race.name}: vervoer, ${how}`, race.id);
  if (tp.hotels + tp.food) book(s.db, date, 'reizen', -(tp.hotels + tp.food), `${race.name}: hotels en eten (${tp.people} personen, ${tp.ownNights} nacht${tp.ownNights === 1 ? '' : 'en'} zelf betaald)`, race.id);
  if (/\.2$/.test(race.class) || race.class === 'NC') book(s.db, date, 'inschrijving', -(riderIds.length * 40), `${race.name}: inschrijfgeld`, race.id);
  book(s.db, date, 'startgeld', ALLOWANCE[key] * days, `${race.name}: startgeld (${days} dag${days > 1 ? 'en' : ''})`, race.id);
  // prijzengeld
  let prize = 0;
  const ladder = days > 1 ? PRIZE[key].stage : PRIZE[key].one;
  for (const { rank } of stageRanks) prize += prizeFor(rank, ladder);
  if (days > 1) { const gcLadder: [number, number] = [ladder[0] * days / 2, ladder[1] * days / 2]; for (const rk of gcRanks) prize += prizeFor(rk, gcLadder); }
  if (prize) book(s.db, date, 'prijzengeld', prize, `${race.name}: prijzengeld`, race.id);
  // sponsorbonussen
  const spons = s.db.prepare("SELECT brand, bonus_win, bonus_pro FROM sponsors WHERE status = 'actief'").all() as any[];
  for (const sp of spons) {
    if (wins && sp.bonus_win) book(s.db, date, 'bonus', sp.bonus_win * wins, `${sp.brand}: bonus voor ${wins} overwinning${wins > 1 ? 'en' : ''}`, race.id);
    if (/UWT|Pro/.test(race.class) && sp.bonus_pro) book(s.db, date, 'bonus', sp.bonus_pro, `${sp.brand}: bonus deelname ${race.name}`, race.id);
  }
}

/** Maandelijkse posten (op de 1e van de maand) */
export function monthlyFinances(s: Season, date: string) {
  const db = s.db, me = s.focus!;
  const month = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'][+date.slice(5, 7) - 1];
  const spons = db.prepare("SELECT * FROM sponsors WHERE status = 'actief'").all() as any[];
  const cash = spons.reduce((a, x) => a + x.cash, 0);
  book(db, date, 'sponsors', cash / 12, `Sponsorgelden ${month} (${spons.filter(x => x.cash).map(x => x.brand).join(', ')})`);
  const riderPay = (db.prepare('SELECT COALESCE(sum(salary), 0) p FROM riders WHERE team_id = ?').get(me) as any).p;
  book(db, date, 'salarissen', -riderPay / 12, `Renners ${month}`);
  const staffPay = (db.prepare('SELECT COALESCE(sum(salary), 0) p FROM staff WHERE team_id = ?').get(me) as any).p;
  book(db, date, 'staf', -staffPay / 12, `Staf ${month}`);
  const k = JSON.parse((db.prepare("SELECT value FROM game WHERE key = 'contract'").get() as any).value);
  const b = k.breakdown ?? {};
  book(db, date, 'verzekering', -(b.insurance ?? 80000) / 12, `Verzekering ${month}`);
  const autoQ = spons.find(x => x.slot === 'auto')?.quality;
  const veh = (b.vehicles ?? 40000) * (1 - autoCover(autoQ)) / 12;
  if (veh > 0) book(db, date, 'voertuigen', -veh, `Voertuigen ${month}${autoQ ? ` (deels gedekt door de autosponsor)` : ''}`);
  // materiaal: wat sponsors niet leveren, koop je zelf
  let own = 0;
  for (const sl of [...MATERIAL_SLOTS, 'bidon']) {
    const sp = spons.find(x => x.slot === sl);
    own += Math.max(0, MATERIAL_NEED[sl] - (sp?.material ?? 0));
  }
  book(db, date, 'materiaal', -own / 12, `Materiaal ${month} (niet gesponsord deel)`);
  if (date.slice(5, 7) === '01') book(db, date, 'licentie', -(b.licence ?? 15000), `UCI-licentie en federatie ${Y()}`);
  const bal = balance(db);
  if (bal < 0) s.message('bestuur', 'Het bestuur maakt zich zorgen', `De kas staat rood (€ ${Math.round(bal).toLocaleString('nl-NL')}). Zorg voor extra inkomsten of minder uitgaven.`);
}

// ================================================================ sponsoraanbiedingen
export function maybeSponsorOffer(s: Season, date: string) {
  const q = staffQ(s, 'commercieel');
  const interval = q ? Math.round(40 - q / 4) : 55;
  const last = (s.db.prepare("SELECT max(offered) d FROM sponsors WHERE offered IS NOT NULL").get() as any).d as string | null;
  if (last && daysBetween(last, date) < interval) return;
  if (!last && daysBetween(D('01-01'), date) < 10) return;
  const R = rng(hashSeed(`${s.seed}-offer-${date}`));
  // aanzien: positie onder Continental-ploegen + resultaten
  const pts = (s.db.prepare('SELECT COALESCE(sum(points),0) p FROM uci_points WHERE team_id = ?').get(s.focus) as any).p;
  const rep = Math.min(5, 1.6 + reputation(s).score / 40 + q / 60);   // aanzien en commercieel medewerker
  const slot = R.pick(['fiets', 'onderdelen', 'banden', 'kleding', 'helm', 'voeding', 'voeding', 'banden', 'co', 'bidon', 'auto', 'bus', 'shirt_borst', 'shirt_mouw', 'shirt_rug', 'shirt_broek'] as Slot[]);
  const exp = addDays(date, 14);
  let row: any;
  if (slot === 'co') {
    row = { slot, brand: companyName(R), quality: 2, cash: Math.round((15000 + rep * 9000 + R.range(-5000, 10000)) / 1000) * 1000, material: 0, bonus_win: 500, bonus_pro: 250, until: Y() + R.int(1, 2) };
  } else if (SHIRT_SLOTS.includes(slot)) {
    row = { slot, brand: companyName(R), quality: clamp(Math.round(rep), 1, 5), cash: Math.round(SHIRT_BASE[slot] * (0.5 + rep * 0.3) * R.range(0.8, 1.2) / 500) * 500, material: 0, bonus_win: 0, bonus_pro: 0, until: Y() + R.int(0, 2) };
  } else if (slot === 'auto' || slot === 'bus') {
    const cands = BRANDS[slot].filter(b => b[1] <= Math.floor(rep + R.range(-0.5, 0.8)));
    const [brand, bq] = R.pick(cands.length ? cands : BRANDS[slot].slice(-2));
    row = { slot, brand, quality: bq, cash: 0, material: slot === 'auto' ? Math.round(40000 * autoCover(bq) / 1000) * 1000 : Math.round((15000 + bq * 12000) / 1000) * 1000, bonus_win: 0, bonus_pro: 0, until: Y() + R.int(1, 2) };
  } else {
    const cands = BRANDS[slot].filter(b => b[1] <= Math.floor(rep + R.range(0, 1.2)));
    const [brand, bq] = R.pick(cands.length ? cands : BRANDS[slot].slice(-2));
    row = { slot, brand, quality: bq, cash: bq >= 4 ? Math.round(R.range(0, 15000) / 1000) * 1000 : 0,
      material: Math.round(MATERIAL_NEED[slot] * (0.6 + 0.12 * bq) / 1000) * 1000, bonus_win: bq >= 4 ? 500 : 0, bonus_pro: 0, until: Y() + R.int(0, 2) };
  }
  const current = s.db.prepare("SELECT * FROM sponsors WHERE status = 'actief' AND slot = ?").get(slot) as any;
  const { cost: buy } = buyoutCost(s, slot, date);
  const better = slot === 'co' || SHIRT_SLOTS.includes(slot) ? !current || row.cash > current.cash || slot === 'co' : !current || row.quality > current.quality || (row.quality === current.quality && row.cash + row.material > current.cash + current.material);
  const gain = current ? (row.cash + row.material - current.cash - current.material) * (row.until - (Y() - 1)) - buy : 0;
  const worth = better && (!current || row.quality > current.quality || gain > 0);
  const advice = q ? (slot === 'co' || (SHIRT_SLOTS.includes(slot) && !current) ? 'Extra geld, geen nadelen: tekenen.' : slot === 'bus' && worth ? `Aanrader: een ${BUS_KIND(row.quality)} betekent beter herstel na koersen.` : slot === 'auto' && worth ? `Aanrader: dekt ${Math.round(autoCover(row.quality) * 100)}% van de voertuigkosten.` : worth ? `Aanrader: beter dan wat je nu hebt${buy ? `, ook met de afkoopsom van € ${buy.toLocaleString('nl-NL')}` : ''}.` : better && buy ? `Twijfelgeval: beter materiaal, maar opzeggen kost € ${buy.toLocaleString('nl-NL')}.` : 'Niet doen: je huidige sponsor is beter.') : null;
  const res = s.db.prepare(`INSERT INTO sponsors (slot, brand, quality, cash, material, bonus_win, bonus_pro, until, status, offered, expires, advice)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aanbod', ?, ?, ?)`).run(row.slot, row.brand, row.quality, row.cash, row.material, row.bonus_win, row.bonus_pro, row.until, date, exp, advice);
  const id = Number(res.lastInsertRowid);
  const mode = delegationMode(s.db, 'sponsors');
  if (mode === 'automatisch' && slot !== 'co') {   // shirtplekken, auto en bus beslist de commercieel medewerker ook
    if (worth) { acceptSponsor(s, id, date); s.message('sponsor', `Nieuwe sponsor: ${row.brand} (${SLOT_NL[slot as Slot]})`, 'Je commercieel medewerker heeft het aanbod geaccepteerd.'); }
    else { s.db.prepare("UPDATE sponsors SET status = 'afgewezen' WHERE id = ?").run(id); }
    return;
  }
  s.message('sponsor', `Sponsoraanbod: ${row.brand} (${SLOT_NL[slot as Slot]})`, `${row.material ? `Materiaal t.w.v. € ${row.material.toLocaleString('nl-NL')} per jaar` : ''}${row.cash ? `${row.material ? ' + ' : ''}€ ${row.cash.toLocaleString('nl-NL')} per jaar` : ''}, t/m ${row.until}. Geldig tot ${exp}.${buy ? ` Je huidige contract opzeggen kost € ${buy.toLocaleString('nl-NL')}.` : ''}${advice && mode === 'voorstel' ? ' ' + advice : ''}`, `sponsor:${id}`);
}

/** Afkoopsom als je een lopend sponsorcontract opzegt: 50% van wat het nog waard is */
export function buyoutCost(s: Season, slot: string, date = s.date) {
  if (slot === 'co') return { cost: 0, current: null as any };
  const cur = s.db.prepare("SELECT * FROM sponsors WHERE status = 'actief' AND slot = ?").get(slot) as any;
  if (!cur) return { cost: 0, current: null };
  const end = `${cur.until}-12-31`;
  const months = Math.max(0, (Date.parse(end) - Date.parse(date)) / (30.44 * 864e5));
  return { cost: Math.round((cur.cash + cur.material) / 12 * months * 0.5 / 500) * 500, current: cur };
}

export function acceptSponsor(s: Season, id: number, date = s.date) {
  const o = s.db.prepare("SELECT * FROM sponsors WHERE id = ? AND status = 'aanbod'").get(id) as any;
  if (!o || o.expires < date) return 'aanbod verlopen of onbekend';
  if (o.slot === 'co') {
    const n = (s.db.prepare("SELECT count(*) n FROM sponsors WHERE status = 'actief' AND slot = 'co'").get() as any).n;
    if (n >= 3) return 'er is geen plek meer op het shirt (maximaal 3 co-sponsors)';
  } else {
    const { cost, current } = buyoutCost(s, o.slot, date);
    if (current && cost) book(s.db, date, 'afkoop', -cost, `Afkoopsom contract ${current.brand} (${SLOT_NL[o.slot as Slot]}, liep t/m ${current.until})`);
    s.db.prepare("UPDATE sponsors SET status = 'beeindigd' WHERE status = 'actief' AND slot = ?").run(o.slot);
  }
  s.db.prepare("UPDATE sponsors SET status = 'actief', start = ? WHERE id = ?").run(date, id);
  return null;
}
export function rejectSponsor(s: Season, id: number) { s.db.prepare("UPDATE sponsors SET status = 'afgewezen' WHERE id = ? AND status = 'aanbod'").run(id); }
export function expireOffers(s: Season, date: string) { s.db.prepare("UPDATE sponsors SET status = 'verlopen' WHERE status = 'aanbod' AND expires < ?").run(date); }

// ================================================================ staf aannemen / ontslaan
export function teamReputation(s: Season) { return repLevel(reputation(s).score); }
export function hireStaff(s: Season, id: number, parttime = false) {
  const st = s.db.prepare('SELECT * FROM staff WHERE id = ? AND team_id IS NULL').get(id) as any;
  if (!st) return 'niet (meer) beschikbaar';
  if (st.min_level > teamReputation(s)) return `${st.name} wil (nog) niet bij een ploeg met jullie aanzien werken`;
  s.db.prepare('UPDATE staff SET team_id = ?, until = ?, parttime = ?, salary = ? WHERE id = ?').run(s.focus, Y() + (st.quality >= 60 ? 1 : 0), parttime ? 1 : 0, parttime ? Math.round(st.salary * PARTTIME / 500) * 500 : st.salary, id);
  clearStaffCache(s);
  return null;
}
export function fireStaff(s: Season, id: number) {
  const st = s.db.prepare('SELECT * FROM staff WHERE id = ? AND team_id = ?').get(id, s.focus) as any;
  if (!st) return 'onbekend';
  book(s.db, s.date, 'ontslag', -Math.round(st.salary / 4), `Ontslagvergoeding ${st.name} (3 maanden)`);
  s.db.prepare('UPDATE staff SET team_id = NULL, until = NULL, salary = ?, parttime = 0 WHERE id = ?').run(st.parttime ? Math.round(st.salary / PARTTIME / 500) * 500 : st.salary, id);
  clearStaffCache(s);
  return null;
}

// ================================================================ trainingskamp
export const CAMP_PLACES: [string, number][] = [['Livigno (hoogte)', 260], ['Etna (hoogte)', 240], ['Calpe', 180], ['Toscane', 140]];
export function bookCamp(s: Season, place: string, start: string, riderIds: number[]) {
  const p = CAMP_PLACES.find(c => c[0] === place); if (!p) return 'onbekende plek';
  if (start < addDays(s.date, 3)) return 'een kamp moet minstens 3 dagen vooruit geboekt worden';
  const ids = riderIds.filter(id => s.riders.get(id)?.teamId === s.focus);
  if (ids.length < 2) return 'kies minstens 2 renners';
  const end = addDays(start, 9);
  const cost = Math.round(ids.length * 10 * p[1] + 2500 + Math.ceil(ids.length / 2) * 10 * p[1]);
  s.db.prepare('INSERT INTO camps (place, start, end, riders, cost) VALUES (?, ?, ?, ?, ?)').run(place, start, end, JSON.stringify(ids), cost);
  book(s.db, s.date, 'training', -cost, `Trainingskamp ${place} ${start} – ${end} (${ids.length} renners)`);
  return null;
}
/** Dagelijks: renners op kamp zijn bezet; na afloop een vormboost (sterker met betere trainer, hoogte extra) */
export function campsDaily(s: Season, date: string) {
  for (const c of s.db.prepare('SELECT * FROM camps WHERE done = 0').all() as any[]) {
    const ids: number[] = JSON.parse(c.riders);
    if (date >= c.start && date <= c.end) for (const id of ids) { const st = s.state.get(id); if (st && (!st.busy_until || st.busy_until < c.end)) st.busy_until = c.end; }
    if (date > c.end) {
      const tq = staffQ(s, 'trainer');
      const boost = (/hoogte/.test(c.place) ? 0.03 : 0.02) * (0.7 + tq / 150);
      for (const id of ids) { const st = s.state.get(id); if (st) { st.form_base = Math.min(1.07, st.form_base + boost); st.fatigue = Math.max(0, st.fatigue - 0.1); } }
      s.db.prepare('UPDATE camps SET done = 1 WHERE id = ?').run(c.id);
      s.message('training', `Trainingskamp ${c.place} afgerond`, `${ids.length} renners zijn terug, in betere vorm.`);
    }
  }
}

/** Scout: halve breedte van het bereik waarin je ratings van andere renners ziet */
export const scoutWidth = (q: number) => Math.round((100 - q) / 8) + 1;

export { fieldSize };

// ================================================================ delegeren: programma
/** Ploegleider meldt de ploeg zelf aan voor .1/.2-koersen in de komende ±2 maanden (max ±62 koersdagen per seizoen) */
export function autoProgram(s: Season) {
  const rows = s.db.prepare("SELECT race_id FROM player_requests WHERE status IN ('aangemeld','geaccepteerd','ingeschreven')").all() as any[];
  const ids = new Set(rows.map(r => r.race_id));
  for (const [rid, e] of s.entries) if (e.has(s.focus!)) ids.add(rid);
  let days = 0;
  for (const rid of ids) { const r = s.specById.get(rid)?.race; if (r) days += daysBetween(r.start_date, r.end_date) + 1; }
  const added: string[] = [];
  for (const sp of suggestProgram(s)) {
    if (days >= 62) break;
    if (sp.race.start_date > addDays(s.date, 65)) continue;
    if (apply(s, sp.race.id)) continue;
    days += daysBetween(sp.race.start_date, sp.race.end_date) + 1; added.push(sp.race.name);
  }
  if (added.length) s.message('info', 'Ploegleider heeft koersen aangevraagd', added.join(', '));
}
import { suggestProgram, apply } from './manager.ts';

/** Scoutweergave van een rating: exact voor de eigen ploeg, anders een bereik waar de echte waarde altijd in ligt */
export function scoutView(s: Season, riderId: number, key: string, value: number): { lo: number; hi: number; exact: boolean } {
  const r = s.riders.get(riderId);
  if (!s.manual) return { lo: Math.round(value), hi: Math.round(value), exact: true };
  if (r && r.teamId === s.focus) {   // eigen renner: ratings exact, potentie is een inschatting (trainer of scoutrapport)
    if (key !== 'potential') return { lo: Math.round(value), hi: Math.round(value), exact: true };
    const w = ownPotentialWidth(s, riderId);
    const R = rng(hashSeed(`${s.seed}-eigen-${riderId}-${w}`));
    const off = Math.round(R.range(-w, w));
    return { lo: Math.max(1, Math.round(value) - w + Math.max(0, off)), hi: Math.min(99, Math.round(value) + w + Math.min(0, off)), exact: false };
  }
  const known = isScouted(s, riderId);
  if (known && key !== 'potential') return { lo: Math.round(value), hi: Math.round(value), exact: true };
  const rep = known ? latestReport(s, riderId) : null;
  const w = known ? (rep && !reportFresh(s, rep) ? 4 : 2) : scoutWidth(staffQ(s, 'scout'));   // een oud rapport wordt minder zeker
  const R = rng(hashSeed(`${s.seed}-scout-${riderId}-${key}`));
  const off = Math.round(R.range(-w, w));         // vaste verschuiving per renner/rating
  const lo = Math.max(1, Math.round(value) - w + Math.max(0, off)), hi = Math.min(99, Math.round(value) + w + Math.min(0, off));
  return { lo, hi, exact: false };
}

/** Is deze renner door een scoutopdracht volledig in kaart gebracht? */
export function isScouted(s: Season, riderId: number) {
  const c = ((s as any)._known ??= new Set((s.db.prepare('SELECT rider_id FROM scout_known').all() as any[]).map(r => r.rider_id))) as Set<number>;
  return c.has(riderId);
}
export const clearScoutCache = (s: Season) => { (s as any)._known = null; };

import { reputation, repLevel } from './reputation.ts';
import { ownPotentialWidth, latestReport, reportFresh } from './reports.ts';
