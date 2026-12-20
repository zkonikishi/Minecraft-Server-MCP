import {deepClient} from '../version-family.js';
import {z} from 'zod';
import type {Bot} from '#game-runtime';
import {runtimePosition} from './coordinate-utils.js';
import {awaitBalance} from './confirmed-window.js';
import {openContainerAt,closeContainer,transfer} from './container-tools.js';

const coord=z.number().int().min(-29999980).max(29999980);
const point=z.object({x:coord,y:z.number().int().min(-64).max(319),z:coord}).strict();
type Point=z.infer<typeof point>;
export const sourceOptions=z.object({
  chest:point.optional().describe('Open this nearby ordinary chest to quote and take missing building blocks'),
  craftPlanks:z.boolean().default(false).describe('Allow crafting four matching planks per log'),
  harvest:point.optional().describe('Allow digging ONE specified oak or spruce log at your feet for missing planks')
}).strict();
type Source=z.output<typeof sourceOptions>;
type Stack={name:string;count:number};
const sum=(items:Stack[],name:string)=>items.reduce((n,i)=>n+(i.name===name?i.count:0),0);
const total=(bot:Bot,name:string)=>sum(bot.inventory.items(),name);

export function allocation(missing:number,stored:number,logs:number,craft:boolean,harvest:boolean){
  const withdraw=Math.min(missing,stored);
  const batches=craft?Math.ceil((missing-withdraw)/4):0;
  const gather=harvest && batches>logs?1:0;
  const deficit=Math.max(0,missing-withdraw-Math.min(batches,logs+gather)*4);
  return {withdraw,batches,gather,deficit};
}

function checkLog(bot:Bot,p:Point,name:string){
  const pos=runtimePosition(p);
  const log=bot.blockAt(pos,false);
  if(!log || log.name!==name || !bot.canDigBlock(log) || !bot.canSeeBlock(log) ||
     Math.floor(bot.entity.position.y)!==p.y || bot.entity.position.distanceTo(pos.offset(.5,0,.5))>1.28 ||
     bot.blockAt(pos.offset(0,1,0),false)?.name!=='air') throw Error('Need a visible isolated log at pickup distance with air above');
  return log;
}

export async function openSingleChest(bot:Bot,p:Point){
  const pos=runtimePosition(p);
  const block=bot.blockAt(pos,false);
  if(!block || block.name!=='chest' || bot.entity.position.distanceTo(pos.offset(.5,.5,.5))>4 ||
    !bot.canSeeBlock(block)) throw Error('Need a visible ordinary chest within four blocks');
  const screen=await openContainerAt(bot,p.x,p.y,p.z);
  if(!screen) throw Error('Chest unavailable');
  if(bot.currentWindow!==screen || screen.selectedItem || screen.inventoryStart!==27) {
    closeContainer(bot,screen);
    throw Error('Need one ordinary single chest');
  }
  return screen;
}

export async function quote(bot:Bot,source:Source,material:string,missing:number,targets:Point[]){
  if(!deepClient(bot)) throw Error('Material sourcing requires 26.4');
  if(bot.currentWindow || bot.inventory.selectedItem || bot.pathfinder.goal || bot.pathfinder.isMoving()) throw Error('Player busy');
  if(source.harvest && !source.craftPlanks) throw Error('Harvest requires craftPlanks');
  if(source.craftPlanks && !['oak_planks','spruce_planks'].includes(material)) throw Error('Only oak or spruce planks can be crafted');
  const log=material.replace(/_planks$/,'_log');
  const logs=source.craftPlanks?total(bot,log):0;
  let stored=0;
  if(source.chest){
    const screen=await openSingleChest(bot,source.chest);
    try {stored=sum(screen.containerItems(),material);}
    finally {closeContainer(bot,screen);}
  }
  const plan=allocation(missing,stored,logs,source.craftPlanks,!!source.harvest);
  let stateId:number|undefined;
  if(plan.gather && source.harvest && !plan.deficit){
    const p=source.harvest;
    if(targets.some(t=>t.x===p.x && t.z===p.z)) throw Error('Log overlaps the construction site');
    stateId=checkLog(bot,p,log).stateId;
  }
  return {source,material,log,logs,stored,stateId,...plan};
}

export type Quote=Awaited<ReturnType<typeof quote>>;
export type SourceProgress={withdrawn:number;gathered:number;crafted:number;pending?:'withdraw'|'harvest'|'craft'};

export async function prepare(bot:Bot,q:Quote,progress:SourceProgress,check:()=>void,valid:()=>boolean){
  const {material,source,log}=q;
  check();
  if(q.deficit) throw Error('Shortfall');
  const inv=bot.inventory;
  const start=total(bot,material);
  const matches=(blocks:number,logs:number)=>valid() && bot.inventory===inv && !bot.currentWindow && !inv.selectedItem &&
    total(bot,material)===start+blocks && (!source.craftPlanks || total(bot,log)===q.logs+logs);
  if(!matches(0,0) || inv.slots.slice(0,5).some(Boolean) || inv.slots.slice(9,45).filter(i=>!i).length<3){
    throw Error('Check supplies, clear crafting grid and leave three slots free');
  }
  if(q.gather && source.harvest && checkLog(bot,source.harvest,log).stateId!==q.stateId) throw Error('Log changed');
  if(q.withdraw && source.chest){
    const p=source.chest;
    const screen=await openSingleChest(bot,p);
    try {
      const items=screen.containerItems();
      const stack=items.find(i=>i.name===material);
      if(!valid() || !stack || stack.metadata || sum(items,material)!==q.stored ||
         sum(screen.items(),material)!==start || bot.blockAt(runtimePosition(p),false)?.name!=='chest') throw Error('Chest changed');
      progress.pending='withdraw';
      await transfer(bot,screen,stack,q.withdraw,'withdraw',[p.x,p.y,p.z]);
    } finally {closeContainer(bot,screen);}
    if(!await awaitBalance(()=>matches(q.withdraw,0))) throw Error('Chest balance unknown');
    progress.withdrawn=q.withdraw;
    delete progress.pending;
  }
  if(q.gather && source.harvest){
    check();
    const p=source.harvest;
    const target=checkLog(bot,p,log);
    if(target.stateId!==q.stateId || !matches(q.withdraw,0)) throw Error('Harvest changed');
    progress.pending='harvest';
    await bot.dig(target);
    if(!await awaitBalance(()=>matches(q.withdraw,1) && bot.blockAt(runtimePosition(p),false)?.name==='air')) throw Error('Pickup unknown');
    progress.gathered=1;
    delete progress.pending;
  }
  for(let i=0;i<q.batches;i++){
    check();
    if(!matches(q.withdraw+i*4,q.gather-i) || inv.slots.slice(0,5).some(Boolean)) throw Error('Crafting inventory changed');
    const input=bot.registry.itemsByName[log].id;
    const output=bot.registry.itemsByName[material].id;
    const recipe=bot.recipesFor(output,null,1,null).find(r=>!r.requiresTable && r.result.id===output && r.result.count===4 &&
      r.delta.filter(d=>d.count<0).length===1 && r.delta.some(d=>d.id===input && d.count===-1));
    if(!recipe) throw Error('Exact plank recipe unavailable');
    progress.pending='craft';
    await bot.craft(recipe,1);
    if(!await awaitBalance(()=>matches(q.withdraw+(i+1)*4,q.gather-i-1) && !inv.slots.slice(0,5).some(Boolean))) throw Error('Craft unconfirmed');
    progress.crafted+=4;
    delete progress.pending;
  }
}
