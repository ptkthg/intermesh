import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,realpath,lstat} from 'node:fs/promises';
import {resolve,relative,isAbsolute,dirname,basename} from 'node:path';
const exec=promisify(execFile);
const name=value=>{if(typeof value!=='string'||! /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value))throw Error('Invalid workspace name');return value;};
export class GitWorkspace{
 constructor({repo,root,allowWrite=false}){this.repo=resolve(repo);this.root=resolve(root);this.allowWrite=allowWrite;}
 async run(cwd,args){return (await exec('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','protocol.ext.allow=never',...args],{cwd,timeout:30000,maxBuffer:1048576,windowsHide:true,env:{...Object.fromEntries(['PATH','Path','SystemRoot','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','LANG'].filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]])),GIT_TERMINAL_PROMPT:'0',GIT_LITERAL_PATHSPECS:'1',GIT_MERGE_AUTOEDIT:'no'}})).stdout.trim();}
 writable(){if(!this.allowWrite)throw Error('Git writes denied by policy');}
 async path(id){const path=resolve(this.root,name(id)),actual=await realpath(path),root=await realpath(this.root);const rel=relative(root,actual);if(rel.startsWith('..')||isAbsolute(rel))throw Error('Workspace escaped root');return actual;}
 async create(id){this.writable();name(id);await mkdir(this.root,{recursive:true});if((await lstat(this.root)).isSymbolicLink())throw Error('Symlink root denied');const path=resolve(this.root,id);await this.run(this.repo,['worktree','add','-b',`intermesh/${id}`,path,'HEAD']);return path;}
 async status(id){return this.run(await this.path(id),['status','--porcelain']);}
 async diff(id){return this.run(await this.path(id),['diff','--no-ext-diff','--no-textconv','HEAD','--']);}
 async commit(id,message,files){this.writable();if(typeof message!=='string'||!message.trim()||!Array.isArray(files)||!files.length)throw Error('Explicit files and message required');const cwd=await this.path(id);
  for(const file of files){if(typeof file!=='string'||isAbsolute(file)||file.split(/[\\/]/).includes('..')||file.startsWith('-'))throw Error('Invalid file scope');const target=resolve(cwd,file);let actual;try{actual=await realpath(target);if((await lstat(actual)).isDirectory())throw Error('Directories are not allowed; list files explicitly');}catch(error){if(error.code!=='ENOENT')throw error;await this.run(cwd,['ls-files','--error-unmatch','--',file]);let ancestor=dirname(target),tail=[basename(target)];for(;;){try{actual=resolve(await realpath(ancestor),...tail);break;}catch(e){if(e.code!=='ENOENT'||ancestor===dirname(ancestor))throw e;tail.unshift(basename(ancestor));ancestor=dirname(ancestor);}}}const rel=relative(cwd,actual);if(rel.startsWith('..')||isAbsolute(rel))throw Error('File escaped workspace');}
  await this.run(cwd,['add','--',...files]);await this.run(cwd,['commit','-m',message,'--only','--',...files]);return this.run(cwd,['rev-parse','HEAD']);
 }
 async merge(id,ref){this.writable();const cwd=await this.path(id);if(await this.status(id))throw Error('Workspace must be clean');const hash=await this.run(this.repo,['rev-parse','--verify',`${ref}^{commit}`]);if(!/^[0-9a-f]{40,64}$/.test(hash))throw Error('Invalid commit');
  try{await this.run(cwd,['merge','--no-edit',hash]);return {clean:true,conflicts:[]};}catch(error){const conflicts=(await this.run(cwd,['diff','--name-only','--diff-filter=U'])).split('\n').filter(Boolean);if(!conflicts.length)throw error;return {clean:false,conflicts};}
 }
}
