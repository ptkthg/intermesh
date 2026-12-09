import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {verifyEvidence,parseTap} from '../scripts/readiness.mjs';

const SHA='a'.repeat(40);
const ctx={head:SHA,now:Date.parse('2026-12-10T00:00:00Z'),isAncestor:c=>c===SHA};
const requires={ci:true,platform:['linux'],maxAgeDays:45,allowSkipped:false,minTests:80};
const bom=()=>({schema:1,gate:'regression',result:'pass',summary:{tests:82,pass:82,fail:0,skipped:0},commit:SHA,dirty:false,platform:'linux',
  finishedAt:'2026-12-09T00:00:00Z',environmentLabel:'GitHub Actions Linux',ci:{provider:'github-actions',runId:'1',ref:'refs/heads/main'}});
const motivos=(mut,req=requires)=>{const e=bom();mut(e);return verifyEvidence(e,'regression',req,ctx);};

test('evidência completa e recente é aceita', () => assert.deepEqual(verifyEvidence(bom(),'regression',requires,ctx),[]));

test('cada defeito de proveniência reprova a evidência', () => {
  assert.deepEqual(verifyEvidence(null,'regression',requires,ctx),['evidência ausente']);
  const casos={
    'outro gate':e=>{e.gate='load';},'resultado fail':e=>{e.result='fail';},'commit de outra história':e=>{e.commit='b'.repeat(40);},
    'commit inválido':e=>{e.commit='abc';},'árvore suja':e=>{e.dirty=true;},'sem rótulo':e=>{delete e.environmentLabel;},
    'velha':e=>{e.finishedAt='2026-01-01T00:00:00Z';},'data inválida':e=>{e.finishedAt='ontem';},'com falha':e=>{e.summary.fail=1;},
    'teste pulado':e=>{e.summary.skipped=1;},'suíte pequena':e=>{e.summary.tests=10;},'plataforma errada':e=>{e.platform='win32';},
    'sem CI':e=>{e.ci=null;},'CI fora da main':e=>{e.ci.ref='refs/pull/3/merge';},'schema errado':e=>{e.schema=2;}
  };
  for(const [nome,mut] of Object.entries(casos))assert.ok(motivos(mut).length>0,nome+' deveria reprovar');
});

test('skips só passam quando o gate permite', () => assert.deepEqual(motivos(e=>{e.summary.skipped=2;},{...requires,allowSkipped:true}),[]));

test('parseTap lê os totais do reporter tap', () => assert.deepEqual(parseTap('# tests 82\n# suites 0\n# pass 80\n# fail 1\n# cancelled 0\n# skipped 1\n'),{tests:82,pass:80,fail:1,skipped:1}));

test('release-check não confia em status declarado "approved" sem evidência', () => {
  let saida;try{execFileSync(process.execPath,['release-check.mjs'],{encoding:'utf8',stdio:['ignore','pipe','ignore']});assert.fail('deveria sair com erro');}
  catch(e){saida=JSON.parse(e.stdout);}
  assert.equal(saida.ready,false);assert.ok(saida.blocking.some(g=>g.name==='security-review'));
  assert.ok(!saida.approved.includes('security-review'));
});
