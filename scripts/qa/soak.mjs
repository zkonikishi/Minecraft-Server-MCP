import assert from 'node:assert/strict'
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'

// Only this progress snapshot is replaceable. Final receipts remain create-only.
export function progressWriter (dir) {
  const file = join(dir, 'soak-progress.json')
  return summary => {
    writeFileSync(file + '.new', JSON.stringify(summary, null, 2), { flag: 'wx' })
    renameSync(file + '.new', file)
  }
}

export function duration (value, mode) {
  if (value === undefined) return 0
  assert.ok(mode === 'native' && ['2', '24'].includes(value), 'MCP_QA_SOAK_HOURS must be 2 or 24 on native')
  return Number(value) * 3600000
}

// The parent fixture also checks the disconnect log and process exit codes.
export async function sampleSession (ms, call, write, now = () => performance.now(), wait = sleep) {
  const start = now()
  const summary = { targetMs: ms, elapsedMs: 0, samples: 0, maxLatencyMs: 0, maxGapMs: 0, peakRssBytes: 0 }
  let previous = start
  for (;;) {
    const before = now()
    const status = await call('get-connection-status')
    assert.equal(status.state, 'connected')
    assert.equal(status.sessions, 1)
    assert.ok(Number.isSafeInteger(status.rssBytes) && status.rssBytes > 0)
    const state = JSON.parse(await call('get-player-state'))
    assert.equal(state.connection.clientVersion, '26.4')
    assert.equal(state.gameMode, 'survival')
    const after = now()
    summary.elapsedMs = Math.floor(after - start)
    summary.maxGapMs = Math.max(summary.maxGapMs, Math.ceil(after - previous))
    summary.maxLatencyMs = Math.max(summary.maxLatencyMs, Math.ceil(after - before))
    summary.peakRssBytes = Math.max(summary.peakRssBytes, status.rssBytes)
    summary.samples++
    write(summary)
    assert.ok(summary.maxGapMs <= 90000, 'Sampling interrupted; cannot count suspended time')
    if (summary.elapsedMs >= ms) return summary
    previous = after
    await wait(Math.min(60000, ms - summary.elapsedMs))
  }
}
