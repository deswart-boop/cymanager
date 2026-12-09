/**
 * Spelpagina's: spelstart met aanbiedingen, Vandaag-dashboard, postvak, kalender (aanmelden), selectie en tactiek,
 * bestuur, La Gazzetta, plus koers/renner/ploeg/rankings/rapport.
 * Eén actief spel (standaardnaam "seizoen"), opgeslagen in saves/<naam>.db.
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { esc, flag, page, CLASS, eur, KIND, PROFILE } from './ui.ts';
import { Season } from '../game/season.ts';
import { newGame, savePath, START_DB } from '../game/setup.ts';
import { riderRanking, teamRanking, seasonReport } from '../game/rankings.ts';
import {
  acceptOffer, goalProgress, pendingDecisions, respondInvitation, apply, withdraw, suggestProgram, savePlan, getPlan,
  eligibleFor, needsInvite, TACTICS, DEADLINE_LEAD, type Goal,
} from '../game/manager.ts';
import { fieldSize, importance } from '../game/world.ts';
import { fmtGap, fmtTime } from '../sim/report.ts';
import { addDays, rng as rngOf, hashSeed } from '../import/util.ts';
import type { Tactic } from '../sim/types.ts';
import { registerEconomy } from './economy-pages.ts';
import { balance, scoutView, isScouted } from '../game/economy.ts';
import { salaryView, askingSalary, willing, onShortlist, ROSTER_MAX } from '../game/scouting.ts';
import { registerScouting } from './scout-pages.ts';
import { registerSaves } from './save-pages.ts';
import { registerWorld } from './world-pages.ts';
import { listMoments } from '../game/saves.ts';
import { VERSION, latestVersion } from './version.ts';

const SAVE = process.env.CYMANAGER_SAVE ?? 'seizoen';
let season: Season | null = null;
const getSeason = () => {
  if (season) return season;
  if (!fs.existsSync(savePath(SAVE))) return null;
  return (season = new Season(SAVE));
};
const reload = () => { season?.close(); season = null; return getSeason(); };
const closeSeason = () => { season?.close(); season = null; };

const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const nlDate = (d: string) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`;
const range = (a: string, b: string) => a === b ? nlDate(a) : `${nlDate(a)} – ${nlDate(b)}`;
const HOW: Record<string, string> = { verplicht: 'WorldTour (verplicht)', automatisch: 'automatische uitnodiging', wildcard: 'wildcard', open: 'ingeschreven' };
const STATUS: Record<string, string> = { gepland: 'gepland', ingeschreven: 'deelnemers bekend', verreden: 'verreden', geannuleerd: 'niet verreden' };
const REQ: Record<string, string> = {
  uitgenodigd: '✉️ uitnodiging', geaccepteerd: '✓ uitnodiging geaccepteerd', geweigerd: 'uitnodiging geweigerd', verlopen: 'uitnodiging verlopen',
  aangemeld: '⏳ aangemeld', ingeschreven: '✓ ingeschreven', afgewezen: 'niet geselecteerd',
};

const CSS = `<style>
.dash{display:grid;grid-template-columns:repeat(12,1fr);gap:16px}.dash>.card{position:relative;overflow:hidden}
.c4{grid-column:span 4}.c5{grid-column:span 5}.c6{grid-column:span 6}.c7{grid-column:span 7}.c8{grid-column:span 8}.c3{grid-column:span 3}.c12{grid-column:span 12}
@media(max-width:900px){.dash>.card{grid-column:span 12}}
.card h3{margin:0 0 10px;font-size:15px;display:flex;justify-content:space-between;align-items:center}.card h3 a{color:var(--mut);text-decoration:none;font-weight:400;font-size:13px}
.huge{font-size:56px;font-weight:800;color:var(--gold);line-height:1;text-shadow:0 0 24px #f2c14e44}.kpis{display:flex;gap:0;margin-top:14px;border-top:1px solid var(--line);padding-top:12px}
.kpis div{flex:1;padding-right:12px;border-right:1px solid var(--line);margin-right:12px}.kpis div:last-child{border:0}.kpis b{font-size:22px;display:block}
.act{border:1px solid #6b5a2a;background:#2a2410;border-radius:10px;padding:10px 12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:10px}
.act .t{color:#f2c14e}.act small{color:var(--mut)}.list{margin:0;padding:0;list-style:none}.list li{padding:7px 0;border-bottom:1px solid var(--line)}.list li:last-child{border:0}
.list .m{color:var(--mut);font-size:12px}.news li b{display:block;font-size:14px}.goal{margin-bottom:9px}.bar{height:7px;border-radius:4px;background:#1d3138;margin-top:4px}
.bar i{display:block;height:100%;border-radius:4px;background:var(--gold)}.bar i.ok{background:#9be37a}
.shirt{width:52px;height:52px;border-radius:12px;background:linear-gradient(135deg,#0b3d2e,#1a7f5a 55%,#f2c14e 56%,#d9a82e);display:inline-block;vertical-align:middle;margin-right:12px;box-shadow:0 2px 10px #0008}
.adv{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 18px}.cta{background:var(--gold)!important;color:#04202b!important;font-size:15px!important;font-weight:700;padding:10px 20px!important;border:0;border-radius:8px;cursor:pointer}
.hbar{display:flex;align-items:center;gap:16px;margin-left:24px;flex-wrap:wrap}.hdate{color:var(--gold);font-weight:700;font-size:15px;white-space:nowrap}
.hbar .adv{display:flex;gap:6px;margin:0;flex-wrap:wrap}.hbar .adv button{padding:5px 11px;font-size:13px}.hbar .adv .warn{font-size:13px}
.app{display:grid;grid-template-columns:190px 1fr;gap:26px;align-items:start}.mainc{min-width:0}
.side{position:sticky;top:76px;display:flex;flex-direction:column;gap:2px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px}
.side .today{color:var(--gold);font-weight:700;font-size:15px;padding:6px 10px 10px 10px;white-space:nowrap;border-bottom:1px solid var(--line);margin-bottom:6px}
.side a,.side .tog{color:var(--txt);text-decoration:none;padding:7px 10px;border-radius:8px;display:flex;gap:8px;align-items:center;white-space:nowrap}.side a:hover,.side .tog:hover{background:#1d3138;color:var(--gold)}
.side .ico{width:24px;flex:none;display:inline-flex;justify-content:center;align-items:center;font-size:16px;line-height:1;position:relative}.side .lbl{flex:1;line-height:1.2}
.side .cnt{margin-left:auto;min-width:22px;padding:1px 6px;border-radius:99px;background:var(--gold);color:#2a2410;font-size:11px;font-weight:700;text-align:center;line-height:16px}
.side .ico .cnt{display:none;position:absolute;top:-7px;right:-10px;min-width:0;padding:0 4px;font-size:10px;line-height:14px}.app.collapsed .side .ico .cnt{display:block}.app.collapsed .side a>.cnt{display:none}.side .tog{text-align:left;background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:8px 8px 0 0;margin-bottom:6px;padding-bottom:10px;font:inherit;font-weight:400;color:var(--mut);cursor:pointer}
.side .ver{font-size:12px;color:var(--mut)!important;border-top:1px solid var(--line);border-radius:0;margin-top:6px;padding-top:10px}.side .today .short{display:none}.app{transition:grid-template-columns .15s}
.app.collapsed{grid-template-columns:58px 1fr}.app.collapsed .lbl{display:none}.app.collapsed .side{padding:10px 6px}.app.collapsed .side a,.app.collapsed .side .tog{justify-content:center;padding:8px 0}
.app.collapsed .side .tog .ico{transform:scaleX(-1)}.app.collapsed .side .today{padding:4px 0 8px;text-align:center;font-size:11px}.app.collapsed .side .today .short{display:inline;width:auto}
@media(max-width:900px){.app{grid-template-columns:1fr}.side{position:static;flex-direction:row;flex-wrap:wrap}}
tr.unread a.msg{font-weight:700;color:var(--txt)}tr.readmsg a.msg{font-weight:400;color:var(--mut)}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--gold)}
.filterbar{display:flex;gap:14px;align-items:center;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:10px 0 6px}.filterbar a{color:var(--acc)}dialog{background:var(--card);color:var(--txt);border:1px solid #6b5a2a;border-radius:12px;padding:18px 20px;width:min(520px,92vw)}dialog::backdrop{background:#000a}
.filterbar label{display:flex;gap:6px;align-items:center;color:var(--mut)}
.pill{display:inline-block;padding:2px 9px;border-radius:99px;font-size:12px;font-weight:600;border:1px solid var(--line)}.pill.start{background:#9be37a;color:#0b2a12;border-color:#9be37a}
.pill.req{border-color:#f2c14e;color:#f2c14e}.pill.inv{background:#f2c14e;color:#2a2410;border-color:#f2c14e}.pill.done{color:#9be37a;border-color:#2f5a2a}.pill.no{color:var(--mut)}
tr.my-start td{background:#16301a}tr.my-start td:first-child{box-shadow:inset 4px 0 0 #9be37a}tr.my-aangemeld td:first-child{box-shadow:inset 4px 0 0 #f2c14e}tr.my-uitnodiging td{background:#2a2410}
.offer{border:1px solid var(--line);border-radius:14px;padding:18px;background:var(--card)}.offer h2{margin-top:0}.ok{color:#9be37a}.warn{color:#f2c14e}
td.chk{width:28px}tr.na td{opacity:.45}a.btn{color:#04202b!important;text-decoration:none}a.btn.alt{color:var(--acc)!important}.sub a{text-decoration:none}
</style>`;

const RATING_NL: [string, string][] = [['average', 'Gem'], ['flat', 'Vlak'], ['cobble', 'Kassei'], ['hill', 'Heuvel'], ['mountain', 'Berg'], ['sprint', 'Sprint'], ['leadout', 'Lead-out'], ['tt_long', 'Tijdrit'], ['tt_short', 'Korte TT'], ['prologue', 'Proloog'], ['gc', 'Klassement'], ['oneday', 'Eendags']];
const rng = (s: Season, id: number, key: string, v: number) => { const x = scoutView(s, id, key, v); return x.exact ? String(x.lo) : `${x.lo}–${x.hi}`; };
function ratingsTable(s: Season, id: number) {
  const row = s.db.prepare('SELECT * FROM riders WHERE id = ?').get(id) as any;
  const cols = RATING_NL.filter(([k]) => typeof row[k] === 'number');
  return `<table><tr>${cols.map(([, l]) => `<th class="num">${l}</th>`).join('')}<th class="num">Potentie</th></tr><tr>${cols.map(([k]) => `<td class="num">${rng(s, id, k, row[k])}</td>`).join('')}<td class="num">${rng(s, id, 'potential', row.potential)}</td></tr></table>`;
}

export function registerGame(app: Hono) {
  const rlink = (id: number, name: string, nation?: string | null) => `${flag(nation)} <a href="/spel/renner/${id}">${esc(name)}</a>`;
  const tlink = (id: string | null, name: string | null) => id ? `<a href="/spel/ploeg/${esc(id)}">${esc(name)}</a>` : '<span class="muted">vrij</span>';
  const unreadN = (s: Season) => (s.db.prepare('SELECT count(*) n FROM messages WHERE read = 0').get() as any).n as number;
  const unread = (s: Season) => { const n = unreadN(s); return n ? `<span class="cnt">${n > 99 ? '99+' : n}</span>` : ''; };
  const NAV: [string, string, string, boolean][] = [
    ['/spel', '🏠 Vandaag', 'Dashboard: acties, volgende koers, laatste uitslag', false], ['@ploeg', '🚴 Ploeg', 'Jouw renners: vorm, vermoeidheid, koersdagen, programma', false],
    ['/spel/kalender', '📅 Kalender', 'Alle koersen; aanmelden en zien waar je ploeg start', false], ['/spel/ranking', '🏆 Klassement', 'UCI-rankings van renners en ploegen', false],
    ['/spel/ploegen', '🏁 Ploegen', 'Alle ploegen van WorldTeam tot Continental', false], ['/spel/renners', '🔎 Renners', 'Alle renners zoeken en filteren', false],
    ['/spel/gazzetta', '📰 La Gazzetta', 'Nieuws uit het peloton', false], ['/spel/postvak', '✉️ Postvak', 'Berichten, uitnodigingen en aanbiedingen', false],
    ['/spel/bestuur', '🎯 Bestuur', 'Contract en doelen van het bestuur', true], ['/spel/financien', '💶 Financiën', 'Kas, inkomsten, uitgaven en grootboek', true],
    ['/spel/sponsors', '🤝 Sponsors', 'Huidige sponsors en nieuwe aanbiedingen', true], ['/spel/staf', '👥 Staf', 'Staf, stafmarkt, delegeren en trainingskampen', true],
    ['/spel/scouting', '🔭 Scouting', 'Scoutopdrachten, shortlist en vrije renners', true],
    ['/spel/rapport', '📊 Seizoen', 'Seizoensoverzicht van de hele wielerwereld', false], ['/spel/opslaan', '💾 Opslaan', 'Opslagmomenten maken en laden, nieuw spel', false],
  ];
  let upd = false;
  const checkUpd = () => latestVersion().then(v => { upd = v.newer; }).catch(() => {});
  checkUpd(); setInterval(checkUpd, 6 * 3600e3).unref();
  const gpage = (title: string, s: Season, body: string, flash = '') => page(title, `${CSS}<div class="app"><script>try{if(localStorage.getItem('cym-menu')==='1')document.currentScript.parentNode.classList.add('collapsed')}catch(e){}</script><aside class="side">
    <button type="button" class="tog" title="Menu in- of uitklappen" onclick="var a=this.closest('.app');a.classList.toggle('collapsed');try{localStorage.setItem('cym-menu',a.classList.contains('collapsed')?'1':'0')}catch(e){}"><span class="ico">⇤</span><span class="lbl">Inklappen</span></button>
    ${NAV.filter(n => !n[3] || s.manual).filter(n => n[0] !== '@ploeg' || s.focus).map(([href, label, tip]) => { const h = href === '@ploeg' ? `/spel/ploeg/${esc(s.focus!)}` : href;
      const [ico, ...txt] = label.split(' ');
      const badge = href === '/spel/postvak' ? unread(s) : '';
      return `<a href="${h}" title="${esc(txt.join(' '))}: ${esc(tip)}"><span class="ico">${ico}${badge}</span><span class="lbl">${txt.join(' ')}</span>${badge}</a>`; }).join('')}
    <a href="/spel/versie" class="ver" title="Versie en wat is nieuw${upd ? ': er is een nieuwere versie!' : ''}"><span class="ico">${upd ? '⬆️' : 'ℹ️'}</span><span class="lbl">v${VERSION}${upd ? ' · update' : ''}</span></a>
    </aside><section class="mainc">${flash ? `<div class="act"><span class="t">${esc(flash)}</span></div>` : ''}${body}</section></div>`, headerBar(s));
  const contract = (s: Season) => { const r = s.db.prepare("SELECT value FROM game WHERE key = 'contract'").get() as any; return r ? JSON.parse(r.value) : null; };
  const gameKey = (s: Season, k: string) => (s.db.prepare('SELECT value FROM game WHERE key = ?').get(k) as any)?.value;
  const headerBar = (s: Season) => `<div class="hbar"><span class="hdate" title="Huidige speldatum">📅 ${['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][new Date(s.date + 'T12:00:00Z').getUTCDay()]} ${nlDate(s.date)} ${s.date.slice(0, 4)}</span>${advButtons(s)}</div>`;
  const advButtons = (s: Season) => `<form method="post" action="/spel/door" class="adv">
      ${s.date > '2027-12-31' ? '<span class="warn">Seizoen 2027 is voorbij. Fase 6 brengt het volgende seizoen.</span>' : s.manual ? '<button class="cta" name="modus" value="beslissing" title="Speel door tot je iets moet beslissen of tot na de volgende koers van je ploeg">Verder ▶</button>' : ''}<button name="dagen" value="1" title="Eén dag verder (slaat beslissingen over)">1 dag</button><button name="dagen" value="7" title="Een week verder (slaat beslissingen over)">1 week</button><button name="dagen" value="30" title="Een maand verder (slaat beslissingen over)">1 maand</button>
      <button name="tot" value="2027-12-31" class="alt" style="background:transparent;border:1px solid var(--acc);color:var(--acc)" onclick="return confirm('Het hele seizoen in één keer uitspelen? Je slaat dan alle beslissingen over.')">⏭ einde seizoen</button></form>`;

  // ------------------------------------------------ nieuw spel / aanbiedingen / vandaag
  app.get('/spel', c => {
    const s = getSeason();
    if (!s) {
      return c.html(page('Nieuw spel', `${CSS}<h1>Cymanager – nieuw spel</h1><p class="muted">Seizoen 2027. Je begint als manager zonder ploeg; in je postvak liggen twee aanbiedingen van Italiaanse Continental-ploegen.</p>
      <form class="f" method="post" action="/spel/nieuw"><input name="manager" placeholder="Jouw naam" required><input name="seed" placeholder="seed (optioneel)" size="14"><button>Start</button></form>
      <details><summary class="muted">Of: een ploeg volgen zonder zelf te sturen</summary><form class="f" method="post" action="/spel/nieuw" style="margin-top:10px">${teamSelect()}<button>Volg ploeg</button></form></details>
      ${listMoments().length ? `<h2>Of laad een opslagmoment</h2><table><tr><th>Naam</th><th>Speldatum</th><th>Ploeg</th><th></th></tr>${listMoments().map(m => `<tr><td>${esc(m.name)}</td><td>${nlDate(m.game_date)} ${m.game_date.slice(0, 4)}</td><td>${esc(m.team ?? '')}</td>
        <td><form method="post" action="/spel/opslaan/${m.id}/laden"><input type="hidden" name="eerst" value="nee"><button>Laden</button></form></td></tr>`).join('')}</table>` : ''}`));
    }
    if (s.phase === 'aanbod') return c.html(offersPage(s));
    const flash = c.req.query('m') ?? '';
    return c.html(gpage('Vandaag', s, s.manual ? dashboard(s) : followDashboard(s), flash));
  });

  const teamSelect = () => {
    const db = new DatabaseSync(START_DB, { readOnly: true });
    const list = db.prepare("SELECT id, name, class FROM teams ORDER BY CASE WHEN class='CT' AND country='it' THEN 0 WHEN class='CT' THEN 1 ELSE 2 END, name").all() as any[];
    db.close();
    return `<select name="ploeg" required>${list.map(t => `<option value="${esc(t.id)}">${esc(t.name)} (${t.class})</option>`).join('')}</select>`;
  };

  function offersPage(s: Season) {
    const offers = s.db.prepare("SELECT o.*, t.name, t.country FROM offers o JOIN teams t ON t.id = o.team_id WHERE o.status = 'open'").all() as any[];
    const mgr = gameKey(s, 'manager') ?? 'manager';
    const cards = offers.map(o => {
      const og = JSON.parse(o.goals); const b = og.budget;
      const riders = s.db.prepare('SELECT id, full_name, nation, average, birthdate FROM riders WHERE team_id = ? ORDER BY average DESC').all(o.team_id) as any[];
      const avg = riders.reduce((a, r) => a + r.average, 0) / riders.length;
      return `<div class="offer c6"><h2>${flag(o.country)} ${esc(o.name)}</h2><div class="muted">UCI Continental · ${riders.length} renners · gem. rating ${avg.toFixed(1)}</div>
      <h3 style="margin-top:14px">Sterkste renners</h3><ul class="list">${riders.slice(0, 5).map(r => `<li>${flag(r.nation)} ${esc(r.full_name)} <span class="m">rating ${r.average}</span></li>`).join('')}</ul>
      <h3 style="margin-top:14px">Contract</h3><table><tr><td>Looptijd</td><td>seizoen 2027</td></tr><tr><td>Jouw salaris</td><td>${eur(o.salary)}</td></tr><tr><td>Ploegbudget</td><td><b>${eur(o.budget)}</b></td></tr></table>
      <details style="margin-top:8px"><summary class="muted">Begroting</summary><table>
        <tr><td>Renners (onkostenvergoedingen)</td><td class="num">${eur(b.riders)}</td></tr><tr><td>Staf</td><td class="num">${eur(b.staff)}</td></tr><tr><td>Reizen, hotels, inschrijvingen</td><td class="num">${eur(b.travel)}</td></tr>
        <tr><td>Materiaal (aanvullend)</td><td class="num">${eur(b.material)}</td></tr><tr><td>Voertuigen</td><td class="num">${eur(b.vehicles)}</td></tr><tr><td>Licentie</td><td class="num">${eur(b.licence)}</td></tr><tr><td>Verzekering</td><td class="num">${eur(b.insurance)}</td></tr></table></details>
      <h3 style="margin-top:14px">Doelen van het bestuur</h3><ul class="list">${og.goals.map((g: Goal) => `<li>🎯 ${esc(g.label)}</li>`).join('')}</ul>
      <form method="post" action="/spel/aanbod/${o.id}" style="margin-top:14px"><button class="cta">Teken bij ${esc(o.name)}</button></form></div>`;
    }).join('');
    return page('Aanbiedingen', `${CSS}<h1>Postvak van ${esc(mgr)}</h1><p class="muted">Twee Italiaanse Continental-ploegen zoeken een manager voor 2027. Kies er één; het andere aanbod vervalt.</p><div class="dash">${cards}</div>`);
  }

  function dashboard(s: Season) {
    const t = s.teams.get(s.focus!)!; const k = contract(s);
    const wins = (s.db.prepare(`SELECT count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE sl.team_id = ? AND x.rank = 1`).get(t.id) as any).n;
    const pts = (s.db.prepare('SELECT COALESCE(sum(points),0) p FROM uci_points WHERE team_id = ?').get(t.id) as any).p;
    const itaRows = s.db.prepare(`SELECT t.id, COALESCE((SELECT sum(points) FROM uci_points u WHERE u.team_id = t.id), 0) p FROM teams t WHERE t.class = 'CT' AND t.country = 'it' ORDER BY p DESC`).all() as any[];
    const itaPos = itaRows.findIndex(r => r.id === t.id) + 1;
    const decisions = pendingDecisions(s);
    const next = s.nextFocusRace();
    const nextPlan = next ? getPlan(s, next.id) : null;
    const last = s.db.prepare(`SELECT r.id, r.name, r.class, r.end_date FROM races r JOIN entries e ON e.race_id = r.id AND e.team_id = ? JOIN race_state st ON st.race_id = r.id
      WHERE st.status = 'verreden' ORDER BY r.end_date DESC LIMIT 1`).get(t.id) as any;
    let lastHtml = '<p class="muted">Nog geen koers gereden.</p>';
    if (last) {
      const gc = s.db.prepare(`SELECT c.rank, c.rider_id FROM classifications c JOIN startlist sl ON sl.race_id = c.race_id AND sl.rider_id = c.rider_id WHERE c.race_id = ? AND c.kind = 'gc' AND sl.team_id = ? ORDER BY c.rank LIMIT 1`).get(last.id, t.id) as any;
      const best = gc ?? s.db.prepare(`SELECT x.rank, x.rider_id FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE x.race_id = ? AND sl.team_id = ? AND x.rank > 0 ORDER BY x.stage_no DESC, x.rank LIMIT 1`).get(last.id, t.id) as any;
      const r = best ? s.riders.get(best.rider_id)! : null;
      lastHtml = `<div class="muted">${esc(last.name)} · ${nlDate(last.end_date)}</div>${r ? `<div style="display:flex;align-items:baseline;gap:14px;margin-top:8px"><span class="huge" style="font-size:44px">${best.rank}e</span><div>${rlink(r.id, r.name, r.nation)}<div class="muted">beste renner${gc ? ' (klassement)' : ''}</div></div></div>` : '<p>Geen renner aangekomen.</p>'}
        <p><a href="/spel/koers/${esc(last.id)}">Verslag en uitslag →</a></p>`;
    }
    const msgs = s.db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 5').all() as any[];
    const news = gazzetta(s, 5);
    const goals: Goal[] = k?.goals ?? [];
    return `<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap"><h1 style="margin-bottom:6px">Buongiorno, ${esc(gameKey(s, 'manager') ?? 'manager')}</h1></div>
    <div class="dash">
      <div class="card c7"><div style="display:flex;align-items:center"><span class="shirt"></span><div><div style="font-size:22px;font-weight:700">${esc(t.name)}</div><div class="muted">UCI Continental · ${t.riders.length} renners · budget ${eur(k?.budget ?? 0)}</div></div></div>
        <div style="display:flex;align-items:baseline;gap:12px;margin-top:16px"><span class="huge">${pts}</span><span class="muted">UCI-punten dit seizoen</span></div>
        <div class="kpis"><div><b>${itaPos}e</b><span class="muted">Italiaanse CT-ploegen</span></div><div><b>${wins}</b><span class="muted">overwinningen</span></div><div><b style="color:${balance(s.db) < 0 ? '#ff7a7a' : 'inherit'}"><a href="/spel/financien" style="color:inherit;text-decoration:none">${eur(balance(s.db))}</a></b><span class="muted">in kas</span></div><div><b>${(s.db.prepare("SELECT count(*) n FROM entries WHERE team_id = ?").get(t.id) as any).n}</b><span class="muted">koersen ingeschreven</span></div></div></div>
      <div class="card c5"><h3>Actie nodig</h3>${decisions.length ? decisions.slice(0, 4).map(d => `<div class="act"><div><div class="t">${esc(d.title)}</div><small>${d.kind === 'selectie' ? 'start' : 'reageren vóór'} ${nlDate(d.due)}</small></div>
        <a class="btn" href="${d.kind === 'uitnodiging' ? '/spel/postvak' : d.kind === 'sponsor' ? '/spel/sponsors' : '/spel/selectie/' + esc(d.raceId)}">${d.kind === 'selectie' ? 'Kies selectie' : 'Bekijk'}</a></div>`).join('') : '<p class="muted">Niets dringends. Meld je via de <a href="/spel/kalender">kalender</a> aan voor koersen.</p>'}</div>
      <div class="card c4"><h3>Volgende koers <a href="/spel/kalender">kalender →</a></h3>${next ? `<div style="font-size:18px;font-weight:700"><a href="/spel/koers/${esc(next.id)}" style="color:var(--txt)">${flag(next.country)} ${esc(next.name)}</a></div>
        <div class="muted">${esc(next.class)} · ${range(next.start_date, next.end_date)}</div><p>${nextPlan?.by === 'speler' ? `<span class="ok">✓ selectie gekozen</span> · ${esc(TACTICS[nextPlan.tactic as Tactic])}` : '<span class="warn">Nog geen selectie</span>'}</p>
        <a class="btn" href="/spel/selectie/${esc(next.id)}">Selectie en tactiek</a>` : '<p class="muted">Geen koersen ingepland.</p>'}</div>
      <div class="card c4"><h3>Laatste uitslag</h3>${lastHtml}</div>
      <div class="card c4"><h3>Doelen bestuur <a href="/spel/bestuur">details →</a></h3>${goals.map(g => { const p = goalProgress(s, g); const pct = g.type === 'ita_rank' ? (p.done ? 100 : 40) : Math.min(100, 100 * p.value / g.target);
        return `<div class="goal"><div style="font-size:13px">${esc(g.label)}</div><div class="muted" style="font-size:12px">${esc(p.text)}</div><div class="bar"><i class="${p.done ? 'ok' : ''}" style="width:${pct}%"></i></div></div>`; }).join('')}</div>
      <div class="card c6"><h3>Postvak <a href="/spel/postvak">alles →</a></h3><ul class="list">${msgs.map(m => `<li>${m.read ? '' : '<span class="tag d">nieuw</span> '}${m.ref && s.specById.has(m.ref) ? `<a href="/spel/koers/${esc(m.ref)}">${esc(m.title)}</a>` : esc(m.title)}<div class="m">${nlDate(m.date)}</div></li>`).join('') || '<li class="muted">Leeg</li>'}</ul></div>
      <div class="card c6 news"><h3>La Gazzetta <a href="/spel/gazzetta">meer →</a></h3><ul class="list">${news.map(n => `<li><b>${n.title}</b><span class="m">${nlDate(n.date)}</span></li>`).join('') || '<li class="muted">Het seizoen moet nog beginnen.</li>'}</ul></div>
    </div>`;
  }

  function followDashboard(s: Season) {
    const recent = s.db.prepare(`SELECT r.id, r.name, r.class, r.country, r.end_date, w.id wid, w.full_name winner, w.nation wnat FROM races r JOIN race_state st ON st.race_id = r.id
      LEFT JOIN riders w ON w.id = st.winner_id WHERE st.status = 'verreden' ORDER BY r.end_date DESC LIMIT 12`).all() as any[];
    return `<h1>Seizoen (volgmodus)</h1><table><tr><th>Datum</th><th>Koers</th><th>Winnaar</th></tr>${recent.map(r => `<tr><td>${nlDate(r.end_date)}</td><td>${flag(r.country)} <a href="/spel/koers/${esc(r.id)}">${esc(r.name)}</a></td><td>${r.wid ? rlink(r.wid, r.winner, r.wnat) : ''}</td></tr>`).join('')}</table>`;
  }

  /** Nieuws: winnaars van belangrijke koersen + alles van de eigen ploeg */
  function gazzetta(s: Season, limit = 30) {
    const rows = s.db.prepare(`SELECT r.id, r.name, r.class, r.country, r.end_date, st.winner_id, (SELECT finish FROM reports rp WHERE rp.race_id = r.id ORDER BY stage_no DESC LIMIT 1) finish
      FROM races r JOIN race_state st ON st.race_id = r.id WHERE st.status = 'verreden' ORDER BY r.end_date DESC LIMIT 400`).all() as any[];
    const out: { date: string; title: string }[] = [];
    for (const r of rows) {
      const w = s.riders.get(r.winner_id); if (!w) continue;
      const mine = s.focus && (s.db.prepare('SELECT 1 FROM startlist WHERE race_id = ? AND team_id = ?').get(r.id, s.focus));
      const imp = importance(r.class, r.id);
      if (!mine && imp < 5 && r.country !== 'it') continue;
      const link = `<a href="/spel/koers/${esc(r.id)}" style="color:var(--txt)">`;
      const verbs = r.class.startsWith('2.') ? ['pakt de eindzege in', 'wint', 'triomfeert in'] : r.finish === 'sprint' ? ['sprint naar winst in', 'is de snelste in'] : r.finish === 'break' ? ['wint vanuit de vlucht', 'verrast in'] : ['wint', 'zegeviert in', 'slaat toe in'];
      const v = verbs[(r.id.length + r.end_date.charCodeAt(9)) % verbs.length];
      let title = `${esc(w.name)} ${v} ${link}${esc(r.name)}</a>`;
      if (mine && w.teamId === s.focus) title = `🎉 Feest bij ${esc(w.teamName)}: ${title}!`;
      else if (mine) {
        const gc = s.db.prepare(`SELECT min(c.rank) rk FROM classifications c JOIN startlist sl ON sl.race_id = c.race_id AND sl.rider_id = c.rider_id WHERE c.race_id = ? AND c.kind = 'gc' AND sl.team_id = ?`).get(r.id, s.focus) as any;
        const best = gc?.rk ? gc : s.db.prepare(`SELECT min(x.rank) rk FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE x.race_id = ? AND sl.team_id = ? AND x.rank > 0`).get(r.id, s.focus) as any;
        if (best?.rk) title += ` <span class="muted">– jouw ploeg: ${gc?.rk ? `${best.rk}e in het klassement` : `beste ${best.rk}e`}</span>`;
      }
      out.push({ date: r.end_date, title });
      if (out.length >= limit) break;
    }
    return out;
  }

  app.post('/spel/nieuw', async c => {
    const f = await c.req.parseBody();
    season?.close(); season = null;
    newGame(SAVE, { focusTeam: String(f.ploeg || '') || undefined, manager: String(f.manager || '') || undefined, seed: f.seed ? +f.seed : undefined });
    return c.redirect('/spel');
  });
  app.post('/spel/aanbod/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    acceptOffer(s.db, +c.req.param('id'));
    reload();
    return c.redirect('/spel');
  });

  app.post('/spel/door', async c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    let msg = '';
    if (f.modus === 'beslissing') {
      const r = s.advance('2027-12-31', true);
      msg = r.reason?.startsWith('selectie:') ? `Gestopt: kies je selectie voor ${s.specById.get(r.reason.slice(9))!.race.name}.`
        : r.reason?.startsWith('uitnodiging:') ? `Gestopt: laatste dag om te reageren op de uitnodiging voor ${s.specById.get(r.reason.slice(12))!.race.name}.`
        : r.reason === 'uitslag' ? 'Je ploeg heeft gekoerst – bekijk de uitslag.' : '';
    } else {
      let until = f.tot ? String(f.tot) : addDays(s.date, +(f.dagen ?? 1) - 1);
      if (until > '2027-12-31') until = '2027-12-31';
      if (until >= s.date) s.advance(until, false);
    }
    return c.redirect('/spel' + (msg ? `?m=${encodeURIComponent(msg)}` : ''));
  });

  // ------------------------------------------------ postvak
  app.get('/spel/postvak', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const invites = s.db.prepare("SELECT * FROM player_requests WHERE status = 'uitgenodigd' ORDER BY deadline").all() as any[];
    const msgs = s.db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 300').all() as any[];
    return c.html(gpage('Postvak', s, `<h1>Postvak</h1>
    ${invites.length ? `<h2>Uitnodigingen</h2>${invites.map(r => { const sp = s.specById.get(r.race_id)!; return `<div class="act"><div><div class="t">${flag(sp.race.country)} ${esc(sp.race.name)} (${esc(sp.race.class)})</div>
      <small>${range(sp.race.start_date, sp.race.end_date)} · ${sp.stages.length} ${sp.stages.length > 1 ? 'ritten' : 'koersdag'} · reageren vóór ${nlDate(r.deadline)}</small></div>
      <form method="post" action="/spel/uitnodiging/${esc(r.race_id)}" style="display:flex;gap:6px"><button name="ja" value="1">Accepteren</button><button name="ja" value="0" style="background:transparent;border:1px solid var(--line);color:var(--mut)">Weigeren</button></form></div>`; }).join('')}` : ''}
    <h2>Berichten <span style="font-size:13px;font-weight:400">${unreadN(s)} ongelezen ${unreadN(s) ? `<form method="post" action="/spel/postvak/gelezen" style="display:inline"><button style="padding:2px 10px;margin-left:8px">Alles gelezen</button></form>` : ''}</span></h2>
    <table><tr><th></th><th>Datum</th><th>Soort</th><th>Bericht</th></tr>${msgs.map(m => `<tr class="${m.read ? 'readmsg' : 'unread'}"><td title="${m.read ? 'Gelezen' : 'Ongelezen: klik op het bericht'}">${m.read ? '' : '<span class="dot"></span>'}</td><td>${nlDate(m.date)}</td><td>${esc(m.kind)}</td>
      <td style="white-space:normal"><a class="msg" href="/spel/bericht/${m.id}">${esc(m.title)}</a><div class="muted">${esc(m.body)}</div></td></tr>`).join('')}</table>`, c.req.query('m') ?? ''));
  });
  app.get('/spel/bericht/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const m = s.db.prepare('SELECT * FROM messages WHERE id = ?').get(+c.req.param('id')) as any;
    if (!m) return c.redirect('/spel/postvak');
    s.db.prepare('UPDATE messages SET read = 1 WHERE id = ?').run(m.id);
    const ref = String(m.ref ?? '');
    if (ref.startsWith('renner:')) return c.redirect('/spel/renner/' + ref.slice(7));
    if (ref.startsWith('scout:')) return c.redirect('/spel/scouting#t' + ref.slice(6));
    if (m.kind === 'sponsor') return c.redirect('/spel/sponsors');
    if (ref && s.specById.has(ref)) return c.redirect('/spel/koers/' + encodeURIComponent(ref));
    return c.redirect('/spel/postvak');
  });
  app.post('/spel/postvak/gelezen', c => { const s = getSeason(); s?.db.prepare('UPDATE messages SET read = 1 WHERE read = 0').run(); return c.redirect('/spel/postvak'); });
  app.post('/spel/uitnodiging/:id', async c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    const ok = respondInvitation(s, c.req.param('id'), f.ja === '1');
    return c.redirect('/spel/postvak' + (!ok && f.ja === '1' ? '?m=' + encodeURIComponent('Kan niet: je ploeg rijdt dan al een andere koers.') : ''));
  });

  // ------------------------------------------------ kalender
  app.get('/spel/kalender', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const q = c.req.query();
    const toon = s.manual ? (q.toon ?? (q.mijn === '1' ? 'mijn' : q.alle === '1' ? 'alle' : 'start')) : 'alle';
    const onlyMine = toon === 'start';
    const myRaces = toon === 'mijn';
    const maand = q.maand ? +q.maand : 0;
    const reqs = new Map((s.db.prepare('SELECT * FROM player_requests').all() as any[]).map(r => [r.race_id, r]));
    const rows = s.db.prepare(`SELECT r.*, st.status, w.id wid, w.full_name winner, w.nation wnat FROM races r JOIN race_state st ON st.race_id = r.id LEFT JOIN riders w ON w.id = st.winner_id
      ${q.land ? 'WHERE r.country = ?' : ''} ORDER BY r.start_date, r.class`).all(...(q.land ? [q.land] : [])) as any[];
    let out = '', cur = '';
    const deadline = addDays(s.date, DEADLINE_LEAD);
    for (const r of rows) {
      const spec = s.specById.get(r.id)!;
      const elig = s.manual ? eligibleFor(s, spec) : true;
      const entered = s.focus && s.entries.get(r.id)?.has(s.focus);
      const req = reqs.get(r.id);
      if (onlyMine && !elig && !entered) continue;
      const myStatus = entered ? 'start' : req && ['aangemeld', 'geaccepteerd', 'ingeschreven'].includes(req.status) ? 'aangemeld' : req?.status === 'uitgenodigd' ? 'uitnodiging' : '';
      if (myRaces && !myStatus) continue;
      if (maand && +r.start_date.slice(5, 7) !== maand) continue;
      const m = MONTHS[+r.start_date.slice(5, 7) - 1];
      if (m !== cur) { if (cur) out += '</table>'; cur = m; out += `<h2>${m}</h2><table><tr><th>Datum</th><th>Koers</th><th>Klasse</th><th>Status</th><th>${s.manual ? 'Jouw ploeg' : 'Winnaar'}</th></tr>`; }
      let action = '';
      if (s.manual) {
        if (entered) action = r.status === 'verreden' ? '<span class="pill done" title="Je ploeg heeft deze koers gereden">✓ gereden</span>' : `<span class="pill start" title="Je ploeg staat aan de start">✓ AAN DE START</span> <a href="/spel/selectie/${esc(r.id)}" title="Kies renners en tactiek">selectie</a>`;
        else if (req) action = `<span class="pill ${myStatus === 'aangemeld' ? 'req' : myStatus === 'uitnodiging' ? 'inv' : 'no'}" title="${myStatus === 'aangemeld' ? 'Aangemeld: de organisatie beslist 21 dagen voor de start' : myStatus === 'uitnodiging' ? 'Uitnodiging: beantwoord in je postvak' : ''}">${REQ[req.status] ?? req.status}</span>${req.status === 'aangemeld' ? ` <form method="post" action="/spel/afmelden/${esc(r.id)}" style="display:inline"><button style="padding:2px 8px;background:transparent;color:var(--mut);border:1px solid var(--line)">×</button></form>` : ''}`;
        else if (elig && r.start_date > deadline && r.status === 'gepland') action = `<form method="post" action="/spel/aanmelden/${esc(r.id)}" style="display:inline"><button style="padding:3px 10px">${needsInvite(spec) ? 'Wildcard aanvragen' : 'Aanmelden'}</button></form>`;
        if (r.wid) action += ` <span class="muted">· ${esc(r.winner)}</span>`;
      } else action = r.wid ? rlink(r.wid, r.winner, r.wnat) : '';
      out += `<tr class="${myStatus ? 'my-' + myStatus : ''}"><td>${range(r.start_date, r.end_date)}</td><td>${flag(r.country)} <a href="/spel/koers/${esc(r.id)}">${esc(r.name)}</a></td><td>${esc(r.class)}</td><td>${STATUS[r.status]}</td><td>${action}</td></tr>`;
    }
    return c.html(gpage('Kalender', s, `<h1>Kalender 2027</h1>
    ${s.manual ? `<p class="muted">Meld je aan voor .1- en .2-koersen tot ${DEADLINE_LEAD} dagen voor de start. Voor .Pro-koersen heb je een uitnodiging (wildcard) nodig; je kunt er een aanvragen, maar de kans is klein. Continental-ploegen rijden één koers tegelijk.</p>
    <p class="muted" style="font-size:12px"><span class="pill start">✓ AAN DE START</span> ingeschreven · <span class="pill req">⏳ aangemeld</span> wacht op de organisatie · <span class="pill inv">✉️ uitnodiging</span> beantwoorden in je postvak · <a href="/spel/programma">voorgesteld programma →</a></p>` : ''}
    <form class="f filterbar">${s.manual ? `<label>Toon <select name="toon" onchange="this.form.submit()">${[['mijn', 'Mijn koersen'], ['start', 'Waar ik mag starten'], ['alle', 'Alle koersen']].map(([k, l]) => `<option value="${k}"${toon === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
      <label>Maand <select name="maand" onchange="this.form.submit()"><option value="">alle</option>${MONTHS.map((m, i) => `<option value="${i + 1}"${maand === i + 1 ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>Land <input name="land" placeholder="bv. it" size="6" value="${esc(q.land)}"></label><button>Filter</button>${q.toon || q.maand || q.land ? ' <a href="/spel/kalender">wissen</a>' : ''}</form>
    ${out ? out + '</table>' : '<p class="muted">Geen koersen met dit filter.</p>'}`, q.m ?? ''));
  });
  app.post('/spel/aanmelden/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const err = apply(s, c.req.param('id'));
    return c.redirect('/spel/kalender?m=' + encodeURIComponent(err ? `Aanmelden mislukt: ${err}` : `Aangemeld voor ${s.specById.get(c.req.param('id'))!.race.name}. De organisatie beslist ${DEADLINE_LEAD - 1} dagen voor de start.`));
  });
  app.post('/spel/afmelden/:id', c => { const s = getSeason(); if (s) withdraw(s, c.req.param('id')); return c.redirect('/spel/kalender'); });

  app.get('/spel/programma', c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const sug = suggestProgram(s);
    const days = sug.reduce((a, sp) => a + sp.stages.length, 0);
    return c.html(gpage('Voorgesteld programma', s, `<h1>Voorgesteld programma</h1><p class="muted">Je ploegleider stelt deze .1- en .2-koersen voor: vooral in Italië, zonder overlap, samen ±${days} koersdagen. Bij aanmelden beslist de organisatie (bij .2-koersen meestal ja).</p>
    <form method="post" action="/spel/programma"><table><tr><th class="chk"></th><th>Datum</th><th>Koers</th><th>Klasse</th><th class="num">Dagen</th></tr>
    ${sug.map(sp => `<tr><td class="chk"><input type="checkbox" name="race" value="${esc(sp.race.id)}" checked></td><td>${range(sp.race.start_date, sp.race.end_date)}</td><td>${flag(sp.race.country)} ${esc(sp.race.name)}</td><td>${esc(sp.race.class)}</td><td class="num">${sp.stages.length}</td></tr>`).join('')}</table>
    <p><button class="cta">Aanmelden voor de aangevinkte koersen</button></p></form>`));
  });
  app.post('/spel/programma', async c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as string[]).concat((f.race as any) ?? []);
    let ok = 0; for (const id of ids) if (!apply(s, id)) ok++;
    return c.redirect('/spel/kalender?m=' + encodeURIComponent(`Aangemeld voor ${ok} koersen.`));
  });

  // ------------------------------------------------ selectie en tactiek
  app.get('/spel/selectie/:id', c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const spec = s.specById.get(c.req.param('id')); if (!spec) return c.notFound();
    const race = spec.race;
    const n = fieldSize(race.class, race.id, !!race.is_stage_race).perTeam;
    const plan = getPlan(s, race.id);
    const t = s.teams.get(s.focus!)!;
    const entered = s.entries.get(race.id)?.has(s.focus!) || !!s.db.prepare("SELECT 1 FROM player_requests WHERE race_id = ? AND status IN ('geaccepteerd','ingeschreven')").get(race.id);
    const done = s.status.get(race.id) === 'verreden';
    const rows = t.riders.map(id => {
      const r = s.riders.get(id)!; const st = s.state.get(id)!;
      return { r, st, fit: s.fit(id, spec), avail: s.available(id, race.start_date), form: s.form(id, race.start_date) };
    }).sort((a, b) => b.fit - a.fit);
    const advice = new Set<number>(s.selectRiders(spec, s.focus!, n, rngOf(hashSeed(`${s.seed}-advies-${race.id}-${s.date}`))));   // voorstel ploegleider: geschiktheid, vorm, vermoeidheid, koersdagen, doelen
    const chosen = new Set<number>(plan?.by === 'speler' ? plan.riders : [...advice]);
    const stages = spec.stages.map(st => st.kind === 'road' ? `p${st.profile}` : st.kind).join(' ');
    return c.html(gpage('Selectie', s, `<h1>${flag(race.country)} ${esc(race.name)} – selectie en tactiek</h1>
    <div class="sub">${esc(race.class)} · ${range(race.start_date, race.end_date)} · ${spec.stages.length} ${spec.stages.length > 1 ? 'ritten' : 'koersdag'} (${esc(stages)}) · <a href="/spel/koers/${esc(race.id)}#parcours">parcours</a> · ${n} renners</div>
    ${!entered ? '<p class="warn">Je ploeg staat (nog) niet aan de start van deze koers. Je kunt alvast een selectie voorbereiden.</p>' : ''}
    ${done ? '<p class="warn">Deze koers is al verreden.</p>' : ''}
    <form method="post" action="/spel/selectie/${esc(race.id)}">
    <table><tr><th class="chk">Mee</th><th>Renner</th><th title="Voorstel van je ploegleider (houdt rekening met geschiktheid, vorm, vermoeidheid, koersdagen en doelkoersen)">Advies</th><th class="num">Geschikt</th><th class="num">Gem</th><th class="num">Vorm</th><th class="num">Verm.</th><th class="num">Dagen</th><th>Kopman</th><th>Sprinter</th><th>Status</th></tr>
    ${rows.map(({ r, st, fit, avail, form }) => `<tr class="${avail ? '' : 'na'}"><td class="chk"><input type="checkbox" name="r" value="${r.id}" ${chosen.has(r.id) ? 'checked' : ''} ${avail ? '' : 'disabled'}></td>
      <td>${rlink(r.id, r.name, r.nation)} <span class="muted">${r.age}</span></td><td title="${advice.has(r.id) ? 'De ploegleider zou deze renner meenemen' : ''}">${advice.has(r.id) ? '<span class="ok">✓</span>' : ''}${st.peaks.some(p => p.race === race.id) ? ' 🎯' : ''}</td><td class="num"><b>${fit.toFixed(0)}</b></td><td class="num">${r.avg}</td><td class="num">${Math.round(form * 100)}</td>
      <td class="num">${Math.round(st.fatigue * 100)}%</td><td class="num">${st.race_days}/${st.target_days}</td>
      <td><input type="radio" name="kopman" value="${r.id}" ${plan?.kopman_id === r.id ? 'checked' : ''} ${avail ? '' : 'disabled'}></td><td><input type="radio" name="sprinter" value="${r.id}" ${plan?.sprinter_id === r.id ? 'checked' : ''} ${avail ? '' : 'disabled'}></td>
      <td class="muted">${st.injury_until && st.injury_until > race.start_date ? '🚑 ' + esc(st.injury) : !avail ? (st.fatigue >= 0.85 ? 'uitgeput' : 'in koers / rust') : ''}</td></tr>`).join('')}</table>
    <div id="warn" class="card" style="margin-top:12px;display:none"></div>
    <script>(()=>{const D=${JSON.stringify(Object.fromEntries(rows.map(x => [x.r.id, { n: x.r.name, sp: Math.round(x.r.r.sprint), lo: Math.round(x.r.r.leadout), mo: Math.round(Math.max(x.r.r.mountain, x.r.r.hill)), fl: Math.round(x.r.r.flat) }])))};
      const flat=${spec.flatStages >= Math.max(1, spec.stages.length * 0.3)}, climb=${spec.stages.some(st => st.kind === 'road' && st.profile >= 4)}, need=${n};
      const f=document.currentScript.closest('form');function upd(){const ids=[...f.querySelectorAll('input[name=r]:checked')].map(i=>+i.value);const km=f.querySelector('input[name=kopman]:checked'),sp=f.querySelector('input[name=sprinter]:checked');
        const w=[];const sprinter=sp?+sp.value:ids.filter(i=>D[i].sp>=70).sort((a,b)=>D[b].sp-D[a].sp)[0];
        if(ids.length<need)w.push('Je neemt '+ids.length+' van de '+need+' renners mee: minder steun voor je kopman en minder kracht om een vlucht terug te halen.');
        if(flat&&sprinter&&ids.includes(sprinter)&&!ids.some(i=>i!==sprinter&&D[i].lo>=62))w.push(D[sprinter].n+' heeft geen lead-out mee (niemand met lead-out 62+): in de sprint zit hij vaak slecht.');
        if(climb&&km&&ids.includes(+km.value)&&ids.filter(i=>i!==+km.value&&D[i].mo>=55).length<2)w.push('Kopman '+D[+km.value].n+' heeft weinig klimmers mee (minder dan 2 met berg/heuvel 55+).');
        if(flat&&ids.filter(i=>D[i].fl>=55).length<2)w.push('Weinig rouleurs (vlak 55+) om het tempo te maken of de vlucht te controleren.');
        const el=document.getElementById('warn');el.style.display=w.length?'block':'none';el.innerHTML='<h3>Let op</h3><ul class="list">'+w.map(x=>'<li>⚠️ '+x+'</li>').join('')+'</ul>';}
      f.addEventListener('change',upd);upd();})();</script>
    <h2>Tactiek</h2><select name="tactiek">${Object.entries(TACTICS).map(([k, v]) => `<option value="${k}" ${plan?.tactic === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
    <p class="muted">Vooraf aangevinkt is het voorstel van je ploegleider (✓): geschiktheid, maar ook vorm, vermoeidheid, het aantal koersdagen en doelkoersen (🎯). Renners boven 85% vermoeidheid kunnen niet starten. Geschikt: hoe goed de renner bij dit parcours past (0–99). Vorm 100 = normaal. Een kopman krijgt hulp van de ploeg: hoe meer knechten mee (en hoe langer ze bij hem blijven), hoe meer dat oplevert. Een sprinter heeft een lead-out nodig; alleen zit hij vaak slecht. "Mee in de vlucht" levert exposure voor sponsors op.</p>
    <p><button class="cta" ${done ? 'disabled' : ''}>Opslaan</button> <a class="btn alt" href="/spel">Terug</a></p></form>`, c.req.query('m') ?? ''));
  });
  app.post('/spel/selectie/:id', async c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as any[]).concat(f.r ?? []).map(Number);
    const err = savePlan(s, c.req.param('id'), ids, (String(f.tactiek || 'auto')) as Tactic, f.kopman ? +f.kopman : null, f.sprinter ? +f.sprinter : null);
    if (err) return c.redirect(`/spel/selectie/${c.req.param('id')}?m=${encodeURIComponent(err)}`);
    return c.redirect('/spel?m=' + encodeURIComponent(`Selectie voor ${s.specById.get(c.req.param('id'))!.race.name} opgeslagen.`));
  });

  // ------------------------------------------------ bestuur
  app.get('/spel/bestuur', c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const k = contract(s); const b = k.breakdown;
    const t = s.teams.get(s.focus!)!;
    return c.html(gpage('Bestuur', s, `<h1>Bestuur – ${esc(t.name)}</h1><div class="sub">Contract van ${esc(gameKey(s, 'manager') ?? '')} t/m ${k.until} · salaris ${eur(k.salary)}</div>
    <div class="dash"><div class="card c7"><h3>Doelen voor 2027</h3>${k.goals.map((g: Goal) => { const p = goalProgress(s, g); return `<div class="goal"><b>${p.done ? '✅' : '🎯'} ${esc(g.label)}</b><div class="muted">${esc(p.text)}</div></div>`; }).join('')}
      <p class="muted">Aan het eind van het seizoen beoordeelt het bestuur je op deze doelen (fase 6).</p></div>
    <div class="card c5"><h3>Begroting ${eur(k.budget)}</h3>${b ? `<table><tr><td>Renners</td><td class="num">${eur(b.riders)}</td></tr><tr><td>Staf</td><td class="num">${eur(b.staff)}</td></tr><tr><td>Reizen, hotels, inschrijvingen</td><td class="num">${eur(b.travel)}</td></tr>
      <tr><td>Materiaal</td><td class="num">${eur(b.material)}</td></tr><tr><td>Voertuigen</td><td class="num">${eur(b.vehicles)}</td></tr><tr><td>Licentie</td><td class="num">${eur(b.licence)}</td></tr><tr><td>Verzekering</td><td class="num">${eur(b.insurance)}</td></tr></table>` : ''}
      <p class="muted">Inkomsten en uitgaven per koers volgen in fase 5.</p></div></div>`));
  });

  // ------------------------------------------------ La Gazzetta
  app.get('/spel/gazzetta', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const news = gazzetta(s, 60);
    return c.html(gpage('La Gazzetta', s, `<h1 style="font-family:Georgia,serif;letter-spacing:.5px">La Gazzetta del Ciclismo</h1><div class="card news"><ul class="list">${news.map(n => `<li><b>${n.title}</b><span class="m">${nlDate(n.date)}</span></li>`).join('') || '<li class="muted">Nog geen nieuws.</li>'}</ul></div>`));
  });

  // ------------------------------------------------ koers
  app.get('/spel/koers/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const spec = s.specById.get(c.req.param('id')); if (!spec) return c.notFound();
    const race = spec.race; const st = s.status.get(race.id) ?? 'gepland';
    const mineEntered = s.focus && s.entries.get(race.id)?.has(s.focus);
    const mijn = !!s.focus && c.req.query('mijn') === '1';
    let body = `<h1>${flag(race.country)} ${esc(race.name)}</h1><div class="sub">${esc(race.class)} · ${range(race.start_date, race.end_date)} · ${spec.stages.length} ${spec.stages.length === 1 ? 'koersdag' : 'ritten'} · ${STATUS[st]}
      · <a href="#parcours">parcours</a>${s.manual && mineEntered && st !== 'verreden' ? ` · <a href="/spel/selectie/${esc(race.id)}">selectie en tactiek</a>` : ''}</div>`;
    const ent = s.db.prepare(`SELECT e.team_id, e.how, t.name, t.class, t.country FROM entries e JOIN teams t ON t.id = e.team_id WHERE e.race_id = ? ORDER BY CASE t.class WHEN 'WT' THEN 0 WHEN 'PRT' THEN 1 ELSE 2 END, t.name`).all(race.id) as any[];
    if (st === 'verreden') {
      const plan = s.manual ? getPlan(s, race.id) : null;
      if (plan && mineEntered) body += `<p class="muted">Jouw tactiek: ${esc(TACTICS[plan.tactic as Tactic])}${plan.kopman_id ? ` · kopman ${esc(s.riders.get(plan.kopman_id)?.name ?? '')}` : ''}${plan.by === 'ploegleider' ? ' (gekozen door de ploegleider)' : ''}</p>`;
      const reports = s.db.prepare('SELECT * FROM reports WHERE race_id = ? ORDER BY stage_no').all(race.id) as any[];
      if (mineEntered) body += `<p><a class="btn${mijn ? '' : ' alt'}" href="/spel/koers/${esc(race.id)}?mijn=${mijn ? 0 : 1}">${mijn ? '✓ Alleen mijn renners' : 'Alleen mijn renners'}</a></p>`;
      const res = s.db.prepare(`SELECT x.*, r.full_name, r.nation, r.team_id, t.name team FROM results x JOIN riders r ON r.id = x.rider_id LEFT JOIN teams t ON t.id = r.team_id WHERE x.race_id = ? ORDER BY x.stage_no, CASE WHEN x.rank = 0 THEN 9999 ELSE x.rank END`).all(race.id) as any[];
      const byStage = new Map<number, any[]>(); for (const r of res) (byStage.get(r.stage_no) ?? byStage.set(r.stage_no, []).get(r.stage_no)!).push(r);
      for (const rep of reports) {
        const rows = byStage.get(rep.stage_no) ?? [];
        const ok = rows.filter(r => r.rank > 0);
        const mineAll = s.focus ? rows.filter(r => r.team_id === s.focus) : [];
        const mine = mineAll.filter(r => r.rank > 15 || r.rank === 0);
        body += `<h2>${esc(rep.label)}${rep.date ? ' · ' + nlDate(rep.date) : ''}</h2><div class="cols"><div class="report">${JSON.parse(rep.text).map((p: string) => `<p>${esc(p)}</p>`).join('')}</div>
        <div><table><tr><th>#</th><th>Renner</th><th class="num">Tijd</th></tr>${(mijn ? mineAll : [...ok.slice(0, 15), ...mine]).map(r => `<tr${s.focus && r.team_id === s.focus ? ' class="mine"' : ''}><td>${r.rank || '–'}</td><td>${rlink(r.rider_id, r.full_name, r.nation)}<div class="muted" style="font-size:11px">${esc(r.team)}${r.in_break ? ' · vlucht' : ''}</div></td><td class="num">${r.rank === 0 ? esc(r.status) : r.rank === 1 ? fmtTime(r.time) : fmtGap(r.gap)}</td></tr>`).join('')}</table></div></div>`;
      }
      if (spec.stages.length > 1 || race.class.startsWith('2.')) {
        const cls = s.db.prepare(`SELECT c.*, r.full_name, r.nation, r.team_id FROM classifications c JOIN riders r ON r.id = c.rider_id WHERE c.race_id = ? AND (c.rank <= 10 OR r.team_id = ?) ORDER BY c.kind, c.rank`).all(race.id, s.focus ?? '') as any[];
        const tbl = (kind: string, title: string, fmt: (r: any, first: any) => string) => { const all = cls.filter(r => r.kind === kind); const lead = all.find(r => r.rank === 1); const rs = mijn ? all.filter(r => r.team_id === s.focus) : all; if (lead && rs[0] !== lead) rs.unshift(lead); return `<div><h2>${title}</h2><table>${rs.map(r => `<tr${s.focus && r.team_id === s.focus ? ' class="mine"' : ''}><td>${r.rank}</td><td>${rlink(r.rider_id, r.full_name, r.nation)}</td><td class="num">${fmt(r, lead ?? rs[0])}</td></tr>`).join('')}</table></div>`; };
        body += `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${tbl('gc', 'Algemeen klassement', (r, f) => r.rank === 1 ? '' : fmtGap(r.value - f.value))}${tbl('points', 'Punten', r => r.value)}${tbl('kom', 'Berg', r => r.value)}${tbl('youth', 'Jongeren', (r, f) => r.rank === 1 ? '' : fmtGap(r.value - f.value))}</div>`;
      }
    }
    if (ent.length) body += `<h2>Deelnemende ploegen (${ent.length})</h2><table><tr><th>Ploeg</th><th>Niveau</th><th>Land</th><th>Hoe</th></tr>${ent.map(e => `<tr${s.focus === e.team_id ? ' class="mine"' : ''}><td>${tlink(e.team_id, e.name)}</td><td>${CLASS[e.class]}</td><td>${flag(e.country)}</td><td>${HOW[e.how] ?? e.how}</td></tr>`).join('')}</table>`;
    else if (st === 'gepland') body += `<p class="muted">De deelnemers worden 21 dagen voor de start bekend (${nlDate(addDays(race.start_date, -21))}).</p>`;
    const stRows = s.db.prepare('SELECT * FROM stages WHERE race_id = ? ORDER BY stage_no, id').all(race.id) as any[];
    body += `<h2 id="parcours">Parcours</h2><table><tr><th>Rit</th><th>Datum</th><th>Type</th><th>Profiel</th><th class="num">Afstand</th><th class="num">Hoogtemeters</th><th class="num" title="Stijging op de slotkilometer">% slot</th><th class="num">Kasseien</th><th class="num">Grind</th><th>Start – finish</th></tr>
      ${stRows.map(x => `<tr><td>${esc(x.label)}</td><td data-v="${x.date}">${nlDate(x.date)}</td><td>${KIND[x.kind] ?? x.kind}</td><td data-v="${x.profile ?? 0}">${x.profile ? `${'▲'.repeat(x.profile)} <span class="muted">${PROFILE[x.profile]}</span>` : '–'}</td>
        <td class="num">${x.distance_km ? Math.round(x.distance_km) + ' km' : '–'}</td><td class="num">${x.vertical_m ?? '–'}</td><td class="num">${x.final_gradient ?? '–'}</td><td class="num">${x.cobbles_km ? x.cobbles_km + ' km' : '–'}</td><td class="num">${x.gravel_km ? x.gravel_km + ' km' : '–'}</td>
        <td>${esc([x.departure, x.arrival].filter(Boolean).join(' – '))}</td></tr>`).join('')}</table>
      <p class="muted" style="font-size:12px">Parcours ${race.profile_source === 'generated' ? 'geschat (geen gegevens van de vorige editie)' : 'gebaseerd op de editie van 2026'}.</p>`;
    return c.html(gpage(race.name, s, body));
  });


  // ------------------------------------------------ mouse-over kaartjes
  app.get('/spel/api/hover', c => {
    const s = getSeason(); if (!s) return c.text('');
    const u = c.req.query('u') ?? '';
    let m = u.match(/^\/spel\/renner\/(\d+)$/);
    if (m) {
      const id = +m[1]; const r = s.riders.get(id); const st = s.state.get(id); if (!r || !st) return c.text('');
      const row = s.db.prepare('SELECT * FROM riders WHERE id = ?').get(id) as any;
      const pts = (s.db.prepare('SELECT COALESCE(sum(points),0) p FROM uci_points WHERE rider_id = ?').get(id) as any).p;
      const top = RATING_NL.slice(1).map(([k, l]) => ({ l, k, v: row[k] as number })).sort((a, b) => b.v - a.v).slice(0, 3);
      const inj = st.injury_until && st.injury_until > s.date;
      return c.html(`<b>${flag(r.nation)} ${esc(r.name)}</b><div class="m">${esc(r.teamName)} · ${r.age} jaar</div>
        <table><tr><td>Gemiddeld</td><td>${rng(s, id, 'average', row.average)}</td></tr><tr><td>Sterk in</td><td>${top.map(t => `${t.l} ${rng(s, id, t.k, t.v)}`).join(', ')}</td></tr>
        <tr><td>Vorm / verm.</td><td>${Math.round(s.form(id, s.date) * 100)} / ${Math.round(st.fatigue * 100)}%</td></tr><tr><td>Koersdagen</td><td>${st.race_days}</td></tr><tr><td>UCI-punten</td><td>${pts}</td></tr>
        ${inj ? `<tr><td>Status</td><td>🚑 ${esc(st.injury)} t/m ${nlDate(st.injury_until!)}</td></tr>` : ''}</table>`);
    }
    m = u.match(/^\/spel\/koers\/(.+)$/);
    if (m) {
      const spec = s.specById.get(decodeURIComponent(m[1])); if (!spec) return c.text('');
      const r = spec.race; const st = s.status.get(r.id) ?? 'gepland';
      const prof = spec.stages.map(x => x.kind === 'road' ? ['', 'vlak', 'heuvel', 'heuvel↑', 'berg', 'berg↑'][x.profile] : x.kind === 'ttt' ? 'ploegtijdrit' : 'tijdrit');
      const counts = Object.entries(prof.reduce((a: any, p) => (a[p] = (a[p] ?? 0) + 1, a), {})).map(([k, v]) => `${v}× ${k}`).join(', ');
      const w = (s.db.prepare('SELECT winner_id FROM race_state WHERE race_id = ?').get(r.id) as any)?.winner_id;
      const mine = s.focus && s.entries.get(r.id)?.has(s.focus);
      const n = s.entries.get(r.id)?.size ?? 0;
      return c.html(`<b>${flag(r.country)} ${esc(r.name)}</b><div class="m">${esc(r.class)} · ${range(r.start_date, r.end_date)} · ${STATUS[st]}</div>
        <table><tr><td>Parcours</td><td>${esc(counts)}</td></tr>${n ? `<tr><td>Ploegen</td><td>${n}</td></tr>` : ''}${w ? `<tr><td>Winnaar</td><td>${esc(s.riders.get(w)?.name ?? '')}</td></tr>` : ''}
        ${mine ? '<tr><td>Jouw ploeg</td><td>✓ aan de start</td></tr>' : ''}</table>`);
    }
    m = u.match(/^\/spel\/ploeg\/(.+)$/);
    if (m) {
      const t = s.teams.get(decodeURIComponent(m[1])); if (!t) return c.text('');
      const pts = (s.db.prepare('SELECT COALESCE(sum(points),0) p FROM uci_points WHERE team_id = ?').get(t.id) as any).p;
      const best = t.riders.map(id => s.riders.get(id)!).sort((a, b) => b.avg - a.avg).slice(0, 3);
      return c.html(`<b>${flag(t.country)} ${esc(t.name)}</b><div class="m">${CLASS[t.class] ?? t.class} · ${t.riders.length} renners</div>
        <table><tr><td>UCI-punten</td><td>${pts}</td></tr><tr><td>Kopmannen</td><td>${best.map(b => esc(b.name)).join(', ')}</td></tr></table>`);
    }
    return c.text('');
  });

  // ------------------------------------------------ rankings
  app.get('/spel/ranking', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const mijn = !!s.focus && c.req.query('mijn') === '1';
    const team = mijn ? s.focus! : undefined;
    const tbl = (rows: any[]) => `<table><tr><th title="Plaats in de volledige ranking">#</th><th>Renner</th><th>Ploeg</th><th class="num" title="UCI-punten dit seizoen">Punten</th></tr>${rows.map((r, i) => `<tr${s.focus && r.team_id === s.focus ? ' class="mine"' : ''}><td>${r.rank ?? i + 1}</td><td>${rlink(r.id, r.full_name, r.nation)}</td><td>${tlink(r.team_id, r.team_name)}</td><td class="num">${r.points}</td></tr>`).join('')}</table>`;
    const ttbl = (rows: any[]) => `<table><tr><th>#</th><th>Ploeg</th><th class="num">Punten</th></tr>${rows.map((t, i) => `<tr${s.focus === t.id ? ' class="mine"' : ''}><td>${i + 1}</td><td>${flag(t.country)} ${tlink(t.id, t.name)}</td><td class="num">${t.points}</td></tr>`).join('')}</table>`;
    const itaCT = s.db.prepare(`SELECT t.id, t.name, t.country, COALESCE((SELECT sum(points) FROM uci_points u WHERE u.team_id = t.id), 0) points FROM teams t WHERE t.class = 'CT' AND t.country = 'it' ORDER BY points DESC`).all() as any[];
    return c.html(gpage('Klassement', s, `<h1>Klassement</h1><div class="sub">UCI-punten seizoen 2027 (vereenvoudigde puntenschalen). Ploegen: som van de 10 beste renners.</div>
    ${s.focus ? `<p><a class="btn${mijn ? '' : ' alt'}" href="/spel/ranking?mijn=${mijn ? 0 : 1}">${mijn ? '✓ Alleen mijn renners' : 'Alleen mijn renners'}</a></p>` : ''}
    <div class="grid" style="grid-template-columns:1fr 1fr"><div><h2>Renners</h2>${tbl(riderRanking(s.db, { limit: 30, team }))}</div>
    <div><h2>Italiaanse Continental-ploegen</h2>${ttbl(itaCT)}<h2>WorldTour en ProTeams</h2>${ttbl(teamRanking(s.db, undefined, 12).filter(t => t.class !== 'CT'))}<h2>Continental (alle)</h2>${ttbl(teamRanking(s.db, 'CT', 10))}</div>
    <div><h2>Italië</h2>${tbl(riderRanking(s.db, { nation: 'it', limit: 15, team }))}</div><div><h2>Beloften (U23)</h2>${tbl(riderRanking(s.db, { u23: true, limit: 15, team }))}</div></div>`));
  });

  // ------------------------------------------------ renner
  app.get('/spel/renner/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const id = +c.req.param('id'); const r = s.riders.get(id); const st = s.state.get(id); if (!r || !st) return c.notFound();
    const res = s.db.prepare(`SELECT ra.id, ra.name, ra.class, ra.start_date, ra.end_date, sl.role,
        (SELECT rank FROM results x WHERE x.race_id = ra.id AND x.rider_id = ? ORDER BY stage_no DESC LIMIT 1) last_rank,
        (SELECT count(*) FROM results x WHERE x.race_id = ra.id AND x.rider_id = ? AND x.rank = 1) stage_wins,
        (SELECT rank FROM classifications c WHERE c.race_id = ra.id AND c.kind = 'gc' AND c.rider_id = ?) gc_rank,
        (SELECT points FROM uci_points u WHERE u.race_id = ra.id AND u.rider_id = ?) pts
      FROM startlist sl JOIN races ra ON ra.id = sl.race_id WHERE sl.rider_id = ? ORDER BY ra.start_date`).all(id, id, id, id, id) as any[];
    const form = s.form(id, s.date);
    const injured = st.injury_until && st.injury_until > s.date;
    const prog = st.program.map(pid => s.specById.get(pid)?.race).filter(Boolean).sort((a: any, b: any) => a.start_date.localeCompare(b.start_date));
    const total = res.reduce((a, x) => a + (x.pts ?? 0), 0);
    const row = s.db.prepare('SELECT contract_until, team_id FROM riders WHERE id = ?').get(id) as any;
    const mine = s.manual && r.teamId === s.focus;
    const free = row.team_id == null;
    const sv = salaryView(s, id);
    let contractCard = '';
    if (s.manual) {
      const sal = sv.exact ? eur(sv.lo) : `${eur(sv.lo)} – ${eur(sv.hi)}`;
      const no = free ? willing(s, id) : null;
      const full = s.teams.get(s.focus!)!.riders.length >= ROSTER_MAX;
      const ask = free ? askingSalary(s, id) : 0;
      contractCard = `<div class="card" style="margin:14px 0"><h3>Contract${mine ? '' : free ? ' – vrije renner' : ''}</h3><div style="display:flex;gap:28px;flex-wrap:wrap;align-items:flex-start">
        <div><div class="muted">${free ? 'Vraagt (schatting)' : mine ? 'Salaris' : 'Salaris (schatting)'}</div><b style="font-size:18px">${sal}</b> <span class="muted">per jaar</span></div>
        ${free ? '' : `<div><div class="muted">Contract t/m</div><b style="font-size:18px">${row.contract_until}</b>${row.contract_until <= 2027 ? ' <span class="pill req">loopt af</span>' : ''}</div>`}
        ${!mine ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
          ${isScouted(s, id) ? '<span class="pill done" title="Ratings exact bekend">✓ gescout</span>' : `<form method="post" action="/spel/scout/renner/${id}"><button title="Laat je scout deze renner bekijken: daarna zie je zijn ratings exact">🔭 Scouten</button></form>`}
          <form method="post" action="/spel/shortlist/${id}"><button class="${onShortlist(s, id) ? '' : 'alt'}" style="${onShortlist(s, id) ? '' : 'background:transparent;border:1px solid var(--acc);color:var(--acc)'}">${onShortlist(s, id) ? '★ Op shortlist' : '☆ Op shortlist'}</button></form></div>` : ''}
        </div>
        ${free ? (no ? `<p class="warn" style="margin-top:10px">${esc(r.name)} ${esc(no)}.</p>` : full ? `<p class="warn" style="margin-top:10px">Je selectie zit vol (${ROSTER_MAX} renners).</p>` :
          `<form method="post" action="/spel/contract/${id}" class="f" style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>Contract aanbieden:</b>
            <label>€ <input type="number" name="salaris" step="500" min="1000" value="${Math.round(ask / 500) * 500}" style="width:110px"> per jaar</label>
            <label>t/m <select name="tm"><option>2027</option><option selected>2028</option><option>2029</option></select></label><button class="cta">Aanbieden</button></form>`) : ''}
      </div>`;
    }
    return c.html(gpage(r.name, s, `<h1>${flag(r.nation)} ${esc(r.name)}</h1><div class="sub">${tlink(r.teamId.startsWith('vrij') ? null : r.teamId, r.teamName)} · ${r.age} jaar </div>
    <div class="grid"><div class="card"><div class="muted">Vorm</div><div class="cta">${Math.round(form * 100)}</div><div class="muted">100 = normaal</div></div>
    <div class="card"><div class="muted">Vermoeidheid</div><div class="cta">${Math.round(st.fatigue * 100)}%</div></div>
    <div class="card"><div class="muted">Koersdagen</div><div class="cta">${st.race_days}</div><div class="muted">streef ${st.target_days}</div></div>
    <div class="card"><div class="muted">Status</div><div class="cta" style="font-size:20px">${injured ? `🚑 ${esc(st.injury)}` : st.busy_until && st.busy_until >= s.date ? 'in koers / rust' : 'beschikbaar'}</div><div class="muted">${injured ? 'hersteld ' + nlDate(st.injury_until!) : ''}</div></div>
    <div class="card"><div class="muted">UCI-punten</div><div class="cta">${total}</div></div></div>
    ${contractCard}<h2>Ratings${r.teamId === s.focus || !s.manual ? '' : isScouted(s, id) ? ' <span class="muted" style="font-size:13px;font-weight:400">(gescout: exact, potentie geschat)</span>' : ' <span class="muted" style="font-size:13px;font-weight:400">(inschatting van je scout)</span>'}</h2>${ratingsTable(s, id)}
    ${st.peaks.length ? `<h2>Doelen</h2><p>${st.peaks.map(p => `<a href="/spel/koers/${esc(p.race)}">${esc(s.specById.get(p.race)?.race.name ?? p.race)}</a>`).join(' · ')}</p>` : ''}
    <h2>Gereden koersen (${res.length})</h2><table><tr><th>Datum</th><th>Koers</th><th>Rol</th><th>Uitslag</th><th class="num">Punten</th></tr>
    ${res.map(x => `<tr><td>${range(x.start_date, x.end_date)}</td><td><a href="/spel/koers/${esc(x.id)}">${esc(x.name)}</a> <span class="muted">${esc(x.class)}</span></td><td>${esc(x.role)}</td>
      <td>${x.gc_rank ? `${x.gc_rank}e in het klassement` : x.last_rank ? `${x.last_rank}e` : 'niet aangekomen'}${x.stage_wins && x.gc_rank ? ` · ${x.stage_wins} ritzege${x.stage_wins > 1 ? 's' : ''}` : ''}</td><td class="num">${x.pts ?? ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nog geen koersen</td></tr>'}</table>
    ${prog.length ? `<h2>Seizoensprogramma</h2><table>${prog.map((p: any) => `<tr><td>${range(p.start_date, p.end_date)}</td><td><a href="/spel/koers/${esc(p.id)}">${esc(p.name)}</a></td><td>${esc(p.class)}</td></tr>`).join('')}</table>` : ''}`, c.req.query('m') ?? ''));
  });

  // ------------------------------------------------ ploeg
  app.get('/spel/ploeg/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const t = s.teams.get(c.req.param('id')); if (!t) return c.notFound();
    const riders = t.riders.map(id => ({ r: s.riders.get(id)!, st: s.state.get(id)! })).sort((a, b) => b.r.avg - a.r.avg);
    const pts = new Map((s.db.prepare('SELECT rider_id, sum(points) p FROM uci_points WHERE team_id = ? GROUP BY rider_id').all(t.id) as any[]).map(x => [x.rider_id, x.p]));
    const wins = new Map((s.db.prepare(`SELECT x.rider_id, count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE sl.team_id = ? AND x.rank = 1 GROUP BY x.rider_id`).all(t.id) as any[]).map(x => [x.rider_id, x.n]));
    const prog = s.db.prepare(`SELECT r.id, r.name, r.class, r.start_date, r.end_date, e.how, st.status FROM entries e JOIN races r ON r.id = e.race_id JOIN race_state st ON st.race_id = r.id WHERE e.team_id = ? ORDER BY r.start_date`).all(t.id) as any[];
    const own = s.manual && t.id === s.focus;
    const salaries = own ? riders.reduce((a, x) => a + (s.db.prepare('SELECT salary FROM riders WHERE id = ?').get(x.r.id) as any).salary, 0) : 0;
    const uciRank = new Map(riderRanking(s.db, { limit: 100000 }).map(x => [x.id, x.rank]));
    const contr = new Map((s.db.prepare('SELECT id, contract_until FROM riders WHERE team_id = ?').all(t.id) as any[]).map(x => [x.id, x.contract_until]));
    const salTxt = (id: number) => { const v = salaryView(s, id); return v.exact ? eur(v.lo) : `<span title="Schatting van je scout">${eur(v.lo).replace('€ ', '€')}–${eur(v.hi).replace('€ ', '')}</span>`; };
    return c.html(gpage(t.name, s, `<h1>${flag(t.country)} ${esc(t.name)}</h1><div class="sub">${CLASS[t.class]} · ${t.riders.length} renners${own ? ` (max ${ROSTER_MAX}) · salarissen ${eur(salaries)} per jaar` : ''}</div>
    <div><div><h2>Renners</h2><table><tr><th>Renner</th><th class="num">Lft</th><th class="num">Gem</th><th class="num">Vorm</th><th class="num">Verm.</th><th class="num">Dagen</th><th class="num">Zeges</th><th class="num">UCI</th><th class="num" title="Plaats in de UCI-ranking van alle renners">UCI-plek</th><th class="num">Contract</th><th class="num" title="${own ? 'Salaris per jaar' : 'Geschat salaris per jaar (scout)'}">Salaris</th><th>Status</th></tr>
    ${riders.map(({ r, st }) => `<tr><td>${rlink(r.id, r.name, r.nation)}${st.leader ? ' <span class="tag">kopman</span>' : ''}</td><td class="num">${r.age}</td><td class="num">${rng(s, r.id, 'average', r.avg)}</td><td class="num">${Math.round(s.form(r.id, s.date) * 100)}</td>
      <td class="num">${Math.round(st.fatigue * 100)}%</td><td class="num">${st.race_days}/${st.target_days}</td><td class="num">${wins.get(r.id) ?? ''}</td><td class="num">${pts.get(r.id) ?? ''}</td><td class="num" data-v="${uciRank.get(r.id) ?? 99999}">${uciRank.get(r.id) ?? '–'}</td>
      <td class="num">${contr.get(r.id) <= 2027 ? `<span class="pill req" title="Contract loopt af na dit seizoen">${contr.get(r.id)}</span>` : contr.get(r.id)}</td><td class="num">${salTxt(r.id)}</td>
      <td>${st.injury_until && st.injury_until > s.date ? `🚑 ${esc(st.injury)}` : ''}</td></tr>`).join('')}</table></div>
    <div><h2>Programma (${prog.length})</h2><table>${prog.map(p => `<tr><td>${range(p.start_date, p.end_date)}</td><td><a href="/spel/koers/${esc(p.id)}">${esc(p.name)}</a></td><td>${esc(p.class)}</td><td class="muted">${HOW[p.how] ?? p.how}${p.status === 'verreden' ? ' ✓' : ''}</td></tr>`).join('') || '<tr><td class="muted">Nog geen koersen</td></tr>'}</table></div></div>`));
  });

  // ------------------------------------------------ seizoensrapport
  app.get('/spel/rapport', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const r = seasonReport(s.db);
    const st = Object.fromEntries(r.status.map((x: any) => [x.status, x.n]));
    return c.html(gpage('Seizoensrapport', s, `<h1>Seizoensrapport</h1><div class="sub">Stand op ${nlDate(s.date)}: ${st.verreden ?? 0} koersen verreden, ${st.geannuleerd ?? 0} niet verreden (te weinig ploegen in de spelwereld).</div>
    <div class="grid" style="grid-template-columns:1fr 1fr">
    <div><h2>Grote koersen</h2><table>${r.big.map((b: any) => `<tr><td>${esc(b.name)}</td><td>${esc(b.winner)}</td></tr>`).join('') || '<tr><td class="muted">Nog niet verreden</td></tr>'}</table>
      <h2>Meeste zeges (ritten en eendagskoersen)</h2><table>${r.wins.map((w: any) => `<tr><td>${esc(w.full_name)}</td><td class="muted">${esc(w.team)}</td><td class="num">${w.wins}</td></tr>`).join('')}</table></div>
    <div><h2>Koersdagen per renner</h2><table><tr><th>Groep</th><th class="num">Renners</th><th class="num">Gem.</th><th class="num">Min</th><th class="num">Max</th></tr>${r.days.map((d: any) => `<tr><td>${esc(d.grp)}</td><td class="num">${d.n}</td><td class="num">${d.avg}</td><td class="num">${d.min}</td><td class="num">${d.max}</td></tr>`).join('')}</table>
      <h2>Deelname per klasse</h2><table><tr><th>Klasse</th><th class="num">Koersen</th><th class="num">Ploegen</th><th class="num">Starters</th></tr>${r.starters.map((x: any) => `<tr><td>${esc(x.class)}</td><td class="num">${x.n}</td><td class="num">${x.avg_teams || '-'}</td><td class="num">${x.avg_starters}</td></tr>`).join('')}</table></div></div>`));
  });
  registerEconomy(app, { getSeason, gpage, nlDate });
  registerScouting(app, { getSeason, gpage, nlDate, rlink, tlink, rng });
  registerSaves(app, { getSeason, closeSeason, SAVE, gpage, nlDate });
  registerWorld(app, { getSeason, gpage, nlDate, rlink, tlink, rng });
}
