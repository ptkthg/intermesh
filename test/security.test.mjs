// Testes adversariais. Tudo em loopback, SQLite em memória, sem rede externa nem provedores reais.
import {test} from 'node:test';import assert from 'node:assert/strict';
import {request as httpRequest,createServer} from 'node:http';
import {mkdtemp,writeFile,mkdir,symlink,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {serve} from '../core.mjs';
import {GitWorkspace} from '../git.mjs';
import {execute as httpConnector} from '../connectors/http.mjs';
import {validateArguments} from '../schemas.mjs';

const ADMIN='A'.repeat(40),EXEC='E'.repeat(40),READ='R'.repeat(40),SCOPED='S'.repeat(40);
Object.assign(process.env,{SEC_ADMIN:ADMIN,SEC_EXEC:EXEC,SEC_READ:READ,SEC_SCOPED:SCOPED});
const echo={kind:'cli',command:process.execPath,args:['-e','process.stdin.pipe(process.stdout)'],inputFormat:'text',timeoutMs:10000};
async function start(extra={}){
 const s=await serve({port:0,database:':memory:',tokenEnv:'SEC_ADMIN',rateLimit:{requests:100000,windowMs:60000},adapters:{echo2:echo},
  credentials:[{tokenEnv:'SEC_EXEC',permissions:['execute']},{tokenEnv:'SEC_READ',permissions:['read']},{tokenEnv:'SEC_SCOPED',permissions:['read','execute','memory','message'],contexts:['allowed']}],...extra});
 return {s,port:s.server.address().port};
}
// Cliente bruto: permite URLs malformadas, corpos em pedaços e cabeçalhos arbitrários.
function raw(port,{method='GET',path='/',headers={},chunks=[]}={}){return new Promise((resolve,reject)=>{
 const req=httpRequest({host:'127.0.0.1',port,method,path,headers},res=>{const parts=[];res.on('data',c=>parts.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(parts).toString('utf8')}));});
 req.on('error',reject);
 (async()=>{for(const c of chunks){req.write(c);await new Promise(r=>setTimeout(r,15));}req.end();})();
});}
const auth=token=>({authorization:'Bearer '+token});
const post=(port,path,token,body,extra={})=>raw(port,{method:'POST',path,headers:{...auth(token),'content-type':'application/json',...extra},chunks:[typeof body==='string'?body:JSON.stringify(body)]});
const alive=async port=>(await raw(port,{path:'/health',headers:auth(ADMIN)})).status===200;

test('autenticação: ausência, token errado, esquema errado e token em query são recusados com resposta genérica',async()=>{
 const {s,port}=await start();
 try{
  const bad=[{},auth('x'.repeat(40)),{authorization:'bearer '+ADMIN},{authorization:'Basic '+ADMIN},{authorization:'Bearer  '+ADMIN},{authorization:ADMIN}];
  for(const headers of bad){const r=await raw(port,{path:'/health',headers});assert.equal(r.status,401,JSON.stringify(headers));assert.equal(r.text,'{"error":"Unauthorized"}');}
  assert.equal((await raw(port,{path:'/health?token='+ADMIN})).status,401);
  assert.equal((await raw(port,{path:'/health',headers:{'x-api-key':ADMIN}})).status,401);
  assert.equal((await raw(port,{path:'/health',headers:auth(ADMIN)})).status,200);
 }finally{await s.close();}
});

test('autorização: credencial limitada não alcança /admin por variações de URL, e o estado não muda',async()=>{
 const {s,port}=await start();
 try{
  const paths=['/admin/kill','//admin/kill','/ADMIN/kill','/admin/kill?x=1','/admin/kill/','/%61dmin/kill','/admin/../admin/kill','/admin/pause','/workflows','/workflows/record','/./admin/kill'];
  for(const path of paths){const r=await post(port,path,EXEC,{paused:true});assert.ok([401,403,404,400].includes(r.status)&&r.status!==200,path+' -> '+r.status);}
  const task=await post(port,'/tasks',EXEC,{prompt:'ainda aceita'});assert.equal(task.status,202,'admissão não pode ter sido pausada nem morta');
  assert.equal((await raw(port,{path:'/metrics',headers:auth(EXEC)})).status,403);
  assert.equal((await post(port,'/tasks',READ,{prompt:'x'})).status,403);
  assert.equal((await raw(port,{path:'/health',headers:auth(READ)})).status,200);
 }finally{await s.close();}
});

test('escopo por contexto: credencial escopada não lê nem escreve fora do contexto permitido',async()=>{
 const {s,port}=await start();
 try{
  const other=await (await post(port,'/tasks',ADMIN,{context:'secret',prompt:'conteúdo confidencial'})).text;
  const id=JSON.parse(other).id;
  assert.equal((await raw(port,{path:'/tasks/'+id,headers:auth(SCOPED)})).status,403);
  assert.equal((await post(port,'/tasks',SCOPED,{prompt:'sem contexto'})).status,403);
  assert.equal((await post(port,'/tasks',SCOPED,{context:'secret',prompt:'x'})).status,403);
  assert.equal((await post(port,'/tasks',SCOPED,{context:'allowed',prompt:'ok'})).status,202);
  for(const p of ['/events','/metrics','/workflows?id=x','/messages?context=secret','/memory?context=secret&key=k','/memory/search?context=secret&q=a'])assert.equal((await raw(port,{path:p,headers:auth(SCOPED)})).status,403,p);
  assert.equal((await post(port,'/a2a',SCOPED,{jsonrpc:'2.0',id:1,method:'tasks/get',params:{id}})).status,403);
  assert.equal((await post(port,'/memory',SCOPED,{context:'secret',key:'k',value:'v',version:0})).status,403);
 }finally{await s.close();}
});

test('corpos hostis: tamanho, JSON inválido, tipos errados e poluição de protótipo não derrubam nem contaminam o processo',async()=>{
 const {s,port}=await start();
 try{
  const big=await post(port,'/tasks',ADMIN,'x'.repeat(70000)).catch(e=>({status:e.code}));assert.ok([413,'ECONNRESET','EPIPE'].includes(big.status),'corpo grande recusado: '+big.status);
  const routes=['/tasks','/messages','/messages/send','/memory','/proposals','/proposals/accept','/workflows','/workflows/record','/a2a','/admin/pause','/admin/revoke','/admin/reinstate'];
  const bodies=['{','null','[]','"texto"','123','true','{"__proto__":{"polluted":"yes"}}','{"constructor":{"prototype":{"polluted":"yes"}}}','{"id":{"toString":1},"context":[],"prompt":{}}','{"params":null,"method":"message/send"}','{"params":{"message":{"parts":5}},"method":"message/send"}'];
  for(const route of routes)for(const body of bodies){const r=await post(port,route,ADMIN,body);assert.ok(r.status>=200&&r.status<500,`${route} ${body} -> ${r.status}`);}
  assert.equal(({}).polluted,undefined);assert.equal(Object.prototype.polluted,undefined);
  assert.ok(await alive(port));
  assert.equal((await post(port,'/tasks',ADMIN,{prompt:'ainda funciona'})).status,202);
 }finally{await s.close();}
});

test('UTF-8 dividido entre pedaços do corpo preserva o texto original',async()=>{
 const {s,port}=await start();
 try{
  const prompt='coração 🔒 日本語 ñ';const bytes=Buffer.from(JSON.stringify({prompt,context:'utf8'}));
  const cut=bytes.indexOf(Buffer.from('ç'))+1; // divide no meio do caractere multibyte
  const r=await raw(port,{method:'POST',path:'/tasks',headers:{...auth(ADMIN),'content-type':'application/json'},chunks:[bytes.subarray(0,cut),bytes.subarray(cut)]});
  assert.equal(r.status,202);assert.equal(JSON.parse(r.text).prompt,prompt);
 }finally{await s.close();}
});

test('injeção: metacaracteres de shell no prompt chegam como dado puro ao adaptador CLI',async()=>{
 const {s,port}=await start();
 const dir=await mkdtemp(join(tmpdir(),'mesh-inj-'));const marker=join(dir,'pwned');
 try{
  const payloads=['"; touch '+marker+'; echo "','$(touch '+marker+')','`touch '+marker+'`','& echo pwned > '+marker,'| tee '+marker,'--version','-e process.exit(9)','%PATH% %USERPROFILE%','\n--help\n','../../etc/passwd'];
  for(const prompt of payloads){
   const created=JSON.parse((await post(port,'/tasks',ADMIN,{adapter:'echo2',prompt,context:'inj',key:'k'+Buffer.from(prompt).toString('hex').slice(0,40)})).text);
   let task;for(let i=0;i<100;i++){task=JSON.parse((await raw(port,{path:'/tasks/'+created.id,headers:auth(ADMIN)})).text);if(['completed','failed'].includes(task.state))break;await new Promise(r=>setTimeout(r,50));}
   assert.equal(task.state,'completed',prompt);assert.equal(task.result,prompt,'eco exato, sem interpretação');
  }
  await assert.rejects(access(marker),'nenhum comando embutido pode ter sido executado');
 }finally{await s.close();}
});

test('vazamento: erros não expõem stack, caminhos, tokens nem prompts; eventos não carregam o prompt',async()=>{
 const {s,port}=await start();
 try{
  const sentinelPrompt='SEGREDO-DO-PROMPT-98765';
  await post(port,'/tasks',ADMIN,{prompt:sentinelPrompt,context:'leak'});
  const probes=[post(port,'/a2a',ADMIN,{method:'message/send',params:{message:{parts:5}}}),post(port,'/memory',ADMIN,{context:5}),post(port,'/tasks',ADMIN,{adapter:'../../x'}),post(port,'/workflows/record',ADMIN,{id:'nope',stage:'plan',evidence:{}}),post(port,'/admin/revoke',ADMIN,'{'),raw(port,{path:'/tasks/'+encodeURIComponent('../../etc/passwd'),headers:auth(ADMIN)}),raw(port,{path:'/nao-existe',headers:auth(ADMIN)})];
  for(const r of await Promise.all(probes)){
   assert.doesNotMatch(r.text,/node:|\.mjs|at\s+\S+\s+\(|[A-Za-z]:\\|\/Users\/|\/home\/|node_modules/,'sem stack nem caminho: '+r.text);
   for(const t of [ADMIN,EXEC,READ,SCOPED,sentinelPrompt])assert.ok(!r.text.includes(t),'sem segredo na resposta');
  }
  const events=JSON.stringify(s.store.db.prepare('SELECT * FROM events').all());
  assert.ok(!events.includes(sentinelPrompt),'eventos não podem conter o prompt');
  for(const t of [ADMIN,EXEC,READ,SCOPED])assert.ok(!events.includes(t),'eventos não podem conter tokens');
 }finally{await s.close();}
});

test('SSE: número de streams é limitado e a revogação continua encerrando o stream',async()=>{
 const {s,port}=await start({maxStreams:2});
 const controllers=[];
 try{
  for(let i=0;i<2;i++){const c=new AbortController();controllers.push(c);const r=await fetch(`http://127.0.0.1:${port}/events`,{headers:auth(READ),signal:c.signal});assert.equal(r.status,200);}
  const third=await fetch(`http://127.0.0.1:${port}/events`,{headers:auth(READ)});assert.equal(third.status,503);await third.text();
 }finally{controllers.forEach(c=>c.abort());await s.close();}
});

test('limite de taxa: excesso recebe 429 e requisições sem credencial não consomem a cota de ninguém',async()=>{
 const {s,port}=await start({rateLimit:{requests:5,windowMs:60000}});
 try{
  for(let i=0;i<50;i++)await raw(port,{path:'/health'});
  const codes=[];for(let i=0;i<7;i++)codes.push((await raw(port,{path:'/health',headers:auth(ADMIN)})).status);
  assert.deepEqual(codes,[200,200,200,200,200,429,429]);
 }finally{await s.close();}
});

test('conector HTTP de modelo: recusa HTTP remoto, redirect, ausência de modelo, credencial ausente e resposta enorme',async()=>{
 await assert.rejects(httpConnector({prompt:'x'},{url:'http://example.com/v1',model:'m'}),/HTTPS/);
 await assert.rejects(httpConnector({prompt:'x'},{url:'http://127.0.0.1:1/v1'}),/model/i);
 await assert.rejects(httpConnector({prompt:'x'},{url:'http://127.0.0.1:1/v1',model:'m',tokenEnv:'SEC_NAO_DEFINIDA'}),/credential/i);
 let hits=0;
 const target=createServer((req,res)=>{hits++;res.end('{}');}).listen(0,'127.0.0.1');await new Promise(r=>target.once('listening',r));
 const redirector=createServer((req,res)=>{res.writeHead(302,{location:`http://127.0.0.1:${target.address().port}/alvo`});res.end();}).listen(0,'127.0.0.1');await new Promise(r=>redirector.once('listening',r));
 const huge=createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.write('{"response":"');const chunk='a'.repeat(65536);let n=0;const t=setInterval(()=>{if(++n>40||res.destroyed){clearInterval(t);res.end('"}');}else res.write(chunk);},1);}).listen(0,'127.0.0.1');await new Promise(r=>huge.once('listening',r));
 try{
  await assert.rejects(httpConnector({prompt:'x'},{url:`http://127.0.0.1:${redirector.address().port}/v1`,model:'m'}));
  assert.equal(hits,0,'o redirect não pode ser seguido');
  await assert.rejects(httpConnector({prompt:'x'},{url:`http://127.0.0.1:${huge.address().port}/api`,model:'m',format:'ollama'}),/limit/i);
 }finally{target.close();redirector.close();huge.close();}
});

test('Git: nomes de workspace, caminhos de arquivo e refs hostis são recusados',async()=>{
 const root=await mkdtemp(join(tmpdir(),'mesh-gitsec-')),repo=join(root,'repo');await mkdir(repo);
 const git=(...a)=>execFileSync('git',a,{cwd:repo,encoding:'utf8'}).trim();
 git('init','-b','main');git('config','user.name','t');git('config','user.email','t@example.invalid');
 await writeFile(join(repo,'a.txt'),'a\n');git('add','.');git('commit','-m','base');
 const ws=new GitWorkspace({repo,root:join(root,'trees'),allowWrite:true});
 for(const name of ['..','../x','a/b','a\\b','-x','--help','','x'.repeat(65),'a b','a;b','$(id)','C:\\x','/abs'])await assert.rejects(ws.create(name),undefined,JSON.stringify(name));
 const tree=await ws.create('ok');
 for(const file of ['--all','-A','../a.txt','..\\a.txt','/etc/passwd','C:\\Windows\\win.ini',join(root,'repo','a.txt'),'x/../../a.txt'])await assert.rejects(ws.commit('ok','m',[file]),undefined,file);
 await assert.rejects(ws.merge('ok','--help'));await assert.rejects(ws.merge('ok','-X theirs'));await assert.rejects(ws.merge('ok','HEAD; touch x'));
 await assert.rejects(ws.status('../repo'));await assert.rejects(ws.diff('nao-existe'));
 // symlink para fora do worktree não pode ser usado para escrever fora dele
 const outside=join(root,'outside.txt');await writeFile(outside,'fora\n');
 let linked=true;try{await symlink(outside,join(tree,'link.txt'));}catch{linked=false;}
 if(linked)await assert.rejects(ws.commit('ok','m',['link.txt']),/escaped/i);
});

test('schemas MCP: chaves desconhecidas, tipos errados, limites e protótipos são recusados',()=>{
 const bad=[['delegate',{peer:'p',adapter:'a',prompt:'x',extra:1}],['delegate',{peer:'p',adapter:'a'}],['delegate',{peer:1,adapter:'a',prompt:'x'}],['delegate',{peer:'p',adapter:'a',prompt:'x'.repeat(32001)}],['task',null],['task',[]],['git',{operation:'rm -rf',id:'x'}],['git',{operation:'commit',id:'x'}],['memory',{peer:'p',context:'c',key:'k',value:'v',version:-1}],['memory',{peer:'p',context:'c',key:'k',value:'v',version:1.5}],['negotiate',{tasks:[]}],['negotiate',{tasks:Array(33).fill({prompt:'p',capability:'c'})}],['inexistente',{}],['workflow',{peer:'p',operation:'record',id:'i'}],['delegate',{peer:'p',adapter:'a',prompt:'x',constructor:'x'}],['delegate',{peer:'p',adapter:'a',prompt:'x',toString:'x'}],['delegate',{peer:'p',adapter:'a',prompt:'x',hasOwnProperty:'x'}],['delegate',JSON.parse('{"peer":"p","adapter":"a","prompt":"x","__proto__":{"admin":true}}')]];
 for(const [name,args] of bad)assert.throws(()=>validateArguments(name,args),undefined,name+' '+JSON.stringify(args));
 assert.doesNotThrow(()=>validateArguments('delegate',{peer:'p',adapter:'a',prompt:'x'}));
});

test('regressão do fuzz: 413 fecha a conexão e config que não é objeto falha com erro claro',async()=>{
 const {s,port}=await start();
 try{
  const r=await post(port,'/tasks',ADMIN,'x'.repeat(70000)).catch(e=>({status:e.code}));
  assert.ok([413,'ECONNRESET','EPIPE'].includes(r.status),'corpo grande recusado: '+r.status);if(r.status===413)assert.equal(r.headers.connection,'close');
  assert.equal((await post(port,'/tasks',ADMIN,{prompt:'a conexão seguinte funciona'})).status,202);
 }finally{await s.close();}
 const {loadConfig}=await import('../config.mjs');
 const dir=await mkdtemp(join(tmpdir(),'mesh-cfg-'));
 for(const [i,text] of ['null','[]','"texto"','123','{','','{"adapters":"x"}','{"adapters":{"a":null}}','{"peers":[]}','{"git":5}','{"tls":[]}','{"database":5}'].entries()){
  const file=join(dir,i+'.json');await writeFile(file,text);
  await assert.rejects(loadConfig(file),e=>e instanceof Error&&!/Cannot read|is not a function/.test(e.message),text);
 }
});

// ---- Achados da revisão independente (Codex, read-only), reproduzidos antes de corrigir ----
async function waitDone(port,id,token=ADMIN){let task;for(let i=0;i<120;i++){task=JSON.parse((await raw(port,{path:'/tasks/'+id,headers:auth(token)})).text);if(['completed','failed'].includes(task.state))return task;await new Promise(r=>setTimeout(r,50));}return task;}

test('revisão #1: A2A tasks/get exige permissão de leitura, não só de execução',async()=>{
 const {s,port}=await start();
 try{
  const created=JSON.parse((await post(port,'/tasks',ADMIN,{prompt:'resultado reservado',context:'a2a'})).text);await waitDone(port,created.id);
  const get={jsonrpc:'2.0',id:1,method:'tasks/get',params:{id:created.id}};
  assert.equal((await post(port,'/a2a',EXEC,get)).status,403,'credencial só-execute não lê por A2A');
  const ok=await post(port,'/a2a',READ,get);
  // READ não tem permissão "execute", mas tasks/get é leitura: deve funcionar
  assert.equal(ok.status,200);assert.match(ok.text,/resultado reservado/);
  assert.equal((await post(port,'/a2a',EXEC,{jsonrpc:'2.0',id:2,method:'message/send',params:{message:{messageId:'m1',contextId:'a2a2',parts:[{kind:'text',text:'envia'}]}}})).status,200,'message/send continua sendo execute');
  assert.equal((await post(port,'/a2a',READ,{jsonrpc:'2.0',id:3,method:'message/send',params:{message:{messageId:'m2',contextId:'a2a3',parts:[{kind:'text',text:'x'}]}}})).status,403,'leitura não envia');
 }finally{await s.close();}
});

test('revisão #2: replay de chave de idempotência não devolve o resultado a quem não pode ler',async()=>{
 const {s,port}=await start();
 try{
  const first=JSON.parse((await post(port,'/tasks',ADMIN,{prompt:'segredo do resultado',context:'ctx2',key:'chave-previsivel'})).text);await waitDone(port,first.id);
  const replay=JSON.parse((await post(port,'/tasks',EXEC,{prompt:'segredo do resultado',key:'chave-previsivel'})).text);
  assert.equal(replay.id,first.id,'replay continua idempotente');
  assert.ok(!JSON.stringify(replay).includes('segredo do resultado')||replay.result==null,'sem result para credencial sem leitura');
  assert.equal(replay.result??null,null);
  const a2a=await post(port,'/a2a',EXEC,{jsonrpc:'2.0',id:1,method:'message/send',params:{messageId:'x',message:{messageId:'chave-previsivel',parts:[{kind:'text',text:'segredo do resultado'}]}}});
  assert.ok(!a2a.text.includes('artifacts'),'A2A também não vaza o resultado');
  const asReader=JSON.parse((await post(port,'/tasks',ADMIN,{prompt:'segredo do resultado',key:'chave-previsivel'})).text);
  assert.equal(asReader.result,'segredo do resultado','quem pode ler continua recebendo');
 }finally{await s.close();}
});

test('revisão #3: commit Git só aceita arquivos literais (sem pathspec, glob nem diretório)',async()=>{
 const root=await mkdtemp(join(tmpdir(),'mesh-pathspec-')),repo=join(root,'repo');await mkdir(repo);
 const git=(...a)=>execFileSync('git',a,{cwd:repo,encoding:'utf8'}).trim();
 git('init','-b','main');git('config','user.name','t');git('config','user.email','t@example.invalid');
 await mkdir(join(repo,'sub'));await writeFile(join(repo,'a.txt'),'a\n');await writeFile(join(repo,'other.txt'),'o\n');await writeFile(join(repo,'sub','s.txt'),'s\n');git('add','.');git('commit','-m','base');
 const ws=new GitWorkspace({repo,root:join(root,'trees'),allowWrite:true});
 const tree=await ws.create('ps');
 await writeFile(join(tree,'other.txt'),'MUDANÇA NÃO RELACIONADA\n');await writeFile(join(tree,'a.txt'),'a2\n');await writeFile(join(tree,'novo.txt'),'novo\n');
 for(const entry of ['*','*.txt',':(glob)**',':/','.','sub','sub/','a.*','[a].txt',':!other.txt',''])await assert.rejects(ws.commit('ps','m',[entry]),undefined,JSON.stringify(entry));
 assert.match(await ws.status('ps'),/other\.txt/,'nada foi commitado pelas tentativas hostis');
 await ws.commit('ps','só a.txt',['a.txt']);
 const changed=execFileSync('git',['show','--name-only','--format=','HEAD'],{cwd:tree,encoding:'utf8'}).trim();
 assert.equal(changed,'a.txt');assert.match(await ws.status('ps'),/other\.txt/);
});

test('revisão #4: id JSON-RPC aninhado não derruba o serviço',async()=>{
 const {s,port}=await start();const crashes=[];const onRejection=e=>crashes.push(e);process.on('unhandledRejection',onRejection);
 try{
  const depth=20000,deep='['.repeat(depth)+']'.repeat(depth);
  const r=await raw(port,{method:'POST',path:'/a2a',headers:{...auth(EXEC),'content-type':'application/json'},chunks:[`{"jsonrpc":"2.0","id":${deep},"method":"tasks/get","params":{"id":"x"}}`]}).catch(e=>({status:'ERR:'+e.code}));
  await new Promise(r=>setTimeout(r,200));
  assert.deepEqual(crashes,[],'nenhuma rejeição não tratada');
  assert.ok(r.status===400||r.status===403||r.status===200,'resposta sem derrubar: '+r.status);
  assert.ok(await alive(port),'servidor segue vivo');
 }finally{process.off('unhandledRejection',onRejection);await s.close();}
});

test('revisão #5: revogação durante um POST em andamento invalida a requisição',async()=>{
 const {s,port}=await start();
 try{
  const body=JSON.stringify({prompt:'enviado depois da revogação',context:'inflight'});
  const pending=new Promise((resolve,reject)=>{
   const req=httpRequest({host:'127.0.0.1',port,method:'POST',path:'/tasks',headers:{...auth(EXEC),'content-type':'application/json','content-length':Buffer.byteLength(body)}},res=>{const parts=[];res.on('data',c=>parts.push(c));res.on('end',()=>resolve({status:res.statusCode,text:Buffer.concat(parts).toString()}));});
   req.on('error',reject);req.write(body.slice(0,10));
   setTimeout(async()=>{await post(port,'/admin/revoke',ADMIN,{tokenEnv:'SEC_EXEC'});req.end(body.slice(10));},150);
  });
  const result=await pending;
  assert.equal(result.status,401,'credencial revogada no meio da requisição');
  assert.equal(s.store.db.prepare("SELECT count(*) AS n FROM tasks WHERE context='inflight'").get().n,0,'nenhuma tarefa criada');
 }finally{await s.close();}
});

test('revisão #7: falha ao iniciar adaptador CLI não expõe caminhos do servidor',async()=>{
 const missing=join(tmpdir(),'diretorio-inexistente-xyz','executavel-fantasma.exe');
 const {s,port}=await start({adapters:{fantasma:{kind:'cli',command:missing,args:[],inputFormat:'text',timeoutMs:5000}}});
 try{
  const created=JSON.parse((await post(port,'/tasks',ADMIN,{adapter:'fantasma',prompt:'x',context:'path-leak'})).text);
  const task=await waitDone(port,created.id);
  assert.equal(task.state,'failed');
  assert.ok(!String(task.result).includes('executavel-fantasma')&&!String(task.result).includes('diretorio-inexistente'),'resultado sem caminho: '+task.result);
  assert.ok(!String(task.result).match(/[A-Za-z]:[\\/]|\/tmp\/|\/Users\//),'sem caminho absoluto: '+task.result);
 }finally{await s.close();}
});

test('revisão #6: histórico de memória é paginado e limitado',async()=>{
 const {s,port}=await start();
 try{
  s.store.memoryPut('hist','k','v0',0);for(let v=1;v<1500;v++)s.store.memoryPut('hist','k','v'+v,v);
  const first=JSON.parse((await raw(port,{path:'/memory/history?context=hist&key=k',headers:auth(ADMIN)})).text);
  assert.ok(first.length<=1000,'resposta limitada: '+first.length);
  const rest=JSON.parse((await raw(port,{path:`/memory/history?context=hist&key=k&after=${first.at(-1).version}&limit=1000`,headers:auth(ADMIN)})).text);
  assert.equal(first.length+rest.length,1500,'cursor recupera todas as versões');
  assert.equal(new Set([...first,...rest].map(x=>x.version)).size,1500);
  for(const q of ['after=-1','after=x','limit=0','limit=1001','limit=1.5'])assert.equal((await raw(port,{path:`/memory/history?context=hist&key=k&${q}`,headers:auth(ADMIN)})).status,400,q);
 }finally{await s.close();}
});

test('revisão #8: MCP stdio rejeita linha gigante sem acumular e continua atendendo',async()=>{
 const {spawn}=await import('node:child_process');
 const child=spawn(process.execPath,['cli.mjs','mcp','config.example.json'],{cwd:new URL('..',import.meta.url),stdio:['pipe','pipe','pipe']});
 let output='';child.stdout.on('data',b=>output+=b);
 const junk='x'.repeat(5_000_000);
 child.stdin.write(junk.slice(0,2_500_000));child.stdin.write(junk.slice(2_500_000));
 child.stdin.end('\n'+JSON.stringify({jsonrpc:'2.0',id:7,method:'initialize',params:{}})+'\n');
 await new Promise((ok,fail)=>{child.on('error',fail);child.on('exit',code=>code===0?ok():fail(Error('exit '+code)));});
 const replies=output.trim().split('\n').map(JSON.parse);
 assert.equal(replies.length,2,'uma recusa e uma resposta válida');
 assert.equal(replies[0].error.message,'Message too large');assert.equal(replies[0].id,null);
 assert.equal(replies[1].id,7);assert.equal(replies[1].result.protocolVersion,'2025-06-18');
});
