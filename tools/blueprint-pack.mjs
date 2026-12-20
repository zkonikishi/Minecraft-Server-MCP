import { encodeSchematic } from '../dist/tools/schematic-writer.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { importBlueprint } from '../dist/tools/blueprint-model.js'
import { compileProject } from '../dist/tools/project-layout.js'

// Local operator utility only. An MCP caller cannot specify an output path,
// write a world, run a command, or install a data pack.
export function generateBlueprint (source, target, rotate = 0, mirror = 'none') {
  const file = resolve(source)
  const design = importBlueprint({ file: basename(file), rotate, mirror }, dirname(file))
  const id = 'build_' + design.blueprintId.slice(0, 16)
  const script = compileProject({ size: design.size, parts: design.cells })
  mkdirSync(target)
  const dir = join(target, 'data', 'mcp_blueprints', 'function')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, id + '.mcfunction'), script, { flag: 'wx' })
  writeFileSync(join(target, 'pack.mcmeta'), JSON.stringify({ pack: {
    description: 'MCP blueprint ' + id, min_format: [129, 0], max_format: [129, 0]
  } }), { flag: 'wx' })
  return { id, blueprintId: design.blueprintId, size: design.size, blocks: design.blocks,
    command: '/execute positioned X Y Z run function mcp_blueprints:' + id }
}

export function generateSchematic (source, target, rotate = 0, mirror = 'none') {
  const file = resolve(source)
  if (!target.endsWith('.schem')) throw Error('Choose a new .schem file')
  const design = importBlueprint({file:basename(file), rotate, mirror}, dirname(file))
  const data = encodeSchematic(design)
  writeFileSync(target, data, {flag:'wx'})
  return {file:basename(target), blueprintId:design.blueprintId, size:design.size, blocks:design.blocks, bytes:data.length}
}

// macOS can expose /var and /private/var for the same entry file.
if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  const args = process.argv.slice(2)
  const schematic = args[0] === '--schem'
  if (schematic) args.shift()
  const [input, output, degrees, mirror] = args
  if (!input || !output || args.length > 4) throw Error('Usage: node tools/blueprint-pack.mjs [--schem] FILE NEW_OUTPUT [0|90|180|270] [none|x|z]')
  const generate = schematic ? generateSchematic : generateBlueprint
  console.log(JSON.stringify(generate(input, output, Number(degrees ?? 0), mirror)))
}
