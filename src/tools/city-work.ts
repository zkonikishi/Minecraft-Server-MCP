import { endpoints,holds } from './delivery-model.js';
import { allocateCity,citySupplySchema,planCitySupply,sources } from './city-supply.js';
import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import type { WorkBoard } from './work-board.js';
import { citySectors,planCity,sectorSchema } from './city.js';
import { scanBlueprint,siteSchema } from './blueprint-tools.js';
import { runtimePosition } from './coordinate-utils.js';
import { solidGround } from './foundation.js';
import { clear,projectSchema,requirePlayer,riverAt,surveyCity,surveySchema,type CityProject } from './city-survey.js';

const key=z.string().regex(/^[a-f0-9]{64}$/);
const reviewSchema=z.object({
  project:z.union([key,projectSchema]).describe('Project ID from survey or saved work, or {city,cityId,origin}'),
  sectors:z.array(sectorSchema.shape.sector).min(1).max(4)
}).strict();
const digest=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)).digest('hex');

export function checkCityWork(bot:Bot,project:CityProject,sectors:number[],allowed:Set<string>,board?:WorkBoard){
  requirePlayer(bot);
  if(sectors.length<1||sectors.length>4||new Set(sectors).size!==sectors.length)throw Error('Choose 1–4 distinct sectors');
  const {origin:base,...ref}=project;
  const projectId=digest(project);
  const orders=board?.list()??[];
  const tiles=citySectors(ref,sectors);
  const sites=tiles.map(({design,report:tile,terrain})=>{
    const {offset,sector}=tile;
    const origin={x:base.x+offset.x,y:base.y+offset.y,z:base.z+offset.z};
    const site=siteSchema.parse({...origin,blueprintId:design.blueprintId});
    if(origin.y< -63)throw Error('No space below city sector');
    const {report,pending,pendingParts}=scanBlueprint(bot,design,site,allowed);
    const issues:{reason:string;point:typeof origin;actual:string}[]=[];
    let conflicts=report.conflictCount;
    const issue=(reason:string,point:typeof origin,actual:string)=>{
      conflicts++;
      if(issues.length<8)issues.push({reason,point,actual});
    };
    const existing=orders.find(o=>o.city?.projectId===projectId&&o.city.sector===sector);
    for(const o of orders){
      if(o===existing||o.state==='complete')continue;
      if((['x','y','z'] as const).every(a=>o[a]<origin[a]+design.size[a]&&origin[a]<o[a]+o.size[a]))
        issue('reserved',origin,o.orderId);
    }
    if(existing?.state==='complete'&&report.remaining)issue('completed_order_changed',origin,existing.orderId);

    // Check only columns with planned geometry. Reserved pads are not touched.
    // The lowest planned cell on dry land must sit on a full approved surface.
    const occupied=new Set(design.cells.map(p=>p.y*16384+p.z*128+p.x));
    const seen=new Set<number>();
    const support:string[]=[];
    for(const p of design.cells){
      const col=p.z*128+p.x;
      if(seen.has(col))continue;
      seen.add(col);
      const x=origin.x+p.x,z=origin.z+p.z;
      const dx=offset.x+p.x,dz=offset.z+p.z;
      const river=terrain&&riverAt(ref.city.terrain!.rivers,dx,dz);
      const start=river?base.y+terrain.surface(dx,dz):origin.y+p.y;
      const below={x,y:start-1,z};
      const block=bot.blockAt(runtimePosition(below),false);
      support.push(block?.name??'unloaded');
      if(!block)issue('unloaded',below,'unloaded');
      else if(river?block.name!=='water'||String(Reflect.get(block.getProperties(),'level'))!=='0':!solidGround(block))
        issue(river?'water_changed':'unsupported',below,block.name);
      // Inspect voids between planned cells, two blocks of walking clearance
      // above the road and the air gap below a bridge.
      const limit=Math.max(origin.y+design.size.y,origin.y+p.y+3);
      if(limit>320)throw Error('City clearance exceeds world height');
      for(let y=start;y<limit;y++){
        if(occupied.has((y-origin.y)*16384+col))continue;
        const point={x,y,z};
        const actual=bot.blockAt(runtimePosition(point),false);
        if(!actual||!clear.has(actual.name))issue(actual?'clearance':'unloaded',point,actual?.name??'unloaded');
      }
    }
    const signature=digest([pending.map(p=>p.point),support,existing?.orderId]);
    const item={sector,origin,design,matched:report.matched};
    const summary={sector,site,matched:report.matched,remaining:report.remaining,manual:report.manualCount,
      conflicts,examples:[...report.conflicts,...issues].slice(0,8),orderId:existing?.orderId};
    return {signature,item,summary,pendingParts,existing};
  });
  const blocked=sites.some(s=>s.summary.conflicts);
  const pending=sites.filter(s=>s.summary.remaining);
  return {projectId,signature:digest(sites.map(s=>s.signature)),items:pending.map(s=>s.item),
    outstanding:pending.map(s=>({sector:s.item.sector,cells:s.pendingParts,order:s.existing})),
    sectors:sites.map(s=>s.summary),state:blocked?'blocked':pending.length?'ready':'satisfied'};
}

type Review={project:CityProject;sectors:number[];signature:string;bot:WeakRef<Bot>;until:number};
export function registerCityWork(factory:ToolFactory,getBot:()=>Bot,allowed:Set<string>,board?:WorkBoard){
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  const projects=new Map<string,CityProject>(),reviews=new Map<string,Review>();
  function remember(p:CityProject){
    const project=projectSchema.parse(p);
    const projectId=digest(project);
    projects.delete(projectId);
    if(projects.size>=4)projects.delete(projects.keys().next().value!);
    projects.set(projectId,project);
    return projectId;
  }
  function resolve(value:string|CityProject){
    if(typeof value!=='string')return value;
    const project=projects.get(value)??board?.cityProject(value);
    if(!project)throw Error('Unknown city project; provide city, cityId and origin');
    return projectSchema.parse(project);
  }
  factory.registerTool('survey-city-terrain','Read loaded 26.4 overworld columns, bounded by origin.y and relief. Supply straight river strips for source water. No movement, chunk requests, orders or placements.',
    surveySchema.shape,async input=>{
      const {plan,origin,sampled,waterColumns}=await surveyCity(getBot,input);
      const {city,...summary}=plan;
      const projectId=remember({origin,city,cityId:summary.cityId});
      return reply({...summary,origin,sampled,waterColumns,projectId,read:{tool:'read-city-project',args:{projectId}},next:{tool:'review-city-work',args:{project:projectId,sectors:[0]}}});
    },undefined,true);
  factory.registerTool('plan-city-supply','Offline full city or priority sectors. Budget finished items from worker inventories and shared warehouse snapshots once per plan. No reservations, transfers or crafting.',
    citySupplySchema.shape,async args=>reply(planCitySupply(args,allowed)),()=>true);
  const live=reviewSchema.extend(sources);
  factory.registerTool('review-city-supply','Check 1–4 loaded sectors and allocate missing blocks only. Current backpack is read automatically. Supply other worker snapshots and warehouses. No stock is locked or withdrawn.',
    live.shape,async args=>{
      const {project,sectors,workers,warehouses}=live.parse(args);
      const bot=getBot(),scan=checkCityWork(bot,resolve(project),sectors,allowed,board);
      const summary={projectId:scan.projectId,state:scan.state,sectors:scan.sectors,basis:'remaining'};
      if(scan.state!=='ready')return reply(summary);
      const id=board?.worker??'local';
      if(workers.some(w=>w.id===id))throw Error('Current worker inventory is read automatically');
      const inventory=bot.inventory.items().map(i=>({item:i.name,count:i.count}));
      const jobs=scan.outstanding.map(({sector,cells,order})=>{
        const owner=order?.state==='active'&&(order.until??0)>Date.now()?order.owner:order?.supplyHold;
        return {sector,cells,owner,orderId:order?.orderId};
      });
      const locked=new Set(board?.deliveries().filter(d=>d.locked).flatMap(endpoints));
      const available=warehouses.filter(w=>!locked.has(w.id));
      return reply({...summary,currentWorker:id,lockedChests:[...locked],
        ...allocateCity(jobs,{workers:[{id,inventory},...workers],warehouses:available},allowed)});
    },undefined,true);
  const status=z.object({projectId:key}).strict();
  factory.registerTool('read-city-project','Read full city, relative heights, cityId and origin for offline export or recovery. Last four projects in memory; confirmed orders also save the project locally.',
    status.shape,async input=>reply(resolve(status.parse(input).projectId)),()=>true);
  factory.registerTool('review-city-work','Check up to four loaded sectors for support, headroom, target and reservation conflicts. Review is read-only, not permission to build.',
    reviewSchema.shape,async input=>{
      const spec=reviewSchema.parse(input);
      const project=resolve(spec.project),bot=getBot();
      const {state,projectId,signature,sectors}=checkCityWork(bot,project,spec.sectors,allowed,board);
      remember(project);
      if(state!=='ready'||!board)return reply({state,projectId,sectors,queueAvailable:!!board});
      const reviewId=randomUUID(),until=Date.now()+90000;
      if(reviews.size>=8)reviews.delete(reviews.keys().next().value!);
      reviews.set(reviewId,{project,sectors:spec.sectors,signature,bot:new WeakRef(bot),until});
      return reply({state,projectId,sectors,reviewId,until,next:{tool:'queue-city-work',args:{reviewId},requiresConfirmation:true}});
    },undefined,true);
  if(!board)return;
  const submit=z.object({reviewId:z.string().uuid(),confirm:z.literal(true)}).strict();
  factory.registerTool('queue-city-work','Confirm only the reviewed local work orders. Rescans every sector and rejects changes. No claiming or block placement.',
    submit.shape,async input=>{
      const {reviewId}=submit.parse(input);
      const review=reviews.get(reviewId);
      if(!review)throw Error('Review city work again');
      reviews.delete(reviewId);
      return reply(await board.writeWhenFree(()=>{
        const bot=getBot();
        if(review.bot.deref()!==bot||Date.now()>=review.until)throw Error('Session changed or review expired');
        const scan=checkCityWork(bot,review.project,review.sectors,allowed,board);
        if(scan.state!=='ready'||review.signature!==scan.signature)throw Error('City site changed; review again');
        const orders=board.addCity(scan.projectId,review.project,scan.items);
        return {projectId:scan.projectId,orders};
      }));
    },undefined,true);
  factory.registerTool('city-work-status','Read saved city checkpoints and next claim or preview steps. Local only; not a live scan. Missing sectors may already be satisfied or archived.',
    status.shape,async input=>{
      const {projectId}=status.parse(input);
      const saved=board.cityProject(projectId);
      if(!saved)throw Error('No saved city orders for this project');
      const project=projectSchema.parse(saved),plan=planCity(project.city);
      if(plan.cityId!==project.cityId)throw Error('Stored city differs from its plan');
      const orders=board.list().filter(o=>o.city?.projectId===projectId);
      const sectors=plan.sectors.map(({sector})=>{
        const order=orders.find(o=>o.city?.sector===sector);
        if(!order)return {sector,state:'untracked'};
        const {state,orderId,owner,until,x,y,z,blueprintId,matched,blocks}=order;
        const expired=state==='active'&&(until??0)<=Date.now();
        const waiting=!!order.after&&!orders.some(o=>o.orderId===order.after&&o.state==='complete');
        const next=waiting?null:holds(order.delivery,Date.now())?{tool:'list-city-deliveries',args:{}}:
          state==='paused'&&order.supplyHold?
          (order.supplyHold===board.worker?{tool:'review-city-refill',args:{orderId}}:null):
          state==='paused'?{tool:'manage-work-order',args:{action:'resume',orderId}}:
          state==='open'||expired?{tool:'manage-work-order',args:{action:'claim',orderId}}:
          state==='active'&&owner===board.worker?{tool:'plan-blueprint-stage',args:{x,y,z,blueprintId,orderId}}:null;
        return {sector,state,orderId,owner,waiting,after:order.after,priority:order.priority??0,supplyHold:order.supplyHold,expired,matched,blocks,next};
      });
      return reply({projectId,cityId:project.cityId,origin:project.origin,sectors,worker:board.worker});
    },()=>true);
}
