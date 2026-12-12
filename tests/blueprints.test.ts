import test from 'ava';
import nbt from 'prismarine-nbt';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { importBlueprint } from '../src/tools/blueprint-model.js';
import { decodeStructure } from '../src/tools/structure-reader.js';

const drawing={palette:{A:'stone',B:'minecraft:oak_stairs[facing=north,shape=inner_left]'},layers:[['AB.','A..']]};
test('reflection precedes clockwise rotation, including states and empty margins',t=>{
  const bp=importBlueprint({drawing,mirror:'x',rotate:90});
  t.deepEqual(bp.size,{x:2,y:1,z:3});
  t.deepEqual(bp.cells.map(c=>[c.x,c.z,c.block]),[[1,1,'oak_stairs[facing=east,shape=inner_right]'],[0,2,'stone'],[1,2,'stone']]);
  for(const rotate of [0,90,180,270]){
    const p=importBlueprint({drawing,rotate});
    t.is(p.blocks,3);
    t.true(p.cells.every(c=>c.x>=0&&c.z>=0&&c.x<p.size.x&&c.z<p.size.z));
  }
});
test('source selection, bounds, names, duplicate cells and invalid states fail closed',t=>{
  const p={x:0,y:0,z:0,block:'stone'};
  const bad=[{},{file:'../a.nbt'},{file:'CON.json'},{parts:[p,p]},{parts:[p],drawing},
    {drawing:{...drawing,layers:[['AB','A']]}},{parts:[{...p,y:128}]},
    ...['air','command_block','stone\nsay x','stone[bad=1]','oak_stairs[facing=up]','foo:stone','unknown_material','tnt'].map(block=>({parts:[{...p,block}]}))];
  for(const input of bad)t.throws(()=>importBlueprint(input));
});
test('built-in project layouts can be imported including logic and furnished suites',t=>{
  for(const preset of ['manor','suite','logic','lock','marquee','interior','cottage']){
    const bp=importBlueprint({project:{preset},mirror:'z',rotate:270});
    t.is(bp.layers.reduce((n,k)=>n+k,0),bp.blocks);
  }
});
const encode=(value:Record<string,unknown>)=>nbt.writeUncompressed({name:'',type:'compound',value:value as nbt.Compound['value']});
const dimensions={Width:nbt.short(2),Height:nbt.short(1),Length:nbt.short(1)};
const Palette=nbt.comp({'minecraft:stone':nbt.int(129),'minecraft:air':nbt.int(0)});
test('Sponge v2/v3 raw and gzip, VarInts, no truncated or extra bytes',t=>{
  const Data=nbt.byteArray([-127,1,0]);
  const v2={Version:nbt.int(2),...dimensions,Palette,BlockData:Data};
  const v3=encode({Schematic:nbt.comp({Version:nbt.int(3),...dimensions,Blocks:nbt.comp({Palette,Data})})});
  const raw=encode(v2);
  t.deepEqual(decodeStructure(raw),decodeStructure(gzipSync(v3)));
  t.is(decodeStructure(raw).parts[0].block,'minecraft:stone');
  for(const bytes of [raw.subarray(0,-1),Buffer.concat([raw,Buffer.alloc(1)]),
    encode({...v2,BlockData:nbt.byteArray([0,0,0])}),encode({...v2,BlockData:nbt.byteArray([1,0])})])
    t.throws(()=>decodeStructure(bytes));
});
test('Java palette, actual gzipped file import and resumable ID',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mcp-bp-'));
  try{
    const v=encode({
      size:nbt.list(nbt.int([1,1,1])),
      palette:nbt.list(nbt.comp([{Name:nbt.string('minecraft:stone')}])),
      blocks:nbt.list(nbt.comp([{pos:nbt.list(nbt.int([0,0,0])),state:nbt.int(0)}]))
    });
    writeFileSync(join(dir,'小屋.nbt'),gzipSync(v));
    const bp=importBlueprint({file:'小屋.nbt'},dir);
    t.is(bp.blueprintId,importBlueprint({parts:[{x:0,y:0,z:0,block:'stone'}]}).blueprintId);
    t.throws(()=>importBlueprint({file:'小屋.nbt'}));
  }finally{rmSync(dir,{recursive:true});}
});
test('Litematica multiple regions, negative extents, packed states crossing a signed long',t=>{
  const vec=(x:number,y:number,z:number)=>nbt.comp({x:nbt.int(x),y:nbt.int(y),z:nbt.int(z)});
  const palette=['air','stone','dirt','glass','bricks'].map(Name=>({Name:nbt.string('minecraft:'+Name)}));
  const common={BlockStatePalette:nbt.list(nbt.comp(palette))};
  const data=encode({Regions:nbt.comp({
    A:nbt.comp({...common,Position:vec(21,0,0),Size:vec(-22,1,1),BlockStates:nbt.longArray([-9223372036854775807n,1n])}),
    B:nbt.comp({...common,Position:vec(23,0,0),Size:vec(1,1,1),BlockStates:nbt.longArray([4n])})
  })});
  const result=decodeStructure(data);
  t.is(result.size.x,24);
  t.deepEqual(result.parts.filter(p=>p.block!=='minecraft:air').map(p=>[p.x,p.block]),
    [[0,'minecraft:stone'],[21,'minecraft:glass'],[23,'minecraft:bricks']]);
});
