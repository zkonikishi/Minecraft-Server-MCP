import { createHash,randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import { validInstanceId } from '../instance.js';
import type { ToolFactory } from '../tool-factory.js';
import { scanBlueprint } from './blueprint-tools.js';
import { byPriority } from './city-dispatch.js';
import { holds } from './delivery-model.js';
import type { Order,WorkBoard } from './work-board.js';

export const kind=z.enum(['build','interior','machine','redstone','repair','city']);
export type Kind=z.infer<typeof kind>;
const roster=z.object({
  workers:z.array(z.object({id:z.string().refine(validInstanceId),skills:z.array(kind).min(1).max(6)}).strict()).min(1).max(16)
}).strict();
export type Roster=z.infer<typeof roster>;
export const confirmation=z.object({reviewId:z.string().uuid(),confirm:z.literal(true)}).strict();
export function reviews<T>(){
  const tickets=new Map<string,{value:T;expires:number}>();
  return {
    issue(value:T){
      if(tickets.size>=4)tickets.delete(tickets.keys().next().value!);
      const reviewId=randomUUID(),expires=Date.now()+90000;
      tickets.set(reviewId,{value,expires});
      return {reviewId,expires};
    },
    take(input:unknown){
      const {reviewId}=confirmation.parse(input);
      const item=tickets.get(reviewId);
      tickets.delete(reviewId);
      if(!item||Date.now()>=item.expires)throw Error('Review expired or used; review again');
      return item;
    }
  };
}

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function busy(orders:Order[],now:number){
  const ids=new Set<string>();
  for(const o of orders){
    if(o.state==='active'&&o.owner&&(o.until??0)>now)ids.add(o.owner);
    if(o.supplyHold)ids.add(o.supplyHold);
    if(holds(o.delivery,now))ids.add(o.delivery.worker);
  }
  return ids;
}

function phase(o:Order,orders:Order[],now:number){
  if(holds(o.delivery,now))return ['picking','dropping'].includes(o.delivery.state)?'reconcile':'delivery';
  if(o.supplyHold)return 'refill';
  if(o.state==='complete'||o.state==='paused')return o.state;
  if(o.after&&!orders.some(p=>p.orderId===o.after&&p.state==='complete'))return 'waiting';
  return o.state==='active'?((o.until??0)<=now?'expired':'active'):'ready';
}

export function workReport(orders:Order[],now:number){
  const counts:Record<string,number>={},byKind:Record<string,number>={};
  const jobs=orders.slice().sort(byPriority).map(o=>{
    const status=phase(o,orders,now),kind=o.city?'city':o.kind??'build';
    counts[status]=(counts[status]??0)+1;
    byKind[kind]=(byKind[kind]??0)+1;
    const next=status==='expired'?'review-work-takeover':status==='ready'?'review-work-dispatch':
      status==='delivery'||status==='reconcile'?'list-city-deliveries':status==='refill'?'review-city-refill':undefined;
    return {orderId:o.orderId,title:o.title,kind,status,owner:o.owner,after:o.after,
      matched:o.matched,blocks:o.blocks,priority:o.priority??0,next};
  });
  const alerts=jobs.filter(j=>['reconcile','refill','expired','paused','waiting'].includes(j.status))
    .map(({orderId,status,next})=>({orderId,status,next}));
  return {basis:'queued_checkpoints',counts,byKind,jobs,alerts};
}

export function scheduleWork(orders:Order[],spec:Roster,now:number){
  const workers=spec.workers;
  if(new Set(workers.map(w=>w.id)).size!==workers.length||workers.some(w=>new Set(w.skills).size!==w.skills.length))
    throw Error('Duplicate worker or skill');
  const occupied=busy(orders,now);
  const free=workers.filter(w=>!occupied.has(w.id)).sort((a,b)=>a.skills.length-b.skills.length);
  const skipped=workers.filter(w=>occupied.has(w.id)).map(w=>w.id);
  const report=workReport(orders,now);
  const assignments=[];
  for(const job of report.jobs){
    if(job.status!=='ready')continue;
    const i=free.findIndex(w=>w.skills.includes(job.kind));
    if(i===-1)continue;
    const [worker]=free.splice(i,1);
    assignments.push({orderId:job.orderId,kind:job.kind,worker:worker.id,title:job.title});
  }
  return {assignments,skipped,signature:digest([orders,report,skipped,assignments])};
}

export function checkTakeover(orders:Order[],id:string,worker:string,now:number,expected?:Order){
  const order=orders.find(o=>o.orderId===id);
  if(!order||phase(order,orders,now)!=='expired'||(expected&&!isDeepStrictEqual(order,expected)))
    throw Error('Requires an unchanged expired lease without holds or pending prerequisites');
  if(busy(orders,now).has(worker))throw Error('Worker is busy');
  return order;
}

export function registerWorkDispatch(factory:ToolFactory,board:WorkBoard,getBot:()=>Bot,allowed:ReadonlySet<string>){
  const reply=(data:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(data)),structuredContent:data});
  const dispatch=reviews<{spec:Roster;signature:string}>();
  factory.registerTool('engineering-report','Local work checkpoints by trade with dependency, delivery and expired lease alerts. Not a live site scan.',
    {},async()=>reply(board.report()),()=>true);
  factory.registerTool('review-work-dispatch','Preview ready jobs by priority and worker skills. Skips active, expired, dependent or held jobs. No changes.',
    roster.shape,async input=>{
      const spec=roster.parse(input);
      const {assignments,skipped,signature}=board.assign(spec);
      return reply({assignments,skipped,...dispatch.issue({spec,signature})});
    },()=>true);
  factory.registerTool('apply-work-dispatch','Confirm five-minute work leases on an unchanged board. No world actions.',
    confirmation.shape,async input=>{
      const {value,expires}=dispatch.take(input);
      return reply(await board.writeWhenFree(()=>board.assign(value.spec,{signature:value.signature,expires})));
    },()=>true);

  const takeover=reviews<{order:Order;bot:WeakRef<Bot>;pending:string}>();
  const request=z.object({orderId:z.string().uuid()}).strict();
  function inspect(bot:Bot,order:Order){
    const bp=board.restore(order.blueprintId);
    if(!bp||bp.blocks!==order.blocks||!isDeepStrictEqual(bp.size,order.size))throw Error('Missing or changed geometry');
    const {report,pending}=scanBlueprint(bot,bp,order,allowed);
    if(report.conflictCount)throw Error('Resolve occupied, mismatched or unloaded cells first');
    return {report,pending:digest(pending)};
  }
  factory.registerTool('review-work-takeover','Scan an expired order before taking over. Reject held orders, conflicts and unloaded blocks. No world writes.',
    request.shape,async input=>{
      const order=board.expired(request.parse(input).orderId);
      const bot=getBot();
      const {report,pending}=inspect(bot,order);
      return reply({orderId:order.orderId,previous:order.owner,worker:board.worker,report,
        ...takeover.issue({order,bot:new WeakRef(bot),pending})});
    });
  factory.registerTool('apply-work-takeover','Rescan the reviewed site and confirm takeover or completion. Fails if the lease, connection or missing cells changed. Does not place blocks.',
    confirmation.shape,async input=>{
      const {value,expires}=takeover.take(input);
      return board.writeWhenFree(()=>{
        const bot=getBot();
        if(value.bot.deref()!==bot)throw Error('Connection changed');
        const {report,pending}=inspect(bot,value.order);
        if(pending!==value.pending)throw Error('Site changed; review again');
        return reply({order:board.takeover(value.order,report.matched,expires)});
      });
    });
}
