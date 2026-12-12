/**
 * v0.11: transfermarkt en stagiaires.
 * - Marktwaarde ≈ één jaarsalaris per resterend contractjaar + toeslag voor niveau en talent.
 * - Afkoopclausule: vastgelegd bij tekenen/verlengen. Een bod op of boven de clausule kun je niet weigeren.
 * - Continental-venster 1 juni – 15 juli (UCI art. 2.17.007): renners van andere Continental-ploegen kopen,
 *   en profs van WorldTeams/ProTeams zonder perspectief overnemen.
 * - Stagiaires (UCI): vanaf 1 augustus max. 2 beloften uit Italiaanse clubs, alleen .1- en .2-koersen.
 * - Grotere ploegen kunnen jouw talenten als stagiaire vragen.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, addDays, clamp } from '../import/util.ts';
import type { Season } from './season.ts';
import type { RaceSpec } from './fit.ts';
import { book, clearScoutCache } from './economy.ts';
import { riderRow, askingSalary, willing, nlD, TYPES, ROSTER_MAX } from './scouting.ts';
import { Y, NY, D } from './year.ts';
import { salaryFor } from '../import/derive.ts';

export const contiWindow = (): [string, string] => [D('06-01'), D('07-15')];
export const directWindow = (): [string, string] => [D('08-01'), D('08-15')];
export const interestFrom = () => D('06-01');
export const stageFrom = () => D('08-01');
export const STAGE_MAX = 2;
export const AGENT_PCT = 0.05;
export const TRAINING_COMP = 2000;
const eur = (n: number) => `€ ${Math.round(n).toLocaleString('nl-NL')}`;
export const inWindow = (d: string, w: [string, string]) => d >= w[0] && d <= w[1];

// ------------------------------------------------ marktwaarde en clausule
/** Deel van het seizoen dat nog over is (0–1) */
const seasonLeft = (d: string) => clamp((Date.parse(D('12-31')) - Date.parse(d)) / (365 * 864e5), 0, 1);
/** Wat een renner waard is voor een andere ploeg (afkoopsom zonder toeval).
 *  now = hij vertrekt meteen (rest van dit seizoen telt mee), anders na het seizoen. */
export function marketValue(s: Season, id: number, now = false) {
  const row = riderRow(s, id); const age = s.riders.get(id)?.age ?? 27;
  const after = Math.max(0, (row.contract_until ?? Y()) - Y());
  const years = now ? after + seasonLeft(s.date) : Math.max(1, after);
  const salary = Math.max(row.salary || 0, askingSalary(s, id));
  const level = row.average >= 52 ? 6000 * Math.exp((row.average - 55) / 6) : 2000;
  const talent = age <= 23 && row.potential >= 68 ? 4000 * Math.exp((row.potential - 70) / 5) : 0;
  return Math.round((salary * years + level + talent) / 1000) * 1000;
}
export const clauseOf = (s: Season, id: number) => (s.db.prepare('SELECT amount FROM buyout_clause WHERE rider_id = ?').get(id) as any)?.amount as number | undefined;
/** Salarisfactor voor een clausule: laag = meer vrijheid (renner vraagt minder), hoog = vastgelegd (vraagt meer) */
export function clauseFactor(s: Season, id: number, clause: number | null | undefined) {
  if (!clause) return 1;
  const v = Math.max(5000, marketValue(s, id));
  return clamp(1 + 0.07 * Math.log2(clause / v), 0.92, 1.15);
}

// ------------------------------------------------ renner van ploeg wisselen
export function moveRider(s: Season, id: number, teamId: string, salary: number, until: number) {
  const r = s.riders.get(id); const t = s.teams.get(teamId); if (!r || !t) return;
  const old = s.teams.get(r.teamId);
  if (old) old.riders = old.riders.filter(x => x !== id);
  s.db.prepare('UPDATE riders SET team_id = ?, salary = ?, contract_until = ?, contract_known = 1 WHERE id = ?').run(teamId, salary, until, id);
  Object.assign(r, { teamId, teamName: t.name, teamClass: t.class });
  if (!t.riders.includes(id)) t.riders.push(id);
  const st = s.state.get(id);
  if (st) { st.program = []; st.peaks = []; st.leader = 0; }
  s.db.prepare('DELETE FROM shortlist WHERE rider_id = ?').run(id);
  if (old && s.focus === old.id) {   // weg bij de speler: uit geplande selecties
    s.db.prepare('DELETE FROM player_selection WHERE rider_id = ?').run(id);
    s.db.prepare('DELETE FROM player_roles WHERE rider_id = ?').run(id);
  }
  (s as any)._mk = null; (s as any)._ts = { date: '', map: new Map() };
}

// ------------------------------------------------ snelle lookup (stagiaires, renners op stage elders)
export function mk(s: Season): { stag: Set<number>; away: Map<number, { from: string; to: string; team: string }> } {
  let c = (s as any)._mk;
  if (!c) {
    c = {
      stag: new Set((s.db.prepare('SELECT rider_id FROM stagiaires').all() as any[]).map(x => x.rider_id)),
      away: new Map((s.db.prepare("SELECT * FROM stage_away WHERE status = 'akkoord'").all() as any[]).map(x => [x.rider_id, { from: x.from_date, to: x.to_date, team: x.team_id }])),
    };
    (s as any)._mk = c;
  }
  return c;
}
export const isStagiaire = (s: Season, id: number) => mk(s).stag.has(id);
/** Stagiaires rijden alleen koersen van de continentale circuits van niveau .1 en .2 */
export const stagiaireRace = (cls: string) => /^[12]\.[12]/.test(cls) && !/Pro|UWT/.test(cls);
/** Mag deze renner (van de spelersploeg) in deze koers starten? */
export function canRideFor(s: Season, id: number, spec: RaceSpec) {
  const m = mk(s);
  if (m.stag.has(id) && !stagiaireRace(spec.race.class)) return false;
  const a = m.away.get(id);
  if (a && spec.race.end_date >= a.from && spec.race.start_date <= a.to) return false;
  return true;
}
/** Selectie zonder stagiaires (die tellen niet mee voor het maximum van 16) */
export const rosterCount = (s: Season) => (s.teams.get(s.focus!)?.riders ?? []).filter(id => !isStagiaire(s, id)).length;

// ------------------------------------------------ dagelijks
export function marketDaily(s: Season, date: string) {
  if (!s.manual || !s.focus) return;
  if (date === contiWindow()[0] || (date > contiWindow()[0] && date <= contiWindow()[1] && !s.db.prepare('SELECT 1 FROM released').get())) releasePros(s, date);
  if (date === contiWindow()[1]) {
    const n = (s.db.prepare("SELECT count(*) n FROM contract_offers WHERE kind = 'koop' AND status = 'bedenktijd'").get() as any).n;
    s.message('transfer', 'Het Continental-venster sluit vandaag', `Na vandaag kun je tot het eind van het seizoen geen renners meer overnemen van andere ploegen.${n ? ` Je hebt nog ${n} lopend${n > 1 ? 'e' : ''} aanbod; dat wordt nog afgehandeld.` : ''}`, 'transfermarkt');
  }
  if (date === stageFrom()) s.message('transfer', 'Stagiaires toegestaan vanaf vandaag', `Tot het eind van het seizoen mag je ${STAGE_MAX} beloften als stagiaire laten meerijden in .1- en .2-koersen. Laat je scout Italiaanse clubs afzoeken (Scouting → Beloften zoeken).`, 'transfermarkt');
  if (date === directWindow()[0]) s.message('transfer', 'Registratieperiode 1–15 augustus', 'Tot en met 15 augustus kunnen renners met directe ingang van ploeg wisselen. Grotere ploegen kunnen nu een bod doen om een renner meteen mee te nemen.', 'transfermarkt');
  stageRequests(s, date);
}

/** 1 juni: een handvol profs van WorldTeams/ProTeams zonder perspectief mag weg */
function releasePros(s: Season, date: string) {
  const R = rng(hashSeed(`${s.seed}-released`));
  const cands: { id: number; team: string; sc: number }[] = [];
  for (const t of s.teams.values()) {
    if (t.class !== 'WT' && t.class !== 'PRT') continue;
    const rs = t.riders.map(id => ({ id, r: s.riders.get(id)!, st: s.state.get(id)! })).filter(x => x.r && x.st && x.r.age >= 24 && x.r.age <= 35);
    rs.sort((a, b) => a.r.avg - b.r.avg);
    for (const x of rs.slice(0, 2)) if (x.st.race_days <= 30 || x.r.age >= 31) cands.push({ id: x.id, team: t.id, sc: R.next() + (x.st.race_days < 15 ? 0.3 : 0) });
  }
  const pick = cands.sort((a, b) => b.sc - a.sc).slice(0, 8);
  const ins = s.db.prepare('INSERT OR IGNORE INTO released (rider_id, team_id, date) VALUES (?, ?, ?)');
  for (const p of pick) ins.run(p.id, p.team, date);
  if (pick.length) s.message('transfer', `Continental-venster open: ${pick.length} profs zoeken een ploeg`, `Tot en met 15 juli mag je renners overnemen van andere Continental-ploegen. Deze profs krijgen bij hun ploeg geen kansen en mogen gratis weg: ${pick.map(p => s.riders.get(p.id)!.name + ' (' + s.teams.get(p.team)!.name + ')').join(', ')}.`, 'transfermarkt');
}
export const isReleased = (s: Season, id: number) => !!s.db.prepare('SELECT 1 FROM released WHERE rider_id = ? AND team_id = ?').get(id, s.riders.get(id)?.teamId ?? '');

// ------------------------------------------------ overnemen tijdens het Continental-venster
/** Kan de speler deze renner nu overnemen? null = ja, anders de reden */
export function buyBlocked(s: Season, id: number): string | null {
  const r = s.riders.get(id); if (!r) return 'onbekende renner';
  if (r.teamId === s.focus) return 'dit is je eigen renner';
  if (r.teamClass === 'FA' || r.teamClass === 'CLUB') return null;   // gaat via contract of stage
  if (r.teamClass === 'LOC') return 'renners van lokale en nationale selecties rijden niet als prof; ze kunnen niet worden overgenomen';
  if (!inWindow(s.date, contiWindow())) return `tijdens het seizoen mag een renner alleen tussen 1 juni en 15 juli naar een Continental-ploeg overstappen (vanaf 1 augustus kun je hem wel voor volgend seizoen contracteren)`;
  if (r.teamClass !== 'CT' && !isReleased(s, id)) return 'renners van WorldTeams en ProTeams kun je alleen overnemen als hun ploeg ze laat gaan';
  if (r.teamClass === 'CT' && (s.teams.get(r.teamId)?.riders.length ?? 0) <= 8) return `${s.teams.get(r.teamId)?.name} heeft minimaal 8 renners nodig en laat niemand meer gaan`;
  return null;
}
/** Wat de huidige ploeg minstens wil zien */
export const buyAsk = (s: Season, id: number) => isReleased(s, id) ? 0 : Math.round(marketValue(s, id, true) * 1.1 / 1000) * 1000;
export const buySalaryAsk = (s: Season, id: number) => Math.round(Math.max(askingSalary(s, id) * (isReleased(s, id) ? 1.15 : 1.05), (riderRow(s, id).salary ?? 0) * (isReleased(s, id) ? 0.55 : 1)) / 500) * 500;

export function decideBuy(s: Season, o: any): { ok: boolean; msg: string; counter?: number } {
  const r = s.riders.get(o.rider_id)!; const from = s.teams.get(r.teamId);
  if (r.teamId === s.focus) return { ok: false, msg: `${r.name} rijdt al voor jullie` };
  if (r.teamClass !== 'CT' && !isReleased(s, o.rider_id)) return { ok: false, msg: `${from?.name} laat ${r.name} niet meer gaan` };
  if (rosterCount(s) >= ROSTER_MAX) return { ok: false, msg: `je selectie zit vol (maximaal ${ROSTER_MAX} renners)` };
  const no = willing(s, o.rider_id); if (no) return { ok: false, msg: `${r.name} ${no}` };
  const R = rng(hashSeed(`${s.seed}-koop-${o.id}`));
  const need = buyAsk(s, o.rider_id) * R.range(0.92, 1.08);
  if (o.fee < need * 0.85) return { ok: false, msg: `${from?.name} vindt ${eur(o.fee)} veel te weinig voor ${r.name}` };
  if (o.fee < need) return { ok: false, msg: `${from?.name} wil ${r.name} wel laten gaan voor ± ${eur(Math.round(need / 1000) * 1000)}`, counter: Math.round(need / 1000) * 1000 };
  const ask = buySalaryAsk(s, o.rider_id) * clauseFactor(s, o.rider_id, o.clause);
  if (o.salary < ask * 0.8) return { ok: false, msg: `${r.name} vindt ${eur(o.salary)} per jaar veel te weinig` };
  if (o.salary < ask * 0.95) return { ok: false, msg: `${from?.name} gaat akkoord, maar ${r.name} vraagt ± ${eur(Math.round(ask / 500) * 500)} per jaar`, counter: Math.round(ask / 500) * 500 };
  const fromName = from?.name ?? '';
  moveRider(s, o.rider_id, s.focus!, o.salary, o.until);
  if (o.fee) book(s.db, s.date, 'transfer', -o.fee, `Afkoopsom ${r.name} (van ${fromName})`);
  book(s.db, s.date, 'zaakwaarnemer', -o.salary * AGENT_PCT, `Zaakwaarnemer ${r.name} (5% van het eerste jaarsalaris)`);
  if (o.clause) s.db.prepare('INSERT OR REPLACE INTO buyout_clause (rider_id, amount) VALUES (?, ?)').run(o.rider_id, o.clause);
  s.db.prepare('DELETE FROM released WHERE rider_id = ?').run(o.rider_id);
  s.message('contract', `${r.name} komt over van ${fromName}`, `${o.fee ? `Afkoopsom ${eur(o.fee)}. ` : ''}Contract t/m ${o.until}, ${eur(o.salary)} per jaar. Hij kan meteen voor jullie koersen.`, `renner:${o.rider_id}`);
  return { ok: true, msg: `${r.name} komt over!` };
}

// ------------------------------------------------ beloften (Italiaanse clubs)
const FIRST = ['Alessandro', 'Andrea', 'Lorenzo', 'Matteo', 'Riccardo', 'Tommaso', 'Leonardo', 'Francesco', 'Davide', 'Gabriele', 'Federico', 'Marco', 'Luca', 'Simone', 'Nicolò', 'Pietro', 'Edoardo', 'Filippo', 'Giovanni', 'Samuele', 'Stefano', 'Mattia', 'Elia', 'Jacopo', 'Cristian', 'Emanuele', 'Alberto', 'Michele', 'Giacomo', 'Daniele'];
const LAST = ['Bianchi', 'Colombo', 'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo', 'Conti', 'De Luca', 'Mancini', 'Costa', 'Giordano', 'Rizzo', 'Lombardi', 'Moretti', 'Barbieri', 'Fontana', 'Santoro', 'Mariani', 'Rinaldi', 'Caruso', 'Ferrara', 'Galli', 'Martini', 'Leone', 'Longo', 'Gentile', 'Martinelli', 'Vitale', 'Serra', 'Coppola', 'De Santis', 'Marchetti', 'Parisi', 'Villa', 'Cattaneo', 'Ferri', 'Fabbri', 'Pellegrini', 'Bellini', 'Basile', 'Grasso', 'Testa', 'Sala', 'Donati', 'Zanetti', 'Benedetti', 'Riva', 'Sartori', 'Bortolin'];
const CLUBS = ['GS Valle del Serio', 'UC Pedale Lagunare', 'Team Colli Euganei', 'SC Alta Brianza', 'Velo Club Appennino', 'GS Pianura Padana', 'UC Monte Amiata', 'Team Riviera dei Fiori', 'SC Val di Non', 'Ciclistica Sannita', 'GS Laghi Lombardi', 'Team Etna Sport'];
const PROFILES: Record<string, Partial<Record<string, number>>> = {
  klimmer: { mountain: 9, gc: 6, hill: 4, sprint: -8, cobble: -6, flat: -3 },
  sprinter: { sprint: 10, leadout: 7, flat: 4, mountain: -10, gc: -8, hill: -2 },
  tijdrijder: { tt_long: 9, tt_short: 8, prologue: 6, flat: 3, sprint: -4, mountain: -3 },
  klassiek: { cobble: 8, oneday: 7, flat: 4, mountain: -6, gc: -5 },
  puncheur: { hill: 9, oneday: 5, sprint: 2, gc: -2, cobble: -2 },
  allround: { gc: 3, hill: 2, mountain: 2, tt_long: 1 },
};
const KEYS = ['flat', 'cobble', 'hill', 'mountain', 'sprint', 'leadout', 'tt_long', 'tt_short', 'prologue', 'gc', 'oneday'];
const slug = (x: string) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Maakt de pool van clubrenners als die nog ontbreekt. Echte data uit data/beloften.json heeft voorrang. */
export function ensureProspects(db: DatabaseSync, seed: number) {
  if (db.prepare("SELECT 1 FROM teams WHERE class = 'CLUB'").get()) return;
  const R = rng(hashSeed(`${seed}-beloften`));
  const file = path.join(import.meta.dirname, '../../data/beloften.json');
  type P = { name: string; club: string; nation?: string; born?: number; type?: string; avg?: number; potential?: number };
  let list: P[] = [];
  if (fs.existsSync(file)) { try { list = JSON.parse(fs.readFileSync(file, 'utf8')).riders ?? []; } catch { list = []; } }
  if (!list.length) {
    const used = new Set<string>();
    for (const club of CLUBS) for (let i = 0; i < 10; i++) {
      let name = ''; do name = `${R.pick(FIRST)} ${R.pick(LAST)}`; while (used.has(name)); used.add(name);
      list.push({ name, club, born: 2008 - R.int(0, 4) });
    }
  }
  let id = (db.prepare('SELECT COALESCE(max(id), 0) m FROM riders').get() as any).m + 1;
  const insT = db.prepare("INSERT OR IGNORE INTO teams (id, name, class, country, src_slug) VALUES (?, ?, 'CLUB', 'it', NULL)");
  const insR = db.prepare(`INSERT INTO riders (id, src_slug, first_name, last_name, full_name, nation, birthdate, team_id, contract_until, contract_known, src_points,
    ${KEYS.join(', ')}, average, rating_source, aggression, positioning, recovery, crash_risk, potential, salary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${Y()}, 1, 0, ${KEYS.map(() => '?').join(', ')}, ?, 'club', ?, ?, ?, ?, ?, 0)`);
  const insS = db.prepare("INSERT OR IGNORE INTO rider_state (rider_id, form_base, fatigue, race_days, target_days, leader, peaks, program) VALUES (?, 1, 0, 0, 40, 0, '[]', '[]')");
  for (const p of list) {
    const clubId = 'club-' + slug(p.club);
    insT.run(clubId, p.club);
    const born = p.born ?? 2008 - R.int(0, 4);
    const age = Y() - born;
    const type = p.type && PROFILES[p.type] ? p.type : R.pick(Object.keys(PROFILES));
    const talent = R.next();
    const avg = p.avg ?? clamp(Math.round(40 + (age - 18) * 2.2 + R.normal(0, 3.5) + (talent > 0.92 ? 4 : 0)), 34, 57);
    const pot = p.potential ?? clamp(Math.round(avg + (24 - age) * R.range(1.5, 4.2) + (talent > 0.92 ? R.int(6, 12) : talent > 0.7 ? R.int(2, 6) : 0)), avg + 2, 82);
    const prof = PROFILES[type];
    const vals = KEYS.map(k => clamp(Math.round(avg - 3 + (prof[k] ?? 0) + R.normal(0, 2.5)), 20, 80));
    const [first, ...rest] = p.name.split(' ');
    insR.run(id, `belofte/${slug(p.name)}-${id}`, first, rest.join(' '), p.name, (p.nation ?? 'it').toUpperCase() === 'IT' ? 'it' : (p.nation ?? 'it').toLowerCase(),
      `${born}-${String(R.int(1, 12)).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`, clubId,
      ...vals, avg, R.int(40, 80), R.int(30, 70), R.int(40, 75), R.int(30, 60), pot);
    insS.run(id);
    id++;
  }
}

export const isKnownProspect = (s: Season, id: number) => !!s.db.prepare('SELECT 1 FROM prospect_known WHERE rider_id = ?').get(id);

/** Scoutopdracht "beloften zoeken": tipt 6 clubrenners die je nog niet kende */
export function prospectTip(s: Season, type: string | undefined, scoutQ: number, seed: string) {
  const R = rng(hashSeed(seed));
  const keys = type ? TYPES[type]?.[1] ?? [] : [];
  const rows = s.db.prepare(`SELECT r.* FROM riders r JOIN teams t ON t.id = r.team_id WHERE t.class = 'CLUB' AND r.id NOT IN (SELECT rider_id FROM prospect_known)`).all() as any[];
  const ids = rows.map(r => ({ id: r.id as number, v: (keys.length ? Math.max(...keys.map(k => r[k])) : r.average) * 0.4 + r.potential * 0.6 + R.normal(0, 8 - scoutQ / 15) }))
    .sort((a, b) => b.v - a.v).slice(0, 6).map(x => x.id);
  const ins = s.db.prepare('INSERT OR IGNORE INTO prospect_known (rider_id, date) VALUES (?, ?)');
  for (const id of ids) ins.run(id, s.date);
  return ids;
}

// ------------------------------------------------ stagiaires
export function stageBlocked(s: Season, id: number): string | null {
  const r = s.riders.get(id); if (!r) return 'onbekende renner';
  if (r.teamClass !== 'CLUB') return 'alleen clubrenners (beloften zonder UCI-ploeg) kunnen stagiaire worden';
  if (s.date < stageFrom()) return 'stagiaires mogen pas vanaf 1 augustus meerijden';
  if (r.age > 23) return 'stagiaires zijn beloften (t/m 23 jaar)';
  if (mk(s).stag.size >= STAGE_MAX) return `je hebt al ${STAGE_MAX} stagiaires (UCI-maximum voor Continental-ploegen)`;
  if (!isKnownProspect(s, id)) return 'laat je scout eerst Italiaanse clubs afzoeken';
  return null;
}
export function takeStagiaire(s: Season, id: number) {
  const no = stageBlocked(s, id); if (no) return no;
  const r = s.riders.get(id)!; const club = r.teamId; const clubName = r.teamName;
  s.db.prepare('INSERT OR REPLACE INTO stagiaires (rider_id, club_id, since) VALUES (?, ?, ?)').run(id, club, s.date);
  moveRider(s, id, s.focus!, 0, Y());
  s.db.prepare('INSERT OR REPLACE INTO scout_known (rider_id, date) VALUES (?, ?)').run(id, s.date);
  clearScoutCache(s);
  const st = s.state.get(id); if (st) st.target_days = 12;
  book(s.db, s.date, 'stagiaire', -1500, `Onkostenvergoeding stagiaire ${r.name}`);
  s.message('contract', `${r.name} rijdt mee als stagiaire`, `${r.name} (${clubName}) mag tot het eind van het seizoen meerijden in .1- en .2-koersen. Zijn ratings zijn nu exact bekend. Bevalt hij, bied hem dan een neoprofcontract aan (op zijn pagina, tab Contract).`, `renner:${id}`);
  return null;
}

// ------------------------------------------------ grotere ploegen vragen jouw talenten als stagiaire
function stageRequests(s: Season, date: string) {
  // verlopen verzoeken
  for (const q of s.db.prepare("SELECT * FROM stage_away WHERE status = 'gevraagd' AND asked < ?").all(addDays(date, -7)) as any[]) {
    s.db.prepare("UPDATE stage_away SET status = 'verlopen' WHERE rider_id = ?").run(q.rider_id);
  }
  if (date < stageFrom() || date > D('09-15') || new Date(date + 'T12:00:00Z').getUTCDay() !== 1) return;
  if ((s.db.prepare('SELECT count(*) n FROM stage_away').get() as any).n >= 2) return;
  const R = rng(hashSeed(`${s.seed}-stagevraag-${date}`));
  const bigger = [...s.teams.values()].filter(t => t.class === 'WT' || t.class === 'PRT');
  for (const id of s.teams.get(s.focus!)!.riders) {
    const r = s.riders.get(id)!; const row = riderRow(s, id);
    if (r.age > 23 || isStagiaire(s, id) || s.db.prepare('SELECT 1 FROM stage_away WHERE rider_id = ?').get(id)) continue;
    if (row.potential < 68 && row.average < 57) continue;
    if (R.next() > 0.12 + Math.max(0, row.potential - 70) * 0.01) continue;
    const team = R.pick(row.potential >= 75 ? bigger : bigger.filter(t => t.class === 'PRT'));
    const from = addDays(date, 10); const to = addDays(from, 35);
    s.db.prepare("INSERT INTO stage_away (rider_id, team_id, from_date, to_date, asked, status) VALUES (?, ?, ?, ?, ?, 'gevraagd')").run(id, team.id, from, to, date);
    s.message('transfer', `${team.name} wil ${r.name} als stagiaire`, `${team.name} wil ${r.name} van ${nlD(from)} tot ${nlD(to)} laten meerijden als stagiaire. Goed voor zijn ontwikkeling en voor jullie naam, maar hij mist dan jullie koersen, en ze leren hem goed kennen. Beslis vóór ${nlD(addDays(date, 7))} op zijn pagina.`, `renner:${id}`);
    break;
  }
}
export const stageRequest = (s: Season, id: number) => s.db.prepare('SELECT * FROM stage_away WHERE rider_id = ?').get(id) as any;
export function answerStageRequest(s: Season, id: number, yes: boolean) {
  const q = s.db.prepare("SELECT * FROM stage_away WHERE rider_id = ? AND status = 'gevraagd'").get(id) as any;
  if (!q) return 'verzoek niet (meer) geldig';
  s.db.prepare('UPDATE stage_away SET status = ? WHERE rider_id = ?').run(yes ? 'akkoord' : 'geweigerd', id);
  (s as any)._mk = null;
  const r = s.riders.get(id)!; const team = s.teams.get(q.team_id)!;
  if (yes) {
    s.db.prepare('DELETE FROM player_selection WHERE rider_id = ? AND race_id IN (SELECT id FROM races WHERE end_date >= ? AND start_date <= ?)').run(id, q.from_date, q.to_date);
    s.message('transfer', `${r.name} op stage bij ${team.name}`, `Van ${nlD(q.from_date)} tot ${nlD(q.to_date)} rijdt hij voor ${team.name}. Dat is goed voor jullie aanzien en zijn ontwikkeling.`, `renner:${id}`);
  } else {
    const st = s.state.get(id); if (st) st.form_base = Math.max(0.94, st.form_base - 0.01);
  }
  return null;
}
/** Bonus voor het aanzien: renners die bij een grotere ploeg op stage mochten */
export const stageRepBonus = (s: Season) => Math.min(6, 3 * (s.db.prepare("SELECT count(*) n FROM stage_away WHERE status = 'akkoord'").get() as any).n);
/** Ontwikkelingsfactor: stagiaires bij jou en eigen renners op stage bij een grotere ploeg groeien sneller */
export function devBoost(s: Season, id: number, date: string) {
  const m = mk(s);
  if (m.stag.has(id)) return 1.3;
  const a = m.away.get(id); if (a && a.from <= date && addDays(a.to, 31) >= date) return 1.3;
  return 1;
}

// ------------------------------------------------ v0.11.2: de klok stopt bij transferzaken
import { delegationMode } from './economy.ts';
import { staffStop } from './staffcontract.ts';
/** Reden om de klok op dag d te stoppen (bericht voor de speler), of null */
export function transferStop(s: Season, d: string): string | null {
  const prev = addDays(d, -1);
  const name = (id: number) => s.riders.get(id)?.name ?? '?';
  const team = (id: string) => s.teams.get(id)?.name ?? '?';
  // antwoord op jouw eigen aanbod (altijd)
  const ans = s.db.prepare("SELECT * FROM contract_offers WHERE decide = ? AND status != 'bedenktijd' LIMIT 1").get(prev) as any;
  if (ans) return `melding:${name(ans.rider_id)} heeft gereageerd op je ${ans.kind === 'koop' ? 'overnamebod' : 'aanbod'}: ${ans.status}${ans.answer ? ` – ${String(ans.answer).replace(/[.!]$/, '')}` : ''}.`;
  const sf = staffStop(s, d); if (sf) return sf;
  const br = s.db.prepare("SELECT * FROM board_requests WHERE answered = ? LIMIT 1").get(prev) as any;
  if (br) return `melding:Het bestuur heeft gereageerd op je verzoek om meer salarisruimte.`;
  if (delegationMode(s.db, 'contracten') === 'automatisch') return null;
  const nb = s.db.prepare("SELECT * FROM transfer_bids WHERE status = 'open' AND made = ? LIMIT 1").get(prev) as any;
  if (nb) return `melding:${nb.fee ? `${team(nb.team_id)} doet een bod van € ${nb.fee.toLocaleString('nl-NL')} op ${name(nb.rider_id)}` : `${team(nb.team_id)} wil ${name(nb.rider_id)} voor ${NY()} (zijn contract loopt af)`}. Reageer vóór ${nlD(nb.expires)}.`;
  const sq = s.db.prepare("SELECT * FROM stage_away WHERE status = 'gevraagd' AND asked = ? LIMIT 1").get(prev) as any;
  if (sq) return `melding:${team(sq.team_id)} wil ${name(sq.rider_id)} als stagiaire. Beslis vóór ${nlD(addDays(sq.asked, 7))}.`;
  const db2 = s.db.prepare("SELECT * FROM transfer_bids WHERE status = 'open' AND expires = ? LIMIT 1").get(d) as any;
  if (db2) return `melding:Vandaag is de laatste dag om te reageren op ${db2.fee ? `het bod van ${team(db2.team_id)} op ${name(db2.rider_id)}` : `de interesse van ${team(db2.team_id)} in ${name(db2.rider_id)} (verlengen?)`}.`;
  const ds = s.db.prepare("SELECT * FROM stage_away WHERE status = 'gevraagd' AND asked = ? LIMIT 1").get(addDays(d, -7)) as any;
  if (ds) return `melding:Vandaag is de laatste dag om te beslissen over het stageverzoek van ${team(ds.team_id)} voor ${name(ds.rider_id)}.`;
  return null;
}
/** Gedelegeerd: de ploegleider handelt biedingen en stageverzoeken zelf af */
export function autoContracts(s: Season) {
  if (delegationMode(s.db, 'contracten') !== 'automatisch') return;
  for (const b of s.db.prepare("SELECT * FROM transfer_bids WHERE status = 'open' AND fee > 0").all() as any[]) {
    const sell = b.fee >= marketValue(s, b.rider_id, !!b.direct) * 1.15;
    answerBidLazy(s, b.id, sell);
    s.message('transfer', `Ploegleider: bod op ${s.riders.get(b.rider_id)?.name} ${sell ? 'geaccepteerd' : 'geweigerd'}`, sell ? `Het bod van € ${b.fee.toLocaleString('nl-NL')} lag ruim boven zijn marktwaarde.` : 'Het bod was niet hoog genoeg.', `renner:${b.rider_id}`);
  }
  for (const q of s.db.prepare("SELECT * FROM stage_away WHERE status = 'gevraagd'").all() as any[]) answerStageRequest(s, q.rider_id, true);
}
let answerBidLazy: (s: Season, id: number, sell: boolean) => unknown = () => null;
export const setAnswerBid = (f: typeof answerBidLazy) => { answerBidLazy = f; };

// ------------------------------------------------ v0.11.2: contracten en overnames voor 2028

/** Datum waarop een renner met aflopend contract elders tekent (betere renners eerder); null = blijft zonder ploeg */
export function signsElsewhereOn(s: Season, id: number): string | null {
  const r = s.riders.get(id); if (!r) return null;
  const R = rng(hashSeed(`${s.seed}-elders-${id}`));
  if (r.avg < 48 && R.next() < 0.6) return null;
  const days = Math.round(clamp((76 - r.avg) * 3.2 + R.range(-15, 45), 0, 150));
  return addDays(transferDate(), days);
}
const transferDate = () => D('08-01');
export const isIncoming = (s: Season, id: number) => s.db.prepare('SELECT * FROM incoming WHERE rider_id = ?').get(id) as any;
/** Aantal renners in de selectie van 2028 (blijvers + aanwinsten + openstaande aanbiedingen voor 2028) */
export function rosterNext(s: Season) {
  const team = s.teams.get(s.focus!)!;
  let n = 0;
  for (const id of team.riders) {
    if (isStagiaire(s, id) && !s.db.prepare('SELECT 1 FROM contract_next WHERE rider_id = ?').get(id)) continue;
    if (s.db.prepare('SELECT 1 FROM leaving WHERE rider_id = ?').get(id)) continue;
    const row = riderRow(s, id);
    if ((row.contract_until ?? Y()) >= NY() || s.db.prepare('SELECT 1 FROM contract_next WHERE rider_id = ?').get(id)) n++;
  }
  n += (s.db.prepare('SELECT count(*) n FROM incoming').get() as any).n;
  n += (s.db.prepare(`SELECT count(*) n FROM contract_offers WHERE status = 'bedenktijd' AND (kind = 'volgend' OR (kind IN ('vrij', 'koop') AND until >= ${NY()}))`).get() as any).n;
  return n;
}
/** Kan de speler deze renner (van een andere ploeg) nu contracteren voor 2028? null = ja */
export function nextBlocked(s: Season, id: number): string | null {
  const r = s.riders.get(id); if (!r) return 'onbekende renner';
  if (r.teamId === s.focus) return 'dit is je eigen renner';
  if (r.teamClass === 'LOC') return 'renners van lokale en nationale selecties rijden niet als prof';
  if (r.teamClass === 'CLUB' || r.teamClass === 'FA') return 'gebruik een gewoon contract of een stage';
  if (s.date < transferDate()) return 'contracten voor volgend seizoen mogen vanaf 1 augustus worden aangekondigd';
  if (isIncoming(s, id)) return `hij komt al naar jullie in ${NY()}`;
  const row = riderRow(s, id);
  const pm = pendingFor(s, id); if (pm) return pm.team_id === r.teamId ? `hij heeft al verlengd bij ${s.teams.get(pm.team_id)?.name}` : `hij heeft voor ${NY()} al getekend bij ${s.teams.get(pm.team_id)?.name}`;
  if (rosterNext(s) >= ROSTER_MAX) return `je selectie voor ${NY()} zit vol (maximaal ${ROSTER_MAX}, openstaande aanbiedingen meegeteld)`;
  return null;
}
/** Afkoopsom voor volgend seizoen (0 bij aflopend contract) */
export const nextFee = (s: Season, id: number) => (riderRow(s, id).contract_until ?? Y()) <= Y() ? 0 : Math.round(marketValue(s, id) * 1.05 / 1000) * 1000;
export function nextSalaryAsk(s: Season, id: number) {
  const r = s.riders.get(id)!; const row = riderRow(s, id);
  const keep = r.teamClass === 'WT' ? 0.6 : r.teamClass === 'PRT' ? 0.8 : 1;
  return Math.round(Math.max(askingSalary(s, id), (row.salary ?? 0) * keep) / 500) * 500;
}
export function decideNext(s: Season, o: any): { ok: boolean; msg: string; counter?: number } {
  const r = s.riders.get(o.rider_id)!; const from = s.teams.get(r.teamId);
  const row = riderRow(s, o.rider_id);
  const expiring = (row.contract_until ?? Y()) <= Y();
  if (pendingFor(s, o.rider_id)) return { ok: false, msg: `${r.name} had al getekend voor ${NY()}` };
  const no = willing(s, o.rider_id); if (no) return { ok: false, msg: `${r.name} ${no}` };
  const R = rng(hashSeed(`${s.seed}-volgend-${o.id}`));
  if (!expiring) {
    const need = nextFee(s, o.rider_id) * R.range(0.92, 1.08);
    if (o.fee < need * 0.85) return { ok: false, msg: `${from?.name} vindt ${eur(o.fee)} veel te weinig om ${r.name} na dit seizoen te laten gaan` };
    if (o.fee < need) return { ok: false, msg: `${from?.name} wil ${r.name} na dit seizoen laten gaan voor ± ${eur(Math.round(need / 1000) * 1000)}`, counter: Math.round(need / 1000) * 1000 };
  }
  const ask = nextSalaryAsk(s, o.rider_id) * clauseFactor(s, o.rider_id, o.clause) * (expiring && s.date > D('10-01') ? 0.95 : 1);
  if (o.salary < ask * 0.8) return { ok: false, msg: `${r.name} vindt ${eur(o.salary)} per jaar veel te weinig` };
  if (o.salary < ask * 0.95) return { ok: false, msg: `${r.name} wil wel komen, maar vraagt ± ${eur(Math.round(ask / 500) * 500)} per jaar`, counter: Math.round(ask / 500) * 500 };
  s.db.prepare('INSERT OR REPLACE INTO incoming (rider_id, from_team, salary, until, fee, signed) VALUES (?, ?, ?, ?, ?, ?)').run(o.rider_id, r.teamId, o.salary, o.until, o.fee || 0, s.date);
  if (o.clause) s.db.prepare('INSERT OR REPLACE INTO buyout_clause (rider_id, amount) VALUES (?, ?)').run(o.rider_id, o.clause);
  if (o.fee) book(s.db, s.date, 'transfer', -o.fee, `Afkoopsom ${r.name} (van ${from?.name}, overstap per 1 januari)`);
  book(s.db, s.date, 'zaakwaarnemer', -o.salary * AGENT_PCT, `Zaakwaarnemer ${r.name} (5% van het eerste jaarsalaris)`);
  s.message('contract', `${r.name} tekent voor ${NY()}`, `${r.name} komt per 1 januari ${NY()} over van ${from?.name}${o.fee ? ` (afkoopsom ${eur(o.fee)})` : ' (geen afkoopsom: zijn contract loopt af)'}. Contract t/m ${o.until}, ${eur(o.salary)} per jaar. Tot die tijd rijdt hij voor ${from?.name}.`, `renner:${o.rider_id}`);
  return { ok: true, msg: `${r.name} tekent voor ${NY()}!` };
}


// ------------------------------------------------ v0.13.2: 'elders getekend' wordt echt vastgelegd
/** Getekend voor volgend seizoen (nieuwe ploeg of verlenging bij de huidige), of null */
export function pendingFor(s: Season, id: number): { team_id: string; salary: number; until: number } | null {
  return (s.db.prepare('SELECT team_id, salary, until FROM pending_moves WHERE rider_id = ?').get(id) as any) ?? null;
}
const NEXT_MAX: Record<string, number> = { WT: 30, PRT: 26, CT: 16 };
/** Dagelijks vanaf 1 augustus: renners met een aflopend contract (niet van jou) tekenen op hun tekendatum, bij hun ploeg of elders */
export function elsewhereDaily(s: Season, d: string) {
  if (d < transferDate()) return;
  const rows = s.db.prepare(`SELECT r.id, r.team_id, r.average, r.birthdate, t.class cls FROM riders r JOIN teams t ON t.id = r.team_id
    WHERE t.class IN ('WT', 'PRT', 'CT') AND r.contract_until IS NOT NULL AND r.contract_until <= ? AND r.team_id != ?
      AND r.id NOT IN (SELECT rider_id FROM pending_moves) AND r.id NOT IN (SELECT rider_id FROM incoming) AND r.id NOT IN (SELECT rider_id FROM leaving)`).all(Y(), s.focus ?? '') as any[];
  if (!rows.length) return;
  let next = null as Map<string, number> | null;
  const nextCount = () => next ??= new Map((s.db.prepare(`SELECT team_id, count(*) n FROM (SELECT team_id FROM riders WHERE contract_until >= ${NY()} AND team_id IS NOT NULL UNION ALL SELECT team_id FROM pending_moves) GROUP BY team_id`).all() as any[]).map(x => [x.team_id, x.n]));
  const teamAvg = (id: string) => s.teams.get(id)?.strength || 50;
  for (const r of rows) {
    const on = signsElsewhereOn(s, r.id); if (!on || on > d) continue;
    const R = rng(hashSeed(`${s.seed}-tekent-${r.id}-${Y()}`));
    const age = s.riders.get(r.id)?.age ?? 27;
    const mates = s.teams.get(r.team_id)?.riders.map(x => s.riders.get(x)?.avg ?? 0).sort((a, b) => b - a) ?? [];
    const median = mates[Math.floor(mates.length / 2)] ?? r.average;
    const stay = R.next() < (age >= 34 ? 0.3 : r.average >= median - 4 ? 0.6 : 0.35);
    let team = r.team_id as string;
    if (!stay) {
      const want = r.average >= 64 ? ['WT', 'PRT'] : r.average >= 52 ? ['PRT', 'CT', 'WT'] : ['CT'];
      const cand = [...s.teams.values()].filter(t => want.includes(t.class) && t.id !== r.team_id && t.id !== s.focus && (nextCount().get(t.id) ?? 0) < (NEXT_MAX[t.class] ?? 16))
        .map(t => ({ t, w: Math.exp(-Math.abs(teamAvg(t.id) - r.average) / 6) * R.range(0.5, 1.5) * (t.class === want[0] ? 1.5 : 1) })).sort((a, b) => b.w - a.w);
      if (cand.length) team = cand[0].t.id;
    }
    const cls = s.teams.get(team)?.class ?? r.cls;
    s.db.prepare('INSERT OR REPLACE INTO pending_moves (rider_id, team_id, salary, until) VALUES (?, ?, ?, ?)').run(r.id, team, salaryFor(r.average, cls === 'WT' || cls === 'PRT' ? cls : 'CT', R, age), NY() + R.int(0, 2));
    if (next) next.set(team, (next.get(team) ?? 0) + 1);
    const mine = s.db.prepare("SELECT id, kind FROM contract_offers WHERE rider_id = ? AND status = 'bedenktijd'").get(r.id) as any;
    if (mine) {   // v0.13.3: jouw aanbod liep nog – hij kiest voor een ander, je hoort het meteen
      const nm = s.riders.get(r.id)?.name ?? '?', tn = s.teams.get(team)?.name ?? '?';
      const txt = team === r.team_id ? `heeft verlengd bij ${tn}` : `heeft voor ${NY()} gekozen voor ${tn}`;
      s.db.prepare("UPDATE contract_offers SET status = 'geweigerd', answer = ? WHERE id = ?").run(txt, mine.id);
      s.message('contract', `${nm} kiest voor ${tn}`, `${nm} ${txt}. Je aanbod vervalt.`, `renner:${r.id}`);
      s._answers.push(`${nm} ${txt}; je aanbod vervalt`);
    }
    if (s.db.prepare('SELECT 1 FROM shortlist WHERE rider_id = ?').get(r.id))
      s.message('scouting', `${s.riders.get(r.id)?.name} ${team === r.team_id ? 'verlengt bij ' + s.teams.get(team)?.name : 'tekent voor ' + NY() + ' bij ' + s.teams.get(team)?.name}`, `Een renner van je volglijst heeft voor ${NY()} getekend. Hij is niet meer beschikbaar.`, `renner:${r.id}`);
  }
}
