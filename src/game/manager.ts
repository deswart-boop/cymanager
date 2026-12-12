/**
 * Alles rond de speler (manager): aanbiedingen, contract en doelen, uitnodigingen en aanmeldingen,
 * voorgesteld programma, selectie en tactiek.
 */
import { canRideFor } from './market.ts';
import { nlD } from './scouting.ts';
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, addDays, daysBetween, type Rng } from '../import/util.ts';
import type { Season } from './season.ts';
import type { RaceSpec } from './fit.ts';
import { fieldSize, importance , countryDistance, continentOf} from './world.ts';
import type { Tactic } from '../sim/types.ts';
import { setupEconomy } from './economy.ts';
import { sprintFit } from './fit.ts';
import { finishKindFor } from '../sim/engine.ts';

export const INVITE_LEAD = 35;   // uitnodiging komt 35 dagen vooraf
export const DEADLINE_LEAD = 22; // reageren uiterlijk 22 dagen vooraf (een dag voor de deelnemers vastliggen)
export const SELECT_LEAD = 2;    // spelklok stopt 2 dagen voor een koers zonder selectie

import { registrationBlock } from './founding.ts';
import { Y } from './year.ts';
export interface Goal { type: 'wins' | 'ita_rank' | 'pro_races' | 'breaks'; target: number; label: string }

// ------------------------------------------------------------------ aanbiedingen
export function createOffers(db: DatabaseSync, seed: number) {
  const R = rng(hashSeed(`offers-${seed}`));
  const teams = db.prepare(`SELECT t.id, t.name, avg(r.average) avg, sum(r.salary) pay, count(r.id) n FROM teams t JOIN riders r ON r.team_id = t.id
    WHERE t.class = 'CT' AND t.country = 'it' GROUP BY t.id ORDER BY avg DESC`).all() as any[];
  const pick = teams.slice().sort(() => R.next() - 0.5).slice(0, 2);
  const ins = db.prepare('INSERT INTO offers (team_id, salary, budget, goals) VALUES (?, ?, ?, ?)');
  for (const t of pick) {
    const rank = teams.indexOf(t);                         // 0 = sterkste Italiaanse CT-ploeg
    const strong = 1 - rank / Math.max(1, teams.length - 1);
    const goals: Goal[] = [
      { type: 'wins', target: Math.max(1, Math.round(1 + strong * 3 + R.range(-0.4, 0.4))), label: '' },
      { type: 'ita_rank', target: Math.min(teams.length, Math.max(2, Math.ceil(rank * 0.8) + 2)), label: '' },
      { type: 'pro_races', target: Math.round(2 + strong * 3), label: '' },
      { type: 'breaks', target: Math.round(8 + strong * 6), label: '' },
    ];
    for (const g of goals) g.label = goalLabel(g);
    const b = budgetBreakdown(t.pay, t.n, strong, R);
    ins.run(t.id, Math.round(R.range(28, 48)) * 1000, b.total, JSON.stringify({ goals, budget: b }));
  }
}

/**
 * Begroting van een Italiaanse Continental-ploeg (bronnen: Cycling Weekly 2026 e.a.):
 * minimaal ±€500k voor een serieuze kalender, sterkere ploegen tot ±€1m; reizen grootste post, verzekering ±10%.
 */
export function budgetBreakdown(riderPay: number, nRiders: number, strong: number, R: Rng) {
  const r1000 = (v: number) => Math.round(v / 1000) * 1000;
  const staff = r1000(140000 + strong * 90000);            // ploegleiders, soigneurs, mecaniciens (veelal deeltijd)
  const travel = r1000(170000 + strong * 110000 + R.range(-15000, 15000)); // reizen, hotels, inschrijvingen
  const material = r1000(60000 + strong * 50000);          // aanvullend materiaal (deels gesponsord)
  const vehicles = r1000(35000 + strong * 20000);          // ploegwagens, camper/vrachtwagen
  const licence = 15000;                                   // UCI-licentie en federatie
  const sub = riderPay + staff + travel + material + vehicles + licence;
  const insurance = r1000(sub * 0.11);                     // ±10% van de begroting
  const total = r1000(sub + insurance);
  return { total, riders: riderPay, staff, travel, material, vehicles, licence, insurance, nRiders };
}

export function goalLabel(g: Goal) {
  switch (g.type) {
    case 'wins': return `${g.target} overwinning${g.target > 1 ? 'en' : ''} (ritten of eendagskoersen)`;
    case 'ita_rank': return `Top ${g.target} van de Italiaanse Continental-ploegen (UCI-punten)`;
    case 'pro_races': return `${g.target} koersen van klasse .Pro of hoger rijden`;
    case 'breaks': return `${g.target} keer een renner in de vlucht in Italiaanse koersen`;
  }
}

export function acceptOffer(db: DatabaseSync, offerId: number) {
  const o = db.prepare('SELECT * FROM offers WHERE id = ?').get(offerId) as any;
  if (!o || o.status !== 'open') return null;
  db.prepare("UPDATE offers SET status = CASE WHEN id = ? THEN 'geaccepteerd' ELSE 'afgewezen' END").run(offerId);
  const set = db.prepare('INSERT OR REPLACE INTO game (key, value) VALUES (?, ?)');
  set.run('focus_team', o.team_id); set.run('control', 'speler'); set.run('phase', 'spel');
  const og = JSON.parse(o.goals);
  const contract = { team: o.team_id, until: Y(), salary: o.salary, budget: o.budget, goals: og.goals, breakdown: og.budget };
  set.run('contract', JSON.stringify(contract));
  const seed = +(db.prepare("SELECT value FROM game WHERE key = 'seed'").get() as any).value;
  setupEconomy(db, seed, o.team_id, contract);
  const t = db.prepare('SELECT name FROM teams WHERE id = ?').get(o.team_id) as any;
  const date = (db.prepare("SELECT value FROM game WHERE key = 'date'").get() as any).value;
  db.prepare('INSERT INTO messages (date, kind, title, body) VALUES (?, ?, ?, ?)').run(date, 'info', `Welkom bij ${t.name}!`,
    'Het bestuur rekent op je. Meld je via de kalender aan voor koersen (of neem het voorgestelde programma over), reageer op uitnodigingen en kies voor elke koers je selectie en tactiek.');
  return o.team_id as string;
}

// ------------------------------------------------------------------ doelen
export function goalProgress(s: Season, g: Goal): { value: number; done: boolean; text: string } {
  const db = s.db, team = s.focus!;
  switch (g.type) {
    case 'wins': {
      const v = (db.prepare(`SELECT count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE sl.team_id = ? AND x.rank = 1`).get(team) as any).n;
      return { value: v, done: v >= g.target, text: `${v} / ${g.target}` };
    }
    case 'ita_rank': {
      const rows = db.prepare(`SELECT t.id, COALESCE((SELECT sum(points) FROM uci_points u WHERE u.team_id = t.id), 0) p FROM teams t WHERE t.class = 'CT' AND t.country = 'it' ORDER BY p DESC`).all() as any[];
      const pos = rows.findIndex(r => r.id === team) + 1;
      return { value: pos, done: pos <= g.target, text: `nu ${pos}e van ${rows.length}` };
    }
    case 'pro_races': {
      const v = (db.prepare(`SELECT count(DISTINCT sl.race_id) n FROM startlist sl JOIN races r ON r.id = sl.race_id WHERE sl.team_id = ? AND (r.class LIKE '%Pro' OR r.class LIKE '%UWT')`).get(team) as any).n;
      return { value: v, done: v >= g.target, text: `${v} / ${g.target}` };
    }
    case 'breaks': {
      const v = (db.prepare(`SELECT count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id JOIN races r ON r.id = x.race_id
        WHERE sl.team_id = ? AND x.in_break = 1 AND r.country = 'it'`).get(team) as any).n;
      return { value: v, done: v >= g.target, text: `${v} / ${g.target}` };
    }
  }
}

// ------------------------------------------------------------------ uitnodigingen
/** Mag de spelersploeg in deze koers starten (UCI-regels)? */
export function eligibleFor(s: Season, spec: RaceSpec, teamId = s.focus!) {
  const t = s.teams.get(teamId)!; const cls: string = spec.race.class;
  if (cls === 'NC') return false;
  if (/UWT/.test(cls)) return t.class !== 'CT';
  if (/Pro/.test(cls)) return t.class !== 'CT' || t.country === spec.race.country;
  if (/\.1$/.test(cls)) return true;
  return t.class === 'CT';
}
/** Heeft deze koers een uitnodiging nodig (.Pro en hoger), of kun je je aanmelden (.1/.2)? */
export const needsInvite = (spec: RaceSpec) => /UWT|Pro/.test(spec.race.class);

/** Dagelijks: organisatoren van .Pro-koersen (over 35 dagen) sturen eventueel een uitnodiging. */
export function offerInvitations(s: Season, date: string) {
  if (!s.manual) return;
  const target = addDays(date, INVITE_LEAD);
  for (const spec of s.specs) {
    if (spec.race.start_date !== target || !needsInvite(spec) || !eligibleFor(s, spec)) continue;
    if (s.db.prepare('SELECT 1 FROM player_requests WHERE race_id = ?').get(spec.race.id)) continue;
    // kans op een wildcard: hoe sterker t.o.v. de andere thuisploegen van hetzelfde niveau, hoe groter
    const me = s.teams.get(s.focus!)!;
    const rivals = [...s.teams.values()].filter(t => t.class === me.class && t.country === spec.race.country && t.riders.length >= 6);
    const ranked = rivals.sort((a, b) => s.teamScore(b.id) - s.teamScore(a.id));
    const pos = ranked.findIndex(t => t.id === me.id);
    const p = Math.max(0.15, 0.85 - 0.6 * pos / Math.max(1, ranked.length - 1)) * (spec.race.country === me.country ? 1 : 0.4);
    if (s.R.next() > p) continue;
    const deadline = addDays(spec.race.start_date, -DEADLINE_LEAD);
    s.db.prepare("INSERT INTO player_requests (race_id, kind, status, created, deadline) VALUES (?, 'uitnodiging', 'uitgenodigd', ?, ?)").run(spec.race.id, date, deadline);
    s.message('uitnodiging', `Uitnodiging: ${spec.race.name}`, `De organisatie van ${spec.race.name} (${spec.race.class}, ${nlD(spec.race.start_date)}) biedt jullie een wildcard aan. Reageer uiterlijk ${nlD(deadline)}.`, spec.race.id);
  }
}

export function respondInvitation(s: Season, raceId: string, accept: boolean) {
  const r = s.db.prepare('SELECT * FROM player_requests WHERE race_id = ?').get(raceId) as any;
  if (!r || r.status !== 'uitgenodigd') return false;
  const spec = s.specById.get(raceId)!;
  if (accept && !freeForTeam(s, spec)) return false;
  s.db.prepare('UPDATE player_requests SET status = ? WHERE race_id = ?').run(accept ? 'geaccepteerd' : 'geweigerd', raceId);
  return true;
}

/** Aanmelden voor een .1/.2-koers (of een wildcard aanvragen voor een .Pro-koers) */
export function apply(s: Season, raceId: string) {
  const spec = s.specById.get(raceId); if (!spec) return 'onbekende koers';
  if (!eligibleFor(s, spec)) return 'jouw ploeg mag hier niet starten';
  const reg = registrationBlock(s); if (reg) return reg;
  if (spec.race.start_date <= addDays(s.date, DEADLINE_LEAD - 1)) return 'te laat: de deelnemers liggen (bijna) vast';
  if (!freeForTeam(s, spec)) return 'je ploeg rijdt dan al een andere koers (of er is te weinig tijd om te reizen)';
  const ex = s.db.prepare('SELECT status FROM player_requests WHERE race_id = ?').get(raceId) as any;
  if (ex) return ex.status === 'uitgenodigd' ? 'er ligt al een uitnodiging klaar in je postvak' : ex.status === 'afgewezen' ? 'de organisatie heeft al nee gezegd' : 'al aangemeld of aangevraagd';
  s.db.prepare("INSERT INTO player_requests (race_id, kind, status, created, deadline) VALUES (?, ?, 'aangemeld', ?, ?)").run(raceId, needsInvite(spec) ? 'wildcard' : 'aanmelding', s.date, addDays(spec.race.start_date, -DEADLINE_LEAD));
  return null;
}
export function withdraw(s: Season, raceId: string) {
  s.db.prepare("DELETE FROM player_requests WHERE race_id = ? AND status IN ('aangemeld','geaccepteerd')").run(raceId);
}

/** Overlapt deze koers met een andere koers waarvoor de ploeg al is aangemeld/ingeschreven? (Continental: één tegelijk) */
export function freeForTeam(s: Season, spec: RaceSpec) {
  const me = s.teams.get(s.focus!)!;
  const mine = (s.db.prepare("SELECT race_id FROM player_requests WHERE status IN ('aangemeld','geaccepteerd','ingeschreven')").all() as any[]).map(r => r.race_id);
  for (const [rid, ents] of s.entries) if (ents.has(me.id)) mine.push(rid);
  const per = fieldSize(spec.race.class, spec.race.id, !!spec.race.is_stage_race).perTeam;
  let maxConcurrent = me.class === 'CT' ? 1 : Math.floor((me.riders.length - 2) / per);
  let overlap = 0;
  for (const rid of new Set(mine)) {
    if (rid === spec.race.id) continue;
    const o = s.specById.get(rid)!.race;
    // reisdagen: tussen twee koersen ver uit elkaar moet tijd zitten (1 dag binnen het continent bij vliegen, 2 dagen intercontinentaal)
    const gap = travelGap(o.country, spec.race.country);
    if (addDays(o.start_date, -gap) <= spec.race.end_date && addDays(o.end_date, gap) >= spec.race.start_date) overlap++;
  }
  return overlap < maxConcurrent;
}

/** Voorgesteld programma: .1/.2-koersen die passen (thuisland, niveau), zonder overlap, tot ~60 koersdagen */
export function suggestProgram(s: Season) {
  const me = s.teams.get(s.focus!)!;
  const R = rng(hashSeed(`${s.seed}-suggest-${s.date}`));
  const already = new Set((s.db.prepare('SELECT race_id FROM player_requests').all() as any[]).map(r => r.race_id));
  const cands = s.specs.filter(sp => !needsInvite(sp) && eligibleFor(s, sp) && sp.race.start_date > addDays(s.date, DEADLINE_LEAD) && !already.has(sp.race.id))
    .map(sp => {
      const home = sp.race.country === me.country ? 3 : ['si', 'hr', 'ch', 'at', 'fr', 'sm'].includes(sp.race.country) ? 1 : 0.2;
      const lvl = /\.1$/.test(sp.race.class) ? 1.2 : 1;
      return { sp, score: home * lvl * R.range(0.7, 1.3) };
    }).filter(x => x.score > 0.5).sort((a, b) => b.score - a.score);
  const chosen: RaceSpec[] = [];
  const overl = (a: RaceSpec, b: RaceSpec) => a.race.start_date <= addDays(b.race.end_date, 1) && a.race.end_date >= addDays(b.race.start_date, -1);
  let days = 0;
  const target = 62;
  for (const c of cands) {
    if (days >= target) break;
    if (chosen.some(x => overl(x, c.sp)) || !freeForTeam(s, c.sp)) continue;
    chosen.push(c.sp); days += daysBetween(c.sp.race.start_date, c.sp.race.end_date) + 1;
  }
  return chosen.sort((a, b) => a.race.start_date.localeCompare(b.race.start_date));
}

// ------------------------------------------------------------------ selectie en tactiek
export const TACTICS: Record<Tactic, string> = {
  auto: 'Afwachten (niet meejagen)', controle: 'Koers controleren (vlucht terughalen)', aanvallen: 'Aanvallend koersen', verdedigen: 'Klassement verdedigen',
  vlucht: 'Alles voor de vroege vlucht', sprint: 'Alles voor de sprint', klassement: 'Rijden voor het klassement',
  veilig: 'Ploegentijdrit: veilig (samen blijven)', volbak: 'Ploegentijdrit: volle bak',
};
/** Ploegtactieken die de speler kiest (de rest volgt uit de rollen) */
export const TEAM_TACTICS: Tactic[] = ['controle', 'auto', 'aanvallen', 'verdedigen', 'vlucht'];
export const ROLES: Record<string, string> = { kopman: 'Kopman', sprinter: 'Sprinter', leadout: 'Lead-out', knecht: 'Knecht', vlucht: 'Vroege vlucht', vrij: 'Vrije rol' };

export function savePlan(s: Season, raceId: string, riderIds: number[], tactic: Tactic, kopman: number | null, sprinter: number | null, roles: Record<number, string> = {}) {
  const spec = s.specById.get(raceId)!;
  const n = fieldSize(spec.race.class, spec.race.id, !!spec.race.is_stage_race).perTeam;
  const ids = riderIds.filter(id => s.riders.get(id)?.teamId === s.focus);
  const bad = ids.filter(id => !canRideFor(s, id, spec));
  if (bad.length) return `${bad.map(id => s.riders.get(id)!.name).join(', ')} mag niet starten (stagiaires rijden alleen .1- en .2-koersen; renners op stage elders zijn er niet)`;
  if (ids.length > n) return `je hebt ${ids.length} renners gekozen, maar de organisatie laat er maximaal ${n} per ploeg toe`;
  if (ids.length < 4) return `kies minstens 4 renners (maximaal ${n})`;
  const rl = ids.map(id => roles[id] ?? (id === kopman ? 'kopman' : id === sprinter ? 'sprinter' : 'knecht'));
  if (rl.filter(r => r === 'kopman').length > 2) return 'maximaal 2 kopmannen';
  if (rl.filter(r => r === 'sprinter').length > 1) return 'maximaal 1 sprinter';
  kopman = ids[rl.indexOf('kopman')] ?? null; sprinter = ids[rl.indexOf('sprinter')] ?? null;
  s.db.prepare('DELETE FROM player_roles WHERE race_id = ?').run(raceId);
  const insR = s.db.prepare('INSERT INTO player_roles (race_id, rider_id, role) VALUES (?, ?, ?)');
  ids.forEach((id, k) => insR.run(raceId, id, ROLES[rl[k]] ? rl[k] : 'knecht'));
  s.db.prepare('DELETE FROM player_selection WHERE race_id = ?').run(raceId);
  const ins = s.db.prepare('INSERT INTO player_selection (race_id, rider_id) VALUES (?, ?)');
  for (const id of ids) ins.run(raceId, id);
  s.db.prepare("INSERT OR REPLACE INTO race_plan (race_id, tactic, kopman_id, sprinter_id, by) VALUES (?, ?, ?, ?, 'speler')").run(
    raceId, tactic, kopman && ids.includes(kopman) ? kopman : null, sprinter && ids.includes(sprinter) ? sprinter : null);
  return null;
}
export function getPlan(s: Season, raceId: string) {
  const plan = s.db.prepare('SELECT * FROM race_plan WHERE race_id = ?').get(raceId) as any;
  const sel = (s.db.prepare('SELECT rider_id FROM player_selection WHERE race_id = ?').all(raceId) as any[]).map(r => r.rider_id);
  const roles = Object.fromEntries((s.db.prepare('SELECT rider_id, role FROM player_roles WHERE race_id = ?').all(raceId) as any[]).map(r => [r.rider_id, r.role]));
  return plan ? { ...plan, riders: sel, roles } : null;
}

/** Openstaande beslissingen voor de speler */
export function pendingDecisions(s: Season) {
  if (!s.manual) return [];
  const out: { kind: string; raceId: string; title: string; due: string }[] = [];
  for (const r of s.db.prepare("SELECT * FROM player_requests WHERE status = 'uitgenodigd' ORDER BY deadline").all() as any[])
    out.push({ kind: 'uitnodiging', raceId: r.race_id, title: `Uitnodiging ${s.specById.get(r.race_id)!.race.name}`, due: r.deadline });
  const selAuto = (s.db.prepare("SELECT mode FROM delegation WHERE task = 'selectie'").get() as any)?.mode === 'automatisch';
  for (const spec of s.specs) {
    if (spec.race.start_date < s.date || spec.race.start_date > addDays(s.date, 14)) continue;
    if (!s.entries.get(spec.race.id)?.has(s.focus!)) continue;
    if (selAuto) continue;
    const plan = s.db.prepare("SELECT by FROM race_plan WHERE race_id = ?").get(spec.race.id) as any;
    if (!plan || plan.by !== 'speler') out.push({ kind: 'selectie', raceId: spec.race.id, title: `Selectie ${spec.race.name}`, due: spec.race.start_date });
  }
  for (const o of s.db.prepare("SELECT id, slot, brand, expires FROM sponsors WHERE status = 'aanbod' ORDER BY expires").all() as any[])
    out.push({ kind: 'sponsor', raceId: String(o.id), title: `Sponsoraanbod ${o.brand}`, due: o.expires });
  if ((s.db.prepare("SELECT mode FROM delegation WHERE task = 'contracten'").get() as any)?.mode !== 'automatisch') {
    for (const b of s.db.prepare("SELECT * FROM transfer_bids WHERE status = 'open'").all() as any[])
      out.push({ kind: 'renner', raceId: String(b.rider_id), title: b.fee ? `Bod op ${s.riders.get(b.rider_id)?.name}` : `${s.riders.get(b.rider_id)?.name}: interesse van ${s.teams.get(b.team_id)?.name}`, due: b.expires });
    for (const q of s.db.prepare("SELECT * FROM stage_away WHERE status = 'gevraagd'").all() as any[])
      out.push({ kind: 'renner', raceId: String(q.rider_id), title: `Stageverzoek ${s.riders.get(q.rider_id)?.name}`, due: addDays(q.asked, 7) });
  }
  const mo = (s.db.prepare("SELECT value FROM game WHERE key = 'mgr_offer'").get() as any)?.value;
  if (mo) out.push({ kind: 'bestuur', raceId: '', title: 'Nieuw contract van het bestuur', due: `${s.date.slice(0, 4)}-12-31` });
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

export { importance };

/** Benodigde reisdagen tussen twee koersen in land a en b */
export function travelGap(a: string | null, b: string | null) {
  const d = countryDistance(a ?? 'it', b ?? 'it');
  return d <= 1300 ? 0 : continentOf(a ?? 'it') === continentOf(b ?? 'it') ? 1 : 2;
}

/** Rollen zoals een ploegleider ze verdeelt (AI-ploegen en het voorstel voor de speler) */
export function autoRoles(s: Season, spec: RaceSpec, ids: number[], preset: 'kopman' | 'sprint' | 'punten' | 'auto' = 'auto'): Record<number, string> {
  const R = (id: number) => s.riders.get(id)!;
  const out: Record<number, string> = {};
  if (!ids.length) return out;
  if (preset === 'punten') { for (const id of ids) out[id] = 'vrij'; return out; }
  const byFit = [...ids].sort((a, b) => s.fit(b, spec) - s.fit(a, spec));
  const sprinters = [...ids].sort((a, b) => sprintFit(R(b)) - sprintFit(R(a)));
  const oneDay = spec.stages.length === 1;
  const sprintFinish = oneDay ? finishKindFor(spec.stages[0]) === 'sprint' : spec.stages.some(st => st.kind === 'road' && finishKindFor(st) === 'sprint');
  const topSprinter = sprinters[0];
  const wantSprint = preset === 'sprint' || (preset === 'auto' && sprintFinish && sprintFit(R(topSprinter)) > 65);
  let kop: number | undefined = byFit[0];
  if (wantSprint) {
    out[topSprinter] = 'sprinter';
    // eendags met sprintfinale: de ploeg rijdt voor de sprinter; rittenkoers: kopman voor het klassement daarnaast
    if (oneDay) kop = topSprinter === byFit[0] || preset === 'sprint' ? undefined : (s.fit(byFit[0], spec) > s.fit(topSprinter, spec) + 4 ? byFit[0] : undefined);
    else kop = byFit.find(id => id !== topSprinter);
    const los = ids.filter(id => !out[id] && id !== kop).sort((a, b) => R(b).r.leadout - R(a).r.leadout);
    for (const id of los.slice(0, ids.length >= 6 ? 2 : 1)) if (R(id).r.leadout >= 55) out[id] = 'leadout';
  }
  if (kop != null) out[kop] = 'kopman';
  const rest = ids.filter(id => !out[id]);
  const team = s.teams.get(R(ids[0]).teamId);
  if (rest.length >= 3 && (team?.class !== 'WT' || preset === 'kopman')) { const v = rest.sort((a, b) => R(b).h.aggression - R(a).h.aggression)[0]; out[v] = 'vlucht'; }
  for (const id of ids) out[id] ??= 'knecht';
  return out;
}

// ------------------------------------------------ etappeplan (rittenkoersen)
export const STAGE_FOCUS: Record<string, string> = { klassement: 'Klassement', sprint: 'Sprint', vlucht: 'Vroege vlucht', vrij: 'Vrij (ieder zijn kans)' };
export type StageRow = { stage_no: number; tactic: string; focus: string; special_rider: number | null; special_role: string | null };

/** Voorstel van de ploegleider voor één etappe, op basis van parcours en rollen */
export function defaultStageRow(spec: RaceSpec, i: number, roles: Record<number, string>): StageRow {
  const st = spec.stages[i];
  if (st.kind !== 'road') return { stage_no: i, tactic: st.kind === 'ttt' ? 'veilig' : 'auto', focus: 'klassement', special_rider: null, special_role: null };
  const hasSprinter = Object.values(roles).includes('sprinter'), hasKop = Object.values(roles).includes('kopman');
  if (st.profile <= 1 && hasSprinter) return { stage_no: i, tactic: 'controle', focus: 'sprint', special_rider: null, special_role: null };
  if (st.profile >= 3 && hasKop) return { stage_no: i, tactic: st.profile >= 4 ? 'verdedigen' : 'auto', focus: 'klassement', special_rider: null, special_role: null };
  return { stage_no: i, tactic: 'auto', focus: hasKop ? 'klassement' : 'vlucht', special_rider: null, special_role: null };
}
export function getStagePlan(s: Season, spec: RaceSpec, roles: Record<number, string>): StageRow[] {
  const saved = new Map((s.db.prepare('SELECT * FROM stage_plan WHERE race_id = ?').all(spec.race.id) as any[]).map(r => [r.stage_no, r]));
  return spec.stages.map((_, i) => saved.get(i) ?? defaultStageRow(spec, i, roles));
}
export function saveStageRow(s: Season, raceId: string, r: StageRow) {
  s.db.prepare('INSERT OR REPLACE INTO stage_plan (race_id, stage_no, tactic, focus, special_rider, special_role) VALUES (?, ?, ?, ?, ?, ?)').run(raceId, r.stage_no, r.tactic, r.focus, r.special_rider, r.special_role);
}
/** Etappeplan omzetten naar tactiek en rollen voor de simulatie van die rit */
export function stagePlanToSim(s: Season, row: StageRow, teamId: string, base: Record<number, string>, ids: number[]): { tactics: Record<string, Tactic>; roles: Record<number, string> } {
  const roles: Record<number, string> = { ...base };
  const R = (id: number) => s.riders.get(id)!;
  if (row.focus === 'klassement') for (const id of ids) { if (roles[id] === 'sprinter') roles[id] = 'vrij'; else if (roles[id] === 'leadout') roles[id] = 'knecht'; }
  if (row.focus === 'vrij') for (const id of ids) if (roles[id] !== 'kopman') roles[id] = 'vrij';
  if (row.focus === 'vlucht' || row.tactic === 'vlucht') {
    const cands = ids.filter(id => roles[id] !== 'kopman' && roles[id] !== 'sprinter').sort((a, b) => (roles[b] === 'vlucht' ? 100 : 0) + R(b).h.aggression - (roles[a] === 'vlucht' ? 100 : 0) - R(a).h.aggression);
    cands.slice(0, row.tactic === 'vlucht' ? 3 : 2).forEach(id => { roles[id] = 'vlucht'; });
  }
  if (row.special_rider && row.special_role && ids.includes(row.special_rider)) roles[row.special_rider] = row.special_role;
  return { tactics: { [teamId]: row.tactic as Tactic }, roles };
}
