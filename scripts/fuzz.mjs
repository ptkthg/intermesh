// Fuzz sem dependências, determinístico por semente. Uso: node scripts/fuzz.mjs [iterações=1500] [semente=1]
// Critérios de falha: resposta 5xx inesperada, servidor morto, exceção/rejeição não tratada, objeto global poluído.
import {request as httpRequest} from 'node:http';
import {serve} from '../core.mjs';
import {validateArguments,schemas} from '../schemas.mjs';
import {validation} from '../decisions.mjs';
import {loadConfig} from '../config.mjs';
import {mkdtemp,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';

const iterations=Number(process.argv[2]??1500),seed0=Number(process.argv[3]??1);
let state=seed0>>>0||1;const rnd=()=>{state^=state<<13;state>>>=0;state^=state>>>17;state^=state<<5;state>>>=0;return state/4294967296;};
const pick=a=>a[Math.floor(rnd()*a.length)];
const failures=[];const fail=(kind,detail)=>{failures.push({kind,detail:String(detail).slice(0,300)});};
const fatal=(kind,e)=>{fail(kind,e?.stack??e);console.error('FUZZ ERRO',kind,e?.stack??e);process.exitCode=1;};
process.on('uncaughtException',e=>fatal('uncaughtException',e));
process.on('unhandledRejection',e=>fatal('unhandledRejection',e));
let finished=false;process.on('exit',()=>{if(!finished){console.error('FUZZ INCOMPLETO: terminou sem concluir');process.exitCode=1;}});

const strings=['','a','x'.repeat(70000),'\u0000','\ud800','😀','../../etc/passwd','C:\\Windows\\win.ini','$(id)','`id`','"; drop table tasks;--',"' OR 1=1 --",'__proto__','constructor','prototype','toString','%00','\r\nX-Injected: 1','<script>alert(1)</script>','-1','1e999','NaN','null','true','{}','[]','\\u0000'];
const numbers=[0,-1,1,1.5,NaN,Infinity,-Infinity,2**53,-(2**53),1e308,-0,0.1];
function value(depth=0){
 const r=rnd();
 if(depth>4||r<.35)return pick(strings);
 if(r<.5)return pick(numbers);
 if(r<.6)return pick([true,false,null]);
 if(r<.8){const a=[];for(let i=0,n=Math.floor(rnd()*5);i<n;i++)a.push(value(depth+1));return a;}
 const o={};for(let i=0,n=Math.floor(rnd()*6);i<n;i++)o[pick(['id','context','prompt','adapter','key','text','value','version','peer','paused','stage','evidence','goal','capability','params','method','message','parts','__proto__','constructor',pick(strings)])]=value(depth+1);return o;
}
const templates={
 '/tasks':()=>({prompt:'p',context:'c',key:'k'}),'/messages':()=>({id:'m',context:'c',text:'t'}),'/memory':()=>({context:'c',key:'k',value:'v',version:0}),
 '/proposals':()=>({id:'p',context:'c',prompt:'x',capability:'echo'}),'/proposals/accept':()=>({id:'p'}),'/workflows':()=>({id:'w',goal:'g'}),
 '/workflows/record':()=>({id:'w',stage:'plan',evidence:{artifact:'a',taskId:'t'}}),
 '/a2a':()=>({jsonrpc:'2.0',id:1,method:'message/send',params:{message:{messageId:'m',contextId:'c',parts:[{kind:'text',text:'t'}]}}}),
 '/admin/pause':()=>({paused:true}),'/messages/send':()=>({peer:'p',context:'c',text:'t'})
};
function mutate(v){ // troca aleatória de um valor aninhado
 if(v&&typeof v==='object'){const keys=Object.keys(v);if(!keys.length||rnd()<.2)return value();const k=pick(keys);const copy=Array.isArray(v)?[...v]:{...v};copy[k]=rnd()<.5?mutate(v[k]):value();if(rnd()<.15)delete copy[k];return copy;}
 return value();
}
const results={total:0,byStatus:{}};
function send(port,method,path,headers,body){return new Promise(resolve=>{
 const req=httpRequest({host:'127.0.0.1',port,method,path,headers},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
 req.on('error',e=>resolve('ERR:'+e.code));req.setTimeout(8000,()=>{req.destroy();resolve('TIMEOUT');});
 req.end(body);
});}
process.env.FUZZ_TOKEN='F'.repeat(40);
const service=await serve({port:0,database:':memory:',tokenEnv:'FUZZ_TOKEN',rateLimit:{requests:10_000_000,windowMs:60000},maxQueued:100000});
const port=service.server.address().port;
const auth={authorization:'Bearer '+process.env.FUZZ_TOKEN,'content-type':'application/json'};
try{
 const routes=Object.keys(templates);
 for(let i=0;i<iterations;i++){
  const route=pick(routes),base=templates[route]();
  const body=rnd()<.1?pick(['','{','null','[]','"s"','1','\u0000',JSON.stringify(value()).slice(0,rnd()*50)]):JSON.stringify(rnd()<.6?mutate(base):value());
  const status=await send(port,'POST',route,auth,body);
  results.total++;results.byStatus[status]=(results.byStatus[status]??0)+1;
  const oversizedReset=typeof status==='string'&&/ECONNRESET|EPIPE/.test(status)&&Buffer.byteLength(String(body))>65536;
  if(!oversizedReset&&(typeof status!=='number'||status>=500&&status!==503))fail('status',`${route} ${String(body).slice(0,120)} -> ${status}`);
  if(i%100===0&&await send(port,'GET','/health',auth)!==200){fail('morto',`servidor não responde após ${i}`);break;}
 }
 // GETs com query hostil e caminhos malformados
 for(let i=0;i<Math.floor(iterations/3);i++){
  const q=new URLSearchParams({context:String(pick(strings)).slice(0,200),key:String(pick(strings)).slice(0,200),after:String(pick(numbers)),limit:String(pick(numbers)),q:String(pick(strings)).slice(0,100),id:String(pick(strings)).slice(0,100)});
  const path=pick(['/messages','/memory','/memory/history','/memory/search','/workflows','/tasks/'+encodeURIComponent(String(pick(strings)).slice(0,100).toWellFormed()),'/metrics','/health','/.well-known/agent-card.json'])+'?'+q;
  const status=await send(port,'GET',path,auth);results.total++;results.byStatus[status]=(results.byStatus[status]??0)+1;
  if(typeof status!=='number'||status>=500&&status!==503)fail('status-get',`${path.slice(0,120)} -> ${status}`);
 }
 if(await send(port,'GET','/health',auth)!==200)fail('morto','servidor morto ao final');
}finally{await service.close();}

// Funções de fronteira, sem rede.
let boundary=0;
for(let i=0;i<iterations*4;i++){
 const name=pick([...Object.keys(schemas),'x','__proto__','constructor']),args=rnd()<.5?mutate({peer:'p',adapter:'a',prompt:'x',id:'i',operation:'create'}):value();
 try{validateArguments(name,args);}catch(e){if(!(e instanceof Error)||/Cannot read|is not a function|undefined/.test(e.message))fail('schema-crash',`${name} ${JSON.stringify(args)?.slice(0,100)} -> ${e.message}`);}
 try{validation(rnd()<.5?JSON.stringify(mutate({verdict:'pass',reasons:['r'],evidence:['e']})):String(pick(strings)));}catch(e){if(!(e instanceof Error)||/Cannot read|is not a function/.test(e.message))fail('verdict-crash',e.message);}
 boundary++;
}
// Config hostil nunca pode derrubar o carregador com erro interno.
const dir=await mkdtemp(join(tmpdir(),'mesh-fuzz-'));
for(let i=0;i<150;i++){const f=join(dir,'c'+i+'.json');await writeFile(f,rnd()<.2?String(pick(strings)):JSON.stringify(value()));try{await loadConfig(f);}catch(e){if(/Cannot read|is not a function/.test(e.message)&&!(e instanceof SyntaxError))fail('config-crash',e.message);}}
if(({}).polluted!==undefined||Object.prototype.admin!==undefined)fail('poluicao','Object.prototype contaminado');
console.log(JSON.stringify({iterations,seed:seed0,http:results,boundary,failures:failures.length},null,2));
finished=true;
if(failures.length){console.error(failures.slice(0,10));process.exitCode=1;}else console.log('FUZZ OK');
