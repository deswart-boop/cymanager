import { fixOneDayTimeTrials, fixTttPoints } from '../import/fixes.ts';
import fs from 'node:fs';
import path from 'node:path';
/**
 * Seizoenslus: dag voor dag doorspelen.
 * - 21 dagen voor een koers: deelnemende ploegen (UCI-regels, uitnodigingen)
 * - op de startdag: selectie per ploeg, simulatie, opslag van uitslagen, verslagen, punten
 * - elke dag: herstel, ziekte, vorm
 */
import { DatabaseSync } from 'node:sqlite';
import { rng, hashSeed, addDays, daysBetween, type Rng } from '../import/util.ts';
import { toSimRider } from '../sim/load.ts';
import { simulateRace, RaceSim, type RaceResult } from '../sim/race.ts';
import { stageReport } from '../sim/report.ts';
import type { SimRider } from '../sim/types.ts';
import { loadRaceSpecs, raceFit, sprintFit, type RaceSpec } from './fit.ts';
import { continentOf, fieldSize, importance, countryName } from './world.ts';
import { savePath, SEASON_START } from './setup.ts';
import { offerInvitations, eligibleFor, needsInvite, getPlan, SELECT_LEAD } from './manager.ts';
import type { Tactic } from '../sim/types.ts';
import { scoutDaily, decideOffers } from './scouting.ts';
import { transferDaily } from './transfers.ts';
import { nlD } from './scouting.ts';
import { ensureProspects, marketDaily, canRideFor, transferStop, autoContracts } from './market.ts';
import { ensureLocalTeams, localCandidates } from './locals.ts';
import { busFactor } from './economy.ts';
import { boardMonthly, boardDaily } from './board.ts';
import { decideStaffOffers } from './staffcontract.ts';
import { monthReportDaily } from './monthreport.ts';
import { trainingDaily } from './training.ts';
import { foundingDaily } from './founding.ts';
import { careerDaily, managerOffer } from './career.ts';
import { elsewhereDaily } from './market.ts';
import { newSeason } from './rollover.ts';
import { autoRoles, getStagePlan, stagePlanToSim } from './manager.ts';
import { developMonthly, snapshotStart } from './development.ts';
import { reputation, logReputation } from './reputation.ts';
import { materialOf, applyMaterial, mechFactorOf, recoveryFactorOf, staffQ, dsBonusOf, raceFinances, monthlyFinances, maybeSponsorOffer, expireOffers, campsDaily, delegationMode, autoProgram } from './economy.ts';
import { D, setYear, yearStart, FIRST_YEAR } from './year.ts';

interface State { form_base: number; fatigue: number; injury_until: string | null; injury: string | null; race_days: number; target_days: number;
  busy_until: string | null; leader: number; peaks: { date: string; race: string }[]; program: string[] }
interface Team { id: string; name: string; class: string; country: string | null; strength: number; riders: number[] }

const ENTRY_LEAD = 21;
const STAGE_LOAD = (kind: string, profile: number) => kind !== 'road' ? 0.035 : [0, 0.03, 0.05, 0.06, 0.09, 0.11][profile] ?? 0.05;

export class Season {
  db: DatabaseSync;
  date!: string;
  seed!: number;
  year = 2027;
  /** wordt door de server gezet: seizoensrapport bewaren vlak voor de jaarwissel */
  /** v0.13.3: antwoorden op jouw aanbiedingen van vandaag (klok stopt) */
  _answers: string[] = [];
  beforeRollover?: (s: Season) => void;
  focus!: string | null;
  manual = false;          // speler bestuurt de focusploeg
  phase = 'spel';
  R!: Rng;
  riders = new Map<number, SimRider & { teamClass: string; avg: number }>();
  state = new Map<number, State>();
  teams = new Map<string, Team>();
  specs: RaceSpec[] = [];
  specById = new Map<string, RaceSpec>();
  entries = new Map<string, Map<string, string>>();          // race -> team -> how
  committed = new Map<string, Map<string, number>>();         // team -> date -> renners vastgelegd
  status = new Map<string, string>();
  fitCache = new Map<string, number>();
  /** Rittenkoersen van de speler die rit voor rit gereden worden */
  live = new Map<string, { sim: RaceSim; spec: RaceSpec; roles: Map<number, string> }>();
  log: string[] = [];

  constructor(public name: string) {
    this.db = new DatabaseSync(savePath(name));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000;');   // sneller, ook op een Docker-volume onder Windows
    this.db.exec(fs.readFileSync(path.join(import.meta.dirname, 'schema.sql'), 'utf8'));   // nieuwe tabellen ook in oudere saves
    fixOneDayTimeTrials(this.db);
    try { fixTttPoints(this.db); } catch { /* geen spelgegevens */ }
    for (const sql of ['ALTER TABLE staff ADD COLUMN parttime INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE transfer_bids ADD COLUMN direct INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE contract_offers ADD COLUMN fee INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE contract_offers ADD COLUMN clause INTEGER']) { try { this.db.exec(sql); } catch { /* bestaat al */ } }
    try { this.db.exec('ALTER TABLE riders ADD COLUMN retired INTEGER NOT NULL DEFAULT 0'); } catch { /* bestaat al */ }
    this.load();
  }

  /** (Opnieuw) inlezen van de spelwereld uit de database – ook na de jaarwissel */
  load() {
    this.riders = new Map(); this.state = new Map(); this.teams = new Map(); this.specs = []; this.specById = new Map();
    this.entries = new Map(); this.status = new Map(); this.committed = new Map(); this.live = new Map(); this.fitCache = new Map();
    for (const k of Object.keys(this)) if (k.startsWith('_')) delete (this as any)[k];   // caches van modules
    this._ts = { date: '', map: new Map<string, number>() };
    const g = Object.fromEntries((this.db.prepare('SELECT key, value FROM game').all() as any[]).map(r => [r.key, r.value]));
    this.date = g.date ?? SEASON_START; this.seed = +g.seed; this.focus = g.focus_team ?? null;
    this.year = +(g.season ?? FIRST_YEAR); setYear(this.year);
    if (g.seed && this.db.prepare('SELECT 1 FROM rider_state LIMIT 1').get()) { ensureProspects(this.db, this.seed); ensureLocalTeams(this.db, this.seed); }   // v0.11: Italiaanse clubs, v0.11.2: lokale ploegen
    this.manual = g.control === 'speler' && !!this.focus; this.phase = g.phase ?? 'spel';
    this.R = rng(hashSeed(`${this.seed}-${this.date}`));
    for (const row of this.db.prepare(`SELECT r.*, COALESCE(t.name, 'Zonder ploeg') team_name, COALESCE(t.class, 'FA') team_class FROM riders r LEFT JOIN teams t ON t.id = r.team_id`).all() as any[]) {
      this.riders.set(row.id, { ...toSimRider(row), teamClass: row.team_class, avg: row.average });
    }
    for (const s of this.db.prepare('SELECT * FROM rider_state').all() as any[]) this.state.set(s.rider_id, { ...s, peaks: JSON.parse(s.peaks || '[]'), program: JSON.parse(s.program || '[]') });
    for (const t of this.db.prepare("SELECT * FROM teams WHERE class != 'RET'").all() as any[]) this.teams.set(t.id, { ...t, strength: 0, riders: [] });
    for (const r of this.riders.values()) this.teams.get(r.teamId)?.riders.push(r.id);
    for (const t of this.teams.values()) {
      const avgs = t.riders.map(id => this.riders.get(id)!.avg).sort((a, b) => b - a).slice(0, 8);
      t.strength = avgs.reduce((a, b) => a + b, 0) / Math.max(1, avgs.length);
    }
    this.specs = loadRaceSpecs(this.db);
    for (const s of this.specs) this.specById.set(s.race.id, s);
    for (const e of this.db.prepare('SELECT * FROM entries').all() as any[]) {
      (this.entries.get(e.race_id) ?? this.entries.set(e.race_id, new Map()).get(e.race_id)!).set(e.team_id, e.how);
      this.commit(e.team_id, this.specById.get(e.race_id)!);
    }
    for (const s of this.db.prepare('SELECT race_id, status FROM race_state').all() as any[]) this.status.set(s.race_id, s.status);
    for (const l of this.db.prepare('SELECT * FROM race_live').all() as any[]) {   // lopende rittenkoersen herstellen
      const spec = this.specById.get(l.race_id); if (!spec) continue;
      const sim = RaceSim.fromJSON(JSON.parse(l.state));
      this.live.set(l.race_id, { sim, spec, roles: new Map(Object.entries(JSON.parse(l.roles)).map(([k, v]) => [+k, v as string])) });
    }
  }

  // --------------------------------------------------------------- hulp
  private commit(teamId: string, spec: RaceSpec, sign = 1) {
    const n = fieldSize(spec.race.class, spec.race.id, !!spec.race.is_stage_race).perTeam * sign;
    const m = this.committed.get(teamId) ?? this.committed.set(teamId, new Map()).get(teamId)!;
    for (let d = spec.race.start_date; d <= spec.race.end_date; d = addDays(d, 1)) m.set(d, (m.get(d) ?? 0) + n);
  }
  /** Totaal aantal renner-koersdagen dat een ploeg per seizoen wil rijden */
  budget(t: Team) { return t.riders.length * (t.class === 'WT' ? 64 : t.class === 'PRT' ? 60 : 52); }
  usedBudget(teamId: string) { let n = 0; for (const v of this.committed.get(teamId)?.values() ?? []) n += v; return n; }
  private capacityOk(teamId: string, spec: RaceSpec, mandatory = false) {
    const t = this.teams.get(teamId)!; const per = fieldSize(spec.race.class, spec.race.id, !!spec.race.is_stage_race).perTeam;
    const m = this.committed.get(teamId);
    if (!mandatory) {
      const days = daysBetween(spec.race.start_date, spec.race.end_date) + 1;
      const progress = Math.min(1, Math.max(0.08, (daysBetween(yearStart(), spec.race.start_date) + 30) / 300));
      if (this.usedBudget(teamId) + per * days > this.budget(t) * progress) return false;
    }
    for (let d = spec.race.start_date; d <= spec.race.end_date; d = addDays(d, 1)) {
      const used = m?.get(d) ?? 0;
      if (used + per > t.riders.length - 2) return false;
      if ((t.class === 'CT' || t.class === 'LOC' || t.class === 'CLUB') && used > 0) return false;   // Continental- en lokale ploegen: één koers tegelijk
    }
    return true;
  }
  fit(riderId: number, spec: RaceSpec): number {
    const k = `${riderId}|${spec.race.id}`;
    let v: number | undefined = this.fitCache.get(k);
    if (v == null) { v = raceFit(this.riders.get(riderId)!, spec) as number; this.fitCache.set(k, v); }
    return v;
  }
  form(riderId: number, date: string) {
    const s = this.state.get(riderId)!;
    let f = s.form_base;
    for (const p of s.peaks) { const d = daysBetween(date, p.date); f += 0.05 * Math.exp(-((d / 14) ** 2)); }
    return f;
  }
  available(riderId: number, date: string) {
    const s = this.state.get(riderId); if (!s) return false;
    return !(s.injury_until && s.injury_until > date) && !(s.busy_until && s.busy_until > date) && s.fatigue < 0.85;
  }
  /** Ploegranking: UCI-punten (seizoen) van de beste 10 + basis uit sterkte */
  private _ts = { date: '', map: new Map<string, number>() };
  /** Sterkte van een ploeg (UCI-punten top 10 + basis), per dag gecachet */
  teamScore(teamId: string) {
    if (this._ts.date !== this.date) this._ts = { date: this.date, map: new Map() };
    const c = this._ts.map.get(teamId); if (c != null) return c;
    const v = this._teamScore(teamId); this._ts.map.set(teamId, v); return v;
  }
  private _teamScore(teamId: string) {
    const pts = (this.db.prepare(`SELECT points FROM (SELECT rider_id, sum(points) points FROM uci_points WHERE team_id = ? GROUP BY rider_id) ORDER BY points DESC LIMIT 10`).all(teamId) as any[])
      .reduce((a, r) => a + r.points, 0);
    return pts + this.teams.get(teamId)!.strength * 20;
  }
  message(kind: string, title: string, body = '', ref = '') {
    this.db.prepare('INSERT INTO messages (date, kind, title, body, ref) VALUES (?, ?, ?, ?, ?)').run(this.date, kind, title, body, ref);
  }

  // --------------------------------------------------------------- deelname
  decideEntries(spec: RaceSpec) {
    const race = spec.race; const cls: string = race.class;
    if (this.entries.has(race.id) || cls === 'NC') return;
    const { teams: field } = fieldSize(cls, race.id, !!race.is_stage_race);
    const chosen = new Map<string, string>();
    const all = [...this.teams.values()].filter(t => t.class !== 'CLUB' && t.class !== 'LOC' && t.riders.length >= 6 && !(this.manual && t.id === this.focus));
    const raceCont = continentOf(race.country);
    const interest = (t: Team) => {
      const base = t.class === 'WT' ? (/Pro/.test(cls) ? 0.65 : 0.25) : t.class === 'PRT' ? (/Pro/.test(cls) ? 0.9 : 0.6) : (/\.1$/.test(cls) ? 0.55 : 0.85);
      const geo = t.country === race.country ? 2.5 : continentOf(t.country) === raceCont ? (t.class === 'CT' ? 0.3 : 1) : t.class === 'CT' ? 0.05 : 0.4;
      const fitT = 1 + (t.strength - 55) / 100;
      const wanted = t.riders.some(id => this.state.get(id)!.program.includes(race.id)) ? 4 : 1;
      return base * geo * fitT * wanted * this.R.range(0.6, 1.4);
    };
    const eligible = (t: Team) => {
      if (/UWT/.test(cls)) return t.class !== 'CT';
      if (/Pro/.test(cls)) return t.class !== 'CT' || t.country === race.country;
      if (/\.1$/.test(cls)) return true;
      return t.class === 'CT';  // .2
    };
    const add = (t: Team, how: string) => { if (chosen.size < field || how === 'verplicht') chosen.set(t.id, how); };
    const wantedBy = (t: Team) => t.riders.some(id => this.state.get(id)!.program.includes(race.id));
    const cands = all.filter(t => eligible(t) && this.capacityOk(t.id, spec, wantedBy(t)));
    if (/UWT/.test(cls)) {
      for (const t of all.filter(t => t.class === 'WT')) add(t, 'verplicht');
      const prt = cands.filter(t => t.class === 'PRT').sort((a, b) => this.teamScore(b.id) - this.teamScore(a.id));
      prt.slice(0, 2).forEach(t => add(t, 'automatisch'));
      const rest = prt.slice(2).map(t => ({ t, s: (t.country === race.country ? 3 : 1) * (this.teamScore(t.id) / 1000 + 1) * this.R.range(0.7, 1.3) })).sort((a, b) => b.s - a.s);
      for (const { t } of rest) add(t, 'wildcard');
    } else {
      const scored = cands.map(t => ({ t, s: interest(t) })).filter(x => x.s > 0.12).sort((a, b) => b.s - a.s);
      let wt = 0;
      for (const { t } of scored) {
        if (chosen.size >= field) break;
        if (t.class === 'WT' && /\.1$/.test(cls) && wt >= Math.floor(field / 2)) continue;
        if (t.class === 'WT') wt++;
        add(t, /Pro|\.1/.test(cls) && t.class === 'CT' ? 'wildcard' : 'open');
      }
      // te klein veld (bv. buiten Europa): vul aan zonder geografische voorkeur
      if (chosen.size < 14) {
        const extra = all.filter(t => !chosen.has(t.id) && eligible(t) && this.capacityOk(t.id, spec, true) && (t.class !== 'CT' || continentOf(t.country) === raceCont))
          .sort((a, b) => (b.country === race.country ? 1 : 0) - (a.country === race.country ? 1 : 0) || this.R.next() - 0.5);
        for (const t of extra) { if (chosen.size >= 16) break; add(t, 'open'); }
      }
      // nog steeds te klein? Lokale en nationale ploegen vullen aan (zoals in het echt bij kleine koersen)
      if (/\.[12]$/.test(cls) && chosen.size < Math.min(field, 16)) {
        for (const tid of localCandidates(this.teams.values(), race.country)) {
          if (chosen.size >= Math.min(field, 16)) break;
          if (!chosen.has(tid) && this.capacityOk(tid, spec, true)) chosen.set(tid, 'lokaal');
        }
      }
    }
    if (this.manual) this.handlePlayerRequest(spec, chosen, field);
    this.entries.set(race.id, chosen);
    const ins = this.db.prepare('INSERT OR REPLACE INTO entries (race_id, team_id, how) VALUES (?, ?, ?)');
    for (const [tid, how] of chosen) { ins.run(race.id, tid, how); this.commit(tid, spec); }
    this.db.prepare("UPDATE race_state SET status = 'ingeschreven' WHERE race_id = ?").run(race.id); this.status.set(race.id, 'ingeschreven');
    if (this.focus && !this.manual) {
      const how = chosen.get(this.focus);
      const ft = this.teams.get(this.focus)!;
      const when = race.start_date === race.end_date ? race.start_date : `${race.start_date} t/m ${race.end_date}`;
      if (how) this.message('uitnodiging', how === 'wildcard' ? `Wildcard voor ${race.name}` : how === 'automatisch' ? `Automatische uitnodiging: ${race.name}` : `Ingeschreven: ${race.name}`,
        `${race.name} (${cls}), ${when}. ${how === 'wildcard' ? 'De organisatie heeft jullie een wildcard gegeven.' : ''}`, race.id);
      else if (eligible(ft) && (/UWT|Pro/.test(cls) || /\.1$/.test(cls) && ft.class === 'CT') && (ft.country === race.country))
        this.message('uitnodiging', `Geen uitnodiging voor ${race.name}`, `De organisatie van ${race.name} (${when}) koos voor andere ploegen.`, race.id);
    }
  }

  /** Verzoek van de speler (uitnodiging geaccepteerd / aangemeld) verwerken bij het vastleggen van de deelnemers */
  private handlePlayerRequest(spec: RaceSpec, chosen: Map<string, string>, field: number) {
    const race = spec.race, me = this.focus!;
    const req = this.db.prepare('SELECT * FROM player_requests WHERE race_id = ?').get(race.id) as any;
    if (!req) return;
    const makeRoom = () => {
      if (chosen.size < field) return true;
      const victim = [...chosen.entries()].reverse().find(([, how]) => how === 'open' || how === 'wildcard');
      if (!victim) return false;
      chosen.delete(victim[0]); return true;
    };
    const setStatus = (st: string) => this.db.prepare('UPDATE player_requests SET status = ? WHERE race_id = ?').run(st, race.id);
    if (req.status === 'uitgenodigd') { setStatus('verlopen'); this.message('uitnodiging', `Uitnodiging verlopen: ${race.name}`, 'Je hebt niet op tijd gereageerd.', race.id); return; }
    if (req.status === 'geaccepteerd') { if (makeRoom()) { chosen.set(me, 'wildcard'); setStatus('ingeschreven'); } return; }
    if (req.status === 'aangemeld') {
      const t = this.teams.get(me)!;
      let p = /\.2$/.test(race.class) ? 0.95 : /\.1$/.test(race.class) ? (race.country === t.country ? 0.8 : 0.55) : 0.25;
      if (this.manual && !/\.2$/.test(race.class)) p = Math.min(0.95, p * (0.75 + reputation(this).score / 100));   // aanzien helpt bij een wildcard
      if (!eligibleFor(this, spec)) p = 0;
      if (this.R.next() < p && makeRoom()) {
        chosen.set(me, needsInvite(spec) ? 'wildcard' : 'open'); setStatus('ingeschreven');
        this.message('uitnodiging', `Ingeschreven: ${race.name}`, `Jullie staan aan de start van ${race.name} (${race.class}, ${race.start_date}). Kies op tijd je selectie.`, race.id);
      } else {
        setStatus('afgewezen');
        this.message('uitnodiging', `Niet geselecteerd: ${race.name}`, `De organisatie van ${race.name} koos voor andere ploegen.`, race.id);
      }
    }
  }

  // --------------------------------------------------------------- selectie
  selectRiders(spec: RaceSpec, teamId: string, n: number, R: Rng = this.R) {
    const race = spec.race; const imp = importance(race.class, race.id);
    const t = this.teams.get(teamId)!;
    const progress = Math.max(0.1, daysBetween(yearStart(), race.start_date) / 300);
    const pool = t.riders.filter(id => this.available(id, race.start_date) && (!this.manual || teamId !== this.focus || canRideFor(this, id, spec)));
    if (pool.length < 4) return [];
    const fits = pool.map(id => this.fit(id, spec));
    const meanFit = fits.reduce((a, b) => a + b, 0) / fits.length;
    const scored = pool.map((id, i) => {
      const s = this.state.get(id)!;
      let sc = (fits[i] - meanFit) / 6;
      const peak = s.peaks.find(p => p.race === race.id);
      if (peak) sc += 6;
      else if (s.peaks.some(p => { const d = daysBetween(race.start_date, p.date); return d > 7 && d < 35; })) sc += imp >= 5 ? 1.5 : 0.5;
      const hasProgram = s.program.length > 0 && !(this.manual && teamId === this.focus);   // bij jouw ploeg bepaal jij het programma
      if (hasProgram) { if (!s.program.includes(race.id)) return { id, sc: -500 }; sc += 8; }   // kopmannen volgen hun programma
      else if (s.leader && imp <= 3 && !peak) sc -= 3;
      // B-ploeg in kleine koersen: toppers van WorldTeams/ProTeams rijden .1/.2 alleen als opbouw (vroeg seizoen of vlak voor een doel)
      const small = /\.[12]$/.test(race.class) && !/Pro|UWT/.test(race.class);
      if (small && (t.class === 'WT' || t.class === 'PRT') && !peak && !(this.manual && teamId === this.focus)) {
        const avg = this.riders.get(id)!.avg;
        if (avg >= 80) {
          const early = race.start_date < D('03-20');
          const prep = ['it', 'es', 'fr', 'be', 'nl'].includes(race.country ?? '') && s.peaks.some(p => { const d = daysBetween(race.start_date, p.date); return d >= 6 && d <= 24; });   // opbouw in de klassieke wielerlanden
          if (avg >= 86 && !early && !prep) return { id, sc: -80 + Math.min(0, sc) };   // echte toppers: alleen als noodreserve, ook als het in hun programma stond
          if (!(hasProgram && s.program.includes(race.id))) sc -= early || prep ? 2 : 7;
        }
      }
      const ratio = s.race_days / (s.target_days * progress);
      const strict = !peak && !(hasProgram && s.program.includes(race.id));
      if (ratio > 1.25 && strict) return { id, sc: -60 + sc };   // alleen als reserve
      if (ratio > 1.0 && strict) sc -= 6 * (ratio - 1); else if (ratio < 0.7) sc += 1;
      sc -= 5 * s.fatigue;
      if (race.country && this.riders.get(id)!.nation === race.country) sc += 0.6;
      return { id, sc: sc + R.normal(0, 0.7) };
    }).sort((a, b) => b.sc - a.sc);
    // eerst frisse renners; reserves alleen om tot 4 te komen; kopmannen buiten programma nooit
    let picked = scored.filter(x => x.sc > -50).slice(0, n).map(x => x.id);
    const smallRace = /\.[12]$/.test(race.class) && !/Pro|UWT/.test(race.class);
    if (picked.length < 4 && !(smallRace && (t.class === 'WT' || t.class === 'PRT') && !(this.manual && teamId === this.focus))) picked = scored.filter(x => x.sc > -200).slice(0, 4).map(x => x.id);   // grote ploeg vult een kleine koers niet aan met toppers
    if (picked.length < 4) return [];
    // sprinter mee bij vlakke ritten
    if (spec.flatStages >= Math.max(1, spec.stages.length * 0.3)) {
      const best = pool.slice().sort((a, b) => sprintFit(this.riders.get(b)!) - sprintFit(this.riders.get(a)!))[0];
      const bs = best && this.state.get(best)!;
      const starOut = smallRace && (t.class === 'WT' || t.class === 'PRT') && best && this.riders.get(best)!.avg >= 86 && race.start_date >= D('03-20') && !(this.manual && teamId === this.focus)
        && !(['it', 'es', 'fr', 'be', 'nl'].includes(race.country ?? '') && this.state.get(best)!.peaks.some(p => { const d = daysBetween(race.start_date, p.date); return d >= 6 && d <= 24; }));
      if (best && bs && !starOut && !picked.includes(best) && sprintFit(this.riders.get(best)!) > 60 && !(bs.program.length && !bs.program.includes(race.id))
        && bs.race_days < bs.target_days * progress * 1.25) picked[picked.length - 1] = best;
    }
    // sprinter mee? Dan ook iemand om hem af te zetten (als die beschikbaar en fris is)
    if (spec.flatStages >= Math.max(1, spec.stages.length * 0.3) && picked.length >= 4) {
      const spr = picked.find(id => sprintFit(this.riders.get(id)!) > 60);
      const hasLO = picked.some(id => id !== spr && this.riders.get(id)!.r.leadout >= 62);
      if (spr && !hasLO) {
        const lo = scored.filter(x => x.sc > -50 && !picked.includes(x.id) && this.riders.get(x.id)!.r.leadout >= 62)
          .sort((a, b) => this.riders.get(b.id)!.r.leadout - this.riders.get(a.id)!.r.leadout)[0];
        const weakest = [...picked].reverse().find(id => id !== spr && !this.state.get(id)!.leader && !this.state.get(id)!.peaks.some(p => p.race === race.id));
        if (lo && weakest) picked[picked.indexOf(weakest)] = lo.id;
      }
    }
    return picked;
  }

  /** Selectie van de speler; ontbreekt die (of zijn renners uitgevallen), dan kiest de ploegleider */
  private playerSelection(spec: RaceSpec, n: number) {
    const race = spec.race;
    const plan = getPlan(this, race.id);
    if (plan && plan.by === 'speler') {
      const ok = plan.riders.filter((id: number) => this.riders.get(id)?.teamId === this.focus && this.available(id, race.start_date) && canRideFor(this, id, spec));
      const out = plan.riders.filter((id: number) => !ok.includes(id));
      if (out.length) {
        const fill = this.selectRiders(spec, this.focus!, n).filter(id => !ok.includes(id)).slice(0, Math.max(0, Math.min(n, 4) - ok.length));
        this.message('selectie', `${race.name}: wijziging in de selectie`, `${out.map((id: number) => this.riders.get(id)!.name).join(', ')} ${out.length > 1 ? 'kunnen' : 'kan'} niet starten (geblesseerd, ziek of uitgeput).${fill.length ? ' De ploegleider vulde aan met ' + fill.map(id => this.riders.get(id)!.name).join(', ') + '.' : ''}`, race.id);
        return [...ok, ...fill];
      }
      return ok;
    }
    const ids = this.selectRiders(spec, this.focus!, n);
    if (ids.length) {
      this.db.prepare("INSERT OR REPLACE INTO race_plan (race_id, tactic, kopman_id, sprinter_id, by) VALUES (?, 'auto', NULL, NULL, 'ploegleider')").run(race.id);
      this.message('selectie', `${race.name}: de ploegleider koos de selectie`, `Je had geen selectie doorgegeven. Aan de start: ${ids.map(id => this.riders.get(id)!.name).join(', ')}.`, race.id);
    }
    return ids;
  }

  // --------------------------------------------------------------- koers
  runRace(spec: RaceSpec) {
    const race = spec.race;
    let startlist: { id: number; team: string }[] = [];
    if (race.class === 'NC') {
      const cands = [...this.riders.values()].filter(r => r.nation === race.country && r.teamClass !== 'FA' && r.teamClass !== 'CLUB' && r.teamClass !== 'LOC' && r.teamClass !== 'RET' && this.available(r.id, race.start_date));
      cands.sort((a, b) => b.avg - a.avg);
      startlist = cands.slice(0, 150).map(r => ({ id: r.id, team: r.teamId }));
    } else {
      const ent = this.entries.get(race.id) ?? new Map();
      const per = fieldSize(race.class, race.id, !!race.is_stage_race).perTeam;
      for (const tid of ent.keys()) {
        let ids: number[] = [];
        if (this.manual && tid === this.focus) ids = this.playerSelection(spec, per);
        else ids = this.selectRiders(spec, tid, per);
        if (!ids.length) { this.log.push(`${race.name}: ${tid} trok zich terug`); continue; }
        startlist.push(...ids.map(id => ({ id, team: tid })));
      }
    }
    if (startlist.length < 20 && race.class !== 'NC' && /\.[12]$/.test(race.class)) {   // late aanvulling door lokale ploegen
      const per = fieldSize(race.class, race.id, !!race.is_stage_race).perTeam;
      const ent = this.entries.get(race.id) ?? new Map();
      for (const tid of localCandidates(this.teams.values(), race.country)) {
        if (startlist.length >= 30) break;
        if (ent.has(tid) || startlist.some(x => x.team === tid)) continue;
        const ids = this.selectRiders(spec, tid, per);
        if (!ids.length) continue;
        startlist.push(...ids.map(id => ({ id, team: tid })));
        ent.set(tid, 'lokaal'); this.db.prepare('INSERT OR REPLACE INTO entries (race_id, team_id, how) VALUES (?, ?, ?)').run(race.id, tid, 'lokaal');
      }
    }
    if (startlist.length < 20) { this.setStatus(race.id, 'geannuleerd'); return; }
    const playerIn = this.manual && startlist.some(x => x.team === this.focus);
    const mat = playerIn ? materialOf(this, this.focus!) : null;
    const ds = playerIn ? dsBonusOf(staffQ(this, 'ploegleider', race.id)) : 0;
    const mech = playerIn ? mechFactorOf(mat!, staffQ(this, 'mecanicien', race.id)) : 1;
    const sl: SimRider[] = startlist.map(({ id }) => {
      const r = this.riders.get(id)!; const s = this.state.get(id)!;
      const mine = playerIn && r.teamId === this.focus;
      const jet = continentOf(race.country ?? 'it') !== continentOf(this.teams.get(r.teamId)?.country ?? 'it') ? 0.99 : 1;   // jetlag na een verre reis
      const base = { ...r, form: this.form(id, race.start_date) * jet, fatigue: s.fatigue };
      if (mine) return { ...applyMaterial(base, mat!, ds), mechFactor: mech };
      return base;
    });
    // rollen: per ploeg verdeeld door de ploegleider; voor jouw ploeg uit je plan
    const byTeam = new Map<string, SimRider[]>();
    for (const r of sl) (byTeam.get(r.teamId) ?? byTeam.set(r.teamId, []).get(r.teamId)!).push(r);
    const roles = new Map<number, string>();
    const tactics: Record<string, Tactic> = {};
    const plan = this.manual ? getPlan(this, race.id) : null;
    for (const [team, rs] of byTeam) {
      const ids = rs.map(r => r.id);
      const own = plan && team === this.focus && plan.roles && Object.keys(plan.roles).length;
      const rl: Record<number, string> = own ? plan!.roles : autoRoles(this, spec, ids);
      for (const id of ids) roles.set(id, rl[id] ?? 'knecht');
    }
    if (plan && this.focus) tactics[this.focus] = plan.tactic;
    for (const r of sl) r.role = roles.get(r.id) as any;
    const leaders = new Set([...roles.entries()].filter(([, v]) => v === 'kopman').map(([k]) => k));
    // kleine ploegen gaan in grote koersen soms alles voor de vroege vlucht
    if (/UWT|Pro/.test(race.class)) for (const [team] of byTeam) if (team !== this.focus && this.teams.get(team)?.class !== 'WT' && hashSeed(`${this.seed}-${race.id}-${team}-v`) % 4 === 0) tactics[team] = 'vlucht';
    if (playerIn && spec.stages.length > 1) {   // rit voor rit, zodat de speler 's avonds kan bijsturen
      const sim = new RaceSim({ id: race.id, name: race.name, class: race.class, stages: spec.stages, startlist: sl, tactics, leaders });
      this.live.set(race.id, { sim, spec, roles });
      for (const r of sl) { const st = this.state.get(r.id)!; st.busy_until = race.end_date; }
      this.setStatus(race.id, 'bezig');
      this.runLive(race.id, race.start_date);
      return;
    }
    const rr = simulateRace({ id: race.id, name: race.name, class: race.class, stages: spec.stages, startlist: sl, tactics, leaders }, rng(hashSeed(`${this.seed}-${race.id}`)));
    this.store(spec, rr, sl, roles);
  }

  stageDate(spec: RaceSpec, i: number) { return spec.stages[i]?.date ?? addDays(spec.race.start_date, i); }

  /** Rijd de ritten van een lopende koers tot en met dag d. Geeft 'klaar' of 'etappe' terug. */
  runLive(raceId: string, d: string): 'klaar' | 'etappe' | null {
    const L = this.live.get(raceId); if (!L) return null;
    const { sim, spec } = L;
    let ran = false;
    while (!sim.done && this.stageDate(spec, sim.next) <= d) {
      const i = sim.next;
      const ids = sim.riders.filter(r => r.teamId === this.focus && !sim.out.includes(r.id)).map(r => r.id);
      const base = Object.fromEntries(ids.map(id => [id, L.roles.get(id) ?? 'knecht']));
      const row = getStagePlan(this, spec, base)[i];
      const plan: any = this.focus && ids.length ? stagePlanToSim(this, row, this.focus, base, ids) : {};
      const leave = (this.db.prepare('SELECT rider_id FROM rider_flags WHERE race_id = ? AND leave_after = ?').all(raceId, i + 1) as any[]).map(x => x.rider_id).filter(id => ids.includes(id));
      if (leave.length) { plan.leave = leave; this.message('selectie', `${spec.race.name}: ${leave.length > 2 ? `${leave.length} renners verlaten` : `${leave.map(id => this.riders.get(id)?.name).join(' en ')} ${leave.length > 1 ? 'verlaten' : 'verlaat'}`} de koers`, `Zoals gepland stap${leave.length > 1 ? 'pen' : 't'} ${leave.map(id => this.riders.get(id)?.name).join(' en ')} na etappe ${i + 1} uit. Minder koersdagen en minder vermoeidheid; vanaf nu rijdt de ploeg met minder helpers.`, `etappe:${raceId}`); }
      sim.step(rng(hashSeed(`${this.seed}-${raceId}-${i}`)), plan);
      ran = true;
    }
    if (sim.done) {
      this.live.delete(raceId);
      this.db.prepare('DELETE FROM race_live WHERE race_id = ?').run(raceId);
      this.store(spec, sim.result(), sim.input.startlist, L.roles);
      return 'klaar';
    }
    this.db.prepare('INSERT OR REPLACE INTO race_live (race_id, state, roles) VALUES (?, ?, ?)').run(raceId, JSON.stringify(sim), JSON.stringify(Object.fromEntries(L.roles)));
    return ran ? 'etappe' : null;
  }

  private setStatus(raceId: string, st: string, winner?: number, starters?: number) {
    this.status.set(raceId, st);
    this.db.prepare('UPDATE race_state SET status = ?, winner_id = ?, starters = ? WHERE race_id = ?').run(st, winner ?? null, starters ?? null, raceId);
  }

  private store(spec: RaceSpec, rr: RaceResult, sl: SimRider[], roles: Map<number, string>) {
    const race = spec.race;
    const riders = new Map(sl.map(r => [r.id, r]));
    const insSL = this.db.prepare('INSERT OR REPLACE INTO startlist (race_id, rider_id, team_id, role) VALUES (?, ?, ?, ?)');
    for (const r of sl) insSL.run(race.id, r.id, r.teamId, roles.get(r.id) ?? 'knecht');
    const insRes = this.db.prepare('INSERT INTO results (race_id, stage_no, rider_id, rank, time, gap, status, in_break) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const insRep = this.db.prepare('INSERT OR REPLACE INTO reports (race_id, stage_no, label, date, finish, text) VALUES (?, ?, ?, ?, ?, ?)');
    const daysRidden = new Map<number, number>(), load = new Map<number, number>();
    // v0.12: eendagskoers – knechten, lead-outs en vluchters met "mag afstappen na zijn werk" stappen af (als ze niet vooraan zitten)
    const quitters: number[] = [];
    if (rr.oneDay && this.manual && this.focus) {
      const qs = new Set((this.db.prepare('SELECT rider_id FROM rider_flags WHERE race_id = ? AND quit = 1').all(race.id) as any[]).map(x => x.rider_id));
      const rows = rr.stages[0]?.rows ?? [];
      for (const row of rows) if (qs.has(row.riderId) && row.status === 'ok' && row.rank > 25 && ['knecht', 'leadout', 'vlucht'].includes(roles.get(row.riderId) ?? '')) { row.status = 'afgestapt' as any; row.rank = 0; quitters.push(row.riderId); }
      if (quitters.length) { let k = 0; for (const row of rows) if (row.status === 'ok') row.rank = ++k; }
    }
    rr.stages.forEach((st, i) => {
      for (const row of st.rows) {
        insRes.run(race.id, i, row.riderId, row.rank, row.time, row.gap, row.status, row.inBreak ? 1 : 0);
        daysRidden.set(row.riderId, (daysRidden.get(row.riderId) ?? 0) + 1);
        load.set(row.riderId, (load.get(row.riderId) ?? 0) + (STAGE_LOAD(st.spec.kind, st.spec.profile) + (row.inBreak ? 0.025 : 0)) * (quitters.includes(row.riderId) ? 0.5 : 1));
      }
      const focusIn = this.focus && sl.some(r => r.teamId === this.focus) ? this.focus : undefined;
      insRep.run(race.id, i, st.spec.label, st.spec.date, st.finishKind, JSON.stringify(stageReport(st, { raceName: race.name, riders, focusTeamId: focusIn, seed: String(this.seed) })));
      // blessures uit valpartijen
      for (const ev of st.events) if (ev.t === 'crash') for (const id of ev.riders) {
        const dnf = ev.dnf.includes(id);
        if (dnf ? this.R.next() < 0.6 : this.R.next() < 0.12) this.injure(id, dnf ? this.R.int(7, 42) : this.R.int(3, 12), dnf ? 'valpartij (blessure)' : 'valpartij (kneuzingen)', st.spec.date ?? race.start_date);
      }
    });
    if (quitters.length) this.message('selectie', `${race.name}: ${quitters.map(id => this.riders.get(id)?.name).join(', ')} na het werk afgestapt`, `Zoals afgesproken ${quitters.length > 1 ? 'stapten' : 'stapte'} ${quitters.map(id => this.riders.get(id)?.name).join(' en ')} af toen het werk gedaan was. Geen uitslag, wel minder vermoeid voor de volgende koers.`, race.id);
    if (!rr.oneDay) {
      const insC = this.db.prepare('INSERT INTO classifications (race_id, kind, rank, rider_id, value) VALUES (?, ?, ?, ?, ?)');
      for (const [kind, rows] of [['gc', rr.gc], ['points', rr.points], ['kom', rr.kom], ['youth', rr.youth]] as const)
        rows.forEach((r, k) => insC.run(race.id, kind, k + 1, r.riderId, r.value));
      // AK na elke rit (niet na de laatste: dat is het eindklassement)
      rr.gcAfter.slice(0, -1).forEach((rows, i) => rows.forEach((r, k) => insC.run(race.id, `gc:${i}`, k + 1, r.riderId, r.value)));
    }
    const insU = this.db.prepare('INSERT INTO uci_points (rider_id, team_id, race_id, date, points) VALUES (?, ?, ?, ?, ?)');
    for (const [id, pts] of rr.uci) insU.run(id, riders.get(id)!.teamId, race.id, race.end_date, pts);
    // toestand
    const busQ = this.manual ? (this.db.prepare("SELECT quality FROM sponsors WHERE status = 'actief' AND slot = 'bus'").get() as any)?.quality : undefined;
    const recF = this.manual && sl.some(r => r.teamId === this.focus) ? recoveryFactorOf(materialOf(this, this.focus!), staffQ(this, 'soigneur', spec.race.id)) * busFactor(busQ) : 1;
    for (const r of sl) {
      const s = this.state.get(r.id)!;
      s.race_days += daysRidden.get(r.id) ?? 0;
      s.fatigue = Math.min(1, s.fatigue + (load.get(r.id) ?? 0) * (1.15 - r.h.recovery / 100) * (r.teamId === this.focus ? recF : 1) * (r.role === 'knecht' ? 1.12 : r.role === 'vlucht' ? 1.08 : 1));
      const nDays = daysBetween(race.start_date, race.end_date) + 1;
      s.busy_until = addDays(race.end_date, nDays >= 3 ? Math.ceil(nDays * 0.4) : 1);
    }
    const winner = rr.oneDay ? rr.stages[0].rows[0].riderId : rr.gc[0]?.riderId;
    this.setStatus(race.id, 'verreden', winner, sl.length);
    if (this.focus && sl.some(r => r.teamId === this.focus)) {
      const order = rr.oneDay ? rr.stages[0].rows.filter(r => r.status === 'ok').map(r => r.riderId) : rr.gc.map(r => r.riderId);
      const mine = order.map((id, k) => ({ id, k })).filter(x => riders.get(x.id)!.teamId === this.focus);
      const best = mine[0];
      if (this.manual) {
        const myIds = sl.filter(r => r.teamId === this.focus).map(r => r.id);
        const stageRanks: { k: number; rank: number }[] = [];
        let wins = 0;
        rr.stages.forEach((st, k) => { for (const row of st.rows) if (row.status === 'ok' && riders.get(row.riderId)!.teamId === this.focus) { stageRanks.push({ k, rank: row.rank }); if (row.rank === 1) wins++; } });
        const gcRanks = rr.oneDay ? [] : rr.gc.map((g, k) => ({ g, k })).filter(x => riders.get(x.g.riderId)!.teamId === this.focus).map(x => x.k + 1);
        if (!rr.oneDay && gcRanks[0] === 1) wins++;
        raceFinances(this, spec, myIds, stageRanks, gcRanks, wins);
      }
      this.message('uitslag', `${race.name}: ${riders.get(winner)!.name} wint`,
        (best ? `Beste renner van jouw ploeg: ${riders.get(best.id)!.name}, ${best.k + 1}e.` : 'Geen renner van jouw ploeg in de uitslag.') + ` UCI-punten voor de ploeg: +${[...rr.uci.entries()].filter(([id]) => riders.get(id)?.teamId === this.focus).reduce((a, [, v]) => a + v, 0)}.`, race.id);
    }
  }

  private injure(id: number, days: number, what: string, from: string) {
    const s = this.state.get(id); if (!s) return;
    if (this.manual && this.riders.get(id)?.teamId === this.focus) {
      const q = staffQ(this, 'dokter'); days = Math.max(1, Math.round(days * (q ? 1.2 - q / 250 : 1.25)));
      if (/val/.test(what)) days = Math.max(1, Math.round(days * (1.1 - 0.04 * (materialOf(this, this.focus!).helm ?? 2.5))));   // goede helm: minder zware gevolgen
    }
    const until = addDays(from, days);
    (this as any)._injLen ??= new Map(); (this as any)._injLen.set(id, days);
    if (!s.injury_until || s.injury_until < until) { s.injury_until = until; s.injury = what; }
    const r = this.riders.get(id)!;
    if (this.focus && r.teamId === this.focus) this.message('blessure', `${r.name}: ${what}`, `Naar verwachting ${days} dagen buiten strijd (tot ${nlD(until)}). Na zijn terugkeer heeft hij nog wat tijd nodig om zijn vorm terug te vinden.`, `renner:${id}`);
  }

  // --------------------------------------------------------------- dag
  private daily(date: string) {
    const monday = new Date(date + 'T00:00:00Z').getUTCDay() === 1;
    const logF = this.db.prepare('INSERT OR REPLACE INTO form_log (rider_id, date, form, fatigue) VALUES (?, ?, ?, ?)');
    for (const [id, s] of this.state) {
      s.fatigue = Math.max(0, s.fatigue * 0.955 - 0.004);
      if (this.R.next() < 0.0004) this.injure(id, this.R.int(3, 10), 'ziek', date);
      else if (this.R.next() < 0.00015) this.injure(id, this.R.int(3, 21), 'val op training', date);
      if (s.injury_until === date) {   // terug uit blessure: vormdip, afhankelijk van hoe lang hij eruit lag
        const len = (this as any)._injLen?.get(id) ?? 14;
        s.form_base = Math.max(0.93, s.form_base - Math.min(0.06, 0.0015 * len));
      }
      if (monday) {
        const tr = this.manual && this.riders.get(id)?.teamId === this.focus ? (staffQ(this, 'trainer') - 45) / 45 * 0.0025 : 0;
        s.form_base = Math.max(0.95, Math.min(this.manual && this.riders.get(id)?.teamId === this.focus ? 1.07 : 1.045, s.form_base + this.R.normal(0, 0.006) + tr - (s.form_base - 1) * 0.15));
        logF.run(id, date, +this.form(id, date).toFixed(3), +s.fatigue.toFixed(3));
      }
    }
  }

  /** Reden om te stoppen vóór dag d (speler moet beslissen), of null */
  private decisionBefore(d: string): string | null {
    if (!this.manual) return null;
    const inv = this.db.prepare("SELECT race_id FROM player_requests WHERE status = 'uitgenodigd' AND deadline = ?").get(d) as any;
    if (inv) return `uitnodiging:${inv.race_id}`;
    const sp = this.db.prepare("SELECT id FROM sponsors WHERE status = 'aanbod' AND expires = ?").get(d) as any;
    if (sp) return `sponsor:${sp.id}`;
    const tr = transferStop(this, d); if (tr) return tr;
    if (d === D('12-13') && managerOffer(this)) return 'melding:het bestuur biedt je een nieuw contract aan (zie Bestuur)';
    const target = addDays(d, SELECT_LEAD);
    for (const sp of this.specs) {
      if (sp.race.start_date !== target || !this.entries.get(sp.race.id)?.has(this.focus!)) continue;
      if (delegationMode(this.db, 'selectie') === 'automatisch') continue;
      const plan = getPlan(this, sp.race.id);
      if (!plan || plan.by !== 'speler') return `selectie:${sp.race.id}`;
    }
    return null;
  }

  /** Speel door t/m `until` (datum, inclusief). Met stopAtDecision stopt de klok bij beslissingen en na eigen koersen. */
  /** stopAtDecision: stoppen bij beslissingen/deadlines; deadlinesOnly: dan niet ook na elke eigen koers stoppen */
  advance(until: string, stopAtDecision = false, deadlinesOnly = false) {
    const t0 = Date.now(); let races = 0; let reason: string | null = null;
    const startDate = this.date;
    this._answers = [];
    this.db.exec('BEGIN');
    for (const s of this.specs) if (s.race.start_date <= addDays(this.date, ENTRY_LEAD) && this.status.get(s.race.id) === 'gepland') this.decideEntries(s);
    while (this.date <= until) {
      const d = this.date;
      if (+d.slice(0, 4) > this.year) {   // v0.13: jaarwissel
        this.save(); this.beforeRollover?.(this); newSeason(this);
        for (const s of this.specs) if (s.race.start_date <= addDays(d, ENTRY_LEAD) && this.status.get(s.race.id) === 'gepland') this.decideEntries(s);
        reason = reason ?? null;
      }
      if (stopAtDecision && d !== startDate) { const why = this.decisionBefore(d); if (why) { reason = why; break; } }
      if (this.phase === 'aanbod') { reason = 'banen'; break; }
      offerInvitations(this, d);
      const lead = addDays(d, ENTRY_LEAD);
      for (const s of this.specs) if (s.race.start_date === lead && this.status.get(s.race.id) === 'gepland') this.decideEntries(s);
      let ownRaceEnded = false, stageDone: string | null = null;
      for (const id of [...this.live.keys()]) { const r = this.runLive(id, d); if (r === 'klaar') ownRaceEnded = true; else if (r === 'etappe') stageDone = id; }
      for (const s of this.specs) if (s.race.start_date === d && !['verreden', 'geannuleerd', 'bezig'].includes(this.status.get(s.race.id)!)) {
        this.runRace(s); races++;
        if (this.live.has(s.race.id)) stageDone = s.race.id;
        else if (this.focus && this.entries.get(s.race.id)?.has(this.focus)) ownRaceEnded = true;
      }
      if (d.slice(8) === '01' && d.slice(5, 7) !== '01') { if (this.manual) snapshotStart(this, d); developMonthly(this, d); }
      if (this.manual) {
        if (d.slice(8) === '01') { logReputation(this, d); monthlyFinances(this, d); if (delegationMode(this.db, 'programma') === 'automatisch') autoProgram(this); }
        expireOffers(this, d); maybeSponsorOffer(this, d); campsDaily(this, d); scoutDaily(this, d); decideOffers(this, d); transferDaily(this, d); marketDaily(this, d); autoContracts(this); boardMonthly(this, d); boardDaily(this, d); decideStaffOffers(this, d); monthReportDaily(this, d); trainingDaily(this, d); foundingDaily(this, d); careerDaily(this, d); elsewhereDaily(this, d);
      }
      this.daily(d);
      this.date = addDays(d, 1);
      if (stopAtDecision && !deadlinesOnly && ownRaceEnded) { reason = 'uitslag'; break; }
      if (stopAtDecision && !deadlinesOnly && stageDone) { reason = `etappe:${stageDone}`; break; }
      if (stopAtDecision && this.manual && this._answers.length) { reason = 'melding:' + this._answers.join(' · '); break; }   // v0.13.3: antwoord op je aanbod → klok stopt meteen
    }
    this.save();
    this.db.exec('COMMIT');
    return { races, ms: Date.now() - t0, date: this.date, reason };
  }

  save() {
    const up = this.db.prepare('UPDATE rider_state SET form_base=?, fatigue=?, injury_until=?, injury=?, race_days=?, busy_until=? WHERE rider_id=?');
    for (const [id, s] of this.state) up.run(s.form_base, s.fatigue, s.injury_until, s.injury, s.race_days, s.busy_until, id);
    this.db.prepare("UPDATE game SET value = ? WHERE key = 'date'").run(this.date);
  }

  close() { this.db.close(); }

  /** Volgend moment waarop de speler iets moet beslissen (voor fase 4); nu: volgende koers met jouw ploeg */
  nextFocusRace() {
    if (!this.focus) return null;
    return this.specs.find(s => s.race.start_date >= this.date && this.entries.get(s.race.id)?.has(this.focus!))?.race ?? null;
  }
}

export { countryName };
