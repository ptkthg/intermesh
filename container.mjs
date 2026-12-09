import {spawn,execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID} from 'node:crypto';
const exec=promisify(execFile);
export async function containerAdapter(options){
 if(!/^.+@sha256:[a-f0-9]{64}$/.test(options.image??''))throw Error('Isolation requires an immutable image digest');
 await exec('docker',['info','--format','{{.ServerVersion}}'],{timeout:10000,windowsHide:true});
 await exec('docker',['image','inspect',options.image],{timeout:10000,windowsHide:true});
 return (task,control)=>new Promise((ok,fail)=>{
  const name='intermesh-'+randomUUID();
  const args=['run','--rm','--pull=never','--name',name,'--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=64','--memory=256m','--cpus=1','--user=65534:65534','--tmpfs','/tmp:rw,noexec,nosuid,size=16m','-i',options.image,...(options.args??[])];
  const child=spawn('docker',args,{windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});let output='',size=0,done=false;
  control?.track?.(child);
  const finish=async(error)=>{if(done)return;done=true;clearTimeout(timer);try{await exec('docker',['rm','-f',name],{timeout:10000,windowsHide:true});}catch{}error?fail(error):ok(output);};
  const timer=setTimeout(()=>{child.kill();finish(Error('Container timeout'));},options.timeoutMs??60000);
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{size+=chunk.length;if(size>1048576){child.kill();finish(Error('Container output limit'));}else if(stream===child.stdout)output+=chunk;});
  child.on('error',finish);child.on('close',code=>finish(code===0?null:Error(`Container exit ${code}`)));child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({id:task.id,prompt:task.prompt,context:task.context})+'\n');
 });
}
