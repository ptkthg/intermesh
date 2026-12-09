import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {serve,request} from '../core.mjs';
test('scoped principal cannot read other contexts or global event stream',async()=>{
process.env.ACCESS_ADMIN='a'.repeat(40);process.env.ACCESS_SCOPED='b'.repeat(40);
const s=await serve({port:0,database:':memory:',tokenEnv:'ACCESS_ADMIN',credentials:[{tokenEnv:'ACCESS_SCOPED',permissions:['read','execute','memory'],contexts:['owned']}]});
const admin={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'ACCESS_ADMIN'},scoped={...admin,tokenEnv:'ACCESS_SCOPED'};
try{const task=await request(admin,'/tasks',{context:'secret',prompt:'private'});await assert.rejects(request(scoped,'/tasks/'+task.id),/403/);await assert.rejects(request(scoped,'/memory?context=secret&key=x'),/403/);await assert.rejects(request(scoped,'/tasks',{context:'secret',prompt:'x'}),/403/);assert.ok((await request(scoped,'/tasks',{context:'owned',prompt:'x'})).id);assert.equal((await fetch(admin.url+'/events',{headers:{authorization:'Bearer '+process.env.ACCESS_SCOPED}})).status,403);}finally{await s.close();}
});
test('rate limit is per authenticated principal',async()=>{
process.env.RATE_TOKEN='z'.repeat(40);const s=await serve({port:0,database:':memory:',tokenEnv:'RATE_TOKEN',rateLimit:{requests:2,windowMs:60000}});const p={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'RATE_TOKEN'};try{await request(p,'/health');await request(p,'/health');await assert.rejects(request(p,'/health'),/429/);}finally{await s.close();}
});
test('credentials rotate live via env and revocation persists across restart',async()=>{
process.env.ROT_ADMIN='r1'.repeat(20);process.env.ROT_SCOPED='r2'.repeat(20);
const db=join(await mkdtemp(join(tmpdir(),'mesh-rot-')),'mesh.db');
const config={port:0,database:db,tokenEnv:'ROT_ADMIN',credentials:[{tokenEnv:'ROT_SCOPED',permissions:['read']}]};
const health=(url,token)=>fetch(url+'/health',{headers:{authorization:'Bearer '+token}});
const s=await serve(config);const url=`http://127.0.0.1:${s.server.address().port}`;
try{
 const oldToken=process.env.ROT_SCOPED;
 assert.equal((await health(url,oldToken)).status,200);
 process.env.ROT_SCOPED='r3'.repeat(20);
 assert.equal((await health(url,oldToken)).status,401);
 assert.equal((await health(url,process.env.ROT_SCOPED)).status,200);
 assert.equal((await request({url,tokenEnv:'ROT_ADMIN'},'/admin/revoke',{tokenEnv:'ROT_SCOPED'})).revoked,true);
 assert.equal((await health(url,process.env.ROT_SCOPED)).status,401);
}finally{await s.close();}
const s2=await serve(config);const url2=`http://127.0.0.1:${s2.server.address().port}`;
try{
 assert.equal((await health(url2,process.env.ROT_SCOPED)).status,401);
 await request({url:url2,tokenEnv:'ROT_ADMIN'},'/admin/reinstate',{tokenEnv:'ROT_SCOPED'});
 assert.equal((await health(url2,process.env.ROT_SCOPED)).status,200);
}finally{await s2.close();}
});
