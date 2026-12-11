// Recalcula cada gate a partir da evidência verificável. O campo 'status' escrito à mão NUNCA aprova nada.
// Uso: node release-check.mjs [--allow-unaudited]   (--allow-unaudited ignora só o gate security-review e rotula o resultado)
import {readFile} from 'node:fs/promises';import {existsSync,readFileSync} from 'node:fs';
import {verifyEvidence,gitContext} from './scripts/readiness.mjs';
const readiness=JSON.parse(await readFile(new URL('./readiness.json',import.meta.url),'utf8'));
const allowUnaudited=process.argv.includes('--allow-unaudited');const ctx=gitContext();
const gates=Object.entries(readiness.gates).map(([name,gate])=>{
  let reasons;
  if(gate.requires&&gate.evidenceFile){const file=new URL('./'+gate.evidenceFile,import.meta.url);reasons=verifyEvidence(existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null,name,gate.requires,ctx);}
  else reasons=[gate.reason??'sem evidência verificável (status declarado: '+gate.status+')'];
  return {name,approved:reasons.length===0,declared:gate.status,reasons};
});
const blocking=gates.filter(g=>!g.approved&&!(allowUnaudited&&g.name==='security-review'));
console.log(JSON.stringify({ready:blocking.length===0,label:blocking.length===0&&allowUnaudited?'beta sem auditoria externa':undefined,blocking,approved:gates.filter(g=>g.approved).map(g=>g.name)},null,2));
if(blocking.length)process.exitCode=1;
