import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {execFileSync} from 'node:child_process';import {serve,request} from '../core.mjs';
test('real TLS handshake requires trusted client certificate',async()=>{
 const root=await mkdtemp(join(tmpdir(),'mesh-tls-')),openssl=process.platform==='win32'?'C:/Program Files/Git/usr/bin/openssl.exe':'openssl';
 execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout','key.pem','-out','cert.pem','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost'],{cwd:root,stdio:'ignore'});
 const tls={key:await readFile(join(root,'key.pem')),cert:await readFile(join(root,'cert.pem')),ca:await readFile(join(root,'cert.pem'))};process.env.TLS_TEST='t'.repeat(40);
 const s=await serve({port:0,database:':memory:',tokenEnv:'TLS_TEST',tls});const peer={url:`https://127.0.0.1:${s.server.address().port}`,tokenEnv:'TLS_TEST',tls};
 try{assert.equal((await request(peer,'/health')).status,'ok');const card=await request(peer,'/.well-known/agent-card.json');assert.ok(card.url.startsWith(`https://127.0.0.1:${s.server.address().port}/`),'agent card must announce the TLS scheme');await assert.rejects(request({...peer,tls:{ca:tls.ca}},'/health'));}finally{await s.close();}
});
