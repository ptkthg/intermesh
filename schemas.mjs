const s={type:'string',minLength:1},n={type:'integer',minimum:0};
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const array=items=>({type:'array',items,minItems:1,maxItems:32});
export const schemas={
 discover:object({}),discover_local:object({}),
 delegate:object({peer:s,adapter:s,prompt:s,context:s,key:s},['peer','adapter','prompt']),task:object({peer:s,id:s},['peer','id']),
 negotiate:object({context:s,tasks:array(object({prompt:s,capability:s},['prompt','capability']))},['tasks']),
 cross_review:object({context:s,diff:s,reviewers:array(object({peer:s,adapter:s},['peer','adapter']))},['diff','reviewers']),
 message:object({gateway:s,peer:s,context:s,text:s},['gateway','peer','context','text']),
 memory:object({peer:s,context:s,key:s,value:s,version:n},['peer','context','key','value','version']),
 git:object({operation:{enum:['create','status','diff','commit','merge']},id:s,message:s,files:array(s),ref:s},['operation','id']),
 workflow:object({peer:s,operation:{enum:['create','status','record']},id:s,goal:s,maxCorrections:n,stage:s,evidence:object({artifact:s,taskId:s,verdict:{enum:['pass','fail','needs-correction']},reasons:array(s),evidence:array(s)})},['peer','operation','id'])
};
function check(schema,value,path){if(schema.enum&&!schema.enum.includes(value))throw Error(path+' invalid enum');if(schema.type==='object'){if(!value||typeof value!=='object'||Array.isArray(value))throw Error(path+' must be object');for(const k of schema.required)if(value[k]===undefined)throw Error(path+'.'+k+' required');for(const [k,v] of Object.entries(value)){if(!Object.hasOwn(schema.properties,k))throw Error(path+'.'+k+' unknown');check(schema.properties[k],v,path+'.'+k);}}if(schema.type==='string'&&(typeof value!=='string'||!value.length||value.length>32000))throw Error(path+' invalid string');if(schema.type==='integer'&&(!Number.isSafeInteger(value)||value<0))throw Error(path+' invalid integer');if(schema.type==='array'){if(!Array.isArray(value)||value.length<schema.minItems||value.length>schema.maxItems)throw Error(path+' invalid array');value.forEach((v,i)=>check(schema.items,v,path+'['+i+']'));}}
export function validateArguments(name,args){const schema=schemas[name];if(!schema)throw Error('Unknown tool');check(schema,args,name);if(name==='git'&&args.operation==='commit'&&(!args.message||!args.files))throw Error('message and files required');if(name==='git'&&args.operation==='merge'&&!args.ref)throw Error('ref required');if(name==='workflow'&&args.operation==='create'&&!args.goal)throw Error('goal required');if(name==='workflow'&&args.operation==='record'&&(!args.stage||!args.evidence))throw Error('stage and evidence required');}
