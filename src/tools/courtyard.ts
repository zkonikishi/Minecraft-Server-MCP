import { z } from 'zod';
import { importBlueprint,type Blueprint } from './blueprint-model.js';
import { interiorSpec,palette,supported } from './interior.js';
import type { Part } from './structure-reader.js';

export const courtyardSpec=z.object({
  blueprintId:interiorSpec.shape.blueprintId.optional().describe('Optional house with a clear north-facing doorway at floor 0'),
  entryX:z.number().int().min(1).max(126).optional().describe('Relative X of the north entrance; required if several qualify'),
  style:interiorSpec.shape.style,
  width:z.number().int().min(11).max(31).default(13).describe('Odd courtyard width'),
  depth:z.number().int().min(11).max(31).default(13).describe('Odd courtyard depth')
}).strict();

function entrance(bp:Blueprint,entryX?:number){
  const grid=new Map(bp.cells.map(p=>[p.x+128*p.z+16384*p.y,p]));
  const at=(x:number,z:number,h:number)=>grid.get(x+128*z+16384*h);
  const candidates=[];
  for(let x=1;x<bp.size.x-1;x++){
    if(entryX!==undefined&&entryX!==x)continue;
    for(let z=0;z<Math.min(bp.size.z-1,5);z++){
      const clear=(h:number)=>!at(x,z,h)||at(x,z,h)!.name.endsWith('_door');
      if(!clear(1)||!clear(2))break;
      const floor=at(x,z,0);
      if(floor&&!supported.test(floor.name))break;
      if(!floor)continue;
      if(!at(x-1,z,1)||!at(x+1,z,1)||!at(x-1,z,2)||!at(x+1,z,2))continue;
      if(!supported.test(at(x,z+1,0)?.name??'')||at(x,z+1,1)||at(x,z+1,2))break;
      candidates.push({x,z});
      break;
    }
  }
  if(candidates.length!==1)throw Error('Choose one clear north entrance with entryX; rotate the house before planning if needed');
  const entry=candidates[0];
  const gaps=[];
  for(let z=0;z<entry.z;z++)if(!at(entry.x,z,0))gaps.push(z);
  return {...entry,gaps};
}

export function courtyard(input:unknown,source?:Blueprint){
  const {style:theme,width,depth,blueprintId,entryX}=courtyardSpec.parse(input);
  const style=theme==='japanese'||theme==='fantasy'?'courtyard':theme==='steam'||theme==='gothic'?'brick':theme==='scifi'?'modern':theme==='medieval'?'timber':theme;
  if(blueprintId!==source?.blueprintId||(!source&&entryX!==undefined))throw Error('Courtyard source mismatch');
  if(width%2===0||depth%2===0)throw Error('Use odd garden dimensions');
  const path={timber:'spruce_planks',brick:'stone_bricks',modern:'smooth_stone',courtyard:'deepslate_tiles'}[style];
  const leaf={timber:'oak',brick:'azalea',modern:'birch',courtyard:'cherry'}[style]+'_leaves[persistent=true]';
  const flower={timber:'dandelion',brick:'poppy',modern:'white_tulip',courtyard:'pink_tulip'}[style];
  const {wood,lamp,accent}=palette[style];
  const midX=(width-1)/2,midZ=(depth-1)/2;
  const entry=source?entrance(source,entryX):undefined;
  const sourceOffset={x:Math.max(0,midX-(entry?.x??midX)),y:0,z:depth};
  const x0=Math.max(0,(entry?.x??midX)-midX);
  const parts:Part[]=[];
  const put=(x:number,y:number,z:number,block:string)=>parts.push({x:x+x0,y,z,block});
  for(let x=0;x<width;x++)for(let z=0;z<depth;z++){
    const dx=Math.abs(x-midX),dz=Math.abs(z-midZ);
    const border=!x||!z||x===width-1||z===depth-1;
    const lane=dx<=1||dz<=1;
    put(x,0,z,lane?path:border?accent:'grass_block');
    if(lane)continue;
    if(dx===2&&dz===2){
      put(x,1,z,accent);put(x,2,z,lamp);
    }else if(border)put(x,1,z,leaf);
    else if(dx===midX-1&&dz===midZ-1){
      // Each crown stays inside its own corner, above the flower bed.
      for(let y=1;y<=3;y++)put(x,y,z,style==='courtyard'?'cherry_log[axis=y]':'oak_log[axis=y]');
      for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)put(x+a,4,z+b,leaf);
      put(x,5,z,leaf);
    }else if(dx===2&&dz===3)put(x,1,z,wood+'_stairs[facing='+(x<midX?'west':'east')+']');
    else if((dx+dz)%3===0)put(x,1,z,flower);
  }
  if(entry)for(const z of entry.gaps)put(midX,0,depth+z,path);
  const added=parts.length;
  if(source){
    for(const p of source.cells)parts.push({x:sourceOffset.x+p.x,y:p.y,z:depth+p.z,block:p.block});
    // Include an explicit air marker only when needed to retain imported margins.
    const maxX=sourceOffset.x+source.size.x-1,maxZ=depth+source.size.z-1,maxY=source.size.y-1;
    if(!parts.some(p=>p.x===maxX&&p.y===maxY&&p.z===maxZ))parts.push({x:maxX,y:maxY,z:maxZ,block:'air'});
  }
  const design=importBlueprint({parts});
  return {design,report:{style,sourceId:blueprintId,sourceOffset:source?sourceOffset:undefined,
    courtyard:{x:x0,z:0,width,depth},pathX:x0+midX,added}};
}
