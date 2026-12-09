import {access,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {delimiter,join,isAbsolute,extname} from 'node:path';
export async function executable(command){
 if(typeof command!=='string')return null;
 const extensions=process.platform==='win32'?['','.exe']:[''];
 for(const dir of isAbsolute(command)?['']:(process.env.PATH??'').split(delimiter))for(const ext of extensions){const path=dir?join(dir,command+ext):command+ext;try{if(!(await stat(path)).isFile())continue;if(process.platform==='win32'&&extname(path).toLowerCase()!=='.exe')continue;await access(path,constants.X_OK);return path;}catch{}}
 return null;
}
export async function discoverLocal(config){
 const candidates=await Promise.all(['claude','codex','qwen','gemini','kimi','cursor','ollama'].map(async name=>({name,path:await executable(name),enabled:false,authentication:'not-probed'})));
 const configured=await Promise.all(Object.entries(config.adapters??{}).map(async([name,a])=>({name,kind:a.kind,enabled:true,available:a.kind==='cli'?Boolean(await executable(a.command)):a.kind==='module'?await stat(a.path).then(s=>s.isFile(),()=>false):null,capabilities:a.capabilities??['text'],authentication:'not-probed'})));
 return {candidates,configured};
}
