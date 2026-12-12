import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {copyFile, mkdir, mkdtemp, rmdir, symlink, unlink, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const exec = promisify(execFile)
const gate = 'headless-stdio.mjs'
const modules = [gate,'headless-launch.mjs']
const localModules = fileURLToPath(new URL('../../node_modules',import.meta.url))
const marker = 'HEADLESS_STARTUP_SYNTHETIC_SECRET_72E7'
const privateKey = 'MCP_STARTUP_TEST_PRIVATE'

async function fixture(t,{main, sdk=false, directoryEntry=false}={}) {
  const root = await mkdtemp(path.join(os.tmpdir(),'mcp-src startup-'))
  const scripts = path.join(root,'scripts')
  const qa = path.join(scripts,'qa')
  const dist = path.join(root,'dist')
  const files = []
  const dirs = [root]
  const junction = path.join(root,'node_modules')
  let linked=false
  t.after(async () => {
    if (linked) await (process.platform==='win32'?rmdir(junction):unlink(junction))
    for (const file of files.reverse()) await unlink(file)
    for (const dir of dirs.reverse()) await rmdir(dir)
  })
  const dir = async p => {await mkdir(p);dirs.push(p)}
  const write = async (p,value) => {await writeFile(p,value,{flag:'wx'});files.push(p)}
  await dir(scripts)
  await dir(qa)
  for (const name of modules) {
    const p = path.join(qa,name)
    await copyFile(new URL(name,import.meta.url),p)
    files.push(p)
  }
  if (main || directoryEntry) await dir(dist)
  if (main) {
    await write(path.join(dist,'main.js'), main)
    await write(path.join(root,'package.json'),'{"type":"module"}\n')
  }
  if (directoryEntry) await dir(path.join(dist,'main.js'))
  if (sdk) {
    await symlink(localModules,junction,'junction')
    linked=true
  }
  return async (gate,args=[]) => {
    let failed
    try {
      await exec(process.execPath,[path.join(qa,gate),...args],{
        cwd:root, timeout:16000, windowsHide:true, env:{...process.env,[privateKey]:marker}
      })
    } catch(e) {
      failed=e
    }
    assert(failed,'negative fixture unexpectedly passed')
    assert.equal(failed.code,1,'expected a controlled CLI failure, not spawn or timeout')
    assert.equal(failed.stderr,'')
    assert.equal(failed.stdout.includes(marker),false)
    assert.equal(failed.stdout.includes(privateKey),false)
    assert.equal(failed.stdout.includes(root),false)
    assert.equal(failed.stdout.trim().split('\n').length,1)
    const result=JSON.parse(failed.stdout)
    assert.equal(result.gameRunPassed,false)
    assert.equal(result.minecraftServerStarted,false)
    assert.notEqual(result.checkPassed,true)
    return result
  }
}

test('fresh source without node_modules diagnoses missing dist before stdio launch',async t=>{
  const run=await fixture(t)
  const r=await run(gate)
  assert.equal(r.code,'dist-entry-missing')
  assert.equal(r.phase,'entry')
  assert(!('exitCode' in r))
  assert.deepEqual(r.actions.slice(0,2),['npm ci','npm run build'])
})

test('a directory named dist/main.js is invalid rather than missing',async t=>{
  const run=await fixture(t,{directoryEntry:true})
  const r=await run(gate)
  assert.equal(r.code,'dist-entry-invalid')
  assert.equal(r.phase,'entry')
  assert(r.actions.includes('npm run build'))
  assert(!('exitCode' in r))
})

test('an existing entry that exits before initialize is distinguished and stderr is not exposed',async t=>{
  const run=await fixture(t,{sdk:true,main:`
    console.error(${JSON.stringify(marker)})
    process.exit(${JSON.stringify(privateKey)} in process.env ? 63 : 42)
  `})
  const r=await run(gate)
  assert.equal(r.code,'stdio-child-exited')
  assert.equal(r.phase,'initialize')
  assert.equal(r.exitCode,42,'child inherited an unexpected variable or exit code')
})

test('Windows stdio startup diagnostics preserve a numeric Win32 exit wider than one byte',
  {skip:process.platform !== 'win32'}, async t=>{
    const run=await fixture(t,{sdk:true,main:'process.exit(3221225477)\n'})
    const r=await run(gate)
    assert.equal(r.code,'stdio-child-exited')
    assert.equal(r.phase,'initialize')
    assert.equal(r.exitCodePlatform,'win32')
    assert.equal(r.exitCodeSource,'os-child-close')
    assert.equal(r.exitCode,3221225477)
  })

test('a zero exit is not a handshake success',async t=>{
  const run=await fixture(t,{sdk:true,main:'process.exit(0)\n'})
  const r=await run(gate)
  assert.equal(r.code,'stdio-child-exited')
  assert.equal(r.phase,'initialize')
  assert.equal(r.exitCode,0)
})

test('a child exit during tools/list preserves the later exchange phase',async t=>{
  const run=await fixture(t,{sdk:true, main:`
    import {createInterface} from 'node:readline'
    for await (const line of createInterface({input:process.stdin})) {
      const {id,method,params}=JSON.parse(line)
      if(method==='initialize') console.log(JSON.stringify({jsonrpc:'2.0',id,result:{
        protocolVersion:params.protocolVersion,capabilities:{tools:{}},
        serverInfo:{name:'minecraft-server-mcp',version:'2.0.4'}
      }}))
      else if(method==='tools/list') process.exit(43)
    }
  `})
  const r=await run(gate)
  assert.equal(r.code,'stdio-child-exited')
  assert.equal(r.phase,'exchange')
  assert.equal(r.exitCode,43)
})

test('a wrong initialize response is not classified as a missing file or a child exit',async t=>{
  const run=await fixture(t,{sdk:true, main:`
    import {createInterface} from 'node:readline'
    for await (const line of createInterface({input:process.stdin})) {
      const {id}=JSON.parse(line)
      if(id!==undefined) console.log(JSON.stringify({jsonrpc:'2.0',id,result:{
        protocolVersion:'2025-11-25',capabilities:{tools:{}},
        serverInfo:{name:${JSON.stringify(marker)},version:'1'}
      }}))
    }
  `})
  const r=await run(gate)
  assert.equal(r.code,'stdio-initialize-failed')
  assert.equal(r.phase,'initialize')
})
