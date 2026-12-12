/**
 * v0.11.3: stafcontracten verlengen.
 * Een staflid denkt 2–5 dagen na. Hij kijkt naar het salaris (± zijn huidige salaris plus 0–10% opslag naar kwaliteit)
 * en naar het aanzien van de ploeg. Wordt het niets, dan vertrekt hij na dit seizoen (de jaarwissel volgt in fase 6).
 */
import { rng, hashSeed, addDays, clamp } from '../import/util.ts';
import type { Season } from './season.ts';
import { teamReputation } from './economy.ts';
import { nlD } from './scouting.ts';
import { Y, NY } from './year.ts';

const eur = (n: number) => `€ ${Math.round(n).toLocaleString('nl-NL')}`;
const row = (s: Season, id: number) => s.db.prepare('SELECT * FROM staff WHERE id = ?').get(id) as any;
export const staffAsk = (s: Season, id: number, until: number) => { const x = row(s, id); return Math.round(x.salary * (1 + clamp((x.quality - 45) / 450, 0, 0.1)) * (until >= (NY() + 1) ? 1.03 : 1) / 500) * 500; };
export const staffPending = (s: Season, id: number) => s.db.prepare("SELECT * FROM staff_offers WHERE staff_id = ? AND status = 'bedenktijd'").get(id) as any;
export const staffNext = (s: Season, id: number) => s.db.prepare('SELECT * FROM staff_next WHERE staff_id = ?').get(id) as any;
export const staffLeaving = (s: Season, id: number) => !!s.db.prepare('SELECT 1 FROM staff_leaving WHERE staff_id = ?').get(id);

export function offerStaffExtension(s: Season, id: number, salary: number, until: number) {
  const x = row(s, id);
  if (!x || x.team_id !== s.focus) return 'dit staflid werkt niet voor jouw ploeg';
  if (staffPending(s, id)) return `${x.name} denkt nog na over je vorige aanbod`;
  if (staffNext(s, id)) return `${x.name} heeft al verlengd`;
  if (staffLeaving(s, id)) return `${x.name} heeft al besloten te vertrekken`;
  if ((x.until ?? Y()) >= NY()) return 'zijn contract loopt nog niet af';
  if (until < NY() || until > (NY() + 1)) return `verlengen kan t/m ${NY()} of ${NY() + 1}`;
  if (!(salary >= 1000)) return 'ongeldig salaris';
  const R = rng(hashSeed(`${s.seed}-stafaanbod-${id}-${s.date}`));
  s.db.prepare('INSERT INTO staff_offers (staff_id, salary, until, made, decide) VALUES (?, ?, ?, ?, ?)').run(id, Math.round(salary), until, s.date, addDays(s.date, R.int(2, 5)));
  return null;
}

export function decideStaffOffers(s: Season, date: string) {
  for (const o of s.db.prepare("SELECT * FROM staff_offers WHERE status = 'bedenktijd' AND decide <= ?").all(date) as any[]) {
    const x = row(s, o.staff_id); if (!x) continue;
    const ask = staffAsk(s, o.staff_id, o.until);
    const ambitious = (x.min_level ?? 0) > teamReputation(s);
    let status: string, answer: string;
    if (ambitious) { status = 'geweigerd'; answer = `${x.name} wil naar een ploeg met meer aanzien en vertrekt na dit seizoen`; s.db.prepare('INSERT OR REPLACE INTO staff_leaving (staff_id, date) VALUES (?, ?)').run(o.staff_id, date); }
    else if (o.salary >= ask * 0.95) { status = 'getekend'; answer = `${x.name} verlengt t/m ${o.until} voor ${eur(o.salary)} per jaar (vanaf ${NY()})`; s.db.prepare('INSERT OR REPLACE INTO staff_next (staff_id, salary, until) VALUES (?, ?, ?)').run(o.staff_id, o.salary, o.until); }
    else if (o.salary >= ask * 0.8) { status = 'tegenbod'; answer = `${x.name} wil blijven, maar vraagt ${eur(ask)} per jaar`; }
    else { status = 'geweigerd'; answer = `${x.name} vindt ${eur(o.salary)} te weinig en vertrekt na dit seizoen`; s.db.prepare('INSERT OR REPLACE INTO staff_leaving (staff_id, date) VALUES (?, ?)').run(o.staff_id, date); }
    s.db.prepare('UPDATE staff_offers SET status = ?, answer = ? WHERE id = ?').run(status, answer, o.id);
    s.message('staf', `Staf: ${x.name} – ${status === 'getekend' ? 'verlengd' : status === 'tegenbod' ? 'tegenvoorstel' : 'vertrekt'}`, answer + '.', 'staf');
  }
}
/** Stopmoment bij een antwoord van een staflid (dag erna) */
export function staffStop(s: Season, d: string) {
  const o = s.db.prepare("SELECT * FROM staff_offers WHERE decide = ? AND status != 'bedenktijd' LIMIT 1").get(addDays(d, -1)) as any;
  return o ? `melding:${o.answer}.` : null;
}
export { nlD };
