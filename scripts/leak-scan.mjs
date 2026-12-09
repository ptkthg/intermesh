// Scanner anti-vazamento sem dependências. Uso: node scripts/leak-scan.mjs <pasta> [--history]
// Imprime arquivo:linha:regra (valor mascarado). exit 1 se houver achados. Linha com "leak-scan:allow" é ignorada.
import {readdir,readFile,stat} from 'node:fs/promises';import {join,relative,resolve,sep} from 'node:path';
import {execFileSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const j=(...p)=>new RegExp(p.join(''),'i');
export const RULES=[
 ['aws-access-key',/\bAKIA[0-9A-Z]{16}\b/],['github-token',/\bgh[pousr]_[A-Za-z0-9]{30,}\b/],['github-pat',/\bgithub_pat_[A-Za-z0-9_]{30,}\b/],
 ['llm-api-key',/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/],['slack-token',/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],['google-api-key',/\bAIza[0-9A-Za-z_-]{35}\b/],
 ['jwt',/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/],['private-key',/-----BEGIN [A-Z ]*PRIVATE KEY-----/],
 ['credential-assignment',/\b(?:token|secret|passw(?:or)?d|api[_-]?key|authorization)\b["']?\s*[:=]\s*["'][A-Za-z0-9+\/=_-]{24,}["']/i],
 ['long-hex-secret',/\b(?!sha512-)[0-9a-f]{48,}\b/],
 ['personal-user-name',j('pt','kam|pt','kcore')],['personal-email',/[\w.+-]+@(?:gmail|hotmail|outlook|yahoo|proton(?:mail)?|icloud)\.[a-z]{2,}/i],
 ['personal-windows-path',/[A-Za-z]:[\\/]+(?:Users|estudos|Temp)[\\/]/i],['personal-home-path',/\/(?:home|Users)\/[a-z][\w.-]+\//i],
 ['appdata-path',/AppData[\\/]/i],['codex-sessions-path',/\.codex[\\/]sessions/i],
 ['private-ip',/\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/]
];
// Hash público (sha256/digest/checksum) não é segredo, a menos que a linha também fale de token/senha.
const HASH_LINE=/sha-?256|digest|checksum/i,SECRET_WORD=/token|secret|passw|api[_-]?key|authorization/i;
const mask=s=>s.length<=8?'****':s.slice(0,3)+'…'+s.slice(-2)+` (${s.length})`;
export function scanText(text,name='<texto>'){
 const out=[];text.split('\n').forEach((line,i)=>{if(line.includes('leak-scan:allow'))return;for(const [rule,re] of RULES){const m=re.exec(line);if(!m)continue;if(rule==='long-hex-secret'&&HASH_LINE.test(line)&&!SECRET_WORD.test(line))continue;out.push({file:name,line:i+1,rule,sample:mask(m[0])});}});return out;
}
const SKIP_DIRS=new Set(['.git','node_modules']);const SELF=['scripts/leak-scan.mjs','test/leakscan.test.mjs'];
async function* walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){if(SKIP_DIRS.has(e.name))continue;const p=join(dir,e.name);if(e.isDirectory())yield* walk(p);else yield p;}}
export async function scanTree(root){
 const findings=[],skipped=[];
 for await(const file of walk(root)){
  const rel=relative(root,file).split(sep).join('/');if(SELF.includes(rel))continue;
  const info=await stat(file);if(info.size>3_000_000){skipped.push(rel+' (grande)');continue;}
  const buf=await readFile(file);if(buf.includes(0)){skipped.push(rel+' (binário)');continue;}
  findings.push(...scanText(buf.toString('utf8'),rel));
 }
 return {findings,skipped};
}
export function scanHistory(root){
 const log=execFileSync('git',['log','--all','-p','--no-color','--format=COMMIT %H%nAUTHOR %an <%ae>%nSUBJECT %s'],{cwd:root,encoding:'utf8',maxBuffer:512*1024*1024});
 const findings=[];let commit='?';
 log.split('\n').forEach(line=>{if(line.startsWith('COMMIT '))commit=line.slice(7,15);
  if(line.startsWith('AUTHOR ')||line.startsWith('SUBJECT ')||(line.startsWith('+')&&!line.startsWith('+++')))findings.push(...scanText(line,'commit '+commit).map(f=>({...f,line:0})));});
 return findings;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const root=resolve(process.argv[2]??'.');const {findings,skipped}=await scanTree(root);
 const hist=process.argv.includes('--history')?scanHistory(root):[];const all=[...findings,...hist];
 for(const f of all)console.log(`${f.file}:${f.line}: ${f.rule} ${f.sample}`);
 console.log(JSON.stringify({root:'<raiz>',arquivosIgnorados:skipped.length,achados:all.length,historico:process.argv.includes('--history')}));
 process.exitCode=all.length?1:0;
}
