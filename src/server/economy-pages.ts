/**
 * Fase 5-pagina's: financiën, sponsors, staf (+ markt, delegeren, trainingskamp).
 */
import type { Hono } from 'hono';
import { roomCard } from './market-ui.ts';
import { BUS_KIND } from '../game/economy.ts';
import { salaryRoom } from '../game/board.ts';
import { staffAsk, staffPending, staffNext, staffLeaving, offerStaffExtension } from '../game/staffcontract.ts';
/** T/m-kolom van een staflid: jaar links, daarachter de stand of "verlengen" */
function staffContractCell(s: Season, x: any) {
  const until = x.until ?? Y();
  const yr = until <= Y() ? `<span class="pill req">${until}</span>` : `<span>${until}</span>`;
  const nx = staffNext(s, x.id), p = staffPending(s, x.id);
  if (nx) return `${yr} <span class="ok" style="font-size:12px">→ ${nx.until} verlengd</span>`;
  if (staffLeaving(s, x.id)) return `${yr} <span class="pill bad">↗ vertrekt</span>`;
  if (p) return `${yr} <span class="pill req" title="Antwoord uiterlijk ${p.decide}">⏳ bedenktijd</span>`;
  if (until > Y()) return yr;
  const last = s.db.prepare("SELECT * FROM staff_offers WHERE staff_id = ? ORDER BY id DESC LIMIT 1").get(x.id) as any;
  const ask = staffAsk(s, x.id, NY());
  return `${yr} <details style="display:inline-block"><summary style="cursor:pointer;color:var(--acc);font-size:12px;display:inline">verlengen</summary>
    <form method="post" action="/spel/staf/verlengen/${x.id}" style="display:flex;gap:6px;align-items:center;margin-top:6px"><select name="tm"><option>${NY()}</option><option>${NY() + 1}</option></select>
    <input type="number" name="salaris" step="500" min="1000" value="${last?.status === 'tegenbod' ? ask : ask}" style="width:90px"><button>Aanbieden</button></form>${last?.status === 'tegenbod' ? `<div class="muted" style="font-size:11px">${esc(last.answer)}</div>` : ''}</details>`;
}
import { esc, flag, eur } from './ui.ts';
import type { Season } from '../game/season.ts';
import {
  balance, SLOT_NL, MATERIAL_SLOTS, MATERIAL_NEED, BRANDS, ROLE_NL, ROLE_EFFECT, type Role, type Slot, teamStaff, delegationMode,
  acceptSponsor, rejectSponsor, buyoutCost, PARTTIME, hireStaff, fireStaff, teamReputation, staffQ, scoutWidth, CAMP_PLACES, bookCamp, materialOf,
} from '../game/economy.ts';
import { addDays } from '../import/util.ts';
import { Y, NY, D } from '../game/year.ts';

interface Ctx { getSeason: () => Season | null; gpage: (t: string, s: Season, b: string, f?: string) => string; nlDate: (d: string) => string }

export const CAT_NL: Record<string, string> = {
  sponsors: 'Sponsors', startgeld: 'Startgeld', prijzengeld: 'Prijzengeld', bonus: 'Sponsorbonussen', salarissen: 'Salarissen renners', staf: 'Staf',
  reizen: 'Reizen en hotels', inschrijving: 'Inschrijfgeld', materiaal: 'Materiaal', voertuigen: 'Voertuigen', verzekering: 'Verzekering', licentie: 'Licentie',
  training: 'Trainingskampen', ontslag: 'Ontslagvergoedingen', afkoop: 'Afkoop sponsorcontracten', transfer: 'Transfers (afkoopsommen)', zaakwaarnemer: 'Zaakwaarnemers', opleiding: 'Opleidingsvergoedingen', stagiaire: 'Stagiaires',
};
const stars = (q: number) => '★'.repeat(q) + '<span class="muted">' + '★'.repeat(5 - q) + '</span>';
const DELEG: [string, string, string][] = [
  ['selectie', 'Selectie en tactiek', 'automatisch: de ploegleider kiest selectie en tactiek, de klok stopt niet meer · voorstel: de klok stopt, het voorstel staat klaar'],
  ['programma', 'Koersprogramma (.1 en .2)', 'automatisch: de ploegleider meldt de ploeg elke maand aan voor koersen · uitnodigingen beantwoord je altijd zelf'],
  ['trainingsplan', 'Trainingsplan', 'automatisch: de trainer plant elke renner richting zijn doelen (intensief → koersspecifiek → taper → rust) en laat vermoeide renners rusten'],
  ['contracten', 'Biedingen en stageverzoeken', 'automatisch: de ploegleider verkoopt als een bod ruim boven de marktwaarde ligt en weigert anders, en laat talenten op stage gaan · de klok stopt er niet meer voor'],
  ['sponsors', 'Materiaalsponsors', 'automatisch: de commercieel medewerker accepteert betere aanbiedingen zelf · voorstel: je krijgt zijn advies erbij'],
];

export function registerEconomy(app: Hono, { getSeason, gpage, nlDate }: Ctx) {
  const need = (c: any) => { const s = getSeason(); return s && s.manual ? s : null; };
  const contract = (s: Season) => JSON.parse((s.db.prepare("SELECT value FROM game WHERE key = 'contract'").get() as any).value);

  // ------------------------------------------------ financiën
  app.get('/spel/financien', c => {
    const s = need(c); if (!s) return c.redirect('/spel');
    const k = contract(s); const b = k.breakdown ?? {};
    const bal = balance(s.db);
    const cats = s.db.prepare('SELECT category, sum(amount) a FROM finance WHERE date >= ? GROUP BY category ORDER BY a DESC').all(D('01-01')) as any[];
    const catSum = new Map(cats.map(x => [x.category, x.a as number]));
    const inc = cats.filter(x => x.a > 0), exp = cats.filter(x => x.a < 0);
    const months = s.db.prepare(`SELECT substr(date, 1, 7) m, sum(CASE WHEN amount > 0 THEN amount ELSE 0 END) i, sum(CASE WHEN amount < 0 THEN amount ELSE 0 END) u FROM finance WHERE date >= ? GROUP BY m ORDER BY m`).all(D('01-01')) as any[];
    let run = 0;
    const max = Math.max(1, ...months.map(m => Math.max(m.i, -m.u)));
    const room = salaryRoom(s, Y());
    // ---- begroting tegenover werkelijk
    const frac = Math.min(1, Math.max(0.02, (Date.parse(s.date) - Date.parse(D('01-01'))) / (365 * 864e5)));
    const plan: [string, number, string[]][] = [['Salarissen renners', b.riders, ['salarissen']], ['Staf', b.staff, ['staf', 'ontslag']], ['Reizen, hotels, inschrijvingen', b.travel, ['reizen', 'inschrijving', 'hotels']],
      ['Materiaal', b.material, ['materiaal']], ['Voertuigen', b.vehicles, ['voertuigen']], ['Licentie', b.licence, ['licentie']], ['Verzekering', b.insurance, ['verzekering']]];
    const begroting = `<div class="dash"><div class="card c12"><h3>Begroting van het bestuur tegenover werkelijk <span>${Math.round(frac * 100)}% van het seizoen voorbij</span></h3>
      <table><tr><th>Post</th><th class="num">Begroot (jaar)</th><th class="num">Tot nu toe</th><th style="width:34%">Verbruikt</th><th class="num">Over</th></tr>
      ${plan.map(([l, v, keys]) => { const used = -keys.reduce((a, key) => a + Math.min(0, catSum.get(key) ?? 0), 0); const pct = v ? used / v : 0;
        return `<tr><td>${l}</td><td class="num">${eur(v ?? 0)}</td><td class="num">${eur(used)}</td><td><div class="bar"><i class="${pct <= frac + 0.05 ? 'ok' : ''}" style="width:${Math.min(100, pct * 100)}%;${pct > frac + 0.1 ? 'background:#ff7a7a' : ''}"></i></div><span class="muted" style="font-size:11px">${Math.round(pct * 100)}%</span></td><td class="num">${eur((v ?? 0) - used)}</td></tr>`; }).join('')}
      <tr><td><b>Totaal</b></td><td class="num"><b>${eur(b.total ?? k.budget)}</b></td><td colspan="3"></td></tr></table>
      <p class="muted" style="font-size:12px">Groen: op of onder schema voor dit moment van het seizoen; rood: duidelijk erboven. Eenmalige posten (afkoopsommen, zaakwaarnemers, stagiaires, trainingskampen) vallen buiten de begroting en gaan direct uit de kas.</p></div></div>`;
    // ---- salarissen
    const riders = s.teams.get(s.focus!)!.riders.map(id => ({ r: s.riders.get(id)!, row: s.db.prepare('SELECT salary, contract_until FROM riders WHERE id = ?').get(id) as any })).sort((a, b) => b.row.salary - a.row.salary);
    const staff = s.db.prepare('SELECT * FROM staff WHERE team_id = ? ORDER BY salary DESC').all(s.focus) as any[];
    const incoming = s.db.prepare('SELECT * FROM incoming').all() as any[];
    const nxt = (id: number) => s.db.prepare('SELECT salary, until FROM contract_next WHERE rider_id = ?').get(id) as any;
    const leaving = (id: number) => !!s.db.prepare('SELECT 1 FROM leaving WHERE rider_id = ?').get(id);
    const salarissen = `<div class="dash">${roomCard(s, 'c12')}
      <div class="card c7"><h3>Renners <span>${eur(riders.reduce((a, x) => a + x.row.salary, 0))} per jaar</span></h3><table><tr><th>Renner</th><th>T/m</th><th class="num">${Y()}</th><th class="num">${NY()}</th></tr>
      ${riders.map(({ r, row }) => { const n = nxt(r.id); const s28 = leaving(r.id) ? '<span class="pill bad">vertrekt</span>' : n ? eur(n.salary) : row.contract_until >= NY() ? eur(row.salary) : '<span class="muted">–</span>';
        return `<tr><td>${flag(r.nation)} <a href="/spel/renner/${r.id}?tab=contract">${esc(r.name)}</a></td><td>${n ? `${row.contract_until} → ${n.until}` : row.contract_until}</td><td class="num">${eur(row.salary)}</td><td class="num">${s28}</td></tr>`; }).join('')}
      ${incoming.map(x => { const r = s.riders.get(x.rider_id); return r ? `<tr><td>${flag(r.nation)} <a href="/spel/renner/${r.id}">${esc(r.name)}</a> <span class="pill start">komt in ${NY()}</span></td><td>${x.until}</td><td class="num muted">–</td><td class="num">${eur(x.salary)}</td></tr>` : ''; }).join('')}</table></div>
      <div class="card c5"><h3>Staf <span>${eur(staff.reduce((a, x) => a + x.salary, 0))} per jaar</span></h3><table><tr><th>Naam</th><th>T/m</th><th class="num">Salaris</th></tr>
      ${staff.map(x => `<tr><td>${esc(x.name)} <span class="muted">${esc(x.role)}</span></td><td>${x.until}</td><td class="num">${eur(x.salary)}</td></tr>`).join('')}</table>
      <p class="muted" style="font-size:12px">Stafsalarissen vallen onder de post Staf van de begroting, niet onder het rennersbudget.</p></div></div>`;
    // ---- grootboek met filter
    const fpost = c.req.query('post') ?? ''; const fmaand = c.req.query('maand') ?? '';
    const ledger = s.db.prepare(`SELECT * FROM finance WHERE (? = '' OR category = ?) AND (? = '' OR substr(date, 1, 7) = ?) ORDER BY date DESC, id DESC LIMIT 500`).all(fpost, fpost, fmaand, fmaand) as any[];
    const lsum = ledger.reduce((a, l) => a + l.amount, 0);
    const grootboek = `<form method="get" action="/spel/financien" class="filterbar"><input type="hidden" name="tab" value="grootboek">
      <label>Post <select name="post" onchange="this.form.submit()"><option value="">alle</option>${cats.map(x => `<option value="${esc(x.category)}"${x.category === fpost ? ' selected' : ''}>${CAT_NL[x.category] ?? x.category}</option>`).join('')}</select></label>
      <label>Maand <select name="maand" onchange="this.form.submit()"><option value="">alle</option>${months.map(m => `<option${m.m === fmaand ? ' selected' : ''}>${m.m}</option>`).join('')}</select></label>
      <span class="muted">${ledger.length} boekingen · saldo ${eur(lsum)}</span></form>
      <table><tr><th>Datum</th><th>Post</th><th>Omschrijving</th><th class="num">Bedrag</th></tr>${ledger.map(l => `<tr><td>${nlDate(l.date)}</td><td>${CAT_NL[l.category] ?? l.category}</td><td style="white-space:normal">${l.race_id ? `<a href="/spel/koers/${esc(l.race_id)}">${esc(l.description ?? '')}</a>` : esc(l.description ?? '')}</td><td class="num ${l.amount > 0 ? 'ok' : ''}">${eur(l.amount)}</td></tr>`).join('')}</table>`;
    // ---- overzicht
    const warn = [bal < 0 ? `De kas staat ${eur(-bal)} rood.` : '', room.room < 0 ? `De salarissen liggen ${eur(-room.room)} boven het rennersbudget.` : ''].filter(Boolean);
    const overzicht = `${warn.length ? `<div class="act"><span class="t">⚠️ ${warn.join(' ')} Het bestuur kijkt mee.</span></div>` : ''}<div class="dash">
      <div class="card c4"><h3>Kas</h3><div class="huge" style="color:${bal < 0 ? '#ff7a7a' : 'var(--gold)'}">${eur(bal)}</div><p class="muted">Sponsorgeld komt maandelijks binnen; salarissen en vaste lasten gaan er maandelijks af, reiskosten per koers.</p></div>
      <div class="card c4"><h3>Inkomsten</h3><table>${inc.map(x => `<tr><td>${CAT_NL[x.category] ?? x.category}</td><td class="num ok">${eur(x.a)}</td></tr>`).join('') || '<tr><td class="muted">Nog niets</td></tr>'}</table></div>
      <div class="card c4"><h3>Uitgaven</h3><table>${exp.reverse().map(x => `<tr><td>${CAT_NL[x.category] ?? x.category}</td><td class="num">${eur(-x.a)}</td></tr>`).join('') || '<tr><td class="muted">Nog niets</td></tr>'}</table></div>
      <div class="card c12"><h3>Per maand</h3><table><tr><th>Maand</th><th class="num">Inkomsten</th><th></th><th class="num">Uitgaven</th><th class="num">Kas</th></tr>${months.map(m => { run += m.i + m.u;
        return `<tr><td>${m.m}</td><td class="num ok">${eur(m.i)}</td><td style="width:40%"><div class="bar"><i class="ok" style="width:${100 * m.i / max}%"></i></div><div class="bar"><i style="width:${-100 * m.u / max}%;background:#ff7a7a"></i></div></td><td class="num">${eur(-m.u)}</td><td class="num ${run < 0 ? 'warn' : ''}">${eur(run)}</td></tr>`; }).join('')}</table>
        <p class="muted" style="font-size:12px">Prijzengeld volgens de UCI-schaal 2026 (bv. winnaar van een 1.2-koers € 2.425, van een rit in een 2.2 € 1.205). Bij rittenkoersen vanaf .1 betaalt de organisator de hotels.</p></div></div>`;
    return c.html(gpage('Financiën', s, `<h1>Financiën</h1><div class="sub">Begroting ${Y()}: ${eur(k.budget)} · kas ${eur(bal)} · bijgewerkt t/m ${nlDate(s.date)}</div>
    <div class="tabs" data-default="overzicht"><a href="#overzicht" data-tab="overzicht">Overzicht</a><a href="#begroting" data-tab="begroting">Begroting</a><a href="#salarissen" data-tab="salarissen">Salarissen</a><a href="#grootboek" data-tab="grootboek">Grootboek</a></div>
    <section class="tab" id="tab-overzicht">${overzicht}</section><section class="tab" id="tab-begroting">${begroting}</section><section class="tab" id="tab-salarissen">${salarissen}</section><section class="tab" id="tab-grootboek">${grootboek}</section>`));
  });

  // ------------------------------------------------ sponsors
  app.get('/spel/sponsors', c => {
    const s = need(c); if (!s) return c.redirect('/spel');
    const act = s.db.prepare("SELECT * FROM sponsors WHERE status = 'actief'").all() as any[];
    const offers = s.db.prepare("SELECT * FROM sponsors WHERE status = 'aanbod' ORDER BY expires").all() as any[];
    const hist = s.db.prepare("SELECT * FROM sponsors WHERE status IN ('afgewezen','verlopen','beeindigd') ORDER BY id DESC LIMIT 20").all() as any[];
    const mat = materialOf(s, s.focus!);
    const cq = staffQ(s, 'commercieel');
    const bySlot = (sl: string) => act.find(x => x.slot === sl);
    const extraCo = act.filter(x => x.slot === 'co').slice(1);
    const row = (sl: Slot) => { const x = bySlot(sl);
      return `<tr><td>${SLOT_NL[sl]}</td><td>${x ? `<b>${esc(x.brand)}</b>${sl === 'bus' ? ` <span class="muted">(${BUS_KIND(x.quality)})</span>` : ''}` : `<span class="muted">${sl.startsWith('shirt') ? '– vrij –' : sl === 'auto' ? '– eigen auto’s (lease) –' : sl === 'bus' ? '– geen bus: busje en auto’s –' : '– zelf inkopen –'}</span>`}</td><td>${MATERIAL_SLOTS.includes(sl) ? stars(Math.round(mat[sl])) : x ? stars(x.quality) : ''}</td>
        <td class="num">${x?.cash ? eur(x.cash) : ''}</td><td class="num">${x?.material ? eur(x.material) : MATERIAL_NEED[sl] ? `<span class="muted">−${eur(MATERIAL_NEED[sl])}</span>` : ''}</td><td>${x ? `t/m ${x.until}` : ''}</td>
        <td class="muted" style="font-size:12px;white-space:normal">${[x?.bonus_win ? `${eur(x.bonus_win)} per zege` : '', x?.bonus_pro ? `${eur(x.bonus_pro)} per .Pro-koers` : ''].filter(Boolean).join(' · ')}</td></tr>`; };
    const mode = delegationMode(s.db, 'sponsors');
    return c.html(gpage('Sponsors', s, `<h1>Sponsors</h1><div class="sub">${cq ? `Commercieel medewerker aanwezig (kwaliteit ${cq}): vaker en betere aanbiedingen.` : 'Geen commercieel medewerker: weinig en kleine aanbiedingen. <a href="/spel/staf?rol=commercieel">Zoek er een →</a>'} · delegatie: ${mode}</div>
    <div class="dash">      ${offers.length ? '' : '<p class="muted c12" style="margin:0">Geen openstaande aanbiedingen; nieuwe komen in je postvak.</p>'}<div class="card c12 compact" id="aanbod"${offers.length ? '' : ' style="display:none"'}><h3>Aanbiedingen</h3>${offers.length ? `<table><tr><th>Plek</th><th>Merk</th><th>Kwaliteit</th><th class="num">Geld/jaar</th><th class="num">Materiaal/jaar</th><th>Contract</th><th>Geldig tot</th><th class="num" title="Wat het kost om je huidige contract op deze plek op te zeggen (50% van de resterende waarde)">Afkoop</th><th>Advies</th><th></th></tr>${offers.map(o => { const bo = buyoutCost(s, o.slot); return `<tr><td>${SLOT_NL[o.slot as Slot]}</td><td><b>${esc(o.brand)}</b></td><td>${stars(o.quality)}</td>
        <td class="num">${o.cash ? eur(o.cash) : ''}</td><td class="num">${o.material ? eur(o.material) : ''}</td><td>t/m ${o.until}</td><td>${nlDate(o.expires)}</td><td class="num">${bo.cost ? `<span class="warn" title="Contract met ${esc(bo.current.brand)} loopt t/m ${bo.current.until}">${eur(bo.cost)}</span>` : '–'}</td><td class="muted" style="font-size:12px;white-space:normal">${esc(o.advice ?? '—')}</td>
        <td><form method="post" action="/spel/sponsor/${o.id}" style="display:flex;gap:6px"${bo.cost ? ` onsubmit="return event.submitter.value!=='ja'||confirm('Contract met ${esc(bo.current.brand)} opzeggen kost ${eur(bo.cost)}. Doorgaan?')"` : ''}><button name="a" value="ja">Accepteren</button><button name="a" value="nee" style="background:transparent;border:1px solid var(--acc);color:var(--acc)">Afwijzen</button></form></td></tr>`; }).join('')}</table>`
        : '<p class="muted">Geen openstaande aanbiedingen. Nieuwe aanbiedingen komen in je postvak.</p>'}</div>
      <div class="card c12 compact"><h3>Huidige sponsors</h3><div style="overflow-x:auto"><table><tr><th>Plek</th><th>Merk</th><th>Kwaliteit</th><th class="num">Geld/jaar</th><th class="num">Materiaal/jaar</th><th>Contract</th><th>Bonussen</th></tr>
      <tr><td colspan="7" class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.5px">Naam en shirt</td></tr>
      ${(['hoofd', 'co', 'shirt_borst', 'shirt_mouw', 'shirt_rug', 'shirt_broek'] as Slot[]).map(row).join('')}
      <tr><td colspan="7" class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.5px">Materiaal</td></tr>
      ${(['fiets', 'onderdelen', 'banden', 'kleding', 'helm', 'voeding', 'bidon'] as Slot[]).map(row).join('')}
      <tr><td colspan="7" class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.5px">Voertuigen</td></tr>
      ${(['auto', 'bus'] as Slot[]).map(row).join('')}${extraCo.map(x => `<tr><td>Co-sponsor</td><td><b>${esc(x.brand)}</b></td><td></td><td class="num">${eur(x.cash)}</td><td></td><td>t/m ${x.until}</td><td></td></tr>`).join('')}</table></div><details style="margin-top:8px"><summary class="muted" style="cursor:pointer">Wat doet materiaal?</summary><ul class="list" style="font-size:13px"><li><b>Fiets</b> – tijdrijden en klimmen</li><li><b>Groepset & wielen</b> – tijdrijden, vlak</li><li><b>Banden</b> – minder lekke banden en pech</li><li><b>Auto's</b> – dekken een deel van de voertuigkosten (± 45–100%)</li><li><b>Bus / camper</b> – beter herstel na koersen: camper 3%, kleine teambus 6%, teambus 10% minder vermoeidheid</li><li><b>Shirtplekken en bidons</b> – vooral geld</li>
        <li><b>Kleding</b> – een beetje aerodynamica</li><li><b>Helmen</b> – aerodynamica in de tijdrit, minder zware gevolgen bij een val</li><li><b>Voeding</b> – sneller herstel</li></ul><p class="muted" style="font-size:12px">Zonder sponsor koop je het zelf in (basismateriaal ★★). Een topmerk scheelt tot ±2 ratingpunten in een tijdrit.</p></details></div>
      ${hist.length ? `<div class="card c12 compact"><details><summary class="muted" style="cursor:pointer">Eerdere aanbiedingen (${hist.length})</summary><table style="margin-top:6px">${hist.map(h => `<tr><td>${SLOT_NL[h.slot as Slot]}</td><td>${esc(h.brand)}</td><td>${stars(h.quality)}</td><td class="muted">${h.status}</td></tr>`).join('')}</table></details></div>` : ''}
    </div>`, c.req.query('m') ?? ''));
  });
  app.post('/spel/sponsor/:id', async c => {
    const s = need(c); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    let msg = '';
    if (f.a === 'ja') { const err = acceptSponsor(s, +c.req.param('id')); msg = err ? `Niet gelukt: ${err}` : 'Sponsor getekend.'; }
    else { rejectSponsor(s, +c.req.param('id')); msg = 'Aanbod afgewezen.'; }
    return c.redirect('/spel/sponsors?m=' + encodeURIComponent(msg));
  });

  // ------------------------------------------------ staf, markt, delegeren, training
  app.get('/spel/staf', c => {
    const s = need(c); if (!s) return c.redirect('/spel');
    const own = teamStaff(s.db, s.focus!);
    const rol = (c.req.query('rol') ?? '') as Role | '';
    const tab = c.req.query('tab') === 'zoeken' || rol ? 'zoeken' : c.req.query('tab') === 'delegeren' ? 'delegeren' : 'mijn';
    const market = s.db.prepare(`SELECT * FROM staff WHERE team_id IS NULL ${rol ? 'AND role = ?' : ''} ORDER BY quality DESC LIMIT 60`).all(...(rol ? [rol] : [])) as any[];
    const rep = teamReputation(s);
    const staffPay = own.reduce((a, x) => a + x.salary, 0);
    const roles = Object.keys(ROLE_NL) as Role[];
    const camps = s.db.prepare('SELECT * FROM camps ORDER BY start DESC').all() as any[];
    const myRiders = s.teams.get(s.focus!)!.riders.map(id => s.riders.get(id)!).sort((a, b) => b.avg - a.avg);
    const qcell = (q: number) => `<td class="num ${q >= 75 ? 'r5' : q >= 60 ? 'r4' : q >= 40 ? 'r3' : 'r2'}">${q}</td>`;
    return c.html(gpage('Staf', s, `<h1>Staf</h1><div class="sub">${own.length} stafleden · salarissen ${eur(staffPay)} per jaar · aanzien van de ploeg: ${['bescheiden', 'groeiend', 'gevestigd'][rep]}</div>
    <div class="tabs"><a href="/spel/staf" class="${tab === 'mijn' ? 'on' : ''}">Mijn staf</a><a href="/spel/staf?tab=delegeren" class="${tab === 'delegeren' ? 'on' : ''}">Delegeren</a><a href="/spel/staf?tab=zoeken" class="${tab === 'zoeken' ? 'on' : ''}">Staf zoeken</a></div>
    <div class="dash">
      ${tab === 'mijn' ? `<div class="card c12"><h3>Jouw staf</h3><table><tr><th>Naam</th><th>T/m</th><th class="num">Salaris</th><th>Rol</th><th class="num">Kwal.</th><th>Specialisatie</th><th></th></tr>
        ${own.map(x => `<tr><td>${flag(x.nation)} ${esc(x.name)} <span class="muted">${x.age}</span></td><td style="white-space:nowrap" data-v="${x.until}">${staffContractCell(s, x)}</td><td class="num">${eur(x.salary)}</td><td>${ROLE_NL[x.role as Role]}${x.parttime ? ' <span class="pill no" title="Parttime: bij ongeveer de helft van de koersen aanwezig, buiten koersen ±60% van het effect">parttime</span>' : ''}</td>${qcell(x.quality)}<td class="muted">${esc(x.spec)}</td>
          <td><form method="post" action="/spel/staf/ontslaan/${x.id}" onsubmit="return confirm('${esc(x.name)} ontslaan? Dit kost 3 maanden salaris.')"><button title="Ontslaan" style="background:transparent;border:1px solid #ff7a7a;color:#ff7a7a;padding:2px 8px">✕</button></form></td></tr>`).join('')}</table>
        <h3 style="margin-top:16px">Wat doen ze?</h3><table>${roles.map(r => { const q = staffQ(s, r); return `<tr><td>${ROLE_NL[r]}</td><td class="muted" style="white-space:normal;font-size:12px">${ROLE_EFFECT[r]}</td><td>${q ? `<span class="ok">✓ ${q}</span>` : '<span class="warn">ontbreekt</span>'}</td></tr>`; }).join('')}</table>
        <p class="muted" style="font-size:12px">Scout: ratings van renners van andere ploegen zie je nu met een marge van ±${scoutWidth(staffQ(s, 'scout'))}.</p></div>
      ` : tab === 'delegeren' ? `<div class="card c8"><h3>Delegeren</h3><p class="muted" style="font-size:13px">Per taak: <b>zelf</b> (jij beslist), <b>voorstel</b> (je staf doet een voorstel, jij keurt goed) of <b>automatisch</b> (je staf regelt het).</p><form method="post" action="/spel/delegeren">${DELEG.map(([k, l, help]) => { const m = delegationMode(s.db, k);
          return `<div style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center"><b>${l}</b><select name="${k}">${['zelf', 'voorstel', 'automatisch'].map(o => `<option${o === m ? ' selected' : ''}>${o}</option>`).join('')}</select></div><div class="muted" style="font-size:12px">${help}</div></div>`; }).join('')}
        <p class="muted" style="font-size:12px">Rennerscontracten, staf zoeken en uitnodigingen beantwoorden doe je altijd zelf.</p><button>Opslaan</button></form>
        </div>
      ` : `<div class="card c12"><h3>Stafmarkt <span><a href="/spel/staf?tab=zoeken"${!rol ? ' style="color:var(--gold)"' : ''}>alle</a>${roles.map(r => ` · <a href="/spel/staf?rol=${r}"${r === rol ? ' style="color:var(--gold)"' : ''}>${ROLE_NL[r]}</a>`).join('')}</span></h3>
        <table><tr><th>Naam</th><th>Rol</th><th class="num">Kwal.</th><th>Specialisatie</th><th class="num">Lft</th><th class="num">Salaris/jaar</th><th></th></tr>
        ${market.map(x => `<tr><td>${flag(x.nation)} ${esc(x.name)}</td><td>${ROLE_NL[x.role as Role]}</td>${qcell(x.quality)}<td class="muted">${esc(x.spec)}</td><td class="num">${x.age}</td><td class="num">${eur(x.salary)}</td>
          <td>${x.min_level > rep ? '<span class="muted">wil (nog) niet naar een Continental-ploeg als de jouwe</span>' : `<form method="post" action="/spel/staf/aannemen/${x.id}" style="display:flex;gap:6px"><button name="pt" value="0" title="Voltijds: ${eur(x.salary)} per jaar">Voltijds</button><button name="pt" value="1" title="Parttime: ${eur(Math.round(x.salary * PARTTIME / 500) * 500)} per jaar; bij ±de helft van de koersen aanwezig" style="background:transparent;border:1px solid var(--acc);color:var(--acc)">Parttime ${eur(Math.round(x.salary * PARTTIME / 500) * 500)}</button></form>`}</td></tr>`).join('')}</table>
        <p class="muted" style="font-size:12px">Parttime kost ${Math.round(PARTTIME * 100)}% van het salaris. Een parttimer is bij ongeveer de helft van de koersen en kampen aanwezig; buiten koersen werkt hij met ongeveer 60% van het effect (een parttime scout doet 1 opdracht tegelijk, en trager).</p></div>`}
    </div>`, c.req.query('m') ?? ''));
  });
  app.post('/spel/staf/aannemen/:id', async c => { const s = need(c); if (!s) return c.redirect('/spel'); const f = await c.req.parseBody(); const err = hireStaff(s, +c.req.param('id'), f.pt === '1'); return c.redirect((err ? '/spel/staf?tab=zoeken&m=' : '/spel/staf?m=') + encodeURIComponent(err ? `Niet gelukt: ${err}` : 'Aangenomen.')); });
  app.post('/spel/staf/verlengen/:id', async c => { const s = need(c); if (!s) return c.redirect('/spel'); const f = await c.req.parseBody(); const err = offerStaffExtension(s, +c.req.param('id'), Math.round(+f.salaris || 0), +f.tm || NY()); return c.redirect('/spel/staf?m=' + encodeURIComponent(err ? `Niet gelukt: ${err}` : 'Aanbod gedaan. Het antwoord volgt binnen 2–5 dagen.')); });
  app.post('/spel/staf/ontslaan/:id', c => { const s = need(c); if (!s) return c.redirect('/spel'); const err = fireStaff(s, +c.req.param('id')); return c.redirect('/spel/staf?m=' + encodeURIComponent(err ? `Niet gelukt: ${err}` : 'Ontslagen.')); });
  app.post('/spel/delegeren', async c => {
    const s = need(c); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    for (const [k] of DELEG) if (['zelf', 'voorstel', 'automatisch'].includes(String(f[k]))) s.db.prepare('INSERT OR REPLACE INTO delegation (task, mode) VALUES (?, ?)').run(k, String(f[k]));
    return c.redirect('/spel/staf?tab=delegeren&m=' + encodeURIComponent('Delegatie opgeslagen.'));
  });
  app.post('/spel/kamp', async c => {
    const s = need(c); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as any[]).concat(f.r ?? []).map(Number);
    const err = bookCamp(s, String(f.place), String(f.start), ids);
    return c.redirect('/spel/training?tab=kampen&m=' + encodeURIComponent(err ? `Niet gelukt: ${err}` : 'Trainingskamp geboekt.') + '#kampen');
  });
}

export { BRANDS };
