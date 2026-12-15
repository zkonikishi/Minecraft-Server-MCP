import test from 'ava';
import { mkdtempSync,readdirSync,rmSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Vec3 } from 'runtime-vec3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from '#game-runtime';
import type { BotConnection } from '../src/bot-connection.js';
import { ToolFactory } from '../src/tool-factory.js';
import { evaluateCapabilities } from '../src/tool-capabilities.js';
import { WorkBoard } from '../src/tools/work-board.js';
import { registerBuildTools } from '../src/tools/build-tools.js';
import { getCitySector,planCity } from '../src/tools/city.js';
import { surveyCity } from '../src/tools/city-survey.js';
import { checkCityWork } from '../src/tools/city-work.js';

const origin={x:10,y:64,z:-10};
const args={origin,columns:2,rows:2,relief:3,style:'modern'};
const q={columns:2,rows:2,terrain:{samples:[[0,0,0],[0,0,0],[0,0,0]]}};
const {city,cityId}=planCity(q);
const project={city,cityId,origin};
const first=getCitySector({city,cityId,sector:0}).design;
const title='Site';
const point=(x:number,y:number,z:number)=>[x+origin.x,y+origin.y,z+origin.z].join();
type Cell={name:string;props?:object;partial?:boolean};
function world(){
  const cells=new Map<string,Cell|null>();
  let reads=0;
  const bot={
    version:'26.4',protocolVersion:778,game:{dimension:'overworld',gameMode:'survival'},
    entity:{position:new Vec3(11,64,-11)},inventory:{items:()=>[]},
    blockAt(p:Vec3){
      reads++;
      const key=[p.x,p.y,p.z].join();
      const cell:Cell|null|undefined=cells.has(key)?cells.get(key):{name:p.y===63?'stone':'air'};
      if(!cell)return null;
      return {name:cell.name,shapes:cell.partial?[]:[[0,0,0,1,1,1]],getProperties:()=>cell.props??{}};
    }
  } as unknown as Bot;
  return {bot,cells,reads:()=>reads};
}

type Reply={content:{text:string}[];structuredContent?:unknown;isError?:boolean};
type Handler=(args:unknown)=>Promise<Reply>;
type Preview={state:string;projectId:string;reviewId:string;sectors:{conflicts:number;matched:number;examples:{reason:string}[]}[]};
type Queued={orders:{created:boolean;order:{orderId:string;matched:number;blueprintId:string}}[]};
type Status={sectors:{state:string;matched:number;next?:{tool:string;args:{action?:string}}}[]};
function harness(path:string,source:ReturnType<typeof world>,worker='one',enabled=true){
  const handlers=new Map<string,Handler>();
  const server={tool(name:string,_description:string,_schema:unknown,fn:Handler){handlers.set(name,fn);}};
  let connects=0;
  const connection={checkConnectionAndReconnect:async()=>{connects++;return {connected:true};}};
  const factory=new ToolFactory(server as unknown as McpServer,connection as unknown as BotConnection);
  const board=new WorkBoard(path,worker,'local');
  registerBuildTools(factory,()=>source.bot,()=>false,enabled?board:undefined);
  async function call<T>(name:string,input:unknown){
    const r=await handlers.get(name)!(input);
    if(r.isError)throw Error(r.content[0].text);
    return r.structuredContent as T;
  }
  const review=(value:unknown=project,sectors=[0,1])=>call<Preview>('review-city-work',{project:value,sectors});
  const queue=(reviewId:string,confirm=true)=>call<Queued>('queue-city-work',{reviewId,confirm});
  const status=(projectId:string)=>call<Status>('city-work-status',{projectId});
  return {review,queue,status,call,board,handlers,connects:()=>connects};
}
function temporary(cleanup:(fn:()=>void)=>void){
  const dir=mkdtempSync(join(tmpdir(),'city-work-'));
  cleanup(()=>rmSync(dir,{force:true,recursive:true}));
  return dir;
}

test('native survey reads exact relative elevations and feeds a same-session review without placing blocks',async t=>{
  const dir=temporary(fn=>t.teardown(fn)),src=world();
  src.cells.set(point(5,0,5),{name:'dirt'});
  const h=harness(dir,src);
  const survey=await h.call<{projectId:string;sampled:number}>('survey-city-terrain',args);
  t.is(survey.sampled,39*39);
  const detail=await h.call<typeof project>('read-city-project',{projectId:survey.projectId});
  t.is(detail.city.terrain!.heights![5][5],1);
  const review=await h.review(survey.projectId,[0]);
  t.is(review.state,'ready');
  t.is(review.projectId,survey.projectId);
  t.is(src.cells.size,1);
  t.deepEqual(readdirSync(dir),[]);
});

test('reject missing chunks, obstructions, unsupported ground, invalid elevations and connection changes',async t=>{
  const src=world();
  for(const [cell,pattern] of [[null,/Unloaded/],[{name:'lava'},/Unsupported/],[{name:'stone',partial:true},/Unsupported/],[{name:'air'},/No ground/]] as const){
    src.cells.set(point(0,-1,0),cell);
    await t.throwsAsync(surveyCity(()=>src.bot,args),{message:pattern});
  }
  src.cells.clear();
  src.cells.set(point(0,3,0),{name:'stone'});
  await t.throwsAsync(surveyCity(()=>src.bot,args),{message:/ceiling/});
  src.cells.clear();
  await t.throwsAsync(surveyCity(()=>src.bot,{...args,origin:{...origin,y:-64}}),{message:/bounds/});
  let first=true;
  await t.throwsAsync(surveyCity(()=>{if(first){first=false;return src.bot;}return world().bot;},args),{message:/Connection changed/});
});

test('declared rivers require source water; bridge clearance and changed supports are checked',async t=>{
  const src=world(),input={...args,rivers:[{axis:'z',start:8,width:5}]};
  await t.throwsAsync(surveyCity(()=>src.bot,input),{message:/source water/});
  for(let z=0;z<39;z++)for(let x=8;x<=12;x++)src.cells.set(point(x,-1,z),{name:'water',props:{level:0}});
  const {plan,waterColumns}=await surveyCity(()=>src.bot,input);
  t.is(waterColumns,5*39);
  const ref={origin,city:plan.city,cityId:plan.cityId};
  const scan=()=>checkCityWork(src.bot,ref,[0],new Set());
  t.is(scan().state,'ready');
  src.cells.set(point(10,0,0),{name:'stone'});
  t.is(scan().sectors[0].examples[0].reason,'clearance');
  src.cells.delete(point(10,0,0));
  src.cells.set(point(8,-1,0),{name:'water',props:{level:2}});
  t.is(scan().sectors[0].examples[0].reason,'water_changed');
});

test('held sites, unloaded targets, partial support and headroom conflicts block an entire selection',async t=>{
  const dir=temporary(fn=>t.teardown(fn)),src=world(),h=harness(dir,src);
  for(const [key,cell,reason] of [[point(0,-1,0),{name:'air'},'unsupported'],[point(1,1,0),{name:'glass'},'clearance'],
    [point(18,0,0),null,'unloaded'],[point(18,0,0),{name:'bedrock'},'occupied']] as const){
    src.cells.set(key,cell);
    const preview=await h.review();
    t.is(preview.state,'blocked');
    t.falsy(preview.reviewId);
    t.true(preview.sectors.some(s=>s.examples.some(e=>e.reason===reason)));
    src.cells.delete(key);
  }
  await t.throwsAsync(h.review(project,[0,0]),{message:/distinct/});
  const r=await h.review();
  h.board.add({...origin,x:origin.x+18,title,blueprintId:first.blueprintId},first);
  await t.throwsAsync(h.queue(r.reviewId),{message:/changed/});
  t.is(h.board.list().length,1);
  t.is((await h.review()).sectors[1].examples[0].reason,'reserved');
});

test('review binds exact pending positions, session and explicit confirmation',async t=>{
  const dir=temporary(fn=>t.teardown(fn)),src=world(),h=harness(dir,src);
  src.cells.set(point(0,0,0),{name:'gray_concrete'});
  const a=await h.review();
  t.is(a.sectors[0].matched,1);
  await t.throwsAsync(h.queue(a.reviewId,false));
  src.cells.delete(point(0,0,0));
  src.cells.set(point(2,0,0),{name:'gray_concrete'});
  await t.throwsAsync(h.queue(a.reviewId),{message:/changed/});
  const b=await h.review();
  src.bot=world().bot;
  await t.throwsAsync(h.queue(b.reviewId),{message:/Session/});
  t.deepEqual(readdirSync(dir),[]);
});

test('confirmed batches recover across workers and restarts without duplicate orders or lease theft',async t=>{
  const dir=temporary(fn=>t.teardown(fn)),src=world(),a=harness(dir,src);
  src.cells.set(point(0,0,0),{name:'gray_concrete'});
  const r=await a.review();
  const batch=await a.queue(r.reviewId);
  t.is(batch.orders.length,2);
  t.true(batch.orders.every(o=>o.created));
  t.is(batch.orders[0].order.matched,1);
  await t.throwsAsync(a.queue(r.reviewId),{message:/again/});
  const orderId=batch.orders[0].order.orderId;
  a.board.update({action:'claim',orderId});
  await a.board.checkpoint(orderId,{...origin,blueprintId:first.blueprintId},3);
  const b=harness(dir,src,'two');
  const resumed=await b.status(r.projectId);
  t.is(b.connects(),0);
  t.is(resumed.sectors[0].matched,3);
  t.is(resumed.sectors[0].state,'active');
  t.falsy(resumed.sectors[0].next);
  t.is(resumed.sectors[1].next?.args.action,'claim');
  t.is(resumed.sectors[2].state,'untracked');
  t.is(b.board.restore(first.blueprintId)?.blocks,first.blocks);
  const retry=await b.review(r.projectId);
  t.true((await b.queue(retry.reviewId)).orders.every(o=>!o.created));
  t.is(a.board.list().length,2);
  t.is((await a.status(r.projectId)).sectors[0].next?.tool,'plan-blueprint-stage');
  a.board.update({action:'pause',orderId});
  t.is((await b.status(r.projectId)).sectors[0].next?.args.action,'resume');
  const file=readdirSync(dir).find(f=>f.endsWith('.city'))!;
  writeFileSync(join(dir,file),'{}');
  await t.throwsAsync(b.status(r.projectId),{message:/digest/});
});

test('already satisfied sectors and sessions without a work board never queue',async t=>{
  const dir=temporary(fn=>t.teardown(fn)),src=world();
  const h=harness(dir,src,'one',false);
  t.false(h.handlers.has('queue-city-work'));
  t.falsy((await h.review()).reviewId);
  for(const p of first.cells)src.cells.set(point(p.x,p.y,p.z),{name:p.name,props:p.props});
  const result=await harness(dir,src).review(project,[0]);
  t.is(result.state,'satisfied');
  t.falsy(result.reviewId);
  t.deepEqual(readdirSync(dir),[]);
});

test('city tools require live native survival, not a Via backend declaration',async t=>{
  const src=world();
  for(const protocol of [778,777]){
    src.bot.protocolVersion=String(protocol);
    const c=evaluateCapabilities({host:'localhost',port:25565,version:'26.4',username:'Test',auth:'offline',profilesFolder:'unused'},src.bot,{shop:false,reply:false});
    for(const name of ['survey-city-terrain','review-city-work','queue-city-work'])t.is(c.blocked.has(name),protocol!==778);
  }
  await t.throwsAsync(surveyCity(()=>src.bot,args),{message:/26.4/});
  t.is(src.reads(),0);
});

test('in-memory MCP transport binds the surveyed project and persists only after confirmation',async t=>{
  const dir=temporary(fn=>t.teardown(fn)),src=world();
  const server=new McpServer({name:'city-fixture',version:'1'});
  const client=new Client({name:'planner',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const conn={checkConnectionAndReconnect:async()=>({connected:true})};
  const factory=new ToolFactory(server,conn as unknown as BotConnection);
  registerBuildTools(factory,()=>src.bot,()=>false,new WorkBoard(dir,'alpha','local'));
  try{
    await server.connect(a);
    await client.connect(b);
    const invoke=async(name:string,input:Record<string,unknown>)=>{
      const reply=await client.callTool({name,arguments:input});
      if(reply.isError)throw Error(JSON.stringify(reply.content));
      return reply.structuredContent as Record<string,unknown>;
    };
    const tools=await client.listTools();
    t.true(tools.tools.some(o=>o.name==='review-city-work'));
    const {projectId,city:omitted}=await invoke('survey-city-terrain',args);
    t.is(omitted,undefined);
    const saved=await invoke('read-city-project',{projectId});
    t.is(saved.cityId,(await invoke('plan-city',saved.city as Record<string,unknown>)).cityId);
    const {reviewId}=await invoke('review-city-work',{project:projectId,sectors:[0,1,2,3]});
    t.deepEqual(readdirSync(dir),[]);
    const queued=await invoke('queue-city-work',{reviewId,confirm:true});
    t.is((queued.orders as unknown[]).length,4);
    const restored=await invoke('city-work-status',{projectId});
    t.is((restored.sectors as unknown[]).length,4);
    t.is(src.cells.size,0);
  }finally{
    await client.close();
    await server.close();
  }
});

test('a late collision in a city batch publishes no partial orders or geometry',async t=>{
  const dir=temporary(fn=>t.teardown(fn)),src=world(),h=harness(dir,src);
  const r=checkCityWork(src.bot,project,[0,1],new Set());
  h.board.add({...r.items[1].origin,title,blueprintId:first.blueprintId},first);
  const files=readdirSync(dir);
  t.throws(()=>h.board.addCity(r.projectId,project,r.items),{message:/reserves/});
  t.deepEqual(readdirSync(dir),files);
  t.is(h.board.list().length,1);
});

test('a finished checkpoint is not silently reopened by stale city submissions',async t=>{
  const dir=temporary(fn=>t.teardown(fn)),h=harness(dir,world());
  const r=await h.review(project,[0]);
  const {orderId}=(await h.queue(r.reviewId)).orders[0].order;
  h.board.update({action:'claim',orderId});
  await h.board.checkpoint(orderId,{...origin,blueprintId:first.blueprintId},first.blocks);
  const result=await h.review(r.projectId,[0]);
  t.is(result.state,'blocked');
  t.is(result.sectors[0].examples[0].reason,'completed_order_changed');
  t.is((await h.status(r.projectId)).sectors[0].state,'complete');
});
