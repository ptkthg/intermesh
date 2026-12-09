import { DatabaseSync,backup } from 'node:sqlite';
import {existsSync} from 'node:fs';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import {createServer as createSecureServer} from 'node:https';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {migrate,collaboration,deliver} from './collaboration.mjs';
import {ownDatabase} from './ownership.mjs';
import {RateLimiter,scopedRequest,validateRateLimit} from './access.mjs';
import {tlsOptions,secureRequest,readJsonLimited} from './transport.mjs';
import {containerAdapter} from './container.mjs';
import {Workflow} from './autonomy.mjs';
import {version} from './version.mjs';

export class AdmissionError extends Error{
  constructor(message){super(message);this.name='AdmissionError';}
}
// Windows precisa de taskkill /T /F para a árvore; POSIX recebe SIGKILL somente no filho direto.
// Descendentes em POSIX não têm garantia de término: não rotular como kill de árvore completo.
export function killTree(child){
  if(!child||!child.pid||child.exitCode!==null||child.killed)return;
  if(process.platform==='win32'){const killer=spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true});killer.on('error',()=>{});}
  else{try{child.kill('SIGKILL');}catch{}}
}
export function validateConfig(config){
  if(!config||typeof config!=='object')throw Error('Invalid configuration');
  if(config.tokenEnv!==undefined&&(typeof config.tokenEnv!=='string'||!config.tokenEnv))throw Error('Invalid tokenEnv');
  const token=process.env[config.tokenEnv??'INTERMESH_TOKEN'];
  if(!token||token.length<32)throw Error('Token must have at least 32 characters');
  if(config.database!==undefined&&(typeof config.database!=='string'||!config.database))throw Error('Invalid database path');
  if(config.port!==undefined&&(!Number.isInteger(config.port)||config.port<0||config.port>65535))throw Error('Invalid port');
  const concurrency=config.concurrency??2;
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>32)throw Error('Invalid concurrency');
  if(config.maxQueued!==undefined&&(!Number.isInteger(config.maxQueued)||config.maxQueued<1))throw Error('Invalid queue quota');
  validateRateLimit(config.rateLimit);
  const host=config.host??'127.0.0.1';
  if(typeof host!=='string'||!host.length)throw Error('Invalid host');
  if(!['127.0.0.1','localhost','::1'].includes(host)&&!config.tls)throw Error('Remote listener requires mTLS');
  if(config.publicUrl!==undefined){
    if(typeof config.publicUrl!=='string'||!config.publicUrl)throw Error('Invalid publicUrl');
    const url=new URL(config.publicUrl);
    if(config.tls){if(url.protocol!=='https:')throw Error('publicUrl must use https when TLS is enabled');}
    else if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('publicUrl without TLS must be loopback http');
  }
  if(config.credentials!==undefined){
    if(!Array.isArray(config.credentials))throw Error('Invalid credentials');
    for(const credential of config.credentials){
      if(!credential||typeof credential!=='object'||typeof credential.tokenEnv!=='string'||!credential.tokenEnv)throw Error('Credential requires tokenEnv');
      if(credential.permissions!==undefined&&(!Array.isArray(credential.permissions)||credential.permissions.some(p=>typeof p!=='string'||!p)))throw Error('Invalid credential permissions');
      if(credential.contexts!==undefined&&(!Array.isArray(credential.contexts)||credential.contexts.some(c=>typeof c!=='string'||!c)))throw Error('Invalid credential contexts');
    }
  }
  for(const [name,item] of Object.entries(config.adapters??{})){
    if(typeof name!=='string'||!name||name.length>256)throw Error('Invalid adapter name');
    if(!item||typeof item!=='object')throw Error(`Invalid adapter ${name}`);
    if(config.requireIsolation&&item.kind!=='container')throw Error('Isolation policy requires container adapters');
    if(item.kind==='container'){if(!/^.+@sha256:[a-f0-9]{64}$/.test(item.image??''))throw Error('Isolation requires an immutable image digest');}
    else if(item.kind==='module'){if(typeof item.path!=='string'||!item.path)throw Error(`Module adapter ${name} requires a path`);}
    else if(item.kind==='cli'){if(typeof item.command!=='string'||!item.command)throw Error(`CLI adapter ${name} requires a command`);}
    else throw Error(`Unknown adapter kind: ${item.kind}`);
  }
  if(config.tls){const options=tlsOptions(config.tls);if(!options.cert||!options.key)throw Error('TLS server requires cert and key');}
  for(const [name,peer] of Object.entries(config.peers??{})){
    if(!peer||typeof peer!=='object')throw Error(`Invalid peer ${name}`);
    if(typeof peer.tokenEnv!=='string'||!peer.tokenEnv)throw Error(`Peer ${name} requires tokenEnv`);
    const url=new URL(peer.url);
    if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw Error('Remote peers require HTTPS');
    if(peer.tls)tlsOptions(peer.tls);
  }
  return config;
}

export class Store {
  constructor(path) {
    this.release=ownDatabase(path);
    try {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, dedup TEXT UNIQUE, context TEXT, adapter TEXT, prompt TEXT, state TEXT, result TEXT, attempts INTEGER DEFAULT 0, available INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, at TEXT, task TEXT, state TEXT);
      UPDATE tasks SET state='interrupted' WHERE state='working';`);
    migrate(this.db);
    }catch(error){this.db?.close();this.release();throw error;}
  }
  transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const value=fn();this.db.exec('COMMIT');return value;}catch(error){this.db.exec('ROLLBACK');throw error;}}
  event(id,state) { this.db.prepare('INSERT INTO events(at,task,state) VALUES(?,?,?)').run(new Date().toISOString(),id,state); }
  submit({key=randomUUID(),context,adapter='echo',prompt},{paused=false,maxQueued}={}) {
    return this.transaction(()=>{
    if(typeof prompt!=='string'||!prompt.trim()||prompt.length>32000) throw Error('Invalid prompt');
    const previous=this.db.prepare('SELECT * FROM tasks WHERE dedup=?').get(key);
    if(previous) {
      if(previous.prompt!==prompt||previous.adapter!==adapter||(context!==undefined&&previous.context!==context)) throw Error('Idempotency key conflict');
      return previous;
    }
    context??=randomUUID();
    if([key,context,adapter].some(v=>typeof v!=='string'||!v.length||v.length>256))throw Error('Invalid task identifiers');
    // Quota é verificada depois do replay: recuperar tarefa existente continua
    // possível com admissão pausada ou fila cheia; apenas trabalho novo é barrado.
    if(paused) throw new AdmissionError('Admission paused');
    if(maxQueued!==undefined&&this.db.prepare("SELECT count(*) AS n FROM tasks WHERE state IN ('submitted','working')").get().n>=maxQueued) throw new AdmissionError('Queue capacity reached');
    const id=randomUUID();
    this.db.prepare('INSERT INTO tasks(id,dedup,context,adapter,prompt,state) VALUES(?,?,?,?,?,?)').run(id,key,context,adapter,prompt,'submitted');
    this.event(id,'submitted'); return this.get(id);
    });
  }
  get(id) { return this.db.prepare('SELECT * FROM tasks WHERE id=?').get(id); }
  claim() {
    return this.transaction(()=>{
      const task=this.db.prepare("UPDATE tasks SET state='working',attempts=attempts+1 WHERE id=(SELECT id FROM tasks WHERE state='submitted' AND available<=? ORDER BY rowid LIMIT 1) RETURNING *").get(Date.now());
      if(task)this.event(task.id,'working');
      return task;
    });
  }
  finish(id,state,result) { return this.transaction(()=>{this.db.prepare('UPDATE tasks SET state=?,result=? WHERE id=?').run(state,result,id); this.event(id,state);}); }
  close() { if(this.closed)return;this.db.close();this.release();this.closed=true; }
  async backup(path){if(existsSync(path))throw Error('Backup destination exists');return backup(this.db,path);}
}
Object.assign(Store.prototype,collaboration);

export async function adapters(config) {
  const registry=new Map([['echo',async ({prompt})=>prompt]]);
  for(const [name,item] of Object.entries(config.adapters??{})) {
    if(config.requireIsolation&&item.kind!=='container')throw Error('Isolation policy requires container adapters');
    if(item.kind==='container'){registry.set(name,await containerAdapter(item));}
    else if(item.kind==='module') {
      const plugin=await import(pathToFileURL(resolve(item.path)).href);
      if(typeof plugin.execute!=='function') throw Error('Plugin must export execute');
      registry.set(name,(task,control)=>plugin.execute(task,Object.freeze(item.options??{}),control));
    } else if(item.kind==='cli') registry.set(name, (task,control)=>new Promise((ok,fail)=>{
      // Executables and arguments come exclusively from trusted local configuration.
      const child=spawn(item.command,item.args??[],{cwd:resolve(item.cwd??'.'),shell:false,windowsHide:true,
        env:Object.fromEntries(['PATH','SystemRoot','HOME','USERPROFILE',...(item.env??[])].filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]])),
        stdio:['pipe','pipe','pipe']});
      control?.track?.(child);
      let output='',size=0,done=false;
      const end=(error)=>{ if(done)return; done=true; clearTimeout(timer); error?fail(error):ok(output); };
      const timer=setTimeout(()=>{killTree(child);end(Error('Adapter timeout; inspect possible side effects'));},item.timeoutMs??60000);
      for(const stream of [child.stdout,child.stderr]) stream.on('data',data=>{
        size+=data.length;
        if(size>1048576){killTree(child);end(Error('Output limit'));}
        else if(stream===child.stdout) output+=data;
      });
      child.on('error',e=>end(Error('Adapter failed to start'+(e?.code?` (${e.code})`:'')))); child.on('close',code=>end(code===0?null:Error(`Adapter exit ${code}`)));
      child.stdin.on('error',()=>{}); child.stdin.end(item.inputFormat==='text'?task.prompt:JSON.stringify({prompt:task.prompt,contextId:task.context,taskId:task.id})+'\n');
    }));
    else throw Error(`Unknown adapter kind: ${item.kind}`);
  }
  return registry;
}

export async function request(peer,path,body) {
  const url=new URL(peer.url);
  if(url.protocol!=='https:' && !(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname))) throw Error('Remote peers require HTTPS');
  const token=process.env[peer.tokenEnv];
  if(!token) throw Error('Missing peer token');
  if(peer.tls)return secureRequest(new URL(path,url),peer,{authorization:`Bearer ${token}`,'content-type':'application/json'},body);
  const response=await fetch(new URL(path,url),{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  if(!response.ok) throw Error(`Peer HTTP ${response.status}`);
  return readJsonLimited(response.body);
}

export async function serve(config) {
  validateConfig(config);
  const registry=await adapters(config),store=new Store(config.database??'intermesh.db');
  try{
  store.db.exec("CREATE TABLE IF NOT EXISTS controls(key TEXT PRIMARY KEY,value TEXT)");
  const workflows=new Workflow(store,{verificationAdapters:config.verificationAdapters??[]});
  const maxQueued=config.maxQueued??1000;
  const host=config.host??'127.0.0.1';
  let paused=store.db.prepare("SELECT value FROM controls WHERE key='paused'").get()?.value==='true';
  let active=0,stopping=false,delivering=false,timer=null;
  const streams=new Set();
  const streamPrincipals=new Map();
  const executions=new Map();
  const limiter=new RateLimiter(config.rateLimit);
  const concurrency=config.concurrency??2;
  const createControl=id=>{
    const children=new Set();
    const control={id,killed:false,
      track(child){children.add(child);if(control.killed)killTree(child);},
      kill(){control.killed=true;for(const child of children)killTree(child);}};
    return control;
  };
  const tick=()=>{
    if(stopping||paused)return;
    if(!delivering){delivering=true;deliver(store,config.peers??{},request).catch(e=>console.error(e.message)).finally(()=>delivering=false);}
    while(active<concurrency) {
      const task=store.claim(); if(!task)break; active++;
      const control=createControl(task.id);executions.set(task.id,control);
      Promise.resolve().then(()=>registry.get(task.adapter)(task,control)).then(result=>{if(!control.killed)store.finish(task.id,'completed',String(result));},error=>{if(!control.killed)store.finish(task.id,'failed',error.message);}).finally(()=>{executions.delete(task.id);active--;});
    }
  };
  const handle=async(req,res)=>{
    const send=(status,data)=>{let payload;try{payload=JSON.stringify(data);}catch{status=400;payload='{"error":"Unserializable response"}';}if(res.headersSent){res.destroy();return;}res.writeHead(status,{'content-type':'application/json'});res.end(payload);};
    try {
      const supplied=Buffer.from(req.headers.authorization??'');
      const authenticate=()=>[{tokenEnv:config.tokenEnv??'INTERMESH_TOKEN',permissions:['*']},...(config.credentials??[])].find(c=>{const secret=process.env[c.tokenEnv];if(!secret||secret.length<32)return false;const expected=Buffer.from(`Bearer ${secret}`);return supplied.length===expected.length&&timingSafeEqual(supplied,expected);});const identity=authenticate();
      if(!identity)return send(401,{error:'Unauthorized'});
      if(store.db.prepare('SELECT 1 FROM revoked WHERE tokenEnv=?').get(identity.tokenEnv))return send(401,{error:'Credential revoked'});
      if(!limiter.allow(identity.tokenEnv))return send(429,{error:'Rate limit exceeded'});
      const route=new URL(req.url,'http://localhost');
      const permission=route.pathname.startsWith('/admin/')||route.pathname.startsWith('/workflows')?'admin':req.method==='GET'?'read':route.pathname.startsWith('/messages')?'message':route.pathname.startsWith('/memory')?'memory':route.pathname.startsWith('/proposals')?'negotiate':'execute';
      const has=p=>identity.permissions?.some(x=>x==='*'||x===p);const deferred=route.pathname==='/a2a'&&req.method==='POST';if(!deferred&&!has(permission))return send(403,{error:'Permission denied'});
      if(req.method==='GET'&&!scopedRequest(identity,route,req.method,null,store))return send(403,{error:'Context scope denied'});
      if(req.method==='GET'&&route.pathname==='/memory/history')return send(200,store.memoryHistory(route.searchParams.get('context'),route.searchParams.get('key'),Number(route.searchParams.get('after')??0),Number(route.searchParams.get('limit')??1000)));
      if(req.method==='GET'&&route.pathname==='/memory/search')return send(200,store.memorySearch(route.searchParams.get('context'),route.searchParams.get('q')));
      if(req.method==='GET'&&route.pathname==='/messages')return send(200,route.searchParams.has('after')||route.searchParams.has('limit')?store.messagePage(route.searchParams.get('context'),Number(route.searchParams.get('after')??0),Number(route.searchParams.get('limit')??100)):store.messages(route.searchParams.get('context')));
      if(req.method==='GET'&&route.pathname==='/memory')return send(200,store.memoryGet(route.searchParams.get('context'),route.searchParams.get('key'))??null);
      if(req.method==='GET'&&route.pathname==='/metrics')return send(200,{active,tasks:store.db.prepare('SELECT state,count(*) AS count FROM tasks GROUP BY state').all(),outbox:store.db.prepare('SELECT state,count(*) AS count FROM outbox GROUP BY state').all()});
      if(req.method==='GET'&&route.pathname==='/workflows'){
        const id=route.searchParams.get('id');if(!id)return send(400,{error:'id required'});
        const workflow=workflows.current(id);
        return send(workflow?200:404,workflow?{workflow,decisions:store.db.prepare('SELECT revision,stage,evidence,at FROM decisions WHERE workflow=? ORDER BY revision').all(id)}:{error:'Not found'});
      }
      if(req.method==='GET'&&route.pathname==='/events'){
        let cursor=Number(req.headers['last-event-id']??route.searchParams.get('after')??0);if(!Number.isSafeInteger(cursor)||cursor<0)throw Error('Invalid event cursor');
        if(streams.size>=(config.maxStreams??64))return send(503,{error:'Too many event streams'});res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.write(': connected\n\n');streams.add(res);
        const credentialAtOpen=process.env[identity.tokenEnv];streamPrincipals.set(res,identity.tokenEnv);
        const timer=setInterval(()=>{if(process.env[identity.tokenEnv]!==credentialAtOpen||store.db.prepare('SELECT 1 FROM revoked WHERE tokenEnv=?').get(identity.tokenEnv)){res.end();return;}for(const event of store.db.prepare('SELECT * FROM events WHERE id>? ORDER BY id LIMIT 100').all(cursor)){cursor=event.id;if(!res.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`)){res.end();break;}}},100);
        res.on('close',()=>{clearInterval(timer);streams.delete(res);streamPrincipals.delete(res);});return;
      }
      if(req.method==='GET'&&req.url==='/.well-known/agent-card.json')return send(200,{name:config.name??'intermesh',description:'Peer task execution',version,protocolVersion:'0.3.0',url:config.publicUrl??`${config.tls?'https':'http'}://${host.includes(':')?`[${host}]`:host}:${server.address().port}/a2a`,capabilities:{streaming:false,pushNotifications:false},defaultInputModes:['text/plain'],defaultOutputModes:['text/plain'],skills:[...registry.keys()].map(id=>({id,name:id,description:`Execute ${id}`,tags:[...new Set([id,...(config.adapters?.[id]?.capabilities??[])])]})),securitySchemes:{bearer:{type:'http',scheme:'bearer'}},security:[{bearer:[]}]});
      if(req.method==='GET'&&req.url==='/health')return send(200,{status:'ok',active});
      if(req.method==='GET'&&req.url.startsWith('/tasks/')) { const task=store.get(req.url.slice(7));return send(task?200:404,task??{error:'Not found'}); }
      if(req.method!=='POST')return send(404,{error:'Not found'});
      const parts=[];let received=0;for await(const chunk of req){received+=chunk.length;if(received>65536){res.setHeader('connection','close');req.resume();return send(413,{error:'Too large'});}parts.push(chunk);}const raw=Buffer.concat(parts).toString('utf8');
      const body=JSON.parse(raw);
      if(authenticate()?.tokenEnv!==identity.tokenEnv||store.db.prepare('SELECT 1 FROM revoked WHERE tokenEnv=?').get(identity.tokenEnv))return send(401,{error:'Unauthorized'});
      if(deferred&&!has(body?.method==='tasks/get'?'read':'execute'))return send(403,{error:'Permission denied'});
      if(!scopedRequest(identity,route,req.method,body,store))return send(403,{error:'Context scope denied'});
      if(req.url==='/admin/pause'){
        if(typeof body.paused!=='boolean')throw Error('paused must be boolean');
        if(!body.paused&&active)throw Error('Wait for active executions to settle before resume');
        if(!body.paused&&stopping){stopping=false;timer=setInterval(tick,50);}paused=body.paused;
        store.transaction(()=>{store.db.prepare("INSERT INTO controls VALUES('paused',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(paused));store.event(identity.tokenEnv,paused?'admission.paused':'admission.resumed');});return send(200,{paused,active});
      }
      if(req.url==='/admin/revoke'||req.url==='/admin/reinstate'){
        const target=body.tokenEnv;
        if(typeof target!=='string'||!target||target.length>256)throw Error('tokenEnv required');
        const revoking=req.url==='/admin/revoke';
        if(revoking)for(const [stream,principal] of streamPrincipals)if(principal===target)stream.end();
        store.transaction(()=>{
          if(revoking){store.db.prepare('INSERT INTO revoked(tokenEnv,at) VALUES(?,?) ON CONFLICT(tokenEnv) DO UPDATE SET at=excluded.at').run(target,new Date().toISOString());}
          else store.db.prepare('DELETE FROM revoked WHERE tokenEnv=?').run(target);
          store.event(target,revoking?'credential.revoked':'credential.reinstated');
        });
        return send(200,{tokenEnv:target,revoked:revoking});
      }
      if(req.url==='/admin/kill'){
        stopping=true;clearInterval(timer);paused=true;
        const killed=[...executions.values()];
        for(const control of killed)control.kill();
        store.transaction(()=>{
          store.db.prepare("INSERT INTO controls VALUES('paused',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run('true');
          store.db.prepare("UPDATE tasks SET state='interrupted' WHERE state='working'").run();
          for(const control of killed)store.event(control.id,'task.killed');
          store.event(identity.tokenEnv,'execution.killed');
        });
        return send(200,{killed:killed.length});
      }
      if(req.url==='/messages')return send(200,store.receive({...body,sender:identity.tokenEnv}));
      if(req.url==='/messages/send'){if(!config.peers?.[body.peer])throw Error('Peer not authorized');return send(202,store.enqueue(body.peer,{context:body.context,text:body.text,sender:config.name??'intermesh'}));}
      if(req.url==='/memory')return send(200,store.memoryPut(body.context,body.key,body.value,body.version));
      if(req.url==='/proposals')return send(201,store.propose(body));
      if(req.url==='/proposals/accept')return send(200,store.accept(body.id,identity.tokenEnv));
      if(req.url==='/workflows'){
        const existing=typeof body.id==='string'?workflows.current(body.id):null;
        if(existing){if(existing.goal!==body.goal||existing.maxCorrections!==(body.maxCorrections??2))throw Error('Workflow identity conflict');return send(200,existing);}
        return send(201,workflows.create(body.id,{goal:body.goal,maxCorrections:body.maxCorrections}));
      }
      if(req.url==='/workflows/record'){
        if(typeof body.id!=='string'||typeof body.stage!=='string')throw Error('Invalid workflow record request');
        return send(200,workflows.record(body.id,body.stage,body.evidence));
      }
      if(req.url==='/tasks') {
        if(!registry.has(body.adapter??'echo'))return send(400,{error:'Unknown adapter'});
        {const task=store.submit(body,{paused,maxQueued});return send(202,has('read')?task:{...task,result:null});}
      }
      if(req.url==='/a2a') {
        if(!(body?.id===undefined||body?.id===null||['string','number'].includes(typeof body.id)))throw Error('Invalid JSON-RPC id');
        const reply=result=>send(200,{jsonrpc:'2.0',id:body.id,result});
        const asTask=t0=>{const t=has('read')?t0:{...t0,result:null};return {kind:'task',id:t.id,contextId:t.context,status:{state:t.state==='interrupted'?'failed':t.state},...(t.result?{artifacts:[{artifactId:t.id,parts:[{kind:'text',text:t.result}]}]}:{})};};
        if(body.method==='tasks/get'){const t=store.get(body.params.id);return t?reply(asTask(t)):send(200,{jsonrpc:'2.0',id:body.id,error:{code:-32001,message:'Task not found'}});}
        if(body.method==='message/send') {
          const m=body.params.message,adapter=body.params.metadata?.adapter??'echo';
          if(!registry.has(adapter))throw Error('Unknown adapter');
          return reply(asTask(store.submit({key:m.messageId,context:m.contextId,adapter,prompt:m.parts.filter(p=>p.kind==='text').map(p=>p.text).join('\n')},{paused,maxQueued})));
        }
        return send(200,{jsonrpc:'2.0',id:body.id,error:{code:-32601,message:'Method not supported'}});
      }
      send(404,{error:'Not found'});
    }catch(error){send(error instanceof AdmissionError?503:400,{error:error.message});}
  };
  // Nenhuma falha no tratamento pode virar rejeição não tratada (derrubaria o processo).
  const handler=(req,res)=>{handle(req,res).catch(()=>{try{res.destroy();}catch{}});};
  const server=config.tls?createSecureServer({...tlsOptions(config.tls),requestCert:true,rejectUnauthorized:true,minVersion:'TLSv1.2'},handler):createServer(handler);
  server.requestTimeout=15000;server.headersTimeout=10000;
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(config.port??7331,host,ok);});
  timer=setInterval(tick,50);
  return {server,store,close:async()=>{stopping=true;clearInterval(timer);for(const stream of streams)stream.end();await new Promise(ok=>server.close(ok));while(active||delivering)await new Promise(ok=>setTimeout(ok,20));store.close();}};
  }catch(error){store.close();throw error;}
}
