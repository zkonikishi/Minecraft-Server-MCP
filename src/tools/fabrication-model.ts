import {z} from 'zod';
import {importBlueprint,type Blueprint} from './blueprint-model.js';
import {machine} from './architect.js';
import type {Part,Point} from './structure-reader.js';

export const redstone=z.object({
  device:z.enum(['switch','or','wire','delay','piston','and','gate2','door2','door3','step','smelter','sorter','pulse','latch','counter','passcode','farm']),
  lanes:z.number().int().min(1).max(8).optional(),
  delay:z.number().int().min(1).max(4).optional(),
  code:z.string().regex(/^[01]{4}$/).optional()
}).strict();
export type Circuit=z.infer<typeof redstone>;
export function designCircuit(input:unknown){
  const spec=redstone.parse(input);
  const {device,lanes=2,delay=1,code='1010'}=spec;
  if(spec.delay!==undefined&&device!=='delay')throw Error('delay applies to delay only');
  if(spec.lanes!==undefined&&!['and','smelter','sorter','farm'].includes(device))throw Error('lanes not supported');
  if(spec.code!==undefined&&device!=='passcode')throw Error('code applies to passcode only');
  const inputs:Point[]=[],outputs:Point[]=[],parts:Part[]=[],manual:string[]=[];
  const put=(x:number,y:number,z:number,block:string)=>parts.push({x,y,z,block});
  const add=(x:number,block:string)=>put(x,0,0,block);
  const lever=(x:number)=>{inputs.push({x,y:0,z:0});add(x,'lever[face=floor]');};
  const light=(x:number)=>{outputs.push({x,y:0,z:0});add(x,'redstone_lamp');};
  let bp:Blueprint|undefined;
  if(['switch','or','wire','delay','piston'].includes(device)){
    lever(0);
    if(device==='wire'||device==='piston')add(1,'redstone_wire');
    if(device==='delay')add(1,'repeater[delay='+delay+',facing=west]');
    if(device==='piston'){
      outputs.push({x:2,y:0,z:0});
      add(2,'sticky_piston[facing=east]');
    }else light(parts.length);
    if(device==='or')lever(2);
  }else if(device==='smelter'||device==='and'){
    if(device==='and'&&lanes<2)throw Error('AND requires at least 2 inputs');
    parts.push(...machine(device==='and'?{kind:device,inputs:lanes}:{kind:device,lanes}));
    manual.push(device==='and'?'Verify wall torches and bus states':'Load fuel into side barrels and ore into the upper barrels; collect below');
  }else if(device==='gate2'){
    // One raised rear bus powers both upper pistons and the blocks behind the lower pair.
    for(const x of [0,5]){
      for(let y=0;y<2;y++){
        put(x,y,0,'sticky_piston[facing='+(x?'west':'east')+']');
        put(x?4:1,y,0,'bookshelf');outputs.push({x,y,z:0});
      }
      put(x,0,1,'stone');put(x,1,1,'redstone_wire');
    }
    for(let x=0;x<6;x++){put(x,0,2,'stone');put(x,1,2,'redstone_wire');}
    put(2,0,3,'stone');put(2,1,3,'lever[face=floor]');inputs.push({x:2,y:1,z:3});
  }else if(device==='door3'){
    // Manual wiring core. Side banks move the outer columns; center needs three strokes from below.
    for(let y=3;y<6;y++)for(const x of [0,6]){
      put(x,y,0,'sticky_piston[facing='+(x?'west':'east')+']');
      put(x?5:1,y,0,'stone_bricks');inputs.push({x,y,z:0});
    }
    for(let y=0;y<3;y++)put(3,y,0,'sticky_piston[facing=up]');
    manual.push('3x3 rough-in only: add a center-column storage pocket, triple extender sequencing, block return and interlocks before applying power. Not a functional door by itself.');
  }else if(device==='door2'||device==='step'){
    for(let y=0;y<(device==='step'?1:2);y++)for(const x of [0,5]){
      put(x,y,0,'sticky_piston[facing='+(x?'west':'east')+']');
      put(x?4:1,y,0,device==='step'?'oak_stairs[facing=south]':'bookshelf');
      inputs.push({x,y,z:0});
    }
    manual.push('Wire all piston ports together from behind. Keep columns 2–3 clear; test both directions before enclosing.');
  }else if(device==='passcode'){
    bp=importBlueprint({project:{preset:'lock',code}});
    manual.push('Check the four lever inputs and bind the output to a door.');
  }else if(device==='sorter'){
    for(let x=0;x<lanes;x++){
      put(x,0,0,'barrel');put(x,1,0,'hopper[facing=down]');put(x,2,0,'hopper[facing=north]');
      put(x,3,0,'hopper[facing=east]');put(x,1,1,'stone');put(x,2,1,'comparator[facing=north]');
      for(let z=2;z<=3;z++){put(x,1,z,'stone');put(x,2,z,'redstone_wire');}
      put(x,0,4,'stone');put(x,1,4,'redstone_wire');
      put(x,0,3,'repeater[facing=south]');put(x,0,2,'stone');put(x,0,1,'redstone_wall_torch[facing=north]');
    }
    manual.push('Return lock included. Feed via a separate east-facing hopper west of the top row. Add overflow storage at the east end. Prime each lower hopper with one target. For 64-stack items load 41 target + 4 individually named fillers in each filter.');
  }else if(device==='farm'){
    for(let x=0;x<lanes;x++){
      put(x,0,0,'dirt');put(x,1,1,'stone');put(x,2,1,'piston[facing=north]');
      put(x,3,1,'observer[facing=north]');put(x,2,2,'stone');put(x,3,2,'redstone_wire');
    }
    manual.push('Add water, sugar cane and a collection channel; keep observers off until enclosed.');
  }else if(device==='pulse'){
    add(0,'observer[facing=west]');light(1);manual.push('Change the observed block west of the observer. Verify the pulse duration on this server.');
  }else if(device==='latch'){
    for(let x=0;x<2;x++){put(x,0,0,'dropper[facing='+(x?'west':'east')+']');put(x,0,1,'comparator[facing=north]');}
    manual.push('Insert one item. Pulse the two droppers separately for set/reset; read comparator outputs.');
  }else{
    add(0,'dropper[facing=east]');add(1,'barrel');add(2,'comparator[facing=west]');add(3,'redstone_lamp');
    manual.push('Manual item counter: add identical items to dropper, pulse once per count, empty barrel to reset. Lamp indicates nonzero; comparator is not a digital count.');
  }
  const design=bp??importBlueprint({parts});
  const vectors=manual.length?[]:Array.from({length:2**inputs.length},(_,i)=>({
    switches:inputs.map((_,k)=>!!(i&(1<<k))),expected:i!==0
  }));
  const alternatives=device==='wire'?[{device:'switch',saves:{redstone:1},condition:'Only if the output can move one block closer'}]:
    device==='delay'?[{device:'wire',condition:'Only when isolation and delay are unnecessary'}]:[];
  return {design,device,inputs,outputs,vectors,manual,alternatives,settleTicks:device==='delay'?2*delay+6:8,
    clearance:device==='gate2'?[2,3].flatMap(x=>[0,1].map(y=>({x,y,z:0}))):device==='piston'?[{x:3,y:0,z:0}]:[],mount:'solid floor at y-1; +X east, +Z south'};
}

export const themes=['chinese','japanese','medieval','modern','gothic','steam','scifi','fantasy','alpine','coastal','desert','forest'] as const;
export const cabin=z.object({style:z.enum(themes),room:z.enum(['library','workshop','kitchen','enchanting','storage','brewing']),rotate:z.enum(['north','east','south','west']).default('north')}).strict();
const palettes:Record<typeof themes[number],string[]>={
  alpine:['stone_bricks','spruce_planks','dark_oak_planks'],
  coastal:['quartz_block','cyan_concrete','birch_planks'],
  desert:['bricks','terracotta','oak_planks'],
  forest:['spruce_planks','oak_planks','dark_oak_planks'],
  chinese:['red_concrete','white_concrete','deepslate_tiles'],
  japanese:['dark_oak_planks','birch_planks','polished_blackstone'],
  medieval:['stone_bricks','oak_planks','spruce_planks'],
  modern:['gray_concrete','white_concrete','black_concrete'],
  gothic:['polished_blackstone','deepslate_bricks','polished_deepslate'],
  steam:['iron_block','bricks','cut_copper'],
  scifi:['iron_block','quartz_block','cyan_concrete'],
  fantasy:['purpur_block','calcite','amethyst_block']
};
// A walk-in 5×4 starter workshop. No foundation excavation. The central aisle stays empty.
export function studio(input:unknown){
  const {style,room,rotate}=cabin.parse(input);
  const [post,wall,roof]=palettes[style];
  const furniture={library:['bookshelf','bookshelf'],workshop:['crafting_table','smithing_table'],
    kitchen:['crafting_table','cauldron'],enchanting:['bookshelf','enchanting_table'],
    storage:['barrel','crafting_table'],brewing:['brewing_stand','cauldron']}[room];
  const parts:Part[]=[];
  for(let y=0;y<3;y++)for(let z=0;z<4;z++)for(let x=0;x<5;x++){
    const side=x===0||x===4,end=z===0||z===3;
    if(!y&&!end&&z===2&&(x===1||x===3))parts.push({x,y,z,block:furniture[x===1?0:1]});
    if(y!==2&&(!(side||end)||(!z&&x===2)))continue;
    const block=y===2?(x===2&&z===2?'sea_lantern':roof):side&&end?post:y&&(side&&z===1||z===3&&x===2)?'glass':wall;
    parts.push({x,y,z,block});
  }
  return importBlueprint({parts,rotate:['north','east','south','west'].indexOf(rotate)*90});
}

export const tileQuery=z.object({blueprintId:z.string().regex(/^[a-f0-9]{64}$/),span:z.number().int().min(4).max(32).default(16),
  offset:z.number().int().nonnegative().max(8192).default(0),limit:z.number().int().min(1).max(32).default(8)}).strict();
export function tiles(bp:Blueprint,input:unknown){
  const {span,offset,limit,blueprintId}=tileQuery.parse(input);
  if(blueprintId!==bp.blueprintId)throw Error('Wrong blueprint');
  const bins=new Map<string,{origin:Point;blocks:number;materials:Map<string,number>}>();
  for(const c of bp.cells){
    const x=Math.floor(c.x/span)*span,y=Math.floor(c.y/span)*span,z=Math.floor(c.z/span)*span,key=[x,y,z].join(':');
    const bin=bins.get(key)??{origin:{x,y,z},blocks:0,materials:new Map<string,number>()};
    bin.blocks++;bin.materials.set(c.name,(bin.materials.get(c.name)??0)+1);bins.set(key,bin);
  }
  return {blueprintId,total:bins.size,span,next:offset+limit<bins.size?offset+limit:null,tiles:[...bins.values()].slice(offset,offset+limit).map(b=>({
    origin:b.origin,blocks:b.blocks,types:b.materials.size,top:Object.fromEntries([...b.materials].sort((a,b)=>b[1]-a[1]).slice(0,6))
  }))};
}
