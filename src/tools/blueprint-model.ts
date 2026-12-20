import { district,districtSchema,house,houseSchema,parseBrief,machine,machineSchema } from './architect.js';
import { createHash } from 'node:crypto';
import { lstatSync,readFileSync } from 'node:fs';
import { isAbsolute,join } from 'node:path';
import minecraftData from 'minecraft-data';
import { z } from 'zod';
import { decodeStructure,volume,type Point,type Part } from './structure-reader.js';
import { layout,presets,styles } from './project-layout.js';
import { roomTypes } from './rooms.js';
import { compileLogic } from './logic.js';

const index=z.number().int().min(0).max(127);
const block=z.string().min(1).max(256);
const drawing=z.object({
  palette:z.record(z.string().regex(/^[A-Za-z0-9]$/),block),
  layers:z.array(z.array(z.string().min(1).max(128)).min(1).max(128)).min(1).max(128)
}).strict();

// A blueprint extension is pure data. It may expand rows of blocks but it
// cannot open another file or invoke server commands or JavaScript.
const offset=z.object({x:index,y:index,z:index}).strict();
const kit=z.object({
  format:z.literal('mcp-kit/1'),
  modules:z.array(z.object({
    at:offset,drawing,
    repeat:z.object({count:z.number().int().min(2).max(32),step:offset}).strict().optional()
  }).strict()).min(1).max(32)
}).strict();
function expand(spec:z.infer<typeof kit>){
  const parts:Part[]=[];
  for(const module of spec.modules){
    const unit=fromDrawing(module.drawing);
    const count=module.repeat?.count??1;
    const step=module.repeat?.step??{x:0,y:0,z:0};
    if(!unit.parts.length||parts.length+count*unit.parts.length>8192)throw Error('Check empty or oversized kit module');
    for(let i=0;i<count;i++)for(const p of unit.parts){
      parts.push({x:module.at.x+p.x+step.x*i,y:module.at.y+p.y+step.y*i,z:module.at.z+p.z+step.z*i,block:p.block});
    }
  }
  return fromParts(parts);
}

const sparse=z.array(z.object({x:index,y:index,z:index,block}).strict()).min(1).max(8192);
const filename=z.string().regex(/^[\p{L}\p{N}_-][\p{L}\p{N} _-]{0,79}\.(?:schematic|schem|litematic|nbt|json)$/u);
export const importSpec=z.object({
  brief:z.string().min(1).max(120).optional().describe('Controlled Chinese: 建造3层现代住宅：客厅、书房、卧室'),
  house:houseSchema.optional(),
  district:districtSchema.optional(),
  kit:kit.optional(),
  machine:machineSchema.optional(),
  file:filename.optional().describe('Basename under MCP_BLUEPRINT_DIR, never a path'),
  drawing:drawing.optional().describe('Layers bottom up, rows +Z, columns +X. Dot means skip. Example: {"palette":{"S":"stone"},"layers":[["SS","S."]]}'),
  parts:sparse.optional().describe('Sparse relative coordinates; minecraft: namespace optional'),
  project:z.object({preset:z.enum(presets),rooms:z.array(z.enum(roomTypes)).min(1).max(4).optional(),
    style:z.enum(styles).default('spruce'),formula:z.string().max(96).optional(),code:z.string().regex(/^[01]{4}$/).default('1010')}).strict().optional(),
  rotate:z.union([z.literal(0),z.literal(90),z.literal(180),z.literal(270)]).default(0),
  mirror:z.enum(['none','x','z']).default('none').describe('Reflect first, then rotate clockwise viewed from above')
}).strict();

function fromDrawing({palette,layers}:z.infer<typeof drawing>){
  const size={x:layers[0][0].length,y:layers.length,z:layers[0].length};
  volume(size);
  const parts:Part[]=[];
  layers.forEach((rows,y)=>{
    if(rows.length!==size.z)throw Error('Layers must have equal depth');
    rows.forEach((row,z)=>{
      if(row.length!==size.x)throw Error('Rows must have equal width');
      [...row].forEach((c,x)=>{
        if(c==='.')return;
        if(!Object.hasOwn(palette,c))throw Error('No palette entry: '+c);
        parts.push({x,y,z,block:palette[c]});
      });
    });
  });
  return {parts,size};
}
function fromParts(parts:Part[]){
  const size={x:0,y:0,z:0};
  for(const p of parts)for(const a of ['x','y','z'] as const)size[a]=Math.max(size[a],p[a]+1);
  return {size,parts};
}
function fromFile(file:string,dir?:string){
  if(!dir||!isAbsolute(dir)||!lstatSync(dir).isDirectory())throw Error('Set MCP_BLUEPRINT_DIR to a dedicated absolute directory');
  if(/^(con|aux|nul|prn|com\d|lpt\d)\./i.test(file))throw Error('Reserved filename');
  const path=join(dir,file),stat=lstatSync(path);
  if(!stat.isFile()||stat.size>2097152||stat.nlink!==1)throw Error('Use a regular blueprint file up to 2 MiB');
  const buf=readFileSync(path);
  if(!file.endsWith('.json'))return decodeStructure(buf);
  const json=JSON.parse(buf.toString('utf8').replace(/^\uFEFF/,''));
  if(json?.format!==undefined)return expand(kit.parse(json));
  if(json&&typeof json==='object'&&['house','machine','brief','district'].some(k=>Object.hasOwn(json,k))&&Object.keys(json).length!==1)
    throw Error('Use exactly one design source');
  if(json?.district)return fromParts(district(districtSchema.parse(json.district)));
  if(json?.house)return fromParts(house(houseSchema.parse(json.house)));
  if(json?.machine)return fromParts(machine(machineSchema.parse(json.machine)));
  if(typeof json?.brief==='string')return fromParts(house(parseBrief(z.string().max(120).parse(json.brief))));
  return Array.isArray(json)?fromParts(sparse.parse(json)):fromDrawing(drawing.parse(json));
}

const dirs=['north','east','south','west'];
const forbidden=/^(?:.*command_block|.*portal.*|structure_block|jigsaw|barrier|light|spawner|trial_spawner|vault|moving_piston|piston_head|end_gateway|structure_void|fire|soul_fire|lava|water|tnt|bedrock)$/;
const mc=()=>minecraftData('26.4').blocksByName;
type Registry=ReturnType<typeof mc>;
function transformState(source:string,mirror:string,steps:number,registry:Registry){
  if(source.length>256||! /^(?:minecraft:)?[a-z0-9_]+(?:\[[a-z0-9_]+=[a-z0-9_]+(?:,[a-z0-9_]+=[a-z0-9_]+)*\])?$/.test(source))throw Error('Invalid Minecraft block syntax');
  const [name,text]=source.replace(/^minecraft:/,'').split('[');
  if(!Object.hasOwn(registry,name)||forbidden.test(name))throw Error('Unsupported 26.4 block: '+name);
  const dir=(s:string)=>{
    let i=dirs.indexOf(s);
    if(i<0)return s;
    if(mirror==='x')i=-i;
    if(mirror==='z')i=2-i;
    return dirs[(i+steps+4)%4];
  };
  const fields=new Map<string,string>();
  for(const pair of text?text.slice(0,-1).split(','):[]){
    const [key,value]=pair.split('=');
    const prop=dir(key);
    let v=value;
    if(key==='facing')v=dir(v);
    if(key==='axis'&&steps%2&&v!=='y')v=v==='x'?'z':'x';
    if(key==='rotation'&&/^([0-9]|1[0-5])$/.test(v)){
      const n=Number(v);
      v=String(((mirror==='x'?-n:mirror==='z'?8-n:n)+steps*4+16)%16);
    }
    if(key==='orientation')v=v.split('_').map(dir).join('_');
    if(key==='shape'&&name.endsWith('rail')){
      const [a,b]=v.split('_').map(dir);
      v=a==='ascending'?a+'_'+b:['north_south','east_west','south_east','south_west','north_west','north_east'].includes(a+'_'+b)?a+'_'+b:b+'_'+a;
    }
    if(mirror!=='none'&&['hinge','shape','type'].includes(key))v=v.replace(/left|right/,s=>s==='left'?'right':'left');
    for(const [k,val] of [[key,value],[prop,v]]){
      const def=registry[name].states?.find(s=>s.name===k);
      if(!def||!(def.type==='bool'?['false','true']:def.values??[]).includes(val))throw Error('Invalid property: '+name+' '+k+'='+val);
    }
    if(fields.has(prop))throw Error('Duplicate block property');
    fields.set(prop,v);
  }
  const props=Object.fromEntries([...fields].sort(([a],[b])=>a<b?-1:1));
  const block=name+(fields.size?'['+Object.entries(props).map(pair=>pair.join('=')).join(',')+']':'');
  return {block,name,props};
}

export function importStructure(data:Buffer){
  return normalize(decodeStructure(data),0,'none');
}

export function importBlueprint(input:unknown,dir?:string){
  const {file,parts,drawing,project,rotate,mirror,brief,house:home,machine:device,district:town,kit:extension}=importSpec.parse(input);
  if([file,drawing,parts,project,brief,home,device,town,extension].filter(Boolean).length!==1)throw Error('Choose exactly one source');
  if(project?.formula!==undefined && project.preset!=='logic')throw Error('Formula requires logic');
  if(project?.rooms && project.preset!=='suite')throw Error('Rooms require suite');
  const src=extension?expand(extension):town?fromParts(district(town)):device?fromParts(machine(device)):home||brief?fromParts(house(home??parseBrief(brief!))):file?fromFile(file,dir):drawing?fromDrawing(drawing):parts?fromParts(parts):
    layout({...project!,code:project!.preset==='logic'?compileLogic(project!.formula??'A XOR B'):project!.code});
  return normalize(src,rotate,mirror);
}

// A work board persists the normalized geometry, not the original file,
// raw NBT, world credentials, or a previously authorized execution.
export function restoreBlueprint(data:unknown,expected:string){
  const side=z.number().int().min(1).max(128);
  const src=z.object({size:z.object({x:side,y:side,z:side}).strict(),parts:sparse}).strict().parse(data);
  const result=normalize(src,0,'none');
  if(result.blueprintId!==expected)throw Error('Stored blueprint does not match its content ID');
  return result;
}

function normalize(src:{size:Point;parts:Part[]},rotate:number,mirror:string){
  const {x:w,y:h,z:d}=src.size;
  volume(src.size);
  const steps=rotate/90;
  const size=steps%2?{x:d,y:h,z:w}:{x:w,y:h,z:d};
  const occupied=new Set<string>(),registry=mc();
  const states=new Map<string,ReturnType<typeof transformState>>();
  const cells:(Point & ReturnType<typeof transformState>)[]=[];
  const materials=new Map<string,number>();
  const layers=Array<number>(h).fill(0);
  for(const p of src.parts){
    if(p.x<0||p.x>=w||p.y<0||p.y>=h||p.z<0||p.z>=d)throw Error('Block outside blueprint');
    if(!states.has(p.block))states.set(p.block,transformState(p.block,mirror,steps,registry));
    const state=states.get(p.block)!;
    if(['air','cave_air','void_air'].includes(state.name))continue;
    let x=mirror==='x'?w-1-p.x:p.x,z=mirror==='z'?d-1-p.z:p.z;
    for(let i=0;i<steps;i++)[x,z]=[(i%2?w:d)-1-z,x];
    const key=[x,p.y,z].join(',');
    if(occupied.has(key))throw Error('Duplicate or overlapping block: '+key);
    occupied.add(key);
    if(occupied.size>8192)throw Error('At most 8192 non-air blocks');
    cells.push({x,y:p.y,z,...state});
    layers[p.y]++;
    materials.set(state.name,(materials.get(state.name)??0)+1);
  }
  if(!cells.length)throw Error('Empty blueprint');
  cells.sort((a,b)=>a.y-b.y||a.z-b.z||a.x-b.x);
  const blueprintId=createHash('sha256').update(JSON.stringify({size,cells})).digest('hex');
  return {blueprintId,size,blocks:cells.length,layers,materials:Object.fromEntries(materials),cells};
}
export type Blueprint=ReturnType<typeof importBlueprint>;

export function addFootings(bp:Blueprint,lift:number,parts:Part[]){
  return extendBlueprint(bp,parts,lift);
}

// Keep the full source bounds, including empty margins in imported schematics.
export function extendBlueprint(bp:Blueprint,parts:Part[],lift=0){
  const above=bp.cells.map(p=>({x:p.x,y:p.y+lift,z:p.z,block:p.block}));
  return normalize({size:{...bp.size,y:bp.size.y+lift},parts:[...parts,...above]},0,'none');
}
