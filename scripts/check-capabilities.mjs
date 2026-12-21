import assert from 'node:assert/strict'
import minecraftData from 'minecraft-data'

export async function checkCapabilities (client, state) {
  const response = await client.callTool({ name: 'get-capabilities', arguments: {} })
  assert.ok(!response.isError, JSON.stringify(response))
  const matrix = response.structuredContent
  assert.deepEqual(matrix, JSON.parse(response.content[0].text))
  const { clientVersion, mode } = state.connection
  const registry = minecraftData(clientVersion)
  assert.equal(matrix.source, 'observed')
  assert.equal(matrix.clientVersion, clientVersion)
  assert.equal(matrix.clientProtocol, registry.version.version)
  assert.equal(matrix.mode, mode)
  assert.equal(matrix.translationDetection, 'not-probed')
  assert.deepEqual(matrix.via, state.connection.via ?? null)
  const { tools } = await client.listTools()
  const names = tools.map(t => t.name).sort()
  assert.deepEqual(matrix.enabled, names)
  assert.ok(names.includes('navigate-to') && names.includes('get-navigation-status'))
  const gameplay = ['26.4','26.4.1'].includes(clientVersion) || (clientVersion === '26.3' && ['via-plugin', 'via-proxy'].includes(mode) && ['26.4','26.4.1'].includes(matrix.declaredBackendVersion))
  for (const name of ['list-villager-trades', 'trade-with-villager', 'preview-enchantments', 'enchant-item']) {
    assert.equal(names.includes(name), gameplay)
    if (!gameplay) assert.ok(matrix.disabled.some(r => r.name === name && r.alternative))
  }
  const offhand = !registry.supportFeature('doesntHaveOffHandSlot')
  assert.equal(matrix.features.offhand, offhand)
  const equipment = tools.find(t => t.name === 'equip-item')
  assert.equal(equipment.inputSchema.properties.destination.enum.includes('off-hand'), offhand)
  if (!offhand) {
    const held = tools.find(t => t.name === 'use-held-item')
    assert.equal(held.inputSchema.properties.offhand.const, false)
  }
  assert.ok(!names.includes('maid-follow-owner'))
  if (state.gameMode !== 'creative') assert.ok(!names.includes('fly-to'))
  return { enabled: names.length, offhand, gameplay264: matrix.features.gameplay264 }
}
