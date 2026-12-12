import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duration, progressWriter, sampleSession } from './soak.mjs'

test('only native accepts a bounded soak run', () => {
  assert.equal(duration(undefined, 'via-plugin'), 0)
  assert.equal(duration('2', 'native'), 7200000)
  assert.equal(duration('24', 'native'), 86400000)
  assert.throws(() => duration('24', 'via-plugin'))
  assert.throws(() => duration('0', 'native'))
})

test('sampler requires uninterrupted observations, not just elapsed wall time', async () => {
  let clock = 0
  let sessions = 1
  const call = async name => name === 'get-connection-status'
    ? { state: 'connected', sessions, rssBytes: 512 }
    : JSON.stringify({ gameMode: 'survival', connection: { clientVersion: '26.4' } })
  const run = gap => sampleSession(120000, call, () => {}, () => clock, async ms => { clock += ms + gap })
  assert.equal((await run(0)).samples, 3)
  await assert.rejects(run(31000), /Sampling interrupted/)
  sessions = 2
  await assert.rejects(run(0))
})

test('progress can be replaced on disk without overwriting final receipts', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-soak-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const write = progressWriter(dir)
  write({samples: 1})
  write({samples: 2})
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'soak-progress.json'), 'utf8')), {samples: 2})
})
