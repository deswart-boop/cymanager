/**
 * v0.11.3: maandelijks statusrapport.
 * Op de 1e van elke maand komt een rapport over de vorige maand in het Postvak (de klok stopt er niet voor).
 * De gegevens worden bij het maken vastgelegd, zodat een oud rapport later hetzelfde blijft.
 */
import { addDays, clamp } from '../import/util.ts';
import type { Season } from './season.ts';
import { balance } from './economy.ts';
import { salaryRoom, trust, TRUST_NAME, goalsOnTrack } from './board.ts';
import { goalProgress, type Goal } from './manager.ts';
import { reputation } from './reputation.ts';
import { Y, NY, D } from './year.ts';

const MONTH = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
export const monthName = (m: string) => `${MONTH[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
const eur = (n: number) => `€ ${Math.round(n).toLocaleString('nl-NL')}`;

export interface MonthReport {
  month: string; from: string; to: string;
  highlights: string[]; lowlights: string[];
  fin: { start: number; end: number; income: [string, number][]; expense: [string, number][]; room27: number; room28: number };
  board: { trust: number; delta: number; name: string; goals: { label: string; text: string; done: boolean }[]; onTrack: string; requests: string[] };
  scout: { done: string[]; running: string[]; found: number; shortlist: number };
  riders: { id: number; name: string; form: number; fatigue: number; days: number; target: number; status: string; note: string }[];
  training: { up: [number, string, number][]; down: [number, string, number][]; camps: string[] };
  next: { races: string[]; deadlines: string[] };
}

export function makeMonthReport(s: Season, month: string): MonthReport {
  const from = `${month}-01`; const to = addDays(addDays(from, 32).slice(0, 8) + '01', -1);
  const team = s.focus!; const ids = s.teams.get(team)!.riders;
  const name = (id: number) => s.riders.get(id)?.name ?? '?';
  const resIn = `FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id JOIN reports rp ON rp.race_id = x.race_id AND rp.stage_no = x.stage_no JOIN races ra ON ra.id = x.race_id
    WHERE sl.team_id = ? AND rp.date BETWEEN ? AND ?`;
  const wins = s.db.prepare(`SELECT x.rider_id, ra.name, ra.is_stage_race, rp.label ${resIn} AND x.rank = 1`).all(team, from, to) as any[];
  const podia = (s.db.prepare(`SELECT count(*) n ${resIn} AND x.rank BETWEEN 2 AND 3`).get(team, from, to) as any).n;
  const dnf = (s.db.prepare(`SELECT count(*) n ${resIn} AND x.status != 'ok'`).get(team, from, to) as any).n;
  const pts = (s.db.prepare('SELECT COALESCE(sum(points), 0) p FROM uci_points WHERE team_id = ? AND date BETWEEN ? AND ?').get(team, from, to) as any).p;
  const msgs = (kind: string) => s.db.prepare('SELECT title, body FROM messages WHERE kind = ? AND date BETWEEN ? AND ?').all(kind, from, to) as any[];
  const signed = s.db.prepare("SELECT rider_id, kind FROM contract_offers WHERE status = 'getekend' AND decide BETWEEN ? AND ?").all(from, to) as any[];
  const refused = s.db.prepare("SELECT rider_id FROM contract_offers WHERE status = 'geweigerd' AND decide BETWEEN ? AND ?").all(from, to) as any[];
  const leaving = s.db.prepare('SELECT rider_id, team_id FROM leaving WHERE date BETWEEN ? AND ?').all(from, to) as any[];
  const newSponsors = msgs('sponsor').filter(m => /^Nieuwe sponsor/.test(m.title));
  const injuries = msgs('blessure');
  // ontwikkeling deze maand (rating_log heeft een stand op de 1e van elke maand)
  const logAt = (d: string) => new Map((s.db.prepare('SELECT rider_id, average FROM rating_log WHERE date = ?').all(d) as any[]).map(x => [x.rider_id, x.average as number]));
  const startLog = logAt(from), endLog = logAt(addDays(to, 1));
  const dev = ids.map(id => { const a = startLog.get(id), b = endLog.get(id) ?? (s.db.prepare('SELECT average FROM riders WHERE id = ?').get(id) as any).average; return a == null ? null : [id, name(id), Math.round((b - a) * 10) / 10] as [number, string, number]; }).filter(Boolean) as [number, string, number][];
  const up = dev.filter(x => x[2] >= 0.3).sort((a, b) => b[2] - a[2]).slice(0, 4), down = dev.filter(x => x[2] <= -0.3).sort((a, b) => a[2] - b[2]).slice(0, 3);
  const highlights: string[] = [];
  for (const w of wins) highlights.push(`🏆 ${name(w.rider_id)} wint ${w.is_stage_race ? `${w.label ?? 'een rit'} in ${w.name}` : w.name}`);
  if (podia) highlights.push(`🥈 ${podia} keer op het podium`);
  if (pts) highlights.push(`📈 ${pts} UCI-punten gepakt`);
  for (const x of up.filter(x => x[2] >= 1.5)) highlights.push(`🚀 ${x[1]} maakt een sprong: +${x[2]} gemiddeld`);
  for (const m of newSponsors) highlights.push(`🤝 ${m.title}`);
  for (const x of signed) highlights.push(`✍️ ${name(x.rider_id)} ${x.kind === 'verlenging' ? 'verlengt zijn contract' : x.kind === 'volgend' ? `tekent voor ${NY()}` : 'tekent bij de ploeg'}`);
  const lowlights: string[] = [];
  for (const m of injuries) lowlights.push(`🚑 ${m.title}`);
  if (dnf) lowlights.push(`❌ ${dnf} keer niet uitgereden`);
  const cashEnd = balance(s.db);
  const startCash = (s.db.prepare('SELECT COALESCE(sum(amount), 0) a FROM finance WHERE date < ?').get(from) as any).a;
  const endCash = (s.db.prepare('SELECT COALESCE(sum(amount), 0) a FROM finance WHERE date <= ?').get(to) as any).a;
  if (endCash < 0) lowlights.push(`💸 De kas staat ${eur(-endCash)} rood`);
  for (const x of refused) lowlights.push(`🙅 ${name(x.rider_id)} wees je aanbod af`);
  for (const x of leaving) lowlights.push(`↗ ${name(x.rider_id)} vertrekt na dit seizoen naar ${s.teams.get(x.team_id)?.name ?? 'een andere ploeg'}`);
  for (const x of down.filter(x => x[2] <= -1.5)) lowlights.push(`📉 ${x[1]} gaat achteruit: ${x[2]} gemiddeld`);
  if (!wins.length && !podia && dnf === 0 && !highlights.length) highlights.push('Een rustige maand zonder uitschieters');
  const cat = s.db.prepare('SELECT category, sum(amount) a FROM finance WHERE date BETWEEN ? AND ? GROUP BY category ORDER BY a DESC').all(from, to) as any[];
  const blog = s.db.prepare('SELECT value FROM board_log WHERE date < ? ORDER BY id DESC LIMIT 1').get(from) as any;
  const k = JSON.parse(((s.db.prepare("SELECT value FROM game WHERE key = 'contract'").get() as any)?.value) ?? '{}');
  const frac = clamp((Date.parse(to) - Date.parse(D('01-01'))) / (365 * 864e5), 0, 1);
  const riders = ids.map(id => {
    const st = s.state.get(id)!; const r = s.riders.get(id)!;
    const notes: string[] = [];
    if (st.race_days < st.target_days * frac * 0.6 && frac > 0.15) notes.push('rijdt te weinig');
    if (st.race_days > st.target_days * frac * 1.35 && frac > 0.15) notes.push('rijdt veel');
    if (st.fatigue >= 0.7) notes.push('overbelast');
    const c = (s.db.prepare('SELECT contract_until FROM riders WHERE id = ?').get(id) as any).contract_until;
    if (c <= Y() && !s.db.prepare('SELECT 1 FROM contract_next WHERE rider_id = ?').get(id) && !s.db.prepare('SELECT 1 FROM leaving WHERE rider_id = ?').get(id)) notes.push('contract loopt af');
    return { id, name: r.name, form: Math.round(s.form(id, s.date) * 100), fatigue: Math.round(st.fatigue * 100), days: st.race_days, target: st.target_days,
      status: st.injury_until && st.injury_until > s.date ? `🚑 ${st.injury}` : '', note: notes.join(', ') };
  }).sort((a, b) => b.form - a.form);
  const nextFrom = addDays(to, 1), nextTo = addDays(addDays(nextFrom, 32).slice(0, 8) + '01', -1);
  const races = (s.db.prepare(`SELECT r.name, r.class, r.start_date FROM entries e JOIN races r ON r.id = e.race_id WHERE e.team_id = ? AND r.start_date BETWEEN ? AND ? ORDER BY r.start_date`).all(team, nextFrom, nextTo) as any[])
    .map(r => `${+r.start_date.slice(8)} ${MONTH[+r.start_date.slice(5, 7) - 1].slice(0, 3)} · ${r.name} (${r.class})`);
  const deadlines: string[] = [];
  for (const b of s.db.prepare("SELECT * FROM transfer_bids WHERE status = 'open'").all() as any[]) deadlines.push(`Bod op ${name(b.rider_id)}: reageren vóór ${b.expires.split('-').reverse().join('-')}`);
  for (const o of s.db.prepare("SELECT brand, expires FROM sponsors WHERE status = 'aanbod'").all() as any[]) deadlines.push(`Sponsoraanbod ${o.brand}: geldig tot ${o.expires.split('-').reverse().join('-')}`);
  const windows: [string, string][] = [[D('06-01'), 'Continental-venster opent (renners van andere ploegen overnemen)'], [D('07-15'), 'Continental-venster sluit'], [D('08-01'), `Contracten voor ${NY()}, biedingen en stagiaires mogelijk`], [D('08-15'), 'Einde registratieperiode (directe overstap)']];
  for (const [d, t] of windows) if (d >= nextFrom && d <= nextTo) deadlines.push(`${+d.slice(8)} ${MONTH[+d.slice(5, 7) - 1].slice(0, 3)}: ${t}`);
  const camps = (s.db.prepare('SELECT place, start, end, riders FROM camps WHERE start <= ? AND end >= ?').all(to, from) as any[]).map(c => `${c.place} (${JSON.parse(c.riders).length} renners)`);
  const tasks = s.db.prepare('SELECT label, status, end FROM scout_tasks WHERE (status = ? AND end BETWEEN ? AND ?) OR status = ?').all('klaar', from, to, 'bezig') as any[];
  return {
    month, from, to, highlights, lowlights,
    fin: { start: startCash, end: endCash, income: cat.filter(x => x.a > 0).map(x => [x.category, x.a]), expense: cat.filter(x => x.a < 0).map(x => [x.category, x.a]), room27: salaryRoom(s, Y()).room, room28: salaryRoom(s, NY()).room },
    board: { trust: trust(s), delta: trust(s) - (blog?.value ?? 60), name: TRUST_NAME(trust(s)), goals: (k.goals ?? []).map((g: Goal) => { const p = goalProgress(s, g); return { label: g.label, text: p.text, done: p.done }; }), onTrack: goalsOnTrack(s).text,
      requests: (s.db.prepare("SELECT status, answer FROM board_requests WHERE answered BETWEEN ? AND ? OR status = 'wacht'").all(from, to) as any[]).map(q => q.status === 'wacht' ? 'Verzoek om meer salarisruimte: wacht op antwoord' : q.answer) },
    scout: { done: tasks.filter(t => t.status === 'klaar').map(t => t.label), running: tasks.filter(t => t.status === 'bezig').map(t => `${t.label} (klaar ${t.end.split('-').reverse().join('-')})`),
      found: (s.db.prepare('SELECT count(*) n FROM prospect_known WHERE date BETWEEN ? AND ?').get(from, to) as any).n, shortlist: (s.db.prepare('SELECT count(*) n FROM shortlist').get() as any).n },
    riders, training: { up, down, camps }, next: { races, deadlines },
  };
}

/** Dagelijks: op de 1e van de maand het rapport over de vorige maand */
export function monthReportDaily(s: Season, d: string) {
  if (!s.manual || !s.focus || d.slice(8) !== '01' || d <= D('01-01')) return;
  const prev = addDays(d, -1).slice(0, 7);
  if (s.db.prepare('SELECT 1 FROM monthly_reports WHERE month = ?').get(prev)) return;
  const rep = makeMonthReport(s, prev);
  s.db.prepare('INSERT INTO monthly_reports (month, date, data) VALUES (?, ?, ?)').run(prev, d, JSON.stringify(rep));
  const sum = [rep.highlights[0], rep.lowlights[0]].filter(Boolean).join(' · ');
  s.message('rapport', `📋 Maandrapport ${monthName(prev)}`, `${sum}. Kas ${eur(rep.fin.end)}, tevredenheid bestuur ${rep.board.trust} (${rep.board.name}), aanzien ${reputation(s).score}.`, `rapport:${prev}`);
}
