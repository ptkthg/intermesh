import {request as httpsRequest} from 'node:https';
import {readFileSync} from 'node:fs';
export function tlsOptions(tls){const options={};for(const key of ['ca','cert','key']){if(tls[key])options[key]=tls[key];else if(tls[key+'File'])options[key]=readFileSync(tls[key+'File']);}return options;}
export async function readJsonLimited(body,limit=1048576){const chunks=[];let size=0;for await(const chunk of body){const buffer=Buffer.from(chunk);size+=buffer.length;if(size>limit)throw Error('Response limit');chunks.push(buffer);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
export function secureRequest(url,peer,headers,body){return new Promise((resolve,reject)=>{
 const req=httpsRequest(url,{...tlsOptions(peer.tls),rejectUnauthorized:true,minVersion:'TLSv1.2',method:body?'POST':'GET',headers,signal:AbortSignal.timeout(10000)},res=>{
  if(res.statusCode<200||res.statusCode>=300){res.resume();reject(Error(`Peer HTTP ${res.statusCode}`));return;}
  const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>1048576){res.destroy(Error('Response limit'));return;}chunks.push(chunk);});res.on('error',reject);res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch(error){reject(error);}});
 });req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
});}
