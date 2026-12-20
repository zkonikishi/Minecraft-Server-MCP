// Install the dedicated PC 26.4 registry without modifying the 26.3 protocol.
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'

const req = createRequire(import.meta.url)
const root = dirname(req.resolve('minecraft-data/package.json'))
const data = join(root, 'minecraft-data/data')
const source = fileURLToPath(new URL('../vendor/minecraft-data/', import.meta.url))
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const hash = content => createHash('sha256').update(content).digest('hex')
const overlay = read(join(source, 'overlay-26.4.json'))
const files = new Map()
function stage (file, content) {
  if (existsSync(file) && readFileSync(file).equals(Buffer.from(content))) return
  files.set(file, content)
}
if (req('minecraft-data/package.json').version !== '3.119.0' ||
    overlay.versions[0].version !== 778 || overlay.versions[0].minecraftVersion !== '26.4') {
  throw Error('Unexpected data package or PC 26.4 metadata')
}
const dest = join(data, 'pc/26.4')
for (const [name, digest] of Object.entries(overlay.sha256)) {
  if (!/^[a-zA-Z]+\.json$/.test(name)) throw Error('Invalid registry path')
  const content = readFileSync(join(source, 'pc/26.4', name))
  const file = join(dest, name)
  if (hash(content) !== digest || (existsSync(file) && hash(readFileSync(file)) !== digest)) {
    throw Error('Unrecognized 26.4 registry: ' + name)
  }
  stage(file, content)
}
// Same two public fields as node-minecraft-data #476. The pinned loader
// is generated separately from data.js; fail on an unfamiliar loader.
const loader = join(root, 'lib/loader.js')
const body = readFileSync(loader, 'utf8')
const fields = '    recipes: mcData.recipes,'
const exposed = fields + '\n    vanillaRecipes: mcData.vanillaRecipes,\n    registries: mcData.registries,'
if (hash(body) === overlay.loaderSha256) stage(loader, body.replace(fields, exposed))
else if (hash(body) !== overlay.extendedLoaderSha256) throw Error('Unrecognized minecraft-data loader')

const pathsFile = join(data, 'dataPaths.json')
const paths = read(pathsFile)
if (paths.pc['26.4'] && JSON.stringify(paths.pc['26.4']) !== JSON.stringify(overlay.paths)) throw Error('Unexpected 26.4 paths')
paths.pc['26.4'] = overlay.paths
// Mojang reports: blocks, commands, packets and registries match exactly.
// Use the shared data, not a 778 handshake: the patch has its own wire ID.
const patch = { ...overlay.versions[0], minecraftVersion: '26.4.1', version: 779, dataVersion: 5141 }
const patchDir = join(data, 'pc/26.4.1')
const patchPaths = { ...overlay.paths, version: 'pc/26.4.1' }
const patchFile = join(patchDir, 'version.json')
const patchInfo = JSON.stringify({ version: 779, minecraftVersion: '26.4.1', majorVersion: '26.4', releaseType: 'release' }, null, 2) + '\n'
if ((paths.pc['26.4.1'] && JSON.stringify(paths.pc['26.4.1']) !== JSON.stringify(patchPaths)) ||
    (existsSync(patchFile) && readFileSync(patchFile, 'utf8') !== patchInfo)) throw Error('Unexpected 26.4.1 registry')
paths.pc['26.4.1'] = patchPaths
mkdirSync(patchDir, { recursive: true })
stage(patchFile, patchInfo)
stage(pathsFile, JSON.stringify(paths, null, 2) + '\n')
for (const [name, merge] of Object.entries({
  features: xs => [...xs.filter(x => !overlay.features.some(y => y.name === x.name)), ...overlay.features],
  protocolVersions: xs => [patch, ...overlay.versions, ...xs.filter(x => !['26.4', '26.4.1'].includes(x.minecraftVersion))],
  versions: xs => [...xs.filter(x => !['26.4', '26.4.1'].includes(x)), '26.4', '26.4.1']
})) {
  const file = join(data, 'pc/common', name + '.json')
  stage(file, JSON.stringify(merge(read(file)), null, 2) + '\n')
}
mkdirSync(dest, { recursive: true })
for (const [file, content] of files) {
  const tmp = file + '.' + process.pid + '.tmp'
  writeFileSync(tmp, content, {flag: 'wx'})
  renameSync(tmp, file)
}
await import(pathToFileURL(join(root, 'bin/generate_data.js')))
const mc = req('minecraft-data')
const native = mc('26.4')
if (native?.version.version !== 778 || !native.protocol || !native.registries || !native.vanillaRecipes ||
    !native.blocksByName.packed_ice_bricks || !native.entitiesByName.frostbite ||
    mc('26.3')?.version.version !== 777 || mc('26.2')?.version.version !== 776) {
  throw Error('Native data validation failed (26.2/26.3/26.4)')
}
if (mc('26.4.1')?.version.version !== 779 || mc('26.4.1').version.dataVersion !== 5141 ||
    !mc('26.4.1').protocol || !mc('26.4.1').blocksByName.packed_ice_bricks) throw Error('Missing 779 registry')
console.log('Installed native minecraft-data 26.4 (778) and 26.4.1 (779)')
