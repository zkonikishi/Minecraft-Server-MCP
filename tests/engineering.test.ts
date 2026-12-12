import test from 'ava';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulate } from '../src/tools/circuit-simulator.js';
import { importBlueprint } from '../src/tools/blueprint-model.js';
import { WorkBoard } from '../src/tools/work-board.js';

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
