/**
 * Spelpagina's: spelstart met aanbiedingen, Vandaag-dashboard, postvak, kalender (aanmelden), selectie en tactiek,
 * bestuur, La Gazzetta, plus koers/renner/ploeg/rankings/rapport.
 * Eén actief spel (standaardnaam "seizoen"), opgeslagen in saves/<naam>.db.
 */
import fs from 'node:fs';
import { autolink } from './autolink.ts';
import { registerAnalysis } from './analysis-page.ts';
import { takeJob, jobReason, managerOffer, answerManagerOffer, contractOf } from '../game/career.ts';
import { ownTeam, foundingPackages, acceptFounding, IT_REGIONS, FOUND_MIN, registrationBlock } from '../game/founding.ts';
import { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { esc, flag, page, CLASS, eur, KIND, PROFILE } from './ui.ts';
import { Season } from '../game/season.ts';
import { newGame, savePath, START_DB } from '../game/setup.ts';
import { riderRanking, teamRanking, seasonReport } from '../game/rankings.ts';
import {
  acceptOffer, goalProgress, pendingDecisions, respondInvitation, apply, withdraw, suggestProgram, savePlan, getPlan,
  eligibleFor, needsInvite, TACTICS, DEADLINE_LEAD, type Goal, autoRoles, ROLES, TEAM_TACTICS, getStagePlan, saveStageRow, STAGE_FOCUS,
} from '../game/manager.ts';
import { fieldSize, importance } from '../game/world.ts';
import { fmtGap, fmtTime, stageReport } from '../sim/report.ts';
import { addDays, rng as rngOf, hashSeed } from '../import/util.ts';
import type { Tactic } from '../sim/types.ts';
import { registerEconomy } from './economy-pages.ts';
import { balance, scoutView, isScouted, buyoutCost, travelPlan } from '../game/economy.ts';
import { marketBox, clauseInput, parseClause, registerMarket, reportCard, roomCard, incomingCard, boardCard } from './market-ui.ts';
import { roomLine } from '../game/board.ts';
import { monthReportPage } from './report-page.ts';
import { registerTraining } from './training-pages.ts';
import { blockAt, BLOCKS } from '../game/training.ts';
import { latestReport, reportFresh } from '../game/reports.ts';
import { isStagiaire, canRideFor, stageRequest, rosterCount, mk, pendingFor } from '../game/market.ts';
import { salaryView, askingSalary, willing, onShortlist, ROSTER_MAX, extensionAsk, extensionWilling, offerExtension, seasonPerf, pendingOffer, lastOffer, withdrawOffer, contractAdvice, sellAdvice } from '../game/scouting.ts';
import { openBid, leavingOf, answerBid } from '../game/transfers.ts';
import { registerScouting } from './scout-pages.ts';
import { registerSaves } from './save-pages.ts';
import { registerWorld } from './world-pages.ts';
import { quality, qualityPercentile } from '../game/quality.ts';
import { FOCUS, focusOf, setFocus } from '../game/development.ts';
import { reputation, repLevel, REP_NAME } from '../game/reputation.ts';
import { listMoments } from '../game/saves.ts';
import { VERSION, latestVersion } from './version.ts';
import { Y, NY, D, FIRST_YEAR } from '../game/year.ts';

const SAVE = process.env.CYMANAGER_SAVE ?? 'seizoen';
let season: Season | null = null;
const getSeason = () => {
  if (season) return season;
  if (!fs.existsSync(savePath(SAVE))) return null;
  season = new Season(SAVE);
  season.beforeRollover = snapshot;
  return season;
};
/** v0.13: het seizoensrapport bewaren vlak voor de jaarwissel (met links, zoals op het scherm) */
let snapshot: (s: Season) => void = () => {};
export const setSnapshot = (f: (s: Season) => void) => { snapshot = f; };
const reload = () => { season?.close(); season = null; return getSeason(); };
const closeSeason = () => { season?.close(); season = null; };

const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const nlDate = (d: string) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`;
const range = (a: string, b: string) => a === b ? nlDate(a) : `${nlDate(a)} – ${nlDate(b)}`;
const HOW: Record<string, string> = { verplicht: 'WorldTour (verplicht)', automatisch: 'automatische uitnodiging', wildcard: 'wildcard', open: 'ingeschreven' };
const STATUS: Record<string, string> = { gepland: 'gepland', ingeschreven: 'deelnemers bekend', bezig: 'bezig', verreden: 'verreden', geannuleerd: 'niet verreden' };
const REQ: Record<string, string> = {
  uitgenodigd: '✉️ uitnodiging', geaccepteerd: '✓ uitnodiging geaccepteerd', geweigerd: '✕ uitnodiging door jou geweigerd', verlopen: '✕ uitnodiging verlopen',
  aangemeld: '⏳ aangemeld', ingeschreven: '✓ ingeschreven', afgewezen: '✕ niet geselecteerd',
};
/** Label voor een aanmelding/wildcard/uitnodiging, met kleur */
const reqLabel = (req: any) => {
  const wc = req.kind === 'wildcard';
  const txt = req.status === 'aangemeld' && wc ? '🎟 wildcard aangevraagd' : req.status === 'afgewezen' && wc ? '✕ wildcard geweigerd' : REQ[req.status] ?? req.status;
  const cls = ['afgewezen', 'geweigerd', 'verlopen'].includes(req.status) ? 'bad' : req.status === 'aangemeld' ? 'req' : req.status === 'uitgenodigd' ? 'inv' : ['ingeschreven', 'geaccepteerd'].includes(req.status) ? 'start' : 'no';
  const tip = req.status === 'aangemeld' ? 'De organisatie beslist 21 dagen voor de start' : req.status === 'afgewezen' ? 'De organisatie koos voor andere ploegen' : '';
  return `<span class="pill ${cls}" title="${tip}">${txt}</span>`;
};

const CSS = `<style>
.dash{display:grid;grid-template-columns:repeat(12,1fr);gap:12px}.dash>.card{position:relative;overflow:hidden}
.c4{grid-column:span 4}.c5{grid-column:span 5}.c6{grid-column:span 6}.c7{grid-column:span 7}.c8{grid-column:span 8}.c3{grid-column:span 3}.c12{grid-column:span 12}
@media(max-width:900px){.dash>.card{grid-column:span 12}}
.card h3{margin:0 0 8px;font-size:15px;display:flex;justify-content:space-between;align-items:center}.card h3 a{color:var(--mut);text-decoration:none;font-weight:400;font-size:13px}
.huge{font-size:44px;font-weight:800;color:var(--gold);line-height:1;text-shadow:0 0 24px #f2c14e44}.kpis{display:flex;gap:0;margin-top:2px}
.kpis div{flex:1;padding-right:12px;border-right:1px solid var(--line);margin-right:12px}.kpis div:last-child{border:0}.kpis b{font-size:20px;display:block;white-space:nowrap}.kpis span{font-size:12px}
.act{border:1px solid #6b5a2a;background:#2a2410;border-radius:10px;padding:10px 12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:10px}
.act .t{color:#f2c14e}.act small{color:var(--mut)}.list{margin:0;padding:0;list-style:none}.list li{padding:7px 0;border-bottom:1px solid var(--line)}.list li:last-child{border:0}
.list .m{color:var(--mut);font-size:12px}.news li b{display:block;font-size:14px}.goal{margin-bottom:9px}.bar{height:7px;border-radius:4px;background:#1d3138;margin-top:4px}
.bar i{display:block;height:100%;border-radius:4px;background:var(--gold)}.bar i.ok{background:#9be37a}
a.al{color:inherit;text-decoration:underline dotted;text-underline-offset:3px;text-decoration-color:var(--mut)}a.al:hover{color:var(--gold)}.shirt{width:52px;height:52px;border-radius:12px;background:linear-gradient(135deg,#0b3d2e,#1a7f5a 55%,#f2c14e 56%,#d9a82e);display:inline-block;vertical-align:middle;margin-right:12px;box-shadow:0 2px 10px #0008}
.adv{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 18px}.cta{background:var(--gold)!important;color:#04202b!important;font-size:15px!important;font-weight:700;padding:10px 20px!important;border:0;border-radius:8px;cursor:pointer}
.hbar{display:flex;align-items:center;gap:16px;margin-left:24px;flex-wrap:wrap}.hdate{color:var(--gold);font-weight:700;font-size:15px;white-space:nowrap}
.hbar .adv{display:flex;gap:6px;margin:0;flex-wrap:wrap}.hbar .adv button{padding:5px 11px;font-size:13px}.hbar .adv .warn{font-size:13px}
.app{display:block}.mainc{min-width:0}main:has(.app){max-width:none;margin:0;padding:24px 32px 40px 236px}main:has(.app.collapsed){padding-left:96px}
.side{position:fixed;top:var(--hh,62px);left:0;bottom:0;width:204px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;background:var(--card);border-right:1px solid var(--line);padding:10px;z-index:10}
.side .today{color:var(--gold);font-weight:700;font-size:15px;padding:6px 10px 10px 10px;white-space:nowrap;border-bottom:1px solid var(--line);margin-bottom:6px}
.side a,.side .tog{color:var(--txt);text-decoration:none;padding:7px 10px;border-radius:8px;display:flex;gap:8px;align-items:center;white-space:nowrap}.side a:hover,.side .tog:hover{background:#1d3138;color:var(--gold)}
.side .ico{width:24px;flex:none;display:inline-flex;justify-content:center;align-items:center;font-size:16px;line-height:1;position:relative}.side .lbl{flex:1;line-height:1.2}
.side .cnt{margin-left:auto;min-width:22px;padding:1px 6px;border-radius:99px;background:var(--gold);color:#2a2410;font-size:11px;font-weight:700;text-align:center;line-height:16px}
.side .ico .cnt{display:none;position:absolute;top:-7px;right:-10px;min-width:0;padding:0 4px;font-size:10px;line-height:14px}.app.collapsed .side .ico .cnt{display:block}.app.collapsed .side a>.cnt{display:none}.side .tog{text-align:left;background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:8px 8px 0 0;margin-bottom:6px;padding-bottom:10px;font:inherit;font-weight:400;color:var(--mut);cursor:pointer}
.side .ver{font-size:12px;color:var(--mut)!important;border-top:1px solid var(--line);border-radius:0;margin-top:6px;padding-top:10px}.side .today .short{display:none}.app{transition:grid-template-columns .15s}
.ms{position:relative}.ms summary{list-style:none;cursor:pointer;padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card)}.ms summary::-webkit-details-marker{display:none}.ms summary::after{content:' ▾';color:var(--mut)}.ms[open] summary{border-color:var(--gold)}.msbox{position:absolute;z-index:30;top:calc(100% + 4px);left:0;min-width:220px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px;box-shadow:0 8px 24px #0006}.msbox label{display:flex;gap:6px;align-items:center;padding:3px 0;white-space:nowrap;cursor:pointer}.app .card{padding:12px 14px}.app th,.app td{padding:5px 9px}.app h2{margin:20px 0 8px}.app .list li{padding:5px 0}.card.compact{overflow-x:auto}.compact td.muted{white-space:normal}.compact th,.compact td{padding:3px 6px!important;font-size:13px}.compact th{font-size:11px}.compact table{font-size:13px}.gz{columns:2 520px;column-gap:14px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px 12px}.gzl .gzi:last-child{border:0}.gzi{display:flex;gap:10px;padding:4px 0;border-bottom:1px solid var(--line);break-inside:avoid;font-size:13px}.gzi .m{color:var(--mut);min-width:46px;font-size:12px}.app.collapsed .side{width:64px}.side{overflow-x:hidden;scrollbar-width:thin}.app.collapsed .side{scrollbar-width:none}.app.collapsed .side::-webkit-scrollbar{display:none}.app.collapsed .lbl{display:none}.app.collapsed .side{padding:10px 6px}.app.collapsed .side a,.app.collapsed .side .tog{justify-content:center;padding:8px 0}
.app.collapsed .side .tog .ico{transform:scaleX(-1)}.app.collapsed .side .today{padding:4px 0 8px;text-align:center;font-size:11px}.app.collapsed .side .today .short{display:inline;width:auto}
@media(max-width:900px){main:has(.app),main:has(.app.collapsed){padding-left:16px}.side{position:static;width:auto!important;flex-direction:row;flex-wrap:wrap;margin-bottom:14px;border:1px solid var(--line);border-radius:12px}}
tr.unread a.msg{font-weight:700;color:var(--txt)}tr.readmsg a.msg{font-weight:400;color:var(--mut)}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--gold)}
.filterbar{display:flex;gap:14px;align-items:center;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:10px 0 6px}.tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:14px 0 16px}.tabs a{padding:8px 16px;color:var(--mut);text-decoration:none;border-bottom:2px solid transparent}.tabs a.on{color:var(--gold);border-bottom-color:var(--gold)}.tabs a:hover{color:var(--txt)}body.onlymine table.res tr.other{display:none}
.stplan select{max-width:170px}.stplan td{white-space:nowrap}
.offerbox{flex-basis:100%;padding:8px 12px;border:1px dashed var(--line);border-radius:8px}.advice{flex-basis:100%;padding:8px 12px;border-left:3px solid var(--gold);background:#1a2a2f;border-radius:6px;font-size:14px}
.stage .cols{grid-template-columns:minmax(0,1fr) minmax(0,1.3fr)}.stagebar{display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin:6px 0 14px}.stagebar .sbtn,.vtabs button{padding:4px 11px;font-size:13px;background:transparent;border:1px solid var(--line);color:var(--txt);border-radius:6px;font-weight:500}
.stagebar .sbtn.on,.vtabs button.on{background:var(--gold);color:#2a2410;border-color:var(--gold)}.vtabs{display:flex;gap:4px;margin:4px 0 10px}.view{display:none}.view.on{display:block}.om-chip{margin:0 0 6px}
.filterbar a{color:var(--acc)}.chips{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.chip{display:inline-flex!important;gap:4px;align-items:center;padding:3px 9px;border:1px solid var(--line);border-radius:99px;color:var(--txt)!important;cursor:pointer;font-size:13px}.chip:has(input:checked){border-color:var(--gold);color:var(--gold)!important}.chip input{margin:0}dialog{background:var(--card);color:var(--txt);border:1px solid #6b5a2a;border-radius:12px;padding:18px 20px;width:min(520px,92vw)}dialog::backdrop{background:#000a}
.filterbar label{display:flex;gap:6px;align-items:center;color:var(--mut)}
.pill{display:inline-block;padding:2px 9px;border-radius:99px;font-size:12px;font-weight:600;border:1px solid var(--line)}.pill.start{background:#9be37a;color:#0b2a12;border-color:#9be37a}
.pill.req{border-color:#f2c14e;color:#f2c14e}.pill.inv{background:#f2c14e;color:#2a2410;border-color:#f2c14e}.pill.done{color:#9be37a;border-color:#2f5a2a}.pill.no{color:var(--mut)}.pill.bad{border-color:#ff7a7a;color:#ff7a7a}tr.my-nee td:first-child{box-shadow:inset 4px 0 0 #ff7a7a}
tr.my-start td{background:#16301a}tr.my-start td:first-child{box-shadow:inset 4px 0 0 #9be37a}tr.my-aangemeld td:first-child{box-shadow:inset 4px 0 0 #f2c14e}tr.my-uitnodiging td{background:#2a2410}
.offer{border:1px solid var(--line);border-radius:14px;padding:18px;background:var(--card)}.offer h2{margin-top:0}.ok{color:#9be37a}.warn{color:#f2c14e}
td.chk{width:28px}tr.na td{opacity:.45}a.btn{color:#04202b!important;text-decoration:none}a.btn.alt{color:var(--acc)!important}.sub a{text-decoration:none}
</style>`;

const RATING_NL: [string, string][] = [['average', 'Gem'], ['flat', 'Vlak'], ['cobble', 'Kassei'], ['hill', 'Heuvel'], ['mountain', 'Berg'], ['sprint', 'Sprint'], ['leadout', 'Lead-out'], ['tt_long', 'Tijdrit'], ['tt_short', 'Korte TT'], ['prologue', 'Proloog'], ['gc', 'Klassement'], ['oneday', 'Eendags']];
const rng = (s: Season, id: number, key: string, v: number) => { const x = scoutView(s, id, key, v); return x.exact ? String(x.lo) : `${x.lo}–${x.hi}`; };
function ratingsTable(s: Season, id: number) {
  const row = s.db.prepare('SELECT * FROM riders WHERE id = ?').get(id) as any;
  const cols = RATING_NL.filter(([k]) => typeof row[k] === 'number');
  const mine = s.manual && row.team_id === s.focus;
  const base = mine ? s.db.prepare("SELECT average, ratings FROM rating_log WHERE rider_id = ? ORDER BY date LIMIT 1").get(id) as any : null;
  const b = base ? { ...JSON.parse(base.ratings ?? '{}'), average: base.average } : null;
  const arrow = (k: string) => { if (!b || b[k] == null) return ''; const d = row[k] - b[k]; return Math.abs(d) < 0.5 ? '' : `<span class="${d > 0 ? 'ok' : 'warn'}" style="font-size:11px" title="${d > 0 ? '+' : ''}${d.toFixed(1)} sinds het begin van het seizoen"> ${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(0)}</span>`; };
  return `<table><tr>${cols.map(([, l]) => `<th class="num">${l}</th>`).join('')}<th class="num">Potentie</th></tr><tr>${cols.map(([k]) => `<td class="num">${rng(s, id, k, row[k])}${arrow(k)}</td>`).join('')}<td class="num">${rng(s, id, 'potential', row.potential)}</td></tr></table>`;
}

/** Labels bij een renner in de ploeg: bedenktijd, bod, vertrek, verlengd */
/** Pillen achter de naam: alleen rol/stage (contractzaken staan in de contractkolom) */
function namePills(s: Season, id: number) {
  if (isStagiaire(s, id)) return ' <span class="pill inv" title="Stagiaire: rijdt alleen .1- en .2-koersen, telt niet mee voor het maximum">🎓 stagiaire</span>';
  const sq = stageRequest(s, id);
  if (sq?.status === 'gevraagd') return ` <a href="/spel/renner/${id}?tab=contract" class="pill inv" style="text-decoration:none">🎓 stageverzoek</a>`;
  if (sq?.status === 'akkoord' && sq.to_date >= s.date) return ` <span class="pill start" title="Op stage bij ${esc(s.teams.get(sq.team_id)?.name ?? '')}">🎓 stage</span>`;
  return '';
}
/** Contractkolom: jaar links, daarachter de stand */
function contractCell(s: Season, id: number, until: number) {
  const link = (txt: string, cls = '') => `<a href="/spel/renner/${id}?tab=contract" class="${cls}" style="font-size:12px">${txt}</a>`;
  const yr = until <= Y() ? `<span class="pill req" title="Contract loopt af na dit seizoen">${until}</span>` : `<span>${until}</span>`;
  let st = '';
  const nx = s.db.prepare('SELECT until FROM contract_next WHERE rider_id = ?').get(id) as any;
  const l = leavingOf(s, id); const p = pendingOffer(s, id); const b = openBid(s, id);
  if (isStagiaire(s, id)) st = nx ? `<span class="ok" style="font-size:12px">→ ${nx.until} neoprof</span>` : link('neoprofcontract');
  else if (l) st = `<span class="pill bad" title="Vertrekt na dit seizoen naar ${esc(l.team ?? '')}">↗ vertrekt</span>`;
  else if (p) st = link('⏳ bedenktijd', 'pill req');
  else if (b) st = link('💰 bod', 'pill inv');
  else if (nx) st = `<span class="ok" style="font-size:12px">→ ${nx.until} verlengd</span>`;
  else if (until <= Y()) st = link('verlengen');
  return `<td style="text-align:left;white-space:nowrap" data-v="${until}">${yr} ${st}</td>`;
}
function contractPills(s: Season, id: number) {
  if (isStagiaire(s, id)) return ' <span class="pill inv" title="Stagiaire: rijdt alleen .1- en .2-koersen, telt niet mee voor het maximum">🎓 stagiaire</span>';
  const sq = stageRequest(s, id);
  if (sq?.status === 'gevraagd') return ` <a href="/spel/renner/${id}?tab=contract" class="pill inv" style="text-decoration:none">🎓 stageverzoek</a>`;
  if (sq?.status === 'akkoord' && sq.to_date >= s.date) return ` <span class="pill start" title="Op stage bij ${esc(s.teams.get(sq.team_id)?.name ?? '')}">🎓 stage ${esc(s.teams.get(sq.team_id)?.name ?? '')}</span>`;
  const p = pendingOffer(s, id); if (p) return ` <a href="/spel/renner/${id}?tab=contract" class="pill req" style="text-decoration:none" title="Denkt na over je aanbod, antwoord uiterlijk ${p.decide}">⏳ bedenktijd</a>`;
  const l = leavingOf(s, id); if (l) return ` <span class="pill bad" title="Vertrekt na dit seizoen naar ${esc(l.team ?? '')}">↗ vertrekt</span>`;
  const b = openBid(s, id); if (b) return ` <a href="/spel/renner/${id}?tab=contract" class="pill inv" style="text-decoration:none" title="Bod van ${esc(s.teams.get(b.team_id)?.name ?? '')}">💰 bod</a>`;
  if (s.db.prepare('SELECT 1 FROM contract_next WHERE rider_id = ?').get(id)) return ' <span class="pill done" title="Contract verlengd">✓ verlengd</span>';
  return '';
}
const PROF = (st: any) => st.kind === 'road' ? `${'▲'.repeat(st.profile)} ${PROFILE[st.profile] ?? ''}` : st.kind === 'ttt' ? '⏱ ploegentijdrit' : '⏱ tijdrit';

export function registerGame(app: Hono) {
  registerMarket(app, () => getSeason());
  registerTraining(app, () => getSeason(), (t, s, b, f) => gpage(t, s, b, f));
  registerAnalysis(app, { getSeason: () => getSeason(), gpage: (t, s, b, f) => gpage(t, s, b, f) });
  const rlink = (id: number, name: string, nation?: string | null) => `${flag(nation)} <a href="/spel/renner/${id}">${esc(name)}</a>`;
  const tlink = (id: string | null, name: string | null) => id ? `<a href="/spel/ploeg/${esc(id)}">${esc(name)}</a>` : '<span class="muted">vrij</span>';
  const unreadN = (s: Season) => (s.db.prepare('SELECT count(*) n FROM messages WHERE read = 0').get() as any).n as number;
  const unread = (s: Season) => { const n = unreadN(s); return n ? `<span class="cnt">${n > 99 ? '99+' : n}</span>` : ''; };
  /** Knopje in het Postvak voor berichten waar nog iets mee moet */
  const msgButton = (s: Season, m: any) => {
    const ref = String(m.ref ?? ''); const b = (href: string, l: string) => ` <a class="pill inv" style="text-decoration:none;margin-left:6px" href="${href}">${l}</a>`;
    if (ref.startsWith('sponsor:') && (s.db.prepare("SELECT status FROM sponsors WHERE id = ?").get(+ref.slice(8)) as any)?.status === 'aanbod') return b('/spel/sponsors#aanbod', '🤝 Bekijk aanbod');
    if (ref.startsWith('bod:') && (s.db.prepare("SELECT status FROM transfer_bids WHERE id = ?").get(+ref.slice(4)) as any)?.status === 'open') return b(`/spel/bericht/${m.id}`, '💶 Reageren');
    if (ref.startsWith('rapport:')) return b(`/spel/maandrapport/${ref.slice(8)}`, '📋 Lees rapport');
    if (ref.startsWith('renner:')) { const id = +ref.slice(7); const q = s.db.prepare("SELECT 1 FROM stage_away WHERE rider_id = ? AND status = 'gevraagd'").get(id); const bid = s.db.prepare("SELECT 1 FROM transfer_bids WHERE rider_id = ? AND status = 'open'").get(id); if (q || bid) return b(`/spel/renner/${id}?tab=contract`, '↪ Beslissen'); }
    if (ref.startsWith('verzoek:') && (s.db.prepare("SELECT status FROM board_requests WHERE id = ?").get(+ref.slice(8)) as any)?.status === 'voorwaarde') return b('/spel/bestuur#salaris', '🎯 Bekijken');
    return '';
  };
  const NAV: [string, string, string, boolean][] = [
    ['/spel', '🏠 Vandaag', 'Dashboard: acties, volgende koers, laatste uitslag', false], ['/spel/postvak', '✉️ Postvak', 'Berichten, uitnodigingen en aanbiedingen', false], ['@ploeg', '🚴 Ploeg', 'Jouw renners: vorm, vermoeidheid, koersdagen, programma', false],
    ['/spel/kalender', '📅 Kalender', 'Alle koersen; aanmelden en zien waar je ploeg start', false], ['/spel/ranking', '🏆 Klassement', 'UCI-rankings van renners en ploegen', false],
    ['/spel/ploegen', '🏁 Ploegen', 'Alle ploegen van WorldTeam tot Continental', false], ['/spel/renners', '🔎 Renners', 'Alle renners zoeken en filteren', false],
    ['/spel/gazzetta', '📰 La Gazzetta', 'Nieuws uit het peloton', false],
    ['/spel/bestuur', '🎯 Bestuur', 'Contract en doelen van het bestuur', true], ['/spel/financien', '💶 Financiën', 'Kas, inkomsten, uitgaven en grootboek', true],
    ['/spel/sponsors', '🤝 Sponsors', 'Huidige sponsors en nieuwe aanbiedingen', true], ['/spel/staf', '👥 Staf', 'Staf, stafmarkt, delegeren en trainingskampen', true],
    ['/spel/training', '🏋️ Training', 'Trainingsplan, focus, kampen en ontwikkeling', true], ['/spel/scouting', '🔭 Scouting', 'Scoutopdrachten, shortlist en vrije renners', true],
    ['/spel/analyse', '📈 Analyse', 'In welke koersen scoort je ploeg goed (terrein, finish, klasse, land, per renner)', true], ['/spel/rapport', '📊 Seizoen', 'Seizoensoverzicht van de hele wielerwereld', false],
  ];
  let upd = false;
  const checkUpd = () => latestVersion().then(v => { upd = v.newer; }).catch(() => {});
  checkUpd(); setInterval(checkUpd, 6 * 3600e3).unref();
  const gpage = (title: string, s: Season, body0: string, flash = '') => { const body = autolink(s, body0); return page(title, `${CSS}<div class="app"><script>try{if(localStorage.getItem('cym-menu')==='1')document.currentScript.parentNode.classList.add('collapsed')}catch(e){}</script><aside class="side">
    <button type="button" class="tog" title="Menu in- of uitklappen" onclick="var a=this.closest('.app');a.classList.toggle('collapsed');try{localStorage.setItem('cym-menu',a.classList.contains('collapsed')?'1':'0')}catch(e){}"><span class="ico">⇤</span><span class="lbl">Inklappen</span></button>
    ${NAV.filter(n => !n[3] || s.manual).filter(n => n[0] !== '@ploeg' || s.focus).map(([href, label, tip]) => { const h = href === '@ploeg' ? `/spel/ploeg/${esc(s.focus!)}` : href;
      const [ico, ...txt] = label.split(' ');
      const badge = href === '/spel/postvak' ? unread(s) : '';
      return `<a href="${h}" title="${esc(txt.join(' '))}: ${esc(tip)}"><span class="ico">${ico}${badge}</span><span class="lbl">${txt.join(' ')}</span>${badge}</a>`; }).join('')}
    <a href="/spel/versie" class="ver" title="Versie en wat is nieuw${upd ? ': er is een nieuwere versie!' : ''}"><span class="ico">${upd ? '⬆️' : 'ℹ️'}</span><span class="lbl">v${VERSION}${upd ? ' · update' : ''}</span></a>
    </aside><section class="mainc">${flash ? `<div class="act"><span class="t">${esc(flash)}</span></div>` : ''}${body}</section></div>`, headerBar(s)); };
  const contract = (s: Season) => { const r = s.db.prepare("SELECT value FROM game WHERE key = 'contract'").get() as any; return r ? JSON.parse(r.value) : null; };
  const gameKey = (s: Season, k: string) => (s.db.prepare('SELECT value FROM game WHERE key = ?').get(k) as any)?.value;
  const liveLink = (s: Season) => [...s.live.entries()].map(([id, L]) => `<a class="pill start" style="text-decoration:none" href="/spel/etappe/${esc(id)}" title="Tussenstand en plan voor de volgende etappe">🚴 ${esc(L.spec.race.name)}: etappe ${L.sim.next}/${L.spec.stages.length}</a>`).join('');
  const teamBadge = (s: Season) => { if (!s.manual || !s.focus) return ''; const t = s.teams.get(s.focus); if (!t) return '';
    const own = ownTeam(s); const logo = own?.id === t.id ? `background:linear-gradient(135deg,${esc(own.color)},${esc(own.color)}cc 55%,#f2c14e 56%,#d9a82e)` : '';
    return `<a class="hteam" href="/spel/ploeg/${esc(t.id)}" title="Naar je ploeg" style="flex-direction:row;align-items:center;gap:10px"><span class="shirt" style="width:34px;height:34px;border-radius:9px;margin:0;${logo}"></span><span style="display:flex;flex-direction:column;font-size:inherit;color:inherit"><b>${esc(t.name)}</b><span>${({ WT: 'UCI WorldTeam', PRT: 'UCI ProTeam', CT: 'UCI Continental' } as Record<string, string>)[t.class] ?? CLASS[t.class] ?? t.class} · ${flag(t.country)}</span></span></a>`; };
  const headerBar = (s: Season) => `<div class="hbar">${teamBadge(s)}${liveLink(s)}<span class="hdate" title="Huidige speldatum">📅 ${['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][new Date(s.date + 'T12:00:00Z').getUTCDay()]} ${nlDate(s.date)} ${s.date.slice(0, 4)}</span>${advButtons(s)}</div>`;
  const advButtons = (s: Season) => `<form method="post" action="/spel/door" class="adv">
      ${s.manual ? '<button class="cta" name="modus" value="beslissing" title="Speel hooguit een week door; eerder stoppen bij een beslissing, een antwoord of na een koers van je ploeg">Verder ▶</button>' : ''}<button name="dagen" value="1" title="Eén dag verder">1 dag</button><button name="dagen" value="7" title="Een week verder (stopt bij een deadline)">1 week</button><button name="dagen" value="30" title="Een maand verder (stopt bij een deadline)">1 maand</button>
      ${s.date >= D('12-12') ? `<button name="tot" value="${NY()}-01-01" class="alt" style="background:transparent;border:1px solid var(--acc);color:var(--acc)" title="Door naar 1 januari: de jaarwissel">⏭ naar ${NY()}</button>` : `<button name="tot" value="${Y()}-12-31" class="alt" style="background:transparent;border:1px solid var(--acc);color:var(--acc)" onclick="return confirm('Doorspelen tot het einde van het seizoen? Het spel stopt nog wel bij deadlines (uitnodigingen, sponsors, selecties).')">⏭ einde seizoen</button>`}</form>`;

  // ------------------------------------------------ nieuw spel / aanbiedingen / vandaag
  app.get('/spel', c => {
    const s = getSeason();
    if (!s) {
      return c.html(page('Nieuw spel', `${CSS}<h1>Cymanager – nieuw spel</h1><p class="muted">Seizoen ${FIRST_YEAR}. Je begint als manager zonder ploeg; in je postvak liggen twee aanbiedingen van Italiaanse Continental-ploegen.</p>
      <form class="f" method="post" action="/spel/nieuw"><input name="manager" placeholder="Jouw naam" required><input name="seed" placeholder="seed (optioneel)" size="14"><button>Start</button></form>
      <details style="margin:10px 0"><summary><b>Of: richt je eigen ploeg op</b> <span class="muted">– nieuwe Italiaanse Continental-ploeg, start 1 januari ${FIRST_YEAR}</span></summary>
        <form class="f" method="post" action="/spel/nieuw-eigen" style="margin-top:10px;flex-wrap:wrap"><input name="manager" placeholder="Jouw naam" required><input name="ploegnaam" placeholder="Naam van de ploeg" required maxlength="60">
        <select name="regio">${Object.entries(IT_REGIONS).map(([k, r]) => `<option value="${k}">${esc(r.name)}</option>`).join('')}</select>
        <label class="muted">kleur <input type="color" name="kleur" value="#2a7de1"></label><input name="seed" placeholder="seed (optioneel)" size="14"><button>Oprichten</button></form>
        <p class="muted" style="font-size:12px">Je krijgt 4 jonge renners uit je regio, kiest een startpakket (hoofdsponsor, budget, doelen) en moet vóór 31 januari minimaal 8 renners hebben. Weinig aanzien: grote koersen nodigen je niet snel uit.</p></details>
      <details><summary class="muted">Of: een ploeg volgen zonder zelf te sturen</summary><form class="f" method="post" action="/spel/nieuw" style="margin-top:10px">${teamSelect()}<button>Volg ploeg</button></form></details>
      ${listMoments().length ? `<h2>Of laad een opslagmoment</h2><table><tr><th>Naam</th><th>Speldatum</th><th>Ploeg</th><th></th></tr>${listMoments().map(m => `<tr><td>${esc(m.name)}</td><td>${nlDate(m.game_date)} ${m.game_date.slice(0, 4)}</td><td>${esc(m.team ?? '')}</td>
        <td><form method="post" action="/spel/opslaan/${m.id}/laden"><input type="hidden" name="eerst" value="nee"><button>Laden</button></form></td></tr>`).join('')}</table>` : ''}`));
    }
    if (s.phase === 'aanbod') return c.html(offersPage(s));
    if (s.phase === 'oprichting') return c.html(foundingPage(s));
    const flash = c.req.query('m') ?? '';
    const reg = s.manual ? registrationBlock(s) : null;
    return c.html(gpage('Vandaag', s, (reg ? `<div class="card" style="border-left:4px solid var(--warn,#d9822b)"><b>⚠ Registratie:</b> ${esc(reg)}. Teken vóór 31 januari renners op de <a href="/spel/scouting#markt">transfermarkt</a> (vrije renners); anders vult het bestuur aan.</div>` : '') + (s.manual ? dashboard(s) : followDashboard(s)), flash));
  });

  const teamSelect = () => {
    const db = new DatabaseSync(START_DB, { readOnly: true });
    const list = db.prepare("SELECT id, name, class FROM teams WHERE class != 'RET' ORDER BY CASE WHEN class='CT' AND country='it' THEN 0 WHEN class='CT' THEN 1 ELSE 2 END, name").all() as any[];
    db.close();
    return `<select name="ploeg" required>${list.map(t => `<option value="${esc(t.id)}">${esc(t.name)} (${t.class})</option>`).join('')}</select>`;
  };

  function foundingPage(s: Season) {
    const own = ownTeam(s)!; const t = s.db.prepare('SELECT name FROM teams WHERE id = ?').get(own.id) as any;
    const riders = s.db.prepare('SELECT full_name, birthdate, average, potential FROM riders WHERE team_id = ? ORDER BY average DESC').all(own.id) as any[];
    const pk = foundingPackages(s.db, s.seed);
    return page('Oprichting', `${CSS}<h1><span style="display:inline-block;width:14px;height:14px;border-radius:3px;background:${esc(own.color)}"></span> ${esc(t.name)} – oprichting</h1>
    <p class="muted">${esc(IT_REGIONS[own.region]?.name ?? '')} · UCI Continental (in oprichting) · 1 januari ${Y()}. Kies een startpakket; daarna vul je de selectie aan tot minimaal ${FOUND_MIN} renners.</p>
    <div class="card"><h3>Oprichtingsrenners</h3><ul class="list">${riders.map(r => `<li>${flag('it')} ${esc(r.full_name)} <span class="m">${Y() - +r.birthdate.slice(0, 4)} jaar · rating ${r.average}</span></li>`).join('')}</ul></div>
    <div class="dash">${pk.map(p => `<div class="offer c4"><h2>${esc(p.title)}</h2><div class="muted">Hoofdsponsor: <b>${esc(p.brand)}</b></div>
      <table style="margin-top:10px"><tr><td>Ploegbudget ${Y()}</td><td class="num"><b>${eur(p.total)}</b></td></tr></table>
      <p class="muted" style="font-size:13px">${esc(p.note)}</p>
      <h3>Doelen van het bestuur</h3><ul class="list">${p.goals.filter(g => g.target > 0).map(g => `<li>🎯 ${esc(g.label)}</li>`).join('')}</ul>
      <form method="post" action="/spel/oprichting/${p.key}" style="margin-top:12px"><button class="cta">Kies dit pakket</button></form></div>`).join('')}</div>`);
  }

  /** v0.13.1: startlijstkwaliteit als tabelcel (verwacht zodra de deelnemers bekend zijn) */
  function veldCell(s: Season, raceId: string, status: string) {
    if (!(s.entries.get(raceId)?.size) || status === 'geannuleerd') return '<td class="num muted">–</td>';
    const q = quality(s, raceId); const pct = qualityPercentile(s, raceId);
    return `<td class="num" data-v="${q.score}" title="${q.expected ? 'Verwacht' : 'Echte startlijst'}: ${q.n} renners${pct != null ? `, sterker dan ${pct}% van de ${esc(s.specById.get(raceId)!.race.class)}-koersen` : ''}">${q.expected ? '<span class="muted">±</span>' : ''}${q.score}${pct != null ? ` <span class="muted" style="font-size:11px">${pct}%</span>` : ''}</td>`;
  }

  /** v0.13: loopbaan per seizoen (archief + lopend seizoen) */
  function careerTable(s: Season, id: number) {
    const has = (t: string) => !!s.db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t);
    if (!has('hist_results')) return '';
    const rows: any[] = s.db.prepare(`SELECT h.year, count(*) days, sum(h.rank = 1) wins, sum(h.rank BETWEEN 1 AND 3) podia, sum(h.rank BETWEEN 1 AND 10) top10,
      (SELECT COALESCE(sum(points), 0) FROM hist_uci_points u WHERE u.rider_id = h.rider_id AND u.year = h.year) pts,
      (SELECT ht.name FROM hist_startlist sl LEFT JOIN hist_teams ht ON ht.id = sl.team_id AND ht.year = sl.year WHERE sl.rider_id = h.rider_id AND sl.year = h.year GROUP BY sl.team_id ORDER BY count(*) DESC LIMIT 1) team
      FROM hist_results h WHERE h.rider_id = ? GROUP BY h.year ORDER BY h.year`).all(id) as any[];
    if (!rows.length) return '';
    const cur = s.db.prepare(`SELECT count(*) days, sum(rank = 1) wins, sum(rank BETWEEN 1 AND 3) podia, sum(rank BETWEEN 1 AND 10) top10, (SELECT COALESCE(sum(points), 0) FROM uci_points WHERE rider_id = ?) pts FROM results WHERE rider_id = ?`).get(id, id) as any;
    const r = s.riders.get(id);
    rows.push({ year: `${s.year} (lopend)`, team: r?.teamName, ...cur });
    return `<h3>Seizoenen</h3><table style="margin-bottom:16px"><tr><th>Seizoen</th><th>Ploeg</th><th class="num">Koersdagen</th><th class="num">Zeges</th><th class="num">Podium</th><th class="num">Top 10</th><th class="num">UCI-punten</th></tr>
      ${rows.map(x => `<tr><td>${esc(x.year)}</td><td>${esc(x.team ?? '–')}</td><td class="num">${x.days ?? 0}</td><td class="num">${x.wins || ''}</td><td class="num">${x.podia || ''}</td><td class="num">${x.top10 || ''}</td><td class="num">${x.pts || ''}</td></tr>`).join('')}</table><h3>Dit seizoen</h3>`;
  }

  function offersPage(s: Season) {
    const reason = jobReason(s);
    const offers = s.db.prepare("SELECT o.*, t.name, t.country FROM offers o JOIN teams t ON t.id = o.team_id WHERE o.status = 'open'").all() as any[];
    const mgr = gameKey(s, 'manager') ?? 'manager';
    const cards = offers.map(o => {
      const og = JSON.parse(o.goals); const b = og.budget;
      const riders = s.db.prepare('SELECT id, full_name, nation, average, birthdate FROM riders WHERE team_id = ? ORDER BY average DESC').all(o.team_id) as any[];
      const avg = riders.reduce((a, r) => a + r.average, 0) / riders.length;
      return `<div class="offer c6"><h2>${flag(o.country)} ${esc(o.name)}</h2><div class="muted">UCI Continental · ${riders.length} renners · gem. rating ${avg.toFixed(1)}</div>
      <h3 style="margin-top:14px">Sterkste renners</h3><ul class="list">${riders.slice(0, 5).map(r => `<li>${flag(r.nation)} ${esc(r.full_name)} <span class="m">rating ${r.average}</span></li>`).join('')}</ul>
      <h3 style="margin-top:14px">Contract</h3><table><tr><td>Looptijd</td><td>${reason && s.date >= D('10-01') ? `t/m ${NY()}` : `seizoen ${Y()}`}</td></tr><tr><td>Jouw salaris</td><td>${eur(o.salary)}</td></tr><tr><td>Ploegbudget</td><td><b>${eur(o.budget)}</b></td></tr></table>
      <details style="margin-top:8px"><summary class="muted">Begroting</summary><table>
        <tr><td>Renners (onkostenvergoedingen)</td><td class="num">${eur(b.riders)}</td></tr><tr><td>Staf</td><td class="num">${eur(b.staff)}</td></tr><tr><td>Reizen, hotels, inschrijvingen</td><td class="num">${eur(b.travel)}</td></tr>
        <tr><td>Materiaal (aanvullend)</td><td class="num">${eur(b.material)}</td></tr><tr><td>Voertuigen</td><td class="num">${eur(b.vehicles)}</td></tr><tr><td>Licentie</td><td class="num">${eur(b.licence)}</td></tr><tr><td>Verzekering</td><td class="num">${eur(b.insurance)}</td></tr></table></details>
      <h3 style="margin-top:14px">Doelen van het bestuur</h3><ul class="list">${og.goals.map((g: Goal) => `<li>🎯 ${esc(g.label)}</li>`).join('')}</ul>
      <form method="post" action="/spel/aanbod/${o.id}" style="margin-top:14px"><button class="cta">Teken bij ${esc(o.name)}</button></form></div>`;
    }).join('');
    const intro = reason === 'ontslag' ? `Je bent ontslagen door ${esc(s.teams.get(s.focus!)?.name ?? '')}. Deze ploegen willen je hebben; je begint meteen. Kies er één.`
      : reason ? `Je contract loopt af na ${Y()}. Deze ploegen willen je voor ${NY()}; je stapt meteen over. Kies er één.`
      : `Twee Italiaanse Continental-ploegen zoeken een manager voor ${Y()}. Kies er één; het andere aanbod vervalt.`;
    return page('Aanbiedingen', `${CSS}<h1>Postvak van ${esc(mgr)}</h1><p class="muted">${intro}</p><div class="dash">${cards}</div>`);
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
      lastHtml = `<div class="muted">${esc(last.name)} · ${nlDate(last.end_date)}</div>${r ? `<div style="display:flex;align-items:baseline;gap:14px;margin-top:8px"><span class="huge" style="font-size:32px">${best.rank}e</span><div>${rlink(r.id, r.name, r.nation)}<div class="muted">beste renner${gc ? ' (klassement)' : ''}</div></div></div>` : '<p>Geen renner aangekomen.</p>'}
        ${(() => { const up = s.db.prepare('SELECT u.rider_id, u.points FROM uci_points u WHERE u.race_id = ? AND u.team_id = ? ORDER BY u.points DESC').all(last.id, t.id) as any[]; const tot = up.reduce((a, x) => a + x.points, 0);
          return `<p><b class="${tot ? 'ok' : 'muted'}">+${tot} UCI-punten</b>${up.length ? ` <span class="muted" style="font-size:12px">(${up.map(x => `${esc(s.riders.get(x.rider_id)?.short ?? '')} ${x.points}`).join(', ')})</span>` : ''}</p>`; })()}
        <p><a href="/spel/koers/${esc(last.id)}">Verslag en uitslag →</a></p>`;
    }
    const msgs = s.db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 8').all() as any[];
    const news = gazzetta(s, 8);
    const goals: Goal[] = k?.goals ?? [];
    return `<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap"><h1 style="margin-bottom:6px">Buongiorno, ${esc(gameKey(s, 'manager') ?? 'manager')}</h1></div>
    <div class="dash">
      <div class="card c7"><h3>Seizoen ${s.date.slice(0, 4)}</h3>
        <div class="kpis"><div><b style="color:var(--gold)">${pts}</b><span class="muted">UCI-punten</span></div><div><b>${itaPos}e</b><span class="muted">in Italië (CT)</span></div><div><b>${wins}</b><span class="muted">overwinningen</span></div><div><b style="color:${balance(s.db) < 0 ? '#ff7a7a' : 'inherit'}"><a href="/spel/financien" style="color:inherit;text-decoration:none">${eur(balance(s.db))}</a></b><span class="muted">in kas</span></div><div><b><a href="/spel/bestuur#aanzien" style="color:inherit;text-decoration:none">${reputation(s).score}</a></b><span class="muted">aanzien</span></div><div><b>${(s.db.prepare("SELECT count(*) n FROM entries WHERE team_id = ?").get(t.id) as any).n}</b><span class="muted">koersen</span></div></div></div>
      <div class="card c5"><h3>Actie nodig</h3>${decisions.length ? decisions.slice(0, 4).map(d => `<div class="act"><div><div class="t">${esc(d.title)}</div><small>${d.kind === 'selectie' ? 'start' : 'reageren vóór'} ${nlDate(d.due)}</small></div>
        <a class="btn" href="${d.kind === 'bestuur' ? '/spel/bestuur' : d.kind === 'uitnodiging' ? '/spel/postvak' : d.kind === 'sponsor' ? '/spel/sponsors#aanbod' : d.kind === 'renner' ? `/spel/renner/${esc(d.raceId)}?tab=contract` : '/spel/selectie/' + esc(d.raceId)}">${d.kind === 'selectie' ? 'Kies selectie' : 'Bekijk'}</a></div>`).join('') : '<p class="muted">Niets dringends. Meld je via de <a href="/spel/kalender">kalender</a> aan voor koersen.</p>'}</div>
      <div class="card c4"><h3>Volgende koers <a href="/spel/kalender">kalender →</a></h3>${next ? `<div style="font-size:18px;font-weight:700"><a href="/spel/koers/${esc(next.id)}" style="color:var(--txt)">${flag(next.country)} ${esc(next.name)}</a></div>
        <div class="muted">${esc(next.class)} · ${range(next.start_date, next.end_date)}${(() => { if (!s.entries.get(next.id)?.size) return ''; const q = quality(s, next.id); const pct = qualityPercentile(s, next.id); return ` · veld ${q.expected ? '±' : ''}${q.score}${pct != null ? ` (sterker dan ${pct}% van de ${esc(next.class)}-koersen)` : ''}`; })()}</div><p>${nextPlan?.by === 'speler' ? `<span class="ok">✓ selectie gekozen</span> · ${esc(TACTICS[nextPlan.tactic as Tactic])}` : '<span class="warn">Nog geen selectie</span>'}</p>
        <a class="btn" href="/spel/selectie/${esc(next.id)}">Selectie en tactiek</a>` : '<p class="muted">Geen koersen ingepland.</p>'}</div>
      <div class="card c4"><h3>Laatste uitslag</h3>${lastHtml}</div>
      <div class="card c4"><h3>Doelen bestuur <a href="/spel/bestuur">details →</a></h3>${goals.map(g => { const p = goalProgress(s, g); const pct = g.type === 'ita_rank' ? (p.done ? 100 : 40) : Math.min(100, 100 * p.value / g.target);
        return `<div class="goal" style="margin-bottom:6px"><div style="font-size:13px;display:flex;justify-content:space-between;gap:8px"><span>${esc(g.label)}</span><span class="muted" style="font-size:12px;white-space:nowrap">${esc(p.text)}</span></div><div class="bar" style="height:5px;margin-top:2px"><i class="${p.done ? 'ok' : ''}" style="width:${pct}%"></i></div></div>`; }).join('')}</div>
      <div class="card c6"><h3>Postvak <a href="/spel/postvak">alles →</a></h3><div class="gzl">${msgs.map(m => `<div class="gzi"><span class="m">${nlDate(m.date)}</span><span>${m.read ? '' : '<span class="tag d">nieuw</span> '}${m.ref && s.specById.has(m.ref) ? `<a href="/spel/koers/${esc(m.ref)}">${esc(m.title)}</a>` : esc(m.title)}</span></div>`).join('') || '<p class="muted">Leeg</p>'}</div></div>
      <div class="card c6 news"><h3>La Gazzetta <a href="/spel/gazzetta">meer →</a></h3><div class="gzl">${news.map(n => `<div class="gzi"><span class="m">${nlDate(n.date)}</span><span>${n.title}</span></div>`).join('') || '<p class="muted">Het seizoen moet nog beginnen.</p>'}</div></div>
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
  app.post('/spel/nieuw-eigen', async c => {
    const f = await c.req.parseBody();
    season?.close(); season = null;
    newGame(SAVE, { manager: String(f.manager || '') || undefined, seed: f.seed ? +f.seed : undefined, own: { name: String(f.ploegnaam || 'Nuova Squadra'), region: String(f.regio || 'lombardia'), color: String(f.kleur || '#2a7de1') } });
    return c.redirect('/spel');
  });
  app.post('/spel/oprichting/:k', c => {
    const s = getSeason(); if (!s || s.phase !== 'oprichting') return c.redirect('/spel');
    acceptFounding(s.db, s.seed, c.req.param('k'));
    reload();
    return c.redirect('/spel?m=' + encodeURIComponent('Ploeg opgericht. Teken nu renners op de transfermarkt: minimaal 8 vóór 31 januari.'));
  });
  app.post('/spel/mgrcontract', async c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    s.db.exec('BEGIN'); answerManagerOffer(s, f.ja === '1'); s.db.exec('COMMIT');
    return c.redirect(f.ja === '1' ? '/spel/bestuur?m=' + encodeURIComponent('Contract getekend.') : '/spel');
  });
  app.post('/spel/aanbod/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    if (jobReason(s)) { s.db.exec('BEGIN'); takeJob(s, +c.req.param('id')); s.db.exec('COMMIT'); return c.redirect('/spel'); }
    acceptOffer(s.db, +c.req.param('id'));
    reload();
    return c.redirect('/spel');
  });

  app.post('/spel/door', async c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    let msg = '';
    const why = (r: { reason: string | null }) => {
      const x = r.reason ?? '';
      if (x.startsWith('selectie:')) return `Gestopt: kies je selectie voor ${s.specById.get(x.slice(9))!.race.name}.`;
      if (x.startsWith('uitnodiging:')) return `Gestopt: vandaag is de laatste dag om te reageren op de uitnodiging voor ${s.specById.get(x.slice(12))!.race.name}.`;
      if (x.startsWith('sponsor:')) { const o = s.db.prepare('SELECT brand FROM sponsors WHERE id = ?').get(+x.slice(8)) as any; return `Gestopt: vandaag is de laatste dag om te reageren op het sponsoraanbod van ${o?.brand ?? '?'}.`; }
      if (x === 'uitslag') return 'Je ploeg heeft gekoerst – bekijk de uitslag.';
      if (x === 'banen') return 'Kies je nieuwe ploeg.';
      if (x.startsWith('melding:')) return 'Gestopt: ' + x.slice(8);
      if (x.startsWith('etappe:')) return `ETAPPE:${x.slice(7)}`;
      return '';
    };
    if (f.modus === 'beslissing') msg = why(s.advance(addDays(s.date, 6), true));   // v0.13.3: hooguit een week
    else {
      let until = f.tot ? String(f.tot) : addDays(s.date, +(f.dagen ?? 1) - 1);
      if (until >= s.date) msg = why(s.advance(until, true, true));   // ook week/maand/einde stoppen bij een deadline
    }
    if (msg.startsWith('ETAPPE:')) return c.redirect('/spel/etappe/' + encodeURIComponent(msg.slice(7)));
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
      <td style="white-space:normal"><a class="msg" href="/spel/bericht/${m.id}">${esc(m.title)}</a>${msgButton(s, m)}<div class="muted">${esc(m.body)}</div></td></tr>`).join('')}</table>`, c.req.query('m') ?? ''));
  });
  app.post('/spel/aanbod-intrekken/:id', c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    withdrawOffer(s, +c.req.param('id'));
    return c.redirect(`/spel/renner/${c.req.param('id')}?tab=contract&m=${encodeURIComponent('Aanbod ingetrokken.')}`);
  });
  app.post('/spel/bod/:id', async c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const f = await c.req.parseBody();
    const err = answerBid(s, +c.req.param('id'), f.verkoop === '1');
    const terug = String(f.terug ?? '').startsWith('/spel/') ? String(f.terug) : '/spel/postvak';
    return c.redirect(terug + (terug.includes('?') ? '&' : '?') + 'm=' + encodeURIComponent(err ? `Niet gelukt: ${err}` : f.verkoop === '1' ? 'Verkocht: de afkoopsom staat in je kas.' : 'Bod geweigerd.'));
  });
  app.post('/spel/verlengen/:id', async c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const f = await c.req.parseBody(); const id = +c.req.param('id');
    const res = offerExtension(s, id, Math.round(+f.salaris || 0), +f.tm || NY(), parseClause(f.clausule));
    return c.redirect(`/spel/renner/${id}?tab=contract&m=${encodeURIComponent(res.msg)}`);
  });
  app.post('/spel/focus/:id', async c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const id = +c.req.param('id'); const f = await c.req.parseBody();
    if (s.riders.get(id)?.teamId === s.focus) setFocus(s, id, String(f.focus));
    return c.redirect(`/spel/renner/${id}?m=${encodeURIComponent('Trainingsfocus opgeslagen.')}`);
  });
  app.get('/spel/bericht/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const m = s.db.prepare('SELECT * FROM messages WHERE id = ?').get(+c.req.param('id')) as any;
    if (!m) return c.redirect('/spel/postvak');
    s.db.prepare('UPDATE messages SET read = 1 WHERE id = ?').run(m.id);
    const ref = String(m.ref ?? '');
    const actions: string[] = [];
    if (ref && s.specById.has(ref)) {
      const req = s.db.prepare('SELECT * FROM player_requests WHERE race_id = ?').get(ref) as any;
      if (req?.status === 'uitgenodigd' && req.deadline >= s.date) actions.push(`<form method="post" action="/spel/uitnodiging/${esc(ref)}" style="display:flex;gap:8px"><input type="hidden" name="terug" value="/spel/bericht/${m.id}"><button class="cta" name="ja" value="1">Uitnodiging accepteren</button><button name="ja" value="0" style="background:transparent;border:1px solid var(--acc);color:var(--acc)">Afwijzen</button></form>`);
      else if (req && m.kind === 'uitnodiging') actions.push(reqLabel(req));
      actions.push(`<a class="btn alt" href="/spel/koers/${encodeURIComponent(ref)}">Naar de koers →</a>`);
    }
    if (ref.startsWith('sponsor:')) {
      const o = s.db.prepare('SELECT * FROM sponsors WHERE id = ?').get(+ref.slice(8)) as any;
      if (o?.status === 'aanbod' && o.expires >= s.date) {
        const bo = buyoutCost(s, o.slot);
        actions.push(`<form method="post" action="/spel/sponsor/${o.id}" style="display:flex;gap:8px;align-items:center"${bo.cost ? ` onsubmit="return event.submitter.value!=='ja'||confirm('Contract met ${esc(bo.current.brand)} opzeggen kost ${eur(bo.cost)}. Doorgaan?')"` : ''}><button class="cta" name="a" value="ja">Tekenen</button><button name="a" value="nee" style="background:transparent;border:1px solid var(--acc);color:var(--acc)">Afwijzen</button>${bo.cost ? `<span class="warn">Opzeggen ${esc(bo.current.brand)}: ${eur(bo.cost)}</span>` : ''}</form>`);
        if (o.advice) actions.push(`<span class="muted">Advies: ${esc(o.advice)}</span>`);
      } else if (o) actions.push(`<span class="pill no">${esc(o.status)}</span>`);
      actions.push(`<a class="btn alt" href="/spel/sponsors#aanbod">Naar de aanbiedingen →</a>`);
    } else if (m.kind === 'sponsor') actions.push(`<a class="btn alt" href="/spel/sponsors#aanbod">Naar de aanbiedingen →</a>`);
    if (ref.startsWith('bod:')) {
      const b = s.db.prepare('SELECT * FROM transfer_bids WHERE id = ?').get(+ref.slice(4)) as any;
      if (b?.status === 'open') actions.push(`<form method="post" action="/spel/bod/${b.id}" style="display:flex;gap:8px"><input type="hidden" name="terug" value="/spel/bericht/${m.id}"><button class="cta" name="verkoop" value="1">Verkopen voor ${eur(b.fee)}${b.direct ? ' (vertrekt meteen)' : ''}</button><button name="verkoop" value="0" style="background:transparent;border:1px solid var(--acc);color:var(--acc)">Weigeren</button></form>`);
      if (b?.status === 'open') { const ad = sellAdvice(s, b); if (ad) actions.push(`<span class="muted">💬 ${esc(ad.who)}: ${esc(ad.text)}</span>`); }
      else if (b) actions.push(`<span class="pill ${b.status === 'verkocht' ? 'start' : 'no'}">${esc(b.status)}</span>`);
      if (b) actions.push(`<a class="btn alt" href="/spel/renner/${b.rider_id}?tab=contract">Naar de renner →</a>`);
    }
    if (ref.startsWith('renner:')) actions.push(`<a class="btn alt" href="/spel/renner/${esc(ref.slice(7))}">Naar de renner →</a>`);
    if (ref.startsWith('rapport:')) actions.push(`<a class="btn" href="/spel/maandrapport/${esc(ref.slice(8))}">📋 Lees het rapport →</a>`);
    if (ref === 'staf') actions.push(`<a class="btn alt" href="/spel/staf">Naar de staf →</a>`);
    if (ref === 'mgrcontract' && managerOffer(s)) actions.push(`<form method="post" action="/spel/mgrcontract" style="display:flex;gap:8px"><button class="cta" name="ja" value="1">Tekenen</button><button name="ja" value="0" style="background:transparent;border:1px solid var(--acc);color:var(--acc)" onclick="return confirm('Weggaan? Je krijgt dan aanbiedingen van andere ploegen en stapt meteen over.')">Weggaan</button></form>`);
    if (ref === 'banen' && s.phase === 'aanbod') actions.push(`<a class="btn" href="/spel">Kies je nieuwe ploeg →</a>`);
    if (ref.startsWith('rapport-jaar:')) actions.push(`<a class="btn alt" href="/spel/rapport?jaar=${esc(ref.slice(13))}">Seizoensrapport ${esc(ref.slice(13))} →</a>`);
    if (ref === 'transfermarkt') actions.push(`<a class="btn alt" href="/spel/scouting#markt">Naar de transfermarkt →</a>`);
    if (ref.startsWith('scout:')) actions.push(`<a class="btn alt" href="/spel/scouting#t${esc(ref.slice(6))}">Naar het rapport →</a>`);
    const next = s.db.prepare('SELECT id FROM messages WHERE read = 0 ORDER BY date DESC, id DESC LIMIT 1').get() as any;
    return c.html(gpage(m.title, s, `<p><a href="/spel/postvak">← Postvak</a>${next ? ` · <a href="/spel/bericht/${next.id}">volgend ongelezen bericht →</a>` : ''}</p>
      <div class="card" style="max-width:820px"><div class="muted">${nlDate(m.date)} · ${esc(m.kind)}</div><h1 style="margin:6px 0 12px">${esc(m.title)}</h1>
      <p style="white-space:pre-wrap;font-size:15px">${esc(m.body)}</p>${actions.length ? `<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:16px">${actions.join('')}</div>` : ''}</div>`, c.req.query('m') ?? ''));
  });
  app.post('/spel/postvak/gelezen', c => { const s = getSeason(); s?.db.prepare('UPDATE messages SET read = 1 WHERE read = 0').run(); return c.redirect('/spel/postvak'); });
  app.post('/spel/uitnodiging/:id', async c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    const ok = respondInvitation(s, c.req.param('id'), f.ja === '1');
    const terug = String(f.terug ?? '').startsWith('/spel/') ? String(f.terug) : '/spel/postvak';
    const msg = !ok && f.ja === '1' ? 'Kan niet: je ploeg rijdt dan al een andere koers.' : f.ja === '1' ? 'Uitnodiging geaccepteerd.' : 'Uitnodiging afgewezen.';
    return c.redirect(terug + (terug.includes('?') ? '&' : '?') + 'm=' + encodeURIComponent(msg));
  });

  // ------------------------------------------------ kalender
  const CLASSES = ['1.UWT', '2.UWT', '1.Pro', '2.Pro', '1.1', '2.1', '1.2', '2.2', 'NC'];
  const TERRAIN: [string, string][] = [['vlak', 'Vlak'], ['heuvel', 'Heuvels'], ['berg', 'Bergen'], ['kassei', 'Kasseien'], ['tijdrit', 'Tijdrit']];
  /** Welke terreinsoorten zitten in een koers? */
  const terrainOf = (spec: any) => {
    const t = new Set<string>();
    for (const st of spec.stages) {
      if (st.kind !== 'road') { t.add('tijdrit'); continue; }
      if (st.profile >= 4) t.add('berg'); else if (st.profile >= 2) t.add('heuvel'); else t.add('vlak');
      if ((st.cobbles ?? st.cobbles_km ?? 0) > 0) t.add('kassei');
    }
    return t;
  };
  app.get('/spel/kalender', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const q = c.req.query(); const qa = c.req.queries();
    const toon = s.manual ? (q.toon ?? 'start') : 'alle';
    const onlyMine = toon === 'start', myRaces = toon === 'mijn';
    const komende = q.f === '1' ? q.komende === '1' : true;   // standaard alleen komende koersen
    const maand = q.maand ? +q.maand : 0;
    const klassen = new Set(qa.klasse ?? []);
    const vorm = q.vorm ?? '';
    const terrein = new Set(qa.terrein ?? []);
    const reqs = new Map((s.db.prepare('SELECT * FROM player_requests').all() as any[]).map(r => [r.race_id, r]));
    const rows = s.db.prepare(`SELECT r.*, st.status, w.id wid, w.full_name winner, w.nation wnat FROM races r JOIN race_state st ON st.race_id = r.id LEFT JOIN riders w ON w.id = st.winner_id
      ${q.land ? 'WHERE r.country = ?' : ''} ORDER BY r.start_date, r.class`).all(...(q.land ? [q.land] : [])) as any[];
    let out = '', cur = '';
    const deadline = addDays(s.date, DEADLINE_LEAD);
    const back = encodeURIComponent(c.req.url.replace(/^https?:\/\/[^/]+/, '').replace(/[?&]m=[^&]*/, ''));
    for (const r of rows) {
      const spec = s.specById.get(r.id)!;
      const elig = s.manual ? eligibleFor(s, spec) : true;
      const entered = s.focus && s.entries.get(r.id)?.has(s.focus);
      const req = reqs.get(r.id);
      if (onlyMine && !elig && !entered) continue;
      const myStatus = entered ? 'start' : req && ['aangemeld', 'geaccepteerd', 'ingeschreven'].includes(req.status) ? 'aangemeld' : req?.status === 'uitgenodigd' ? 'uitnodiging' : req && ['afgewezen', 'geweigerd', 'verlopen'].includes(req.status) ? 'nee' : '';
      if (myRaces && !myStatus) continue;
      if (komende && r.end_date < s.date) continue;
      if (maand && +r.start_date.slice(5, 7) !== maand) continue;
      if (klassen.size && !klassen.has(r.class)) continue;
      if (vorm === 'eendags' && r.is_stage_race) continue;
      if (vorm === 'ritten' && !r.is_stage_race) continue;
      if (terrein.size) { const t = terrainOf(spec); if (![...terrein].some(x => t.has(x))) continue; }
      const m = MONTHS[+r.start_date.slice(5, 7) - 1];
      if (m !== cur) { if (cur) out += '</table>'; cur = m; out += `<h2>${m}</h2><table class="compact"><tr><th>Datum</th><th>Koers</th><th>Klasse</th><th>Terrein</th><th class="num" title="Startlijstkwaliteit (UCI-punten van de sterkste starters). Verwacht zodra de deelnemers bekend zijn, 21 dagen voor de start.">Veld</th>${s.manual ? '<th class="num" title="Geschatte kosten voor reizen en verblijf met een volledige selectie">Reis &amp; verblijf</th>' : ''}<th>Status</th><th>${s.manual ? 'Jouw ploeg' : 'Winnaar'}</th></tr>`; }
      let action = '';
      if (s.manual) {
        if (entered) action = r.status === 'verreden' ? '<span class="pill done" title="Je ploeg heeft deze koers gereden">✓ gereden</span>' : `<span class="pill start" title="Je ploeg staat aan de start">✓ AAN DE START</span> <a href="/spel/selectie/${esc(r.id)}" title="Kies renners en tactiek">selectie</a>`;
        else if (req?.status === 'uitgenodigd' && req.deadline >= s.date) action = `<form method="post" action="/spel/uitnodiging/${esc(r.id)}" style="display:inline-flex;gap:6px;align-items:center"><input type="hidden" name="terug" value="${decodeURIComponent(back)}"><span class="pill inv" title="Reageer uiterlijk ${nlDate(req.deadline)}">✉️ uitnodiging</span><button name="ja" value="1" style="padding:2px 10px">Accepteren</button><button name="ja" value="0" style="padding:2px 10px;background:transparent;border:1px solid var(--acc);color:var(--acc)">Afwijzen</button></form>`;
        else if (req) action = `${reqLabel(req)}${req.status === 'aangemeld' ? ` <form method="post" action="/spel/afmelden/${esc(r.id)}" style="display:inline"><button title="${req.kind === 'wildcard' ? 'Wildcardaanvraag intrekken' : 'Afmelden'}" style="padding:2px 8px;background:transparent;color:var(--mut);border:1px solid var(--line)">intrekken</button></form>` : ''}`;
        else if (elig && r.start_date > deadline && r.status === 'gepland') action = `<form method="post" action="/spel/aanmelden/${esc(r.id)}" style="display:inline"><button style="padding:3px 10px">${needsInvite(spec) ? 'Wildcard aanvragen' : 'Aanmelden'}</button></form>`;
        if (r.wid) action += ` <span class="muted">· ${esc(r.winner)}</span>`;
      } else action = r.wid ? rlink(r.wid, r.winner, r.wnat) : '';
      const terr = [...terrainOf(spec)].map(t => ({ vlak: '▬', heuvel: '⌒', berg: '▲', kassei: '▦', tijdrit: '⏱' } as any)[t]).join(' ');
      let cost = '';
      if (s.manual) { const tp = travelPlan(s, spec, fieldSize(r.class, r.id, !!r.is_stage_race).perTeam || 6); cost = `<td class="num" data-v="${tp.total}" title="${tp.mode === 'weg' ? 'Over de weg' : tp.mode === 'vlucht' ? 'Vliegen' : 'Intercontinentaal (jetlag, 2 reisdagen vooraf)'}, ± ${tp.distance} km">${eur(tp.total)}${tp.mode === 'intercontinentaal' ? ' ✈' : ''}</td>`; }
      out += `<tr class="${myStatus ? 'my-' + myStatus : ''}"><td>${range(r.start_date, r.end_date)}</td><td>${flag(r.country)} <a href="/spel/koers/${esc(r.id)}">${esc(r.name)}</a></td><td>${esc(r.class)}</td><td title="▬ vlak · ⌒ heuvels · ▲ bergen · ▦ kasseien · ⏱ tijdrit">${terr}</td>${veldCell(s, r.id, r.status)}${cost}<td>${STATUS[r.status]}</td><td>${action}</td></tr>`;
    }
    const ms = (name: string, label: string, opts: [string, string][], sel: Set<string>) => `<details class="ms"><summary>${label}${sel.size ? ` <b>(${sel.size})</b>` : ': alle'}</summary><div class="msbox">${opts.map(([k, l]) => `<label><input type="checkbox" name="${name}" value="${k}"${sel.has(k) ? ' checked' : ''}> ${l}</label>`).join('')}</div></details>`;
    const KTYPES: [string, string][] = [['1.UWT', 'WorldTour – eendags'], ['2.UWT', 'WorldTour – ritten'], ['1.Pro', '.Pro – eendags'], ['2.Pro', '.Pro – ritten'], ['1.1', '.1 – eendags'], ['2.1', '.1 – ritten'], ['1.2', '.2 – eendags'], ['2.2', '.2 – ritten'], ['NC', 'Nationale kampioenschappen']];
    const chips = (name: string, opts: [string, string][], sel: Set<string>) => opts.map(([k, l]) => `<label class="chip"><input type="checkbox" name="${name}" value="${k}"${sel.has(k) ? ' checked' : ''}> ${l}</label>`).join('');
    const active = q.f === '1' && (q.toon !== 'start' || !komende || q.maand || q.land || klassen.size || vorm || terrein.size);
    void chips;
    return c.html(gpage('Kalender', s, `<h1>Kalender ${Y()}</h1>
    ${s.manual ? `<p class="muted">Meld je aan voor .1- en .2-koersen tot ${DEADLINE_LEAD} dagen voor de start. Voor .Pro-koersen heb je een uitnodiging (wildcard) nodig. Continental-ploegen rijden één koers tegelijk, en na een verre reis heb je reisdagen nodig. <a href="/spel/programma">Voorgesteld programma →</a></p>` : ''}
    <form class="f filterbar" id="kalf"><input type="hidden" name="f" value="1">${s.manual ? `<label>Toon <select name="toon">${[['mijn', 'Mijn koersen'], ['start', 'Waar ik mag starten'], ['alle', 'Alle koersen']].map(([k, l]) => `<option value="${k}"${toon === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
      <label class="chip"><input type="checkbox" name="komende" value="1"${komende ? ' checked' : ''}> alleen komende koersen</label>
      <label>Maand <select name="maand"><option value="">alle</option>${MONTHS.map((m, i) => `<option value="${i + 1}"${maand === i + 1 ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>Land <input name="land" placeholder="bv. it" size="5" value="${esc(q.land)}"></label>
      ${ms('klasse', 'Koerstype', KTYPES, klassen)}
      ${ms('terrein', 'Terrein', TERRAIN, terrein)}
      ${active ? '<a href="/spel/kalender">filters wissen</a>' : ''}</form>
    <script>(()=>{const f=document.getElementById('kalf');let dirty=false;
      f.addEventListener('change',e=>{if(e.target.closest('.ms')){dirty=true;return;}f.submit();});
      f.querySelectorAll('.ms').forEach(d=>d.addEventListener('toggle',()=>{if(!d.open&&dirty)f.submit();}));
      document.addEventListener('click',e=>{f.querySelectorAll('.ms[open]').forEach(d=>{if(!d.contains(e.target))d.open=false;});});})();</script>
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
      const ok = canRideFor(s, id, spec);
      return { r, st, fit: s.fit(id, spec), avail: s.available(id, race.start_date) && ok, why: ok ? '' : isStagiaire(s, id) ? '🎓 stagiaire: alleen .1/.2' : '🎓 op stage elders', form: s.form(id, race.start_date) };
    }).sort((a, b) => b.fit - a.fit);
    const advice = new Set<number>(s.selectRiders(spec, s.focus!, n, rngOf(hashSeed(`${s.seed}-advies-${race.id}-${s.date}`))));   // voorstel ploegleider: geschiktheid, vorm, vermoeidheid, koersdagen, doelen
    const chosen = new Set<number>(plan?.by === 'speler' ? plan.riders : [...advice]);
    const adviceRoles = autoRoles(s, spec, [...advice]);
    const curRoles: Record<number, string> = plan?.by === 'speler' && plan.roles && Object.keys(plan.roles).length ? plan.roles : adviceRoles;
    const stages = spec.stages.map(st => st.kind === 'road' ? `p${st.profile}` : st.kind).join(' ');
    const flat = spec.flatStages >= Math.max(1, spec.stages.length * 0.3), climb = spec.stages.some(st => st.kind === 'road' && st.profile >= 4);
    const oneKind = spec.stages.length === 1 ? spec.stages[0].kind : 'road';
    const isTT = oneKind === 'itt' || oneKind === 'prologue', isTTT = oneKind === 'ttt';
    const roleSel = (id: number, avail: boolean) => isTT || isTTT ? '<span class="muted">–</span>' : `<select name="rol_${id}" class="rol" ${avail ? '' : 'disabled'}>${Object.entries(ROLES).map(([k, l]) => `<option value="${k}"${(curRoles[id] ?? 'knecht') === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    const tacList: Tactic[] = isTTT ? ['veilig', 'volbak'] : TEAM_TACTICS;
    const tac = plan?.by === 'speler' && tacList.includes(plan.tactic) ? plan.tactic : isTTT ? 'veilig' : flat && Object.values(adviceRoles).includes('sprinter') ? 'controle' : 'auto';
    const flags = new Map((s.db.prepare('SELECT * FROM rider_flags WHERE race_id = ?').all(race.id) as any[]).map(x => [x.rider_id, x]));
    const multi = spec.stages.length > 1;
    const sp = multi ? getStagePlan(s, spec, curRoles) : [];
    const roleRows = rows.map(({ r, avail }) => `<tr data-rid="${r.id}" class="rrow"><td>${rlink(r.id, r.name, r.nation)}</td><td>${roleSel(r.id, avail)}</td>
      ${multi ? '' : `<td>${isTTT ? '<span class="muted">–</span>' : `<label title="Een knecht, lead-out of vluchter stapt af als zijn werk gedaan is (als hij niet vooraan zit): geen uitslag, wel minder vermoeid"><input type="checkbox" name="quit_${r.id}" ${flags.get(r.id)?.quit ? 'checked' : ''}> mag afstappen na zijn werk</label>`}</td>`}
      ${multi ? `<td><select name="leave_${r.id}"><option value="">rijdt uit</option>${spec.stages.slice(0, -1).map((_, i) => `<option value="${i + 1}"${flags.get(r.id)?.leave_after === i + 1 ? ' selected' : ''}>na etappe ${i + 1}</option>`).join('')}</select></td>` : ''}
      <td class="num">${Math.round(r.r.sprint)}</td><td class="num">${Math.round(r.r.leadout)}</td><td class="num">${Math.round(Math.max(r.r.mountain, r.r.hill))}</td><td class="num">${Math.round(r.r.flat)}</td></tr>`).join('');
    const stageTab = multi ? `<p class="muted">Per etappe de tactiek en het doel van de dag. Rollen wijzig je hier alleen als uitzondering (bv. een knecht die vandaag in de vlucht mag). De ploegleider heeft het ingevuld op basis van het parcours; tijdens de koers stopt de klok elke avond, dan kun je de volgende etappe nog aanpassen.</p>
      <table class="stplan"><tr><th>Etappe</th><th>Datum</th><th>Parcours</th><th>Tactiek</th><th>Rijden voor</th><th>Uitzondering</th></tr>
      ${spec.stages.map((st, i) => { const row = sp[i]; const tt = st.kind === 'itt' || st.kind === 'prologue';
        return `<tr><td>${i + 1}</td><td>${nlDate(s.stageDate(spec, i))}</td><td>${PROF(st)}${st.distance ? ` <span class="muted">${Math.round(st.distance)} km</span>` : ''}</td>
          ${tt ? '<td colspan="3" class="muted">tijdrit – geen tactiek</td>' : `<td><select name="t_${i}">${(st.kind === 'ttt' ? ['veilig', 'volbak'] : TEAM_TACTICS).map(k => `<option value="${k}"${row.tactic === k ? ' selected' : ''}>${esc(TACTICS[k as Tactic])}</option>`).join('')}</select></td>
          <td>${st.kind === 'ttt' ? '' : `<select name="f_${i}">${Object.entries(STAGE_FOCUS).map(([k, l]) => `<option value="${k}"${row.focus === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`}</td>
          <td>${st.kind === 'ttt' ? '' : `<select name="sr_${i}" class="srsel"><option value="">–</option>${rows.map(({ r }) => `<option value="${r.id}"${row.special_rider === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select> <select name="ro_${i}"><option value="">–</option>${Object.entries(ROLES).map(([k, l]) => `<option value="${k}"${row.special_role === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`}</td>`}</tr>`; }).join('')}</table>` : '';
    return c.html(gpage('Selectie', s, `<h1>${flag(race.country)} ${esc(race.name)} – selectie en tactiek</h1>
    <div class="sub">${esc(race.class)} · ${range(race.start_date, race.end_date)} · ${spec.stages.length} ${multi ? 'ritten' : 'koersdag'} (${esc(stages)}) · <a href="/spel/koers/${esc(race.id)}#parcours">parcours</a> · max. ${n} renners per ploeg (min. 4)</div>
    ${!entered ? '<p class="warn">Je ploeg staat (nog) niet aan de start van deze koers. Je kunt alvast een selectie voorbereiden.</p>' : ''}
    ${done ? '<p class="warn">Deze koers is al verreden.</p>' : ''}
    <form method="post" action="/spel/selectie/${esc(race.id)}" id="self">
    <div class="filterbar" style="position:sticky;top:var(--hh,62px);z-index:5;background:var(--bg)"><span id="cnt" class="pill"></span><span id="rsum" class="muted" style="font-size:12px"></span><span style="margin-left:auto"></span><button class="cta" ${done ? 'disabled' : ''}>Alles opslaan</button> <a class="btn alt" href="/spel">Terug</a></div>
    <div id="warn" class="card" style="margin:0 0 12px;display:none"></div>
    <div class="tabs" data-default="selectie"><a href="#selectie" data-tab="selectie">1. Selectie</a><a href="#plan" data-tab="plan">2. Plan</a>${isTT ? '' : '<a href="#rollen" data-tab="rollen">3. Rollen</a>'}${multi ? '<a href="#etappes" data-tab="etappes">4. Etappes</a>' : ''}</div>
    <section class="tab" id="tab-selectie">
    <table><tr><th class="chk">Mee</th><th>Renner</th><th title="Voorstel van je ploegleider (houdt rekening met geschiktheid, vorm, vermoeidheid, koersdagen en doelkoersen)">Advies</th><th class="num">Geschikt</th><th class="num">Gem</th><th class="num">Vorm</th><th class="num">Verm.</th><th class="num">Dagen</th><th>Status</th></tr>
    ${rows.map(({ r, st, fit, avail, why, form }) => `<tr class="${avail ? '' : 'na'}"><td class="chk"><input type="checkbox" name="r" value="${r.id}" ${chosen.has(r.id) ? 'checked' : ''} ${avail ? '' : 'disabled'}></td>
      <td>${rlink(r.id, r.name, r.nation)} <span class="muted">${r.age}</span></td><td title="${advice.has(r.id) ? 'De ploegleider zou deze renner meenemen als ' + (ROLES[adviceRoles[r.id]] ?? '').toLowerCase() : ''}">${advice.has(r.id) ? `<span class="ok">✓</span> <span class="muted" style="font-size:11px">${ROLES[adviceRoles[r.id]] ?? ''}</span>` : ''}${st.peaks.some(p => p.race === race.id) ? ' 🎯' : ''}</td>
      <td class="num"><b>${fit.toFixed(0)}</b></td><td class="num">${r.avg}</td><td class="num">${Math.round(form * 100)}</td>
      <td class="num">${Math.round(st.fatigue * 100)}%</td><td class="num">${st.race_days}/${st.target_days}</td>
      <td class="muted">${why ? why : st.injury_until && st.injury_until > race.start_date ? '🚑 ' + esc(st.injury) : !avail ? (st.fatigue >= 0.85 ? 'uitgeput' : 'in koers / rust') : ''}</td></tr>`).join('')}</table>
    <p class="muted" style="font-size:12px">Renners boven 85% vermoeidheid kunnen niet starten. Geschikt: hoe goed de renner bij dit parcours past (0–99). Vorm 100 = normaal. Daarna: kies bij 2. Plan het doel; dat vult de rollen in.</p></section>
    <section class="tab" id="tab-plan">
    ${isTT ? '<p><b>Tijdrit:</b> iedereen rijdt voor zichzelf; rollen en tactiek zijn niet van toepassing.</p><input type="hidden" name="tactiek" value="auto" id="tac">' : `
    ${isTTT ? '<p><b>Ploegentijdrit:</b> kies alleen het tempo.</p>' : `<h3>Doel van de ploeg</h3><div class="filterbar" style="flex-wrap:wrap"><button type="button" data-p="advies">Voorstel ploegleider</button><button type="button" data-p="kopman">Rijden voor de kopman</button><button type="button" data-p="sprint">Rijden voor de sprint</button><button type="button" data-p="vlucht">Alles voor de vroege vlucht</button><button type="button" data-p="punten">Alles voor de punten</button></div>
    <p class="muted" style="font-size:12px">Een doel vult de rollen en de tactiek in; bij 3. Rollen kun je per renner bijsturen.</p>`}
    <h3>${isTTT ? 'Tempo' : multi ? 'Standaard ploegtactiek' : 'Ploegtactiek'}</h3><select name="tactiek" id="tac">${tacList.map(k => `<option value="${k}" ${tac === k ? 'selected' : ''}>${esc(TACTICS[k])}</option>`).join('')}</select>${multi ? ' <span class="muted">Per etappe aanpassen bij 4. Etappes.</span>' : ''}
    <ul class="list muted" style="font-size:13px;margin-top:10px">
      <li><b>Kopman</b> (max. 2): de ploeg rijdt voor hem; hij krijgt steun van de knechten die nog bij hem zitten.</li>
      <li><b>Sprinter</b> (max. 1): wordt afgezet door de lead-outs (en knechten) die nog in de groep zitten. Alleen zit hij vaak slecht.</li>
      <li><b>Lead-out</b>: zet de sprinter af en sprint zelf niet. <b>Knecht</b>: werkt voor de kopman (positie, wind, bidons, tempo) en helpt jagen; zelf wordt hij wat lager geklasseerd en meer vermoeid.</li>
      <li><b>Vroege vlucht</b>: probeert mee te gaan in de vlucht (exposure, soms een verrassing). <b>Vrije rol</b>: rijdt zijn eigen koers en sprint voor zichzelf.</li></ul>`}
    </section>
    ${isTT ? '' : `<section class="tab" id="tab-rollen"><table><tr><th>Renner</th><th>Rol</th>${multi ? '<th>Verlaat de koers</th>' : '<th>Afstappen</th>'}<th class="num">Sprint</th><th class="num">Lead-out</th><th class="num">Klim</th><th class="num">Vlak</th></tr>${roleRows}</table>
      <p class="muted" style="font-size:12px">Alleen de geselecteerde renners staan hier. ${multi ? '"Verlaat de koers": de renner stapt na die etappe uit (bv. een sprinter na de vlakke ritten); hij telt daarna niet meer mee als helper.' : '"Mag afstappen na zijn werk": geldt voor knechten, lead-outs en vluchters die niet vooraan zitten; ze krijgen geen uitslag maar zijn ongeveer de helft minder vermoeid.'}</p></section>`}
    ${multi ? `<section class="tab" id="tab-etappes">${stageTab}</section>` : ''}
    </form>
    <script>(()=>{const D=${JSON.stringify(Object.fromEntries(rows.map(x => [x.r.id, { n: x.r.name, f: Math.round(x.fit), sp: Math.round(x.r.r.sprint), lo: Math.round(x.r.r.leadout), mo: Math.round(Math.max(x.r.r.mountain, x.r.r.hill)), fl: Math.round(x.r.r.flat) }])))};
      const ADV=${JSON.stringify(adviceRoles)}, flat=${flat}, climb=${climb}, max=${n}, oneday=${spec.stages.length === 1};
      const f=document.getElementById('self'), cbs=[...f.querySelectorAll('input[name=r]')], rol=id=>f.querySelector('select[name=rol_'+id+']');
      const checked=()=>cbs.filter(c=>c.checked).map(c=>+c.value);
      function preset(p){if(!rol(cbs[0].value))return;
        if(p==='advies'){cbs.forEach(c=>{if(!c.disabled)c.checked=c.value in ADV;});Object.entries(ADV).forEach(([id,r])=>{const s=rol(id);if(s)s.value=r;});document.getElementById('tac').value=Object.values(ADV).includes('sprinter')&&flat?'controle':'auto';upd();return;}
        const ids=checked();if(!ids.length)return;
        if(p==='punten'){ids.forEach(id=>rol(id).value='vrij');document.getElementById('tac').value='auto';upd();return;}
        if(p==='vlucht'){ids.forEach(id=>rol(id).value='vrij');[...ids].sort((a,b)=>(D[b].fl+D[b].mo)-(D[a].fl+D[a].mo)).slice(0,Math.min(3,ids.length-1)).forEach(id=>rol(id).value='vlucht');document.getElementById('tac').value='vlucht';upd();return;}
        ids.forEach(id=>rol(id).value='knecht');
        const byF=[...ids].sort((a,b)=>D[b].f-D[a].f), byS=[...ids].sort((a,b)=>D[b].sp-D[a].sp);
        if(p==='kopman'){rol(byF[0]).value='kopman';const rest=ids.filter(i=>i!==byF[0]);if(rest.length>=3)rol(rest.sort((a,b)=>D[a].f-D[b].f)[0]).value='vlucht';document.getElementById('tac').value='controle';}
        if(p==='sprint'){const sp=byS[0];rol(sp).value='sprinter';const los=ids.filter(i=>i!==sp).sort((a,b)=>D[b].lo-D[a].lo).slice(0,ids.length>=6?2:1);los.forEach(i=>rol(i).value='leadout');if(!oneday){const k=byF.find(i=>i!==sp&&!los.includes(i));if(k)rol(k).value='kopman';}document.getElementById('tac').value='controle';}
        upd();}
      f.querySelectorAll('[data-p]').forEach(b=>b.addEventListener('click',()=>preset(b.dataset.p)));
      function upd(){const ids=checked();document.querySelectorAll('tr.rrow').forEach(tr=>tr.style.display=ids.includes(+tr.dataset.rid)?'':'none');const R=Object.fromEntries(ids.map(id=>[id,rol(id)?rol(id).value:'vrij']));const of=r=>ids.filter(i=>R[i]===r);
        const rs=document.getElementById('rsum');if(rs&&rol(cbs[0].value)){const L={kopman:'kopman',sprinter:'sprinter',leadout:'lead-out',knecht:'knecht',vlucht:'vlucht',vrij:'vrij'};rs.textContent=Object.keys(L).map(k=>of(k).length?of(k).length+'× '+L[k]:'').filter(Boolean).join(' · ');}
        const cnt=document.getElementById('cnt');cnt.textContent=ids.length+' van max. '+max+' renners';cnt.className='pill '+(ids.length>max||ids.length<4?'inv':'start');
        const w=[];
        if(ids.length>max)w.push('Te veel renners: de organisatie laat er maximaal '+max+' per ploeg toe.');
        else if(ids.length<4)w.push('Kies minstens 4 renners.');
        else if(ids.length<max)w.push('Je neemt '+ids.length+' van de '+max+' renners mee: minder steun voor je kopman en minder kracht om een vlucht terug te halen.');
        if(of('kopman').length>2)w.push('Maximaal 2 kopmannen.');if(of('sprinter').length>1)w.push('Maximaal 1 sprinter.');
        const kn=of('knecht').length+of('leadout').length*0.5;
        if(!rol(cbs[0].value)){const el=document.getElementById('warn');el.style.display=w.length?'block':'none';el.innerHTML='<h3>Let op</h3><ul class="list">'+w.map(x=>'<li>⚠️ '+x+'</li>').join('')+'</ul>';return;}
        of('kopman').forEach(k=>{if(kn<1)w.push('Kopman '+D[k].n+' heeft geen knechten: hij krijgt nauwelijks steun.');else if(climb&&of('knecht').filter(i=>D[i].mo>=55).length<2)w.push('Kopman '+D[k].n+' heeft weinig klimmende knechten (minder dan 2 met berg/heuvel 55+).');});
        if(of('leadout').length&&!of('sprinter').length)w.push('Je hebt een lead-out maar geen sprinter.');
        of('sprinter').forEach(sp=>{if(!of('leadout').length&&!of('knecht').some(i=>D[i].lo>=62))w.push(D[sp].n+' heeft geen lead-out (of knecht met lead-out 62+): in de sprint zit hij vaak slecht.');});
        if(document.getElementById('tac')&&document.getElementById('tac').value==='controle'&&of('knecht').concat(of('leadout'),of('vrij')).filter(i=>D[i].fl>=55).length<2)w.push('Koers controleren met weinig rouleurs (vlak 55+): de vlucht terughalen lukt dan vaak niet.');
        const el=document.getElementById('warn');el.style.display=w.length?'block':'none';el.innerHTML='<h3>Let op</h3><ul class="list">'+w.map(x=>'<li>⚠️ '+x+'</li>').join('')+'</ul>';}
      f.addEventListener('change',upd);upd();})();</script>`, c.req.query('m') ?? ''));
  });
  app.post('/spel/selectie/:id', async c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as any[]).concat(f.r ?? []).map(Number);
    const roles: Record<number, string> = {};
    for (const id of ids) roles[id] = String(f[`rol_${id}`] ?? 'knecht');
    const err = savePlan(s, c.req.param('id'), ids, (String(f.tactiek || 'auto')) as Tactic, null, null, roles);
    if (err) return c.redirect(`/spel/selectie/${c.req.param('id')}?m=${encodeURIComponent(err)}`);
    const id = c.req.param('id'); const spec = s.specById.get(id)!;
    s.db.prepare('DELETE FROM rider_flags WHERE race_id = ?').run(id);
    const insF = s.db.prepare('INSERT INTO rider_flags (race_id, rider_id, quit, leave_after) VALUES (?, ?, ?, ?)');
    for (const rid of ids) { const q = f[`quit_${rid}`] ? 1 : 0; const la = f[`leave_${rid}`] ? +f[`leave_${rid}`] : null; if (q || la) insF.run(id, rid, q, la); }
    if (spec.stages.length > 1) spec.stages.forEach((st, i) => {
      if (st.kind === 'itt' || st.kind === 'prologue' || f[`t_${i}`] == null) return;
      const tactic = [...TEAM_TACTICS, 'veilig', 'volbak'].includes(String(f[`t_${i}`]) as any) ? String(f[`t_${i}`]) : 'auto';
      const focus = STAGE_FOCUS[String(f[`f_${i}`])] ? String(f[`f_${i}`]) : 'klassement';
      const sr = f[`sr_${i}`] ? +f[`sr_${i}`] : null, ro = f[`ro_${i}`] && ROLES[String(f[`ro_${i}`])] ? String(f[`ro_${i}`]) : null;
      saveStageRow(s, id, { stage_no: i, tactic, focus, special_rider: sr && ro && ids.includes(sr) ? sr : null, special_role: sr && ro && ids.includes(sr) ? ro : null });
    });
    return c.redirect('/spel?m=' + encodeURIComponent(`Selectie voor ${s.specById.get(c.req.param('id'))!.race.name} opgeslagen.`));
  });

  // ------------------------------------------------ bestuur
  app.get('/spel/maandrapport/:m', c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const row = s.db.prepare('SELECT * FROM monthly_reports WHERE month = ?').get(c.req.param('m')) as any;
    const all = s.db.prepare('SELECT month FROM monthly_reports ORDER BY month').all() as any[];
    if (!row) return c.html(gpage('Maandrapport', s, '<h1>Maandrapport</h1><p class="muted">Dit rapport bestaat (nog) niet. Op de 1e van elke maand komt het rapport over de vorige maand.</p>'));
    return c.html(gpage('Maandrapport', s, monthReportPage(s, JSON.parse(row.data), all.map(x => x.month))));
  });
  app.get('/spel/bestuur', c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const k = contract(s); const b = k.breakdown;
    const t = s.teams.get(s.focus!)!;
    return c.html(gpage('Bestuur', s, `<h1>Bestuur – ${esc(t.name)}</h1><div class="sub">Contract van ${esc(gameKey(s, 'manager') ?? '')} t/m ${k.until} · salaris ${eur(k.salary)}</div>
    ${(() => { const mo = managerOffer(s); return mo ? `<div class="card" style="border-left:4px solid var(--gold);margin-bottom:14px"><h3>Nieuw contract aangeboden</h3><p>Het bestuur wil met je verder: contract t/m <b>${mo.until}</b>, salaris <b>${eur(mo.salary)}</b> per jaar. Teken je niet, dan krijg je aanbiedingen van andere ploegen. Reageer je niet vóór 31 december, dan teken je automatisch.</p>
      <form method="post" action="/spel/mgrcontract" style="display:flex;gap:8px"><button class="cta" name="ja" value="1">Tekenen</button><button name="ja" value="0" style="background:transparent;border:1px solid var(--acc);color:var(--acc)" onclick="return confirm('Weggaan? Je krijgt dan aanbiedingen van andere ploegen en stapt meteen over.')">Weggaan</button></form></div>` : ''; })()}
    ${(() => { const rows = s.db.prepare('SELECT c.*, t.name FROM career c LEFT JOIN teams t ON t.id = c.team_id ORDER BY year').all() as any[]; return rows.length ? `<div class="card compact" style="margin-bottom:12px"><details${rows.length <= 3 ? ' open' : ''}><summary style="cursor:pointer"><b>Jouw carrière</b> <span class="muted">(${rows.length} seizoen${rows.length > 1 ? 'en' : ''})</span></summary><table style="margin-top:6px"><tr><th>Seizoen</th><th>Ploeg</th><th class="num">Doelen</th><th class="num">Tevredenheid</th><th class="num">Aanzien</th><th></th></tr>${rows.map(r => `<tr><td><a href="/spel/rapport?jaar=${r.year}">${r.year}</a></td><td>${esc(r.name ?? r.team_id)}</td><td class="num">${r.goals_done}/${r.goals_total}</td><td class="num">${r.trust}</td><td class="num">${r.rep}</td><td class="muted">${esc(r.note ?? '')}</td></tr>`).join('')}</table></details></div>` : ''; })()}
    <div class="dash"><div class="card c7 compact"><h3>Doelen voor ${Y()}</h3><table>${k.goals.map((g: Goal) => { const p = goalProgress(s, g); return `<tr><td>${p.done ? '✅' : '🎯'} ${esc(g.label)}</td><td class="num muted">${esc(p.text)}</td></tr>`; }).join('')}</table>
      <p class="muted" style="font-size:12px;margin:6px 0 0">Op 12 december beoordeelt het bestuur je op deze doelen (per gehaald doel +4 tevredenheid, per gemist doel −5) en beslist het over je contract.</p></div>
    ${boardCard(s)}
    ${repCard(s)}</div>`, c.req.query('m') ?? ''));
  });

  function repCard(s: Season) {
    const r = reputation(s); const lvl = repLevel(r.score);
    const log = s.db.prepare('SELECT date, score FROM reputation_log ORDER BY date').all() as any[];
    const hist = [...log, { date: s.date, score: r.score }];
    const W = 220, H = 44, xs = (i: number) => 4 + i * (W - 8) / Math.max(1, hist.length - 1), ys = (v: number) => H - 4 - v * (H - 8) / 100;
    const nextAt = lvl === 0 ? 40 : lvl === 1 ? 65 : null;
    const effects = [
      ['Staf', lvl === 2 ? 'alle stafleden willen komen' : lvl === 1 ? 'stafleden tot kwaliteit ±77 willen komen' : 'stafleden tot kwaliteit ±64 willen komen'],
      ['Renners', lvl >= 1 ? 'iets betere vrije renners willen tekenen; eigen talenten blijven iets langer' : 'renners boven gemiddeld ±66 en grote talenten komen niet'],
      ['Sponsors', `aanbiedingen tot ±${Math.min(5, Math.floor(1.6 + r.score / 40 + 1))} sterren`],
      ['Wildcards', `kans op een .1/.Pro-wildcard ×${(0.75 + r.score / 100).toFixed(2)}`],
    ];
    return `<div class="card c12 compact" id="aanzien"><h3>Aanzien van de ploeg</h3><div style="display:flex;gap:22px;flex-wrap:wrap;align-items:flex-start">
      <div style="min-width:220px"><div style="display:flex;align-items:baseline;gap:10px"><span class="huge" style="font-size:40px">${r.score}</span><span class="muted">${REP_NAME[lvl]}${nextAt ? ` · nog ${nextAt - r.score} tot ${REP_NAME[lvl + 1]}` : ''}</span></div>
        <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="margin-top:4px"><polyline fill="none" stroke="var(--gold)" stroke-width="2" points="${hist.map((h, i) => `${xs(i).toFixed(1)},${ys(h.score).toFixed(1)}`).join(' ')}"/></svg>
        <ul class="list" style="font-size:12px;margin-top:4px">${effects.map(([k, v]) => `<li><b>${k}</b>: ${v}</li>`).join('')}</ul></div>
      <div style="flex:1;min-width:300px"><table>${r.parts.map(p => `<tr><td>${p.label}</td><td><div class="bar" style="width:110px"><i class="${p.value < 0 ? '' : 'ok'}" style="width:${Math.max(0, 100 * p.value / p.max)}%;${p.value < 0 ? 'background:#ff7a7a' : ''}"></i></div></td><td class="num">${p.value > 0 ? '+' : ''}${p.value}</td><td class="muted" style="font-size:12px;white-space:normal">${esc(p.text)}</td></tr>`).join('')}</table></div></div></div>`;
  }

  // ------------------------------------------------ La Gazzetta
  app.get('/spel/gazzetta', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const news = gazzetta(s, 60);
    return c.html(gpage('La Gazzetta', s, `<h1 style="font-family:Georgia,serif;letter-spacing:.5px">La Gazzetta del Ciclismo</h1>${news.length ? `<div class="gz">${news.map(n => `<div class="gzi"><span class="m">${nlDate(n.date)}</span><span>${n.title}</span></div>`).join('')}</div>` : '<p class="muted">Nog geen nieuws.</p>'}`));
  });

  // ------------------------------------------------ koers
  app.get('/spel/koers/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const spec = s.specById.get(c.req.param('id')); if (!spec) return c.notFound();
    const race = spec.race; const st = s.status.get(race.id) ?? 'gepland';
    const mineEntered = s.focus && s.entries.get(race.id)?.has(s.focus);
    const mijn = !!s.focus && c.req.query('mijn') === '1';
    const tabs: [string, string][] = [['parcours', 'Parcours'], ['deelnemers', 'Deelnemers'], ...(st === 'verreden' ? [['uitslag', 'Uitslag en verslag'] as [string, string]] : [])];
    const first = st === 'verreden' && c.req.query('tab') !== 'parcours' ? 'uitslag' : 'parcours';
    const qHead = (s.entries.get(race.id)?.size ?? 0) > 0 ? (() => { const q = quality(s, race.id); const pct = qualityPercentile(s, race.id); return ` · <span title="Startlijstkwaliteit${q.expected ? ' (verwacht)' : ''}: som van de UCI-punten van de 30 sterkste deelnemers">startlijst ${q.score}${pct != null ? `, sterker dan ${pct}% van de ${esc(race.class)}-koersen` : ''}</span>`; })() : '';
    let body = `<h1>${flag(race.country)} ${esc(race.name)}</h1><div class="sub">${esc(race.class)} · ${range(race.start_date, race.end_date)} · ${spec.stages.length} ${spec.stages.length === 1 ? 'koersdag' : 'ritten'} · ${STATUS[st]}${qHead}
      ${s.manual && mineEntered && st !== 'verreden' && st !== 'bezig' ? ` · <a href="/spel/selectie/${esc(race.id)}">selectie en tactiek</a>` : ''}${s.live.has(race.id) ? ` · <a href="/spel/etappe/${esc(race.id)}"><b>tussenstand en plan volgende etappe →</b></a>` : ''}</div>
      <div class="tabs" data-default="${first}">${tabs.map(([k, l]) => `<a href="#${k}" data-tab="${k}">${l}</a>`).join('')}</div>`;
    // ---------- parcours
    const stRows = s.db.prepare('SELECT * FROM stages WHERE race_id = ? ORDER BY stage_no, id').all(race.id) as any[];
    body += `<section class="tab" id="tab-parcours"><table><tr><th>Rit</th><th>Datum</th><th>Type</th><th>Profiel</th><th class="num">Afstand</th><th class="num">Hoogtemeters</th><th class="num" title="Stijging op de slotkilometer">% slot</th><th class="num">Kasseien</th><th class="num">Grind</th><th>Start – finish</th></tr>
      ${stRows.map(x => `<tr><td>${esc(x.label)}</td><td data-v="${x.date}">${nlDate(x.date)}</td><td>${KIND[x.kind] ?? x.kind}</td><td data-v="${x.profile ?? 0}">${x.profile ? `${'▲'.repeat(x.profile)} <span class="muted">${PROFILE[x.profile]}</span>` : '–'}</td>
        <td class="num">${x.distance_km ? Math.round(x.distance_km) + ' km' : '–'}</td><td class="num">${x.vertical_m ?? '–'}</td><td class="num">${x.final_gradient ?? '–'}</td><td class="num">${x.cobbles_km ? x.cobbles_km + ' km' : '–'}</td><td class="num">${x.gravel_km ? x.gravel_km + ' km' : '–'}</td>
        <td>${esc([x.departure, x.arrival].filter(Boolean).join(' – '))}</td></tr>`).join('')}</table>
      <p class="muted" style="font-size:12px">Parcours ${race.profile_source === 'generated' ? 'geschat (geen gegevens van de vorige editie)' : 'gebaseerd op de editie van 2026'}.</p>`;
    if (s.manual) { const tp = travelPlan(s, spec, fieldSize(race.class, race.id, !!race.is_stage_race).perTeam || 6); body += `<p class="muted">Reis en verblijf voor jouw ploeg: ± ${eur(tp.total)} (${tp.mode === 'weg' ? `${tp.distance} km over de weg` : tp.mode === 'vlucht' ? `vliegen, ± ${tp.distance} km` : `intercontinentaal, ± ${tp.distance} km: 2 reisdagen vooraf en wat jetlag`}${spec.stages.length > 1 ? '; hotels betaalt de organisator' : ''}).</p>`; }
    body += `</section>`;
    // ---------- deelnemers
    const ent = s.db.prepare(`SELECT e.team_id, e.how, t.name, t.class, t.country FROM entries e JOIN teams t ON t.id = e.team_id WHERE e.race_id = ? ORDER BY CASE t.class WHEN 'WT' THEN 0 WHEN 'PRT' THEN 1 ELSE 2 END, t.name`).all(race.id) as any[];
    body += `<section class="tab" id="tab-deelnemers">`;
    if (ent.length) {
      const q = quality(s, race.id); const pct = qualityPercentile(s, race.id);
      const cnt = (k: string) => ent.filter(e => e.class === k).length;
      body += `<div class="card" style="margin-bottom:14px;display:flex;gap:28px;flex-wrap:wrap;align-items:center"><div><div class="muted">Startlijstkwaliteit${q.expected ? ' (verwacht)' : ''}</div><b style="font-size:28px;color:var(--gold)" title="Som van de UCI-punten van de 30 sterkste deelnemers (de besten tellen het zwaarst); vroeg in het seizoen tellen de punten van ${Y() - 1} mee">${q.score}</b>${pct != null ? ` <span class="muted">sterker dan ${pct}% van de al verreden ${esc(race.class)}-koersen</span>` : ''}</div>
        <div><div class="muted">Ploegen</div>${cnt('WT')} WorldTeams · ${cnt('PRT')} ProTeams · ${cnt('CT')} Continental</div>
        <div><div class="muted">Sterkste namen${q.expected ? ' (verwacht)' : ''}</div>${q.top.map(id => { const r = s.riders.get(id); return r ? rlink(id, r.name, r.nation) : ''; }).join(', ')}</div></div>`;
      const sl = s.db.prepare('SELECT sl.team_id, sl.rider_id, sl.role, r.full_name, r.nation FROM startlist sl JOIN riders r ON r.id = sl.rider_id WHERE sl.race_id = ?').all(race.id) as any[];
      body += `<table><tr><th>Ploeg</th><th>Niveau</th><th>Land</th><th>Hoe</th>${sl.length ? '<th>Renners</th>' : ''}</tr>${ent.map(e => `<tr${s.focus === e.team_id ? ' class="mine" style="font-weight:700"' : ''}><td>${s.focus === e.team_id ? '<b>' + tlink(e.team_id, e.name) + '</b>' : tlink(e.team_id, e.name)}</td><td>${CLASS[e.class]}</td><td>${flag(e.country)}</td><td>${HOW[e.how] ?? e.how}</td>${sl.length ? `<td style="white-space:normal">${sl.filter(x => x.team_id === e.team_id).map(x => rlink(x.rider_id, x.full_name, x.nation) + (x.role === 'kopman' ? ' <span class="muted">(k)</span>' : x.role === 'sprinter' ? ' <span class="muted">(s)</span>' : '')).join(', ')}</td>` : ''}</tr>`).join('')}</table>`;
    } else body += `<p class="muted">De deelnemers worden 21 dagen voor de start bekend (${nlDate(addDays(race.start_date, -21))}).</p>`;
    body += `</section>`;
    // ---------- uitslag (per etappe: rituitslag en AK; daarna het eindklassement)
    if (st === 'verreden') {
      body += `<section class="tab" id="tab-uitslag">`;
      const plan = s.manual ? getPlan(s, race.id) : null;
      if (plan && mineEntered) body += `<p class="muted">Jouw tactiek: ${esc(TACTICS[plan.tactic as Tactic])}${plan.by === 'ploegleider' ? ' (gekozen door de ploegleider)' : ''}</p>`;
      const upts = new Map((s.db.prepare('SELECT rider_id, points FROM uci_points WHERE race_id = ?').all(race.id) as any[]).map(x => [x.rider_id, x.points]));
      const myPts = [...upts.entries()].filter(([rid]) => s.riders.get(rid)?.teamId === s.focus).reduce((a, [, v]) => a + v, 0);
      if (mineEntered) body += `<p>Jouw ploeg: <b class="${myPts ? 'ok' : 'muted'}">+${myPts} UCI-punten</b></p>`;
      const reports = s.db.prepare('SELECT * FROM reports WHERE race_id = ? ORDER BY stage_no').all(race.id) as any[];
      const res = s.db.prepare(`SELECT x.*, r.full_name, r.nation, r.team_id, t.name team FROM results x JOIN riders r ON r.id = x.rider_id LEFT JOIN teams t ON t.id = r.team_id WHERE x.race_id = ? ORDER BY x.stage_no, CASE WHEN x.rank = 0 THEN 9999 ELSE x.rank END`).all(race.id) as any[];
      const byStage = new Map<number, any[]>(); for (const r of res) (byStage.get(r.stage_no) ?? byStage.set(r.stage_no, []).get(r.stage_no)!).push(r);
      const cls = s.db.prepare(`SELECT c.*, r.full_name, r.nation, r.team_id, t.name team FROM classifications c JOIN riders r ON r.id = c.rider_id LEFT JOIN teams t ON t.id = r.team_id WHERE c.race_id = ? ORDER BY c.kind, c.rank`).all(race.id) as any[];
      const byKind = new Map<string, any[]>(); for (const r of cls) (byKind.get(r.kind) ?? byKind.set(r.kind, []).get(r.kind)!).push(r);
      const multi = spec.stages.length > 1;
      const mineCls = (tid: string | null) => s.focus && tid === s.focus ? 'mine' : 'other';
      const TOP = 25;
      const onlyMine = `<label class="chip om-chip"><input type="checkbox" class="om"> alleen mijn renners</label>`;
      const resTable = (rows: any[], stageNo: number) => {
        const gcAt = byKind.get(stageNo === reports.length - 1 ? 'gc' : `gc:${stageNo}`) ?? [];
        const gcPos = new Map(gcAt.map(g => [g.rider_id, g.rank]));
        const show = rows.filter(r => (r.rank > 0 && r.rank <= TOP) || (s.focus && r.team_id === s.focus));
        return `${mineEntered ? onlyMine : ''}<table class="res"><tr><th>#</th><th>Renner</th><th>Ploeg</th><th class="num">Tijd</th>${multi ? '<th class="num" title="Plaats in het algemeen klassement na deze etappe">AK</th>' : '<th class="num">UCI</th>'}</tr>
          ${show.map(r => `<tr class="${mineCls(r.team_id)}"><td>${r.rank || '–'}</td><td>${rlink(r.rider_id, r.full_name, r.nation)}${r.in_break ? ' <span class="muted" style="font-size:11px">vlucht</span>' : ''}</td><td class="muted" style="font-size:12px">${esc(r.team ?? '')}</td>
            <td class="num">${r.rank === 0 ? esc(r.status) : r.rank === 1 ? fmtTime(r.time) : fmtGap(r.gap)}</td>${multi ? `<td class="num">${gcPos.get(r.rider_id) ?? ''}</td>` : `<td class="num">${upts.get(r.rider_id) ?? ''}</td>`}</tr>`).join('')}</table>`;
      };
      const clsTable = (kind: string, fmt: (r: any, lead: any) => string, uci = false) => {
        const all = byKind.get(kind) ?? []; const lead = all[0];
        if (!all.length) return `<p class="muted">Niet beschikbaar${kind.startsWith('gc:') ? ' (deze koers is gereden met een oudere versie van het spel)' : ''}.</p>`;
        const show = all.filter(r => r.rank <= TOP || (s.focus && r.team_id === s.focus));
        return `${mineEntered ? onlyMine : ''}<table class="res"><tr><th>#</th><th>Renner</th><th>Ploeg</th><th class="num">${kind.startsWith('gc') || kind === 'youth' ? 'Achterstand' : 'Punten'}</th>${uci ? '<th class="num" title="UCI-punten in deze koers (klassement + ritten)">UCI</th>' : ''}</tr>
          ${show.map(r => `<tr class="${mineCls(r.team_id)}"><td>${r.rank}</td><td>${rlink(r.rider_id, r.full_name, r.nation)}</td><td class="muted" style="font-size:12px">${esc(r.team ?? '')}</td><td class="num">${fmt(r, lead)}</td>${uci ? `<td class="num">${upts.get(r.rider_id) ?? ''}</td>` : ''}</tr>`).join('')}</table>`;
      };
      const gap = (r: any, l: any) => r.rank === 1 ? fmtTime(r.value) : fmtGap(r.value - l.value);
      if (!multi) {
        const rep = reports[0];
        body += `<div class="cols"><div class="report">${rep ? JSON.parse(rep.text).map((p: string) => `<p>${esc(p)}</p>`).join('') : ''}</div><div>${resTable(byStage.get(0) ?? [], 0)}</div></div>`;
      } else {
        const views = (k: string, label: string, html: string, on = false) => `<div class="view${on ? ' on' : ''}" data-view="${k}">${html}</div>`;
        const stageBtns = reports.map((r, i) => `<button type="button" class="sbtn" data-stage="s${i}" title="${esc(r.label)}">${i + 1}</button>`).join('') + `<button type="button" class="sbtn" data-stage="eind">Eindstand</button>`;
        body += `<div class="stagebar"><span class="muted">Etappe</span>${stageBtns}</div>`;
        reports.forEach((rep, i) => {
          const stg = spec.stages[i];
          body += `<div class="stage" id="s${i}"><h2>${esc(rep.label)}${rep.date ? ' · ' + nlDate(rep.date) : ''} <span class="muted" style="font-size:14px;font-weight:400">${PROF(stg)}${stg.distance ? ` · ${Math.round(stg.distance)} km` : ''}</span></h2>
            <div class="vtabs"><button type="button" data-v="rit" class="on">Rituitslag</button><button type="button" data-v="ak">AK na etappe ${i + 1}</button></div>
            <div class="cols"><div class="report">${JSON.parse(rep.text).map((p: string) => `<p>${esc(p)}</p>`).join('')}</div><div>
            ${views('rit', 'Rituitslag', resTable(byStage.get(i) ?? [], i), true)}${views('ak', 'AK', clsTable(i === reports.length - 1 ? 'gc' : `gc:${i}`, gap))}</div></div></div>`;
        });
        body += `<div class="stage" id="eind"><h2>Eindstand</h2><div class="vtabs"><button type="button" data-v="gc" class="on">Algemeen</button><button type="button" data-v="points">Punten</button><button type="button" data-v="kom">Berg</button><button type="button" data-v="youth">Jongeren</button></div>
          ${views('gc', '', clsTable('gc', gap, true), true)}${views('points', '', clsTable('points', r => String(r.value)))}${views('kom', '', clsTable('kom', r => String(r.value)))}${views('youth', '', clsTable('youth', gap))}</div>`;
        body += `<script>(()=>{const show=id=>{document.querySelectorAll('.stage').forEach(x=>x.style.display=x.id===id?'block':'none');document.querySelectorAll('.sbtn').forEach(b=>b.classList.toggle('on',b.dataset.stage===id));};
          document.querySelectorAll('.sbtn').forEach(b=>b.addEventListener('click',()=>show(b.dataset.stage)));show('eind');
          document.querySelectorAll('.stage').forEach(st=>st.querySelectorAll('.vtabs button').forEach(b=>b.addEventListener('click',()=>{st.querySelectorAll('.vtabs button').forEach(x=>x.classList.toggle('on',x===b));st.querySelectorAll('.view').forEach(v=>v.classList.toggle('on',v.dataset.view===b.dataset.v));})));})();</script>`;
      }
      body += `</section>`;
    }
    body += `<script>(()=>{const boxes=[...document.querySelectorAll('input.om')];if(!boxes.length)return;
      const set=v=>{boxes.forEach(b=>b.checked=v);document.body.classList.toggle('onlymine',v);try{localStorage.setItem('cym-onlymine',v?'1':'0')}catch(e){}};
      boxes.forEach(b=>b.addEventListener('change',()=>set(b.checked)));let v=false;try{v=localStorage.getItem('cym-onlymine')==='1'}catch(e){}set(v);})();</script>`;
    return c.html(gpage(race.name, s, body));
  });



  // ------------------------------------------------ avond in een rittenkoers
  const stageForm = (s: Season, spec: any, i: number, row: any, ids: number[], raceId: string, back: string) => {
    const st = spec.stages[i];
    if (st.kind === 'itt' || st.kind === 'prologue') return `<p class="muted">Tijdrit: iedereen rijdt voor zichzelf, geen tactiek nodig.</p>`;
    const tacOpts = st.kind === 'ttt' ? ['veilig', 'volbak'] : TEAM_TACTICS;
    return `<form method="post" action="/spel/etappeplan/${esc(raceId)}/${i}" class="filterbar" style="margin:6px 0"><input type="hidden" name="terug" value="${esc(back)}">
      <label>Tactiek <select name="tactic">${tacOpts.map(k => `<option value="${k}"${row.tactic === k ? ' selected' : ''}>${esc(TACTICS[k as Tactic])}</option>`).join('')}</select></label>
      ${st.kind === 'ttt' ? '' : `<label>Rijden voor <select name="focus">${Object.entries(STAGE_FOCUS).map(([k, l]) => `<option value="${k}"${row.focus === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Bijzondere rol <select name="special_rider"><option value="">–</option>${ids.map(id => `<option value="${id}"${row.special_rider === id ? ' selected' : ''}>${esc(s.riders.get(id)!.name)}</option>`).join('')}</select>
      <select name="special_role"><option value="">–</option>${Object.entries(ROLES).map(([k, l]) => `<option value="${k}"${row.special_role === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`}
      <button>Opslaan</button></form>`;
  };
  app.get('/spel/etappe/:id', c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const id = c.req.param('id'); const L = s.live.get(id);
    if (!L) return c.redirect(`/spel/koers/${encodeURIComponent(id)}`);
    const { sim, spec } = L; const race = spec.race; const i = sim.next - 1;
    const riders = new Map(sim.riders.map(r => [r.id, r]));
    const mineIds = sim.riders.filter(r => r.teamId === s.focus).map(r => r.id);
    const st = sim.stages[i];
    const rep = st ? stageReport(st, { raceName: race.name, riders, focusTeamId: s.focus!, seed: String(s.seed) }) : [];
    const stand = sim.standings();
    const lead = stand.gc[0];
    const rname = (rid: number) => { const r = riders.get(rid)!; return rlink(rid, r.name, r.nation); };
    const resRows = st ? st.rows.filter(r => (r.status === 'ok' && r.rank <= 10) || mineIds.includes(r.riderId)) : [];
    const gcRows = stand.gc.map((g, k) => ({ ...g, k: k + 1 })).filter(g => g.k <= 10 || mineIds.includes(g.riderId));
    const nextI = sim.next;
    const base = Object.fromEntries(mineIds.filter(x => !sim.out.includes(x)).map(x => [x, L.roles.get(x) ?? 'knecht']));
    const plan = getStagePlan(s, spec, base);
    const back = `/spel/etappe/${id}`;
    const me = sim.riders.filter(r => r.teamId === s.focus);
    return c.html(gpage(race.name, s, `<h1>${flag(race.country)} ${esc(race.name)} – na etappe ${i + 1} van ${spec.stages.length}</h1>
    <div class="sub">${esc(st?.spec.label ?? '')} · ${PROF(st?.spec ?? {})} · <a href="/spel/koers/${esc(id)}#parcours">parcours</a></div>
    <div class="dash">
      <div class="card c7"><h3>Verslag</h3><div class="report">${rep.map((p: string) => `<p>${esc(p)}</p>`).join('')}</div></div>
      <div class="card c5"><h3>Uitslag etappe</h3><table class="res">${resRows.map(r => `<tr class="${mineIds.includes(r.riderId) ? 'mine' : ''}"><td>${r.rank || '–'}</td><td>${rname(r.riderId)}</td><td class="num">${r.status !== 'ok' ? esc(r.status) : r.rank === 1 ? fmtTime(r.time) : fmtGap(r.gap)}</td></tr>`).join('')}</table></div>
      <div class="card c6"><h3>Algemeen klassement</h3><table class="res">${gcRows.map(g => `<tr class="${mineIds.includes(g.riderId) ? 'mine' : ''}"><td>${g.k}</td><td>${rname(g.riderId)}</td><td class="num">${g.k === 1 ? '' : fmtGap(g.value - lead.value)}</td></tr>`).join('')}</table></div>
      <div class="card c6"><h3>Jouw renners</h3><table><tr><th>Renner</th><th>Rol</th><th class="num">AK</th><th class="num">Verm.</th><th>Status</th></tr>${me.map(r => { const k = stand.gc.findIndex(g => g.riderId === r.id);
        return `<tr><td>${rname(r.id)}</td><td>${ROLES[L.roles.get(r.id) ?? 'knecht'] ?? ''}</td><td class="num">${k >= 0 ? k + 1 : '–'}</td><td class="num">${Math.round(r.fatigue * 100)}%</td><td>${sim.out.includes(r.id) ? '<span class="warn">opgegeven</span>' : ''}</td></tr>`; }).join('')}</table>
        <p class="muted" style="font-size:12px">Punten: ${stand.points[0] ? rname(stand.points[0].riderId) : '–'} · Berg: ${stand.kom[0] ? rname(stand.kom[0].riderId) : '–'} · Jongeren: ${stand.youth[0] ? rname(stand.youth[0].riderId) : '–'}</p></div>
      ${nextI < spec.stages.length ? `<div class="card c12"><h3>Volgende etappe: ${nextI + 1} · ${nlDate(s.stageDate(spec, nextI))} · ${PROF(spec.stages[nextI])}${spec.stages[nextI].distance ? ` · ${Math.round(spec.stages[nextI].distance)} km` : ''}</h3>
        ${stageForm(s, spec, nextI, plan[nextI], Object.keys(base).map(Number), id, back)}
        <form method="post" action="/spel/door"><button class="cta" name="modus" value="beslissing">Verder ▶ (etappe ${nextI + 1} rijden)</button></form></div>` : ''}
    </div>`, c.req.query('m') ?? ''));
  });
  app.post('/spel/etappeplan-alle/:id', async c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const f = await c.req.parseBody(); const id = c.req.param('id'); const spec = s.specById.get(id); if (!spec) return c.redirect('/spel');
    spec.stages.forEach((st, i) => {
      if (st.kind === 'itt' || st.kind === 'prologue') return;
      const tactic = [...TEAM_TACTICS, 'veilig', 'volbak'].includes(String(f[`t_${i}`]) as any) ? String(f[`t_${i}`]) : 'auto';
      const focus = STAGE_FOCUS[String(f[`f_${i}`])] ? String(f[`f_${i}`]) : 'klassement';
      const sr = f[`sr_${i}`] ? +f[`sr_${i}`] : null, ro = f[`ro_${i}`] && ROLES[String(f[`ro_${i}`])] ? String(f[`ro_${i}`]) : null;
      saveStageRow(s, id, { stage_no: i, tactic, focus, special_rider: sr && ro ? sr : null, special_role: sr && ro ? ro : null });
    });
    return c.redirect(`/spel/selectie/${encodeURIComponent(id)}?m=${encodeURIComponent('Etappeschema opgeslagen.')}#etappes`);
  });
  app.post('/spel/etappeplan/:id/:i', async c => {
    const s = getSeason(); if (!s?.manual) return c.redirect('/spel');
    const f = await c.req.parseBody(); const id = c.req.param('id'), i = +c.req.param('i');
    const tactic = [...TEAM_TACTICS, 'veilig', 'volbak'].includes(String(f.tactic) as any) ? String(f.tactic) : 'auto';
    const focus = STAGE_FOCUS[String(f.focus)] ? String(f.focus) : 'klassement';
    const sr = f.special_rider ? +f.special_rider : null, srole = f.special_role && ROLES[String(f.special_role)] ? String(f.special_role) : null;
    saveStageRow(s, id, { stage_no: i, tactic, focus, special_rider: sr && srole ? sr : null, special_role: sr && srole ? srole : null });
    const terug = String(f.terug ?? '').startsWith('/spel/') ? String(f.terug) : `/spel/selectie/${id}`;
    return c.redirect(terug + (terug.includes('?') ? '&' : '?') + 'm=' + encodeURIComponent(`Plan voor etappe ${i + 1} opgeslagen.`) + (terug.includes('/selectie/') ? '#etappes' : ''));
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
    return c.html(gpage('Klassement', s, `<h1>Klassement</h1><div class="sub">UCI-punten seizoen ${Y()} (vereenvoudigde puntenschalen). Ploegen: som van de 10 beste renners.</div>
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
    const pend = s.manual ? pendingOffer(s, id) : null;
    const last = s.manual ? lastOffer(s, id) : null;
    const leave = s.manual ? leavingOf(s, id) : null;
    const bid = s.manual && mine ? openBid(s, id) : null;
    const offerBox = pend ? `<div class="offerbox"><span class="pill req">⏳ bedenktijd</span> Je bood ${pend.kind === 'koop' ? `${eur(pend.fee)} afkoopsom en ` : ''}${eur(pend.salary)} per jaar t/m ${pend.until} (${pend.kind === 'vrij' ? 'contract' : pend.kind === 'koop' ? 'overname' : pend.kind === 'volgend' ? `contract voor ${NY()}` : 'verlenging'})${pend.clause ? `, clausule ${eur(pend.clause)}` : ''}. ${esc(r.name)} laat het uiterlijk <b>${nlDate(pend.decide)}</b> weten.
        <form method="post" action="/spel/aanbod-intrekken/${id}" style="display:inline"><button style="padding:2px 10px;background:transparent;color:var(--mut);border:1px solid var(--line)">intrekken</button></form></div>`
      : last && last.status !== 'ingetrokken' && last.status !== 'getekend' && last.made >= addDays(s.date, -45) ? `<div class="offerbox"><span class="pill ${last.status === 'tegenbod' ? 'inv' : 'bad'}">${last.status === 'tegenbod' ? '↩ tegenvoorstel' : '✕ geweigerd'}</span> ${esc(last.answer ?? '')}</div>` : '';
    if (s.manual) {
      const sal = sv.exact ? eur(sv.lo) : `${eur(sv.lo)} – ${eur(sv.hi)}`;
      const no = free ? willing(s, id) : null;
      const full = rosterCount(s) >= ROSTER_MAX;
      const ask = free ? askingSalary(s, id) : 0;
      const adv = (mine || free) && !bid ? contractAdvice(s, id) : null;
      const bidAdv = bid && mine ? sellAdvice(s, bid) : null;
      contractCard = `<div class="card" style="margin:14px 0"><h3>Contract${mine ? '' : free ? ' – vrije renner' : ''}</h3><div style="display:flex;gap:28px;flex-wrap:wrap;align-items:flex-start">
        <div><div class="muted">${free ? 'Vraagt (schatting)' : mine ? 'Salaris' : 'Salaris (schatting)'}</div><b style="font-size:18px">${sal}</b> <span class="muted">per jaar</span></div>
        ${free ? '' : `<div><div class="muted">Contract t/m</div><b style="font-size:18px">${row.contract_until}</b>${row.contract_until <= Y() ? ' <span class="pill req">loopt af</span>' : ''}</div>`}
        ${mine ? `<div><form method="post" action="/spel/scout/renner/${id}"><button title="Laat je scout een rapport maken: potentie tot op ±2, type, plafond en advies">🔭 Scoutrapport</button></form></div>` : ''}
        ${!mine ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
          ${isScouted(s, id) ? '<span class="pill done" title="Ratings exact bekend">✓ gescout</span>' : `<form method="post" action="/spel/scout/renner/${id}"><button title="Laat je scout deze renner bekijken: daarna zie je zijn ratings exact">🔭 Scouten</button></form>`}
          <form method="post" action="/spel/shortlist/${id}"><button class="${onShortlist(s, id) ? '' : 'alt'}" style="${onShortlist(s, id) ? '' : 'background:transparent;border:1px solid var(--acc);color:var(--acc)'}">${onShortlist(s, id) ? '★ Op shortlist' : '☆ Op shortlist'}</button></form></div>` : ''}
        </div>
        ${leave ? `<div class="offerbox"><span class="pill bad">↗ vertrekt</span> ${esc(r.name)} rijdt na dit seizoen voor ${esc(leave.team ?? '')}${leave.fee ? ` (afkoopsom ${eur(leave.fee)})` : ''}.</div>` : ''}
        ${bid && !bid.fee ? `<div class="offerbox"><span class="pill req">👀 interesse</span> ${esc(s.teams.get(bid.team_id)?.name ?? '')} wil ${esc(r.name)} voor ${row.contract_until + 1}. Verleng je niet vóór ${nlDate(bid.expires)}, dan tekent hij daar (zonder afkoopsom: zijn contract loopt af).
          <form method="post" action="/spel/bod/${bid.id}" style="display:inline-flex;gap:6px"><input type="hidden" name="terug" value="/spel/renner/${id}?tab=contract"><button name="verkoop" value="1">Laat gaan</button><a class="btn alt" href="#verlengen" style="background:transparent;border:1px solid var(--acc);color:var(--acc)">Verlengen</a></form>
          ${bidAdv ? `<div class="advice" style="margin-top:8px"><b>💬 ${esc(bidAdv.who)}:</b> ${esc(bidAdv.text)}</div>` : ''}</div>` : ''}
        ${bid && bid.fee ? `<div class="offerbox"><span class="pill inv">💰 bod</span> ${esc(s.teams.get(bid.team_id)?.name ?? '')} biedt ${eur(bid.fee)} om ${esc(r.name)} ${bid.direct ? '<b>meteen</b>' : 'na dit seizoen'} over te nemen (geldig t/m ${nlDate(bid.expires)}).
          <form method="post" action="/spel/bod/${bid.id}" style="display:inline-flex;gap:6px"><input type="hidden" name="terug" value="/spel/renner/${id}?tab=contract"><button name="verkoop" value="1">Verkopen</button><button name="verkoop" value="0" style="background:transparent;border:1px solid var(--acc);color:var(--acc)">Weigeren</button></form>
          ${bidAdv ? `<div class="advice" style="margin-top:8px"><b>💬 ${esc(bidAdv.who)}:</b> ${esc(bidAdv.text)}</div>` : ''}</div>` : ''}
        ${offerBox}
        ${marketBox(s, id)}
        ${adv ? `<div class="advice"><b>💬 ${esc(adv.who)}:</b> ${esc(adv.text)}</div>` : ''}
        ${mine && !pend && !leave ? (() => { const nx = s.db.prepare('SELECT * FROM contract_next WHERE rider_id = ?').get(id) as any; const nw = extensionWilling(s, id); const perf = seasonPerf(s, id);
          if (nx) return `<p class="ok" style="margin-top:10px">✓ Verlengd t/m ${nx.until}: € ${nx.salary.toLocaleString('nl-NL')} per jaar vanaf ${NY()}.</p>`;
          if (row.contract_until >= (NY() + 2)) return '';
          const def = Math.min((NY() + 2), Math.max(row.contract_until + 1, NY()));
          return `<div id="verlengen" style="margin-top:12px"><b>${isStagiaire(s, id) ? 'Neoprofcontract aanbieden' : 'Contract verlengen'}</b> <span class="muted" style="font-size:12px">dit seizoen: ${perf.pts} UCI-punten, ${perf.wins} zege${perf.wins === 1 ? '' : 's'}</span>
            ${nw ? `<p class="warn">${esc(r.name)} ${esc(nw)}.</p>` : `<form method="post" action="/spel/verlengen/${id}" class="f" style="margin-top:8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
            <label>t/m <select name="tm">${[NY(), (NY() + 1), (NY() + 2)].filter(y => y > row.contract_until).map(y => `<option${y === def ? ' selected' : ''}>${y}</option>`).join('')}</select></label>
            <label>€ <input type="number" name="salaris" step="500" min="1000" value="${adv?.offer ?? extensionAsk(s, id, def)}" style="width:110px"> per jaar</label>${clauseInput(s, id)}<button class="cta">Aanbieden</button>
            <span class="muted" style="font-size:12px">Hij denkt 3–10 dagen na; het nieuwe salaris gaat in op 1 januari ${NY()}.</span></form><div class="muted roomline" style="font-size:12px;margin-top:4px" data-rider="${id}">${roomLine(s, adv?.offer ?? extensionAsk(s, id, def), def, id)}</div>`}</div>`; })() : ''}
        ${free && !pend ? (no ? `<p class="warn" style="margin-top:10px">${esc(r.name)} ${esc(no)}.</p>` : full ? `<p class="warn" style="margin-top:10px">Je selectie zit vol (${ROSTER_MAX} renners).</p>` :
          `<form method="post" action="/spel/contract/${id}" class="f" style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>Contract aanbieden:</b>
            <label>€ <input type="number" name="salaris" step="500" min="1000" value="${adv?.offer ?? Math.round(ask / 500) * 500}" style="width:110px"> per jaar</label>
            <label>t/m <select name="tm"><option>${Y()}</option><option selected>${NY()}</option><option>${NY() + 1}</option></select></label>${clauseInput(s, id)}<button class="cta">Aanbieden</button> <span class="muted" style="font-size:12px">Hij denkt 3–10 dagen na. Zaakwaarnemer: 5% van het eerste jaarsalaris.</span></form><div class="muted" style="font-size:12px;margin-top:4px">${roomLine(s, adv?.offer ?? Math.round(ask / 500) * 500, NY())}</div>`) : ''}
      </div>`;
    }
    const scoutNote = r.teamId === s.focus || !s.manual ? '' : isScouted(s, id) ? ' <span class="muted" style="font-size:13px;font-weight:400">(gescout: exact, potentie geschat)</span>' : ' <span class="muted" style="font-size:13px;font-weight:400">(inschatting van je scout)</span>';
    const statusPill = isStagiaire(s, id) ? ' <span class="pill inv">🎓 stagiaire</span>' : pend ? ' <span class="pill req">⏳ bedenktijd</span>' : leave ? ` <span class="pill bad">↗ vertrekt na ${Y()}</span>` : bid ? (bid.fee ? ' <span class="pill inv">💰 bod van een grotere ploeg</span>' : ' <span class="pill req">👀 interesse van een andere ploeg</span>') : '';
    const devLog = mine ? s.db.prepare("SELECT date, average FROM rating_log WHERE rider_id = ? ORDER BY date").all(id) as any[] : [];
    const tabs: [string, string][] = [['algemeen', 'Algemeen'], ...(s.manual ? [['contract', 'Contract'] as [string, string]] : []), ['uitslagen', `Uitslagen (${res.length})`], ['programma', 'Programma'], ...(mine ? [['ontwikkeling', 'Ontwikkeling'] as [string, string]] : [])];
    return c.html(gpage(r.name, s, `<h1>${flag(r.nation)} ${esc(r.name)}${statusPill}</h1><div class="sub">${(r.teamId === '_gestopt' ? '<span class="pill no">gestopt</span>' : tlink(r.teamId.startsWith('vrij') ? null : r.teamId, r.teamName))} · ${r.age} jaar${s.manual && !free ? ` · contract t/m ${row.contract_until}` : ''}${(() => { const pm = pendingFor(s, r.id); if (!pm || r.teamId === s.focus) return ''; return pm.team_id === r.teamId ? ` · <span class="pill done">✍ verlengd t/m ${pm.until}</span>` : ` · <span class="pill inv">✍ ${NY()}: ${esc(s.teams.get(pm.team_id)?.name ?? '')}</span>`; })()}</div>
    <div class="tabs">${tabs.map(([k, l]) => `<a href="#${k}" data-tab="${k}">${l}</a>`).join('')}</div>
    <section class="tab" id="tab-algemeen">
    <div class="grid"><div class="card"><div class="muted">Vorm</div><div class="cta">${Math.round(form * 100)}</div><div class="muted">100 = normaal</div></div>
    <div class="card"><div class="muted">Vermoeidheid</div><div class="cta">${Math.round(st.fatigue * 100)}%</div></div>
    <div class="card"><div class="muted">Koersdagen</div><div class="cta">${st.race_days}</div><div class="muted">streef ${st.target_days}</div></div>
    <div class="card"><div class="muted">Status</div><div class="cta" style="font-size:20px">${injured ? `🚑 ${esc(st.injury)}` : st.busy_until && st.busy_until >= s.date ? 'in koers / rust' : 'beschikbaar'}</div><div class="muted">${injured ? 'hersteld ' + nlDate(st.injury_until!) : ''}</div></div>
    <div class="card"><div class="muted">UCI-punten</div><div class="cta">${total}</div></div></div>
    ${offerBox || leave || bid ? `<p>${offerBox ? offerBox : ''}${leave ? `<span class="pill bad">↗ vertrekt</span> na dit seizoen naar ${esc(leave.team ?? '')}` : ''}${bid ? ` <a href="#contract">bod van ${esc(s.teams.get(bid.team_id)?.name ?? '')} bekijken →</a>` : ''}</p>` : ''}
    <h2>Ratings${scoutNote}</h2>${ratingsTable(s, id)}${mine && s.manual ? `<p class="muted" style="font-size:12px">Potentie: ${latestReport(s, id) && reportFresh(s, latestReport(s, id)) ? 'volgens het scoutrapport' : 'inschatting van de trainer; een scoutrapport (tab Contract) maakt het nauwkeuriger'}.</p>` : ''}
    ${s.manual ? reportCard(s, id) : ''}
    ${st.peaks.length ? `<h2>Doelen</h2><p>${st.peaks.map(p => `<a href="/spel/koers/${esc(p.race)}">${esc(s.specById.get(p.race)?.race.name ?? p.race)}</a>`).join(' · ')}</p>` : ''}
    </section>
    ${s.manual ? `<section class="tab" id="tab-contract">${contractCard}</section>` : ''}
    <section class="tab" id="tab-uitslagen">${careerTable(s, id)}<table><tr><th>Datum</th><th>Koers</th><th>Rol</th><th>Uitslag</th><th class="num">Punten</th></tr>
    ${res.map(x => `<tr><td>${range(x.start_date, x.end_date)}</td><td><a href="/spel/koers/${esc(x.id)}">${esc(x.name)}</a> <span class="muted">${esc(x.class)}</span></td><td>${esc(ROLES[x.role] ?? x.role ?? '')}</td>
      <td>${x.gc_rank ? `${x.gc_rank}e in het klassement` : x.last_rank ? `${x.last_rank}e` : 'niet aangekomen'}${x.stage_wins && x.gc_rank ? ` · ${x.stage_wins} ritzege${x.stage_wins > 1 ? 's' : ''}` : ''}</td><td class="num">${x.pts ?? ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nog geen koersen</td></tr>'}</table></section>
    <section class="tab" id="tab-programma">${prog.length ? `<table>${prog.map((p: any) => `<tr><td>${range(p.start_date, p.end_date)}</td><td><a href="/spel/koers/${esc(p.id)}">${esc(p.name)}</a></td><td>${esc(p.class)}</td></tr>`).join('')}</table>` : '<p class="muted">Geen vast programma.</p>'}
      ${st.peaks.length ? `<p class="muted">Doelkoersen: ${st.peaks.map(p => esc(s.specById.get(p.race)?.race.name ?? p.race)).join(' · ')}</p>` : ''}</section>
    ${mine ? `<section class="tab" id="tab-ontwikkeling"><p style="margin:10px 0">Trainingsfocus: <b>${esc(FOCUS[focusOf(s, id)]?.[0] ?? '')}</b>${(() => { const b = blockAt(s, id, s.date); return b ? ` · blok nu: <b>${BLOCKS[b.kind].l}</b> t/m ${nlDate(b.end)}` : ''; })()} · <a href="/spel/training">regelen op de pagina Training →</a></p>
      <p class="muted" style="font-size:13px">Jonge renners groeien elke maand naar hun potentie (sneller met een goede trainer, trainingskampen en genoeg koersdagen); vanaf ±31 jaar gaan ze langzaam achteruit. De focus bepaalt welke ratings het meest groeien.</p>
      <h2>Ratings sinds het begin van het seizoen</h2>${ratingsTable(s, id)}
      ${devLog.length ? `<h2>Gemiddelde per maand</h2><table>${devLog.map(l => `<tr><td>${l.date === '0000-start' ? 'begin seizoen' : nlDate(l.date)}</td><td class="num">${l.average.toFixed(1)}</td></tr>`).join('')}<tr><td><b>nu</b></td><td class="num"><b>${(s.db.prepare('SELECT average FROM riders WHERE id = ?').get(id) as any).average.toFixed(1)}</b></td></tr></table>` : '<p class="muted">De eerste meting volgt op de 1e van de volgende maand.</p>'}</section>` : ''}`, c.req.query('m') ?? ''));
  });

  // ------------------------------------------------ ploeg
  app.get('/spel/ploeg/:id', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const t = s.teams.get(c.req.param('id')); if (!t) return c.notFound();
    const known = t.class === 'CLUB' ? new Set((s.db.prepare('SELECT rider_id FROM prospect_known').all() as any[]).map(x => x.rider_id)) : null;
    const riders = t.riders.filter(id => !known || known.has(id)).map(id => ({ r: s.riders.get(id)!, st: s.state.get(id)! })).sort((a, b) => b.r.avg - a.r.avg);
    const pts = new Map((s.db.prepare('SELECT rider_id, sum(points) p FROM uci_points WHERE team_id = ? GROUP BY rider_id').all(t.id) as any[]).map(x => [x.rider_id, x.p]));
    const wins = new Map((s.db.prepare(`SELECT x.rider_id, count(*) n FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE sl.team_id = ? AND x.rank = 1 GROUP BY x.rider_id`).all(t.id) as any[]).map(x => [x.rider_id, x.n]));
    const own = s.manual && t.id === s.focus;
    const salaries = own ? riders.reduce((a, x) => a + (s.db.prepare('SELECT salary FROM riders WHERE id = ?').get(x.r.id) as any).salary, 0) : 0;
    const uciRank = new Map(riderRanking(s.db, { limit: 100000 }).map(x => [x.id, x.rank]));
    const contr = new Map((s.db.prepare('SELECT id, contract_until FROM riders WHERE team_id = ?').all(t.id) as any[]).map(x => [x.id, x.contract_until]));
    const salTxt = (id: number) => { const v = salaryView(s, id); return v.exact ? eur(v.lo) : `<span title="Schatting van je scout">${eur(v.lo).replace('€ ', '€')}–${eur(v.hi).replace('€ ', '')}</span>`; };
    const ratingCols = RATING_NL.filter(([k]) => k !== 'average');
    const rowsDb = new Map((s.db.prepare('SELECT * FROM riders WHERE team_id = ?').all(t.id) as any[]).map(x => [x.id, x]));
    const base = own ? new Map((s.db.prepare("SELECT rider_id, ratings FROM rating_log WHERE date = '0000-start'").all() as any[]).map(x => [x.rider_id, JSON.parse(x.ratings ?? '{}')])) : new Map();
    const arrow = (id: number, k: string) => { const b = base.get(id); const row = rowsDb.get(id); if (!b || b[k] == null || !row) return ''; const d = row[k] - b[k]; return Math.abs(d) < 0.5 ? '' : `<span class="${d > 0 ? 'ok' : 'warn'}" style="font-size:10px">${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(0)}</span>`; };
    const overview = `<table><tr><th>Renner</th>${own || s.manual ? '<th>Contract</th>' : ''}<th class="num" title="${own ? 'Salaris per jaar' : 'Geschat salaris per jaar (scout)'}">Salaris</th><th class="num">Lft</th><th class="num">Gem</th><th class="num">Vorm</th><th class="num">Verm.</th><th class="num">Dagen</th><th class="num">Zeges</th><th class="num">UCI</th><th class="num" title="Plaats in de UCI-ranking van alle renners">UCI-plek</th><th>Status</th></tr>
    ${riders.map(({ r, st }) => `<tr><td>${rlink(r.id, r.name, r.nation)}${st.leader ? ' <span class="tag">kopman</span>' : ''}${own ? namePills(s, r.id) : ''}</td>${own ? contractCell(s, r.id, contr.get(r.id)) : s.manual ? `<td style="text-align:left" data-v="${contr.get(r.id)}">${contr.get(r.id) ?? '–'}</td>` : ''}<td class="num">${salTxt(r.id)}</td><td class="num">${r.age}</td><td class="num">${rng(s, r.id, 'average', r.avg)}</td><td class="num">${Math.round(s.form(r.id, s.date) * 100)}</td>
      <td class="num">${Math.round(st.fatigue * 100)}%</td><td class="num">${st.race_days}/${st.target_days}</td><td class="num">${wins.get(r.id) ?? ''}</td><td class="num">${pts.get(r.id) ?? ''}</td><td class="num" data-v="${uciRank.get(r.id) ?? 99999}">${uciRank.get(r.id) ?? '–'}</td>
      <td>${st.injury_until && st.injury_until > s.date ? `🚑 ${esc(st.injury)}` : ''}</td></tr>`).join('')}</table>`;
    const ratings = `<table><tr><th>Renner</th><th class="num">Lft</th><th class="num">Gem</th>${ratingCols.map(([, l]) => `<th class="num">${l}</th>`).join('')}<th class="num">Potentie</th></tr>
    ${riders.map(({ r }) => { const row = rowsDb.get(r.id) ?? {}; return `<tr><td>${rlink(r.id, r.name, r.nation)}</td><td class="num">${r.age}</td><td class="num" data-v="${row.average}">${rng(s, r.id, 'average', row.average)}${arrow(r.id, 'average')}</td>${ratingCols.map(([k]) => `<td class="num" data-v="${row[k]}">${rng(s, r.id, k, row[k])}${arrow(r.id, k)}</td>`).join('')}<td class="num">${rng(s, r.id, 'potential', row.potential)}</td></tr>`; }).join('')}</table>`;
    return c.html(gpage(t.name, s, `<h1>${flag(t.country)} ${esc(t.name)}</h1><div class="sub">${CLASS[t.class] ?? t.class} · ${known ? `${riders.length} renners gezien door je scout` : own ? `${rosterCount(s)} renners (max ${ROSTER_MAX})${mk(s).stag.size ? ` + ${mk(s).stag.size} stagiaire${mk(s).stag.size > 1 ? 's' : ''}` : ''} · salarissen ${eur(salaries)} per jaar · <a href="/spel/financien?tab=salarissen">salarisruimte →</a>` : `${t.riders.length} renners`}</div>
    <div class="tabs" data-default="overzicht" data-remember="ploegtab"><a href="#overzicht" data-tab="overzicht">Overzicht</a><a href="#ratings" data-tab="ratings">Ratings</a></div>
    <section class="tab" id="tab-overzicht">${overview}</section><section class="tab" id="tab-ratings"><div style="overflow-x:auto">${ratings}</div></section>
    ${own ? `<div class="dash" style="margin-top:14px">${incomingCard(s, rlink)}</div>` : ''}`));
  });

  // ------------------------------------------------ seizoensrapport
  app.get('/spel/rapport', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const years = (s.db.prepare('SELECT year FROM season_archive WHERE html IS NOT NULL ORDER BY year DESC').all() as any[]).map(x => x.year as number);
    const jaar = +(c.req.query('jaar') ?? 0);
    const yearNav = years.length ? `<div class="filterbar" style="margin-bottom:8px"><span class="muted">Seizoen:</span> <a href="/spel/rapport"${!jaar ? ' style="color:var(--gold)"' : ''}>${s.year} (lopend)</a>${years.map(y => ` · <a href="/spel/rapport?jaar=${y}"${jaar === y ? ' style="color:var(--gold)"' : ''}>${y}</a>`).join('')}</div>` : '';
    if (jaar) {
      const a = s.db.prepare('SELECT html FROM season_archive WHERE year = ?').get(jaar) as any;
      return c.html(gpage(`Seizoensrapport ${jaar}`, s, `<h1>Seizoensrapport ${jaar}</h1>${yearNav}${a?.html ?? '<p class="muted">Geen rapport bewaard voor dit seizoen.</p>'}`));
    }
    return c.html(gpage('Seizoensrapport', s, `<h1>Seizoensrapport ${s.year}</h1>${yearNav}${reportBody(s)}`));
  });
  const reportBody = (s: Season) => {
    const r = seasonReport(s.db);
    const st = Object.fromEntries(r.status.map((x: any) => [x.status, x.n]));
    const world = `<div class="grid compact" style="grid-template-columns:1fr 1fr">
    <div><h2>Grote koersen</h2><table>${r.big.map((b: any) => `<tr><td>${esc(b.name)}</td><td>${esc(b.winner)}</td></tr>`).join('') || '<tr><td class="muted">Nog niet verreden</td></tr>'}</table>
      <h2>Meeste zeges (ritten en eendagskoersen)</h2><table>${r.wins.map((w: any) => `<tr><td>${esc(w.full_name)}</td><td class="muted">${esc(w.team)}</td><td class="num">${w.wins}</td></tr>`).join('')}</table></div>
    <div><h2>Koersdagen per renner</h2><table><tr><th>Groep</th><th class="num">Renners</th><th class="num">Gem.</th><th class="num">Min</th><th class="num">Max</th></tr>${r.days.map((d: any) => `<tr><td>${esc(d.grp)}</td><td class="num">${d.n}</td><td class="num">${d.avg}</td><td class="num">${d.min}</td><td class="num">${d.max}</td></tr>`).join('')}</table>
      <h2>Deelname per klasse</h2><table><tr><th>Klasse</th><th class="num">Koersen</th><th class="num">Ploegen</th><th class="num">Starters</th></tr>${r.starters.map((x: any) => `<tr><td>${esc(x.class)}</td><td class="num">${x.n}</td><td class="num">${x.avg_teams || '-'}</td><td class="num">${x.avg_starters}</td></tr>`).join('')}</table></div></div>`;
    const own = s.manual && s.focus ? ownSeason(s) : '';
    return `<div class="sub">Stand op ${nlDate(s.date)}: ${st.verreden ?? 0} koersen verreden${st.geannuleerd ? `, ${st.geannuleerd} afgelast (te weinig deelnemers)` : ""}.</div>
    ${own ? `<div class="tabs" data-default="ploeg"><a href="#ploeg" data-tab="ploeg">Eigen ploeg</a><a href="#wereld" data-tab="wereld">Wielerwereld</a></div>
    <section class="tab" id="tab-ploeg">${own}</section><section class="tab" id="tab-wereld">${world}</section>` : world}`;
  };  setSnapshot(s => { try { s.db.prepare('INSERT OR REPLACE INTO season_archive (year, team_id, html) VALUES (?, ?, ?)').run(s.year, s.manual ? s.focus : null, autolink(s, reportBody(s))); } catch (e) { console.error('seizoensrapport bewaren mislukt', e); } });

  /** Seizoensoverzicht van de spelersploeg */
  const ownSeason = (s: Season) => {
    const me = s.focus!; const t = s.teams.get(me)!;
    const q = (sql: string, ...a: any[]) => s.db.prepare(sql).all(me, ...a) as any[];
    const one = (sql: string, ...a: any[]) => (s.db.prepare(sql).get(me, ...a) as any) ?? {};
    const races = one("SELECT count(DISTINCT sl.race_id) n FROM startlist sl JOIN race_state st ON st.race_id = sl.race_id WHERE sl.team_id = ? AND st.status = 'verreden'").n ?? 0;
    const res = `FROM results x JOIN startlist sl ON sl.race_id = x.race_id AND sl.rider_id = x.rider_id WHERE sl.team_id = ? AND x.status = 'ok'`;
    const wins = one(`SELECT count(*) n ${res} AND x.rank = 1`).n ?? 0;
    const podia = one(`SELECT count(*) n ${res} AND x.rank BETWEEN 1 AND 3`).n ?? 0;
    const top10 = one(`SELECT count(*) n ${res} AND x.rank BETWEEN 1 AND 10`).n ?? 0;
    const pts = one('SELECT COALESCE(sum(points), 0) p FROM uci_points WHERE team_id = ?').p ?? 0;
    const ctRank = teamRanking(s.db, 'CT', 1000); const itRank = ctRank.filter(x => x.country === 'it');
    const rk = (l: any[]) => { const i = l.findIndex(x => x.id === me); return i < 0 ? '–' : `${i + 1}e van ${l.length}`; };
    const rep = reputation(s);
    const bal = balance(s.db);
    const fin = s.db.prepare("SELECT COALESCE(sum(CASE WHEN amount > 0 THEN amount END), 0) i, COALESCE(sum(CASE WHEN amount < 0 THEN amount END), 0) u FROM finance WHERE date >= ?").get(D('01-01')) as any;
    const winList = q(`SELECT x.race_id, x.stage_no, x.rider_id, ra.name, ra.class, ra.is_stage_race, rp.date, rp.label ${res.replace('WHERE', 'JOIN races ra ON ra.id = x.race_id LEFT JOIN reports rp ON rp.race_id = x.race_id AND rp.stage_no = x.stage_no WHERE')} AND x.rank = 1 ORDER BY rp.date`);
    const gcs = q("SELECT c.race_id, c.rank, c.rider_id, ra.name, ra.class, ra.start_date FROM classifications c JOIN startlist sl ON sl.race_id = c.race_id AND sl.rider_id = c.rider_id JOIN races ra ON ra.id = c.race_id WHERE sl.team_id = ? AND c.kind = 'gc' AND c.rank <= 10 ORDER BY ra.start_date");
    const big = q(`SELECT x.race_id, min(x.rank) best, ra.name, ra.class, ra.start_date ${res.replace('WHERE', 'JOIN races ra ON ra.id = x.race_id WHERE')} AND (ra.class LIKE '%Pro' OR ra.class LIKE '%UWT') GROUP BY x.race_id ORDER BY ra.start_date`);
    const riders = t.riders.map(id => {
      const rr = s.riders.get(id)!; const stt = s.state.get(id)!;
      const w = (s.db.prepare(`SELECT count(*) n FROM results WHERE rider_id = ? AND rank = 1 AND status = 'ok'`).get(id) as any).n;
      const p3 = (s.db.prepare(`SELECT count(*) n FROM results WHERE rider_id = ? AND rank BETWEEN 1 AND 3 AND status = 'ok'`).get(id) as any).n;
      const t10 = (s.db.prepare(`SELECT count(*) n FROM results WHERE rider_id = ? AND rank BETWEEN 1 AND 10 AND status = 'ok'`).get(id) as any).n;
      const up = (s.db.prepare('SELECT COALESCE(sum(points), 0) p FROM uci_points WHERE rider_id = ? AND team_id = ?').get(id, me) as any).p;
      const start = (s.db.prepare("SELECT average FROM rating_log WHERE rider_id = ? AND date = '0000-start'").get(id) as any)?.average;
      const now = (s.db.prepare('SELECT average FROM riders WHERE id = ?').get(id) as any).average;
      return { rr, stt, w, p3, t10, up, d: start != null ? now - start : null, now };
    }).sort((a, b) => b.up - a.up || b.w - a.w);
    const kpi = (l: string, v: string | number, sub = '') => `<div class="card c3" style="padding:8px 12px;display:flex;gap:10px;align-items:baseline"><span style="font-size:24px;font-weight:800;color:var(--gold)">${v}</span><span><span class="muted" style="font-size:12px;text-transform:uppercase;letter-spacing:.4px">${l}</span>${sub ? `<br><span class="muted" style="font-size:12px">${sub}</span>` : ''}</span></div>`;
    const lbl = (w: any) => w.is_stage_race ? `${esc(w.name)} <span class="muted">${esc(w.label ?? 'rit ' + (w.stage_no + 1))}</span>` : esc(w.name);
    return `<div class="dash">
      ${kpi('Koersen', races, `${t.riders.reduce((a, id) => a + (s.state.get(id)?.race_days ?? 0), 0)} renner-koersdagen`)}${kpi('Zeges', wins, `${podia} podia · ${top10}× top 10`)}
      ${kpi('UCI-punten', pts, `Continental: ${rk(ctRank)} · Italië: ${rk(itRank)}`)}${kpi('Aanzien', rep.score, REP_NAME[repLevel(rep.score)])}
      <div class="card c6 compact"><h3>Renners</h3><table><tr><th>Renner</th><th class="num">Dagen</th><th class="num">Zeges</th><th class="num">Podia</th><th class="num">Top 10</th><th class="num">UCI</th><th class="num" title="Gemiddelde rating nu, en verschil met het begin van het seizoen">Gem</th></tr>
        ${riders.map(x => `<tr><td>${rlink(x.rr.id, x.rr.name, x.rr.nation)}${contractPills(s, x.rr.id)}</td><td class="num">${x.stt.race_days}</td><td class="num">${x.w || ''}</td><td class="num">${x.p3 || ''}</td><td class="num">${x.t10 || ''}</td><td class="num">${x.up || ''}</td>
          <td class="num">${Math.round(x.now)}${x.d != null && Math.abs(x.d) >= 0.5 ? ` <span class="${x.d > 0 ? 'ok' : 'warn'}" style="font-size:11px">${x.d > 0 ? '▲' : '▼'}${Math.abs(x.d).toFixed(1)}</span>` : ''}</td></tr>`).join('')}</table></div>
      <div class="card c6 compact"><h3>Overwinningen (${winList.length})</h3>${winList.length ? `<table>${winList.map(w => `<tr><td>${w.date ? nlDate(w.date) : ''}</td><td><a href="/spel/koers/${esc(w.race_id)}">${lbl(w)}</a> <span class="muted">${esc(w.class)}</span></td><td>${rlink(w.rider_id, s.riders.get(w.rider_id)?.name ?? '', s.riders.get(w.rider_id)?.nation)}</td></tr>`).join('')}</table>` : '<p class="muted">Nog geen zeges.</p>'}
        ${gcs.length ? `<h3 style="margin-top:16px">Top 10 in een eindklassement</h3><table>${gcs.map(g => `<tr><td><a href="/spel/koers/${esc(g.race_id)}">${esc(g.name)}</a> <span class="muted">${esc(g.class)}</span></td><td>${rlink(g.rider_id, s.riders.get(g.rider_id)?.name ?? '', s.riders.get(g.rider_id)?.nation)}</td><td class="num">${g.rank}e</td></tr>`).join('')}</table>` : ''}
        ${big.length ? `<h3 style="margin-top:16px">.Pro- en WorldTour-koersen</h3><table>${big.map(b => `<tr><td><a href="/spel/koers/${esc(b.race_id)}">${esc(b.name)}</a> <span class="muted">${esc(b.class)}</span></td><td class="num">beste: ${b.best}e</td></tr>`).join('')}</table>` : ''}</div>
      <div class="card c6 compact"><h3>Financiën</h3><table><tr><td>Inkomsten</td><td class="num ok">${eur(fin.i)}</td></tr><tr><td>Uitgaven</td><td class="num">${eur(-fin.u)}</td></tr><tr><td><b>Kas</b></td><td class="num"><b>${eur(bal)}</b></td></tr></table><p><a href="/spel/financien">Alle financiën →</a></p></div>
      <div class="card c6 compact"><h3>Aanzien</h3><table>${rep.parts.map(p => `<tr><td>${esc(p.label)}</td><td class="muted">${esc(p.text)}</td><td class="num">${p.value}/${p.max}</td></tr>`).join('')}</table><p><a href="/spel/bestuur">Naar het bestuur →</a></p></div>
    </div>`;
  };
  registerEconomy(app, { getSeason, gpage, nlDate });
  registerScouting(app, { getSeason, gpage, nlDate, rlink, tlink, rng });
  registerSaves(app, { getSeason, closeSeason, SAVE, gpage, nlDate });
  registerWorld(app, { getSeason, gpage, nlDate, rlink, tlink, rng });
}
