import {readFile} from 'node:fs/promises';
import {dirname,resolve,isAbsolute} from 'node:path';

const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

// Carrega config.json resolvendo caminhos relativos a partir da pasta do próprio arquivo
// (e não do diretório corrente), para que MCP/CLI funcionem de qualquer cwd.
export async function loadConfig(file){
  const base=dirname(resolve(file));
  let config;
  try{config=JSON.parse(await readFile(file,'utf8'));}
  catch(error){if(error instanceof SyntaxError)throw Error('Configuration is not valid JSON');throw error;}
  if(!isObject(config))throw Error('Configuration must be a JSON object');
  for(const key of ['adapters','peers']){
    if(config[key]!==undefined&&!isObject(config[key]))throw Error(`Configuration "${key}" must be an object`);
    for(const [name,item] of Object.entries(config[key]??{}))if(!isObject(item))throw Error(`Configuration ${key}.${name} must be an object`);
  }
  for(const key of ['git','tls']){
    if(config[key]!==undefined&&!isObject(config[key]))throw Error(`Configuration "${key}" must be an object`);
  }
  const path=p=>{
    if(typeof p!=='string'||!p)throw Error('Configuration path must be a non-empty string');
    return isAbsolute(p)?p:resolve(base,p);
  };
  if(config.database!==undefined&&typeof config.database!=='string')throw Error('Configuration "database" must be a string');
  config.database=config.database===':memory:'?config.database:path(config.database??'intermesh.db');
  for(const adapter of Object.values(config.adapters??{})){
    if(adapter.path!==undefined)adapter.path=path(adapter.path);
    adapter.cwd=path(adapter.cwd??'.');
    if(typeof adapter.command==='string'&&(adapter.command.includes('/')||adapter.command.includes('\\')))adapter.command=path(adapter.command);
  }
  if(config.git){config.git.repo=path(config.git.repo);config.git.root=path(config.git.root);}
  for(const tls of [config.tls,...Object.values(config.peers??{}).map(peer=>peer.tls)]){
    if(tls===undefined)continue;
    if(!isObject(tls))throw Error('Configuration tls must be an object');
    for(const key of ['caFile','certFile','keyFile'])if(tls[key]!==undefined)tls[key]=path(tls[key]);
  }
  return config;
}
