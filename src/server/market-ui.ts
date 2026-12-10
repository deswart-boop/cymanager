/**
 * v0.11-onderdelen voor de pagina's: overnemen, afkoopclausule, stagiaires, stageverzoeken, transfermarkt-kaart.
 */
import type { Hono } from 'hono';
import { esc, eur } from './ui.ts';
import type { Season } from '../game/season.ts';
import { salaryView } from '../game/scouting.ts';
import { isScouted } from '../game/economy.ts';
import { rng, hashSeed } from '../import/util.ts';
import { offerBuy, pendingOffer, TYPES, startProspectScout, capacity } from '../game/scouting.ts';
import { clauseOf, buyBlocked, buyAsk, buySalaryAsk, marketValue, isStagiaire, stageBlocked, takeStagiaire, stageRequest, answerStageRequest, isKnownProspect,
  isReleased, inWindow, CONTI_WINDOW, DIRECT_WINDOW, STAGE_FROM, STAGE_MAX, mk } from '../game/market.ts';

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
  const pend = pendingOffer(s, id);
  if (pend) return '';
  const no = buyBlocked(s, id);
  if (no) return `<p class="muted" style="margin-top:10px">Overnemen: ${esc(no)}.</p>`;
  // voorinvullen met een schatting (exact pas na scouten)
  const R = rng(hashSeed(`${s.seed}-koopvoorstel-${id}`)); const exact = isScouted(s, id);
  const fee = Math.round(buyAsk(s, id) * (exact ? 1 : R.range(0.85, 1.15)) / 1000) * 1000;
  const sv = salaryView(s, id);
  const sal = exact ? buySalaryAsk(s, id) : Math.round(Math.max(buySalaryAsk(s, id) * R.range(0.88, 1.12), (sv.lo + sv.hi) / 2 * 0.6) / 500) * 500;
  return `<form method="post" action="/spel/koop/${id}" class="f" style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>Overnemen${isReleased(s, id) ? ' (mag gratis weg)' : ''}:</b>
    <label>afkoopsom € <input type="number" name="som" step="1000" min="0" value="${fee}" style="width:100px"></label>
    <label>salaris € <input type="number" name="salaris" step="500" min="1000" value="${sal}" style="width:100px"> per jaar</label>
    <label>t/m <select name="tm"><option>2027</option><option selected>2028</option><option>2029</option></select></label>
    ${clauseInput(s, id)}
    <button class="cta">Bod doen</button><span class="muted" style="font-size:12px">${exact ? 'Bedragen volgens je scout. ' : 'Ingevuld met een schatting; laat hem scouten voor betere bedragen. '}${esc(s.teams.get(r.teamId)?.name ?? '')} en de renner beslissen binnen 4–10 dagen. Venster t/m 15 juli. Zaakwaarnemer: 5% van het eerste jaarsalaris.</span></form>`;
}

/** Status van de transferperiodes en lopende zaken (op de scoutingpagina) */
export function marketCard(s: Season, rlink: (id: number, name: string, nation?: string | null) => string) {
  const d = s.date;
  const win = (w: [string, string], label: string) => `<li>${inWindow(d, w) ? '<span class="pill start">open</span>' : d < w[0] ? '<span class="pill">straks</span>' : '<span class="pill no">dicht</span>'} <b>${nl(w[0])} – ${nl(w[1])}</b>: ${label}</li>`;
  const rel = s.db.prepare('SELECT * FROM released').all() as any[];
  const offers = s.db.prepare("SELECT * FROM contract_offers WHERE kind = 'koop' ORDER BY id DESC LIMIT 10").all() as any[];
  const bids = s.db.prepare("SELECT * FROM transfer_bids ORDER BY id DESC LIMIT 8").all() as any[];
  return `<div class="card c12" id="markt"><h3>Transfermarkt</h3><ul class="list" style="font-size:14px">
    ${win(CONTI_WINDOW, 'renners van andere Continental-ploegen overnemen, en profs die hun WorldTeam of ProTeam gratis laat gaan (UCI: alleen in deze periode naar een Continental-ploeg)')}
    ${win(DIRECT_WINDOW, 'registratieperiode: grotere ploegen kunnen jouw renners meteen meenemen; daarna geldt een bod voor volgend seizoen')}
    ${win([STAGE_FROM, '2027-12-31'], `max. ${STAGE_MAX} stagiaires uit Italiaanse clubs (.1- en .2-koersen)`)}
    <li class="muted">Vanaf juni tonen grotere ploegen interesse in renners met een aflopend contract; overnamebiedingen vanaf 1 augustus. Overnames voor volgend seizoen komen in fase 6.</li></ul>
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
          <td>${mine ? '' : no ? `<span class="muted" style="font-size:12px">${stag.length >= STAGE_MAX ? 'max. bereikt' : s.date < STAGE_FROM ? 'vanaf 1 aug' : esc(no)}</span>` : `<form method="post" action="/spel/stagiaire/${row.id}"><button>🎓 Als stagiaire</button></form>`}</td></tr>`; }).join('')}</table>` : '<p class="muted">Nog geen beloften gevonden.</p>'}</div>`;
}

export function registerMarket(app: Hono, getSeason: () => Season | null) {
  const need = () => { const s = getSeason(); return s && s.manual ? s : null; };
  app.post('/spel/koop/:id', async c => {
    const s = need(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody(); const id = +c.req.param('id');
    const res = offerBuy(s, id, Math.max(0, Math.round(+f.som || 0)), Math.round(+f.salaris || 0), +f.tm || 2028, parseClause(f.clausule));
    return c.redirect(`/spel/renner/${id}?tab=contract&m=${encodeURIComponent(res.msg)}`);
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
