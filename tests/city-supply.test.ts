import test from 'ava';
import { importBlueprint } from '../src/tools/blueprint-model.js';
import { getCitySector,planCity } from '../src/tools/city.js';
import { allocateCity,planCitySupply } from '../src/tools/city-supply.js';
import { bill } from '../src/tools/logistics.js';

const {city,cityId}=planCity({columns:3,rows:3,style:'modern'});
const ref={city,cityId};
const stacks=(count:number,item='stone')=>[{item,count}];
const workers=['a','b'].map(id=>({id,inventory:[]}));
const cells=importBlueprint({parts:[0,1,2,3].map(x=>({x,y:0,z:0,block:'stone'}))}).cells;
const jobs=[0,1,2].map(sector=>({sector,cells}));

test('all-sector bill agrees with individual blueprints and supports explicit priority',t=>{
  const plan=planCitySupply(ref);
  const totals=new Map<string,number>();
  let blocks=0;
  for(const sector of [0,1,2,3]){
    const {design}=getCitySector({...ref,sector});
    blocks+=design.blocks;
    for(const {item,count} of bill(design).items)totals.set(item,(totals.get(item)??0)+count);
  }
  t.is(plan.blocks,blocks);
  t.deepEqual(plan.required,Object.fromEntries(totals));
  t.deepEqual(plan.missing,plan.required);
  const priority=planCitySupply({...ref,sectors:[3,0]});
  t.deepEqual(priority.assignments.map(a=>a.sector),[3,0]);
  const supplies=Object.entries(priority.required).map(([item,count])=>({item,count}));
  const covered=planCitySupply({...ref,sectors:[3,0],warehouses:[{id:'central',stock:supplies}]});
  t.true(covered.stockCovered);
  t.deepEqual(covered.missing,{});
});

test('warehouse stocks and carried items are spent once; source order and inputs are preserved',t=>{
  const spec={workers:[workers[0],{id:'b',inventory:stacks(2)}],
    warehouses:[{id:'near',stock:[...stacks(1),...stacks(2)]},{id:'far',stock:stacks(4)}]};
  const saved=structuredClone(spec);
  const plan=allocateCity(jobs,spec);
  t.deepEqual(plan.assignments.map(s=>s.worker),['b','a','a']);
  t.deepEqual(plan.assignments.map(s=>s.pickups.map(p=>[p.id,p.count])),[[['near',2]],[['near',1],['far',3]],[['far',1]]]);
  t.deepEqual(plan.missing,{stone:3});
  t.deepEqual(plan.required,{stone:12});
  t.deepEqual(saved,spec);
});

test('a leased sector cannot use a different worker backpack',t=>{
  const spec={workers:[{id:'a',inventory:stacks(8)}],warehouses:[]};
  const plan=allocateCity([{...jobs[0],owner:'b'},jobs[1]],spec);
  t.is(plan.assignments[0].worker,'b');
  t.deepEqual(plan.assignments[0].missing,{stone:4});
  t.deepEqual(plan.assignments[1].inventory,{stone:4});
});

test('double slabs, door halves and manual-only placements are not conflated with stock coverage',t=>{
  const {cells}=importBlueprint({parts:['stone_slab[type=double]','oak_door[half=lower]','oak_door[half=upper]','redstone_wire']
    .map((block,y)=>({x:0,y,z:0,block}))});
  const stock=[...stacks(2,'stone_slab'),...stacks(1,'oak_door'),...stacks(1,'redstone')];
  const plan=allocateCity([{sector:0,cells}],{workers,warehouses:[{id:'east',stock}]},new Set());
  t.deepEqual(plan.required,{stone_slab:2,oak_door:1,redstone:1});
  t.true(plan.stockCovered);
  t.is(plan.manualBlocks,4);
});

test('reject forged references, repeated sources, invalid sectors and unknown items',t=>{
  const depot={id:'north',stock:stacks(1)};
  for(const extra of [{workers:[workers[0],workers[0]]},{warehouses:[depot,depot]},
    {sectors:[0,0]},{sectors:[4]},{sectors:[]},{workers:[{id:'x',inventory:stacks(2,'fake_block')}]},
    {cityId:'0'.repeat(64)},{warehouses:[{...depot,stock:stacks(-2)}]}]){
    t.throws(()=>planCitySupply({...ref,...extra}));
  }
});

test('prefer a scarce item over carrying more items already available from storage',t=>{
  const {cells}=importBlueprint({parts:['stone','stone','glass'].map((block,x)=>({x,y:0,z:0,block}))});
  const plan=allocateCity([{sector:0,cells}],{
    workers:[{id:'a',inventory:stacks(2)},{id:'b',inventory:stacks(1,'glass')}],
    warehouses:[{id:'warehouse',stock:stacks(2)}]
  });
  t.is(plan.assignments[0].worker,'b');
  t.true(plan.stockCovered);
});

test('full 8 by 8 terrain budget accounts for all 64 sectors without reusing depot stock',t=>{
  const samples=Array.from({length:9},()=>Array<number>(9).fill(0));
  const p=planCity({columns:8,rows:8,terrain:{samples}});
  const result=planCitySupply({city:p.city,cityId:p.cityId,workers,
    warehouses:[{id:'central',stock:stacks(64,'gray_concrete')}]});
  t.is(result.assignments.length,64);
  t.is(new Set(result.assignments.map(a=>a.sector)).size,64);
  t.is(result.required.gray_concrete-result.missing.gray_concrete,64);
  t.is(result.assignments.reduce((n,a)=>n+a.blocks,0),result.blocks);
});
