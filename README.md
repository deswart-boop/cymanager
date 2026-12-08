# Cymanager

Wielermanagementspel: je bent manager van een klein Italiaans Continental-ploegje, met echte renners en de echte kalender (start 2027).
Zie het ontwerpdocument in het Claude-project (`ontwerp/cymanager-ontwerpdocument.md`).

## Status: fase 5 – financiën, sponsors, staf en delegeren (1: startdata, 2: simulatiemotor, 3: seizoenslus, 4: webapp)

- `src/db/schema.sql` – datamodel (ploegen, renners, koersen, ritten)
- `src/import/` – bouwt `data/cymanager.db` uit de ruwe bestanden in `data/raw/`
  - `build.ts` – hoofdscript: koppelt CyclingOracle aan de ploeg- en kalenderdata, schrijft de database
  - `derive.ts` – afgeleide ratings, verborgen eigenschappen, potentieel, salaris, contracten
  - `calendar.ts` – kalender 2027 (basis: kalender 2026 + bekende data 2027) met parcours per rit
- `src/sim/` – simulatiemotor
  - `engine.ts` – één rit/eendagskoers: vlucht, incidenten, selectie, achtervolging, finale; tijdrit en ploegentijdrit
  - `race.ts` – rittenkoers: klassementen (algemeen, punten, berg, jongeren, ploegen), vermoeidheid, opgaves, UCI-punten
  - `report.ts` – Nederlands tekstverslag uit het logboek
  - `params.ts` – afgestelde parameters
  - `calibrate.ts` – ijking tegen echte uitslagen 2026
  - `cli.ts` – koers simuleren vanaf de opdrachtregel
- `src/game/` – seizoenslus
  - `setup.ts` – nieuw spel: kopie van de startdata naar `saves/<naam>.db`, selecties aanvullen, NK's, programma's en doelen
  - `season.ts` – dag voor dag: deelname (UCI-regels, wildcards), selecties, simulatie, uitslagen, conditie, blessures
  - `rankings.ts` – UCI-ranking (renners, ploegen, Italië, U23) en seizoensrapport
  - `manager.ts` – speler: aanbiedingen en begroting, doelen, uitnodigingen, aanmelden, voorgesteld programma, selectie en tactiek
  - `economy.ts` – financiën (grootboek, maandposten, kosten/opbrengsten per koers volgens de UCI-prijzenschaal 2026), sponsors met echte materiaalmerken en hun effect, staf en stafmarkt, delegeren, trainingskampen, scout-bereiken
  - `scouting.ts` – scoutopdrachten (per renner en per groep), shortlist, geschatte salarissen, vrije renners contracteren (max. 16 renners)
  - `world.ts`, `fit.ts` – vaste wereldgegevens en geschiktheid renner/koers
- `src/server/` – databrowser (`index.ts`), spelpagina's (`game.ts`, `economy-pages.ts`, `scout-pages.ts`), gedeelde opmaak (`ui.ts`)

## Draaien met Docker

Nodig: Docker Desktop (Windows/Mac) of Docker op Linux.

```
docker compose up -d --build
```

Open daarna http://localhost:3000/spel. Je spel staat in de map `saves/` naast het project (blijft bewaard als de container opnieuw wordt gebouwd).

- stoppen: `docker compose down`
- bijwerken: `git pull` en dan opnieuw `docker compose up -d --build`
- andere poort: in `docker-compose.yml` `"3000:3000"` veranderen in bv. `"8080:3000"`
- melding bij een nieuwe versie (optioneel): kopieer `.env.example` naar `.env` en vul een GitHub-token in met alleen leesrechten op dit repo
- opslagmomenten staan in `saves/momenten/`; wat er per versie nieuw is staat in `CHANGELOG.md` en in het spel onder de versie

## Gebruik

Vereist Node 22+.

```bash
npm install
npm run build-db     # data/raw/*.json -> data/cymanager.db
npm run browse       # http://localhost:3000
npm run sim -- milano-sanremo --ploeg=team-technipes-inemiliaromagna-caffe-borbone
npm run calibrate    # ijkt tegen 2026, schrijft data/calibration-report.json
npm run season -- new test --ploeg=team-technipes-inemiliaromagna-caffe-borbone
npm run season -- play test --einde      # of --tot=2027-04-30 / --dagen=7
npm run season -- rapport test
```

**Spelen:** `npm run browse`, ga naar http://localhost:3000/spel, vul je naam in en kies één van de twee aanbiedingen. Daarna:
1. *Kalender* → **Voorgesteld programma** (of zelf aanmelden per koers). Voor .Pro-koersen krijg je soms een uitnodiging in je postvak.
2. **Verder ▶** speelt door tot je iets moet beslissen: een uitnodiging, een selectie (2 dagen voor de koers) of een uitslag.
3. Per koers: renners, kopman, sprinter en tactiek kiezen. Doe je niets, dan kiest de ploegleider.
4. *Bestuur*: doelen en begroting; *La Gazzetta*: nieuws.

**Volgmodus (zonder sturen):** kies een ploeg om te volgen en start. Speel door per dag, week, maand, tot de volgende koers van je ploeg of tot het einde van het seizoen. Je ziet uitslagen en verslagen van elke koers, rankings, renners (vorm, vermoeidheid, koersdagen, programma), ploegen (programma, zeges) en je postvak.

In de browser: open een koers via *Kalender* en kies **Simuleer koers** (optioneel een ploeg volgen) of **Winkansen (200×)**. De pagina *IJking* toont hoe de motor scoort tegen 2026.

## Databronnen (eenmalige snapshot, december 2026)

| Bestand | Bron | Inhoud |
|---|---|---|
| `data/raw/cymanager-co-riders.json` | CyclingOracle | ratings van ~900 renners |
| `data/raw/bron-ploegen-kalender.json` | openbare wielerstatistieken | ploegen en selecties 2027, selecties 2028 (contracten), kalender 2026 en 2027, parcours van eendagskoersen, rennerspagina's Italiaanse CT-renners |
| `data/raw/bron-ritten-2026.json` | openbare wielerstatistieken | rittenoverzicht (datum, type, profiel) van rittenkoersen 2026 |
| `data/raw/uitslagen-2026.json` | openbare wielerstatistieken | uitslagen van 92 koersen en ritten 2026 (alleen voor de ijking) |

De data wordt niet automatisch opnieuw opgehaald; na 2027 ontwikkelt de spelwereld zich zelf.

## Hoe afgeleide waarden tot stand komen

- **Ratings zonder CyclingOracle**: niveau via een regressie op de gekoppelde renners (bronpunten, ploegniveau, leeftijd), begrensd onder het CO-niveau; het profiel (klimmer/sprinter/…) wordt geleend van een bestaande CO-renner, voor Italiaanse CT-renners gekozen op basis van hun specialiteiten.
- **Contract**: staat een renner in de selectie van 2028, dan loopt zijn contract minstens t/m 2028; anders t/m 2027. Voor ploegen zonder selectie 2028 (o.a. Continental) wordt het geschat.
- **Salaris**: exponentiële curve op de gemiddelde rating, met minimumlonen per niveau.
- **Kalender**: datum 2027 als die al bekend is, anders de datum 2026 + 364 dagen (zelfde weekdag). Parcours van de editie 2026, of gegenereerd naar land en klasse.

## Resultaat import (5 december 2026)

- 135 ploegen (18 WT, 14 ProTeam, 103 Continental), waarvan 7 Italiaanse Continental-ploegen
- 1961 renners: 778 met CyclingOracle-ratings via een ploeg, 1048 afgeleid, 135 vrije renners (CO-renners zonder ploeg in 2027)
- 421 koersen, 1139 ritten/koersdagen; 302 koersen met parcours van de editie 2026, 119 gegenereerd

**Bekende beperkingen**
- Continental-selecties voor 2027 zijn nog niet compleet (sommige ploegen hebben pas 1–6 renners). Het spel vult later aan tot het UCI-minimum van 10.
- Rittenkoersen: de afstand per rit wordt geschat (de overzichtspagina geeft alleen datum, type en profiel); eendagskoersen hebben de echte afstand en hoogtemeters.
- Grote rondes 2027: parcours van 2026 (het nieuwe parcours is nog niet bekend).
