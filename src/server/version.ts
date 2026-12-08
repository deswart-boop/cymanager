/**
 * Versie en "wat is nieuw" (CHANGELOG.md). Optioneel: controle op een nieuwere versie op GitHub.
 * Het repo is privé, dus dat kan alleen met een token (alleen leesrechten) in CYMANAGER_GITHUB_TOKEN.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..', '..');
export const VERSION: string = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const REPO = process.env.CYMANAGER_REPO ?? 'deswart-boop/cymanager';

export function changelog(): { version: string; items: string[] }[] {
  try {
    const txt = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    return txt.split(/^## /m).slice(1).map(b => { const [h, ...rest] = b.split('\n'); return { version: h.trim(), items: rest.filter(l => l.startsWith('- ')).map(l => l.slice(2)) }; });
  } catch { return []; }
}

const newer = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };
let cache: { at: number; latest: string | null; error: string | null } | null = null;

/** Laatste versie op GitHub (gecachet 6 uur); null als het niet kan */
export async function latestVersion(force = false): Promise<{ latest: string | null; newer: boolean; error: string | null }> {
  const token = process.env.CYMANAGER_GITHUB_TOKEN;
  if (!token) return { latest: null, newer: false, error: 'geen token' };
  if (!force && cache && Date.now() - cache.at < 6 * 3600e3) return { latest: cache.latest, newer: !!cache.latest && newer(cache.latest, VERSION), error: cache.error };
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/contents/package.json?ref=main`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw+json', 'User-Agent': 'cymanager' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`GitHub antwoordt ${res.status}`);
    const latest = JSON.parse(await res.text()).version as string;
    cache = { at: Date.now(), latest, error: null };
  } catch (e: any) { cache = { at: Date.now(), latest: null, error: String(e.message ?? e) }; }
  return { latest: cache.latest, newer: !!cache.latest && newer(cache.latest, VERSION), error: cache.error };
}
