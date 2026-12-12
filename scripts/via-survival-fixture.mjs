import nbt from 'prismarine-nbt'
import { gzipSync } from 'node:zlib'
// Uses only a new flat world, a local whitelist and pre-existing pinned jars.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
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
const supported = native ? ['26.4'] : proxy ? ['via-auto', '26.2', '1.21.11'] : ['via-auto', '26.2', '1.21.11', '1.8.9', '26.4']
const extended = ['1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.6', '1.21.4', '26.1']
const allowed = native ? supported : [...supported, ...extended]
const clients = subset ? subset.split(',') : supported
assert.ok(clients.every(v => allowed.includes(v)) && new Set(clients).size === clients.length)
const paper = resolve(source, 'paper264')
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
stage(join(paper, 'cache/mojang_26.4.jar'), (native || proxy) ? 'server.jar' : 'cache/mojang_26.4.jar',
  '1b7108022d738aa558ae4834cc361f9fc0082f63b9d4962f21b191866e62465d')
if (proxy) {
  mkdirSync(join(dir, 'proxy'))
  stage(resolve(source, 'via/ViaProxy-3.5.0.jar'), 'proxy/ViaProxy.jar',
    '41ca52f09358684ba4d32d91cf8e18ff336e0888085f3aac22f453eb17c27ce3')
} else if (!native) {
  stage(join(paper, 'server.jar'), 'server.jar', '0836f9303b8a4e5b251c6029965f81447105d6123247a9e53ed9c212a47a6bea')
  cpSync(join(paper, 'libraries'), join(dir, 'libraries'), { recursive: true })
  mkdirSync(join(dir, 'plugins'))
  for (const [name, hash] of Object.entries({
    'ViaVersion-5.13.0': 'ee701c51831df6a3e448fcbd25524c44a91fda0f5ce43b05cc4fe384c44f0c6f',
    'ViaBackwards-5.13.0': '29bf2a19ea4cb32029694053646fb4f60cddf71987394c1fd6e48444854bc0bf',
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
  assert.ok(log.includes('26.4') && log.includes('127.0.0.1:' + port))
  if (!native && !proxy) for (const plugin of ['ViaVersion', 'ViaBackwards', 'ViaRewind']) assert.ok(log.includes('Enabling ' + plugin))
  const front = proxy ? await freePort() : port
  if (proxy) {
    const via = start('proxy', join(dir, 'proxy'), ['ViaProxy.jar', 'cli', '--bind-address', '127.0.0.1:' + front,
      '--backend-address', '127.0.0.1:' + port, '--frontend-online-mode', 'false'])
    await via.wait(/Proxy started/i)
  }
  server.send('scoreboard objectives add receipt dummy')
  for (const [i, version] of clients.entries()) {
    const username = users[i].name
    const record = { mode, version, accepted: false }
    results.push(record)
    try {
      const receipt = await runSurvival({ machines, blueprints, packId, server, username, version, port: front, mode, write, portable, soakMs, progress: progressWriter(dir) })
      await server.wait(new RegExp(username + ' left the game'), 8000)
      Object.assign(record, receipt, { accepted: true })
      console.log('PASS', JSON.stringify(record))
    } catch (e) {
      record.error = e.message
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
  write('results.json', JSON.stringify({ accepted, exits, portableVersion: portable?.version, results }, null, 2))
  if (!accepted) process.exitCode = 1
}
