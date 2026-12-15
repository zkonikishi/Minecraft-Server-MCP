import test from 'ava';
import { importBlueprint,importStructure } from '../src/tools/blueprint-model.js';
import { encodeSchematic } from '../src/tools/schematic-writer.js';

test('WorldEdit export preserves empty edges, reflected stairs, wire sides and axes', t=>{
  const bp=importBlueprint({rotate:90,mirror:'x',drawing:{
    palette:{
      S:'oak_stairs[facing=east,shape=inner_left]',L:'spruce_log[axis=z]',
      W:'redstone_wire[north=side,east=up]',R:'rail[shape=north_east]'
    },
    layers:[['S.L.','WR..','....'],['....','....','....']]
  }});
  const out=importStructure(encodeSchematic(bp));
  t.deepEqual(out,bp);
  t.deepEqual(out.size,{x:3,y:2,z:4});
  const blocks=out.cells.map(c=>c.block);
  t.true(blocks.includes('oak_stairs[facing=north,shape=inner_right]'));
  t.true(blocks.includes('spruce_log[axis=x]'));
  t.true(blocks.includes('redstone_wire[east=side,north=up]'));
  t.true(blocks.includes('rail[shape=north_east]'));
});

test('Sponge palette indexes beyond 127 survive signed-byte encoding', t=>{
  const woods=['oak','birch','spruce','jungle','acacia','dark_oak','cherry','mangrove'];
  const parts=Array.from({length:256},(_,i)=>({
    x:i%16,y:0,z:Math.floor(i/16),
    block:woods[Math.floor(i/32)]+'_sign[rotation='+(i%16)+',waterlogged='+(i%32>=16)+']'
  }));
  const bp=importBlueprint({parts});
  t.is(new Set(bp.cells.map(c=>c.block)).size,256);
  t.deepEqual(importStructure(encodeSchematic(bp)),bp);
});

test('maximum air volume with sparse blocks does not trim the bounding box', t=>{
  const bp=importBlueprint({parts:[{x:0,y:0,z:0,block:'glass'},{x:127,y:1,z:127,block:'stone'}]});
  t.deepEqual(importStructure(encodeSchematic(bp)),bp);
});

test('refuse mismatched IDs instead of returning a different schematic', t=>{
  const bp=importBlueprint({parts:[{x:0,y:0,z:0,block:'stone'}]});
  t.throws(()=>encodeSchematic({...bp,blueprintId:'0'.repeat(64)}),{message:/round trip/});
});
