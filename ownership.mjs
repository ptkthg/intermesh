import {openSync,closeSync,unlinkSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
// Conservative crash handling: stale locks are never stolen automatically.
// This avoids PID-reuse races and concurrent recovery corrupting task ownership.
export function ownDatabase(path){
 if(path===':memory:')return ()=>{};
 const lock=resolve(path)+'.owner';let fd;
 try{fd=openSync(lock,'wx',0o600);}catch(error){if(error.code==='EEXIST')throw Error(`Database owned/locked: ${lock}; verify old process is stopped before offline recovery`);throw error;}
 try{writeFileSync(fd,JSON.stringify({pid:process.pid,started:new Date().toISOString()}));}catch(error){closeSync(fd);unlinkSync(lock);throw error;}
 return ()=>{closeSync(fd);unlinkSync(lock);};
}
