// Opt-in live run on an explicitly selected, isolated local shop server.
import { open, readFile, mkdir } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const [file, portText, username, receiptDir] = process.argv.slice(2)
const port = Number(portText)
if (!file || !Number.isInteger(port) || port < 1 || port > 65535 || !/^\w{1,16}$/.test(username ?? '') || !receiptDir) {
  throw new Error('Usage: node scripts/shop-acceptance.mjs SCENARIO.json LOCAL_PORT TEST_USERNAME RECEIPT_DIR')
}
const scenario = JSON.parse(await readFile(file, 'utf8'))
if (typeof scenario.runId !== 'string' || !scenario.runId.trim()) throw new Error('Set a runId before running')
const dir = resolve(receiptDir)
await mkdir(dir, { recursive: true })
const key = createHash('sha256').update(scenario.runId).digest('hex').slice(0, 24)
const dest = join(dir, key + '.jsonl')
// Even if the runner dies after sending a click, the same ID cannot be silently rerun here.
const log = await open(dest, 'wx')
const record = async data => { await log.writeFile(JSON.stringify(data) + '\n'); await log.sync() }
const client = new Client({ name: 'shop-acceptance', version: '1' })
const entry = fileURLToPath(new URL('../dist/main.js', import.meta.url))
let purchaseRequested = false
try {
  await record({ runId: scenario.runId, port, username, status: 'started' })
  await client.connect(new StdioClientTransport({
    command: process.execPath, cwd: dirname(entry),
    args: [entry, '--host', '127.0.0.1', '--port', String(port), '--version', '26.3', '--username', username, '--auth', 'offline'],
    env: { MCP_ENABLE_SHOP_CHECK: '1' }, stderr: 'inherit'
  }))
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args })
    if (r.isError || r.content?.[0]?.type !== 'text') throw new Error(r.content?.[0]?.text ?? name + ' failed')
    return r.content[0].text
  }
  // Retry reads only, never either action. /shop must be a menu opener on this fixture.
  const wait = async (check, what) => {
    for (let i = 0; i < 25; i++) {
      if (await check()) return
      await delay(200)
    }
    throw new Error(what)
  }
  await wait(() => call('get-position', {}).then(text => text.startsWith('Current position:')).catch(() => false), 'Bot not ready')
  await call('send-chat', { message: '/shop' })
  let windowRef
  await wait(async () => {
    const snapshot = await call('list-current-window', {})
    windowRef = /^windowRef=([a-f0-9-]+)$/m.exec(snapshot)?.[1]
    return !!windowRef
  }, 'Shop did not open')
  purchaseRequested = true
  const receipt = JSON.parse(await call('check-shop-purchase', { ...scenario, windowRef }))
  await record(receipt)
  console.log(JSON.stringify(receipt, null, 2))
  process.exitCode = receipt.status === 'passed' ? 0 : receipt.status === 'failed' ? 1 : 2
} catch (error) {
  await record({ runId: scenario.runId, status: purchaseRequested ? 'unknown' : 'failed', reason: String(error) })
  console.error(error)
  process.exitCode = purchaseRequested ? 2 : 1
} finally {
  try { await client.close() } finally { await log.close() }
  console.error('Receipt:', dest)
}
