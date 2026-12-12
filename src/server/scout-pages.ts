/**
 * v0.6-pagina's: scouting, shortlist, vrije renners en contracten aanbieden.
 */
import type { Hono } from 'hono';
import { esc, flag, eur } from './ui.ts';
import type { Season } from '../game/season.ts';
import { staffQ, isScouted } from '../game/economy.ts';
import { pendingOffer, activeTasks, capacity, startRiderScout, startGroupScout, toggleShortlist, offerContract, salaryView, willing, TYPES, ROSTER_MAX, groupLabel, type GroupFilter } from '../game/scouting.ts';
import { COUNTRY_NL } from '../game/world.ts';
import { marketCard, prospectCard, parseClause } from './market-ui.ts';
import { rosterCount } from '../game/market.ts';
import { NY } from '../game/year.ts';

interface Ctx {
  getSeason: () => Season | null; gpage: (t: string, s: Season, b: string, f?: string) => string; nlDate: (d: string) => string;
  rlink: (id: number, name: string, nation?: string | null) => string; tlink: (id: string | null, name: string | null) => string;
  rng: (s: Season, id: number, key: string, v: number) => string;
}

export function registerScouting(app: Hono, { getSeason, gpage, nlDate, rlink, tlink, rng }: Ctx) {
  const need = () => { const s = getSeason(); return s && s.manual ? s : null; };
  const back = (c: any, fallback: string, msg: string) => {
    const ref = c.req.header('referer') ?? fallback;
    const u = new URL(ref, 'http://x'); u.searchParams.set('m', msg);
    return c.redirect(u.pathname + u.search + u.hash);
  };
  /** Eén rij in een rennerstabel (scouting, shortlist, vrije renners) */
  const riderRows = (s: Season, ids: number[]) => {
    const rows = ids.map(id => ({ id, r: s.riders.get(id)!, row: s.db.prepare('SELECT * FROM riders WHERE id = ?').get(id) as any })).filter(x => x.r && x.row);
    return rows.map(({ id, r, row }) => {
      const sv = salaryView(s, id);
      const best = Object.entries(TYPES).map(([k, [l, keys]]) => ({ l, v: Math.max(...keys.map(x => row[x])) })).sort((a, b) => b.v - a.v)[0];
      const po = pendingOffer(s, id);
      return `<tr><td>${rlink(id, r.name, r.nation)}${isScouted(s, id) ? ' <span title="Gescout: ratings exact">✓</span>' : ''}${po ? ` <span class="pill req" title="Denkt na over je aanbod, antwoord uiterlijk ${po.decide}">⏳ bedenktijd</span>` : ''}</td><td>${r.teamId === s.focus && r.teamClass ? '<span class="pill inv">bij jou</span>' : row.team_id ? tlink(row.team_id, r.teamName) : '<span class="pill start">vrij</span>'}</td>
        <td class="num">${r.age}</td><td class="num">${rng(s, id, 'average', row.average)}</td><td>${best.l.replace(/s$/, '').replace(/renner$/, '')} <span class="muted">${rng(s, id, Object.entries(TYPES).find(t => t[1][0] === best.l)![1][1].reduce((a, k) => row[k] > row[a] ? k : a), best.v)}</span></td>
        <td class="num">${rng(s, id, 'potential', row.potential)}</td><td class="num">${row.team_id && r.teamClass !== 'CLUB' ? row.contract_until : '–'}</td>
        <td class="num" data-v="${sv.lo}">${r.teamClass === 'CLUB' ? '<span class="muted" title="Clubrenner: kan stagiaire worden">club</span>' : sv.exact ? eur(sv.lo) : `${eur(sv.lo)}–${eur(sv.hi).replace('€ ', '')}`}</td></tr>`;
    }).join('');
  };
  const head = `<tr><th>Renner</th><th>Ploeg</th><th class="num">Lft</th><th class="num">Gem</th><th>Type</th><th class="num">Potentie</th><th class="num">Contract</th><th class="num" title="Salaris per jaar; bij vrije renners wat ze vragen (schatting)">Salaris</th></tr>`;

  app.get('/spel/scouting', c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const cap = capacity(s); const tasks = activeTasks(s);
    const done = s.db.prepare("SELECT * FROM scout_tasks WHERE status = 'klaar' ORDER BY end DESC LIMIT 20").all() as any[];
    const short = (s.db.prepare('SELECT rider_id FROM shortlist ORDER BY added DESC').all() as any[]).map(x => x.rider_id);
    const nations = Object.entries(COUNTRY_NL).sort((a, b) => a[1].localeCompare(b[1]));
    const q = staffQ(s, 'scout');
    return c.html(gpage('Scouting', s, `<h1>Scouting</h1><div class="sub">${cap.max ? `Opdrachten: ${cap.used} van ${cap.max} bezet (2 per scout) · beste scout: kwaliteit ${q}` : 'Je hebt geen scout. <a href="/spel/staf?rol=scout">Neem er een aan →</a>'} · <a href="/spel/vrij">Vrije renners →</a></div>
    <div class="dash">
      <div class="card c6"><h3>Lopende opdrachten</h3>${tasks.length ? `<table><tr><th>Opdracht</th><th>Soort</th><th>Klaar op</th></tr>${tasks.map(t => `<tr><td>${t.kind === 'renner' ? rlink(+t.target, t.label, s.riders.get(+t.target)?.nation) : esc(t.label)}</td><td>${t.kind === 'beloften' ? 'beloften' : t.kind}</td><td>${nlDate(t.end)}</td></tr>`).join('')}</table>` : '<p class="muted">Geen lopende opdrachten. Een renner scout je via de knop op zijn pagina.</p>'}</div>
      <div class="card c6"><h3>Nieuwe groepsopdracht</h3><form method="post" action="/spel/scout/groep" class="filterbar" style="margin:0">
        <label>Land <select name="nation"><option value="">overal</option>${nations.map(([k, v]) => `<option value="${k}"${k === 'it' ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label>Type <select name="type"><option value="">alle</option>${Object.entries(TYPES).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label>Max. leeftijd <select name="maxAge"><option value="">geen</option><option value="21">21</option><option value="23" selected>23 (beloften)</option><option value="26">26</option></select></label>
        <label><input type="checkbox" name="free" value="1"> alleen vrije renners</label><button ${cap.used >= cap.max ? 'disabled' : ''}>Scout sturen</button></form>
        <p class="muted" style="font-size:12px">Een groepsopdracht duurt 2–4 weken; je scout tipt dan 8 renners. Renners van WorldTeams laat hij weg: die komen toch niet. Een opdracht per renner duurt 1–3 weken en maakt zijn ratings exact.</p></div>
      ${prospectCard(s, rlink, rng)}
      ${marketCard(s, rlink)}
      <div class="card c12"><h3>Shortlist (${short.length})</h3>${short.length ? `<table>${head}${riderRows(s, short)}</table>` : '<p class="muted">Nog leeg. Zet renners op je shortlist via de knop op hun pagina.</p>'}</div>
      ${done.map(t => { const ids: number[] = JSON.parse(t.result ?? '[]'); return `<div class="card c12" id="t${t.id}"><h3>Rapport: ${esc(t.label)} <span>${nlDate(t.end)}</span></h3><table>${head}${riderRows(s, ids)}</table></div>`; }).join('')}
    </div>`, c.req.query('m') ?? ''));
  });

  app.get('/spel/vrij', c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const q = c.req.query();
    const maxAge = q.lft ? +q.lft : 0, minAvg = q.gem ? +q.gem : 0, maxSal = q.sal ? +q.sal : 0;
    let ids = (s.db.prepare('SELECT id, average FROM riders WHERE team_id IS NULL ORDER BY average DESC').all() as any[]).map(x => x.id as number);
    ids = ids.filter(id => {
      const r = s.riders.get(id); if (!r) return false;
      if (maxAge && r.age > maxAge) return false;
      if (minAvg && scoutHi(s, id) < minAvg) return false;
      if (maxSal && salaryView(s, id).lo > maxSal) return false;
      if (q.wil === '1' && willing(s, id)) return false;
      return true;
    });
    const team = s.teams.get(s.focus!)!;
    return c.html(gpage('Vrije renners', s, `<h1>Vrije renners</h1><div class="sub">${ids.length} renners zonder ploeg · je selectie: ${rosterCount(s)} van max. ${ROSTER_MAX} · klik op een renner om een contract aan te bieden · <a href="/spel/scouting">Scouting →</a></div>
    <form class="filterbar"><label>Max. leeftijd <input type="number" name="lft" value="${esc(q.lft)}" style="width:60px"></label><label>Min. gemiddelde <input type="number" name="gem" value="${esc(q.gem)}" style="width:60px"></label>
      <label>Max. salaris € <input type="number" name="sal" step="1000" value="${esc(q.sal)}" style="width:90px"></label><label><input type="checkbox" name="wil" value="1"${q.wil === '1' ? ' checked' : ''}> alleen wie naar een Continental-ploeg wil</label><button>Filter</button>${Object.keys(q).length ? ' <a href="/spel/vrij">wissen</a>' : ''}</form>
    <table>${head}${riderRows(s, ids)}</table>`, q.m ?? ''));
  });
  const scoutHi = (s: Season, id: number) => { const t = rng(s, id, 'average', (s.db.prepare('SELECT average FROM riders WHERE id = ?').get(id) as any).average); return +t.split('–').pop()!; };

  app.post('/spel/scout/renner/:id', c => { const s = need(); if (!s) return c.redirect('/spel'); const err = startRiderScout(s, +c.req.param('id')); return back(c, '/spel/scouting', err ? `Niet gelukt: ${err}` : 'Je scout gaat op pad.'); });
  app.post('/spel/scout/groep', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    const g: GroupFilter = { nation: f.nation ? String(f.nation) : undefined, type: f.type ? String(f.type) : undefined, maxAge: f.maxAge ? +f.maxAge : undefined, free: f.free === '1' };
    const err = startGroupScout(s, g);
    return c.redirect('/spel/scouting?m=' + encodeURIComponent(err ? `Niet gelukt: ${err}` : `Scout op pad: ${groupLabel(g)}.`));
  });
  app.post('/spel/shortlist/:id', c => { const s = need(); if (!s) return c.redirect('/spel'); toggleShortlist(s, +c.req.param('id')); return back(c, '/spel/scouting', 'Shortlist bijgewerkt.'); });
  app.post('/spel/contract/:id', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    const res = offerContract(s, +c.req.param('id'), Math.round(+f.salaris || 0), +f.tm || NY(), parseClause(f.clausule));
    return c.redirect(`/spel/renner/${c.req.param('id')}?tab=contract&m=${encodeURIComponent(res.msg)}`);
  });
}
