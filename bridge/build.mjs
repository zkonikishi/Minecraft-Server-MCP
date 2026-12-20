// Compile against a local, already-installed Paper distribution. No vendor jars are bundled.
import { readdirSync, mkdtempSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
const [server,out] = process.argv.slice(2)
if (!server || !out || existsSync(out)) throw Error('Usage: node bridge/build.mjs PAPER_ROOT NEW_OUTPUT.jar')
const build = mkdtempSync(join(dirname(resolve(out)), 'bridge-build-'))
const jars = join(resolve(server), 'libraries')
const plugins = join(resolve(server), 'plugins')
const dependencies = ['MythicMobs','MythicDungeons'].map(name=>{
  const matches = readdirSync(plugins).filter(f=>f.startsWith(name)&&f.endsWith('.jar'))
  if(matches.length!==1)throw Error('Expected exactly one '+name+' jar')
  return join(plugins,matches[0])
})
for(const f of readdirSync(jars,{recursive:true}).sort().reverse()){
  if(f.endsWith('.jar') && (!f.includes('paper-api')||f.includes('26.4')))dependencies.push(join(jars,f))
}
const classes=join(build,'classes')
mkdirSync(classes)
const args=join(build,'args')
writeFileSync(args,'-proc:none -encoding UTF-8 --release 25 -classpath "' + dependencies.join(delimiter).replaceAll('\\','/') + '"')
execFileSync('javac',['@'+args,'-d',classes,join(here,'DungeonBridge.java')],{stdio:'inherit'})
copyFileSync(join(here,'plugin.yml'),join(classes,'plugin.yml'))
const legal=join(classes,'META-INF')
mkdirSync(legal)
for (const file of ['LICENSE','NOTICE','LICENSES/Apache-2.0.txt']) {
  copyFileSync(join(here,'..',file),join(legal,file.split('/').pop()))
}
copyFileSync(join(here,'DungeonBridge.java'),join(legal,'DungeonBridge.java'))
copyFileSync(join(here,'build.mjs'),join(legal,'build.mjs'))
execFileSync('jar',['--create','--file',resolve(out),'-C',classes,'.'],{stdio:'inherit'})
