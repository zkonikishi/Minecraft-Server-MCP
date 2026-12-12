'use strict'
// Maintainer-side disposable fixture. The release client runs with only System32 on PATH.
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const { createHash } = require('node:crypto')
const readline = require('node:readline')
const { spawn, spawnSync } = require('node:child_process')
const assert = require('node:assert/strict')
const { artifact, hosts, player, hash, checkHashes, ready, loginBlock, block, pass } = require('./gates.cjs')

const [platform, zip, source, evidenceParent, java] = process.argv.slice(2)
if (process.platform !== 'win32' || process.arch !== 'x64' || !Object.hasOwn(hosts, platform) ||
    ![zip, source, evidenceParent, java].every(s => s && path.isAbsolute(s))) {
  throw Error('Usage (Windows x64): node live.cjs Paper|Folia ABS_RELEASE_ZIP ABS_TRUSTED_FIXTURE_DIR ABS_EXISTING_EVIDENCE_DIR ABS_JAVA_EXE')
}
const run = fs.mkdtempSync(path.join(evidenceParent, 'portable-' + platform.toLowerCase() + '-'))
const host = path.join(run, 'host'), extract = path.join(run, '干净 解压'), profile = path.join(run, 'profile')
const temp = path.join(run, 'temp'), sys = path.join(process.env.SystemRoot, 'System32')
const start = Date.now()
const r = { runId: path.basename(run), startedUtc: new Date(start).toISOString(), platform, build: hosts[platform].build,
  version: artifact.version, releaseCommit: artifact.commit, account: 'non-OP whitelisted offline fixture',
  clientForced: false, hostForced: false, passed: false }
let server, client, port, phase = 'preflight', serverLog = '', clientLog = '', seq = 0, malformed = 0
const pending = new Map()
const sleep = ms => new Promise(res => setTimeout(res, ms))
async function until(fn, ms, label) {
  const end = Date.now() + ms
  do { const value = fn(); if (value) return value; await sleep(200) } while (Date.now() < end)
  throw Error('Timeout: ' + label)
}
function exec(exe, args, opts = {}) {
  return spawnSync(exe, args, { windowsHide: true, encoding: 'utf8', timeout: 120000, ...opts })
}
async function allocatePort() {
  const s = net.createServer()
  return new Promise((res, rej) => { s.once('error', rej); s.listen(0, '127.0.0.1', () => {
    const n = s.address().port; s.close(() => res(n))
  }) })
}
async function released(n) {
  return new Promise(res => {
    const c = net.createConnection({ host: '127.0.0.1', port: n })
    c.once('connect', () => { c.destroy(); res(false) })
    c.once('error', err => res(err.code === 'ECONNREFUSED'))
    c.setTimeout(2000, () => { c.destroy(); res(false) })
  })
}
function ownedListeners() {
  const ps = path.join(sys, 'WindowsPowerShell/v1.0/powershell.exe')
  const q = exec(ps, ['-NoProfile', '-NonInteractive', '-Command',
    '(Get-NetTCPConnection -State Listen -LocalPort ' + port + ' -ErrorAction Stop | Where-Object OwningProcess -eq ' + server.pid + ').LocalAddress'],
    { timeout: 20000 })
  assert.equal(q.status, 0, 'could not verify listener ownership')
  return q.stdout.trim().split(/\s+/).filter(Boolean).map(address => ({ address }))
}
function rpc(method, params) {
  const id = ++seq
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error('No reply: ' + method)) }, 15000)
    pending.set(id, { resolve, reject, timer })
    client.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, id, params }) + '\n')
  })
}
async function tool(name) {
  const v = await rpc('tools/call', { name, arguments: {} })
  assert(!v.isError && typeof v.content?.[0]?.text === 'string', 'failed: ' + name)
  return v.content[0].text
}
function launch(exe, args, opts) {
  const c = spawn(exe, args, { ...opts, windowsHide: true, stdio: 'pipe' })
  c.once('error', e => { c.launchError = e.message })
  c.stdin.on('error', () => {}) // cleanup checks process exit separately
  return c
}
function exited(c) { return c.launchError || c.exitCode !== null || c.signalCode !== null }
async function finish(c, key, ms, close) {
  if (!c) return
  if (!exited(c)) {
    close()
    try { await until(() => exited(c), ms, key + ' exit') }
    catch { r[key + 'Forced'] = true; c.kill(); await until(() => exited(c), 5000, key + ' forced exit') }
  }
  r[key + 'Exit'] = c.exitCode
}

async function check() {
  for (const dir of [host, extract, profile, temp]) fs.mkdirSync(dir)
  const jar = path.join(host, 'server.jar')
  fs.copyFileSync(path.join(source, 'server.jar'), jar)
  const archive = path.join(run, 'verified.zip')
  fs.copyFileSync(zip, archive)
  r.artifactSHA256 = await hash(archive); r.serverSHA256 = await hash(jar)
  checkHashes(r.artifactSHA256, r.serverSHA256, platform)
  assert.equal(exec(path.join(sys, 'tar.exe'), ['-xf', archive, '-C', extract]).status, 0, 'ZIP extraction failed')
  const eula = fs.readFileSync(path.join(source, 'eula.txt'), 'utf8')
  assert(/^eula=true\s*$/m.test(eula), 'owner-provided accepted test fixture required')
  fs.writeFileSync(path.join(host, 'eula.txt'), eula)
  for (const n of ['cache','libraries','versions']) {
    const c = exec(path.join(sys, 'robocopy.exe'), [path.join(source,n), path.join(host,n),
      '/E','/XJ','/MT:8','/R:1','/W:1','/NFL','/NDL','/NJH','/NJS','/NP'])
    assert(c.status !== null && c.status < 8, 'fixture cache copy failed: ' + n)
  }
  port = await allocatePort()
  const raw = createHash('md5').update('OfflinePlayer:' + player).digest()
  raw[6] = (raw[6] & 15) | 48; raw[8] = (raw[8] & 63) | 128
  const hex = raw.toString('hex'), uuid = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
  const flat = { biome:'minecraft:plains',layers:[{block:'minecraft:bedrock',height:1},{block:'minecraft:dirt',height:2},{block:'minecraft:grass_block',height:1}] }
  const props = ['server-ip=127.0.0.1','server-port='+port,'online-mode=false','enforce-secure-profile=false','white-list=true',
    'enforce-whitelist=true','enable-query=false','enable-rcon=false','management-server-enabled=false','max-players=8',
    'view-distance=3','simulation-distance=3','level-type=minecraft:flat','generator-settings='+JSON.stringify(flat),
    'difficulty=peaceful','gamemode=survival','spawn-protection=0','generate-structures=false','level-seed=42']
  fs.writeFileSync(path.join(host,'server.properties'),props.join('\n')+'\n',{flag:'wx'})
  fs.writeFileSync(path.join(host,'whitelist.json'),JSON.stringify([{name:player,uuid}]))
  fs.writeFileSync(path.join(host,'ops.json'),'[]')
  phase = 'host-ready'
  server = launch(java,['-Xms256M','-Xmx1200M','-jar','server.jar','--nogui'],{cwd:host})
  for(const stream of [server.stdout,server.stderr]) stream.on('data',d=>{serverLog=(serverLog+d.toString()).slice(-500000)})
  await until(()=>{if(exited(server)) throw Error('server stopped');return serverLog.includes('Done (')},180000,'server start')
  assert(ready(serverLog,platform,ownedListeners()), 'wrong build, incomplete startup or listener not exclusively loopback')
  r.loopbackListenerOwned = true

  const root = path.join(extract,artifact.name), cfg=JSON.parse(fs.readFileSync(path.join(root,'mcp-config.example.json'))).mcpServers['minecraft-server']
  const bin = path.join(root,'runtime/node.exe'), entry=path.join(root,'app/dist/main.js')
  assert(cfg.command.endsWith('/runtime/node.exe') && cfg.args[0].endsWith('/app/dist/main.js'))
  const args = [entry,...cfg.args.slice(1)]
  for(const [k,v] of [['--host','127.0.0.1'],['--port',String(port)],['--username',player]]) {
    const i=args.indexOf(k); assert(i>0 && args.lastIndexOf(k)===i); args[i+1]=v
  }
  const env={SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec,PATH:sys,USERPROFILE:profile,APPDATA:profile,LOCALAPPDATA:profile,TEMP:temp,TMP:temp}
  for(const cmd of ['node','npm','git']) assert.equal(exec(path.join(sys,'where.exe'),[cmd],{cwd:profile,env}).status,1)
  r.systemNodeNpmGit = false
  phase = 'handshake'
  client = launch(bin,args,{cwd:profile,env})
  client.stderr.on('data',d=>{clientLog=(clientLog+d.toString()).slice(-60000)})
  readline.createInterface({input:client.stdout}).on('line',line=>{
    let v;try{v=JSON.parse(line)}catch{malformed++;return}
    const task=pending.get(v.id); if(!task)return
    clearTimeout(task.timer);pending.delete(v.id)
    v.error?task.reject(Error('RPC error')):task.resolve(v.result)
  })
  const init=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'portable-qa',version:'1'}})
  assert.equal(init.serverInfo.version,artifact.version)
  client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n')
  r.tools=(await rpc('tools/list',{})).tools.length;assert.equal(r.tools,artifact.tools)
  phase='spawn'
  await until(()=>{if(exited(client)||exited(server))throw Error('session ended');return clientLog.includes('Bot spawned in world') && loginBlock(serverLog)},60000,'spawn + server login')
  await sleep(1600)
  phase='observation'
  const state=JSON.parse(await tool('get-player-state'))
  assert.equal(state.connection.clientVersion,artifact.mc);assert.equal(state.gameMode,'survival');assert(state.health>0 && Number.isFinite(state.health))
  r.clientVersion=state.connection.clientVersion;r.gameMode=state.gameMode;r.health=state.health
  r.clientBlock=block(await tool('get-position'));r.serverLoginBlock=loginBlock(serverLog)
  assert.deepEqual(r.clientBlock,r.serverLoginBlock,'stationary player block differs from server login position')
  assert.equal(malformed,0,'non-JSON MCP stdout')
  r.observationsComplete=true
}
;(async()=>{
  try{await check()}catch(e){r.failure=String(e.message).slice(0,500);r.failedAt=phase}
  try{await finish(client,'client',7000,()=>client.stdin.end())}catch(e){r.failure??=e.message}
  try{await finish(server,'host',50000,()=>server.stdin.write('stop\n'))}catch(e){r.failure??=e.message}
  r.portReleased=port?await released(port):null;r.passed=pass(r);r.endUtc=new Date().toISOString()
  const dest=path.join(run,'receipt.json')
  fs.writeFileSync(dest+'.tmp',JSON.stringify(r,null,2),{flag:'wx'});fs.renameSync(dest+'.tmp',dest)
  console.log(dest);console.log(JSON.stringify(r));if(!r.passed)process.exitCode=1
})().catch(e=>{console.error(e.message);process.exitCode=1})
