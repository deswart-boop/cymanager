// Vaste wereldgegevens: continenten, landnamen, namen voor gegenereerde renners, veldgroottes

export const CONTINENT: Record<string, 'EU' | 'AS' | 'AM' | 'AF' | 'OC'> = {};
const set = (c: 'EU' | 'AS' | 'AM' | 'AF' | 'OC', codes: string) => codes.split(' ').forEach(cc => (CONTINENT[cc] = c));
set('EU', 'be nl fr it es pt de at ch lu dk no se fi is ie gb pl cz sk hu si hr ba rs me mk al xk gr bg ro md ua by lt lv ee ad sm mc li tr cy mt az am ge ru');
set('AS', 'cn jp kr tw hk my th id ph vn sg in ae sa om qa bh kw ir il kz uz kg mn');
set('AM', 'us ca mx gt cr pa do jm cu co ve ec pe br ar cl uy py bo');
set('AF', 'rw er et za na ma dz tn eg cm bj bf mu ke ug ci gh sn');
set('OC', 'au nz gu');
export const continentOf = (cc: string | null | undefined) => (cc && CONTINENT[cc]) || 'EU';

export const COUNTRY_NL: Record<string, string> = {
  it: 'Italië', fr: 'Frankrijk', be: 'België', es: 'Spanje', nl: 'Nederland', dk: 'Denemarken', de: 'Duitsland', gb: 'Groot-Brittannië',
  pt: 'Portugal', no: 'Noorwegen', us: 'Verenigde Staten', cz: 'Tsjechië', au: 'Australië', ch: 'Zwitserland', at: 'Oostenrijk',
  co: 'Colombia', ca: 'Canada', pl: 'Polen', ie: 'Ierland', nz: 'Nieuw-Zeeland', hu: 'Hongarije', cn: 'China', se: 'Zweden', si: 'Slovenië',
  ee: 'Estland', za: 'Zuid-Afrika', ph: 'Filipijnen', ru: 'Rusland', tr: 'Turkije', lu: 'Luxemburg', jp: 'Japan', er: 'Eritrea', fi: 'Finland',
  ec: 'Ecuador', sk: 'Slowakije', ro: 'Roemenië', mx: 'Mexico', lv: 'Letland', il: 'Israël', rs: 'Servië', lt: 'Litouwen', hr: 'Kroatië',
  kz: 'Kazachstan', my: 'Maleisië', gr: 'Griekenland', ve: 'Venezuela', ar: 'Argentinië', cl: 'Chili', kr: 'Zuid-Korea', bg: 'Bulgarije',
};
export const countryName = (cc: string | null | undefined) => (cc && COUNTRY_NL[cc]) || (cc ?? '').toUpperCase();

/** Voornamen / achternamen voor gegenereerde renners, per land (anders algemeen Europees). */
export const NAMES: Record<string, { f: string[]; l: string[] }> = {
  it: { f: ['Luca', 'Matteo', 'Andrea', 'Lorenzo', 'Tommaso', 'Alessandro', 'Davide', 'Francesco', 'Simone', 'Riccardo', 'Gabriele', 'Federico', 'Marco', 'Filippo', 'Nicolò', 'Pietro', 'Edoardo', 'Giacomo', 'Samuele', 'Elia'],
    l: ['Rossi', 'Bianchi', 'Ferrari', 'Colombo', 'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo', 'Conti', 'De Luca', 'Mancini', 'Costa', 'Giordano', 'Rizzo', 'Lombardi', 'Moretti', 'Barbieri', 'Fontana', 'Santoro', 'Mariani', 'Rinaldi', 'Caruso', 'Ferrara', 'Galli', 'Martini', 'Leone', 'Longo', 'Gentile', 'Martinelli', 'Vitale', 'Serra', 'Coppola', 'De Santis', 'Pellegrini', 'Benedetti', 'Zanetti', 'Bassi', 'Parisi', 'Fabbri'] },
  fr: { f: ['Lucas', 'Hugo', 'Théo', 'Mathis', 'Louis', 'Nathan', 'Enzo', 'Clément', 'Maxime', 'Baptiste', 'Antoine', 'Quentin', 'Romain', 'Axel', 'Paul'],
    l: ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert', 'Richard', 'Petit', 'Durand', 'Leroy', 'Moreau', 'Simon', 'Laurent', 'Lefebvre', 'Michel', 'Garcia', 'Roux', 'Fournier', 'Girard', 'Bonnet', 'Lambert', 'Fontaine', 'Rousseau', 'Vincent', 'Morel', 'Mercier'] },
  be: { f: ['Arne', 'Wout', 'Jonas', 'Lander', 'Seppe', 'Robbe', 'Milan', 'Jens', 'Thibau', 'Lennert', 'Brent', 'Siebe', 'Kobe', 'Warre'],
    l: ['Peeters', 'Janssens', 'Maes', 'Jacobs', 'Mertens', 'Willems', 'Claes', 'Goossens', 'Wouters', 'De Smet', 'Dubois', 'Lambrecht', 'Vermeulen', 'Van Damme', 'De Clercq', 'Verstraete', 'Desmet', 'Van Hecke', 'Martens', 'Hermans'] },
  nl: { f: ['Daan', 'Sem', 'Thijs', 'Jesse', 'Lars', 'Bram', 'Ruben', 'Niels', 'Stijn', 'Luuk', 'Koen', 'Mees', 'Teun'],
    l: ['de Jong', 'Jansen', 'de Vries', 'van den Berg', 'van Dijk', 'Bakker', 'Visser', 'Smit', 'Meijer', 'de Boer', 'Mulder', 'Bos', 'Vos', 'Peters', 'Hendriks', 'van Leeuwen', 'Dekker', 'Brouwer', 'de Wit', 'Dijkstra'] },
  es: { f: ['Pablo', 'Javier', 'Iker', 'Unai', 'Mikel', 'Álvaro', 'Daniel', 'Hugo', 'Sergio', 'Adrián', 'Jon', 'Marcos'],
    l: ['García', 'Fernández', 'López', 'Martínez', 'Sánchez', 'Pérez', 'Gómez', 'Martín', 'Jiménez', 'Ruiz', 'Hernández', 'Díaz', 'Moreno', 'Muñoz', 'Álvarez', 'Romero', 'Etxeberria', 'Aguirre'] },
  de: { f: ['Lukas', 'Jonas', 'Leon', 'Felix', 'Paul', 'Maximilian', 'Tim', 'Niklas', 'Jan', 'Moritz'],
    l: ['Müller', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Meyer', 'Wagner', 'Becker', 'Schulz', 'Hoffmann', 'Koch', 'Richter', 'Wolf', 'Neumann'] },
  dk: { f: ['Mikkel', 'Frederik', 'Mads', 'Rasmus', 'Oliver', 'Emil', 'Magnus', 'Jonas'], l: ['Nielsen', 'Jensen', 'Hansen', 'Pedersen', 'Andersen', 'Christensen', 'Larsen', 'Sørensen', 'Rasmussen', 'Kristensen'] },
  gb: { f: ['Oliver', 'Harry', 'Jack', 'Charlie', 'Thomas', 'James', 'Joshua', 'Max', 'Ethan'], l: ['Smith', 'Jones', 'Taylor', 'Brown', 'Williams', 'Wilson', 'Johnson', 'Davies', 'Evans', 'Walker', 'Wright', 'Hughes'] },
  pt: { f: ['João', 'Rodrigo', 'Tiago', 'Diogo', 'Rafael', 'Gonçalo', 'Afonso'], l: ['Silva', 'Santos', 'Ferreira', 'Pereira', 'Oliveira', 'Costa', 'Rodrigues', 'Martins', 'Sousa', 'Fernandes'] },
  _: { f: ['Alex', 'David', 'Martin', 'Daniel', 'Adam', 'Jan', 'Tomas', 'Filip', 'Peter', 'Marek', 'Lukas', 'Erik', 'Viktor', 'Kevin', 'Ryan'],
    l: ['Novak', 'Horvat', 'Kovač', 'Nowak', 'Kowalski', 'Svoboda', 'Dvořák', 'Nagy', 'Tóth', 'Popescu', 'Ivanov', 'Berg', 'Lund', 'Keller', 'Weiss', 'Walsh', 'Kelly', 'Murphy'] },
};

/** Ploegen per koers en renners per ploeg */
export function fieldSize(cls: string, raceId: string, stageRace: boolean) {
  const gt = /^(giro-d-italia|tour-de-france|vuelta-a-espana)$/.test(raceId);
  if (gt) return { teams: 23, perTeam: 8 };
  if (/UWT/.test(cls)) return { teams: stageRace ? 23 : 25, perTeam: 7 };
  if (/Pro/.test(cls)) return { teams: 22, perTeam: 7 };
  if (/\.1$/.test(cls)) return { teams: 22, perTeam: stageRace ? 6 : 7 };
  if (cls === 'NC') return { teams: 0, perTeam: 0 };
  return { teams: 22, perTeam: 6 };
}

/** Belang van een koers (voor selectie en pieken) */
export function importance(cls: string, raceId: string) {
  if (raceId === 'tour-de-france') return 11;
  if (/^(giro-d-italia|vuelta-a-espana)$/.test(raceId)) return 10;
  if (/^(ronde-van-vlaanderen|paris-roubaix|milano-sanremo|liege-bastogne-liege|il-lombardia)$/.test(raceId)) return 9;
  if (/UWT/.test(cls)) return 7;
  if (cls === 'NC') return 6;
  if (/Pro/.test(cls)) return 5;
  if (/\.1$/.test(cls)) return 3;
  return 2;
}

/** Streefaantal koersdagen per seizoen */
export function raceDayTarget(teamClass: string, isLeader: boolean, rand: number) {
  if (teamClass === 'CT') return Math.round(45 + rand * 20);
  if (isLeader) return Math.round(55 + rand * 10);
  return Math.round(65 + rand * 15);
}

/** Grove middelpunten per land (lat, lon) voor reisafstanden */
export const CENTROID: Record<string, [number, number]> = {
  it: [43.5, 11.5], fr: [46.6, 2.4], be: [50.6, 4.5], es: [40.2, -3.6], tr: [39.0, 33.0], nl: [52.2, 5.5], pl: [52.0, 19.4], cn: [33.0, 105.0], pt: [39.6, -8.0],
  us: [39.5, -98.0], si: [46.1, 14.8], om: [21.0, 57.0], jp: [36.2, 138.3], de: [51.1, 10.4], pa: [8.5, -80.0], gr: [39.1, 22.0], dz: [33.0, 3.0], ve: [7.0, -66.0],
  uz: [41.4, 64.6], no: [61.0, 9.0], hr: [45.1, 15.2], do: [18.8, -70.2], dk: [56.0, 9.5], ch: [46.8, 8.2], br: [-14.2, -51.9], au: [-25.3, 133.8], rw: [-2.0, 29.9],
  ro: [45.9, 24.9], mu: [-20.3, 57.6], cz: [49.8, 15.5], cr: [9.9, -84.0], cm: [5.7, 12.7], ca: [56.0, -96.0], at: [47.5, 14.6], sk: [48.7, 19.7], mx: [23.6, -102.5],
  lu: [49.8, 6.1], kr: [36.0, 127.8], id: [-2.5, 118.0], hu: [47.2, 19.5], gt: [15.8, -90.2], gb: [53.0, -1.5], ee: [58.6, 25.0], co: [4.6, -74.1], bj: [9.3, 2.3],
  ba: [43.9, 17.7], ar: [-34.6, -64.0], ae: [24.3, 54.4], xk: [42.6, 20.9], tw: [23.7, 121.0], th: [15.9, 100.9], sa: [24.0, 45.0], rs: [44.0, 21.0], ph: [12.9, 121.8],
  my: [4.2, 102.0], ma: [31.8, -7.1], lt: [55.2, 23.9], jm: [18.1, -77.3], in: [21.0, 78.0], hk: [22.3, 114.2], ec: [-1.8, -78.2], cl: [-35.7, -71.5], bg: [42.7, 25.5],
  bf: [12.2, -1.6], az: [40.1, 47.6], am: [40.1, 45.0], al: [41.2, 20.2], ad: [42.5, 1.5], se: [62.0, 15.0], fi: [64.0, 26.0], kz: [48.0, 67.0], bh: [26.0, 50.6], za: [-30.6, 22.9],
  gu: [13.4, 144.8], ie: [53.4, -8.2], me: [42.7, 19.4], mk: [41.6, 21.7], md: [47.4, 28.4], ua: [48.4, 31.2], lv: [56.9, 24.6], sm: [43.9, 12.4], mc: [43.7, 7.4],
};
/** Afstand in km tussen twee landen (middelpunt); binnen één land een gemiddelde rit */
export function countryDistance(a: string, b: string) {
  if (a === b) return a === 'it' ? 380 : 300;
  const p = CENTROID[a], q = CENTROID[b]; if (!p || !q) return 1500;
  const rad = Math.PI / 180, dLat = (q[0] - p[0]) * rad, dLon = (q[1] - p[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p[0] * rad) * Math.cos(q[0] * rad) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 1.15);   // wegen/vliegroutes iets langer dan hemelsbreed
}
