import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const port = Number(process.argv[2])
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535 && port !== 25565 && process.argv[3] === '--fixture',
  'Use a disposable vanilla 26.4 loopback fixture: <port> --fixture')
const client = new Client({ name: 'navigation-acceptance', version: '1' })
async function call (name, args = {}) {
  const r = await client.callTool({ name, arguments: args })
  assert.ok(!r.isError, JSON.stringify(r))
  if (r.structuredContent) assert.deepEqual(r.structuredContent, JSON.parse(r.content[0].text))
  return r.structuredContent ?? r.content[0].text
}
try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [
    'dist/main.js', '--host', '127.0.0.1', '--port', String(port), '--version', '26.4',
    '--auth', 'offline', '--username', 'McpSmoke264'
  ], stderr: 'inherit' }))
  await client.listTools()
  let pos
  for (let i = 0; i < 20; i++) {
    const response = await client.callTool({ name: 'get-player-state', arguments: {} })
    if (!response.isError) {
      const state = JSON.parse(response.content[0].text)
      if (state.onGround) {
        pos = state.position
        break
      }
    }
    await delay(500)
  }
  assert.ok(pos)
  const x = Math.floor(pos.x), y = Math.floor(pos.y), z = Math.floor(pos.z)
  console.log('ORIGIN', x, y, z)
  await delay(2000)
  const opts = { x: x + 40, y, z, range: 1, segmentLength: 16, timeoutMs: 40000, water: 'surface' }
  let report = await call('navigate-to', opts)
  assert.equal(report.state, 'running')
  console.log('START', report.routeId)
  let deviation = 0, height = 0, previous = ''
  for (let i = 0; i < 240 && report.state === 'running'; i++) {
    await delay(200)
    report = await call('get-navigation-status', { routeId: report.routeId })
    deviation = Math.max(deviation, Math.abs(report.position.z - pos.z))
    height = Math.max(height, report.position.y - pos.y)
    const key = [report.segments, report.replans, report.retries, report.state].join('/')
    if (key !== previous) console.log('PROGRESS', JSON.stringify(report))
    previous = key
  }
  console.log('RESULT', JSON.stringify({ report, deviation, height }))
  assert.equal(report.state, 'arrived')
  assert.ok(report.remainingBlocks <= 1 && report.segments >= 3)
  assert.ok(deviation > 1.5 && height > 0.8 && report.replans > 0)
  assert.ok(report.enteredWater)
  const back = await call('navigate-to', { x, y, z })
  assert.equal(back.state, 'running')
  assert.equal(await call('stop-pathfinding'), 'Pathfinding goal cleared')
  await delay(500)
  const stopped = await call('get-navigation-status', { routeId: back.routeId })
  assert.equal(stopped.state, 'cancelled')
  assert.equal(stopped.reason, 'stopped')
  const state = JSON.parse(await call('get-player-state'))
  assert.equal(state.navigation.hasGoal, false)
  console.log('CHECK route and stop verified')
  async function run (args, onStatus = () => {}) {
    let s = await call('navigate-to', { ...args, timeoutMs: 14500 })
    for (let i = 0; i < 85 && s.state === 'running'; i++) {
      await delay(200)
      s = await call('get-navigation-status', { routeId: s.routeId })
      onStatus(s)
    }
    console.log('RESULT', JSON.stringify(s))
    return s
  }

  console.log('IMMOBILE')
  await delay(750)
  let cleared = false
  const recovered = await run({ x: x + 47, y, z, range: 0, stallMs: 1800 }, s => {
    if (s.retries > 0 && !cleared) {
      console.log('UNFREEZE')
      cleared = true
    }
  })
  assert.equal(recovered.state, 'arrived')
  assert.ok(cleared && recovered.retries >= 1)

  console.log('POOL')
  await delay(1300)
  const swim = await run({ x: x + 51, y, z, water: 'surface', range: 0 })
  assert.equal(swim.state, 'arrived')
  assert.ok(swim.surfaced && swim.enteredWater)

  console.log('ENCLOSE')
  await delay(800)
  const blocked = await run({ x: x + 56, y, z, maxRetries: 1 })
  assert.equal(blocked.state, 'failed')
  assert.equal(blocked.reason, 'no_path')
  assert.equal(blocked.retries, 1)
  assert.equal(JSON.parse(await call('get-player-state')).navigation.hasGoal, false)
  console.log('CHECK recovery, surfacing and no_path verified')
} finally {
  await client.close()
}
