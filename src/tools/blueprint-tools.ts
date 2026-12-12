import { simulate,circuitSchema } from './circuit-simulator.js';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { runtimePosition } from './coordinate-utils.js';
import { importBlueprint,importSpec,type Blueprint } from './blueprint-model.js';
import { sourceOptions } from './build-sources.js';
import type { Point } from './structure-reader.js';

const coord=z.number().int().min(-29999980).max(29999980);
const ref=z.string().regex(/^[a-f0-9]{64}$/);
const layer=z.number().int().min(0).max(127);
export const siteSchema=z.object({
  blueprintId:ref,x:coord,y:z.number().int().min(-64).max(319),z:coord,
  layer:layer.optional().describe('Relative Y; otherwise the lowest unfinished layer')
}).strict();
export const batchSchema=siteSchema.extend({
  orderId:z.string().uuid().optional().describe('Optional leased work order for this exact site'),
  reserve:z.number().int().min(0).max(4096).default(0),
  maxBlocks:z.number().int().min(1).max(4).default(4),
  sources:sourceOptions.optional()
});
const page=z.object({blueprintId:ref,layer:layer.optional(),offset:z.number().int().min(0).max(8192).default(0)}).strict();

export function registerBlueprintLibrary(factory:ToolFactory){
  const designs=new Map<string,Blueprint>();
  const find=(key:string)=>{
    const result=designs.get(key);
    if(!result)throw Error('Re-import the same blueprint and transforms first');
    return result;
  };
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  factory.registerTool('simulate-circuit','Offline digital design: 1–8 inputs A–H, 1–8 formulas with NOT/AND/XOR/OR. Truth table or discrete input sequence. Pulses, toggles and counters use rising edges. Reset dominates. Not a game physics simulation.',
    circuitSchema.shape,async input=>reply(simulate(input)),()=>true);
  factory.registerTool('import-blueprint','Offline: choose one house/Chinese brief, AND/OR/smelter machine, drawing, sparse parts, project, or .litematic/.schem/.nbt/.json from MCP_BLUEPRINT_DIR. Returns an ID, dimensions and block counts. No writes.',
    importSpec.shape,async input=>{
      const bp=importBlueprint(input,process.env.MCP_BLUEPRINT_DIR);
      if(!designs.has(bp.blueprintId)&&designs.size===8)designs.delete(designs.keys().next().value!);
      designs.set(bp.blueprintId,bp);
      const {cells,...summary}=bp;
      return reply({...summary,sample:cells.slice(0,4),next:'inspect-blueprint'});
    },()=>true);
  factory.registerTool('read-blueprint','Offline: read 64 transformed relative blocks, optional zero-based layer. Dot/air never clears a block.',
    page.shape,async input=>{
      const {blueprintId,layer,offset}=page.parse(input);
      const bp=find(blueprintId);
      if(layer!==undefined&&layer>=bp.size.y)throw Error('Layer outside blueprint');
      const parts=bp.cells.filter(p=>layer===undefined||p.y===layer);
      return reply({blueprintId,layer,offset,total:parts.length,next:offset+64<parts.length?offset+64:null,
        parts:parts.slice(offset,offset+64).map(({x,y,z,block})=>({x,y,z,block}))});
    },()=>true);
  return find;
}

const empty=new Set(['air','void_air','cave_air']);
const at=(bot:Bot,point:Point)=>bot.blockAt(runtimePosition(point),false);
function stances(bot:Bot,bp:Blueprint,origin:Point,p:Point){
  const choices:Point[]=[];
  for(let x=p.x-3;x<=p.x+3;x++)for(let z=p.z-3;z<=p.z+3;z++){
    if(x>=origin.x&&x<origin.x+bp.size.x&&z>=origin.z&&z<origin.z+bp.size.z)continue;
    for(let y=p.y;y>=p.y-2;y--){
      if(Math.hypot(x-p.x,z-p.z,y+1.62-p.y)>3.9)continue;
      const base=at(bot,{x,y:y-1,z});
      if(!base||!['stone','grass_block','dirt','cobblestone','stone_bricks','oak_planks','spruce_planks','smooth_stone','bedrock'].includes(base.name))continue;
      if([y,y+1].every(h=>empty.has(at(bot,{x,y:h,z})?.name??'')))choices.push({x,y,z});
    }
  }
  const dist=(q:Point)=>bot.entity.position.distanceTo(runtimePosition(q).offset(.5,0,.5));
  return choices.sort((a,b)=>dist(a)-dist(b)).slice(0,3);
}
export function scanBlueprint(bot:Bot,bp:Blueprint,spec:z.infer<typeof siteSchema>,allowed:ReadonlySet<string>){
  if(bot.version!=='26.4'||Number(bot.protocolVersion)!==778||bot.game.dimension!=='overworld'||bot.game.gameMode!=='survival')
    throw Error('Requires a 26.4 overworld survival player');
  const {x,y,z,layer,blueprintId}=spec;
  if(blueprintId!==bp.blueprintId)throw Error('Blueprint changed');
  if(y+bp.size.y>320||x+bp.size.x>29999981||z+bp.size.z>29999981)throw Error('Blueprint exceeds world bounds');
  if(layer!==undefined&&layer>=bp.size.y)throw Error('Layer outside blueprint');
  const pending:{point:Point;block:string;layer:number}[]=[];
  const conflicts=[];
  const need=new Map<string,number>();
  let matched=0;
  for(const p of bp.cells){
    const point={x:p.x+x,y:p.y+y,z:p.z+z};
    const b=at(bot,point);
    if(b?.name===p.name){
      const props=Object.keys(p.props).length?b.getProperties():{};
      if(Object.entries(p.props).every(([k,v])=>String(Reflect.get(props,k))===v)){matched++;continue;}
      conflicts.push({point,expected:p.block,actual:b.name,props,reason:'state_mismatch'});
    }else if(!b||!empty.has(b.name)){
      conflicts.push({point,expected:p.block,actual:b?.name??'unloaded',reason:b?'occupied':'unloaded'});
    }else{
      pending.push({point,block:p.block,layer:p.y});
      if(allowed.has(p.block))need.set(p.name,(need.get(p.name)??0)+1);
    }
  }
  const active=layer??pending[0]?.layer;
  const cells=pending.filter(c=>c.layer===active);
  const manual=pending.filter(c=>!allowed.has(c.block));
  const inventory=bot.inventory.items();
  const supplies=[...need].map(([name,required])=>{
    const available=inventory.filter(s=>s.name===name).reduce((n,s)=>n+s.count,0);
    return {name,required,available,missing:Math.max(0,required-available)};
  });
  const candidate=cells.find(c=>allowed.has(c.block));
  const report={blueprintId,origin:{x,y,z},size:bp.size,layer:active,parts:bp.blocks,matched,
    remaining:bp.blocks-matched,inPhase:cells.length,conflictCount:conflicts.length,conflicts:conflicts.slice(0,8),
    manualCount:manual.length,manual:manual.slice(0,8),supplies,
    stanceHints:candidate?stances(bot,bp,{x,y,z},candidate.point):[]};
  return {cells,report};
}
