import { z } from 'zod';
import { extendBlueprint,type Blueprint } from './blueprint-model.js';
import { houseSchema } from './architect.js';
import type { Part } from './structure-reader.js';

const index=z.number().int().min(0).max(127);
const bounds=z.object({minX:index,minZ:index,maxX:index,maxZ:index}).strict();
export const roomSpec=z.object({
  blueprintId:z.string().regex(/^[a-f0-9]{64}$/),
  floorY:index.default(0).describe('Relative Y of the supporting floor, not the furniture'),
  area:bounds.optional().describe('Inclusive interior rectangle excluding walls. Default: floor outline inset one block.')
}).strict();
const purposes=houseSchema.shape.floors.element;
export const interiorSpec=roomSpec.extend({
  room:z.enum(['auto',...purposes.options]).default('auto'),
  style:houseSchema.shape.style
});
type Purpose=z.infer<typeof purposes>;
type Cell=Blueprint['cells'][number];
type Pos={x:number;z:number};
const steps=[
  {x:0,z:1,inward:'south',outward:'north'},
  {x:1,z:0,inward:'east',outward:'west'},
  {x:0,z:-1,inward:'north',outward:'south'},
  {x:-1,z:0,inward:'west',outward:'east'}
];
const key=({x,z}:Pos)=>x+128*z;
const move=(p:Pos,d:Pos,n=1)=>({x:p.x+n*d.x,z:p.z+n*d.z});
export const supported=/^(?:stone|smooth_stone|cobblestone|deepslate|bricks|quartz_block|glass|terracotta|dirt|grass_block|(?:[a-z_]+)_(?:planks|concrete|wool|terracotta|bricks|tiles|log))$/;
export const palette={
  japanese:{wood:'dark_oak',color:'white',accent:'birch_planks',lamp:'sea_lantern'},
  medieval:{wood:'spruce',color:'red',accent:'stone_bricks',lamp:'glowstone'},
  gothic:{wood:'dark_oak',color:'purple',accent:'deepslate_tiles',lamp:'shroomlight'},
  steam:{wood:'acacia',color:'orange',accent:'cut_copper',lamp:'glowstone'},
  scifi:{wood:'birch',color:'cyan',accent:'iron_block',lamp:'sea_lantern'},
  fantasy:{wood:'cherry',color:'pink',accent:'amethyst_block',lamp:'shroomlight'},
  timber:{wood:'spruce',color:'blue',accent:'oak_planks',lamp:'glowstone'},
  modern:{wood:'quartz',color:'white',accent:'gray_concrete',lamp:'sea_lantern'},
  brick:{wood:'brick',color:'orange',accent:'polished_andesite',lamp:'shroomlight'},
  courtyard:{wood:'dark_oak',color:'red',accent:'red_terracotta',lamp:'ochre_froglight'}
};

function classify(items:Cell[]){
  const count=(re:RegExp)=>items.filter(p=>re.test(p.name)).length;
  const beds=count(/_bed$/),seats=count(/_stairs$/),tables=count(/_slab$/);
  const shelves=count(/^(?:chiseled_)?bookshelf$/),storage=count(/^(?:barrel|chest|trapped_chest)$/);
  const stations=count(/^(?:crafting_table|smithing_table|furnace|blast_furnace|stonecutter|grindstone|anvil|smoker)$/);
  const scores:Record<Purpose,number>={
    kitchen:count(/^smoker$/)&&count(/^cauldron$/)?8:0,enchanting:count(/^enchanting_table$/)?8:0,brewing:count(/^brewing_stand$/)?8:0,
    bedroom:beds?6:0,workshop:Math.min(stations*3,6),
    library:Math.min(5,shelves)+(shelves&&count(/^cartography_table$/)?2:0),
    storage:Math.min(5,storage*2),dining:seats>=2&&tables&&!count(/_carpet$/)?4:0,
    lounge:seats&&count(/_carpet$/)?5:seats&&tables?3:0
  };
  const ranked=purposes.options.filter(r=>scores[r]>=2).sort((a,b)=>scores[b]-scores[a]);
  const detected=ranked.length&&(!ranked[1]||scores[ranked[0]]>scores[ranked[1]])?ranked[0]:null;
  return {detected,scores};
}

function survey(bp:Blueprint,spec:z.infer<typeof roomSpec>){
  const {floorY}=spec;
  if(bp.blueprintId!==spec.blueprintId)throw Error('Design mismatch');
  const floor=bp.cells.filter(p=>p.y===floorY);
  if(!floor.length||floorY+2>=bp.size.y)throw Error('Choose a floor with two layers above it');
  const xs=floor.map(p=>p.x),zs=floor.map(p=>p.z);
  const area=spec.area??{minX:Math.min(...xs)+1,maxX:Math.max(...xs)-1,minZ:Math.min(...zs)+1,maxZ:Math.max(...zs)-1};
  const {minX,minZ,maxX,maxZ}=area;
  const width=maxX-minX+1,depth=maxZ-minZ+1;
  if(minX<1||minZ<1||maxX>=bp.size.x-1||maxZ>=bp.size.z-1||Math.min(width,depth)<3||Math.max(width,depth)>24)
    throw Error('Select a 3–24 by 3–24 interior inside the blueprint, excluding walls');
  const grid=new Map(bp.cells.map(p=>[p.x+128*p.z+16384*p.y,p]));
  const at=(p:Pos,h:number)=>grid.get(key(p)+16384*(floorY+h));
  const inside=({x,z}:Pos)=>x>=minX&&x<=maxX&&z>=minZ&&z<=maxZ;
  const spaces:Pos[]=[],entrances:Pos[]=[],items:Cell[]=[];
  const reserved=new Set<number>(),walk=new Set<number>();
  const sides=steps.map(()=>({solid:0,total:0}));
  for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
    const p={x,z},base=at(p,0);
    for(const h of [1,2]){
      const item=at(p,h);
      if(item)items.push(item);
    }
    if(base&&supported.test(base.name)&&!at(p,1)&&!at(p,2)){
      walk.add(key(p));
      spaces.push(p);
    }
    for(const [i,d] of steps.entries()){
      const outside=move(p,d,-1);
      if(inside(outside))continue;
      sides[i].total++;
      const wall=at(outside,1);
      if(wall&&!wall.name.endsWith('_door')&&!wall.name.endsWith('_fence_gate')){
        sides[i].solid++;
      }else{
        entrances.push(p);
        reserved.add(key(p));
        reserved.add(key(move(p,d)));
      }
    }
    // Keep landings clear, including the approach to a gap from the flight below.
    if(at(p,1)?.name.endsWith('_door'))for(const d of steps)reserved.add(key(move(p,d)));
    if(!base||base.name.endsWith('_stairs')||at(p,1)?.name.endsWith('_stairs')||at(p,1)?.name==='ladder'){
      for(const d of steps)reserved.add(key(move(p,d)));
    }
  }
  if(sides.some(s=>s.solid*2<s.total))throw Error('No clear wall outline; select one enclosed room with area');
  const summary={sourceId:bp.blueprintId,floorY,area,entrances,free:spaces.length,...classify(items)};
  return {summary,items,spaces,walk,reserved,inside};
}

export function analyzeRoom(bp:Blueprint,input:unknown){
  return survey(bp,roomSpec.parse(input)).summary;
}

type Piece=Pos&{block:string;top?:string};
type Group={label:string;exists:RegExp;layout:(p:Pos,d:typeof steps[number])=>Piece[]};
function furniture(room:Purpose,style:keyof typeof palette){
  const {wood,color,accent,lamp}=palette[style];
  const groups:Group[]=[];
  function single(block:string,exists=new RegExp('^'+block+'$')){
    groups.push({label:block,exists,layout:p=>[{...p,block}]});
  }
  if(room==='bedroom'){
    groups.push({label:'bed',exists:/_bed$/,layout:(p,d)=>[
      {...p,block:color+'_bed[part=head,facing='+d.outward+']'},
      {...move(p,d),block:color+'_bed[part=foot,facing='+d.outward+']'}
    ]});
  }
  if(room==='kitchen'){single('smoker');single('cauldron');single('crafting_table');}
  if(room==='enchanting'){single('enchanting_table');single('bookshelf');}
  if(room==='brewing'){single('brewing_stand');single('cauldron');single('barrel');}
  if(room==='bedroom')single('bookshelf',/bookshelf$/);
  if(room==='library')groups.push({label:'bookcase',exists:/bookshelf$/,layout:p=>[{...p,block:'bookshelf',top:'bookshelf'}]});
  if(room==='library')single('cartography_table');
  if(room==='workshop'){
    single('crafting_table');
    groups.push({label:'furnace',exists:/furnace$/,layout:(p,d)=>[{...p,block:'furnace[facing='+d.inward+']'}]});
    single('smithing_table');
  }
  if(room==='storage'||room==='workshop'||room==='bedroom'){
    single('barrel',/^(?:barrel|chest|trapped_chest)$/);
    if(room==='storage'){
      single('chest');
      single('composter');
    }
  }
  if(room==='lounge'||room==='dining'){
    groups.push({label:'seating',exists:/_slab$/,layout:(p,d)=>[
      {...p,block:wood+'_stairs[facing='+d.outward+']'},
      {...move(p,d),block:wood+'_slab[type=top]'},
      ...(room==='dining'?[{...move(p,d,2),block:wood+'_stairs[facing='+d.inward+']'}]:[])
    ]});
    if(room==='lounge')single(color+'_carpet',/_carpet$/);
    else single('smoker');
  }
  groups.push({label:'standing lamp',exists:/^(?:glowstone|sea_lantern|shroomlight|lantern|.*_froglight)$/,
    layout:p=>[{...p,block:accent,top:lamp}]});
  return groups;
}

// A path to all remaining floor cells must still exist after each whole group.
// Previously accessible furniture must keep at least one free neighboring cell.
function connected(walk:Set<number>,access:Pos[]){
  if(!walk.size)return false;
  const seen=new Set<number>([walk.values().next().value!]);
  for(const k of seen)for(const next of [k-1,k+1,k-128,k+128]){
    if(walk.has(next))seen.add(next);
  }
  return seen.size===walk.size&&access.every(p=>steps.some(d=>walk.has(key(move(p,d)))));
}

export function interiorReport(bp:Blueprint,input:unknown){
  const spec=interiorSpec.parse(input);
  const {summary,spaces,walk,reserved,items,inside}=survey(bp,spec);
  const room=spec.room==='auto'?summary.detected:spec.room;
  if(!room)throw Error('Ambiguous or empty room; choose room explicitly');
  const {minX,maxX,minZ,maxZ}=summary.area;
  const access:Pos[]=items.filter(p=>p.y===spec.floorY+1&&steps.some(d=>walk.has(key(move(p,d)))));
  if(!connected(walk,access))throw Error('No connected open floor; select a smaller area or clear a path');
  const additions:Part[]=[],skipped:{label:string;reason:string}[]=[];
  const edges=spaces.flatMap(p=>steps.filter(d=>!inside(move(p,d,-1))).map(d=>({p,d})));
  const center=(p:Pos)=>Math.abs(2*p.x-minX-maxX)+Math.abs(2*p.z-minZ-maxZ);
  const priority=(p:Pos)=>{
    const near=(a:Pos)=>Math.abs(a.x-p.x)+Math.abs(a.z-p.z);
    // Prefer a working cluster, keeping the doorway end free.
    const doorDistance=Math.min(6,...summary.entrances.map(near));
    const distance=additions.length?Math.min(...additions.map(near)):0;
    return center(p)+doorDistance*2-distance*3;
  };
  for(const group of furniture(room,spec.style)){
    if(items.some(p=>group.exists.test(p.name))){
      skipped.push({label:group.label,reason:'already present'});
      continue;
    }
    edges.sort((a,b)=>priority(b.p)-priority(a.p));
    let placed=false;
    for(const {p,d} of edges){
      const parts=group.layout(p,d);
      if(parts.some(q=>!inside(q)||!walk.has(key(q))||reserved.has(key(q))))continue;
      const remaining=new Set(walk);
      for(const q of parts)remaining.delete(key(q));
      if(!connected(remaining,[...access,...parts]))continue;
      for(const q of parts){
        walk.delete(key(q));
        const {x,z,block,top}=q;
        additions.push({x,z,block,y:spec.floorY+1});
        if(top)additions.push({x,z,block:top,y:spec.floorY+2});
        access.push(q);
      }
      placed=true;
      break;
    }
    if(!placed)skipped.push({label:group.label,reason:'no safe space'});
  }
  const extra:Record<string,number>={};
  for(const p of additions){
    const name=p.block.split('[')[0];
    if(p.block.includes('part=head'))continue;
    extra[name]=(extra[name]??0)+1;
  }
  return {...summary,room,style:spec.style,additions,extra,skipped};
}

export function planInterior(bp:Blueprint,input:unknown){
  const report=interiorReport(bp,input);
  const design=report.additions.length?extendBlueprint(bp,report.additions):bp;
  return {design,report};
}
