import { copyFileSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute,join } from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ToolFactory } from '../tool-factory.js';
import type { Blueprint } from './blueprint-model.js';
import type { Point } from './structure-reader.js';

const coord=z.number().int().min(-29999980).max(29999980);
const site=z.object({x:coord,y:z.number().int().min(-64).max(319),z:coord,blueprintId:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const create=site.extend({title:z.string().trim().min(1).max(64),after:z.string().uuid().optional()});
const span=z.number().int().min(1).max(128);
const record=create.extend({
  orderId:z.string().uuid(),size:z.object({x:span,y:span,z:span}),
  blocks:z.number().int().min(1).max(8192),matched:z.number().int().min(0).max(8192),
  state:z.enum(['open','active','paused','complete']),owner:z.string().max(32).optional(),
  until:z.number().int().optional(),updated:z.number().int()
});
type Order=z.infer<typeof record>;
const request=z.object({action:z.enum(['claim','release','pause','resume','archive']),orderId:z.string().uuid()}).strict();
type Bounds=Point & {size:Point};
const overlap=(a:Bounds,b:Bounds)=>['x','y','z'].every(axis=>{
  const k=axis as keyof Point;
  return a[k]<b[k]+b.size[k]&&b[k]<a[k]+a.size[k];
});

// Local filesystem only. A queue is scoped to a configured server and shared
// explicitly by named instances. Never store player credentials or executable plans.
export class WorkBoard {
  private file:string;
  constructor(dir:string,readonly worker:string,server:string,private clock:()=>number=Date.now){
    if(!isAbsolute(dir)||!lstatSync(dir).isDirectory())throw Error('MCP_ENGINEERING_ROOT must be a dedicated directory');
    this.file=join(dir,'orders-'+createHash('sha256').update(server).digest('hex').slice(0,24)+'.json');
  }
  list(){
    const stat=lstatSync(this.file,{throwIfNoEntry:false});
    if(!stat)return [];
    if(!stat.isFile()||stat.nlink!==1||stat.size>131072)throw Error('Invalid work board');
    return z.array(record).max(64).parse(JSON.parse(readFileSync(this.file,'utf8')));
  }
  private change<T>(fn:(orders:Order[])=>T){
    const lock=this.file+'.lock';
    try{writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}
    catch{throw Error('Work board locked or not writable');}
    try{
      const orders=this.list(),result=fn(orders);
      const next=this.file+'.'+randomUUID();
      writeFileSync(next,JSON.stringify(z.array(record).max(64).parse(orders)),{flag:'wx',mode:0o600});
      if(lstatSync(this.file,{throwIfNoEntry:false})){
        const previous=next+'.old';
        copyFileSync(this.file,previous);
        renameSync(previous,this.file+'.bak');
      }
      renameSync(next,this.file);
      return result;
    }finally{unlinkSync(lock);}
  }
  add(input:unknown,bp:Blueprint){
    const spec=create.parse(input);
    if(bp.blueprintId!==spec.blueprintId||spec.y+bp.size.y>320||spec.x+bp.size.x>29999981||spec.z+bp.size.z>29999981)throw Error('Invalid blueprint site');
    return this.change(orders=>{
      if(spec.after&&!orders.some(o=>o.orderId===spec.after))throw Error('Unknown prerequisite');
      const order:Order={...spec,orderId:randomUUID(),size:bp.size,blocks:bp.blocks,matched:0,state:'open',updated:this.clock()};
      if(orders.some(o=>o.state!=='complete'&&overlap(o,order)))throw Error('Another order reserves this volume');
      orders.push(order);
      return order;
    });
  }
  update(input:unknown){
    const {orderId,action}=request.parse(input);
    return this.change(orders=>{
      const o=orders.find(job=>job.orderId===orderId);
      if(!o)throw Error('Unknown order');
      if(o.owner&&o.owner!==this.worker&&(o.until??0)>this.clock())throw Error('Another worker owns this order');
      if(action==='archive'){
        if(!['complete','paused'].includes(o.state)||orders.some(job=>job.after===orderId))throw Error('Pause or finish first; archive dependents first');
        orders.splice(orders.indexOf(o),1);
        return {archived:orderId};
      }
      if(o.state==='complete')throw Error('Already complete');
      if(action==='claim'){
        if(o.state==='paused')throw Error('Resume first');
        if(o.after&&!orders.some(p=>p.orderId===o.after&&p.state==='complete'))throw Error('Prerequisite not complete');
        o.state='active';o.owner=this.worker;o.until=this.clock()+300000;
      }else{
        if(action==='resume'&&o.state!=='paused'||action==='release'&&o.state!=='active')throw Error('Invalid order state');
        delete o.owner;delete o.until;
        o.state=action==='pause'?'paused':'open';
      }
      o.updated=this.clock();
      return o;
    });
  }
  private require(orders:Order[],id:string,p:z.infer<typeof site>){
    const o=orders.find(item=>item.orderId===id);
    if(!o||o.owner!==this.worker||o.state!=='active'||(o.until??0)<=this.clock())throw Error('Claim a fresh work lease');
    if(p.blueprintId!==o.blueprintId||p.x!==o.x||p.y!==o.y||p.z!==o.z)throw Error('Order does not match this site');
    return o;
  }
  checkFree(site:Point,size:Point){
    if(this.list().some(o=>o.state!=='complete'&&overlap(o,{...site,size})))throw Error('Reserved site: use the matching work order');
  }
  check(id:string,p:z.infer<typeof site>){this.require(this.list(),id,p);}
  observe(id:string,p:z.infer<typeof site>,matched:number){
    this.change(orders=>{
      const o=this.require(orders,id,p);
      o.matched=matched;o.updated=this.clock();
      if(matched===o.blocks){o.state='complete';delete o.owner;delete o.until;}
    });
  }
}
export function registerOrders(factory:ToolFactory,find:(key:string)=>Blueprint,board:WorkBoard){
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  factory.registerTool('queue-blueprint','Save a non-overlapping work order. Optional after references an earlier order. Local disk only.',
    create.shape,async args=>reply(board.add(args,find(args.blueprintId))),()=>true);
  factory.registerTool('list-work-orders','Local dashboard: last scanned progress and leases. Re-import the same blueprint after a restart.',{},
    async()=>reply({worker:board.worker,now:Date.now(),orders:board.list()}),()=>true);
  factory.registerTool('manage-work-order','Claim or renew for five minutes, release, pause, resume, or archive a finished/paused job. Does not place blocks.',
    request.shape,async args=>reply(board.update(args)),()=>true);
}
