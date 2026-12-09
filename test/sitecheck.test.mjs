import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {checkSite,CSP} from '../scripts/site-check.mjs';
const good=`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><title>InterMesh</title><link rel="stylesheet" href="style.css"></head><body><h1>InterMesh</h1><h2 id="seg">Segurança</h2><p>Apache-2.0, alpha, Node 24, MCP.</p><a href="#seg">ir</a> <a href="https://github.com/ptkthg/intermesh">repo</a></body></html>`;
async function run(html,css='body{margin:0}'){const d=await mkdtemp(join(tmpdir(),'site-'));await writeFile(join(d,'index.html'),html);await writeFile(join(d,'style.css'),css);return checkSite(d);}
test('site-check aprova um site mínimo correto',async()=>{const r=await run(good);assert.equal(r.passed,true,JSON.stringify(r.checks.filter(c=>!c.pass)));});
test('site-check reprova todas as formas de injeção e vazamento',async()=>{
 const bad={script:good.replace('</body>','<script>alert(1)</script></body>'),handler:good.replace('<p>','<p onclick="x()">'),js_href:good.replace('href="#seg"','href="javascript:alert(1)"'),data_href:good.replace('href="#seg"','href="data:text/html,x"'),iframe:good.replace('</body>','<iframe src="x"></iframe></body>'),form:good.replace('</body>','<form action="x"></form></body>'),inline_style:good.replace('<p>','<p style="color:red">'),style_tag:good.replace('</head>','<style>p{}</style></head>'),ext_img:good.replace('</body>','<img src="https://evil.example/x.png" alt=""></body>'),ext_css:good.replace('href="style.css"','href="https://evil.example/s.css"'),ext_link:good.replace('https://github.com/ptkthg/intermesh','https://evil.example/'),no_csp:good.replace(/<meta http-equiv[^>]*>/,''),weak_csp:good.replace("default-src 'none'","default-src *"),two_h1:good.replace('<h2','<h1>b</h1><h2'),skip:good.replace('<h2 id="seg">Segurança</h2>','<h4 id="seg">Segurança</h4>'),no_alt:good.replace('</body>','<img src="a.png"></body>'),overclaim:good.replace('alpha','alpha, 100% seguro'),personal:good.replace('Node 24','C'+':'+'\\Us'+'ers\\'+'pt'+'kam'),refresh:good.replace('</head>','<meta http-equiv="refresh" content="0;url=https://evil.example"></head>'),anchor:good.replace('href="#seg"','href="#nao-existe"')};
 for(const [name,html] of Object.entries(bad))assert.equal((await run(html)).passed,false,name);
 assert.equal((await run(good,'@import url(https://evil.example/x.css);')).passed,false,'css import');
});

test('a CSP do gate não usa diretivas que o navegador ignora em <meta>', async () => {
  const {CSP} = await import('../scripts/site-check.mjs');
  for (const ignorada of ['frame-ancestors', 'report-uri', 'sandbox']) assert.ok(!CSP.includes(ignorada), ignorada + ' só vale como cabeçalho HTTP');
});
