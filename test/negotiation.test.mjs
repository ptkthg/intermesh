import {test} from 'node:test';import assert from 'node:assert/strict';
import {serve,request} from '../core.mjs';import {negotiate} from '../workflow.mjs';
test('negotiation replay after a lost response at any step yields exactly one task',async()=>{
 process.env.NEGO_TOKEN='n'.repeat(40);
 const s=await serve({port:0,database:':memory:',tokenEnv:'NEGO_TOKEN',adapters:{coder:{kind:'cli',command:process.execPath,args:['-e','process.stdin.pipe(process.stdout)'],capabilities:['review']}}});
 const peer={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'NEGO_TOKEN'};
 try{
  for(const [name,steps] of [['after-propose',1],['after-accept',2],['after-submit',3]]){
   const context='replay-'+name,prompt='same work '+name,id=context+':0';
   if(steps>=1)await request(peer,'/proposals',{id,context,prompt,capability:'review'});
   if(steps>=2)await request(peer,'/proposals/accept',{id});
   if(steps>=3)await request(peer,'/tasks',{key:id,context,adapter:'coder',prompt});
   const first=await negotiate({peers:{one:peer}},{context,tasks:[{capability:'review',prompt}]});
   const second=await negotiate({peers:{one:peer}},{context,tasks:[{capability:'review',prompt}]});
   assert.equal(first[0].task.id,second[0].task.id,name);
   assert.equal(first[0].task.adapter,'coder');
  }
  const total=(await request(peer,'/metrics')).tasks.reduce((sum,row)=>sum+row.count,0);
  assert.equal(total,3,'one task per context despite replays');
  // contexto repetido com conteúdo diferente deve ser recusado, não reatribuído
  await assert.rejects(negotiate({peers:{one:peer}},{context:'replay-after-submit',tasks:[{capability:'review',prompt:'different'}]}));
 }finally{await s.close();}
});
test('message cursor over HTTP recovers 2500 messages without gaps or duplicates and validates input',async()=>{
 process.env.MSG_TOKEN='m'.repeat(40);
 const s=await serve({port:0,database:':memory:',tokenEnv:'MSG_TOKEN',rateLimit:{requests:100000,windowMs:60000}});
 const peer={url:`http://127.0.0.1:${s.server.address().port}`,tokenEnv:'MSG_TOKEN'};
 try{
  for(let i=0;i<2500;i++)s.store?.receive?.({id:'m'+i,context:'big',sender:'t',text:String(i)});
  if(!s.store){for(let i=0;i<2500;i++)await request(peer,'/messages',{id:'m'+i,context:'big',text:String(i)});}
  const seen=[];let after=0;
  for(let guard=0;guard<10;guard++){const page=await request(peer,`/messages?context=big&after=${after}&limit=1000`);if(!page.items.length)break;seen.push(...page.items.map(m=>m.text));after=page.nextCursor;}
  assert.equal(seen.length,2500);assert.equal(new Set(seen).size,2500);assert.deepEqual(seen.slice(0,3),['0','1','2']);
  for(const query of ['after=-1','after=abc','limit=0','limit=1001','limit=1.5'])await assert.rejects(request(peer,`/messages?context=big&${query}`),/HTTP 400/,query);
 }finally{await s.close();}
});
