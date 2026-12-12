import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {incompleteCursor,offlinePosition,runHeadless} from './headless-stdio.mjs'

const response=(v,isError=false)=>({isError,content:[{type:'text',text:typeof v==='string'?v:JSON.stringify(v)}]})
test('disconnected must be a tool error, not an empty successful result',()=>{
  assert.throws(()=>offlinePosition(response('No chat messages found')))
  assert.throws(()=>offlinePosition(response('Fixture session ended; reconnect disabled')))
  assert.equal(offlinePosition(response('Fixture session ended; reconnect disabled',true)),'tool-error:disconnected')
})
test('old observed receipt, wrong cursor and completed absence cannot satisfy a new finish',()=>{
  const cursor=randomUUID()
  const base={schema:'reply-window/1',cursor,status:'incomplete',complete:false,reason:'unknown-or-expired-cursor'}
  assert.deepEqual(incompleteCursor(response(base),cursor),base)
  for(const stale of [{...base,status:'observed',complete:true},{...base,status:'not-observed',complete:true},
    {...base,cursor:randomUUID()}]){
    assert.throws(()=>incompleteCursor(response(stale),cursor))
  }
})
test('real stdio discovers both protocol surfaces and never passes the game run',async()=>{
  const r=await runHeadless()
  assert.deepEqual(r.sessions.map(s=>s.negotiated),['2025-06-18','2025-11-25'])
  assert.equal(r.gameRunPassed,false)
  assert.equal(r.childrenExited,true)
  assert.equal(r.guardClosed,true)
  assert.equal(r.priorClientCursorRejected,true)
})
