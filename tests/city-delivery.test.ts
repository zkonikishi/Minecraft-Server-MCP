import test from 'ava';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vec3 } from 'runtime-vec3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from '#game-runtime';
import type { BotConnection } from '../src/bot-connection.js';
import { ToolFactory } from '../src/tool-factory.js';
import { registerBuildTools } from '../src/tools/build-tools.js';
import { WorkBoard } from '../src/tools/work-board.js';
import type { Delivery } from '../src/tools/delivery-model.js';
import { planCity } from '../src/tools/city.js';
import { checkCityWork } from '../src/tools/city-work.js';

const registry=createRequire(import.meta.url)('prismarine-registry')('26.4');
const origin={x:10,y:64,z:-10};
const source={x:27,y:64,z:-12},to={x:27,y:64,z:-11},drop={x:29,y:64,z:-12};
const spec={source,to,item:'gray_concrete',count:4,mode:'carry' as const};
const {city,cityId}=planCity({columns:2,rows:2,terrain:{samples:[[0,0,0],[0,0,0],[0,0,0]]}});
const project={city,cityId,origin};
type Cleanup=(fn:()=>void|Promise<void>)=>void;

function setup(cleanup:Cleanup){
  const dir=mkdtempSync(join(tmpdir(),'city-delivery-'));
  cleanup(()=>rmSync(dir,{recursive:true,force:true}));
  const stock={source:24,drop:0},stone={source:0,drop:0};
  let now=Date.now();
  function worker(id:string){
    const board=new WorkBoard(dir,id,'local',()=>now);
    const events=new EventEmitter();
    const state={carried:0,stone:0,picks:0,drops:0,opens:0,broken:'',wide:false,custom:false,blocked:false,walks:0,stop:false};
    const entity={position:new Vec3(27.5,64,-10.5),height:1.8,isInWater:false};
    const pathfinder={
      goal:null as unknown,movements:{} as unknown,isMoving:()=>false,
      setMovements(value:unknown){this.movements=value;},
      setGoal(value:unknown){
        this.goal=value;events.emit('goal_updated',value);
        if(!value)return;
        state.walks++;
        queueMicrotask(()=>{
          if(state.stop)events.emit('path_stop');
          else{
            entity.position=new Vec3(25.5,64,-10.5);
            events.emit('goal_reached',value);
          }
          this.goal=null;
        });
      }
    };
    const stacks=(count:number,other:number)=>[...count?[{name:spec.item,count,type:42,stackSize:64,metadata:0,
      components:state.custom?[{type:'custom_name'}]:[]}]:[],...other?[{name:'smooth_stone',count:other,type:43,stackSize:64,metadata:0}]:[]];
    const player=Object.assign(events,{
      version:'26.4',protocolVersion:778,registry,game:{dimension:'overworld',gameMode:'survival'},
      health:20,food:20,oxygenLevel:20,entity,pathfinder,currentWindow:null as unknown,
      inventory:{items:()=>stacks(state.carried,state.stone),slots:Array<null>(46).fill(null)},
      canSeeBlock:()=>true,
      blockAt(position:Vec3){
        if(state.blocked&&position.equals(new Vec3(10,64,-10)))return {name:'obsidian',position};
        const chest=position.z===-12&&(position.x===27||position.x===29)&&position.y===64;
        return {name:chest?'chest':position.y===63?'stone':'air',position,shapes:[[0,0,0,1,1,1]],getProperties:()=>({})};
      },
      async openChest(block:{position:Vec3}){
        state.opens++;
        const key=block.position.x===source.x?'source':'drop';
        const box={
          inventoryStart:state.wide?54:27,slots:Array<null>(63).fill(null),
          containerItems:()=>stacks(stock[key],stone[key]),items:()=>stacks(state.carried,state.stone),
          async withdraw(_id:number,_meta:number,n:number){
            state.picks++;
            if(state.broken==='before')throw Error('interrupted');
            if(_id===43){stone[key]-=n;state.stone+=n;}else{stock[key]-=n;state.carried+=n;}
            if(state.broken==='pickup')throw Error('interrupted');
          },
          async deposit(_id:number,_meta:number,n:number){
            state.drops++;
            if(_id===43){stone[key]+=n;state.stone-=n;}else{stock[key]+=n;state.carried-=n;}
            if(state.broken==='drop')throw Error('interrupted');
          },
          close(){player.currentWindow=null;}
        };
        player.currentWindow=box;
        return box;
      },
      async _syncWindow(){}
    });
    const bot=player as unknown as Bot;
    const connect=async()=>{
      const server=new McpServer({name:'warehouse-test',version:'1'});
      const client=new Client({name:'courier',version:'1'});
      const [a,b]=InMemoryTransport.createLinkedPair();
      const conn={checkConnectionAndReconnect:async()=>({connected:true})};
      registerBuildTools(new ToolFactory(server,conn as unknown as BotConnection),()=>bot,()=>false,board);
      await server.connect(a);
      await client.connect(b);
      cleanup(async()=>{await client.close();await server.close();});
      async function call<T=Record<string,unknown>>(name:string,input:Record<string,unknown>={}){
        const response=await client.callTool({name,arguments:input});
        if(response.isError)throw Error(JSON.stringify(response.content));
        return response.structuredContent as T;
      }
      const preview=async(orderId:string,opts={})=>
        (await call<{reviewId:string}>('review-city-delivery',{...spec,orderId,...opts})).reviewId;
      const reserve=async(reviewId:string)=>
        (await call<{delivery:Delivery}>('reserve-city-delivery',{reviewId,confirm:true})).delivery;
      const execute=(deliveryId:string,from='reserved')=>
        call<{delivery:Delivery}>('execute-city-delivery',{deliveryId,from,confirm:true});
      const reconcile=(deliveryId:string)=>call('reconcile-city-delivery',{deliveryId,confirm:true});
      return {preview,reserve,execute,reconcile,call};
    };
    return {bot,board,state,player,connect};
  }
  const first=worker('a'),second=worker('b');
  const scan=checkCityWork(first.bot,project,[0,1],new Set());
  const orders=first.board.addCity(scan.projectId,project,scan.items).map(x=>x.order);
  const [one,two]=orders.map(o=>o.orderId);
  first.board.update({orderId:one,action:'claim'});
  second.board.update({orderId:two,action:'claim'});
  return {first,second,stock,stone,one,two,projectId:scan.projectId,advance:(ms:number)=>{now+=ms;}};
}

test('two workers contend for one source, excluded from stock plans until release',async t=>{
  const {first,second,one,two,stock,projectId}=setup(fn=>t.teardown(fn));
  const a=await first.connect(),b=await second.connect();
  const x=await a.preview(one),y=await b.preview(two);
  const result=await Promise.allSettled([a.reserve(x),b.reserve(y)]);
  t.is(result.filter(r=>r.status==='fulfilled').length,1);
  const [d]=first.board.deliveries();
  t.true(d.locked);
  const [owner,other]=d.worker==='a'?[a,b]:[b,a];
  const request={deliveryId:d.deliveryId,action:'cancel',confirm:true};
  await t.throwsAsync(other.call('release-city-delivery',request));
  await t.throwsAsync(other.execute(d.deliveryId));
  const plan=await owner.call('review-city-supply',{project:projectId,sectors:[0,1],
    warehouses:[{id:'27:64:n12',stock:[{item:spec.item,count:24}]}]});
  t.deepEqual(plan.lockedChests,['27:64:n12']);
  t.deepEqual(plan.required,plan.missing);
  t.throws(()=>first.board.update({action:'pause',orderId:d.orderId}),{message:/delivery/});
  await owner.call('release-city-delivery',request);
  t.false(first.board.deliveries()[0].locked);
  t.is(stock.source,24);
});

test('single-click pickup and chest deposit, immutable replay and read-only preview',async t=>{
  const {first,one,stock}=setup(fn=>t.teardown(fn)),a=await first.connect();
  const key=await a.preview(one,{mode:'chest',to:drop});
  const d=await a.reserve(key);
  await t.throwsAsync(a.reserve(key));
  t.is(first.state.picks,0);
  await t.throwsAsync(a.call('execute-city-delivery',{deliveryId:d.deliveryId,from:'reserved',confirm:false}));
  const result=await a.execute(d.deliveryId);
  t.is(result.delivery.state,'delivered');
  t.deepEqual(stock,{source:20,drop:4});
  t.is(first.state.carried,0);
  t.is(first.player.currentWindow,null);
  await t.throwsAsync(a.execute(d.deliveryId));
  t.is(first.state.picks,1);
  t.is(first.state.drops,1);
  const report=await a.call<{deliveries:{sourceAfter:number;siteAfter:number;next:unknown}[]}>('list-city-deliveries');
  t.is(report.deliveries[0].sourceAfter,20);
  t.is(report.deliveries[0].siteAfter,4);
  t.is(report.deliveries[0].next,null);
});

test('uncertain pickup is never replayed, exact dual balances allow recovery after restart',async t=>{
  const {first,one,two,stock,advance}=setup(fn=>t.teardown(fn)),a=await first.connect();
  const d=await a.reserve(await a.preview(one));
  first.state.broken='pickup';
  await t.throwsAsync(a.execute(d.deliveryId));
  advance(310000);
  t.is(first.board.next()?.orderId,two);
  t.is(first.board.next(),null);
  const b=await first.connect();
  await t.throwsAsync(b.execute(d.deliveryId));
  t.is(first.board.deliveries()[0].state,'picking');
  stock.source++;
  await t.throwsAsync(b.reconcile(d.deliveryId),{message:/ambiguous/});
  stock.source--;
  await b.reconcile(d.deliveryId);
  await t.throwsAsync(b.execute(d.deliveryId));
  const result=await b.execute(d.deliveryId,'carrying');
  t.is(result.delivery.state,'delivered');
  t.is(first.state.picks,1);
  t.is(first.state.carried,4);
});

test('uncertain site deposit is reconciled without a second deposit',async t=>{
  const {first,one,stock}=setup(fn=>t.teardown(fn)),a=await first.connect();
  const d=await a.reserve(await a.preview(one,{mode:'chest',to:drop}));
  first.state.broken='drop';
  await t.throwsAsync(a.execute(d.deliveryId));
  t.is(first.board.deliveries()[0].state,'dropping');
  await t.throwsAsync(a.execute(d.deliveryId,'carrying'));
  await a.reconcile(d.deliveryId);
  t.is(first.board.deliveries()[0].state,'delivered');
  t.deepEqual(stock,{source:20,drop:4});
  t.is(first.state.drops,1);
});

test('expired reservations, stale inventory, custom stacks, wrong workers and invalid sites cannot withdraw',async t=>{
  const {first,one,two,stock,advance}=setup(fn=>t.teardown(fn)),a=await first.connect();
  await t.throwsAsync(a.preview(two));
  await t.throwsAsync(a.preview(one,{to:source}));
  await t.throwsAsync(a.preview(one,{to:{...to,x:100}}));
  await t.throwsAsync(a.preview(one,{item:'diamond'}));
  first.state.wide=true;
  await t.throwsAsync(a.preview(one));
  first.state.wide=false;
  first.state.custom=true;
  await t.throwsAsync(a.preview(one));
  first.state.custom=false;
  const k=await a.preview(one);
  stock.source--;
  await t.throwsAsync(a.reserve(k));
  const d=await a.reserve(await a.preview(one));
  stock.source--;
  await t.throwsAsync(a.execute(d.deliveryId));
  stock.source++;
  advance(91000);
  await t.throwsAsync(a.execute(d.deliveryId));
  t.false(first.board.deliveries()[0].locked);
  t.is(first.state.picks,0);
});

test('non-digging route resumes carrying after interruption without new withdrawal',async t=>{
  const {first,one}=setup(fn=>t.teardown(fn)),a=await first.connect();
  const d=await a.reserve(await a.preview(one,{to:{...to,x:25}}));
  first.state.stop=true;
  await t.throwsAsync(a.execute(d.deliveryId),{message:/Route interrupted/});
  t.is(first.board.deliveries()[0].state,'carrying');
  first.state.stop=false;
  t.is((await a.execute(d.deliveryId,'carrying')).delivery.state,'delivered');
  t.is(first.state.walks,2);
  t.is(first.state.picks,1);
});

test('ambiguous balances require manual audit; stale lease does not unlock pending clicks',async t=>{
  const {first,one,advance}=setup(fn=>t.teardown(fn)),a=await first.connect();
  const d=await a.reserve(await a.preview(one));
  first.state.broken='before';
  await t.throwsAsync(a.execute(d.deliveryId));
  await t.throwsAsync(a.reconcile(d.deliveryId));
  const args={deliveryId:d.deliveryId,confirm:true,action:'close-after-manual-audit'};
  await t.throwsAsync(a.call('release-city-delivery',args));
  advance(301000);
  await a.call('release-city-delivery',args);
  t.is(first.board.deliveries()[0].state,'closed');
  t.is(first.state.picks,1);
});

test('a blocked city site after reservation prevents the pickup',async t=>{
  const {first,one}=setup(fn=>t.teardown(fn)),a=await first.connect();
  const d=await a.reserve(await a.preview(one));
  first.state.blocked=true;
  await t.throwsAsync(a.execute(d.deliveryId),{message:/Site blocked/});
  t.is(first.state.picks,0);
  t.is(first.board.deliveries()[0].state,'reserved');
});

test('a worker on refill hold can get material and resume the city lease',async t=>{
  const {first,one}=setup(fn=>t.teardown(fn)),a=await first.connect();
  async function refill(){
    const {reviewId}=await a.call('review-city-refill',{orderId:one});
    await a.call('apply-city-refill',{reviewId,confirm:true});
  }
  await refill();
  const d=await a.reserve(await a.preview(one));
  await t.throwsAsync(a.call('manage-work-order',{orderId:one,action:'resume'}));
  await a.execute(d.deliveryId);
  await refill();
  t.is(first.board.list()[0].state,'active');
  t.is(first.board.list()[0].matched,0);
  t.is(first.state.carried,4);
});

type Preview={reviewId:string;assignments:{worker:string;sector:number}[];skipped:string[]};
const extra=[{item:'smooth_stone',count:6}];

test('dispatcher applies priorities and dependencies atomically and keeps manual claims consistent',async t=>{
  const {first,second,one,two,projectId}=setup(fn=>t.teardown(fn));
  first.board.update({action:'release',orderId:one});
  second.board.update({action:'release',orderId:two});
  const a=await first.connect();
  const p=await a.call<Preview>('review-city-dispatch',{projectId,workers:['a','b'],
    rules:[{sector:1,priority:100,after:0},{sector:0,priority:1}]});
  t.deepEqual(p.assignments.map(x=>x.sector),[0]);
  t.true(first.board.list().every(o=>o.state==='open'));
  const args={reviewId:p.reviewId,confirm:true};
  await a.call('apply-city-dispatch',args);
  await t.throwsAsync(a.call('apply-city-dispatch',args));
  t.throws(()=>second.board.update({action:'claim',orderId:two}),{message:/Prerequisite/});
  t.is(second.board.next(),null);
  const summary=await a.call('city-dispatch-status',{projectId});
  t.deepEqual(summary.counts,{active:1,waiting:1});
  const [o]=first.board.list();
  first.board.observe(one,o,o.blocks);
  const next=second.board.next();
  t.is(next?.orderId,two);
  t.is(next?.priority,100);
  const updated=await a.call('city-dispatch-status',{projectId});
  t.is(updated.matched,o.blocks);
  t.deepEqual(updated.counts,{complete:1,active:1});
});

test('simultaneous dispatch approvals cannot steal work or leave half-applied rules',async t=>{
  const {first,second,one,two,projectId}=setup(fn=>t.teardown(fn));
  first.board.update({action:'release',orderId:one});
  second.board.update({action:'release',orderId:two});
  const a=await first.connect(),b=await second.connect();
  const request={projectId,workers:['a','b'],rules:[{sector:1,priority:9}]};
  const [p,q]=await Promise.all([a.call<Preview>('review-city-dispatch',request),b.call<Preview>('review-city-dispatch',request)]);
  t.deepEqual(p.assignments.map(x=>[x.worker,x.sector]),[['a',1],['b',0]]);
  const applied=await Promise.allSettled([a.call('apply-city-dispatch',{reviewId:p.reviewId,confirm:true}),
    b.call('apply-city-dispatch',{reviewId:q.reviewId,confirm:true})]);
  t.is(applied.filter(r=>r.status==='fulfilled').length,1);
  t.deepEqual(first.board.list().map(o=>o.owner),['b','a']);
  const idle=await a.call<Preview>('review-city-dispatch',{projectId,workers:['a','b']});
  t.deepEqual(idle.skipped,['a','b']);
  t.is(idle.assignments.length,0);
});

test('dispatch rejects cycles, invalid workers, duplicate rules and obsolete previews',async t=>{
  const {first,second,one,two,projectId}=setup(fn=>t.teardown(fn));
  first.board.update({action:'release',orderId:one});
  second.board.update({action:'release',orderId:two});
  const a=await first.connect();
  for(const fields of [{rules:[{sector:1,after:0},{sector:0,after:1}]},{rules:[{sector:1,after:1}]},
    {rules:[{sector:5}]},{rules:[{sector:1},{sector:1}]},{workers:['a','a']},{workers:['con']}])
    await t.throwsAsync(a.call('review-city-dispatch',{projectId,workers:['a'],...fields}));
  const p=await a.call<Preview>('review-city-dispatch',{projectId,workers:['a'],rules:[{sector:0,priority:10}]});
  second.board.update({action:'pause',orderId:two});
  await t.throwsAsync(a.call('apply-city-dispatch',{reviewId:p.reviewId,confirm:true}));
  t.is(first.board.list()[0].state,'open');
  t.is(first.board.list()[0].priority,undefined);
});

test('automatic resupply subtracts backpack and transfers two materials in one trip',async t=>{
  const {first,stock,stone,one}=setup(fn=>t.teardown(fn)),a=await first.connect();
  stone.source=8;
  first.state.carried=3;
  const preview=await a.call<{reviewId:string;lines:{item:string;count:number;required:number;carried:number}[]}>(
    'review-city-resupply',{orderId:one,source,mode:'chest',to:drop});
  t.is(preview.lines.length,2);
  t.is(preview.lines.find(r=>r.item===spec.item)?.carried,3);
  t.is(first.state.picks,0);
  const d=await a.reserve(preview.reviewId);
  const {delivery}=await a.execute(d.deliveryId);
  t.is(delivery.picked,2);
  t.is(delivery.deposited,2);
  t.is(delivery.state,'delivered');
  t.deepEqual(stock,{source:0,drop:24});
  t.deepEqual(stone,{source:0,drop:8});
  t.is(first.state.carried,3);
  t.is(first.state.stone,0);
});

test('reconcile a first pickup then load only remaining cargo after restart',async t=>{
  const {first,one,stone,stock,projectId}=setup(fn=>t.teardown(fn)),a=await first.connect();
  stone.source=12;
  const d=await a.reserve(await a.preview(one,{extra}));
  first.state.broken='pickup';
  await t.throwsAsync(a.execute(d.deliveryId));
  const summary=await a.call('city-dispatch-status',{projectId});
  t.deepEqual(summary.counts,{reconcile:1,active:1});
  const b=await first.connect();
  await b.reconcile(d.deliveryId);
  t.is(first.board.deliveries()[0].state,'loading');
  first.state.broken='';
  await t.throwsAsync(b.execute(d.deliveryId,'reserved'));
  t.is((await b.execute(d.deliveryId,'loading')).delivery.state,'delivered');
  t.is(first.state.picks,2);
  t.is(stock.source,20);
  t.is(stone.source,6);
  t.is(first.state.stone,6);
});

test('an interrupted first deposit never repeats after unloading resumes',async t=>{
  const {first,one,stone,stock}=setup(fn=>t.teardown(fn)),a=await first.connect();
  stone.source=12;
  const d=await a.reserve(await a.preview(one,{extra,mode:'chest',to:drop}));
  first.state.broken='drop';
  await t.throwsAsync(a.execute(d.deliveryId));
  await a.reconcile(d.deliveryId);
  t.is(first.board.deliveries()[0].state,'unloading');
  first.state.broken='';
  const {delivery}=await a.execute(d.deliveryId,'unloading');
  t.is(delivery.state,'delivered');
  t.is(first.state.drops,2);
  t.deepEqual(stock,{source:20,drop:4});
  t.deepEqual(stone,{source:6,drop:6});
});

test('a second material shortage or repeated type invalidates the batch',async t=>{
  const {first,one,stone}=setup(fn=>t.teardown(fn)),a=await first.connect();
  await t.throwsAsync(a.preview(one,{extra}));
  await t.throwsAsync(a.preview(one,{extra:[{item:spec.item,count:1}]}));
  stone.source=10;
  const key=await a.preview(one,{extra});
  stone.source=8;
  await t.throwsAsync(a.reserve(key));
  t.is(first.state.picks,0);
  t.is(first.board.deliveries().length,0);
});

test('recheck the entire manifest before the first click even after a successful reservation',async t=>{
  const {first,one,stone,stock}=setup(fn=>t.teardown(fn)),a=await first.connect();
  stone.source=8;
  const d=await a.reserve(await a.preview(one,{extra}));
  stone.source=1;
  await t.throwsAsync(a.execute(d.deliveryId),{message:/stock/});
  t.is(first.state.picks,0);
  t.is(stock.source,24);
  t.is(first.board.deliveries()[0].state,'reserved');
});

test('priority-only scheduling survives restart and affects the regular claim tool',async t=>{
  const {first,second,one,two,projectId}=setup(fn=>t.teardown(fn));
  first.board.update({action:'release',orderId:one});
  second.board.update({action:'release',orderId:two});
  const a=await first.connect();
  const p=await a.call<Preview>('review-city-dispatch',{projectId,workers:[],rules:[{sector:1,priority:80}]});
  await a.call('apply-city-dispatch',{reviewId:p.reviewId,confirm:true});
  const b=await second.connect();
  const {order}=await b.call<{order:{orderId:string}}>('claim-next-order');
  t.is(order.orderId,two);
});

test('expiry after dispatch preview forces recalculation instead of silently changing assignments',async t=>{
  const {first,projectId,advance}=setup(fn=>t.teardown(fn)),a=await first.connect();
  const p=await a.call<Preview>('review-city-dispatch',{projectId,workers:['a','b']});
  t.is(p.assignments.length,0);
  advance(310000);
  await t.throwsAsync(a.call('apply-city-dispatch',{reviewId:p.reviewId,confirm:true}));
  const now=await a.call<Preview>('review-city-dispatch',{projectId,workers:['a','b']});
  t.is(now.assignments.length,2);
});

test('Chinese brief: dry run, shared budget, atomic queue and trade-specific dispatch',async t=>{
  const {first,second}=setup(fn=>t.teardown(fn));
  const a=await first.connect(),b=await second.connect();
  const text='建造两层现代住宅：客厅、卧室；再建造3输入与门；同时建造2路自动熔炉';
  const dry=await a.call('plan-engineering',{text});
  t.is(dry.reviewId,undefined);
  const plan=await a.call<{reviewId:string;tasks:{kind:string;after?:number;site:{x:number};size:{x:number}}[]}>(
    'plan-engineering',{text:'在100,64,200'+text});
  t.deepEqual(plan.tasks.map(j=>j.kind),['build','redstone','machine']);
  t.is(plan.tasks[1].after,0);
  t.is(plan.tasks[2].after,undefined);
  t.is(plan.tasks[1].site.x,104+plan.tasks[0].size.x);
  t.is(first.board.list().length,2);
  const confirm={reviewId:plan.reviewId,confirm:true};
  await t.throwsAsync(b.call('queue-engineering-plan',confirm));
  await a.call('queue-engineering-plan',confirm);
  await t.throwsAsync(a.call('queue-engineering-plan',confirm));
  const orders=second.board.list().slice(2);
  t.is(orders.length,3);
  t.is(orders[1].after,orders[0].orderId);
  t.truthy(second.board.restore(orders[2].blueprintId));
  const roster={workers:[{id:'a',skills:['build']},{id:'c',skills:['build','machine']},
    {id:'d',skills:['build']},{id:'e',skills:['redstone']}]};
  const review=()=>a.call<{reviewId:string;assignments:{worker:string}[];skipped:string[]}>('review-work-dispatch',roster);
  const stale=await review(),next=await review();
  t.deepEqual(next.assignments.map(row=>row.worker),['d','c']);
  t.deepEqual(next.skipped,['a']);
  await a.call('apply-work-dispatch',{reviewId:next.reviewId,confirm:true});
  await t.throwsAsync(a.call('apply-work-dispatch',{reviewId:stale.reviewId,confirm:true}));
  const report=await b.call<{counts:Record<string,number>}>('engineering-report');
  t.is(report.counts.waiting,1);
  t.is(report.counts.active,4);
  t.is(first.state.walks,0);
});

test('Chinese brief: registered designs, ambiguous tags, one stock pool and no partial insertion',async t=>{
  const {first}=setup(fn=>t.teardown(fn));
  const a=await first.connect();
  const {blueprintId}=await a.call('import-blueprint',{parts:[{x:0,y:0,z:0,block:'stone'}]});
  await a.call('save-design',{blueprintId,name:'小屋',tags:['模板']});
  const plan=await a.call<{reviewId:string;budget:{missing:{stone:number}}}>('plan-engineering',{
    text:'在5,64,-10建造小屋；按蓝图模板；备料',workers:[{id:'a',inventory:[{item:'stone',count:1}]}]});
  t.is(plan.budget.missing.stone,1);
  await t.throwsAsync(a.call('queue-engineering-plan',{reviewId:plan.reviewId,confirm:true}),{message:/reserves/});
  t.is(first.board.list().length,2);
  await a.call('save-design',{blueprintId,name:'乙',tags:['模板']});
  await t.throwsAsync(a.call('plan-engineering',{text:'按蓝图模板'}),{message:/Ambiguous/});
  await t.throwsAsync(a.call('plan-engineering',{text:'建造小屋；未知指令'}));
  const logic=await a.call<{tasks:{truthTable:string}[]}>('plan-engineering',{text:'红石逻辑板：A异或B'});
  t.is(logic.tasks[0].truthTable,'0110');
});

test('takeover rejects active, blocked or stale sites and rereads real checkpoints',async t=>{
  const {first,second,one,advance}=setup(fn=>t.teardown(fn));
  const a=await first.connect(),b=await second.connect();
  const review=()=>b.call('review-work-takeover',{orderId:one});
  await t.throwsAsync(review());
  advance(301000);
  const stale=await review();
  second.state.blocked=true;
  await t.throwsAsync(b.call('apply-work-takeover',{reviewId:stale.reviewId,confirm:true}),{message:/occupied/});
  t.is(first.board.list()[0].owner,'a');
  second.state.blocked=false;
  const next=await review();
  const race=await a.call('review-work-takeover',{orderId:one});
  await b.call('apply-work-takeover',{reviewId:next.reviewId,confirm:true});
  await t.throwsAsync(a.call('apply-work-takeover',{reviewId:race.reviewId,confirm:true}));
  t.is(first.board.list()[0].owner,'b');
  t.is(first.board.list()[0].matched,0);
  t.is(second.state.walks+second.state.opens,0);
});

test('takeover compares missing positions, not just counts, and finishes a completed site',async t=>{
  const {first,second,advance}=setup(fn=>t.teardown(fn));
  const a=await first.connect(),b=await second.connect();
  const {blueprintId}=await a.call('import-blueprint',{parts:[{x:0,y:0,z:0,block:'stone'},{x:1,y:0,z:0,block:'stone'}]});
  const {orderId}=await a.call<{orderId:string}>('queue-blueprint',{blueprintId,title:'two blocks',x:100,y:64,z:200});
  first.board.update({orderId,action:'claim'});
  advance(301000);
  const original=second.player.blockAt;
  let missing=100;
  second.player.blockAt=p=>{
    const result=original(p);
    if(p.z===200&&p.y===64&&(p.x===100||p.x===101)&&p.x!==missing)result.name='stone';
    return result;
  };
  const review=()=>b.call('review-work-takeover',{orderId});
  const apply=(reviewId:unknown)=>b.call<{order:{state:string;matched:number}}>('apply-work-takeover',{reviewId,confirm:true});
  const initial=await review();
  missing=101;
  await t.throwsAsync(apply(initial.reviewId),{message:/Site changed/});
  missing=-1;
  const result=await apply((await review()).reviewId);
  t.is(result.order.state,'complete');
  t.is(result.order.matched,2);
});

test('unresolved transport prevents takeover after the work lease expires',async t=>{
  const {first,second,one,advance}=setup(fn=>t.teardown(fn));
  const a=await first.connect(),b=await second.connect();
  const d=await a.reserve(await a.preview(one));
  first.state.broken='pickup';
  await a.execute(d.deliveryId).catch(()=>undefined);
  advance(301000);
  const {counts}=await b.call<{counts:Record<string,number>}>('engineering-report');
  t.is(counts.reconcile,1);
  await t.throwsAsync(b.call('review-work-takeover',{orderId:one}),{message:/expired lease/});
});
