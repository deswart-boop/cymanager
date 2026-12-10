/**
 * Tekstverslag (Nederlands) op basis van het logboek van een rit.
 * Sjablonen met variatie; renners en ploegen worden bij naam genoemd.
 */
import { rng, hashSeed, type Rng } from '../import/util.ts';
import type { SimEvent, SimRider, StageResult } from './types.ts';
import type { RaceResult } from './race.ts';

export const fmtTime = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.round(s % 60);
  return h ? `${h}u${String(m).padStart(2, '0')}'${String(sec).padStart(2, '0')}"` : `${m}'${String(sec).padStart(2, '0')}"`;
};
export const fmtGap = (s: number) => s <= 0 ? 'z.t.' : s < 60 ? `${Math.round(s)}"` : `${Math.floor(s / 60)}'${String(Math.round(s % 60)).padStart(2, '0')}"`;

const PROFILE_DESC = ['', 'een vlak parcours', 'een heuvelachtig parcours met een vlakke finale', 'een heuvelachtig parcours met een aankomst bergop',
  'een bergrit met een vlakke aankomst', 'een bergrit met aankomst bergop'];

function list(names: string[]) {
  if (names.length <= 1) return names[0] ?? '';
  return names.slice(0, -1).join(', ') + ' en ' + names[names.length - 1];
}

export interface ReportContext {
  raceName: string;
  riders: Map<number, SimRider>;
  focusTeamId?: string;     // jouw ploeg: krijgt extra aandacht
  seed?: string;
}

export function stageReport(res: StageResult, ctx: ReportContext): string[] {
  const R: Rng = rng(hashSeed((ctx.seed ?? '') + ctx.raceName + res.spec.label));
  const pick = <T>(a: T[]) => R.pick(a);
  const nm = (id: number) => ctx.riders.get(id)?.name ?? '?';
  const sh = (id: number) => ctx.riders.get(id)?.short ?? '?';
  const tm = (id: number) => ctx.riders.get(id)?.teamName ?? '';
  const isFocus = (id: number) => !!ctx.focusTeamId && ctx.riders.get(id)?.teamId === ctx.focusTeamId;
  const who = (id: number) => isFocus(id) ? `${nm(id)} (jouw ploeg)` : nm(id);
  const s = res.spec, out: string[] = [];
  const ok = res.rows.filter(r => r.status === 'ok');
  const ev = (t: SimEvent['t']) => res.events.filter(e => e.t === t) as any[];
  const route = s.departure && s.arrival ? (s.departure === s.arrival ? `in en rond ${s.arrival}` : `van ${s.departure} naar ${s.arrival}`) : '';

  // ---------- Tijdritten
  if (s.kind === 'itt' || s.kind === 'prologue' || s.kind === 'ttt') {
    const w = ok[0], two = ok[1], three = ok[2];
    const what = s.kind === 'ttt' ? 'ploegentijdrit' : s.kind === 'prologue' ? 'proloog' : 'tijdrit';
    if (s.kind === 'ttt') {
      const teamsSeen: string[] = [];
      for (const r of ok) { const t = tm(r.riderId); if (!teamsSeen.includes(t)) teamsSeen.push(t); if (teamsSeen.length === 3) break; }
      out.push(`${pick(['De', 'In de'])} ${what} over ${s.distance} km ${route} ging de winst naar ${teamsSeen[0]}, in ${fmtTime(w.time)}.` +
        ` ${teamsSeen[1]} volgde op ${fmtGap(ok.find(r => tm(r.riderId) === teamsSeen[1])!.gap)}, ${teamsSeen[2]} werd derde.`);
    } else {
      out.push(pick([
        `${who(w.riderId)} won de ${what} over ${s.distance} km in ${fmtTime(w.time)}.`,
        `Niemand was sneller dan ${who(w.riderId)} in de ${what} over ${s.distance} km: ${fmtTime(w.time)}.`,
        `De ${what} over ${s.distance} km ${route} was een prooi voor ${who(w.riderId)}, die ${fmtTime(w.time)} nodig had.`,
      ]));
      if (two) out.push(`${who(two.riderId)} kwam ${fmtGap(two.gap)} tekort${three ? `, ${who(three.riderId)} werd derde op ${fmtGap(three.gap)}` : ''}.`);
    }
    focusLine();
    return out;
  }

  // ---------- Wegrit
  const start = ev('start')[0];
  const weather = start?.weather;
  const wtxt = weather?.rain ? pick([' onder een grijze, natte hemel', ' in de regen', ' op natte wegen']) : weather?.wind > 0.7 ? pick([' met veel wind', ' met stevige wind op de flanken']) : weather?.heat ? ' in de hitte' : '';
  out.push(`${pick(['', 'Vandaag: '])}${res.spec.label === 'Eendagskoers' ? ctx.raceName : `${res.spec.label} van ${ctx.raceName}`} ging over ${s.distance} km${route ? ' ' + route : ''}, ${PROFILE_DESC[s.profile] ?? 'een gevarieerd parcours'}${s.cobbles ? ` met ${s.cobbles} km kasseien` : ''}${s.gravel ? ` en ${s.gravel} km grind` : ''}${wtxt}.`);

  const br = ev('break')[0];
  if (br) {
    const names = br.riders.map((id: number) => who(id));
    const gap = ev('gap')[0]?.gap ?? 0;
    out.push(br.riders.length <= 5
      ? pick([`Na ${br.km} km kozen ${list(names)} het hazenpad.`, `Al na ${br.km} km reden ${list(names)} weg uit het peloton.`, `Een vroege vlucht van ${list(names)} kreeg na ${br.km} km vrij baan.`])
      : `Na ${br.km} km vormde zich een kopgroep van ${br.riders.length} renners, met onder meer ${list(names.slice(0, 4))}.`);
    if (gap) out.push(pick([`De voorsprong liep op tot ${fmtGap(gap)}.`, `Het peloton liet begaan: de vluchters kregen maximaal ${fmtGap(gap)}.`, `Hun voorsprong groeide tot ${fmtGap(gap)}.`]));
  } else out.push('Het peloton bleef lang bij elkaar; een vroege vlucht kwam er niet.');

  for (const c of ev('crash')) {
    const notable = c.riders.filter((id: number) => isFocus(id) || ok.slice(0, 15).some(r => r.riderId === id) || c.dnf.includes(id));
    if (!notable.length && c.riders.length < 3) continue;
    const names = (notable.length ? notable : c.riders).slice(0, 3).map(who);
    out.push(`Op ${Math.round(s.distance - c.km)} km van de streep ging het mis: ${list(names)} ${names.length > 1 ? 'kwamen' : 'kwam'} ten val.` +
      (c.dnf.length ? ` ${list(c.dnf.map(nm))} ${c.dnf.length > 1 ? 'moesten' : 'moest'} opgeven.` : ''));
  }
  for (const m of ev('mechanical')) if (m.lost > 0 && (isFocus(m.rider) || ok.slice(0, 20).some(r => r.riderId === m.rider)))
    out.push(`Pech voor ${who(m.rider)}: materiaalpech op ${Math.round(s.distance - m.km)} km van de finish kostte ${fmtGap(m.lost)}.`);

  const ch = ev('chase')[0];
  if (ch && br && ch.teams.length) out.push(pick([`Vanaf halfkoers namen ${list(ch.teams.map(teamName))} de achtervolging op zich.`, `${list(ch.teams.map(teamName))} ${ch.teams.length > 1 ? 'zetten' : 'zette'} de achtervolging in.`]));
  if (br && ctx.focusTeamId && br.riders.some((id: number) => isFocus(id))) out.push(pick(['Jouw ploeg hield zich koest in het peloton en ontregelde waar het kon.', 'Achter in het peloton hield jouw ploeg zich gedeisd: er werd niet meegejaagd op de eigen vluchter.', 'Jouw ploeg zat in het peloton op de rem en liet het werk aan anderen.']));

  const split = ev('split')[0];
  const fin = ev('finish')[0];
  const survived = ev('breakSurvives')[0];
  const caught = ev('catch')[0];
  if (survived) {
    out.push(pick([`De vluchters hielden stand: het peloton kwam niet meer terug.`, `Achter werd te laat gereageerd; de kopgroep mocht om de zege strijden.`, `De vlucht had het juiste verhaal: de achtervolging strandde.`]));
  } else if (caught && br) {
    out.push(caught.km >= s.distance - 5 ? `Pas in de laatste kilometers werden de laatste vluchters ingerekend.` : `Op ${Math.round(s.distance - caught.km)} km van de meet was de vlucht voorbij.`);
  }
  if (split) {
    const favDropped = split.dropped.filter((id: number) => isFocus(id)).slice(0, 2);
    out.push(pick([
      `In de ${split.terrain} viel de schifting: nog ${split.front} renners bleven over vooraan.`,
      `De ${split.terrain} deed pijn: het peloton viel uiteen en voorin bleven ${split.front} renners over.`,
    ]) + (favDropped.length ? ` ${list(favDropped.map(who))} moest${favDropped.length > 1 ? 'en' : ''} lossen.` : ''));
  }
  const solo = ev('solo')[0];
  if (solo && solo.rider === fin.winner) {
    out.push(solo.km <= 3
      ? `In de laatste kilometers verraste ${who(solo.rider)} met een late uitval.`
      : pick([`Op ${solo.km} km van de finish ging ${who(solo.rider)} er alleen vandoor.`, `${who(solo.rider)} demarreerde op ${solo.km} km van de meet en niemand kon volgen.`]));
  }

  const w = ok[0], two = ok[1], three = ok[2];
  const winTxt: Record<string, string[]> = {
    sprint: [`${who(w.riderId)} won de massasprint voor ${who(two.riderId)} en ${who(three.riderId)}.`, `In de sprint was ${who(w.riderId)} de snelste, voor ${who(two.riderId)} en ${who(three.riderId)}.`],
    reduced: [`${who(w.riderId)} won de sprint van een uitgedunde groep, voor ${who(two.riderId)} en ${who(three.riderId)}.`],
    punch: [`Op de slotklim was ${who(w.riderId)} het explosiefst; ${who(two.riderId)} en ${who(three.riderId)} completeerden het podium.`, `${who(w.riderId)} won bergop, voor ${who(two.riderId)} en ${who(three.riderId)}.`],
    climb: [`${who(w.riderId)} was de sterkste in de bergen en won${two.gap > 0 ? ` met ${fmtGap(two.gap)} voorsprong` : ''} op ${who(two.riderId)}; ${who(three.riderId)} werd derde.`],
    cobbles: [`Op de kasseien hield ${who(w.riderId)} het langst stand en won voor ${who(two.riderId)} en ${who(three.riderId)}.`],
    break: [`Uit de vlucht won ${who(w.riderId)}, voor ${who(two.riderId)} en ${who(three.riderId)}.`, `De dagzege ging naar vluchter ${who(w.riderId)}; ${who(two.riderId)} werd tweede, ${who(three.riderId)} derde.`],
  };
  if (w && two && three) {
    let txt = pick(winTxt[fin.kind] ?? winTxt.reduced);
    if (solo && solo.rider === w.riderId && fin.kind !== 'sprint') txt = `${who(w.riderId)} kwam solo over de streep, ${fmtGap(two.gap)} voor ${who(two.riderId)}. ${who(three.riderId)} werd derde.`;
    out.push(txt);
    if (survived) { const pel = ok.find(r => !r.inBreak); if (pel) out.push(`Het peloton volgde op ${fmtGap(pel.gap)}, met ${who(pel.riderId)} als eerste.`); }
  }
  const otl = ev('otl')[0];
  if (otl?.riders?.length) out.push(`${otl.riders.length} renner${otl.riders.length > 1 ? 's kwamen' : ' kwam'} buiten tijd binnen.`);
  focusLine();
  return out;

  function teamName(teamId: string) { for (const r of ctx.riders.values()) if (r.teamId === teamId) return r.teamName; return teamId; }
  function focusLine() {
    if (!ctx.focusTeamId) return;
    const mine = res.rows.filter(r => isFocus(r.riderId));
    if (!mine.length) return;
    const best = mine.filter(r => r.status === 'ok').sort((a, b) => a.rank - b.rank)[0];
    const inBreak = mine.filter(r => r.inBreak).map(r => nm(r.riderId));
    const parts: string[] = [];
    if (best) parts.push(`Beste renner van jouw ploeg: ${nm(best.riderId)}, ${best.rank}e${best.gap ? ` op ${fmtGap(best.gap)}` : ' in dezelfde tijd'}.`);
    if (inBreak.length && !res.rows[0].inBreak) parts.push(`${list(inBreak)} zat${inBreak.length > 1 ? 'en' : ''} in de vlucht – goed voor de sponsors.`);
    const dnf = mine.filter(r => r.status !== 'ok').map(r => nm(r.riderId));
    if (dnf.length) parts.push(`${list(dnf)} haalde${dnf.length > 1 ? 'n' : ''} de finish niet.`);
    out.push(parts.join(' '));
  }
}

/** Korte samenvatting voor koersen zonder jouw ploeg */
export function shortReport(res: StageResult, ctx: ReportContext) {
  const full = stageReport(res, { ...ctx, focusTeamId: undefined });
  return [full[0], ...full.slice(-2)];
}

export function raceSummary(rr: RaceResult, riders: Map<number, SimRider>): string[] {
  if (rr.oneDay) return [];
  const nm = (id: number) => riders.get(id)?.name ?? '?';
  const gc = rr.gc;
  const out = [`Eindklassement ${rr.name}: ${nm(gc[0].riderId)} wint, voor ${nm(gc[1].riderId)} (${fmtGap(gc[1].value - gc[0].value)}) en ${nm(gc[2].riderId)} (${fmtGap(gc[2].value - gc[0].value)}).`];
  if (rr.points[0]) out.push(`Puntenklassement: ${nm(rr.points[0].riderId)}. Bergklassement: ${rr.kom[0] ? nm(rr.kom[0].riderId) : '-'}. Jongerenklassement: ${rr.youth[0] ? nm(rr.youth[0].riderId) : '-'}.`);
  return out;
}
