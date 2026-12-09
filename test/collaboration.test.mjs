import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store,serve,request} from '../core.mjs';
test('shared memory uses compare-and-swap and messages deduplicate',()=>{
 const s=new Store(':memory:');
 assert.equal(typeof s.memoryPut,'function');
 assert.equal(s.memoryPut('session','plan','one',0).version,1);
 assert.throws(()=>s.memoryPut('session','plan','lost update',0),/Conflict/);
 assert.equal(s.memoryGet('session','plan').value,'one');
 const m={id:'message',context:'session',sender:'alice',text:'hello'};
 s.receive(m);s.receive(m);assert.equal(s.messages('session').length,1);
 assert.throws(()=>s.receive({...m,text:'changed'}),/Conflict/);s.close();
});
test('negotiation atomically accepts only one assignee',()=>{
 const s=new Store(':memory:');assert.equal(typeof s.propose,'function');
 s.propose({id:'job',context:'session',prompt:'review',capability:'review'});
 assert.equal(s.accept('job','alice').assignee,'alice');
 assert.throws(()=>s.accept('job','bob'),/assigned/);s.close();
});
test('peer message outbox delivers across real HTTP; read-only token denies mutations',async()=>{
 process.env.MESH_TEST_TOKEN='t'.repeat(40);process.env.MESH_READ_TOKEN='r'.repeat(40);
 const b=await serve({port:0,database:':memory:',tokenEnv:'MESH_TEST_TOKEN',credentials:[{tokenEnv:'MESH_READ_TOKEN',permissions:['read']}]});
 const remote={url:`http://127.0.0.1:${b.server.address().port}`,tokenEnv:'MESH_TEST_TOKEN'};
 const a=await serve({port:0,database:':memory:',tokenEnv:'MESH_TEST_TOKEN',peers:{b:remote}});
 try {
 const local={url:`http://127.0.0.1:${a.server.address().port}`,tokenEnv:'MESH_TEST_TOKEN'};
 const sent=await request(local,'/messages/send',{peer:'b',context:'s',text:'hello'});
 let received=[];
 for(let n=0;n<100;n++){received=await request(remote,'/messages?context=s');if(received.length)break;await new Promise(r=>setTimeout(r,20));}
 assert.equal(received[0]?.text,'hello');assert.equal(received[0]?.id,sent.id);
 await assert.rejects(request({...remote,tokenEnv:'MESH_READ_TOKEN'},'/tasks',{prompt:'forbidden'}),/403/);
 assert.equal((await request({...remote,tokenEnv:'MESH_READ_TOKEN'},'/health')).status,'ok');
 }finally{await a.close();await b.close();}
});
