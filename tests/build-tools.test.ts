import { mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WorkBoard } from '../src/tools/work-board.js';
import test from 'ava';
import { EventEmitter } from 'node:events';
import { Vec3 } from 'runtime-vec3';
import type { Bot } from '#game-runtime';
import type { BotConnection } from '../src/bot-connection.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToolFactory } from '../src/tool-factory.js';
import { blueprint, cells, registerBuildTools } from '../src/tools/build-tools.js';

type Receipt = {buildId:string; state:string; reason?:string; confirmed:unknown[]; pending?:unknown;
  available:number; required:number; missing:number; ready:boolean; targets:{problem:string|null}[]};
type Handler = (args:unknown)=>Promise<{content:{text:string}[];isError?:boolean;structuredContent?:Receipt}>;
const wall = {x:2,y:64,z:0,shape:'wall-z',width:2,rows:2,material:'cobblestone',reserve:1};
function fixture(board?:WorkBoard) {
  const table = new Map<string,Handler>();
  const server = {tool(name:string,_description:string,_schema:unknown,handler:Handler) {
    table.set(name,handler);
  }};
  let online = 0;
  const connection = {checkConnectionAndReconnect:async()=>{online++;return {connected:true};}};
  const factory = new ToolFactory(server as unknown as McpServer,connection as unknown as BotConnection);
  const world = new Map<string,string|null>();
  const stack = {name:'cobblestone',count:5};
  let calls = 0;
  let busy = false;
  let visible = true;
  const bot = Object.assign(new EventEmitter(), {
    registry:{itemsByName:{cobblestone:{},torch:{}}},game:{dimension:'overworld',gameMode:'survival'},
    health:20, entity:{position:new Vec3(0.5,64,0.5)},entities:{},
    pathfinder:{goal:null,isMoving:()=>false},
    inventory:{items:()=>[stack]},heldItem:stack,
    blockAt(pos:Vec3) {
      const k=[pos.x,pos.y,pos.z].join(',');
      const name=world.has(k)?world.get(k):pos.y===63?'grass_block':'air';
      return name ? {position:pos,name,stateId:1,shapes:[[0,0,0,1,1,1]]} : null;
    },
    canSeeBlock:()=>visible,
    lookAt:async()=>{},
    async _placeBlockWithOptions({position:p}:{position:Vec3}) {
      calls++;
      world.set([p.x,p.y+1,p.z].join(','),stack.name);
      stack.count--;
    }
  });
  registerBuildTools(factory,()=>bot as unknown as Bot,()=>busy,board);
  const raw = (tool:string,args:unknown)=>table.get(tool)!(args);
  async function call(tool:string,args:unknown) {
    const res=await raw(tool,args);
    if(res.isError) throw Error(res.content[0].text);
    return res.structuredContent!;
  }
  const plan=()=>call('plan-build',wall);
  const execute=(buildId:string)=>call('execute-build',{buildId,confirm:true});
  return {call,plan,execute,world,stack,bot,calls:()=>calls,online:()=>online,
    busy:()=>{busy=true;},hide:()=>{visible=false;}};
}

test('floor and wall geometry are bounded and have distinct axes',t=>{
  for(const [shape,last] of [['floor',[3,64,1]],['wall-x',[3,65,0]],['wall-z',[2,65,1]]] as const) {
    const points=cells(blueprint.parse({...wall,shape}));
    t.is(points.length,4);
    t.deepEqual(Object.values(points[3]),[...last]);
  }
  for(const bad of [{width:5},{rows:0},{material:'sand'},{x:2.5},{reserve:-1},{command:'unused'}]) {
    t.false(blueprint.safeParse({...wall,...bad}).success);
  }
});
test('stock check is exact; duplicate names are not counted twice',async t=>{
  const f=fixture();
  const entry={item:'cobblestone',minimum:5};
  t.true((await f.call('check-supplies',{items:[entry]})).ready);
  await t.throwsAsync(f.call('check-supplies',{items:[entry,entry]}));
  await t.throwsAsync(f.call('check-supplies',{items:[{item:'unknown',minimum:1}]}));
  t.is(f.calls(),0);
});
test('approved wall consumes only the confirmed delta and a repeat plan is satisfied',async t=>{
  const f=fixture();
  const draft=await f.plan();
  t.is(draft.state,'preview');
  t.is(f.calls(),0);
  const result=await f.execute(draft.buildId);
  t.is(result.state,'completed');
  t.is(result.confirmed.length,4);
  t.is(f.stack.count,1);
  await t.throwsAsync(f.execute(draft.buildId));
  t.is((await f.plan()).state,'satisfied');
  t.is(f.calls(),4);
});
test('reserve shortfall and unknown, unsupported or occupied cells block execution',async t=>{
  for(const [pos,name] of [['2,64,0','chest'],['2,64,0',null],['2,63,0','air'],['2,63,0','barrel']] as const) {
    const f=fixture();
    f.world.set(pos,name);
    const plan=await f.plan();
    t.is(plan.state,'blocked');
    await t.throwsAsync(f.execute(plan.buildId));
    t.is(f.calls(),0);
  }
  const f=fixture();
  f.stack.count=4;
  t.is((await f.plan()).missing,1);
});
test('stale, cancelled, interrupted or unconfirmed plans cannot place',async t=>{
  const f=fixture();
  const first=await f.plan(),second=await f.plan();
  await t.throwsAsync(f.execute(first.buildId));
  await t.throwsAsync(f.call('execute-build',{buildId:second.buildId,confirm:false}));
  await f.call('cancel-build',{buildId:second.buildId});
  await t.throwsAsync(f.execute(second.buildId));
  const third=await f.plan();
  f.bot.emit('respawn');
  await t.throwsAsync(f.execute(third.buildId));
  const other=await f.plan();
  f.busy();
  await t.throwsAsync(f.execute(other.buildId));
  t.is(f.calls(),0);
});
test('inventory or geometry changes during look invalidate without writing',async t=>{
  for(const effect of ['inventory','target','support','visible','dimension','player']) {
    const f=fixture();
    const p=await f.plan();
    f.bot.lookAt=async()=>{
      if (effect==='inventory') f.stack.count--;
      if (effect==='target') f.world.set('2,65,0','oak_planks');
      if (effect==='support') f.world.set('2,63,0','dirt');
      if (effect==='visible') f.hide();
      if (effect==='dimension') f.bot.game.dimension='nether';
      if (effect==='player') f.bot.entity.position=new Vec3(2.5,64,0.5);
    };
    t.is((await f.execute(p.buildId)).state,'failed');
    t.is(f.calls(),0);
  }
});
test('uncertain placement never repeats; fresh plan skips existing blocks',async t=>{
  const f=fixture();
  const p=await f.plan();
  const place=f.bot._placeBlockWithOptions;
  f.bot._placeBlockWithOptions=async block=>{await place(block);throw Error('lost confirmation');};
  const r=await f.execute(p.buildId);
  t.is(r.state,'uncertain');
  t.truthy(r.pending);
  await t.throwsAsync(f.execute(p.buildId));
  t.is((await f.plan()).required,3);
  t.is(f.calls(),1);
});
test('remote tools are serialized during building; cancel and status remain local',async t=>{
  const f=fixture();
  const {buildId}=await f.plan();
  const place=f.bot._placeBlockWithOptions;
  let notify!:()=>void;
  let resume!:()=>void;
  const started=new Promise<void>(resolve=>{notify=resolve;});
  const release=new Promise<void>(resolve=>{resume=resolve;});
  f.bot._placeBlockWithOptions=async block=>{notify();await release;await place(block);};
  const result=f.execute(buildId);
  await started;
  try {
    const n=f.online();
    await t.throwsAsync(f.plan());
    t.is((await f.call('get-build-status',{buildId})).state,'running');
    await f.call('cancel-build',{buildId});
    t.is(f.online(),n);
  } finally {resume();}
  t.is((await result).state,'cancelled');
  t.is(f.calls(),1);
  t.is((await f.plan()).required,3);
});

test('offline blueprint import, occupied cell, layer progress and stale receipt',async t=>{
  const f=fixture();
  Object.assign(f.bot,{version:'26.4',protocolVersion:778});
  const spec={drawing:{palette:{C:'cobblestone',S:'oak_stairs[facing=north]'},layers:[['CC'],['S.']]}};
  const loaded=await f.call('import-blueprint',spec) as unknown as {blueprintId:string};
  const ref={blueprintId:loaded.blueprintId};
  await f.call('read-blueprint',ref);
  t.is(f.online(),0);
  const site={...ref,x:2,y:64,z:0};
  const first=await f.call('plan-blueprint-stage',site);
  t.is(first.state,'preview');
  f.world.set('2,65,0','stone');
  t.is((await f.call('plan-blueprint-stage',site)).state,'blocked');
  await t.throwsAsync(f.execute(first.buildId));
  f.world.delete('2,65,0');
  const batch=await f.call('plan-blueprint-stage',site);
  t.is((await f.execute(batch.buildId)).state,'completed');
  t.is(f.calls(),2);
  t.is((await f.call('plan-blueprint-stage',{...site,layer:0})).state,'layer_complete');
  t.is((await f.call('plan-blueprint-stage',site)).state,'blocked');
  t.is((await f.call('inspect-blueprint',site)).state,'incomplete');
  t.is(f.calls(),2);
});

type RunReceipt={runId:string;state:string;reason?:string;confirmed:unknown[];batches:number;stage:{remaining:number}};
function campaign(){
  const f=fixture();
  Object.assign(f.bot,{version:'26.4',protocolVersion:778,food:18});
  const run=async (tool:string,input:unknown)=>await f.call(tool,input) as unknown as RunReceipt;
  async function planRun(limit=4){
    const bp=await f.call('import-blueprint',{drawing:{palette:{C:'cobblestone'},layers:[['CC'],['CC']]}}) as unknown as {blueprintId:string};
    return run('plan-blueprint-run',{x:2,y:64,z:0,blueprintId:bp.blueprintId,limit});
  }
  const executeRun=(runId:string)=>run('execute-blueprint-run',{runId,confirm:true});
  return {...f,run,planRun,executeRun};
}

test('one reviewed run places two layers, then refuses replay',async t=>{
  const f=campaign();
  const plan=await f.planRun();
  t.is(plan.state,'preview');
  t.is(f.calls(),0);
  const result=await f.executeRun(plan.runId);
  t.is(result.state,'completed');
  t.is(result.confirmed.length,4);
  t.is(result.batches,2);
  t.is(result.stage.remaining,0);
  t.is((await f.planRun()).state,'completed');
  await t.throwsAsync(f.executeRun(plan.runId));
  t.is(f.calls(),4);
});
test('run budgets do not expand when resuming; changing cells invalidates review',async t=>{
  const f=campaign();
  const first=await f.executeRun((await f.planRun(2)).runId);
  t.is(first.state,'partial');
  t.is(first.confirmed.length,2);
  const next=await f.planRun();
  f.world.set('2,65,0','dirt');
  t.is((await f.executeRun(next.runId)).reason,'site_changed');
  t.is(f.calls(),2);
  f.world.delete('2,65,0');
  const last=await f.executeRun((await f.planRun()).runId);
  t.is(last.state,'completed');
  t.is(last.confirmed.length,2);
});
test('run stops during look, low health or stock drift without placing',async t=>{
  const f=campaign();
  let runId=(await f.planRun()).runId;
  f.bot.lookAt=async()=>{await f.run('cancel-blueprint-run',{runId});};
  t.is((await f.executeRun(runId)).state,'cancelled');
  runId=(await f.planRun()).runId;
  f.bot.health=5;
  t.is((await f.executeRun(runId)).reason,'unsafe_player_state');
  f.bot.health=20;
  runId=(await f.planRun()).runId;
  f.stack.count--;
  t.is((await f.executeRun(runId)).reason,'inventory_changed');
  t.is(f.calls(),0);
});
test('run receipts retain uncertain actions and reject stale connections',async t=>{
  const f=campaign();
  const first=await f.planRun();
  f.bot.emit('respawn');
  await t.throwsAsync(f.executeRun(first.runId));
  f.bot._placeBlockWithOptions=async()=>{throw Error('No response');};
  const next=await f.planRun();
  t.is((await f.executeRun(next.runId)).state,'uncertain');
  await t.throwsAsync(f.executeRun(next.runId));
  t.is((await f.run('get-blueprint-run',{runId:next.runId})).state,'uncertain');
});

async function shiftFixture(t:{teardown:(cb:()=>void)=>void}){
  const dir=mkdtempSync(join(tmpdir(),'shift-'));
  t.teardown(()=>rmSync(dir,{recursive:true,force:true}));
  const board=new WorkBoard(dir,'builder','test');
  const f=fixture(board);
  Object.assign(f.bot,{version:'26.4',protocolVersion:778,food:18});
  const bp=await f.call('import-blueprint',{parts:[{x:0,y:0,z:0,block:'cobblestone'}]}) as unknown as {blueprintId:string};
  const orders:string[]=[];
  for(const z of [0,1]){
    const {orderId}=await f.call('queue-blueprint',{blueprintId:bp.blueprintId,x:2,y:64,z,title:'Test'}) as unknown as {orderId:string};
    board.update({action:'claim',orderId});
    orders.push(orderId);
  }
  const plan=async()=>await f.call('plan-work-shift',{orders}) as unknown as {shiftId:string};
  const execute=(shiftId:string)=>f.call('execute-work-shift',{shiftId,confirm:true});
  return {...f,board,orders,plan,executeShift:execute};
}

test('a reviewed shift shares stock and commits each leased order once',async t=>{
  const f=await shiftFixture(t);
  await t.throwsAsync(f.call('plan-work-shift',{orders:[f.orders[0],f.orders[0]]}));
  f.stack.count=1;
  await t.throwsAsync(f.plan());
  f.stack.count=2;
  const {shiftId}=await f.plan();
  t.is(f.calls(),0);
  t.is((await f.executeShift(shiftId)).state,'completed');
  t.deepEqual(f.board.list().map(x=>x.state),['complete','complete']);
  t.is(f.calls(),2);
  await t.throwsAsync(f.executeShift(shiftId));
});
test('shift preflight stops before the first placement when a later site or lease changes',async t=>{
  const f=await shiftFixture(t);
  const first=await f.plan();
  f.world.set('2,64,1','dirt');
  t.is((await f.executeShift(first.shiftId)).reason,'site_changed');
  f.world.clear();
  const second=await f.plan();
  f.board.update({orderId:f.orders[1],action:'release'});
  t.is((await f.executeShift(second.shiftId)).state,'failed');
  t.is(f.calls(),0);
});
test('shift cancellation during look prevents this and all later placements',async t=>{
  const f=await shiftFixture(t);
  const {shiftId}=await f.plan();
  f.bot.lookAt=async()=>{await f.call('cancel-work-shift',{shiftId});};
  t.is((await f.executeShift(shiftId)).state,'cancelled');
  t.is(f.calls(),0);
});

test('cantilever repair requires opt-in and a visible full neighbour; checks again after aiming',async t=>{
  for(const mode of ['off','occluded','changed','ok']){
    const f=campaign();
    const bp=await f.call('import-blueprint',{parts:[{x:0,y:0,z:0,block:'cobblestone'}]}) as unknown as {blueprintId:string};
    const site={x:2,y:64,z:0,blueprintId:bp.blueprintId,sideSupport:mode!=='off'};
    f.world.set('2,63,0','air');
    f.world.set('3,64,0','stone');
    const anchor=new Vec3(3,64,0);
    Object.assign(f.bot,{world:{raycast:()=>mode==='occluded'?null:f.bot.blockAt(anchor)},
      async _placeBlockWithOptions(block:{position:Vec3},face:Vec3){
        t.deepEqual(block.position,anchor);
        t.deepEqual(face,new Vec3(-1,0,0));
        f.world.set('2,64,0','cobblestone');
        f.stack.count--;
      }});
    if(mode==='changed')f.bot.lookAt=async()=>{f.world.set('3,64,0','dirt');};
    const plan=await f.run('plan-blueprint-run',site);
    const done=await f.executeRun(plan.runId);
    t.is(done.state,mode==='ok'?'completed':'failed');
    t.is(f.stack.count,mode==='ok'?4:5);
    t.is(done.confirmed.length,mode==='ok'?1:0);
    if(mode==='changed')t.is(done.reason,'support_changed');
  }
});

type ReviewReceipt={
  reviewId:string;status:string;total:number;
  next:null|{tool:string;args:Record<string,unknown>};
  nextPage:null|{args:Record<string,unknown>};
  issues:{kind:string;differences?:{property:string;expected:string;actual:string}[];relative:{x:number}}[];
  selected:Record<string,number>;summary:Record<string,number>;supplies:{name:string;required:number}[];
  changes:{added:number;resolved:number;changed:number;unchanged:number};
  order:{blocks:number};skippedManual:number;verify:{args:Record<string,unknown>};
};
function repairs(board?:WorkBoard){
  const f=fixture(board);
  Object.assign(f.bot,{version:'26.4',protocolVersion:778});
  const run=(tool:string,args:unknown)=>f.call(tool,args) as unknown as Promise<ReviewReceipt>;
  const site=async(blocks:string[])=>{
    const parts=blocks.map((block,x)=>({x,y:0,z:0,block}));
    const loaded=await f.call('import-blueprint',{parts}) as unknown as {blueprintId:string};
    return {blueprintId:loaded.blueprintId,x:2,y:64,z:0};
  };
  return {...f,run,site};
}

test('repair plan isolates property differences, unloaded, occupied and manual work',async t=>{
  const f=repairs();
  const at=await f.site(['furnace[facing=north,lit=false]','redstone_lamp[lit=true]','glass','stone','torch','oak_stairs[facing=east]']);
  const read=f.bot.blockAt.bind(f.bot);
  Object.assign(f.bot,{blockAt:(p:Vec3)=>{
    if(p.x===2||p.x===3)return {name:p.x===2?'furnace':'redstone_lamp',getProperties:()=>({facing:'south',lit:false})};
    return read(p);
  }});
  f.world.set('4,64,0',null);
  f.world.set('5,64,0','bricks');
  const r=await f.run('plan-blueprint-repair',at);
  t.is(r.status,'blocked');
  t.is(r.next,null);
  t.deepEqual(r.summary,{state:1,dynamic:1,occupied:1,unloaded:1,manual:1,missing:1});
  t.deepEqual(r.issues[0].differences,[{property:'facing',expected:'north',actual:'south'}]);
  t.is(r.supplies[0].name,'oak_stairs');
  t.is(f.calls(),0);
});

test('review pages stay fixed; equal totals cannot hide a moved gap',async t=>{
  const f=repairs();
  const at=await f.site(Array(36).fill('glass'));
  f.world.set('2,64,0','glass');
  const r=await f.run('plan-blueprint-repair',at);
  t.is(r.next?.tool,'plan-blueprint-stage');
  t.is(r.issues.length,32);
  f.world.delete('2,64,0');
  f.world.set('37,64,0','glass');
  f.world.set('3,64,0','stone');
  const online=f.online();
  const tail=await f.run('read-repair-plan',r.nextPage!.args);
  t.is(f.online(),online);
  t.is(tail.issues.length,3);
  t.is(tail.issues[2].relative.x,35);
  t.is(tail.nextPage,null);
  const check=await f.run('verify-blueprint-repair',r.verify.args);
  t.is(check.total,r.total);
  t.is(check.changes.resolved,1);
  t.is(check.changes.added,1);
  t.is(check.changes.changed,1);
  t.is(check.changes.unchanged,33);
  t.is(check.status,'blocked');
});

test('reviewed queue rejects changed scopes and retries; only supported missing cells persist',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'review-'));
  t.teardown(()=>rmSync(dir,{recursive:true,force:true}));
  const board=new WorkBoard(dir,'worker','test');
  const f=repairs(board);
  const at=await f.site(['glass','torch','stone']);
  const r=await f.run('plan-blueprint-repair',at);
  const next=r.next!;
  t.is(next.tool,'queue-repair');
  for(const changed of [{layer:0},{x:3},{blueprintId:'a'.repeat(64)}])
    await t.throwsAsync(f.run(next.tool,{...next.args,...changed}),{message:/does not match/});
  f.world.set('2,64,0','glass');
  await t.throwsAsync(f.run(next.tool,next.args),{message:/changed since/});
  t.is(board.list().length,0);
  const fresh=await f.run('verify-blueprint-repair',r.verify.args);
  const queued=await f.run('queue-repair',fresh.next!.args);
  t.is(queued.order.blocks,1);
  t.is(queued.skippedManual,1);
  t.deepEqual(queued.verify.args,fresh.verify.args);
  f.world.set('4,64,0','stone');
  const check=await f.run('verify-blueprint-repair',queued.verify.args);
  t.is(check.status,'manual');
  t.is(check.changes.resolved,1);
  t.is(f.calls(),0);
});

test('layer selection limits materials, not conflict checks; old snapshots expire',async t=>{
  const f=repairs();
  const bp=await f.call('import-blueprint',{drawing:{palette:{G:'glass'},layers:[['G'],['G']]}}) as unknown as {blueprintId:string};
  const at={blueprintId:bp.blueprintId,x:2,y:64,z:0,layer:0};
  f.world.set('2,65,0','stone');
  const r=await f.run('plan-blueprint-repair',at);
  t.is(r.status,'blocked');
  t.is(r.selected.occupied,0);
  t.is(r.summary.occupied,1);
  t.is(r.supplies[0].required,1);
  f.world.delete('2,65,0');
  f.world.set('2,64,0','glass');
  const fresh=await f.run('verify-blueprint-repair',r.verify.args);
  t.is(fresh.status,'layer_clear');
  for(let i=0;i<7;i++)await f.run('plan-blueprint-repair',at);
  await t.throwsAsync(f.run('verify-blueprint-repair',r.verify.args),{message:/expired/});
});
