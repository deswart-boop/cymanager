/**
 * v0.11-onderdelen voor de pagina's: overnemen, afkoopclausule, stagiaires, stageverzoeken, transfermarkt-kaart.
 */
import type { Hono } from 'hono';
import { esc, eur } from './ui.ts';
import type { Season } from '../game/season.ts';
import { salaryView } from '../game/scouting.ts';
import { isScouted } from '../game/economy.ts';
import { rng, hashSeed } from '../import/util.ts';
import { offerBuy, offerNext, pendingOffer, TYPES, startProspectScout, capacity, riderRow } from '../game/scouting.ts';
import { nextBlocked, nextFee, nextSalaryAsk, isIncoming, rosterNext, pendingFor } from '../game/market.ts';
import { interest } from '../game/scouting.ts';
import { salaryRoom, roomLine, trust, TRUST_NAME, requestBlocked, requestMore, REASONS, boardBlocks, satisfactionFactors } from '../game/board.ts';
import { latestReport, reportFresh, RATING_NL } from '../game/reports.ts';
import { goalProgress } from '../game/manager.ts';
import { clauseOf, buyBlocked, buyAsk, buySalaryAsk, marketValue, isStagiaire, stageBlocked, takeStagiaire, stageRequest, answerStageRequest, isKnownProspect,
  isReleased, inWindow, contiWindow, directWindow, stageFrom, STAGE_MAX, mk } from '../game/market.ts';
import { Y, NY, D } from '../game/year.ts';

const nl = (d: string) => { const M = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']; return `${+d.slice(8)} ${M[+d.slice(5, 7) - 1]}`; };
const ghost = 'background:transparent;border:1px solid var(--acc);color:var(--acc)';

/** Invoerveld voor een afkoopclausule (leeg = geen clausule) */
export function clauseInput(s: Season, id: number) {
  const v = marketValue(s, id);
  return `<label title="Leeg = geen clausule. Een hoge clausule beschermt je tegen overnames, maar de renner vraagt dan meer salaris; een lage clausule geeft hem vrijheid en maakt hem goedkoper.">Afkoopclausule € <input type="number" name="clausule" step="5000" min="0" placeholder="geen" style="width:100px"></label>
    <span class="muted" style="font-size:12px">marktwaarde nu ± ${eur(v)}</span>`;
}
export const parseClause = (v: unknown) => { const n = Math.round(+String(v ?? '') || 0); return n >= 1000 ? n : null; };

/** Extra blok in de contractkaart van een renner */
export function marketBox(s: Season, id: number) {
  if (!s.manual || !s.focus) return '';
  const r = s.riders.get(id); if (!r) return '';
  const mine = r.teamId === s.focus;
  const out: string[] = [];
  if (mine) {
    if (isStagiaire(s, id)) {
      const st = s.db.prepare('SELECT * FROM stagiaires WHERE rider_id = ?').get(id) as any;
      out.push(`<div class="offerbox"><span class="pill inv">🎓 stagiaire</span> Sinds ${nl(st.since)}, van ${esc(s.teams.get(st.club_id)?.name ?? 'zijn club')}. Hij rijdt alleen .1- en .2-koersen en telt niet mee voor het maximum van 16. Wil je hem houden, bied hem hieronder een neoprofcontract aan; anders gaat hij na het seizoen terug naar zijn club.</div>`);
    } else {
      const cl = clauseOf(s, id);
      out.push(`<div class="muted" style="margin-top:8px">Afkoopclausule: ${cl ? `<b>${eur(cl)}</b> – een bod op of boven dit bedrag kun je niet weigeren` : 'geen – je beslist zelf over elk bod'} · marktwaarde ± ${eur(marketValue(s, id))}</div>`);
    }
    const q = stageRequest(s, id);
    if (q?.status === 'gevraagd') out.push(`<div class="offerbox"><span class="pill inv">🎓 stageverzoek</span> ${esc(s.teams.get(q.team_id)?.name ?? '')} wil hem van ${nl(q.from_date)} tot ${nl(q.to_date)} als stagiaire. Goed voor zijn ontwikkeling en jullie aanzien; hij mist wel jullie koersen in die periode.
      <form method="post" action="/spel/stagevraag/${id}" style="display:inline-flex;gap:6px"><button name="ja" value="1">Akkoord</button><button name="ja" value="0" style="${ghost}">Weigeren</button></form></div>`);
    else if (q?.status === 'akkoord') out.push(`<div class="offerbox"><span class="pill start">🎓 op stage</span> Rijdt van ${nl(q.from_date)} tot ${nl(q.to_date)} voor ${esc(s.teams.get(q.team_id)?.name ?? '')}.</div>`);
    return out.join('');
  }
  if (r.teamClass === 'CLUB') {
    if (!isKnownProspect(s, id)) return '<p class="muted">Een clubrenner die je scout nog niet heeft gezien.</p>';
    const no = stageBlocked(s, id);
    return `<div style="margin-top:12px"><b>Stagiaire</b> <span class="muted" style="font-size:12px">beloften van clubs mogen vanaf 1 augustus meerijden in .1- en .2-koersen (max. ${STAGE_MAX}); onkostenvergoeding € 1.500</span>
      ${no ? `<p class="warn">${esc(no)}.</p>` : `<form method="post" action="/spel/stagiaire/${id}" style="margin-top:8px"><button class="cta">🎓 Als stagiaire nemen</button></form>`}</div>`;
  }
  if (r.teamClass === 'FA') return '';
  const inc = isIncoming(s, id);
  if (inc) return `<div class="offerbox"><span class="pill start">➜ komt in ${NY()}</span> ${esc(r.name)} tekende op ${nl(inc.signed)} en komt per 1 januari ${NY()} naar jullie: ${eur(inc.salary)} per jaar t/m ${inc.until}${inc.fee ? `, afkoopsom ${eur(inc.fee)}` : ''}.</div>`;
  const pm = pendingFor(s, id);
  if (pm) return `<div class="offerbox"><span class="pill inv">✍ getekend</span> ${pm.team_id === r.teamId ? `${esc(r.name)} heeft verlengd bij ${esc(r.teamName)} t/m ${pm.until}.` : `${esc(r.name)} rijdt dit seizoen uit bij ${esc(r.teamName)} en heeft voor ${NY()} getekend bij <b>${esc(s.teams.get(pm.team_id)?.name ?? '')}</b> (t/m ${pm.until}).`} Hij is niet meer beschikbaar.</div>`;
  const pend = pendingOffer(s, id);
  if (pend) return '';
  const it = interest(s, id);
  const itLine = `<p style="margin-top:10px;font-size:13px">${it.level === 'ja' ? '🙂' : it.level === 'misschien' ? '😐' : '🙅'} <b>Interesse in jullie ploeg: ${it.level}</b> <span class="muted">– ${esc(it.why)}</span></p>`;
  const no = buyBlocked(s, id);
  const nb = nextBlocked(s, id);
  if (no && !nb) return itLine + nextForm(s, id) + `<p class="muted" style="margin-top:6px;font-size:12px">Hem meteen overnemen kan niet: ${esc(no)}.</p>`;
  if (no) return itLine + `<p class="muted" style="margin-top:10px">Overnemen: ${esc(no)}.${nb && s.date >= D('08-01') ? ` Voor ${NY()}: ${esc(nb)}.` : ''}</p>`;
  // voorinvullen met een schatting (exact pas na scouten)
  const R = rng(hashSeed(`${s.seed}-koopvoorstel-${id}`)); const exact = isScouted(s, id);
  const fee = Math.round(buyAsk(s, id) * (exact ? 1 : R.range(0.85, 1.15)) / 1000) * 1000;
  const sv = salaryView(s, id);
  const sal = exact ? buySalaryAsk(s, id) : Math.round(Math.max(buySalaryAsk(s, id) * R.range(0.88, 1.12), (sv.lo + sv.hi) / 2 * 0.6) / 500) * 500;
  return itLine + `<form method="post" action="/spel/koop/${id}" class="f" style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>Overnemen${isReleased(s, id) ? ' (mag gratis weg)' : ''}:</b>
    <label>afkoopsom € <input type="number" name="som" step="1000" min="0" value="${fee}" style="width:100px"></label>
    <label>salaris € <input type="number" name="salaris" step="500" min="1000" value="${sal}" style="width:100px"> per jaar</label>
    <label>t/m <select name="tm"><option>${Y()}</option><option selected>${NY()}</option><option>${NY() + 1}</option></select></label>
    ${clauseInput(s, id)}
    <button class="cta">Bod doen</button><span class="muted" style="font-size:12px">${exact ? 'Bedragen volgens je scout. ' : 'Ingevuld met een schatting; laat hem scouten voor betere bedragen. '}${esc(s.teams.get(r.teamId)?.name ?? '')} en de renner beslissen binnen 4–10 dagen. Venster t/m 15 juli. Zaakwaarnemer: 5% van het eerste jaarsalaris.</span></form>`;
}

/** Formulier: contract voor 2028 (renner van een andere ploeg) */
function nextForm(s: Season, id: number) {
  const r = s.riders.get(id)!; const fee = nextFee(s, id);
  const R = rng(hashSeed(`${s.seed}-volgendvoorstel-${id}`)); const exact = isScouted(s, id);
  const sal = Math.round(nextSalaryAsk(s, id) * (exact ? 1 : R.range(0.88, 1.12)) / 500) * 500;
  const feeV = fee ? Math.round(fee * (exact ? 1 : R.range(0.85, 1.15)) / 1000) * 1000 : 0;
  const expiring = (riderRow(s, id).contract_until ?? Y()) <= Y();
  const on = expiring && s.date >= D('07-15');
  return `<form method="post" action="/spel/volgend/${id}" class="f" style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>Contract voor ${NY()}:</b>
    ${fee ? `<label>afkoopsom € <input type="number" name="som" step="1000" min="0" value="${feeV}" style="width:100px"></label>` : '<span class="pill start">geen afkoopsom (contract loopt af)</span><input type="hidden" name="som" value="0">'}
    <label>salaris € <input type="number" name="salaris" step="500" min="1000" value="${sal}" style="width:100px"> per jaar</label>
    <label>t/m <select name="tm"><option>${NY()}</option><option selected>${NY() + 1}</option><option>${NY() + 2}</option></select></label>
    ${clauseInput(s, id)}<button class="cta">Aanbieden</button>
    <span class="muted" style="font-size:12px">Hij rijdt dit seizoen uit bij ${esc(r.teamName)} en komt op 1 januari. ${expiring ? `Andere ploegen willen hem ook${on ? ' – wacht niet te lang' : ''}.` : `${esc(r.teamName)} moet akkoord gaan met de afkoopsom.`} Selectie ${NY()}: ${rosterNext(s)} van 16.</span></form>
    <div class="muted" style="font-size:12px;margin-top:4px">${roomLine(s, sal, (NY() + 1), undefined, NY())}</div>`;
}

/** Scoutrapport (tekst + tabel) op de rennerspagina */
export function reportCard(s: Season, id: number) {
  const rep = latestReport(s, id); if (!rep) return '';
  const d = JSON.parse(rep.data); const fresh = reportFresh(s, rep);
  const sc = rep.staff_id ? (s.db.prepare('SELECT name FROM staff WHERE id = ?').get(rep.staff_id) as any)?.name : null;
  return `<div class="card" style="margin-top:14px"><h3>🔭 Scoutrapport <span>${nl(rep.date)}${sc ? ' · ' + esc(sc) : ''}${fresh ? '' : ' · <span class="warn">mogelijk verouderd</span>'}</span></h3>
    <p style="line-height:1.55">${esc(rep.text)}</p>
    <table><tr><th>Type</th><th class="num">Gemiddeld</th><th class="num">Potentie (schatting)</th><th class="num">Groei</th><th class="num">Piekleeftijd</th><th>Sterk</th><th>Zwak</th></tr>
    <tr><td>${esc(d.type)}</td><td class="num">${d.average}</td><td class="num">${d.potential - d.err}–${d.potential + d.err}</td><td class="num">${d.growth > 0 ? '+' + d.growth : '0'}</td><td class="num">± ${d.peak}</td><td>${esc(d.strong.join(', '))}</td><td>${esc(d.weak.join(', '))}</td></tr></table></div>`;
}

/** Salarisruimte (dit seizoen en 2028) */
export function roomCard(s: Season, cls = 'c6') {
  const a = salaryRoom(s, Y()), b = salaryRoom(s, Y() + 1);
  const f = (v: number) => v === 0 ? '–' : v < 0 ? `− ${eur(-v)}` : eur(v);
  const cell = (v: number, strong: boolean) => strong ? `<b style="color:${v < 0 ? '#ff7a7a' : 'var(--ok,#6fdc8c)'}">${f(v)}</b>` : f(v);
  const row = (l: string, x: number, y: number, strong = false) => `<tr><td>${strong ? '<b>' + l + '</b>' : l}</td><td class="num">${cell(x, strong)}</td><td class="num">${cell(y, strong)}</td></tr>`;
  return `<div class="card ${cls}" id="salaris"><h3>Salarisruimte</h3><table><tr><th></th><th class="num">${Y()}</th><th class="num">${Y() + 1}</th></tr>
    ${row('Rennersbudget bestuur', a.budget, b.budget)}${row('Salarissen', -a.pay, -b.pay)}${row('Gereserveerd (bedenktijd)', -a.reserved, -b.reserved)}${row('Ruimte', a.room, b.room, true)}</table>
    <p class="muted" style="font-size:12px">${Y() + 1}: vertrekkers tellen niet mee, verlengingen met hun nieuwe salaris, aanwinsten voor ${Y() + 1} wel. Het budget voor ${Y() + 1} is voorlopig gelijk aan dit jaar. Over het budget heen mag: het verschil komt uit de kas, maar het bestuur kijkt mee. <a href="/spel/bestuur#salaris">Meer ruimte vragen bij het bestuur →</a></p></div>`;
}

/** Aanwinsten voor 2028 */
export function incomingCard(s: Season, rlink: (id: number, name: string, nation?: string | null) => string) {
  const rows = s.db.prepare('SELECT * FROM incoming ORDER BY signed').all() as any[];
  if (!rows.length) return '';
  return `<div class="card c12"><h3>Komt in ${NY()} <span>${rows.length} renner${rows.length > 1 ? 's' : ''} · selectie ${NY()}: ${rosterNext(s)} van 16</span></h3><table><tr><th>Renner</th><th>Komt van</th><th class="num">Lft</th><th class="num">Gem</th><th class="num">Salaris</th><th class="num">t/m</th><th class="num">Afkoopsom</th></tr>
    ${rows.map(x => { const r = s.riders.get(x.rider_id); return r ? `<tr><td>${rlink(r.id, r.name, r.nation)}</td><td>${esc(s.teams.get(x.from_team)?.name ?? '')}</td><td class="num">${r.age}</td><td class="num">${r.avg}</td><td class="num">${eur(x.salary)}</td><td class="num">${x.until}</td><td class="num">${x.fee ? eur(x.fee) : '–'}</td></tr>` : ''; }).join('')}</table></div>`;
}

/** Bestuur: tevredenheid (met factoren) en verzoek om meer salarisruimte. Geldzaken zelf staan op Financiën. */
export function boardCard(s: Season) {
  const t = trust(s); const no = requestBlocked(s);
  const log = s.db.prepare('SELECT * FROM board_log ORDER BY id DESC LIMIT 6').all() as any[];
  const reqs = s.db.prepare('SELECT * FROM board_requests ORDER BY id DESC LIMIT 6').all() as any[];
  const riders = s.teams.get(s.focus!)!.riders.map(id => s.riders.get(id)!).sort((a, b) => b.avg - a.avg);
  const room = salaryRoom(s, Y()).room;
  const hist = (s.db.prepare('SELECT date, value FROM board_log ORDER BY id').all() as any[]);
  const pts = [{ date: D('01-01'), value: 60 }, ...hist, { date: s.date, value: t }];
  const W = 420, H = 44, xs = (i: number) => 8 + i * (W - 16) / Math.max(1, pts.length - 1), ys = (v: number) => H - 6 - v * (H - 12) / 100;
  return `<div class="card c5 compact"><h3>Tevredenheid van het bestuur</h3><div style="display:flex;gap:16px;align-items:center"><div class="huge" style="font-size:40px">${t}</div><div><b>${TRUST_NAME(t)}</b><div class="bar" style="width:200px"><i class="${t >= 50 ? 'ok' : ''}" style="width:${t}%;${t < 30 ? 'background:#ff7a7a' : ''}"></i></div></div></div>
    ${pts.length > 2 ? `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W}px;margin-top:8px"><polyline fill="none" stroke="var(--gold)" stroke-width="2" points="${pts.map((p, i) => `${xs(i).toFixed(1)},${ys(p.value).toFixed(1)}`).join(' ')}"/></svg>` : ''}
    <table style="margin-top:8px">${satisfactionFactors(s).map(f => `<tr><td>${f.good ? '✅' : '⚠️'} ${f.label}</td><td class="muted" style="white-space:normal">${esc(f.text)}</td></tr>`).join('')}</table>
    ${boardBlocks(s) ? '<p class="warn">Het bestuur keurt geen nieuwe contracten goed tot de salarissen weer binnen het budget vallen.</p>' : ''}
    ${log.length ? `<details style="margin-top:8px"><summary class="muted">Laatste veranderingen</summary><ul class="list" style="font-size:13px">${log.map(l => `<li>${nl(l.date)}: ${l.value} – ${esc(l.why)}</li>`).join('')}</ul></details>` : ''}
    <details><summary class="muted" style="cursor:pointer;font-size:12px">Hoe werkt het?</summary><p class="muted" style="font-size:12px;margin:4px 0 0">Elke maand telt mee: doelen op schema (+1) of achter (−1), salarissen boven het budget en een rode kas (−). Op 12 december volgt de seizoensevaluatie: per gehaald doel +4, per gemist doel −5, en een besluit over je contract. Cijfers staan op <a href="/spel/financien">Financiën</a>.</p></details></div>
    <div class="card c12 compact" id="salaris"><h3>Meer salarisruimte vragen <span>huidige ruimte ${Y()}: ${room < 0 ? `<b style="color:#ff7a7a">− ${eur(-room)}</b>` : eur(room)} · <a href="/spel/financien?tab=salarissen">details</a></span></h3>
    ${no ? `<p class="muted">${esc(no)}.</p>` : `<form method="post" action="/spel/bestuur/verzoek" class="filterbar" style="margin:0">
      <label>Bedrag € <input type="number" name="bedrag" step="1000" min="1000" value="${Math.max(5000, Math.round(-Math.min(0, room) / 1000) * 1000 + 5000)}" style="width:110px"> per jaar</label>
      <label>Reden <select name="reden">${Object.entries(REASONS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      <label>Voor renner <select name="renner"><option value="">–</option>${riders.map(r => `<option value="${r.id}">${esc(r.name)} (${r.avg})</option>`).join('')}${(s.db.prepare('SELECT rider_id FROM shortlist').all() as any[]).map(x => s.riders.get(x.rider_id)).filter(Boolean).map(r => `<option value="${r!.id}">${esc(r!.name)} – shortlist</option>`).join('')}</select></label>
      <button>Verzoek indienen</button></form>
      <p class="muted" style="font-size:12px">Het bestuur kijkt naar zijn tevredenheid, jullie aanzien, de kas en hoe groot het verzoek is. Antwoord binnen 3–7 dagen: ja, ja met voorwaarde, deels of nee. Eén verzoek per twee maanden.</p>`}
    ${reqs.length ? `<table style="margin-top:8px"><tr><th>Datum</th><th class="num">Gevraagd</th><th>Reden</th><th>Uitkomst</th><th class="num">Toegekend</th></tr>${reqs.map(q => `<tr><td>${nl(q.made)}</td><td class="num">${eur(q.amount)}</td><td>${esc(REASONS[q.reason] ?? q.reason)}</td><td style="white-space:normal">${q.status === 'wacht' ? '<span class="pill req">wacht op antwoord</span>' : `<span class="pill ${q.status === 'nee' ? 'no' : 'start'}">${esc(q.status)}</span> <span class="muted">${esc(q.answer ?? '')}</span>`}</td><td class="num">${q.granted ? eur(q.granted) : '–'}</td></tr>`).join('')}</table>` : ''}</div>`;
}

/** Status van de transferperiodes en lopende zaken (op de scoutingpagina) */
export function marketCard(s: Season, rlink: (id: number, name: string, nation?: string | null) => string) {
  const d = s.date;
  const win = (w: [string, string], label: string) => `<li>${inWindow(d, w) ? '<span class="pill start">open</span>' : d < w[0] ? '<span class="pill">straks</span>' : '<span class="pill no">dicht</span>'} <b>${nl(w[0])} – ${nl(w[1])}</b>: ${label}</li>`;
  const rel = s.db.prepare('SELECT * FROM released').all() as any[];
  const offers = s.db.prepare("SELECT * FROM contract_offers WHERE kind = 'koop' ORDER BY id DESC LIMIT 10").all() as any[];
  const bids = s.db.prepare("SELECT * FROM transfer_bids ORDER BY id DESC LIMIT 8").all() as any[];
  return `<div class="card c12" id="markt"><h3>Transfermarkt</h3><ul class="list" style="font-size:14px">
    ${win(contiWindow(), 'renners van andere Continental-ploegen overnemen, en profs die hun WorldTeam of ProTeam gratis laat gaan (UCI: alleen in deze periode naar een Continental-ploeg)')}
    ${win(directWindow(), 'registratieperiode: grotere ploegen kunnen jouw renners meteen meenemen; daarna geldt een bod voor volgend seizoen')}
    ${win([stageFrom(), D('12-31')], `max. ${STAGE_MAX} stagiaires uit Italiaanse clubs (.1- en .2-koersen)`)}
    <li class="muted">Vanaf juni tonen grotere ploegen interesse in renners met een aflopend contract; overnamebiedingen vanaf 1 augustus. Overstappen gaan in op 1 januari.</li></ul>
    ${rel.length ? `<h4 style="margin:10px 0 4px">Profs die gratis weg mogen</h4><table><tr><th>Renner</th><th>Ploeg</th><th class="num">Lft</th><th class="num">Gem</th></tr>${rel.map(x => { const r = s.riders.get(x.rider_id); return r ? `<tr><td>${rlink(r.id, r.name, r.nation)}${r.teamId === s.focus ? ' <span class="pill done">bij jou</span>' : ''}</td><td>${esc(s.teams.get(x.team_id)?.name ?? '')}</td><td class="num">${r.age}</td><td class="num">${r.avg}</td></tr>` : ''; }).join('')}</table>` : ''}
    ${offers.length ? `<h4 style="margin:10px 0 4px">Jouw overnamebiedingen</h4><table>${offers.map(o => { const r = s.riders.get(o.rider_id); return `<tr><td>${r ? rlink(r.id, r.name, r.nation) : ''}</td><td class="num">${eur(o.fee)}</td><td class="num">${eur(o.salary)}/jr t/m ${o.until}</td><td><span class="pill ${o.status === 'getekend' ? 'start' : o.status === 'bedenktijd' ? 'req' : 'no'}">${esc(o.status)}</span> <span class="muted">${esc(o.answer ?? '')}</span></td></tr>`; }).join('')}</table>` : ''}
    ${bids.length ? `<h4 style="margin:10px 0 4px">Biedingen op jouw renners</h4><table>${bids.map(b => { const r = s.riders.get(b.rider_id); return `<tr><td>${r ? rlink(r.id, r.name, r.nation) : ''}</td><td>${esc(s.teams.get(b.team_id)?.name ?? '')}</td><td class="num">${b.fee ? eur(b.fee) : 'aflopend contract'}</td><td>${b.direct ? 'meteen' : 'na het seizoen'}</td><td><span class="pill ${b.status === 'open' ? 'inv' : b.status === 'verkocht' || b.status === 'getekend' ? 'bad' : 'no'}">${esc(b.status)}</span></td></tr>`; }).join('')}</table>` : ''}</div>`;
}

/** Beloften-kaart op de scoutingpagina */
export function prospectCard(s: Season, rlink: (id: number, name: string, nation?: string | null) => string, rng: (s: Season, id: number, key: string, v: number) => string) {
  const cap = capacity(s);
  const known = s.db.prepare(`SELECT r.* FROM prospect_known k JOIN riders r ON r.id = k.rider_id ORDER BY r.potential DESC`).all() as any[];
  const stag = [...mk(s).stag];
  return `<div class="card c12" id="beloften"><h3>Beloften en stagiaires <span>${stag.length} van ${STAGE_MAX} stagiaires</span></h3>
    <form method="post" action="/spel/scout/beloften" class="filterbar" style="margin:0"><b>Italiaanse clubs afzoeken</b>
      <label>Type <select name="type"><option value="">alle</option>${Object.entries(TYPES).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      <button ${cap.used >= cap.max ? 'disabled' : ''}>Scout sturen</button><span class="muted" style="font-size:12px">2–3 weken; je scout tipt 6 beloften van clubploegen. Vanaf 1 augustus kun je er ${STAGE_MAX} als stagiaire nemen.</span></form>
    ${known.length ? `<table style="margin-top:10px"><tr><th>Renner</th><th>Club</th><th class="num">Lft</th><th class="num">Gem</th><th class="num">Potentie</th><th></th></tr>
      ${known.map(row => { const r = s.riders.get(row.id); if (!r) return ''; const mine = r.teamId === s.focus; const no = mine ? null : stageBlocked(s, row.id);
        return `<tr><td>${rlink(row.id, r.name, r.nation)}</td><td>${mine ? '<span class="pill inv">🎓 stagiaire bij jou</span>' : esc(r.teamName)}</td><td class="num">${r.age}</td><td class="num">${rng(s, row.id, 'average', row.average)}</td><td class="num">${rng(s, row.id, 'potential', row.potential)}</td>
          <td>${mine ? '' : no ? `<span class="muted" style="font-size:12px">${stag.length >= STAGE_MAX ? 'max. bereikt' : s.date < stageFrom() ? 'vanaf 1 aug' : esc(no)}</span>` : `<form method="post" action="/spel/stagiaire/${row.id}"><button>🎓 Als stagiaire</button></form>`}</td></tr>`; }).join('')}</table>` : '<p class="muted">Nog geen beloften gevonden.</p>'}</div>`;
}

export function registerMarket(app: Hono, getSeason: () => Season | null) {
  const need = () => { const s = getSeason(); return s && s.manual ? s : null; };
  app.post('/spel/koop/:id', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody(); const id = +c.req.param('id');
    const res = offerBuy(s, id, Math.max(0, Math.round(+f.som || 0)), Math.round(+f.salaris || 0), +f.tm || NY(), parseClause(f.clausule));
    return c.redirect(`/spel/renner/${id}?tab=contract&m=${encodeURIComponent(res.msg)}`);
  });
  app.post('/spel/volgend/:id', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody(); const id = +c.req.param('id');
    const res = offerNext(s, id, Math.max(0, Math.round(+f.som || 0)), Math.round(+f.salaris || 0), +f.tm || (NY() + 1), parseClause(f.clausule));
    return c.redirect(`/spel/renner/${id}?tab=contract&m=${encodeURIComponent(res.msg)}`);
  });
  app.post('/spel/bestuur/verzoek', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    const err = requestMore(s, Math.round(+f.bedrag || 0), String(f.reden ?? 'algemeen'), f.renner ? +f.renner : null);
    return c.redirect('/spel/bestuur?m=' + encodeURIComponent(err ? `Niet gelukt: ${err}` : 'Verzoek ingediend. Het bestuur antwoordt binnen 3–7 dagen.') + '#salaris');
  });
  app.post('/spel/stagiaire/:id', c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const id = +c.req.param('id'); const err = takeStagiaire(s, id);
    return c.redirect(`/spel/renner/${id}?tab=contract&m=${encodeURIComponent(err ? `Niet gelukt: ${err}` : `${s.riders.get(id)?.name} rijdt mee als stagiaire.`)}`);
  });
  app.post('/spel/stagevraag/:id', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody(); const id = +c.req.param('id');
    const err = answerStageRequest(s, id, f.ja === '1');
    return c.redirect(`/spel/renner/${id}?tab=contract&m=${encodeURIComponent(err ? `Niet gelukt: ${err}` : f.ja === '1' ? 'Akkoord: hij gaat op stage.' : 'Verzoek geweigerd.')}`);
  });
  app.post('/spel/scout/beloften', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    const err = startProspectScout(s, f.type ? String(f.type) : undefined);
    return c.redirect('/spel/scouting?m=' + encodeURIComponent(err ? `Niet gelukt: ${err}` : 'Je scout gaat langs de Italiaanse clubs.') + '#beloften');
  });
}
