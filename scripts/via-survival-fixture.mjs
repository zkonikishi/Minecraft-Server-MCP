import nbt from 'prismarine-nbt'
import protocol from 'minecraft-protocol'
import { gzipSync } from 'node:zlib'
// Uses only a new flat world, a local whitelist and pre-existing pinned jars.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { candidateClient } from './portable-qa/candidate.mjs'
import { duration, progressWriter } from './qa/soak.mjs'
import { generate } from '../tools/project-pack.mjs'
import { runSurvival } from './via-survival.mjs'

const [source, output, mode, subset, portableDir] = process.argv.slice(2)
const soakMs = duration(process.env.MCP_QA_SOAK_HOURS, mode)
const proxy = mode === 'via-proxy'
const native = mode === 'native'
assert.ok(source && output && (native || proxy || mode === 'via-plugin'),
  'Usage: node scripts/via-survival-fixture.mjs <fixtures> <output> native|via-plugin|via-proxy [versions] [extracted-candidate]')
const backendVersion = process.env.MCP_QA_BACKEND ?? '26.4'
const patch = backendVersion === '26.4.1'
assert.ok(backendVersion === '26.4' || (patch && !native), 'Via fixture requires a supported backend; native fixtures use 26.4')
const supported = native ? ['26.4'] : patch
  ? ['via-auto', '26.4', '26.3', ...(proxy ? ['26.2', '26.1', '1.21.11', '1.20.6'] : ['1.21.11', '1.20.6', '1.8.9'])]
  : proxy ? ['via-auto', '26.2', '1.21.11', '26.4.1'] : ['via-auto', '26.2', '1.21.11', '1.8.9', '26.4', '26.4.1']
const extended = ['1.21.11', '1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.6', '1.21.4', '26.1']
const allowed = native ? supported : [...supported, ...extended, '26.2', '26.3', '26.4', '26.4.1']
const clients = subset ? subset.split(',') : supported
assert.ok(clients.every(v => allowed.includes(v)) && new Set(clients).size === clients.length)
const proxyBuild = process.env.MCP_QA_VIAPROXY_BUILD ?? '3.5.1'
if (proxy) assert.ok(['3.5.1', '50510545040'].includes(proxyBuild), 'Unknown ViaProxy fixture')
const upstreamFix = proxyBuild === '50510545040'
const adapter = proxy && patch && process.env.MCP_QA_PLAIN_VIAPROXY !== '1' &&
  clients.some(v => v === '1.20.6' || v === '1.21.11')
let adapterDigest
const paper = resolve(source, patch ? 'paper2641' : 'paper264')
const dir = mkdtempSync(join(resolve(output), mode + '-survival-'))
console.log('Fixture:', dir)
const portable = portableDir ? candidateClient(portableDir, dir) : undefined
const blueprints = join(dir, 'blueprints')
let packId
const machines = {}
if (native) {
  mkdirSync(blueprints)
  const schematic = nbt.comp({
    Version: nbt.int(3), Width: nbt.short(2), Height: nbt.short(2), Length: nbt.short(1),
    Blocks: nbt.comp({
      Palette: nbt.comp({ 'minecraft:air': nbt.int(0), 'minecraft:spruce_planks': nbt.int(1), 'minecraft:glass': nbt.int(2) }),
      Data: nbt.byteArray([1, 1, 2, 0])
    })
  })
  const states = ['air','spruce_planks','glass'].map(name=>({ Name: nbt.string('minecraft:'+name) }))
  const vector = (x,y,z)=>nbt.comp({ x:nbt.int(x), y:nbt.int(y), z:nbt.int(z) })
  const region = nbt.comp({
    Position: vector(0,0,0), Size: vector(2,2,1), BlockStatePalette: nbt.list(nbt.comp(states)), BlockStates: nbt.longArray([37n])
  })
  const structure = nbt.comp({
    size: nbt.list(nbt.int([2,2,1])), palette: nbt.list(nbt.comp(states)),
    blocks: nbt.list(nbt.comp([[0,0,1],[1,0,1],[0,1,2]].map(([x,y,id])=>({ pos:nbt.list(nbt.int([x,y,0])), state:nbt.int(id) }))))
  })
  writeFileSync(join(blueprints,'sample.nbt'), gzipSync(nbt.writeUncompressed(structure)))
  writeFileSync(join(blueprints,'sample.litematic'), gzipSync(nbt.writeUncompressed(nbt.comp({ Regions:nbt.comp({ Main: region }) }))))
  const sourceFile = join(blueprints, 'sample.schem')
  writeFileSync(sourceFile, gzipSync(nbt.writeUncompressed(nbt.comp({ Schematic: schematic }))))
  const packs = join(dir, 'world', 'datapacks')
  mkdirSync(packs, { recursive:true })
  const { generateBlueprint } = await import('../tools/blueprint-pack.mjs')
  packId = generateBlueprint(sourceFile, join(packs, 'blueprint'), 90).id
  for (const kind of ['and','or','smelter']) {
    const file = join(blueprints, kind+'.json')
    writeFileSync(file, JSON.stringify({ machine: kind==='smelter' ? { kind, lanes:1 } : { kind, inputs:3 } }))
    machines[kind] = generateBlueprint(file, join(packs, kind)).id
  }
  const houseFile = join(blueprints, 'house.json')
  writeFileSync(houseFile, JSON.stringify({ brief:'建造3层现代住宅：客厅、书房、卧室' }))
  machines.house = generateBlueprint(houseFile, join(packs, 'house')).id
  const dest = join(packs, 'mcp_projects')
  if (portableDir) cpSync(join(portableDir, 'mcp_projects'), dest, { recursive:true })
  else await generate('dist', dest)
}
const write = (file, value) => writeFileSync(join(dir, file), value, { flag: 'wx' })
function stage (file, dest, expected) {
  const target = join(dir, dest)
  copyFileSync(file, target)
  assert.equal(createHash('sha256').update(readFileSync(target)).digest('hex'), expected, dest)
}
const eula = readFileSync(join(paper, 'eula.txt'), 'utf8')
assert.match(eula, /^eula=true\s*$/m, 'Expected an already accepted test server EULA')
write('eula.txt', eula)
if (!native && !proxy) mkdirSync(join(dir, 'cache'))
const vanillaJar = 'cache/mojang_' + backendVersion + '.jar'
stage(join(paper, vanillaJar), (native || proxy) ? 'server.jar' : vanillaJar,
  patch ? 'ca9ff6a1b27e603d4abb3660eb00884019675471f8cfe99a4f4659d2c79ffa96' :
  '1b7108022d738aa558ae4834cc361f9fc0082f63b9d4962f21b191866e62465d')
if (proxy) {
  mkdirSync(join(dir, 'proxy'))
  stage(resolve(source, upstreamFix ? 'via/ViaProxy-3.5.2-SNAPSHOT.jar' : 'via/ViaProxy-3.5.1.jar'),
    'proxy/ViaProxy.jar', upstreamFix ? '289ade4dea1161e3929ff2af98ebd768b9fc53dbc2e2bd78573b5d8fcbbdbb57'
      : 'd2e5a69bea90e3b5d9e1c8be182070f9af22b008d1ba2ddae998bd3961be660c')
  if (adapter) {
    mkdirSync(join(dir, 'proxy/plugins'))
    const jar = join(dir, 'proxy/plugins/MCPViaConfig.jar')
    execFileSync(process.execPath, [fileURLToPath(new URL('../bridge/via/build.mjs', import.meta.url)),
      join(dir, 'proxy/ViaProxy.jar'), jar], { windowsHide: true })
    adapterDigest = createHash('sha256').update(readFileSync(jar)).digest('hex')
    if (process.env.MCP_QA_VIA_SHA256) assert.equal(adapterDigest, process.env.MCP_QA_VIA_SHA256)
  }
} else if (!native) {
  stage(join(paper, 'server.jar'), 'server.jar', patch ? '4fb4350f1b0f19aab3b0f0467b7f0c2607b2d14f4b2920b8605eef35b2c28e20' : '0836f9303b8a4e5b251c6029965f81447105d6123247a9e53ed9c212a47a6bea')
  cpSync(join(paper, 'libraries'), join(dir, 'libraries'), { recursive: true })
  mkdirSync(join(dir, 'plugins'))
  for (const [name, hash] of Object.entries({
    'ViaVersion-5.13.2': '89272f936bc2248a0329a35962f1d8ef56ce0fb4f1bab203ecb6145502f4dc00',
    'ViaBackwards-5.13.2': '5fa205c1fc9d2c87553bae9ef6f97a1519f4c17c71b5438ae58a46ac0e600dc0',
    'ViaRewind-4.2.1': '6a3e948325025d521c881fc1be55aca4069ad58e1e8eca00aea90f0c2d4f74a6'
  })) {
    const file = 'plugins/' + name + '.jar'
    stage(join(paper, file), file, hash)
  }
}

async function freePort () {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  assert.notEqual(port, 25565)
  return port
}
function profile (name) {
  const h = createHash('md5').update('OfflinePlayer:' + name).digest()
  h[6] = (h[6] & 15) | 48
  h[8] = (h[8] & 63) | 128
  const uuid = h.toString('hex').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')
  return { name, uuid }
}
const port = await freePort()
const users = clients.map((_, i) => profile('ViaTest' + i))
const coop = mode === 'native' && clients.includes('26.4')
write('whitelist.json', JSON.stringify(coop ? [...users, profile('SitePeer')] : users))
const terrain = { biome: 'minecraft:plains', layers: [
  { block: 'minecraft:bedrock', height: 1 }, { block: 'minecraft:stone', height: 126 },
  { block: 'minecraft:grass_block', height: 1 }
] }
write('server.properties', [
  'server-ip=127.0.0.1', 'server-port=' + port, 'online-mode=false', 'enforce-secure-profile=false',
  'view-distance=3', 'simulation-distance=3', 'level-type=minecraft:flat', 'level-seed=263',
  'generator-settings=' + JSON.stringify(terrain), 'spawn-protection=0', 'max-players=' + (coop ? 2 : 1),
  'white-list=true', 'enforce-whitelist=true', 'enable-rcon=false', 'enable-query=false',
  'enable-status=true', 'generate-structures=false', 'difficulty=peaceful', 'gamemode=survival'
].join('\n') + '\n')

const stops = []
const exits = {}
function start (label, cwd, args) {
  let log = ''
  const proc = spawn('java', ['-Djava.io.tmpdir=' + dir, '-Xms256M', '-Xmx1536M', '-jar', ...args],
    { cwd, windowsHide: true })
  const done = once(proc, 'close')
  const receive = chunk => { log += chunk.toString().replace(/\x1b\[[0-9;]*m/g, '') }
  proc.stdout.on('data', receive)
  proc.stderr.on('data', receive)
  proc.stdin.on('error', () => {})
  stops.unshift(async () => {
    if (proc.exitCode === null) proc.stdin.end('stop\n')
    // Saving a new world can take longer under concurrent builds on Windows.
    // A forced exit remains a failed run even when every player step passed.
    const timer = setTimeout(() => proc.kill(), 90000)
    try {
      const [code] = await done
      exits[label] = code
      console.log(label, 'exit', code)
      if (code !== 0) process.exitCode = 1
    } finally {
      clearTimeout(timer)
      write(label + '.log', log)
    }
  })
  return {
    seen: tag => log.includes(tag),
    send: command => proc.stdin.write(command + '\n'),
    async wait (pattern, ms = 135000) {
      const deadline = Date.now() + ms
      while (Date.now() < deadline && proc.exitCode === null) {
        if (pattern.test(log)) return log
        await delay(80)
      }
      throw Error(label + ' waiting for ' + pattern + ': ' + log.slice(-650))
    }
  }
}

const results = []
try {
  const server = start('server', dir, ['server.jar', 'nogui'])
  const log = await server.wait(/Done \(/)
  assert.ok(log.includes(backendVersion) && log.includes('127.0.0.1:' + port))
  if (!native && !proxy) for (const plugin of ['ViaVersion', 'ViaBackwards', 'ViaRewind']) assert.ok(log.includes('Enabling ' + plugin))
  if (!native && !proxy) {
    assert.ok(log.includes('ViaVersion detected server version: ' + backendVersion + (patch ? ' (779)' : ' (778)')))
  }
  let via
  const front = proxy ? await freePort() : port
  if (proxy) {
    via = start('proxy', join(dir, 'proxy'), ['ViaProxy.jar', 'cli', '--bind-address', '127.0.0.1:' + front,
      '--backend-address', '127.0.0.1:' + port, '--frontend-online-mode', 'false'])
    // The startup banner precedes listener binding. Require a real status
    // response before starting the first player. Never retry a login or action.
    const proxyLog = await via.wait(/Binding proxy server to /i)
    for (let attempt = 0; ; attempt++) {
      try {
        const status = await protocol.ping({ host: '127.0.0.1', port: front, version: '26.3', closeTimeout: 8000 })
        assert.ok(Number.isInteger(status.version?.protocol), 'Proxy did not return a Java status response')
        break
      } catch (error) {
        if (error.code !== 'ECONNREFUSED' || attempt >= 19) throw error
        await delay(150)
      }
    }
    if (adapter) assert.match(proxyLog, /Enabled plugin 'MCPViaConfig'/)
  }
  server.send('scoreboard objectives add receipt dummy')
  for (const [i, version] of clients.entries()) {
    const username = users[i].name
    const record = { mode, version, accepted: false }
    results.push(record)
    try {
      const receipt = await runSurvival({ backendVersion, machines, blueprints, packId, server, username, version, port: front, mode, write, portable, soakMs, progress: progressWriter(dir) })
      await server.wait(new RegExp(username + ' left the game'), 8000)
      if (adapter && (version === '1.20.6' || version === '1.21.11')) {
        assert.equal(receipt.actual, version)
        assert.ok(via.seen('[MCPViaConfig] synchronized configuration ' + receipt.protocol + ' -> 779'))
      }
      Object.assign(record, receipt, { accepted: true })
      console.log('PASS', JSON.stringify(record))
    } catch (e) {
      record.error = e.message
      write(username + '.error.log', String(e.stack ?? e))
      console.error('FAIL', version, e.message.slice(-850))
      process.exitCode = 1
    }
    write(username + '.json', JSON.stringify(record, null, 2))
  }
} finally {
  for (const stop of stops) {
    try { await stop() } catch (e) { console.error(e.message); process.exitCode = 1 }
  }
  const accepted = !process.exitCode && results.length === clients.length && results.every(r => r.accepted) &&
    exits.server === 0 && (!proxy || exits.proxy === 0)
  write('results.json', JSON.stringify({ accepted, exits, backendVersion, adapterDigest, components: native ? [] : proxy ? [upstreamFix ? 'ViaProxy 3.5.2-SNAPSHOT (50510545040)' : 'ViaProxy 3.5.1', ...(adapter ? ['MCPViaConfig 3.3.2'] : [])] : ['ViaVersion 5.13.2', 'ViaBackwards 5.13.2', 'ViaRewind 4.2.1'], portableVersion: portable?.version, results }, null, 2))
  if (!accepted) process.exitCode = 1
}
