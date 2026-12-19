#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { collectCapabilities } from './capabilities-manifest.mjs';

const byName = (manifest, name) => {
  const found = manifest.tools.find(tool => tool.name === name);
  assert.ok(found, `manifest has no tool ${name}`);
  return found;
};
const availability = (manifest, name, expected) => {
  const tool = byName(manifest, name);
  assert.equal(tool.availability, expected, `${name}: ${JSON.stringify(tool)}`);
  return tool;
};
const argsFor = ({ version, connectionMode = 'native', backendVersion, behaviorMode = 'player', accessPolicy = 'legacy', instanceId, instanceRoot }) => {
  const args = ['--version', version, '--connection-mode', connectionMode, '--behavior-mode', behaviorMode,
    '--access-policy', accessPolicy];
  if (backendVersion) args.push('--backend-version', backendVersion);
  if (instanceId) args.push('--instance-id', instanceId, '--instance-root', instanceRoot);
  return args;
};

async function run({ out, entry = resolve('dist/main.js') }) {
  const work = mkdtempSync(join(tmpdir(), 'mcp-capabilities-'));
  const instanceRoot = join(work, 'instances');
  const engineeringRoot = join(work, 'board');
  mkdirSync(instanceRoot, { recursive: true });
  mkdirSync(join(instanceRoot, 'qa'), { recursive: true });
  mkdirSync(engineeringRoot, { recursive: true });
  const capture = args => collectCapabilities({ entry, args, env: {} });
  const manifests = {};
  try {
    // Native clients: source is configured (the guard never speaks Minecraft),
    // and the SDK tools/list is cross-checked against enabled inventory.
    const native264 = manifests.native264 = await capture(argsFor({ version: '26.4' }));
    assert.equal(native264.observed.source, 'configured');
    assert.equal(native264.observed.connectionState, 'disconnected');
    assert.equal(native264.observed.clientVersion, '26.4');
    assert.equal(native264.observed.clientProtocol, 778);
    assert.equal(native264.observed.mode, 'native');
    assert.equal(native264.observed.declaredBackendVersion, null);
    assert.equal(native264.observed.accessPolicy, 'legacy');
    availability(native264, 'get-position', 'enabled');
    availability(native264, 'get-navigation-status', 'enabled');
    availability(native264, 'measure-position', 'enabled');
    availability(native264, 'trade-with-villager', 'enabled');
    availability(native264, 'fly-to', 'disabled');
    const measure = byName(native264, 'measure-position').schema;
    assert.deepEqual(measure.required, ['x', 'y', 'z']);
    assert.deepEqual(measure.properties.map(property => property.name), ['x', 'y', 'z']);
    const unregistered = availability(native264, 'save-design', 'unregistered');
    assert.equal(unregistered.requirement, 'work-board');
    assert.match(unregistered.reason, /MCP_ENGINEERING_ROOT/);
    assert.equal(unregistered.schema, null);
    availability(native264, 'queue-engineering-plan', 'unregistered');

    const native263 = manifests.native263 = await capture(argsFor({ version: '26.3' }));
    assert.equal(native263.observed.clientVersion, '26.3');
    assert.equal(native263.observed.clientProtocol, 777);
    assert.match(availability(native263, 'trade-with-villager', 'disabled').reason, /26\.4/);
    availability(native263, 'get-position', 'enabled');

    // Older wire client with a declared 26.4 backend. The backend label is not a
    // client protocol: offhand is removed from the actual schema and gameplay264
    // tools stay disabled.
    const old = manifests.viaPlugin189Backend264 = await capture(argsFor({
      version: '1.8.9', connectionMode: 'via-plugin', backendVersion: '26.4'
    }));
    assert.equal(old.observed.mode, 'via-plugin');
    assert.equal(old.observed.clientVersion, '1.8.9');
    assert.equal(old.observed.clientProtocol, 47);
    assert.equal(old.observed.declaredBackendVersion, '26.4');
    assert.match(availability(old, 'trade-with-villager', 'disabled').reason, /26\.4/);
    const equip = byName(old, 'equip-item').schema.properties.find(property => property.name === 'destination');
    assert.ok(equip && Array.isArray(equip.enum));
    assert.equal(equip.enum.includes('off-hand'), false);
    const held = byName(old, 'use-held-item').schema.properties.find(property => property.name === 'offhand');
    assert.ok(held && held.const === false);

    const via1206 = manifests.viaPlugin1206Backend264 = await capture(argsFor({
      version: '1.20.6', connectionMode: 'via-plugin', backendVersion: '26.4'
    }));
    assert.equal(via1206.observed.clientVersion, '1.20.6');
    assert.equal(via1206.observed.clientProtocol, 766);
    assert.equal(via1206.observed.declaredBackendVersion, '26.4');
    availability(via1206, 'trade-with-villager', 'disabled');

    const proxy = manifests.viaProxyAutoBackend264 = await capture(argsFor({
      version: 'via-auto', connectionMode: 'via-proxy', backendVersion: '26.4'
    }));
    assert.equal(proxy.observed.mode, 'via-proxy');
    assert.equal(proxy.observed.requestedClientVersion, 'via-auto');
    assert.equal(proxy.observed.clientVersion, '26.3');
    assert.equal(proxy.observed.clientProtocol, 777);
    assert.equal(proxy.observed.declaredBackendVersion, '26.4');
    assert.match(availability(proxy, 'trade-with-villager', 'disabled').reason, /26\.4/);

    // Toggling the named WorkBoard configuration registers previously absent
    // tools; others remain registered but disabled by live-mode gates.
    const board = manifests.namedInstanceBoard = await collectCapabilities({
      entry,
      args: argsFor({ version: '26.4', instanceId: 'qa', instanceRoot }),
      env: { MCP_ENGINEERING_ROOT: engineeringRoot }
    });
    assert.notEqual(availability(board, 'save-design', 'enabled').availability, 'unregistered');
    assert.equal(byName(board, 'save-design').requirement, undefined);
    availability(board, 'queue-engineering-plan', 'enabled');
    availability(board, 'view-work-board', 'enabled');
    availability(board, 'review-city-work', 'disabled');
    assert.match(availability(board, 'review-city-work', 'disabled').reason, /live 26\.4 overworld survival/);

    // Restricted is read-only by default and still intersects existing gates.
    const restricted = manifests.restricted = await capture(argsFor({ version: '26.4', accessPolicy: 'restricted' }));
    assert.equal(restricted.observed.accessPolicy, 'restricted');
    assert.match(availability(restricted, 'send-chat', 'disabled').reason, /Restricted access policy/);
    assert.match(availability(restricted, 'dig-block', 'disabled').reason, /Restricted access policy/);
    assert.match(availability(restricted, 'save-task-template', 'disabled').reason, /Restricted access policy/);
    availability(restricted, 'get-position', 'enabled');
    availability(restricted, 'list-inventory', 'enabled');
    assert.equal(availability(restricted, 'save-design', 'unregistered').requirement, 'work-board');
    assert.equal(availability(restricted, 'queue-engineering-plan', 'unregistered').requirement, 'work-board');
    assert.equal(availability(restricted, 'fly-to', 'disabled').availability, 'disabled');

    // Deterministic manifest: same process configuration yields identical bytes.
    const repeated = await capture(argsFor({ version: '26.4' }));
    assert.deepEqual(repeated, native264);
    assert.equal(JSON.stringify(repeated), JSON.stringify(native264));
    for (const [name, manifest] of Object.entries(manifests)) {
      assert.deepEqual(manifest.tools.map(tool => tool.name), [...manifest.tools.map(tool => tool.name)].sort(), name);
      assert.equal(new Set(manifest.tools.map(tool => tool.name)).size, manifest.tools.length, name);
    }
    const result = { contract: 'capabilities-qa-v1', scenarios: Object.keys(manifests), manifests };
    if (out) writeFileSync(resolve(out), JSON.stringify(result, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ contract: result.contract, scenarios: result.scenarios }));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const { values } = parseArgs({ options: {
  out: { type: 'string' }, entry: { type: 'string', default: resolve('dist/main.js') }
}, allowPositionals: false });
run(values).catch(error => { console.error(error instanceof Error ? error.stack : error); process.exitCode = 1; });
