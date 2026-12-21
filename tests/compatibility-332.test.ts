import test from 'ava';
import { commandIssue, checkLine, families, registry } from '../src/version-rules.js';
import { describeConnection, resolveClientVersion, type ServerConfig } from '../src/config.js';
import { evaluateCapabilities } from '../src/tool-capabilities.js';

for (const version of ['1.20.6', '1.21', '26.1', '26.4.1']) {
  test('aliases and teleport alternatives: ' + version, t => {
    for (const line of [
      '/tp @s 10 64 10', 'minecraft:tp @s ~ ~ ~', '/teleport 10 64 10', 'tp Steve',
      'teleport Steve Alex', 'tp @s ^ ^ ^2', 'teleport @s ~ ~ ~ 90 0',
      'tp @s ~ ~ ~ facing entity Steve eyes', 'tp @s ~ ~ ~ facing 1 2 3',
      'execute as @s run tp @s 10 64 10', 'tell Steve hello', 'msg Steve hello',
      'minecraft:w Steve hello there', 'execute at @s run tell Steve hi'
    ]) t.is(commandIssue(version, line), null, line);
    for (const line of ['tp', 'tp @s ~ ~', 'tp @s ^1 ~ ~', 'tp @s 1 2 3 extra',
      'tell Steve', 'w', 'w Steve hi\n/tp Steve', 'tp @s ~ ~ ~ facing entity']) {
      t.truthy(commandIssue(version, line), line);
    }
  });
}

test('legacy give and setblock check exact IDs and old arguments', t => {
  for (const server of ['1.8.8', '1.12.2']) {
    const target = {server, client:'26.4.1', via:true};
    for (const line of ['give @p minecraft:stone 1','/setblock ~ ~ ~ minecraft:stone',
      'give Steve wool 2 14','setblock 1 64 1 stone 0 replace']) {
      t.notThrows(() => checkLine(target, line), line);
    }
    for (const line of ['give @p packed_ice_bricks 1','give @p stone 0','give @p stone 1 -1',
      'setblock ~ ~ stone','setblock ~ ~ ~ packed_ice_bricks','setblock ~ ~ ~ stone 16',
      'setblock ^ ^ ^ stone','give @p minecraft:stone[damage=1]','waypoint list']) {
      t.throws(() => checkLine(target, line), undefined, line);
    }
  }
  t.is(commandIssue('1.12.2','/give @s minecraft:stone 1'),null);
  t.truthy(commandIssue('1.8.8','give @s stone'));
});

const base: ServerConfig = {host:'localhost', port:25565, username:'Test', auth:'offline', version:'via-auto'};
test('775 aliases select the real 26.1 registry without falling through to 777', t => {
  for (const backendVersion of ['26.1', '26.1.1', '26.1.2']) {
    t.true(families()['26.1–26.3'].includes(backendVersion));
    t.is(registry(backendVersion).version.version,775);
    for (const connectionMode of ['via-plugin', 'via-proxy', 'via-server-mod'] as const) {
      const config = {...base, connectionMode, backendVersion};
      t.is(resolveClientVersion(config), '26.1');
      const route = describeConnection(config, '26.1');
      t.is(route.via?.direction, 'same-protocol');
      t.is(route.via?.clientProtocol, 775);
      t.is(route.declaredBackendVersion, backendVersion);
    }
  }
});

test('online proxy advice is specific, does not pretend detection or change the client', t => {
  const c: ServerConfig = {...base, version:'26.4', connectionMode:'via-proxy', backendVersion:'26.4.1'};
  const report = (config: ServerConfig) => evaluateCapabilities(config,null,{shop:false,reply:false}).info;
  t.is(report(c).clientVersion,'26.4');
  t.is(report(c).via?.onlineCompatibility?.fixedBuild,'50510545040');
  t.false(report(c).via?.onlineCompatibility?.detected);
  t.true(report(c).warnings.some(w => w.includes('#819')));
  t.is(report({...c,connectionMode:'via-plugin'}).via?.onlineCompatibility,undefined);
  t.is(report({...c,version:'via-auto'}).via?.onlineCompatibility,undefined);
  t.is(report({...c,backendVersion:'26.4'}).via?.onlineCompatibility,undefined);
});
