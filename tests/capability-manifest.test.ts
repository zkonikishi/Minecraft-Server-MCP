import test from 'ava';
import { buildCapabilitiesManifest, summarizeSchema } from '../src/capability-manifest.js';

const report = {
  connectionState: 'disconnected', source: 'configured', clientVersion: '26.4', clientProtocol: 778,
  requestedClientVersion: '26.4', mode: 'native', declaredBackendVersion: null, accessPolicy: 'legacy',
  translationDetection: 'not-probed', gameMode: null,
  profilesFolder: 'must-not-leak', token: 'must-not-leak',
  inventory: [
    { name: 'zeta', availability: 'unregistered', requirement: 'work-board', reason: 'needs board' },
    { name: 'get-position', availability: 'enabled', schema: { secret: 'must-not-copy' } },
    { name: 'dig-block', availability: 'disabled', reason: 'restricted', alternative: 'use legacy' }
  ]
};
const sdk = [
  { name: 'get-position', inputSchema: { type: 'object', required: ['y', 'x'], properties: {
    y: { type: 'number' }, x: { type: 'number', enum: [2, 1] }
  } } }
];

test('schema summary sorts names/required and preserves enum order', t => {
  const summary = summarizeSchema(sdk[0].inputSchema);
  t.deepEqual(summary, {
    type: 'object', required: ['x', 'y'],
    properties: [
      { name: 'x', type: 'number', enum: [2, 1] },
      { name: 'y', type: 'number' }
    ]
  });
  t.deepEqual(summarizeSchema(undefined), { type: null, required: [], properties: [] });
});

test('manifest sorts tools, distinguishes all three states and exposes only a narrow view', t => {
  const manifest = buildCapabilitiesManifest(report, sdk);
  t.deepEqual(manifest.tools.map(tool => tool.name), ['dig-block', 'get-position', 'zeta']);
  t.deepEqual(manifest.tools.map(tool => tool.availability), ['disabled', 'enabled', 'unregistered']);
  t.deepEqual(manifest.tools[0], { name: 'dig-block', availability: 'disabled', reason: 'restricted', alternative: 'use legacy', schema: null });
  t.is(manifest.tools[1].schema?.properties[0].enum?.[0], 2);
  t.deepEqual(manifest.tools[2], { name: 'zeta', availability: 'unregistered', reason: 'needs board', requirement: 'work-board', schema: null });
  t.deepEqual(manifest.checks, {
    sortedByName: true, uniqueNames: true, sdkListMatchesEnabled: true, disabledOrUnregisteredNotAdvertised: true
  });
  t.is(manifest.observed.accessPolicy, 'legacy');
  const serialized = JSON.stringify(manifest);
  t.false(serialized.includes('must-not-leak'));
  t.false(serialized.includes('must-not-copy'));
  t.false(serialized.includes('profilesFolder'));
  t.is(Object.keys(manifest).length, 4);
});

test('manifest fails closed when SDK list and enabled inventory diverge', t => {
  t.throws(() => buildCapabilitiesManifest(report, []), { message: /tools\/list disagrees/ });
  t.throws(() => buildCapabilitiesManifest(report, [...sdk, { name: 'zeta' }]), { message: /disagrees/ });
  t.throws(() => buildCapabilitiesManifest({ ...report, inventory: report.inventory.slice(1) }, [...sdk, { name: 'dig-block' }]), { message: /disagrees/ });
  const duplicate = { ...report, inventory: [...report.inventory, { name: 'zeta', availability: 'unregistered' }] };
  t.throws(() => buildCapabilitiesManifest(duplicate, sdk), { message: /duplicate tool names/ });
  t.throws(() => buildCapabilitiesManifest({}, sdk), { message: /inventory array/ });
});
