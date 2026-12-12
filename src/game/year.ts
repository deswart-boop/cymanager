/**
 * v0.13 – het huidige seizoen. Er is altijd één spel geladen; de Season zet het jaar bij het laden en bij de jaarwissel.
 * Y() = huidig seizoen, NY() = volgend seizoen, D('08-01') = datum in het huidige seizoen.
 */
export const FIRST_YEAR = 2027;
let current = FIRST_YEAR;
export const setYear = (y: number) => { current = y; };
export const Y = () => current;
export const NY = () => current + 1;
export const D = (mmdd: string) => `${current}-${mmdd}`;
export const yearStart = () => `${current}-01-01`;
export const yearEnd = () => `${current}-12-31`;
