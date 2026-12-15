import test from 'ava';
import { importStructure } from '../src/tools/blueprint-model.js';
import { planCity,getCitySector,exportCity,routeCity } from '../src/tools/city.js';
import { intent } from '../src/tools/studio.js';

function request(input:unknown){
  const {cityId,city}=planCity(input);
  return {cityId,city};
}
const flat=()=>Array.from({length:3},()=>[0,0,0]);
const exact=()=>Array.from({length:39},()=>Array<number>(39).fill(0));
const base={columns:2,rows:2};
const river={axis:'z',start:8,width:5};
const mountain={...base,terrain:{samples:[[0,2,4],[1,3,5],[2,4,6]],material:'cobblestone'}};
const valley={...base,terrain:{samples:flat(),rivers:[river]}};

function assemble(input:unknown){
  const ref=request(input);
  const {manifest,files}=exportCity(ref);
  const blocks=new Map<string,string>();
  for(const {entry,data} of files){
    const sector=getCitySector({...ref,sector:entry.sector}).design;
    const decoded=importStructure(data);
    if(decoded.blueprintId!==sector.blueprintId||entry.blueprintId!==sector.blueprintId)throw Error('Export mismatch');
    if(decoded.size.x!==entry.width||decoded.size.z!==entry.depth)throw Error('Wrong sector bounds');
    const origin=entry.offset;
    for(const p of decoded.cells){
      const key=[p.x+origin.x,p.y+origin.y,p.z+origin.z].join();
      if(blocks.has(key))throw Error('Overlap at '+key);
      blocks.set(key,p.block);
    }
  }
  if(blocks.size!==manifest.blocks)throw Error('Block count mismatch');
  return {manifest,at:(x:number,y:number,z:number)=>blocks.get([x,y,z].join())};
}

test('flat city identity and original sector layout are backward compatible',t=>{
  const p=planCity({columns:8,rows:8,style:'modern'});
  t.is(p.cityId.slice(0,16),'712d115884d716f4');
  t.is(p.sectors.length,16);
  t.is(p.terrainReport,undefined);
  const elevated=planCity({...base,terrain:{samples:flat().map(row=>row.map(()=>12))}});
  t.true(elevated.sectors.every(s=>s.offset.y===12));
  t.is(elevated.terrainReport!.fill,0);
});

test('all four sectors meet across grades; pads stay level and every dry fill column starts at the surface',t=>{
  const {at,manifest}=assemble(mountain);
  t.is(manifest.format,'mcp-city/2');
  t.is(manifest.sectors.length,4);
  const report=manifest.terrainReport!;
  t.true(report.steps>0);
  t.true(report.deepest<=6);
  let fill=0;
  const levels:number[][]=[];
  for(let z=0;z<39;z++){
    levels.push([]);
    for(let x=0;x<39;x++){
      const ground=Math.round((Math.max(0,Math.min(x-1,36))*2+Math.max(0,Math.min(z-1,36)))/18);
      let y=ground;
      if(at(x,y-1,z))t.fail('Excavation at '+[x,z]);
      while(at(x,y,z)==='cobblestone'){fill++;y++;}
      if(!at(x,y,z))t.fail('Gap at '+[x,z]);
      if(x%18>=3&&z%18>=3&&y!==report.pads[Math.floor(z/18)][Math.floor(x/18)])t.fail('Uneven pad');
      if(x&&Math.abs(levels[z][x-1]-y)>1)t.fail('X step');
      if(z&&Math.abs(levels[z-1][x]-y)>1)t.fail('Z step');
      levels[z].push(y);
    }
  }
  t.is(fill,report.fill);
  t.is(fill,manifest.materials.cobblestone);
});

test('bridge decks span the three road lanes, not the river bed; water parcels are empty',t=>{
  for(const axis of ['z','x']){
    const {at,manifest}=assemble({...base,terrain:{samples:flat(),rivers:[{...river,axis}]}});
    const report=manifest.terrainReport!;
    t.is(report.bridges.length,3);
    t.is(report.skipped.length,2);
    t.true(report.skipped.every(s=>s.reason==='river'));
    t.is(report.fill,0);
    for(let i=0;i<39;i++)for(let j=8;j<=12;j++){
      const x=axis==='z'?j:i,z=axis==='z'?i:j;
      t.is(at(x,0,z),undefined);
      t.is(at(x,1,z),i%18<3?'spruce_planks':undefined);
      t.is(at(x,2,z),undefined);
    }
  }
});

test('exact heights, steep slopes and protected areas prevent lots or fixed assignments',t=>{
  const heights=exact();
  heights[7][7]=10;
  const protect=[{minX:23,maxX:25,minZ:8,maxZ:9}];
  const input={...base,terrain:{heights,protect}};
  const {manifest,at}=assemble(input);
  t.is(manifest.layout[0],'--');
  t.deepEqual(manifest.terrainReport!.skipped.map(s=>s.reason).sort(),['protected','steep']);
  t.is(at(23,0,8),undefined);
  t.is(at(7,0,7),undefined);
  t.is(at(19,0,1),'sea_lantern');
  t.throws(()=>planCity({...input,fixed:[{column:0,row:0,lot:'home'}]}),{message:/unavailable/});
  t.throws(()=>routeCity({...request(input),from:{column:0,row:0},to:{column:1,row:1}}),{message:/reserved/});
});

test('terrain routes sample each step and reverse ascent into descent',t=>{
  const from={column:0,row:0},to={column:1,row:1};
  const ref=request(mountain);
  const {at}=assemble(mountain);
  const route=routeCity({...ref,from,to});
  const reverse=routeCity({...ref,from:to,to:from});
  t.is(route.distance+1,route.waypoints.length);
  t.is(route.ascent,reverse.descent);
  t.is(route.descent,reverse.ascent);
  t.true(route.ascent!>0);
  for(const [i,p] of route.waypoints.entries()){
    t.truthy(at(p.x,p.y-1,p.z));
    t.falsy(at(p.x,p.y,p.z));
    if(i)t.true(Math.abs(route.waypoints[i-1].y-p.y)<=1);
  }
});

test('invalid maps, dry banks, road conflicts, fill limits and stale terrain IDs fail before export',t=>{
  for(const terrain of [{},{heights:flat()},{samples:[[1,2,3]]},{samples:flat(),heights:exact()},
    {samples:flat(),rivers:[{...river,start:18}]},{samples:flat(),rivers:[river,river]},
    {samples:flat(),rivers:[river,{...river,axis:'x'}]},
    {samples:flat(),rivers:[{...river,start:5,width:2},{...river,start:7,width:2}]},
    {samples:flat(),protect:[{minX:10,maxX:21,minZ:6,maxZ:8}]},
    {samples:flat(),protect:[{minX:2,maxX:5,minZ:6,maxZ:8}]}]){
    t.throws(()=>planCity({...base,terrain}));
  }
  const heights=exact();
  heights[1][1]=20;
  t.throws(()=>planCity({...base,terrain:{heights}}),{message:/maxFill/});
  t.throws(()=>exportCity({city:valley,cityId:request(mountain).cityId}),{message:/changed/});
});

test('Chinese terrain presets are explicit offline plans; maximum hill sector can be loaded',t=>{
  const ask=intent({text:'规划8×8现代山地城市'},[]);
  t.is(ask.tool,'plan-city');
  const result=planCity(ask.args);
  t.is(result.sectors.length,64);
  t.true(getCitySector({...request(ask.args),sector:63}).report.offset.y>0);
  const riverPlan=planCity(intent({text:'规划3x3中式河谷城市'},[]).args);
  t.is(riverPlan.terrainReport!.bridges.length,4);
  t.deepEqual(riverPlan.layout.map(r=>r[1]),['-','-','-']);
});
