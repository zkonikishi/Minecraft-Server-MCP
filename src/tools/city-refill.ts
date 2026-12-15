import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { baseItem } from './placement-rules.js';
import type { WorkBoard } from './work-board.js';
import { checkCityWork } from './city-work.js';
import { projectSchema } from './city-survey.js';

function inspectRefill(board:WorkBoard,bot:Bot,orderId:string,allowed:Set<string>){
  const order=board.list().find(o=>o.orderId===orderId);
  if(!order?.city)throw Error('Choose a queued city order');
  const {sector,projectId}=order.city;
  const held=order.state==='paused'&&order.supplyHold===board.worker;
  if(!held)board.check(orderId,order);
  const project=projectSchema.parse(board.cityProject(projectId));
  const scan=checkCityWork(bot,project,[sector],allowed,board);
  const target=scan.items[0];
  if(scan.state!=='ready'||scan.outstanding[0].order?.orderId!==orderId||
    target.design.blueprintId!==order.blueprintId||target.origin.x!==order.x||
    target.origin.y!==order.y||target.origin.z!==order.z)
    throw Error('Site blocked, satisfied or changed; review city work');
  const cells=scan.outstanding[0].cells,layer=cells[0].y;
  const needed=new Map<string,number>();
  for(const cell of cells){
    if(cell.y!==layer)break;
    if(!allowed.has(cell.block))continue;
    const item=baseItem(cell.block);
    needed.set(item,(needed.get(item)??0)+1);
  }
  const inventory=bot.inventory.items();
  const supplies=[...needed].map(([item,required])=>{
    const available=inventory.reduce((n,s)=>n+(s.name===item?s.count:0),0);
    return {item,required,available,missing:Math.max(0,required-available)};
  });
  // A single usable item permits a new stage preview. The builder still checks
  // reach, placement and reserve; no warehouse estimate authorizes a resume.
  const stocked=supplies.some(s=>s.available>0);
  const action=!supplies.length?'manual':held?(stocked?'resume':'waiting'):(stocked?'continue':'pause');
  const report={orderId,sector,layer,action,supplies,matched:target.matched};
  const signature=createHash('sha256').update(JSON.stringify([order,scan.signature,report])).digest('hex');
  return {report,signature,order};
}

export function registerCityRefill(factory:ToolFactory,getBot:()=>Bot,allowed:Set<string>,board:WorkBoard){
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  const tickets=new Map<string,{orderId:string;signature:string;bot:WeakRef<Bot>;until:number}>();
  const spec=z.object({orderId:z.string().uuid()}).strict();
  factory.registerTool('review-city-refill','Check the lowest pending layer against this worker’s actual inventory. Preview a supply pause or resume; no game or board writes.',
    spec.shape,async args=>{
      const {orderId}=spec.parse(args),bot=getBot();
      const {report,signature,order}=inspectRefill(board,bot,orderId,allowed);
      if(report.action==='waiting')return reply({...report,next:{tool:'review-city-resupply',args:{orderId},needs:['source','to']}});
      if(report.action==='continue'){
        const {blueprintId,x,y,z}=order;
        return reply({...report,next:{tool:'plan-blueprint-stage',args:{orderId,blueprintId,x,y,z}}});
      }
      if(report.action==='manual')return reply(report);
      const reviewId=randomUUID(),until=Date.now()+90000;
      if(tickets.size>=8)tickets.delete(tickets.keys().next().value!);
      tickets.set(reviewId,{orderId,signature,bot:new WeakRef(bot),until});
      return reply({...report,reviewId,until,next:{tool:'apply-city-refill',args:{reviewId},requiresConfirmation:true}});
    },undefined,true);
  const submit=z.object({reviewId:z.string().uuid(),confirm:z.literal(true)}).strict();
  factory.registerTool('apply-city-refill','Recheck the site and backpack then pause your city lease or reclaim your supply hold. Board only; no item transfers, building or movement.',
    submit.shape,async args=>{
      const {reviewId}=submit.parse(args),ticket=tickets.get(reviewId);
      if(!ticket)throw Error('Review refill again');
      tickets.delete(reviewId);
      return reply(await board.writeWhenFree(()=>{
        const bot=getBot();
        if(bot!==ticket.bot.deref()||Date.now()>=ticket.until)throw Error('Refill session changed or expired');
        const {report,signature,order}=inspectRefill(board,bot,ticket.orderId,allowed);
        if(signature!==ticket.signature||(report.action!=='pause'&&report.action!=='resume'))
          throw Error('Refill changed; review again');
        const saved=board.refill(order,report.action,report.matched);
        return {order:saved,next:{tool:'city-work-status',args:{projectId:saved.city!.projectId}}};
      }));
    },undefined,true);
}
