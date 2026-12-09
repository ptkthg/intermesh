import {randomUUID} from 'node:crypto';
const text=(value,max=32000)=>{if(typeof value!=='string'||!value.length||value.length>max)throw Error('Invalid text');return value;};
export function migrate(db){db.exec(`
 CREATE TABLE IF NOT EXISTS memory(context TEXT,key TEXT,value TEXT,version INTEGER,PRIMARY KEY(context,key));
 CREATE TABLE IF NOT EXISTS memory_versions(context TEXT,key TEXT,value TEXT,version INTEGER,at TEXT,PRIMARY KEY(context,key,version));
 INSERT OR IGNORE INTO memory_versions SELECT context,key,value,version,datetime('now') FROM memory;
 CREATE TRIGGER IF NOT EXISTS memory_insert_history AFTER INSERT ON memory BEGIN INSERT INTO memory_versions VALUES(NEW.context,NEW.key,NEW.value,NEW.version,datetime('now')); END;
 CREATE TRIGGER IF NOT EXISTS memory_update_history AFTER UPDATE ON memory BEGIN INSERT INTO memory_versions VALUES(NEW.context,NEW.key,NEW.value,NEW.version,datetime('now')); END;
 CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,context TEXT,sender TEXT,text TEXT,at TEXT);
 CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY,peer TEXT,payload TEXT,state TEXT DEFAULT 'pending',attempts INTEGER DEFAULT 0,available INTEGER DEFAULT 0,error TEXT);
 CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY,context TEXT,prompt TEXT,capability TEXT,assignee TEXT);
 CREATE TABLE IF NOT EXISTS revoked(tokenEnv TEXT PRIMARY KEY,at TEXT);
 `);}
export const collaboration={
 messagePage(context,after=0,limit=100){text(context,256);if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid message cursor');const items=this.db.prepare('SELECT rowid AS cursor,* FROM messages WHERE context=? AND rowid>? ORDER BY rowid LIMIT ?').all(context,after,limit);return {items,nextCursor:items.at(-1)?.cursor??after};},
 memoryHistory(context,key,after=0,limit=1000){if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid history cursor');return this.db.prepare('SELECT * FROM memory_versions WHERE context=? AND key=? AND version>? ORDER BY version LIMIT ?').all(text(context,256),text(key,256),after,limit);},
 memorySearch(context,query){return this.db.prepare('SELECT * FROM memory WHERE context=? AND instr(lower(value),lower(?))>0 LIMIT 20').all(text(context,256),text(query,256));},
 memoryGet(context,key){return this.db.prepare('SELECT * FROM memory WHERE context=? AND key=?').get(text(context,256),text(key,256));},
 memoryPut(context,key,value,version){
  text(context,256);text(key,256);text(value);if(!Number.isInteger(version)||version<0)throw Error('Invalid version');
  return this.transaction(()=>{
   const changed=version===0?this.db.prepare('INSERT OR IGNORE INTO memory VALUES(?,?,?,1)').run(context,key,value):this.db.prepare('UPDATE memory SET value=?,version=version+1 WHERE context=? AND key=? AND version=?').run(value,context,key,version);
   if(!changed.changes)throw Error('Conflict: stale memory version');this.event(context,'memory.updated');return this.memoryGet(context,key);
  });
 },
 receive(m){
  for(const k of ['id','context','sender'])text(m[k],256);text(m.text);
  return this.transaction(()=>{
   const old=this.db.prepare('SELECT * FROM messages WHERE id=?').get(m.id);
   if(old){if(['context','sender','text'].some(k=>old[k]!==m[k]))throw Error('Conflict: message replay');return old;}
   this.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?)').run(m.id,m.context,m.sender,m.text,new Date().toISOString());this.event(m.id,'message.received');return m;
  });
 },
 messages(context){return this.db.prepare('SELECT * FROM messages WHERE context=? ORDER BY rowid LIMIT 1000').all(text(context,256));},
 enqueue(peer,m){text(peer,256);text(m.context,256);text(m.text);const payload={...m,id:randomUUID()};return this.transaction(()=>{this.db.prepare('INSERT INTO outbox(id,peer,payload) VALUES(?,?,?)').run(payload.id,peer,JSON.stringify(payload));this.event(payload.id,'message.queued');return payload;});},
 propose(p){for(const k of ['id','context','capability'])text(p[k],256);text(p.prompt);return this.transaction(()=>{const old=this.db.prepare('SELECT * FROM proposals WHERE id=?').get(p.id);if(old){if(['context','prompt','capability'].some(k=>old[k]!==p[k]))throw Error('Proposal conflict');return old;}this.db.prepare('INSERT INTO proposals(id,context,prompt,capability) VALUES(?,?,?,?)').run(p.id,p.context,p.prompt,p.capability);this.event(p.id,'proposal.created');return p;});},
 accept(id,assignee){text(id,256);text(assignee,256);return this.transaction(()=>{const result=this.db.prepare('UPDATE proposals SET assignee=? WHERE id=? AND (assignee IS NULL OR assignee=?) RETURNING *').get(assignee,id,assignee);if(!result)throw Error('Proposal unavailable or assigned');this.event(id,'proposal.accepted');return result;});},
};
export async function deliver(store,peers,request){
 const rows=store.db.prepare("SELECT * FROM outbox WHERE state='pending' AND available<=? LIMIT 8").all(Date.now());
 await Promise.all(rows.map(async row=>{try{const peer=peers[row.peer];if(!peer)throw Error('Peer not authorized');await request(peer,'/messages',JSON.parse(row.payload));store.transaction(()=>{store.db.prepare("UPDATE outbox SET state='delivered',error=NULL WHERE id=?").run(row.id);store.event(row.id,'message.delivered');});}
 catch(e){const attempt=row.attempts+1;store.transaction(()=>{store.db.prepare('UPDATE outbox SET attempts=?,available=?,state=?,error=? WHERE id=?').run(attempt,Date.now()+Math.min(60000,250*2**attempt),attempt>=8?'dead':'pending',e.message,row.id);store.event(row.id,attempt>=8?'message.dead':'message.retry');});}}));
}
