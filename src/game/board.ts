/**
 * v0.11.2: salarisruimte en het vertrouwen van het bestuur.
 * - Salarisruimte = rennersbudget van het bestuur (+ toegekende extra ruimte) − salarissen − gereserveerd (aanbiedingen in bedenktijd).
 *   Voor dit seizoen en voor 2028 apart (vertrekkers tellen voor 2028 niet mee, verlengingen met hun nieuwe salaris, aanwinsten voor 2028 wel).
 * - Over het budget heen mag: het verschil komt uit de kas, maar het vertrouwen van het bestuur daalt elke maand.
 *   Bij heel laag vertrouwen blokkeert het bestuur nieuwe contracten.
 * - Je kunt het bestuur om meer ruimte vragen (1× per 2 maanden): ja / ja met voorwaarde / deels / nee.
 */
import { rng, hashSeed, addDays, clamp } from '../import/util.ts';
import type { Season } from './season.ts';
import { balance } from './economy.ts';
import { reputation } from './reputation.ts';
import type { Goal } from './manager.ts';
import { goalProgress } from './manager.ts';

export const YEAR = 2027;
const contract = (s: Season) => JSON.parse(((s.db.prepare("SELECT value FROM game WHERE key = 'contract'").get() as any)?.value) ?? '{}');
const eur = (n: number) => `€ ${Math.round(n).toLocaleString('nl-NL')}`;

// ------------------------------------------------ vertrouwen
export function trust(s: Season): number {
  const v = (s.db.prepare("SELECT value FROM game WHERE key = 'board_trust'").get() as any)?.value;
  return v == null ? 60 : +v;
}
export function setTrust(s: Season, v: number, why?: string) {
  const old = trust(s); const nv = Math.round(clamp(v, 0, 100));
  s.db.prepare("INSERT OR REPLACE INTO game (key, value) VALUES ('board_trust', ?)").run(String(nv));
  if (why && nv !== old) s.db.prepare('INSERT INTO board_log (date, value, why) VALUES (?, ?, ?)').run(s.date, nv, why);
}
/** Tevredenheid van het bestuur (in de code nog 'trust') */
export const TRUST_NAME = (v: number) => v >= 75 ? 'groot' : v >= 50 ? 'redelijk' : v >= 30 ? 'wankel' : v >= 15 ? 'laag' : 'zeer laag';
/** Blokkeert het bestuur nieuwe contracten? */
export const boardBlocks = (s: Season) => trust(s) < 15 && salaryRoom(s, YEAR).room < 0;

// ------------------------------------------------ salarisruimte
export function riderBudget(s: Season, year: number) {
  const base = contract(s).breakdown?.riders ?? 0;
  const extra = (s.db.prepare('SELECT COALESCE(sum(amount), 0) a FROM budget_adj WHERE year = ?').get(year) as any).a;
  return base + extra;
}
export interface Room { budget: number; pay: number; reserved: number; room: number; rows: { label: string; amount: number }[] }
export function salaryRoom(s: Season, year: number, extraOffer?: { salary: number; until: number; riderId?: number; from?: number }): Room {
  const team = s.teams.get(s.focus!)!;
  let pay = 0;
  for (const id of team.riders) {
    const row = s.db.prepare('SELECT salary, contract_until FROM riders WHERE id = ?').get(id) as any;
    if (year === YEAR) { pay += row.salary ?? 0; continue; }
    if (s.db.prepare('SELECT 1 FROM leaving WHERE rider_id = ?').get(id)) continue;
    const next = s.db.prepare('SELECT salary, until FROM contract_next WHERE rider_id = ?').get(id) as any;
    if (next && next.until >= year) pay += next.salary;
    else if ((row.contract_until ?? YEAR) >= year) pay += row.salary ?? 0;
  }
  if (year > YEAR) pay += (s.db.prepare('SELECT COALESCE(sum(salary), 0) p FROM incoming WHERE until >= ?').get(year) as any).p;
  let reserved = 0;
  for (const o of s.db.prepare("SELECT * FROM contract_offers WHERE status = 'bedenktijd'").all() as any[]) {
    if (o.kind === 'volgend' && year === YEAR) continue;
    if (o.until < year) continue;
    if (o.kind === 'verlenging') { if (year > YEAR) reserved += o.salary - (s.db.prepare('SELECT salary FROM riders WHERE id = ?').get(o.rider_id) as any).salary * (((s.db.prepare('SELECT contract_until FROM riders WHERE id = ?').get(o.rider_id) as any).contract_until ?? YEAR) >= year ? 1 : 0); continue; }
    reserved += o.salary;
  }
  let offer = 0;
  if (extraOffer && extraOffer.until >= year && (extraOffer.from ?? YEAR) <= year) {
    offer = extraOffer.salary;
    if (extraOffer.riderId && s.riders.get(extraOffer.riderId)?.teamId === s.focus) {   // verlenging: alleen het verschil, en alleen vanaf 2028
      if (year === YEAR) offer = 0;
      else { const row = s.db.prepare('SELECT salary, contract_until FROM riders WHERE id = ?').get(extraOffer.riderId) as any; if ((row.contract_until ?? YEAR) >= year) offer -= row.salary; }
    }
  }
  const budget = riderBudget(s, year);
  const room = budget - pay - reserved - offer;
  return { budget, pay, reserved, room, rows: [{ label: 'Rennersbudget bestuur', amount: budget }, { label: 'Salarissen', amount: -pay }, { label: 'Gereserveerd (bedenktijd)', amount: -reserved }, ...(offer ? [{ label: 'Dit aanbod', amount: -offer }] : [])] };
}
/** Korte regel voor bij een contractformulier */
export function roomLine(s: Season, salary: number, until: number, riderId?: number, from = YEAR) {
  const now = salaryRoom(s, YEAR, { salary, until, riderId, from }), next = salaryRoom(s, YEAR + 1, { salary, until, riderId, from });
  const c = (v: number) => `<b style="color:${v < 0 ? '#ff7a7a' : 'var(--ok, #6fdc8c)'}">${v < 0 ? '−' : ''}${eur(Math.abs(v))}</b>`;
  return `Na dit aanbod: salarisruimte ${YEAR} ${c(now.room)} · ${YEAR + 1} ${c(next.room)}${now.room < 0 || next.room < 0 ? ' – over het budget: het verschil komt uit de kas en het bestuur kijkt mee' : ''}`;
}

// ------------------------------------------------ maandelijkse reactie van het bestuur
/** Hoe de doelen ervoor staan ten opzichte van de tijd in het seizoen: +1 op schema, −1 achter */
export function goalsOnTrack(s: Season): { score: number; text: string } {
  const k = contract(s); const goals: Goal[] = k.goals ?? [];
  if (!goals.length) return { score: 0, text: 'geen doelen' };
  const frac = clamp((Date.parse(s.date) - Date.parse('2027-01-01')) / (365 * 864e5), 0.05, 1);
  let on = 0, behind = 0;
  for (const g of goals) {
    const p = goalProgress(s, g);
    if (p.done) { on++; continue; }
    if (g.type === 'ita_rank') { if (p.value <= g.target + 1) on++; else behind++; continue; }
    if (p.value >= g.target * frac * 0.85) on++; else behind++;
  }
  return { score: on > behind ? 1 : behind > on ? -1 : 0, text: `${on} van ${goals.length} doelen op schema` };
}
/** De factoren achter de tevredenheid, voor het bestuursscherm */
export function satisfactionFactors(s: Season) {
  const r = salaryRoom(s, YEAR); const g = goalsOnTrack(s); const cash = balance(s.db);
  const conds = conditions(s).map(c => ({ c, p: goalProgress(s, c.goal) }));
  return [
    { label: 'Doelen', good: g.score >= 0, text: g.text },
    { label: 'Salarissen', good: r.room >= 0, text: r.room >= 0 ? `binnen het rennersbudget (nog ${eur(r.room)} ruimte)` : `${eur(-r.room)} boven het rennersbudget` },
    { label: 'Kas', good: cash >= 0, text: cash >= 0 ? `${eur(cash)} in kas` : `staat ${eur(-cash)} rood` },
    ...(conds.length ? [{ label: 'Voorwaarden', good: conds.every(x => x.p.done), text: conds.map(x => `${x.c.goal.label.replace('Voorwaarde extra salarisruimte: ', '')} (${x.p.text})`).join('; ') }] : []),
  ];
}
export function boardMonthly(s: Season, d: string) {
  if (d.slice(8) !== '01' || d.slice(5, 7) === '01') return;
  const g = goalsOnTrack(s);
  if (g.score) setTrust(s, trust(s) + g.score, g.score > 0 ? `doelen op schema (${g.text})` : `doelen lopen achter (${g.text})`);
  if (balance(s.db) < 0) setTrust(s, trust(s) - 1, 'de kas staat rood');
  const r = salaryRoom(s, YEAR);
  if (r.room < 0) {
    const pct = -r.room / Math.max(1, r.budget);
    const drop = Math.round(clamp(3 + pct * 40, 3, 15));
    setTrust(s, trust(s) - drop, `salarissen ${Math.round(pct * 100)}% boven het rennersbudget`);
    const t = trust(s);
    s.message('bestuur', t < 15 ? 'Het bestuur grijpt in' : 'Het bestuur maakt zich zorgen over de salarissen',
      t < 15 ? `De salarissen liggen ${eur(-r.room)} boven het rennersbudget en de tevredenheid van het bestuur is zeer laag. Tot de salarissen weer binnen het budget vallen, keurt het bestuur geen nieuwe contracten meer goed.`
        : `De salarissen liggen ${eur(-r.room)} boven het rennersbudget. Het verschil gaat uit de kas. Tevredenheid van het bestuur: ${t} (${TRUST_NAME(t)}). Vraag om meer ruimte of breng de salarissen omlaag.`, 'bestuur');
  } else if (trust(s) < 70) setTrust(s, trust(s) + 1, 'salarissen binnen het budget');
}

// ------------------------------------------------ verzoek om meer ruimte
export const REASONS: Record<string, string> = { klassement: 'versterking voor het klassement', talent: 'een talent vasthouden', vervanging: 'vervanging van een vertrekker', algemeen: 'algemeen' };
export function lastRequest(s: Season) { return s.db.prepare('SELECT * FROM board_requests ORDER BY id DESC LIMIT 1').get() as any; }
export function requestBlocked(s: Season): string | null {
  const l = lastRequest(s);
  if (l?.status === 'wacht') return 'je hebt al een verzoek lopen';
  if (l && addDays(l.made, 60) > s.date) return `je kunt pas weer vanaf ${addDays(l.made, 60).split('-').reverse().join('-')} een verzoek doen (1× per 2 maanden)`;
  return null;
}
export function requestMore(s: Season, amount: number, reason: string, riderId: number | null) {
  const no = requestBlocked(s); if (no) return no;
  if (!(amount >= 1000)) return 'vraag minstens € 1.000';
  if (!REASONS[reason]) reason = 'algemeen';
  const R = rng(hashSeed(`${s.seed}-verzoek-${s.date}`));
  s.db.prepare("INSERT INTO board_requests (made, decide, amount, reason, rider_id, status) VALUES (?, ?, ?, ?, ?, 'wacht')").run(s.date, addDays(s.date, R.int(3, 7)), Math.round(amount), reason, riderId);
  return null;
}
export function boardDaily(s: Season, d: string) {
  for (const q of s.db.prepare("SELECT * FROM board_requests WHERE status = 'wacht' AND decide <= ?").all(d) as any[]) {
    const R = rng(hashSeed(`${s.seed}-besluit-${q.id}`));
    const budget = riderBudget(s, YEAR);
    const frac = q.amount / Math.max(1, budget);
    const rep = reputation(s).score;
    const cash = balance(s.db);
    const teamAvg = (() => { const ids = s.teams.get(s.focus!)!.riders; return ids.reduce((a, id) => a + (s.riders.get(id)?.avg ?? 0), 0) / Math.max(1, ids.length); })();
    const riderGood = q.rider_id && (s.riders.get(q.rider_id)?.avg ?? 0) > teamAvg + 3;
    const asked = (s.db.prepare("SELECT count(*) n FROM board_requests WHERE status != 'wacht'").get() as any).n;
    let score = trust(s) / 100 * 0.45 + rep / 100 * 0.3 + clamp(cash / Math.max(1, budget), -0.5, 1) * 0.25 + (riderGood ? 0.1 : 0) + (q.reason === 'vervanging' ? 0.05 : 0)
      - clamp(frac * 1.6, 0, 0.6) - asked * 0.04 + R.normal(0, 0.06);
    let status: string, granted = 0, cond: Goal | null = null, text: string;
    if (score >= 0.5) { status = 'ja'; granted = q.amount; text = `Het bestuur gaat akkoord: het rennersbudget gaat ${eur(granted)} omhoog, ook voor 2028.`; }
    else if (score >= 0.38) {
      status = 'voorwaarde'; granted = q.amount;
      const wins = (s.db.prepare(`SELECT count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE sl.team_id = ? AND x.rank = 1`).get(s.focus) as any).n;
      cond = { type: 'wins', target: wins + clamp(Math.round(frac * 20), 1, 4), label: `Voorwaarde extra salarisruimte: minimaal ${wins + clamp(Math.round(frac * 20), 1, 4)} zeges dit seizoen` };
      text = `Het bestuur gaat akkoord (${eur(granted)} erbij, ook voor 2028), op voorwaarde dat jullie dit seizoen minimaal ${cond.target} zeges halen. Lukt dat niet, dan daalt de tevredenheid flink.`;
    } else if (score >= 0.25) { status = 'deels'; granted = Math.round(q.amount * 0.5 / 1000) * 1000; text = `Het bestuur geeft de helft: ${eur(granted)} extra rennersbudget, ook voor 2028.`; }
    else { status = 'nee'; text = trust(s) < 40 ? 'Het bestuur weigert: het is daarvoor nu niet tevreden genoeg.' : frac > 0.3 ? 'Het bestuur weigert: dit is te veel in één keer.' : cash < 0 ? 'Het bestuur weigert: de kas staat er niet goed voor.' : 'Het bestuur weigert: het ziet er nu geen reden voor.'; }
    s.db.prepare('UPDATE board_requests SET status = ?, granted = ?, cond = ?, answer = ?, answered = ? WHERE id = ?').run(status, granted, cond ? JSON.stringify(cond) : null, text, d, q.id);
    if (granted) { const ins = s.db.prepare('INSERT INTO budget_adj (year, amount, source) VALUES (?, ?, ?)'); ins.run(YEAR, granted, `verzoek ${q.id}`); ins.run(YEAR + 1, granted, `verzoek ${q.id}`); }
    s.message('bestuur', `Bestuur: verzoek om meer salarisruimte – ${status === 'ja' ? 'akkoord' : status === 'voorwaarde' ? 'akkoord met voorwaarde' : status === 'deels' ? 'deels toegekend' : 'geweigerd'}`, text, `verzoek:${q.id}`);
  }
}
/** Lopende voorwaarden (voor het bestuursscherm) */
export const conditions = (s: Season) => (s.db.prepare("SELECT * FROM board_requests WHERE status = 'voorwaarde'").all() as any[]).map(q => ({ ...q, goal: JSON.parse(q.cond) as Goal }));
