export const roomTypes=['bedroom','library','workshop','storage'] as const;
export type Room=typeof roomTypes[number];
export const edges=['solo','start','middle','end'] as const;
type Edge=typeof edges[number];
export const arrangements={
  home:['workshop','library','bedroom'],
  production:['storage','workshop','storage'],
  lodge:['bedroom','library','bedroom','bedroom']
} as const;

export function modulePlan(rooms:readonly Room[],style:string,edge?:Edge){
  if(!rooms.length || rooms.length>4 || rooms.some(r=>!roomTypes.includes(r))) throw Error('Choose 1 to 4 rooms');
  return rooms.map((room,i)=>{
    const join=edge??(rooms.length===1?'solo':i===0?'start':i===rooms.length-1?'end':'middle');
    return {room,join,x:5*i,id:'room_'+room+'_'+style+'_'+join};
  });
}

export function suite(plan:ReturnType<typeof modulePlan>,style:string,
  put:(x:number,y:number,z:number,block:string)=>void,
  section:(name:string)=>void,points:Record<string,number[]>){
  const wood=style+'_planks';
  for(const [i,m] of plan.entries()){
    const prefix='room'+(i+1)+'_';
    const add=(x:number,y:number,z:number,block:string,key?:string)=>{
      put(m.x+x,y,z,block);
      if(key)points[prefix+key]=[m.x+x,y,z];
    };
    section('floor');
    for(let z=0;z<5;z++)for(let x=0;x<5;x++)add(x,0,z,wood);
    section('walls');
    // Keep a clear central aisle in both directions, even between modules.
    const left=m.join==='end'||m.join==='middle';
    const right=m.join==='start'||m.join==='middle';
    for(let y=1;y<=3;y++)for(let z=0;z<5;z++)for(let x=0;x<5;x++){
      const side=x===0||x===4, end=z===0||z===4;
      if(!side&&!end)continue;
      if(y<=2 && ((x===2 && z===0) || (z===2 && ((x===0&&left)||(x===4&&right)))))continue;
      const window=y===2 && ((x===2 && z===4)||(side && z===2));
      add(x,y,z,window?'glass':side&&end?'stone_bricks':wood);
    }
    section('furniture');
    if(m.room==='bedroom'){
      add(1,1,3,'blue_bed[part=foot,facing=east]','bed');
      add(2,1,3,'blue_bed[part=head,facing=east]');
      add(3,1,3,'barrel[facing=north]','storage');
      add(3,1,1,'bookshelf');
    } else if(m.room==='library'){
      for(const x of [1,3])for(const y of [1,2])add(x,y,3,'bookshelf');
      add(1,1,1,'cartography_table','desk');
      add(3,1,1,'blue_wool');
    } else if(m.room==='workshop'){
      add(1,1,3,'crafting_table','bench');
      add(3,1,3,'furnace[facing=north]','oven');
      add(1,1,1,'smithing_table');
      add(3,1,1,'barrel[facing=south]','storage');
    } else {
      for(const x of [1,3])for(const z of [1,3]){
        add(x,1,z,z===1?'barrel[facing=south]':'barrel[facing=north]','bin'+x+z);
      }
    }
    add(1,m.room==='bedroom'?1:2,1,'sea_lantern','light');
    section('roof');
    for(let z=0;z<5;z++)for(let x=0;x<5;x++){
      add(x,4,z,x===2 && z>=1 && z<=3?'glass':wood);
    }
  }
}
