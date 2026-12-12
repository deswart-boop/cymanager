/**
 * Overnamebiedingen van grotere ploegen. Interesse in aflopende contracten vanaf juni; biedingen vanaf 1 augustus.
 * Van 1 t/m 15 augustus (registratieperiode) kan een ploeg een renner meteen meenemen; daarna geldt een bod voor volgend seizoen.
 * - Contract loopt nog door: de ploeg biedt een afkoopsom; jij verkoopt of weigert.
 * - Contract loopt af: de ploeg wil hem voor volgend jaar; verleng je niet binnen 14 dagen, dan tekent hij daar.
 * Het vertrek zelf gebeurt na het seizoen (fase 6).
 */
import { rng, hashSeed, addDays } from '../import/util.ts';
import type { Season } from './season.ts';
import { book } from './economy.ts';
import { riderRow, seasonPerf, nlD } from './scouting.ts';
import { marketValue, clauseOf, moveRider, inWindow, directWindow, interestFrom, TRAINING_COMP, mk, setAnswerBid } from './market.ts';
import { Y, NY, D } from './year.ts';

const eur = (n: number) => `€ ${Math.round(n).toLocaleString('nl-NL')}`;

export const openBid = (s: Season, id: number) => s.db.prepare("SELECT * FROM transfer_bids WHERE rider_id = ? AND status = 'open'").get(id) as any;
export const leavingOf = (s: Season, id: number) => s.db.prepare('SELECT l.*, t.name team FROM leaving l LEFT JOIN teams t ON t.id = l.team_id WHERE l.rider_id = ?').get(id) as any;

/** Hoe aantrekkelijk is een renner voor grotere ploegen? (0 = niet) */
function interest(s: Season, id: number) {
  const row = riderRow(s, id); const age = s.riders.get(id)?.age ?? 30; const { pts, wins } = seasonPerf(s, id);
  let x = 0;
  if (row.average >= 58) x += (row.average - 57) * 0.012;
  if (age <= 24 && row.potential >= 72) x += (row.potential - 71) * 0.008;
  x += Math.min(0.06, pts / 2500) + wins * 0.01;
  if (s.db.prepare("SELECT 1 FROM stage_away WHERE rider_id = ? AND status = 'akkoord'").get(id)) x *= 1.5;   // ze kennen hem van zijn stage
  return Math.min(0.2, x);
}

export function transferDaily(s: Season, date: string) {
  if (!s.manual || !s.focus || date < interestFrom()) return;
  // verlopen biedingen afhandelen
  for (const b of s.db.prepare("SELECT * FROM transfer_bids WHERE status = 'open' AND expires < ?").all(date) as any[]) {
    const r = s.riders.get(b.rider_id); const row = riderRow(s, b.rider_id); const team = s.teams.get(b.team_id);
    if (b.fee === 0) {   // aflopend contract: niet verlengd → tekent elders
      const extended = s.db.prepare('SELECT 1 FROM contract_next WHERE rider_id = ?').get(b.rider_id) || row.contract_until > Y();
      if (extended) { s.db.prepare("UPDATE transfer_bids SET status = 'geweigerd' WHERE id = ?").run(b.id); continue; }
      s.db.prepare("UPDATE transfer_bids SET status = 'getekend' WHERE id = ?").run(b.id);
      s.db.prepare('INSERT OR REPLACE INTO leaving (rider_id, team_id, date, fee) VALUES (?, ?, ?, 0)').run(b.rider_id, b.team_id, date);
      trainingComp(s, b.rider_id, b.team_id);
      s.message('transfer', `${r?.name} tekent voor ${NY()} bij ${team?.name}`, `Je hebt zijn contract niet op tijd verlengd. Hij rijdt het seizoen bij jullie uit en vertrekt daarna.`, `renner:${b.rider_id}`);
    } else {
      s.db.prepare("UPDATE transfer_bids SET status = 'verlopen' WHERE id = ?").run(b.id);
      s.message('transfer', `Bod op ${r?.name} verlopen`, `${team?.name} heeft het bod ingetrokken omdat je niet reageerde.`, `renner:${b.rider_id}`);
    }
  }
  if (new Date(date + 'T12:00:00Z').getUTCDay() !== 1) return;   // nieuwe biedingen: één keer per week
  const R = rng(hashSeed(`${s.seed}-bod-${date}`));
  const bigger = [...s.teams.values()].filter(t => t.class === 'WT' || t.class === 'PRT');
  const direct = inWindow(date, directWindow());
  for (const id of s.teams.get(s.focus)!.riders) {
    if (openBid(s, id) || leavingOf(s, id) || mk(s).stag.has(id)) continue;
    if (s.db.prepare("SELECT 1 FROM transfer_bids WHERE rider_id = ? AND made > ?").get(id, addDays(date, -35))) continue;   // niet elke week dezelfde
    const row = riderRow(s, id); const r = s.riders.get(id)!;
    const expiring = row.contract_until <= Y() && !s.db.prepare('SELECT 1 FROM contract_next WHERE rider_id = ?').get(id);
    if (!expiring && date < D('08-01')) continue;   // vóór augustus alleen interesse in aflopende contracten
    const p = interest(s, id); if (!p || R.next() >= p) continue;
    const pool = bigger.filter(t => row.average >= 64 ? true : t.class === 'PRT');
    const team = R.pick(pool);
    if (expiring) {
      s.db.prepare('INSERT INTO transfer_bids (rider_id, team_id, fee, made, expires) VALUES (?, ?, 0, ?, ?)').run(id, team.id, date, addDays(date, 14));
      s.message('transfer', `${team.name} wil ${r.name} voor ${NY()}`, `Zijn contract loopt af. Verleng je niet vóór ${nlD(addDays(date, 14))}, dan tekent hij bij ${team.name}.`, `renner:${id}`);
      continue;
    }
    const now = direct && R.next() < 0.6;   // in de registratieperiode willen ze hem vaak meteen
    let fee = Math.round(marketValue(s, id, now) * (now ? 1.15 : 1) * R.range(0.85, 1.2) / 1000) * 1000;
    const clause = clauseOf(s, id);
    if (clause && clause <= fee * 1.5) fee = clause;   // ze betalen de clausule
    const expires = now ? (addDays(date, 7) < directWindow()[1] ? addDays(date, 7) : directWindow()[1]) : addDays(date, 7);
    const res = s.db.prepare('INSERT INTO transfer_bids (rider_id, team_id, fee, made, expires, direct) VALUES (?, ?, ?, ?, ?, ?)').run(id, team.id, fee, date, expires, now ? 1 : 0);
    const bidId = Number(res.lastInsertRowid);
    if (clause && fee >= clause) {   // clausule betaald: je kunt niet weigeren
      answerBid(s, bidId, true, true);
      s.message('transfer', `${team.name} betaalt de afkoopclausule van ${r.name}`, `${team.name} betaalt de volledige clausule van ${eur(clause)}. Daar kun je niets tegen doen: ${r.name} vertrekt ${now ? 'meteen' : 'na dit seizoen'}.`, `renner:${id}`);
      continue;
    }
    const when = now ? 'meteen (registratieperiode t/m 15 augustus)' : 'na dit seizoen';
    s.message('transfer', `Bod van ${team.name} op ${r.name}: ${eur(fee)}`, `${team.name} wil ${r.name} ${when} overnemen en betaalt een afkoopsom van ${eur(fee)}.${clause ? ` Zijn clausule (${eur(clause)}) is hoger, dus je kunt zonder problemen weigeren.` : ''} Reageer vóór ${nlD(expires)}.`, `bod:${bidId}`);
  }
}

/** Opleidingsvergoeding (UCI) als een renner naar een WorldTeam gaat */
function trainingComp(s: Season, riderId: number, teamId: string) {
  if (s.teams.get(teamId)?.class !== 'WT') return;
  book(s.db, s.date, 'opleiding', TRAINING_COMP, `Opleidingsvergoeding ${s.riders.get(riderId)?.name} (naar ${s.teams.get(teamId)?.name})`);
}

export function answerBid(s: Season, bidId: number, sell: boolean, forced = false) {
  const b = s.db.prepare("SELECT * FROM transfer_bids WHERE id = ? AND status = 'open'").get(bidId) as any;
  if (!b) return 'bod niet (meer) geldig';
  const r = s.riders.get(b.rider_id); const team = s.teams.get(b.team_id);
  if (sell) {
    s.db.prepare("UPDATE transfer_bids SET status = 'verkocht' WHERE id = ?").run(bidId);
    s.db.prepare('DELETE FROM contract_next WHERE rider_id = ?').run(b.rider_id);
    if (b.fee) book(s.db, s.date, 'transfer', b.fee, `Afkoopsom ${r?.name} (naar ${team?.name})`);
    else s.message('transfer', `${r?.name} tekent voor ${s.date.slice(0, 4) === `${Y()}` ? NY() : +s.date.slice(0, 4) + 1} bij ${team?.name}`, `Je liet hem gaan. Hij rijdt het seizoen bij jullie uit en vertrekt daarna.`, `renner:${b.rider_id}`);
    trainingComp(s, b.rider_id, b.team_id);
    if (b.direct) {
      const row = riderRow(s, b.rider_id);
      moveRider(s, b.rider_id, b.team_id, Math.max(row.salary, 40000), Math.max(row.contract_until, NY()));
      s.db.prepare('DELETE FROM buyout_clause WHERE rider_id = ?').run(b.rider_id);
      if (!forced) s.message('transfer', `${r?.name} vertrekt meteen naar ${team?.name}`, `De afkoopsom van ${eur(b.fee)} staat op de rekening. Hij is niet meer beschikbaar voor jullie koersen.`, `renner:${b.rider_id}`);
    } else s.db.prepare('INSERT OR REPLACE INTO leaving (rider_id, team_id, date, fee) VALUES (?, ?, ?, ?)').run(b.rider_id, b.team_id, s.date, b.fee);
    return null;
  }
  if (clauseOf(s, b.rider_id)) {   // bod onder de clausule: weigeren mag, de renner begrijpt het
    s.db.prepare("UPDATE transfer_bids SET status = 'geweigerd' WHERE id = ?").run(bidId);
    s.message('transfer', `Bod op ${r?.name} geweigerd`, `${team?.name} bood minder dan zijn afkoopclausule. ${r?.name} vindt het prima.`, `renner:${b.rider_id}`);
    return null;
  }
  s.db.prepare("UPDATE transfer_bids SET status = 'geweigerd' WHERE id = ?").run(bidId);
  const st = s.state.get(b.rider_id);
  if (st) st.form_base = Math.max(0.94, st.form_base - 0.015);   // teleurgesteld
  s.db.prepare('INSERT OR REPLACE INTO contract_refused (rider_id, date, reason) VALUES (?, ?, ?)').run(b.rider_id, s.date, 'teleurgesteld na geweigerde transfer');
  s.message('transfer', `${r?.name} is teleurgesteld`, `Je weigerde het bod van ${team?.name}. ${r?.name} baalt er even van (iets mindere vorm) en wil een paar weken niet over een nieuw contract praten.`, `renner:${b.rider_id}`);
  return null;
}

setAnswerBid(answerBid);
