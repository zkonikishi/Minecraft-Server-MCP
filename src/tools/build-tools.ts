import {requireBlocks} from '../version-rules.js';
import { registerEngineering } from './engineering-command.js';
import { registerWorkDispatch } from './work-dispatch.js';
import { registerDeliveries } from './city-delivery.js';
import {registerFabrication} from './fabrication.js';
import { registerStudio } from './studio.js';
import { baseItem,facingCorrect,placed,rules } from './placement-rules.js';
import { registerSiteTools } from './site-tools.js';
import { registerLogistics } from './logistics.js';
import { registerRuns } from './blueprint-run.js';
import { registerOrders,type WorkBoard } from './work-board.js';
import { registerBlueprintLibrary, siteSchema, batchSchema, scanBlueprint } from './blueprint-tools.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { runtimePosition } from './coordinate-utils.js';
import { scanSuite, stageSchema } from './project-stage.js';
import { sourceOptions, quote, prepare, type Quote, type SourceProgress } from './build-sources.js';
import { awaitBalance } from './confirmed-window.js';

const material = z.enum(['dirt','stone','cobblestone','oak_planks','spruce_planks','bricks','glass','stone_bricks','sea_lantern','blue_wool','white_wool','red_wool','black_wool','sandstone','smooth_stone','deepslate','polished_andesite','granite','andesite','diorite','birch_planks','jungle_planks','acacia_planks','dark_oak_planks','cherry_planks','mangrove_planks','bamboo_planks','quartz_block','white_concrete','black_concrete','deepslate_tiles','red_concrete','gray_concrete','light_gray_concrete','terracotta','tuff','mud_bricks','cobbled_deepslate','bookshelf','crafting_table','cartography_table','smithing_table']);
const axis = z.number().int().min(-29999980).max(29999980);
export const blueprint = z.object({
  x: axis, y: z.number().int().min(-2048).max(2048), z: axis,
  shape: z.enum(['floor','wall-x','wall-z']),
  width: z.number().int().min(1).max(4),
  rows: z.number().int().min(1).max(4).describe('Depth toward +Z for floor, height for walls'),
  material,
  sources:sourceOptions.optional(),
  reserve: z.number().int().min(0).max(4096).default(0)
}).strict();
const supply = z.object({item:z.string().regex(/^[a-z0-9_]{1,96}$/), minimum:z.number().int().min(1).max(4096)}).strict();
type Request = Omit<z.output<typeof blueprint>,'material'> & {material:string;expectedState?:string;sideFace?:Point};
type Point = {x:number; y:number; z:number};
type BuildBot = Bot & {
  _placeBlockWithOptions: (block: Block, face: ReturnType<typeof runtimePosition>,
    options: {forceLook:'ignore';swingArm:'right'})=>Promise<void>;
};
type Block = NonNullable<ReturnType<Bot['blockAt']>>;
type State = 'blocked' | 'satisfied' | 'preview' | 'running' | 'completed' | 'cancelled' | 'failed' | 'uncertain';

export function cells(input: Request) {
  const result: Point[] = [];
  for (let row=0; row<input.rows; row++) {
    for (let i=0; i<input.width; i++) {
      result.push({
        x: input.x + (input.shape === 'wall-z' ? 0 : i),
        y: input.y + (input.shape === 'floor' ? 0 : row),
        z: input.z + (input.shape === 'floor' ? row : input.shape === 'wall-z' ? i : 0)
      });
    }
  }
  return result;
}

const key = (p: Point) => [p.x,p.y,p.z].join(',');
const below = (p: Point) => ({...p,y:p.y-1});
const supportNames = new Set<string>([...material.options.filter(m=>!['crafting_table','cartography_table','smithing_table'].includes(m)),'grass_block','deepslate','stone_bricks','bedrock','andesite','granite','diorite','sandstone']);
const air = new Set(['air','cave_air','void_air']);
const supported = (b: Block) => supportNames.has(b.name) && b.shapes.some(s =>
  s.length === 6 && s.every((v,i)=>v===(i<3 ? 0 : 1)));
const at = (bot: Bot, p: Point) => bot.blockAt(runtimePosition(p),false);
const identity = (b: Block | null) => b ? b.name + ':' + b.stateId : null;
const count = (bot: Bot, name: string) => bot.inventory.items().reduce((n,i)=>n+(i.name===name ? i.count : 0),0);


// A cantilever can be extended from an exposed face, not through an existing floor.
// Only plain blocks may use this fallback. State-sensitive parts require a top face.
const horizontalFaces:Point[]=[{x:-1,y:0,z:0},{x:1,y:0,z:0},{x:0,y:0,z:-1},{x:0,y:0,z:1}];
function anchor(p:Point,face?:Point){
  return face?{x:p.x-face.x,y:p.y,z:p.z-face.z}:below(p);
}
function contact(p:Point,face?:Point){
  return face?runtimePosition(p).offset(.5-face.x*.5,.5,.5-face.z*.5):runtimePosition(p).offset(.5,0,.5);
}
function exposed(bot:Bot,p:Point,face:Point){
  const base=anchor(p,face),support=at(bot,base);
  if(!support||!supported(support))return false;
  const height:unknown=Reflect.get(bot.entity,'eyeHeight');
  const eye=runtimePosition(bot.entity.position).offset(0,typeof height==='number'?height:1.62,0);
  const delta=contact(p,face).minus(eye);
  const range=delta.norm();
  if(range>4.25||delta.x*face.x+delta.z*face.z>=-.01)return false;
  const hit=bot.world.raycast(eye,delta.normalize(),range+.01);
  // The installed synchronous runtime returns the intersected Block directly.
  const position=hit&&('position' in hit?hit.position:undefined);
  return !!position&&typeof position==='object'&&'x' in position&&'y' in position&&'z' in position&&
    position.x===base.x&&position.y===base.y&&position.z===base.z;
}

function obstacle(bot: Bot, p: Point) {
  const eye = bot.entity.position.offset(0,1.62,0);
  if (eye.distanceTo(runtimePosition(p).offset(0.5,0,0.5)) > 4.25) return 'out_of_reach';
  for (const e of [bot.entity,...Object.values(bot.entities)]) {
    if (e !== bot.entity && e.type !== 'player' && e.type !== 'mob') continue;
    const pos = e.position, r = (e.width || 0.6) / 2;
    if (pos.x+r>p.x && pos.x-r<p.x+1 && pos.z+r>p.z && pos.z-r<p.z+1 &&
        pos.y+(e.height || 1.8)>p.y && pos.y<p.y+1) return 'entity_in_way';
  }
  return null;
}

export function analyzeBuild(bot: Bot, request: Request) {
  const planned = new Set<string>();
  const targets = cells(request).map(point=>{
    const block = at(bot,point);
    const base = anchor(point,request.sideFace);
    const support = at(bot,base);
    const stacked = planned.has(key(base));
    const existing = block?.name === request.material;
    let problem: string | null = null;
    if (!block || !support) problem = 'unloaded';
    else if (!existing && !air.has(block.name)) problem = 'occupied';
    else if (!existing && !stacked && !supported(support)) problem = 'unsupported';
    else if (!existing) problem = obstacle(bot,point);
    if (!existing && !problem) planned.add(key(point));
    return {point, existing, problem, before:identity(block), support:identity(support), stacked};
  });
  const available = count(bot,request.material);
  const required = targets.filter(t=>!t.existing).length;
  const missing = Math.max(0,required + request.reserve - available);
  return {request, dimension:bot.game.dimension, targets, available, required, missing};
}

type Stage=ReturnType<typeof scanSuite>['report']|ReturnType<typeof scanBlueprint>['report'];
type Build = ReturnType<typeof analyzeBuild> & {
  buildId:string; expiresAt:number; state:State; confirmed:Point[];
  stage?:Stage;
  sourcing?:Quote; progress?:SourceProgress;
  reason?:string; pending?:Point; stopRequested:boolean;
};

const balance=(build:Build)=>build.available+(build.progress?.withdrawn??0)+(build.progress?.crafted??0)-build.confirmed.length;

function verify(bot: Bot, build: Build) {
  if (bot.health <= 0 || bot.game.dimension !== build.dimension || bot.game.gameMode !== 'survival') throw Error('session_changed');
  if (bot.currentWindow || bot.inventory.selectedItem || bot.pathfinder.goal || bot.pathfinder.isMoving()) throw Error('player_busy');
  if (count(bot,build.request.material) !== balance(build)) throw Error('inventory_changed');
  const done = new Set(build.confirmed.map(key));
  for (const t of build.targets) {
    const block = at(bot,t.point);
    if (done.has(key(t.point))) {
      if (!placed(block,build.request.material,build.request.expectedState)) throw Error('confirmed_block_changed');
      continue;
    }
    if (!block || identity(block) !== t.before) throw Error('target_changed');
    if (t.existing) continue;
    if(build.request.expectedState&&!facingCorrect(bot.entity.position,t.point,build.request.expectedState))throw Error('stance_changed');
    const base=anchor(t.point,build.request.sideFace);
    const support = at(bot,base);
    if (done.has(key(base)) ? support?.name !== build.request.material : identity(support) !== t.support) {
      throw Error('support_changed');
    }
    if(build.request.sideFace&&!exposed(bot,t.point,build.request.sideFace))throw Error('support_not_visible');
    const problem = obstacle(bot,t.point);
    if (problem) throw Error(problem);
  }
}

export function registerBuildTools(factory: ToolFactory, getBot: () => Bot, taskBusy: () => boolean,board?:WorkBoard) {
  const checks=new WeakMap<Build,()=>void>();
  let latest: Build | undefined;
  let owner: Bot | undefined;
  const observed = new WeakSet<Bot>();
  const id = {buildId:z.string().uuid()};
  const reply = (data:Record<string,unknown>) => {
    const text = JSON.stringify(data);
    return {...factory.createResponse(text),structuredContent:JSON.parse(text)};
  };
  function lookup(ref:string) {
    if (!latest || ref !== latest.buildId) throw Error('Unknown build; only the latest plan is retained');
    if (latest.state === 'preview' && Date.now() >= latest.expiresAt) {
      latest.state = 'failed';
      latest.reason = 'expired';
      owner = undefined;
    }
    return latest;
  }

  factory.registerTool('check-supplies','Check 1–16 exact client item names and return stock deficits. Does not move items.',
    {items:z.array(supply).min(1).max(16)},async ({items}:{items:z.output<typeof supply>[]})=>{
      if (new Set(items.map(i=>i.item)).size !== items.length) throw Error('Use one total per item');
      const bot=getBot();
      const stock=items.map(({item,minimum})=>{
        if (!Object.hasOwn(bot.registry.itemsByName,item)) throw Error('Unknown client item: '+item);
        const available=count(bot,item);
        return {item,minimum,available,missing:Math.max(0,minimum-available)};
      });
      return reply({ready:stock.every(i=>i.missing===0),stock});
    });

  async function preview(request:Request,stage?:Stage,checkOrder?:()=>void){
    if (latest?.state === 'running') throw Error('Build busy');
    const bot=getBot();
    if (bot.game.gameMode !== 'survival') throw Error('Requires survival mode');
    const analysis=analyzeBuild(bot,request);
    const {sources,material}=analysis.request;
    const blocked=analysis.targets.some(t=>t.problem);
    let sourcing:Quote|undefined;
    if(sources && analysis.required && analysis.missing && !blocked){
      if(taskBusy()) throw Error('Finish the active task first');
      let interrupted=false;
      const invalidate=()=>{interrupted=true;};
      const events=['death','end','respawn','kicked','error'] as const;
      for(const event of events) bot.once(event,invalidate);
      try {
        sourcing=await quote(bot,sources,material,analysis.missing,analysis.targets.map(t=>t.point));
        if(interrupted || getBot()!==bot || bot.game.dimension!==analysis.dimension ||
          count(bot,material)!==analysis.available) throw Error('Session or stock changed during preview');
      } finally {
        for(const event of events) bot.off(event,invalidate);
      }
    }
    const state:State = !analysis.required ? 'satisfied' :
      (sourcing?.deficit ?? analysis.missing) || blocked ? 'blocked' : 'preview';
    latest={...analysis,stage,sourcing,progress:sourcing?{withdrawn:0,gathered:0,crafted:0}:undefined,buildId:randomUUID(),state,expiresAt:Date.now()+60000,confirmed:[],stopRequested:false};
    if(checkOrder)checks.set(latest,checkOrder);
    owner=state==='preview' ? bot : undefined;
    if (!observed.has(bot)) {
      observed.add(bot);
      for (const event of ['death','respawn','end','kicked','error'] as const) bot.on(event,()=>{
        if (owner !== bot) return;
        owner=undefined;
        if (latest?.state==='preview') {
          latest.state='failed';
          latest.reason='session_changed';
        }
      });
    }
    return reply(latest);
  }

  factory.registerTool('plan-build','Preview a 4x4 or smaller floor/wall. Optional 26.4 sources may open and close a chest to quote stock; no transfers or digging until confirmation.',
    blueprint.shape,async args=>{
      const spec=blueprint.parse(args);
      requireBlocks(factory.target?.(),[spec.material]);
      return preview(spec);
    },undefined,true);

  factory.registerTool('plan-project-stage','Preview one reachable suite batch in 26.4 survival without commands. Same corner, rooms/use and style as plan-project suite. Confirm preview via execute-build and re-scan each time.',
    stageSchema.shape,async args=>{
      if(latest?.state==='running' || taskBusy()) throw Error('Busy');
      const bot=getBot();
      const {spec,report,cells}=scanSuite(bot,args);
      // A fresh scan, including a blocked scan, supersedes the previous preview.
      if(latest?.state==='preview') {latest.state='cancelled';owner=undefined;}
      if(report.conflicts.length) return reply({state:'blocked',reason:'site_changed_or_unloaded',stage:report});
      if(!cells.length) return reply({state:report.remaining?'phase_complete':'satisfied',stage:report});
      return selectBatch(bot,spec,report,cells);
    },undefined,true);

  const find=registerBlueprintLibrary(factory,board?id=>board.restore(id):undefined);
  registerStudio(factory,find,board);
  registerLogistics(factory,getBot,find);
  if(board)registerOrders(factory,find,board);
  const allowed=new Set<string>([...material.options,...rules.keys()]);
  const job=registerFabrication(factory,getBot,find,allowed,()=>taskBusy()||latest?.state==='running',board);
  registerEngineering(factory,find,allowed,board);
  if(board)registerWorkDispatch(factory,board,getBot,allowed);
  registerSiteTools(factory,getBot,find,allowed,board);
  if(board)registerDeliveries(factory,getBot,board,allowed,()=>taskBusy()||latest?.state==='running');
  factory.registerTool('inspect-blueprint','Compare every non-air blueprint cell and explicit state against loaded 26.4 survival terrain. Returns shortages, manual work, conflict samples and possible standing positions. Does not move.',
    siteSchema.shape,async args=>{
      const spec=siteSchema.parse(args);
      const {report}=scanBlueprint(getBot(),find(spec.blueprintId),spec,allowed);
      return reply({...report,repair:report.remaining?{tool:'plan-blueprint-repair',args:spec}:null,state:report.conflictCount?'blocked':report.remaining?'incomplete':'satisfied'});
    });
  factory.registerTool('plan-blueprint-stage','Rescan an imported blueprint at its minimum corner and preview a reachable line. Optional sources may open a chest. Confirm once with execute-build then rescan. No commands, clearing or walking.',
    batchSchema.shape,async args=>{
      if(latest?.state==='running'||taskBusy())throw Error('Busy');
      if(latest?.state==='preview'){latest.state='cancelled';owner=undefined;}
      const spec=batchSchema.parse(args);
      const bp=find(spec.blueprintId);
      const bot=getBot();
      const {orderId}=spec;
      if(orderId&&!board)throw Error('Named instance with MCP_ENGINEERING_ROOT required');
      const checkOrder=board?()=>orderId?board.check(orderId,spec):board.checkFree(spec,bp.size):undefined;
      checkOrder?.();
      const {report,cells}=scanBlueprint(bot,bp,spec,allowed);
      if(orderId)await board!.checkpoint(orderId,spec,report.matched);
      if(report.conflictCount)return reply({state:'blocked',reason:'site_changed_or_unloaded',stage:report});
      if(!cells.length)return reply({state:report.remaining?'layer_complete':'satisfied',stage:report});
      const log=spec.sources?.harvest;
      if(log&&log.x>=spec.x&&log.x<spec.x+bp.size.x&&log.z>=spec.z&&log.z<spec.z+bp.size.z)
        throw Error('Harvest cannot overlap the blueprint site');
      return selectBatch(bot,spec,report,cells,checkOrder);
    },undefined,true);

  function selectBatch(bot:Bot,spec:{reserve:number;maxBlocks:number;sources?:Request['sources']},
    report:Stage,cells:{point:Point;block:string}[],checkOrder?:()=>void){
      const batch=choose(bot,spec,cells);
      if(!batch)return reply({state:'blocked',reason:'move_closer_or_place_manually',stage:report,next:cells.slice(0,6)});
      return preview({...batch,sources:spec.sources},report,checkOrder);
  }

  function choose(bot:Bot,spec:{reserve:number;maxBlocks:number;sideSupport?:boolean},cells:{point:Point;block:string}[]){
      const open=new Map(cells.map(c=>[key(c.point),c.block]));
      let best:Request|undefined;
      let needed:Request|undefined;
      for(const {point,block} of cells){
        if(!allowed.has(block))continue;
        const expectedState=rules.has(block)?block:undefined;
        if(expectedState&&!facingCorrect(bot.entity.position,point,block))continue;
        const item=baseItem(block);
        const available=count(bot,item)-spec.reserve;
        if(spec.sideSupport&&!best&&!expectedState&&available>0&&air.has(at(bot,below(point))?.name??'')&&!obstacle(bot,point)){
          const sideFace=horizontalFaces.find(face=>exposed(bot,point,face));
          if(sideFace)best={...point,material:item,shape:'wall-x',width:1,rows:1,reserve:spec.reserve,sideFace};
        }
        for(const shape of ['wall-x','wall-z'] as const){
          for(let width=1;width<=(expectedState?1:spec.maxBlocks);width++){
            const request={...point,material:item,expectedState,shape,width,rows:1,reserve:spec.reserve};
            const end={...point};
            if(shape==='wall-x') end.x+=width-1;
            else end.z+=width-1;
            if(open.get(key(end))!==block)break;
            if(width<=(best?.width??0))continue;
            const check=analyzeBuild(bot,request);
            if(check.targets.some(t=>{
              if(t.problem || t.existing || t.stacked)return true;
              const support=at(bot,below(t.point));
              return !support || !bot.canSeeBlock(support);
            }))break;
            if(width>available){needed??=request;break;}
            best=request;
          }
        }
      }
      return best??needed;
  }


  factory.registerTool('get-build-status','Read the current or latest build receipt locally.',id,
    async ({buildId})=>reply(lookup(buildId)),()=>true);
  factory.registerTool('cancel-build','Stop before the next placement. Already placed blocks remain.',id,
    async ({buildId})=>{
      const build=lookup(buildId);
      if (build.state==='preview') {
        build.state='cancelled';
        owner=undefined;
      } else if (build.state==='running') build.stopRequested=true;
      else throw Error('No pending build');
      return reply(build);
    },()=>true);
  factory.registerTool('execute-build','Confirm once, including any quoted chest withdrawal, one explicit log harvest and plank crafts. May equip and turn, never walks or retries.',
    {...id,confirm:z.literal(true)},async ({buildId,confirm})=>execute(buildId,confirm),undefined,true);
  async function execute(buildId:string,confirm:boolean){
      const build=lookup(buildId);
      const bot=getBot();
      if (confirm!==true || build.state!=='preview' || owner!==bot) throw Error('Review a fresh build plan on this connection');
      if (taskBusy()) throw Error('Complete or cancel the active task first');
      build.state='running';
      const check=()=>{
        if (build.stopRequested) throw Error('cancelled');
        if (owner!==bot || getBot()!==bot) throw Error('session_changed');
        checks.get(build)?.();
        verify(bot,build);
      };
      const name=build.request.material;
      try {
        check();
        if(build.sourcing && build.progress){
          await prepare(bot,build.sourcing,build.progress,check,
            ()=>!build.stopRequested && owner===bot && getBot()===bot && bot.game.dimension===build.dimension &&
              bot.health>0 && bot.game.gameMode==='survival');
          check();
        }
        // Complete each layer farthest first so nearer cells do not hide their supports.
        const distance=(p:Point)=>bot.entity.position.distanceTo(runtimePosition(p).offset(0.5,0,0.5));
        const work=build.targets.filter(t=>!t.existing).sort((a,b)=>a.point.y-b.point.y || distance(b.point)-distance(a.point));
        for (const {point} of work) {
          check();
          const item=bot.inventory.items().find(i=>i.name===name);
          if (!item) throw Error('missing_material');
          if (bot.heldItem?.name!==name) await bot.equip(item,'hand');
          check();
          const {sideFace}=build.request;
          const face=contact(point,sideFace);
          await bot.lookAt(face,true);
          check();
          const support=at(bot,anchor(point,sideFace));
          if (!support || !supported(support) || (!sideFace&&!bot.canSeeBlock(support))) throw Error('support_not_visible');
          if (bot.heldItem?.name!==name) throw Error('wrong_item');
          const expected=balance(build)-1;
          build.pending=point;
          await (bot as BuildBot)._placeBlockWithOptions(support,runtimePosition(sideFace??{x:0,y:1,z:0}),{forceLook:'ignore',swingArm:'right'});
          const confirmed=await awaitBalance(()=>owner===bot && getBot()===bot && bot.game.dimension===build.dimension &&
            placed(at(bot,point),name,build.request.expectedState) && count(bot,name)===expected);
          if (!confirmed) throw Error('unconfirmed_placement');
          build.confirmed.push(point);
          delete build.pending;
        }
        verify(bot,build);
        build.state='completed';
      } catch (err) {
        const uncertain=build.pending || build.progress?.pending;
        build.state=uncertain ? 'uncertain' : build.stopRequested ? 'cancelled' : 'failed';
        build.reason=uncertain ? 'Inspect the pending action, site and inventories before making a new plan' :
          err instanceof Error ? err.message : 'Build interrupted';
      } finally {
        owner=undefined;
      }
      return reply(build);
  }

  registerRuns(factory,{
    find,getBot,allowed,board,busy:()=>taskBusy()||latest?.state==='running',
    invalidate:()=>{if(latest?.state==='preview'){latest.state='cancelled';owner=undefined;}},
    async place(bot,spec,scan,targets,check){
      const request=choose(bot,{reserve:spec.reserve,maxBlocks:4,sideSupport:spec.sideSupport},targets);
      if(!request)return null;
      check();
      await preview(request,scan.report,check);
      const b=latest!;
      if(b.state!=='preview')throw Error('batch_not_ready');
      await execute(b.buildId,true);
      return b;
    }
  });
  return ()=>({...find.snapshot(),job:job()});
}
