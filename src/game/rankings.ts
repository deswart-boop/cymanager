// Rankings en seizoensoverzicht (alleen SQL op de spelstand)
import type { DatabaseSync } from 'node:sqlite';

/** Rennersranking; met `team` alleen de renners van die ploeg, maar met hun plaats in de volledige ranking */
export function riderRanking(db: DatabaseSync, opts: { nation?: string; u23?: boolean; limit?: number; team?: string } = {}) {
  const where: string[] = []; const p: any[] = [];
  if (opts.nation) { where.push('r.nation = ?'); p.push(opts.nation); }
  if (opts.u23) where.push("r.birthdate >= '2004-01-01'");
  const rows = db.prepare(`SELECT r.id, r.full_name, r.nation, r.team_id, t.name team_name, sum(u.points) points, count(DISTINCT u.race_id) races
    FROM uci_points u JOIN riders r ON r.id = u.rider_id LEFT JOIN teams t ON t.id = r.team_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} GROUP BY r.id ORDER BY points DESC`).all(...p) as any[];
  rows.forEach((r, i) => r.rank = i + 1);
  return (opts.team ? rows.filter(r => r.team_id === opts.team) : rows).slice(0, opts.limit ?? 50);
}

export function teamRanking(db: DatabaseSync, cls?: string, limit = 50) {
  // som van de 10 beste renners per ploeg (UCI-methode, vereenvoudigd)
  return db.prepare(`WITH rp AS (SELECT u.team_id, u.rider_id, sum(u.points) pts FROM uci_points u GROUP BY u.team_id, u.rider_id),
    rk AS (SELECT team_id, pts, row_number() OVER (PARTITION BY team_id ORDER BY pts DESC) n FROM rp)
    SELECT t.id, t.name, t.class, t.country, sum(rk.pts) points FROM rk JOIN teams t ON t.id = rk.team_id
    WHERE rk.n <= 10 ${cls ? 'AND t.class = ?' : ''} GROUP BY t.id ORDER BY points DESC LIMIT ${limit}`).all(...(cls ? [cls] : [])) as any[];
}

export function seasonReport(db: DatabaseSync) {
  const one = (sql: string, ...p: any[]) => db.prepare(sql).get(...p) as any;
  const all = (sql: string, ...p: any[]) => db.prepare(sql).all(...p) as any[];
  const status = all(`SELECT status, count(*) n FROM race_state GROUP BY status`);
  const starters = all(`SELECT r.class, round(avg(s.starters)) avg_starters, round(avg((SELECT count(*) FROM entries e WHERE e.race_id = r.id))) avg_teams, count(*) n
    FROM races r JOIN race_state s ON s.race_id = r.id WHERE s.status = 'verreden' GROUP BY r.class ORDER BY r.class`);
  const days = all(`SELECT CASE WHEN t.class = 'CT' THEN 'CT' WHEN st.leader = 1 THEN 'kopman WT/PRT' ELSE 'knecht WT/PRT' END grp,
    count(*) n, round(avg(st.race_days)) avg, min(st.race_days) min, max(st.race_days) max, sum(st.race_days = 0) zero
    FROM rider_state st JOIN riders r ON r.id = st.rider_id JOIN teams t ON t.id = r.team_id GROUP BY grp`);
  const wins = all(`SELECT r.full_name, t.name team, count(*) wins FROM results x JOIN riders r ON r.id = x.rider_id LEFT JOIN teams t ON t.id = r.team_id
    WHERE x.rank = 1 GROUP BY r.id ORDER BY wins DESC LIMIT 15`);
  const winnersDistinct = one(`SELECT count(DISTINCT rider_id) n, count(*) total FROM results WHERE rank = 1`);
  const big = all(`SELECT r.name, w.full_name winner FROM races r JOIN race_state s ON s.race_id = r.id JOIN riders w ON w.id = s.winner_id
    WHERE r.id IN ('milano-sanremo','ronde-van-vlaanderen','paris-roubaix','liege-bastogne-liege','il-lombardia','giro-d-italia','tour-de-france','vuelta-a-espana','strade-bianche','amstel-gold-race')
    ORDER BY r.start_date`);
  const injuries = one(`SELECT count(*) n FROM rider_state WHERE injury IS NOT NULL`);
  const ctWins = one(`SELECT count(*) n FROM results x JOIN riders r ON r.id = x.rider_id JOIN teams t ON t.id = r.team_id WHERE x.rank = 1 AND t.class = 'CT'`);
  return { status, starters, days, winnersDistinct, ctWins: ctWins.n, injuries: injuries.n, big, wins,
    riders: riderRanking(db, { limit: 10 }).map(r => `${r.full_name} (${r.points})`), teams: teamRanking(db, undefined, 10).map(t => `${t.name} (${t.points})`) };
}
