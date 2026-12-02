import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

// Fresh, disposable offline-mode superflat Paper fixture. Never point this at a shared world.
const [portText, mode] = process.argv.slice(2)
const port = Number(portText)
if (!['--fresh-fixture', '--after-restart'].includes(mode) || !Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('Usage: node scripts/oo-npc-duo.mjs LOCAL_PORT (--fresh-fixture | --after-restart)')
const entry = fileURLToPath(new URL('../dist/main.js', import.meta.url))
const fresh = mode === '--fresh-fixture'
const A = 'OOFixtureWriter', B = 'OOFixtureReader'
const clients = new Map()
const emit = event => console.log(JSON.stringify({ at: new Date().toISOString(), phase: fresh ? 'fresh' : 'after-restart', ...event }))
async function call(player, name, args = {}) {
  const r = await clients.get(player).callTool({ name, arguments: args })
  if (r.isError || typeof r.content?.[0]?.text !== 'string') throw Error(player + ' tool failed: ' + name)
  return r.content[0].text
}
async function wait(fn, label) {
  for (let i = 0; i < 80; ++i) {
    const value = await fn()
    if (value) return value
    await delay(250)
  }
  throw Error('Timed out: ' + label)
}
async function join(player) {
  const c = new Client({ name: 'oonpc-duo-' + player, version: '1' })
  clients.set(player, c)
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--host', '127.0.0.1',
    '--port', String(port), '--version', '26.3', '--auth', 'offline', '--username', player],
    env: { MCP_ENABLE_OO_PROBE: '1' }, stderr: 'ignore' }))
  const pos = await wait(async () => {
    const p = await call(player, 'get-position').catch(() => '')
    return /^Current position: \(-?\d+, -?\d+, -?\d+\)$/.test(p) && p
  }, player + ' spawn')
  emit({ player, event: 'spawn', pos })
}
async function stage(player, coords, expected) {
  await call(A, 'send-chat', { message: '/tp ' + player + ' ' + coords })
  await wait(async () => (await call(player, 'get-position')) === 'Current position: (' + expected + ')', 'stage ' + player)
}
async function guide(player) {
  return wait(async () => {
    const text = await call(player, 'list-nearby-entities', { type: 'villager', maxDistance: 4 })
    const ids = [...text.matchAll(/^- id=(\d+) /gm)]
    return ids.length === 1 ? Number(ids[0][1]) : null
  }, 'unique nearby villager for ' + player)
}
async function probe(player, kind, entityId) {
  const result = JSON.parse(await call(player, 'oo-player-probe', { probe: kind, entityId, timeoutMs: 8000 }))
  emit({ player, entityId, ...result })
  if (result.status !== 'passed') throw Error(player + ' ' + kind + ': ' + result.evidence)
}
try {
  await join(A); await join(B)
  if (fresh) {
    await stage(A, '0.5 -60 0.5', '0, -60, 0')
    const place = await call(A, 'run-command-and-wait', { command: '/oo npc place spawn_guide', match: '向导位置已保存。', timeoutMs: 8000 })
    if (!place.includes('向导位置已保存。')) throw Error('Fresh guide placement not confirmed')
    await stage(A, '0.5 -60 -1.8', '0, -60, -2')
    await stage(B, '-1.8 -60 0.5', '-2, -60, 0')
  }
  const id = await guide(A)
  if (id !== await guide(B)) throw Error('Guide IDs differ')
  emit({ event: 'unique-nearby-guide', entityId: id })
  if (fresh) await probe(A, 'npc-hear-intro', id)
  await probe(A, 'npc-return', id)
  await probe(B, 'npc-first', id)
} catch (err) {
  emit({ event: 'failed', reason: String(err.message) }); process.exitCode = 1
} finally { await Promise.allSettled([...clients.values()].map(c => c.close())) }
