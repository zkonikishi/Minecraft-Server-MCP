import { supports,TemporaryColumns } from './temporary-columns.js';
import { baseItem } from './placement-rules.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import type { Blueprint } from './blueprint-model.js';
import type { WorkBoard } from './work-board.js';
import type { Point } from './structure-reader.js';
import { batchSchema,scanBlueprint,stances } from './blueprint-tools.js';
import { sourceOptions,quote,prepare,type Quote,type SourceProgress } from './build-sources.js';
import { navigationFields,startRoute } from './navigation-tools.js';
import { runtimePosition } from './coordinate-utils.js';

const schema=batchSchema.omit({maxBlocks:true,sources:true}).extend({
  temporaryDirt:z.boolean().default(false).describe('Authorize the listed in-volume dirt supports and removal in this run only. Max 12, height 3.'),
  limit:z.number().int().min(1).max(64).default(16),
  moves:z.number().int().min(0).max(8).default(0).describe('Allow up to this many nearby non-digging routes, 0 disables walking'),
  sources:sourceOptions.omit({harvest:true}).optional(),
  seconds:z.number().int().min(5).max(45).default(30)
});
type Spec=z.infer<typeof schema>;
type Scan=ReturnType<typeof scanBlueprint>;
type Targets=Scan['cells'];
type Result={state:string;reason?:string;confirmed:Point[];pending?:Point};
type Context={
  find:(id:string)=>Blueprint; getBot:()=>Bot; allowed:Set<string>; board?:WorkBoard;
  busy:()=>boolean; invalidate:()=>void;
  place:(bot:Bot,spec:Spec,scan:Scan,targets:Targets,check:()=>void)=>Promise<Result|null>;
};
type Run={
  runId:string; expiresAt:number; spec:Spec; state:'preview'|'running'|'cancelled'|'failed'|'uncertain'|'completed'|'partial'|'blocked';
  supports:Point[];installed:Point[];removed:Point[];removing?:Point;
  targets:Targets; confirmed:Point[]; moves:Point[]; batches:number; reason?:string;
  stopRequested:boolean; pending?:Point; stage:Scan['report']; supplies:{material:string;required:number;stock:number;missing:number;quote?:Quote;progress:SourceProgress}[];
};
const key=(p:Point)=>[p.x,p.y,p.z].join(',');
const stock=(bot:Bot,name:string)=>bot.inventory.items().reduce((n,s)=>s.name===name?n+s.count:n,0);
const events=['death','end','respawn','kicked','error'] as const;
const navigation=z.object(navigationFields);
function ensureIdle(bot:Bot){
  if(bot.pathfinder.goal||bot.pathfinder.isMoving()||bot.currentWindow||bot.inventory.selectedItem)throw Error('player_busy');
}
function safe(bot:Bot){
  if(!(bot.health>=10&&bot.food>=6)||bot.game.gameMode!=='survival'||bot.game.dimension!=='overworld')throw Error('unsafe_player_state');
}
export function registerRuns(factory:ToolFactory,ctx:Context){
  let current:Run|undefined;
  let owner:Bot|undefined;
  let detach=()=>{};
  let route:ReturnType<typeof startRoute>|undefined;
  const id={runId:z.string().uuid()};
  function reply(r:Run){
    const text=JSON.stringify(r);
    return {...factory.createResponse(text),structuredContent:JSON.parse(text)};
  }
  function lookup(runId:string){
    if(!current||current.runId!==runId)throw Error('Unknown or superseded run');
    if(current.state==='preview'&&Date.now()>=current.expiresAt){
      current.state='failed';current.reason='expired';detach();
    }
    return current;
  }
  function hold(bot:Bot){
    owner=bot;
    const invalidate=()=>{owner=undefined;};
    for(const e of events)bot.once(e,invalidate);
    detach=()=>{for(const e of events)bot.off(e,invalidate);owner=undefined;};
  }
  function lease(s:Spec,bp:Blueprint){
    if(s.orderId){
      if(!ctx.board)throw Error('Work board required');
      ctx.board.check(s.orderId,s);
    }else ctx.board?.checkFree(s,bp.size);
  }
  factory.registerTool('plan-blueprint-run','Preview a single-use run of up to 64 exact cells. Optionally quote a chest, craft planks or allow nearby walking. No harvesting. No placement until execute-blueprint-run.',
    schema.shape,async input=>{
      const s=schema.parse(input);
      if(ctx.busy()||current?.state==='running')throw Error('Busy');
      detach();current=undefined;ctx.invalidate();
      const bot=ctx.getBot(),bp=ctx.find(s.blueprintId);
      safe(bot);ensureIdle(bot);lease(s,bp);
      const {report:stage,pending}=scanBlueprint(bot,bp,s,ctx.allowed);
      const targets:Targets=[];
      for(const c of pending){
        if(s.layer!==undefined&&s.layer!==c.layer)continue;
        if(targets.length===s.limit||!ctx.allowed.has(c.block))break;
        targets.push(c);
      }
      const run:Run={runId:randomUUID(),state:'preview',spec:s,targets,supports:[],installed:[],removed:[],confirmed:[],moves:[],batches:0,stage,
        expiresAt:Date.now()+60000,stopRequested:false,supplies:[]};
      if(stage.conflictCount||!targets.length){
        run.state=stage.remaining?'blocked':'completed';
        run.reason=stage.conflictCount?'site_conflict':stage.remaining?'manual_or_empty_layer':undefined;
        if(s.orderId)ctx.board!.observe(s.orderId,s,stage.matched);
        current=run;return reply(run);
      }
      if(s.temporaryDirt)run.supports=supports(bot,bp,s,targets);
      hold(bot);
      try{
        const demand=new Map<string,number>();
        for(const t of targets){const item=baseItem(t.block);demand.set(item,(demand.get(item)??0)+1);}
        if(run.supports.length)demand.set('dirt',(demand.get('dirt')??0)+run.supports.length);
        if(demand.size>12)throw Error('Reduce limit to at most 12 materials per run');
        for(const [material,required] of demand){
          const have=stock(bot,material),missing=Math.max(0,required+s.reserve-have);
          const craftPlanks=!!s.sources?.craftPlanks&&['spruce_planks','oak_planks'].includes(material);
          const q=missing&&(s.sources?.chest||craftPlanks)?
            await quote(bot,{chest:s.sources?.chest,craftPlanks},material,missing,targets.map(t=>t.point)):undefined;
          if(owner!==bot||bot!==ctx.getBot())throw Error('session_changed');
          run.supplies.push({material,required,stock:have,missing,quote:q,progress:{withdrawn:0,gathered:0,crafted:0}});
          if(q?.deficit??missing){run.state='blocked';run.reason='missing_material';}
        }
        for(const p of run.supplies){
          if(p.quote?.batches){
            const logs=demand.get(p.quote.log)??0;
            if(p.quote.logs<p.quote.batches+logs){
              run.state='blocked';run.reason='logs_reserved_for_construction';
            }
          }
        }
        lease(s,bp);
        if(run.state==='blocked')detach();
        current=run;return reply(run);
      }catch(e){detach();throw e;}
    },undefined,true);
  factory.registerTool('get-blueprint-run','Read this run, including confirmed cells and pending evidence.',id,
    async ({runId})=>reply(lookup(runId)),()=>true);
  factory.registerTool('cancel-blueprint-run','Stop walking and prevent further actions. Already applied changes remain.',id,
    async ({runId})=>{
      const r=lookup(runId);
      if(r.state==='preview'){r.state='cancelled';detach();}
      else if(r.state==='running'){r.stopRequested=true;if(route?.state==='running')route.finish('cancelled','stopped');}
      else throw Error('No pending run');
      return reply(r);
    },()=>true);

  factory.registerTool('execute-blueprint-run','Confirm exactly the reviewed work once. Rescan after every batch. Stop on health, inventory, route, lease, session or site drift.',
    {...id,confirm:z.literal(true)},async ({runId,confirm})=>{
      const r=lookup(runId),bot=ctx.getBot(),s=r.spec;
      if(confirm!==true||r.state!=='preview'||owner!==bot||ctx.busy())throw Error('Review a fresh run on this connection');
      const bp=ctx.find(s.blueprintId);
      const deadline=Date.now()+s.seconds*1000;
      r.state='running';
      ctx.invalidate();
      const check=()=>{
        if(r.stopRequested)throw Error('cancelled');
        if(owner!==bot||ctx.getBot()!==bot||bot.inventory!==before)throw Error('session_changed');
        if(Date.now()>=deadline)throw Error('deadline');
        safe(bot);lease(s,bp);
      };
      const columns=new TemporaryColumns(bot);
      const baseline=r.stage.matched;
      const before=bot.inventory;
      const remaining=new Map(r.targets.map(t=>[key(t.point),t]));
      const scan=()=>{
        check();
        const data=scanBlueprint(bot,bp,s,ctx.allowed);
        const open=new Set(data.pending.map(c=>key(c.point)));
        if(data.report.conflictCount||data.report.matched!==baseline+r.confirmed.length||
          [...remaining.keys()].some(k=>!open.has(k)))throw Error('site_changed');
        return data;
      };
      try{
        ensureIdle(bot);scan();
        if(s.temporaryDirt&&JSON.stringify(supports(bot,bp,s,r.targets))!==JSON.stringify(r.supports))
          throw Error('support_plan_changed');
        for(const p of r.supplies)if(stock(bot,p.material)!==p.stock)throw Error('inventory_changed');
        for(const p of r.supplies){
          if(!p.quote)continue;
          scan();
          await prepare(bot,p.quote,p.progress,check,()=>{try{check();return true;}catch{return false;}});
        }
        for(const point of r.supports){
          const data=scan();
          columns.verify();
          const result=await ctx.place(bot,s,data,[{point,block:'dirt',layer:point.y-s.y}],check);
          if(result?.state==='uncertain'){r.pending=result.pending;r.state='uncertain';r.reason=result.reason;return reply(r);}
          if(!result||result.state!=='completed'||result.confirmed.length!==1)throw Error(result?.reason??'support_not_reachable');
          r.installed.push(point);columns.remember(point);
        }
        const visited=new Set<string>();
        for(;;){
          const data=scan();
          columns.verify();
          r.stage=data.report;
          if(s.orderId&&remaining.size)ctx.board!.observe(s.orderId,s,data.report.matched);
          if(!remaining.size){
            await columns.remove(check,r);
            r.stage=scan().report;
            if(s.orderId)ctx.board!.observe(s.orderId,s,r.stage.matched);
            r.state=r.stage.remaining?'partial':'completed';
            break;
          }
          const next=[...remaining.values()];
          const layer=next.filter(c=>c.layer===next[0].layer);
          const result=await ctx.place(bot,s,data,layer,check);
          if(result){
            r.batches++;
            for(const p of result.confirmed){
              if(!remaining.delete(key(p)))throw Error('unexpected_target');
              r.confirmed.push(p);
            }
            if(result.state==='uncertain'){r.pending=result.pending;r.state='uncertain';r.reason=result.reason;break;}
            if(result.state!=='completed'||!result.confirmed.length)throw Error(result.reason??'batch_failed');
            continue;
          }
          if(r.moves.length>=s.moves)throw Error('needs_position_or_support');
          const here=bot.entity.position;
          const choice=stances(bot,bp,s,layer[0].point,layer[0].block).find(p=>{
            const d=here.distanceTo(runtimePosition(p).offset(.5,0,.5));
            return d>.9&&d<=16&&!visited.has(key(p));
          });
          if(!choice)throw Error('no_stance');
          visited.add(key(choice));r.moves.push(choice);
          check();
          route=startRoute(bot,navigation.parse({...choice,range:0,timeoutMs:10000,maxRetries:0}));
          while(route.state==='running'){await sleep(100);check();}
          if(route.state!=='arrived')throw Error(route.report().reason??'route_failed');
          await sleep(200);
          ensureIdle(bot);
        }
      }catch(e){
        r.state=r.removing||r.supplies.some(p=>p.progress.pending)?'uncertain':r.stopRequested?'cancelled':'failed';
        r.reason=e instanceof Error?e.message:'interrupted';
      }finally{
        if(route?.state==='running')route.finish('cancelled','stopped');
        route=undefined;
        columns.close();
        detach();
      }
      return reply(r);
    },undefined,true);
}
