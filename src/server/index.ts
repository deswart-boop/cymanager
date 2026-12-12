/**
 * Fase 1: eenvoudige bladerpagina's om de startdata te controleren.
 * Start: npx tsx src/server/index.ts  ->  http://localhost:3000
 */
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import fs from 'node:fs';
import { rng, hashSeed } from '../import/util.ts';
import { loadRace, autoStartlist, loadRiders } from '../sim/load.ts';
import { simulateRace } from '../sim/race.ts';
import { stageReport, raceSummary, fmtGap, fmtTime } from '../sim/report.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const db = new DatabaseSync(process.env.CYMANAGER_DB ?? path.join(ROOT, 'data/cymanager.db'), { readOnly: true });
const app = new Hono();

import { esc, flag, eur, age, PROFILE, KIND, CLASS, rcell, page } from './ui.ts';
import { registerGame } from './game.ts';
app.get('/', c => c.redirect('/spel'));
app.get('/beheer', c => c.html(page('Beheer', `<h1>Beheer</h1><div class="sub">Spel, weergave en gereedschap rond de data en de simulatie.</div>
<h2>Spel</h2><div class="cols" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin-bottom:8px">
  <div class="card"><b>Opslaan</b><form method="post" action="/spel/opslaan" style="display:flex;gap:6px;margin-top:8px"><input name="naam" placeholder="Naam (leeg = datum en ploeg)" style="flex:1"><button style="white-space:nowrap">💾 Opslaan</button></form>
    <p class="muted" style="margin:8px 0 0;font-size:13px">Het spel bewaart je voortgang ook automatisch. <a href="/spel/opslaan">Opslagmomenten laden of beheren →</a></p></div>
  <div class="card"><b>Nieuw spel</b><p class="muted" style="margin:6px 0 10px;font-size:13px">Begin opnieuw: een ploeg kiezen uit twee aanbiedingen, of je eigen ploeg oprichten. Je opslagmomenten blijven bewaard; je kunt eerst nog opslaan.</p>
    <a class="btn alt" href="/spel/opslaan#nieuw" style="border-color:#ff7a7a;color:#ff7a7a">Nieuw spel beginnen…</a></div>
  <div class="card"><b>Weergave</b><p class="muted" style="margin:6px 0 10px;font-size:13px">Donker of licht, voor het spel en de databrowser. Wordt per browser onthouden.</p>
    <div style="display:flex;gap:6px"><button type="button" data-theme-set="dark">🌙 Donker</button><button type="button" data-theme-set="light">☀️ Licht</button></div></div>
</div>
<script>document.querySelectorAll('[data-theme-set]').forEach(b=>{const cur=()=>document.documentElement.dataset.theme==='light'?'light':'dark';const paint=()=>document.querySelectorAll('[data-theme-set]').forEach(x=>x.style.opacity=x.dataset.themeSet===cur()?'1':'.45');paint();
  b.onclick=()=>{const t=b.dataset.themeSet;try{localStorage.setItem('cym-theme',t)}catch(e){}if(t==='light')document.documentElement.dataset.theme='light';else delete document.documentElement.dataset.theme;paint();};});</script>
<h2>Data en simulatie</h2><div class="sub" style="margin-bottom:10px">Hier zie je alles exact, dus niet bedoeld tijdens het spelen.</div>
<div class="cols" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px">${[['/beheer/overzicht', 'Overzicht', 'Statistieken van de startdata'], ['/ijking', 'IJking', 'Simulatie vergeleken met de uitslagen van 2026'], ['/kalender', 'Data-kalender', 'Alle koersen met parcoursgegevens; losse koersen simuleren'], ['/ploegen', 'Databrowser: ploegen', 'Alle ploegen met exacte ratings'], ['/renners', 'Databrowser: renners', 'Alle renners met exacte ratings'], ['/spel/versie', 'Versie', 'Versie en wat is nieuw']].map(([h, t, d]) => `<a href="${h}" style="display:block;padding:16px;border:1px solid var(--line);border-radius:12px;background:var(--card);text-decoration:none;color:var(--txt)"><b>${t}</b><div class="muted" style="font-size:13px">${d}</div></a>`).join('')}</div>`)));
app.get('/beheer/overzicht', c => {
  const n = (sql: string, ...p: any[]) => (db.prepare(sql).get(...p) as any).n;
  const meta = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as any[]).map(r => [r.key, r.value]));
  const cards = [
    ['Ploegen', n('SELECT count(*) n FROM teams'), `WT ${n("SELECT count(*) n FROM teams WHERE class='WT'")} · PRT ${n("SELECT count(*) n FROM teams WHERE class='PRT'")} · CT ${n("SELECT count(*) n FROM teams WHERE class='CT'")}`],
    ['Renners', n('SELECT count(*) n FROM riders'), `${n("SELECT count(*) n FROM riders WHERE rating_source='co'")} met CyclingOracle-rating`],
    ['Koersen 2027', n('SELECT count(*) n FROM races'), `${n('SELECT count(*) n FROM stages')} ritten/koersdagen`],
    ['Italiaanse CT-ploegen', n("SELECT count(*) n FROM teams WHERE class='CT' AND country='it'"), 'kandidaten voor de spelstart'],
  ];
  const ita = db.prepare(`SELECT t.id, t.name, count(r.id) n, round(avg(r.average),1) avg FROM teams t LEFT JOIN riders r ON r.team_id=t.id
    WHERE t.class='CT' AND t.country='it' GROUP BY t.id ORDER BY avg DESC`).all() as any[];
  return c.html(page('Overzicht', `<h1>Startdata seizoen 2027</h1><div class="sub">Gebouwd ${esc(meta.built_at?.slice(0, 16).replace('T', ' '))} · CyclingOracle ${esc(meta.co_fetched?.slice(0, 10))} · ploegdata ${esc(meta.src_fetched?.slice(0, 10))}</div>
  <div class="grid">${cards.map(([t, v, s]) => `<div class="card"><div class="muted">${t}</div><div class="big">${v}</div><div class="muted">${s}</div></div>`).join('')}</div>
  <h2>Italiaanse Continental-ploegen</h2><table><tr><th>Ploeg</th><th class="num">Renners</th><th class="num">Gem. rating</th></tr>
  ${ita.map(t => `<tr><td><a href="/ploeg/${esc(t.id)}">${esc(t.name)}</a></td><td class="num">${t.n}</td><td class="num">${t.avg ?? '-'}</td></tr>`).join('')}</table>`));
});

app.get('/ploegen', c => {
  const rows = db.prepare(`SELECT t.*, count(r.id) n, round(avg(r.average),1) avg, sum(r.salary) pay FROM teams t LEFT JOIN riders r ON r.team_id=t.id
    GROUP BY t.id ORDER BY CASE t.class WHEN 'WT' THEN 0 WHEN 'PRT' THEN 1 ELSE 2 END, avg DESC`).all() as any[];
  return c.html(page('Ploegen', `<h1>Ploegen 2027</h1><div class="sub">${rows.length} ploegen</div>
  <table><tr><th>Ploeg</th><th>Niveau</th><th>Land</th><th class="num">Renners</th><th class="num">Gem. rating</th><th class="num">Salarissen (geschat)</th></tr>
  ${rows.map(t => `<tr><td><a href="/ploeg/${esc(t.id)}">${esc(t.name)}</a></td><td>${CLASS[t.class] ?? t.class}</td><td>${flag(t.country)}</td>
  <td class="num">${t.n}</td><td class="num">${t.avg ?? '-'}</td><td class="num">${t.pay ? eur(t.pay) : '-'}</td></tr>`).join('')}</table>`));
});

const RCOLS = [['flat', 'Vlak'], ['cobble', 'Kas'], ['hill', 'Heuv'], ['mountain', 'Berg'], ['sprint', 'Spr'], ['tt_long', 'TT-L'], ['tt_short', 'TT-K'], ['gc', 'Klas'], ['oneday', '1-dag'], ['average', 'Gem']] as const;

function riderTable(rows: any[], sortLinks?: (k: string) => string, showTeam = true) {
  const th = (k: string, l: string, cls = '') => `<th class="${cls}">${sortLinks ? `<a href="${sortLinks(k)}">${l}</a>` : l}</th>`;
  return `<div class="scroll"><table><tr>${th('full_name', 'Renner')}${showTeam ? th('team', 'Ploeg') : ''}${th('age', 'Lft', 'num')}${RCOLS.map(([k, l]) => th(k, l, 'num')).join('')}${th('potential', 'Pot', 'num')}<th>Contract</th>${th('salary', 'Salaris', 'num')}</tr>
  ${rows.map(r => `<tr><td>${flag(r.nation)} <a href="/renner/${r.id}">${esc(r.full_name)}</a> ${r.rating_source === 'derived' ? '<span class="tag d" title="Ratings afgeleid">afgeleid</span>' : ''}</td>
  ${showTeam ? `<td>${r.team_id ? `<a href="/ploeg/${esc(r.team_id)}">${esc(r.team_name)}</a>` : '<span class="muted">vrij</span>'}</td>` : ''}<td class="num">${age(r.birthdate)}</td>
  ${RCOLS.map(([k]) => rcell(r[k])).join('')}${rcell(r.potential)}<td>t/m ${r.contract_until}${r.contract_known ? '' : ' <span class="muted">(gesch.)</span>'}</td><td class="num">${eur(r.salary)}</td></tr>`).join('')}</table></div>`;
}

app.get('/ploeg/:id', c => {
  const t = db.prepare('SELECT * FROM teams WHERE id=?').get(c.req.param('id')) as any;
  if (!t) return c.notFound();
  const rows = db.prepare('SELECT r.*, ? team_name FROM riders r WHERE team_id=? ORDER BY average DESC').all(t.name, t.id) as any[];
  const pay = rows.reduce((s, r) => s + r.salary, 0);
  return c.html(page(t.name, `<h1>${flag(t.country)} ${esc(t.name)}</h1><div class="sub">${CLASS[t.class]} · ${rows.length} renners · salarissen geschat ${eur(pay)}</div>${riderTable(rows, undefined, false)}`));
});

app.get('/renners', c => {
  const q = c.req.query();
  const sortable = new Set(['full_name', 'team', 'age', 'potential', 'salary', ...RCOLS.map(x => x[0])]);
  const sort = sortable.has(q.sort) ? q.sort : 'average';
  const dir = sort === 'full_name' || sort === 'team' ? 'ASC' : sort === 'age' ? 'ASC' : 'DESC';
  const order = sort === 'team' ? 't.name' : sort === 'age' ? 'r.birthdate DESC' : `r.${sort}`;
  const where: string[] = [], p: any[] = [];
  if (q.q) { where.push('r.full_name LIKE ?'); p.push(`%${q.q}%`); }
  if (q.cls) { where.push('t.class = ?'); p.push(q.cls); }
  if (q.nat) { where.push('r.nation = ?'); p.push(q.nat.toLowerCase()); }
  if (q.src) { where.push('r.rating_source = ?'); p.push(q.src); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const pg = Math.max(1, +q.p || 1), per = 100;
  const total = (db.prepare(`SELECT count(*) n FROM riders r LEFT JOIN teams t ON t.id=r.team_id ${w}`).get(...p) as any).n;
  const rows = db.prepare(`SELECT r.*, t.name team_name FROM riders r LEFT JOIN teams t ON t.id=r.team_id ${w}
    ORDER BY ${order}${sort === 'age' ? '' : ' ' + dir} LIMIT ${per} OFFSET ${(pg - 1) * per}`).all(...p) as any[];
  const qs = (o: Record<string, string | number>) => '?' + new URLSearchParams({ ...q, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])) }).toString();
  return c.html(page('Renners', `<h1>Renners</h1><div class="sub">${total} renners</div>
  <form class="f"><input name="q" placeholder="Zoek naam" value="${esc(q.q)}"><select name="cls"><option value="">Alle niveaus</option>
  ${Object.entries(CLASS).map(([k, v]) => `<option value="${k}" ${q.cls === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
  <input name="nat" placeholder="Land (bv. it)" size="8" value="${esc(q.nat)}"><select name="src"><option value="">Alle ratings</option>
  <option value="co" ${q.src === 'co' ? 'selected' : ''}>CyclingOracle</option><option value="derived" ${q.src === 'derived' ? 'selected' : ''}>Afgeleid</option></select>
  <input type="hidden" name="sort" value="${esc(sort)}"><button>Filter</button></form>
  ${riderTable(rows, k => qs({ sort: k, p: 1 }))}
  <p class="pager">${pg > 1 ? `<a href="${qs({ p: pg - 1 })}">← vorige</a>` : ''}${pg * per < total ? `<a href="${qs({ p: pg + 1 })}">volgende →</a>` : ''}
  <span class="muted">pagina ${pg} van ${Math.ceil(total / per)}</span></p>`));
});

app.get('/renner/:id', c => {
  const r = db.prepare('SELECT r.*, t.name team_name, t.class team_class FROM riders r LEFT JOIN teams t ON t.id=r.team_id WHERE r.id=?').get(+c.req.param('id')) as any;
  if (!r) return c.notFound();
  const all = [['Vlak', 'flat'], ['Kasseien', 'cobble'], ['Heuvel', 'hill'], ['Berg', 'mountain'], ['Sprint', 'sprint'], ['Tijdrit lang', 'tt_long'], ['Tijdrit kort', 'tt_short'],
    ['Proloog', 'prologue'], ['Klassement', 'gc'], ['Eendagskoers', 'oneday'], ['Lead-out', 'leadout'], ['Gemiddeld', 'average']];
  const hidden = [['Aanvalslust', 'aggression'], ['Positiegevoel', 'positioning'], ['Herstel', 'recovery'], ['Valrisico', 'crash_risk'], ['Potentieel', 'potential']];
  const bars = (list: string[][]) => `<table>${list.map(([l, k]) => `<tr><td>${l}</td>${rcell(r[k])}<td style="width:60%"><div style="height:8px;border-radius:4px;background:linear-gradient(90deg,var(--gold) ${r[k]}%,#1d3138 ${r[k]}%)"></div></td></tr>`).join('')}</table>`;
  return c.html(page(r.full_name, `<h1>${flag(r.nation)} ${esc(r.full_name)}</h1>
  <div class="sub">${r.team_id ? `<a href="/ploeg/${esc(r.team_id)}" style="color:var(--acc)">${esc(r.team_name)}</a> (${CLASS[r.team_class]})` : 'Zonder ploeg'} · ${age(r.birthdate)} jaar (${esc(r.birthdate ?? '?')})
  ${r.height ? ` · ${r.height} cm` : ''}${r.weight ? ` · ${r.weight} kg` : ''} · contract t/m ${r.contract_until}${r.contract_known ? '' : ' (geschat)'} · salaris ${eur(r.salary)} · uitslagpunten ${r.src_points}
  · ratings: ${r.rating_source === 'co' ? 'CyclingOracle' : 'afgeleid'}</div>
  <div class="grid" style="grid-template-columns:1fr 1fr"><div><h2>Ratings</h2>${bars(all)}</div><div><h2>Verborgen (alleen zichtbaar in deze testweergave)</h2>${bars(hidden)}</div></div>`));
});

app.get('/kalender', c => {
  const q = c.req.query();
  const where: string[] = [], p: any[] = [];
  if (q.cls) { where.push('class = ?'); p.push(q.cls); }
  if (q.land) { where.push('country = ?'); p.push(q.land.toLowerCase()); }
  if (q.ct) where.push(`class IN ('1.Pro','2.Pro','1.1','2.1','1.2','2.2')`);
  const rows = db.prepare(`SELECT * FROM races ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY start_date`).all(...p) as any[];
  const months = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  let cur = '', out = '';
  for (const r of rows) {
    const m = months[+r.start_date.slice(5, 7) - 1];
    if (m !== cur) { if (cur) out += '</table>'; cur = m; out += `<h2>${m}</h2><table><tr><th>Datum</th><th>Koers</th><th>Klasse</th><th>Land</th><th class="num">Ritten</th><th>Bron</th></tr>`; }
    const d = r.start_date.slice(8) + '-' + r.start_date.slice(5, 7) + (r.end_date !== r.start_date ? ' – ' + r.end_date.slice(8) + '-' + r.end_date.slice(5, 7) : '');
    out += `<tr><td>${d}</td><td><a href="/koers/${esc(r.id)}">${esc(r.name)}</a></td><td>${esc(r.class)}</td><td>${flag(r.country)}</td><td class="num">${r.stage_count}</td>
    <td><span class="tag">${r.date_source === '2027' ? 'datum 2027' : 'datum 2026+1'}</span> <span class="tag ${r.profile_source === 'generated' ? 'd' : ''}">${r.profile_source === 'generated' ? 'parcours gegenereerd' : 'parcours editie 2026'}</span></td></tr>`;
  }
  if (cur) out += '</table>';
  return c.html(page('Kalender', `<h1>Kalender 2027</h1><div class="sub">${rows.length} koersen</div>
  <form class="f"><select name="cls"><option value="">Alle klassen</option>${['1.UWT', '2.UWT', '1.Pro', '2.Pro', '1.1', '2.1', '1.2', '2.2'].map(k => `<option ${q.cls === k ? 'selected' : ''}>${k}</option>`).join('')}</select>
  <input name="land" placeholder="Land (bv. it)" size="8" value="${esc(q.land)}"><label class="muted"><input type="checkbox" name="ct" value="1" ${q.ct ? 'checked' : ''}> alleen toegankelijk voor Continental</label><button>Filter</button></form>${out}`));
});

app.get('/koers/:id', c => {
  const r = db.prepare('SELECT * FROM races WHERE id=?').get(c.req.param('id')) as any;
  if (!r) return c.notFound();
  const st = db.prepare('SELECT * FROM stages WHERE race_id=? ORDER BY stage_no, id').all(r.id) as any[];
  const teams = db.prepare("SELECT id, name, class FROM teams ORDER BY CASE class WHEN 'CT' THEN 0 ELSE 1 END, name").all() as any[];
  return c.html(page(r.name, `<h1>${flag(r.country)} ${esc(r.name)}</h1><div class="sub">${esc(r.class)} · ${esc(r.start_date)}${r.end_date !== r.start_date ? ' t/m ' + esc(r.end_date) : ''} · parcours ${r.profile_source === 'generated' ? 'gegenereerd' : 'van editie 2026'}</div>
  <form class="f" action="/koers/${esc(r.id)}/simulatie"><select name="ploeg"><option value="">Volg een ploeg (optioneel)…</option>${teams.map(t => `<option value="${esc(t.id)}">${esc(t.name)} (${t.class})</option>`).join('')}</select>
  <button>Simuleer koers</button> <a class="btn alt" href="/koers/${esc(r.id)}/kansen">Winkansen (200×)</a></form>
  <table><tr><th>Rit</th><th>Datum</th><th>Type</th><th>Profiel</th><th class="num">Afstand</th><th class="num">Hoogtemeters</th><th class="num">Profielscore</th><th class="num">% laatste km</th><th class="num">Grind</th><th>Start – finish</th></tr>
  ${st.map(s => `<tr><td>${esc(s.label)}</td><td>${esc(s.date)}</td><td>${KIND[s.kind]}</td><td>${s.profile ? `p${s.profile} · ${PROFILE[s.profile]}` : '-'}</td>
  <td class="num">${s.distance_km ?? '-'} km</td><td class="num">${s.vertical_m ?? '-'}</td><td class="num">${s.profile_score ?? '-'}</td><td class="num">${s.final_gradient ?? '-'}</td>
  <td class="num">${s.gravel_km ? s.gravel_km + ' km' : '-'}</td><td>${esc([s.departure, s.arrival].filter(Boolean).join(' – '))}</td></tr>`).join('')}</table>
  ${st.some(s => s.parcours_type) ? `<p class="muted">omschrijving: ${st.map(s => esc(s.parcours_type)).filter(Boolean).join(' · ')}</p>` : ''}`));
});


const STARTLIST_NOTE = 'Startlijst: automatisch gekozen ploegen (fase 3 vervangt dit door uitnodigingen).';

app.get('/koers/:id/simulatie', c => {
  const id = c.req.param('id');
  let rr: any; try { rr = loadRace(db, id); } catch { return c.notFound(); }
  const { race, stages } = rr;
  const seed = c.req.query('seed') || String(Math.floor(Math.random() * 1e9));
  const focus = c.req.query('ploeg') || undefined;
  let sl = autoStartlist(db, race, 7, hashSeed(seed));
  if (focus && !sl.some(r => r.teamId === focus)) sl = sl.concat(loadRiders(db, 'r.team_id = ?', [focus]).sort((a, b) => b.r.average - a.r.average).slice(0, 7));
  const riders = new Map(sl.map(r => [r.id, r]));
  const res = simulateRace({ id: race.id, name: race.name, class: race.class, stages, startlist: sl }, rng(hashSeed(seed)));
  const nm = (rid: number) => { const x = riders.get(rid)!; return `${flag(x.nation)} <a href="/renner/${rid}">${esc(x.name)}</a>`; };
  const tmName = (rid: number) => esc(riders.get(rid)!.teamName);
  const mine = (rid: number) => focus && riders.get(rid)!.teamId === focus ? ' class="mine"' : '';
  let body = `<h1>${flag(race.country)} ${esc(race.name)} – simulatie</h1>
  <div class="sub">${esc(race.class)} · ${sl.length} renners van ${new Set(sl.map(r => r.teamId)).size} ploegen · seed ${esc(seed)} · ${STARTLIST_NOTE}</div>
  <p><a class="btn" href="/koers/${esc(id)}/simulatie?${focus ? 'ploeg=' + esc(focus) + '&' : ''}">Opnieuw simuleren</a><a class="btn alt" href="/koers/${esc(id)}">Terug naar koers</a></p>`;
  res.stages.forEach((st, i) => {
    const ok = st.rows.filter(r => r.status === 'ok');
    const myRows = focus ? ok.filter(r => riders.get(r.riderId)!.teamId === focus && r.rank > 15).slice(0, 3) : [];
    const rowsShown = [...ok.slice(0, 15), ...myRows];
    body += `<h2>${esc(st.spec.label)}${st.spec.date ? ' · ' + esc(st.spec.date) : ''}</h2><div class="cols"><div class="report">${stageReport(st, { raceName: race.name, riders, focusTeamId: focus, seed }).map(p => `<p>${esc(p)}</p>`).join('')}</div>
    <div><table><tr><th>#</th><th>Renner</th><th class="num">Tijd</th></tr>${rowsShown.map(r => `<tr${mine(r.riderId)}><td>${r.rank}</td><td>${nm(r.riderId)}<div class="muted" style="font-size:11px">${tmName(r.riderId)}${r.inBreak ? ' · vlucht' : ''}</div></td><td class="num">${r.rank === 1 ? fmtTime(r.time) : fmtGap(r.gap)}</td></tr>`).join('')}</table>
    ${!res.oneDay ? `<h2 style="font-size:14px">Klassement na ${esc(st.spec.label.toLowerCase())}</h2><table>${res.gcAfter[i].slice(0, 5).map((g: any, k: number) => `<tr${mine(g.riderId)}><td>${k + 1}</td><td>${nm(g.riderId)}</td><td class="num">${k ? fmtGap(g.value - res.gcAfter[i][0].value) : ''}</td></tr>`).join('')}</table>` : ''}</div></div>`;
  });
  if (!res.oneDay) {
    const cls = (title: string, rows: any[], fmt: (r: any) => string) => `<div><h2>${title}</h2><table>${rows.slice(0, 10).map((r, k) => `<tr${mine(r.riderId)}><td>${k + 1}</td><td>${nm(r.riderId)}</td><td class="num">${fmt(r)}</td></tr>`).join('')}</table></div>`;
    body += `<h2>Eindklassementen</h2><div class="report">${raceSummary(res, riders).map(p => `<p>${esc(p)}</p>`).join('')}</div><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(320px,1fr))">
      ${cls('Algemeen', res.gc, r => r === res.gc[0] ? fmtTime(r.value + res.stages.reduce((a: number, s: any) => a + s.winnerTime, 0)) : fmtGap(r.value - res.gc[0].value))}
      ${cls('Punten', res.points, r => String(r.value))}${cls('Berg', res.kom, r => String(r.value))}
      ${cls('Jongeren', res.youth, r => r === res.youth[0] ? '' : fmtGap(r.value - res.youth[0].value))}</div>`;
  }
  const uci = [...res.uci.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  body += `<h2>UCI-punten</h2><table>${uci.map(([rid, v]) => `<tr${mine(rid)}><td>${nm(rid)}</td><td>${tmName(rid)}</td><td class="num">${v}</td></tr>`).join('')}</table>`;
  return c.html(page(race.name + ' – simulatie', body));
});

app.get('/koers/:id/kansen', c => {
  const id = c.req.param('id');
  let rr: any; try { rr = loadRace(db, id); } catch { return c.notFound(); }
  const { race, stages } = rr;
  const sl = autoStartlist(db, race, 7, 1);
  const riders = new Map(sl.map(r => [r.id, r]));
  const N = stages.length > 1 ? 100 : 200;
  const win = new Map<number, number>(), pod = new Map<number, number>(), top10 = new Map<number, number>();
  const inc = (m: Map<number, number>, k: number) => m.set(k, (m.get(k) ?? 0) + 1);
  for (let i = 0; i < N; i++) {
    const res = simulateRace({ id: race.id, name: race.name, class: race.class, stages, startlist: sl }, rng(i * 7919 + 1));
    const order = res.oneDay ? res.stages[0].rows.filter(r => r.status === 'ok').map(r => r.riderId) : res.gc.map(r => r.riderId);
    inc(win, order[0]); order.slice(0, 3).forEach(x => inc(pod, x)); order.slice(0, 10).forEach(x => inc(top10, x));
  }
  const rows = [...top10.keys()].sort((a, b) => (win.get(b) ?? 0) - (win.get(a) ?? 0) || (pod.get(b) ?? 0) - (pod.get(a) ?? 0) || top10.get(b)! - top10.get(a)!).slice(0, 25);
  const pct = (m: Map<number, number>, k: number) => `${Math.round(100 * (m.get(k) ?? 0) / N)}%`;
  return c.html(page(race.name + ' – kansen', `<h1>${flag(race.country)} ${esc(race.name)} – winkansen</h1><div class="sub">${N} simulaties met dezelfde startlijst · ${stages.length > 1 ? 'eindklassement' : 'uitslag'} · ${STARTLIST_NOTE}</div>
  <p><a class="btn alt" href="/koers/${esc(id)}">Terug naar koers</a></p>
  <table><tr><th>Renner</th><th>Ploeg</th><th class="num">Winst</th><th class="num">Podium</th><th class="num">Top 10</th></tr>
  ${rows.map(k => `<tr><td>${flag(riders.get(k)!.nation)} <a href="/renner/${k}">${esc(riders.get(k)!.name)}</a></td><td>${esc(riders.get(k)!.teamName)}</td><td class="num">${pct(win, k)}</td><td class="num">${pct(pod, k)}</td><td class="num">${pct(top10, k)}</td></tr>`).join('')}</table>`));
});

app.get('/ijking', c => {
  const file = path.join(ROOT, 'data/calibration-report.json');
  if (!fs.existsSync(file)) return c.html(page('IJking', '<h1>IJking</h1><p>Nog geen rapport. Draai <code>npm run calibrate</code>.</p>'));
  const rep = JSON.parse(fs.readFileSync(file, 'utf8'));
  const sumRow = (l: string, s: any) => `<tr><td>${l}</td><td class="num">${s.cases}</td><td class="num">${Math.round(100 * s.avgPWinFavourite)}%</td><td class="num">${Math.round(100 * s.avgPWinReal)}%</td><td class="num">${Math.round(100 * s.expectedPWin)}%</td><td class="num">${Math.round(100 * s.top10Overlap)}%</td></tr>`;
  return c.html(page('IJking', `<h1>IJking tegen 2026</h1><div class="sub">${rep.per.length} koersen en ritten van 2026, elk ${rep.N}× gesimuleerd met de echte startlijst · ${esc(rep.at.slice(0, 16).replace('T', ' '))}</div>
  <table><tr><th>Groep</th><th class="num">Koersen</th><th class="num">Favoriet wint</th><th class="num">Kans echte winnaar</th><th class="num">Verwachte kans</th><th class="num">Top-10 overlap</th></tr>
  ${sumRow('Alle', rep.summary)}${sumRow('WorldTour / ProSeries', rep.big)}${sumRow('.1 / .2', rep.small)}</table>
  <p class="muted">Een eerlijke (gekalibreerde) motor geeft de echte winnaar gemiddeld evenveel kans als hij zelf verwacht. "Top-10 overlap": deel van de echte top-10 dat ook in de gesimuleerde top-10 zit.</p>
  <h2>Per koers</h2><table><tr><th>Koers</th><th>Type</th><th>Echte winnaar</th><th class="num">Kans</th><th class="num">Mediane plaats</th><th class="num">Top-10</th><th>Favorieten in de simulatie</th></tr>
  ${rep.per.map((p: any) => `<tr><td>${esc(p.key.replace('#', ' · rit '))}</td><td>${esc(p.kind)}</td><td>${esc(p.real)}</td><td class="num">${p.pWin == null || Number.isNaN(p.pWin) ? '-' : Math.round(100 * p.pWin) + '%'}</td><td class="num">${p.medRank ?? '-'}</td><td class="num">${Math.round(100 * p.top10)}%</td><td>${esc(p.fav)}</td></tr>`).join('')}</table>`));
});

registerGame(app);

const port = +(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port });
console.log(`Cymanager databrowser: http://localhost:${port}`);
