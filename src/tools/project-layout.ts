// Dependency-free: package builds and the live inspector use the same layouts.
import { modulePlan, roomTypes, edges, suite, type Room } from './rooms.js';
import { circuit } from './logic.js';
export const presets = ['suite','logic','lock','marquee','cottage','manor','interior'] as const;
export const styles = ['spruce','oak'] as const;
type Spec = {rooms?:readonly Room[];edge?:typeof edges[number];preset:typeof presets[number]; code:string; style:typeof styles[number]};
type Part = {x:number; y:number; z:number; block:string; phase:string};

export function layout({preset,code,style,rooms,edge}:Spec) {
  if (!presets.includes(preset) || !styles.includes(style) || !/^[01]{4}$/.test(code)) throw Error('Invalid preset');
  const parts:Part[]=[];
  const occupied=new Set<string>();
  const points:Record<string,number[]>={};
  let phase='base';
  const put=(x:number,y:number,z:number,block:string)=>{
    const key=[x,y,z].join(',');
    if (occupied.has(key)) throw Error('Duplicate project cell '+key);
    occupied.add(key);
    parts.push({x,y,z,block,phase});
  };
  const floor=(w:number,d:number,y:number,block:string)=>{
    for(let x=0;x<w;x++) for(let z=0;z<d;z++) put(x,y,z,block);
  };
  const lever='lever[face=floor,facing=north,powered=false]';
  const torch='redstone_wall_torch[facing=south]';
  const gate=(x:number,y:number,z:number,material:string)=>{
    for (const half of ['lower','upper']) {
      put(x,y+(half==='upper'?1:0),z,material+'_door[half='+half+',facing=south,hinge=left]');
    }
  };
  let id:string;
  if(preset==='suite'){
    const modules=modulePlan(rooms??['workshop'],style,edge);
    id=modules.map(m=>m.id).join('__');
    suite(modules,style,put,name=>{phase=name;},points);
  } else if(preset==='logic'){
    id='logic_'+code;
    floor(15,11,0,'smooth_stone');
    phase='logic';
    circuit(code,put,points);
  } else if (preset==='lock') {
    id='lock_'+code;
    floor(10,7,0,'smooth_stone');
    phase='inputs';
    for(let i=0;i<4;i++){
      const x=i*3;
      put(x,1,0,'stone_bricks');
      put(x,2,0,lever);
      points['bit'+(i+1)]=[x,2,0];
      points['sense'+(i+1)]=[x,1,1];
      // A mismatch drives the common bus high. A final inverter enables the door.
      put(x,1,1,code[i]==='1'?torch:'repeater[facing=north]');
    }
    phase='bus';
    for(let x=0;x<10;x++) {
      const sides=[x>0?'west':'',x<9?'east':'',x%3===0?'north':'',x===4?'south':''].filter(Boolean);
      put(x,1,2,'redstone_wire['+sides.map(d=>d+'=side').join(',')+']');
    }
    put(4,1,3,'repeater[facing=north]');
    put(4,1,4,'stone_bricks');
    phase='gate';
    for(const x of [3,5]) for(let y=1;y<=3;y++) put(x,y,6,'stone_bricks');
    put(4,3,6,'stone_bricks');
    gate(4,1,6,'iron');
    put(4,1,5,torch);
    put(4,2,5,'redstone_lamp');
    points.output=[4,2,5];
    points.inverter=[4,1,5];
    points.bus=[4,1,2];
    points.relay=[4,1,3];
    points.door=[4,1,6];
  } else if(preset==='marquee') {
    id=preset;
    floor(13,1,0,'smooth_stone');
    phase='lights';
    put(0,1,0,'stone_bricks');
    put(0,2,0,lever);
    points.switch=[0,2,0];
    for(let x=2;x<=12;x+=2){
      put(x-1,1,0,'repeater[facing=west,delay=3]');
      put(x,1,0,'stone_bricks');
      put(x,2,0,'redstone_lamp');
      points['lamp'+x/2]=[x,2,0];
    }
  } else {
    id=preset+'_'+style;
    const planks=style+'_planks', stairs=style+'_stairs';
    const tall=preset==='manor';
    const top=tall?8:4;
    floor(11,9,0,planks);
    if(preset!=='interior') {
      phase='walls';
      for(let y=1;y<top;y++) for(let x=0;x<=10;x++) for(let z=0;z<=8;z++) {
        const end=x===0 || x===10, side=z===0 || z===8;
        if(!end && !side) continue;
        if(x===5 && !z && y<=2) continue;
        const frame=(end && side) || y===4 || (side && (x===3 || x===7));
        const window=y%4>=2 && (side ? [1,2,5,8,9].includes(x) : [2,3,5,6].includes(z));
        put(x,y,z,frame?style+'_log':window?'glass':planks);
      }
      gate(5,1,0,style);
      points.entrance=[5,1,0];
      if(tall) {
        phase='loft';
        for(let x=1;x<10;x++) for(let z=1;z<8;z++) {
          if(x!==9 || z>5 || z<2) put(x,4,z,planks);
        }
        for(let i=0;i<4;i++) {
          for(let y=1;y<=i;y++) put(9,y,2+i,planks);
          put(9,i+1,2+i,stairs+'[facing=south]');
        }
        for(let z=2;z<=5;z++)put(8,5,z,style+'_fence');
        points.stairs=[9,1,2];
      }
      phase='roof';
      for(let i=0;i<=4;i++) {
        for(let z=0;z<=8;z++){
          put(i,top+i,z,stairs+'[facing=east]');
          put(10-i,top+i,z,stairs+'[facing=west]');
        }
        for(let x=i+1;x<10-i;x++) for(const z of [0,8]) put(x,top+i,z,x===5 && i===2?'glass':planks);
      }
      for(let z=0;z<=8;z++)put(5,top+5,z,style+'_slab');
    }
    phase='workshop';
    put(1,1,1,'crafting_table');
    put(2,1,1,'furnace[facing=south]');
    put(3,1,1,'smoker[facing=south]');
    put(1,1,2,'barrel[facing=east]');
    put(1,2,2,'lantern');
    points.workbench=[1,1,1];
    points.storage=[1,1,2];
    phase='dining';
    put(4,1,4,stairs+'[facing=west]');
    put(5,1,4,style+'_fence');
    put(5,2,4,style+'_pressure_plate');
    put(6,1,4,stairs+'[facing=east]');
    for(let x=3;x<=7;x++) put(x,1,6,'blue_carpet');
    if(tall) {
      put(2,1,7,'bookshelf');
      put(2,2,7,'lantern');
      put(7,1,7,'barrel[facing=north]');
      put(7,2,7,'lantern');
    }
    phase='bedroom';
    const y=tall?5:1;
    for(const x of [1,2]){
      put(x,y,6,'blue_bed[part=foot,facing=south]');
      put(x,y,7,'blue_bed[part=head,facing=south]');
    }
    points.bed=[1,y,6];
    put(3,y,7,'barrel[facing=north]');
    put(3,y+1,7,'lantern');
    for(let x=6;x<=8;x++) {
      put(x,y,7,'bookshelf');
      put(x,y+1,7,x===7?'lantern':'bookshelf');
    }
    if(tall) {
      put(2,5,2,'cartography_table');
      put(3,5,2,'bookshelf');
      put(3,6,2,'lantern');
      for(let x=4;x<=6;x++)for(let z=3;z<=5;z++)put(x,5,z,'red_carpet');
    }
  }
  const size={x:0,y:0,z:0};
  const materials:Record<string,number>={};
  const phases:Record<string,number>={};
  for(const p of parts){
    for(const k of ['x','y','z'] as const) size[k]=Math.max(size[k],p[k]+1);
    phases[p.phase]=(phases[p.phase]??0)+1;
    if(p.block.includes('half=upper') || p.block.includes('part=head'))continue;
    const item=p.block.split('[')[0].replace(/^redstone_wire$/,'redstone').replace(/^redstone_wall_torch$/,'redstone_torch');
    materials[item]=(materials[item]??0)+1;
  }
  return {id,parts,points,size,materials,phases};
}

export function* catalog(){
  for(const room of roomTypes)for(const style of styles)for(const edge of edges){
    yield layout({preset:'suite',code:'0000',style,rooms:[room],edge});
  }
  for(let i=0;i<16;i++) yield layout({preset:'logic',code:i.toString(2).padStart(4,'0'),style:'oak'});
  for(let i=0;i<16;i++) yield layout({preset:'lock',code:i.toString(2).padStart(4,'0'),style:'oak'});
  yield layout({preset:'marquee',code:'0000',style:'oak'});
  for(const preset of ['manor','cottage','interior'] as const) for(const style of styles) yield layout({preset,style,code:'0000'});
}

export function compileProject({size,parts}:{size:{x:number;y:number;z:number};parts:Omit<Part,'phase'>[]}){
  const lines=['# Run at the minimum corner, in a loaded empty volume. No clearing or overwrite.'];
  lines.push('execute unless dimension minecraft:overworld run return fail');
  const rel=(x:number,y:number,z:number)=>'~'+x+' ~'+y+' ~'+z;
  for(const x of [0,size.x-1]) for(const z of [0,size.z-1]) {
    lines.push('execute unless loaded '+rel(x,0,z)+' run return fail');
  }
  lines.push('execute if entity @e[dx='+(size.x-1)+',dy='+(size.y-1)+',dz='+(size.z-1)+'] run return fail');
  for(let y=0;y<size.y;y++)for(let z=0;z<size.z;z++)for(let x=0;x<size.x;x++) {
    lines.push('execute unless block '+rel(x,y,z)+' minecraft:air run return fail');
  }
  for(const p of parts)lines.push('setblock '+rel(p.x,p.y,p.z)+' minecraft:'+p.block+' keep');
  return lines.join('\n')+'\n';
}
