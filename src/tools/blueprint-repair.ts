import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import type { WorkBoard } from './work-board.js';
import type { Point } from './structure-reader.js';
import { importBlueprint,type Blueprint } from './blueprint-model.js';
import { scanBlueprint,siteSchema,type registerBlueprintLibrary } from './blueprint-tools.js';
import { baseItem } from './placement-rules.js';

type Site=z.infer<typeof siteSchema>;
const key=(p:Point)=>[p.x,p.y,p.z].join(',');
const transient=new Set(['lit','power','powered','extended','triggered','locked','enabled','occupied']);
type Kind='unloaded'|'occupied'|'state'|'dynamic'|'manual'|'missing';
type Issue={
  point:Point;relative:Point;expected:string;actual:string;kind:Kind;
  differences?:{property:string;expected:string;actual:string}[];
};
const actions:Record<Kind,string>={
  unloaded:'load_then_rescan',occupied:'inspect_manually',state:'correct_state_manually',
  dynamic:'wait_for_stable_state_then_rescan',manual:'place_manually',missing:'preview_placement'
};
const counts=()=>({unloaded:0,occupied:0,state:0,dynamic:0,manual:0,missing:0});

function inspect(bot:Bot,bp:Blueprint,site:Site,allowed:Set<string>){
  const {conflicts,pending,report}=scanBlueprint(bot,bp,site,allowed);
  const relative=(p:Point)=>({x:p.x-site.x,y:p.y-site.y,z:p.z-site.z});
  const issues=new Map<string,Issue>();
  const expected=new Map(bp.cells.map(c=>[key(c),c.props]));
  for(const c of conflicts){
    const local=relative(c.point);
    const issue:Issue={point:c.point,relative:local,expected:c.expected,actual:c.actual,
      kind:c.reason==='unloaded'?'unloaded':'occupied'};
    if(c.reason==='state_mismatch'){
      const changes=Object.entries(expected.get(key(local))!).map(([property,value])=>({
        property,expected:value,actual:String(Reflect.get(c.props??{},property))
      })).filter(p=>p.expected!==p.actual);
      issue.kind=changes.length && changes.every(p=>transient.has(p.property))?'dynamic':'state';
      issue.differences=changes;
    }
    issues.set(key(c.point),issue);
  }
  for(const p of pending){
    issues.set(key(p.point),{point:p.point,relative:relative(p.point),expected:p.block,actual:'air',
      kind:allowed.has(p.block)?'missing':'manual'});
  }
  const layers=bp.layers.map((total,layer)=>({layer,total,matched:total,...counts()}));
  const summary=counts(),selected=counts();
  const materials=new Map<string,number>();
  for(const p of issues.values()){
    const layer=layers[p.relative.y];
    layer.matched--;
    layer[p.kind]++;
    summary[p.kind]++;
    if(site.layer!==undefined && p.relative.y!==site.layer)continue;
    selected[p.kind]++;
    if(p.kind==='missing'){
      const item=baseItem(p.expected);
      materials.set(item,(materials.get(item)??0)+1);
    }
  }
  const inventory=bot.inventory.items();
  const supplies=[...materials].map(([name,required])=>{
    const available=inventory.filter(s=>s.name===name).reduce((n,s)=>n+s.count,0);
    return {name,required,available,missing:Math.max(0,required-available)};
  });
  return {issues,summary,selected,layers:layers.filter(l=>l.matched!==l.total),supplies,
    matched:report.matched,conflictCount:report.conflictCount};
}
type Result=ReturnType<typeof inspect>;
type Review={id:string;bot:WeakRef<Bot>;bp:Blueprint;site:Site;data:Result};
const pageSize=32;
function page(r:Review,offset:number){
  const all=[...r.data.issues.values()];
  const end=offset+pageSize;
  return {reviewId:r.id,offset,total:all.length,
    issues:all.slice(offset,end).map(p=>({...p,action:actions[p.kind]})),
    nextPage:end<all.length?{tool:'read-repair-plan',args:{reviewId:r.id,offset:end}}:null};
}

// Compare by world position, not totals: moving a gap is not a successful repair.
function compare(before:Result,now:Result){
  let resolved=0,added=0,changed=0,unchanged=0;
  const examples:{point:Point;before:string;after:string}[]=[];
  for(const [id,p] of before.issues){
    const current=now.issues.get(id);
    if(!current)resolved++;
    else if(JSON.stringify(p)!==JSON.stringify(current))changed++;
    else {unchanged++;continue;}
    if(examples.length<8)examples.push({point:p.point,before:p.kind,after:current?.kind??'matched'});
  }
  for(const [id,p] of now.issues)if(!before.issues.has(id)){
    added++;
    if(examples.length<8)examples.push({point:p.point,before:'matched',after:p.kind});
  }
  return {resolved,added,changed,unchanged,examples};
}

export function registerRepairTools(factory:ToolFactory,getBot:()=>Bot,find:ReturnType<typeof registerBlueprintLibrary>,allowed:Set<string>,board?:WorkBoard){
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  const reviews=new Map<string,Review>();
  const id=z.object({reviewId:z.string().uuid()}).strict();
  function lookup(reviewId:string){
    const r=reviews.get(reviewId);
    if(!r)throw Error('Unknown or expired review; plan again');
    return r;
  }
  function sameSession(r:Review,bot:Bot){
    if(r.bot.deref()!==bot)throw Error('Connection changed; plan again');
  }
  function review(bp:Blueprint,site:Site,before?:Review){
    const bot=getBot();
    if(before)sameSession(before,bot);
    const data=inspect(bot,bp,site,allowed);
    const r:Review={id:randomUUID(),bot:new WeakRef(bot),bp,site,data};
    if(reviews.size>=8)reviews.delete(reviews.keys().next().value!);
    reviews.set(r.id,r);
    const {summary,selected,layers,supplies,matched,conflictCount}=data;
    const status=conflictCount?'blocked':selected.missing?'plannable':selected.manual?'manual':
      data.issues.size?'layer_clear':'satisfied';
    const next=status!=='plannable'?null:board?
      {tool:'queue-repair',args:{...site,title:'补建 '+bp.blueprintId.slice(0,8),reviewId:r.id}}:
      {tool:'plan-blueprint-stage',args:site};
    return reply({...page(r,0),site,summary,selected,layers,supplies,matched,conflictCount,status,next,
      verify:{tool:'verify-blueprint-repair',args:{reviewId:r.id}},
      ...(before?{previous:before.id,changes:compare(before.data,data)}:{})});
  }
  factory.registerTool('plan-blueprint-repair','Read-only 26.4 blueprint diff. Review wrong properties, dynamic states and missing blocks. Layer limits materials and proposed repairs, not conflict checks. No order or placement.',
    siteSchema.shape,async args=>{
      const site=siteSchema.parse(args);
      return review(find(site.blueprintId),site);
    });
  const paging=id.extend({offset:z.number().int().min(0).max(8192)});
  factory.registerTool('read-repair-plan','Read a saved diff page without rescanning. Last eight reviews per process. Coordinates are absolute and relative.',
    paging.shape,async args=>{
      const q=paging.parse(args);
      return reply(page(lookup(q.reviewId),q.offset));
    },()=>true);
  factory.registerTool('verify-blueprint-repair','Rescan the original full blueprint in the same session. Compare resolved, added and changed issues and return a fresh review. No writes.',
    id.shape,async args=>{
      const before=lookup(id.parse(args).reviewId);
      return review(before.bp,before.site,before);
    });
  if(!board)return;
  const repair=siteSchema.extend({title:z.string().trim().min(1).max(64),reviewId:id.shape.reviewId.optional()});
  factory.registerTool('queue-repair','Create an unclaimed work order for missing supported cells only. Optional reviewId rejects a changed site. Occupied, mismatched or unloaded cells anywhere block the operation.',
    repair.shape,async args=>{
      const {title,reviewId,...site}=repair.parse(args);
      const before=reviewId?lookup(reviewId):undefined;
      const bp=before?.bp??find(site.blueprintId);
      if(before && (['blueprintId','x','y','z','layer'] as const).some(k=>site[k]!==before.site[k]))
        throw Error('Review does not match blueprint, origin or layer');
      const bot=getBot();
      // The board may wait on a foreign writer. Re-scan on every retry, before committing.
      return board.writeWhenFree(()=>{
        if(getBot()!==bot)throw Error('Connection changed; plan again');
        if(before)sameSession(before,bot);
        const data=inspect(bot,bp,site,allowed);
        if(before){
          const {resolved,changed,added}=compare(before.data,data);
          if(resolved||changed||added)throw Error('Site changed since review; plan again');
        }
        if(data.conflictCount)throw Error('Resolve occupied, mismatched or unloaded cells first');
        const parts=[...data.issues.values()].filter(p=>p.kind==='missing' &&
          (site.layer===undefined||p.relative.y===site.layer)).map(p=>({...p.relative,block:p.expected}));
        if(!parts.length)throw Error('No supported repairs required');
        const patch=importBlueprint({parts});
        const {x,y,z}=site;
        const order=board.add({x,y,z,title,blueprintId:patch.blueprintId},patch,'repair');
        return reply({order,skippedManual:data.selected.manual,original:bp.blueprintId,
          ...(before?{verify:{tool:'verify-blueprint-repair',args:{reviewId:before.id}}}:{})});
      });
    });
}
