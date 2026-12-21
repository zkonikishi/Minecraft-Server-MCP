// Build only our adapter, against the exact external ViaProxy jar tested in QA.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const [input, output] = process.argv.slice(2)
if (!input || !output || existsSync(output)) throw Error('Usage: node bridge/via/build.mjs ViaProxy-3.5.1.jar NEW_OUTPUT.jar')
const digest = createHash('sha256').update(readFileSync(input)).digest('hex')
// The second pin is ViaVersion/ViaProxy Actions build 50510545040 (fix #819).
if (!['d2e5a69bea90e3b5d9e1c8be182070f9af22b008d1ba2ddae998bd3961be660c',
  '289ade4dea1161e3929ff2af98ebd768b9fc53dbc2e2bd78573b5d8fcbbdbb57'].includes(digest)) {
  throw Error('Expected ViaProxy 3.5.1 or the verified 3.5.2-SNAPSHOT from Actions run 50510545040')
}
const { version } = JSON.parse(readFileSync(join(here, '../../package.json'), 'utf8'))
const work = mkdtempSync(join(tmpdir(), 'mcp-via-'))
const run = (name, args) => execFileSync(name, args, { cwd: work, windowsHide: true, stdio: 'inherit' })
run('javac', ['--release', '17', '-proc:none', '-encoding', 'UTF-8', '-cp', resolve(input), '-d', '.', join(here, 'ViaConfig.java')])
writeFileSync(join(work, 'viaproxy.yml'), `name: MCPViaConfig
author: MinecraftServerMCP
version: '${version}'
main: mcp.via.ViaConfig
`)
copyFileSync(join(here, '../../LICENSE'), join(work, 'LICENSE'))
run('jar', ['--create', '--file', resolve(output), '--date=2026-01-01T00:00:00Z', 'mcp', 'viaproxy.yml', 'LICENSE'])
