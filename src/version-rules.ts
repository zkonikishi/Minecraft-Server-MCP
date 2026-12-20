import mc from 'minecraft-data';
import {getSupportedMinecraftVersions} from './protocol-compatibility.js';
import {protocolFor,resolveClientVersion,type ServerConfig} from './config.js';
import {deepFreeze} from './version-family.js';

export type Target={client?:string;server?:string;via:boolean};
export function target(config:ServerConfig,observed?:string):Target{
  const via=!!config.connectionMode&&config.connectionMode!=='native';
  const client=observed||resolveClientVersion(config);
  return {client,server:via?config.backendVersion:client,via};
}
export function families(){
  const groups:Record<string,string[]>={};
  for(const v of getSupportedMinecraftVersions()){
    const minor=v.startsWith('1.')?Number(v.split('.')[1]):0;
    const group=minor?minor<13?'1.8–1.12 / legacy IDs':minor<17?'1.13–1.16 / flattened':
      minor<20?'1.17–1.19 / modern terrain':minor===20?'1.20.x':'1.21.x':deepFreeze(v)?'26.4.x':'26.2–26.3';
    (groups[group]??=[]).push(v);
  }
  return groups;
}
export function registry(version?:string){
  if(!version||protocolFor(version)===null)throw Error('Unknown target: specify an exact Java release or --backend-version for Via');
  const data=mc(version);
  if(!data||data.version.version!==protocolFor(version))throw Error('Missing registry for '+version);
  return data;
}
export function hasBlock(version:string|undefined,value:string){
  const name=value.replace(/^minecraft:/,'').split('[')[0];
  const data=registry(version);
  if(!Object.hasOwn(data.blocksByName,name))return false;
  if(!value.includes('['))return true;
  if(!/^(?:minecraft:)?[a-z0-9_]+\[[a-z0-9_]+=[a-z0-9_]+(?:,[a-z0-9_]+=[a-z0-9_]+)*\]$/.test(value))return false;
  const seen=new Set<string>();
  return value.split('[')[1].slice(0,-1).split(',').every(pair=>{
    const [k,v]=pair.split('='),state=data.blocksByName[name].states?.find(s=>s.name===k);
    if(!state||seen.has(k))return false;
    seen.add(k);return (state.type==='bool'?['false','true']:state.values??[]).includes(v);
  });
}
export function requireBlocks(t:Target|undefined,values:Iterable<string>){
  if(!t)return;
  for(const v of new Set([t.server,t.client])){
    if(!v&&!t.via)continue;
    registry(v);
    for(const id of values)if(!hasBlock(v,id))throw Error('Unsupported block/state for '+v+': '+id);
  }
}
type Node={name:string;type:string;executable:boolean;parser?:{parser?:string};redirects?:string[];children:Node[]};
function rootOf(version?:string){
  return (registry(version) as unknown as {commands?:{root:Node}}).commands?.root;
}
const legacy=new Set('help list say tell msg w me seed time weather gamemode tp spawnpoint difficulty kill clear'.split(' '));
function knownRoot(v:string,name:string){
  const root=rootOf(v);
  return root?root.children.some(n=>n.name===name):legacy.has(name);
}
// Bound the walk to a single vanilla command. Validate literals and resource
// arguments, including /execute ... run; never run anything to test syntax.
export function commandIssue(v:string|undefined,raw:string):string|null{
  if(!v||protocolFor(v)===null)return 'missing server version';
  if(raw.length>4096||/[\r\n\0]/.test(raw))return 'invalid command line';
  const tokens=raw.trim().replace(/^\//,'').split(/\s+/);
  const root=rootOf(v);
  let node=root;
  for(let i=0;i<tokens.length;i++){
    const word=tokens[i];
    if(node===root){
      const name=word.replace(/^minecraft:/,'');
      if(!knownRoot(v,name))return 'unsupported command /'+name;
      if(!root)return null;
      node=root.children.find(n=>n.name===name)!;
      continue;
    }
    if(!node)return 'unknown syntax';
    const found:Node|undefined=node.children.find(n=>n.type==='literal'&&n.name===word)??node.children.find(n=>n.type==='argument');
    if(!found)return 'unsupported syntax at '+word;
    const kind=found.parser?.parser?.split(':').pop();
    if(kind==='message'||kind==='component'||kind==='nbt_compound_tag')return null;
    if(kind==='block_pos'||kind==='vec3')i+=2;
    if(kind==='column_pos'||kind==='vec2'||kind==='rotation')i++;
    if(i>=tokens.length)return 'missing coordinates';
    if(kind==='block_state'||kind==='block_predicate'){
      const id=word.split('{')[0];
      if(!hasBlock(v,id))return 'unsupported block '+id;
    }
    if(kind==='resource'&&node.name==='summon'){
      const id=word.replace(/^minecraft:/,'');
      if(!Object.hasOwn(registry(v).entitiesByName,id))return 'unsupported entity '+id;
    }
    if(kind==='item_stack'||kind==='item_predicate'){
      const id=word.replace(/^minecraft:/,'').split(/[[{]/)[0];
      if(!Object.hasOwn(registry(v).itemsByName,id))return 'unsupported item '+id;
    }
    if(kind==='function'&&word.startsWith('mcp_projects:')&&!deepFreeze(v))return 'project pack requires 26.4.x';
    if(found.redirects?.length)node=root?.children.find(n=>n.name===found.redirects![0]);
    else if(found.name==='run'&&found.type==='literal'&&!found.children.length)node=root;
    else node=found;
  }
  return node?.executable?null:'incomplete or unrecognized command';
}
export function checkLine(t:Target|undefined,line:string){
  if(!t)return;
  const issue=commandIssue(t.server,line);
  if(issue)throw Error('Command blocked ('+(t.server??'unknown')+'): '+issue);
}
