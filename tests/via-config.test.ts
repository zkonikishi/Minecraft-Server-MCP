import test from 'ava';
import { resolveClientVersion, describeConnection, validateConnectionMode, parseConfig, type ServerConfig } from '../src/config.js';
const base: ServerConfig = { host: '127.0.0.1', port: 29568, username: 'Test', auth: 'offline' };
test('native default remains valid with protocol autodetection', t => {
  t.notThrows(() => validateConnectionMode(base));
  const info = describeConnection(base, '26.2');
  t.is(info.mode, 'native');
  t.is(info.declaredBackendVersion, null);
  t.is(info.translationDetection, 'not-probed');
});
for (const mode of ['via-plugin', 'via-proxy', 'via-server-mod'] as const) {
  test(`${mode} requires client protocol and preserves separate backend label`, t => {
    t.throws(() => validateConnectionMode({ ...base, connectionMode: mode }), { message: /explicit --version/ });
    const config = { ...base, connectionMode: mode, version: '1.21.11', backendVersion: '26.2' };
    t.notThrows(() => validateConnectionMode(config));
    const info = describeConnection(config, '1.21.11');
    t.is(info.clientVersion, '1.21.11');
    t.is(info.declaredBackendVersion, '26.2');
    t.is(info.modeSource, 'user-declared');
    t.false('auth' in info);
  });
}
test('native mode rejects misleading backend labels', t => {
  t.throws(() => validateConnectionMode({ ...base, backendVersion: '26.2' }), { message: /only/ });
});
test.serial('CLI exposes translated connection fields without replacing client version', t => {
  const argv = process.argv;
  try {
    process.argv = ['node', 'test', '--connection-mode', 'via-proxy', '--version', '1.21.11', '--backend-version', '26.2'];
    const config = parseConfig();
    t.is(config.connectionMode, 'via-proxy');
    t.is(config.version, '1.21.11');
    t.is(config.backendVersion, '26.2');
  } finally { process.argv = argv; }
});

for (const mode of ['via-plugin', 'via-proxy', 'via-server-mod'] as const) {
  test(mode + ' routes 26.4 as a declared backend without registering a false native client', t => {
    const c = { ...base, connectionMode: mode, version: 'via-auto', backendVersion: '26.4' };
    t.is(resolveClientVersion(c), '26.3');
    const d = describeConnection(c, '26.3');
    t.is(d.translationDetection, 'not-probed');
    t.deepEqual(d.via, { clientProtocol: 777, declaredBackendProtocol: 778, direction: 'older-client',
      suggestedComponents: mode === 'via-proxy' ? ['ViaProxy'] : ['ViaVersion','ViaBackwards'], dataSpace: 'client-protocol' });
    t.is(resolveClientVersion({ ...c, version: '1.21.11' }), '1.21.11');
    t.is(resolveClientVersion({ ...c, backendVersion: '26.2' }), '26.2');
    t.is(resolveClientVersion({ ...c, backendVersion: '1.8.9' }), '1.8.8');
    for (const backendVersion of [undefined, 'unknown', '26.4-snapshot-6']) {
      t.throws(() => validateConnectionMode({ ...c, backendVersion }), { message: /known release/ });
    }
  });
}
test('Via version diagnostics distinguish aliases, reverse direction, legacy clients and missing labels', t => {
  const c = { ...base, connectionMode: 'via-plugin' as const, version: '1.8.9' };
  t.is(describeConnection({...c, backendVersion:'1.8.9'}, '1.8.8').via?.direction, 'same-protocol');
  t.is(describeConnection({...c, version:'26.3', backendVersion:'26.2'}, '26.3').via?.direction, 'newer-client');
  t.deepEqual(describeConnection({...c, backendVersion:'26.4'}, '1.8.8').via?.suggestedComponents, ['ViaVersion','ViaBackwards','ViaRewind']);
  t.is(describeConnection(c, '1.8.8').via?.direction, 'unknown');
  t.is(resolveClientVersion({...base,version:'26.4'}), '26.4');
  t.throws(() => validateConnectionMode({...base,version:'via-auto'}), {message:/Via connection mode/});
});

for (const connectionMode of ['via-plugin', 'via-proxy'] as const) {
  test(connectionMode + ' distinguishes protocol 779 from 778 in both directions', t => {
    const c = { ...base, connectionMode, version: 'via-auto', backendVersion: '26.4.1' };
    t.is(resolveClientVersion(c), '26.4.1');
    const route = describeConnection(c, '26.4.1');
    t.is(route.via?.clientProtocol, 779);
    t.is(route.via?.declaredBackendProtocol, 779);
    t.is(route.via?.direction, 'same-protocol');
    t.is(route.translationDetection, 'not-probed');
    t.is(describeConnection({ ...c, version:'26.4' }, '26.4').via?.direction, 'older-client');
    const newer = { ...c, version:'26.4.1', backendVersion:'26.4' };
    t.is(describeConnection(newer, '26.4.1').via?.direction, 'newer-client');
    t.is(describeConnection(newer, '26.4.1').via?.declaredBackendProtocol, 778);
  });
}
