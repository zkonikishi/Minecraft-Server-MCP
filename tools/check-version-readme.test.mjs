import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

// Each test worker creates private repositories. Never stage fixture files
// in the invoking developer's alternate Git index or work tree.
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) {
  delete process.env[key]
}

const gate=fileURLToPath(new URL('./check-version-readme.mjs',import.meta.url))
const names=['README.md','README.en.md','README.zh-TW.md']
const doc=(v,status='development')=>`<!-- project-version: ${v}; status: ${status} -->\n\nChanges in ${v}.\n`
for(const [label,kind,pass] of [
  ['no bump: documentation is not required','same',true],
  ['bump updates every shipped language','all',true],
  ['existing third language left on previous version','stale',false],
  ['existing third language removed during the bump','removed',false],
  ['new third language advertises the old version','new-stale',false],
  ['different release states across languages','status',false],
  ['contradictory markers in the same translation','ambiguous',false],
  ['non-language root documentation does not require a project marker','ordinary',true],
  ['default shipped English translation cannot disappear','no-English',false]
]){
 test(label,()=>{
   const cwd=mkdtempSync(path.join(tmpdir(),'oo readme gate-'))
   const git=(...args)=>execFileSync('git',['-c','user.name=Gate Test','-c','user.email=qa@invalid.test','-c','commit.gpgsign=false','-c','core.hooksPath='+path.join(cwd,'no-hooks'),...args],{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
   const write=(name,data)=>writeFileSync(path.join(cwd,name),data)
   const pkg=v=>{write('package.json',JSON.stringify({version:v}));write('package-lock.json',JSON.stringify({version:v,lockfileVersion:3,packages:{'':{version:v}}}))}
   try {
     git('init','-q');pkg('1.0.0')
     for(const n of names)if(kind!=='new-stale'||n!==names[2])write(n,doc('1.0.0'))
     write('README.architecture.md','Local architecture notes\n');git('add','.');git('commit','-qm','baseline')
     const base=git('rev-parse','HEAD')
     if(kind==='same')write('other.txt','code only')
     else {
       pkg('1.1.0')
       for(const n of names){
         if(kind==='no-English'&&n===names[1] || kind==='removed'&&n===names[2])rmSync(path.join(cwd,n))
         else if(kind==='stale'&&n===names[2])continue
         else if(kind==='new-stale'&&n===names[2])write(n,doc('1.0.0'))
         else if(kind==='status'&&n===names[2])write(n,doc('1.1.0','released'))
         else if(kind==='ambiguous'&&n===names[2])write(n,doc('1.1.0')+doc('1.0.0','released'))
         else write(n,doc('1.1.0'))
       }
     }
     git('add','-A');git('commit','-qm','change')
     const result=spawnSync(process.execPath,[gate,base,git('rev-parse','HEAD')],{cwd,encoding:'utf8'})
     assert.equal(result.error,undefined);assert.equal(result.status===0,pass,result.stderr||result.stdout)
   }finally{rmSync(cwd,{recursive:true,force:true})}
 })
}
