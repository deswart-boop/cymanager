// Typen voor de simulatiemotor

export interface Ratings {
  flat: number; cobble: number; hill: number; mountain: number; sprint: number;
  tt_long: number; tt_short: number; prologue: number; gc: number; oneday: number; leadout: number; average: number;
}
export interface Hidden { aggression: number; positioning: number; recovery: number; crash_risk: number; }

export interface SimRider {
  id: number;
  mechFactor?: number;   // materiaal + mecanicien (1 = normaal)
  name: string;          // "Tadej Pogačar"
  short: string;         // "Pogačar" (voor verslagen)
  nation: string | null;
  teamId: string;
  teamName: string;
  age: number;
  r: Ratings;
  h: Hidden;
  form: number;          // 0.85 – 1.10, 1 = normaal
  fatigue: number;       // 0 – 1
  role?: Role;
}
export type Role = 'kopman' | 'sprinter' | 'leadout' | 'knecht' | 'vlucht' | 'vrij';

/** Tactiek per ploeg voor een koers/rit */
export type Tactic = 'auto' | 'vlucht' | 'sprint' | 'klassement' | 'aanvallen' | 'verdedigen' | 'controle' | 'veilig' | 'volbak';

export interface StageSpec {
  label: string;
  date: string | null;
  kind: 'road' | 'itt' | 'ttt' | 'prologue';
  distance: number;          // km
  profile: number;           // 1..5
  vertical: number | null;   // hoogtemeters
  finalGradient: number | null;
  cobbles: number;           // km
  gravel: number;            // km
  departure: string | null;
  arrival: string | null;
}

export interface Weather { rain: boolean; wind: number /* 0..1 */; heat: boolean; }

export interface StageOptions {
  oneDay: boolean;
  raceClass: string;
  tactics?: Record<string, Tactic>;  // per teamId
  leaders?: Set<number>;             // kopmannen: de ploeg rijdt voor hen
  weather?: Weather;
  gcContext?: { leaderId: number | null; gcGaps: Map<number, number> };  // rittenkoers: achterstand in seconden
  stageIndex?: number;
  stageCount?: number;
}

export type SimEvent =
  | { t: 'start'; km: 0; riders: number; weather: Weather }
  | { t: 'break'; km: number; riders: number[] }
  | { t: 'gap'; km: number; gap: number }
  | { t: 'crash'; km: number; riders: number[]; dnf: number[] }
  | { t: 'mechanical'; km: number; rider: number; lost: number }
  | { t: 'chase'; km: number; teams: string[] }
  | { t: 'split'; km: number; terrain: string; front: number; dropped: number[] }
  | { t: 'attack'; km: number; rider: number; success: boolean }
  | { t: 'catch'; km: number; survivors: number[] }
  | { t: 'breakSurvives'; km: number; riders: number[] }
  | { t: 'solo'; km: number; rider: number; gap: number }
  | { t: 'finish'; kind: FinishKind; winner: number; podium: number[]; groupSize: number; fromBreak: boolean }
  | { t: 'tt'; best: number[]; intermediate?: number }
  | { t: 'otl'; riders: number[] }
  | { t: 'abandon'; rider: number; reason: string };

export type FinishKind = 'sprint' | 'reduced' | 'punch' | 'climb' | 'cobbles' | 'solo' | 'break' | 'itt' | 'ttt';

export interface StageResultRow {
  riderId: number;
  rank: number;        // 0 = DNF
  time: number;        // seconden (incl. tijdsverschil)
  gap: number;         // achterstand op winnaar (s)
  group: number;       // 0 = kopgroep
  status: 'ok' | 'dnf' | 'otl';
  inBreak: boolean;
}

export interface StageResult {
  spec: StageSpec;
  winnerTime: number;
  rows: StageResultRow[];   // gesorteerd op rank (DNF achteraan)
  events: SimEvent[];
  finishKind: FinishKind;
}
