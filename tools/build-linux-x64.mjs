// Keep the original Linux entry point; both Unix platforms use one packager.
import assert from 'node:assert/strict'
assert.equal(process.platform, 'linux')
assert.equal(process.arch, 'x64')
await import('./build-posix.mjs')
