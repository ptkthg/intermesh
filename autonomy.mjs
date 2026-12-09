import {validation} from './decisions.mjs';
import {createHash} from 'node:crypto';
export class Workflow{
 constructor(store,{verificationAdapters=[]}={}){this.store=store;this.verificationAdapters=verificationAdapters;store.db.exec(`CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY,goal TEXT,stage TEXT,revision INTEGER,corrections INTEGER,maxCorrections INTEGER);CREATE TABLE IF NOT EXISTS decisions(workflow TEXT,revision INTEGER,stage TEXT,evidence TEXT,at TEXT,PRIMARY KEY(workflow,revision));`);}
 create(id,{goal,maxCorrections=2}){if(typeof id!=='string'||!id.length||id.length>128||typeof goal!=='string'||!goal.length||goal.length>16000||!Number.isInteger(maxCorrections)||maxCorrections<0||maxCorrections>5)throw Error('Invalid workflow');this.store.db.prepare("INSERT INTO workflows VALUES(?,?,'plan',0,0,?)").run(id,goal,maxCorrections);return this.current(id);}
 current(id){return this.store.db.prepare('SELECT * FROM workflows WHERE id=?').get(id);}
 stageKey(id){const w=this.current(id);if(!w)throw Error('Workflow missing');return `${id}:${w.revision}:${w.stage}`;}
 record(id,stage,evidence){return this.store.transaction(()=>{
  const w=this.current(id);if(!w||w.stage!==stage||['completed','failed'].includes(stage))throw Error('Unexpected workflow stage');
  let next,corrections=w.corrections;
  if(stage==='validate'){
   const verdict=validation(JSON.stringify(evidence));
   if(verdict.verdict==='pass'){
    const latest=this.store.db.prepare("SELECT evidence FROM decisions WHERE workflow=? AND stage IN ('implement','correct') ORDER BY revision DESC LIMIT 1").get(id);
    const artifactHash=latest?createHash('sha256').update(JSON.parse(latest.evidence).artifact).digest('hex'):null;
    for(const reference of verdict.evidence){const [taskId,digest,...extra]=reference.split(':');const task=this.store.get(taskId);if(extra.length||!task||task.context!==id||task.state!=='completed'||!this.verificationAdapters.includes(task.adapter)||createHash('sha256').update(task.result??'').digest('hex')!==digest)throw Error('Unverified evidence');let report;try{report=JSON.parse(task.result);}catch{throw Error('Invalid verification evidence report');}if(!artifactHash||report.passed!==true||report.artifactSha256!==artifactHash)throw Error('Verification evidence does not match current artifact');}
   }
   if(verdict.verdict==='pass')next='completed';
   else if(verdict.verdict==='needs-correction'&&corrections<w.maxCorrections){next='correct';corrections++;}else next='failed';
  }else{
   if(typeof evidence?.artifact!=='string'||!evidence.artifact.length||evidence.artifact.length>32000||typeof evidence.taskId!=='string'||!evidence.taskId)throw Error('Stage requires artifact and task evidence');
   const task=this.store.get(evidence.taskId);if(!task||task.context!==id||task.state!=='completed'||task.result!==evidence.artifact)throw Error('Unverified stage evidence');
   next={plan:'implement',implement:'review',review:'validate',correct:'validate'}[stage];if(!next)throw Error('Invalid stage');
  }
  this.store.db.prepare('INSERT INTO decisions VALUES(?,?,?,?,?)').run(id,w.revision,stage,JSON.stringify(evidence),new Date().toISOString());
  this.store.db.prepare('UPDATE workflows SET stage=?,revision=revision+1,corrections=? WHERE id=?').run(next,corrections,id);this.store.event(id,'workflow.'+next);return this.current(id);
 });}
}
// The caller supplies authorized transport and independent test verification.
// No LLM verdict alone is treated as proof that tests actually ran.
export async function runWorkflow(workflow,id,{execute,verify}){
 while(true){const state=workflow.current(id);if(!state)throw Error('Workflow missing');if(['completed','failed'].includes(state.stage))return state;
  const history=workflow.store.db.prepare('SELECT stage,evidence FROM decisions WHERE workflow=? ORDER BY revision').all(id);
  const result=await execute({stage:state.stage,key:workflow.stageKey(id),goal:state.goal,history});
  if(state.stage==='validate'){const decision=validation(result.artifact);if(decision.verdict==='pass'&&!await verify(decision.evidence))throw Error('Validation evidence not independently verified');workflow.record(id,state.stage,decision);}
  else workflow.record(id,state.stage,result);
 }
}
