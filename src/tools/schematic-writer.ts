import { gzipSync } from 'node:zlib';
import nbt from 'prismarine-nbt';
import minecraftData from 'minecraft-data';
import { importStructure, type Blueprint } from './blueprint-model.js';

// Sponge v3 uses X, then Z, then Y. Retain the full box, including empty margins.
export function encodeSchematic(design:Blueprint){
  const {x,y,z}=design.size;
  const palette=new Map([['minecraft:air',0]]);
  const indices=new Uint16Array(x*y*z);
  for(const cell of design.cells){
    const name='minecraft:'+cell.block;
    if(!palette.has(name))palette.set(name,palette.size);
    indices[cell.x+x*(cell.z+z*cell.y)]=palette.get(name)!;
  }
  // The NBT library accepts signed bytes; a continuation octet sets bit 7.
  const bytes:number[]=[];
  for(let index of indices){
    while(index>=128){
      bytes.push((index&127)-128);
      index>>>=7;
    }
    bytes.push(index);
  }
  const version=minecraftData('26.4').version.dataVersion;
  if(!version)throw Error('Missing native 26.4 data version');
  const Schematic=nbt.comp({
    Version:nbt.int(3),DataVersion:nbt.int(version),
    Width:nbt.short(x),Height:nbt.short(y),Length:nbt.short(z),
    Offset:nbt.intArray([0,0,0]),
    Blocks:nbt.comp({
      Palette:nbt.comp(Object.fromEntries([...palette].map(([key,id])=>[key,nbt.int(id)]))),
      Data:nbt.byteArray(bytes)
    })
  });
  const data=gzipSync(nbt.writeUncompressed({...nbt.comp({Schematic}),name:''}));
  if(importStructure(data).blueprintId!==design.blueprintId)throw Error('Schematic round trip mismatch');
  return data;
}
