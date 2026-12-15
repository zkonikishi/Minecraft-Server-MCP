import test from 'ava';
import { importBlueprint,importStructure } from '../src/tools/blueprint-model.js';
import { scanRooms,planInteriors } from '../src/tools/room-batch.js';
import { courtyard } from '../src/tools/courtyard.js';
import { encodeSchematic } from '../src/tools/schematic-writer.js';
import { intent } from '../src/tools/studio.js';

const floors=['lounge','workshop','library','bedroom','storage','dining'] as const;
const home=importBlueprint({house:{floors}});
const suite=importBlueprint({project:{preset:'suite',rooms:['library','storage','workshop','bedroom']}});
const walls=['SSSSSSSSSSSSS','S.....S.....S','S.....S.....S','S...........S','S.....S.....S','S.....S.....S','SSS.SSSSS.SSS'];
const floor=Array(7).fill(walls[0]);
const drawing={palette:{S:'stone'},layers:[floor,walls,walls]};
const empty=importBlueprint({drawing});
const ref={blueprintId:empty.blueprintId};

test('partition levels, modules and district lots independently after rotation and reflection',t=>{
  for(const rotate of [0,90,180,270]){
    const a=importBlueprint({house:{floors},rotate,mirror:'x'});
    const {rooms}=scanRooms(a,{blueprintId:a.blueprintId});
    t.deepEqual(rooms.map(r=>r.detected),[...floors]);
    t.deepEqual(rooms.map(r=>r.floorY),[0,5,10,15,20,25]);
    const town=importBlueprint({district:{lots:['home','workshop','library','warehouse','park','foundry']},rotate});
    const lots=scanRooms(town,{blueprintId:town.blueprintId}).rooms;
    t.deepEqual(lots.map(r=>r.detected).sort(),['bedroom','library','lounge','storage','workshop']);
  }
  t.deepEqual(scanRooms(suite,{blueprintId:suite.blueprintId}).rooms.map(r=>r.id),['r0-1-1','r0-6-1','r0-11-1','r0-16-1']);
  t.deepEqual(scanRooms(home,{blueprintId:home.blueprintId,floorY:5}).rooms.map(r=>r.id),['r5-2-2']);
});

test('two empty rooms keep both entries and the shared passage clear; exact bed cost',t=>{
  const {rooms}=scanRooms(empty,ref);
  t.deepEqual(rooms.map(r=>r.id),['r0-1-1','r0-7-1']);
  t.true(rooms.every(r=>r.entrances===2&&!r.detected));
  const unchanged=planInteriors(empty,ref);
  t.deepEqual(unchanged.report.unresolved,rooms.map(r=>r.id));
  t.is(unchanged.design.blueprintId,ref.blueprintId);
  const args={...ref,style:'courtyard',fallback:'bedroom'};
  const {design,report}=planInteriors(empty,args);
  t.is(report.extra.red_bed,2);
  t.is(report.extra.ochre_froglight,2);
  t.is(report.added,design.blocks-empty.blocks);
  t.is(Object.values(report.extra).reduce((a,b)=>a+b,0)+2,report.added);
  const additions=report.planned.flatMap(r=>r.additions);
  t.false(additions.some(p=>p.z===3&&p.x>=4&&p.x<=8));
  t.false(additions.some(p=>p.z>=4&&(p.x===3||p.x===9)));
  t.is(importStructure(encodeSchematic(design)).blueprintId,design.blueprintId);
  t.is(planInteriors(design,{...args,blueprintId:design.blueprintId}).report.added,0);
});

test('explicit selection never spills; repeated, stale and unrecognized room choices fail',t=>{
  const pick={id:'r0-7-1',room:'library'};
  const {report}=planInteriors(empty,{...ref,rooms:[pick],fallback:'workshop'});
  t.is(report.planned.length,1);
  t.is(report.extra.bookshelf,2);
  t.true(report.planned[0].additions.every(p=>p.x>=7));
  t.throws(()=>planInteriors(empty,{...ref,rooms:[pick,pick]}),{message:/Duplicate/});
  t.throws(()=>planInteriors(empty,{...ref,rooms:[{id:'r0-2-2'}]}),{message:/Unknown room/});
  t.throws(()=>planInteriors(empty,{...ref,rooms:[{...pick,room:'unknown'}]}));
  t.throws(()=>scanRooms(home,ref),{message:/mismatch/});
  t.throws(()=>scanRooms(empty,{...ref,floorY:1}));
});

test('outdoor paving and walls without a supported floor do not become interiors',t=>{
  for(const layers of [[floor,Array(7).fill('.'.repeat(13)),Array(7).fill('.'.repeat(13))],[walls,walls,walls]]){
    const bp=importBlueprint({drawing:{...drawing,layers}});
    t.deepEqual(scanRooms(bp,{blueprintId:bp.blueprintId}).rooms,[]);
    t.throws(()=>planInteriors(bp,{blueprintId:bp.blueprintId}),{message:/No supported/});
  }
});

test('one palette across a full batch; the source and existing furniture remain unchanged',t=>{
  const original=JSON.stringify(home);
  const {design,report}=planInteriors(home,{blueprintId:home.blueprintId,style:'modern'});
  t.is(report.planned.length,6);
  t.is(report.extra.sea_lantern,6);
  t.is(report.extra.gray_concrete,6);
  t.is(JSON.stringify(home),original);
  t.is(design.blocks,home.blocks+report.added);
  const indexed=new Map(design.cells.map(p=>[[p.x,p.y,p.z].join(),p.block]));
  t.true(home.cells.every(p=>indexed.get([p.x,p.y,p.z].join())===p.block));
});

test('standalone landscape keeps both main lanes clear in four styles and multiple sizes',t=>{
  for(const width of [11,13,31]){
    const ids=new Set<string>();
    for(const style of ['timber','modern','brick','courtyard']){
      const {design,report}=courtyard({width,style});
      ids.add(design.blueprintId);
      t.deepEqual(design.size,{x:width,y:6,z:13});
      t.is(report.added,design.blocks);
      t.false(design.cells.some(p=>p.y>0&&(Math.abs(p.x-report.pathX)<=1||Math.abs(p.z-6)<=1)));
      t.is(importStructure(encodeSchematic(design)).blueprintId,design.blueprintId);
    }
    t.is(ids.size,4);
  }
  t.throws(()=>courtyard({depth:16}),{message:/odd/});
  t.throws(()=>courtyard({width:33}));
  t.throws(()=>courtyard({entryX:3}));
});

test('attached courtyard aligns its centerline, bridges the air margin and preserves all house blocks',t=>{
  const {design,report}=courtyard({blueprintId:home.blueprintId,width:17,depth:11,style:'modern'},home);
  t.deepEqual(report.sourceOffset,{x:2,y:0,z:11});
  t.is(report.pathX,8);
  t.is(design.blocks,home.blocks+report.added);
  const index=new Map(design.cells.map(p=>[[p.x,p.y,p.z].join(),p.block]));
  t.true(home.cells.every(p=>index.get([p.x+2,p.y,p.z+11].join())===p.block));
  for(let z=0;z<=12;z++){
    t.true(index.has([8,0,z].join()));
    t.false(index.has([8,1,z].join())||index.has([8,2,z].join()));
  }
  t.is(importStructure(encodeSchematic(design)).blueprintId,design.blueprintId);
});

test('multiple entrances need an explicit selection, blocked or wrong-facing entrances fail',t=>{
  const input={blueprintId:suite.blueprintId};
  t.throws(()=>courtyard(input,suite),{message:/entrance/});
  t.is(courtyard({...input,entryX:7},suite).report.pathX,7);
  t.throws(()=>courtyard({...input,entryX:1},suite));
  t.throws(()=>courtyard(ref,empty));
  t.throws(()=>courtyard(ref,home));
});

test('Chinese instructions route to offline tools and never imply construction',t=>{
  const library=[{name:'别墅',tags:[],...ref}];
  t.deepEqual(intent({text:'划分房间别墅'},library),{tool:'scan-rooms',args:ref});
  t.deepEqual(intent({text:'批量装修别墅：现代'},library),{tool:'plan-interiors',args:{...ref,style:'modern'}});
  t.deepEqual(intent({text:'设计庭院：中式'},[]),{tool:'plan-courtyard',args:{style:'courtyard'}});
  t.deepEqual(intent({...ref,text:'设计庭院：木屋'},[]),{tool:'plan-courtyard',args:{...ref,style:'timber'}});
  t.throws(()=>intent({text:'批量装修别墅：现代书房'},library));
});
