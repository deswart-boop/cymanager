/**
 * v0.13 – carrière van de manager: seizoensevaluatie, contractverlenging, ontslag, aanbiedingen van andere ploegen
 * en overstappen naar een andere ploeg (ook midden in het seizoen).
 */
import type { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, clamp, type Rng } from '../import/util.ts';
import type { Season } from './season.ts';
import { budgetBreakdown, goalLabel, goalProgress, type Goal } from './manager.ts';
import { setupEconomy, balance, delegationMode } from './economy.ts';
import { contractAdvice, extensionWilling, extensionAsk } from './scouting.ts';
import { staffAsk } from './staffcontract.ts';
import { trust, setTrust } from './board.ts';
import { reputation } from './reputation.ts';
import { Y, NY, D } from './year.ts';
const eur = (n: number) => `€ ${Math.round(n).toLocaleString('nl-NL')}`;

const key = (db: DatabaseSync, k: string) => (db.prepare('SELECT value FROM game WHERE key = ?').get(k) as any)?.value as string | undefined;
const setKey = (db: DatabaseSync, k: string, v: string | null) => v == null ? db.prepare('DELETE FROM game WHERE key = ?').run(k) : db.prepare('INSERT OR REPLACE INTO game (key, value) VALUES (?, ?)').run(k, v);
export const contractOf = (s: Season) => JSON.parse(key(s.db, 'contract') ?? '{}');

// ------------------------------------------------------------------ doelen en begroting voor een ploeg
export function goalsFor(db: DatabaseSync, teamId: string, R: Rng, push = 0): { goals: Goal[]; budget: ReturnType<typeof budgetBreakdown>; strong: number } {
  const teams = db.prepare(`SELECT t.id, avg(r.average) avg, sum(r.salary) pay, count(r.id) n FROM teams t JOIN riders r ON r.team_id = t.id
    WHERE t.class = 'CT' AND t.country = 'it' GROUP BY t.id ORDER BY avg DESC`).all() as any[];
  let rank = teams.findIndex(t => t.id === teamId); if (rank < 0) rank = Math.floor(teams.length / 2);
  const me = teams[rank] ?? { pay: 150000, n: 12 };
  const strong = clamp(1 - rank / Math.max(1, teams.length - 1) + push * 0.1, 0, 1);
  const goals: Goal[] = [
    { type: 'wins', target: Math.max(1, Math.round(1 + strong * 3 + R.range(-0.4, 0.4))), label: '' },
    { type: 'ita_rank', target: Math.min(teams.length, Math.max(2, Math.ceil(rank * 0.8) + 2 - push)), label: '' },
    { type: 'pro_races', target: Math.round(2 + strong * 3), label: '' },
    { type: 'breaks', target: Math.round(8 + strong * 6), label: '' },
  ];
  for (const g of goals) g.label = goalLabel(g);
  return { goals, budget: budgetBreakdown(me.pay, me.n, strong, R), strong };
}

// ------------------------------------------------------------------ carrièrelogboek
export function logCareer(s: Season, year: number, note: string) {
  const k = contractOf(s); const goals: Goal[] = k.goals ?? [];
  const done = goals.filter(g => goalProgress(s, g).done).length;
  s.db.prepare('INSERT OR REPLACE INTO career (year, team_id, goals_done, goals_total, trust, rep, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(year, s.focus, done, goals.length, trust(s), reputation(s).score, note);
}
/** 0..1: hoe goed was de manager tot nu toe (doelen gehaald, tevredenheid) */
export function managerRep(s: Season) {
  const rows = s.db.prepare('SELECT * FROM career').all() as any[];
  if (!rows.length) return 0.5;
  const g = rows.reduce((a, r) => a + (r.goals_total ? r.goals_done / r.goals_total : 0.5), 0) / rows.length;
  const t = rows.reduce((a, r) => a + r.trust, 0) / rows.length / 100;
  return clamp(0.6 * g + 0.4 * t, 0, 1);
}

// ------------------------------------------------------------------ aanbiedingen van andere ploegen
export function createJobOffers(s: Season, reason: 'ontslag' | 'einde' | 'zelf') {
  const R = rng(hashSeed(`${s.seed}-jobs-${s.date}`));
  s.db.prepare("UPDATE offers SET status = 'vervallen' WHERE status = 'open'").run();
  const rep = managerRep(s) - (reason === 'ontslag' ? 0.25 : 0);
  const teams = s.db.prepare(`SELECT t.id, avg(r.average) avg FROM teams t JOIN riders r ON r.team_id = t.id
    WHERE t.class = 'CT' AND t.country = 'it' AND t.id != ? GROUP BY t.id ORDER BY avg DESC`).all(s.focus ?? '') as any[];
  if (!teams.length) return 0;
  // betere manager → sterkere ploegen; na ontslag vooral de zwakkere helft
  const centre = Math.round((1 - clamp(rep, 0, 1)) * (teams.length - 1));
  const pool = teams.map((t, i) => ({ t, w: Math.exp(-Math.abs(i - centre) / 2.5) * R.range(0.6, 1.4) })).sort((a, b) => b.w - a.w);
  const n = reason === 'ontslag' ? 2 : 3;
  const ins = s.db.prepare('INSERT INTO offers (team_id, salary, budget, goals) VALUES (?, ?, ?, ?)');
  for (const { t } of pool.slice(0, n)) {
    const og = goalsFor(s.db, t.id, R);
    ins.run(t.id, Math.round(R.range(26, 44) * (0.85 + rep * 0.4)) * 1000, og.budget.total, JSON.stringify({ goals: og.goals, budget: og.budget }));
  }
  setKey(s.db, 'phase', 'aanbod'); setKey(s.db, 'job_reason', reason);
  s.phase = 'aanbod';
  return n;
}

/** Overstappen naar een nieuwe ploeg (na ontslag of na het aflopen van je contract) */
export function takeJob(s: Season, offerId: number) {
  const o = s.db.prepare("SELECT * FROM offers WHERE id = ? AND status = 'open'").get(offerId) as any; if (!o) return null;
  const old = s.focus; const year = Y();
  s.db.prepare("UPDATE offers SET status = CASE WHEN id = ? THEN 'geaccepteerd' ELSE 'afgewezen' END WHERE status = 'open'").run(offerId);
  // oude ploeg: geld en sponsors naar het archief, lopende zaken van de speler vervallen of gaan naar de oude ploeg
  if (old) {
    s.db.exec(`INSERT INTO hist_finance (team_id, date, category, amount, description, race_id) SELECT '${old.replace(/'/g, "''")}', date, category, amount, description, race_id FROM finance`);
    s.db.exec('DELETE FROM finance');
    s.db.exec(`INSERT INTO hist_sponsors (team_id, year, slot, brand, quality, cash, material, until, status) SELECT '${old.replace(/'/g, "''")}', ${year}, slot, brand, quality, cash, material, until, status FROM sponsors`);
    s.db.exec('DELETE FROM sponsors');
    // renners die voor volgend jaar bij de oude ploeg tekenden of verlengden: gaan via pending_moves
    for (const x of s.db.prepare('SELECT * FROM incoming').all() as any[]) s.db.prepare('INSERT OR REPLACE INTO pending_moves (rider_id, team_id, salary, until) VALUES (?, ?, ?, ?)').run(x.rider_id, old, x.salary, x.until);
    for (const x of s.db.prepare('SELECT * FROM contract_next').all() as any[]) s.db.prepare('INSERT OR REPLACE INTO pending_moves (rider_id, team_id, salary, until) VALUES (?, ?, ?, ?)').run(x.rider_id, old, x.salary, x.until);
    for (const x of s.db.prepare('SELECT * FROM staff_next').all() as any[]) s.db.prepare('UPDATE staff SET until = ?, salary = ? WHERE id = ?').run(x.until, x.salary, x.staff_id);
    for (const t of ['incoming', 'contract_next', 'staff_next', 'staff_offers', 'contract_offers', 'transfer_bids', 'board_requests', 'budget_adj', 'player_requests', 'player_selection', 'player_roles', 'race_plan', 'stage_plan', 'rider_flags', 'training_blocks', 'training_focus', 'shortlist', 'stage_away'])
      try { s.db.exec(`DELETE FROM ${t}`); } catch { /* tabel bestaat niet */ }
  }
  const og = JSON.parse(o.goals);
  const contract = { team: o.team_id, until: year + (s.date >= D('10-01') ? 1 : 0), salary: o.salary, budget: o.budget, goals: og.goals, breakdown: og.budget, from: s.date };
  setKey(s.db, 'focus_team', o.team_id); setKey(s.db, 'control', 'speler'); setKey(s.db, 'phase', 'spel'); setKey(s.db, 'job_reason', null);
  setKey(s.db, 'contract', JSON.stringify(contract)); setKey(s.db, 'mgr_offer', null); setKey(s.db, 'low_months', null);
  setupEconomy(s.db, s.seed + year, o.team_id, contract);
  s.load();
  setTrust(s, 55, `nieuwe ploeg`);
  const t = s.teams.get(o.team_id)!;
  s.message('info', `Welkom bij ${t.name}!`, `Je bent de nieuwe manager van ${t.name}. Contract t/m ${contract.until}, salaris ${eur(o.salary)}. Het bestuur rekent op je: ${og.goals.map((g: Goal) => g.label.toLowerCase()).join('; ')}.`, `ploeg`);
  return o.team_id as string;
}

// ------------------------------------------------------------------ dagelijks
/** Ontslag tijdens het seizoen: twee maanden op rij een zeer lage tevredenheid */
export function careerDaily(s: Season, d: string) {
  if (!s.manual || !s.focus || s.phase !== 'spel') return;
  if (d.slice(8) === '01' && d >= D('03-01') && d <= D('11-01')) {
    const low = trust(s) < 10 ? +(key(s.db, 'low_months') ?? 0) + 1 : 0;
    setKey(s.db, 'low_months', String(low));
    if (low === 1) s.message('bestuur', 'Laatste waarschuwing van het bestuur', 'De tevredenheid is erg laag. Als het volgende maand niet beter is, word je ontslagen.', 'bestuur');
    if (low >= 2) {
      logCareer(s, Y(), 'ontslagen');
      s.message('bestuur', 'Je bent ontslagen', `Het bestuur van ${s.teams.get(s.focus)?.name} heeft je ontslagen. Gelukkig zijn er ploegen die je willen hebben: kies een nieuwe ploeg.`, 'banen');
      createJobOffers(s, 'ontslag');
    }
  }
  if (d === D('11-15')) autoExtend(s);
  if (d === D('12-01')) expiringReminder(s);
  if (d === D('12-12')) seasonEvaluation(s);
  // verlengingsaanbod verloopt op 31 december: dan teken je automatisch
  const mo = key(s.db, 'mgr_offer'); if (mo && d === D('12-31')) answerManagerOffer(s, true, true);
}

/** Na de laatste koers: beoordeling door het bestuur en je contract */
export function seasonEvaluation(s: Season) {
  const k = contractOf(s); const goals: Goal[] = k.goals ?? [];
  const res = goals.map(g => ({ g, p: goalProgress(s, g) }));
  const done = res.filter(x => x.p.done).length, missed = res.length - done;
  const delta = done * 4 - missed * 5;
  setTrust(s, trust(s) + delta, `seizoensevaluatie: ${done} van ${res.length} doelen gehaald`);
  const t = trust(s);
  const verdict = t >= 70 ? 'zeer tevreden' : t >= 50 ? 'tevreden' : t >= 35 ? 'matig tevreden' : 'ontevreden';
  s.message('bestuur', `Seizoensevaluatie ${Y()}: het bestuur is ${verdict}`, `${res.map(x => `${x.p.done ? '✅' : '❌'} ${x.g.label} (${x.p.text})`).join(' · ')}. Tevredenheid ${t}.`, 'bestuur');
  if ((k.until ?? Y()) > Y()) return;   // contract loopt nog door
  if (t >= 35) {
    const years = t >= 70 ? 2 : 1;
    const salary = Math.round((k.salary ?? 30000) * (1 + clamp((t - 50) / 250, -0.05, 0.12)) / 1000) * 1000;
    setKey(s.db, 'mgr_offer', JSON.stringify({ until: Y() + years, salary }));
    s.message('bestuur', 'Het bestuur biedt je een nieuw contract aan', `Contract t/m ${Y() + years}, salaris ${eur(salary)} per jaar. Je kunt tekenen of weggaan; dan krijg je aanbiedingen van andere ploegen. Reageer je niet vóór 31 december, dan teken je.`, 'mgrcontract');
  } else {
    logCareer(s, Y(), 'contract niet verlengd');
    s.message('bestuur', 'Het bestuur verlengt je contract niet', `Je contract loopt af. Andere ploegen hebben interesse: kies je ploeg voor ${NY()}.`, 'banen');
    createJobOffers(s, 'einde');
  }
}

export function answerManagerOffer(s: Season, accept: boolean, auto = false) {
  const o = JSON.parse(key(s.db, 'mgr_offer') ?? 'null'); if (!o) return 'geen aanbod';
  setKey(s.db, 'mgr_offer', null);
  if (accept) {
    const k = contractOf(s); k.until = o.until; k.salary = o.salary; setKey(s.db, 'contract', JSON.stringify(k));
    s.message('bestuur', `Contract verlengd t/m ${o.until}`, `${auto ? 'Je reageerde niet, dus het nieuwe contract gaat automatisch in. ' : ''}Salaris ${eur(o.salary)} per jaar.`, 'bestuur');
    return null;
  }
  logCareer(s, Y(), 'zelf vertrokken');
  s.message('bestuur', 'Je vertrekt na dit seizoen', 'Je hebt het nieuwe contract niet getekend. Kies een nieuwe ploeg uit de aanbiedingen.', 'banen');
  createJobOffers(s, 'zelf');
  return null;
}

/** Contracten gedelegeerd: de ploegleider verlengt wie de moeite waard is (renners en staf) */
function autoExtend(s: Season) {
  if (delegationMode(s.db, 'contracten') !== 'automatisch') return;
  const done: string[] = [];
  for (const id of s.teams.get(s.focus!)!.riders) {
    const row = s.db.prepare('SELECT contract_until FROM riders WHERE id = ?').get(id) as any;
    if ((row.contract_until ?? 0) > Y() || s.db.prepare('SELECT 1 FROM contract_next WHERE rider_id = ? UNION SELECT 1 FROM leaving WHERE rider_id = ?').get(id, id)) continue;
    const adv = contractAdvice(s, id);
    if (!adv || adv.verdict === 'nee' || extensionWilling(s, id)) continue;
    const salary = extensionAsk(s, id, NY());
    s.db.prepare('INSERT OR REPLACE INTO contract_next (rider_id, salary, until, signed) VALUES (?, ?, ?, ?)').run(id, salary, NY(), s.date);
    s.db.prepare('UPDATE riders SET contract_until = ? WHERE id = ?').run(NY(), id);
    done.push(`${s.riders.get(id)?.name} (${eur(salary)})`);
  }
  for (const x of s.db.prepare("SELECT * FROM staff WHERE team_id = ? AND until IS NOT NULL AND until <= ? AND id NOT IN (SELECT staff_id FROM staff_next) AND id NOT IN (SELECT staff_id FROM staff_leaving)").all(s.focus, Y()) as any[]) {
    if (x.quality < 30) continue;
    const salary = staffAsk(s, x.id, NY());
    s.db.prepare('INSERT OR REPLACE INTO staff_next (staff_id, salary, until) VALUES (?, ?, ?)').run(x.id, salary, NY());
    done.push(`${x.name} (${x.role}, ${eur(salary)})`);
  }
  if (done.length) s.message('contract', `Ploegleider: ${done.length} contract${done.length > 1 ? 'en' : ''} verlengd t/m ${NY()}`, done.join(', ') + '.', 'ploeg');
}

/** 1 december: laatste herinnering voor aflopende contracten */
function expiringReminder(s: Season) {
  const riders = s.teams.get(s.focus!)!.riders.filter(id => ((s.db.prepare('SELECT contract_until FROM riders WHERE id = ?').get(id) as any).contract_until ?? 0) <= Y()
    && !s.db.prepare('SELECT 1 FROM contract_next WHERE rider_id = ? UNION SELECT 1 FROM leaving WHERE rider_id = ?').get(id, id)).map(id => s.riders.get(id)?.name);
  const staff = (s.db.prepare("SELECT name, role FROM staff WHERE team_id = ? AND until IS NOT NULL AND until <= ? AND id NOT IN (SELECT staff_id FROM staff_next)").all(s.focus, Y()) as any[]).map(x => `${x.name} (${x.role})`);
  if (!riders.length && !staff.length) return;
  s.message('contract', `Nog een maand: ${riders.length + staff.length} contract${riders.length + staff.length > 1 ? 'en lopen' : ' loopt'} af`, `Wie je niet verlengt, vertrekt op 1 januari. ${riders.length ? `Renners: ${riders.join(', ')}. ` : ''}${staff.length ? `Staf: ${staff.join(', ')}.` : ''}`, 'ploeg');
}

export const managerOffer = (s: Season) => JSON.parse(key(s.db, 'mgr_offer') ?? 'null') as { until: number; salary: number } | null;
export const jobReason = (s: Season) => key(s.db, 'job_reason') as 'ontslag' | 'einde' | 'zelf' | undefined;
export { balance };
