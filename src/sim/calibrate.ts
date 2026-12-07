/**
 * IJking: simuleer koersen van 2026 met de echte startlijst en vergelijk met de echte uitslag.
 * Gebruik: node --import tsx src/sim/calibrate.ts [N=300] [--search]
 */
import fs from 'node:fs';
import path from 'node:path';
import { rng, hashSeed } from '../import/util.ts';
import { openDb, loadRiders, toSpec } from './load.ts';
import { simulateStage } from './engine.ts';
import { P, type Params } from './params.ts';
import type { SimRider, StageSpec } from './types.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const calib = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/raw/uitslagen-2026.json'), 'utf8')).results as Record<string, [string, string, string, number][]>;
const db = openDb();
const bySlug = new Map<string, SimRider>();
for (const r of loadRiders(db, 'r.src_slug IS NOT NULL')) {
  const row = db.prepare('SELECT src_slug FROM riders WHERE id = ?').get(r.id) as any;
  bySlug.set(row.src_slug.replace('rider/', ''), r);
}

interface Case { key: string; spec: StageSpec; oneDay: boolean; cls: string; startlist: SimRider[]; realTop: number[]; winnerId: number | null; profile: number; kind: string }
const cases: Case[] = [];
for (const [key, rows] of Object.entries(calib)) {
  if (!rows.length) continue;
  const [raceId, stageNo] = key.split('#');
  const race = db.prepare('SELECT * FROM races WHERE id = ?').get(raceId) as any;
  if (!race) continue;
  const st = stageNo
    ? db.prepare("SELECT * FROM stages WHERE race_id = ? AND label = ?").get(raceId, `Rit ${stageNo}`) as any
    : db.prepare('SELECT * FROM stages WHERE race_id = ? ORDER BY stage_no LIMIT 1').get(raceId) as any;
  if (!st || st.kind === 'ttt') continue;
  const startlist = rows.map(r => bySlug.get(r[1])).filter((x): x is SimRider => !!x);
  if (startlist.length < 20) continue;
  const finishedMapped = rows.filter(r => /^\d+$/.test(r[0])).map(r => bySlug.get(r[1])?.id).filter((x): x is number => x != null);
  const winner = /^\d+$/.test(rows[0][0]) ? bySlug.get(rows[0][1])?.id ?? null : null;
  cases.push({ key, spec: toSpec(st), oneDay: !stageNo, cls: race.class, startlist, realTop: finishedMapped.slice(0, 10), winnerId: winner, profile: st.profile, kind: st.kind });
}

export const isBig = (c: Case) => /UWT|Pro/.test(c.cls);
export function evaluate(params: Params, N: number, verbose = false, filter: (c: Case) => boolean = () => true) {
  let ll = 0, pwSum = 0, ovSum = 0, nWin = 0, favWinSum = 0, expSum = 0;
  const per: any[] = [];
  const sel = cases.filter(filter);
  for (const c of sel) {
    const R = rng(hashSeed(c.key));
    const wins = new Map<number, number>();
    let ov = 0; const rankOfWinner: number[] = [];
    for (let i = 0; i < N; i++) {
      const res = simulateStage(c.spec, c.startlist.map(r => ({ ...r })), { oneDay: c.oneDay, raceClass: c.cls }, R, params);
      const ok = res.rows.filter(r => r.status === 'ok');
      wins.set(ok[0].riderId, (wins.get(ok[0].riderId) ?? 0) + 1);
      const simTop = new Set(ok.slice(0, 10).map(r => r.riderId));
      ov += c.realTop.filter(id => simTop.has(id)).length / Math.max(1, Math.min(10, c.realTop.length));
      if (c.winnerId != null) { const k = ok.findIndex(r => r.riderId === c.winnerId); rankOfWinner.push(k < 0 ? 999 : k + 1); }
    }
    const pw = c.winnerId != null ? (wins.get(c.winnerId) ?? 0) / N : NaN;
    const favs = [...wins.entries()].sort((a, b) => b[1] - a[1]);
    if (!Number.isNaN(pw)) { ll += Math.log(pw + 0.005); pwSum += pw; nWin++; }
    favWinSum += favs[0][1] / N;
    if (!Number.isNaN(pw)) expSum += favs.reduce((a, [, n]) => a + (n / N) ** 2, 0);
    ovSum += ov / N;
    rankOfWinner.sort((a, b) => a - b);
    per.push({ key: c.key, kind: c.kind === 'road' ? `p${c.profile}` : c.kind, pWin: pw, medRank: rankOfWinner[Math.floor(rankOfWinner.length / 2)], top10: +(ov / N).toFixed(2),
      fav: favs.slice(0, 3).map(([id, n]) => `${c.startlist.find(r => r.id === id)!.short} ${Math.round(100 * n / N)}%`).join(', '),
      real: c.winnerId != null ? c.startlist.find(r => r.id === c.winnerId)!.short : '?' });
  }
  const summary = {
    cases: sel.length, logLik: +(ll / nWin).toFixed(3), avgPWinReal: +(pwSum / nWin).toFixed(3), expectedPWin: +(expSum / nWin).toFixed(3),
    avgPWinFavourite: +(favWinSum / sel.length).toFixed(3), top10Overlap: +(ovSum / sel.length).toFixed(3),
  };
  if (verbose) return { summary, per };
  return { summary, per: [] };
}

// ------------------------------------------------------------- CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const N = +(process.argv.find(a => /^\d+$/.test(a)) ?? 300);
  if (process.argv.includes('--search')) {
    // Eenvoudige coördinaatzoektocht over de belangrijkste parameters
    const grid: Record<string, number[]> = {
      sigmaDay: [6, 8, 10, 13], sigmaFinish: [3.5, 5, 7, 9], onedayWeight: [0.15, 0.3, 0.45],
      soloPerPoint: [0.02, 0.045, 0.08], leadoutBonus: [0, 0.08, 0.16], sigmaTT: [0.004, 0.006, 0.009],
    };
    let best = { ...P }; let bestScore = -Infinity;
    const score = (s: any) => s.logLik + 2 * s.top10Overlap;
    bestScore = score(evaluate(best, N).summary);
    for (let round = 0; round < 2; round++) for (const [k, vals] of Object.entries(grid)) for (const v of vals) {
      const cand = { ...best, [k]: v } as Params;
      const s = evaluate(cand, N).summary; const sc = score(s);
      if (sc > bestScore + 1e-3) { bestScore = sc; best = cand; console.log(`  beter: ${k}=${v}`, s); }
    }
    console.log('BESTE:', JSON.stringify(Object.fromEntries(Object.keys(grid).map(k => [k, (best as any)[k]]))));
    console.log(evaluate(best, N).summary);
  } else {
    const { summary, per } = evaluate(P, N, true);
    const big = evaluate(P, N, false, isBig).summary, small = evaluate(P, N, false, c => !isBig(c)).summary;
    console.table(per);
    console.log({ alle: summary, groot: big, klein: small });
    fs.writeFileSync(path.join(ROOT, 'data/calibration-report.json'), JSON.stringify({ at: new Date().toISOString(), N, params: P, summary, big, small, per }, null, 1));
    console.log('Rapport: data/calibration-report.json');
  }
}
