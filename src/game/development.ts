/**
 * Ontwikkeling van alle renners, elke maand (de grote stap in de winter volgt met fase 6).
 * Jong: groei naar de potentie (sneller bij betere training, genoeg koersdagen, zonder lange blessures).
 * 25–29: ongeveer stabiel. Vanaf ±31: langzaam achteruit, eerst explosiviteit, later uithouding.
 */
import { rng, hashSeed, clamp } from '../import/util.ts';
import type { Season } from './season.ts';
import { staffQ } from './economy.ts';
import { devBoost } from './market.ts';
import { blockDevFactor } from './training.ts';

export const KEYS = ['flat', 'cobble', 'hill', 'mountain', 'sprint', 'leadout', 'tt_long', 'tt_short', 'prologue', 'gc', 'oneday'] as const;
export const FOCUS: Record<string, [string, string[]]> = {
  algemeen: ['Algemeen (trainer kiest)', []], klimmen: ['Klimmen', ['mountain', 'hill', 'gc']], tijdrijden: ['Tijdrijden', ['tt_long', 'tt_short', 'prologue']],
  sprint: ['Sprint', ['sprint', 'leadout']], kasseien: ['Kasseien en klassiekers', ['cobble', 'oneday', 'flat']], heuvels: ['Heuvels en punch', ['hill', 'oneday']],
};
const EXPLOSIVE = new Set(['sprint', 'prologue', 'hill', 'leadout']);
const TRAIN: Record<string, number> = { WT: 1.25, PRT: 1.1, CT: 0.95, CLUB: 0.85, LOC: 0.8, FA: 0.7 };

export function focusOf(s: Season, id: number) { return (s.db.prepare('SELECT focus FROM training_focus WHERE rider_id = ?').get(id) as any)?.focus ?? 'algemeen'; }
export function setFocus(s: Season, id: number, focus: string) {
  if (!FOCUS[focus]) return;
  s.db.prepare('INSERT OR REPLACE INTO training_focus (rider_id, focus) VALUES (?, ?)').run(id, focus);
}

/** Op de 1e van elke maand */
export function developMonthly(s: Season, date: string) {
  const R = rng(hashSeed(`${s.seed}-dev-${date}`));
  const month = +date.slice(5, 7);
  const rows = s.db.prepare(`SELECT r.*, COALESCE(t.class, 'FA') cls FROM riders r LEFT JOIN teams t ON t.id = r.team_id`).all() as any[];
  const upd = s.db.prepare(`UPDATE riders SET ${KEYS.map(k => `${k} = @${k}`).join(', ')}, average = @average, potential = @potential WHERE id = @id`);
  const log = s.db.prepare('INSERT OR REPLACE INTO rating_log (rider_id, date, average, ratings) VALUES (?, ?, ?, ?)');
  const trainerQ = s.manual && s.focus ? staffQ(s, 'trainer') : 0;
  const camped = new Set<number>();
  for (const c of s.db.prepare('SELECT riders, end FROM camps WHERE done = 1').all() as any[]) if (c.end >= addMonths(date, -1)) for (const id of JSON.parse(c.riders)) camped.add(id);
  const focusMap = new Map((s.db.prepare('SELECT rider_id, focus FROM training_focus').all() as any[]).map(x => [x.rider_id, x.focus]));
  for (const row of rows) {
    const sr = s.riders.get(row.id); const st = s.state.get(row.id);
    if (!sr || !st) continue;
    const age = sr.age + (month - 1) / 12;
    const mine = s.manual && row.team_id === s.focus;
    // trainingsfactor
    let train = mine ? 0.9 + trainerQ / 250 : TRAIN[row.cls] ?? 1;
    if (camped.has(row.id)) train *= 1.2;
    if (mine) train *= devBoost(s, row.id, date) * blockDevFactor(s, row.id, date);   // stagiaire / stage elders, en het trainingsplan
    const expected = Math.max(1, (st.target_days || 55) * (month - 1) / 12);
    const racing = month <= 2 ? 1 : 0.7 + 0.3 * Math.min(1.2, st.race_days / expected);
    const injured = st.injury_until && st.injury_until >= addMonths(date, -1) && st.injury && !/ziek/.test(st.injury) ? 0.5 : 1;
    // groei in "gemiddelde"-punten deze maand
    const gap = row.potential - row.average;
    let delta = 0;
    if (age < 25) delta = Math.max(0, gap) * (age < 22 ? 0.017 : 0.03) * train * racing * injured;
    else if (age < 30) delta = Math.max(0, gap) * 0.006 * train * injured;
    if (age >= 31) delta -= 0.04 * (age - 30) * (injured < 1 ? 1.3 : 1);
    delta += R.normal(0, 0.15);
    // doorbraak (jong) of stagnatie: ±2% per jaar
    let potential = row.potential;
    if (age <= 23 && R.next() < 0.0017) potential = clamp(potential + R.int(4, 8), 1, 99);
    else if (age <= 25 && R.next() < 0.0017) potential = Math.max(row.average, potential - R.int(3, 6));
    if (Math.abs(delta) < 0.01 && potential === row.potential) continue;
    // verdelen over de ratings: focus of de eigen sterke punten
    const fk = mine ? FOCUS[focusMap.get(row.id) ?? 'algemeen']?.[1] ?? [] : [];
    const tops = [...KEYS].sort((a, b) => row[b] - row[a]).slice(0, 4);
    const w: Record<string, number> = {};
    for (const k of KEYS) {
      let x = 1;
      if (delta > 0) x = fk.length ? (fk.includes(k) ? 2.6 : 0.5) : (tops.includes(k) ? 1.6 : 0.8);
      else x = age < 34 ? (EXPLOSIVE.has(k) ? 1.8 : 0.6) : (EXPLOSIVE.has(k) ? 1.3 : 1);
      w[k] = x;
    }
    const sumW = KEYS.reduce((a, k) => a + w[k], 0);
    const out: any = { id: row.id, potential };
    for (const k of KEYS) out[k] = clamp(+(row[k] + delta * w[k] * KEYS.length / sumW).toFixed(2), 1, 99);
    out.average = clamp(+(row.average + delta).toFixed(2), 1, 99);
    upd.run(out);
    for (const k of KEYS) (sr.r as any)[k] = out[k];
    sr.r.average = out.average; sr.avg = Math.round(out.average);
    if (mine) log.run(row.id, date, out.average, JSON.stringify(Object.fromEntries(KEYS.map(k => [k, out[k]]))));
  }
  s.fitCache?.clear?.();
}

/** Beginstand (januari) voor de pijltjes ▲▼ */
export function snapshotStart(s: Season, date: string) {
  const ins = s.db.prepare('INSERT OR IGNORE INTO rating_log (rider_id, date, average, ratings) VALUES (?, ?, ?, ?)');
  for (const id of s.teams.get(s.focus!)?.riders ?? []) {
    const r = s.db.prepare('SELECT * FROM riders WHERE id = ?').get(id) as any;
    ins.run(id, '0000-start', r.average, JSON.stringify(Object.fromEntries(KEYS.map(k => [k, r[k]]))));
  }
  void date;
}

function addMonths(date: string, n: number) { const d = new Date(date + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); }
