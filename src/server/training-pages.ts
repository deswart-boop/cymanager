/**
 * v0.12: pagina Training – alles rond training op één plek.
 * Tabbladen: Overzicht, Plan (blokken + doel + vormcurve), Focus, Trainingskampen, Ontwikkeling.
 */
import type { Hono } from 'hono';
import { esc, eur, flag } from './ui.ts';
import type { Season } from '../game/season.ts';
import { addDays, daysBetween } from '../import/util.ts';
import { BLOCKS, type Block, blocksOf, blockAt, addBlock, clearBlocks, planTowards, formProjection } from '../game/training.ts';
import { FOCUS, focusOf, setFocus } from '../game/development.ts';
import { CAMP_PLACES, bookCamp, staffQ, delegationMode } from '../game/economy.ts';
import { Y, D } from '../game/year.ts';

const nl = (d: string) => { const M = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']; return `${+d.slice(8)} ${M[+d.slice(5, 7) - 1]}`; };
const monday = (d: string) => { const wd = (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; return addDays(d, -wd); };

export function registerTraining(app: Hono, getSeason: () => Season | null, gpage: (t: string, s: Season, body: string, flash?: string) => string) {
  const need = () => { const s = getSeason(); return s && s.manual && s.focus ? s : null; };

  app.get('/spel/training', c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const team = s.teams.get(s.focus!)!;
    const riders = team.riders.map(id => ({ r: s.riders.get(id)!, st: s.state.get(id)! })).sort((a, b) => b.r.avg - a.r.avg);
    const frac = Math.max(0.05, Math.min(1, daysBetween(D('01-01'), s.date) / 365));
    const races = (id: number) => (s.db.prepare(`SELECT ra.id, ra.name, ra.start_date, ra.end_date FROM races ra WHERE ra.id IN (SELECT race_id FROM player_selection WHERE rider_id = ?) OR ra.id IN (SELECT race_id FROM startlist WHERE rider_id = ?) ORDER BY ra.start_date`).all(id, id) as any[]);
    const teamRaces = s.db.prepare(`SELECT ra.id, ra.name, ra.class, ra.start_date FROM entries e JOIN races ra ON ra.id = e.race_id WHERE e.team_id = ? AND ra.start_date > ? ORDER BY ra.start_date`).all(s.focus, addDays(s.date, 8)) as any[];
    const mode = delegationMode(s.db, 'trainingsplan');
    // ---------------- overzicht
    const signals = (r: any, st: any) => {
      const out: string[] = []; const b = blockAt(s, r.id, s.date);
      if (b?.kind === 'intensief' && st.fatigue > 0.5) out.push('dreigt overtraind te raken');
      if (st.fatigue >= 0.7) out.push('overbelast');
      if (st.race_days < st.target_days * frac * 0.5 && frac > 0.25) out.push('rijdt te weinig');
      if (b?.kind === 'rust' && daysBetween(b.start, s.date) > 14) out.push('rust al lang');
      return out.join(', ');
    };
    const overview = `<table><tr><th>Renner</th><th class="num">Vorm</th><th class="num">Verm.</th><th class="num">Dagen</th><th>Blok nu</th><th>Volgend doel</th><th>Focus</th><th>Let op</th></tr>
      ${riders.map(({ r, st }) => { const b = blockAt(s, r.id, s.date); const goal = st.peaks.filter(p => p.date >= s.date).sort((a, b) => a.date.localeCompare(b.date))[0];
        return `<tr><td>${flag(r.nation)} <a href="/spel/renner/${r.id}">${esc(r.name)}</a></td><td class="num">${Math.round(s.form(r.id, s.date) * 100)}</td><td class="num">${Math.round(st.fatigue * 100)}%</td><td class="num">${st.race_days}/${st.target_days}</td>
          <td>${b ? `<span class="pill" style="border-color:${BLOCKS[b.kind].color};color:${BLOCKS[b.kind].color}">${BLOCKS[b.kind].l}</span> <span class="muted" style="font-size:11px">t/m ${nl(b.end)}</span>` : '<span class="muted">–</span>'}</td>
          <td>${goal ? `★ ${esc(s.specById.get(goal.race)?.race.name ?? goal.race)} <span class="muted">${nl(goal.date)}</span>` : '<span class="muted">–</span>'}</td><td>${esc(FOCUS[focusOf(s, r.id)]?.[0] ?? '')}</td><td class="warn">${esc(signals(r, st))}</td></tr>`; }).join('')}</table>
      <p class="muted" style="font-size:12px">Trainer: ${staffQ(s, 'trainer') || 'geen'} · trainingsplan: ${mode}${mode === 'automatisch' ? ' (de trainer plant zelf naar de doelen)' : ''}. Koersen tellen ook als training: in een koersweek heeft een blok geen extra effect.</p>`;
    // ---------------- plan
    const start = monday(s.date); const weeks = Array.from({ length: 10 }, (_, i) => addDays(start, i * 7));
    const cell = (id: number, w: string, rs: any[]) => {
      const days = Array.from({ length: 7 }, (_, i) => addDays(w, i));
      const cnt = new Map<Block, number>(); for (const d of days) { const b = blockAt(s, id, d); if (b) cnt.set(b.kind, (cnt.get(b.kind) ?? 0) + 1); }
      const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0];
      const race = rs.find(x => x.start_date <= days[6] && x.end_date >= days[0]);
      const peak = s.state.get(id)!.peaks.some(p => p.date >= days[0] && p.date <= days[6]);
      return `<td style="padding:3px;text-align:center;${top ? `background:${BLOCKS[top[0]].color}33;border-left:3px solid ${BLOCKS[top[0]].color}` : ''}" title="${top ? BLOCKS[top[0]].l : 'geen blok'}${race ? ' · koers: ' + esc(race.name) : ''}">${peak ? '★' : race ? '🚴' : top ? `<span style="font-size:10px">${BLOCKS[top[0]].l.slice(0, 3)}</span>` : ''}</td>`;
    };
    const spark = (id: number) => { const p = formProjection(s, id, 63); const W = 160, H = 26; const lo = 0.93, hi = 1.12;
      return `<svg viewBox="0 0 ${W} ${H}" style="width:${W}px;height:${H}px"><line x1="0" x2="${W}" y1="${H - (1 - lo) / (hi - lo) * H}" y2="${H - (1 - lo) / (hi - lo) * H}" stroke="#335" stroke-dasharray="2 3"/><polyline fill="none" stroke="var(--gold)" stroke-width="1.6" points="${p.map((x, i) => `${(i * W / (p.length - 1)).toFixed(1)},${(H - (x.form - lo) / (hi - lo) * H).toFixed(1)}`).join(' ')}"/></svg>`; };
    const plan = `<div class="card" style="margin-bottom:14px"><h3>Blok inplannen</h3><form method="post" action="/spel/training/blok" class="filterbar" style="margin:0;flex-wrap:wrap">
        <label>Blok <select name="kind">${(Object.keys(BLOCKS) as Block[]).map(k => `<option value="${k}">${BLOCKS[k].l}</option>`).join('')}</select></label>
        <label>Van <input type="date" name="start" value="${s.date}" min="${s.date}"></label><label>t/m <input type="date" name="end" value="${addDays(s.date, 13)}" min="${s.date}"></label>
        <label>Groep <select name="groep"><option value="">gekozen renners</option><option value="klimmers">klimmers</option><option value="sprinters">sprinters</option><option value="klassiek">klassiekerrenners</option><option value="alle">hele ploeg</option></select></label>
        <details><summary class="muted" style="cursor:pointer">renners kiezen</summary><div style="max-height:160px;overflow:auto;padding:6px">${riders.map(({ r }) => `<label style="display:block"><input type="checkbox" name="r" value="${r.id}"> ${esc(r.name)}</label>`).join('')}</div></details>
        <button>Inplannen</button></form>
        <p class="muted" style="font-size:12px;margin-top:8px">${(Object.keys(BLOCKS) as Block[]).map(k => `<span style="color:${BLOCKS[k].color}">■</span> <b>${BLOCKS[k].l}</b>: ${BLOCKS[k].help}`).join(' · ')}</p></div>
      <div style="overflow-x:auto"><table><tr><th>Renner</th>${weeks.map(w => `<th style="text-align:center;font-size:11px">${nl(w)}</th>`).join('')}<th>Verwachte vorm (9 wk)</th><th>Doel</th><th></th></tr>
      ${riders.map(({ r }) => { const rs = races(r.id);
        return `<tr><td>${esc(r.name)}</td>${weeks.map(w => cell(r.id, w, rs)).join('')}<td>${spark(r.id)}</td>
        <td><form method="post" action="/spel/training/doel/${r.id}" style="display:flex;gap:4px"><select name="race" style="max-width:170px"><option value="">kies doel…</option>${teamRaces.map(x => `<option value="${esc(x.id)}">${nl(x.start_date)} ${esc(x.name)} (${esc(x.class)})</option>`).join('')}</select><button title="De trainer maakt een schema naar dit doel">Plan</button></form></td>
        <td><form method="post" action="/spel/training/wis/${r.id}"><button title="Toekomstige blokken wissen" style="background:transparent;border:1px solid #ff7a7a;color:#ff7a7a;padding:2px 8px">✕</button></form></td></tr>`; }).join('')}</table></div>
      <p class="muted" style="font-size:12px">★ = doel (vormpiek), 🚴 = koers. "Plan" zet het doel en maakt een schema: ${staffQ(s, 'trainer') >= 60 ? 'hoogtestage' : 'intensief'} → koersspecifiek → taper → rust na de koers. De curve toont de verwachte vorm (stippellijn = normaal).</p>`;
    // ---------------- focus
    const focus = `<form method="post" action="/spel/training/focus"><table><tr><th>Renner</th><th class="num">Lft</th><th class="num">Gem</th><th>Trainingsfocus</th></tr>
      ${riders.map(({ r }) => `<tr><td>${esc(r.name)}</td><td class="num">${r.age}</td><td class="num">${r.avg}</td><td><select name="f${r.id}">${Object.entries(FOCUS).map(([k, [l]]) => `<option value="${k}"${focusOf(s, r.id) === k ? ' selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('')}</table>
      <button style="margin-top:10px">Opslaan</button></form><p class="muted" style="font-size:12px">De focus bepaalt welke ratings het meest groeien. "Algemeen" laat de trainer kiezen (vooral de sterke punten).</p>`;
    // ---------------- kampen
    const camps = s.db.prepare('SELECT * FROM camps ORDER BY start DESC').all() as any[];
    const kampen = `<div class="card"><h3>Trainingskamp boeken</h3><form method="post" action="/spel/kamp"><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <select name="place">${CAMP_PLACES.map(([p, cost]) => `<option value="${esc(p)}">${esc(p)} (± ${eur(cost)} p.p./dag)</option>`).join('')}</select><input type="date" name="start" value="${addDays(s.date, 7)}" min="${addDays(s.date, 3)}" max="${Y()}-12-20"></div>
        <div style="max-height:200px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px 10px;margin-bottom:8px">${riders.map(({ r }) => `<label style="display:block"><input type="checkbox" name="r" value="${r.id}"> ${esc(r.name)} <span class="muted">${r.avg}</span></label>`).join('')}</div>
        <button>Boek 10 dagen</button></form>
      <p class="muted" style="font-size:12px">Renners op kamp zijn niet beschikbaar voor koersen. Na afloop: betere vorm (hoogte werkt het best, een goede trainer versterkt het effect). Een kamp telt in het plan als hoogtestage.</p>
      ${camps.length ? `<table>${camps.map(k => `<tr><td>${esc(k.place)}</td><td>${nl(k.start)} – ${nl(k.end)}</td><td class="num">${JSON.parse(k.riders).length} renners</td><td class="muted">${k.done ? 'afgerond' : 'gepland'}</td></tr>`).join('')}</table>` : ''}</div>`;
    // ---------------- ontwikkeling
    const months = (s.db.prepare("SELECT DISTINCT date FROM rating_log WHERE date != '0000-start' ORDER BY date").all() as any[]).map(x => x.date);
    const logs = new Map<number, Map<string, number>>();
    for (const x of s.db.prepare('SELECT rider_id, date, average FROM rating_log').all() as any[]) { if (!logs.has(x.rider_id)) logs.set(x.rider_id, new Map()); logs.get(x.rider_id)!.set(x.date, x.average); }
    const ontwikkeling = `<div style="overflow-x:auto"><table><tr><th>Renner</th><th class="num">Lft</th><th class="num">Start</th>${months.map(m => `<th class="num">${nl(m)}</th>`).join('')}<th class="num">Nu</th><th class="num">Verschil</th></tr>
      ${riders.map(({ r }) => { const l = logs.get(r.id) ?? new Map(); const st0 = l.get('0000-start'); const now = (s.db.prepare('SELECT average FROM riders WHERE id = ?').get(r.id) as any).average; const d = st0 != null ? now - st0 : 0;
        return `<tr><td>${esc(r.name)}</td><td class="num">${r.age}</td><td class="num">${st0 != null ? st0.toFixed(1) : '–'}</td>${months.map(m => `<td class="num">${l.get(m) != null ? (+l.get(m)!).toFixed(1) : ''}</td>`).join('')}<td class="num"><b>${now.toFixed(1)}</b></td><td class="num ${d > 0.4 ? 'ok' : d < -0.4 ? 'warn' : 'muted'}" data-v="${d}">${d > 0 ? '+' : ''}${d.toFixed(1)}</td></tr>`; }).join('')}</table></div>
      <p class="muted" style="font-size:12px">Gemiddelde rating op de 1e van elke maand. Jonge renners groeien het snelst; vanaf ± 31 jaar gaat het langzaam achteruit. Trainer, kampen, het trainingsplan en genoeg koersdagen versnellen de groei.</p>`;
    return c.html(gpage('Training', s, `<h1>Training</h1><div class="sub">${riders.length} renners · trainer ${staffQ(s, 'trainer') || 'ontbreekt'} · plan: ${mode}</div>
      <div class="tabs" data-default="overzicht"><a href="#overzicht" data-tab="overzicht">Overzicht</a><a href="#plan" data-tab="plan">Plan</a><a href="#focus" data-tab="focus">Focus</a><a href="#kampen" data-tab="kampen">Trainingskampen</a><a href="#ontwikkeling" data-tab="ontwikkeling">Ontwikkeling</a></div>
      <section class="tab" id="tab-overzicht">${overview}</section><section class="tab" id="tab-plan">${plan}</section><section class="tab" id="tab-focus">${focus}</section><section class="tab" id="tab-kampen">${kampen}</section><section class="tab" id="tab-ontwikkeling">${ontwikkeling}</section>`, c.req.query('m') ?? ''));
  });

  const back = (msg: string, tab = 'plan') => `/spel/training?tab=${tab}&m=${encodeURIComponent(msg)}#${tab}`;
  app.post('/spel/training/blok', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody({ all: true });
    let ids = ([] as any[]).concat(f.r ?? []).map(Number);
    const grp = String(f.groep ?? '');
    if (grp) {
      const team = s.teams.get(s.focus!)!.riders;
      const row = (id: number) => s.db.prepare('SELECT * FROM riders WHERE id = ?').get(id) as any;
      const typ = (x: any) => { const v = { klimmers: (x.mountain + x.gc) / 2, sprinters: (x.sprint + x.leadout) / 2, klassiek: (x.cobble + x.oneday) / 2 } as any; return Object.entries(v).sort((a: any, b: any) => b[1] - a[1])[0][0]; };
      ids = grp === 'alle' ? team : team.filter(id => typ(row(id)) === grp);
    }
    if (!ids.length) return c.redirect(back('Niet gelukt: kies renners of een groep'));
    const err = addBlock(s, ids, String(f.kind) as Block, String(f.start), String(f.end));
    return c.redirect(back(err ? `Niet gelukt: ${err}` : `${BLOCKS[String(f.kind) as Block]?.l} ingepland voor ${ids.length} renner${ids.length > 1 ? 's' : ''}.`));
  });
  app.post('/spel/training/doel/:id', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody(); if (!f.race) return c.redirect(back('Kies eerst een doel'));
    const err = planTowards(s, +c.req.param('id'), String(f.race));
    return c.redirect(back(err ? `Niet gelukt: ${err}` : 'Doel gezet; de trainer heeft een schema gemaakt.'));
  });
  app.post('/spel/training/wis/:id', c => { const s = need(); if (!s) return c.redirect('/spel'); clearBlocks(s, +c.req.param('id')); return c.redirect(back('Toekomstige blokken gewist.')); });
  app.post('/spel/training/focus', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    for (const id of s.teams.get(s.focus!)!.riders) if (f[`f${id}`]) setFocus(s, id, String(f[`f${id}`]));
    return c.redirect(back('Focus opgeslagen.', 'focus'));
  });
  void blocksOf;
}
