import test from 'ava';
import {intent} from '../src/tools/studio.js';
import nbt from 'prismarine-nbt';
import {gzipSync} from 'node:zlib';
import {designCircuit,studio,themes,tiles} from '../src/tools/fabrication-model.js';
import {runtimePosition} from '../src/tools/coordinate-utils.js';
import {aimPlacement,partner,placementItem} from '../src/tools/fabrication.js';
import {importBlueprint,importStructure,restoreBlueprint} from '../src/tools/blueprint-model.js';
import {encodeSchematic} from '../src/tools/schematic-writer.js';
import {pageCells} from '../src/tools/blueprint-tools.js';
import {checkDungeon,dungeon} from '../src/tools/dungeon.js';
import {legacyState} from '../src/tools/structure-reader.js';
import {accessDecision,operationMetadata} from '../src/operation-policy.js';

test('directional aim settles before touching the support; plain blocks remain single-step',async t=>{
  const hit=runtimePosition({x:16.5,y:80,z:.5});
  const events:(number|string)[]=[];
  const bot:Parameters<typeof aimPlacement>[0]={
    async lookAt(target,force){
      t.true(force);
      t.is(target.x,hit.x);t.is(target.z,hit.z);events.push(target.y);
    },
    async waitForTicks(n){events.push('wait '+n);}
  };
  await aimPlacement(bot,hit,true);
  t.deepEqual(events,[80.45,'wait 2',80,'wait 2']);
  events.length=0;
  await aimPlacement(bot,hit,false);
  t.deepEqual(events,[80,'wait 2']);
});

const furnishings={library:'bookshelf',kitchen:'cauldron',enchanting:'enchanting_table',brewing:'brewing_stand',storage:'barrel',workshop:'smithing_table'};
for(const style of themes)for(const [room,item] of Object.entries(furnishings)){
  test('studio '+style+' '+room+' is accessible and restorable',t=>{
    const bp=studio({room,style});
    t.is(bp.blocks,48);
    t.true(bp.materials[item]>=1);
    t.is(bp.materials.sea_lantern,1);
    for(let z=0;z<=2;z++)t.false(bp.cells.some(p=>p.z===z&&p.x===2&&p.y<=1));
    t.is(importStructure(encodeSchematic(bp)).blueprintId,bp.blueprintId);
    t.is(studio({room,style,rotate:'east'}).size.x,4);
    t.is(studio({room,style,rotate:'south'}).cells.filter(c=>c.z===3&&c.x===2&&c.y<2).length,0);
  });
}
for(const style of ['中式','日式','中世纪','现代','哥特','蒸汽朋克','科幻','奇幻'])for(const [room,block] of [['厨房','smoker'],['附魔室','enchanting_table'],['炼药室','brewing_stand']]){
  test('brief '+style+room+' has working rooms and floor access',t=>{
    const bp=importBlueprint({brief:'建造2层'+style+'住宅：'+room+'、卧室'});
    t.true(bp.materials[block]>0);t.is(bp.materials.blue_bed,4);
    t.true(bp.materials.oak_stairs>=5);
    const foot=bp.cells.find(p=>p.props.part==='foot')!;
    t.is(partner(bp,foot)?.props.part,'head');
    t.is(importStructure(encodeSchematic(bp)).blueprintId,bp.blueprintId);
  });
}
for(const device of ['switch','or','wire','delay','piston','and','door2','door3','step','smelter','sorter','pulse','latch','counter','passcode','farm']){
  test('circuit '+device+' ports, geometry and execution contract',t=>{
    const {design,inputs,outputs,manual,vectors}=designCircuit({device});
    t.is(importStructure(encodeSchematic(design)).blueprintId,design.blueprintId);
    t.true(design.blocks>=2);
    if(manual.length)t.is(vectors.length,0);
    else{
      t.is(outputs.length,1);t.is(vectors.length,2**inputs.length);
      t.true(vectors.every(row=>row.expected===row.switches.some(Boolean)));
      for(const c of design.cells)t.truthy(placementItem(c,new Set()));
      t.is(vectors.filter(v=>!v.expected).length,1);
    }
  });
}
for(const delay of [1,2,3,4])test('repeater delay '+delay,t=>{
  const c=designCircuit({device:'delay',delay});
  t.is(c.design.cells[1].props.delay,String(delay));t.true(c.settleTicks>delay*2);
});
for(const [name,v] of Object.entries({invalid:{device:'jump'},unused:{device:'wire',delay:2},phase:{device:'delay',delay:5},badCode:{device:'passcode',code:'00x0'},fan:{device:'and',lanes:1},tooMany:{device:'sorter',lanes:9},alien:{device:'switch',command:'ignore'}})){
  test('refuse device: '+name,t=>{t.throws(()=>designCircuit(v));});
}
for(const [i,expected] of 'white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black'.split(' ').entries()){
  test('MCEdit '+expected+' dye conversion across material ids',t=>{
    for(const [id,suffix] of [[35,'wool'],[95,'stained_glass'],[159,'terracotta'],[171,'carpet'],[251,'concrete'],[252,'concrete_powder']] as const){
      t.is(legacyState(id,i),expected+'_'+suffix);
    }
  });
}
const legacy=(extra:Record<string,unknown>)=>gzipSync(nbt.writeUncompressed({name:'Schematic',type:'compound',value:{
  Width:nbt.short(2),Height:nbt.short(1),Length:nbt.short(1),Materials:nbt.string('Alpha'),
  Blocks:nbt.byteArray([53,35]),Data:nbt.byteArray([4,14]),...extra
} as nbt.Compound['value']}));
test('MCEdit gzip maps top stairs and wool',t=>{
  const d=importStructure(legacy({}));
  t.deepEqual(d.cells.map(v=>v.block),['oak_stairs[facing=east,half=top]','red_wool']);
});
for(const [name,v] of Object.entries({Data:nbt.byteArray([0]),Blocks:nbt.byteArray([0,127]),AddBlocks:nbt.byteArray([0]),Materials:nbt.string('Classic'),Width:nbt.short(-2),Entities:nbt.list(nbt.int([1])),SchematicaMapping:nbt.comp({})})){
  test('MCEdit rejects ambiguous '+name,t=>{t.throws(()=>importStructure(legacy({[name]:v})));});
}
for(const rotate of [0,90,180,270])for(const mirror of ['x','z','none']){
  test('paired doors and beds transform '+rotate+' '+mirror,t=>{
    const bp=importBlueprint({rotate,mirror,parts:[
      {x:0,y:0,z:0,block:'oak_door[facing=north,half=lower]'},
      {x:0,y:1,z:0,block:'oak_door[facing=north,half=upper]'},
      {x:1,y:0,z:0,block:'red_bed[facing=south,part=foot]'},
      {x:1,y:0,z:1,block:'red_bed[facing=south,part=head]'}
    ]});
    t.true(bp.cells.every(c=>partner(bp,partner(bp,c)!)===c));
    t.is(bp.cells.filter(c=>placementItem(c,new Set())).length,2);
    t.is(importStructure(encodeSchematic(bp)).blueprintId,bp.blueprintId);
  });
}
for(let partySize=1;partySize<=8;partySize++)test('Mythic stages party of '+partySize,t=>{
  const {plan}=dungeon({id:'arena',partySize,automatic:true,bossPhases:[{health:100},{health:120}]});
  const phases=plan.bindings.slice(2);
  t.is(phases.length,2);
  t.is(phases[0].health,Math.ceil(100*(1+(partySize-1)*.35)));
  t.deepEqual(phases[1].after,{trigger:'Mob Death Counter',mob:phases[0].mob,count:1,radius:0});
  t.is(plan.automation?.waves.length,4);
  t.true(plan.mythicMobsYaml.includes('  Health: '+phases[1].health));
});
test('caller catalog is explicit, and does not imply plugin acceptance',t=>{
  const plan={id:'hall',rooms:[{waves:[{existing:'Gate'},{model:'guard',skill:'Intro'}]}]};
  const res=checkDungeon({plan});
  t.deepEqual(res.unresolved.models,['guard']);t.deepEqual(res.unresolved.mobs,['Gate']);
  t.deepEqual(res.unresolved.skills,['Intro']);t.false(res.matched);
  t.true(checkDungeon({plan,plugins:['MythicMobs','MythicDungeons','ModelEngine'],models:['guard'],mobs:['Gate'],skills:['Intro']}).matched);
});
test('editor encounters have physical anchors and cannot silently auto-run',t=>{
  const input={id:'riddle',encounters:['riddle','trap','secret']};
  const {design,plan}=dungeon(input);
  t.is(plan.editor.length,3);t.is(design.materials.lectern,1);t.is(design.materials.bookshelf,6);
  t.throws(()=>dungeon({...input,automatic:true}));
  t.throws(()=>dungeon({id:'a',rooms:[{waves:[{health:800}]}],partySize:4}));
});
test('large 8192-cell paging, repair reload, spatial tile cursor and bounds',t=>{
  const bp=importBlueprint({drawing:{palette:{A:'stone'},layers:Array.from({length:8},()=>Array(32).fill('A'.repeat(32)))}});
  const id=bp.blueprintId;
  t.is(restoreBlueprint({size:bp.size,parts:bp.cells.map(({x,y,z,block})=>({x,y,z,block}))},id).blocks,8192);
  for(const layer of [undefined,0,3,7])for(const n of [0,31,1023,8191,8192]){
    const v=pageCells(bp,layer,n);
    const all=bp.cells.filter(c=>layer===undefined||c.y===layer);
    t.is(v.total,all.length);
    t.deepEqual(v.parts,all.slice(n,n+64).map(({x,y,z,block})=>({x,y,z,block})));
  }
  t.is(tiles(bp,{blueprintId:id,span:4,limit:2}).total,128);
  t.is(tiles(bp,{blueprintId:id,span:4,offset:126,limit:2}).next,null);
  t.throws(()=>pageCells(bp,8,0));t.throws(()=>pageCells(bp,2,-1));
});
for(const [text,tool] of [['设计红石开关灯','design-redstone'],['建造日式厨房','design-studio'],['设计3×3活塞门','design-redstone'],['建造现代书房','design-studio']]){
  test('Chinese brief creates preview only: '+text,t=>{
    const a=intent({text:'在100,64,200'+text},[]);
    t.is(a.tool,tool);
    t.deepEqual(a.next,{tool:'review-fabrication',site:{x:100,y:64,z:200}});
    t.false('confirm' in (a.args??{}));
    if(tool==='design-studio')t.is(studio(a.args).blocks,48);else t.true(designCircuit(a.args).design.blocks>0);
  });
}
test('new tools use the correct access and exclusivity classes',t=>{
  for(const name of ['review-fabrication','execute-fabrication','test-redstone']){
    t.false(accessDecision('restricted',name).allowed);t.is(operationMetadata(name)?.lock,'exclusive');
  }
  for(const name of ['design-studio','design-redstone','cancel-fabrication'])t.false(accessDecision('restricted',name).allowed);
  for(const name of ['summarize-blueprint','check-dungeon','get-fabrication'])t.true(accessDecision('restricted',name).allowed);
});
