/**
 * Seizoen vanaf de opdrachtregel.
 *   npm run season -- new <naam> [--ploeg=<team-id>] [--seed=123]
 *   npm run season -- play <naam> [--tot=2027-04-30 | --dagen=7 | --einde]
 *   npm run season -- rapport <naam>
 */
import { Season } from './season.ts';
import { newGame } from './setup.ts';
import { addDays } from '../import/util.ts';
import { seasonReport } from './rankings.ts';

const [cmd, name = 'test', ...rest] = process.argv.slice(2);
const opt = (k: string) => rest.find(a => a.startsWith(`--${k}`))?.split('=')[1] ?? (rest.includes(`--${k}`) ? 'true' : undefined);

if (cmd === 'new') {
  const r = newGame(name, { seed: opt('seed') ? +opt('seed')! : undefined, focusTeam: opt('ploeg') });
  console.log(`Nieuw spel "${name}" (seed ${r.seed}): ${r.generated} renners gegenereerd, ${r.nationalChampionships} nationale kampioenschappen.`);
} else if (cmd === 'play') {
  const s = new Season(name);
  const until = opt('einde') ? `${s.date.slice(0, 4)}-12-31` : opt('tot') ?? addDays(s.date, +(opt('dagen') ?? 7) - 1);
  const r = s.advance(until);
  console.log(`Gespeeld t/m ${until}: ${r.races} koersen in ${r.ms} ms. Datum nu: ${r.date}.`);
  if (s.log.length) console.log(`(${s.log.length} terugtrekkingen)`);
  s.close();
} else if (cmd === 'rapport') {
  const s = new Season(name);
  const rep = seasonReport(s.db);
  console.log(JSON.stringify(rep, null, 1));
  s.close();
} else {
  console.log('Gebruik: new | play | rapport');
}
