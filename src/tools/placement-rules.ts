import type { Point } from './structure-reader.js';

// Explicitly supported top-face placements. Aiming at the center of the top
// face determines player yaw. Never guess a side when near a diagonal.
type Rule={yaw?:string;properties:Record<string,string>};
export const rules=new Map<string,Rule>();
const opposite:Record<string,string>={north:'south',east:'west',south:'north',west:'east'};
for(const material of ['oak','spruce','birch','jungle','acacia','dark_oak','mangrove','cherry']){
  rules.set(material+'_log[axis=y]',{properties:{axis:'y'}});
}
for(const material of ['oak','spruce','birch','jungle','acacia','dark_oak','mangrove','cherry','stone','stone_brick','cobblestone','brick','quartz']){
  rules.set(material+'_slab[type=bottom]',{properties:{type:'bottom'}});
  for(const facing of Object.keys(opposite)){
    const block=material+'_stairs[facing='+facing;
    const properties={facing,half:'bottom'};
    rules.set(block+']',{yaw:facing,properties});
    rules.set(block+',half=bottom]',{yaw:facing,properties});
    rules.set(block+',half=bottom,shape=straight,waterlogged=false]',{yaw:facing,properties:{...properties,shape:'straight',waterlogged:'false'}});
  }
}
for(const facing of Object.keys(opposite)){
  for(const material of ['furnace','smoker','blast_furnace']){
    rules.set(material+'[facing='+facing+']',{yaw:opposite[facing],properties:{facing}});
    rules.set(material+'[facing='+facing+',lit=false]',{yaw:opposite[facing],properties:{facing,lit:'false'}});
  }
}
export const baseItem=(state:string)=>state.split('[')[0];
export function facingCorrect(eye:Point,target:Point,state:string){
  const yaw=rules.get(state)?.yaw;
  if(!yaw)return true;
  const dx=target.x+.5-eye.x,dz=target.z+.5-eye.z;
  if(Math.abs(Math.abs(dx)-Math.abs(dz))<.18)return false;
  return (Math.abs(dx)>Math.abs(dz)?dx>0?'east':'west':dz>0?'south':'north')===yaw;
}
export function placed(block:{name:string;getProperties:()=>object}|null,item:string,state?:string){
  if(!block||block.name!==item)return false;
  if(!state)return true;
  const rule=rules.get(state);
  if(!rule)return false;
  const values=block.getProperties();
  return Object.entries(rule.properties).every(([k,v])=>String(Reflect.get(values,k))===v);
}
