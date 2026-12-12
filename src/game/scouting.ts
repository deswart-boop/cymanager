/**
 * v0.6: scouten (per renner en per groep), shortlist, geschatte salarissen en vrije renners contracteren.
 */
import { rng, hashSeed, addDays, clamp, daysBetween } from '../import/util.ts';
import type { Season } from './season.ts';
import { staffQ, scoutWidth, isScouted, clearScoutCache, teamReputation, scoutView } from './economy.ts';
import { countryName } from './world.ts';
import { book } from './economy.ts';
import { marketValue, rosterCount, clauseFactor, decideBuy, buyBlocked, prospectTip, AGENT_PCT, nextBlocked, nextSalaryAsk, decideNext } from './market.ts';
import { boardBlocks } from './board.ts';
import { makeReport, latestReport, reportFresh } from './reports.ts';
import { Y, NY } from './year.ts';
import { salaryRoom } from './board.ts';

export const ROSTER_MAX = 16;   // UCI: Continental-ploegen maximaal 16 renners
export const TYPES: Record<string, [string, string[]]> = {
  klimmer: ['Klimmers', ['mountain', 'gc']], sprinter: ['Sprinters', ['sprint', 'leadout']], tijdrijder: ['Tijdrijders', ['tt_long', 'tt_short']],
  klassiek: ['Klassiekerrenners', ['cobble', 'oneday', 'hill']], puncheur: ['Puncheurs', ['hill', 'oneday']],
};
export interface GroupFilter { nation?: string; maxAge?: number; type?: string; free?: boolean }

const scouts = (s: Season) => s.db.prepare("SELECT * FROM staff WHERE team_id = ? AND role = 'scout' ORDER BY quality DESC").all(s.focus) as any[];
export const activeTasks = (s: Season) => s.db.prepare("SELECT * FROM scout_tasks WHERE status = 'bezig' ORDER BY end").all() as any[];
/** Elke scout kan 2 opdrachten tegelijk doen */
export function capacity(s: Season) { return { max: scouts(s).reduce((a, x) => a + (x.parttime ? 1 : 2), 0), used: activeTasks(s).length }; }

function freeScout(s: Season) {
  const busy = new Map<number, number>();
  for (const t of activeTasks(s)) busy.set(t.staff_id, (busy.get(t.staff_id) ?? 0) + 1);
  return scouts(s).find(x => (busy.get(x.id) ?? 0) < (x.parttime ? 1 : 2));
}

export function groupLabel(f: GroupFilter) {
  return [f.free ? 'Vrije renners' : null, f.type ? TYPES[f.type]?.[0] : 'Renners', f.nation ? `uit ${countryName(f.nation)}` : null, f.maxAge ? `t/m ${f.maxAge} jaar` : null].filter(Boolean).join(' ');
}

export function startRiderScout(s: Season, riderId: number) {
  const r = s.riders.get(riderId);
  if (!r) return 'onbekende renner';
  const rep = latestReport(s, riderId);
  if (r.teamId === s.focus ? reportFresh(s, rep) && daysBetween(rep.date, s.date) < 60 : isScouted(s, riderId) && reportFresh(s, rep)) return `${r.name} is onlangs nog gescout (rapport van ${nlD(rep.date)})`;
  if (s.db.prepare("SELECT 1 FROM scout_tasks WHERE status = 'bezig' AND kind = 'renner' AND target = ?").get(String(riderId))) return 'je scout is al met deze renner bezig';
  const sc = freeScout(s); if (!sc) return scouts(s).length ? 'je scouts zijn allemaal bezet (2 opdrachten per scout)' : 'je hebt geen scout in dienst';
  const days = Math.round((21 - sc.quality / 7) * (sc.parttime ? 1.5 : 1));
  s.db.prepare('INSERT INTO scout_tasks (kind, target, label, staff_id, start, end) VALUES (?, ?, ?, ?, ?, ?)').run('renner', String(riderId), r.name, sc.id, s.date, addDays(s.date, days));
  return null;
}

/** Italiaanse clubs afzoeken naar beloften (kandidaat-stagiaires) */
export function startProspectScout(s: Season, type?: string) {
  const sc = freeScout(s); if (!sc) return scouts(s).length ? 'je scouts zijn allemaal bezet (2 opdrachten per scout)' : 'je hebt geen scout in dienst';
  const days = Math.round((24 - sc.quality / 7) * (sc.parttime ? 1.5 : 1));
  s.db.prepare('INSERT INTO scout_tasks (kind, target, label, staff_id, start, end) VALUES (?, ?, ?, ?, ?, ?)').run('beloften', type ?? '', `Beloften in Italiaanse clubs${type ? ' – ' + TYPES[type]?.[0].toLowerCase() : ''}`, sc.id, s.date, addDays(s.date, days));
  return null;
}

export function startGroupScout(s: Season, f: GroupFilter) {
  const sc = freeScout(s); if (!sc) return scouts(s).length ? 'je scouts zijn allemaal bezet (2 opdrachten per scout)' : 'je hebt geen scout in dienst';
  const days = Math.round((30 - sc.quality / 7) * (sc.parttime ? 1.5 : 1));
  s.db.prepare('INSERT INTO scout_tasks (kind, target, label, staff_id, start, end) VALUES (?, ?, ?, ?, ?, ?)').run('groep', JSON.stringify(f), groupLabel(f), sc.id, s.date, addDays(s.date, days));
  return null;
}

/** Kandidaten voor een groepsopdracht: ploegen van WorldTour-niveau doen niet mee, die renners komen toch niet */
function groupCandidates(s: Season, f: GroupFilter, scoutQ: number, seed: string) {
  const R = rng(hashSeed(seed));
  const rows = s.db.prepare(`SELECT r.*, COALESCE(t.class, 'FA') cls FROM riders r LEFT JOIN teams t ON t.id = r.team_id WHERE (r.team_id IS NULL OR r.team_id != ?)`).all(s.focus) as any[];
  const keys = f.type ? TYPES[f.type]?.[1] ?? [] : [];
  return rows.filter(r => (!f.nation || r.nation === f.nation) && (!f.free || r.team_id == null) && r.cls !== 'WT' && r.cls !== 'CLUB' && r.cls !== 'LOC' && (!f.maxAge || (s.riders.get(r.id)?.age ?? 99) <= f.maxAge))
    .map(r => {
      const spec = keys.length ? Math.max(...keys.map(k => r[k])) : r.average;
      const age = s.riders.get(r.id)?.age ?? 30;
      const val = spec * 0.6 + r.potential * 0.4 + (age <= 23 ? 2 : 0) + R.normal(0, 9 - scoutQ / 15);   // scout kijkt niet perfect
      return { id: r.id as number, val };
    }).sort((a, b) => b.val - a.val).slice(0, 8).map(x => x.id);
}

export function scoutDaily(s: Season, date: string) {
  for (const t of s.db.prepare("SELECT * FROM scout_tasks WHERE status = 'bezig' AND end <= ?").all(date) as any[]) {
    const sc = s.db.prepare('SELECT * FROM staff WHERE id = ?').get(t.staff_id) as any;
    const q = sc?.quality ?? staffQ(s, 'scout');
    if (t.kind === 'renner') {
      const own = s.riders.get(+t.target)?.teamId === s.focus;
      if (!own) s.db.prepare('INSERT OR REPLACE INTO scout_known (rider_id, date) VALUES (?, ?)').run(+t.target, date);
      clearScoutCache(s);
      const rep = makeReport(s, +t.target, q, sc?.id ?? null);
      s.db.prepare("UPDATE scout_tasks SET status = 'klaar', result = ? WHERE id = ?").run(JSON.stringify([+t.target]), t.id);
      s.message('scout', `Scoutrapport: ${t.label}`, `${rep.text}${own ? '' : ' Zijn ratings zijn nu exact bekend.'}`, `renner:${t.target}`);
    } else if (t.kind === 'beloften') {
      const ids = prospectTip(s, t.target || undefined, q, `${s.seed}-beloften-${t.id}`);
      s.db.prepare("UPDATE scout_tasks SET status = 'klaar', result = ? WHERE id = ?").run(JSON.stringify(ids), t.id);
      s.message('scout', `Scoutrapport: ${t.label}`, ids.length ? `${sc?.name ?? 'Je scout'} zag ${ids.length} beloften bij Italiaanse clubs: ${ids.map(id => s.riders.get(id)?.name).join(', ')}. Vanaf 1 augustus kun je er twee als stagiaire nemen.` : `${sc?.name ?? 'Je scout'} vond geen nieuwe namen meer.`, `scout:${t.id}`);
    } else {
      const ids = groupCandidates(s, JSON.parse(t.target), q, `${s.seed}-groep-${t.id}`);
      s.db.prepare("UPDATE scout_tasks SET status = 'klaar', result = ? WHERE id = ?").run(JSON.stringify(ids), t.id);
      s.message('scout', `Scoutrapport: ${t.label}`, `${sc?.name ?? 'Je scout'} tipt ${ids.length} renners: ${ids.map(id => s.riders.get(id)?.name).join(', ')}.`, `scout:${t.id}`);
    }
  }
}

export const onShortlist = (s: Season, id: number) => !!s.db.prepare('SELECT 1 FROM shortlist WHERE rider_id = ?').get(id);
export function toggleShortlist(s: Season, id: number) {
  if (onShortlist(s, id)) s.db.prepare('DELETE FROM shortlist WHERE rider_id = ?').run(id);
  else s.db.prepare('INSERT INTO shortlist (rider_id, added) VALUES (?, ?)').run(id, s.date);
}

// ------------------------------------------------ salaris en contracten
export const riderRow = (s: Season, id: number) => s.db.prepare('SELECT r.*, COALESCE(t.class, \'FA\') cls FROM riders r LEFT JOIN teams t ON t.id = r.team_id WHERE r.id = ?').get(id) as any;
/** Salaris: exact voor je eigen renners, anders een schatting (smaller met betere scout of na scouten) */
export function salaryView(s: Season, id: number): { lo: number; hi: number; exact: boolean } {
  const row = riderRow(s, id); const v = row.team_id == null ? askingSalary(s, id) : row.salary;
  if (!s.manual || row.team_id === s.focus) return { lo: v, hi: v, exact: true };
  const pct = isScouted(s, id) ? 0.06 : scoutWidth(staffQ(s, 'scout')) * 0.03;
  const R = rng(hashSeed(`${s.seed}-sal-${id}`));
  const off = R.range(-pct, pct) * 0.5;
  const r1000 = (x: number) => Math.max(1000, Math.round(x / 1000) * 1000);
  return { lo: r1000(v * (1 - pct + Math.max(0, off))), hi: r1000(v * (1 + pct + Math.min(0, off))), exact: false };
}
/** Wat een vrije renner vraagt om bij een Continental-ploeg te tekenen */
export function askingSalary(s: Season, id: number) {
  const row = riderRow(s, id);
  const age = s.riders.get(id)?.age ?? 25;
  return clamp(Math.round(2500 * Math.exp((row.average - 35) / 9) * (age <= 22 ? 0.85 : 1) / 500) * 500, 2000, 40000);
}
/** Wil een (vrije) renner naar jouw ploeg? Toppers en grote talenten willen niet naar een Continental-ploeg. */
export function willing(s: Season, id: number): string | null {
  const i = interest(s, id); return i.level === 'nee' ? i.why : null;
}

/** v0.13.2 – staat deze renner open voor jouw ploeg? ja / misschien / nee, met de reden */
export function interest(s: Season, id: number): { level: 'ja' | 'misschien' | 'nee'; why: string } {
  const row = riderRow(s, id); const r = s.riders.get(id);
  if (!row || !r) return { level: 'nee', why: 'onbekende renner' };
  if (row.team_id === s.focus) return { level: 'ja', why: 'rijdt al voor jullie' };
  // v0.13.5: aanzien en salarisruimte één keer per speldag (de rennerslijst vraagt dit voor duizenden renners)
  let C = (s as any)._intC;
  if (!C || C.date !== s.date || Date.now() - C.t > 1500) {   // binnen één paginaverzoek niet steeds opnieuw
    const ck = s.date + '|' + (s.db.prepare("SELECT (SELECT COALESCE(max(id), 0) FROM contract_offers) || '-' || (SELECT count(*) FROM riders WHERE team_id = ?) || '-' || (SELECT count(*) FROM contract_next) || '-' || (SELECT count(*) FROM pending_moves) k").get(s.focus ?? '') as any).k;
    if (!C || C.k !== ck) C = { k: ck, rep: teamReputation(s), room: new Map<number, number>(), pend: new Map((s.db.prepare('SELECT rider_id, team_id FROM pending_moves').all() as any[]).map(x => [x.rider_id, x.team_id])) };
    C.date = s.date; C.t = Date.now(); (s as any)._intC = C;
  }
  const age = r.age; const rep = C.rep as number;
  if (age >= 38) return { level: 'nee', why: 'stopt met koersen' };
  if (row.average >= 66 + rep * 2) return { level: 'nee', why: 'is te goed voor een Continental-ploeg met jullie aanzien en wacht op een grotere ploeg' };
  if (age <= 24 && row.potential >= 78 + rep * 2) return { level: 'nee', why: 'is een groot talent en wil naar een ProTeam of WorldTeam' };
  const pmt = C.pend.get(id) as string | undefined; const pm = pmt ? { team_id: pmt } : null;
  if (pm) return { level: 'nee', why: pm.team_id === row.team_id ? `heeft al verlengd bij ${s.teams.get(pm.team_id)?.name}` : `heeft voor ${NY()} al getekend bij ${s.teams.get(pm.team_id)?.name}` };
  const cls = r.teamClass;
  if ((cls === 'WT' || cls === 'PRT') && age < 31 && row.average >= 56 + rep * 3) return { level: 'nee', why: 'rijdt liever bij een ProTeam of WorldTeam dan bij een Continental-ploeg' };
  const year = row.team_id ? NY() : Y();
  const room = C.room.get(year) ?? (C.room.set(year, salaryRoom(s, year).room), C.room.get(year));
  const ask = askingSalary(s, id);
  if (ask > Math.max(0, room) + 2000) return { level: 'misschien', why: `vraagt ± € ${(Math.round(ask / 500) * 500).toLocaleString('nl-NL')} per jaar; dat past nu niet in je salarisruimte voor ${year}` };
  if (cls === 'WT' || cls === 'PRT') return { level: 'misschien', why: 'zou afzakken naar een Continental-ploeg; alleen bij een goed aanbod' };
  return { level: 'ja', why: 'staat open voor een aanbod' };
}

function decideFree(s: Season, id: number, salary: number, until: number, clause?: number | null): { ok: boolean; msg: string; counter?: number } {
  const row = riderRow(s, id); const r = s.riders.get(id);
  if (!row || !r) return { ok: false, msg: 'onbekende renner' };
  if (row.team_id != null) return { ok: false, msg: `${r.name} heeft een contract bij een andere ploeg` };
  if (rosterCount(s) >= ROSTER_MAX) return { ok: false, msg: `je selectie zit vol (maximaal ${ROSTER_MAX} renners bij een Continental-ploeg)` };
  if (until < Y() || until > (NY() + 1)) return { ok: false, msg: `een contract loopt t/m ${Y()}, ${NY()} of ${NY() + 1}` };
  const no = willing(s, id); if (no) return { ok: false, msg: `${r.name} ${no}` };
  const ask = askingSalary(s, id) * (until === Y() ? 1.05 : 1) * clauseFactor(s, id, clause);   // een kort contract moet iets meer opleveren
  if (salary < ask * 0.8) return { ok: false, msg: `${r.name} vindt € ${salary.toLocaleString('nl-NL')} veel te weinig` };
  if (salary < ask * 0.95) return { ok: false, msg: `${r.name} wil wel praten, maar vraagt ± € ${(Math.round(ask / 500) * 500).toLocaleString('nl-NL')} per jaar`, counter: Math.round(ask / 500) * 500 };
  // tekenen
  const t = s.teams.get(s.focus!)!;
  s.db.prepare('UPDATE riders SET team_id = ?, salary = ?, contract_until = ?, contract_known = 1 WHERE id = ?').run(s.focus, salary, until, id);
  Object.assign(r, { teamId: s.focus!, teamName: t.name, teamClass: t.class });
  t.riders.push(id);
  const st = s.state.get(id);
  if (st) { st.program = []; st.leader = 0; st.target_days = 52; }
  s.db.prepare('DELETE FROM shortlist WHERE rider_id = ?').run(id);
  if (clause) s.db.prepare('INSERT OR REPLACE INTO buyout_clause (rider_id, amount) VALUES (?, ?)').run(id, clause);
  book(s.db, s.date, 'zaakwaarnemer', -salary * AGENT_PCT, `Zaakwaarnemer ${r.name} (5% van het eerste jaarsalaris)`);
  s.message('contract', `${r.name} tekent bij ${t.name}`, `Contract t/m ${until}, € ${salary.toLocaleString('nl-NL')} per jaar${clause ? `, afkoopclausule € ${clause.toLocaleString('nl-NL')}` : ''}. De zaakwaarnemer krijgt € ${Math.round(salary * AGENT_PCT).toLocaleString('nl-NL')}.`, `renner:${id}`);
  return { ok: true, msg: `${r.name} heeft getekend!` };
}

// ------------------------------------------------ contract verlengen (eigen renners)
export function seasonPerf(s: Season, id: number) {
  const pts = (s.db.prepare('SELECT COALESCE(sum(points),0) p FROM uci_points WHERE rider_id = ?').get(id) as any).p as number;
  const wins = (s.db.prepare("SELECT count(*) n FROM results WHERE rider_id = ? AND rank = 1 AND status = 'ok'").get(id) as any).n as number;
  return { pts, wins };
}
/** Wat een eigen renner vraagt voor een verlenging t/m `until` */
export function extensionAsk(s: Season, id: number, until: number) {
  const row = riderRow(s, id); const age = s.riders.get(id)?.age ?? 25; const st = s.state.get(id);
  const { pts, wins } = seasonPerf(s, id);
  let ask = askingSalary(s, id) * (1 + Math.min(0.6, pts / 400) + Math.min(0.3, wins * 0.06));
  const years = until - Y();
  if (age <= 24 && row.potential - row.average > 6) ask *= 1 + 0.08 * (years - 1);   // talent wil niet te lang vastliggen
  if (age >= 31) ask *= 1 - 0.03 * (years - 1);                                         // ouder: zekerheid is ook wat waard
  const expected = Math.max(1, (st?.target_days || 55) * (+s.date.slice(5, 7)) / 12);
  if (st && st.race_days < expected * 0.5) ask *= 1.1;                                  // weinig koersdagen gehad: minder gretig
  return Math.max(row.salary, Math.round(ask / 500) * 500);
}
export function extensionWilling(s: Season, id: number): string | null {
  const row = riderRow(s, id); const age = s.riders.get(id)?.age ?? 25; const rep = teamReputation(s);
  const ref = s.db.prepare('SELECT * FROM contract_refused WHERE rider_id = ?').get(id) as any;
  if (row.average >= 66 + rep * 2) return 'is te goed geworden voor een Continental-ploeg en wacht op een aanbod van een grotere ploeg';
  if (age <= 24 && row.potential >= 78 + rep * 2) return 'is een groot talent en wil de stap naar een ProTeam of WorldTeam zetten';
  if (age >= 38) return 'stopt na dit seizoen';
  if (ref && daysSince(ref.date, s.date) < 30) return 'wil er voorlopig niet meer over praten (probeer het over een paar weken opnieuw)';
  return null;
}
const daysSince = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 864e5;
function decideExtension(s: Season, id: number, salary: number, until: number, clause?: number | null): { ok: boolean; msg: string; counter?: number } {
  const row = riderRow(s, id); const r = s.riders.get(id);
  if (!row || !r || row.team_id !== s.focus) return { ok: false, msg: 'dit is geen renner van jouw ploeg' };
  if (until <= row.contract_until || until > (NY() + 2)) return { ok: false, msg: `kies een einddatum na ${row.contract_until} (uiterlijk ${NY() + 2})` };
  const no = extensionWilling(s, id);
  if (no) { s.db.prepare('INSERT OR REPLACE INTO contract_refused (rider_id, date, reason) VALUES (?, ?, ?)').run(id, s.date, no); return { ok: false, msg: `${r.name} ${no}` }; }
  const ask = Math.round(extensionAsk(s, id, until) * clauseFactor(s, id, clause) / 500) * 500;
  if (salary < ask * 0.8) { s.db.prepare('INSERT OR REPLACE INTO contract_refused (rider_id, date, reason) VALUES (?, ?, ?)').run(id, s.date, 'bod veel te laag'); return { ok: false, msg: `${r.name} voelt zich niet serieus genomen en wil er een paar weken niet over praten` }; }
  if (salary < ask * 0.95) return { ok: false, msg: `${r.name} wil wel verlengen, maar vraagt ± € ${ask.toLocaleString('nl-NL')} per jaar`, counter: ask };
  s.db.prepare('INSERT OR REPLACE INTO contract_next (rider_id, salary, until, signed) VALUES (?, ?, ?, ?)').run(id, salary, until, s.date);
  s.db.prepare('UPDATE riders SET contract_until = ? WHERE id = ?').run(until, id);
  s.db.prepare('DELETE FROM contract_refused WHERE rider_id = ?').run(id);
  if (clause) s.db.prepare('INSERT OR REPLACE INTO buyout_clause (rider_id, amount) VALUES (?, ?)').run(id, clause);
  s.message('contract', `${r.name} verlengt t/m ${until}`, `Nieuw salaris € ${salary.toLocaleString('nl-NL')} per jaar vanaf 1 januari ${NY()}; dit seizoen loopt het huidige contract door.`, `renner:${id}`);
  return { ok: true, msg: `${r.name} verlengt t/m ${until}!` };
}

// ------------------------------------------------ aanbiedingen met bedenktijd (3–10 dagen)
export const pendingOffer = (s: Season, id: number) => s.db.prepare("SELECT * FROM contract_offers WHERE rider_id = ? AND status = 'bedenktijd'").get(id) as any;
export const lastOffer = (s: Season, id: number) => s.db.prepare("SELECT * FROM contract_offers WHERE rider_id = ? ORDER BY id DESC LIMIT 1").get(id) as any;

function makeOffer(s: Season, id: number, kind: 'vrij' | 'verlenging' | 'koop' | 'volgend', salary: number, until: number, clause: number | null = null, fee = 0): { ok: boolean; msg: string } {
  const r = s.riders.get(id); const row = riderRow(s, id);
  if (!r || !row) return { ok: false, msg: 'onbekende renner' };
  if (pendingOffer(s, id)) return { ok: false, msg: `${r.name} denkt nog na over je vorige aanbod` };
  if (boardBlocks(s) && kind !== 'verlenging') return { ok: false, msg: 'het bestuur keurt geen nieuwe contracten goed zolang de salarissen boven het budget liggen en het zo ontevreden is' };
  // wat meteen duidelijk is, hoeft geen bedenktijd
  if (kind === 'volgend') {
    const no = nextBlocked(s, id); if (no) return { ok: false, msg: no };
    if (until < NY() || until > (NY() + 2)) return { ok: false, msg: `een contract voor volgend seizoen loopt t/m ${NY()}, ${NY() + 1} of ${NY() + 2}` };
    if (fee < 0) return { ok: false, msg: 'ongeldige afkoopsom' };
  } else if (kind === 'vrij') {
    if (row.team_id != null) return { ok: false, msg: `${r.name} heeft een contract bij een andere ploeg` };
    const pend = (s.db.prepare("SELECT count(*) n FROM contract_offers WHERE kind IN ('vrij', 'koop') AND status = 'bedenktijd'").get() as any).n;
    if (rosterCount(s) + pend >= ROSTER_MAX) return { ok: false, msg: `je selectie zit vol (maximaal ${ROSTER_MAX} renners, openstaande aanbiedingen meegeteld)` };
    if (until < Y() || until > (NY() + 1)) return { ok: false, msg: `een contract loopt t/m ${Y()}, ${NY()} of ${NY() + 1}` };
  } else if (kind === 'koop') {
    const no = buyBlocked(s, id); if (no) return { ok: false, msg: no };
    const pend = (s.db.prepare("SELECT count(*) n FROM contract_offers WHERE kind IN ('vrij', 'koop') AND status = 'bedenktijd'").get() as any).n;
    if (rosterCount(s) + pend >= ROSTER_MAX) return { ok: false, msg: `je selectie zit vol (maximaal ${ROSTER_MAX} renners, openstaande aanbiedingen meegeteld)` };
    if (until < Y() || until > (NY() + 1)) return { ok: false, msg: `een contract loopt t/m ${Y()}, ${NY()} of ${NY() + 1}` };
    if (fee < 0) return { ok: false, msg: 'ongeldige afkoopsom' };
  } else {
    if (row.team_id !== s.focus) return { ok: false, msg: 'dit is geen renner van jouw ploeg' };
    if (until <= row.contract_until || until > (NY() + 2)) return { ok: false, msg: `kies een einddatum na ${row.contract_until} (uiterlijk ${NY() + 2})` };
    if (s.db.prepare('SELECT 1 FROM leaving WHERE rider_id = ?').get(id)) return { ok: false, msg: `${r.name} vertrekt na dit seizoen al naar een andere ploeg` };
  }
  if (clause != null && clause < 1000) clause = null;
  const ask = (kind === 'vrij' || kind === 'koop' ? askingSalary(s, id) : kind === 'volgend' ? nextSalaryAsk(s, id) : extensionAsk(s, id, until)) * clauseFactor(s, id, clause);
  const clear = kind !== 'koop' && kind !== 'volgend' && (salary >= ask * 1.05 || salary < ask * 0.8);
  const R = rng(hashSeed(`${s.seed}-offer-${id}-${s.date}`));
  const days = clear ? R.int(2, 4) : R.int(4, 10);
  s.db.prepare('INSERT INTO contract_offers (rider_id, kind, salary, until, made, decide, clause, fee) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, kind, salary, until, s.date, addDays(s.date, days), clause, fee);
  return { ok: true, msg: kind === 'volgend' ? `Aanbod voor ${NY()} gedaan. ${fee ? `${s.teams.get(r.teamId)?.name} en ${r.name}` : r.name} laten het uiterlijk ${nlD(addDays(s.date, days))} weten.` : kind === 'koop' ? `Bod gedaan. ${s.teams.get(r.teamId)?.name} en ${r.name} laten het uiterlijk ${nlD(addDays(s.date, days))} weten.` : `Aanbod gedaan. ${r.name} denkt erover na en laat het uiterlijk ${nlD(addDays(s.date, days))} weten.` };
}
export const offerContract = (s: Season, id: number, salary: number, until: number, clause: number | null = null) => makeOffer(s, id, 'vrij', salary, until, clause);
export const offerExtension = (s: Season, id: number, salary: number, until: number, clause: number | null = null) => makeOffer(s, id, 'verlenging', salary, until, clause);
export const offerBuy = (s: Season, id: number, fee: number, salary: number, until: number, clause: number | null = null) => makeOffer(s, id, 'koop', salary, until, clause, fee);
export const offerNext = (s: Season, id: number, fee: number, salary: number, until: number, clause: number | null = null) => makeOffer(s, id, 'volgend', salary, until, clause, fee);
export function withdrawOffer(s: Season, id: number) { s.db.prepare("UPDATE contract_offers SET status = 'ingetrokken' WHERE rider_id = ? AND status = 'bedenktijd'").run(id); }

/** Dagelijks: renners die hun beslissing nemen */
export function decideOffers(s: Season, date: string) {
  for (const o of s.db.prepare("SELECT * FROM contract_offers WHERE status = 'bedenktijd' AND decide <= ?").all(date) as any[]) {
    const r = s.riders.get(o.rider_id); if (!r) continue;
    const res = o.kind === 'vrij' ? decideFree(s, o.rider_id, o.salary, o.until, o.clause) : o.kind === 'koop' ? decideBuy(s, o) : o.kind === 'volgend' ? decideNext(s, o) : decideExtension(s, o.rider_id, o.salary, o.until, o.clause);
    const status = res.ok ? 'getekend' : res.counter ? 'tegenbod' : 'geweigerd';
    s.db.prepare('UPDATE contract_offers SET status = ?, answer = ? WHERE id = ?').run(status, res.msg, o.id);
    if (!res.ok) s.message('contract', res.counter ? `${r.name} doet een tegenvoorstel` : `${r.name} zegt nee`, res.msg + (res.counter ? '. Doe een nieuw aanbod op zijn pagina.' : '.'), `renner:${o.rider_id}`);
    const what = o.kind === 'koop' ? 'je overnamebod' : o.kind === 'volgend' ? `je aanbod voor ${NY()}` : o.kind === 'verlenging' ? 'je verlengingsaanbod' : 'je aanbod';
    s._answers.push(res.ok ? `${r.name} heeft ${what} aangenomen: hij tekent` : res.counter ? `${r.name} doet een tegenvoorstel op ${what} (± € ${Math.round(res.counter).toLocaleString('nl-NL')})` : `${r.name} wijst ${what} af – ${String(res.msg).replace(/[.!]$/, '').replace(r.name + ' ', '')}`);
  }
}

// ------------------------------------------------ advies van de staf bij contracten
const TYPE_OF = (row: any) => Object.entries(TYPES).map(([k, [l, keys]]) => ({ k, l, v: Math.max(...keys.map(x => row[x])) })).sort((a, b) => b.v - a.v)[0];
/** Advies van ploegleider (eigen renner) of scout (vrije renner) */
export function contractAdvice(s: Season, id: number): { who: string; text: string; offer: number | null; verdict?: 'ja' | 'twijfel' | 'nee'; parts?: string[] } | null {
  if (!s.manual || !s.focus) return null;
  const row = riderRow(s, id); const r = s.riders.get(id); if (!row || !r) return null;
  const mine = row.team_id === s.focus;
  const staffRole = mine ? 'ploegleider' : 'scout';
  const adviser = s.db.prepare('SELECT name, quality FROM staff WHERE team_id = ? AND role = ? ORDER BY quality DESC LIMIT 1').get(s.focus, staffRole) as any
    ?? (mine ? null : s.db.prepare("SELECT name, quality FROM staff WHERE team_id = ? AND role = 'ploegleider' ORDER BY quality DESC LIMIT 1").get(s.focus) as any);
  if (!adviser) return null;
  const who = `${adviser.name} (${mine ? 'ploegleider' : s.db.prepare("SELECT 1 FROM staff WHERE team_id = ? AND role = 'scout'").get(s.focus) ? 'scout' : 'ploegleider'})`;
  // wat weet de adviseur? eigen renner exact; anders de schatting van de scout
  const sv = scoutView(s, id, 'average', row.average);
  const est = (sv.lo + sv.hi) / 2;
  const until = mine ? Math.min((NY() + 2), Math.max(row.contract_until + 1, NY())) : NY();
  const ask = mine ? extensionAsk(s, id, until) : askingSalary(s, id);
  // ploegniveau en behoefte
  const team = s.teams.get(s.focus)!;
  const mates = team.riders.filter(x => x !== id).map(x => riderRow(s, x));
  const teamAvg = mates.reduce((a, x) => a + x.average, 0) / Math.max(1, mates.length);
  const type = TYPE_OF(row);
  const sameType = mates.filter(x => TYPE_OF(x).k === type.k && x.average >= row.average - 3).length;
  // budget: rennersbudget van het bestuur t.o.v. huidige salarissen
  const k = JSON.parse((s.db.prepare("SELECT value FROM game WHERE key = 'contract'").get() as any).value);
  const budget = k.breakdown?.riders ?? 0;
  const pay = mates.reduce((a, x) => a + x.salary, 0);
  const room = budget - pay - (mine ? 0 : 0);
  const age = r.age;
  const parts: string[] = [];
  let verdict: 'ja' | 'twijfel' | 'nee' = 'ja';
  if (est >= teamAvg + 4) parts.push(`hij is een van de sterkere renners voor ons niveau`);
  else if (est < teamAvg - 4) { parts.push(`hij zit onder het niveau van de ploeg`); verdict = 'twijfel'; }
  if (!mine && age <= 23 && row.potential - row.average > 6) parts.push('hij kan nog flink groeien');
  if (age >= 33) { parts.push(`hij is ${age}: reken op achteruitgang`); if (verdict === 'ja') verdict = 'twijfel'; }
  if (sameType >= 3) { parts.push(`we hebben al ${sameType} ${type.l.toLowerCase()} van dit niveau`); verdict = verdict === 'ja' ? 'twijfel' : 'nee'; }
  else if (sameType === 0) parts.push(`zo'n ${type.l.replace(/s$/, '').toLowerCase()} hebben we nog niet`);
  if (!mine && room < ask) { parts.push(room <= 0 ? 'het rennersbudget van het bestuur is al op' : `het rennersbudget raakt op (nog € ${Math.round(room).toLocaleString('nl-NL')} ruimte)`); verdict = verdict === 'ja' ? 'twijfel' : 'nee'; }
  const unsure = !mine && !isScouted(s, id) && sv.hi - sv.lo > 10 ? ' Ik ken hem nog niet goed; laat hem eerst scouten.' : '';
  const offer = verdict === 'nee' ? null : Math.round(ask * (verdict === 'twijfel' ? 0.97 : 1) / 500) * 500;
  const doIt = mine ? 'Verlengen' : 'Tekenen', dont = mine ? 'Niet verlengen' : 'Niet tekenen';
  const head = verdict === 'ja' ? `${doIt}. Bied ± € ${offer!.toLocaleString('nl-NL')}${mine ? ` t/m ${until}` : ''}` : verdict === 'twijfel' ? `Twijfelgeval (${doIt.toLowerCase()}). Als je het doet: ± € ${offer!.toLocaleString('nl-NL')}, niet meer` : dont;
  return { who, text: `${head}: ${parts.join('; ') || 'past prima in de ploeg'}.${unsure}`, offer, verdict, parts };
}

const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
export const nlD = (d: string) => `${+d.slice(8)} ${MAANDEN[+d.slice(5, 7) - 1]}`;

/** v0.12.1 – advies bij een bod of bij interesse in een renner met aflopend contract. */
export function sellAdvice(s: Season, bid: { rider_id: number; fee: number; team_id: string }): { who: string; text: string } | null {
  const a = contractAdvice(s, bid.rider_id); if (!a) return null;
  const parts = a.parts ?? [];
  const why = parts.length ? `: ${parts.join('; ')}` : '';
  if (!bid.fee) {
    const text = a.verdict === 'nee' ? `Laat hem gaan${why}.` : a.verdict === 'ja' ? `Verlengen, anders zijn we hem kwijt${why}. Bied ± € ${a.offer!.toLocaleString('nl-NL')}.` : `Twijfelgeval${why}. Verleng alleen als hij in je plannen past (± € ${a.offer!.toLocaleString('nl-NL')}).`;
    return { who: a.who, text };
  }
  const value = marketValue(s, bid.rider_id);
  const ratio = value ? bid.fee / value : 2;
  const team = s.teams.get(s.focus!)!;
  const rank = [...team.riders].map(x => s.riders.get(x)!).sort((x, y) => y.avg - x.avg).findIndex(x => x.id === bid.rider_id) + 1;
  const key = rank > 0 && rank <= 3;
  const vs = `het bod is ${ratio >= 1.05 ? `${Math.round((ratio - 1) * 100)}% boven` : ratio <= 0.95 ? `${Math.round((1 - ratio) * 100)}% onder` : 'ongeveer gelijk aan'} zijn marktwaarde`;
  const role = key ? (rank === 1 ? 'hij is onze beste renner' : 'hij is een van onze drie beste renners') : a.verdict === 'nee' ? 'we kunnen hem missen' : '';
  let head: string;
  if (ratio < 0.9) head = 'Weigeren';
  else if (key && ratio < 1.6) head = 'Niet verkopen';
  else if (ratio >= 1.25 || a.verdict === 'nee') head = 'Verkopen';
  else head = 'Twijfelgeval';
  return { who: a.who, text: `${head}: ${[vs, role].filter(Boolean).join('; ')}.` };
}
