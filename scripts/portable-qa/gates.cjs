'use strict'
const { stripVTControlCharacters } = require('node:util')
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const assert = require('node:assert/strict')

const artifact = Object.freeze({
  name: 'Minecraft-Server-MCP-v2.0.4-windows-x64', version: '2.0.4', mc: '26.3',
  commit: 'b787b489bbe3aa9e615cdef77f471b4ffdaad3c8',
  sha256: 'de00e8d6edd81d7b09b626cd3abe4c0c0f7e88d4c00a35456397bd6b57b2b06d',
  tools: 50
})
const hosts = Object.freeze({
  Folia: { build: 30, sha256: 'a49e498c4973edbd1aaac2ca72da72e06ad8d423842f6a9595fab60e33f07cab' },
  Paper: { build: 271, sha256: '16d3cbb26612f6d76468ba9e5c4245f80ae92e8f7264da82d3e1bbf36ef26680' }
})
const player = 'PortableProbe'
async function hash(file) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(file)) h.update(chunk)
  return h.digest('hex')
}
function checkHashes(zip, jar, platform) {
  assert(Object.hasOwn(hosts, platform), 'unknown fixture platform')
  assert.equal(zip, artifact.sha256, 'wrong portable archive')
  assert.equal(jar, hosts[platform].sha256, 'wrong fixture server jar')
}
function ready(log, platform, samples) {
  const clean = stripVTControlCharacters(log)
  const banner = new RegExp('\\[bootstrap\\] Loading ' + platform + ' 26\\.3-' + hosts[platform].build + '(?![0-9])[^\\r\\n]* for Minecraft 26\\.3(?:\\s|$)')
  return banner.test(clean) && /Done \([\d.]+s\)!/.test(clean) &&
    samples.some(a => a.address === '127.0.0.1') && samples.every(a => a.address === '127.0.0.1')
}
// The fixture is a stationary player on a flat world. Compare block positions, not
// fractional doubles; a different block is a failed observation, not a tolerance.
function loginBlock(log) {
  const line = stripVTControlCharacters(log).split(/\r?\n/).find(s =>
    /:\s*PortableProbe\[\/127\.0\.0\.1:\d+\] logged in with entity id \d+ at \(\[minecraft:overworld\]/.test(s))
  const m = line?.match(/at \(\[minecraft:overworld\](-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+)\)/)
  return m && m.slice(1).every(s => Number.isFinite(Number(s))) ? m.slice(1).map(s => Math.floor(Number(s))) : null
}
function block(text) {
  const m = /^Current position: \((-?\d+), (-?\d+), (-?\d+)\)$/.exec(text)
  assert(m, 'MCP did not return a block position')
  return m.slice(1).map(Number)
}
function pass(r) {
  return r.observationsComplete === true && r.clientExit === 0 && r.hostExit === 0 &&
    r.clientForced === false && r.hostForced === false && r.portReleased === true && !r.failure
}
module.exports = { artifact, hosts, player, hash, checkHashes, ready, loginBlock, block, pass }
