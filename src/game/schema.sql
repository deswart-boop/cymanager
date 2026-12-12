-- Speltabellen (bovenop de startdata in dezelfde database)

CREATE TABLE IF NOT EXISTS game (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- Toestand per renner
CREATE TABLE IF NOT EXISTS rider_state (
  rider_id      INTEGER PRIMARY KEY REFERENCES riders(id),
  form_base     REAL NOT NULL DEFAULT 1,   -- langzame vormschommeling
  fatigue       REAL NOT NULL DEFAULT 0,   -- 0..1
  injury_until  TEXT,                      -- datum hersteld
  injury        TEXT,                      -- omschrijving
  race_days     INTEGER NOT NULL DEFAULT 0,
  target_days   INTEGER NOT NULL DEFAULT 60,
  busy_until    TEXT,                      -- in koers t/m deze datum
  leader        INTEGER NOT NULL DEFAULT 0,
  peaks         TEXT,                      -- JSON: [{date, race}]
  program       TEXT                       -- JSON: [race_id] (kopmannen WT/PRT)
);

-- Deelnemende ploegen per koers
CREATE TABLE IF NOT EXISTS entries (
  race_id  TEXT NOT NULL,
  team_id  TEXT NOT NULL,
  how      TEXT NOT NULL,                  -- verplicht | automatisch | wildcard | open
  PRIMARY KEY (race_id, team_id)
);

-- Status per koers
CREATE TABLE IF NOT EXISTS race_state (
  race_id     TEXT PRIMARY KEY,
  status      TEXT NOT NULL DEFAULT 'gepland', -- gepland | ingeschreven | verreden
  winner_id   INTEGER,
  starters    INTEGER
);

-- Startlijst
CREATE TABLE IF NOT EXISTS startlist (
  race_id  TEXT NOT NULL,
  rider_id INTEGER NOT NULL,
  team_id  TEXT NOT NULL,
  role     TEXT,
  PRIMARY KEY (race_id, rider_id)
);

-- Uitslag per rit
CREATE TABLE IF NOT EXISTS results (
  race_id  TEXT NOT NULL,
  stage_no INTEGER NOT NULL,      -- volgorde-index binnen de koers (0..)
  rider_id INTEGER NOT NULL,
  rank     INTEGER NOT NULL,      -- 0 = niet aangekomen
  time     INTEGER,
  gap      INTEGER,
  status   TEXT,
  in_break INTEGER,
  PRIMARY KEY (race_id, stage_no, rider_id)
);
CREATE INDEX IF NOT EXISTS results_rider ON results(rider_id);

-- Eindklassementen
CREATE TABLE IF NOT EXISTS classifications (
  race_id  TEXT NOT NULL,
  kind     TEXT NOT NULL,         -- gc | points | kom | youth
  rank     INTEGER NOT NULL,
  rider_id INTEGER NOT NULL,
  value    INTEGER,
  PRIMARY KEY (race_id, kind, rank)
);

-- Verslagen
CREATE TABLE IF NOT EXISTS reports (
  race_id  TEXT NOT NULL,
  stage_no INTEGER NOT NULL,
  label    TEXT,
  date     TEXT,
  finish   TEXT,
  text     TEXT,                  -- JSON-array van alinea's
  PRIMARY KEY (race_id, stage_no)
);

-- UCI-punten
CREATE TABLE IF NOT EXISTS uci_points (
  rider_id INTEGER NOT NULL,
  team_id  TEXT,
  race_id  TEXT NOT NULL,
  date     TEXT NOT NULL,
  points   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS uci_rider ON uci_points(rider_id);

-- Postvak
CREATE TABLE IF NOT EXISTS messages (
  id      INTEGER PRIMARY KEY,
  date    TEXT NOT NULL,
  kind    TEXT NOT NULL,          -- uitnodiging | uitslag | blessure | info
  title   TEXT NOT NULL,
  body    TEXT,
  ref     TEXT,
  read    INTEGER NOT NULL DEFAULT 0
);

-- Logboek van vorm (wekelijks), voor grafiekjes
CREATE TABLE IF NOT EXISTS form_log (
  rider_id INTEGER NOT NULL,
  date     TEXT NOT NULL,
  form     REAL,
  fatigue  REAL,
  PRIMARY KEY (rider_id, date)
);

-- ===== Fase 4: speler =====
-- Aanbiedingen aan de manager (spelstart)
CREATE TABLE IF NOT EXISTS offers (
  id      INTEGER PRIMARY KEY,
  team_id TEXT NOT NULL,
  salary  INTEGER NOT NULL,
  budget  INTEGER NOT NULL,
  goals   TEXT NOT NULL,                 -- JSON
  status  TEXT NOT NULL DEFAULT 'open'   -- open | geaccepteerd | afgewezen
);

-- Uitnodigingen en aanmeldingen van de spelersploeg
CREATE TABLE IF NOT EXISTS player_requests (
  race_id  TEXT PRIMARY KEY,
  kind     TEXT NOT NULL,                -- uitnodiging | aanmelding
  status   TEXT NOT NULL,                -- uitgenodigd | geaccepteerd | geweigerd | verlopen | aangemeld | ingeschreven | afgewezen
  created  TEXT NOT NULL,
  deadline TEXT
);

-- Selectie en plan per koers (spelersploeg)
CREATE TABLE IF NOT EXISTS player_selection (
  race_id  TEXT NOT NULL,
  rider_id INTEGER NOT NULL,
  PRIMARY KEY (race_id, rider_id)
);
CREATE TABLE IF NOT EXISTS race_plan (
  race_id     TEXT PRIMARY KEY,
  tactic      TEXT NOT NULL DEFAULT 'auto',
  kopman_id   INTEGER,
  sprinter_id INTEGER,
  by          TEXT NOT NULL              -- speler | ploegleider
);

-- ===== Fase 5: financiën, sponsors, staf, delegeren =====
CREATE TABLE IF NOT EXISTS finance (
  id          INTEGER PRIMARY KEY,
  date        TEXT NOT NULL,
  category    TEXT NOT NULL,     -- sponsors | startgeld | prijzengeld | bonus | salarissen | staf | reizen | inschrijving | materiaal | voertuigen | verzekering | licentie | training | ontslag
  amount      INTEGER NOT NULL,  -- + inkomsten, - uitgaven
  description TEXT,
  race_id     TEXT
);
CREATE INDEX IF NOT EXISTS finance_date ON finance(date);

CREATE TABLE IF NOT EXISTS sponsors (
  id        INTEGER PRIMARY KEY,
  slot      TEXT NOT NULL,       -- hoofd | co | fiets | onderdelen | banden | kleding | voeding
  brand     TEXT NOT NULL,
  quality   INTEGER NOT NULL,    -- 1..5 (materiaal) / aanzien (hoofd, co)
  cash      INTEGER NOT NULL,    -- euro per jaar
  material  INTEGER NOT NULL,    -- waarde materiaal per jaar
  bonus_win INTEGER NOT NULL DEFAULT 0,
  bonus_pro INTEGER NOT NULL DEFAULT 0,   -- per gereden .Pro-koers of hoger
  start     TEXT,                -- ingangsdatum
  until     INTEGER NOT NULL,    -- laatste seizoen
  status    TEXT NOT NULL,       -- actief | aanbod | afgewezen | verlopen | beeindigd
  offered   TEXT,
  expires   TEXT,
  advice    TEXT                 -- advies van de commercieel medewerker
);

CREATE TABLE IF NOT EXISTS staff (
  id        INTEGER PRIMARY KEY,
  name      TEXT NOT NULL,
  nation    TEXT,
  age       INTEGER,
  role      TEXT NOT NULL,       -- ploegleider | trainer | soigneur | dokter | mecanicien | scout | commercieel
  quality   INTEGER NOT NULL,    -- 1..99
  spec      TEXT,                -- specialisatie (bv. klassiekers, rittenkoersen, jeugd)
  salary    INTEGER NOT NULL,
  team_id   TEXT,                -- NULL = vrij op de markt
  until     INTEGER,
  min_level INTEGER NOT NULL DEFAULT 0,  -- 0 = wil overal werken; hoger = eist een ploeg met meer aanzien
  parttime  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS delegation (
  task TEXT PRIMARY KEY,         -- selectie | programma | sponsors | training
  mode TEXT NOT NULL             -- zelf | voorstel | automatisch
);

CREATE TABLE IF NOT EXISTS camps (
  id       INTEGER PRIMARY KEY,
  place    TEXT NOT NULL,
  start    TEXT NOT NULL,
  end      TEXT NOT NULL,
  riders   TEXT NOT NULL,        -- JSON-lijst
  cost     INTEGER NOT NULL,
  done     INTEGER NOT NULL DEFAULT 0
);

-- ===== v0.6: scouting, shortlist =====
CREATE TABLE IF NOT EXISTS scout_tasks (
  id      INTEGER PRIMARY KEY,
  kind    TEXT NOT NULL,      -- renner | groep
  target  TEXT NOT NULL,      -- rider id, of JSON-filter voor een groep
  label   TEXT NOT NULL,
  staff_id INTEGER,
  start   TEXT NOT NULL,
  end     TEXT NOT NULL,
  status  TEXT NOT NULL DEFAULT 'bezig',   -- bezig | klaar
  result  TEXT                 -- JSON: lijst rider ids
);
CREATE TABLE IF NOT EXISTS scout_known (rider_id INTEGER PRIMARY KEY, date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shortlist (rider_id INTEGER PRIMARY KEY, added TEXT NOT NULL, note TEXT);

-- ===== v0.8: rollen per renner, parttime staf, ontwikkeling =====
CREATE TABLE IF NOT EXISTS player_roles (race_id TEXT NOT NULL, rider_id INTEGER NOT NULL, role TEXT NOT NULL, PRIMARY KEY (race_id, rider_id));
CREATE TABLE IF NOT EXISTS rating_log (rider_id INTEGER NOT NULL, date TEXT NOT NULL, average REAL NOT NULL, ratings TEXT, PRIMARY KEY (rider_id, date));
CREATE TABLE IF NOT EXISTS training_focus (rider_id INTEGER PRIMARY KEY, focus TEXT NOT NULL);

-- ===== v0.9: etappeplan, lopende koersen, contractverlenging, aanzien =====
CREATE TABLE IF NOT EXISTS stage_plan (race_id TEXT NOT NULL, stage_no INTEGER NOT NULL, tactic TEXT NOT NULL, focus TEXT NOT NULL, special_rider INTEGER, special_role TEXT, PRIMARY KEY (race_id, stage_no));
CREATE TABLE IF NOT EXISTS race_live (race_id TEXT PRIMARY KEY, state TEXT NOT NULL, roles TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS contract_next (rider_id INTEGER PRIMARY KEY, salary INTEGER NOT NULL, until INTEGER NOT NULL, signed TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS contract_refused (rider_id INTEGER PRIMARY KEY, date TEXT NOT NULL, reason TEXT);
CREATE TABLE IF NOT EXISTS reputation_log (date TEXT PRIMARY KEY, score REAL NOT NULL, parts TEXT NOT NULL);

-- ===== v0.10: contractaanbiedingen met bedenktijd, overnamebiedingen =====
CREATE TABLE IF NOT EXISTS contract_offers (
  id INTEGER PRIMARY KEY, rider_id INTEGER NOT NULL, kind TEXT NOT NULL,   -- vrij | verlenging
  salary INTEGER NOT NULL, until INTEGER NOT NULL, made TEXT NOT NULL, decide TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'bedenktijd', answer TEXT                   -- bedenktijd | getekend | tegenbod | geweigerd | ingetrokken
);
CREATE TABLE IF NOT EXISTS transfer_bids (
  id INTEGER PRIMARY KEY, rider_id INTEGER NOT NULL, team_id TEXT NOT NULL, fee INTEGER NOT NULL,
  made TEXT NOT NULL, expires TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open'   -- open | verkocht | geweigerd | verlopen | getekend
);
CREATE TABLE IF NOT EXISTS leaving (rider_id INTEGER PRIMARY KEY, team_id TEXT NOT NULL, date TEXT NOT NULL, fee INTEGER NOT NULL DEFAULT 0);

-- v0.11: transfermarkt en stagiaires
CREATE TABLE IF NOT EXISTS buyout_clause (rider_id INTEGER PRIMARY KEY, amount INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stagiaires (rider_id INTEGER PRIMARY KEY, club_id TEXT, since TEXT);
CREATE TABLE IF NOT EXISTS stage_away (rider_id INTEGER PRIMARY KEY, team_id TEXT, from_date TEXT, to_date TEXT, asked TEXT, status TEXT);   -- gevraagd | akkoord | geweigerd | verlopen
CREATE TABLE IF NOT EXISTS released (rider_id INTEGER PRIMARY KEY, team_id TEXT, date TEXT);   -- profs die gratis weg mogen (Continental-venster)
CREATE TABLE IF NOT EXISTS prospect_known (rider_id INTEGER PRIMARY KEY, date TEXT);           -- clubrenners die je scout heeft gevonden

-- v0.11.2: salarisruimte, bestuur, contracten voor 2028
CREATE TABLE IF NOT EXISTS board_requests (id INTEGER PRIMARY KEY, made TEXT, decide TEXT, amount INTEGER, reason TEXT, rider_id INTEGER, status TEXT, granted INTEGER, cond TEXT, answer TEXT, answered TEXT);
CREATE TABLE IF NOT EXISTS budget_adj (id INTEGER PRIMARY KEY, year INTEGER, amount INTEGER, source TEXT);
CREATE TABLE IF NOT EXISTS board_log (id INTEGER PRIMARY KEY, date TEXT, value INTEGER, why TEXT);
CREATE TABLE IF NOT EXISTS incoming (rider_id INTEGER PRIMARY KEY, from_team TEXT, salary INTEGER, until INTEGER, fee INTEGER, signed TEXT);   -- aanwinsten per 1 januari 2028
CREATE TABLE IF NOT EXISTS scout_reports (id INTEGER PRIMARY KEY, rider_id INTEGER, date TEXT, staff_id INTEGER, potential INTEGER, text TEXT, data TEXT);

-- v0.11.3: stafcontracten verlengen, maandrapporten
CREATE TABLE IF NOT EXISTS staff_offers (id INTEGER PRIMARY KEY, staff_id INTEGER, salary INTEGER, until INTEGER, made TEXT, decide TEXT, status TEXT DEFAULT 'bedenktijd', answer TEXT);
CREATE TABLE IF NOT EXISTS staff_next (staff_id INTEGER PRIMARY KEY, salary INTEGER, until INTEGER);
CREATE TABLE IF NOT EXISTS staff_leaving (staff_id INTEGER PRIMARY KEY, date TEXT);
CREATE TABLE IF NOT EXISTS monthly_reports (month TEXT PRIMARY KEY, date TEXT, data TEXT);

-- v0.12: trainingsplan
CREATE TABLE IF NOT EXISTS training_blocks (id INTEGER PRIMARY KEY, rider_id INTEGER NOT NULL, kind TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, by TEXT);
CREATE TABLE IF NOT EXISTS rider_flags (race_id TEXT NOT NULL, rider_id INTEGER NOT NULL, quit INTEGER NOT NULL DEFAULT 0, leave_after INTEGER, PRIMARY KEY (race_id, rider_id));   -- v0.12: afstappen na het werk / verlaat de koers na etappe X
-- v0.13: meerdere seizoenen
CREATE TABLE IF NOT EXISTS career (year INTEGER NOT NULL, team_id TEXT, goals_done INTEGER, goals_total INTEGER, trust INTEGER, rep INTEGER, note TEXT, PRIMARY KEY (year, team_id));
CREATE TABLE IF NOT EXISTS pending_moves (rider_id INTEGER PRIMARY KEY, team_id TEXT, salary INTEGER, until INTEGER);   -- overgangen die bij de jaarwissel ingaan
CREATE TABLE IF NOT EXISTS season_archive (year INTEGER PRIMARY KEY, team_id TEXT, data TEXT, html TEXT);
CREATE TABLE IF NOT EXISTS hist_finance (team_id TEXT, date TEXT, category TEXT, amount REAL, description TEXT, race_id TEXT);
CREATE TABLE IF NOT EXISTS hist_sponsors (team_id TEXT, year INTEGER, slot TEXT, brand TEXT, quality INTEGER, cash INTEGER, material INTEGER, until INTEGER, status TEXT);
CREATE TABLE IF NOT EXISTS hist_races (year INTEGER NOT NULL, id TEXT NOT NULL, name TEXT, class TEXT, country TEXT, start_date TEXT, end_date TEXT, is_stage_race INTEGER, stage_count INTEGER, PRIMARY KEY (year, id));
CREATE TABLE IF NOT EXISTS hist_teams (year INTEGER NOT NULL, id TEXT NOT NULL, name TEXT, class TEXT, country TEXT, PRIMARY KEY (year, id));
