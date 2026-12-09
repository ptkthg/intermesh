import {test} from 'node:test';import assert from 'node:assert/strict';
import {scanText} from '../scripts/leak-scan.mjs';
const rules=t=>scanText(t).map(f=>f.rule);
test('leak-scan detecta segredos e dados pessoais (valores montados em tempo de execução)',()=>{
 const cases={'aws-access-key':'AKI'+'A'+'ABCDEFGHIJKLMNOP','github-token':'ghp'+'_'+'a'.repeat(36),'llm-api-key':'sk'+'-ant-'+'x1'.repeat(15),'jwt':'eyJ'+'hbGciOiJIUzI1'+'.eyJ'+'zdWIiOiIxMjM0'+'.abcdefghij12','private-key':'-----BEGIN '+'RSA PRIVATE KEY-----','credential-assignment':'const token = "'+'Ab1'.repeat(10)+'"','long-hex-secret':'e'.repeat(64),'personal-user-name':'/c/Users/'+'pt'+'kam/x','personal-email':'fulano'+'@'+'gmail.com','personal-windows-path':'C:'+'\\Users\\x','appdata-path':'Local/App'+'Data/x'.replace('/','\\'),'private-ip':'host 172.'+'23.208.1','slack-token':'xox'+'b-1234567890-abcdef'};
 for(const [rule,text] of Object.entries(cases))assert.ok(rules(text).includes(rule),rule+' deveria ser detectada');
});
test('leak-scan não acusa texto legítimo e respeita leak-scan:allow',()=>{
 for(const ok of ['const token = process.env.INTERMESH_TOKEN;','127.0.0.1 e ::1','https://github.com/ptkthg/intermesh','sha512-OaBH3+AVEBP9epo9oyK7sdtzZeeh/2FyJEMd53QflEVF3ImWRBVC3aY2xQRLHIF+5VMtXj2idz51E2/QgtpA4Q==','Authorization: Bearer ${token}'])assert.deepEqual(rules(ok),[],ok);
 assert.deepEqual(rules('172.'+'23.208.1 // leak-scan:allow'),[]);
 assert.ok(!JSON.stringify(scanText('fulano'+'@gmail.com')).includes('fulano'),'amostra mascarada');
});
test('leak-scan aceita hash sha256 público mas continua pegando token hex de 64 caracteres',()=>{
 const hex='ab12'.repeat(16);
 assert.deepEqual(rules('"siteSha256": "'+hex+'"'),[]);
 assert.ok(rules('"token": "'+hex+'"').includes('long-hex-secret'));
 assert.ok(rules('INTERMESH_TOKEN='+hex).includes('long-hex-secret'));
 assert.ok(rules('sha256 token='+hex).includes('long-hex-secret'),'token na mesma linha do hash continua acusado');
});
