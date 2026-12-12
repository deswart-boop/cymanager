/**
 * v0.12.1 – overal doorklikken: namen van renners en ploegen in tekst en tabellen worden automatisch links.
 * Werkt op de uiteindelijke HTML van een spelpagina: alleen tekst buiten tags, en niet binnen links, knoppen,
 * formulierlabels, keuzelijsten, scripts of koppen.
 */
import type { Season } from '../game/season.ts';
import { esc } from './ui.ts';

type Cand = { text: string; href: string };
const cache = new WeakMap<Season, { key: string; byFirst: Map<string, Cand[]> }>();

function index(s: Season) {
  const key = `${s.riders.size}-${s.teams.size}-${s.date.slice(0, 7)}`;
  const c = cache.get(s); if (c && c.key === key) return c.byFirst;
  const count = new Map<string, number>(); const all: Cand[] = [];
  for (const r of s.riders.values()) { const n = esc(r.name); if (n.includes(' ')) { count.set(n, (count.get(n) ?? 0) + 1); all.push({ text: n, href: `/spel/renner/${r.id}` }); } }
  for (const t of s.teams.values()) { if (t.class === 'LOC' && /^nat-/.test(t.id)) continue; const n = esc(t.name); if (n.length >= 4) { count.set(n, (count.get(n) ?? 0) + 1); all.push({ text: n, href: `/spel/ploeg/${encodeURIComponent(t.id)}` }); } }
  const byFirst = new Map<string, Cand[]>();
  for (const a of all) {
    if ((count.get(a.text) ?? 0) > 1) continue;   // dubbele naam: niet raden
    const f = a.text.split(' ')[0];
    if (!byFirst.has(f)) byFirst.set(f, []);
    byFirst.get(f)!.push(a);
  }
  for (const l of byFirst.values()) l.sort((a, b) => b.text.length - a.text.length);
  cache.set(s, { key, byFirst });
  return byFirst;
}

const SKIP = new Set(['a', 'option', 'select', 'textarea', 'script', 'style', 'button', 'label', 'title', 'h1', 'svg', 'summary', 'th', 'head']);
const isLetter = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch);

function linkText(text: string, byFirst: Map<string, Cand[]>) {
  let out = '', i = 0;
  const re = /[^\s]+/g; let m: RegExpExecArray | null; let last = 0;
  while ((m = re.exec(text))) {
    if (m.index < last) continue;
    const word = m[0];
    const cands = byFirst.get(word) ?? byFirst.get(word.replace(/[,.;:!?)]+$/, ''));
    if (!cands || isLetter(text[m.index - 1])) continue;
    const hit = cands.find(c => text.startsWith(c.text, m!.index) && !isLetter(text[m!.index + c.text.length]));
    if (!hit) continue;
    out += text.slice(i, m.index) + `<a href="${hit.href}" class="al">${hit.text}</a>`;
    i = last = m.index + hit.text.length;
    re.lastIndex = last;
  }
  return out + text.slice(i);
}

export function autolink(s: Season, html: string) {
  const byFirst = index(s);
  const parts = html.split(/(<[^>]*>)/);
  const stack: string[] = [];
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k];
    if (p.startsWith('<')) {
      const m = /^<\s*(\/)?\s*([a-zA-Z0-9]+)/.exec(p); if (!m) continue;
      const tag = m[2].toLowerCase(); if (!SKIP.has(tag)) continue;
      if (m[1]) { const at = stack.lastIndexOf(tag); if (at >= 0) stack.length = at; }
      else if (!p.endsWith('/>')) stack.push(tag);
    } else if (!stack.length && p.trim() && p.length > 4) parts[k] = linkText(p, byFirst);
  }
  return parts.join('');
}
