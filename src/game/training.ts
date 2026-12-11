/**
 * v0.12: trainingsplan met blokken.
 * Per renner blokken op een tijdlijn: rust, basis, intensief, hoogtestage, koersspecifiek, taper.
 * Effect (alleen eigen ploeg): dagelijks op vermoeidheid, wekelijks op de vorm, maandelijks op de ontwikkeling.
 * De trainer kan per renner een schema naar een doel (vormpiek) maken; met delegeren doet hij dat zelf.
 */
import { addDays, daysBetween, clamp } from '../import/util.ts';
import type { Season } from './season.ts';
import { book, delegationMode, staffQ } from './economy.ts';

export type Block = 'rust' | 'basis' | 'intensief' | 'hoogte' | 'specifiek' | 'taper';
export const BLOCKS: Record<Block, { l: string; color: string; fat: number; form: number; dev: number; cost: number; help: string }> = {
  rust: { l: 'Rust', color: '#5b7c86', fat: -0.015, form: -0.002, dev: 0.9, cost: 0, help: 'herstel na een zware periode of blessure; vorm zakt iets' },
  basis: { l: 'Basis', color: '#4fc3f7', fat: 0, form: 0.001, dev: 1.12, cost: 0, help: 'rustige opbouw: ontwikkeling, weinig vermoeidheid' },
  intensief: { l: 'Intensief', color: '#f2994a', fat: 0.008, form: 0.004, dev: 1.25, cost: 0, help: 'vorm en ontwikkeling stijgen snel, maar meer vermoeidheid en iets meer kans op ziekte' },
  hoogte: { l: 'Hoogtestage', color: '#bb6bd9', fat: 0.005, form: 0.005, dev: 1.3, cost: 120, help: 'groot effect op vorm en klimmen; kost ± € 120 per renner per dag' },
  specifiek: { l: 'Koersspecifiek', color: '#f2c14e', fat: 0.004, form: 0.003, dev: 1.1, cost: 0, help: 'gericht op een doel: de laatste weken ervoor' },
  taper: { l: 'Taper', color: '#6fdc8c', fat: -0.02, form: 0.002, dev: 1, cost: 0, help: 'korte afbouw vlak voor het doel: fris aan de start' },
};

export interface TBlock { id: number; rider_id: number; kind: Block; start: string; end: string; by: string }
export const blocksOf = (s: Season, id: number) => s.db.prepare('SELECT * FROM training_blocks WHERE rider_id = ? ORDER BY start').all(id) as unknown as TBlock[];
export function blockAt(s: Season, id: number, date: string): TBlock | undefined {
  let c = (s as any)._tb as Map<number, TBlock[]> | undefined;
  if (!c) { c = new Map(); for (const b of s.db.prepare('SELECT * FROM training_blocks').all() as unknown as TBlock[]) { if (!c.has(b.rider_id)) c.set(b.rider_id, []); c.get(b.rider_id)!.push(b); } (s as any)._tb = c; }
  return c.get(id)?.find(b => b.start <= date && b.end >= date);
}
const clearCache = (s: Season) => { (s as any)._tb = undefined; };

export function addBlock(s: Season, ids: number[], kind: Block, start: string, end: string, by = 'speler') {
  if (!BLOCKS[kind]) return 'onbekend blok';
  if (end < start) return 'de einddatum ligt vóór de begindatum';
  if (start < s.date) return 'een blok kan niet in het verleden beginnen';
  if (daysBetween(start, end) > 70) return 'een blok duurt maximaal 10 weken';
  const team = s.teams.get(s.focus!)!;
  for (const id of ids) {
    if (!team.riders.includes(id)) continue;
    // overlappende blokken inkorten of weghalen
    for (const b of blocksOf(s, id)) {
      if (b.end < start || b.start > end) continue;
      if (b.start < start) s.db.prepare('UPDATE training_blocks SET end = ? WHERE id = ?').run(addDays(start, -1), b.id);
      else if (b.end > end) s.db.prepare('UPDATE training_blocks SET start = ? WHERE id = ?').run(addDays(end, 1), b.id);
      else s.db.prepare('DELETE FROM training_blocks WHERE id = ?').run(b.id);
    }
    s.db.prepare('INSERT INTO training_blocks (rider_id, kind, start, end, by) VALUES (?, ?, ?, ?, ?)').run(id, kind, start, end, by);
  }
  clearCache(s);
  return null;
}
export function clearBlocks(s: Season, id: number) { s.db.prepare('DELETE FROM training_blocks WHERE rider_id = ? AND end >= ?').run(id, s.date); clearCache(s); }

/** Trainer: schema richting een doel (vormpiek) */
export function planTowards(s: Season, id: number, raceId: string, by = 'trainer') {
  const spec = s.specById.get(raceId); if (!spec) return 'onbekende koers';
  const d = spec.race.start_date;
  if (daysBetween(s.date, d) < 8) return 'het doel ligt te dichtbij voor een schema';
  const st = s.state.get(id); if (!st) return 'onbekende renner';
  if (!st.peaks.some(p => p.race === raceId)) {
    st.peaks = [...st.peaks.filter(p => p.date >= s.date), { race: raceId, date: d }].slice(-3);
    s.db.prepare('UPDATE rider_state SET peaks = ? WHERE rider_id = ?').run(JSON.stringify(st.peaks), id);
  }
  const q = staffQ(s, 'trainer');
  const start = (x: string) => (x < s.date ? s.date : x);
  const plan: [Block, string, string][] = [];
  const hard: Block = q >= 60 && daysBetween(s.date, d) >= 40 ? 'hoogte' : 'intensief';
  if (daysBetween(s.date, addDays(d, -22)) > 0) plan.push([hard, start(addDays(d, -42)), addDays(d, -22)]);
  plan.push(['specifiek', start(addDays(d, -21)), addDays(d, -6)]);
  plan.push(['taper', start(addDays(d, -5)), addDays(d, -1)]);
  plan.push(['rust', addDays(spec.race.end_date, 1), addDays(spec.race.end_date, 3)]);
  for (const [k, a, b] of plan) if (b >= a) addBlock(s, [id], k, a, b, by);
  return null;
}

/** Dagelijks effect van de blokken (alleen eigen ploeg) */
export function trainingDaily(s: Season, date: string) {
  if (!s.manual || !s.focus) return;
  const monday = new Date(date + 'T00:00:00Z').getUTCDay() === 1;
  let cost = 0;
  for (const id of s.teams.get(s.focus)!.riders) {
    const b = blockAt(s, id, date); if (!b) continue;
    const st = s.state.get(id)!; const e = BLOCKS[b.kind];
    if (st.busy_until && st.busy_until > date) continue;   // in koers: koersen is ook training
    st.fatigue = clamp(st.fatigue + e.fat, 0, 0.95);
    if (monday) st.form_base = clamp(st.form_base + e.form, 0.94, 1.07);
    if (b.kind === 'intensief' && st.fatigue > 0.5 && s.R.next() < 0.0006) (s as any).injure(id, s.R.int(3, 8), 'ziek (overtraind)', date);
    cost += e.cost;
  }
  if (cost && monday) book(s.db, date, 'training', -cost * 7, 'Hoogtestages (week)');
  if (date.slice(8) === '01' || monday) autoPlan(s);
}
/** Ontwikkelingsfactor voor de maandelijkse ontwikkeling: gemiddelde over de afgelopen 30 dagen */
export function blockDevFactor(s: Season, id: number, date: string) {
  let sum = 0;
  for (let i = 1; i <= 30; i++) { const b = blockAt(s, id, addDays(date, -i)); sum += b ? BLOCKS[b.kind].dev : 1; }
  return sum / 30;
}
/** Gedelegeerd: de trainer plant naar de doelen van elke renner zonder plan */
function autoPlan(s: Season) {
  if (delegationMode(s.db, 'trainingsplan') !== 'automatisch') return;
  for (const id of s.teams.get(s.focus!)!.riders) {
    const st = s.state.get(id)!;
    const next = st.peaks.filter(p => p.date > addDays(s.date, 10)).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (!next) { if (!blockAt(s, id, s.date) && st.fatigue > 0.55) addBlock(s, [id], 'rust', s.date, addDays(s.date, 4), 'trainer'); continue; }
    if (blocksOf(s, id).some(b => b.end >= s.date && b.by === 'trainer')) continue;
    planTowards(s, id, next.race, 'trainer');
  }
}
/** Verwachte vorm de komende weken (voor de vormcurve) */
export function formProjection(s: Season, id: number, days = 56) {
  const st = s.state.get(id)!;
  let base = st.form_base; const out: { date: string; form: number }[] = [];
  for (let i = 0; i <= days; i++) {
    const d = addDays(s.date, i);
    const b = blockAt(s, id, d);
    if (new Date(d + 'T00:00:00Z').getUTCDay() === 1) base = clamp(base + (b ? BLOCKS[b.kind].form : 0) - (base - 1) * 0.15 + 0.0005, 0.94, 1.07);
    let f = base; for (const p of st.peaks) { const dd = daysBetween(d, p.date); f += 0.05 * Math.exp(-((dd / 14) ** 2)); }
    out.push({ date: d, form: f });
  }
  return out;
}
