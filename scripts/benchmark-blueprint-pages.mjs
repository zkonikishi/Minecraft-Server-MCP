// Compare identical outputs on the same in-memory blueprint; not a network or FPS benchmark.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { importBlueprint } from '../dist/tools/blueprint-model.js'
import { pageCells } from '../dist/tools/blueprint-tools.js'
import { tiles } from '../dist/tools/fabrication-model.js'

const bp = importBlueprint({drawing:{palette:{A:'oak_planks'}, layers:Array.from({length:8},()=>Array(32).fill('A'.repeat(32)))}})
// The original read-blueprint selection in 3.1.0 filtered the entire cell list.
function baseline (bp, layer, offset) {
  const parts=bp.cells.filter(p=>layer===undefined||p.y===layer)
  return {total:parts.length,next:offset+64<parts.length?offset+64:null,
    parts:parts.slice(offset,offset+64).map(({x,y,z,block})=>({x,y,z,block}))}
}
const pages=[]
for (let layer=0;layer<8;layer++) for(let offset=0;offset<1024;offset+=64) pages.push([layer,offset])
for(const [y,start] of pages) assert.deepEqual(pageCells(bp,y,start),baseline(bp,y,start))
function measure (f) {
  let checksum=0
  const t=performance.now()
  for (let repeat=0;repeat<4;repeat++) for(const [y,start] of pages){
    const out=f(bp,y,start)
    checksum+=out.parts.length+out.parts[63].z
  }
  return [performance.now()-t,checksum]
}
const before=[],after=[]
measure(baseline);measure(pageCells)
for (let i=0;i<11;i++) {
  const [a,b]=i%2?[measure(baseline),measure(pageCells)]:[measure(pageCells),measure(baseline)].reverse()
  assert.equal(a[1],b[1])
  before.push(a[0]);after.push(b[0])
}
const median=v=>v.sort((a,b)=>a-b)[5]
const summary=tiles(bp,{blueprintId:bp.blueprintId,span:16})
console.log(JSON.stringify({node:process.version,cells:bp.blocks,pagesPerRound:pages.length*4,rounds:11,
  medianMs:{filter:median(before),indexed:median(after)},identicalPages:pages.length,
  geometryBytes:Buffer.byteLength(JSON.stringify(bp.cells.map(({x,y,z,block})=>({x,y,z,block})))),
  tileOverviewBytes:Buffer.byteLength(JSON.stringify(summary))},null,2))
