import { gunzipSync } from 'node:zlib';

// Only read Java, big-endian, named-root NBT. Limit expansion, node count
// and nesting before allocating lists (including unused metadata).
type Compound = {[name:string]:Tag};
type Tag = string | number | bigint | Tag[] | Buffer | Compound;
function compound(value:Tag):Compound {
  if(!value || typeof value!=='object' || Array.isArray(value) || Buffer.isBuffer(value)) throw Error('Expected NBT compound');
  return value;
}
function list(value:Tag):Tag[] {
  if(!Array.isArray(value)) throw Error('Expected NBT list');
  return value;
}
function integer(value:Tag){
  if(typeof value!=='number'||!Number.isSafeInteger(value))throw Error('Expected NBT integer');
  return value;
}
function readRoot(input:Buffer){
  if(input.length>2097152)throw Error('Blueprint file exceeds 2 MiB');
  const b=input.readUInt16BE()===0x1f8b?gunzipSync(input,{maxOutputLength:8388608}):input;
  let i=0,budget=400000;
  function take(n:number){
    if(n<0||n>b.length-i) throw Error('Truncated NBT');
    i+=n;
    return i-n;
  }
  function string(){
    const n=b.readUInt16BE(take(2));
    return b.toString('utf8',take(n),i);
  }
  function tag(t:number,depth:number):Tag {
    if(depth>32||--budget<0) throw Error('NBT complexity limit');
    switch(t){
      case 1:return b.readInt8(take(1));
      case 2:return b.readInt16BE(take(2));
      case 3:return b.readInt32BE(take(4));
      case 4:return b.readBigInt64BE(take(8));
      case 5:return b.readFloatBE(take(4));
      case 6:return b.readDoubleBE(take(8));
      case 7:{const n=b.readInt32BE(take(4));return b.subarray(take(n),i);}
      case 8:return string();
      case 9: case 11: case 12:{
        const kind=t===9?b.readUInt8(take(1)):t===11?3:4;
        const n=b.readInt32BE(take(4));
        if(n<0||n>budget) throw Error('NBT list limit');
        return Array.from({length:n},()=>tag(kind,depth+1));
      }
      case 10:{
        const obj:Compound=Object.create(null);
        for(;;){
          const kind=b.readUInt8(take(1));
          if(kind===0)return obj;
          const k=string();
          if(Object.hasOwn(obj,k))throw Error('Duplicate NBT tag');
          obj[k]=tag(kind,depth+1);
        }
      }
      default:throw Error('Invalid NBT tag');
    }
  }
  if(b.readUInt8(take(1))!==10) throw Error('Expected Java NBT');
  string();
  const result=compound(tag(10,0));
  if(i!==b.length)throw Error('Trailing NBT bytes');
  return result;
}

export type Point={x:number;y:number;z:number};
export type Part=Point & {block:string};
export function volume({x,y,z}:Point){
  if(![x,y,z].every(n=>Number.isInteger(n)&&n>0&&n<=128)||x*y*z>32768)
    throw Error('Blueprint bounds: 1–128 per axis, maximum volume 32768');
  return x*y*z;
}
function vector(value:Tag):Point{
  const v=Array.isArray(value)?value:['x','y','z'].map(key=>compound(value)[key]);
  if(v.length!==3)throw Error('Invalid vector');
  return {x:integer(v[0]),y:integer(v[1]),z:integer(v[2])};
}
function state(value:Tag){
  const {Name,Properties}=compound(value);
  if(typeof Name!=='string')throw Error('Invalid palette entry');
  const fields=Object.entries(compound(Properties??{})).map(([key,v])=>{
    if(typeof v!=='string'||!/^\w+$/.test(key)||!/^\w+$/.test(v))throw Error('Invalid block property');
    return key+'='+v;
  });
  return fields.length?Name+'['+fields.join(',')+']':Name;
}
function clean(...values:Tag[]){
  for(const v of values)if(v!==undefined && list(v).length)throw Error('Entities and block entity data are not supported; export blocks only');
}
function unpack(size:Point,palette:Map<number,string>,next:(i:number)=>number,origin={x:0,y:0,z:0}){
  const n=volume(size);
  return Array.from({length:n},(_,i)=>{
    const block=palette.get(next(i));
    if(!block)throw Error('Missing palette index');
    return {x:origin.x+i%size.x,y:origin.y+Math.floor(i/(size.x*size.z)),z:origin.z+Math.floor(i/size.x)%size.z,block};
  });
}

// MCEdit/Alpha numeric blocks. Never guess modded ids or discard entity payloads.
export function legacyState(id:number,meta:number):string{
  const basic:Record<number,string>={0:'air',1:'stone',2:'grass_block',3:'dirt',4:'cobblestone',13:'gravel',20:'glass',22:'lapis_block',24:'sandstone',41:'gold_block',42:'iron_block',45:'bricks',47:'bookshelf',48:'mossy_cobblestone',49:'obsidian',57:'diamond_block',58:'crafting_table',80:'snow_block',82:'clay',87:'netherrack',89:'glowstone',98:'stone_bricks',112:'nether_bricks',123:'redstone_lamp',133:'emerald_block',152:'redstone_block',155:'quartz_block',169:'sea_lantern',172:'terracotta',174:'packed_ice'};
  const colors='white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black'.split(' ');
  const woods=['oak','spruce','birch','jungle','acacia','dark_oak'];
  const suffix=({35:'wool',95:'stained_glass',159:'terracotta',171:'carpet',251:'concrete',252:'concrete_powder'} as Record<number,string>)[id];
  if(!Number.isInteger(meta)||meta<0||meta>15)throw Error('Invalid legacy metadata');
  if(suffix)return colors[meta]+'_'+suffix;
  if(id===5&&woods[meta])return woods[meta]+'_planks';
  if(id===17||id===162&&(meta&3)<2){
    const wood=woods[(id===17?0:4)+(meta&3)];
    return meta>=12?wood+'_wood':wood+'_log[axis='+['y','x','z'][meta>>2]+']';
  }
  const stairs=({53:'oak',67:'cobblestone',108:'brick',109:'stone_brick',114:'nether_brick',128:'sandstone',134:'spruce',135:'birch',136:'jungle',156:'quartz',163:'acacia',164:'dark_oak'} as Record<number,string>)[id];
  if(stairs&&meta<8)return stairs+'_stairs[facing='+['east','west','south','north'][meta&3]+',half='+(meta&4?'top':'bottom')+']';
  if(id===55)return 'redstone_wire[power='+meta+']';
  if(meta===0&&basic[id])return basic[id];
  throw Error('Unsupported MCEdit id:data '+id+':'+meta);
}

function legacy(s:Compound){
  if(s.Materials!=='Alpha'||s.AddBlocks!==undefined||s.SchematicaMapping!==undefined||s.Mapping!==undefined)throw Error('Only unmodified MCEdit Alpha ids are supported');
  clean(s.Entities,s.TileEntities,s.TileTicks,s.BlockEntities);
  const size={x:integer(s.Width),y:integer(s.Height),z:integer(s.Length)},n=volume(size);
  const ids=s.Blocks,meta=s.Data;
  if(!Buffer.isBuffer(ids)||!Buffer.isBuffer(meta)||ids.length!==n||meta.length!==n)throw Error('Invalid MCEdit volume');
  const palette=new Map<number,string>();
  return {size,parts:unpack(size,palette,i=>{
    const key=ids[i]*256+meta[i];
    if(!palette.has(key))palette.set(key,legacyState(ids[i],meta[i]));
    return key;
  })};
}

// The optional geometry mode is reserved for pinned catalog assets. Normal imports stay strict.
export function decodeStructure(input:Buffer,geometry?:{entities:number;payloads:number;add:(part:Part)=>void}){
  function inspect(entities:Tag,...payloads:Tag[]){
    if(!geometry)return clean(entities,...payloads);
    if(entities!==undefined)geometry.entities+=list(entities).length;
    for(const p of payloads)if(p!==undefined)geometry.payloads+=list(p).length;
  }
  const root=readRoot(input);
  if(Buffer.isBuffer(root.Blocks)&&!root.Version)return legacy(root);
  if(root.Regions){
    const parts:Part[]=[];
    let total=0;
    const min={x:Infinity,y:Infinity,z:Infinity},max={x:-Infinity,y:-Infinity,z:-Infinity};
    for(const entry of Object.values(compound(root.Regions))){
      const r=compound(entry);
      clean(r.Entities,r.TileEntities,r.PendingBlockTicks,r.PendingFluidTicks);
      const size=vector(r.Size),origin=vector(r.Position);
      for(const axis of ['x','y','z'] as const){
        if(size[axis]<0) origin[axis]+=size[axis]+1;
        size[axis]=Math.abs(size[axis]);
        min[axis]=Math.min(min[axis],origin[axis]);
        max[axis]=Math.max(max[axis],origin[axis]+size[axis]);
      }
      const n=volume(size);
      if((total+=n)>32768)throw Error('Litematic region limit');
      const palette=new Map(list(r.BlockStatePalette).map((v,i)=>[i,state(v)]));
      const width=Math.max(2,Math.ceil(Math.log2(palette.size)));
      const longs=list(r.BlockStates).map(v=>{
        if(typeof v!=='bigint')throw Error('Expected packed long array');
        return BigInt.asUintN(64,v);
      });
      if(longs.length!==Math.ceil(n*width/64))throw Error('Invalid litematic length');
      const mask=(1n<<BigInt(width))-1n;
      for(const part of unpack(size,palette,i=>{
        const offset=i*width,word=Math.floor(offset/64);
        const pair=longs[word]|((longs[word+1]??0n)<<64n);
        return Number((pair>>BigInt(offset%64))&mask);
      },origin))parts.push(part);
    }
    const size={x:max.x-min.x,y:max.y-min.y,z:max.z-min.z};
    volume(size);
    for(const part of parts){part.x-=min.x;part.y-=min.y;part.z-=min.z;}
    return {size,parts};
  }
  if(root.Schematic||root.Width){
    const s=compound(root.Schematic??root);
    if(s.Version!==2&&s.Version!==3)throw Error('Expected Sponge schematic v2 or v3');
    const size={x:integer(s.Width),y:integer(s.Height),z:integer(s.Length)};
    const blocks=s.Version===3?compound(s.Blocks):s;
    inspect(s.Entities,blocks.BlockEntities,s.TileEntities);
    const palette=new Map<number,string>();
    for(const [block,idx] of Object.entries(compound(blocks.Palette))){
      const id=integer(idx);
      if(id<0||palette.has(id))throw Error('Invalid Sponge palette');
      palette.set(id,block);
    }
    const bytes=s.Version===3?blocks.Data:blocks.BlockData;
    if(!Buffer.isBuffer(bytes))throw Error('Expected Sponge byte array');
    let cursor=0;
    const next=()=>{
      let idx=0;
      for(let k=0;k<5;k++){
        const byte=bytes.readUInt8(cursor++);
        idx+=(byte&127)*2**(7*k);
        if(byte<128)return idx;
      }
      throw Error('Invalid Sponge VarInt');
    };
    const parts:Part[]=[];
    if(geometry){
      const n=size.x*size.y*size.z;
      if(Object.values(size).some(d=>d<1||d>256)||n>3000000)throw Error('Catalog extent limit');
      let count=0;
      for(let i=0;i<n;i++){
        const block=palette.get(next());
        if(!block)throw Error('Missing palette index');
        if(/^(minecraft:)?(air|void_air|cave_air)$/.test(block))continue;
        if(++count>600000)throw Error('Catalog density limit');
        geometry.add({x:i%size.x,y:Math.floor(i/(size.x*size.z)),z:Math.floor(i/size.x)%size.z,block});
      }
    }else parts.push(...unpack(size,palette,next));
    if(cursor!==bytes.length)throw Error('Trailing Sponge data');
    return {size,parts};
  }
  const size=vector(root.size);
  volume(size);
  inspect(root.entities);
  const palette=list(root.palette).map(state);
  const parts=list(root.blocks).map(value=>{
    const entry=compound(value);
    if(entry.nbt!==undefined){
      if(!geometry)throw Error('Block entity NBT not supported');
      geometry.payloads++;
    }
    const block=palette[integer(entry.state)];
    if(!block)throw Error('Missing palette index');
    return {...vector(entry.pos),block};
  });
  return {size,parts};
}
