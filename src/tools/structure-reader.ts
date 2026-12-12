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

export function decodeStructure(input:Buffer){
  const root=readRoot(input);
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
    clean(s.Entities,blocks.BlockEntities,s.TileEntities);
    const palette=new Map<number,string>();
    for(const [block,idx] of Object.entries(compound(blocks.Palette))){
      const id=integer(idx);
      if(id<0||palette.has(id))throw Error('Invalid Sponge palette');
      palette.set(id,block);
    }
    const bytes=s.Version===3?blocks.Data:blocks.BlockData;
    if(!Buffer.isBuffer(bytes))throw Error('Expected Sponge byte array');
    let cursor=0;
    const parts=unpack(size,palette,()=>{
      let idx=0;
      for(let k=0;k<5;k++){
        const byte=bytes.readUInt8(cursor++);
        idx+=(byte&127)*2**(7*k);
        if(byte<128)return idx;
      }
      throw Error('Invalid Sponge VarInt');
    });
    if(cursor!==bytes.length)throw Error('Trailing Sponge data');
    return {size,parts};
  }
  const size=vector(root.size);
  volume(size);
  clean(root.entities);
  const palette=list(root.palette).map(state);
  const parts=list(root.blocks).map(value=>{
    const entry=compound(value);
    if(entry.nbt!==undefined)throw Error('Block entity NBT not supported');
    const block=palette[integer(entry.state)];
    if(!block)throw Error('Missing palette index');
    return {...vector(entry.pos),block};
  });
  return {size,parts};
}
