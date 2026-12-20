import {deepClient} from '../version-family.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { runtimePosition } from './coordinate-utils.js';
import { sourceOptions } from './build-sources.js';
import { awaitBalance } from './confirmed-window.js';
import type { Point } from './structure-reader.js';

const seed:Record<string,string>={
  wheat:'wheat_seeds',carrots:'carrot',potatoes:'potato',beetroots:'beetroot_seeds',nether_wart:'nether_wart'
};
export const maturity:Record<string,number>={wheat:7,carrots:7,potatoes:7,beetroots:3,nether_wart:3};
const request=z.object({points:z.array(sourceOptions.shape.harvest.unwrap()).min(1).max(8)}).strict();
const at=(bot:Bot,p:Point)=>bot.blockAt(runtimePosition(p),false);
const floor=(p:Point)=>({...p,y:p.y-1});
const age=(b:ReturnType<typeof at>)=>b?Number(Reflect.get(b.getProperties(),'age')):-1;
const stock=(bot:Bot,name:string)=>bot.inventory.items().filter(i=>i.name===name).reduce((n,i)=>n+i.count,0);
function inspect(bot:Bot,point:Point){
  const b=at(bot,point),base=at(bot,floor(point));
  if(!b||!Object.hasOwn(maturity,b.name)||age(b)!==maturity[b.name])throw Error('Choose only ripe crops');
  if(base?.name!==(b.name==='nether_wart'?'soul_sand':'farmland')||
    !bot.canDigBlock(b)||!bot.canSeeBlock(b)||bot.entity.position.distanceTo(runtimePosition(point).offset(.5,.5,.5))>4)
    throw Error('Need a visible ripe crop within reach on the expected soil');
  return {point,name:b.name,seed:seed[b.name],state:b.stateId,soil:base.name};
}
export function inspectCrops(bot:Bot,input:unknown){
  const {points}=request.parse(input);
  const targets=points.map(p=>inspect(bot,p));
  if(new Set(points.map(p=>[p.x,p.y,p.z].join(','))).size!==points.length)throw Error('Duplicate crop');
  const supplies=[...new Set(targets.map(t=>t.seed))].map(item=>({
    item,needed:targets.filter(t=>t.seed===item).length,available:stock(bot,item)
  }));
  return {targets,supplies};
}
type Plan=ReturnType<typeof inspectCrops>&{
  cycleId:string;expiresAt:number;state:'preview'|'blocked'|'running'|'cancelled'|'completed'|'failed'|'uncertain';
  completed:Point[];stop:boolean;pending?:Point;reason?:string;
};
function validate(bot:Bot){
  if(!deepClient(bot)||bot.game.gameMode!=='survival'||
      bot.game.dimension!=='overworld'||!(bot.health>=10&&bot.food>=6))throw Error('Requires healthy 26.4 overworld survival player');
  if(bot.currentWindow||bot.inventory.selectedItem||bot.pathfinder.goal||bot.pathfinder.isMoving())throw Error('Player busy');
}
export function registerFarm(factory:ToolFactory,getBot:()=>Bot,busy:()=>boolean){
  const reply=(data:Plan)=>{
    const text=JSON.stringify(data);
    return {...factory.createResponse(text),structuredContent:JSON.parse(text)};
  };
  let latest:Plan|undefined,owner:Bot|undefined;
  const seen=new WeakSet<Bot>();
  const id={cycleId:z.string().uuid()};
  function lookup(key:string){
    if(!latest||latest.cycleId!==key)throw Error('Unknown crop cycle');
    if(latest.state==='preview'&&(!owner||Date.now()>=latest.expiresAt))latest.state='failed';
    return latest;
  }
  factory.registerTool('plan-crop-cycle','Preview harvest and immediate replant of 1–8 specific ripe crops. Requires enough seeds before harvesting. No movement or drop collection guarantee.',
    request.shape,async input=>{
      owner=undefined;latest=undefined;
      const bot=getBot();
      validate(bot);
      if(busy())throw Error('Finish the active task');
      const scan=inspectCrops(bot,input);
      const state=scan.supplies.every(s=>s.available>=s.needed)?'preview':'blocked';
      latest={cycleId:randomUUID(),...scan,state,expiresAt:Date.now()+60000,completed:[],stop:false};
      owner=bot;
      if(!seen.has(bot)){
        seen.add(bot);
        for(const e of ['respawn','death','error','end','kicked'] as const)bot.on(e,()=>{if(owner===bot)owner=undefined;});
      }
      return reply(latest);
    },undefined,true);
  factory.registerTool('get-crop-cycle','Read the most recent farm receipt.',id,async args=>reply(lookup(args.cycleId)),()=>true);
  factory.registerTool('cancel-crop-cycle','Stop before the next crop. An already harvested cell may still be replanted.',id,async args=>{
    const p=lookup(args.cycleId);
    if(p.state==='preview')p.state='cancelled';else if(p.state==='running')p.stop=true;else throw Error('No pending cycle');
    return reply(p);
  },()=>true);
  factory.registerTool('execute-crop-cycle','Confirm the reviewed positions once. Stop on soil, crop, seed or session change; verify each replanted cell.',
    {...id,confirm:z.literal(true)},async ({cycleId,confirm})=>{
      const p=lookup(cycleId),bot=getBot();
      if(!confirm||p.state!=='preview'||owner!==bot||busy())throw Error('Review a fresh cycle');
      p.state='running';
      function check(){
        if(owner!==bot||getBot()!==bot||busy())throw Error('Session changed');
        validate(bot);
      }
      try{
        check();
        const reviewed=inspectCrops(bot,{points:p.targets.map(t=>t.point)});
        if(JSON.stringify(reviewed)!==JSON.stringify({targets:p.targets,supplies:p.supplies}))throw Error('Farm or seeds changed');
        for(const t of p.targets){
          if(p.stop)break;
          check();
          const item=bot.inventory.items().find(i=>i.name===t.seed);
          if(!item)throw Error('Seed unavailable');
          if(bot.heldItem?.name!==t.seed)await bot.equip(item,'hand');
          check();
          if(p.stop)break;
          if(inspect(bot,t.point).state!==t.state||bot.heldItem?.name!==t.seed)throw Error('Crop changed');
          p.pending=t.point;
          await bot.dig(at(bot,t.point)!);
          if(!await awaitBalance(()=>at(bot,t.point)?.name==='air'))throw Error('Harvest unconfirmed');
          check();
          const soil=at(bot,floor(t.point));
          if(soil?.name!==t.soil||at(bot,t.point)?.name!=='air'||bot.heldItem?.name!==t.seed||!bot.canSeeBlock(soil))
            throw Error('Cannot replant safely');
          await bot.placeBlock(soil,runtimePosition({x:0,y:1,z:0}));
          if(!await awaitBalance(()=>owner===bot&&at(bot,t.point)?.name===t.name&&age(at(bot,t.point))===0))throw Error('Replant unconfirmed');
          p.completed.push(t.point);
          delete p.pending;
        }
        p.state=p.completed.length===p.targets.length?'completed':'cancelled';
      }catch(e){
        p.state=p.pending?'uncertain':'failed';
        p.reason=e instanceof Error?e.message:'Farm interrupted';
      }finally{owner=undefined;}
      return reply(p);
    },undefined,true);
}
