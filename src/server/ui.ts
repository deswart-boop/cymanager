// Gedeelde UI-hulpfuncties voor de databrowser en de spelpagina's
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const flag = (cc?: string | null) => cc ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1f1a5 + c.charCodeAt(0))) : '';
export const eur = (n: number) => '€ ' + Math.round(n).toLocaleString('nl-NL');
export const age = (b?: string | null) => b ? Math.floor((Date.parse('2027-01-01') - Date.parse(b)) / 31557600000) : '';
export const PROFILE = ['', 'Vlak', 'Heuvelachtig, vlakke finish', 'Heuvelachtig, aankomst bergop', 'Bergen, vlakke finish', 'Bergen, aankomst bergop'];
export const KIND: Record<string, string> = { road: 'Wegrit', itt: 'Tijdrit', ttt: 'Ploegentijdrit', prologue: 'Proloog' };
export const CLASS: Record<string, string> = { WT: 'WorldTour', PRT: 'ProTeam', CT: 'Continental' };

export const rcell = (v: number) => {
  const h = v >= 85 ? 'r5' : v >= 75 ? 'r4' : v >= 65 ? 'r3' : v >= 50 ? 'r2' : 'r1';
  return `<td class="num ${h}">${v}</td>`;
};

export function page(title: string, body: string) {
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Cymanager</title><style>
:root{--bg:#081114;--card:#0f1d22;--line:#1d3138;--txt:#e7eef0;--mut:#8aa1a8;--gold:#f2c14e;--acc:#4fc3f7}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
header{display:flex;gap:28px;align-items:center;padding:14px 32px;border-bottom:1px solid var(--line);position:sticky;top:0;background:#081114ee;backdrop-filter:blur(6px)}
header b{font-size:20px;letter-spacing:.5px}header b span{color:var(--gold)}header a{color:var(--mut);text-decoration:none}header a:hover{color:var(--txt)}
main{max-width:1200px;margin:0 auto;padding:24px 32px}h1{margin:0 0 4px;font-size:26px}h2{font-size:17px;margin:28px 0 10px;color:var(--gold)}
.sub{color:var(--mut);margin-bottom:18px}.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}.big{font-size:34px;font-weight:700;color:var(--gold)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
th,td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.4px}
th a{color:inherit;text-decoration:none}tr:last-child td{border-bottom:0}td a{color:var(--txt);text-decoration:none}td a:hover{color:var(--acc)}
.num{text-align:right;font-variant-numeric:tabular-nums}.r5{color:#f2c14e;font-weight:700}.r4{color:#9be37a}.r3{color:#e7eef0}.r2{color:#8aa1a8}.r1{color:#5d7178}
.tag{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11px;border:1px solid var(--line);color:var(--mut)}.tag.d{border-color:#6b5a2a;color:#d9b75a}
form.f{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}input,select{background:var(--card);border:1px solid var(--line);color:var(--txt);padding:7px 10px;border-radius:8px}
button{background:var(--acc);border:0;color:#04202b;font-weight:600;padding:7px 14px;border-radius:8px;cursor:pointer}.pager a{color:var(--acc);margin-right:12px}
.muted{color:var(--mut)}.sub a,.card a,p a,.report a{color:var(--acc)}.cols>div{min-width:0}.btn{display:inline-block;background:var(--acc);color:#04202b;font-weight:600;padding:7px 14px;border-radius:8px;text-decoration:none;margin-right:8px}
.btn.alt{background:transparent;color:var(--acc);border:1px solid var(--acc)}.report p{margin:0 0 8px;max-width:820px}.report{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 20px;margin-bottom:14px;align-self:start}
.cols{display:grid;grid-template-columns:2fr 1fr;gap:16px}.mine td{background:#1b2a14}.scroll{overflow-x:auto;border-radius:12px}main{max-width:1400px}</style></head><body>
<header><b>Cy<span>manager</span></b><a href="/">Overzicht</a><a href="/ploegen">Ploegen</a><a href="/renners">Renners</a><a href="/kalender">Kalender</a><a href="/ijking">IJking</a><a href="/spel" style="color:var(--gold)">Seizoen ▸</a></header>
<main>${body}</main></body></html>`;
}

