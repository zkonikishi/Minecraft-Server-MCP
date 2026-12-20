import test from 'ava';
import { createRequire } from 'node:module';
import { describeConnection, resolveClientVersion, type ServerConfig } from '../src/config.js';
import { applyProtocolCompatibility, getSupportedMinecraftVersions } from '../src/protocol-compatibility.js';

const req = createRequire(import.meta.url);
const data = req('minecraft-data');
const native: ServerConfig = {
  host: '127.0.0.1', port: 29568, auth: 'offline', username: 'Test',
  version: '26.4', connectionMode: 'native'
};

test('778 has a dedicated registry; 776 and 777 keep their own data', t => {
  const versions = ['26.2', '26.3', '26.4'];
  t.deepEqual(versions.map(v => data(v).version.version), [776, 777, 778]);
  const mc = data('26.4');
  t.is(mc.version.dataVersion, 5136);
  t.is(mc.itemsByName.packed_ice_bricks.id, 615);
  t.is(mc.entitiesByName.frostbite.id, 57);
  t.truthy(mc.registries);
  t.truthy(mc.vanillaRecipes);
  t.falsy(data('26.3').blocksByName.packed_ice_bricks);
  t.falsy(data('26.3').entitiesByName.frostbite);
});

test('778 block state survives a chunk write and resolves to the 26.4 block', t => {
  const Chunk = req('prismarine-chunk')('26.4');
  const { Vec3 } = req('runtime-vec3');
  const chunk = new Chunk();
  const pos = new Vec3(1, 21, 3);
  const state = data('26.4').blocksByName.packed_ice_bricks.defaultState;
  chunk.setBlockStateId(pos, state);
  t.is(chunk.getBlockStateId(pos), state);
  t.is(chunk.getBlock(pos).name, 'packed_ice_bricks');
});

test('native codec and legacy codec share data but not their protocol lists', t => {
  const legacy = req('minecraft-protocol');
  const codec = req('minecraft-protocol-264');
  const loader = req('../game-runtime/lib/pc264/loader.js');
  t.deepEqual(loader.testedVersions, ['26.4','26.4.1']);
  t.is(createRequire(req.resolve('minecraft-protocol-264')).resolve('minecraft-data'), req.resolve('minecraft-data'));
  applyProtocolCompatibility({ targetVersion: '26.4' });
  t.true(codec.supportedVersions.includes('26.4'));
  t.false(legacy.supportedVersions.includes('26.4'));
  t.true(getSupportedMinecraftVersions().includes('26.4'));
});

test('native, explicit Via and via-auto retain distinct routes for 26.4', t => {
  t.is(resolveClientVersion(native), '26.4');
  t.false('via' in describeConnection(native, '26.4'));
  const via = { ...native, connectionMode: 'via-plugin' as const, backendVersion: '26.4' };
  t.is(describeConnection(via, '26.4').via?.direction, 'same-protocol');
  t.is(resolveClientVersion({ ...via, version: 'via-auto' }), '26.3');
  t.is(describeConnection({ ...via, version: 'via-auto' }, '26.3').via?.direction, 'older-client');
});
