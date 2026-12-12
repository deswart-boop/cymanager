/**
 * v0.13.4 – Analyse › Selectie: de ploeg op papier. Per onderdeel je beste renner en je beste drie, vergeleken met de andere
 * Continental-ploegen; rollen, leeftijd en contracten; en advies van de ploegleider over wat je mist, gekoppeld aan je programma.
 * Eigen ratings zijn exact; die van andere ploegen zijn de schattingen van je scout (midden van de bandbreedte).
 */
import type { Season } from '../game/season.ts';
import { esc, flag } from './ui.ts';
import { scoutView } from '../game/economy.ts';
import { Y } from '../game/year.ts';

const PARTS: [string, string][] = [['mountain', 'Klimmen'], ['gc', 'Klassement'], ['hill', 'Heuvels en punch'], ['sprint', 'Sprint'], ['leadout', 'Lead-out'],
  ['flat', 'Vlak en tempo'], ['tt_long', 'Tijdrit'], ['cobble', 'Kasseien'], ['oneday', 'Eendagskoersen']];
const KEYS = PARTS.map(p => p[0]);
const TYPE_KEYS: [string, string, string[]][] = [['klimmer', 'Klimmer', ['mountain', 'gc']], ['sprinter', 'Sprinter', ['sprint', 'leadout']],
  ['tijdrijder', 'Tijdrijder', ['tt_long']], ['klassiek', 'Klassiekerrenner', ['cobble', 'oneday']], ['puncheur', 'Puncheur', ['hill', 'oneday']]];
const TERRAIN: Record<string, { l: string; key: string; type: string; who: string }> = {
  vlak: { l: 'vlakke ritten en koersen', key: 'sprint', type: 'sprinter', who: 'een sprinter' },
  berg: { l: 'bergritten', key: 'mountain', type: 'klimmer', who: 'een klimmer' },
  heuvel: { l: 'heuvelachtige koersen', key: 'hill', type: 'puncheur', who: 'een puncheur' },
  kassei: { l: 'kasseikoersen', key: 'cobble', type: 'klassiek', who: 'een kasseispecialist' },
  tijdrit: { l: 'tijdritten', key: 'tt_long', type: 'tijdrijder', who: 'een tijdrijder' },
};
const terrainOf = (st: any) => st.kind === 'ttt' ? null : st.kind !== 'road' ? 'tijdrit' : (st.cobbles ?? 0) > 5 ? 'kassei' : st.profile >= 4 ? 'berg' : st.profile >= 2 ? 'heuvel' : 'vlak';

type R = { id: number; team: string; age: number; until: number; v: Record<string, number> };

function riders(s: Season): R[] {
  const rows = s.db.prepare(`SELECT r.id, r.team_id, r.birthdate, r.contract_until, ${KEYS.map(k => 'r.' + k).join(', ')} FROM riders r JOIN teams t ON t.id = r.team_id WHERE t.class = 'CT' OR r.team_id = ?`).all(s.focus) as any[];
  return rows.map(x => {
    const v: Record<string, number> = {};
    for (const k of KEYS) { const sv = scoutView(s, x.id, k, x[k]); v[k] = (sv.lo + sv.hi) / 2; }
    return { id: x.id, team: x.team_id, age: s.riders.get(x.id)?.age ?? 25, until: x.contract_until, v };
  });
}

export function selectionTab(s: Season): string {
  const c = (s as any)._selAn; if (c && c.date === s.date) return c.html;
  const all = riders(s);
  const byTeam = new Map<string, R[]>();
  for (const r of all) (byTeam.get(r.team) ?? byTeam.set(r.team, []).get(r.team)!).push(r);
  const mine = byTeam.get(s.focus!) ?? [];
  const teamVal = (rs: R[], k: string) => { const v = rs.map(r => r.v[k]).sort((a, b) => b - a); return { best: v[0] ?? 0, top3: v.slice(0, 3).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(3, v.length)) }; };
  const teams = [...byTeam.keys()];
  const part = new Map<string, { best: number; top3: number; rank: number; n: number; bestId: number | null; avg: number }>();
  for (const [k] of PARTS) {
    const vals = teams.map(t => ({ t, ...teamVal(byTeam.get(t)!, k) })).sort((a, b) => b.top3 - a.top3);
    const me = vals.find(x => x.t === s.focus) ?? { best: 0, top3: 0 };
    const bestR = [...mine].sort((a, b) => b.v[k] - a.v[k])[0];
    part.set(k, { best: me.best, top3: me.top3, rank: vals.findIndex(x => x.t === s.focus) + 1, n: vals.length, bestId: bestR?.id ?? null, avg: vals.reduce((a, x) => a + x.top3, 0) / Math.max(1, vals.length) });
  }
  // percentielen per type over alle Continental-renners → rol
  const typeVal = (r: R, keys: string[]) => keys.reduce((a, k) => a + r.v[k], 0) / keys.length;
  const ctAll = all.filter(r => r.team !== s.focus);
  const pct = (keys: string[], p: number) => { const v = ctAll.map(r => typeVal(r, keys)).sort((a, b) => a - b); return v[Math.floor(v.length * p)] ?? 60; };
  const thr = new Map(TYPE_KEYS.map(([t, , keys]) => [t, { lead: pct(keys, 0.85), spec: pct(keys, 0.6) }]));
  const roleOf = (r: R) => {
    const best = TYPE_KEYS.map(([t, l, keys]) => ({ t, l, v: typeVal(r, keys), th: thr.get(t)! })).sort((a, b) => (b.v - b.th.spec) - (a.v - a.th.spec))[0];
    return { type: best.t, label: best.l, role: best.v >= best.th.lead ? 'kopman' : best.v >= best.th.spec ? 'specialist' : 'knecht' };
  };
  const roles = mine.map(r => ({ r, ...roleOf(r) }));
  // programma: alle koersen waar je ploeg (nog) start
  const prog = { days: 0, riderDays: 0, left: 0, terr: new Map<string, number>() };
  const req = new Set((s.db.prepare("SELECT race_id FROM player_requests WHERE status IN ('aangevraagd', 'geaccepteerd', 'ingeschreven')").all() as any[]).map(x => x.race_id));
  for (const sp of s.specs) {
    if (!(s.entries.get(sp.race.id)?.has(s.focus!) || req.has(sp.race.id)) || s.status.get(sp.race.id) === 'geannuleerd' || sp.race.class === 'NC') continue;
    prog.days += sp.stages.length; prog.riderDays += sp.stages.length * 6;
    if (s.status.get(sp.race.id) !== 'verreden') prog.left += sp.stages.length;
    for (const st of sp.stages) { const t = terrainOf(st); if (t) prog.terr.set(t, (prog.terr.get(t) ?? 0) + 1); }
  }
  const nm = (id: number | null) => { const r = id ? s.riders.get(id) : null; return r ? `${flag(r.nation)} <a href="/spel/renner/${id}">${esc(r.name)}</a>` : '–'; };
  const find = (type: string) => `<a class="btn" style="font-size:12px;padding:3px 9px;margin-left:6px" href="/spel/renners?type=${type}&besch=vrij&interesse=open">Zoek zo'n renner</a> <a class="muted" style="font-size:12px" href="/spel/renners?type=${type}&besch=aflopend&interesse=open">(of voor ${Y() + 1})</a>`;

  // advies
  const adv: { lvl: 'rood' | 'geel' | 'groen'; text: string; type?: string }[] = [];
  const weakBy = (k: string) => { const p = part.get(k)!; return p.rank > p.n * 0.6; };
  for (const [t, n] of [...prog.terr.entries()].sort((a, b) => b[1] - a[1])) {
    const T = TERRAIN[t]; if (!T || n < 3) continue;
    const p = part.get(T.key)!;
    if (weakBy(T.key)) adv.push({ lvl: p.rank > p.n * 0.8 ? 'rood' : 'geel', type: T.type,
      text: `Geen sterke ${T.who.replace(/^een /, '')}: in ${n} koersdagen met ${T.l} op je programma is je beste ${nm(p.bestId)} (${Math.round(p.best)}) maar ${p.rank}e van ${p.n} Continental-ploegen.` });
  }
  const sp = part.get('sprint')!, lo = part.get('leadout')!;
  if (sp.rank <= sp.n * 0.4 && lo.rank > lo.n * 0.6) adv.push({ lvl: 'geel', type: 'sprinter', text: `Je hebt een sprinter (${nm(sp.bestId)}), maar geen lead-out: ${lo.rank}e van ${lo.n} in lead-out. Een snelle knecht levert hem meer kansen op.` });
  const perRider = mine.length ? prog.riderDays / mine.length : 0;
  if (mine.length < 12) adv.push({ lvl: 'rood', text: `Maar ${mine.length} renners. Voor een Continental-ploeg zijn er minstens 12 tot 14 nodig om je programma te rijden.` });
  else if (perRider > 70) adv.push({ lvl: 'geel', text: `Te weinig renners voor je programma: ${mine.length} renners voor ${prog.days} koersdagen (± ${Math.round(perRider)} koersdagen per renner; gezond is 50–65).` });
  const exp = mine.filter(r => r.until <= Y() && !s.db.prepare('SELECT 1 FROM pending_moves WHERE rider_id = ? UNION SELECT 1 FROM contract_next WHERE rider_id = ?').get(r.id, r.id));
  const keyMen = new Set([...part.values()].map(p => p.bestId));
  const expKey = exp.filter(r => keyMen.has(r.id));
  if (exp.length >= 3 || expKey.length) adv.push({ lvl: expKey.length ? 'geel' : 'groen', text: `${exp.length} contract${exp.length === 1 ? ' loopt' : 'en lopen'} af in ${Y()}${expKey.length ? `, onder wie ${expKey.map(r => nm(r.id)).join(', ')} (je beste in een onderdeel)` : ''}. Zie Ploeg › contracten.` });
  const old = mine.filter(r => r.age >= 31).length, young = mine.filter(r => r.age <= 23).length;
  if (mine.length && old / mine.length >= 0.4) adv.push({ lvl: 'geel', text: `De ploeg vergrijst: ${old} van de ${mine.length} renners zijn 31 of ouder.` });
  if (mine.length >= 8 && young === 0) adv.push({ lvl: 'geel', text: 'Geen enkele renner van 23 of jonger. Jonge renners zijn goedkoop, groeien nog en zijn goed voor het aanzien bij de bond.' });
  for (const [t, l] of TYPE_KEYS.map(x => [x[0], x[1]] as const)) if (!roles.some(x => x.type === t && x.role !== 'knecht') && (t === 'sprinter' || t === 'klimmer') && !adv.some(a => a.type === t))
    adv.push({ lvl: 'groen', type: t, text: `Geen ${l.toLowerCase()} die meer is dan knecht. Niet erg als je programma daar weinig om vraagt.` });
  const strong = [...part.entries()].filter(([, p]) => p.rank <= Math.max(3, p.n * 0.2)).sort((a, b) => a[1].rank - b[1].rank).slice(0, 3);
  const pl = s.db.prepare("SELECT name FROM staff WHERE team_id = ? AND role = 'ploegleider' ORDER BY quality DESC LIMIT 1").get(s.focus) as any;
  const dot = { rood: '#ff7a7a', geel: 'var(--gold)', groen: 'var(--ok,#9be37a)' };

  const bar = (p: { top3: number; rank: number; n: number }) => { const f = 1 - (p.rank - 1) / Math.max(1, p.n - 1); const col = f >= 0.7 ? 'var(--ok,#9be37a)' : f <= 0.35 ? '#ff7a7a' : 'var(--gold)';
    return `<span style="display:inline-block;width:110px;height:7px;border-radius:4px;background:var(--line);vertical-align:middle"><i style="display:block;height:100%;border-radius:4px;width:${Math.round(f * 100)}%;background:${col}"></i></span>`; };
  const ages = [['≤ 21', (a: number) => a <= 21], ['22–25', (a: number) => a >= 22 && a <= 25], ['26–30', (a: number) => a >= 26 && a <= 30], ['31+', (a: number) => a >= 31]] as const;
  const html = `<div class="dash">
    <div class="card c12"><h3>Wat mis je? <span class="muted" style="font-weight:400;font-size:13px">– advies van ${esc(pl?.name ?? 'je ploegleider')}</span></h3>
      ${strong.length ? `<p style="margin:0 0 8px"><b class="ok">Sterk:</b> ${strong.map(([k, p]) => `${PARTS.find(x => x[0] === k)![1].toLowerCase()} (${p.rank}e van ${p.n})`).join(', ')}.</p>` : ''}
      <ul class="list">${adv.map(a => `<li><span style="color:${dot[a.lvl]}">●</span> ${a.text}${a.type ? find(a.type) : ''}</li>`).join('') || '<li class="muted">Geen duidelijke gaten: de selectie past bij je programma.</li>'}</ul>
      <p class="muted" style="font-size:12px;margin:8px 0 0">Programma: ${prog.days} koersdagen (${prog.left} nog te rijden): ${[...prog.terr.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n}× ${t}`).join(', ')}. Ratings van andere ploegen zijn schattingen van je scout.</p></div>
    <div class="card c7 compact"><h3>Profiel van de ploeg</h3><table><tr><th>Onderdeel</th><th>Beste renner</th><th class="num">Beste</th><th class="num">Top 3</th><th class="num">CT-gem.</th><th>Rang onder ${part.get('mountain')!.n} CT-ploegen</th></tr>
      ${PARTS.map(([k, l]) => { const p = part.get(k)!; return `<tr><td>${l}</td><td>${nm(p.bestId)}</td><td class="num">${Math.round(p.best)}</td><td class="num">${Math.round(p.top3)}</td><td class="num muted">${Math.round(p.avg)}</td><td>${bar(p)} <span class="muted">${p.rank}e</span></td></tr>`; }).join('')}</table></div>
    <div class="card c5 compact"><h3>Rollen</h3><table><tr><th>Type</th><th class="num">Kopman</th><th class="num">Specialist</th><th class="num">Knecht</th></tr>
      ${TYPE_KEYS.map(([t, l]) => { const xs = roles.filter(x => x.type === t); const cell = (ro: string) => { const ys = xs.filter(x => x.role === ro); return `<td class="num" title="${esc(ys.map(y => s.riders.get(y.r.id)?.name ?? '').join(', '))}">${ys.length || '<span class="muted">–</span>'}</td>`; };
        return `<tr><td>${l}</td>${cell('kopman')}${cell('specialist')}${cell('knecht')}</tr>`; }).join('')}</table>
      <p class="muted" style="font-size:12px;margin:6px 0 10px">Kopman: bij de beste 15% van de Continental-renners in zijn type; specialist: beste 40%. Naam bij de muis.</p>
      <h3>Leeftijd en contracten</h3><table><tr>${ages.map(([l]) => `<th class="num">${l}</th>`).join('')}<th class="num">Aflopend ${Y()}</th><th class="num">Dagen/renner</th></tr>
      <tr>${ages.map(([, f]) => `<td class="num">${mine.filter(r => f(r.age)).length}</td>`).join('')}<td class="num">${exp.length}</td><td class="num">${Math.round(perRider)}</td></tr></table></div>
  </div>`;
  (s as any)._selAn = { date: s.date, html };
  return html;
}
