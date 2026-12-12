import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { runtimePosition } from './coordinate-utils.js';

type Point = { x:number; y:number; z:number };
type Tile = { name:string; boundingBox:string; shapes?: number[][] };
type Read = (at:Point)=>Tile | null;
const key = (p:Point) => [p.x,p.y,p.z].join(',');
const danger = new Set(['lava','flowing_lava','fire','soul_fire','magma_block','cactus','campfire',
  'soul_campfire','powder_snow','sweet_berry_bush','wither_rose','pointed_dripstone']);
const air = new Set(['air','cave_air','void_air']);
const water = new Set(['water','flowing_water','bubble_column']);

function column(p:Point, read:Read) {
  const base = read({...p,y:p.y-1}), feet = read(p), head = read({...p,y:p.y+1});
  let reason = 'walkable';
  if (!base || !feet || !head) reason = 'unknown';
  else if ([base,feet,head].some(b => danger.has(b.name))) reason = 'hazard';
  else if ([base,feet,head].some(b => water.has(b.name))) reason = 'water';
  else if (!air.has(feet.name) || !air.has(head.name)) reason = 'blocked';
  else if (air.has(base.name)) reason = 'drop';
  else if (base.boundingBox !== 'block' || !base.shapes?.some(shape =>
    shape.length === 6 && shape.every((v,i)=>v === (i<3 ? 0 : 1)))) reason = 'uneven';
  return {reason, blocks:[base?.name,feet?.name,head?.name]};
}

// Conservative same-level preview, not an instruction to move.
export function previewRoute(start:Point, target:Point, read:Read, radius:number) {
  if (target.y !== start.y || Math.max(Math.abs(start.x-target.x),Math.abs(start.z-target.z)) > radius)
    throw Error('Target must be on the same Y and within the preview radius');
  const todo = [start];
  const seen = new Map<string,Point|null>([[key(start),null]]);
  const blocked: {at:Point; reason:string}[] = [];
  const counts: Record<string, number> = {};
  const first = column(start,read);
  if (first.reason !== 'walkable') return {state:'invalid-start',path:[],reason:first.reason};
  for (let i=0;i<todo.length;i++) {
    const p=todo[i];
    if (key(p)===key(target)) {
      const path:Point[]=[];
      for(let q:Point|null=p;q;q=seen.get(key(q)) ?? null) path.push(q);
      return {state:'found', path:path.reverse(), steps:path.length-1, blocked, counts};
    }
    for(const [dx,dz] of [[1,0],[0,1],[-1,0],[0,-1]]) {
      const next={x:p.x+dx,y:p.y,z:p.z+dz};
      if(Math.max(Math.abs(next.x-start.x),Math.abs(next.z-start.z))>radius || seen.has(key(next))) continue;
      seen.set(key(next),p);
      const {reason}=column(next,read);
      if(reason==='walkable') todo.push(next);
      else {
        counts[reason]=(counts[reason] ?? 0)+1;
        if(blocked.length<12) blocked.push({at:next,reason});
      }
    }
  }
  return {state:'no-flat-route', path:[], blocked, counts};
}

const radius = z.number().int().min(1).max(12).default(5);
const axis = z.number().int().min(-30000000).max(30000000);
const floor = (p:Point) => ({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const readWorld = (bot:Bot):Read => p => bot.blockAt(runtimePosition(p),false);
const lifetime = 30000;

export function registerWorldTools(factory:ToolFactory,getBot:()=>Bot) {
  const snapshots = new WeakMap<Bot,{id:string; dimension:string; time:number; radius:number;
    origin:Point; tiles:Map<string,string>; entities:Map<number,string>}>();
  const isCurrent = (bot:Bot, id:string) => {
    const old = snapshots.get(bot);
    const age = old ? Date.now() - old.time : -1;
    return !!old && old.id === id && age >= 0 && age <= lifetime &&
      old.dimension === String(bot.game.dimension) && key(old.origin) === key(floor(bot.entity.position));
  };
  const watched = new WeakSet<Bot>();
  const reply = (body:Record<string,unknown>)=>({
    ...factory.createResponse(JSON.stringify(body)), structuredContent:body
  });
  factory.registerTool('preview-route','Read-only local path on solid level ground. No digging, swimming, opening doors or movement. Unknown blocks are not passable.',
    {x:axis,y:axis,z:axis,radius}, async ({x,y,z,radius:r})=>{
      const bot=getBot();
      return reply({dimension:bot.game.dimension, sampledAt:Date.now(), radius:r,
        ...previewRoute(floor(bot.entity.position),{x,y,z},readWorld(bot),r)});
    });
  factory.registerTool('observe-area','Summarize terrain and nearby entities. Supply the previous observationId within 30s for changes at the same position and radius. No PNG.',
    {radius, observationId:z.string().uuid().optional()}, async ({radius:r,observationId})=>{
      const bot=getBot();
      if(!watched.has(bot)) {
        watched.add(bot);
        for(const event of ['respawn','death','end','chunkColumnUnload'] as const) bot.on(event,()=>{ snapshots.delete(bot); });
      }
      const origin=floor(bot.entity.position);
      const time=Date.now(), dimension=String(bot.game.dimension);
      const previous=observationId ? snapshots.get(bot) : undefined;
      if(observationId && (!isCurrent(bot,observationId) || previous?.radius !== r))
        throw Error('Stale observation or changed area. Request a fresh observation.');
      const read=readWorld(bot);
      const tiles=new Map<string,string>();
      const changes:{at:Point; blocks:(string|undefined)[];reason:string}[]=[];
      const counts:Record<string,number>={};
      const examples:{at:Point;reason:string}[]=[];
      for(let i=-r;i<=r;i++) for(let j=-r;j<=r;j++) {
        const at={x:origin.x+i,y:origin.y,z:origin.z+j};
        const tile=column(at,read), signature=JSON.stringify(tile);
        tiles.set(key(at),signature);
        counts[tile.reason]=(counts[tile.reason]??0)+1;
        if(previous && previous.tiles.get(key(at))!==signature) changes.push({at,...tile});
        if(tile.reason!=='walkable' && examples.length<12) examples.push({at,reason:tile.reason});
      }
      const entities=new Map<number,string>();
      const nearby=[];
      for(const entity of Object.values(bot.entities)) {
        if(entity===bot.entity || !entity.position || bot.entity.position.distanceTo(entity.position)>r) continue;
        const entry={id:entity.id,type:entity.type,name:entity.name,at:floor(entity.position)};
        const sig=JSON.stringify(entry);
        entities.set(entity.id,sig);
        if(previous?.entities.get(entity.id)!==sig) nearby.push(entry);
        if(entities.size>=256) break;
      }
      const left=previous ? [...previous.entities.keys()].filter(id=>!entities.has(id)) : [];
      const id=randomUUID();
      snapshots.set(bot,{id,dimension,time,radius:r,origin,tiles,entities});
      return reply({observationId:id, sampledAt:time, dimension, origin, radius:r, counts, entityCount:entities.size,
        entityLimitReached:entities.size===256, truncated:changes.length>32 || nearby.length>32 || left.length>32,
        ...(previous ? {changedCells:changes.length,changes:changes.slice(0,32), changedEntities:nearby.slice(0,32),
          noLongerObserved:left.slice(0,32)} : {examples,nearby:nearby.slice(0,32)})});
    });
  return isCurrent;
}
