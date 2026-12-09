import {test} from 'node:test';import assert from 'node:assert/strict';import {adapters} from '../core.mjs';
test('CLI text adapter passes literal stdin without shell expansion',async()=>{
 const registry=await adapters({adapters:{text:{kind:'cli',command:process.execPath,args:['-e','process.stdin.pipe(process.stdout)'],inputFormat:'text'}}});
 const prompt='literal $HOME && whoami';assert.equal(await registry.get('text')({prompt}),prompt);
});
test('Ollama connector refuses remote plaintext before sending credentials',async()=>{
 const m=await import('../connectors/http.mjs').catch(()=>({}));assert.equal(typeof m.execute,'function');
 await assert.rejects(m.execute({prompt:'x'},{url:'http://example.com/api/generate',model:'x'}),/HTTPS/);
});
