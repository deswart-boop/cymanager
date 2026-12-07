-- Cymanager startdata (snapshot seizoen 2027)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS teams (
  id        TEXT PRIMARY KEY,          -- src-slug zonder jaartal, bv. 'lidl-trek'
  name      TEXT NOT NULL,
  class     TEXT NOT NULL,             -- WT | PRT | CT
  country   TEXT,                      -- ISO2 (kleine letters)
  src_slug  TEXT                       -- bv. 'team/lidl-trek-2027'
);

CREATE TABLE IF NOT EXISTS riders (
  id              INTEGER PRIMARY KEY,
  src_slug        TEXT UNIQUE,         -- 'rider/tadej-pogacar'
  co_id           TEXT,                -- CyclingOracle id
  first_name      TEXT,
  last_name       TEXT,
  full_name       TEXT NOT NULL,
  nation          TEXT,                -- ISO2
  birthdate       TEXT,                -- YYYY-MM-DD
  height          INTEGER,
  weight          INTEGER,
  team_id         TEXT REFERENCES teams(id),
  contract_until  INTEGER,             -- laatste seizoen onder contract
  contract_known  INTEGER DEFAULT 0,   -- 1 = afgeleid uit selectie 2028, 0 = geschat
  src_points      INTEGER,
  -- zichtbare ratings 0-99
  flat INTEGER, cobble INTEGER, hill INTEGER, mountain INTEGER, sprint INTEGER,
  tt_long INTEGER, tt_short INTEGER, prologue INTEGER, gc INTEGER, oneday INTEGER,
  leadout INTEGER, average INTEGER,
  rating_source   TEXT,                -- 'co' | 'derived'
  -- verborgen eigenschappen 0-99
  aggression INTEGER, positioning INTEGER, recovery INTEGER, crash_risk INTEGER,
  potential  INTEGER,                  -- verwacht piekniveau (gemiddelde rating)
  salary     INTEGER                   -- euro per jaar (geschat)
);
CREATE INDEX IF NOT EXISTS riders_team ON riders(team_id);

CREATE TABLE IF NOT EXISTS races (
  id           TEXT PRIMARY KEY,       -- src-basis, bv. 'coppa-agostoni'
  name         TEXT NOT NULL,
  class        TEXT NOT NULL,          -- 1.UWT, 2.Pro, 1.1, 2.2 ...
  circuit      TEXT,                   -- WT | PRO | EUR | ASI | AFR | AME | OCE
  country      TEXT,
  start_date   TEXT NOT NULL,          -- YYYY-MM-DD (seizoen 2027)
  end_date     TEXT NOT NULL,
  date_source  TEXT,                   -- '2027' (echt) | '2026+1' (afgeleid)
  is_stage_race INTEGER NOT NULL,
  stage_count  INTEGER NOT NULL,
  profile_source TEXT                  -- 'editie2026' | 'generated'
);
CREATE INDEX IF NOT EXISTS races_date ON races(start_date);

CREATE TABLE IF NOT EXISTS stages (
  id             INTEGER PRIMARY KEY,
  race_id        TEXT NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  stage_no       INTEGER NOT NULL,     -- 0 = proloog, 1 = eendagskoers of rit 1
  label          TEXT,
  date           TEXT,
  kind           TEXT NOT NULL,        -- road | itt | ttt | prologue
  distance_km    REAL,
  profile        INTEGER,              -- 1 vlak .. 5 bergop (profiel-icoon)
  parcours_type  TEXT,                 -- omschrijving
  profile_score  INTEGER,
  vertical_m     INTEGER,
  final_gradient REAL,
  gravel_km      REAL,
  cobbles_km     REAL,
  departure      TEXT,
  arrival        TEXT
);
CREATE INDEX IF NOT EXISTS stages_race ON stages(race_id);
