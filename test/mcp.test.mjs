import {test} from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';
test('MCP stdio process initializes and exposes collaboration tools',async()=>{
 const child=spawn(process.execPath,['cli.mjs','mcp','config.example.json'],{cwd:new URL('..',import.meta.url),stdio:['pipe','pipe','pipe']});let output='';child.stdout.on('data',b=>output+=b);
 child.stdin.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}})+'\n'+JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list'})+'\n');
 await new Promise((ok,fail)=>{child.on('error',fail);child.on('exit',code=>code===0?ok():fail(Error(`exit ${code}`)));});
 const replies=output.trim().split('\n').map(JSON.parse);assert.equal(replies[0].result.protocolVersion,'2025-06-18');assert.ok(replies[1].result.tools.some(t=>t.name==='cross_review'));
});
