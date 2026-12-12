// In-process benchmark. No accounts, network or live Minecraft server required.
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import minecraftData from 'minecraft-data'
import { Vec3 } from 'vec3'
import { renderBlockView } from '../../dist/visual/block-view.js'
import { registerDiagnosticTools } from '../../dist/tools/diagnostic-tools.js'
import { ToolFactory } from '../../dist/tool-factory.js'

const handlers = new Map()
const server = { tool (name, _description, _schema, callback) { handlers.set(name, callback) } }
const connection = { checkConnectionAndReconnect: async () => ({ connected: true }) }
const bot = {
  version: '26.4', registry: minecraftData('26.4'),
  entity: { position: new Vec3(0, 64, 0) },
  entities: Object.fromEntries(Array.from({ length: 1500 }, (_, id) => [id, {
    id, type: 'mob', name: id % 23 ? 'sheep' : 'cow', position: new Vec3(id % 65, 64, id % 41)
  }]))
}
registerDiagnosticTools(new ToolFactory(server, connection), () => bot)
const search = handlers.get('search-registry')
const list = handlers.get('list-nearby-entities')
const metrics = []
async function measure (name, iterations, fn) {
  const digest = createHash('sha256')
  for (let i = 0; i < 6; i++) digest.update(await fn(i))
  const values = []
  for (let i = 0; i < 7; i++) {
    const start = performance.now()
    for (let j = 0; j < iterations; j++) await fn(j)
    values.push((performance.now() - start) / iterations)
  }
  values.sort((a, b) => a - b)
  metrics.push({ name, iterations, medianMs: values[3], digest: digest.digest('hex') })
}

for (const query of ['', 'stone']) {
  await measure(query ? 'registry-stone' : 'registry-all', 400, async i =>
    (await search({ kind: 'item', query, offset: i % 4 * 10, limit: 10 })).content[0].text)
}
await measure('entities-cow', 400, async () => (await list({ type: 'cow', maxDistance: 24 })).content[0].text)
const air = { name: 'air', shapes: [] }
const ground = { name: 'stone', shapes: [[0, 0, 0, 1, 1, 1]] }
const water = { name: 'water', shapes: [] }
const source = {
  origin: { x: -123456.7, y: 66, z: 123456.7 }, yaw: 0.36, pitch: -0.17,
  blockAt: p => p.z < 123437 ? null : p.y >= 64 ? air : p.x % 3 ? ground : water,
  isCurrent: () => true
}
await measure('view-320x180', 1, async () => (await renderBlockView(source, { width: 320, fov: 70, distance: 24 })).png)
console.log(JSON.stringify({ node: process.version, metrics }, null, 2))
