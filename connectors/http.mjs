import {readJsonLimited} from '../transport.mjs';
export async function execute(task,options){
 const url=new URL(options.url);
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw Error('Remote API requires HTTPS');
 if(!options.model)throw Error('Explicit model required');
 const token=options.tokenEnv?process.env[options.tokenEnv]:null;if(options.tokenEnv&&!token)throw Error('Missing API credential');
 const ollama=options.format==='ollama';
 const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(options.timeoutMs??60000),headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(ollama?{model:options.model,prompt:task.prompt,stream:false}:{model:options.model,messages:[{role:'user',content:task.prompt}],stream:false})});
 if(!response.ok)throw Error(`Model API HTTP ${response.status}`);
 const data=await readJsonLimited(response.body),result=ollama?data.response:data.choices?.[0]?.message?.content;
 if(typeof result!=='string')throw Error('Unsupported API response');return result;
}
