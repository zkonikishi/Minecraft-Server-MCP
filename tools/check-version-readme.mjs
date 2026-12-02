import { execFileSync } from 'node:child_process'
const [base, head = 'HEAD'] = process.argv.slice(2)
if (!/^[a-f0-9]{40}$/i.test(base || '') || !(head === 'HEAD' || /^[a-f0-9]{40}$/i.test(head))) throw Error('Usage: node tools/check-version-readme.mjs BASE_SHA [HEAD_SHA]')
const git = (...args) => execFileSync('git',args,{encoding:'utf8'})
const read = (ref,file) => git('show',ref+':'+file)
const version = ref => JSON.parse(read(ref,'package.json')).version
const v=version(head)
if(version(base)===v) console.log('Project version unchanged; README gate not required.')
else {
  const files = git('diff','--name-only',base,head,'--').trim().split('\n')
  const esc=v.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
  const status=[]
  for(const file of ['README.md','README.en.md']){
    if(!files.includes(file)) throw Error('Version bump requires an update to '+file)
    const line=read(head,file).match(new RegExp('^<!-- project-version: '+esc+'; status: (development|prerelease|released) -->$','m'))
    if(!line) throw Error('Missing exact version/status marker in '+file)
    status.push(line[1])
  }
  if(status[0]!==status[1])throw Error('Bilingual release states disagree')
  console.log('Both README files updated for '+v+' ('+status[0]+'); review user-facing notes before release.')
}
