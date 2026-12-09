import test from 'node:test';import assert from 'node:assert/strict';
import {selectFiles,CI} from '../scripts/export.mjs';

test('export só leva o que está na lista de permitidos', () => {
  const entrada=['core.mjs','cli.mjs','test/core.test.mjs','site/index.html','site/style.css','README.md','AUDIT.md','LICENSE','package.json','evidence/load.json',
    'poc/run.mjs','poc/runs/x/metrics.json','poc/two-host/evidence-1.json','HANDOFF-QWEN.md','QWEN-CONTINUATION.md','REVIEW-QWEN.md',
    'config.json','server.db','chave.pem','.env','site/app.js','evidence/outro.json','../fora.mjs','connectors/../x.mjs'];
  const saida=selectFiles(entrada);
  assert.deepEqual(saida,['core.mjs','cli.mjs','test/core.test.mjs','site/index.html','site/style.css','README.md','AUDIT.md','LICENSE','package.json','evidence/load.json']);
});

test('CI do repo novo roda nos 3 sistemas e com permissão mínima', () => {
  for(const os of ['ubuntu-latest','windows-latest','macos-latest'])assert.ok(CI.includes(os));
  assert.match(CI,/permissions:\n  contents: read/);
  assert.ok(!CI.includes('working-directory'));
});

test('toda action do CI é fixada por SHA de commit (40 hex)', () => {
  const usos=[...CI.matchAll(/uses:\s*(\S+)/g)].map(m=>m[1]);
  assert.ok(usos.length>=2);
  for(const u of usos)assert.match(u,/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/,u+' deve estar fixada por SHA');
});
