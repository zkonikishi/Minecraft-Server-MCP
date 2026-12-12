import {access, stat} from 'node:fs/promises'
import {constants} from 'node:fs'

const labels = {
  'dist-entry-missing': 'The compiled MCP entry dist/main.js is missing.',
  'dist-entry-invalid': 'The compiled MCP entry dist/main.js is not a readable file.',
  'qa-dependencies-unavailable': 'The local MCP SDK could not be loaded.',
  'stdio-spawn-failed': 'The QA runner could not start the Node.js child.',
  'stdio-child-exited': 'The MCP child closed stdio before the current operation completed.',
  'stdio-timeout': 'The MCP child did not respond before the QA deadline.',
  'stdio-initialize-failed': 'The MCP child did not complete the stdio initialize handshake.',
  'stdio-shutdown-failed': 'The MCP child did not exit normally after the QA run.',
  'catalog-incompatible': 'The MCP tool catalog does not match the required headless schemas.',
  'approved-build-mismatch': 'The selected build does not match the independently approved fingerprint.',
  'build-fingerprint-unavailable': 'The selected local runtime could not be fingerprinted.',
  'build-changed-during-run': 'The selected runtime no longer matches approval at a gate boundary.',
  'synthetic-control-mismatch': 'A synthetic player probe did not produce the expected refusal.',
  'invalid-arguments': 'The QA arguments do not match this command.',
  'qa-check-failed': 'The headless QA checks did not complete successfully.'
}
const build = 'npm run build'
const install = 'npm ci'
const rerun = 'Rerun the same headless QA command from the checkout root.'
const checkNode = 'Check that node --version runs with a Node.js version supported by this checkout.'
const actions = {
  'dist-entry-missing': [install, build, rerun],
  'dist-entry-invalid': ['Check that dist/main.js is a readable file, then rebuild this checkout.', build, rerun],
  'qa-dependencies-unavailable': [install, build, rerun],
  'stdio-spawn-failed': [checkNode, rerun],
  'stdio-child-exited': [checkNode, install, build, rerun],
  'stdio-timeout': [checkNode, build, rerun],
  'stdio-initialize-failed': [checkNode, install, build, rerun],
  'stdio-shutdown-failed': [build, rerun],
  'catalog-incompatible': ['Build the intended MCP source candidate and rerun without substituting an older dist.'],
  'approved-build-mismatch': ['Select the approved checkout and verify its independent SHA-256 before retrying.'],
  'build-fingerprint-unavailable': ['Use an absolute local checkout with a complete build and no linked runtime artifacts.'],
  'build-changed-during-run': ['Freeze the selected build and rerun with a new run ID; do not reuse this receipt.'],
  'synthetic-control-mismatch': ['Check the reported synthetic fixture and refusal in this checkout. Do not substitute a live server.'],
  'invalid-arguments': ['See docs/headless-stdio.md for the accepted arguments.'],
  'qa-check-failed': ['See docs/headless-stdio.md for this check’s local prerequisites.', build, rerun]
}
const phases = new Set(['entry', 'dependencies', 'spawn', 'initialize', 'catalog', 'exchange', 'scenario', 'shutdown', 'arguments', 'verify', 'build-binding'])

export class HeadlessFailure extends Error {
  constructor(code, phase, exitCode, exitCodeSource = 'os-child-close') {
    super(labels[code])
    this.code = code
    this.phase = phase
    this.exitCode = exitCode
    this.exitCodeSource = exitCodeSource
  }
}

const portableExitHosts = new Set(['linux','darwin','freebsd','openbsd','netbsd','sunos','aix','android','haiku','cygwin'])
export function validHeadlessExitCode(code, platform = null) {
  if (!Number.isInteger(code)) return false
  if (platform === 'win32') return code >= -2147483648 && code <= 4294967295
  return (platform === null || portableExitHosts.has(platform)) && code >= 0 && code <= 255
}

export function headlessFailure(error) {
  // Never serialize a raw exception, command line, path, child stderr or environment.
  const safe = error instanceof HeadlessFailure && Object.hasOwn(labels, error.code) && phases.has(error.phase)
  const code = safe ? error.code : 'qa-check-failed'
  return {code, phase:safe ? error.phase : 'verify', error:labels[code], actions:actions[code],
    ...(safe && validHeadlessExitCode(error.exitCode, process.platform) ?
      {exitCode:error.exitCode, exitCodePlatform:process.platform,
        ...(['os-child-close','fixture-exit-audit'].includes(error.exitCodeSource) ? {exitCodeSource:error.exitCodeSource} : {})} : {})}
}

export async function requireHeadlessEntry(entry) {
  try {
    if (!(await stat(entry)).isFile()) throw new HeadlessFailure('dist-entry-invalid', 'entry')
    await access(entry, constants.R_OK)
  } catch (error) {
    throw new HeadlessFailure(error?.code === 'ENOENT' ? 'dist-entry-missing' : 'dist-entry-invalid', 'entry')
  }
}

// The test child needs only platform/runtime plumbing and these explicit fixture flags.
// In particular, do not forward arbitrary secrets or Node injection options.
const inherited = new Set([
  'APPDATA','HOMEDRIVE','HOMEPATH','LOCALAPPDATA','PATH','PROCESSOR_ARCHITECTURE',
  'SYSTEMDRIVE','SYSTEMROOT','TEMP','TMP','TMPDIR','USERNAME','USERPROFILE',
  'PROGRAMFILES','WINDIR','HOME','LOGNAME','SHELL','TERM','USER','LANG','LC_ALL'
])
export function headlessChildEnv(fixture) {
  return {...Object.fromEntries(Object.entries(process.env).filter(([key,value]) =>
    inherited.has(key.toUpperCase()) && !value?.startsWith('()'))), ...fixture, NODE_OPTIONS:''}
}
