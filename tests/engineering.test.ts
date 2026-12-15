import { monitor } from '../src/tools/site-watch.js';
import test from 'ava';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulate } from '../src/tools/circuit-simulator.js';
import { importBlueprint } from '../src/tools/blueprint-model.js';
import { WorkBoard } from '../src/tools/work-board.js';
import { bill,supplyPlan } from '../src/tools/logistics.js';
import { layerMap,surveySite,locateSites } from '../src/tools/site-tools.js';
import { scanBlueprint } from '../src/tools/blueprint-tools.js';
import type { Bot } from '#game-runtime';
import { Vec3 } from 'runtime-vec3';
import { writeFileSync,readdirSync,unlinkSync,existsSync } from 'node:fs';
import { supports,TemporaryColumns } from '../src/tools/temporary-columns.js';
import { facingCorrect,placed } from '../src/tools/placement-rules.js';
import { inspectCrops } from '../src/tools/farm-cycle.js';
import { EventEmitter } from 'node:events';
import { intent,renderBoard } from '../src/tools/studio.js';
import { pinLevel } from '../src/tools/signal-trace.js';
import { freight,purchase } from '../src/tools/cargo.js';
import { resolve } from 'node:path';

test('truth tables, full adder and clocked digital outputs',t=>{
  const sum=simulate({inputs:3,outputs:[{formula:'A XOR B XOR C'},{formula:'A&B|B&C|A&C'}]});
  for(const {bits,values} of sum.rows){
    const ones=[...bits].filter(b=>b==='1').length;
    t.deepEqual(values,[ones%2,ones>>1]);
  }
  t.is(simulate({inputs:8,outputs:[{formula:'H'}]}).rows.length,256);
  t.deepEqual(simulate({inputs:2,outputs:[{formula:'NOT A OR B'}]}).physicalCodes,['1101']);
  const waves=simulate({inputs:2,sequence:['00','10','10','00','10','11','00'],outputs:[
    {formula:'A',mode:'counter',reset:'B'},{formula:'A',mode:'toggle'},
    {formula:'A',mode:'latch',reset:'B'},{formula:'A',mode:'pulse',delay:1}
  ]});
  t.deepEqual(waves.rows.map(r=>r.values),[[0,0,0,0],[1,1,1,0],[1,1,1,1],[1,1,1,0],[2,0,1,0],[0,0,0,1],[0,0,0,0]]);
  t.throws(()=>simulate({inputs:2,outputs:[{formula:'C'}]}));
  t.throws(()=>simulate({inputs:2,outputs:[{formula:'A',delay:1}]}));
});
test('house brief and explicit design agree; each landing has headroom',t=>{
  const home=importBlueprint({brief:'建造3层现代住宅：客厅、书房、卧室'});
  t.is(home.blueprintId,importBlueprint({house:{style:'modern',floors:['lounge','library','bedroom']}}).blueprintId);
  t.throws(()=>importBlueprint({brief:'建造2层现代住宅：客厅'}));
  for(const style of ['modern','timber','courtyard','brick']){
    const bp=importBlueprint({house:{style,floors:['lounge','workshop','library','bedroom','storage','dining']}});
    t.is(bp.materials.blue_bed,4);
    t.is(bp.materials.barrel,14);
    t.is(bp.materials.crafting_table,1);
    const coords=new Set(bp.cells.map(c=>[c.x,c.y,c.z].join(',')));
    for(const p of bp.cells.filter(c=>c.x===2&&c.name==='oak_stairs')){
      for(const h of [1,2])t.false(coords.has([p.x,p.y+h,p.z].join(',')));
    }
  }
  for(const kind of ['and','or']){
    const circuit=importBlueprint({machine:{kind,inputs:8}});
    t.is(circuit.materials.lever,8);
    t.is(circuit.materials.redstone_lamp,1);
  }
  t.is(importBlueprint({machine:{kind:'smelter',lanes:3}}).materials.hopper,9);
});
test('board persists snapshots, rejects collisions and coordinates two worker leases',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mcp-board-'));
  try{
    let now=100;
    const worker=(name:string)=>new WorkBoard(dir,name,'world',()=>now);
    const a=worker('alpha'),b=worker('beta');
    const bp=importBlueprint({drawing:{palette:{S:'stone'},layers:[['SS']]}});
    const site={x:0,y:64,z:0,blueprintId:bp.blueprintId};
    const {orderId}=a.add({...site,title:'First'},bp);
    t.throws(()=>b.add({...site,x:1,title:'Overlap'},bp));
    t.throws(()=>b.checkFree(site,bp.size));
    const second=b.add({...site,x:2,title:'Second',after:orderId},bp);
    t.throws(()=>b.update({action:'claim',orderId:second.orderId}));
    a.update({orderId,action:'claim'});
    t.throws(()=>b.update({orderId,action:'claim'}));
    t.throws(()=>a.check(orderId,{...site,x:1}));
    a.observe(orderId,site,1);
    t.is(worker('alpha').list()[0].matched,1);
    t.is(new WorkBoard(dir,'alpha','different').list().length,0);
    now+=300000;
    t.throws(()=>a.check(orderId,site));
    b.update({orderId,action:'claim'});
    t.throws(()=>a.check(orderId,site));
    b.update({orderId,action:'pause'});
    t.throws(()=>b.check(orderId,site));
    b.update({orderId,action:'resume'});
    b.update({orderId,action:'claim'});
    b.observe(orderId,site,2);
    t.is(a.list()[0].state,'complete');
    t.notThrows(()=>a.checkFree(site,bp.size));
    b.update({orderId:second.orderId,action:'claim'});
    t.is(a.list()[1].owner,'beta');
  }finally{rmSync(dir,{recursive:true});}
});


test('warehouse allocations honor exact stock, craft ordering and spare output',t=>{
  const inventory=[{item:'iron_ingot',count:3}];
  const warehouses=[{id:'east',stock:[{item:'spruce_log',count:3}]},{id:'west',stock:[{item:'iron_ingot',count:7}]}];
  const request={wood:'spruce',items:[{item:'hopper',count:2}],inventory,warehouses};
  const p=supplyPlan(request);
  t.false(p.ready);
  t.deepEqual(p.missing,{spruce_log:1});
  t.deepEqual(p.steps.map(s=>s.item),['spruce_planks','chest','hopper']);
  t.is(p.withdrawals.reduce((a,b)=>a+b.count,0),10);
  t.true(p.needsTable);
  t.throws(()=>supplyPlan({...request,warehouses:[warehouses[0],warehouses[0]]}));
  t.is(supplyPlan({items:[{item:'stick',count:1}],wood:'spruce'}).surplus.stick,3);
});
test('bill counts one bed item per pair and remains distinct from block totals',t=>{
  const bp=importBlueprint({house:{floors:['bedroom']}});
  t.is(bill(bp).items.find(s=>s.item==='blue_bed')?.count,2);
  t.is(bp.materials.blue_bed,4);
});
test('district parcels and durable partition claims preserve geometry and reject tampering',t=>{
  const dir=mkdtempSync(join(tmpdir(),'eng-zone-'));
  try{
    const bp=importBlueprint({district:{lots:['workshop','park','foundry','home'],columns:2}});
    t.deepEqual(bp.size,{x:39,y:13,z:39});
    t.is(bp.materials.hopper,12);
    const a=new WorkBoard(dir,'alpha','one'),b=new WorkBoard(dir,'beta','one');
    const ref={x:5,y:80,z:8,title:'Town',axis:'x',zones:3,blueprintId:bp.blueprintId};
    const queued=a.divide(ref,bp);
    t.is(queued.reduce((n,r)=>n+r.blocks,0),bp.blocks);
    t.is(a.next()?.orderId,queued[0].orderId);
    t.is(b.next()?.orderId,queued[1].orderId);
    const recovered=new WorkBoard(dir,'gamma','one');
    const rebuilt=queued.flatMap(job=>recovered.restore(job.blueprintId)!.cells.map(p=>[p.x+job.x-5,p.y,p.z,p.block].join('|')));
    t.deepEqual(rebuilt.sort(),bp.cells.map(p=>[p.x,p.y,p.z,p.block].join('|')).sort());
    t.throws(()=>a.divide({...ref,x:4},bp));
    t.is(a.list().length,3);
    const stored=readdirSync(dir).find(f=>f.endsWith(queued[0].blueprintId+'.geometry'))!;
    writeFileSync(join(dir,stored),JSON.stringify({size:{x:1,y:1,z:1},parts:[{x:0,y:0,z:0,block:'stone'}]}));
    t.throws(()=>b.restore(queued[0].blueprintId),{message:/content ID/});
    t.throws(()=>b.restore('../bad'));
  }finally{rmSync(dir,{recursive:true});}
});
test('site scan distinguishes mature crops, unsupported floor, conflicts and pending cells',t=>{
  const bot={game:{dimension:'overworld',gameMode:'survival'},version:'26.4',protocolVersion:778,
    entity:{position:new Vec3(0,64,0)},inventory:{items:()=>[]},
    blockAt:({x,y}:Vec3)=>{
      const name=y===63?(x===4?'air':'stone'):y===64?['stone','air','wheat','wheat','air','lava'][x]??'air':'air';
      return {name,shapes:name==='stone'?[[0,0,0,1,1,1]]:[],getProperties:()=>({age:x===2?7:5})};
    }} as unknown as Bot;
  const site={x:0,y:64,z:0};
  const survey=surveySite(bot,{...site,width:6,depth:1});
  t.is(survey.mature,1);t.is(survey.growing,1);
  t.is(survey.counts.hazard,1);t.is(survey.counts.foundation,1);
  const bp=importBlueprint({drawing:{palette:{A:'stone',B:'oak_stairs'},layers:[['AAA.B']]}});
  const allowed=new Set(['stone']);
  const data=scanBlueprint(bot,bp,{...site,blueprintId:bp.blueprintId},allowed);
  const result=layerMap(bp,data,0,allowed);
  t.deepEqual(result.metadata.count,{matched:1,pending:1,conflict:1,manual:1});
  t.is(result.png.subarray(1,4).toString(),'PNG');
});


test('support refresh is safe but remove and replace permanently inhibits cleanup',t=>{
  const point={x:0,y:64,z:0};
  const dirt={name:'dirt',stateId:4,position:point};
  const world=Object.assign(new EventEmitter(),{blockAt:()=>dirt});
  const columns=new TemporaryColumns(world as unknown as Bot);
  columns.remember(point);
  world.emit('blockUpdate',dirt,dirt);
  t.notThrows(()=>columns.verify());
  const air={...dirt,stateId:0,name:'air'};
  world.emit('blockUpdate',dirt,air);
  world.emit('blockUpdate',air,dirt);
  t.throws(()=>columns.verify(),{message:'scaffold_changed'});
  columns.close();
  t.is(world.listenerCount('blockUpdate'),0);
});
test('supports stay inside approved volume and exclude design cells',t=>{
  const point={x:1,y:60,z:1};
  const bot={blockAt:()=>({name:'air'})} as unknown as Bot;
  const bp=importBlueprint({parts:[{x:0,y:0,z:0,block:'stone'},{x:0,y:3,z:0,block:'glass'}]});
  t.deepEqual(supports(bot,bp,point,[{point:{...point,y:63}}]),[{...point,y:61},{...point,y:62}]);
  t.throws(()=>supports(bot,bp,point,[{point:{...point,y:68}}]));
});
test('stairs and furnace use opposite headings, with exact state verification',t=>{
  const eye={x:.5,y:64,z:.5},east={x:2,y:64,z:0};
  t.true(facingCorrect(eye,east,'oak_stairs[facing=east]'));
  t.true(facingCorrect(eye,east,'furnace[facing=west]'));
  t.false(facingCorrect(eye,{...east,z:2},'oak_stairs[facing=east]'));
  t.false(placed({name:'oak_stairs',getProperties:()=>({facing:'east',half:'top'})},'oak_stairs','oak_stairs[facing=east]'));
});
test('only ripe crops on matching soil qualify, before counting seeds',t=>{
  const p={x:1,y:64,z:0};
  const bot={entity:{position:new Vec3(0,64,0)},canSeeBlock:()=>true,canDigBlock:()=>true,
    blockAt:({x,y}:Vec3)=>y===63?{name:'farmland'}:{name:'wheat',getProperties:()=>({age:x===1?7:4})},
    inventory:{items:()=>[{name:'wheat_seeds',count:2}]}} as unknown as Bot;
  t.deepEqual(inspectCrops(bot,{points:[p]}).supplies,[{item:'wheat_seeds',needed:1,available:2}]);
  t.throws(()=>inspectCrops(bot,{points:[p,p]}));
  t.throws(()=>inspectCrops(bot,{points:[{...p,x:2}]}));
});


test('studio catalog survives restart, checks names and translates only controlled intents',t=>{
  const dir=mkdtempSync(join(tmpdir(),'eng-studio-'));
  try{
    const bp=importBlueprint({drawing:{palette:{A:'stone'},layers:[['AA.']]}});
    const alpha=new WorkBoard(dir,'alpha','world');
    const beta=new WorkBoard(dir,'beta','world');
    const entry={name:'小屋',blueprintId:bp.blueprintId,tags:['建筑']};
    alpha.save(entry,bp);
    t.throws(()=>alpha.save({...entry,name:'小 屋'},bp));
    t.deepEqual(beta.library(),[entry]);
    t.is(beta.restore(entry.blueprintId)?.size.x,3);
    t.deepEqual(intent({text:'建造小屋@-100,62,40'},beta.library()),{
      tool:'plan-blueprint-run',args:{blueprintId:bp.blueprintId,x:-100,y:62,z:40},review:true});
    t.deepEqual(intent({text:'3输入与门'},[]).args,{machine:{kind:'and',inputs:3}});
    t.throws(()=>intent({text:'删除所有方块'},[]));
    alpha.add({x:30,y:64,z:1,title:'home',blueprintId:bp.blueprintId},bp);
    beta.next();
    const report=renderBoard(alpha.list(),0,Date.now()+500000);
    t.true(report.info.rows[0].expired);
    t.is(report.image.subarray(1,4).toString(),'PNG');
  }finally{rmSync(dir,{recursive:true});}
});

test('cargo follows only declared directions and repeats inventory guards',t=>{
  const from={x:0,y:64,z:0,dimension:'overworld'},to={...from,x:800};
  const a={...from,dimension:'the_nether'},b={...a,x:100};
  const input={from,to,links:[{id:'a',from,to:a},{id:'b',from:b,to}],cargo:[{name:'iron_ingot',count:3}]};
  const p=freight(input);
  t.is(p.manualTransitions,2);
  t.is(p.estimatedCost,132);
  t.true(p.legs.every(l=>l.portal?l.steps===null:l.steps?.[0]?.kind==='inventory'));
  t.throws(()=>freight({...input,from:a,to:from,links:[input.links[0]]}));
});
test('merchant plan caps purchases by price, both ingredients and remaining uses',t=>{
  const emerald={name:'emerald',count:2},book={name:'book',count:1};
  const trade={index:1,cost:[emerald,book],result:{name:'enchanted_book',count:1},remaining:2};
  const p=purchase({target:'enchanted_book',count:3,trades:[trade],inventory:[{...emerald,count:6},book]});
  t.is(p.options[0].possible,1);t.true(p.options[0].restock);
  t.is(p.options[0].shortfall.book,2);t.false(p.canFillFromOneOffer);
});
test('data-only kits reject conflicts and circuit pin observations are strict',t=>{
  const bp=importBlueprint({file:'arcade.json'},resolve('examples/blueprints'));
  t.is(bp.blocks,22);
  const at={x:0,y:0,z:0},drawing={layers:[['A']],palette:{A:'stone'}};
  t.throws(()=>importBlueprint({kit:{format:'mcp-kit/1',modules:[{at,drawing,repeat:{count:2,step:at}}]}}));
  t.is(pinLevel('redstone_lamp',{lit:false}),0);
  t.is(pinLevel('redstone_wire',{power:'7'}),1);
  t.throws(()=>pinLevel('air',{}));
});

test('short contention reschedules metadata only; never replays a committed action or takes a foreign lock',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'board-lock-'));
  t.teardown(()=>rmSync(dir,{recursive:true,force:true}));
  const board=new WorkBoard(dir,'builder','world');
  const bp=importBlueprint({parts:[{x:0,y:0,z:0,block:'stone'}]});
  const site={title:'Gate',blueprintId:bp.blueprintId,x:1,y:64,z:1};
  const {orderId}=board.add(site,bp);
  const lock=join(dir,readdirSync(dir).find(f=>f.endsWith('.json'))!+'.lock');
  writeFileSync(lock,'other');
  const claim=board.writeWhenFree(()=>board.update({orderId,action:'claim'}));
  t.is(board.list()[0].state,'open');
  unlinkSync(lock);
  t.is((await claim as {owner:string}).owner,'builder');
  let attempts=0;
  await t.throwsAsync(board.writeWhenFree(()=>{attempts++;throw Error('bad data');}));
  t.is(attempts,1);
  writeFileSync(lock,'other');
  await t.throwsAsync(board.checkpoint(orderId,site,1),{message:/locked/});
  t.true(existsSync(lock));
  t.is(board.list()[0].matched,0);
});

test('nearest-site survey reads each column once and rejects hazards, gaps and reserved plots',t=>{
  const dir=mkdtempSync(join(tmpdir(),'survey-'));
  t.teardown(()=>rmSync(dir,{recursive:true,force:true}));
  const bp=importBlueprint({drawing:{palette:{A:'stone'},layers:[['AA']]}});
  const site={x:0,y:64,z:0,blueprintId:bp.blueprintId,radius:1};
  const board=new WorkBoard(dir,'a','overworld');
  board.add({title:'Other',blueprintId:bp.blueprintId,x:0,y:64,z:-1},bp);
  let reads=0;
  const bot={game:{dimension:'overworld'},blockAt({x,y,z}:Vec3){
    reads++;
    if(x===2&&z===1)return null;
    const name=y===63?'stone':x===0&&z===0?'lava':'air';
    return {name,shapes:name==='stone'?[[0,0,0,1,1,1]]:[]};
  }} as unknown as Bot;
  const result=locateSites(bot,bp,site,board.list());
  t.is(reads,4*3*3);
  t.is(result.booked,3);t.is(result.blocked,3);t.is(result.available,3);
  t.deepEqual(result.next?.args,{x:1,y:64,z:0,blueprintId:site.blueprintId});
  t.is(locateSites(bot,bp,{...site,radius:0}).available,0);
  t.throws(()=>locateSites(bot,bp,{...site,y:319}));
});
test('periodic read-only watch distinguishes repairable gaps from conflicts and stops on session change',async t=>{
  const bp=importBlueprint({parts:[{x:0,y:0,z:0,block:'glass'}]});
  const site={x:1,y:64,z:2,blueprintId:bp.blueprintId,intervalSeconds:2,samples:2};
  let name='air';
  const bot=Object.assign(new EventEmitter(),{version:'26.4',protocolVersion:778,game:{dimension:'overworld',gameMode:'survival'},
    inventory:{items:()=>[]},entity:{position:new Vec3(0,64,0)},blockAt:()=>({name,shapes:[]})}) as unknown as Bot;
  const start=()=>monitor(bot,()=>bot,bp,new Set(['glass']),site,true);
  const watch=start();
  t.is(watch.read().next?.tool,'queue-repair');
  name='glass';
  await new Promise(resolve=>setTimeout(resolve,2150));
  t.is(watch.read().status,'finished');
  t.deepEqual(watch.read().history.map(o=>o.state),['missing','intact']);
  t.is(watch.read().next,undefined);
  name='dirt';
  const blocked=start();
  t.is(blocked.read().last?.state,'conflict');
  t.is(blocked.read().next?.tool,'inspect-blueprint');
  (bot as unknown as EventEmitter).emit('respawn');
  t.is(blocked.read().status,'interrupted');
  t.is((bot as unknown as EventEmitter).listenerCount('end'),0);
});
test('Chinese project requests translate to bounded site selection and inspection, never execution',t=>{
  const entry={name:'仓库',blueprintId:'b'.repeat(64),tags:[]};
  t.deepEqual(intent({text:'请帮我在-12，64，8附近盖一栋仓库'},[entry]),
    {tool:'find-build-sites',args:{blueprintId:entry.blueprintId,x:-12,y:64,z:8}});
  t.is(intent({text:'修复仓库@10,64,3'},[entry]).tool,'plan-blueprint-repair');
  t.is(intent({text:'巡检仓库@10,64,3'},[entry]).tool,'watch-blueprint');
  const plan=intent({text:'在100,64,200附近建造三层现代住宅，带客厅、书房、卧室'},[]);
  t.is(plan.tool,'import-blueprint');
  t.deepEqual(plan.args,{brief:'建造3层现代住宅：客厅、书房、卧室'});
  t.is(plan.next?.tool,'find-build-sites');
  t.deepEqual(intent({text:'给我搭建一个四输入或门'},[]).args,{machine:{kind:'or',inputs:4}});
});
