import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import net from 'node:net'
import {createInterface} from 'node:readline'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {HeadlessFailure,headlessChildEnv,headlessFailure,requireHeadlessEntry} from './headless-launch.mjs'

const entry=fileURLToPath(new URL('../../dist/main.js',import.meta.url))
const text=v=>{
  assert.equal(v.content?.length,1)
  assert.equal(v.content[0].type,'text')
  return v.content[0].text
}
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s)

export function stableInputs(tools){
  assert(tools.some(tool=>tool.name==='measure-position'))
  assert(!tools.some(tool=>tool.name.startsWith('oo-')))
  const position=tools.find(t=>t.name==='get-position')?.inputSchema
  const chat=tools.find(t=>t.name==='read-chat')?.inputSchema
  assert.equal(position?.type,'object')
  assert.deepEqual(Object.keys(position.properties??{}),[])
  assert.deepEqual(position.required??[],[])
  assert.equal(chat?.type,'object')
  assert.deepEqual(chat.required??[],[])
  assert.equal(chat.properties.count.type,'number')
  const arms=chat.properties.observation.anyOf??chat.properties.observation.oneOf
  assert.equal(arms.length,2)
  const byOp=op=>arms.find(a=>a.properties.op.const===op||a.properties.op.enum?.[0]===op)
  const open=byOp('open'),finish=byOp('finish')
  assert.deepEqual(Object.keys(open.properties).sort(),['durationMs','op','text'])
  assert.deepEqual(open.required.slice().sort(),['durationMs','op','text'])
  assert.equal(open.additionalProperties,false)
  const {minimum,maximum,type}=open.properties.durationMs
  assert.deepEqual({minimum,maximum,type},{minimum:100,maximum:10000,type:'integer'})
  assert.equal(open.properties.text.type,'string')
  assert.equal(open.properties.text.maxLength,512)
  assert.deepEqual(Object.keys(finish.properties).sort(),['cursor','op'])
  assert.deepEqual(finish.required.slice().sort(),['cursor','op'])
  assert.equal(finish.additionalProperties,false)
  const cursor=finish.properties.cursor
  assert.equal(cursor.type,'string')
  assert(cursor.format==='uuid'||(cursor.pattern&&new RegExp(cursor.pattern).test('546bd8ea-b7b4-488c-8a11-9d6aaa717fa1')&&!new RegExp(cursor.pattern).test('not-a-uuid')))
  return {getPosition:'empty-object',readChat:['history','open:exact-literal+100..10000ms','finish:uuid']}
}

export function offlinePosition(result){
  assert.equal(result.isError,true)
  assert.equal(text(result),'Fixture session ended; reconnect disabled')
  return 'tool-error:disconnected'
}

export function incompleteCursor(result,cursor){
  assert.notEqual(result.isError,true)
  const payload=JSON.parse(text(result))
  assert.deepEqual(payload,{schema:'reply-window/1',cursor,status:'incomplete',complete:false,reason:'unknown-or-expired-cursor'})
  return payload
}

function rawClient(port,portable){
  const env=headlessChildEnv({...portable?.env,MCP_ENABLE_REPLY_WINDOW:'1'})
  let proc
  try {
    proc=spawn(portable?.command??process.execPath,[portable?.entry??entry,'--host','127.0.0.1','--port',String(port),
      '--version','26.3','--username','HeadlessGate','--auth','offline'],{cwd:portable?.cwd,env,windowsHide:true,stdio:['pipe','pipe','ignore']})
  } catch {throw new HeadlessFailure('stdio-spawn-failed','spawn')}
  const exit=new Promise(resolve=>{proc.once('close',(code,signal)=>resolve({code,signal}));proc.once('error',()=>resolve({code:null,signal:'spawn-error'}))})
  proc.stdin.on('error',()=>{})
  const calls=new Map();let serial=0,bad,initialized=false,closing=false
  const phase=()=>initialized?'exchange':'initialize'
  const markInitialized=()=>{initialized=true}
  const lines=createInterface({input:proc.stdout,crlfDelay:Infinity})
  function rejectAll(err){bad??=err;for(const signal of calls.values())signal.reject(bad);calls.clear()}
  lines.on('line',line=>{
    try{
      const v=JSON.parse(line);assert.equal(v.jsonrpc,'2.0')
      assert(calls.has(v.id),'unexpected or duplicate response id')
      const waiter=calls.get(v.id)
      assert.equal(Number(Object.hasOwn(v,'result'))+Number(Object.hasOwn(v,'error')),1)
      calls.delete(v.id)
      waiter.resolve(v)
    }catch{rejectAll(new HeadlessFailure(initialized?'qa-check-failed':'stdio-initialize-failed',phase()))}
  })
  exit.then(({code,signal})=>{
    if(signal==='spawn-error')rejectAll(new HeadlessFailure('stdio-spawn-failed','spawn'))
    else if(!closing||calls.size)rejectAll(new HeadlessFailure('stdio-child-exited',phase(),code))
  })
  function send(v){if(bad)throw bad;proc.stdin.write(JSON.stringify({jsonrpc:'2.0',...v})+'\n')}
  async function request(method,params){
    if(bad)throw bad
    const id=++serial
    let timer
    return await new Promise((resolve,reject)=>{
      calls.set(id,{resolve,reject})
      timer=setTimeout(()=>{rejectAll(new HeadlessFailure('stdio-timeout',phase()))},12000)
      try{send({id,method,params})}catch(e){rejectAll(e)}
    }).finally(()=>clearTimeout(timer))
  }
  async function close(){
    closing=true
    proc.stdin.end()
    const finished=ms=>{
      const timer=new AbortController()
      return Promise.race([exit,sleep(ms,null,{signal:timer.signal}).catch(()=>null)]).finally(()=>timer.abort())
    }
    const ended=await finished(4000)
    if(!ended){proc.kill();await finished(3000);throw new HeadlessFailure('stdio-shutdown-failed','shutdown')}
    if(bad)throw bad
    if(ended.code!==0||ended.signal!==null)throw new HeadlessFailure('stdio-shutdown-failed','shutdown',ended.code)
  }
  return {request,send,close,markInitialized}
}

async function testSession(profile,port,old,readAttempts,beforeLaunch,portable){
  if(beforeLaunch)await beforeLaunch()
  const c=rawClient(port,portable), want=profile
  const rpc=async(method,params)=>{
    const msg=await c.request(method,params);assert.equal(Object.hasOwn(msg,'error'),false)
    return msg.result
  }
  const call=(name,args)=>rpc('tools/call',{name,arguments:args})
  let failed=false
  try{
    let hello
    try{
      hello=await rpc('initialize',{protocolVersion:want,capabilities:{},
        clientInfo:{name:'headless-offline-gate',version:'1'}})
      if(portable)assert.equal(hello.serverInfo.version,portable.version)
      assert.equal(hello.protocolVersion,want);assert.equal(hello.serverInfo.name,'minecraft-server-mcp')
    }catch(e){throw e instanceof HeadlessFailure?e:new HeadlessFailure('stdio-initialize-failed','initialize')}
    c.markInitialized()
    c.send({method:'notifications/initialized'})
    const catalog=await rpc('tools/list',{})
    let schemas
    try{schemas=stableInputs(catalog.tools)}
    catch{throw new HeadlessFailure('catalog-incompatible','catalog')}
    let pos
    for(let i=0;i<20;i++){
      pos=await call('get-position',{})
      assert.equal(pos.isError,true)
      if(text(pos)==='Fixture session ended; reconnect disabled')break
      await sleep(75)
    }
    const disconnected=offlinePosition(pos), count=readAttempts()
    const history=await call('read-chat',{count:1})
    offlinePosition(history)
    const open=await call('read-chat',{observation:{op:'open',text:'fixture-only literal',durationMs:100}})
    offlinePosition(open)
    const fail=await c.request('tools/call',{name:'read-chat',arguments:{observation:{op:'finish',cursor:'not-a-uuid'}}})
    assert(fail.error?.code===-32602||(fail.result?.isError===true&&/invalid|uuid/i.test(text(fail.result))),
      'malformed finish cursor did not fail input validation')
    const first=incompleteCursor(await call('read-chat',{observation:{op:'finish',cursor:old}}),old)
    const next=randomUUID();assert.notEqual(next,old)
    const last=incompleteCursor(await call('read-chat',{observation:{op:'finish',cursor:next}}),next)
    assert.notEqual(first.cursor,last.cursor)
    assert.equal(readAttempts(),count,'a disconnected request retried the game connection')
    return {cursor:last.cursor,proof:{requested:profile,negotiated:hello.protocolVersion,schemas,disconnected,
      historyRejected:true,observationOpenRejected:true,invalidCursorRejected:true,previousCursorIncomplete:true,newCursorIncomplete:true}}
  }catch(e){failed=true;throw e}
  finally{
    try{await c.close()}catch(e){if(!failed)throw e}
  }
}

export async function runHeadless(priorFile,beforeLaunch,portable){
  await requireHeadlessEntry(portable?.entry??entry)
  let prior=randomUUID()
  if(priorFile){
    const historical=JSON.parse(await readFile(priorFile,'utf8')).valid
    assert.equal(historical?.schema,'reply-window/1')
    assert.equal(historical.status,'observed');assert.equal(historical.complete,true)
    assert(uuid(historical.cursor));prior=historical.cursor
  }
  // Own a rejecting TCP guard, not a Minecraft listener. No game bytes are sent.
  let attempts=0
  const guard=net.createServer({pauseOnConnect:true},s=>{attempts++;s.destroy()})
  guard.listen(0,'127.0.0.1');await once(guard,'listening')
  let report
  try{
    const port=guard.address().port
    const a=await testSession('2025-06-18',port,prior,()=>attempts,beforeLaunch,portable)
    const b=await testSession('2025-11-25',port,a.cursor,()=>attempts,beforeLaunch,portable)
    assert.equal(attempts,2,'expected exactly one refused connection per stdio process')
    report={schema:'headless-stdio/1',status:'compatible',transport:'stdio',minecraftServerStarted:false,gameRunPassed:false,
      historicalObservedReceipt:!!priorFile,priorClientCursorRejected:true,tcpAttempts:attempts,
      sessions:[a.proof,b.proof],childrenExited:true}
  }finally{await new Promise((resolve,reject)=>guard.close(e=>e?reject(e):resolve()))}
  return {...report,guardClosed:true}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2)
  try{
    if(!(args.length===0||(args.length===2&&args[0]==='--prior-receipt')))throw new HeadlessFailure('invalid-arguments','arguments')
    console.log(JSON.stringify(await runHeadless(args[1])))
  }catch(e){console.log(JSON.stringify({schema:'headless-stdio/1',status:'failed',minecraftServerStarted:false,gameRunPassed:false,...headlessFailure(e)}));process.exitCode=1}
}
