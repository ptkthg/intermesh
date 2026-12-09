import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {Store} from '../core.mjs';import {deliver} from '../collaboration.mjs';
test('disk restart retains queued messages and memory, flags uncertain task side effects',async()=>{
 const path=join(await mkdtemp(join(tmpdir(),'intermesh-recovery-')),'state.db');let s=new Store(path);
 const task=s.submit({prompt:'side effect'});s.claim();s.memoryPut('c','k','v',0);s.enqueue('offline',{context:'c',sender:'test',text:'persist me'});s.close();
 s=new Store(path);assert.equal(s.get(task.id).state,'interrupted');assert.equal(s.memoryGet('c','k').value,'v');
 const started=Date.now();await deliver(s,{},async()=>{throw Error('must not connect');});const row=s.db.prepare('SELECT * FROM outbox').get();assert.equal(row.state,'pending');assert.equal(row.attempts,1);assert.ok(row.available>started,'próxima tentativa agendada depois do início da entrega');s.close();
});
