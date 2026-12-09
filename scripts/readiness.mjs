// Gera e verifica evidências de prontidão COM proveniência (commit, comando, data, ambiente, run do CI).
// Uso: node scripts/readiness.mjs run <regression|load> | verify | collect <runId>
import {execFileSync,spawnSync} from 'node:child_process';
import {readdirSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,copyFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';import {dirname,join,resolve} from 'node:path';import {tmpdir} from 'node:os';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim();

export function parseTap(text){
  const n=k=>Number((new RegExp('^# '+k+' (\\d+)','m').exec(text)||[])[1]??0);
  return {tests:n('tests'),pass:n('pass'),fail:n('fail'),skipped:n('skipped')};
}

export function gitContext(){
  const head=git('rev-parse','HEAD');
  return {head,now:Date.now(),isAncestor:commit=>{try{execFileSync('git',['merge-base','--is-ancestor',commit,head],{cwd:root,stdio:'ignore'});return true;}catch{return false;}}};
}

// Devolve a lista de motivos pelos quais a evidência NÃO vale. Lista vazia = evidência válida.
export function verifyEvidence(ev,gate,requires={},ctx){
  const why=[];
  if(!ev||typeof ev!=='object')return ['evidência ausente'];
  if(ev.schema!==1)why.push('schema desconhecido');
  if(ev.gate!==gate)why.push('evidência é de outro gate');
  if(ev.result!=='pass')why.push('resultado não é pass');
  if(!/^[0-9a-f]{40}$/.test(ev.commit??''))why.push('commit ausente ou inválido');
  else if(!ctx.isAncestor(ev.commit))why.push('commit da evidência não é ancestral do HEAD');
  if(ev.dirty!==false)why.push('árvore de trabalho estava suja');
  if(!ev.environmentLabel)why.push('sem rótulo de ambiente');
  const finished=Date.parse(ev.finishedAt??'');
  const maxAge=(requires.maxAgeDays??45)*86400e3;
  if(!Number.isFinite(finished))why.push('data de término inválida');
  else if(ctx.now-finished>maxAge)why.push('evidência mais antiga que '+(requires.maxAgeDays??45)+' dias');
  const s=ev.summary??{};
  if(s.fail!==0)why.push('há falhas');
  if(!requires.allowSkipped&&s.skipped>0)why.push('há testes pulados ('+s.skipped+')');
  if(requires.minTests&&!(s.tests>=requires.minTests))why.push('menos de '+requires.minTests+' testes');
  if(requires.platform&&!requires.platform.includes(ev.platform))why.push('plataforma '+ev.platform+' não é uma das exigidas');
  if(requires.ci&&!(ev.ci?.provider==='github-actions'&&ev.ci.runId&&ev.ci.ref==='refs/heads/main'))why.push('não veio de um run do CI na main');
  return why;
}

const GATES={
  regression:{label:'node:test, suíte completa',command:()=>[process.execPath,'--test','--test-reporter=tap',...readdirSync(join(root,'test')).filter(f=>f.endsWith('.test.mjs')).sort().map(f=>'test/'+f)],
    summarize:out=>parseTap(out)},
  load:{label:'carga local com adaptador echo (não é inferência de modelo)',command:()=>[process.execPath,'load.mjs'],
    summarize:()=>{const r=JSON.parse(readFileSync(join(root,'evidence/load.json'),'utf8'));return {tests:r.tasks,pass:r.completed,fail:r.tasks-r.completed,skipped:0};}}
};

function ciBlock(){
  const e=process.env;if(e.GITHUB_ACTIONS!=='true')return null;
  return {provider:'github-actions',runId:e.GITHUB_RUN_ID,runAttempt:e.GITHUB_RUN_ATTEMPT,workflow:e.GITHUB_WORKFLOW,job:e.GITHUB_JOB,ref:e.GITHUB_REF,sha:e.GITHUB_SHA,
    url:`${e.GITHUB_SERVER_URL}/${e.GITHUB_REPOSITORY}/actions/runs/${e.GITHUB_RUN_ID}`};
}

function run(gate){
  const spec=GATES[gate];if(!spec)throw Error('Gate desconhecido: '+gate+' (use '+Object.keys(GATES).join(', ')+')');
  const dirty=git('status','--porcelain').split('\n').filter(l=>l&&!/evidence\/gate-/.test(l)).length>0;
  const [cmd,...args]=spec.command();const startedAt=new Date().toISOString();
  const r=spawnSync(cmd,args,{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024});
  const log=(r.stdout??'')+(r.stderr??'');const summary=spec.summarize(r.stdout??'');
  const ci=ciBlock();
  const ev={schema:1,gate,result:r.status===0&&summary.fail===0?'pass':'fail',summary,command:['node',...args.slice(0,2),...(args.length>2?['…']:[])],
    commit:git('rev-parse','HEAD'),dirty,node:process.version,platform:process.platform,arch:process.arch,startedAt,finishedAt:new Date().toISOString(),
    environmentLabel:ci?`GitHub Actions ${process.env.RUNNER_OS??''} (runner hospedado)`.trim():'execução local do mantenedor',
    logSha256:createHash('sha256').update(log).digest('hex'),ci};
  mkdirSync(join(root,'evidence'),{recursive:true});
  writeFileSync(join(root,`evidence/gate-${gate}.json`),JSON.stringify(ev,null,2)+'\n');
  console.log(JSON.stringify({gate,result:ev.result,summary,commit:ev.commit.slice(0,7),dirty}));
  if(ev.result!=='pass')process.exitCode=1;
}

function verify(){
  const readiness=JSON.parse(readFileSync(join(root,'readiness.json'),'utf8'));const ctx=gitContext();let bad=0;
  for(const [name,gate] of Object.entries(readiness.gates).filter(([,g])=>g.requires)){
    const f=join(root,gate.evidenceFile??'');const ev=existsSync(f)?JSON.parse(readFileSync(f,'utf8')):null;
    const why=verifyEvidence(ev,name,gate.requires,ctx);if(why.length)bad++;
    console.log((why.length?'✗ ':'✓ ')+name+(why.length?': '+why.join('; '):''));
  }
  if(bad)process.exitCode=1;
}

// Rodado pelo mantenedor: baixa a evidência gerada por um run do CI na main, depois de conferir o run no GitHub.
function collect(runId){
  if(!/^\d+$/.test(runId??''))throw Error('Informe o id numérico do run');
  const meta=JSON.parse(execFileSync('gh',['api',`repos/ptkthg/intermesh/actions/runs/${runId}`],{encoding:'utf8'}));
  if(meta.conclusion!=='success'||meta.event!=='push'||meta.head_branch!=='main')throw Error(`Run ${runId} não é um push bem-sucedido na main`);
  const tmp=mkdtempSync(join(tmpdir(),'readiness-'));
  execFileSync('gh',['run','download',runId,'--repo','ptkthg/intermesh','-D',tmp,'--pattern','gate-evidence'],{stdio:'inherit'});
  const files=[];(function walk(d){for(const e of readdirSync(d,{withFileTypes:true})){const p=join(d,e.name);if(e.isDirectory())walk(p);else if(/^gate-.*\.json$/.test(e.name))files.push(p);}})(tmp);
  if(!files.length)throw Error('Nenhuma evidência no artefato');
  for(const f of files){const ev=JSON.parse(readFileSync(f,'utf8'));
    if(ev.commit!==meta.head_sha||ev.ci?.runId!==String(runId))throw Error(f+': commit ou run não bate com o run do GitHub');
    copyFileSync(f,join(root,'evidence',f.split(/[\\/]/).pop()));console.log('coletado',f.split(/[\\/]/).pop());}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,arg]=process.argv.slice(2);
  if(cmd==='run')run(arg);else if(cmd==='verify')verify();else if(cmd==='collect')collect(arg);
  else{console.error('Uso: node scripts/readiness.mjs run <gate> | verify | collect <runId>');process.exitCode=2;}
}
