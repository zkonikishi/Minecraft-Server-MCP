import { gradeCity,terrainSchema } from './city-terrain.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { district,districtSchema } from './architect.js';
import { importBlueprint } from './blueprint-model.js';
import { encodeSchematic } from './schematic-writer.js';

const side=z.number().int().min(2).max(8);
const axis=z.number().int().min(0).max(7);
const lotType=districtSchema.shape.lots.element;
type Lot=z.infer<typeof lotType>;
export const citySchema=z.object({
  columns:side.default(4),rows:side.default(4),style:districtSchema.shape.style,
  profile:z.enum(['balanced','residential','trade','industrial']).default('balanced'),
  terrain:terrainSchema.optional(),
  fixed:z.array(z.object({column:axis,row:axis,lot:lotType}).strict()).max(64).default([])
    .describe('Optional fixed parcels; zero-based from northwest, columns east and rows south')
}).strict();
export const cityRef=z.object({
  city:citySchema.describe('Copy the normalized city returned by plan-city'),
  cityId:z.string().regex(/^[0-9a-f]{64}$/).describe('ID returned by plan-city for these exact options')
}).strict();
export const sectorSchema=cityRef.extend({sector:z.number().int().min(0).max(63).describe('Zero-based sector number in the plan')});

const zones=['residential','commercial','industrial','public'] as const;
type Zone=typeof zones[number];
const zoneOf:Record<Lot,Zone>={
  home:'residential',market:'commercial',warehouse:'industrial',workshop:'industrial',
  foundry:'industrial',library:'public',clinic:'public',park:'public'
};
const mix={
  balanced:[4,2,2,3],residential:[7,1,1,3],trade:[3,5,2,2],industrial:[3,2,5,2]
};
const sequence:Record<Zone,Lot[]>={
  residential:['home'],commercial:['market'],industrial:['workshop','warehouse','foundry'],
  public:['library','park','clinic']
};
const legend:Record<Lot,string>={home:'H',market:'M',warehouse:'W',workshop:'T',foundry:'F',library:'L',clinic:'C',park:'P'};

function compileCity(input:unknown){
  const city=citySchema.parse(input);
  const {columns,rows,fixed,profile}=city;
  fixed.sort((a,b)=>a.row-b.row||a.column-b.column);
  const terrain=city.terrain?gradeCity(columns,rows,city.terrain):undefined;
  const area=columns*rows-(terrain?.excluded.size??0);
  const parcels=Array.from({length:columns*rows},(_,i)=>({column:i%columns,row:Math.floor(i/columns)}));
  const lots=new Map<number,Lot>();
  const counts={residential:0,commercial:0,industrial:0,public:0};
  for(const pin of fixed){
    const i=pin.row*columns+pin.column;
    if(pin.row>=rows||pin.column>=columns)throw Error('Fixed parcel outside city');
    if(terrain?.excluded.has(i))throw Error('Fixed parcel is unavailable: '+[pin.column,pin.row]);
    if(lots.has(i))throw Error('Duplicate fixed parcel');
    lots.set(i,pin.lot);
    counts[zoneOf[pin.lot]]++;
  }
  // Fixed parcels count towards demand. Cover missing zones before allocating
  // the remaining lots proportionally to the selected profile.
  const demand={...counts};
  for(let i=lots.size;i<area;i++){
    const weight=(k:number)=>mix[profile][k]/(1+demand[zones[k]]);
    const next=zones.find(z=>!demand[z])??zones[zones.reduce((best,_,k)=>weight(k)>weight(best)?k:best,0)];
    demand[next]++;
  }
  const distance=(i:number,j:number)=>Math.abs(parcels[i].column-parcels[j].column)+Math.abs(parcels[i].row-parcels[j].row);
  const center=(i:number)=>Math.abs(2*parcels[i].column-columns+1)+Math.abs(2*parcels[i].row-rows+1);
  const free=parcels.map((_,i)=>i).filter(i=>!lots.has(i)&&!terrain?.excluded.has(i));
  for(const zone of ['industrial','public','commercial','residential'] as const){
    const homes=[...lots.keys()].filter(i=>lots.get(i)==='home');
    const factories=[...lots.keys()].filter(i=>zoneOf[lots.get(i)!]==='industrial');
    const score=(i:number)=>{
      if(zone==='industrial')return parcels[i].column*8+center(i)-homes.filter(j=>distance(i,j)===1).length*12;
      if(zone==='public')return -center(i)*2-factories.filter(j=>distance(i,j)===1).length*3;
      if(zone==='commercial')return -center(i);
      return 0;
    };
    free.sort((a,b)=>score(b)-score(a)||a-b);
    const choices=sequence[zone];
    const used=(lot:Lot)=>[...lots.values()].filter(v=>v===lot).length;
    while(counts[zone]<demand[zone]){
      const lot=choices.reduce((a,b)=>used(b)<used(a)?b:a);
      lots.set(free.shift()!,lot);
      counts[zone]++;
    }
  }
  const grid=Array.from({length:rows},(_,row)=>Array.from({length:columns},(_,col)=>lots.get(row*columns+col)??null));
  const sectors=[];
  // Taller terrain sections need smaller boxes to preserve blueprint limits.
  const stride=terrain?1:2;
  for(let row=0;row<rows;row+=stride)for(let column=0;column<columns;column+=stride){
    const east=Math.min(columns,column+stride),south=Math.min(rows,row+stride);
    // A shared road belongs to the sector on its east/south side.
    const width=(east-column)*18+(east===columns?3:0);
    const depth=(south-row)*18+(south===rows?3:0);
    sectors.push({sector:sectors.length,offset:{x:column*18,y:terrain?.offsets[row*columns+column]??0,z:row*18},width,depth,
      parcels:grid.slice(row,south).map(line=>line.slice(column,east))});
  }
  const format=terrain?'mcp-city/2':'mcp-city/1';
  const cityId=createHash('sha256').update(JSON.stringify({format,city,grid})).digest('hex');
  const centers=(n:number)=>Array.from({length:n+1},(_,i)=>18*i+1);
  const plan={cityId,city,counts,legend:terrain?{...legend,reserved:'-'}:legend,layout:grid.map(row=>row.map(lot=>lot?legend[lot]:'-').join('')),
    terrainReport:terrain?.report,
    footprint:{width:columns*18+3,depth:rows*18+3},roads:{width:3,centerX:centers(columns),centerZ:centers(rows)},sectors};
  return {plan,terrain,format};
}

export function planCity(input:unknown){
  return compileCity(input).plan;
}

type Compilation=ReturnType<typeof compileCity>;
function resolveCity(ref:z.infer<typeof cityRef>){
  const compiled=compileCity(ref.city);
  if(compiled.plan.cityId!==ref.cityId)throw Error('City options changed; run plan-city again');
  return compiled;
}

function render({plan,terrain}:Compilation,sector:number){
  const tile=plan.sectors[sector];
  if(!tile)throw Error('Sector outside city');
  const raw=district({lots:tile.parcels.flat().map(lot=>lot??'park'),columns:tile.parcels[0].length,style:plan.city.style});
  const clipped=raw.filter(p=>p.x<tile.width&&p.z<tile.depth);
  const design=importBlueprint({parts:terrain?terrain.place(clipped,tile.offset):clipped});
  return {design,report:{cityId:plan.cityId,...tile}};
}

// Render one sector at a time so a full bill does not retain every blueprint.
export function* cityDesigns(input:unknown,sectors?:number[]){
  const compiled=resolveCity(cityRef.parse(input));
  const ids=sectors??compiled.plan.sectors.map(t=>t.sector);
  if(new Set(ids).size!==ids.length)throw Error('Duplicate city sector');
  for(const id of ids)yield render(compiled,id);
}

export function citySectors(input:unknown,sectors:number[]){
  const compiled=resolveCity(cityRef.parse(input));
  return sectors.map(i=>({...render(compiled,i),terrain:compiled.terrain}));
}

export function getCitySector(input:unknown){
  const spec=sectorSchema.parse(input);
  return render(resolveCity(spec),spec.sector);
}

// Streamable as individual .schem resources without evicting the eight-entry
// blueprint cache. No filesystem access or implicit construction orders.
export function exportCity(input:unknown){
  const compiled=resolveCity(cityRef.parse(input));
  const {plan,format}=compiled;
  const prefix='city_'+plan.cityId.slice(0,16);
  const materials:Record<string,number>={};
  const files=plan.sectors.map(({sector})=>{
    const {design,report}=render(compiled,sector);
    for(const [name,count] of Object.entries(design.materials))materials[name]=(materials[name]??0)+count;
    const data=encodeSchematic(design);
    const file=prefix+'_'+String(sector).padStart(2,'0')+'.schem';
    const {blueprintId,size,blocks}=design;
    return {entry:{...report,file,blueprintId,size,blocks,bytes:data.length},data};
  });
  const blocks=files.reduce((n,f)=>n+f.entry.blocks,0);
  const manifest={...plan,format,blocks,materials,sectors:files.map(f=>f.entry)};
  const summary={cityId:plan.cityId,footprint:plan.footprint,blocks,sectors:files.length,manifest:prefix+'.json'};
  return {summary,manifest,files};
}

const parcel=z.object({column:axis,row:axis}).strict();
export const routeSchema=cityRef.extend({from:parcel,to:parcel});

// Waypoints start and end on the north pavement at each parcel's center.
// Every north/south crossing spans the whole grid, so only the horizontal
// detour varies. This is a drawing, not a pathfinder or movement request.
export function routeCity(input:unknown){
  const ref=routeSchema.parse(input);
  const {plan:{city,roads,cityId},terrain}=resolveCity(ref);
  const approach=({column,row}:z.infer<typeof parcel>)=>{
    if(column>=city.columns||row>=city.rows)throw Error('Route outside city');
    if(terrain?.excluded.has(row*city.columns+column))throw Error('No route to reserved parcel');
    return {x:column*18+10,y:1,z:row*18+3};
  };
  const a=approach(ref.from),b=approach(ref.to);
  const waypoints=[a];
  if(a.x!==b.x||a.z!==b.z){
    const start={...a,z:a.z-2},end={...b,z:b.z-2};
    waypoints.push(start);
    if(start.z!==end.z){
      const cost=(x:number)=>Math.abs(x-start.x)+Math.abs(x-end.x);
      const x=roads.centerX.reduce((best,x)=>cost(x)<cost(best)?x:best);
      waypoints.push({...start,x},{...end,x});
    }
    waypoints.push(end,b);
  }
  const distance=waypoints.slice(1).reduce((sum,p,i)=>sum+Math.abs(p.x-waypoints[i].x)+Math.abs(p.z-waypoints[i].z),0);
  if(!terrain)return {cityId,waypoints,distance};
  const path=[{...a,y:terrain.top(a.x,a.z)+1}];
  let ascent=0,descent=0;
  for(const end of waypoints.slice(1)){
    let {x,y,z}=path[path.length-1];
    while(x!==end.x||z!==end.z){
      x+=Math.sign(end.x-x);
      z+=Math.sign(end.z-z);
      const next=terrain.top(x,z)+1;
      ascent+=Math.max(0,next-y);
      descent+=Math.max(0,y-next);
      y=next;
      path.push({x,y,z});
    }
  }
  return {cityId,waypoints:path,distance,ascent,descent};
}
