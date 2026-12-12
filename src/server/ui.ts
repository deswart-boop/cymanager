import { VERSION } from './version.ts';
import { Y } from '../game/year.ts';
// Gedeelde UI-hulpfuncties voor de databrowser en de spelpagina's
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const flag = (cc?: string | null) => cc ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1f1a5 + c.charCodeAt(0))) : '';
export const eur = (n: number) => '€ ' + Math.round(n).toLocaleString('nl-NL');
export const age = (b?: string | null) => b ? Math.floor((Date.parse(`${Y()}-01-01`) - Date.parse(b)) / 31557600000) : '';
export const PROFILE = ['', 'Vlak', 'Heuvelachtig, vlakke finish', 'Heuvelachtig, aankomst bergop', 'Bergen, vlakke finish', 'Bergen, aankomst bergop'];
export const KIND: Record<string, string> = { road: 'Wegrit', itt: 'Tijdrit', ttt: 'Ploegentijdrit', prologue: 'Proloog' };
export const CLASS: Record<string, string> = { CLUB: 'Club (beloften)', LOC: 'Lokale/nationale selectie', WT: 'WorldTour', PRT: 'ProTeam', CT: 'Continental' };

export const rcell = (v: number) => {
  const h = v >= 85 ? 'r5' : v >= 75 ? 'r4' : v >= 65 ? 'r3' : v >= 50 ? 'r2' : 'r1';
  return `<td class="num ${h}">${v}</td>`;
};

export function page(title: string, body: string, headerMid = '') {
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Cymanager</title><script>try{if(localStorage.getItem('cym-theme')==='light')document.documentElement.dataset.theme='light'}catch(e){}</script><style>
:root{--bg:#081114;--card:#0f1d22;--line:#1d3138;--txt:#e7eef0;--mut:#8aa1a8;--gold:#f2c14e;--acc:#4fc3f7}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
header{display:flex;gap:28px;align-items:center;padding:10px 32px;z-index:20;border-bottom:1px solid var(--line);position:sticky;top:0;background:#081114ee;backdrop-filter:blur(6px)}
header .logo{text-decoration:none;color:var(--txt);display:flex;flex-direction:column;line-height:1.05}header .logo .ver{font-size:11px;color:var(--mut);font-weight:400;letter-spacing:.5px}header b{font-size:20px;letter-spacing:.5px}header b span{color:var(--gold)}header a{color:var(--mut);text-decoration:none}header .hteam{display:flex;flex-direction:column;line-height:1.15;padding:0 18px 0 0;margin-right:4px;border-right:1px solid var(--line)}header .hteam b{font-size:15px;color:var(--txt);letter-spacing:0}header .hteam span{font-size:11px;color:var(--mut)}header a:hover{color:var(--txt)}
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
tr:hover td{background:#14262c}th.sortable{cursor:pointer;user-select:none}th.sortable:hover{color:var(--gold)}th[data-dir=asc]::after{content:' ▲'}th[data-dir=desc]::after{content:' ▼'}#hc{display:none;position:fixed;z-index:50;max-width:340px;background:#0b1a1f;border:1px solid #6b5a2a;border-radius:10px;padding:10px 12px;box-shadow:0 8px 30px #000a;font-size:13px;pointer-events:none}
#hc b{color:var(--gold)}#hc .m{color:var(--mut);font-size:12px}#hc table{border:0;margin-top:6px;background:transparent}#hc td{padding:2px 6px;border:0}
.cols{display:grid;grid-template-columns:2fr 1fr;gap:16px}.mine td{background:#1b2a14}.scroll{overflow-x:auto;border-radius:12px}main{max-width:1400px}
html[data-theme=light]{--bg:#f3f5f6;--card:#ffffff;--line:#d8e0e3;--txt:#15242b;--mut:#5b6f77;--gold:#a8780a;--acc:#0277bd;color-scheme:light}
html[data-theme=light] header{background:#f3f5f6ee}html[data-theme=light] tr:hover td{background:#eef3f5}html[data-theme=light] .mine td{background:#e6f3df}
html[data-theme=light] #hc{background:#fff;border-color:#e0c46a;box-shadow:0 8px 30px #0003}html[data-theme=light] button:not([style*=transparent]):not(.tog):not(.alt):not(.sbtn),html[data-theme=light] .btn:not(.alt),html[data-theme=light] a.btn:not(.alt){color:#fff}html[data-theme=light] .alt{color:var(--acc)}
html[data-theme=light] .btn.alt,html[data-theme=light] a.btn.alt{color:var(--acc)!important}html[data-theme=light] .cta{color:#2a2410!important;background:#f2c14e!important}
html[data-theme=light] .r5{color:#a8780a}html[data-theme=light] .r4{color:#2e7d32}html[data-theme=light] .r3{color:var(--txt)}html[data-theme=light] .r2{color:#5b6f77}html[data-theme=light] .r1{color:#9aa8ad}
html[data-theme=light] .tag.d{border-color:#e0c46a;color:#8a6400}
html[data-theme=light] .huge{text-shadow:none}html[data-theme=light] .act{border-color:#e0c46a;background:#fff8e1}html[data-theme=light] .act .t{color:#7a5800}
html[data-theme=light] .bar{background:#e2e8eb}html[data-theme=light] .bar i.ok,html[data-theme=light] .pill.start{background:#2e7d32;border-color:#2e7d32;color:#fff}
html[data-theme=light] .ok,html[data-theme=light] .pill.done{color:#2e7d32}html[data-theme=light] .pill.done{border-color:#9ccc9c}
html[data-theme=light] .warn,html[data-theme=light] .pill.req{color:#9a6400;border-color:#d9a82e}html[data-theme=light] .pill.inv{background:#f2c14e;color:#2a2410}
html[data-theme=light] .pill.bad{color:#c62828;border-color:#c62828}html[data-theme=light] tr.my-nee td:first-child{box-shadow:inset 4px 0 0 #c62828}
html[data-theme=light] tr.my-start td{background:#e7f4e1}html[data-theme=light] tr.my-start td:first-child{box-shadow:inset 4px 0 0 #2e7d32}html[data-theme=light] tr.my-uitnodiging td{background:#fff8e1}
html[data-theme=light] .advice{background:#eef4f7}html[data-theme=light] .side a:hover,html[data-theme=light] .side .tog:hover{background:#e2e8eb}
html[data-theme=light] .side .cnt{color:#2a2410;background:#f2c14e}html[data-theme=light] dialog{border-color:#e0c46a}html[data-theme=light] dialog::backdrop{background:#0005}
html[data-theme=light] .shirt{box-shadow:0 2px 8px #0003}html[data-theme=light] [style*="#ff7a7a"]{color:#c62828!important;border-color:#c62828!important}
html[data-theme=light] .stagebar .sbtn.on,html[data-theme=light] .vtabs button.on{color:#fff}
</style></head><body>
<header><a href="/spel" class="logo" title="Naar het spel"><b>Cy<span>manager</span></b><small class="ver">v${VERSION}</small></a>${headerMid}<a href="/beheer" style="margin-left:auto" title="Data, ijking en databrowser">⚙ Beheer</a></header>
<main>${body}</main><div id="hc"></div><script>
(()=>{const nav=document.querySelector('.tabs[data-tabs]')||[...document.querySelectorAll('.tabs')].find(t=>t.querySelector('a[data-tab]'));if(!nav)return;
 const show=k=>{document.querySelectorAll('section.tab').forEach(x=>x.style.display=x.id==='tab-'+k?'block':'none');nav.querySelectorAll('a[data-tab]').forEach(a=>a.classList.toggle('on',a.dataset.tab===k));};
 const mem=nav.dataset.remember;let saved=null;try{saved=mem?localStorage.getItem('tab-'+mem):null}catch{}
 const pick=()=>{const h=location.hash.slice(1),q=new URLSearchParams(location.search).get('tab');const k=[h,q,saved,nav.dataset.default].find(x=>x&&document.getElementById('tab-'+x))||nav.querySelector('a[data-tab]').dataset.tab;show(k);if(mem)try{localStorage.setItem('tab-'+mem,k)}catch{}};
 addEventListener('hashchange',()=>{saved=null;pick();});pick();})();
(()=>{const hh=()=>document.documentElement.style.setProperty('--hh',(document.querySelector('header')?.offsetHeight||62)+'px');hh();addEventListener('resize',hh);})();
(()=>{const T={'Gem':'Gemiddelde rating (0–99)','Vorm':'Vorm vandaag; 100 = normaal, hoger = beter','Verm.':'Vermoeidheid; boven 85% kan een renner niet starten','Dagen':'Koersdagen gereden / streefaantal dit seizoen',
'Geschikt':'Hoe goed de renner bij dit parcours past (0–99)','Lft':'Leeftijd','Zeges':'Overwinningen dit seizoen','UCI':'UCI-punten dit seizoen','Kwal.':'Kwaliteit van het staflid (1–99)','Klasse':'UCI-klasse: 1.=eendags, 2.=rittenkoers; UWT > Pro > 1 > 2',
'Vlak':'Rating vlakke wegen','Kassei':'Rating kasseien','Heuvel':'Rating heuvels','Berg':'Rating bergen','Sprint':'Rating sprint','Lead-out':'Rating lead-out (sprinter afzetten)','Tijdrit':'Rating lange tijdrit','Korte TT':'Rating korte tijdrit',
'Proloog':'Rating proloog','Klassement':'Rating klassementsrenner (meerdaagse)','Eendags':'Rating eendagskoersen','Potentie':'Hoe goed de renner nog kan worden','Kopman':'De ploeg rijdt voor deze renner','Sprinter':'Deze renner krijgt een sprinttrein',
'Status':'Blessure, rust of beschikbaarheid','Punten':'UCI-punten','Kwaliteit':'1–5 sterren','Geld/jaar':'Sponsorgeld per jaar','Materiaal/jaar':'Waarde van het geleverde materiaal per jaar','Salaris':'Salaris per jaar','Salaris/jaar':'Salaris per jaar','Contract':'Laatste seizoen van het contract','UCI-plek':'Plaats in de UCI-ranking van alle renners','Type':'Waar de renner het sterkst in is','T/m':'Laatste seizoen van het contract'};
document.querySelectorAll('th').forEach(th=>{const k=th.textContent.trim();if(!th.title&&T[k])th.title=(T[k]+' · klik om te sorteren');});
const M={jan:1,feb:2,mrt:3,apr:4,mei:5,jun:6,jul:7,aug:8,sep:9,okt:10,nov:11,dec:12};
function key(td){if(!td)return '';const d=td.getAttribute('data-v');if(d!=null&&d!=='')return isNaN(+d)?d.toLowerCase():+d;
 const t=td.textContent.trim();if(t===''||t==='–'||t==='-')return null;
 let m=t.match(/^(\d{1,2}) (jan|feb|mrt|apr|mei|jun|jul|aug|sep|okt|nov|dec)/);if(m)return M[m[2]]*100+ +m[1];
 m=t.replace(/€\s?/g,'').replace(/(\d)\.(\d{3})/g,'$1$2').match(/^[+-]?\d+([.,]\d+)?/);if(m)return parseFloat(m[0].replace(',','.'));
 return t.toLowerCase();}
document.querySelectorAll('main table').forEach(tb=>{if(tb.closest('#hc')||tb.classList.contains('nosort'))return;const rows=[...tb.rows];const h=rows.find(r=>r.querySelector('th'));if(!h)return;
 const body=rows.slice(rows.indexOf(h)+1);if(body.length<2)return;
 [...h.cells].forEach((th,i)=>{if(!th.textContent.trim()||th.querySelector('input'))return;th.classList.add('sortable');th.addEventListener('click',()=>{
  const asc=th.dataset.dir!=='asc';[...h.cells].forEach(x=>{delete x.dataset.dir});th.dataset.dir=asc?'asc':'desc';
  const par=body[0].parentNode;body.sort((a,b)=>{const x=key(a.cells[i]),y=key(b.cells[i]);if(x===y)return 0;if(x==null)return 1;if(y==null)return -1;
   const r=(typeof x==='number'&&typeof y==='number')?x-y:String(x).localeCompare(String(y),'nl');return asc?r:-r;}).forEach(r=>par.appendChild(r));});});});

const hc=document.getElementById('hc'),cache={};let cur=null,tm=null;
function place(e){const x=Math.min(e.clientX+16,innerWidth-hc.offsetWidth-10),y=Math.min(e.clientY+16,innerHeight-hc.offsetHeight-10);hc.style.left=x+'px';hc.style.top=y+'px';}
document.addEventListener('mouseover',e=>{const a=e.target.closest&&e.target.closest('a[href^="/spel/renner/"],a[href^="/spel/koers/"],a[href^="/spel/ploeg/"]');if(!a||a===cur)return;cur=a;
 const u='/spel/api/hover?u='+encodeURIComponent(a.getAttribute('href').split('?')[0]);clearTimeout(tm);
 tm=setTimeout(async()=>{if(!cache[u]){try{cache[u]=await (await fetch(u)).text();}catch(_){return;}}if(cur!==a||!cache[u])return;hc.innerHTML=cache[u];hc.style.display='block';place(e);},180);});
document.addEventListener('mousemove',e=>{if(hc.style.display==='block')place(e);});
document.addEventListener('mouseout',e=>{if(cur&&!cur.contains(e.relatedTarget)){cur=null;clearTimeout(tm);hc.style.display='none';}});})();
</script></body></html>`;
}

