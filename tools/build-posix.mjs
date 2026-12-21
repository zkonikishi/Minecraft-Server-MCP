// Run on native Linux x64/arm64 or macOS x64/arm64 with a fresh production npm ci --omit=dev installation.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = f => readFileSync(f, 'utf8')
const mac = process.platform === 'darwin'
assert.ok(mac ? ['arm64', 'x64'].includes(process.arch) : process.platform === 'linux' && ['arm64','x64'].includes(process.arch))
const platform = mac ? 'macos-' + process.arch : 'linux-' + process.arch
assert.equal(process.version, 'v24.24.0')
assert.equal(process.argv.length, 4, 'Usage: node tools/build-posix.mjs PRODUCTION_DIR OUTPUT_DIR')
const [prod, out] = process.argv.slice(2).map(p => resolve(p))
assert.notEqual(prod, resolve(root))
for (const f of ['package.json', 'package-lock.json']) assert.equal(read(join(root, f)), read(join(prod, f)))
assert.ok(!existsSync(join(prod, 'node_modules/ava')))
const pkg = JSON.parse(read(join(root, 'package.json')))
assert.match(pkg.version, /^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/)
const status = pkg.version.includes('-') ? 'prerelease' : 'released'
for (const f of ['README.md', 'README.en.md']) {
  assert.ok(read(join(root, f)).includes('<!-- project-version: ' + pkg.version + '; status: ' + status + ' -->'))
}
mkdirSync(out, {recursive:true})
const name = 'Minecraft-Server-MCP-v' + pkg.version + '-' + platform
const archive = join(out, name + '.tar.gz')
assert.ok(!existsSync(archive), 'Refusing to overwrite an archive')
const work = mkdtempSync(join(out, '.stage-'))
const target = join(work, name)
for (const folder of ['app/game-runtime', 'runtime', 'docs']) mkdirSync(join(target, folder), {recursive:true})
function copy (from, to) {
  cpSync(from, join(target, to), {recursive:true, filter (path) {
    const file = basename(path)
    if (/^(\.git|\.github|\.cache|\.bin|\.env(\..*)?|\.npmrc|\.package-lock\.json)$|\.log$/.test(file)) return false
    assert.ok(!lstatSync(path).isSymbolicLink(), 'Unexpected link: ' + file)
    return true
  }})
}
function json (file, obj) {
  writeFileSync(join(target, file), JSON.stringify(obj, null, 2) + '\n', {flag:'wx'})
}
copy(process.execPath, 'runtime/node')
copy(resolve(dirname(process.execPath), '../LICENSE'), 'runtime/LICENSE')
for (const file of ['LICENSE', 'NOTICE', 'LICENSES/Apache-2.0.txt', 'vendor/minecraft-data/SOURCE.md', 'package-lock.json', 'game-runtime/lib/pc264/LICENSE']) copy(join(root, file), file)
const os = mac ? 'macOS' : 'Linux'
const guide = readFileSync(join(root, mac ? 'docs/macos-portable.md' : 'docs/linux-portable.md'), 'utf8')
const heading = '# Minecraft Server MCP · ' + os
writeFileSync(join(target, 'README.md'), guide.replace(heading, heading + ' ' + process.arch), { flag: 'wx' })
for (const doc of ['blueprints.md','fabrication.md','dungeons.md','engineering.md','engineering-status.md','work-board.html','logic-rooms-2.8.md','projects-2.7.md','building-2.6.md','platform-2.5.md','roadmap-2x.md','capabilities.md','via-compatibility.md','via-survival.md','native-26.4.md','gameplay-26.4.md','navigation.md','candidate-acceptance.md']) {
  copy(join(root, 'docs', doc), 'docs/' + doc)
}
for (const f of ['index.js','lib','package.json','LICENSE']) copy(join(root,'game-runtime',f), 'app/game-runtime/' + f)
copy(join(root,'tools/blueprint-pack.mjs'),'app/tools/blueprint-pack.mjs')
copy(join(root,'tools/dungeon-pack.mjs'),'app/tools/dungeon-pack.mjs')
for (const f of ['sample.json','home.json','smelter.json','district.json','arcade.json','dungeon.json','automatic.json','Moonwalk.json']) copy(join(root,'examples/blueprints',f),'examples/blueprints/'+f)
copy(join(prod,'node_modules'),'app/node_modules')
const fields = ['name','version','description','license','homepage','type','main','engines','private','imports','dependencies']
if (process.env.GITHUB_ACTIONS === 'true') {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = process.env
  assert.match(repo, /^[\w.-]+\/[\w.-]+$/)
  assert.match(sha, /^[a-f0-9]{40}$/)
  pkg.homepage = 'https://github.com/' + repo + '/tree/' + sha
}
json('app/package.json', Object.fromEntries(fields.map(f=>[f,pkg[f]])))
const path = (mac ? '/Users/REPLACE_ME/Applications/' : '/opt/') + name
json('mcp-config.example.json', {mcpServers:{'minecraft-server':{
  command: path + '/runtime/node',
  args:[path + '/app/dist/main.js', '--host','127.0.0.1','--port','25565','--username','LLMBot','--auth','offline','--connection-mode','native','--version','26.4']
}}})
execFileSync(process.execPath, [join(root,'node_modules/typescript/bin/tsc6'),'-p',join(root,'tsconfig.build.json'),
  '--outDir', join(target,'app/dist'), '--declaration','false'], {stdio:'inherit'})
execFileSync(join(target,'runtime/node'), ['-e', "for(const [v,p] of [['26.2',776],['26.3',777],['26.4',778],['26.4.1',779]])if(require('minecraft-data')(v)?.version.version!==p)throw Error(v)"],
  {cwd:join(target,'app'), env:{NODE_PATH:'',NODE_OPTIONS:''}})
execFileSync(process.execPath, [join(root,'tools/project-pack.mjs'),join(target,'app/dist'),join(target,'mcp_projects')], {stdio:'inherit'})
const flags = mac ? [] : ['--sort=name','--owner=0','--group=0','--numeric-owner']
execFileSync('tar', [...flags,'-czf',archive,'-C',work,name], {env:{...process.env,COPYFILE_DISABLE:'1'}})
console.log(archive)
