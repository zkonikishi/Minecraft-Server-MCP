import { z } from 'zod';
import type { Part } from './structure-reader.js';

const styles=['timber','modern','brick','courtyard'] as const;
const rooms=['lounge','workshop','bedroom','library','storage','dining'] as const;
export const houseSchema=z.object({
  style:z.enum(styles).default('timber'),
  floors:z.array(z.enum(rooms)).min(1).max(6).describe('One furnished room per floor, bottom first')
}).strict();
export const machineSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('smelter'),lanes:z.number().int().min(1).max(8).default(2)}).strict(),
  z.object({kind:z.enum(['and','or']),inputs:z.number().int().min(2).max(8)}).strict()
]);

export function parseBrief(text:string){
  const result=/^(?:建造|建|造)?([1-6])层(木屋|现代|砖石|中式)(?:住宅|别墅)?[:：](.+)$/.exec(text.replace(/\s+/g,''));
  if(!result)throw Error('Example: 建造3层现代住宅：客厅、书房、卧室');
  const names=['客厅','工作间','卧室','书房','仓库','餐厅'];
  const floors=result[3].split(/[、,，]/).map(s=>rooms[names.indexOf(s)]);
  if(floors.length!==Number(result[1])||floors.some(room=>!room))throw Error('每层一个房间：'+names.join('、'));
  return houseSchema.parse({style:styles[['木屋','现代','砖石','中式'].indexOf(result[2])],floors});
}

export function house({style,floors}:z.infer<typeof houseSchema>){
  const [wall,corner,deck,roof]={
    timber:['oak_planks','stone_bricks','spruce_planks','dark_oak_planks'],
    modern:['white_concrete','gray_concrete','birch_planks','black_concrete'],
    brick:['bricks','smooth_stone','oak_planks','stone_bricks'],
    courtyard:['white_concrete','red_concrete','dark_oak_planks','deepslate_tiles']
  }[style];
  const parts:Part[]=[];
  const put=(x:number,y:number,z:number,block:string)=>parts.push({x,y,z,block});
  floors.forEach((room,i)=>{
    const base=i*5;
    const add=(x:number,y:number,z:number,block:string)=>put(x+1,base+y,z+1,block);
    for(let x=0;x<=10;x++)for(let z=0;z<=10;z++){
      // Reserve three head-clearance cells for the flight from below.
      if(!(i&&x===1&&z>=4&&z<=6))add(x,0,z,deck);
      const side=x===0||x===10,end=z===0||z===10;
      if(!side&&!end)continue;
      for(let y=1;y<=4;y++){
        if(i===0&&z===0&&x===5&&y<3)continue;
        const along=side?z:x;
        const window=y>=2&&y<=3&&(along===2||along===3||along===7||along===8||(style==='modern'&&along>3&&along<7));
        add(x,y,z,side&&end?corner:window?'glass':wall);
      }
    }
    if(i+1<floors.length)for(let rise=1;rise<=5;rise++){
      add(1,rise,9-rise,'oak_stairs[facing=north]');
      // Upper flights share the stairwell; solid infill would seal the landing below.
      if(i===0)for(let h=1;h<rise;h++)add(1,h,9-rise,deck);
    }
    for(const x of [3,7])for(const z of [3,7])add(x,4,z,'sea_lantern');
    if(room==='library')for(let x=3;x<=9;x++)for(let y=1;y<=3;y++)add(x,y,9,'bookshelf');
    if(room==='storage')for(let z=2;z<=8;z++)for(let y=1;y<=2;y++)add(9,y,z,'barrel[facing=west]');
    if(room==='workshop')['crafting_table','furnace[facing=west]','smithing_table','cartography_table','stonecutter[facing=west]']
      .forEach((block,n)=>add(9,1,2+n,block));
    if(room==='bedroom'){
      for(const x of [6,7]){
        add(x,1,8,'blue_bed[part=foot,facing=south]');
        add(x,1,9,'blue_bed[part=head,facing=south]');
      }
      for(const x of [5,8])add(x,1,9,'bookshelf');
    }
    if(room==='lounge'||room==='dining'){
      for(let z=4;z<=6;z++){
        add(8,1,z,'oak_stairs[facing=east]');
        add(6,1,z,'spruce_slab[type=top]');
        if(room==='dining')add(4,1,z,'oak_stairs[facing=west]');
      }
      if(room==='lounge')for(let z=3;z<=7;z++)add(3,1,z,'blue_carpet');
    }
  });
  const top=floors.length*5;
  for(let x=0;x<13;x++)for(let z=0;z<13;z++){
    const edge=Math.min(x,z,12-x,12-z);
    const rise=style==='modern'?0:Math.min(edge,style==='courtyard'?3:2);
    for(let i=0;i<=rise;i++)put(x,top+i,z,edge>=5?'glass':roof);
  }
  return parts;
}

export function machine(spec:z.infer<typeof machineSchema>){
  const parts:Part[]=[];
  const put=(x:number,y:number,z:number,block:string)=>parts.push({x,y,z,block});
  if(spec.kind==='smelter'){
    for(let i=0;i<spec.lanes;i++){
      const x=i*3;
      put(x,0,0,'barrel[facing=south]');
      put(x,1,0,'hopper[facing=down]');
      put(x,2,0,'furnace[facing=south]');
      put(x+1,2,0,'hopper[facing=west]');
      put(x,3,0,'hopper[facing=down]');
      put(x+1,3,0,'barrel[facing=south]');
      put(x,4,0,'barrel[facing=south]');
    }
    return parts;
  }
  // Direct inputs for OR. For AND, invert each input and invert the common bus.
  const invert=spec.kind==='and',last=(spec.inputs-1)*2,mid=Math.floor(last/2);
  for(let x=0;x<=last;x++){
    for(let z=0;z<=6;z++)put(x,0,z,'smooth_stone');
    if(!(x%2)){
      put(x,1,0,'lever[face=floor,facing=north]');
      put(x,1,1,'repeater[facing=north]');
      put(x,1,2,'stone_bricks');
      put(x,1,3,invert?'redstone_wall_torch[facing=south]':'repeater[facing=north]');
    }
    put(x,1,4,'redstone_wire['+['west','east',x%2?'':'north',x===mid?'south':''].filter(Boolean).map(d=>d+'=side').join(',')+']');
  }
  put(mid,1,5,'repeater[facing=north]');
  if(invert){
    put(mid,1,6,'stone_bricks');
    put(mid,1,7,'redstone_wall_torch[facing=south]');
  }
  put(mid,1,invert?8:6,'redstone_lamp');
  return parts;
}
