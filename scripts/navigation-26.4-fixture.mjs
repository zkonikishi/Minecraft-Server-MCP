// Run the navigation smoke only in a fresh, loopback-only vanilla world.
// The supplied directory is read-only: existing worlds and properties are not used.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const [source, destination] = process.argv.slice(2)
assert.ok(source && destination, 'Usage: node scripts/navigation-26.4-fixture.mjs <vanilla-26.4-dir> <existing-test-output-dir>')
const root = fileURLToPath(new URL('../', import.meta.url))
const jar = resolve(source, 'server.jar')
const eula = resolve(source, 'eula.txt')
assert.match(readFileSync(eula, 'utf8'), /^eula=true\s*$/m, 'Use a test server directory with an already accepted EULA')
const dir = mkdtempSync(join(resolve(destination), 'nav264-'))
console.log('Test directory:', dir)
copyFileSync(jar, join(dir, 'server.jar'))
assert.equal(createHash('sha256').update(readFileSync(join(dir, 'server.jar'))).digest('hex'),
  '1b7108022d738aa558ae4834cc361f9fc0082f63b9d4962f21b191866e62465d', 'Expected the tested vanilla 26.4 jar')
copyFileSync(eula, join(dir, 'eula.txt'))
const write = (file, data) => writeFileSync(join(dir, file), data, { flag: 'wx' })
const socket = createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
const { port } = socket.address()
await new Promise(resolve => socket.close(resolve))
assert.notEqual(port, 25565)

const name = 'McpSmoke264'
const hash = createHash('md5').update('OfflinePlayer:' + name).digest()
hash[6] = (hash[6] & 15) | 48
hash[8] = (hash[8] & 63) | 128
const uuid = hash.toString('hex').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')
write('whitelist.json', JSON.stringify([{ uuid, name }]))
write('server.properties', [
  'server-ip=127.0.0.1', 'server-port=' + port, 'online-mode=false', 'enforce-secure-profile=false',
  'view-distance=3', 'simulation-distance=3', 'level-type=minecraft:flat', 'level-seed=263',
  'max-players=1', 'white-list=true', 'enforce-whitelist=true', 'enable-rcon=false', 'enable-query=false',
  'enable-status=false', 'generate-structures=false', 'difficulty=peaceful', 'gamemode=survival'
].join('\n') + '\n')
let log = '', output = '', client
const server = spawn('java', ['-Djava.io.tmpdir=' + dir, '-Xms256M', '-Xmx1G', '-jar', 'server.jar', 'nogui'],
  { cwd: dir, windowsHide: true })
const done = once(server, 'close')
server.stdout.on('data', chunk => { log += chunk })
server.stderr.on('data', chunk => { log += chunk })
server.stdin.on('error', () => {})
const send = command => server.stdin.write(command + '\n')
const fill = (...args) => send('fill ' + args.join(' '))
const placePlayer = (...xyz) => send('tp ' + name + ' ' + xyz.join(' '))
try {
  for (let i = 0; i < 360 && server.exitCode === null && !log.includes('Done ('); i++) await delay(250)
  assert.ok(log.includes('Starting minecraft server version 26.4') && log.includes('Done (') &&
    log.includes('127.0.0.1:' + port), log.slice(-700))
  client = spawn(process.execPath, ['scripts/navigation-26.4-smoke.mjs', String(port), '--fixture'],
    { cwd: root, windowsHide: true, timeout: 105000 })
  const finished = once(client, 'close')
  client.stdout.on('data', chunk => { output += chunk })
  client.stderr.on('data', chunk => { output += chunk })
  const steps = new Set()
  function step (label) {
    if (steps.has(label) || !output.includes(label)) return false
    steps.add(label)
    return true
  }
  while (client.exitCode === null && !client.signalCode && server.exitCode === null) {
    await delay(60)
    const origin = /^ORIGIN (-?\d+) (-?\d+) (-?\d+)/m.exec(output)
    if (!origin) continue
    const [x, y, z] = origin.slice(1).map(Number)
    if (step('ORIGIN')) {
      fill(x + 14, y, z - 8, x + 16, y, z + 8, 'stone')
      fill(x + 24, y - 1, z - 11, x + 27, y - 1, z + 11, 'water')
    }
    if (step('START ')) {
      await delay(450)
      fill(x + 8, y, z - 2, x + 8, y + 2, z + 2, 'stone')
    }
    // Simulate no progress until the watchdog has acknowledged a retry.
    if (output.includes('IMMOBILE') && !output.includes('UNFREEZE')) placePlayer(x + 39.5, y, z + 0.5)
    if (step('POOL')) {
      fill(x + 45, y - 3, z - 1, x + 47, y - 1, z + 1, 'water')
      placePlayer(x + 46.5, y - 3, z + 0.5)
    }
    if (step('ENCLOSE')) {
      fill(x + 50, y, z - 1, x + 52, y + 3, z + 1, 'stone', 'hollow')
      fill(x + 51, y, z, x + 51, y + 3, z, 'air')
    }
  }
  const [code] = await finished
  console.log(output.split('\n').filter(line => /^(CHECK|RESULT) /.test(line)).join('\n'))
  assert.equal(code, 0, output.slice(-1200))
  assert.ok(log.includes(name + ' joined the game') && steps.has('ENCLOSE'))
} finally {
  if (client?.exitCode === null) client.kill()
  if (server.exitCode === null) server.stdin.end('stop\n')
  const timer = setTimeout(() => { if (server.exitCode === null) server.kill() }, 95000)
  const [exit] = await done
  clearTimeout(timer)
  write('host-output.log', log)
  write('client-output.log', output)
  assert.equal(exit, 0, 'Test server failed to exit cleanly')
}
