// Hulpfuncties voor de import

/** Deterministische random (mulberry32), zodat een import altijd dezelfde wereld oplevert. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo: number, hi: number) => lo + (hi - lo) * next(),
    int: (lo: number, hi: number) => Math.floor(lo + (hi - lo + 1) * next()),
    normal: (mean = 0, sd = 1) => {
      const u = 1 - next(), v = next();
      return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    pick: <T>(arr: T[]) => arr[Math.floor(next() * arr.length)],
  };
}
export type Rng = ReturnType<typeof rng>;

export function hashSeed(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export const clamp = (v: number, lo = 1, hi = 99) => Math.max(lo, Math.min(hi, Math.round(v)));

/** Naam normaliseren: accenten weg, kleine letters, alleen letters. */
export function norm(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/ł/g, 'l').replace(/đ/g, 'd')
    .toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
export const tokens = (s: string) => new Set(norm(s).split(' ').filter(Boolean));

/** Bronnaam "POGAČAR Tadej" -> { first: 'Tadej', last: 'Pogačar' } */
export function splitSourceName(name: string) {
  const parts = name.trim().split(/\s+/);
  const last: string[] = [], first: string[] = [];
  for (const p of parts) {
    if (first.length === 0 && p === p.toUpperCase() && /[A-ZÀ-Þ]/.test(p)) last.push(p);
    else first.push(p);
  }
  const cap = (w: string) => w.toLowerCase().replace(/(^|[\s\-'])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  return { first: first.join(' '), last: cap(last.join(' ')) };
}

/** "25y + 323d" ten opzichte van refDate -> geboortedatum YYYY-MM-DD */
export function birthFromAge(age: string | undefined, refDate: Date): string | null {
  const m = age?.match(/(\d+)y\s*\+\s*(\d+)d/);
  if (!m) return null;
  const d = new Date(Date.UTC(refDate.getUTCFullYear() - +m[1], refDate.getUTCMonth(), refDate.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - +m[2]);
  return d.toISOString().slice(0, 10);
}

export function ageAt(birth: string | null | undefined, on: string) {
  if (!birth) return null;
  const b = new Date(birth), o = new Date(on);
  let a = o.getUTCFullYear() - b.getUTCFullYear();
  if (o.getUTCMonth() < b.getUTCMonth() || (o.getUTCMonth() === b.getUTCMonth() && o.getUTCDate() < b.getUTCDate())) a--;
  return a;
}

export function daysBetween(a: string, b: string) {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
}
export function addDays(iso: string, n: number) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}

/** CO-landnaam -> ISO2 (alleen wat in de data voorkomt; onbekend blijft null). */
export const NATION_ISO: Record<string, string> = {
  Slovenia: 'si', Belgium: 'be', Denmark: 'dk', Netherlands: 'nl', 'Great Britain': 'gb', France: 'fr', Italy: 'it',
  Spain: 'es', Portugal: 'pt', Germany: 'de', Austria: 'at', Switzerland: 'ch', Norway: 'no', Sweden: 'se', Finland: 'fi',
  Poland: 'pl', 'Czech Republic': 'cz', Czechia: 'cz', Slovakia: 'sk', Hungary: 'hu', Ireland: 'ie', Luxembourg: 'lu',
  'United States': 'us', USA: 'us', Canada: 'ca', Mexico: 'mx', Colombia: 'co', Ecuador: 'ec', Venezuela: 've',
  Argentina: 'ar', Brazil: 'br', Chile: 'cl', Uruguay: 'uy', Costa: 'cr', 'Costa Rica': 'cr', Panama: 'pa', Peru: 'pe',
  Australia: 'au', 'New Zealand': 'nz', 'South Africa': 'za', Eritrea: 'er', Ethiopia: 'et', Rwanda: 'rw', Morocco: 'ma',
  Algeria: 'dz', Kazakhstan: 'kz', Uzbekistan: 'uz', Russia: 'ru', Ukraine: 'ua', Belarus: 'by', Latvia: 'lv',
  Lithuania: 'lt', Estonia: 'ee', Croatia: 'hr', Serbia: 'rs', Romania: 'ro', Bulgaria: 'bg', Greece: 'gr', Turkey: 'tr',
  Türkiye: 'tr', Israel: 'il', Japan: 'jp', China: 'cn', Taiwan: 'tw', 'South Korea': 'kr', Malaysia: 'my', Thailand: 'th',
  Indonesia: 'id', Philippines: 'ph', Iran: 'ir', 'United Arab Emirates': 'ae', Albania: 'al', Montenegro: 'me',
  'Bosnia and Herzegovina': 'ba', 'North Macedonia': 'mk', Moldova: 'md', Iceland: 'is', Mongolia: 'mn', Cuba: 'cu',
  Guatemala: 'gt', Bolivia: 'bo', Paraguay: 'py', Namibia: 'na', Kenya: 'ke', Uganda: 'ug', Tunisia: 'tn', Egypt: 'eg',
};
