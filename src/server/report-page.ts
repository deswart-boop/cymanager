/** v0.11.3: weergave van het maandelijkse statusrapport */
import { esc, eur, flag } from './ui.ts';
import type { Season } from '../game/season.ts';
import { monthName, type MonthReport } from '../game/monthreport.ts';
import { CAT_NL } from './economy-pages.ts';
import { Y, NY } from '../game/year.ts';

export function monthReportPage(s: Season, r: MonthReport, months: string[]) {
  const i = months.indexOf(r.month);
  const nav = `<div style="display:flex;gap:10px;margin:6px 0 14px">${i > 0 ? `<a class="btn alt" href="/spel/maandrapport/${months[i - 1]}">← ${monthName(months[i - 1])}</a>` : ''}${i < months.length - 1 ? `<a class="btn alt" href="/spel/maandrapport/${months[i + 1]}">${monthName(months[i + 1])} →</a>` : ''}</div>`;
  const li = (xs: string[], empty: string) => xs.length ? `<ul class="list">${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="muted">${empty}</p>`;
  const signed = (v: number) => `<b style="color:${v < 0 ? '#ff7a7a' : 'var(--ok,#6fdc8c)'}">${v < 0 ? '−' : ''}${eur(Math.abs(v))}</b>`;
  const rlink = (id: number, name: string) => `${flag(s.riders.get(id)?.nation)} <a href="/spel/renner/${id}">${esc(name)}</a>`;
  return `<h1>📋 Maandrapport ${monthName(r.month)}</h1><div class="sub">Over ${r.from.split('-').reverse().join('-')} t/m ${r.to.split('-').reverse().join('-')}</div>${nav}
  <div class="dash">
    <div class="card c6"><h3>✨ Highlights</h3>${li(r.highlights, 'Geen opvallende hoogtepunten.')}</div>
    <div class="card c6"><h3>⚠️ Lowlights</h3>${li(r.lowlights, 'Niets dat misging.')}</div>
    <div class="card c6"><h3>💶 Financiën <a href="/spel/financien">→</a></h3><table>
      <tr><td>Kas begin maand</td><td class="num">${signed(r.fin.start)}</td></tr><tr><td>Kas eind maand</td><td class="num">${signed(r.fin.end)}</td></tr>
      ${r.fin.income.map(([c, a]) => `<tr><td class="muted">+ ${CAT_NL[c] ?? c}</td><td class="num ok">${eur(a)}</td></tr>`).join('')}
      ${r.fin.expense.map(([c, a]) => `<tr><td class="muted">− ${CAT_NL[c] ?? c}</td><td class="num">${eur(-a)}</td></tr>`).join('')}
      <tr><td>Salarisruimte ${Y()} / ${NY()}</td><td class="num">${signed(r.fin.room27)} / ${signed(r.fin.room28)}</td></tr></table></div>
    <div class="card c6"><h3>🏛 Bestuur <a href="/spel/bestuur">→</a></h3><p>Tevredenheid <b>${r.board.trust}</b> (${esc(r.board.name)}) ${r.board.delta ? `<span class="${r.board.delta > 0 ? 'ok' : 'warn'}">${r.board.delta > 0 ? '▲' : '▼'} ${Math.abs(r.board.delta)}</span>` : ''} · ${esc(r.board.onTrack)}</p>
      ${r.board.goals.map(g => `<div class="goal"><b>${g.done ? '✅' : '🎯'} ${esc(g.label)}</b><div class="muted">${esc(g.text)}</div></div>`).join('')}${r.board.requests.length ? li(r.board.requests, '') : ''}</div>
    <div class="card c6"><h3>🔭 Scouting <a href="/spel/scouting">→</a></h3>${r.scout.done.length ? `<b>Afgerond</b>${li(r.scout.done, '')}` : ''}${r.scout.running.length ? `<b>Loopt nog</b>${li(r.scout.running, '')}` : ''}
      <p class="muted">${r.scout.found ? `${r.scout.found} nieuwe beloften ontdekt · ` : ''}${r.scout.shortlist} renners op de shortlist${!r.scout.done.length && !r.scout.running.length ? ' · geen scoutopdrachten deze maand' : ''}</p></div>
    <div class="card c6"><h3>🏋️ Training en ontwikkeling</h3>
      ${r.training.up.length ? `<b>Stijgers</b><table>${r.training.up.map(([id, n, d]) => `<tr><td>${rlink(id, n)}</td><td class="num ok">▲ ${d}</td></tr>`).join('')}</table>` : '<p class="muted">Geen opvallende stijgers.</p>'}
      ${r.training.down.length ? `<b>Dalers</b><table>${r.training.down.map(([id, n, d]) => `<tr><td>${rlink(id, n)}</td><td class="num warn">▼ ${Math.abs(d)}</td></tr>`).join('')}</table>` : ''}
      ${r.training.camps.length ? `<p>Trainingskamp: ${esc(r.training.camps.join(', '))}</p>` : ''}</div>
    <div class="card c12"><h3>🚴 Renners <a href="/spel/ploeg/${esc(s.focus ?? '')}">→</a></h3><table><tr><th>Renner</th><th class="num">Vorm</th><th class="num">Verm.</th><th class="num">Dagen</th><th>Status</th><th>Let op</th></tr>
      ${r.riders.map(x => `<tr><td>${rlink(x.id, x.name)}</td><td class="num">${x.form}</td><td class="num">${x.fatigue}%</td><td class="num">${x.days}/${x.target}</td><td>${esc(x.status)}</td><td class="${x.note ? 'warn' : 'muted'}">${esc(x.note)}</td></tr>`).join('')}</table></div>
    <div class="card c12"><h3>📅 Komende maand</h3><div class="grid" style="grid-template-columns:1fr 1fr"><div><b>Koersen</b>${li(r.next.races, 'Geen koersen gepland.')}</div><div><b>Deadlines en periodes</b>${li(r.next.deadlines, 'Geen deadlines.')}</div></div></div>
  </div>`;
}
