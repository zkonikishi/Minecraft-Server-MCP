import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

// Fresh, disposable offline-mode superflat Paper fixture. Never point this at a shared world.
const [portText, mode] = process.argv.slice(2)
const port = Number(portText)
if (!['--fresh-fixture', '--after-restart', '--chunk-cycle'].includes(mode) || !Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('Usage: node scripts/oo-npc-duo.mjs LOCAL_PORT (--fresh-fixture | --after-restart | --chunk-cycle)')
const entry = fileURLToPath(new URL('../dist/main.js', import.meta.url))
const chunk = mode === '--chunk-cycle'
const fresh = mode !== '--after-restart'
const origin = chunk ? 512 : 0
const A = 'OOFixtureWriter', B = 'OOFixtureReader'
const clients = new Map()
const emit = event => console.log(JSON.stringify({ at: new Date().toISOString(), phase: mode === '--fresh-fixture' ? 'fresh' : mode.slice(2), ...event }))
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
async function standByGuide() {
  await stage(A, `${origin + 0.5} -60 ${origin - 1.8}`, `${origin}, -60, ${origin - 2}`)
  await stage(B, `${origin - 1.8} -60 ${origin + 0.5}`, `${origin - 2}, -60, ${origin}`)
}
const snapshots = new Set()
async function holderCheckpoint(expected) {
  // Entity visibility and "execute unless loaded" alone cannot prove holder retirement.
  const input = createInterface({ input: process.stdin, output: process.stderr })
  try {
    const reply = input.question(`Path to a fresh Paper chunk dump for ${expected}: `, { signal: AbortSignal.timeout(180000) })
    emit({ event: 'holder-checkpoint', expected, chunkX: 32, chunkZ: 32 })
    const raw = await readFile((await reply).trim())
    const sha256 = createHash('sha256').update(raw).digest('hex')
    if (snapshots.has(sha256)) throw Error('Reused Paper chunk dump')
    const dump = JSON.parse(raw)
    const world = dump.worlds.find(w => w.name === 'minecraft:overworld' || w.name === 'world')
    const holders = world?.['chunk-holder-manager']?.chunkholders
    if (!Array.isArray(holders) || !holders.length || !holders.every(h => Number.isInteger(h.chunkX) && Number.isInteger(h.chunkZ))) throw Error('Missing Paper overworld holder table')
    const away = expected === 'absent-away'
    for (const name of [A, B]) {
      const players = dump['all-players'].filter(p => p.name === name)
      const p = players[0]
      if (players.length !== 1 || p['world-name'] !== world.name || !Number.isFinite(p.x) || !Number.isFinite(p.z) ||
          Math.hypot(p.x - (away ? 1024 : origin), p.z - (away ? 1024 : origin)) > 5) throw Error('Wrong player position in Paper dump: ' + name)
    }
    const matching = holders.filter(h => h.chunkX === 32 && h.chunkZ === 32).length
    if (matching !== (away ? 0 : 1)) throw Error('Unexpected holder count: ' + matching)
    snapshots.add(sha256)
    emit({ event: 'verified-holder', expected, matching, totalHolders: holders.length, sha256 })
  } finally { input.close() }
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
async function checkPair(introduce) {
  const id = await guide(A)
  if (id !== await guide(B)) throw Error('Guide IDs differ')
  emit({ event: 'unique-nearby-guide', entityId: id })
  if (introduce) await probe(A, 'npc-hear-intro', id)
  await probe(A, 'npc-return', id)
  await probe(B, 'npc-first', id)
}
try {
  await join(A); await join(B)
  if (fresh) {
    await stage(A, `${origin + 0.5} -60 ${origin + 0.5}`, `${origin}, -60, ${origin}`)
    const place = await call(A, 'run-command-and-wait', { command: '/oo npc place spawn_guide', match: '向导位置已保存。', timeoutMs: 8000 })
    if (!place.includes('向导位置已保存。')) throw Error('Fresh guide placement not confirmed')
    await standByGuide()
  }
  await checkPair(fresh)
  if (chunk) {
    await holderCheckpoint('present-before')
    await stage(A, '1024.5 -60 1024.5', '1024, -60, 1024')
    await stage(B, '1026.5 -60 1024.5', '1026, -60, 1024')
    await holderCheckpoint('absent-away')
    await standByGuide()
    await checkPair(false)
    await holderCheckpoint('present-after')
  }
} catch (err) {
  emit({ event: 'failed', reason: String(err.message) }); process.exitCode = 1
} finally { await Promise.allSettled([...clients.values()].map(c => c.close())) }
