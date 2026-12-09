import {test} from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';import {request} from '../core.mjs';
test('plain HTTP client transport enforces response size limit',async()=>{
 process.env.LIMIT_TOKEN='l'.repeat(40);
 const payload='['+Array.from({length:200000},() =>'"0123456789"').join(',')+']';
 assert.ok(Buffer.byteLength(payload)>1048576,'fixture must exceed the 1 MiB response limit');
 const server=createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end(req.url==='/small'?'{"ok":true}':payload);});
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const peer={url:`http://127.0.0.1:${server.address().port}`,tokenEnv:'LIMIT_TOKEN'};
 try{
  assert.deepEqual(await request(peer,'/small'),{ok:true});
  await assert.rejects(request(peer,'/huge'),/Response limit/);
 }finally{server.closeAllConnections();await new Promise(ok=>server.close(ok));}
});
