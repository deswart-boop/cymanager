/**
 * v0.13.1 – Analyse: in welke koersen scoort je ploeg goed? Per terrein, finish, klasse en land, gecorrigeerd voor de
 * sterkte van het veld; per renner zijn beste koerstype; advies voor het programma. Lopend seizoen of een jaar uit het archief.
 */
import type { Hono } from 'hono';
import type { Season } from '../game/season.ts';
import { esc, flag } from './ui.ts';
import { countryName } from '../game/world.ts';
import { selectionTab } from './team-analysis.ts';

type Ctx = { getSeason: () => Season | null; gpage: (t: string, s: Season, b: string, f?: string) => string };
type Row = { race: string; stage: number; cls: string; country: string; terrain: string; finish: string; best: number; top10: number; win: number; brk: number; field: number; pts: number; riders: { id: number; rank: number }[] };

const TERRAIN_NL: Record<string, string> = { vlak: '▬ Vlak', heuvel: '⌒ Heuvels', berg: '▲ Bergen', kassei: '▦ Kasseien', tijdrit: '⏱ Tijdrit', ploegtijdrit: '⏱ Ploegentijdrit' };
const FINISH_NL: Record<string, string> = { sprint: 'Massasprint', reduced: 'Uitgedunde groep', break: 'Vlucht hield stand', punch: 'Punchfinish', climb: 'Aankomst bergop', cobbles: 'Kasseienfinale', itt: 'Tijdrit', ttt: 'Ploegentijdrit' };

function terrainOf(st: any): string {
  if (st.kind === 'ttt') return 'ploegtijdrit';
  if (st.kind !== 'road') return 'tijdrit';
  if ((st.cobbles ?? 0) > 5) return 'kassei';
  return st.profile >= 4 ? 'berg' : st.profile >= 2 ? 'heuvel' : 'vlak';
}

function collect(s: Season, year: number | null): Row[] {
  const team = s.focus!; const cur = !year;
  const T = (t: string) => cur ? t : `hist_${t}`;
  const yw = cur ? '' : ' AND x.year = ' + year;
  const has = (t: string) => !!s.db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t);
  if (!cur && !has('hist_results')) return [];
  // alle uitslagen van koersen waar de ploeg startte
  const races = s.db.prepare(`SELECT DISTINCT race_id FROM ${T('startlist')} x WHERE team_id = ?${yw}`).all(team) as any[];
  const out: Row[] = [];
  const avg = (id: number) => s.riders.get(id)?.avg ?? 40;
  for (const { race_id } of races) {
    const spec = s.specById.get(race_id); if (!spec || spec.race.class === 'NC') continue;
    const sl = s.db.prepare(`SELECT rider_id, team_id FROM ${T('startlist')} x WHERE race_id = ?${yw}`).all(race_id) as any[];
    const mine = new Set(sl.filter(r => r.team_id === team).map(r => r.rider_id));
    const field = sl.map(r => avg(r.rider_id)).sort((a, b) => b - a).slice(0, 15);
    const fieldAvg = field.reduce((a, b) => a + b, 0) / Math.max(1, field.length);
    const res = s.db.prepare(`SELECT stage_no, rider_id, rank, in_break FROM ${T('results')} x WHERE race_id = ?${yw}`).all(race_id) as any[];
    const fin = new Map((s.db.prepare(`SELECT stage_no, finish FROM ${T('reports')} x WHERE race_id = ?${yw}`).all(race_id) as any[]).map(r => [r.stage_no, r.finish]));
    const pts = (s.db.prepare(`SELECT COALESCE(sum(points), 0) p FROM ${T('uci_points')} x WHERE race_id = ? AND team_id = ?${yw}`).get(race_id, team) as any).p as number;
    const stages = [...new Set(res.map(r => r.stage_no))].sort((a, b) => a - b);
    for (const k of stages) {
      const st = spec.stages[k]; if (!st) continue;
      const my = res.filter(r => r.stage_no === k && mine.has(r.rider_id));
      const ok = my.filter(r => r.rank > 0).map(r => r.rank);
      const best = ok.length ? Math.min(...ok) : 999;
      out.push({ race: race_id, stage: k, cls: spec.race.class, country: spec.race.country ?? '', terrain: terrainOf(st), finish: fin.get(k) ?? '', best, top10: best <= 10 ? 1 : 0, win: best === 1 ? 1 : 0,
        brk: my.some(r => r.in_break) ? 1 : 0, field: fieldAvg, pts: pts / stages.length, riders: my.filter(r => r.rank > 0).map(r => ({ id: r.rider_id, rank: r.rank })) });
    }
  }
  return out;
}

/** Score 0..100: hoe dicht bij de top, zwaarder geteld in een sterker veld */
const perf = (best: number, field: number, ref: number) => Math.max(0, (31 - Math.min(best, 31)) / 30) * Math.pow(field / ref, 2) * 100;

function group(rows: Row[], key: (r: Row) => string, ref: number) {
  const m = new Map<string, Row[]>();
  for (const r of rows) { const k = key(r); if (!k) continue; (m.get(k) ?? m.set(k, []).get(k)!).push(r); }
  return [...m.entries()].map(([k, rs]) => {
    const ok = rs.filter(r => r.best < 999);
    return { k, n: rs.length, best: ok.length ? ok.reduce((a, r) => a + r.best, 0) / ok.length : null, top10: rs.reduce((a, r) => a + r.top10, 0) / rs.length,
      wins: rs.reduce((a, r) => a + r.win, 0), brk: rs.reduce((a, r) => a + r.brk, 0) / rs.length, pts: rs.reduce((a, r) => a + r.pts, 0) / rs.length,
      field: rs.reduce((a, r) => a + r.field, 0) / rs.length, score: rs.reduce((a, r) => a + perf(r.best, r.field, ref), 0) / rs.length };
  }).sort((a, b) => b.score - a.score);
}

export function registerAnalysis(app: Hono, { getSeason, gpage }: Ctx) {
  app.get('/spel/analyse', c => {
    const s = getSeason(); if (!s?.manual || !s.focus) return c.redirect('/spel');
    let years: number[] = [];
    try { years = (s.db.prepare('SELECT DISTINCT year FROM hist_startlist WHERE team_id = ? ORDER BY year DESC').all(s.focus) as any[]).map(r => r.year); } catch { /* geen archief */ }
    const jaar = +(c.req.query('jaar') ?? 0) || null;
    const tab = c.req.query('tab') === 'selectie' ? 'selectie' : 'resultaten';
    const tabs = `<div class="tabs" style="margin:6px 0 12px"><a href="/spel/analyse"${tab === 'resultaten' ? ' class="on"' : ''}>📈 Resultaten</a><a href="/spel/analyse?tab=selectie"${tab === 'selectie' ? ' class="on"' : ''}>🧩 Selectie op papier</a></div>`;
    if (tab === 'selectie') return c.html(gpage('Analyse', s, `<h1>Analyse</h1><div class="sub">De selectie van ${esc(s.teams.get(s.focus)?.name ?? '')} op papier: sterke en zwakke kanten t.o.v. de andere Continental-ploegen, en wat je mist voor je programma.</div>${tabs}${selectionTab(s)}`));
    const rows = collect(s, jaar && years.includes(jaar) ? jaar : null);
    const nav = `<div class="filterbar" style="margin-bottom:10px"><span class="muted">Seizoen:</span> <a href="/spel/analyse"${!jaar ? ' style="color:var(--gold)"' : ''}>${s.year} (lopend)</a>${years.map(y => ` · <a href="/spel/analyse?jaar=${y}"${jaar === y ? ' style="color:var(--gold)"' : ''}>${y}</a>`).join('')}</div>`;
    if (!rows.length) return c.html(gpage('Analyse', s, `<h1>Analyse</h1>${tabs}${nav}<p class="muted">Nog geen koersen gereden in dit seizoen.</p>`));
    const ref = rows.reduce((a, r) => a + r.field, 0) / rows.length;   // gemiddelde veldsterkte van jouw koersen
    const all = group(rows, () => 'alles', ref)[0];
    const fmt = (v: number | null, d = 1) => v == null ? '–' : v.toFixed(d).replace('.', ',');
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const bar = (v: number) => { const r = all.score ? v / all.score : 1; const col = r >= 1.2 ? 'var(--ok,#9be37a)' : r <= 0.75 ? '#ff7a7a' : 'var(--gold)';
      return `<span style="display:inline-block;width:40px;height:6px;border-radius:4px;background:var(--line);vertical-align:middle;margin-right:4px"><i style="display:block;height:100%;border-radius:4px;width:${Math.min(100, v / Math.max(1, all.score * 2) * 100)}%;background:${col}"></i></span>${Math.round(v)}`; };
    const table = (title: string, gs: ReturnType<typeof group>, label: (k: string) => string) => `<div class="card c6 compact"><h3>${title}</h3><table><tr><th></th><th class="num">Dagen</th><th class="num" title="Gemiddelde beste uitslag van je ploeg (alleen aangekomen)">Gem.</th><th class="num">Top 10</th><th class="num">Zeges</th><th class="num" title="Aandeel koersdagen met een renner van jou in de vlucht">Vlucht</th><th class="num" title="UCI-punten per koersdag">Pt/d</th><th class="num" title="Gemiddelde rating van de 15 sterkste starters">Veld</th><th title="Score 0–100: hoe dicht bij de top, zwaarder geteld in een sterker veld. Groen = duidelijk beter dan jullie gemiddelde, rood = duidelijk slechter">Score</th></tr>
      ${gs.map(g => `<tr><td>${label(g.k)}</td><td class="num">${g.n}</td><td class="num">${fmt(g.best)}</td><td class="num">${pct(g.top10)}</td><td class="num">${g.wins || ''}</td><td class="num">${pct(g.brk)}</td><td class="num">${fmt(g.pts)}</td><td class="num">${Math.round(g.field)}</td><td>${bar(g.score)}</td></tr>`).join('')}</table></div>`;
    const terr = group(rows, r => r.terrain, ref), finish = group(rows, r => r.finish, ref), cls = group(rows, r => r.cls, ref);
    const land = group(rows, r => r.country, ref).sort((a, b) => b.n - a.n).slice(0, 10).sort((a, b) => b.score - a.score);
    // advies
    const cand = [...terr.map(g => ({ ...g, l: TERRAIN_NL[g.k] ?? g.k })), ...cls.map(g => ({ ...g, l: `${g.k}-koersen` })), ...land.map(g => ({ ...g, l: `koersen in ${countryName(g.k)}` }))].filter(g => g.n >= 4);
    const good = cand.filter(g => g.score >= all.score * 1.2).sort((a, b) => b.score - a.score).slice(0, 3);
    const bad = cand.filter(g => g.score <= all.score * 0.7).sort((a, b) => a.score - b.score).slice(0, 3);
    // per renner
    const byRider = new Map<number, { terrain: string; rank: number; field: number }[]>();
    for (const r of rows) for (const x of r.riders) (byRider.get(x.id) ?? byRider.set(x.id, []).get(x.id)!).push({ terrain: r.terrain, rank: x.rank, field: r.field });
    const riderRows = [...byRider.entries()].map(([id, xs]) => {
      const per = new Map<string, number[]>();
      for (const x of xs) (per.get(x.terrain) ?? per.set(x.terrain, []).get(x.terrain)!).push(perf(x.rank, x.field, ref));
      const scores = [...per.entries()].map(([t, v]) => ({ t, n: v.length, sc: v.reduce((a, b) => a + b, 0) / v.length })).filter(x => x.n >= 2).sort((a, b) => b.sc - a.sc);
      return { id, n: xs.length, top10: xs.filter(x => x.rank <= 10).length, avg: xs.reduce((a, x) => a + perf(x.rank, x.field, ref), 0) / xs.length, best: scores[0], worst: scores.length > 1 ? scores[scores.length - 1] : null, scores };
    }).sort((a, b) => b.avg - a.avg);
    const rname = (id: number) => { const r = s.riders.get(id); return r ? `${flag(r.nation)} <a href="/spel/renner/${id}">${esc(r.name)}</a>` : String(id); };
    return c.html(gpage('Analyse', s, `<h1>Analyse</h1><div class="sub">Waar scoort ${esc(s.teams.get(s.focus)?.name ?? '')}? ${all.n} koersdagen, ${all.wins} zege${all.wins === 1 ? '' : 's'}, top 10 op ${pct(all.top10)} van de dagen, gemiddelde score ${Math.round(all.score)}.</div>${tabs}${nav}
      <div class="dash">
      <div class="card c12"><h3>Advies voor je programma</h3><div style="display:flex;gap:28px;flex-wrap:wrap">
        <div><b class="ok">Dit ligt jullie</b><ul class="list">${good.map(g => `<li>${esc(g.l)} <span class="m">score ${Math.round(g.score)} · ${g.n} dagen · top 10 ${pct(g.top10)}</span></li>`).join('') || '<li class="muted">Nog niets dat er duidelijk uitspringt.</li>'}</ul></div>
        <div><b style="color:#ff7a7a">Hier haal je weinig</b><ul class="list">${bad.map(g => `<li>${esc(g.l)} <span class="m">score ${Math.round(g.score)} · ${g.n} dagen · top 10 ${pct(g.top10)}</span></li>`).join('') || '<li class="muted">Geen duidelijke zwakke plek.</li>'}</ul></div></div>
        <p class="muted" style="font-size:12px;margin:8px 0 0">Score: hoe dicht je beste renner bij de top eindigde (1e = 100, 30e of slechter = 0), zwaarder geteld in een sterk veld en lichter in een zwak veld. Alleen groepen met minstens 4 koersdagen.</p></div>
      ${table('Per terrein', terr, k => TERRAIN_NL[k] ?? k)}
      ${table('Per finish', finish, k => FINISH_NL[k] ?? k)}
      ${table('Per klasse', cls, k => esc(k))}
      ${table('Per land (meest gereden)', land, k => `${flag(k)} ${esc(countryName(k))}`)}
      <div class="card c12 compact"><h3>Per renner</h3><table><tr><th>Renner</th><th class="num">Dagen</th><th class="num">Top 10</th><th class="num">Score</th><th>Sterkst</th><th>Zwakst</th><th>Per terrein</th></tr>
        ${riderRows.map(r => `<tr><td>${rname(r.id)}</td><td class="num">${r.n}</td><td class="num">${r.top10 || ''}</td><td class="num">${Math.round(r.avg)}</td><td>${r.best ? `${TERRAIN_NL[r.best.t] ?? r.best.t} <span class="muted">${Math.round(r.best.sc)}</span>` : '<span class="muted">–</span>'}</td><td>${r.worst ? `${TERRAIN_NL[r.worst.t] ?? r.worst.t} <span class="muted">${Math.round(r.worst.sc)}</span>` : '<span class="muted">–</span>'}</td>
          <td class="muted" style="font-size:12px">${r.scores.map(x => `${(TERRAIN_NL[x.t] ?? x.t).split(' ')[0]} ${Math.round(x.sc)}`).join(' · ')}</td></tr>`).join('')}</table></div>
      </div>`));
  });
}
