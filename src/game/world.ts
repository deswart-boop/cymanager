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
