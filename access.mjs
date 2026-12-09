export function validateRateLimit({requests=120,windowMs=60000}={}){if(!Number.isSafeInteger(requests)||requests<1||!Number.isSafeInteger(windowMs)||windowMs<1)throw Error('Invalid rate limit');return{requests,windowMs};}
export class RateLimiter{
 constructor(config){const{requests,windowMs}=validateRateLimit(config);this.limit=requests;this.window=windowMs;this.buckets=new Map();}
 allow(id){const now=Date.now();let bucket=this.buckets.get(id);if(!bucket||bucket.until<=now){bucket={count:0,until:now+this.window};this.buckets.set(id,bucket);}return ++bucket.count<=this.limit;}
}
export function allowedContext(identity,context){return !identity.contexts||identity.contexts.includes(context);}
export function scopedRequest(identity,route,method,body,store){
 if(!identity.contexts)return true;
 if(method==='GET'){
  if(['/health','/.well-known/agent-card.json'].includes(route.pathname))return true;
  if(route.pathname.startsWith('/tasks/'))return allowedContext(identity,store.get(route.pathname.slice(7))?.context);
  if(['/memory','/memory/history','/memory/search','/messages'].includes(route.pathname))return allowedContext(identity,route.searchParams.get('context'));
  return false;
 }
 if(route.pathname==='/a2a'){
  if(body.method==='tasks/get')return allowedContext(identity,store.get(body.params?.id)?.context);
  return body.method==='message/send'&&allowedContext(identity,body.params?.message?.contextId);
 }
 if(route.pathname==='/proposals/accept'){const proposal=store.db.prepare('SELECT context FROM proposals WHERE id=?').get(body.id);return allowedContext(identity,proposal?.context);}
 return allowedContext(identity,body.context);
}
