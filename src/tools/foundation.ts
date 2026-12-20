import {deepClient} from '../version-family.js';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import { siteSchema } from './blueprint-tools.js';
import { addFootings,type Blueprint } from './blueprint-model.js';
import { runtimePosition } from './coordinate-utils.js';
import type { WorkBoard } from './work-board.js';

const air=new Set(['air','cave_air','void_air']);
// A full collision box alone would admit containers, leaves and magma.
const ground=new Set(['grass_block','dirt','coarse_dirt','rooted_dirt','podzol','mycelium','stone','granite',
  'andesite','diorite','deepslate','cobblestone','tuff','clay','terracotta','sandstone','red_sandstone','bedrock']);
export function solidGround(block:NonNullable<ReturnType<Bot['blockAt']>>){
  return ground.has(block.name)&&block.shapes.some(a=>a.length===6&&a.every((n,i)=>n===(i<3?0:1)));
}
export const foundationSchema=siteSchema.omit({layer:true}).extend({
  range:z.number().int().min(0).max(4).default(2).describe('Allowed floor height change above or below requested Y'),
  material:z.enum(['cobblestone','stone_bricks','bricks','cobbled_deepslate']).default('cobblestone'),
  maxFill:z.number().int().min(0).max(2048).default(512).describe('Maximum additional foundation blocks; zero requires flat footing')
});

export function fitTerrain(bot:Bot,bp:Blueprint,input:unknown,reserved:ReturnType<WorkBoard['list']>=[]){
  const {blueprintId,x,y,z,range,material,maxFill}=foundationSchema.parse(input);
  if(bp.blueprintId!==blueprintId)throw Error('Blueprint changed');
  if(!deepClient(bot)||bot.game.dimension!=='overworld'||bot.game.gameMode!=='survival')
    throw Error('Requires a 26.4 overworld survival player');
  const {x:w,y:h,z:d}=bp.size;
  if(w>32||d>32||h>36||x+w>29999981||z+d>29999981||y-range-1< -64||y+range+h>320)
    throw Error('Fit within 32 x 36 x 32 and overworld bounds, including the vertical search range');
  // Survey every column (including overhangs), but add material only under
  // occupied cells of the original lowest layer. No excavation or air writes.
  const feet=bp.cells.filter(p=>p.y===0);
  if(!feet.length)throw Error('Expected a non-empty bottom layer');
  const heights=new Int16Array(w*d);
  let floorY=y-range;
  function read(i:number,k:number,j:number){
    const block=bot.blockAt(runtimePosition({x:x+i,y:k,z:z+j}),false);
    if(!block)throw Error('Unloaded terrain at '+[x+i,k,z+j]);
    return block;
  }
  for(let j=0;j<d;j++)for(let i=0;i<w;i++){
    let k=y+range-1;
    for(;;k--){
      if(k<y-range-1)throw Error('No ground within range at X,Z '+[x+i,z+j]);
      const b=read(i,k,j);
      if(air.has(b.name))continue;
      if(!solidGround(b))
        throw Error('Unsupported surface '+b.name+' at '+[x+i,k,z+j]);
      heights[j*w+i]=k+1;
      floorY=Math.max(floorY,k+1);
      break;
    }
  }
  for(let j=0;j<d;j++)for(let i=0;i<w;i++)for(let k=y+range;k<floorY+h;k++){
    const b=read(i,k,j);
    if(!air.has(b.name))throw Error('Occupied by '+b.name+' at '+[x+i,k,z+j]);
  }
  const baseY=Math.min(...feet.map(p=>heights[p.z*w+p.x]));
  if(reserved.some(o=>o.state!=='complete'&&x<o.x+o.size.x&&x+w>o.x&&z<o.z+o.size.z&&z+d>o.z&&
    baseY<o.y+o.size.y&&floorY+h>o.y))throw Error('Site overlaps reserved work');
  const parts=[];
  let columns=0;
  for(const p of feet){
    const start=heights[p.z*w+p.x];
    if(start<floorY)columns++;
    for(let k=start;k<floorY;k++)parts.push({x:p.x,y:k-baseY,z:p.z,block:material});
  }
  if(parts.length>maxFill)throw Error('Foundation needs '+parts.length+' extra blocks, over maxFill '+maxFill);
  const bpOut=parts.length?addFootings(bp,floorY-baseY,parts):bp;
  const args={blueprintId:bpOut.blueprintId,x,y:baseY,z};
  return {design:bpOut,sourceId:blueprintId,floorY,shiftY:floorY-y,columns,fill:parts.length,material,
    next:{tool:'inspect-blueprint',args}};
}
