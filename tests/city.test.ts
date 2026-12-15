import test from 'ava';
import { importBlueprint,importStructure } from '../src/tools/blueprint-model.js';
import { planCity,exportCity,getCitySector,routeCity } from '../src/tools/city.js';
import { intent } from '../src/tools/studio.js';

function ref(input:unknown){
  const {city,cityId}=planCity(input);
  return {city,cityId};
}

test('all city sizes cover the four zones and own each shared road only once',t=>{
  for(let columns=2;columns<=8;columns++)for(let rows=2;rows<=8;rows++){
    const p=planCity({columns,rows});
    t.true(Object.values(p.counts).every(n=>n>0));
    t.is(Object.values(p.counts).reduce((a,b)=>a+b),columns*rows);
    t.is(p.sectors.length,Math.ceil(columns/2)*Math.ceil(rows/2));
    t.is(p.sectors.reduce((n,s)=>n+s.width*s.depth,0),p.footprint.width*p.footprint.depth);
    t.is(p.layout.join('').length,columns*rows);
  }
  const balanced=planCity({});
  t.true(planCity({profile:'industrial'}).counts.industrial>balanced.counts.industrial);
  t.true(planCity({profile:'residential'}).counts.residential>balanced.counts.residential);
  t.true(planCity({profile:'trade'}).counts.commercial>balanced.counts.commercial);
  t.true(balanced.layout.join('').includes('C'));
});

test('canonical fixed parcels survive demand balancing; incompatible requests do not render',t=>{
  const fixed=[{column:3,row:3,lot:'home'},{column:0,row:0,lot:'market'}];
  const input={fixed,profile:'industrial'};
  const plan=planCity(input);
  t.is(plan.layout[3][3],'H');
  t.is(plan.layout[0][0],'M');
  t.is(planCity({...input,fixed:[...fixed].reverse()}).cityId,plan.cityId);
  t.is(fixed[0].column,3);
  t.throws(()=>planCity({fixed:[fixed[1],fixed[1]]}),{message:/Duplicate/});
  t.throws(()=>planCity({columns:2,fixed}),{message:/outside/});
  for(const invalid of [{columns:9},{rows:1},{profile:'other'},{fixed:[{column:1,row:2,lot:'none'}]}]){
    t.throws(()=>planCity(invalid));
  }
  t.throws(()=>getCitySector({city:plan.city,cityId:planCity({}).cityId,sector:0}),{message:/changed/});
  t.throws(()=>getCitySector({...ref({columns:2,rows:2}),sector:1}),{message:/outside/});
});

test('market counters, clinic and maximum-height residential sectors are real blueprints',t=>{
  const design=importBlueprint({district:{lots:['market','clinic'],columns:2,style:'brick'}});
  t.is(design.materials.white_bed,4);
  t.is(design.materials.orange_wool,32);
  t.is(design.materials.cauldron,1);
  t.true(design.materials.barrel>=4);
  const fixed=Array.from({length:4},(_,i)=>({row:i>>1,column:i%2,lot:'home'}));
  const {design:homes}=getCitySector({...ref({columns:2,rows:2,style:'courtyard',fixed}),sector:0});
  t.deepEqual(homes.size,{x:39,y:14,z:39});
  t.true(homes.blocks<=8192);
});

test('odd and maximum cities reassemble with no overlaps, holes, missing intersections or blocked roads',t=>{
  for(const [columns,rows] of [[3,5],[8,8]]){
    const spec=ref({columns,rows,style:'modern'});
    const {manifest,files}=exportCity(spec);
    const {width,depth}=manifest.footprint;
    const ground=new Map<number,string>(),occupied=new Set<number>();
    const totals:Record<string,number>={};
    for(const {entry,data} of files){
      const bp=importStructure(data);
      t.is(bp.blueprintId,entry.blueprintId);
      t.is(bp.size.x,entry.width);
      t.is(bp.size.z,entry.depth);
      t.is(getCitySector({...spec,sector:entry.sector}).design.blueprintId,bp.blueprintId);
      for(const p of bp.cells){
        const x=entry.offset.x+p.x,z=entry.offset.z+p.z,k=(p.y*depth+z)*width+x;
        if(x>=width||z>=depth||occupied.has(k))t.fail('Bad sector seam at '+k);
        occupied.add(k);
        totals[p.name]=(totals[p.name]??0)+1;
        if(!p.y)ground.set(k,p.name);
        else if(x%18<3||z%18<3)t.fail('Obstructed road at '+k);
      }
    }
    t.is(ground.size,width*depth);
    t.is(occupied.size,manifest.blocks);
    t.deepEqual(totals,manifest.materials);
    t.is(totals.sea_lantern>=(columns+1)*(rows+1),true);
    for(let z=0;z<depth;z++)for(let x=0;x<width;x++){
      if(x%18>=3&&z%18>=3)continue;
      const expected=x%18===1&&z%18===1?'sea_lantern':'gray_concrete';
      if(ground.get(z*width+x)!==expected)t.fail('Road mismatch at '+x+','+z);
    }
  }
});

test('routes follow road centers across sector seams, same-row and same-plot cases',t=>{
  const spec=ref({columns:5,rows:3});
  const from={column:0,row:0};
  const same=routeCity({...spec,from,to:from});
  t.is(same.distance,0);
  t.is(same.waypoints.length,1);
  for(const [column,row,distance] of [[2,0,40],[0,2,58],[4,2,112]]){
    const route=routeCity({...spec,from,to:{column,row}});
    t.is(route.distance,distance);
    const path=route.waypoints.slice(1,-1);
    for(const [i,p] of path.slice(1).entries()){
      const a=path[i];
      t.true((a.x===p.x&&p.x%18===1)||(a.z===p.z&&p.z%18===1));
    }
  }
  t.throws(()=>routeCity({...spec,from,to:{column:5,row:0}}));
});

test('city requests in Chinese stay offline and preserve explicit dimensions and theme',t=>{
  t.deepEqual(intent({text:'规划一座5×3现代商业城市'},[]),{
    tool:'plan-city',args:{columns:5,rows:3,style:'modern',profile:'trade'}});
  t.is(intent({text:'规划城市'},[]).tool,'plan-city');
  t.throws(()=>intent({text:'规划9x9城市'},[]));
  t.throws(()=>intent({text:'规划城市',blueprintId:'a'.repeat(64)},[]));
});
