import test from 'ava';
import type { Bot } from '#game-runtime';
import type { Vec3 } from 'runtime-vec3';
import { fitTerrain } from '../src/tools/foundation.js';
import { importBlueprint } from '../src/tools/blueprint-model.js';
import { intent } from '../src/tools/studio.js';

const bp=importBlueprint({drawing:{palette:{S:'stone',T:'oak_stairs[facing=east]'},layers:[['SSS'],['T..']]}});
const spec={blueprintId:bp.blueprintId,x:0,y:64,z:0};
function world(floor:(x:number,z:number)=>number,obstacle?:(p:Vec3)=>string|undefined){
  return {version:'26.4',protocolVersion:778,game:{dimension:'overworld',gameMode:'survival'},blockAt:(p:Vec3)=>{
    const name=obstacle?.(p)??(p.y<floor(p.x,p.z)?'stone':'air');
    return name==='unloaded'?null:{name,shapes:[[0,0,0,1,1,1]]};
  }} as unknown as Bot;
}

test('step fill uses only missing blocks, preserves states and shifts the inspection origin',t=>{
  const r=fitTerrain(world(x=>63+x),bp,{...spec,material:'bricks'});
  t.is(r.floorY,65);
  t.is(r.shiftY,1);
  t.is(r.fill,3);
  t.is(r.columns,2);
  t.is(r.design.materials.bricks,3);
  t.is(r.next.args.y,63);
  t.is(r.next.args.blueprintId,r.design.blueprintId);
  t.not(r.design.blueprintId,bp.blueprintId);
  t.deepEqual(r.design.cells.slice(3),bp.cells.map(p=>({...p,y:p.y+2})));
  t.deepEqual(r.design.cells.slice(0,3).map(p=>[p.x,p.y]),[[0,0],[0,1],[1,1]]);
  t.is(bp.blocks,4);
});
test('flat terrain may change Y without consuming material or changing the content ID',t=>{
  for(const y of [62,64,66]){
    const r=fitTerrain(world(()=>y),bp,{...spec,maxFill:0});
    t.is(r.fill,0);
    t.is(r.design.blueprintId,bp.blueprintId);
    t.is(r.next.args.y,y);
  }
});
test('reject insufficient budget, unsupported ground, unloaded cells and overhead obstructions',t=>{
  t.throws(()=>fitTerrain(world(x=>63+x),bp,{...spec,maxFill:2}),{message:/maxFill/});
  t.throws(()=>fitTerrain(world(()=>61),bp,spec),{message:/No ground/});
  for(const kind of ['water','chest','magma_block','unloaded','lava','oak_leaves']){
    t.throws(()=>fitTerrain(world(()=>64,p=>p.y===63?kind:undefined),bp,spec),{message:/Unsupported|Unloaded/});
  }
  t.throws(()=>fitTerrain(world(()=>66,p=>p.y===67?'glass':undefined),bp,spec),{message:/Occupied/});
});
test('work orders protect buried foundation, invalid bounds rejected before reading',t=>{
  const reserved=[{x:0,y:63,z:0,size:{x:1,y:1,z:1},state:'planned'}] as unknown as Parameters<typeof fitTerrain>[3];
  t.throws(()=>fitTerrain(world(x=>63+x),bp,spec,reserved),{message:/reserved/});
  const bot=world(()=>{throw Error('Unexpected read');});
  for(const x of [{x:29999980},{y:318},{y:-62}])t.throws(()=>fitTerrain(bot,bp,{...spec,...x}),{message:/bounds/});
  t.throws(()=>fitTerrain(bot,bp,{...spec,material:'sand'}));
});
test('real furnished house preserves roof overhang, supports floor only',t=>{
  const home=importBlueprint({house:{style:'modern',floors:['lounge','bedroom']}});
  const r=fitTerrain(world(x=>x>6?65:64),home,{...spec,blueprintId:home.blueprintId});
  t.is(r.fill,66);
  t.true(r.design.cells.filter(p=>p.y===0).every(p=>p.x>=1&&p.x<=6&&p.z>=1&&p.z<=11));
  t.is(r.design.blocks,home.blocks+66);
});
test('slope Chinese intent proposes fitting and never execution',t=>{
  t.deepEqual(intent({text:'坡地建造@0,64,0',blueprintId:bp.blueprintId},[]),{tool:'fit-blueprint-terrain',args:spec});
  t.is(intent({text:'坡地建造2层现代住宅：客厅、卧室@0,64,0'},[]).next?.tool,'fit-blueprint-terrain');
  t.throws(()=>intent({text:'坡地建造小屋'},[]));
});
