import { z } from 'zod';
import type { ToolFactory } from '../tool-factory.js';

const dimension=z.enum(['overworld','the_nether','the_end']);
const coord=z.number().int().min(-29999980).max(29999980);
const place=z.object({x:coord,y:z.number().int().min(-64).max(319),z:coord,dimension}).strict();
const stack=z.object({name:z.string().regex(/^[a-z0-9_]{1,96}$/),count:z.number().int().min(1).max(4096)});
const cargo=z.object({
  from:place,to:place,
  cargo:z.array(stack).min(1).max(12),
  links:z.array(z.object({id:z.string().trim().min(1).max(48),from:place,to:place,bothWays:z.boolean().default(false)}).strict()).max(32)
}).strict();
export function freight(input:unknown){
  const {from,to,cargo:items,links}=cargo.parse(input);
  if(new Set(items.map(s=>s.name)).size!==items.length)throw Error('Combine duplicate cargo first');
  if(new Set(links.map(s=>s.id)).size!==links.length)throw Error('Duplicate link');
  const nodes=[from,to,...links.flatMap(l=>[l.from,l.to])];
  const distance=nodes.map((_,i)=>i===0?0:Infinity);
  const visited=new Set<number>();
  const parent=new Map<number,{prev:number;portal?:string}>();
  while(visited.size<nodes.length){
    let best=-1;
    for(const i of nodes.keys())if(!visited.has(i)&&(best<0||distance[i]<distance[best]))best=i;
    if(!Number.isFinite(distance[best]))break;
    visited.add(best);
    if(best===1)break;
    function relax(i:number,cost:number,portal?:string){
      if(distance[i]>distance[best]+cost){
        distance[i]=distance[best]+cost;
        parent.set(i,{prev:best,portal});
      }
    }
    const p=nodes[best];
    for(const [i,q] of nodes.entries())if(q.dimension===p.dimension)relax(i,Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z));
    if(best>=2){
      const link=links[Math.floor(best/2)-1];
      if(best%2===0||link.bothWays)relax(best^1,16,link.id);
    }
  }
  if(!parent.has(1))throw Error('Missing confirmed portal link between dimensions');
  const legs=[];
  for(let i=1;i!==0;){
    const {prev,portal}=parent.get(i)!;
    const dest=nodes[i];
    const steps=items.map(s=>({kind:'inventory',item:s.name,minimum:s.count}));
    legs.unshift({from:nodes[prev],to:dest,portal,steps:portal?null:[
      ...steps,{kind:'navigate',x:dest.x,y:dest.y,z:dest.z,range:1},{kind:'position'}
    ]});
    i=prev;
  }
  return {legs,estimatedCost:Math.round(distance[1]),portalPenalty:16,manualTransitions:legs.filter(l=>l.portal).length};
}
const offers=z.object({
  target:z.string().regex(/^[a-z0-9_]{1,96}$/),count:z.number().int().min(1).max(256),
  trades:z.array(z.object({index:z.number().int().min(0),cost:z.array(stack).min(1).max(2),
    result:stack,remaining:z.number().int().nonnegative()})).max(128),
  inventory:z.array(stack).max(128)
}).strict();
export function purchase(input:unknown){
  const {target,count,trades,inventory}=offers.parse(input);
  const funds=new Map<string,number>();
  for(const s of inventory)funds.set(s.name,(funds.get(s.name)??0)+s.count);
  const options=trades.filter(t=>t.result.name===target).map(t=>{
    const costs=new Map<string,number>();
    for(const s of t.cost)costs.set(s.name,(costs.get(s.name)??0)+s.count);
    const wanted=Math.ceil(count/t.result.count);
    const possible=Math.min(wanted,t.remaining,...[...costs].map(([k,n])=>Math.floor((funds.get(k)??0)/n)));
    return {index:t.index,wanted,possible,units:possible*t.result.count,restock:wanted>t.remaining,
      cost:Object.fromEntries([...costs].map(([k,n])=>[k,n*possible])),
      shortfall:Object.fromEntries([...costs].flatMap(([k,n])=>n*wanted>(funds.get(k)??0)?[[k,n*wanted-(funds.get(k)??0)]]:[]))};
  });
  return {options,canFillFromOneOffer:options.some(o=>o.units>=count),recheckBeforeEachTrade:true};
}
export function registerCargo(factory:ToolFactory){
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  factory.registerTool('plan-freight','Offline route across supplied portal links with inventory checks for each same-dimension leg. Heuristic distance, not pathfinding. Review each leg; portal crossings stay manual.',
    cargo.shape,async args=>reply(freight(args)),()=>true);
  factory.registerTool('plan-villager-supply','Offline quote comparison: supply trades from list-villager-trades and plain item counts. Does not confirm a trade or predict restock time.',
    offers.shape,async args=>reply(purchase(args)),()=>true);
}
