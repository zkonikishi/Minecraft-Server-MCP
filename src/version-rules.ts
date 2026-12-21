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
      minor<20?'1.17–1.19 / modern terrain':minor===20?'1.20.x':'1.21.x':deepFreeze(v)?'26.4.x':'26.1–26.3';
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
// Pre-Brigadier clients have a registry but no command tree. Check IDs against
// that version, never against the latest item/block names.
const legacy = new Set('help list say tell msg w me seed time weather gamemode tp spawnpoint difficulty kill clear'.split(' '));
const integer = (word: string, max: number, min = 0) => /^\d+$/.test(word) && +word >= min && +word <= max;
const decimal = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
function coordinates(words: string[], local: boolean) {
  const prefix = local && words[0]?.startsWith('^') ? '^' : '~';
  return words.length === 3 && words.every(w => w.startsWith(prefix)
    ? w.length === 1 || decimal.test(w.slice(1)) : prefix === '~' && decimal.test(w));
}
function legacyIssue(v: string, name: string, args: string[]) {
  if (legacy.has(name)) return null;
  if (name !== 'give' && name !== 'setblock') return 'unsupported command /' + name;
  const data = registry(v);
  const give = name === 'give';
  if (!give && !coordinates(args.slice(0, 3), false)) return 'invalid block coordinates';
  if (give && (!args[0] || (args[0].startsWith('@s') && Number(v.split('.')[1]) < 12))) return 'invalid player';
  const offset = give ? 1 : 3;
  const id = (args[offset] ?? '').replace(/^minecraft:/, '');
  if (!Object.hasOwn(give ? data.itemsByName : data.blocksByName, id)) {
    return 'unsupported ' + (give ? 'item ' : 'block ') + id;
  }
  const [first, second, ...extra] = args.slice(offset + 1);
  if (give) {
    if (first !== undefined && !integer(first, 64, 1)) return 'invalid item count';
    if (second !== undefined && !integer(second, 32767)) return 'invalid item data';
  } else {
    if (first !== undefined && !integer(first, 15) && first !== 'default') return 'invalid block data';
    if (second !== undefined && !['replace', 'destroy', 'keep'].includes(second)) return 'invalid setblock mode';
  }
  if (extra.length && !(extra[0].startsWith('{') && extra.at(-1)?.endsWith('}'))) return 'unexpected trailing argument';
  return null;
}

// Brigadier has several competing entity branches here. Taking only the
// first one interprets every target as the destination and loses coordinates.
function teleportIssue(args: string[]) {
  const entity = (s: string) => !!s && !/^[~^]/.test(s);
  if (args.length === 1 && entity(args[0])) return null;
  if (args.length === 2 && args.every(entity)) return null;
  const explicit = args.length !== 3;
  if (explicit && !entity(args[0])) return 'invalid teleport target';
  const start = explicit ? 1 : 0;
  if (!coordinates(args.slice(start, start + 3), true)) return 'invalid teleport coordinates';
  const tail = args.slice(start + 3);
  if (!tail.length) return null;
  if (tail[0] === 'facing') {
    if (tail[1] === 'entity') {
      if (entity(tail[2]) && (tail.length === 3 || (tail.length === 4 && ['eyes','feet'].includes(tail[3])))) return null;
    } else if (coordinates(tail.slice(1), true)) return null;
  }
  if (tail.length === 2 && tail.every(s => s === '~' || decimal.test(s.replace(/^~/, '')))) return null;
  return 'invalid teleport orientation';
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
      if (!root) return legacyIssue(v, name, tokens.slice(i + 1));
      node = root.children.find(n => n.name === name);
      if (!node) return 'unsupported command /' + name;
      // Follow root aliases too, including after /execute ... run.
      const seen = new Set<Node>();
      while (node?.redirects?.length) {
        if (seen.has(node)) return 'cyclic command alias';
        seen.add(node);
        const destination: string = node.redirects[0];
        node = root.children.find(n => n.name === destination);
      }
      if (!node) return 'unknown command alias';
      if (node.name === 'teleport') return teleportIssue(tokens.slice(i + 1));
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
