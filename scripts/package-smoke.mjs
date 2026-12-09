import {execFileSync,spawn} from 'node:child_process';import {mkdtemp,writeFile,mkdir,access} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
const root=await mkdtemp(join(tmpdir(),'intermesh-install-')),prefix=join(root,'prefix'),npmCli=process.env.npm_execpath;
if(!npmCli)throw Error('Run via npm run package:smoke');
const npm=args=>execFileSync(process.execPath,[npmCli,...args,'--cache',join(root,'cache')],{encoding:'utf8',timeout:120000});
const packed=JSON.parse(npm(['pack','--json','--ignore-scripts','--pack-destination',root]))[0];
for(const file of packed.files)if(/(^|\/)(poc|evidence|test|scripts|node_modules)(\/|$)|\.db|\.pem|\.env|HANDOFF|CONTINUATION/.test(file.path))throw Error('Unexpected package file '+file.path);
npm(['install','--global','--prefix',prefix,join(root,packed.filename),'--ignore-scripts','--no-audit','--no-fund']);
const module=join(prefix,process.platform==='win32'?'node_modules':'lib/node_modules','intermesh'),cli=join(module,'cli.mjs');
if(execFileSync(process.execPath,[cli,'--version'],{encoding:'utf8'}).trim()!=='0.1.0-alpha')throw Error('Version mismatch');
const config=join(root,'config.json'),token=randomUUID()+randomUUID();await writeFile(config,JSON.stringify({port:0,database:'state.db',tokenEnv:'INSTALL_TOKEN'}));
const child=spawn(process.execPath,[cli,'serve',config],{cwd:tmpdir(),env:{...process.env,INSTALL_TOKEN:token},stdio:['ignore','pipe','pipe'],windowsHide:true});
try{
 const port=await new Promise((ok,fail)=>{let text='';const timer=setTimeout(()=>fail(Error('Startup deadline')),15000);child.on('error',fail);child.on('exit',code=>{clearTimeout(timer);fail(Error('Early exit '+code));});child.stderr.on('data',b=>{text+=b;const m=text.match(/listening on (\d+)/);if(m){clearTimeout(timer);ok(m[1]);}});});
 const headers={authorization:'Bearer '+token,'content-type':'application/json'},url='http://127.0.0.1:'+port;
 const response=await fetch(url+'/tasks',{method:'POST',headers,body:JSON.stringify({prompt:'installed task'})});if(response.status!==202)throw Error('Submit failed');const task=await response.json();let result;
 for(let i=0;i<100;i++){result=await (await fetch(url+'/tasks/'+task.id,{headers})).json();if(result.state==='completed')break;await new Promise(r=>setTimeout(r,25));}if(result.result!=='installed task')throw Error('Execution failed');
 await access(join(root,'state.db'));
}finally{const ended=new Promise(ok=>child.once('exit',ok));child.kill();await ended;}
npm(['uninstall','--global','--prefix',prefix,'intermesh','--ignore-scripts','--no-audit','--no-fund']);
let exists=true;try{await access(cli);}catch{exists=false;}if(exists)throw Error('Uninstall left CLI installed');
await mkdir('evidence',{recursive:true});const result={at:new Date().toISOString(),platform:process.platform,node:process.version,version:packed.version,files:packed.files.map(f=>f.path),integrity:packed.integrity,install:true,execution:true,configFromOtherDirectory:true,uninstall:true};await writeFile('evidence/package-smoke.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
