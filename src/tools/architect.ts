import { z } from 'zod';
import type { Part } from './structure-reader.js';

export const styles=['timber','modern','brick','courtyard','japanese','medieval','gothic','steam','scifi','fantasy'] as const;
const rooms=['lounge','workshop','bedroom','library','storage','dining','kitchen','enchanting','brewing'] as const;
export const houseSchema=z.object({
  style:z.enum(styles).default('timber'),
  floors:z.array(z.enum(rooms)).min(1).max(6).describe('One furnished room per floor, bottom first')
}).strict();
export const machineSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('smelter'),lanes:z.number().int().min(1).max(8).default(2)}).strict(),
  z.object({kind:z.enum(['and','or']),inputs:z.number().int().min(2).max(8)}).strict()
]);

export function parseBrief(text:string){
  const result=/^(?:建造|建|造)?([1-6])层(木屋|现代|砖石|中式|日式|中世纪|哥特|蒸汽朋克|科幻|奇幻)(?:住宅|别墅)?[:：](.+)$/.exec(text.replace(/\s+/g,''));
  if(!result)throw Error('Example: 建造3层现代住宅：客厅、书房、卧室');
  const names=['客厅','工作间','卧室','书房','仓库','餐厅','厨房','附魔室','炼药室'];
  const floors=result[3].split(/[、,，]/).map(s=>rooms[names.indexOf(s)]);
  if(floors.length!==Number(result[1])||floors.some(room=>!room))throw Error('每层一个房间：'+names.join('、'));
  return houseSchema.parse({style:styles[['木屋','现代','砖石','中式','日式','中世纪','哥特','蒸汽朋克','科幻','奇幻'].indexOf(result[2])],floors});
}

export function house({style,floors}:z.infer<typeof houseSchema>){
  const [wall,corner,deck,roof]={
    japanese:['birch_planks','stripped_dark_oak_log','spruce_planks','polished_blackstone'],
    medieval:['stone_bricks','stripped_spruce_log','oak_planks','dark_oak_planks'],
    gothic:['deepslate_bricks','polished_blackstone','dark_oak_planks','polished_deepslate'],
    steam:['bricks','iron_block','spruce_planks','cut_copper'],
    scifi:['quartz_block','iron_block','smooth_stone','cyan_concrete'],
    fantasy:['calcite','amethyst_block','cherry_planks','purpur_block'],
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
    if(room==='kitchen'||room==='brewing'){
      const bench=room==='kitchen'?['smoker[facing=north]','crafting_table','barrel','cauldron','furnace[facing=north]']:['barrel','brewing_stand','cauldron','brewing_stand','barrel'];
      bench.forEach((block,n)=>add(3+n,1,9,block));
    }
    if(room==='enchanting'){
      add(6,1,7,'enchanting_table');
      for(let x=4;x<=8;x++)for(let z=5;z<=9;z++)if(z===9||((x===4||x===8)&&z!==5)){
        add(x,1,z,'bookshelf');
        if(z===9)add(x,2,z,'bookshelf');
      }
    }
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
    const rise=style==='modern'||style==='scifi'?0:
      style==='gothic'?Math.min(x,12-x):
      style==='medieval'?Math.min(z,12-z,4):
      style==='japanese'?Math.min(edge,3)+(edge===0&&(x===0||x===12)&&(z===0||z===12)?1:0):
      style==='fantasy'?Math.min(edge,5):Math.min(edge,style==='courtyard'?3:2);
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

// Street grid: 13x13 parcels with a one-block pavement, three-block
// cross streets, and inlaid lanterns at intersections.
export const districtSchema=z.object({
  lots:z.array(z.enum(['home','workshop','library','warehouse','foundry','park','market','clinic'])).min(1).max(6),
  columns:z.number().int().min(1).max(3).default(2),style:houseSchema.shape.style
}).strict();
export function district({lots,columns,style}:z.infer<typeof districtSchema>){
  const parts:Part[]=[];
  columns=Math.min(lots.length,columns);
  const rows=Math.ceil(lots.length/columns);
  if(rows>3)throw Error('Choose more columns; at most three rows');
  for(let x=0;x<columns*18+3;x++)for(let z=0;z<rows*18+3;z++){
    const u=x%18,v=z%18;
    if(u>=4&&u<17&&v>=4&&v<17)continue;
    const road=u<3||v<3;
    const light=u===1&&v===1;
    parts.push({x,y:0,z,block:light?'sea_lantern':road?'gray_concrete':'smooth_stone'});
  }
  for(let i=0;i<rows*columns;i++){
    const lot=lots[i]??'park';
    const dx=i%columns*18+4,dz=Math.floor(i/columns)*18+4;
    const put=(x:number,y:number,z:number,block:string)=>parts.push({x:x+dx,y,z:z+dz,block});
    if(lot==='market'){
      // Two rows of stalls with a three-wide central aisle opening onto the street.
      const fabric={japanese:'white',medieval:'brown',gothic:'purple',steam:'orange',scifi:'light_blue',fantasy:'magenta',timber:'green',modern:'cyan',brick:'orange',courtyard:'red'}[style];
      for(let x=0;x<13;x++)for(let z=0;z<13;z++)put(x,0,z,x>=5&&x<=7?'smooth_stone':'stone_bricks');
      for(const left of [1,8])for(const front of [1,7]){
        for(const x of [left,left+3])for(const z of [front,front+4]){
          for(let y=1;y<=3;y++)put(x,y,z,'oak_log[axis=y]');
        }
        for(let x=left;x<=left+3;x++)for(let z=front;z<=front+4;z++)
          put(x,4,z,z%2===0?fabric+'_wool':'white_wool');
        for(let z=front+1;z<=front+3;z++)put(left===1?4:8,1,z,z===front+2?'barrel':'spruce_planks');
        put(left+1,3,front+2,'sea_lantern');
      }
    }else if(lot==='park'||lot==='foundry'){
      for(let x=0;x<13;x++)for(let z=0;z<13;z++){
        put(x,0,z,lot==='foundry'?'stone_bricks':x===6||z===6?'oak_planks':'dirt');
        if(lot==='park'&&(x===2||x===10)&&(z===2||z===10)){
          for(let y=1;y<=3;y++)put(x,y,z,'oak_log[axis=y]');
          for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)put(x+a,4,z+b,'oak_leaves[persistent=true]');
        }
      }
      if(lot==='foundry')for(const p of machine({kind:'smelter',lanes:4}))put(p.x+1,p.y+1,5,p.block);
    }else{
      const floors:z.infer<typeof houseSchema>['floors']=lot==='home'?['lounge','bedroom']:
        lot==='clinic'?['bedroom']:lot==='warehouse'?['storage']:[lot];
      for(const p of house({style,floors}))put(p.x,p.y,p.z,
        lot==='clinic'?p.block.replace('blue_bed','white_bed'):p.block);
      if(lot==='clinic'){
        // Reception, linen storage and a teal stripe above the entrance.
        for(let x=4;x<=8;x++)put(x,3,0,x===6?'sea_lantern':'cyan_concrete');
        for(let x=7;x<=9;x++)put(x,1,4,x===8?'barrel':'quartz_block');
        put(3,1,8,'barrel');
        put(3,2,8,'sea_lantern');
        put(3,1,9,'cauldron');
      }
      for(let x=0;x<13;x++)for(let z=0;z<13;z++)if(x===0||x===12||z===0||z===12)put(x,0,z,'smooth_stone');
    }
  }
  return parts;
}
