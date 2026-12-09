import {readFile} from 'node:fs/promises';
const readiness=JSON.parse(await readFile(new URL('./readiness.json',import.meta.url),'utf8'));
const failed=Object.entries(readiness.gates).filter(([,gate])=>gate.status!=='approved');
console.log(JSON.stringify({ready:failed.length===0,blocking:failed.map(([name,gate])=>({name,...gate}))},null,2));
if(failed.length)process.exitCode=1;
