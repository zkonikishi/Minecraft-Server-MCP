import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function generate (dist, target) {
  const { catalog, compileProject } = await import(pathToFileURL(resolve(dist, 'tools/project-layout.js')).href)
  mkdirSync(target)
  const dir = join(target, 'data', 'mcp_projects', 'function')
  mkdirSync(dir, { recursive: true })
  for (const project of catalog()) {
    writeFileSync(join(dir, project.id + '.mcfunction'), compileProject(project), { flag: 'wx' })
  }
  writeFileSync(join(target, 'pack.mcmeta'), JSON.stringify({ pack: {
    description: 'Minecraft Server MCP projects for Java 26.4', min_format: [129, 0], max_format: [129, 0]
  } }) + '\n', { flag: 'wx' })
}

// macOS can expose /var and /private/var for the same entry file.
if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  if (process.argv.length !== 4) throw Error('Usage: node tools/project-pack.mjs dist NEW_OUTPUT_FOLDER')
  await generate(process.argv[2], process.argv[3])
}
