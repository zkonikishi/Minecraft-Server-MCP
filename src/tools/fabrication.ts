import {protocolFor} from '../config.js';
import {deepClient} from '../version-family.js';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {z} from 'zod';
import type {Bot} from '#game-runtime';
import type {ToolFactory} from '../tool-factory.js';
import type {Blueprint} from './blueprint-model.js';
import type {Point} from './structure-reader.js';
import type {WorkBoard} from './work-board.js';
import {runtimePosition as vec} from './coordinate-utils.js';
import {siteSchema,stances,type registerBlueprintLibrary} from './blueprint-tools.js';
import {sourceOptions,quote,prepare,type Quote,type SourceProgress} from './build-sources.js';
import {navigationFields,startRoute} from './navigation-tools.js';
import {awaitBalance} from './confirmed-window.js';
import {rules,facingCorrect} from './placement-rules.js';
import {cabin,studio,redstone,designCircuit,tileQuery,tiles} from './fabrication-model.js';

type Cell=Blueprint['cells'][number];
type Block=NonNullable<ReturnType<Bot['blockAt']>>;
const review=siteSchema.omit({layer:true}).extend({
  orderId:z.string().uuid().optional(),
  limit:z.number().int().min(1).max(96).default(32),
  autonomous:z.boolean().default(false).describe('Use open interior aisles and build the shell before furniture. Requires a positive moves budget.'),
  moves:z.number().int().min(0).max(12).default(0),
  sources:sourceOptions.omit({harvest:true}).optional(),
  test:redstone.optional().describe('Instead of building, preview a live lever test on this exact completed circuit. Use an isolated, unconnected test rig.')
});
type Site=z.infer<typeof review>;
const nav=z.object(navigationFields);
const uuid=z.string().uuid();
const commit=z.object({reviewId:uuid,confirm:z.literal(true)}).strict();
const air=(b:Block|null)=>!!b&&['air','void_air','cave_air'].includes(b.name);
const stock=(bot:Bot,item:string)=>bot.inventory.items().reduce((n,s)=>s.name===item?n+s.count:n,0);
const key=(p:Point)=>[p.x,p.y,p.z].join(',');
const absolute=(site:Point,c:Point)=>vec(site).offset(c.x,c.y,c.z);
const fits=(c:Cell,b:Block|null)=>b?.name===c.name&&Object.entries(c.props).every(([k,v])=>String(Reflect.get(b.getProperties(),k))===v);
const directions=['north','east','south','west'];
const steps=[[0,-1],[1,0],[0,1],[-1,0]];
const extra=new Set(['lever','redstone_lamp','redstone_wire','sticky_piston','piston','repeater',
  'polished_blackstone','deepslate_bricks','iron_block','cut_copper','cyan_concrete','purpur_block','calcite',
  'amethyst_block','terracotta','barrel','cauldron','brewing_stand','enchanting_table','stripped_spruce_log','stripped_dark_oak_log']);
const floorOnly=new Set(['lever','redstone_wire','repeater','brewing_stand']);
// Only inert full supports: a placement must not open a GUI or activate a mechanism.
const support=/^(stone|smooth_stone|bedrock|grass_block|dirt|cobblestone|glass|bookshelf|bricks|quartz_block|sea_lantern|glowstone|deepslate|polished_blackstone|polished_deepslate|andesite|polished_andesite|granite|diorite|calcite|tuff|sandstone|terracotta|cut_copper|purpur_block|amethyst_block|iron_block|[a-z_]+_(log|concrete|planks|wool|bricks|tiles|terracotta|stained_glass))$/;
const isDoor=(c:Cell)=>c.name.endsWith('_door');
const isBed=(c:Cell)=>c.name.endsWith('_bed');
const pairs=new WeakMap<Blueprint,Map<string,Cell>>();
export function partner(bp:Blueprint,c:Cell){
  if(!isDoor(c)&&!isBed(c))return;
  const i=directions.indexOf(c.props.facing);
  if(i<0)return;
  const bed=isBed(c),field=bed?'part':'half';
  const pair=bed?['foot','head']:['lower','upper'];
  const n=pair.indexOf(c.props[field]);
  if(n<0)return;
  const sign=n===0?1:-1;
  let index=pairs.get(bp);
  if(!index){index=new Map(bp.cells.map(v=>[key(v),v]));pairs.set(bp,index);}
  const p=index.get(key({x:c.x+(bed?steps[i][0]*sign:0),z:c.z+(bed?steps[i][1]*sign:0),y:c.y+(bed?0:sign)}));
  if(p&&p.name===c.name&&p.props.facing===c.props.facing&&p.props[field]===pair[1-n])return p;
}
export function placementItem(c:Cell,allowed:ReadonlySet<string>){
  if(allowed.has(c.block))return c.name;
  if(isDoor(c)||isBed(c)){
    if(c.props.part==='head'||c.props.half==='upper')return;
    if(Object.keys(c.props).every(k=>['part','half','facing'].includes(k)))return c.name;
    return;
  }
  if(c.name.endsWith('_trapdoor')&&/^[a-z_]+_trapdoor\[facing=(north|east|south|west),half=bottom\]$/.test(c.block))return c.name;
  if(!extra.has(c.name))return;
  if(c.name==='redstone_wire')return Object.keys(c.props).length?undefined:'redstone';
  if(c.name==='lever')return c.block==='lever[face=floor]'?'lever':undefined;
  if(c.name==='repeater')return /^repeater\[delay=[1-4],facing=(north|south|east|west)\]$/.test(c.block)?c.name:undefined;
  if(c.name.endsWith('piston'))return /^(sticky_)?piston\[facing=(north|south|east|west)\]$/.test(c.block)?c.name:undefined;
  return c.name===c.block?c.name:undefined;
}
function correctYaw(position:Point,p:Point,c:Cell){
  if(rules.has(c.block))return facingCorrect(position,p,c.block);
  if(!c.props.facing)return true;
  const pos=position,dx=p.x+.5-pos.x,dz=p.z+.5-pos.z;
  if(Math.abs(Math.abs(dx)-Math.abs(dz))<.15)return false;
  const toward=Math.abs(dx)>Math.abs(dz)?dx>0?1:3:dz>0?2:0;
  if(c.name.endsWith('piston')&&Math.abs(dx)<2&&Math.abs(dz)<2&&(pos.y+1.62-p.y>2||pos.y+1.62<p.y))return false;
  return directions[(toward+(isDoor(c)||isBed(c)?0:2))%4]===c.props.facing;
}
function face(bot:Bot,site:Point,c:Cell,pos=bot.entity.position){
  const p=absolute(site,c);
  if(!air(bot.blockAt(p,false))||!correctYaw(pos,p,c))return;
  const eye=vec(pos).offset(0,1.62,0);
  for(const [x,y,z] of [[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,-1,0]]){
    if(y!==1&&(floorOnly.has(c.name)||c.name.endsWith('_trapdoor')||isDoor(c)||isBed(c)||Object.keys(c.props).length))continue;
    const base=p.offset(-x,-y,-z),b=bot.blockAt(base,false);
    if(!b||b.boundingBox!=='block'||!support.test(b.name)||b.shapes.length!==1||b.shapes[0].join(',')!=='0,0,0,1,1,1')continue;
    const hit=p.offset(.5-x*.5,.5-y*.5,.5-z*.5),delta=hit.minus(eye),range=delta.norm();
    if(range>4.25||range<.1||delta.x*x+delta.y*y+delta.z*z>=-.01)continue;
    const ray=bot.world.raycast(eye,delta.normalize(),range+.02);
    if(ray&&'position' in ray&&ray.position&&typeof ray.position==='object'&&'x' in ray.position&&'y' in ray.position&&'z' in ray.position&&ray.position.x===base.x&&ray.position.y===base.y&&ray.position.z===base.z)return {b,hit,normal:vec({x,y,z})};
  }
}
type Target={c:Cell;other?:Cell;item:string};
type Supply={item:string;need:number;available:number;missing:number;q?:Quote;progress:SourceProgress};
type Ticket={bot:Bot;bp:Blueprint;site:Site;reviewId:string;expires:number;targets:Target[];supply:Supply[];matched:number;stopped:boolean;
  state:string;reason?:string;placed:Point[];moves:number;uncertain?:Point;readings:unknown[];suggestions:Point[];conflicts:unknown[];manual:string[]};
// Consider only unoccupied aisles: never reserve a stance in the future wall.
function aisle(t:Ticket,queue:Target[],visited:Set<string>){
  const {bp,bot,site}=t;
  const occupied=new Set(bp.cells.filter(c=>c.y<2).map(c=>c.x+','+c.z));
  const options:{at:Point;score:number}[]=[];
  if(bp.size.x*bp.size.z>256)return;
  for(let x=0;x<bp.size.x;x++)for(let z=0;z<bp.size.z;z++){
    if(occupied.has(x+','+z))continue;
    const at=absolute(site,{x,y:0,z}),pos=at.offset(.5,0,.5);
    if(visited.has(key(at))||pos.distanceTo(vec(bot.entity.position))>16||!air(bot.blockAt(at,false))||!air(bot.blockAt(at.offset(0,1,0),false)))continue;
    const below=bot.blockAt(at.offset(0,-1,0),false);
    if(!below||!support.test(below.name)||below.boundingBox!=='block')continue;
    const center=Math.abs(x+.5-bp.size.x/2)+Math.abs(z+.5-bp.size.z/2);
    const reach=queue.slice(0,24).filter(p=>face(bot,site,p.c,pos)).length;
    if(reach)options.push({at,score:reach*100-center*10-pos.distanceTo(vec(bot.entity.position))});
  }
  return options.sort((a,b)=>b.score-a.score)[0]?.at;
}
function summary(t:Ticket){
  return {reviewId:t.reviewId,blueprintId:t.bp.blueprintId,expires:t.expires,state:t.state,reason:t.reason,
    autonomous:t.site.autonomous,orderId:t.site.orderId,matched:t.matched,total:t.bp.blocks,planned:t.targets.length,mode:t.site.test?'test':'build',
    targetSample:t.targets.slice(0,6).map(p=>({at:absolute(t.site,p.c),state:p.c.block})),
    supplies:t.supply.map(s=>({item:s.item,need:s.need,available:s.available,missing:s.missing,withdraw:s.q?.withdraw,craftBatches:s.q?.batches,progress:s.progress})),
    conflicts:t.conflicts.slice(0,5),conflictCount:t.conflicts.length,manualCount:t.manual.length,manual:[...new Set(t.manual)].slice(0,8),
    confirmed:t.placed.length,uncertain:t.uncertain,moves:t.moves,stanceHints:t.suggestions,readings:t.readings,
    next:t.state==='preview'?t.site.test?'test-redstone':'execute-fabrication':
      t.state==='complete'?'done':t.state==='running'?'get-fabrication':t.state==='unconfirmed'?'inspect_world_and_inventory':'review-fabrication'};
}
function scan(t:Ticket,allowed:Set<string>){
  const {bot,bp,site}=t;
  const targets:Target[]=[],manual:string[]=[],conflicts:unknown[]=[];
  let matched=0;
  for(const c of bp.cells){
    const at=absolute(site,c);
    const block=bot.blockAt(at,false);
    if(fits(c,block)){matched++;continue;}
    if(!air(block)){conflicts.push({at,expected:c.block,actual:block?.name??'unloaded',reason:block?.name===c.name?'state_mismatch':block?'occupied':'unloaded'});continue;}
    const item=placementItem(c,allowed);
    const other=partner(bp,c);
    if((isDoor(c)||isBed(c))&&(!other||!air(bot.blockAt(absolute(site,other),false)))){
      conflicts.push({at,reason:'incomplete_pair'});continue;
    }
    if(other&&Object.keys(other.props).some(k=>!['part','half','facing'].includes(k))){manual.push(c.block);continue;}
    if(other&&(c.props.part==='head'||c.props.half==='upper'))continue;
    if(!item||!Object.hasOwn(bot.registry.itemsByName,item)||!Object.hasOwn(bot.registry.blocksByName,c.name)){manual.push(c.block);continue;}
    targets.push({c,item,other});
  }
  Object.assign(t,{matched,conflicts,manual});
  return targets;
}
function checkPlayer(bot:Bot){
  if(bot.game.gameMode!=='survival'||bot.game.dimension!=='overworld'||!(bot.health>=10&&bot.food>=6)||bot.currentWindow||bot.inventory.selectedItem)throw Error('unsafe_player_state');
}
function touchable(bot:Bot,b:Block){
  if(bot.entity.position.offset(0,1.62,0).distanceTo(b.position.offset(.5,.5,.5))>4.25||!bot.canSeeBlock(b))throw Error('move_closer_to_input');
}
function assertRoom(t:Ticket,p:Target){
  for(const c of p.other?[p.c,p.other]:[p.c]){
    const at=absolute(t.site,c);
    if(!air(t.bot.blockAt(at,false)))throw Error('site_changed');
    if(Object.values(t.bot.entities).some(e=>e&&e.isValid!==false&&e.height>0&&e.position.y<at.y+1&&e.position.y+e.height>at.y&&
      Math.abs(e.position.x-at.x-.5)<.5+e.width/2&&Math.abs(e.position.z-at.z-.5)<.5+e.width/2))throw Error('entity_in_target');
    if(p.other&&isBed(c)&&t.bot.blockAt(at.offset(0,-1,0),false)?.boundingBox!=='block')throw Error('bed_support');
  }
}
export async function aimPlacement(bot:Pick<Bot,'lookAt'|'waitForTicks'>,hit:ReturnType<typeof vec>,directional:boolean){
  // On Paper a turn between equally distant targets can leave the previous
  // facing in effect. Sight the target first, then aim at its support face.
  if(directional){
    await bot.lookAt(hit.offset(0,.45,0),true);
    await bot.waitForTicks(2);
  }
  await bot.lookAt(hit,true);
  await bot.waitForTicks(2);
}
async function place(t:Ticket,p:Target,check:()=>void,jump=false){
  const {bot,site}=t,at=absolute(site,p.c),item=bot.inventory.items().find(i=>i.name===p.item);
  if(!item)throw Error('restock');
  assertRoom(t,p);
  await bot.equip(item,'hand');
  check();
  if(jump){
    if(!bot.entity.onGround||!air(bot.blockAt(vec(bot.entity.position).offset(0,2,0),false)))throw Error('jump_blocked');
    bot.setControlState('jump',true);
    try{await bot.waitForTicks(3);}finally{bot.setControlState('jump',false);}
    check();
  }
  const aim=face(bot,site,p.c);
  if(!aim||bot.heldItem?.name!==p.item)throw Error('stance_changed');
  await aimPlacement(bot,aim.hit,!!p.c.props.facing);
  check();
  assertRoom(t,p);
  const again=face(bot,site,p.c);
  if(!again||!again.hit.equals(aim.hit)||bot.heldItem?.name!==p.item)throw Error('target_changed');
  const before=stock(bot,p.item);
  t.uncertain=at;
  const builder=bot as Bot & {_placeBlockWithOptions:(b:Block,v:ReturnType<typeof vec>,opts:{forceLook:'ignore';swingArm:'right'})=>Promise<void>};
  await builder._placeBlockWithOptions(again.b,again.normal,{forceLook:'ignore',swingArm:'right'});
  if(p.c.name==='repeater'){
    for(let i=1;i<Number(p.c.props.delay);i++){
      check();
      const b=bot.blockAt(at,false);
      if(!b||b.name!=='repeater'||Number(b.getProperties().delay)!==i)throw Error('delay_changed');
      await bot.activateBlock(b);
      if(!await awaitBalance(()=>Number(bot.blockAt(at,false)?.getProperties().delay)===i+1))throw Error('delay_unconfirmed');
    }
  }
  if(!await awaitBalance(()=>fits(p.c,bot.blockAt(at,false))&&(!p.other||fits(p.other,bot.blockAt(absolute(site,p.other),false)))&&stock(bot,p.item)===before-1))throw Error('placement_unconfirmed');
  t.uncertain=undefined;t.placed.push(at);
}

async function runTest(t:Ticket,check:()=>void){
  const {inputs,outputs,vectors,settleTicks,clearance}=designCircuit(t.site.test);
  const {bot,site}=t;
  const where=(p:Point)=>absolute(site,p);
  const powered=(p:Point)=>{
    const b=bot.blockAt(where(p),false);
    if(b?.name!=='lever')throw Error('input_changed');
    return String(b.getProperties().powered)==='true';
  };
  async function flip(p:Point,desired:boolean){
    check();
    if(powered(p)===desired)return;
    const b=bot.blockAt(where(p),false)!;
    touchable(bot,b);
    t.uncertain=b.position;
    await bot.activateBlock(b);
    if(!await awaitBalance(()=>powered(p)===desired))throw Error('toggle_unconfirmed');
    t.uncertain=undefined;
  }
  const obstructed=()=>clearance.some(p=>{
    const at=where(p);
    return !air(bot.blockAt(at,false))||Object.values(bot.entities).some(e=>e&&e.isValid!==false&&Math.abs(e.position.x-at.x-.5)<1&&Math.abs(e.position.z-at.z-.5)<1&&Math.abs(e.position.y-at.y)<2);
  });
  if(!vectors.length||obstructed()||inputs.some(powered))throw Error('test_requires_idle_rig');
  let passed=true;
  try{
    for(const v of vectors){
      for(let i=0;i<inputs.length;i++)await flip(inputs[i],v.switches[i]);
      await bot.waitForTicks(settleTicks);
      check();
      const signals=outputs.map(output=>{
      const b=bot.blockAt(where(output),false);
      if(!b||!['sticky_piston','redstone_lamp'].includes(b.name))throw Error('output_changed');
      const state=b.getProperties();
      const signal=String(b.name==='redstone_lamp'?state.lit:state.extended);
      if(!['true','false'].includes(signal)||inputs.some((p,i)=>powered(p)!==v.switches[i]))throw Error('invalid_observation');
      return signal==='true';
      });
      const actual=signals[0],pass=signals.every(value=>value===v.expected);
      t.readings.push({...v,actual,signals,pass,settleTicks});
      if(!pass)passed=false;
    }
  }finally{
    if(!t.uncertain&&!t.stopped)for(const p of inputs)await flip(p,false);
  }
  await bot.waitForTicks(settleTicks);
  check();
  if(inputs.some(powered)||clearance.some(p=>!air(bot.blockAt(where(p),false))))throw Error('check_reset');
  if(!passed)throw Error('output_mismatch');
}

export function registerFabrication(factory:ToolFactory,getBot:()=>Bot,find:ReturnType<typeof registerBlueprintLibrary>,allowed:Set<string>,busy:()=>boolean,board?:WorkBoard){
  let current:Ticket|undefined;
  const reply=(s:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(s)),structuredContent:s});
  factory.registerTool('design-redstone','Create a circuit blueprint with ports, vectors and integration steps. Non-empty manual means a module, not a runnable rig. For live tests use an isolated flat floor only.',redstone.shape,async input=>{
    const {design,...spec}=designCircuit(input);
    return reply({...find.remember(design),...spec,next:'review-fabrication'});
  },()=>true);
  factory.registerTool('design-studio','Furnished walk-in 5x4x3 workshop with windows, lamp, open aisle and two workstations. Requires flat floor. Returns an editable blueprint.',cabin.shape,async input=>reply({...find.remember(studio(input)),next:'review-fabrication'}),()=>true);
  factory.registerTool('summarize-blueprint','Offline spatial tiles in bottom-up order. Top six materials per tile; offsets are relative. Use read-blueprint for exact states.',tileQuery.shape,async input=>reply(tiles(find(input.blueprintId),input)),()=>true);
  function lease(t:Ticket){
    const {site:s,bp}=t;
    if(s.orderId){
      if(!board)throw Error('No work board');
      board.check(s.orderId,s);
    }else board?.checkFree(s,bp.size);
  }
  function guard(t:Ticket){
    if(current!==t||t.bot!==getBot()||t.stopped||busy())throw Error('stopped_or_session_changed');
    checkPlayer(t.bot);lease(t);
  }
  function idle(bot:Bot){
    if(bot.pathfinder.goal||bot.pathfinder.isMoving())throw Error('navigation_busy');
  }
  factory.registerTool('review-fabrication','Scan a loaded blueprint site. Select bounded placements, supplies and optional non-digging steps; may open the specified chest. No block changes. For isolated power tests supply the exact test recipe instead. New review supersedes old.',review.shape,async input=>{
    const site=review.parse(input),bot=getBot(),bp=find(site.blueprintId);
    const route=factory.target?.();
    if(route?.via&&(!route.server||(protocolFor(route.server)??0)<766))throw Error('Fabrication requires a declared backend at protocol 766 or newer');
    const minY=bot.game.minY??-64,ceiling=minY+(bot.game.height??384);
    if(!(Number(bot.protocolVersion)>=766)||!bot.registry||site.y<minY||site.y+bp.size.y>Math.min(320,ceiling)||site.x+bp.size.x>29999981||site.z+bp.size.z>29999981)throw Error('unsupported_protocol_or_bounds');
    if(current?.state==='running')throw Error('busy');
    if(site.sources&&!deepClient(bot))throw Error('Supply automation requires 26.4; bring items manually');
    const t:Ticket=current={site,bot,bp,state:'preview',expires:Date.now()+90000,reviewId:randomUUID(),matched:0,stopped:false,targets:[],supply:[],moves:0,conflicts:[],manual:[],suggestions:[],placed:[],readings:[]};
    try{
      guard(t);idle(bot);
      const candidates=scan(t,allowed);
      if(site.autonomous&&(!site.moves||site.test))throw Error('requires_build_and_move_budget');
      if(site.test){
        const rig=designCircuit(site.test);
        if(site.orderId||site.sources||site.moves||!rig.vectors.length||rig.design.blueprintId!==bp.blueprintId||t.matched!==bp.blocks)throw Error('requires_complete_isolated_rig');
        return reply({...summary(t),vectors:rig.vectors,clearance:rig.clearance,warning:'Will toggle live levers. Never connect to other devices. Inspect inputs after interruption.'});
      }
      if(t.conflicts.length)throw Error('protected_or_unloaded');
      if(!candidates.length){
        t.state=t.matched===bp.blocks?'complete':'manual';
        if(site.orderId&&board)await board.checkpoint(site.orderId,site,t.matched);
        return reply(summary(t));
      }
      const demand=new Map<string,number>();
      for(const p of candidates){
        if(!demand.has(p.item)&&demand.size===12)break;
        demand.set(p.item,(demand.get(p.item)??0)+1);t.targets.push(p);
        if(t.targets.length>=site.limit)break;
      }
      for(const [item,need] of demand){
        const available=stock(bot,item),missing=Math.max(0,need-available);
        const craftPlanks=!!site.sources?.craftPlanks&&['oak_planks','spruce_planks'].includes(item);
        const q=missing&&(site.sources?.chest||craftPlanks)?await quote(bot,{chest:site.sources?.chest,craftPlanks},item,missing,t.targets.map(p=>absolute(site,p.c))):undefined;
        guard(t);
        t.supply.push({item,need,available,missing,q,progress:{gathered:0,withdrawn:0,crafted:0}});
        if(missing&&(!q||q.deficit||q.batches&&q.logs<q.batches+(demand.get(q.log)??0))){t.state='blocked';t.reason='shortfall';}
      }
      const first=t.targets[0].c;
      t.suggestions=stances(bot,bp,site,absolute(site,first),first.block);
    }catch(e){t.state='blocked';t.reason=(e as Error).message;}
    return reply(summary(t));
  });
  function lookup(input:unknown){
    const {reviewId}=z.object({reviewId:uuid}).parse(input);
    if(!current||current.reviewId!==reviewId)throw Error('Unknown or superseded review');
    if(current.state==='preview'&&Date.now()>=current.expires)current.state='expired';
    return current;
  }
  async function execute(input:unknown,test:boolean){
    const t=lookup(commit.parse(input));
    if(!!t.site.test!==test)throw Error('Wrong operation');
    if(t.state!=='preview')return reply(summary(t));
    t.state='running';
    const {bot,bp,site}=t;
    const deadline=Date.now()+90000;
    const stop=()=>{t.stopped=true;};
    const events=['end','death','respawn','kicked'] as const;
    for(const e of events)bot.once(e,stop);
    const check=()=>{guard(t);if(Date.now()>=deadline)throw Error('budget_reached');};
    try{
      check();idle(bot);
      const candidates=scan(t,allowed);
      if(t.conflicts.length||t.targets.some(p=>!candidates.some(q=>q.c===p.c))||test&&t.matched!==bp.blocks)throw Error('rescan_required');
      if(test){
        await runTest(t,check);
        t.state='complete';
      }else{
        for(const s of t.supply){
          check();
          if(stock(bot,s.item)!==s.available)throw Error('inventory_changed');
          if(s.q)await prepare(bot,s.q,s.progress,check,()=>{try{check();return true;}catch{return false;}});
        }
        const queue=[...t.targets],visited=new Set<string>();
        const rank=({c}:Pick<Target,'c'>)=>c.x===0||c.z===0||c.x===bp.size.x-1||c.z===bp.size.z-1?c.y:c.y+3;
        if(site.autonomous)queue.sort((a,b)=>rank(a)-rank(b)||Math.hypot(b.c.x+.5-bp.size.x/2,b.c.z+.5-bp.size.z/2)-Math.hypot(a.c.x+.5-bp.size.x/2,a.c.z+.5-bp.size.z/2));
        let initial=site.autonomous?aisle(t,queue,visited):undefined;
        if(initial&&key(bot.entity.position.floored())===key(initial)){visited.add(key(initial));initial=undefined;}
        while(queue.length){
          check();idle(bot);
          const i=initial?-1:queue.findIndex(p=>(!site.autonomous||rank(p)<=rank(queue[0]))&&face(bot,site,p.c));
          if(i<0){
            if(!initial&&site.autonomous&&bot.entity.onGround&&air(bot.blockAt(vec(bot.entity.position).offset(0,2,0),false))){
              const raised=vec(bot.entity.position).offset(0,1,0);
              const j=queue.findIndex(({c})=>rank({c})===rank(queue[0])&&c.y===2&&!Object.keys(c.props).length&&
                Math.hypot(site.x+c.x+.5-raised.x,site.z+c.z+.5-raised.z)>.8&&face(bot,site,c,raised)?.normal.y===1);
              if(j>=0){
                await place(t,queue[j],check,true);queue.splice(j,1);
                await bot.waitForTicks(10);continue;
              }
            }
            const p=queue[0].c;
            t.suggestions=stances(bot,bp,site,absolute(site,p),p.block).filter(v=>correctYaw(vec(v).offset(.5,0,.5),absolute(site,p),p));
            const choice=initial??(site.autonomous?aisle(t,queue,visited):undefined)??t.suggestions.find(v=>!visited.has(key(v))&&vec(bot.entity.position).distanceTo(vec(v))<=16);
            if(!choice||t.moves>=site.moves)throw Error('move_or_support_required');
            initial=undefined;visited.add(key(choice));t.moves++;
            const route=startRoute(bot,nav.parse({...choice,range:0,timeoutMs:10000,maxRetries:0}));
            try{while(route.state==='running'){await sleep(100);check();}}
            finally{if(route.state==='running')route.finish('cancelled','stopped');}
            if(route.state!=='arrived')throw Error('movement_failed');
            continue;
          }
          await place(t,queue[i],check);queue.splice(i,1);
        }
        t.state='partial';
      }
    }catch(e){
      t.state=t.uncertain||t.supply.some(s=>s.progress.pending)?'unconfirmed':t.stopped?'cancelled':'paused';
      t.reason=(e as Error).message;
    }finally{
      for(const e of events)bot.off(e,stop);
    }
    if(!test&&t.state!=='unconfirmed'&&!t.stopped){
      try{
        if(bot!==getBot())throw Error('session_changed');
        lease(t);scan(t,allowed);
        if(board&&site.orderId)await board.checkpoint(site.orderId,site,t.matched);
        if(t.matched===bp.blocks)t.state='complete';
      }catch{t.state='paused';t.reason='check_lease_and_rescan';}
    }
    return reply(summary(t));
  }
  factory.registerTool('execute-fabrication','Confirm a reviewed build. No excavation, replacements or chat. May stop for missing support, stock or movement. Re-review the same site to resume. Never replay uncertain writes.',commit.shape,input=>execute(input,false));
  factory.registerTool('test-redstone','Confirm live lever toggles on a reviewed isolated rig only. Reports observed output per vector, resets inputs on normal completion. Inspect manually after abort.',commit.shape,input=>execute(input,true));
  factory.registerTool('get-fabrication','Read current bounded job status without connecting.',{reviewId:uuid},async input=>reply(summary(lookup(input))),()=>true);
  factory.registerTool('cancel-fabrication','Stop after any in-flight action. Review afresh to continue.',{reviewId:uuid},async input=>{
    const t=lookup(input);
    if(t.state==='running'||t.state==='preview'){t.stopped=true;t.state=t.state==='preview'?'cancelled':'running';}
    return reply({...summary(t),stopRequested:t.stopped});
  },()=>true);
  return ()=>current&&({state:current.state,matched:current.matched,total:current.bp.blocks,confirmed:current.placed.length,
    moves:current.moves,mode:current.site.test?.device??'build',readings:current.readings});

}
