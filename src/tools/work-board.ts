import { kind,workReport,scheduleWork,checkTakeover,type Roster,type Kind } from './work-dispatch.js';
import type { Job } from './engineering-command.js';
import { isDeepStrictEqual } from 'node:util';
import { byPriority,dispatchStatus,registerDispatch,schedule,type Dispatch } from './city-dispatch.js';
import { cargo,currentLine,deliveryRecord,deposited,endpoints,holds,picked,type Delivery,type Receipt,type Request } from './delivery-model.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { library,type Entry } from './studio.js';
import { copyFileSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute,join } from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ToolFactory } from '../tool-factory.js';
import { importBlueprint,restoreBlueprint,type Blueprint } from './blueprint-model.js';
import type { Point } from './structure-reader.js';

const coord=z.number().int().min(-29999980).max(29999980);
const site=z.object({x:coord,y:z.number().int().min(-64).max(319),z:coord,blueprintId:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const create=site.extend({title:z.string().trim().min(1).max(64),after:z.string().uuid().optional()});
const span=z.number().int().min(1).max(128);
const record=create.extend({
  kind:kind.optional(),
  priority:z.number().int().min(0).max(100).optional(),
  delivery:deliveryRecord.optional(),
  supplyHold:z.string().min(1).max(32).optional(),
  city:z.object({projectId:z.string().regex(/^[a-f0-9]{64}$/),sector:z.number().int().min(0).max(63)}).strict().optional(),
  orderId:z.string().uuid(),size:z.object({x:span,y:span,z:span}),
  blocks:z.number().int().min(1).max(8192),matched:z.number().int().min(0).max(8192),
  state:z.enum(['open','active','paused','complete']),owner:z.string().max(32).optional(),
  until:z.number().int().optional(),updated:z.number().int()
});
export type Order=z.infer<typeof record>;
const divide=create.extend({axis:z.enum(['x','z']),zones:z.number().int().min(2).max(8)});
const request=z.object({action:z.enum(['claim','release','pause','resume','archive']),orderId:z.string().uuid()}).strict();
type Bounds=Point & {size:Point};
const overlap=(a:Bounds,b:Bounds)=>['x','y','z'].every(axis=>{
  const k=axis as keyof Point;
  return a[k]<b[k]+b.size[k]&&b[k]<a[k]+a.size[k];
});

class BoardContention extends Error {}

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
  // Only retry contention before acquiring the lock. Never repeat game actions,
  // a committed write, or a failed validation. Never evict a foreign lock.
  async writeWhenFree<T>(write:()=>T):Promise<T>{
    for(let attempt=0;;attempt++){
      try{return write();}
      catch(error){
        if(!(error instanceof BoardContention)||attempt>=6)throw error;
        await sleep(4*2**attempt+Math.floor(Math.random()*5));
      }
    }
  }
  async checkpoint(id:string,p:z.infer<typeof site>,matched:number){
    await this.writeWhenFree(()=>this.observe(id,p,matched));
  }
  private change<T>(fn:(orders:Order[])=>T){
    const lock=this.file+'.lock';
    try{writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}
    catch(error){
      if(error instanceof Error&&'code' in error&&error.code==='EEXIST')throw new BoardContention('Work board locked or not writable');
      throw error;
    }
    try{
      const orders=this.list(),prior=JSON.stringify(orders),result=fn(orders);
      if(JSON.stringify(orders)===prior)return result;
      const next=this.file+'.'+randomUUID();
      const serialized=JSON.stringify(z.array(record).max(64).parse(orders));
      if(Buffer.byteLength(serialized)>131072)throw Error('Work board full; archive finished orders');
      writeFileSync(next,serialized,{flag:'wx',mode:0o600});
      if(lstatSync(this.file,{throwIfNoEntry:false})){
        const previous=next+'.old';
        copyFileSync(this.file,previous);
        renameSync(previous,this.file+'.bak');
      }
      renameSync(next,this.file);
      return result;
    }finally{unlinkSync(lock);}
  }
  private filename(id:string){
    if(!/^[a-f0-9]{64}$/.test(id))throw Error('Invalid blueprint ID');
    return this.file+'.'+id+'.geometry';
  }
  restore(id:string){
    const file=this.filename(id);
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if(!stat)return;
    if(!stat.isFile()||stat.nlink!==1||stat.size>3145728)throw Error('Invalid saved geometry');
    return restoreBlueprint(JSON.parse(readFileSync(file,'utf8')),id);
  }
  private persist(bp:Blueprint){
    if(this.restore(bp.blueprintId))return;
    const file=this.filename(bp.blueprintId);
    const tmp=file+'.'+randomUUID();
    const parts=bp.cells.map(({x,y,z,block})=>({x,y,z,block}));
    writeFileSync(tmp,JSON.stringify({size:bp.size,parts}),{flag:'wx',mode:0o600});
    renameSync(tmp,file);
  }
  library(){
    const file=this.file+'.catalog';
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if(!stat)return [];
    if(!stat.isFile()||stat.nlink!==1||stat.size>524288)throw Error('Invalid design catalog');
    return library.parse(JSON.parse(readFileSync(file,'utf8')));
  }
  save(entry:Entry,bp:Blueprint){
    if(entry.blueprintId!==bp.blueprintId)throw Error('Mismatched design');
    this.change(()=>{
      const records=this.library();
      const name=(s:string)=>s.replace(/\s+/g,'').toLowerCase();
      if(records.some(r=>name(entry.name)===name(r.name)))throw Error('Name already exists');
      const data=library.parse([...records,entry]);
      this.persist(bp);
      const file=this.file+'.catalog',temp=file+'.'+randomUUID();
      writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
      if(records.length){
        copyFileSync(file,temp+'.old');
        renameSync(temp+'.old',file+'.bak');
      }
      renameSync(temp,file);
    });
  }
  divide(input:unknown,bp:Blueprint){
    const {axis,zones,...spec}=divide.parse(input);
    if(bp.blueprintId!==spec.blueprintId||bp.size[axis]<zones)throw Error('Invalid partition');
    const pieces=Array.from({length:zones},(_,i)=>{
      const start=Math.floor(i*bp.size[axis]/zones),end=Math.floor((i+1)*bp.size[axis]/zones);
      const parts=bp.cells.filter(c=>c[axis]>=start&&c[axis]<end)
        .map(({x,y,z,block})=>({x,y,z,block,[axis]:(axis==='x'?x:z)-start}));
      if(!parts.length)throw Error('Empty zone; choose another axis or fewer zones');
      const tile=importBlueprint({parts});
      const req={...spec,blueprintId:tile.blueprintId,[axis]:spec[axis]+start,
        title:spec.title.slice(0,54)+' '+(i+1)+'/'+zones};
      return {req,tile};
    });
    return this.change(orders=>pieces.map(({req,tile})=>this.insert(orders,req,tile)));
  }
  add(input:unknown,bp:Blueprint,kind?:Kind){
    return this.change(orders=>{
      const order=this.insert(orders,input,bp);
      if(kind)order.kind=kind;
      return order;
    });
  }
  addEngineering(jobs:Job[],expires:number){
    return this.change(orders=>{
      if(Date.now()>=expires)throw Error('Plan expired; review again');
      const added:Order[]=[];
      for(const job of jobs){
        const after=job.after===undefined?undefined:added[job.after].orderId;
        const o=this.insert(orders,{...job.site,title:job.title,after},job.design,false);
        o.kind=job.kind;
        added.push(o);
      }
      z.array(record).max(64).parse(orders);
      for(const job of jobs)this.persist(job.design);
      return added;
    });
  }
  report(){return workReport(this.list(),this.clock());}
  assign(spec:Roster,ticket?:{signature:string;expires:number}){
    if(!ticket)return scheduleWork(this.list(),spec,this.clock());
    return this.change(orders=>{
      const now=this.clock();
      const result=scheduleWork(orders,spec,now);
      if(ticket.signature!==result.signature||Date.now()>=ticket.expires)throw Error('Dispatch expired or changed; review again');
      for(const a of result.assignments){
        const o=orders.find(row=>row.orderId===a.orderId)!;
        if(!this.restore(o.blueprintId))throw Error('Missing geometry; dispatch cancelled');
        o.owner=a.worker;o.state='active';o.updated=now;o.until=now+300000;
      }
      return result;
    });
  }
  expired(id:string){return checkTakeover(this.list(),id,this.worker,this.clock());}
  takeover(expected:Order,matched:number,expires:number){
    return this.change(orders=>{
      const now=this.clock();
      const o=checkTakeover(orders,expected.orderId,this.worker,now,expected);
      if(Date.now()>=expires||matched<0||matched>o.blocks)throw Error('Invalid or expired takeover');
      o.matched=matched;o.updated=now;
      if(matched===o.blocks){o.state='complete';delete o.owner;delete o.until;}
      else {o.owner=this.worker;o.until=now+300000;}
      return o;
    });
  }
  private projectFile(id:string){
    if(!/^[a-f0-9]{64}$/.test(id))throw Error('Invalid city project ID');
    return this.file+'.'+id+'.city';
  }
  cityProject(id:string):unknown{
    const file=this.projectFile(id);
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if(!stat)return;
    if(!stat.isFile()||stat.nlink!==1||stat.size>262144)throw Error('Invalid city project file');
    const data=readFileSync(file,'utf8');
    if(createHash('sha256').update(data).digest('hex')!==id)throw Error('City project digest mismatch');
    return JSON.parse(data);
  }
  addCity(id:string,project:unknown,items:{sector:number;origin:Point;design:Blueprint;matched:number}[]){
    const data=JSON.stringify(project);
    if(Buffer.byteLength(data)>262144||createHash('sha256').update(data).digest('hex')!==id)throw Error('Invalid city record');
    if(!items.length||items.length>4||new Set(items.map(r=>r.sector)).size!==items.length)throw Error('Invalid city batch');
    return this.change(orders=>{
      const fresh:Blueprint[]=[];
      const result=items.map(({sector,origin,design,matched})=>{
        const prior=orders.find(o=>o.city?.projectId===id&&o.city.sector===sector);
        if(prior){
          if(prior.blueprintId!==design.blueprintId||prior.x!==origin.x||prior.y!==origin.y||prior.z!==origin.z||
            prior.state==='complete'||!this.restore(prior.blueprintId))throw Error('Review existing city order before scheduling');
          return {created:false,order:prior};
        }
        const order=this.insert(orders,{...origin,blueprintId:design.blueprintId,title:'City '+id.slice(0,8)+' #'+sector},design,false);
        order.city={projectId:id,sector};
        order.matched=matched;
        fresh.push(design);
        return {created:true,order};
      });
      // Validate the whole set before persisting any geometry. Only the final
      // order file rename publishes work to other instances.
      z.array(record).max(64).parse(orders);
      if(!this.cityProject(id)){
        const file=this.projectFile(id),tmp=file+'.'+randomUUID();
        writeFileSync(tmp,data,{flag:'wx',mode:0o600});
        renameSync(tmp,file);
      }
      for(const design of fresh)this.persist(design);
      return result;
    });
  }
  private insert(orders:Order[],input:unknown,bp:Blueprint,persist=true){
    const spec=create.parse(input);
    if(bp.blueprintId!==spec.blueprintId||spec.y+bp.size.y>320||spec.x+bp.size.x>29999981||spec.z+bp.size.z>29999981)throw Error('Invalid blueprint site');
    if(spec.after&&!orders.some(o=>o.orderId===spec.after))throw Error('Unknown prerequisite');
    const order:Order={...spec,orderId:randomUUID(),size:bp.size,blocks:bp.blocks,matched:0,state:'open',updated:this.clock()};
    if(orders.some(o=>o.state!=='complete'&&overlap(o,order)))throw Error('Another order reserves this volume');
    if(persist)this.persist(bp);
    orders.push(order);
    return order;
  }
  dispatchStatus(projectId:string){
    return dispatchStatus(this.list(),projectId,this.clock());
  }
  dispatch(spec:Dispatch,ticket?:{signature:string;until:number}){
    if(!ticket)return schedule(this.list(),spec,this.clock());
    return this.change(orders=>{
      const result=schedule(orders,spec,this.clock());
      if(ticket.signature!==result.signature||Date.now()>=ticket.until)throw Error('Dispatch expired or changed; review again');
      for(const a of result.assignments){
        const o=orders.find(job=>job.orderId===a.orderId)!;
        if(!this.restore(o.blueprintId))throw Error('Missing geometry; dispatch cancelled');
      }
      return result;
    });
  }
  deliveries(){
    const now=this.clock();
    return this.list().flatMap(o=>o.delivery?[{...o.delivery,locked:holds(o.delivery,now)}]:[]);
  }
  reserveDelivery(expected:Order,spec:Request,stored:number,carried:number,extra?:Receipt[]){
    return this.change(orders=>{
      const now=this.clock();
      const order=orders.find(o=>o.orderId===spec.orderId);
      if(!order?.city||JSON.stringify(order)!==JSON.stringify(expected))
        throw Error('Order changed; review delivery again');
      if(order.state!=='paused'||order.supplyHold!==this.worker)this.require(orders,spec.orderId,order);
      const requested=endpoints(spec);
      for(const o of orders){
        const d=o.delivery;
        if(!holds(d,now))continue;
        if(o===order||d.worker===this.worker||endpoints(d).some(id=>requested.includes(id)))
          throw Error('Worker, order or chest already reserved');
      }
      const until=Math.min(now+90000,order.until??Infinity);
      if(JSON.stringify(spec.extra)!==JSON.stringify(extra?.map(({item,count})=>({item,count}))))
        throw Error('Material list changed');
      const delivery=deliveryRecord.parse({...spec,...(extra?{extra}:{}),deliveryId:randomUUID(),worker:this.worker,
        state:'reserved',updated:now,until,stored,carried});
      order.delivery=delivery;
      return delivery;
    });
  }
  // Compare the entire prior receipt inside the same lock used for lease changes.
  // No network calls are made under the filesystem lock.
  advanceDelivery(expected:Delivery,state:Delivery['state'],atSite?:number){
    return this.change(orders=>{
      const now=this.clock();
      const order=orders.find(o=>o.orderId===expected.orderId);
      const d=order?.delivery;
      if(!d||d.worker!==this.worker||!isDeepStrictEqual(d,expected))
        throw Error('Delivery changed or owned by another worker');
      const allowed:Record<Delivery['state'],Delivery['state'][]>={
        loading:['picking','cancelled'],unloading:['dropping','cancelled'],
        reserved:['picking','cancelled'],picking:['carrying','closed'],
        carrying:[d.mode==='carry'?'delivered':'dropping','cancelled'],
        dropping:['delivered','closed'],delivered:[],cancelled:[],closed:[]
      };
      if(!allowed[d.state].includes(state))throw Error('Invalid delivery transition');
      if(state==='picking'&&d.state==='reserved'&&d.until<=now)throw Error('Delivery reservation expired');
      if(state==='closed'&&now-d.updated<300000)throw Error('Wait five minutes and inspect both inventories before closing');
      if(state==='dropping'&&atSite===undefined)throw Error('Missing site chest balance');
      if(state==='dropping')currentLine(d,false).atSite=atSite;
      if(d.state==='picking'&&state==='carrying'){
        d.picked=picked(d)+1;
        if(d.picked<cargo(d).length)state='loading';
      }
      if(d.state==='dropping'&&state==='delivered'){
        d.deposited=deposited(d)+1;
        if(d.deposited<cargo(d).length)state='unloading';
      }
      d.state=state;
      d.updated=now;
      return d;
    });
  }
  next(){
    return this.change(orders=>{
      const now=this.clock();
      const available=orders.filter(o=>!holds(o.delivery,now)&&(o.state==='open'||(o.state==='active'&&(o.until??0)<=now)));
      const work=available.sort(byPriority).find(o=>!o.after||orders.some(p=>p.orderId===o.after&&p.state==='complete'));
      if(!work)return null;
      if(!this.restore(work.blueprintId))throw Error('Re-import original blueprint to recover this legacy order');
      work.owner=this.worker;work.state='active';work.until=now+300000;work.updated=now;
      return work;
    });
  }
  refill(expected:Order,action:'pause'|'resume',matched:number){
    return this.change(orders=>{
      const o=orders.find(job=>job.orderId===expected.orderId);
      if(!o?.city||holds(o.delivery,this.clock())||JSON.stringify(o)!==JSON.stringify(expected)||matched<0||matched>=o.blocks)
        throw Error('City order changed; review refill again');
      if(action==='pause'){
        this.require(orders,o.orderId,o);
        o.state='paused';
        o.supplyHold=this.worker;
        delete o.owner;
        delete o.until;
      }else{
        if(o.state!=='paused'||o.supplyHold!==this.worker)throw Error('Not your supply hold');
        if(!this.restore(o.blueprintId))throw Error('Missing city geometry');
        delete o.supplyHold;
        o.owner=this.worker;
        o.state='active';
        o.until=this.clock()+300000;
      }
      o.updated=this.clock();
      o.matched=matched;
      return o;
    });
  }
  update(input:unknown){
    const {orderId,action}=request.parse(input);
    return this.change(orders=>{
      const o=orders.find(job=>job.orderId===orderId);
      if(!o)throw Error('Unknown order');
      if(holds(o.delivery,this.clock()))throw Error('Finish or release the active delivery first');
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
        delete o.supplyHold;
        o.state=action==='pause'?'paused':'open';
      }
      o.updated=this.clock();
      return o;
    });
  }
  private require(orders:Order[],id:string,p:z.infer<typeof site>){
    const o=orders.find(item=>item.orderId===id);
    if(!o||holds(o.delivery,this.clock())||o.owner!==this.worker||o.state!=='active'||(o.until??0)<=this.clock())throw Error('Claim a fresh work lease');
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
  registerDispatch(factory,board);
  factory.registerTool('split-work-order','Persist a blueprint as 2–8 disjoint X/Z strips and queue the entire set atomically. Use for independent sections, not cross-zone mechanisms.',
    divide.shape,async args=>reply({orders:await board.writeWhenFree(()=>board.divide(args,find(args.blueprintId)))}),()=>true);
  factory.registerTool('claim-next-order','Claim the highest-priority open or expired order with satisfied dependencies. No automatic execution.',{},
    async()=>reply({worker:board.worker,order:await board.writeWhenFree(()=>board.next())}),()=>true);
  factory.registerTool('queue-blueprint','Save a non-overlapping work order. Optional after references an earlier order. Local disk only.',
    create.shape,async args=>reply(await board.writeWhenFree(()=>board.add(args,find(args.blueprintId)))),()=>true);
  factory.registerTool('list-work-orders','Local dashboard: last scanned progress and leases. New orders retain validated geometry for restart.',{},
    async()=>reply({worker:board.worker,now:Date.now(),orders:board.list()}),()=>true);
  factory.registerTool('manage-work-order','Claim or renew for five minutes, release, pause, resume, or archive a finished/paused job. Does not place blocks.',
    request.shape,async args=>reply(await board.writeWhenFree(()=>board.update(args))),()=>true);
}
