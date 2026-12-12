import test from 'ava';
import { EventEmitter } from 'node:events';
import { Vec3 } from 'runtime-vec3';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../src/tool-factory.js';
import { previewRoute, registerWorldTools } from '../src/tools/world-tools.js';

const origin={x:0,y:64,z:0},target={x:2,y:64,z:0};
const air={name:'air',boundingBox:'empty'};
const stone={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
const flat=({y}:{y:number})=>y===63 ? stone : air;

test('route preview avoids hazards, cliffs, unloaded chunks and blocked headroom',t=>{
  for(const [reason,y,block] of [
    ['hazard',64,{...air,name:'lava'}],['water',64,{...air,name:'water'}],
    ['drop',63,air],['blocked',65,stone],['unknown',64,null],['uneven',63,{...stone,shapes:[] as number[][]}]
  ] as const){
    const route=previewRoute(origin,target,p=>p.x===1&&p.z===0&&p.y===y?block:flat(p),2);
    t.is(route.steps,4);
    t.is(route.counts?.[reason],1);
    t.false(route.path.some(p=>p.x===1&&p.z===0));
  }
});
test('no false route through unloaded terrain or outside the measured layer',t=>{
  t.is(previewRoute(origin,target,p=>p.x===1?null:flat(p),2).state,'no-flat-route');
  t.throws(()=>previewRoute(origin,{...target,y:65},flat,2));
  t.throws(()=>previewRoute(origin,target,flat,1));
  t.is(previewRoute(origin,target,flat,2).steps,2);
});

test('observations are single-use per area and invalidated by respawn',async t=>{
  let changed=false;
  const bot=Object.assign(new EventEmitter(),{
    entity:{position:new Vec3(0,64,0)}, game:{dimension:'overworld'},entities:{},
    blockAt:(p:Vec3)=>changed && p.x===1 && p.z===1 && p.y===64 ? null : flat(p)
  });
  let observe!:(args:unknown)=>Promise<{structuredContent:Record<string,unknown>}>;
  const current=registerWorldTools({registerTool:(name:string,d:string,s:unknown,fn:typeof observe)=>{
    if(name==='observe-area') observe=fn;
  },createResponse:()=>({})} as unknown as ToolFactory,()=>bot as unknown as Bot);
  const first=(await observe({radius:2})).structuredContent;
  t.true(current(bot as unknown as Bot,String(first.observationId)));
  changed=true;
  const second=(await observe({radius:2,observationId:first.observationId})).structuredContent;
  t.is(second.changedCells,1);
  await t.throwsAsync(observe({radius:2,observationId:first.observationId}));
  t.false(current(bot as unknown as Bot,String(first.observationId)));
  bot.emit('respawn');
  t.false(current(bot as unknown as Bot,String(second.observationId)));
  await t.throwsAsync(observe({radius:2,observationId:second.observationId}));
});
