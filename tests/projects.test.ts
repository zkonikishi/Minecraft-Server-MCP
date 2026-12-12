import test from 'ava';
import type { Bot } from '#game-runtime';
import { Vec3 } from 'runtime-vec3';
import { catalog, compileProject, layout } from '../src/tools/project-layout.js';
import { projectReport } from '../src/tools/project-tools.js';
import { allocation, prepare, quote, type SourceProgress } from '../src/tools/build-sources.js';

const origin={x:10,y:64,z:-5};
const request={...origin,preset:'lock',code:'0101',style:'oak'} as const;

test('every project has unique positions, a full preflight and only keep writes',t=>{
  const projects=[...catalog()];
  t.is(projects.length,23);
  t.is(new Set(projects.map(p=>p.id)).size,23);
  for(const p of projects){
    const lines=compileProject(p).trim().split('\n');
    const start=lines.findIndex(l=>l.startsWith('setblock '));
    const checks=lines.slice(0,start);
    t.true(checks.some(l=>l.includes('unless dimension minecraft:overworld')));
    t.true(checks.some(l=>l.startsWith('execute if entity')));
    t.is(checks.filter(l=>l.includes('unless block')).length,p.size.x*p.size.y*p.size.z);
    const writes=lines.slice(start);
    t.is(writes.length,p.parts.length);
    t.true(writes.every(l=>l.endsWith(' keep')));
    t.is(new Set(writes.map(l=>l.split(' ').slice(1,4).join())).size,writes.length);
  }
});

test('each lock layout only accepts its own code across all 256 combinations',t=>{
  for(const p of catalog()){
    if(!p.id.startsWith('lock_'))continue;
    const sensors=p.parts.filter(b=>b.z===1 && b.y===1).sort((a,b)=>a.x-b.x);
    t.is(sensors.length,4);
    for(let i=0;i<16;i++){
      const bits=i.toString(2).padStart(4,'0');
      const bus=sensors.some((part,n)=>part.block.startsWith('redstone_wall_torch')?bits[n]==='0':bits[n]==='1');
      t.is(!bus,p.id==='lock_'+bits);
    }
  }
});

test('simple project prompts produce bounded operator instructions and manual slices',t=>{
  const report=projectReport({...request,layer:1});
  t.is(report.operatorCommand,'/execute positioned 10 64 -5 run function mcp_projects:lock_0101');
  t.true(report.layer!.every(p=>p.y===65));
  t.is(report.materials.redstone,10);
  t.is(report.materials.iron_door,1);
  for(const bad of [{x:2.3},{code:'1102'},{code:'1010\n'},{layer:4},{y:318},{style:'invalid'},{preset:'custom'}]){
    t.throws(()=>projectReport({...request,...bad}));
  }
});

test('both residential styles include reachable stairs, roof, storage and fitted rooms',t=>{
  for(const p of catalog()){
    if(!p.id.startsWith('manor_'))continue;
    t.is(p.materials.blue_bed,2);
    t.is(p.materials.crafting_table,1);
    t.true(p.materials.lantern>=4);
    t.true(p.phases.roof>80);
    for(let z=2;z<=5;z++){
      const steps=p.parts.filter(v=>v.x===9 && v.z===z && v.y<=6);
      t.true(steps.some(v=>v.y===z-1 && v.block.includes('_stairs')));
      t.false(steps.some(v=>v.y>=z));
    }
  }
});

test('inspector separates missing, occupied and unknown cells from live signal disagreement',t=>{
  const world=new Map(layout(request).parts.map(b=>[[b.x+10,b.y+64,b.z-5].join(),b.block.split('[')[0]]));
  const bot={version:'26.4',protocolVersion:778,game:{dimension:'overworld'},blockAt(p:Vec3){
    const name=world.get([p.x,p.y,p.z].join())??'air';
    return name==='unknown'?null:{name,getProperties:()=>({powered:p.x===13||p.x===19,lit:false,open:false})};
  }} as unknown as Bot;
  const read=()=>projectReport(request,bot);
  const result=read();
  t.true('logic' in result && result.logic?.consistent===false && result.logic.input==='0101');
  t.true('status' in result && result.status==='matched');
  world.delete('10,64,-5');
  world.set('11,65,-5','dirt');
  const broken=read();
  t.true('missing' in broken && broken.missing===1 && broken.wrong===1);
  world.set('11,65,-5','unknown');
  const unloaded=read();
  t.true('status' in unloaded && unloaded.status==='unloaded');
});

test('sources cap withdrawal and harvesting and report remaining deficits',t=>{
  t.deepEqual(allocation(3,9,2,true,true),{withdraw:3,batches:0,gather:0,deficit:0});
  t.deepEqual(allocation(5,1,0,true,true),{withdraw:1,batches:1,gather:1,deficit:0});
  t.deepEqual(allocation(10,1,1,true,true),{withdraw:1,batches:3,gather:1,deficit:1});
  t.deepEqual(allocation(7,0,10,false,false),{withdraw:0,batches:0,gather:0,deficit:7});
});

test('changed chest stock aborts before withdrawal; no click is retried on lost confirmation',async t=>{
  let clicks=0;
  const stack={name:'oak_planks',count:2,type:1,metadata:0};
  const bot={
    version:'26.4',protocolVersion:778,entity:{position:new Vec3(10,64,-4)},
    pathfinder:{isMoving:()=>false},inventory:{items:()=>[],slots:Array(46).fill(null)},
    currentWindow:null as unknown,blockAt:()=>({name:'chest',position:new Vec3(10,64,-5)}),
    canSeeBlock:()=>true,openChest:async()=>{
      const screen={inventoryStart:27,items:()=>[],containerItems:()=>[stack],
        close:()=>{bot.currentWindow=null;},withdraw:async()=>{clicks++;throw Error('lost');}};
      bot.currentWindow=screen;
      return screen;
    }
  };
  const player=bot as unknown as Bot;
  const q=await quote(player,{chest:origin,craftPlanks:false},'oak_planks',2,[]);
  const p:SourceProgress={withdrawn:0,gathered:0,crafted:0};
  const run=()=>prepare(player,q,p,()=>{},()=>true);
  stack.count++;
  await t.throwsAsync(run(),{message:'Chest changed'});
  t.is(clicks,0);
  stack.count--;
  await t.throwsAsync(run(),{message:'lost'});
  t.is(p.pending,'withdraw');
  t.is(clicks,1);
  t.is(bot.currentWindow,null);
});
