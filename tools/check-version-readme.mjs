import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const git = (...args) => execFileSync('git',args,{encoding:'utf8'})
const sha = s => /^[a-f0-9]{40}$/i.test(s || '')
const [arg, head='HEAD', ...extra] = process.argv.slice(2)
const local = arg === '--npm-preversion', initial = arg === '--initial'
if (extra.length || (!local && !initial && !sha(arg)) || (head !== 'HEAD' && !sha(head)) || (local && process.argv.length !== 3))
  throw Error('Usage: check-version-readme.mjs BASE_SHA [HEAD_SHA] | --initial HEAD_SHA | --npm-preversion')

const base = local ? 'HEAD' : arg
const revision = (ref,file) => git('show',ref+':'+file)
const versionAt = ref => JSON.parse(revision(ref,'package.json')).version
// preversion receives npm's resolved target (including patch/preid expansion) before it writes either manifest.
// Only staged READMEs count locally: npm does not stage documentation for the maintainer.
const readManifest = file => local ? readFileSync(file,'utf8') : revision(head,file)
const current = JSON.parse(readManifest('package.json')).version
const lock = JSON.parse(readManifest('package-lock.json'))
if (typeof current !== 'string' || !current || lock.version !== current || lock.packages?.['']?.version !== current)
  throw Error('Root npm version mismatch: package.json, package-lock.json version and packages[""].version must agree')
const version = local ? process.env.npm_new_version : current
if (local && (process.env.npm_old_version !== current || !version)) throw Error('Run this gate through npm version; expected npm’s resolved old and new versions')
if (!initial && versionAt(base) === version) {
  console.log('Project version unchanged; npm manifests agree. README gate not required.')
} else {
  const localeReadme = /^README(?:[._-][a-z]{2,3}(?:[-_][a-z0-9]{2,8})*)?\.md$/i
  const names = raw => raw.split('\0').filter(n=>localeReadme.test(n))
  const tree = ref => names(git('ls-tree','--name-only','-z',ref))
  const oldFiles = initial ? [] : tree(base)
  const files = new Set(local ? names(git('ls-files','--cached','-z')) : tree(head))
  const required = new Set(['README.md','README.en.md',...oldFiles,...files])
  const changed = initial ? files : new Set(git('diff', ...(local ? ['--cached',base] : [base,head]),'--no-renames','--name-only','-z','--').split('\0'))
  const states = new Set()
  for (const file of required) {
    if (!files.has(file)) throw Error('Version bump removed required README: '+file)
    if (!changed.has(file)) throw Error('Version bump requires an update to '+file+(local ? ' in the Git index; stage the release notes first' : ''))
    const lines = (local ? revision('',file) : revision(head,file)).split(/\r?\n/).filter(line=>/^<!-- project-version:/.test(line))
    const marker = lines.length === 1 && /^<!-- project-version: ([^;\s]+); status: (development|prerelease|released) -->$/.exec(lines[0])
    if (!marker || marker[1] !== version) throw Error('Expected a single current version/status marker in '+file)
    states.add(marker[2])
  }
  if(states.size!==1) throw Error('Release states disagree across root READMEs')
  console.log((initial?'Root README baseline valid for ':'Root READMEs updated for ')+version+' ('+[...states][0]+'): '+[...required].join(', ')+'; review user-facing notes before release.')
}
