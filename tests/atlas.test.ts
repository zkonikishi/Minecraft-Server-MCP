import test from 'ava';
import {once} from 'node:events';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {adapt,atlas,parseSource,partition,preview} from '../src/tools/atlas.js';
import {importBlueprint} from '../src/tools/blueprint-model.js';
import {studio,themes,designCircuit} from '../src/tools/fabrication-model.js';
import {dashboard} from '../src/dashboard.js';
import {loadLabels,phrase} from '../src/localization.js';
import {accessDecision} from '../src/operation-policy.js';
import {recommend} from '../src/tools/catalog.js';

for(const style of themes)for(const room of ['kitchen','library','workshop','storage','brewing','enchanting']){
  for(const [index,rotate] of ['north','east','south','west'].entries()){
    test('Section join, projected layers and access: '+[style,room,rotate].join('/'),t=>{
      const bp=studio({style,room,rotate}),{size}=bp;
      const entrance=[{x:2,z:0},{x:3,z:2},{x:2,z:3},{x:0,z:2}][index];
      const sections=partition(bp.cells,2);
      const parts=sections.flatMap(({offset,parts})=>parts.map(p=>({...p,x:p.x+offset.x,y:p.y+offset.y,z:p.z+offset.z})));
      t.true(sections.every(s=>s.parts.length<=8));
      t.is(importBlueprint({parts}).blueprintId,bp.blueprintId);
      t.is(size.x,index%2?4:5);
      t.is(size.z,index%2?5:4);
      t.deepEqual(parts.filter(p=>p.x===entrance.x&&p.z===entrance.z).map(p=>p.y),[2]);
      t.is(Object.keys(preview(bp,'top').legend).length,2);
      const furniture=preview(bp,'layer',0);
      t.false('sea_lantern' in furniture.legend);
      t.true(/#[0-9a-f]{6}/.test(preview(bp,'layer',2).legend.sea_lantern));
      t.is(preview(bp,'iso').svg.match(/<path /g)?.length,48);
    });
  }
}
test('Source integrity, access policy and download consent',t=>{
  t.is(new Set(atlas.map(r=>r.id)).size,atlas.length);
  for(const r of atlas){
    t.regex(r.url,/^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[a-f0-9]{40}\//);
    t.regex(r.sha256,/^[a-f0-9]{64}$/);
    t.throws(()=>parseSource(r,Buffer.alloc(r.bytes)),{message:/digest/});
  }
  t.false(accessDecision('restricted','preview-source').allowed);
  t.false(accessDecision('restricted','import-section').allowed);
  t.true(accessDecision('restricted','render-blueprint').allowed);
  for(const s of ['学校','帆船','气球','住宅'])t.true(recommend(s).choices.some(c=>'preview' in c));
});
test('Via substitutions require both registries and never invent mechanics',t=>{
  const single=(block:string)=>importBlueprint({parts:[{x:0,y:0,z:0,block}]});
  const route={client:'26.4.1',server:'1.21',via:true};
  const original=single('pale_oak_planks');
  for(const target of [route,{client:route.server,server:route.client,via:true}]){
    const result=adapt(original,target);
    t.deepEqual(result.report.replacements,{pale_oak_planks:'birch_planks'});
    t.is(result.design?.materials.birch_planks,1);
    t.false(!!adapt(single('pale_oak_door[facing=north]'),target).design);
  }
  t.is(original.materials.pale_oak_planks,1);
  t.throws(()=>adapt(original,{via:true,client:'26.4.1'}));
  t.throws(()=>partition(original.cells,17));
  t.throws(()=>preview(original,'layer',1));
});
test('Signal outputs cover all four corners; return locks tile per lane',t=>{
  const rig=designCircuit({device:'gate2'});
  t.is(rig.outputs.length,4);
  t.is(rig.clearance.length,4);
  t.deepEqual(rig.vectors.map(v=>v.expected),[false,true]);
  for(let lanes=1;lanes<=8;lanes++){
    const sorter=designCircuit({device:'sorter',lanes});
    t.is(sorter.design.materials.redstone_wall_torch,lanes);
    t.is(sorter.design.materials.comparator,lanes);
    t.is(sorter.design.materials.repeater,lanes);
    t.is(sorter.design.materials.hopper,3*lanes);
  }
});
test('Local language overrides are validated as a unit',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mcp-language-'));
  const path=join(dir,'translation.json');
  try{
    const other=phrase('de-DE','choose');
    writeFileSync(path,JSON.stringify({welcome:'Willkommen!'}));
    loadLabels(path,'de-DE');
    t.is(phrase('de-DE','welcome'),'Willkommen!');
    t.is(phrase('de-DE','choose'),other);
    writeFileSync(path,JSON.stringify({welcome:'New',command:'wrong'}));
    t.throws(()=>loadLabels(path,'de-DE'));
    t.is(phrase('de-DE','welcome'),'Willkommen!');
    writeFileSync(path,'{}');loadLabels(path,'de-DE');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('Dashboard serves a filtered read-only job snapshot and local drawing',async t=>{
  const bp=studio({style:'modern',room:'kitchen'});
  const server=dashboard(()=>({connected:true,version:'qa',language:'en-US',orders:[],designs:[bp]}));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try{
    const addr=server.address();
    if(!addr||typeof addr==='string')throw Error('missing address');
    const base='http://127.0.0.1:'+addr.port;
    const index=await fetch(base+'/');
    t.is(index.status,200);
    t.true(index.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"));
    t.true((await index.text()).includes('/panel.js'));
    const snap=await (await fetch(base+'/snapshot')).text();
    t.false(snap.includes('"cells"'));
    t.true(snap.includes(bp.blueprintId));
    const img=await fetch(base+'/preview/'+bp.blueprintId+'/iso/0');
    t.true((await img.text()).startsWith('<svg'));
    t.is((await fetch(base+'/snapshot',{method:'POST'})).status,403);
    t.is((await fetch(base+'/snapshot',{headers:{Origin:'https://example.org'}})).status,403);
    t.is((await fetch(base+'/other')).status,404);
  }finally{server.close();}
});
