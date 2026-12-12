import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const port = Number(process.argv[2])
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535 && port !== 25565 && process.argv[3] === '--fixture',
  'Use a disposable 26.4 loopback fixture: <port> --fixture')
const client = new Client({ name: 'gameplay-acceptance', version: '1' })
async function call (name, args = {}) {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 25000 })
  const text = r.content[0]?.text ?? ''
  assert.ok(!r.isError, name + ': ' + text)
  console.log(name, text.slice(0, 480))
  return text
}
async function checkpoint (name) {
  console.log('CHECK ' + name)
  await delay(900)
}
try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [
    'dist/main.js', '--host', '127.0.0.1', '--port', String(port), '--version', '26.4',
    '--auth', 'offline', '--username', 'McpSmoke264'
  ], stderr: 'inherit' }))
  await client.listTools()
  let inventory
  for (let i = 0; i < 20; i++) {
    const r = await client.callTool({ name: 'list-inventory', arguments: {} })
    inventory = r.content[0]?.text ?? ''
    if (!r.isError && inventory.includes('lapis_lazuli')) break
    await delay(600)
  }
  assert.match(inventory, /packed_ice \(x4\)/)
  const state = JSON.parse(await call('get-player-state'))
  assert.equal(state.connection.clientVersion, '26.4')
  const { x, y, z } = state.position
  const barrel = { x: Math.floor(x) + 2, y: Math.floor(y), z: Math.floor(z) }
  const table = { x: barrel.x - 2, y: barrel.y, z: barrel.z + 2 }
  const itemName = 'packed_ice_bricks'
  assert.match(await call('get-recipe', { itemName }), /packed_ice/)
  assert.match(await call('craft-item', { outputItem: itemName }), /Successfully crafted/)
  assert.match(await call('list-inventory'), /packed_ice_bricks \(x4\)/)
  assert.match(await call('deposit-to-container', { ...barrel, itemName, count: 3 }), /Deposited 3/)
  assert.match(await call('list-container', barrel), /packed_ice_bricks \(x3\)/)
  assert.match(await call('withdraw-from-container', { ...barrel, itemName, count: 1 }), /Withdrew 1/)
  assert.match(await call('list-container', barrel), /packed_ice_bricks \(x2\)/)
  assert.match(await call('list-inventory'), /packed_ice_bricks \(x2\)/)
  assert.match(await call('craft-item', { outputItem: 'iron_block' }), /Successfully crafted/)
  assert.match(await call('list-inventory'), /iron_block \(x1\)/)
  await checkpoint('container')
  const villagers = await call('list-nearby-entities', { type: 'villager', includeMobUuid: true })
  const identity = /id=(\d+) .*uuid=([\da-f-]+)/i.exec(villagers)
  assert.ok(identity)
  const cancelled = JSON.parse(await call('list-villager-trades', { entityId: Number(identity[1]), entityUuid: identity[2] }))
  await call('close-current-window', { windowRef: cancelled.windowRef })
  const merchant = JSON.parse(await call('list-villager-trades', { entityId: Number(identity[1]), entityUuid: identity[2] }))
  const offer = merchant.trades.find(t => t.result.name === 'bread' && t.result.count === 2 && t.cost[0].name === 'emerald')
  assert.ok(offer)
  const confirm = ref => client.callTool({ name: 'trade-with-villager', arguments: { quoteRef: ref, index: offer.index } })
  assert.equal((await confirm(cancelled.quoteRef)).isError, true)
  const deal = JSON.parse(await call('trade-with-villager', { quoteRef: merchant.quoteRef, index: offer.index }))
  assert.equal(deal.received.name, 'bread')
  assert.equal((await confirm(merchant.quoteRef)).isError, true)
  await checkpoint('trade')
  const after = await call('list-inventory')
  assert.match(after, /bread \(x2\)/)
  assert.match(after, /emerald \(x2\)/)
  const pick = /diamond_pickaxe \(x1\) in slot (\d+)/.exec(after)
  assert.ok(pick)
  const preview = async slot => JSON.parse(await call('preview-enchantments', { ...table, slot, itemName: 'diamond_pickaxe' }))
  const cancelledTable = await preview(Number(pick[1]))
  await call('close-current-window', { windowRef: cancelledTable.windowRef })
  await delay(650)
  const returned = await call('list-inventory')
  assert.match(returned, /lapis_lazuli \(x5\)/)
  const returnedPick = /diamond_pickaxe \(x1\) in slot (\d+)/.exec(returned)
  assert.ok(returnedPick)
  const options = await preview(Number(returnedPick[1]))
  assert.equal(options.playerLevel, 30)
  const stale = await client.callTool({ name: 'enchant-item', arguments: { quoteRef: cancelledTable.quoteRef, index: 0 } })
  assert.equal(stale.isError, true)
  assert.ok(options.options.length > 0)
  const { index } = options.options[0]
  const enchanted = JSON.parse(await call('enchant-item', { quoteRef: options.quoteRef, index }))
  assert.ok(enchanted.enchants.length)
  await checkpoint('enchant')
  const final = await call('list-inventory')
  assert.match(final, /diamond_pickaxe \(x1\)/)
  assert.ok(final.includes('lapis_lazuli (x' + (4 - index) + ')'))
  const xp = JSON.parse(await call('get-player-state')).experience.level
  assert.equal(xp, 30 - index - 1)
  console.log('RESULT crafting, container, villager and enchanting verified')
} finally {
  await client.close()
}
