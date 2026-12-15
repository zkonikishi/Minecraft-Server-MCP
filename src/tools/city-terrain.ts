import { z } from 'zod';
import type { Part } from './structure-reader.js';

const index=z.number().int().min(0).max(146);
const height=z.number().int().min(0).max(32);
const rectangle=z.object({minX:index,minZ:index,maxX:index,maxZ:index}).strict();
export const terrainSchema=z.object({
  samples:z.array(z.array(height).min(3).max(9)).min(3).max(9).optional()
    .describe('Corner samples [row][column], first open Y above ground/water relative to a common datum'),
  heights:z.array(z.array(height).min(39).max(147)).min(39).max(147).optional()
    .describe('Exact first open Y per block [z][x], instead of samples'),
  rivers:z.array(z.object({axis:z.enum(['x','z']),start:index,width:z.number().int().min(1).max(11)}).strict()).max(8).default([])
    .describe('Straight water strips: axis is flow direction; start is the perpendicular block coordinate'),
  protect:z.array(rectangle).max(64).default([]).describe('Inclusive block rectangles to leave empty; cannot cross streets'),
  maxFill:z.number().int().min(0).max(12).default(6).describe('Maximum fill depth per dry column; no cuts'),
  material:z.enum(['stone_bricks','cobblestone','bricks','cobbled_deepslate']).default('stone_bricks')
}).strict();
type Options=z.infer<typeof terrainSchema>;
type Reason='river'|'protected'|'steep';

function surface({heights,samples}:Options,columns:number,rows:number){
  if(!!heights===!!samples)throw Error('Provide exactly one of terrain.samples and terrain.heights');
  if(heights){
    if(heights.length!==rows*18+3||heights.some(line=>line.length!==columns*18+3))
      throw Error('Expected one height per city block, including outer roads');
    return (x:number,z:number)=>heights[z][x];
  }
  if(!samples||samples.length!==rows+1||samples.some(line=>line.length!==columns+1))
    throw Error('Expected (rows+1) by (columns+1) corner samples');
  // Bilinear interpolation between the centers of consecutive road junctions.
  return (x:number,z:number)=>{
    // Keep weights integral until rounding: a .5 tie must never round down
    // from floating point error and put the first fill block below ground.
    const u=Math.max(0,Math.min(columns*18,x-1)),v=Math.max(0,Math.min(rows*18,z-1));
    const i=Math.min(columns-1,Math.floor(u/18)),j=Math.min(rows-1,Math.floor(v/18));
    const dx=u-18*i,dz=v-18*j;
    const along=(r:number)=>samples[r][i]*(18-dx)+samples[r][i+1]*dx;
    return Math.round((along(j)*(18-dz)+along(j+1)*dz)/324);
  };
}

export function gradeCity(columns:number,rows:number,options:Options){
  const width=columns*18+3,depth=rows*18+3;
  const sample=surface(options,columns,rows);
  const excluded=new Map<number,Reason>();
  const parcel=(x:number,z:number)=>Math.floor(z/18)*columns+Math.floor(x/18);
  const wet=new Int16Array(width*depth).fill(-1);
  const bridges:{axis:'x'|'z';x:number;z:number;length:number;deckY:number}[]=[];
  const strips:Options['rivers']=[];
  for(const r of options.rivers){
    if(strips.some(s=>s.axis!==r.axis||r.start<s.start+s.width+2&&s.start<r.start+r.width+2))
      throw Error('Rivers must not intersect; leave at least two dry bank cells');
    strips.push(r);
    const horizontal=r.axis==='x',limit=horizontal?depth:width;
    if(r.start+r.width>limit||r.start%18<5||r.start%18+r.width>16)
      throw Error('River must fit between junctions with two dry bank cells per side');
    for(let t=0;t<(horizontal?width:depth);t++){
      if(t%18===0)bridges.push({axis:horizontal?'z':'x',x:horizontal?t:r.start,z:horizontal?r.start:t,length:r.width,deckY:0});
      for(let q=r.start;q<r.start+r.width;q++){
        const x=horizontal?t:q,z=horizontal?q:t,k=z*width+x;
        if(t%18<3)wet[k]=bridges.length-1;
        else{
          wet[k]=-2;
          excluded.set(parcel(x,z),'river');
        }
      }
    }
  }
  for(const rect of options.protect){
    const {minX,minZ,maxX,maxZ}=rect;
    if(minX>maxX||minZ>maxZ||maxX>=width||maxZ>=depth)throw Error('Protected rectangle outside city');
    if(minX%18<3||minZ%18<3||Math.floor(minX/18)!==Math.floor(maxX/18)||Math.floor(minZ/18)!==Math.floor(maxZ/18))
      throw Error('Protected area crosses a street; move the grid or adjust its bounds');
    excluded.set(parcel(minX,minZ),'protected');
  }
  const ground=Array.from({length:width*depth},(_,k)=>sample(k%width,Math.floor(k/width)));
  for(let row=0;row<rows;row++)for(let col=0;col<columns;col++){
    const i=row*columns+col;
    if(excluded.has(i))continue;
    let low=Infinity,high=0;
    for(let z=row*18+3;z<row*18+18;z++)for(let x=col*18+3;x<col*18+18;x++){
      const y=ground[z*width+x];
      low=Math.min(low,y);high=Math.max(high,y);
    }
    if(high-low>options.maxFill)excluded.set(i,'steep');
  }
  if(excluded.size===columns*rows)throw Error('No buildable parcels remain');

  // Contract each pad, road cross-section, junction and bridge to one node.
  // Propagate the minimum required deck elevation along unit-gradient edges.
  const nodes=new Map<number,number>();
  const levels:number[]=[],edges:Set<number>[]=[];
  const group=new Int32Array(ground.length).fill(-1);
  for(let k=0;k<ground.length;k++){
    const x=k%width,z=Math.floor(k/width),u=x%18,v=z%18;
    const pad=u>=3&&v>=3;
    if(pad&&excluded.has(parcel(x,z)))continue;
    const id=wet[k]>=0?-1-wet[k]:k-(pad?u-3:u<3?u:0)-(pad?v-3:v<3?v:0)*width;
    if(!nodes.has(id)){nodes.set(id,levels.length);levels.push(0);edges.push(new Set());}
    const node=nodes.get(id)!;
    group[k]=node;
    levels[node]=Math.max(levels[node],ground[k]+(wet[k]>=0?1:0));
    for(const other of [x?group[k-1]:-1,z?group[k-width]:-1]){
      if(other<0||other===node)continue;
      edges[node].add(other);edges[other].add(node);
    }
  }
  const buckets=Array.from({length:34},()=>[] as number[]);
  levels.forEach((h,i)=>buckets[h].push(i));
  for(let h=33;h>0;h--)for(const i of buckets[h]){
    if(levels[i]!==h)continue;
    for(const j of edges[i])if(levels[j]<h-1){
      levels[j]=h-1;
      buckets[h-1].push(j);
    }
  }
  const top=(x:number,z:number)=>levels[group[z*width+x]];
  let fill=0,deepest=0,steps=0;
  const pads=Array.from({length:rows},(_,r)=>Array.from({length:columns},(_,c)=>top(18*c+3,18*r+3)??null));
  const offsets=Array<number>(columns*rows).fill(Infinity);
  for(let k=0;k<ground.length;k++){
    if(group[k]<0)continue;
    const x=k%width,z=Math.floor(k/width),y=levels[group[k]];
    const i=Math.min(rows-1,Math.floor(z/18))*columns+Math.min(columns-1,Math.floor(x/18));
    if(wet[k]>=0)bridges[wet[k]].deckY=y;
    else{
      const delta=y-ground[k];
      if(delta>options.maxFill)throw Error('Fill exceeds maxFill at X,Z '+[x,z]+': '+delta);
      fill+=delta;
      deepest=Math.max(deepest,delta);
    }
    offsets[i]=Math.min(offsets[i],wet[k]>=0?y:ground[k]);
    if((x%18===1&&z&&top(x,z-1)!==y)||(z%18===1&&x&&top(x-1,z)!==y))steps++;
  }
  const skipped=[...excluded].map(([i,reason])=>({column:i%columns,row:Math.floor(i/columns),reason}));
  const report={pads,skipped,bridges,fill,deepest,steps};
  function place(raw:Part[],offset:{x:number;y:number;z:number}){
    const parts:Part[]=[];
    for(const p of raw){
      const k=(offset.z+p.z)*width+offset.x+p.x;
      if(group[k]<0)continue;
      const deck=levels[group[k]];
      if(!p.y&&wet[k]<0)for(let h=ground[k];h<deck;h++)parts.push({x:p.x,y:h-offset.y,z:p.z,block:options.material});
      parts.push({...p,y:p.y+deck-offset.y,block:wet[k]>=0?'spruce_planks':p.block});
    }
    return parts;
  }
  return {report,excluded,offsets,top,place,surface:sample};
}
