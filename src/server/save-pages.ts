/**
 * Opslaan / laden / nieuw spel, en versie + "wat is nieuw".
 */
import type { Hono } from 'hono';
import fs from 'node:fs';
import { esc, eur } from './ui.ts';
import type { Season } from '../game/season.ts';
import { savePath } from '../game/setup.ts';
import { listMoments, createMoment, restoreMoment, renameMoment, deleteMoment, momentSize } from '../game/saves.ts';
import { VERSION, changelog, latestVersion } from './version.ts';

interface Ctx {
  getSeason: () => Season | null; closeSeason: () => void; SAVE: string;
  gpage: (t: string, s: Season, b: string, f?: string) => string; nlDate: (d: string) => string;
}

/** Dialoog "huidige voortgang eerst opslaan?" — Ja (met naam) / Nee / Annuleren */
export const askDialog = `<dialog id="ask"><form method="post" id="askf"><h3 id="askt">Huidige voortgang eerst opslaan?</h3>
  <p class="muted" id="askb"></p><p><input name="naam" placeholder="Naam van het opslagmoment (leeg = datum en ploeg)" style="width:100%"></p>
  <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" onclick="this.closest('dialog').close()" style="background:transparent;border:1px solid var(--line);color:var(--mut)">Annuleren</button>
  <button name="eerst" value="nee" style="background:transparent;border:1px solid var(--acc);color:var(--acc)">Nee, niet opslaan</button><button name="eerst" value="ja" class="cta">Ja, eerst opslaan</button></div></form></dialog>
<script>function ask(action,title,body){const d=document.getElementById('ask');document.getElementById('askf').action=action;document.getElementById('askb').textContent=body||'';d.showModal();return false;}</script>`;

export function registerSaves(app: Hono, { getSeason, closeSeason, SAVE, gpage, nlDate }: Ctx) {
  app.get('/spel/opslaan', c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const ms = listMoments();
    const when = (iso: string) => new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return c.html(gpage('Opslaan', s, `<h1>Opslaan en laden</h1><div class="sub"><a href="/beheer">← Beheer</a> · Het spel bewaart je voortgang ook automatisch. Opslagmomenten zijn extra kopieën waar je later naar terug kunt.</div>
    <div class="dash"><div class="card c12"><h3>Nu opslaan</h3><form method="post" action="/spel/opslaan" class="filterbar" style="margin:0">
      <input name="naam" placeholder="Naam, bv. 'voor de Giro' (leeg = datum en ploeg)" style="flex:1;min-width:280px"><button class="cta">💾 Opslaan</button></form></div>
    <div class="card c12"><h3>Opslagmomenten (${ms.length})</h3>${ms.length ? `<table><tr><th>Naam</th><th>Speldatum</th><th>Ploeg</th><th class="num">Kas</th><th class="num">Zeges</th><th>Opgeslagen</th><th class="num">Grootte</th><th></th></tr>
      ${ms.map(m => `<tr><td><form method="post" action="/spel/opslaan/${m.id}/naam" style="display:flex;gap:6px"><input name="naam" value="${esc(m.name)}" style="width:230px" title="Wijzig de naam en druk op Enter"></form></td>
        <td data-v="${m.game_date}">${nlDate(m.game_date)} ${m.game_date.slice(0, 4)}</td><td>${esc(m.team ?? '–')}</td><td class="num">${m.balance == null ? '' : eur(m.balance)}</td><td class="num">${m.wins}</td>
        <td data-v="${m.saved_at}">${when(m.saved_at)}${m.version !== VERSION ? ` <span class="muted" title="Gemaakt met een andere versie">v${esc(m.version)}</span>` : ''}</td><td class="num">${(momentSize(m.id) / 1e6).toFixed(0)} MB</td>
        <td style="display:flex;gap:6px"><button onclick="return ask('/spel/opslaan/${m.id}/laden','','Daarna laad je “${esc(m.name).replace(/'/g, '')}” (${nlDate(m.game_date)}).')">Laden</button>
          <form method="post" action="/spel/opslaan/${m.id}/weg" onsubmit="return confirm('Opslagmoment “${esc(m.name).replace(/'/g, '')}” verwijderen? Dit kan niet ongedaan worden.')"><button title="Verwijderen" style="background:transparent;border:1px solid #ff7a7a;color:#ff7a7a;padding:4px 9px">✕</button></form></td></tr>`).join('')}</table>`
      : '<p class="muted">Nog geen opslagmomenten.</p>'}</div>
    <div class="card c12" id="nieuw"><h3>Nieuw spel</h3><p class="muted">Begint een nieuw seizoen met nieuwe aanbiedingen. Je opslagmomenten blijven bewaard.</p>
      <button onclick="return ask('/spel/opnieuw','','Daarna begin je een nieuw spel.')" style="background:transparent;border:1px solid #ff7a7a;color:#ff7a7a">Nieuw spel beginnen</button></div></div>
    ${askDialog}`, c.req.query('m') ?? ''));
  });

  app.post('/spel/opslaan', async c => {
    const s = getSeason(); if (!s) return c.redirect('/spel');
    const f = await c.req.parseBody();
    const m = createMoment(s, String(f.naam ?? ''), VERSION);
    return c.redirect('/spel/opslaan?m=' + encodeURIComponent(`Opgeslagen: ${m.name}`));
  });
  /** Eerst (optioneel) opslaan, dan iets doen dat het actieve spel vervangt */
  const firstSave = async (c: any) => {
    const f = await c.req.parseBody(); const s = getSeason();
    return s && f.eerst === 'ja' ? createMoment(s, String(f.naam ?? ''), VERSION) : null;
  };
  app.post('/spel/opslaan/:id/laden', async c => {
    const saved = await firstSave(c);
    const name = listMoments().find(m => m.id === c.req.param('id'))?.name ?? '';
    closeSeason();
    const err = restoreMoment(c.req.param('id'), SAVE);
    if (err) return c.redirect('/spel/opslaan?m=' + encodeURIComponent(`Laden mislukt: ${err}`));
    return c.redirect('/spel?m=' + encodeURIComponent(`${saved ? `Opgeslagen als “${saved.name}”. ` : ''}Geladen: ${name}`));
  });
  app.post('/spel/opnieuw', async c => {
    await firstSave(c);
    closeSeason();
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(savePath(SAVE) + ext, { force: true });
    return c.redirect('/spel');
  });
  app.post('/spel/opslaan/:id/naam', async c => { const f = await c.req.parseBody(); renameMoment(c.req.param('id'), String(f.naam ?? '')); return c.redirect('/spel/opslaan?m=' + encodeURIComponent('Naam gewijzigd.')); });
  app.post('/spel/opslaan/:id/weg', c => { deleteMoment(c.req.param('id')); return c.redirect('/spel/opslaan?m=' + encodeURIComponent('Opslagmoment verwijderd.')); });

  // ------------------------------------------------ versie
  app.get('/spel/versie', async c => {
    const s = getSeason();
    const v = await latestVersion(c.req.query('check') === '1');
    const body = `<h1>Versie ${VERSION}</h1>
    <div class="card" style="margin-bottom:16px">${v.newer ? `<b class="warn">Er is een nieuwe versie: ${esc(v.latest!)}</b><p>Bijwerken in cmd:</p><pre>cd /d C:\\projecten\\cymanager\ngit pull\ndocker compose up -d --build</pre><p class="muted">Je spel en opslagmomenten blijven bewaard. Tip: sla eerst even op.</p>`
      : v.latest ? `<span class="ok">✓ Je hebt de nieuwste versie.</span>` : v.error === 'geen token'
      ? `<span class="muted">Versiecontrole staat uit. Zet een GitHub-token (alleen leesrechten) in <code>.env</code> als <code>CYMANAGER_GITHUB_TOKEN=…</code> en herstart, dan meldt het spel nieuwe versies.</span>`
      : `<span class="muted">Kon niet controleren: ${esc(v.error ?? '')}</span>`} ${process.env.CYMANAGER_GITHUB_TOKEN ? ' · <a href="/spel/versie?check=1">opnieuw controleren</a>' : ''}</div>
    <h2>Wat is nieuw</h2>${changelog().map(e => `<div class="card" style="margin-bottom:10px"><h3>${esc(e.version)}${e.version === VERSION ? ' <span class="pill start">jouw versie</span>' : ''}</h3><ul class="list">${e.items.map(i => `<li>${esc(i).replace(/`([^`]+)`/g, '<code>$1</code>')}</li>`).join('')}</ul></div>`).join('')}`;
    return c.html(s ? gpage('Versie', s, body) : body);
  });
}
