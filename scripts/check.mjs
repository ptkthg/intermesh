import {readdir} from 'node:fs/promises';import {execFileSync} from 'node:child_process';
for(const dir of ['.','connectors','scripts'])for(const f of await readdir(dir))if(f.endsWith('.mjs'))execFileSync(process.execPath,['--check',dir+'/'+f],{stdio:'inherit'});
