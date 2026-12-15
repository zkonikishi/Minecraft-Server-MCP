import { z } from 'zod';
import { type Blueprint,extendBlueprint } from './blueprint-model.js';
import { analyzeRoom,interiorSpec,interiorReport,roomSpec,supported } from './interior.js';

export const scanSpec=roomSpec.pick({blueprintId:true}).extend({
  floorY:roomSpec.shape.floorY.removeDefault().optional().describe('Scan only this relative supporting floor, otherwise all levels')
});
const purpose=interiorSpec.shape.room.removeDefault().exclude(['auto']);
export const batchInteriorSpec=scanSpec.extend({
  style:interiorSpec.shape.style,
  fallback:purpose.optional().describe('Use only when no purpose can be inferred'),
  rooms:z.array(z.object({
    id:z.string().regex(/^r\d{1,3}-\d{1,3}-\d{1,3}$/),
    room:interiorSpec.shape.room
  }).strict()).min(1).max(24).optional().describe('If provided, plan only these scan-rooms IDs')
});

type Cell=Blueprint['cells'][number];
const structural=(p?:Cell)=>p!==undefined&&(
  supported.test(p.name)||p.name.endsWith('_door')||p.name.endsWith('_stained_glass')||
  /^(?:sandstone|red_sandstone|polished_andesite|andesite|granite|diorite|calcite|blackstone|mud_bricks)$/.test(p.name)
);

// Use two wall layers, not occupied floor cells: furniture must not split a room.
// A one-block gap between segments counts as a wall for partitioning only.
// The interior planner still sees the opening and reserves the approach.
function rectangles(bp:Blueprint,grid:Map<number,Cell>,floorY:number){
  const {x:w,z:d}=bp.size,n=w*d;
  const at=(i:number,h:number)=>grid.get((floorY+h)*n+i);
  const wall=new Uint8Array(n);
  for(let i=0;i<n;i++)if(structural(at(i,1))&&structural(at(i,2)))wall[i]=1;
  const seen=wall.slice();
  for(let i=0;i<n;i++){
    const x=i%w;
    if((x>0&&x<w-1&&wall[i-1]&&wall[i+1])||(wall[i-w]&&wall[i+w]))seen[i]=1;
  }
  const result=[];
  for(let seed=0;seed<n;seed++){
    if(seen[seed])continue;
    const queue=[seed];
    seen[seed]=1;
    let minX=w,minZ=d,maxX=0,maxZ=0,base=0;
    for(const i of queue){
      const x=i%w,z=Math.floor(i/w);
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);
      minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
      if(supported.test(at(i,0)?.name??''))base++;
      for(const j of [x?i-1:-1,x+1<w?i+1:-1,i-w,i+w]){
        if(j<0||j>=n||seen[j])continue;
        seen[j]=1;
        queue.push(j);
      }
    }
    if(!minX||!minZ||maxX===w-1||maxZ===d-1)continue;
    const width=maxX-minX+1,depth=maxZ-minZ+1;
    if(Math.min(width,depth)<3||Math.max(width,depth)>24)continue;
    // Allow small pillars or stairwells, not L-shaped halls or floating outlines.
    if(queue.length<width*depth*.9||base<width*depth*.8)continue;
    const side=(start:number,stride:number,length:number)=>{
      let solid=0;
      for(let i=0;i<length;i++)if(wall[start+i*stride]&&!at(start+i*stride,1)?.name.endsWith('_door'))solid++;
      return solid*2>=length;
    };
    if(!side(minZ*w+minX-1,w,depth)||!side(minZ*w+maxX+1,w,depth)||
       !side((minZ-1)*w+minX,1,width)||!side((maxZ+1)*w+minX,1,width))continue;
    result.push({minX,minZ,maxX,maxZ});
  }
  return result;
}

export function scanRooms(bp:Blueprint,input:unknown){
  const {blueprintId,floorY}=scanSpec.parse(input);
  if(blueprintId!==bp.blueprintId)throw Error('Design mismatch');
  if(floorY!==undefined&&floorY+2>=bp.size.y)throw Error('Choose a floor with two layers above it');
  const grid=new Map(bp.cells.map(p=>[(p.y*bp.size.z+p.z)*bp.size.x+p.x,p]));
  const rooms=[];
  for(let y=floorY??0;y<=(floorY??bp.size.y-3);y++){
    if(bp.layers[y]<9)continue;
    for(const area of rectangles(bp,grid,y)){
      if(rooms.length>=24)throw Error('More than 24 rooms; scan one floor or split the blueprint');
      const {detected,entrances,free}=analyzeRoom(bp,{blueprintId,area,floorY:y});
      rooms.push({id:'r'+y+'-'+area.minX+'-'+area.minZ,floorY:y,area,detected,free,entrances:entrances.length});
    }
  }
  return {blueprintId,rooms};
}

export function planInteriors(bp:Blueprint,input:unknown){
  const {blueprintId,floorY,style,rooms:selection,fallback}=batchInteriorSpec.parse(input);
  const {rooms}=scanRooms(bp,{blueprintId,floorY});
  if(!rooms.length)throw Error('No supported rooms. Try analyze-room with an explicit area.');
  const requested=new Map(selection?.map(r=>[r.id,r.room]));
  if(selection&&selection.length!==requested.size)throw Error('Duplicate room ID');
  for(const id of requested.keys())if(!rooms.some(r=>r.id===id))throw Error('Unknown room ID: '+id);
  const planned=[],unresolved:string[]=[];
  const extra:Record<string,number>={};
  for(const r of rooms){
    if(selection&&!requested.has(r.id))continue;
    const pick=requested.get(r.id)??'auto';
    const room=pick==='auto'?r.detected??fallback:pick;
    if(!room){unresolved.push(r.id);continue;}
    // All decisions use the same immutable source; only the final design is cached.
    try{
      const report=interiorReport(bp,{blueprintId,style,room,area:r.area,floorY:r.floorY});
      for(const [item,count] of Object.entries(report.extra))extra[item]=(extra[item]??0)+count;
      planned.push({id:r.id,room,floorY:r.floorY,additions:report.additions,skipped:report.skipped});
    }catch(error){
      throw Error(r.id+': '+(error instanceof Error?error.message:String(error)),{cause:error});
    }
  }
  const parts=planned.flatMap(r=>r.additions);
  const design=parts.length?extendBlueprint(bp,parts):bp;
  return {design,report:{sourceId:blueprintId,style,planned,unresolved,added:parts.length,extra}};
}
