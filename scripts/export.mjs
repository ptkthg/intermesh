// Exporta o InterMesh para uma pasta nova e limpa, copiando SÓ o que está na lista de permitidos.
// Uso: node scripts/export.mjs <pasta-destino>
// Só considera arquivos versionados no git (ignora .db, .pem, config.json, logs, lixo local).
import {execFileSync} from 'node:child_process';import {mkdir,copyFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');

// Lista de permitidos. Tudo que não casar aqui NÃO é exportado.
const ALLOWED=[
 /^[A-Za-z0-9._-]+\.mjs$/,                      // código do núcleo na raiz
 /^connectors\/[A-Za-z0-9._-]+$/,
 /^scripts\/[A-Za-z0-9._-]+\.mjs$/,
 /^test\/[A-Za-z0-9._-]+\.mjs$/,
 /^site\/(index\.html|style\.css)$/,
 /^evidence\/(load|package-smoke|qa-audit|site-cycle)\.json$/,
 /^(package\.json|config\.example\.json|readiness\.json|install\.sh|install\.ps1|\.gitignore|\.gitattributes)$/,
 /^(README|AUDIT|SECURITY|SECURITY-SELF-AUDIT|CONTRIBUTING|CHANGELOG|OPERATIONS|CONSTRAINTS|PRODUCTION-RUNBOOK)\.md$/,
 /^(LICENSE|NOTICE)$/
];

// CI do repositório novo (a raiz do repo novo já é o InterMesh, sem "working-directory").
export const CI=`name: CI
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  test:
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, windows-latest, macos-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: '24'
      - run: npm test
      - run: npm run check
      - run: node scripts/site-check.mjs site
      - run: node scripts/leak-scan.mjs .
`;

export function selectFiles(tracked){return tracked.filter(f=>ALLOWED.some(re=>re.test(f)));}

export async function exportTo(dest){
 const target=resolve(dest);
 const existing=await readdir(target).catch(()=>null);
 if(existing&&existing.length)throw Error('Pasta de destino não está vazia: '+target);
 const tracked=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 const files=selectFiles(tracked);
 for(const f of files){await mkdir(dirname(join(target,f)),{recursive:true});await copyFile(join(root,f),join(target,f));}
 await mkdir(join(target,'.github/workflows'),{recursive:true});
 await writeFile(join(target,'.github/workflows/ci.yml'),CI);
 return {target,files:[...files,'.github/workflows/ci.yml'],skipped:tracked.filter(f=>!files.includes(f))};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 if(!process.argv[2]){console.error('Uso: node scripts/export.mjs <pasta-destino>');process.exit(2);}
 const r=await exportTo(process.argv[2]);
 console.log(r.files.join('\n'));
 console.error(`\nCopiados: ${r.files.length}. Deixados de fora: ${r.skipped.length}`);
 console.error('Deixados de fora:\n'+r.skipped.join('\n'));
}
