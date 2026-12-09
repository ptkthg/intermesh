import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store,serve,request } from '../core.mjs';
test('persistent queue deduplicates and rejects conflicting replay',()=>{
  const s=new Store(':memory:');
  const a=s.submit({key:'k',prompt:'hello'});
  assert.equal(s.submit({key:'k',prompt:'hello'}).id,a.id);
  assert.throws(()=>s.submit({key:'k',prompt:'different'}));
  assert.equal(s.claim().id,a.id);assert.equal(s.claim(),undefined);
  s.finish(a.id,'completed','done');assert.equal(s.get(a.id).result,'done');s.close();
});
test('two independent peers discover, execute asynchronously, authenticate and expose A2A',async()=>{
  process.env.INTERMesh_TEST='a'.repeat(40);
  const config={port:0,database:':memory:',tokenEnv:'INTERMesh_TEST'};
  const a=await serve(config),b=await serve(config);
  try {
    for(const service of [a,b]) {
      const peer={url:`http://127.0.0.1:${service.server.address().port}`,tokenEnv:'INTERMesh_TEST'};
      assert.equal((await fetch(peer.url+'/health')).status,401);
      assert.equal((await request(peer,'/.well-known/agent-card.json')).skills[0].id,'echo');
      const task=await request(peer,'/tasks',{prompt:'hello'});
      let result;
      for(let n=0;n<100;n++){result=await request(peer,'/tasks/'+task.id);if(result.state==='completed')break;await new Promise(r=>setTimeout(r,20));}
      assert.equal(result.result,'hello');
      const rpc=await request(peer,'/a2a',{jsonrpc:'2.0',id:1,method:'tasks/get',params:{id:task.id}});
      assert.equal(rpc.result.status.state,'completed');
      await assert.rejects(request(peer,'/tasks',{adapter:'unauthorized',prompt:'hello'}));
    }
  }finally{await a.close();await b.close();}
});
test('remote HTTP transport denied',async()=>{await assert.rejects(request({url:'http://example.com',tokenEnv:'INTERMesh_TEST'},'/health'),/HTTPS/);});
