import {deepClient} from '../version-family.js';
import minecraftData from 'minecraft-data';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import type { Blueprint } from './blueprint-model.js';
import { runtimePosition } from './coordinate-utils.js';
import { openContainerAt,closeContainer } from './container-tools.js';
import { sourceOptions } from './build-sources.js';

const stack=z.object({item:z.string().regex(/^[a-z0-9_]{1,80}$/),count:z.number().int().min(1).max(32768)}).strict();
const stock=z.array(stack).max(256);
export const supplySchema=z.object({
  items:stock.optional(),blueprintId:z.string().regex(/^[0-9a-f]{64}$/).optional(),
  inventory:stock.default([]),wood:z.enum(['oak','spruce','birch','cherry','dark_oak','jungle','acacia','mangrove']).default('oak'),
  warehouses:z.array(z.object({id:z.string().regex(/^[a-z0-9_:-]{1,48}$/),stock}).strict()).max(12).default([])
}).strict();
type Stack=z.infer<typeof stack>;
type Recipe={inShape?:(number|null)[][];ingredients?:number[];result:{id:number;count:number}};
// Deliberately exclude reversible compression recipes, container remainders,
// smelting, and upgrades. Unhandled ingredients remain procurement requirements.
const craftable=new Set(['stick','chest','crafting_table','bookshelf','hopper','furnace','stone_bricks','bricks',
  'ladder','barrel','paper','book','torch','redstone_torch','repeater','comparator','lever','redstone_lamp',
  'iron_door','piston','sticky_piston','observer','dispenser','dropper','bow','glass_pane','bucket','rail',
  'powered_rail','cauldron','cartography_table','smithing_table','lantern','stonecutter','brick_slab']);
function add(bucket:Map<string,number>,id:string,n:number){
  bucket.set(id,(bucket.get(id)??0)+n);
}
export function bill(bp:Pick<Blueprint,'cells'>){
  const needed=new Map<string,number>();
  const review=new Map<string,number>();
  for(const {name,props} of bp.cells){
    if((name.endsWith('_bed')&&props.part==='head')||(name.endsWith('_door')&&props.half==='upper'))continue;
    const mapped:Record<string,string>={redstone_wall_torch:'redstone_torch',redstone_wire:'redstone',wall_torch:'torch'};
    const item=mapped[name]??name;
    if((name.endsWith('_bed')&&!props.part)||(name.endsWith('_door')&&!props.half))add(review,name,1);
    else add(needed,item,name.endsWith('_slab')&&props.type==='double'?2:1);
  }
  return {items:[...needed].map(([item,count])=>({item,count})),manual:Object.fromEntries(review)};
}
export function supplyPlan(input:unknown,find?:(id:string)=>Blueprint){
  const spec=supplySchema.parse(input);
  if(!!spec.items===!!spec.blueprintId)throw Error('Choose exactly one material list or blueprint ID');
  const demand=spec.items?{items:spec.items,manual:{}}:bill(find!(spec.blueprintId!));
  if(!demand.items.length&&!Object.keys(demand.manual).length)throw Error('No materials requested');
  const data=minecraftData('26.4');
  function totals(rows:Stack[]){
    const map=new Map<string,number>();
    for(const {item,count} of rows){
      if(!Object.hasOwn(data.itemsByName,item))throw Error('Unknown item or no direct item form: '+item);
      add(map,item,count);
    }
    return map;
  }
  const sources=[{id:'inventory',stock:spec.inventory},...spec.warehouses].map(({id,stock})=>({id,stock:totals(stock)}));
  if(new Set(sources.map(s=>s.id)).size!==sources.length)throw Error('Duplicate stock source');
  const withdrawals:{id:string;item:string;count:number}[]=[];
  const missing=new Map<string,number>(),surplus=new Map<string,number>();
  const steps:{item:string;batches:number;output:number;inputs:Record<string,number>;table:boolean}[]=[];
  let budget=4096;
  function requireItem(item:string,n:number,ancestors:string[]){
    if(--budget<0||n>10000000||ancestors.length>12)throw Error('Recipe planning limit');
    const used=Math.min(n,surplus.get(item)??0);
    if(used)add(surplus,item,-used);
    n-=used;
    for(const source of sources){
      if(!n)return;
      const count=Math.min(source.stock.get(item)??0,n);
      if(!count)continue;
      add(source.stock,item,-count);n-=count;
      if(source.id!=='inventory')withdrawals.push({id:source.id,item,count});
    }
    if(!n)return;
    const id=data.itemsByName[item].id;
    const recipes=(data.recipes[id]??[]) as unknown as Recipe[];
    const planks=item.endsWith('_planks');
    const wooden=/_(planks|stairs|slab|door|fence|trapdoor|pressure_plate|sign)$/.test(item);
    if(ancestors.includes(item)||(!wooden&&!craftable.has(item))){add(missing,item,n);return;}
    const choices=recipes.flatMap(r=>{
      if(r.result.id!==id||!r.result.count)return [];
      const grid=r.inShape??[];
      const slots=(r.ingredients??grid.flat()).filter((k):k is number=>k!==null);
      if(!slots.length||slots.some(k=>!data.items[k]))return [];
      const names=slots.map(k=>data.items[k].name);
      const score=names.reduce((sum,name)=>sum+Number(name.startsWith(spec.wood+'_'))+
        100*Number(sources.some(s=>s.stock.get(name))),0);
      return [{names,score,count:r.result.count,table:grid.length>2||grid.some(row=>row.length>2)||slots.length>4}];
    }).sort((a,b)=>b.score-a.score);
    // The plank variant must match the actual input log. Never treat sticks
    // or logs of another species as interchangeable just to cover a deficit.
    const choice=choices.find(c=>!planks||c.names.every(k=>k===item.replace(/_planks$/,'_log')));
    if(!choice){add(missing,item,n);return;}
    const batches=Math.ceil(n/choice.count),inputs=new Map<string,number>();
    for(const name of choice.names)add(inputs,name,batches);
    for(const [name,count] of inputs)requireItem(name,count,[...ancestors,item]);
    steps.push({item,batches,output:batches*choice.count,inputs:Object.fromEntries(inputs),table:choice.table});
    add(surplus,item,batches*choice.count-n);
  }
  for(const [item,count] of totals(demand.items))requireItem(item,count,[]);
  return {required:demand.items,manual:demand.manual,withdrawals,missing:Object.fromEntries(missing),
    steps,surplus:Object.fromEntries([...surplus].filter(([,n])=>n>0)),ready:!missing.size&&!Object.keys(demand.manual).length,
    needsTable:steps.some(s=>s.table)};
}
export function registerLogistics(factory:ToolFactory,getBot:()=>Bot,find:(id:string)=>Blueprint){
  const reply=(data:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(data)),structuredContent:data});
  factory.registerTool('plan-logistics','Offline material budget: specify items or a blueprint ID, optional inventory and warehouse snapshots. Returns ordered recipes, shortages and withdrawals, not permission to execute.',
    supplySchema.shape,async args=>reply(supplyPlan(args,find)),()=>true);
  const chest=sourceOptions.shape.chest.unwrap();
  const boxes=z.object({chests:z.array(chest).min(1).max(6)}).strict();
  factory.registerTool('survey-warehouses','Read and close up to six visible single chests. No transfers. Feed the snapshot into plan-logistics.',
    boxes.shape,async args=>{
      const bot=getBot(),{chests}=boxes.parse(args);
      if(!deepClient(bot))throw Error('Requires 26.4');
      const dimension=bot.game.dimension,warehouses=[];
      const ids=new Set<string>();
      const group=(items:{name:string;count:number}[])=>{
        const map=new Map<string,number>();
        for(const i of items)add(map,i.name,i.count);
        return [...map].map(([item,count])=>({item,count}));
      };
      for(const p of chests){
        const id=[p.x,p.y,p.z].join(':').replaceAll('-','n');
        if(ids.has(id))throw Error('Duplicate chest');
        ids.add(id);
        const pos=runtimePosition(p),block=bot.blockAt(pos,false);
        if(getBot()!==bot||bot.game.dimension!==dimension||bot.health<=0||bot.currentWindow||
          bot.inventory.selectedItem||bot.pathfinder.goal||bot.pathfinder.isMoving()||block?.name!=='chest'||
          bot.entity.position.distanceTo(pos.offset(.5,.5,.5))>4||!bot.canSeeBlock(block))throw Error('Need a visible nearby chest and idle player');
        const box=await openContainerAt(bot,p.x,p.y,p.z);
        if(!box)throw Error('Chest unavailable');
        try{
          if(!Object.is(bot.currentWindow,box)||box.inventoryStart!==27||box.selectedItem||getBot()!==bot||bot.game.dimension!==dimension)
            throw Error('Need an ordinary single chest and unchanged session');
          warehouses.push({id,stock:group(box.containerItems())});
        }finally{closeContainer(bot,box);}
      }
      return reply({dimension,observedAt:Date.now(),inventory:group(bot.inventory.items()),warehouses});
    },undefined,true);
}
