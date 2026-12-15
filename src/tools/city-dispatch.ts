import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ToolFactory } from '../tool-factory.js';
import type { Order,WorkBoard } from './work-board.js';
import { holds } from './delivery-model.js';
import { validInstanceId } from '../instance.js';

const project=z.object({projectId:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const sector=z.number().int().min(0).max(63);
export const dispatchSchema=project.extend({
  workers:z.array(z.string().refine(validInstanceId)).max(16).describe('Distinct named instance IDs, in assignment order. Empty for rules only.'),
  rules:z.array(z.object({
    sector,priority:z.number().int().min(0).max(100).optional(),
    after:sector.nullable().optional().describe('Prerequisite sector in the same project. Null removes the dependency.')
  }).strict()).max(64).default([])
});
export type Dispatch=z.infer<typeof dispatchSchema>;
const active=(o:Order,now:number)=>o.state==='active'&&(o.until??0)>now;
export const byPriority=(a:Order,b:Order)=>(b.priority??0)-(a.priority??0);
const waiting=(o:Order,orders:Order[])=>!!o.after&&!orders.some(p=>p.orderId===o.after&&p.state==='complete');

export function dispatchStatus(orders:Order[],projectId:string,now:number){
  const selected=orders.filter(o=>o.city?.projectId===projectId).sort(byPriority);
  if(!selected.length)throw Error('No queued orders for this project');
  const counts:Record<string,number>={};
  let blocks=0,matched=0;
  const alerts:{sector:number;reason:string}[]=[];
  const sectors=selected.map(o=>{
    const sector=o.city!.sector;
    const d=o.delivery;
    const expired=o.state==='active'&&!active(o,now);
    const phase=holds(d,now)?(d.state==='picking'||d.state==='dropping'?'reconcile':'delivery'):
      o.state==='complete'?'complete':o.supplyHold?'refill':o.state==='paused'?'paused':
      waiting(o,orders)?'waiting':active(o,now)?'active':'ready';
    if(expired)alerts.push({sector,reason:'expired_lease'});
    if(['reconcile','refill','paused'].includes(phase))alerts.push({sector,reason:phase});
    if(d?.state==='closed')alerts.push({sector,reason:'manually_closed_delivery'});
    counts[phase]=(counts[phase]??0)+1;
    blocks+=o.blocks;matched+=o.matched;
    const worker=o.supplyHold??(holds(d,now)?d.worker:active(o,now)?o.owner:undefined);
    const next=phase==='delivery'||phase==='reconcile'?{tool:'list-city-deliveries',args:{}}:
      phase==='refill'||phase==='active'?{tool:'review-city-refill',args:{orderId:o.orderId}}:null;
    return {sector,orderId:o.orderId,phase,worker,priority:o.priority??0,matched:o.matched,blocks:o.blocks,
      after:orders.find(p=>p.orderId===o.after)?.city?.sector,deliveryId:d?.deliveryId,next};
  });
  return {projectId,scope:'queued_checkpoints',blocks,matched,remaining:blocks-matched,counts,alerts,sectors};
}

// Operates on a private board snapshot. Only WorkBoard.change may publish it.
export function schedule(orders:Order[],spec:Dispatch,now:number){
  const {workers,rules,projectId}=spec;
  const before=JSON.stringify(orders);
  if(new Set(workers).size!==workers.length||new Set(rules.map(r=>r.sector)).size!==rules.length)
    throw Error('Duplicate worker or sector rule');
  const group=orders.filter(o=>o.city?.projectId===projectId);
  const at=(sector:number)=>{
    const o=group.find(job=>job.city!.sector===sector);
    if(!o)throw Error('Unknown project sector '+sector);
    return o;
  };
  for(const rule of rules){
    const o=at(rule.sector);
    if(o.state==='complete'||active(o,now)||holds(o.delivery,now)||o.supplyHold)
      throw Error('Cannot edit a live, held or finished order');
    if(rule.priority!==undefined)o.priority=rule.priority;
    if(rule.after===null)delete o.after;
    else if(rule.after!==undefined)o.after=at(rule.after).orderId;
  }
  for(const start of group){
    const seen=new Set<string>();
    let o=start;
    while(o.after){
      if(seen.has(o.orderId))throw Error('Cyclic construction dependencies');
      seen.add(o.orderId);
      const prev=group.find(p=>p.orderId===o.after);
      if(!prev)throw Error('Missing project prerequisite');
      o=prev;
    }
  }
  const busy=new Set<string>();
  for(const o of orders){
    if(active(o,now)&&o.owner)busy.add(o.owner);
    if(o.supplyHold)busy.add(o.supplyHold);
    if(holds(o.delivery,now))busy.add(o.delivery.worker);
  }
  const free=workers.filter(w=>!busy.has(w));
  const status=dispatchStatus(orders,projectId,now);
  const assignments=status.sectors.filter(s=>s.phase==='ready').slice(0,free.length).map((s,i)=>{
    const o=at(s.sector);
    o.owner=free[i];o.state='active';o.until=now+300000;
    return {worker:free[i],orderId:o.orderId,sector:s.sector,priority:s.priority};
  });
  const skipped=workers.filter(w=>busy.has(w));
  const signature=createHash('sha256').update(JSON.stringify([before,status,skipped,assignments])).digest('hex');
  for(const o of group)if(assignments.some(a=>a.orderId===o.orderId)||rules.some(r=>r.sector===o.city!.sector))o.updated=now;
  return {projectId,rules,assignments,skipped,signature};
}

export function registerDispatch(factory:ToolFactory,board:WorkBoard){
  const reply=(data:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(data)),structuredContent:data});
  const tickets=new Map<string,{spec:Dispatch;signature:string;until:number}>();
  factory.registerTool('city-dispatch-status','Local progress across queued city orders only. Shows priorities, dependencies, workers, refill holds and uncertain deliveries; not a site scan.',
    project.shape,async args=>reply(board.dispatchStatus(project.parse(args).projectId)),()=>true);
  factory.registerTool('review-city-dispatch','Preview local priority and dependency changes plus one ready order per idle worker. Does not move robots or write leases.',
    dispatchSchema.shape,async args=>{
      const spec=dispatchSchema.parse(args);
      const {signature,...report}=board.dispatch(spec);
      const reviewId=randomUUID(),until=Date.now()+90000;
      if(tickets.size>=8)tickets.delete(tickets.keys().next().value!);
      tickets.set(reviewId,{signature,spec,until});
      return reply({...report,reviewId,until});
    },()=>true);
  const apply=z.object({reviewId:z.string().uuid(),confirm:z.literal(true)}).strict();
  factory.registerTool('apply-city-dispatch','Commit the reviewed rules and five-minute leases atomically. A changed board requires a fresh preview. No inventory or construction actions.',
    apply.shape,async args=>{
      const {reviewId}=apply.parse(args),ticket=tickets.get(reviewId);
      tickets.delete(reviewId);
      if(!ticket)throw Error('Review dispatch again');
      const result=await board.writeWhenFree(()=>board.dispatch(ticket.spec,ticket));
      return reply({assignments:result.assignments,projectId:result.projectId,skipped:result.skipped});
    },()=>true);
}
