/**
 * Kalender 2027 opbouwen.
 * Basis = volledige mannenkalender 2026 , verschoven naar 2027 (+364 dagen, zelfde weekdag).
 * Staat een koers al op de kalender 2027, dan gebruiken we die datum.
 * Parcours per rit komt van de editie 2026 of wordt gegenereerd.
 */
import { addDays, daysBetween, rng, hashSeed, type Rng } from './util.ts';

export interface StageRow {
  stage_no: number; label: string; date: string; kind: 'road' | 'itt' | 'ttt' | 'prologue';
  distance_km: number | null; profile: number | null; parcours_type: string | null; profile_score: number | null;
  vertical_m: number | null; final_gradient: number | null; gravel_km: number | null; cobbles_km: number | null; departure: string | null; arrival: string | null;
}
export interface RaceRow {
  id: string; name: string; class: string; circuit: string; country: string | null;
  start_date: string; end_date: string; date_source: string; is_stage_race: number; profile_source: string; stages: StageRow[];
}

const MONTHS: Record<string, number> = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** "29.08 - 02.09" of "30.01" -> [start, end] in jaar y */
function parseRange(s: string, y: number): [string, string] {
  const m = [...s.matchAll(/(\d{2})\.(\d{2})/g)].map(x => [+x[1], +x[2]]);
  const [d1, m1] = m[0]; const [d2, m2] = m[m.length > 2 ? 1 : m.length - 1] ?? m[0];
  // De bron toont de datum soms dubbel ("30.0130.01"): eerste twee matches zijn begin/eind van het bereik
  const start = iso(y, m1, d1);
  let end = iso(m2 < m1 ? y + 1 : y, m2, d2);
  if (end < start) end = start;
  return [start, end];
}

function parseInfo(info: string | undefined) {
  if (!info) return null;
  const g = (re: RegExp) => info.match(re)?.[1]?.trim() ?? null;
  const num = (re: RegExp) => { const v = g(re); return v == null || v === '' ? null : +v; };
  const dm = info.match(/Date\s*(\d{1,2})(?:st|nd|rd|th)?\s*([A-Z][a-z]+)\s*(\d{4})/);
  return {
    date: dm ? iso(+dm[3], MONTHS[dm[2]] ?? 1, +dm[1]) : null,
    distance_km: num(/Distance:\s*([\d.]+)\s*km/),
    parcours_type: g(/Parcours type:\s*(.+?)\s*Profile score/),
    profile_score: num(/Profile score:\s*(\d+)/),
    final_gradient: num(/Gradient final km:\s*(-?[\d.]+)\s*%/),
    vertical_m: num(/Vertical meters:\s*(\d+)/),
    gravel_km: num(/Gravel KM:\s*([\d.]+)/),
    cobbles_km: num(/Cobbles KM:\s*([\d.]+)/),
    departure: g(/Departure:\s*(.+?)\s*Arrival:/),
    arrival: g(/Arrival:\s*(.+?)\s*(?:Location:|Race ranking|Sport:|$)/),
  };
}

const HILLY = new Set(['it', 'es', 'fr', 'ch', 'at', 'si', 'pt', 'co', 'ec', 'ad', 'sm', 'rw', 'hr', 'gr', 'tr', 'bg', 'ro', 'cz', 'sk', 'kz', 'jp', 'cn']);
const FLAT = new Set(['nl', 'be', 'dk', 'de', 'pl', 'lt', 'lv', 'ee', 'hu', 'ae', 'om', 'qa', 'sa']);

/** Willekeurig parcours, gewogen naar land. */
function genProfile(country: string | null, R: Rng) {
  const w = FLAT.has(country ?? '') ? [45, 35, 15, 4, 1] : HILLY.has(country ?? '') ? [18, 27, 27, 15, 13] : [28, 32, 22, 10, 8];
  let x = R.next() * 100, p = 0;
  while (p < 4 && x >= w[p]) { x -= w[p]; p++; }
  return p + 1;
}
function genStage(no: number, date: string, country: string | null, cls: string, R: Rng, stageRace: boolean): StageRow {
  const profile = genProfile(country, R);
  const base = cls.includes('UWT') ? 190 : cls.includes('Pro') ? 180 : cls.endsWith('.1') ? 170 : 155;
  const itt = stageRace && no === 1 && R.next() < 0.15;
  return {
    stage_no: no, label: stageRace ? `Rit ${no}` : 'Eendagskoers', date, kind: itt ? 'itt' : 'road',
    distance_km: itt ? Math.round(R.range(6, 16)) : Math.round(base * (stageRace ? 0.9 : 1) + R.normal(0, 15)),
    profile: itt ? 1 : profile, parcours_type: null, profile_score: null,
    vertical_m: itt ? null : Math.round([600, 1600, 2400, 3300, 3900][profile - 1] * R.range(0.7, 1.3)),
    final_gradient: null, gravel_km: null, cobbles_km: null, departure: null, arrival: null,
  };
}

export function buildCalendar(src: any) {
  const R = rng(hashSeed('calendar-2027'));
  const baseOf = (href: string) => href.replace(/^race\//, '').replace(/-20\d\d$/, '');
  const c27 = new Map<string, any>();
  for (const r of src.cal27 ?? []) if (!c27.has(baseOf(r.href))) c27.set(baseOf(r.href), r);

  const races: RaceRow[] = [];
  const seen = new Set<string>();
  let real2027 = 0, fromSource = 0, generated = 0, only2027 = 0;

  const add = (r: any, yr: number) => {
    const id = baseOf(r.href);
    if (seen.has(id)) return; seen.add(id);
    const isStage = r.cls.startsWith('2.');
    const r27 = c27.get(id);
    let start: string, end: string, dateSource: string, shift = 0;
    const [s26, e26] = parseRange(r.date, yr);
    if (yr === 2027) { [start, end] = [s26, e26]; dateSource = '2027'; }
    else if (r27) { [start, end] = parseRange(r27.date, 2027); dateSource = '2027'; shift = daysBetween(s26, start); real2027++; }
    else { start = addDays(s26, 364); end = addDays(e26, 364); dateSource = '2026+1'; shift = 364; }
    const country = (r.flag || '').split(/\s+/).find((x: string) => /^[a-z]{2}$/.test(x)) ?? null;

    const detail = yr === 2026 ? src.races?.[r.href] : null;
    const stages: StageRow[] = [];
    if (detail && !isStage && detail.info) {
      const i = parseInfo(detail.info)!;
      stages.push({ ...i, stage_no: 1, label: 'Eendagskoers', kind: 'road', profile: +detail.prof || null, date: start });
    } else if (detail && isStage && detail.stages?.length) {
      const titles: string[] = detail.titles ?? [];
      const kindOf = (sid: string): StageRow['kind'] => {
        if (sid === 'prologue') return 'prologue';
        const n = sid.replace('stage-', '');
        const t = titles.find(t => new RegExp(`^Stage ${n}\\b`).test(t)) ?? '';
        return /\(TTT\)/.test(t) ? 'ttt' : /\(ITT\)/.test(t) ? 'itt' : 'road';
      };
      const order = (sid: string) => sid === 'prologue' ? 0 : parseFloat(sid.replace('stage-', '').replace(/a$/, '.1').replace(/b$/, '.2'));
      const sorted = [...detail.stages].sort((a: any, b: any) => order(a.sid) - order(b.sid));
      sorted.forEach((s: any, idx: number) => {
        const i = parseInfo(s.info) ?? ({} as any);
        const kind = kindOf(s.sid);
        const no = s.sid === 'prologue' ? 0 : idx + (sorted[0].sid === 'prologue' ? 0 : 1);
        stages.push({
          stage_no: no, label: s.sid === 'prologue' ? 'Proloog' : `Rit ${s.sid.replace('stage-', '')}`,
          date: i.date ? addDays(i.date, shift) : addDays(start, idx), kind,
          distance_km: i.distance_km ?? null, profile: +s.prof || null, parcours_type: i.parcours_type ?? null,
          profile_score: i.profile_score ?? null, vertical_m: i.vertical_m ?? null, final_gradient: i.final_gradient ?? null,
          gravel_km: i.gravel_km ?? null, cobbles_km: i.cobbles_km ?? null, departure: i.departure ?? null, arrival: i.arrival ?? null,
        });
      });
    }
    const table: any[] | undefined = yr === 2026 ? src.stageTables?.[r.href] : undefined;
    if (isStage && !stages.length && table?.length) {
      // Overzichtspagina "/stages": datum, "Stage 3 (ITT) | Start - Finish", profiel-icoon. Geen afstand -> schatten.
      let idx = 0;
      for (const row of table) {
        const title: string = row.cells?.find((c: string) => /^(Stage|Prologue)/.test(c)) ?? '';
        if (!title || /rest ?day/i.test(title)) continue;
        const dm = row.cells[0]?.match(/(\d{2})\/(\d{2})/);
        const kind: StageRow['kind'] = /^Prologue/.test(title) ? 'prologue' : /\(TTT\)/.test(title) ? 'ttt' : /\(ITT\)/.test(title) ? 'itt' : 'road';
        const route = title.split('|')[1]?.trim() ?? '';
        const [dep, arr] = route.includes(' - ') ? [route.slice(0, route.indexOf(' - ')), route.slice(route.indexOf(' - ') + 3)] : [route || null, null];
        const prof = +row.prof || null;
        const est = genStage(idx + 1, start, country, r.cls, R, true);
        const no = kind === 'prologue' ? 0 : ++idx;
        stages.push({
          ...est, stage_no: no, label: kind === 'prologue' ? 'Proloog' : `Rit ${title.match(/Stage (\d+[ab]?)/)?.[1] ?? no}`,
          date: dm ? addDays(iso(yr, +dm[1], +dm[2]), shift) : addDays(start, idx), kind,
          distance_km: kind === 'itt' ? Math.round(R.range(12, 35)) : kind === 'prologue' ? Math.round(R.range(3, 8)) : kind === 'ttt' ? Math.round(R.range(15, 30)) : est.distance_km,
          profile: prof ?? est.profile, vertical_m: kind === 'road' && prof ? Math.round([600, 1600, 2400, 3300, 3900][prof - 1] * R.range(0.75, 1.25)) : est.vertical_m,
          departure: dep, arrival: arr,
        });
      }
    }
    let profileSource = 'editie2026';
    if (!stages.length) {
      profileSource = 'generated'; generated++;
      const n = isStage ? Math.max(2, daysBetween(start, end) + 1) : 1;
      for (let k = 0; k < n; k++) stages.push(genStage(k + 1, addDays(start, k), country, r.cls, R, isStage));
    } else fromSource++;
    if (yr === 2027) only2027++;
    const name = r.name.replace(/\s+(ME|-\s*Men)$/,'').trim();
    races.push({ id, name, class: r.cls, circuit: r.circuit, country, start_date: start, end_date: end,
      date_source: dateSource, is_stage_race: isStage ? 1 : 0, profile_source: profileSource, stages });
  };

  // circuits volgorde: WT en ProSeries eerst, zodat een koers het hoogste circuit krijgt
  const rank: Record<string, number> = { WT: 0, PRO: 1, EUR: 2 };
  const byRank = (a: any, b: any) => (rank[a.circuit] ?? 3) - (rank[b.circuit] ?? 3);
  for (const r of [...(src.cal26 ?? [])].sort(byRank)) add(r, 2026);
  for (const r of [...(src.cal27 ?? [])].sort(byRank)) add(r, 2027); // nieuwe koersen in 2027

  races.sort((a, b) => a.start_date.localeCompare(b.start_date));
  return { races, stats: `echte datum 2027: ${real2027 + only2027}, profiel editie 2026: ${fromSource}, gegenereerd: ${generated}, nieuw in 2027: ${only2027}` };
}
