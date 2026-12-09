import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readFile} from 'node:fs/promises';import {existsSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {Store,serve,request,validateConfig} from '../core.mjs';
test('replay rejects explicitly different context',()=>{const s=new Store(':memory:');try{s.submit({key:'one',context:'a',prompt:'x'});assert.throws(()=>s.submit({key:'one',context:'b',prompt:'x'}),/conflict/i);}finally{s.close();}});
test('second live store cannot interrupt work of first owner',async()=>{const path=join(await mkdtemp(join(tmpdir(),'mesh-owner-')),'db');const s=new Store(path);try{const task=s.submit({prompt:'x'});s.claim();assert.throws(()=>new Store(path),/owned|locked/i);assert.equal(s.get(task.id).state,'working');}finally{s.close();}});
test('memory retains immutable history and searches only requested context',()=>{const s=new Store(':memory:');try{assert.equal(typeof s.memoryHistory,'function');s.memoryPut('a','plan','shipping boundary',0);s.memoryPut('a','plan','shipping fixed',1);s.memoryPut('b','secret','shipping secret',0);assert.equal(s.memoryHistory('a','plan').length,2);assert.equal(s.memorySearch('a','shipping').length,1);}finally{s.close();}});
test('admission kill switch and queue quota reject new work without deleting tasks',async()=>{process.env.HARDEN_TOKEN='h'.repeat(40);const s=await serve({port:0,database:':memory:',tokenEnv:'HARDEN_TOKEN',maxQueued:1});const peer={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'HARDEN_TOKEN'};try{const response=await request(peer,'/admin/pause',{paused:true});assert.equal(response.paused,true);await assert.rejects(request(peer,'/tasks',{prompt:'x'}),/503/);await request(peer,'/admin/pause',{paused:false});assert.ok((await request(peer,'/tasks',{prompt:'x'})).id);}finally{await s.close();}});
test('invalid configuration is rejected before database ownership or plugin load',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mesh-config-')),db=join(dir,'state.db');
 process.env.CONFIG_TOKEN='c'.repeat(40);
 await assert.rejects(serve({port:0,database:db,tokenEnv:'CONFIG_TOKEN',concurrency:64}),/concurrency/i);
 await assert.rejects(serve({port:0,database:db,tokenEnv:'CONFIG_TOKEN',rateLimit:{requests:0}}),/rate limit/i);
 await assert.rejects(serve({port:0,database:db,tokenEnv:'CONFIG_TOKEN',tls:{keyFile:join(dir,'missing.pem'),certFile:join(dir,'missing.pem')}}),/ENOENT/i);
 await assert.rejects(serve({port:0,database:db,tokenEnv:'CONFIG_TOKEN',adapters:{bad:{kind:'nope'}}}),/adapter kind/i);
 assert.equal(existsSync(db+'.owner'),false,'failed startup must not take or leak the owner lock');
 const ok=await serve({port:0,database:db,tokenEnv:'CONFIG_TOKEN'});
 await ok.close();
});
test('store quota rejects new keys but replays existing task',()=>{
 const s=new Store(':memory:');
 try{
  const a=s.submit({key:'k1',prompt:'x'},{maxQueued:1});
  assert.equal(s.submit({key:'k1',prompt:'x'},{maxQueued:1}).id,a.id);
  assert.throws(()=>s.submit({key:'k2',prompt:'y'},{maxQueued:1}),/capacity/i);
  assert.throws(()=>s.submit({key:'k3',prompt:'z'},{paused:true}),/paused/i);
  assert.equal(s.submit({key:'k1',prompt:'x'},{paused:true,maxQueued:1}).id,a.id);
 }finally{s.close();}
});
test('idempotent replay is admitted while paused and conflicting replay still rejected',async()=>{
 process.env.REPLAY_TOKEN='e'.repeat(40);
 const s=await serve({port:0,database:':memory:',tokenEnv:'REPLAY_TOKEN'});
 const peer={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'REPLAY_TOKEN'};
 try{
  const first=await request(peer,'/tasks',{key:'replay-a',context:'ctx',prompt:'x'});
  await request(peer,'/admin/pause',{paused:true});
  const replay=await request(peer,'/tasks',{key:'replay-a',context:'ctx',prompt:'x'});
  assert.equal(replay.id,first.id);
  await assert.rejects(request(peer,'/tasks',{key:'replay-b',prompt:'y'}),/503/);
  await assert.rejects(request(peer,'/tasks',{key:'replay-a',context:'ctx',prompt:'different'}),/400/);
  const rpc=await request(peer,'/a2a',{jsonrpc:'2.0',id:1,method:'message/send',params:{message:{messageId:'replay-a',contextId:'ctx',parts:[{kind:'text',text:'x'}]}}});
  assert.equal(rpc.result.id,first.id);
 }finally{await s.close();}
});
test('agent card scheme follows transport and publicUrl must match it',async()=>{
 process.env.CARD_TOKEN='d'.repeat(40);
 assert.throws(()=>validateConfig({tokenEnv:'CARD_TOKEN',publicUrl:'http://public.example.com'}),/loopback/i);
 assert.throws(()=>validateConfig({tokenEnv:'CARD_TOKEN',tls:{cert:'c',key:'k'},publicUrl:'http://127.0.0.1:7331/a2a'}),/https/i);
 const s=await serve({port:0,database:':memory:',tokenEnv:'CARD_TOKEN'});
 try{const peer={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'CARD_TOKEN'};const card=await request(peer,'/.well-known/agent-card.json');assert.equal(card.url,`http://127.0.0.1:${s.server.address().port}/a2a`);}finally{await s.close();}
});
test('kill switch terminates active CLI execution and blocks new admissions',async()=>{
 process.env.KILL_TOKEN='k'.repeat(40);
 const dir=await mkdtemp(join(tmpdir(),'mesh-kill-')),pidFile=join(dir,'child.pid');
 const s=await serve({port:0,database:':memory:',tokenEnv:'KILL_TOKEN',adapters:{sleeper:{kind:'cli',command:process.execPath,args:['-e',`require('fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setTimeout(()=>{},60000)`],timeoutMs:30000}}});
 const peer={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'KILL_TOKEN'};
 try{
  const task=await request(peer,'/tasks',{adapter:'sleeper',prompt:'sleep'});
  let pid=0;
  for(let n=0;n<200&&!pid;n++){try{pid=Number(await readFile(pidFile,'utf8'));}catch{await new Promise(r=>setTimeout(r,25));}}
  assert.ok(pid,'child pid recorded before kill');
  const result=await request(peer,'/admin/kill',{});
  assert.equal(result.killed,1);
  let alive=true;
  for(let n=0;n<200&&alive;n++){try{process.kill(pid,0);await new Promise(r=>setTimeout(r,25));}catch{alive=false;}}
  assert.equal(alive,false,'tracked child process was terminated');
  let state;
  for(let n=0;n<100;n++){state=(await request(peer,'/tasks/'+task.id)).state;if(state==='interrupted')break;await new Promise(r=>setTimeout(r,20));}
  assert.equal(state,'interrupted');
  await assert.rejects(request(peer,'/tasks',{prompt:'after kill'}),/503/);
 }finally{await s.close();}
});
