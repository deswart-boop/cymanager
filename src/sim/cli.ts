/**
 * Een koers simuleren vanaf de opdrachtregel.
 * Gebruik: node --import tsx src/sim/cli.ts <koers-id> [--seed=123] [--ploeg=<team-id>]
 * Voorbeeld: npm run sim -- milano-sanremo --ploeg=team-technipes-inemiliaromagna-caffe-borbone
 */
import { rng, hashSeed } from '../import/util.ts';
import { openDb, loadRace, autoStartlist, loadRiders } from './load.ts';
import { simulateRace } from './race.ts';
import { stageReport, raceSummary, fmtGap, fmtTime } from './report.ts';

const args = process.argv.slice(2);
const raceId = args.find(a => !a.startsWith('--'));
if (!raceId) { console.error('Geef een koers-id op, bv. milano-sanremo'); process.exit(1); }
const opt = (k: string) => args.find(a => a.startsWith(`--${k}=`))?.split('=')[1];
const seed = opt('seed') ?? String(Date.now());
const focus = opt('ploeg');

const db = openDb();
const { race, stages } = loadRace(db, raceId);
let startlist = autoStartlist(db, race, 7, hashSeed(seed));
if (focus && !startlist.some(r => r.teamId === focus)) {
  startlist = startlist.concat(loadRiders(db, 'r.team_id = ?', [focus]).sort((a, b) => b.r.average - a.r.average).slice(0, 7));
}
const riders = new Map(startlist.map(r => [r.id, r]));
const res = simulateRace({ id: race.id, name: race.name, class: race.class, stages, startlist }, rng(hashSeed(seed)));

console.log(`\n=== ${race.name} (${race.class}) – ${startlist.length} renners, seed ${seed} ===\n`);
res.stages.forEach(st => {
  console.log(`--- ${st.spec.label} ---`);
  for (const p of stageReport(st, { raceName: race.name, riders, focusTeamId: focus, seed })) console.log(p);
  const ok = st.rows.filter(r => r.status === 'ok').slice(0, 10);
  console.log('\nUitslag:');
  ok.forEach(r => console.log(`${String(r.rank).padStart(3)}. ${riders.get(r.riderId)!.name.padEnd(28)} ${riders.get(r.riderId)!.teamName.padEnd(40)} ${r.rank === 1 ? fmtTime(r.time) : fmtGap(r.gap)}`));
  console.log('');
});
for (const l of raceSummary(res, riders)) console.log(l);
