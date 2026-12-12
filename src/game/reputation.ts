/**
 * Aanzien van de spelersploeg (0–100): resultaten, grote koersen, zichtbaarheid en financiële gezondheid.
 * Bepaalt welke staf en renners willen komen, sponsoraanbiedingen en de kans op een wildcard.
 */
import type { Season } from './season.ts';
import { balance } from './economy.ts';
import { stageRepBonus } from './market.ts';

export interface Rep { score: number; parts: { key: string; label: string; value: number; max: number; text: string }[] }

export function reputation(s: Season): Rep {
  const c = (s as any)._rep; if (c && c.date === s.date && c.n === s.db.prepare('SELECT count(*) n FROM finance').get()!['n' as any]) return c.r;
  const r = computeRep(s); (s as any)._rep = { date: s.date, n: (s.db.prepare('SELECT count(*) n FROM finance').get() as any).n, r }; return r;
}
function computeRep(s: Season): Rep {
  const me = s.focus!;
  const pts = (s.db.prepare('SELECT COALESCE(sum(points),0) p FROM uci_points WHERE team_id = ?').get(me) as any).p as number;
  const wins = (s.db.prepare("SELECT count(*) n FROM results r JOIN startlist sl ON sl.race_id = r.race_id AND sl.rider_id = r.rider_id WHERE sl.team_id = ? AND r.rank = 1 AND r.status = 'ok'").get(me) as any).n as number;
  const big = s.db.prepare(`SELECT r.id FROM races r JOIN entries e ON e.race_id = r.id AND e.team_id = ? JOIN race_state st ON st.race_id = r.id WHERE st.status = 'verreden' AND (r.class LIKE '%Pro' OR r.class LIKE '%UWT')`).all(me) as any[];
  const bigTop = (s.db.prepare(`SELECT count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id JOIN races r ON r.id = x.race_id
    WHERE sl.team_id = ? AND x.status = 'ok' AND x.rank BETWEEN 1 AND 10 AND (r.class LIKE '%Pro' OR r.class LIKE '%UWT')`).get(me) as any).n as number;
  const breaks = (s.db.prepare("SELECT count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE sl.team_id = ? AND x.in_break = 1").get(me) as any).n as number;
  const podia = (s.db.prepare("SELECT count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE sl.team_id = ? AND x.status = 'ok' AND x.rank BETWEEN 1 AND 3").get(me) as any).n as number;
  const bal = s.manual ? balance(s.db) : 0;
  const parts = [
    { key: 'basis', label: 'Naam van de ploeg', value: 15, max: 15, text: 'bestaande Italiaanse Continental-ploeg' },
    { key: 'resultaten', label: 'Resultaten', value: Math.min(30, pts / 25), max: 30, text: `${pts} UCI-punten` },
    { key: 'zeges', label: 'Overwinningen', value: Math.min(15, wins * 2.5), max: 15, text: `${wins} zege${wins === 1 ? '' : 's'}` },
    { key: 'groot', label: 'Grote koersen', value: Math.min(15, big.length * 2 + bigTop * 1.5), max: 15, text: `${big.length} .Pro/WorldTour-koersen, ${bigTop}× top 10` },
    { key: 'zichtbaar', label: 'Zichtbaarheid', value: Math.min(15, breaks * 0.5 + podia * 1 + stageRepBonus(s)), max: 15, text: `${breaks}× in de vlucht, ${podia} podiumplaatsen${stageRepBonus(s) ? `, ${stageRepBonus(s) / 3}× talent op stage bij een grotere ploeg` : ''}` },
    { key: 'kas', label: 'Financiële gezondheid', value: bal >= 0 ? Math.min(10, bal / 15000) : Math.max(-15, bal / 8000), max: 10, text: bal >= 0 ? 'kas op orde' : 'de kas staat rood' },
  ];
  const prev = +((s.db.prepare("SELECT value FROM game WHERE key = 'rep_prev'").get() as any)?.value ?? 0);
  if (prev) parts.push({ key: 'vorig', label: 'Vorig seizoen', value: Math.min(20, prev * 0.3), max: 20, text: `aanzien vorig seizoen: ${prev}` });
  const rounded = parts.map(p => ({ ...p, value: Math.round(p.value * 10) / 10 }));
  const score = Math.max(0, Math.min(100, Math.round(rounded.reduce((a, p) => a + p.value, 0))));
  return { score, parts: rounded };
}
/** Niveau voor drempels (staf, renners): 0 bescheiden, 1 groeiend, 2 gevestigd */
export const repLevel = (score: number) => score >= 65 ? 2 : score >= 40 ? 1 : 0;
export const REP_NAME = ['bescheiden', 'groeiend', 'gevestigd'];

export function logReputation(s: Season, date: string) {
  const r = reputation(s);
  s.db.prepare('INSERT OR REPLACE INTO reputation_log (date, score, parts) VALUES (?, ?, ?)').run(date, r.score, JSON.stringify(r.parts.map(p => [p.key, p.value])));
}
