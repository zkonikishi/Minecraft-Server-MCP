import test from 'ava';
import { importBlueprint,importStructure } from '../src/tools/blueprint-model.js';
import { analyzeRoom,planInterior } from '../src/tools/interior.js';
import { encodeSchematic } from '../src/tools/schematic-writer.js';
import { intent } from '../src/tools/studio.js';

const floors=['lounge','workshop','library','bedroom','storage','dining'] as const;
const shell={
  palette:{S:'stone',G:'glass',C:'chest',B:'bookshelf',W:'crafting_table'},
  layers:[Array(9).fill('SSSSSSSSS'),['SSSS.SSSS',...Array(7).fill('S.......S'),'SSSSSSSSS'],Array(9).fill('.........')]
};
const bp=importBlueprint({drawing:shell});
const ref={blueprintId:bp.blueprintId};

test('every existing house floor can be inferred after reflection and rotation',t=>{
  for(const rotate of [0,90,180,270]){
    const house=importBlueprint({house:{floors},rotate,mirror:'z'});
    floors.forEach((room,i)=>{
      const input={blueprintId:house.blueprintId,floorY:5*i};
      t.is(analyzeRoom(house,input).detected,room);
      const {report}=planInterior(house,input);
      t.is(report.room,room);
      t.true(report.additions.every(p=>p.y===5*i+1||p.y===5*i+2));
    });
  }
});

test('24 room and palette combinations preserve originals, doors and explicit air margins',t=>{
  const before=JSON.stringify(bp);
  for(const room of floors){
    const ids=new Set<string>();
    for(const style of ['timber','courtyard','modern','brick']){
      const input={...ref,room,style};
      const {design,report}=planInterior(bp,input);
      ids.add(design.blueprintId);
      t.deepEqual(report.skipped,[]);
      t.is(design.blueprintId,planInterior(bp,input).design.blueprintId);
      t.is(design.blocks,bp.blocks+report.additions.length);
      t.deepEqual(design.size,bp.size);
      t.true(report.additions.every(p=>p.x!==4||p.z>2));
      t.is(analyzeRoom(design,{blueprintId:design.blueprintId}).detected,room);
      const second=planInterior(design,{...input,blueprintId:design.blueprintId});
      t.is(second.design.blueprintId,design.blueprintId);
      t.deepEqual(second.report.additions,[]);
      t.is(importStructure(encodeSchematic(design)).blueprintId,design.blueprintId);
      if(room==='bedroom'){
        const bed=report.additions.filter(p=>p.block.includes('_bed['));
        t.is(bed.length,2);
        t.is(report.extra[bed[0].block.split('[')[0]],1);
        t.is(Math.abs(bed[0].x-bed[1].x)+Math.abs(bed[0].z-bed[1].z),1);
      }
    }
    t.is(ids.size,4);
  }
  t.is(JSON.stringify(bp),before);
});

test('empty room, mixed signals, missing walls, bounds and unsupported floors fail closed',t=>{
  t.is(analyzeRoom(bp,ref).detected,null);
  t.throws(()=>planInterior(bp,ref),{message:/Ambiguous/});
  const drawing=structuredClone(shell);
  drawing.layers[1][1]='SCBB....S';
  const mixed=importBlueprint({drawing});
  t.is(analyzeRoom(mixed,{blueprintId:mixed.blueprintId}).detected,null);
  t.throws(()=>analyzeRoom(bp,{...ref,floorY:1}));
  t.throws(()=>analyzeRoom(bp,{...ref,area:{minX:0,minZ:1,maxX:7,maxZ:7}}));
  t.throws(()=>analyzeRoom(bp,{...ref,area:{minX:2,minZ:2,maxX:6,maxZ:6}}),{message:/wall/});
  t.throws(()=>planInterior(bp,{...ref,room:'storage',style:'unknown'}));
  drawing.layers[0]=Array(9).fill('GGGGGGGGG');
  drawing.palette.G='oak_slab[type=bottom]';
  const slabs=importBlueprint({drawing});
  t.throws(()=>planInterior(slabs,{room:'library',blueprintId:slabs.blueprintId}),{message:/connected/});
});

test('preserve a narrow aisle, headroom, existing workstations and floor holes',t=>{
  const drawing=structuredClone(shell);
  drawing.layers[1][3]='SSSS.SSSS';
  drawing.layers[1][5]='SSSS.SSSS';
  drawing.layers[1][6]='S......WS';
  drawing.layers[0][7]='S.SSSSSSS';
  drawing.layers[2][7]='.......G.';
  const source=importBlueprint({drawing});
  const {report}=planInterior(source,{blueprintId:source.blueprintId});
  t.is(report.room,'workshop');
  t.true(report.skipped.some(s=>s.label==='crafting_table'&&s.reason==='already present'));
  t.true(report.additions.length>0);
  t.true(report.additions.every(p=>!(p.z===7&&[1,2,7].includes(p.x))&&!(p.x===4&&p.z<=5)));
  drawing.layers[1][3]='SSSSSSSSS';
  const split=importBlueprint({drawing});
  t.throws(()=>planInterior(split,{blueprintId:split.blueprintId}),{message:/connected/});
});

test('bounded room inside a suite does not spill into neighboring modules',t=>{
  const source=importBlueprint({project:{preset:'suite',rooms:['workshop','library']}});
  const input={blueprintId:source.blueprintId,area:{minX:1,minZ:1,maxX:3,maxZ:3}};
  const {report}=planInterior(source,input);
  t.is(report.room,'workshop');
  t.true(report.additions.every(p=>p.x>=1&&p.x<=3&&p.z>=1&&p.z<=3));
  t.true(report.skipped.length>0);
});

test('Chinese intent only selects the requested source and never dispatches a build',t=>{
  const designs=[{...ref,name:'小屋',tags:[]}];
  t.deepEqual(intent({text:'装修小屋：现代书房'},designs),{tool:'plan-interior',args:{...ref,room:'library',style:'modern'}});
  t.deepEqual(intent({text:'识别房间小屋'},designs),{tool:'analyze-room',args:ref});
  t.deepEqual(intent({...ref,text:'装修：木屋'},[]),{tool:'plan-interior',args:{...ref,room:'auto',style:'timber'}});
  t.throws(()=>intent({...ref,text:'装修其他：现代'},designs));
  t.throws(()=>intent({blueprintId:'a'.repeat(64),text:'装修小屋：现代'},designs));
});
