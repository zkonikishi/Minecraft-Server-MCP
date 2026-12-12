import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawnSync } from 'node:child_process'

// Each test worker creates private repositories. Never stage fixture files
// in the invoking developer's alternate Git index or work tree.
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) {
  delete process.env[key]
}

const gate=fileURLToPath(new URL('./check-version-readme.mjs',import.meta.url))
const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'))
const npm=process.env.npm_execpath || process.env.NPM_CLI_JS
const doc=v=>`<!-- project-version: ${v}; status: prerelease -->\n\nTest changes for ${v}.\n`

function fixture(t){
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'mcp npm version-'))
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}))
  const git=(...args)=>execFileSync('git',['-c','user.name=QA','-c','user.email=qa@invalid.test','-c','commit.gpgsign=false','-c','core.hooksPath='+path.join(cwd,'no-hooks'),...args],{cwd,encoding:'utf8',stdio:'pipe'}).trim()
  const write=(name,s)=>fs.writeFileSync(path.join(cwd,name),s)
  const json=(name,obj)=>write(name,JSON.stringify(obj,null,2)+'\n')
  const read=name=>JSON.parse(fs.readFileSync(path.join(cwd,name),'utf8'))
  const run=(...args)=>spawnSync(process.execPath,args,{cwd,encoding:'utf8',timeout:30000,env:{...process.env,npm_config_offline:'true',npm_config_ignore_scripts:'false',npm_config_update_notifier:'false',npm_config_cache:path.join(cwd,'.git','npm-cache')}})
  git('init','-q');fs.mkdirSync(path.join(cwd,'tools'));fs.copyFileSync(gate,path.join(cwd,'tools/check-version-readme.mjs'))
  json('package.json',{name:'fixture',version:'1.0.0',private:true,scripts:{preversion:pkg.scripts.preversion}})
  json('package-lock.json',{name:'fixture',version:'1.0.0',lockfileVersion:3,packages:{'':{name:'fixture',version:'1.0.0'}}})
  for(const f of ['README.md','README.en.md'])write(f,doc('1.0.0'))
  const commit=()=>{git('add','.');git('commit','-qm','fixture');return git('rev-parse','HEAD')}
  return {base:commit(),git,commit,run,write,read,json}
}

for(const [label,stage,pass] of [['missing both',0,false],['English only in worktree',1,false],['both staged',2,true]]){
  test('actual npm version prepatch, '+label,t=>{
    assert(npm && fs.existsSync(npm),'Use npm run test:readme-gate or set NPM_CLI_JS to the npm CLI file')
    const f=fixture(t), v='1.0.1-rc.0'
    if(stage){for(const n of ['README.md','README.en.md'])f.write(n,doc(v));f.git('add','README.md');if(stage===2)f.git('add','README.en.md')}
    const r=f.run(npm,'--no-git-tag-version','version','prepatch','--preid=rc','--offline')
    assert.equal(r.error,undefined);assert.equal(r.status===0,pass,r.stderr+r.stdout)
    if(!pass)assert.match(r.stderr+r.stdout,/requires an update to README/)
    const wanted=pass?v:'1.0.0'
    assert.equal(f.read('package.json').version,wanted);const lock=f.read('package-lock.json')
    assert.deepEqual([lock.version,lock.packages[''].version],[wanted,wanted])
    assert.equal(f.git('tag','--list'),'');assert.equal(f.git('rev-parse','HEAD'),f.base)
    if(pass){const r=f.run(gate,f.base,f.commit());assert.equal(r.status,0,r.stderr)}
  })
}
for(const kind of ['top','root','dep-only','new-branch-stale']){
  test('committed push comparison: '+kind,t=>{
    const f=fixture(t), lock=f.read('package-lock.json')
    if(kind==='top')lock.version='7.0.0'
    if(kind==='root')lock.packages[''].version='7.0.0'
    if(kind==='dep-only')lock.packages['node_modules/ordinary']={version:'7.0.0'}
    if(kind==='new-branch-stale')f.write('README.en.md',doc('0.9.0'))
    f.json('package-lock.json',lock)
    const r=f.run(gate,kind==='new-branch-stale'?'--initial':f.base,f.commit())
    assert.equal(r.error,undefined);assert.equal(r.status===0,kind==='dep-only',r.stderr+r.stdout)
    if(kind==='root'||kind==='top')assert.match(r.stderr,/Root npm version mismatch/)
  })
}
