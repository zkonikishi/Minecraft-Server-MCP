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
