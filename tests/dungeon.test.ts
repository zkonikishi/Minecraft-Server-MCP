import test from 'ava';
import { dungeon } from '../src/tools/dungeon.js';
import { intent } from '../src/tools/studio.js';
import { importBlueprint } from '../src/tools/blueprint-model.js';

test('crypt returns a connected, unrotated design and a complete editor chain',t=>{
  const {design,plan}=dungeon({id:'crypt'});
  t.deepEqual(design.size,{x:27,y:5,z:9});
  t.is(plan.bindings.length,3);
  for(const cell of design.cells)t.false(cell.z===4&&(cell.y===1||cell.y===2)&&cell.x>0&&cell.x<26);
  const copy=importBlueprint({parts:design.cells.map(({x,y,z,block})=>({x,y,z,block}))});
  t.is(copy.blueprintId,design.blueprintId);
  t.is(plan.bindings[0].after.trigger,'Dungeon Start');
  for(const [i,b] of plan.bindings.entries()){
    t.true(plan.mythicMobsYaml.includes(b.mob+':'));
    const next=plan.bindings[i+1]??plan.finish;
    t.deepEqual(next.after,{trigger:'Mob Death Counter',mob:b.mob,count:b.amount,radius:0});
  }
  t.deepEqual(plan.entry.spawn,plan.entrance);
  t.false(plan.entry.lobby);
  t.is(plan.finish.action,'Finish Dungeon');
});
test('existing mobs are referenced, not redefined, with an independent counter for every wave',t=>{
  const {plan}=dungeon({id:'temple',rooms:[{waves:[{existing:'MyBoss',amount:1},{amount:6}]}]});
  t.deepEqual(plan.references,['MyBoss']);
  t.false(plan.mythicMobsYaml.includes('MyBoss'));
  t.deepEqual(plan.bindings[1].after,{trigger:'Mob Death Counter',mob:'MyBoss',count:1,radius:0});
  t.deepEqual(plan.finish.after,{trigger:'Mob Death Counter',mob:plan.bindings[1].mob,count:6,radius:0});
});
test('invalid names, duplicate IDs, raw config and empty waves fail before export',t=>{
  for(const id of ['../etc','x\nfoo:','A',''])t.throws(()=>dungeon({id}));
  for(const waves of [[],[{amount:0}],[{existing:'a'},{existing:'A'}],[{existing:'MCP_a_R1_W2'},{}],[{Skills:[]}],[{existing:'id\ny:'}]])
    t.throws(()=>dungeon({id:'a',rooms:[{waves}]}));
});
test('controlled Chinese dungeon shorthand does not issue commands',t=>{
  t.deepEqual(intent({text:'制作副本：crypt'},[]),{tool:'plan-dungeon',args:{id:'crypt'}});
  t.throws(()=>intent({text:'制作副本：bad/path'},[]));
});

test('marked boss, custom skill and ModelEngine hooks are linked exactly once',t=>{
  const {plan}=dungeon({id:'crypt',rooms:[{waves:[{amount:1,model:'crypt_warden',marked:true,skill:'Welcome'}]}]});
  t.true(plan.mythicMobsYaml.includes('skill{s=MCP_crypt_Mark} @self ~onSpawn'));
  t.true(plan.skillsYaml.startsWith('MCP_crypt_Mark:'));
  t.is(plan.mythicMobsYaml.match(/model\{mid=crypt_warden\}/g)?.length,2);
  t.deepEqual(plan.requirements.models,['crypt_warden']);
  t.deepEqual(plan.requirements.skills,['Welcome']);
  t.true(plan.requirements.plugins.includes('ModelEngine'));
  t.false(plan.requirements.plugins.includes('MythicCrucible'));
  t.is(plan.reward,null);
  t.is(plan.dropTablesYaml,'');
});
test('clear loot and per-mob drops use separate paths and reference the last wave',t=>{
  const {plan}=dungeon({id:'ruins',rooms:[{waves:[{existing:'Sentinel'},{amount:2,drops:[
    {kind:'vanilla',item:'EMERALD',amount:2},{kind:'mmoitems',type:'GEM_STONE',id:'RUBY',chance:5}
  ]}]}],rewards:[{kind:'relic'},{kind:'vanilla',item:'DIAMOND',chance:25}]});
  t.true(plan.mythicMobsYaml.includes('EMERALD 2 1'));
  t.true(plan.mythicMobsYaml.includes('mmoitems{type=GEM_STONE;id=RUBY} 1 0.05'));
  t.false(plan.mythicMobsYaml.includes('MCP_ruins_Shard'));
  t.true(plan.itemsYaml.startsWith('MCP_ruins_Shard:'));
  t.true(plan.dropTablesYaml.includes('MCP_ruins_Shard 1 1'));
  t.true(plan.dropTablesYaml.includes('DIAMOND 1 0.25'));
  t.is(plan.finish.leaveDungeon,false);
  t.is(plan.reward?.table,'MCP_ruins_Clear');
  t.deepEqual(plan.reward?.after,{trigger:'Mob Death Counter',mob:'MCP_ruins_R1_W2',count:2,radius:0});
  t.deepEqual(plan.finish.after,plan.reward?.after);
  t.deepEqual(plan.requirements.mmoItems,['GEM_STONE:RUBY']);
  t.true(['MMOItems','MythicLib','MythicCrucible'].every(p=>plan.requirements.plugins.includes(p)));
});
test('references are bounded, existing mobs cannot be silently redefined',t=>{
  for(const w of [{existing:'Imported',marked:true},{existing:'Imported',model:'box'},{skill:'bad\nname'},{skill:'mcp_id_mark'},
    {model:'../../model'},{drops:[{kind:'mmoitems',id:'ok',type:'a;b'}]},{drops:[{kind:'relic',amount:2}]}])
    t.throws(()=>dungeon({id:'id',rooms:[{waves:[w]}]}));
  for(const rewards of [[],[{kind:'vanilla',item:'DIAMOND',chance:0}],[{kind:'relic',chance:101}],[{kind:'command'}]])
    t.throws(()=>dungeon({id:'id',rewards}));
});

test('dungeon IDs must also be portable schematic filenames',t=>{
  for(const id of ['con','nul','aux','prn','com1','lpt2'])t.throws(()=>dungeon({id}));
  t.is(dungeon({id:'conclave'}).plan.id,'conclave');
});

test('opt-in bridge uses spawn-relative positions, not absolute world coordinates', t=>{
  const {plan}=dungeon({id:'crypt',automatic:true,rewards:[{kind:'relic'}]});
  t.deepEqual(plan.automation?.waves.map(w=>w.dx),[3,12,21]);
  t.is(plan.automation?.rewards[0].item,'MCP_crypt_Shard');
  t.is(plan.reward,null);
  t.is(plan.dropTablesYaml,'');
  t.deepEqual(intent({text:'制作自动副本：crypt'},[]),{tool:'plan-dungeon',args:{id:'crypt',automatic:true}});
  t.true(plan.skillsYaml.includes('dungeoncomplete{leave=false}'));
  t.is(dungeon({id:'crypt'}).plan.automation,null);
});

test('automatic encounters reject a conflicting end skill and unsupported clear rewards',t=>{
  t.throws(()=>dungeon({id:'a',automatic:true,rooms:[{waves:[{skill:'MCP_a_Complete'}]}]}));
  t.throws(()=>dungeon({id:'a',automatic:true,rewards:[{kind:'mmoitems',type:'GEM',id:'RUBY'}]}));
});
