/**
 * v0.6: scouten (per renner en per groep), shortlist, geschatte salarissen en vrije renners contracteren.
 */
import { rng, hashSeed, addDays, clamp } from '../import/util.ts';
import type { Season } from './season.ts';
import { staffQ, scoutWidth, isScouted, clearScoutCache, teamReputation } from './economy.ts';
import { countryName } from './world.ts';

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
  if (r.teamId === s.focus) return 'dit is je eigen renner';
  if (isScouted(s, riderId)) return `${r.name} is al gescout`;
  if (s.db.prepare("SELECT 1 FROM scout_tasks WHERE status = 'bezig' AND kind = 'renner' AND target = ?").get(String(riderId))) return 'je scout is al met deze renner bezig';
  const sc = freeScout(s); if (!sc) return scouts(s).length ? 'je scouts zijn allemaal bezet (2 opdrachten per scout)' : 'je hebt geen scout in dienst';
  const days = Math.round((21 - sc.quality / 7) * (sc.parttime ? 1.5 : 1));
  s.db.prepare('INSERT INTO scout_tasks (kind, target, label, staff_id, start, end) VALUES (?, ?, ?, ?, ?, ?)').run('renner', String(riderId), r.name, sc.id, s.date, addDays(s.date, days));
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
  return rows.filter(r => (!f.nation || r.nation === f.nation) && (!f.free || r.team_id == null) && r.cls !== 'WT' && (!f.maxAge || (s.riders.get(r.id)?.age ?? 99) <= f.maxAge))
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
      s.db.prepare('INSERT OR REPLACE INTO scout_known (rider_id, date) VALUES (?, ?)').run(+t.target, date);
      clearScoutCache(s);
      s.db.prepare("UPDATE scout_tasks SET status = 'klaar', result = ? WHERE id = ?").run(JSON.stringify([+t.target]), t.id);
      s.message('scout', `Scoutrapport: ${t.label}`, `${sc?.name ?? 'Je scout'} heeft ${t.label} bekeken. Zijn ratings zijn nu exact bekend; de potentie is een nauwkeurige schatting.`, `renner:${t.target}`);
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
  const row = riderRow(s, id); const age = s.riders.get(id)?.age ?? 25;
  const rep = teamReputation(s);
  if (row.average >= 66 + rep * 2) return 'is te goed voor een Continental-ploeg en wacht op een aanbod van een grotere ploeg';
  if (age <= 24 && row.potential >= 78 + rep * 2) return 'is een groot talent en wil naar een ProTeam of WorldTeam';
  if (age >= 38) return 'stopt met koersen';
  return null;
}

export function offerContract(s: Season, id: number, salary: number, until: number): { ok: boolean; msg: string } {
  const row = riderRow(s, id); const r = s.riders.get(id);
  if (!row || !r) return { ok: false, msg: 'onbekende renner' };
  if (row.team_id != null) return { ok: false, msg: `${r.name} heeft een contract bij een andere ploeg (transfers komen in fase 6)` };
  const team = s.teams.get(s.focus!)!;
  if (team.riders.length >= ROSTER_MAX) return { ok: false, msg: `je selectie zit vol (maximaal ${ROSTER_MAX} renners bij een Continental-ploeg)` };
  if (until < 2027 || until > 2029) return { ok: false, msg: 'een contract loopt t/m 2027, 2028 of 2029' };
  const no = willing(s, id); if (no) return { ok: false, msg: `${r.name} ${no}` };
  const ask = askingSalary(s, id) * (until === 2027 ? 1.05 : 1);   // een kort contract moet iets meer opleveren
  if (salary < ask * 0.8) return { ok: false, msg: `${r.name} vindt € ${salary.toLocaleString('nl-NL')} veel te weinig` };
  if (salary < ask * 0.95) return { ok: false, msg: `${r.name} wil wel praten, maar vraagt ± € ${(Math.round(ask / 500) * 500).toLocaleString('nl-NL')} per jaar` };
  // tekenen
  const t = s.teams.get(s.focus!)!;
  s.db.prepare('UPDATE riders SET team_id = ?, salary = ?, contract_until = ?, contract_known = 1 WHERE id = ?').run(s.focus, salary, until, id);
  Object.assign(r, { teamId: s.focus!, teamName: t.name, teamClass: t.class });
  t.riders.push(id);
  const st = s.state.get(id);
  if (st) { st.program = []; st.leader = 0; st.target_days = 52; }
  s.db.prepare('DELETE FROM shortlist WHERE rider_id = ?').run(id);
  s.message('contract', `${r.name} tekent bij ${t.name}`, `Contract t/m ${until}, € ${salary.toLocaleString('nl-NL')} per jaar.`, `renner:${id}`);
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
  const years = until - 2027;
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
export function offerExtension(s: Season, id: number, salary: number, until: number): { ok: boolean; msg: string } {
  const row = riderRow(s, id); const r = s.riders.get(id);
  if (!row || !r || row.team_id !== s.focus) return { ok: false, msg: 'dit is geen renner van jouw ploeg' };
  if (until <= row.contract_until || until > 2030) return { ok: false, msg: `kies een einddatum na ${row.contract_until} (uiterlijk 2030)` };
  const no = extensionWilling(s, id);
  if (no) { s.db.prepare('INSERT OR REPLACE INTO contract_refused (rider_id, date, reason) VALUES (?, ?, ?)').run(id, s.date, no); s.message('contract', `${r.name} wil niet verlengen`, `${r.name} ${no}.`, `renner:${id}`); return { ok: false, msg: `${r.name} ${no}` }; }
  const ask = extensionAsk(s, id, until);
  if (salary < ask * 0.8) { s.db.prepare('INSERT OR REPLACE INTO contract_refused (rider_id, date, reason) VALUES (?, ?, ?)').run(id, s.date, 'bod veel te laag'); return { ok: false, msg: `${r.name} voelt zich niet serieus genomen en wil er een paar weken niet over praten` }; }
  if (salary < ask * 0.95) return { ok: false, msg: `${r.name} wil wel verlengen, maar vraagt ± € ${ask.toLocaleString('nl-NL')} per jaar` };
  s.db.prepare('INSERT OR REPLACE INTO contract_next (rider_id, salary, until, signed) VALUES (?, ?, ?, ?)').run(id, salary, until, s.date);
  s.db.prepare('UPDATE riders SET contract_until = ? WHERE id = ?').run(until, id);
  s.db.prepare('DELETE FROM contract_refused WHERE rider_id = ?').run(id);
  s.message('contract', `${r.name} verlengt t/m ${until}`, `Nieuw salaris € ${salary.toLocaleString('nl-NL')} per jaar vanaf 1 januari ${2028}; dit seizoen loopt het huidige contract door.`, `renner:${id}`);
  return { ok: true, msg: `${r.name} verlengt t/m ${until}!` };
}
