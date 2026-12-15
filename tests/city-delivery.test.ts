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
  const stock={source:24,drop:0};
  let now=Date.now();
  function worker(id:string){
    const board=new WorkBoard(dir,id,'local',()=>now);
    const events=new EventEmitter();
    const state={carried:0,picks:0,drops:0,opens:0,broken:'',wide:false,custom:false,blocked:false,walks:0,stop:false};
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
    const stacks=(count:number)=>count?[{name:spec.item,count,type:42,stackSize:64,metadata:0,
      components:state.custom?[{type:'custom_name'}]:[]}]:[];
    const player=Object.assign(events,{
      version:'26.4',protocolVersion:778,registry,game:{dimension:'overworld',gameMode:'survival'},
      health:20,food:20,oxygenLevel:20,entity,pathfinder,currentWindow:null as unknown,
      inventory:{items:()=>stacks(state.carried),slots:Array<null>(46).fill(null)},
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
          containerItems:()=>stacks(stock[key]),items:()=>stacks(state.carried),
          async withdraw(_id:number,_meta:number,n:number){
            state.picks++;
            if(state.broken==='before')throw Error('interrupted');
            stock[key]-=n;state.carried+=n;
            if(state.broken==='pickup')throw Error('interrupted');
          },
          async deposit(_id:number,_meta:number,n:number){
            state.drops++;stock[key]+=n;state.carried-=n;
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
  return {first,second,stock,one,two,projectId:scan.projectId,advance:(ms:number)=>{now+=ms;}};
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
