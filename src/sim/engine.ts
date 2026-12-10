/**
 * Simulatiemotor: één rit of eendagskoers.
 * Segmentmodel met gebeurtenissen: vlucht -> incidenten -> selectie -> achtervolging -> finale.
 */
import type { Rng } from '../import/util.ts';
import { P as DEFAULT, type Params } from './params.ts';
import type { FinishKind, SimEvent, SimRider, StageOptions, StageResult, StageResultRow, StageSpec, Weather } from './types.ts';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const formMult = (r: SimRider) => r.form * (1 - 0.12 * r.fatigue);
/** rating × vorm, op de ratingschaal */
const eff = (v: number, r: SimRider) => v * formMult(r);

/** Effectief profiel: veel hoogtemeters maken een "heuvelachtige" koers zwaarder (bv. Luik, Lombardije). */
export function effProfile(s: StageSpec) {
  const p = clamp(s.profile || 2, 1, 5), v = s.vertical ?? 0;
  if (s.kind !== 'road') return p;
  return Math.max(p, v >= 3800 ? 4 : v >= 2800 ? 3 : p);
}

/** Welk soort finale hoort bij deze rit? */
export function finishKindFor(s: StageSpec): FinishKind {
  if (s.kind === 'itt' || s.kind === 'prologue') return 'itt';
  if (s.kind === 'ttt') return 'ttt';
  if (s.cobbles >= 12) return 'cobbles';
  const g = s.finalGradient ?? 0;
  switch (effProfile(s)) {
    case 1: return 'sprint';
    case 2: return g >= 4 ? 'punch' : (s.vertical ?? 1500) < 1300 ? 'sprint' : 'reduced';
    case 3: return g >= 3 || (s.vertical ?? 0) > 2600 ? 'punch' : 'reduced';
    case 4: return 'climb';
    default: return 'climb';
  }
}

/** Sterkte op het terrein: bepaalt wie de selectie overleeft. */
export function terrainStrength(r: SimRider, s: StageSpec, oneDay: boolean, p: Params) {
  const x = r.r;
  let v: number;
  const ep = effProfile(s);
  switch (ep) {
    case 1: v = 0.82 * x.flat + 0.18 * x.sprint; break;
    case 2: v = 0.55 * x.hill + 0.30 * x.flat + 0.15 * x.sprint; break;
    case 3: v = 0.70 * x.hill + 0.30 * x.mountain; break;
    case 4: v = 0.72 * x.mountain + 0.28 * x.hill; break;
    default: v = 0.90 * x.mountain + 0.10 * x.gc;
  }
  if (s.cobbles > 0) { const w = Math.min(0.6, s.cobbles / 35); v = (1 - w) * v + w * x.cobble; }
  if (s.gravel > 0) { const w = Math.min(0.4, s.gravel / 50); v = (1 - w) * v + w * (0.5 * x.hill + 0.5 * x.cobble); }
  if (oneDay) { const w = p.onedayWeight * (s.distance > 220 ? 1.25 : 1); v = (1 - w) * v + w * x.oneday; }
  else if (ep >= 4) v = 0.9 * v + 0.1 * x.gc;
  return v;
}

/** Sterkte in de finale. */
export function finishStrength(r: SimRider, kind: FinishKind, s: StageSpec, oneDay: boolean) {
  const x = r.r, h = r.h;
  let v: number;
  switch (kind) {
    case 'sprint': v = 0.72 * x.sprint + 0.13 * x.flat + 0.15 * h.positioning; break;
    case 'reduced': v = 0.45 * x.sprint + 0.35 * x.hill + 0.20 * (oneDay ? x.oneday : x.flat); break;
    case 'punch': {
      const w = clamp(0.45 + 0.05 * (s.finalGradient ?? 4), 0.45, 0.85);
      v = w * x.hill + (1 - w) * (0.7 * x.sprint + 0.3 * x.mountain); break;
    }
    case 'cobbles': v = 0.45 * x.cobble + 0.25 * x.oneday + (s.vertical ?? 0) / 2000 * 0.1 * x.hill + (0.3 - (s.vertical ?? 0) / 2000 * 0.1) * x.sprint; break;
    default: v = effProfile(s) >= 5 ? 0.85 * x.mountain + 0.15 * x.gc : 0.6 * x.mountain + 0.25 * x.hill + 0.15 * x.sprint;
  }
  if (oneDay) v = (kind === 'sprint' ? 0.9 : 0.75) * v + (kind === 'sprint' ? 0.1 : 0.25) * x.oneday;
  return v;
}

function randomWeather(R: Rng): Weather {
  return { rain: R.next() < 0.15, wind: Math.pow(R.next(), 2), heat: R.next() < 0.1 };
}

/** Steekproef zonder teruglegging, gewogen. */
function weightedSample<T>(items: T[], weight: (t: T) => number, n: number, R: Rng): T[] {
  const pool = items.map(it => ({ it, w: Math.max(0, weight(it)) }));
  const out: T[] = [];
  while (out.length < n && pool.length) {
    const tot = pool.reduce((a, b) => a + b.w, 0);
    if (tot <= 0) break;
    let x = R.next() * tot, i = 0;
    while (i < pool.length - 1 && x >= pool[i].w) { x -= pool[i].w; i++; }
    out.push(pool[i].it); pool.splice(i, 1);
  }
  return out;
}

const BASE_SPEED = [0, 44.5, 42.5, 41, 38.5, 37];
const TIME_LIMIT = [0, 0.08, 0.10, 0.12, 0.15, 0.17];

export function simulateStage(spec: StageSpec, riders: SimRider[], opts: StageOptions, R: Rng, p: Params = DEFAULT): StageResult {
  if (spec.kind === 'itt' || spec.kind === 'prologue') return simulateITT(spec, riders, opts, R, p);
  if (spec.kind === 'ttt') return simulateTTT(spec, riders, opts, R, p);
  return simulateRoad(spec, riders, opts, R, p);
}

// ------------------------------------------------------------------ wegrit
function simulateRoad(spec: StageSpec, riders: SimRider[], opts: StageOptions, R: Rng, p: Params): StageResult {
  const ev: SimEvent[] = [];
  const weather = opts.weather ?? randomWeather(R);
  const D = spec.distance || 170, prof = effProfile(spec);
  let kind = finishKindFor(spec);
  const tac = (r: SimRider) => opts.tactics?.[r.teamId] ?? 'auto';
  ev.push({ t: 'start', km: 0, riders: riders.length, weather });

  // Dagsterkte voor de selectie (kleinere koersen: meer spreiding)
  const noiseMul = /\.2$/.test(opts.raceClass) ? p.smallRaceNoise : /\.1$/.test(opts.raceClass) ? 1 + (p.smallRaceNoise - 1) * 0.6 : 1;
  const sel = new Map<number, number>();
  // kopmannen: opgegeven, anders per ploeg de sterkste op dit terrein
  const teamSize = new Map<string, number>();
  for (const r of riders) teamSize.set(r.teamId, (teamSize.get(r.teamId) ?? 0) + 1);
  const hasRoles = new Set(riders.filter(r => r.role).map(r => r.teamId));   // ploegen met expliciete rollen
  const roleLeaders = riders.filter(r => r.role === 'kopman' || (r.role === 'sprinter' && !riders.some(x => x.teamId === r.teamId && x.role === 'kopman'))).map(r => r.id);
  const leaders = roleLeaders.length || hasRoles.size ? new Set([...roleLeaders, ...(opts.leaders ?? [])].filter(id => { const x = riders.find(r => r.id === id); return x && (!hasRoles.has(x.teamId) || roleLeaders.includes(x.id)); }))
    : opts.leaders?.size ? opts.leaders : (() => { const best = new Map<string, SimRider>();
    for (const r of riders) { const b = best.get(r.teamId); if (!b || terrainStrength(r, spec, opts.oneDay, p) > terrainStrength(b, spec, opts.oneDay, p)) best.set(r.teamId, r); }
    return new Set([...best.values()].map(r => r.id)); })();
  /** Steun van de ploeg onderweg (positie, wind, bidons, tempo): groeit met het aantal knechten, max. bij 5 */
  const org = 1;   // (getest: kleiner ploegwerk in .1/.2-koersen gaf geen betere ijking)
  /** Hoeveel helpers heeft een kopman? Met rollen: knechten (lead-outs half); zonder: de hele ploeg */
  const helperCount = (team: string) => hasRoles.has(team) ? riders.filter(x => x.teamId === team && (x.role === 'knecht' || x.role === 'leadout')).reduce((a, x) => a + (x.role === 'knecht' ? 1 : 0.5), 0) : (teamSize.get(team) ?? 1) - 1;
  const dayHelp = (r: SimRider) => leaders.has(r.id) ? (p.helpBase + p.helpPerRider * Math.min(5, helperCount(r.teamId))) * org : 0;
  /** Knechten offeren zich op: zelf iets minder ver in de koers */
  const sacrifice = (r: SimRider) => r.role === 'knecht' ? -p.knechtCost : 0;
  for (const r of riders) sel.set(r.id, eff(terrainStrength(r, spec, opts.oneDay, p), r) + R.normal(0, p.sigmaDay * noiseMul) + dayHelp(r) + sacrifice(r));

  // Favorieten (zonder ruis), per ploeg de beste = kopman
  const expected = riders.map(r => ({ r, f: 0.5 * terrainStrength(r, spec, opts.oneDay, p) + 0.5 * finishStrength(r, kind, spec, opts.oneDay) }))
    .sort((a, b) => b.f - a.f);
  const favIds = new Set(expected.slice(0, 8).map(e => e.r.id));
  const teamStrength = new Map<string, number>();
  for (const r of riders) teamStrength.set(r.teamId, Math.max(teamStrength.get(r.teamId) ?? 0, r.r.average));
  const avgTeam = [...teamStrength.values()].reduce((a, b) => a + b, 0) / Math.max(1, teamStrength.size);
  const gcTop = new Set<number>();
  const gcGap = (id: number) => {   // achterstand op de leider in het klassement (s)
    if (!opts.gcContext) return Infinity;
    const lead = Math.min(...opts.gcContext.gcGaps.values());
    return (opts.gcContext.gcGaps.get(id) ?? Infinity) - lead;
  };
  if (opts.gcContext) [...opts.gcContext.gcGaps.entries()].sort((a, b) => a[1] - b[1]).slice(0, 12).forEach(([id]) => gcTop.add(id));

  // ---------------- Vlucht
  const sizeRange: [number, number] = prof === 1 ? [2, 5] : prof === 2 ? [3, 7] : prof === 3 ? [3, 8] : opts.oneDay ? [4, 10] : [5, 16];
  const nBreak = R.int(sizeRange[0], sizeRange[1]);
  const breakers = weightedSample(riders, r => {
    let w = Math.pow(r.h.aggression / 50, 2);
    if ((teamStrength.get(r.teamId) ?? 0) < avgTeam) w *= 1.6;
    if (favIds.has(r.id)) w *= 0.06;
    if (gcTop.has(r.id)) w *= 0.08;
    else if (gcGap(r.id) < 600) w *= 0.15;   // te gevaarlijk voor het klassement
    if (kind === 'sprint' && r.r.sprint > 75) w *= 0.1;
    if (tac(r) === 'vlucht') w *= 4;
    if (r.role === 'vlucht') w *= 7;
    else if (r.role === 'kopman' || r.role === 'sprinter' || r.role === 'leadout') w *= 0.3;
    if (tac(r) === 'sprint' || tac(r) === 'klassement' || tac(r) === 'verdedigen' || tac(r) === 'controle') w *= 0.4;
    return w;
  }, Math.min(nBreak, Math.max(0, riders.length - 10)), R);
  const breakIds = new Set(breakers.map(r => r.id));
  const breakKm = Math.round(R.range(2, Math.min(45, D * 0.25)));
  if (breakers.length) ev.push({ t: 'break', km: breakKm, riders: breakers.map(r => r.id) });
  const maxGapMin = prof >= 4 ? R.range(4, 11) : R.range(2, 6);
  if (breakers.length) ev.push({ t: 'gap', km: Math.round(breakKm + (D - breakKm) * 0.3), gap: Math.round(maxGapMin * 60) });

  // ---------------- Incidenten
  const out = new Set<number>();          // DNF
  const lost = new Map<number, number>(); // extra seconden verlies
  const crashGroups: number[][] = [];
  for (const r of riders) {
    let pc = p.crashBase * (0.85 + 0.15 * (r.mechFactor ?? 1)) * (r.h.crash_risk / 30) * (spec.cobbles > 5 ? 1.8 : 1) * (weather.rain ? 1.6 : 1) * (kind === 'sprint' ? 1.25 : 1);
    if (tac(r) === 'klassement' || tac(r) === 'verdedigen') pc *= 0.85;
    if (R.next() < pc) {
      if (R.next() < 0.25) out.add(r.id);
      else sel.set(r.id, sel.get(r.id)! - R.range(3, 15));
      const km = Math.round(R.range(10, D - 3));
      crashGroups.push([r.id, km]);
    }
    const pm = p.mechBase * (r.mechFactor ?? 1) * (spec.cobbles + spec.gravel > 5 ? 3 : 1);
    if (R.next() < pm) {
      const km = Math.round(R.range(5, D - 2));
      const late = km > D - 15;
      const loss = late ? R.range(20, 90) : 0;
      if (!late) sel.set(r.id, sel.get(r.id)! - R.range(0.5, 5));
      else lost.set(r.id, (lost.get(r.id) ?? 0) + loss);
      ev.push({ t: 'mechanical', km, rider: r.id, lost: Math.round(loss) });
    }
  }
  // valpartijen samenvoegen per km (± 3 km)
  crashGroups.sort((a, b) => a[1] - b[1]);
  for (let i = 0; i < crashGroups.length;) {
    const km = crashGroups[i][1]; const ids: number[] = [];
    while (i < crashGroups.length && crashGroups[i][1] - km <= 3) { ids.push(crashGroups[i][0]); i++; }
    ev.push({ t: 'crash', km, riders: ids, dnf: ids.filter(id => out.has(id)) });
  }

  const alive = riders.filter(r => !out.has(r.id));
  const S = (r: SimRider) => sel.get(r.id)!;

  // ---------------- Overleeft de vlucht?
  const breakAlive = breakers.filter(r => !out.has(r.id));
  let survives = false;
  if (breakAlive.length) {
    let ps = p.breakSurvive[prof];
    if (/\.2$|\.1$/.test(opts.raceClass)) ps += p.breakSmallRaceBonus;
    if (opts.oneDay && /UWT|Pro/.test(opts.raceClass)) ps *= 0.6;
    if (!opts.oneDay && opts.stageIndex != null && opts.stageCount) ps += 0.08 * (opts.stageIndex / opts.stageCount) * (prof >= 3 ? 1 : 0.3);
    if (kind === 'sprint' && alive.some(r => r.r.sprint > 80 && tac(r) !== 'vlucht')) ps *= 0.6;
    // jagen: hoeveel (vlakke) kracht hebben de ploegen die voor de sprint rijden nog in het peloton?
    let chase = 0;
    const aheadTeams = new Set(breakAlive.map(r => r.teamId));   // een ploeg met een renner vooraan jaagt niet
    for (const team of new Set(alive.filter(r => (tac(r) === 'sprint' || tac(r) === 'controle') && !aheadTeams.has(r.teamId)).map(r => r.teamId))) {
      const men = alive.filter(r => r.teamId === team && !breakIds.has(r.id) && (!hasRoles.has(team) || r.role === 'knecht' || r.role === 'leadout' || r.role === 'vrij'));
      chase += Math.min(1.5, men.reduce((a, r) => a + r.r.flat / 75, 0) / 4);   // ±4 goede rouleurs = één volwaardige jagende ploeg
    }
    if (chase) ps *= Math.pow(0.8, chase);
    const bestBreak = Math.max(...breakAlive.map(S)), bestFav = Math.max(...alive.filter(r => favIds.has(r.id)).map(S), 0);
    if (bestBreak > bestFav - 4) ps *= 0.5;           // gevaarlijke vlucht: er wordt hard gejaagd
    if (breakAlive.length >= 8) ps *= 1.25;
    if (breakAlive.some(r => gcGap(r.id) < 300)) ps *= 0.25;   // klassementsploegen jagen
    survives = R.next() < clamp(ps, 0.01, 0.75);
  }
  // wie jaagt er (voor het verslag)? Eerst ploegen die echt voor de sprint/controle rijden, anders ploegen van favorieten; nooit een ploeg met iemand vooraan
  const ahead = new Set(breakAlive.map(r => r.teamId));
  const notChasing = (t: string) => ahead.has(t) || alive.some(r => r.teamId === t && (tac(r) === 'vlucht' || tac(r) === 'aanvallen'));
  const realChasers = [...new Set(alive.filter(r => (tac(r) === 'sprint' || tac(r) === 'controle') && !ahead.has(r.teamId)).map(r => r.teamId))];
  const chaseTeams = [...new Set([...realChasers, ...expected.map(e => e.r.teamId).filter(t => !notChasing(t))])].slice(0, 3);
  if (breakAlive.length) ev.push({ t: 'chase', km: Math.round(D * R.range(0.45, 0.7)), teams: chaseTeams });

  // ---------------- Selectie in het peloton
  const peloton = alive.filter(r => !(survives && breakIds.has(r.id)));
  let f = p.survive[prof] * Math.exp(-spec.cobbles * p.cobbleSelect) * Math.exp(-spec.gravel * p.gravelSelect);
  if (D > 240) f *= 0.85;
  if (weather.wind > 0.7 && prof <= 2) f *= 0.75;
  if (weather.rain) f *= 0.92;
  // gejaagde vluchters zijn vermoeid
  if (!survives) for (const r of breakAlive) sel.set(r.id, S(r) - 3);
  const ordered = [...peloton].sort((a, b) => S(b) - S(a));
  const k = clamp(Math.round(peloton.length * f * R.range(0.8, 1.2)), Math.min(3, peloton.length), peloton.length);
  const front = ordered.slice(0, k);
  const dropped = ordered.slice(k);
  const cut = front.length ? S(front[front.length - 1]) : 0;
  const splitKm = Math.round(D - (prof >= 4 ? R.range(4, 25) : R.range(8, 60)));
  const terrainLabel = spec.cobbles >= 12 ? 'kasseien' : prof >= 4 ? 'slotklim' : prof === 3 ? 'heuvels' : prof === 2 ? 'heuvelzone' : 'vlakke finale';
  if (dropped.length) ev.push({ t: 'split', km: splitKm, terrain: terrainLabel, front: front.length, dropped: dropped.slice(0, 12).map(r => r.id) });
  if (!survives && breakAlive.length) ev.push({ t: 'catch', km: Math.round(D - R.range(1, prof >= 3 ? 30 : 14)), survivors: breakAlive.filter(r => front.includes(r)).map(r => r.id) });

  // ---------------- Finale
  const gaps = new Map<number, number>();
  const finishOrder: SimRider[] = [];
  let fromBreak = false;

  const finale = (group: SimRider[], fk: FinishKind, baseGap: number, label: 'break' | 'main') => {
    const F = new Map<number, number>();
    const mates = new Map<string, SimRider[]>();
    for (const r of group) (mates.get(r.teamId) ?? mates.set(r.teamId, []).get(r.teamId)!).push(r);
    // per ploeg één sprinter: de snelste in de groep; de rest kan hem afzetten
    const sprinterOf = new Map<string, number>();
    if (fk === 'sprint') for (const [t, ms] of mates) {
      const named = ms.find(x => x.role === 'sprinter');
      if (named) { sprinterOf.set(t, named.id); continue; }
      if (hasRoles.has(t) && !ms.some(x => x.role === 'leadout')) continue;   // geen sprinter aangewezen en geen trein: ieder voor zich
      const cands = ms.filter(x => x.role !== 'leadout');
      if (cands.length) sprinterOf.set(t, cands.reduce((a, b) => finishStrength(b, fk, spec, opts.oneDay) > finishStrength(a, fk, spec, opts.oneDay) ? b : a).id);
    }
    for (const r of group) {
      let v = eff(finishStrength(r, fk, spec, opts.oneDay), r) + R.normal(0, p.sigmaFinish * noiseMul);
      const all = (mates.get(r.teamId) ?? []).filter(x => x.id !== r.id);
      const helpers = hasRoles.has(r.teamId) ? all.filter(x => x.role === 'knecht' || x.role === 'leadout') : all;
      if (r.role === 'leadout' && fk === 'sprint' && sprinterOf.has(r.teamId)) v -= p.leadoutCost;   // zet af en sprint zelf niet
      if (fk === 'sprint' && sprinterOf.get(r.teamId) === r.id) {
        const pool = hasRoles.has(r.teamId) ? all.filter(x => x.role === 'leadout' || x.role === 'knecht') : all;
        const lo = pool.map(x => x.r.leadout * (x.role === 'knecht' ? 0.85 : 1)).sort((a, b) => b - a);
        const train = Math.max(0, (lo[0] ?? 0) - 50) + 0.35 * Math.max(0, (lo[1] ?? 0) - 50) + 0.15 * Math.max(0, (lo[2] ?? 0) - 50);
        v += train * p.leadoutBonus * (tac(r) === 'sprint' ? 1.4 : 1) * org;
        if (!helpers.length) v += R.normal(-p.aloneSprintPenalty, 2.5);   // alleen: slecht gepositioneerd of ingesloten, soms juist goed gesprongen
      }
      if (leaders.has(r.id)) v += (p.finaleHelpBase + p.finaleHelpPerRider * Math.min(3, helpers.length)) * org;
      if (tac(r) === 'aanvallen') v += R.range(-2, 2.5);
      F.set(r.id, v);
    }
    const order = [...group].sort((a, b) => F.get(b.id)! - F.get(a.id)!);
    if (!order.length) return;
    // Solo? De sterkste op het terrein (dagvorm incl.) probeert weg te rijden.
    let soloGap = 0;
    if (order.length > 1 && fk !== 'sprint') {
      const byS = [...group].sort((a, b) => S(b) - S(a));
      const att = byS[0], diff = S(att) - S(byS[1]);
      const pSolo = clamp(diff * p.soloPerPoint + (att.h.aggression - 50) / 400 + (fk === 'cobbles' ? 0.12 : 0) + (tac(att) === 'aanvallen' ? 0.1 : 0), 0, 0.85);
      if (R.next() < pSolo) {
        order.splice(order.indexOf(att), 1); order.unshift(att);
        const cap = prof >= 4 ? 150 : fk === 'cobbles' ? 90 : 45;
        soloGap = Math.round(Math.min(cap, diff * p.secPerPoint[prof] * 0.6 + R.range(2, 15)));
        ev.push({ t: 'solo', km: Math.round(R.range(2, fk === 'cobbles' ? 30 : prof >= 4 ? 8 : 15)), rider: att.id, gap: soloGap });
      }
    } else if (fk === 'sprint' && order.length > 1 && R.next() < 0.03) {
      // late uitval van een aanvaller die het haalt
      const cands = order.slice(1, 25).sort((a, b) => b.h.aggression - a.h.aggression);
      const r = cands[0]; order.splice(order.indexOf(r), 1); order.unshift(r);
      soloGap = R.int(1, 5);
      ev.push({ t: 'solo', km: 2, rider: r.id, gap: soloGap });
    }
    order.forEach((r, i) => {
      let g = baseGap;
      if (i > 0) {
        g += soloGap;
        const diff = Math.max(0, F.get(order[i === 0 ? 0 : 1].id)! - F.get(r.id)!);
        if (fk === 'climb') g += Math.round(diff * p.secPerPoint[prof] * 0.5);
        else if (fk === 'punch') g += Math.min(20, Math.round(diff * 0.8));
        else if (fk === 'cobbles') g += Math.round(diff * 3);
        else if (label === 'break' && fk !== 'sprint') g += Math.round(diff * 2);
      }
      gaps.set(r.id, (gaps.get(r.id) ?? 0) + g);
      finishOrder.push(r);
    });
  };

  if (survives) {
    fromBreak = true;
    ev.push({ t: 'breakSurvives', km: Math.round(D - R.range(10, 40)), riders: breakAlive.map(r => r.id) });
    const bk: FinishKind = prof >= 4 ? 'climb' : kind === 'sprint' ? 'sprint' : 'reduced';
    finale(breakAlive, bk, 0, 'break');
    const lastBreakGap = Math.max(...breakAlive.map(r => gaps.get(r.id)!));
    const pelotonGap = lastBreakGap + Math.round(R.range(8, maxGapMin * 60 * 0.6));
    finale(front, kind, pelotonGap, 'main');
  } else {
    finale(front, kind, 0, 'main');
  }

  // Gelosten: achterstand naar tekort op de afsnijgrens, in groepjes
  const mainGap = front.length ? Math.max(...front.map(r => gaps.get(r.id) ?? 0)) : 0;
  const dGaps = dropped.map(r => {
    let g = (cut - S(r)) * p.secPerPoint[prof] * (1 + D / 400) + (prof === 1 ? R.range(5, 25) : R.range(10, 40));
    if (prof >= 4) g = Math.min(g, 25 * 60 + R.range(0, 120)); // grupetto
    return { r, g: mainGap + g };
  }).sort((a, b) => a.g - b.g);
  let grpStart = -1e9, grpTime = 0;
  for (const d of dGaps) {
    if (d.g - grpStart > 15) { grpStart = d.g; grpTime = Math.round(d.g); }
    gaps.set(d.r.id, grpTime);
    finishOrder.push(d.r);
  }
  for (const [id, l] of lost) if (gaps.has(id)) gaps.set(id, gaps.get(id)! + Math.round(l));

  // Basistijd
  const speed = BASE_SPEED[prof] * (weather.rain ? 0.98 : 1) * (1 + R.normal(0, 0.02)) * (1 - spec.cobbles / 1500);
  const winnerTime = Math.round(D / speed * 3600);

  // Sorteren op tijd, gelijke tijd: volgorde van binnenkomst
  const pos = new Map(finishOrder.map((r, i) => [r.id, i]));
  const finishers = finishOrder.slice().sort((a, b) => (gaps.get(a.id)! - gaps.get(b.id)!) || (pos.get(a.id)! - pos.get(b.id)!));
  const rows: StageResultRow[] = [];
  let group = 0, prevGap = 0;
  // Tijdslimiet: gerekend vanaf de eerste groep van het peloton (niet de vluchters)
  const mainStart = survives && front.length ? Math.min(...front.map(r => gaps.get(r.id) ?? 0)) : 0;
  const limit = !opts.oneDay ? mainStart + TIME_LIMIT[prof] * (winnerTime + mainStart) : Infinity;
  const otl: number[] = [];
  finishers.forEach((r, i) => {
    const g = gaps.get(r.id)!;
    if (i > 0 && g - prevGap > 0) group++;
    prevGap = g;
    const isOtl = g > limit;
    if (isOtl) otl.push(r.id);
    rows.push({ riderId: r.id, rank: 0, time: winnerTime + g, gap: g, group, status: isOtl ? 'otl' : 'ok', inBreak: breakIds.has(r.id) });
  });
  // Jury geeft gratie als meer dan 15% buiten tijd valt
  if (otl.length > 0.15 * rows.length) { for (const row of rows) row.status = 'ok'; otl.length = 0; }
  let rk = 0; for (const row of rows) if (row.status === 'ok') row.rank = ++rk;
  for (const id of out) rows.push({ riderId: id, rank: 0, time: 0, gap: 0, group: -1, status: 'dnf', inBreak: breakIds.has(id) });
  if (otl.length) ev.push({ t: 'otl', riders: otl });

  const winner = rows[0];
  ev.push({
    t: 'finish', kind: fromBreak ? 'break' : kind, winner: winner.riderId, podium: rows.slice(0, 3).map(r => r.riderId),
    groupSize: rows.filter(r => r.gap === winner.gap).length, fromBreak,
  });
  return { spec, winnerTime, rows, events: ev.sort((a, b) => ('km' in a ? a.km : 999) - ('km' in b ? b.km : 999)), finishKind: fromBreak ? 'break' : kind };
}

// ------------------------------------------------------------------ tijdrit
function ttRating(r: SimRider, s: StageSpec) {
  const x = r.r;
  let v = s.distance <= 8 ? x.prologue : s.distance <= 25 ? x.tt_short : x.tt_long;
  if (s.profile >= 3) v = 0.65 * v + 0.35 * x.mountain;
  return v;
}
function simulateITT(spec: StageSpec, riders: SimRider[], opts: StageOptions, R: Rng, p: Params): StageResult {
  const D = spec.distance || 20, prof = clamp(spec.profile || 1, 1, 5);
  const base = 50 - (prof - 1) * 2.5 - (D > 40 ? 1 : 0);
  const times = riders.map(r => {
    const nm = /\.2$/.test(opts.raceClass) ? p.smallRaceNoise : /\.1$/.test(opts.raceClass) ? 1 + (p.smallRaceNoise - 1) * 0.6 : 1;
    const speed = base * (1 + (ttRating(r, spec) - 75) * p.ttPerPoint) * formMult(r) * (1 + R.normal(0, p.sigmaTT * nm));
    let t = D / speed * 3600;
    if (R.next() < p.mechBase * 0.5 * (r.mechFactor ?? 1)) t += R.range(15, 45);
    return { r, t };
  }).sort((a, b) => a.t - b.t);
  const best = times[0].t;
  const rows: StageResultRow[] = times.map((x, i) => ({ riderId: x.r.id, rank: i + 1, time: Math.round(x.t), gap: Math.round(x.t - best), group: i, status: 'ok', inBreak: false }));
  return {
    spec, winnerTime: Math.round(best), rows, finishKind: 'itt',
    events: [{ t: 'tt', best: rows.slice(0, 5).map(r => r.riderId), intermediate: Math.round(D / 2) },
      { t: 'finish', kind: 'itt', winner: rows[0].riderId, podium: rows.slice(0, 3).map(r => r.riderId), groupSize: 1, fromBreak: false }],
  };
}

// ------------------------------------------------------------------ ploegentijdrit
function simulateTTT(spec: StageSpec, riders: SimRider[], opts: StageOptions, R: Rng, p: Params): StageResult {
  const D = spec.distance || 25, prof = clamp(spec.profile || 1, 1, 5);
  const base = 53 - (prof - 1) * 2.5;
  const byTeam = new Map<string, SimRider[]>();
  for (const r of riders) (byTeam.get(r.teamId) ?? byTeam.set(r.teamId, []).get(r.teamId)!).push(r);
  const res: { r: SimRider; t: number }[] = [];
  const teamTimes: { team: string; t: number }[] = [];
  for (const [team, rs] of byTeam) {
    const str = rs.map(r => ({ r, s: eff(0.6 * r.r.tt_long + 0.4 * r.r.flat, r) })).sort((a, b) => b.s - a.s);
    const top = str.slice(0, Math.min(5, str.length));
    const TS = top.reduce((a, b) => a + b.s, 0) / top.length;
    // tempo: veilig = iets trager, iedereen blijft bij elkaar; volle bak = sneller, maar meer spreiding en zwakkeren vallen af
    const tempo = opts.tactics?.[team];
    const speed = tempo === 'veilig' ? 0.994 : tempo === 'volbak' ? 1.006 : 1;
    const sig = p.sigmaTT * (tempo === 'volbak' ? 1.4 : tempo === 'veilig' ? 0.8 : 1);
    let t = D / (base * (1 + (TS - 75) * p.ttPerPoint * 0.8) * speed * (1 + R.normal(0, sig))) * 3600;
    if (tempo === 'volbak' && R.next() < 0.06) t += R.range(15, 45);   // pech of een renner die de trein breekt
    teamTimes.push({ team, t });
    const drop = tempo === 'veilig' ? 25 : tempo === 'volbak' ? 9 : 15;
    for (const x of str) res.push({ r: x.r, t: x.s < TS - drop ? t + (TS - x.s) * D * 0.8 : t });
  }
  res.sort((a, b) => a.t - b.t);
  const best = res[0].t;
  const rows: StageResultRow[] = res.map((x, i) => ({ riderId: x.r.id, rank: i + 1, time: Math.round(x.t), gap: Math.round(x.t - best), group: 0, status: 'ok', inBreak: false }));
  return {
    spec, winnerTime: Math.round(best), rows, finishKind: 'ttt',
    events: [{ t: 'tt', best: rows.slice(0, 5).map(r => r.riderId) },
      { t: 'finish', kind: 'ttt', winner: rows[0].riderId, podium: rows.slice(0, 3).map(r => r.riderId), groupSize: 1, fromBreak: false }],
  };
}
