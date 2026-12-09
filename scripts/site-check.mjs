// Gate do mini site estático. Uso: node scripts/site-check.mjs [pasta=site]  (saída JSON, exit 1 se reprovar)
import {readFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const CSP="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'";
const ALLOWED_LINKS=[/^https:\/\/github\.com\/ptkthg\/intermesh(\/[\w.\-\/#]*)?$/,/^https:\/\/www\.apache\.org\/licenses\/LICENSE-2\.0$/];

export async function siteHash(dir){
  const h=createHash('sha256');
  for(const f of ['index.html','style.css'])h.update(f+'\0').update(await readFile(join(dir,f)));
  return h.digest('hex');
}
export async function checkSite(dir){
  const checks=[],ok=(name,pass,detail='')=>checks.push({name,pass:Boolean(pass),detail:pass?'':detail});
  let html='',css='';
  try{html=await readFile(join(dir,'index.html'),'utf8');css=await readFile(join(dir,'style.css'),'utf8');}
  catch(e){return {passed:false,checks:[{name:'arquivos index.html e style.css existem',pass:false,detail:e.code}]};}
  const files=await readdir(dir);
  ok('somente index.html e style.css',files.every(f=>['index.html','style.css'].includes(f)),files.join(','));
  ok('tamanho razoável',html.length<120000&&css.length<60000,`${html.length}/${css.length}`);
  ok('sem <script>',!/<\s*script/i.test(html));
  ok('sem handlers on*=',!/\son[a-z]+\s*=/i.test(html));
  ok('sem javascript:/data: em atributos',!/(href|src|action)\s*=\s*["']?\s*(javascript|data|vbscript):/i.test(html));
  ok('sem iframe/object/embed/form/base/meta refresh',!/<\s*(iframe|object|embed|form|base|frame|applet)\b|http-equiv\s*=\s*["']?refresh/i.test(html));
  ok('sem estilo inline (CSP style-src self)',!/<\s*style\b|\sstyle\s*=/i.test(html));
  ok('sem recursos externos (src/link)',!/\ssrc\s*=\s*["']?\s*(https?:)?\/\//i.test(html)&&![...html.matchAll(/<\s*link\b[^>]*>/gi)].some(m=>/href\s*=\s*["']?(https?:)?\/\//i.test(m[0])));
  const links=[...html.matchAll(/<a\b[^>]*\shref\s*=\s*["']([^"']*)["']/gi)].map(m=>m[1]);
  ok('links externos só para o repositório e a licença',links.filter(l=>/^(https?:)?\/\//i.test(l)).every(l=>ALLOWED_LINKS.some(r=>r.test(l))),links.filter(l=>/^(https?:)?\/\//i.test(l)&&!ALLOWED_LINKS.some(r=>r.test(l))).join(' '));
  ok('âncoras internas existem',links.filter(l=>l.startsWith('#')).every(l=>new RegExp(`\\sid\\s*=\\s*["']${l.slice(1).replace(/[^\w-]/g,'')}["']`).test(html)));
  ok('CSP estrita presente',html.includes(`http-equiv="Content-Security-Policy"`)&&html.includes(`content="${CSP}"`));
  ok('lang pt-BR e title',/<html[^>]*\slang="pt-BR"/i.test(html)&&/<title>[^<]{3,}<\/title>/i.test(html));
  ok('stylesheet local',/<link[^>]*rel="stylesheet"[^>]*href="style\.css"/i.test(html));
  const levels=[...html.matchAll(/<h([1-6])\b/gi)].map(m=>Number(m[1]));
  ok('um único h1',levels.filter(l=>l===1).length===1);
  ok('hierarquia de títulos sem saltos',levels.every((l,i)=>i===0||l<=levels[i-1]+1));
  ok('imagens têm alt',![...html.matchAll(/<img\b[^>]*>/gi)].some(m=>!/\salt\s*=/i.test(m[0])));
  ok('CSS sem @import/url externo/expression',!/@import|url\(\s*["']?(https?:)?\/\/|expression\s*\(|javascript:/i.test(css));
  ok('conteúdo exigido (Apache-2.0, alpha, Node, MCP, segurança)',['Apache-2.0','alpha','Node','MCP','segurança'].every(w=>html.toLowerCase().includes(w.toLowerCase())),'faltam termos');
  ok('sem promessa absoluta de segurança',!/100\s*%\s*(seguro|safe)|inviolável|à prova de (falhas|ataques)|totalmente seguro|zero (riscos|vulnerabilidades)/i.test(html));
  ok('sem caminhos pessoais ou segredos',!/C:\\Users|\/Users\/|ptkam|ptkcore|@gmail|sk-[A-Za-z0-9]{16}|BEGIN [A-Z ]*PRIVATE KEY/i.test(html+css)); // leak-scan:allow (lista de termos proibidos, não um dado real)
  return {passed:checks.every(c=>c.pass),checks};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const dir=resolve(process.argv[2]??'site');const result=await checkSite(dir);
  console.log(JSON.stringify({...result,siteSha256:result.checks.length>2?await siteHash(dir).catch(()=>null):null},null,2));
  process.exitCode=result.passed?0:1;
}
