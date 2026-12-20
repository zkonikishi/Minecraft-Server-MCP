import {isDeepStrictEqual} from 'node:util';
import {adapt,registerAtlas} from './atlas.js';
import {requireBlocks} from '../version-rules.js';
import {deepClient} from '../version-family.js';
import { planCity,getCitySector,exportCity,citySchema,sectorSchema,cityRef,routeSchema,routeCity } from './city.js';
import { courtyard,courtyardSpec } from './courtyard.js';
import { scanRooms,scanSpec,planInteriors,batchInteriorSpec } from './room-batch.js';
import { analyzeRoom,planInterior,roomSpec,interiorSpec } from './interior.js';
import { encodeSchematic } from './schematic-writer.js';
import { dungeon,dungeonSchema,checklist,checkDungeon } from './dungeon.js';
import { facingCorrect } from './placement-rules.js';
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

// Normalized blueprints are immutable and sorted by Y/Z/X. No whole-volume filter per page.
export function pageCells(bp:Blueprint,layer:number|undefined,offset:number){
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid offset');
  if(layer!==undefined&&(!Number.isInteger(layer)||layer<0||layer>=bp.layers.length))throw Error('Invalid layer');
  const total=layer===undefined?bp.blocks:bp.layers[layer];
  let start=0;
  if(layer!==undefined)for(let i=0;i<layer;i++)start+=bp.layers[i];
  const parts=bp.cells.slice(start+offset,start+Math.min(offset+64,total)).map(({x,y,z,block})=>({x,y,z,block}));
  return {total,next:offset+64<total?offset+64:null,parts};
}

export function registerBlueprintLibrary(factory:ToolFactory,restore?:(id:string)=>Blueprint|undefined){
  const designs=new Map<string,Blueprint>();
  let dungeonInfo:object|undefined;
  const find=(key:string)=>{
    const result=designs.get(key)??restore?.(key);
    if(!result)throw Error('Re-import the same blueprint and transforms first');
    requireBlocks(factory.target?.(),new Set(result.cells.map(c=>c.block)));
    return result;
  };
  function remember(bp:Blueprint){
    requireBlocks(factory.target?.(),new Set(bp.cells.map(c=>c.block)));
    if(!designs.has(bp.blueprintId)&&designs.size===8)designs.delete(designs.keys().next().value!);
    designs.set(bp.blueprintId,bp);
    const {cells,...summary}=bp;
    return {...summary,sample:cells.slice(0,4),next:'inspect-blueprint'};
  }
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  factory.registerTool('plan-city','Offline: zone 2–8 columns by 2–8 rows into homes, markets, industry and public facilities. Optional terrain uses relative samples/heights, protected rectangles and straight rivers. Returns the road grid and non-overlapping sectors. Pass city and cityId unchanged to get-city-sector or export-city.',
    citySchema.shape,async input=>reply(planCity(input)),()=>true);
  factory.registerTool('get-city-sector','Offline: register one zero-based sector as a blueprint. Add offset to the common city X/Y/Z datum. No world writes or work orders.',
    sectorSchema.shape,async input=>{
      const {design,report}=getCitySector(input);
      return reply({...remember(design),...report});
    },()=>true);
  factory.registerTool('route-city','Offline: draw an orthogonal street-center route between two parcel frontages, relative to the northwest city origin. Terrain plans report every step. Does not move the player or inspect the world.',
    routeSchema.shape,async input=>reply(routeCity(input)),()=>true);
  factory.registerTool('export-city','Offline: return a JSON placement manifest and one Sponge v3 .schem resource per sector. Add each offset to the same city origin; do not rotate individual sectors. No file writes.',
    cityRef.shape,async input=>{
      const {summary,manifest,files}=exportCity(input);
      return {structuredContent:summary,content:[
        {type:'text' as const,text:JSON.stringify(summary)},
        {type:'resource' as const,resource:{uri:'blueprint://export/'+summary.manifest,
          mimeType:'application/json',blob:Buffer.from(JSON.stringify(manifest)).toString('base64')}},
        ...files.map(({entry,data})=>({type:'resource' as const,resource:{uri:'blueprint://export/'+entry.file,
          mimeType:'application/octet-stream',blob:data.toString('base64')}}))
      ]};
    },()=>true);
  factory.registerTool('check-dungeon','Offline: compare a dungeon plan against explicit plugin, mob, skill and model catalogs. Never reads or installs plugins.',checklist.shape,async args=>reply(checkDungeon(args)),()=>true);
  factory.registerTool('plan-dungeon','Offline: create an unrotated playable space, MythicMobs pack, skills, optional ModelEngine/Crucible/MMOItems and manual MythicDungeons bindings or an opt-in MCPDungeonBridge plan (automatic:true). No server access, automatic installation or spawning.',
    dungeonSchema.shape,async args=>{
      const {design,plan}=dungeon(args);
      const stored=remember(design);
      dungeonInfo={blueprintId:design.blueprintId,theme:plan.theme,rooms:plan.rooms,partySize:plan.partySize};
      return reply({...stored,...plan});
    },()=>true);
  factory.registerTool('simulate-circuit','Offline digital design: 1–8 inputs A–H, 1–8 formulas with NOT/AND/XOR/OR. Truth table or discrete input sequence. Pulses, toggles and counters use rising edges. Reset dominates. Not a game physics simulation.',
    circuitSchema.shape,async input=>reply(simulate(input)),()=>true);
  factory.registerTool('import-blueprint','Offline: choose one house/Chinese brief, AND/OR/smelter machine, drawing, sparse parts, project, or .litematic/.schematic/.schem/.nbt/.json from MCP_BLUEPRINT_DIR. Returns an ID, dimensions and block counts. No writes.',
    {...importSpec.shape,compatibility:z.enum(['strict','preview','apply']).default('strict'),
      substitutions:z.record(z.string(),z.string()).optional()},async input=>{
      const {compatibility,substitutions,...src}=input;
      const bp=importBlueprint(src,process.env.MCP_BLUEPRINT_DIR);
      if(!compatibility||compatibility==='strict')return reply(remember(bp));
      const target=factory.target?.();
      if(!target?.server)throw Error('Declare the backend before adapting materials');
      const {report,design}=adapt(bp,target);
      if(compatibility==='preview'||!design||!isDeepStrictEqual(substitutions??{},report.replacements))
        return reply({status:'review_required',source:bp.blueprintId,...report});
      return reply({...remember(design),...report});
    },()=>true);
  const download=z.object({blueprintId:ref}).strict();
  factory.registerTool('analyze-room','Offline: infer the use of one walled room from its furniture. Set floorY and optional inclusive area inside walls. Null detected means choose a purpose explicitly.',
    roomSpec.shape,async input=>reply(analyzeRoom(find(input.blueprintId),input)),()=>true);
  function derived(source:Blueprint|undefined,{design,report}:{design:Blueprint;report:object}){
    if(source&&designs.delete(source.blueprintId))designs.set(source.blueprintId,source);
    return reply({...remember(design),...report});
  }
  factory.registerTool('scan-rooms','Offline: partition a blueprint into rectangular rooms on one or all floors. Returns room IDs, bounds and inferred uses for plan-interiors.',
    scanSpec.shape,async input=>reply(scanRooms(find(input.blueprintId),input)),()=>true);
  factory.registerTool('plan-interiors','Offline: furnish all detected rooms or only selected scan-rooms IDs in one style. Unknown uses remain unresolved unless assigned or given a fallback. Review the merged copy before construction.',
    batchInteriorSpec.shape,async input=>{
      const source=find(input.blueprintId);
      return derived(source,planInteriors(source,input));
    },()=>true);
  factory.registerTool('plan-courtyard','Offline: create a landscaped courtyard or attach it at a clear north entrance. Use sourceOffset when positioning the new blueprint; original blocks move in relative coordinates only.',
    courtyardSpec.shape,async input=>{
      const source=input.blueprintId?find(input.blueprintId):undefined;
      return derived(source,courtyard(input,source));
    },()=>true);
  factory.registerTool('plan-interior','Offline: add furniture along walls, keeping existing blocks and connected floor space. Choose room for an empty room. Returns an independent blueprint, extra items and skipped groups. No world changes.',
    interiorSpec.shape,async input=>{
      const source=find(input.blueprintId);
      return derived(source,planInterior(source,input));
    },()=>true);
  factory.registerTool('export-blueprint','Offline: export a registered blueprint as an embedded Sponge v3 .schem resource (base64 blob). Retains explicit block states and air margins. No filesystem writes or server connection.',
    download.shape,async args=>{
      const design=find(download.parse(args).blueprintId);
      const data=encodeSchematic(design);
      const {blueprintId,size,blocks}=design;
      const file='build_'+blueprintId.slice(0,16)+'.schem';
      const summary={file,blueprintId,size,blocks,bytes:data.length};
      return {structuredContent:summary,content:[
        {type:'text' as const,text:JSON.stringify(summary)},
        {type:'resource' as const,resource:{uri:'blueprint://export/'+file,mimeType:'application/octet-stream',blob:data.toString('base64')}}
      ]};
    },()=>true);
  factory.registerTool('read-blueprint','Offline: read 64 transformed relative blocks, optional zero-based layer. Dot/air never clears a block.',
    page.shape,async input=>{
      const {blueprintId,layer,offset}=page.parse(input);
      const bp=find(blueprintId);
      if(layer!==undefined&&layer>=bp.size.y)throw Error('Layer outside blueprint');
      return reply({blueprintId,layer,offset,...pageCells(bp,layer,offset)});
    },()=>true);
  const component=z.object({blueprintId:ref,x:layer,y:layer,z:layer}).strict();
  const assembly=z.object({modules:z.array(component).min(1).max(32)}).strict();
  factory.registerTool('compose-blueprint','Assemble validated imported modules at explicit relative origins. No script execution or overwrites. Rejects duplicate coordinates.',
    assembly.shape,async args=>{
      const {modules}=assembly.parse(args);
      const parts=[];
      for(const m of modules){
        const tile=find(m.blueprintId);
        if(parts.length+tile.blocks>8192)throw Error('Assembly exceeds 8192 cells');
        for(const p of tile.cells)parts.push({x:p.x+m.x,y:p.y+m.y,z:p.z+m.z,block:p.block});
      }
      return reply(remember(importBlueprint({parts})));
    },()=>true);
  registerAtlas(factory,find,remember);
  return Object.assign(find,{remember,snapshot:()=>({designs:[...designs.values()].reverse(),dungeon:dungeonInfo})});
}

const empty=new Set(['air','void_air','cave_air']);
const at=(bot:Bot,point:Point)=>bot.blockAt(runtimePosition(point),false);
export function stances(bot:Bot,bp:Blueprint,origin:Point,p:Point,state=''){
  const choices:Point[]=[];
  for(let x=p.x-3;x<=p.x+3;x++)for(let z=p.z-3;z<=p.z+3;z++){
    if(x>=origin.x&&x<origin.x+bp.size.x&&z>=origin.z&&z<origin.z+bp.size.z)continue;
    for(let y=p.y;y>=p.y-2;y--){
      if(!facingCorrect({x:x+.5,y,z:z+.5},p,state))continue;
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
  if(!deepClient(bot)||bot.game.dimension!=='overworld'||bot.game.gameMode!=='survival')
    throw Error('Requires a 26.4 overworld survival player');
  const {x,y,z,layer,blueprintId}=spec;
  if(blueprintId!==bp.blueprintId)throw Error('Blueprint changed');
  if(y+bp.size.y>320||x+bp.size.x>29999981||z+bp.size.z>29999981)throw Error('Blueprint exceeds world bounds');
  if(layer!==undefined&&layer>=bp.size.y)throw Error('Layer outside blueprint');
  const pending:{point:Point;block:string;layer:number}[]=[];
  const pendingParts:Blueprint['cells']=[];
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
      pendingParts.push(p);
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
    stanceHints:candidate?stances(bot,bp,{x,y,z},candidate.point,candidate.block):[]};
  return {cells,report,pending,conflicts,pendingParts};
}
