// Run only against an extracted candidate built from this checkout.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runHeadless } from '../qa/headless-stdio.mjs'
import { candidateClient } from './candidate.mjs'

assert.ok(['x64','arm64'].includes(process.arch))
assert.equal(process.platform, 'win32')
assert.ok(process.argv[2], 'Expected extracted Windows candidate directory')
const work = mkdtempSync(join(tmpdir(), 'mcp portable smoke-'))
const portable = candidateClient(process.argv[2], work)
const report = await runHeadless(undefined, undefined, portable)
assert.equal(report.status, 'compatible')
assert.ok(report.guardClosed && report.childrenExited)
console.log(JSON.stringify({ candidate: portable.version, arch: process.arch, ...report }))
