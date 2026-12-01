import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const [portText, suite = 'all', title = '服务器指南', username = 'OoMcpReader', id] = process.argv.slice(2)
const port = Number(portText)
const suites = { core: ['core-router', 'core-reader-permission'], engine: ['engine-guide'], npc: ['npc-entry'] }
const talk = suite === 'npc-first' || suite === 'npc-return'
if ((talk && (!/^\d+$/.test(id ?? '') || !Number.isSafeInteger(Number(id)))) || !Number.isInteger(port) || port < 1 || port > 65535 || !/^\w{1,16}$/.test(username) ||
    !(suite === 'all' || talk || Object.hasOwn(suites, suite))) throw Error('Usage: node scripts/oo-acceptance.mjs LOCAL_PORT [all|core|engine|npc|npc-first|npc-return] [published-title] [non-op-username] [guide-entity-id]')
const client = new Client({ name: 'oo-plugin-acceptance', version: '1' })
const probes = suite === 'all' ? Object.values(suites).flat() : talk ? [suite] : suites[suite]
const results = []
try {
  const entry = fileURLToPath(new URL('../dist/main.js', import.meta.url))
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [entry, '--host', '127.0.0.1', '--port', String(port), '--version', '26.3', '--username', username, '--auth', 'offline'],
    env: { MCP_ENABLE_OO_PROBE: '1' }, stderr: 'inherit' }))
  let ready = false
  for (let i = 0; i < 20 && !ready; i++) {
    const r = await client.callTool({ name: 'get-position', arguments: {} })
    ready = !r.isError && /^Current position: \(-?\d+, -?\d+, -?\d+\)$/.test(r.content?.[0]?.text ?? '')
    if (!ready) await delay(200)
  }
  if (!ready) throw Error('Spawn not verified')
  for (const probe of probes) {
    const r = await client.callTool({ name: 'oo-player-probe', arguments: { probe, title, ...(talk ? { entityId: Number(id) } : {}) } })
    results.push(r.isError ? { probe, status: 'unknown', evidence: 'tool-error' } : JSON.parse(r.content[0].text))
  }
} catch {
  for (const probe of probes.slice(results.length)) results.push({ probe, status: 'unknown', evidence: 'session-not-ready-or-lost' })
} finally { await client.close() }
console.log(JSON.stringify({ username, port, versionRequested: '26.3', results }, null, 2))
process.exitCode = results.some(r => r.status === 'failed') ? 1 : results.some(r => r.status !== 'passed') ? 2 : 0
