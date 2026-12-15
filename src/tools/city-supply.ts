import minecraftData from 'minecraft-data';
import { z } from 'zod';
import type { Blueprint } from './blueprint-model.js';
import { cityDesigns,cityRef,sectorSchema } from './city.js';
import { bill,supplySchema } from './logistics.js';

const worker=z.object({
  id:z.string().regex(/^[a-zA-Z0-9_.-]{1,32}$/),
  inventory:supplySchema.shape.inventory
}).strict();
export const sources={
  workers:z.array(worker).max(16).default([]),
  warehouses:supplySchema.shape.warehouses
};
export const citySupplySchema=cityRef.extend({
  sectors:z.array(sectorSchema.shape.sector).min(1).max(64).optional().describe('Priority order. Omit for the whole city.'),
  ...sources
});
type Sources=Pick<z.infer<typeof citySupplySchema>,'workers'|'warehouses'>;
type Stock=Map<string,number>;
type Job={sector:number;cells:Blueprint['cells'];owner?:string;orderId?:string};
function add(map:Stock,item:string,count:number){
  if(count)map.set(item,(map.get(item)??0)+count);
}
function take(map:Stock,item:string,want:number){
  const count=Math.min(want,map.get(item)??0);
  if(count)map.set(item,map.get(item)!-count);
  return count;
}

export function allocateCity(jobs:Iterable<Job>,spec:Sources,allowed?:ReadonlySet<string>){
  const data=minecraftData('26.4');
  function stock(rows:{item:string;count:number}[]){
    const map:Stock=new Map();
    for(const {item,count} of rows){
      if(!Object.hasOwn(data.itemsByName,item))throw Error('Unknown supply item: '+item);
      add(map,item,count);
    }
    return map;
  }
  const workers=spec.workers.map(w=>({id:w.id,bag:stock(w.inventory),load:0}));
  if(!workers.length)workers.push({id:'builder',bag:new Map(),load:0});
  const depots=spec.warehouses.map(d=>({id:d.id,stock:stock(d.stock)}));
  for(const group of [workers,depots]){
    if(new Set(group.map(s=>s.id)).size!==group.length)throw Error('Duplicate supply source');
  }
  const pooled:Stock=new Map();
  for(const depot of depots)for(const [item,count] of depot.stock)add(pooled,item,count);
  const required:Stock=new Map(),missing:Stock=new Map(),manual:Stock=new Map();
  const assignments=[];
  let blocks=0,manualBlocks=0;
  for(const {sector,cells,owner,orderId} of jobs){
    const demand=bill({cells});
    for(const [name,count] of Object.entries(demand.manual))add(manual,name,count);
    const needs=demand.items.filter(({item,count})=>{
      if(Object.hasOwn(data.itemsByName,item))return true;
      add(manual,item,count);
      return false;
    });
    // An absent lease holder never borrows another worker's inventory.
    const candidates=owner?workers.filter(w=>w.id===owner):workers;
    if(!candidates.length){
      const holder={id:owner!,bag:new Map<string,number>(),load:0};
      candidates.push(holder);
    }
    // Minimize shortages first. Then minimize warehouse trips by volume,
    // breaking ties by assigned load and finally original worker order.
    const ranked=candidates.map(worker=>{
      let shortage=0,unpacked=0;
      for(const {item,count} of needs){
        const left=Math.max(0,count-(worker.bag.get(item)??0));
        shortage+=Math.max(0,left-(pooled.get(item)??0));
        unpacked+=left;
      }
      return {worker,shortage,unpacked};
    });
    ranked.sort((a,b)=>a.shortage-b.shortage||a.unpacked-b.unpacked||a.worker.load-b.worker.load);
    const chosen=ranked[0].worker;
    chosen.load+=cells.length;
    blocks+=cells.length;
    const local:Stock=new Map(),short:Stock=new Map();
    const pickups:{id:string;item:string;count:number}[]=[];
    for(const {item,count} of needs){
      add(required,item,count);
      const held=take(chosen.bag,item,count);
      add(local,item,held);
      let left=count-held;
      for(const depot of depots){
        if(!left)break;
        const used=take(depot.stock,item,left);
        if(used)pickups.push({id:depot.id,item,count:used});
        add(pooled,item,-used);
        left-=used;
      }
      add(short,item,left);
      add(missing,item,left);
    }
    const manualCount=allowed?cells.filter(p=>!allowed.has(p.block)).length:0;
    manualBlocks+=manualCount;
    assignments.push({sector,orderId,worker:chosen.id,blocks:cells.length,manualCount,
      inventory:Object.fromEntries(local),pickups,missing:Object.fromEntries(short)});
  }
  return {blocks,manualBlocks,required:Object.fromEntries(required),manual:Object.fromEntries(manual),
    missing:Object.fromEntries(missing),stockCovered:!missing.size&&!manual.size,assignments};
}

export function planCitySupply(input:unknown,allowed?:ReadonlySet<string>){
  const {city,cityId,sectors,...spec}=citySupplySchema.parse(input);
  function* jobs(){
    for(const {report,design} of cityDesigns({city,cityId},sectors)){
      yield {sector:report.sector,cells:design.cells};
    }
  }
  return {cityId,basis:'full_design',...allocateCity(jobs(),spec,allowed)};
}
