// Afstelbare parameters van de simulatie (worden geijkt in calibrate.ts)

export const P = {
  /** Spreiding dagvorm bij de selectie (ratingpunten) */
  sigmaDay: 8,
  /** Spreiding in de finale (ratingpunten) */
  sigmaFinish: 5,
  /** Extra spreiding in kleinere koersen (.1 / .2): minder controle, meer verrassingen */
  smallRaceNoise: 5,
  /** Spreiding tijdrit (fractie van snelheid) */
  sigmaTT: 0.009,
  /** Fractie van het peloton die bij de finale nog vooraan zit, per profiel 1..5 */
  survive: [0, 0.62, 0.32, 0.22, 0.13, 0.08],
  /** Extra selectie per km kasseien / grind */
  cobbleSelect: 1 / 28,
  gravelSelect: 1 / 45,
  /** Kans dat de vlucht standhoudt, per profiel (basis) */
  breakSurvive: [0, 0.06, 0.18, 0.14, 0.30, 0.24],
  /** Kleine koersen (.2/.1) — vluchten halen het vaker */
  breakSmallRaceBonus: 0.12,
  /** Eendagskoersen: aandeel van de eendagsrating in de selectie */
  onedayWeight: 0.30,
  /** Seconden achterstand per ratingpunt tekort, per profiel 1..5 */
  secPerPoint: [0, 2, 5, 7, 18, 24],
  /** Tijdrit: snelheidswinst per ratingpunt */
  ttPerPoint: 0.0017,
  /** Kans op valpartij per renner per koers (basis) */
  crashBase: 0.006,
  /** Kans op materiaalpech per renner per koers (basis) */
  mechBase: 0.012,
  /** Bonus van lead-out-ploegmaats in een sprint (factor op beste lead-out) */
  knechtCost: 0.8, leadoutCost: 3, helpBase: 0.3, helpPerRider: 0.22, finaleHelpBase: 0.1, finaleHelpPerRider: 0.3, aloneSprintPenalty: 1.5,
  leadoutBonus: 0.08,
  /** Kans op solo-winst als de sterkste duidelijk sterker is (per punt verschil) */
  soloPerPoint: 0.055,
};
export type Params = typeof P;
