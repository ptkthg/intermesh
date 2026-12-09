import {test} from 'node:test';import assert from 'node:assert/strict';
test('discovery distinguishes installed executable from enabled connector',async()=>{
 const m=await import('../discovery.mjs').catch(()=>({}));assert.equal(typeof m.discoverLocal,'function');
 const result=await m.discoverLocal({adapters:{local:{kind:'cli',command:process.execPath,args:[]}}});
 assert.equal(result.configured[0].available,true);assert.equal(result.configured[0].enabled,true);
 assert.equal(result.candidates.length,7);
});
