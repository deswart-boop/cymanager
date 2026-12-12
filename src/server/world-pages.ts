/**
 * Ploegen en renners van de hele wielerwereld, binnen het spel (met scoutbereiken).
 */
import type { Hono } from 'hono';
import { esc, flag, CLASS } from './ui.ts';
import type { Season } from '../game/season.ts';
import { TYPES } from '../game/scouting.ts';
import { isScouted } from '../game/economy.ts';
import { COUNTRY_NL } from '../game/world.ts';
import { Y } from '../game/year.ts';

interface Ctx {
  getSeason: () => Season | null; gpage: (t: string, s: Season, b: string, f?: string) => string; nlDate: (d: string) => string;
  rlink: (id: number, name: string, nation?: string | null) => string; tlink: (id: string | null, name: string | null) => string;
  rng: (s: Season, id: number, key: string, v: number) => string;
}
const LIMIT = 300;

export function registerWorld(app: Hono, { getSeason, gpage, rlink, tlink, rng }: Ctx) {
  app.get('/spel/ploegen', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const pts = new Map((s.db.prepare('SELECT team_id, sum(points) p FROM uci_points GROUP BY team_id').all() as any[]).map(x => [x.team_id, x.p]));
    const wins = new Map((s.db.prepare("SELECT sl.team_id, count(*) n FROM results r JOIN startlist sl ON sl.race_id = r.race_id AND sl.rider_id = r.rider_id WHERE r.rank = 1 AND r.status = 'ok' GROUP BY sl.team_id").all() as any[]).map(x => [x.team_id, x.n]));
    const cls = c.req.query('klasse') ?? '';
    const groups: [string, string][] = [['WT', 'WorldTeams'], ['PRT', 'ProTeams'], ['CT', 'Continental']];
    const body = groups.filter(([k]) => !cls || cls === k).map(([k, label]) => {
      const ts = [...s.teams.values()].filter(t => t.class === k && !String(t.id).startsWith('vrij')).sort((a, b) => (pts.get(b.id) ?? 0) - (pts.get(a.id) ?? 0));
      if (!ts.length) return '';
      return `<h2>${label} (${ts.length})</h2><table><tr><th>Ploeg</th><th>Land</th><th class="num">Renners</th><th class="num">UCI</th><th class="num">Zeges</th><th>Kopmannen</th></tr>${ts.map(t => {
        const best = t.riders.map(id => s.riders.get(id)!).filter(Boolean).sort((a, b) => b.avg - a.avg).slice(0, 3);
        return `<tr${t.id === s.focus ? ' class="mine"' : ''}><td>${tlink(t.id, t.name)}</td><td>${flag(t.country)}</td><td class="num">${t.riders.length}</td><td class="num">${pts.get(t.id) ?? 0}</td><td class="num">${wins.get(t.id) ?? 0}</td>
          <td class="muted" style="white-space:normal">${best.map(b => rlink(b.id, b.name, b.nation)).join(', ')}</td></tr>`; }).join('')}</table>`;
    }).join('');
    return c.html(gpage('Ploegen', s, `<h1>Ploegen</h1><form class="filterbar"><label>Klasse <select name="klasse" onchange="this.form.submit()"><option value="">alle</option>${groups.map(([k, l]) => `<option value="${k}"${cls === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label></form>${body}`));
  });

  app.get('/spel/renners', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const q = c.req.query();
    const pts = new Map((s.db.prepare('SELECT rider_id, sum(points) p FROM uci_points GROUP BY rider_id').all() as any[]).map(x => [x.rider_id, x.p]));
    const rows = s.db.prepare(`SELECT r.*, COALESCE(t.class, 'FA') cls FROM riders r LEFT JOIN teams t ON t.id = r.team_id WHERE r.team_id IS NULL OR r.team_id != '_gestopt'`).all() as any[];
    const known = new Set((s.db.prepare('SELECT rider_id FROM prospect_known').all() as any[]).map(x => x.rider_id));
    const zoek = (q.zoek ?? '').trim().toLowerCase();
    const list = rows.filter(r => {
      const sr = s.riders.get(r.id); if (!sr) return false;
      if (zoek && !String(r.full_name).toLowerCase().includes(zoek)) return false;
      if (r.cls === 'CLUB' && !known.has(r.id)) return false;
      if (r.cls === 'LOC' && q.klasse !== 'LOC') return false;   // lokale selecties alleen op verzoek   // clubrenners alleen als je scout ze heeft gezien
      if (q.klasse && (q.klasse === 'FA' ? r.team_id != null : r.cls !== q.klasse)) return false;
      if (q.land && r.nation !== q.land) return false;
      if (q.lft && sr.age > +q.lft) return false;
      if (q.contract === `${Y()}` && !(r.team_id && r.contract_until <= Y())) return false;
      return true;
    }).map(r => {
      const tkeys = q.type ? TYPES[q.type]?.[1] : null;
      const tv = tkeys ? Math.max(...tkeys.map(k => r[k])) : null;
      return { r, sr: s.riders.get(r.id)!, p: pts.get(r.id) ?? 0, tv };
    }).sort((a, b) => q.type ? b.tv! - a.tv! : (b.p - a.p) || (b.r.average - a.r.average));
    const shown = list.slice(0, LIMIT);
    const nations = Object.entries(COUNTRY_NL).sort((a, b) => a[1].localeCompare(b[1]));
    const typeCell = (r: any) => {
      const best = Object.entries(TYPES).map(([k, [l, keys]]) => { const key = keys.reduce((a, x) => r[x] > r[a] ? x : a); return { l: l.replace(/s$/, '').replace(/renner$/, ''), key, v: r[key] }; })
        .sort((a, b) => b.v - a.v)[0];
      return `<td>${best.l} <span class="muted">${rng(s, r.id, best.key, best.v)}</span></td>`;
    };
    return c.html(gpage('Renners', s, `<h1>Renners</h1><div class="sub">${list.length} renners${list.length > LIMIT ? `, de eerste ${LIMIT} getoond (verfijn het filter)` : ''} · ratings van renners buiten je ploeg zijn schattingen van je scout</div>
    <form class="filterbar"><label>Naam <input name="zoek" value="${esc(q.zoek)}" style="width:150px"></label>
      <label>Ploeg <select name="klasse"><option value="">alle</option>${[['WT', 'WorldTeam'], ['PRT', 'ProTeam'], ['CT', 'Continental'], ['CLUB', 'Italiaanse club (beloften)'], ['LOC', 'lokale/nationale selectie'], ['FA', 'vrij (zonder ploeg)']].map(([k, l]) => `<option value="${k}"${q.klasse === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Land <select name="land"><option value="">alle</option>${nations.map(([k, v]) => `<option value="${k}"${q.land === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label>Type <select name="type"><option value="">alle</option>${Object.entries(TYPES).map(([k, [l]]) => `<option value="${k}"${q.type === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Max. leeftijd <input type="number" name="lft" value="${esc(q.lft)}" style="width:60px"></label>
      <label><input type="checkbox" name="contract" value="${Y()}"${q.contract === `${Y()}` ? ' checked' : ''}> contract loopt af in ${Y()}</label><button>Filter</button>${Object.keys(q).length ? ' <a href="/spel/renners">wissen</a>' : ''}</form>
    <table><tr><th>Renner</th><th>Ploeg</th><th>Klasse</th><th class="num">Lft</th><th class="num">Gem</th><th>Type</th><th class="num">Potentie</th><th class="num">UCI</th><th class="num">Contract</th></tr>
    ${shown.map(({ r, sr, p }) => `<tr${r.team_id === s.focus ? ' class="mine"' : ''}><td>${rlink(r.id, sr.name, r.nation)}${isScouted(s, r.id) ? ' <span title="Gescout">✓</span>' : ''}</td>
      <td>${r.team_id ? tlink(r.team_id, sr.teamName) : '<span class="pill start">vrij</span>'}</td><td>${r.cls === 'FA' ? '' : CLASS[r.cls] ?? r.cls}</td><td class="num">${sr.age}</td>
      <td class="num">${rng(s, r.id, 'average', r.average)}</td>${typeCell(r)}<td class="num">${rng(s, r.id, 'potential', r.potential)}</td>
      <td class="num">${p}</td><td class="num">${r.team_id ? (r.contract_until <= Y() ? `<span class="pill req">${r.contract_until}</span>` : r.contract_until) : '–'}</td></tr>`).join('')}</table>`));
  });
}
