export function validation(raw){
 if(typeof raw!=='string'||raw.length>32000)throw Error('Invalid verdict payload');const value=JSON.parse(raw);
 if(!value||Array.isArray(value)||Object.keys(value).some(k=>!['verdict','reasons','evidence'].includes(k))||['verdict','reasons','evidence'].some(k=>(raw.match(new RegExp('"'+k+'"\\s*:','g'))??[]).length!==1))throw Error('Ambiguous verdict');
 if(!value||!['pass','fail','needs-correction'].includes(value.verdict)||!Array.isArray(value.reasons)||!value.reasons.length||!Array.isArray(value.evidence)||!value.evidence.length||[...value.reasons,...value.evidence].some(x=>typeof x!=='string'||!x.length))throw Error('Verdict requires reasons and evidence references');return value;
}
export function plan(value,capabilities){
 if(!value||!Array.isArray(value.tasks)||!value.tasks.length||value.tasks.length>32)throw Error('Plan requires 1..32 tasks');const ids=new Map();
 for(const task of value.tasks){if(typeof task.id!=='string'||!/^[a-z0-9_-]{1,64}$/i.test(task.id)||ids.has(task.id))throw Error('Invalid task identity');if(!capabilities.includes(task.capability))throw Error('Unauthorized capability');if(typeof task.prompt!=='string'||!task.prompt.trim()||task.prompt.length>16000||!Array.isArray(task.dependsOn))throw Error('Invalid task');ids.set(task.id,task);}
 const visited=new Set(),visiting=new Set();const visit=id=>{if(visited.has(id))return;if(visiting.has(id))throw Error('Dependency cycle');const task=ids.get(id);if(!task)throw Error('Unknown dependency');visiting.add(id);for(const dep of task.dependsOn)visit(dep);visiting.delete(id);visited.add(id);};for(const id of ids.keys())visit(id);return value;
}
