// For trusted local candidates only. Keep gates.cjs pinned to the published artifact.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'

const read = file => JSON.parse(readFileSync(file, 'utf8'))

export function candidateClient (folder, work) {
  assert.ok(['linux','win32','darwin'].includes(process.platform))
  const windows = process.platform === 'win32'
  const runtime = windows ? 'runtime/node.exe' : 'runtime/node'
  const root = resolve(folder)
  const pkg = read(new URL('../../package.json', import.meta.url))
  const app = read(join(root, 'app/package.json'))
  assert.equal(app.name, pkg.name)
  assert.equal(app.version, pkg.version)
  assert.equal(app.description, pkg.description)
  assert.equal(app.license, 'AGPL-3.0-only')
  assert.equal(app.license, pkg.license)
  const homepage = process.env.GITHUB_ACTIONS === 'true'
    ? 'https://github.com/' + process.env.GITHUB_REPOSITORY + '/tree/' + process.env.GITHUB_SHA
    : pkg.homepage
  assert.equal(app.homepage, homepage)
  for (const file of ['LICENSE', 'NOTICE', 'LICENSES/Apache-2.0.txt', 'vendor/minecraft-data/SOURCE.md']) {
    assert.deepEqual(readFileSync(join(root, file)), readFileSync(new URL('../../' + file, import.meta.url)))
  }
  const config = read(join(root, 'mcp-config.example.json')).mcpServers['minecraft-server']
  assert.ok(config.command.endsWith('/' + runtime))
  assert.ok(config.args[0].endsWith('/app/dist/main.js'))
  assert.deepEqual(config.args.slice(1), ['--host', '127.0.0.1', '--port', '25565', '--username', 'LLMBot',
    '--auth', 'offline', '--connection-mode', 'native', '--version', '26.4'])
  const command = join(root, runtime)
  const entry = join(root, 'app/dist/main.js')
  for (const file of [command, entry, join(root, 'runtime/LICENSE'), join(root, 'app/game-runtime/LICENSE')]) {
    assert.ok(existsSync(file), 'Missing release file: ' + file)
  }
  const cwd = join(work, 'portable-profile')
  mkdirSync(cwd)
  const env = {
    PATH: windows ? join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin', USERPROFILE: cwd, HOME: cwd,
    APPDATA: cwd, LOCALAPPDATA: cwd, TMP: cwd, TEMP: cwd, NODE_PATH: '', NODE_OPTIONS: ''
  }
  return { command, cwd, entry, env, homepage, version: pkg.version }
}
