import {test} from 'node:test';import assert from 'node:assert/strict';
import {serve,request} from '../core.mjs';
test('cross-review delegates to independent real peer workers and collects durable results',async()=>{
 const w=await import('../workflow.mjs').catch(()=>({}));assert.equal(typeof w.crossReview,'function');
 process.env.REVIEW_TEST='x'.repeat(40);
 const a=await serve({port:0,database:':memory:',tokenEnv:'REVIEW_TEST'}),b=await serve({port:0,database:':memory:',tokenEnv:'REVIEW_TEST'});
 try{const config={peers:Object.fromEntries([a,b].map((s,i)=>[String(i),{url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'REVIEW_TEST'}]))};
 const results=await w.crossReview(config,{context:'review',diff:'test fixture only',reviewers:[{peer:'0',adapter:'echo'},{peer:'1',adapter:'echo'}]});
 assert.equal(results.length,2);assert.equal(results[0].state,'completed');
 await assert.rejects(w.crossReview(config,{context:'review',diff:'x',reviewers:[{peer:'0',adapter:'echo'},{peer:'0',adapter:'echo'}]}),/independent/);
 }finally{await a.close();await b.close();}
});
test('negotiation distributes work units across capable peers',async()=>{
 const {negotiate}=await import('../workflow.mjs');process.env.NEGOTIATE_TEST='n'.repeat(40);
 const a=await serve({port:0,database:':memory:',tokenEnv:'NEGOTIATE_TEST'}),b=await serve({port:0,database:':memory:',tokenEnv:'NEGOTIATE_TEST'});
 try{const config={peers:Object.fromEntries([a,b].map((s,i)=>[String(i),{url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'NEGOTIATE_TEST'}]))};
 const result=await negotiate(config,{context:'split',tasks:[{capability:'echo',prompt:'a'},{capability:'echo',prompt:'b'},{capability:'missing',prompt:'c'}]});
 assert.notEqual(result[0].peer,result[1].peer);assert.equal(result[2].state,'unassigned');
 }finally{await a.close();await b.close();}
});
test('durable workflow is reachable over authenticated HTTP with idempotent create',async()=>{
 process.env.WF_HTTP='w'.repeat(40);
 const s=await serve({port:0,database:':memory:',tokenEnv:'WF_HTTP'});
 const peer={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'WF_HTTP'};
 try{
  const created=await request(peer,'/workflows',{id:'http-cycle',goal:'ship'});
  assert.equal(created.stage,'plan');
  const replay=await request(peer,'/workflows',{id:'http-cycle',goal:'ship'});
  assert.equal(replay.stage,'plan');
  const planTask=await request(peer,'/tasks',{context:'http-cycle',prompt:'plan v1'});
  for(let n=0;n<40;n++){if((await request(peer,'/tasks/'+planTask.id)).state==='completed')break;await new Promise(r=>setTimeout(r,25));}
  const advanced=await request(peer,'/workflows/record',{id:'http-cycle',stage:'plan',evidence:{artifact:'plan v1',taskId:planTask.id}});
  assert.equal(advanced.stage,'implement');
  await assert.rejects(request(peer,'/workflows/record',{id:'http-cycle',stage:'plan',evidence:{artifact:'stale replay',taskId:'t2'}}),/400/);
  await assert.rejects(request(peer,'/workflows/record',{id:'http-cycle',stage:'implement',evidence:{artifact:'no task evidence'}}),/400/);
  const status=await request(peer,'/workflows?id=http-cycle');
  assert.equal(status.workflow.stage,'implement');
  assert.equal(status.decisions.length,1);
  assert.equal(status.decisions[0].stage,'plan');
 }finally{await s.close();}
});
