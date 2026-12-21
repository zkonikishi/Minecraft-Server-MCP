import test from 'ava';
import type { Bot } from '#game-runtime';
import type { ServerConfig } from '../src/config.js';
import { evaluateCapabilities } from '../src/tool-capabilities.js';

for (const connectionMode of ['via-plugin', 'via-proxy'] as const) {
  for (const backendVersion of ['26.4', '26.4.1']) test('observed Via 777 gameplay gates: ' + connectionMode + ' ' + backendVersion, t => {
    const config = {version: '26.3', connectionMode, backendVersion} as ServerConfig;
    const flags = {shop:false, reply:false};
    const live = {version:'26.3', protocolVersion:777, _syncWindow() {}};
    const evaluate = (bot: unknown) => evaluateCapabilities(config, bot as Bot | null, flags);
    t.false(evaluate(null).info.features.viaGameplay);
    t.is(evaluate(null).info.operationEvidence, null);
    t.true(evaluate(live).info.features.viaGameplay);
    t.is(evaluate(live).info.operationEvidence?.version, '3.3.1');
    t.is(evaluate(live).info.operationEvidence?.fixtureComponents?.[0],
      connectionMode === 'via-plugin' ? 'ViaVersion 5.13.2' : 'ViaProxy 3.5.1');
    t.is(evaluate(live).info.operationEvidence?.route, connectionMode + ':777:' + backendVersion);
    t.is(evaluate({...live, protocolVersion:779}).info.operationEvidence, null);
    t.false(evaluate(live).blocked.has('trade-with-villager'));
    t.is(evaluate(live).info.operationEvidence?.actions.trade, 'passed');
    t.true(evaluate({...live, protocolVersion:778}).blocked.has('enchant-item'));
    t.true(evaluate({...live, _syncWindow:undefined}).blocked.has('enchant-item'));
    t.true(evaluate({...live, version:'1.20.6', protocolVersion:766}).blocked.has('trade-with-villager'));
  });
}

test('Via gameplay and chest fallback require the tested backend and connection mode', t => {
  const config = {version:'26.3', connectionMode:'via-plugin', backendVersion:'26.4.1'} as ServerConfig;
  const flags = {shop:false, reply:false};
  const live = {version:'26.3', protocolVersion:777, _syncWindow() {}} as unknown as Bot;
  const legacy = {version:'1.12.2', protocolVersion:340} as unknown as Bot;
  const info = (c: ServerConfig, bot: Bot) => evaluateCapabilities(c, bot, flags).info;
  t.true(info(config, legacy).features.legacyChestReadback);
  t.false(info({...config,connectionMode:'via-proxy'}, legacy).features.legacyChestReadback);
  for (const c of [{...config,connectionMode:'via-server-mod' as const}, {...config,backendVersion:'26.4.2'}, {...config,backendVersion:undefined}]) {
    t.false(info(c, live).features.viaGameplay);
    t.false(info(c, legacy).features.legacyChestReadback);
    t.is(info(c, live).operationEvidence?.actions.trade, 'untested');
  }
  const patched = info(config, {version:'26.4.1',protocolVersion:779} as unknown as Bot);
  t.is(patched.operationEvidence?.actions.placed, 'passed');
  t.is(patched.operationEvidence?.actions.trade, 'untested');
  t.false(patched.features.viaGameplay);
});

test('proxy configuration warning is route-specific and does not silently change clients', t => {
  for (const version of ['1.20.6', '1.21.11']) {
    const config = {version, connectionMode:'via-proxy', backendVersion:'26.4.1'} as ServerConfig;
    const report = (c: ServerConfig) => evaluateCapabilities(c, null, {shop:false,reply:false}).info;
    const warn = (c: ServerConfig) => report(c).warnings.some(x => x.includes('ViaProxy 3.5.1'));
    t.true(warn(config));
    t.true(report(config).warnings.some(x => x.includes('MCPViaConfig')));
    const observe = (c: ServerConfig) => evaluateCapabilities(c, {
      version, protocolVersion: version === '1.20.6' ? 766 : 774
    } as unknown as Bot, {shop:false, reply:false}).info.operationEvidence;
    t.deepEqual(observe(config)?.fixtureComponents, ['ViaProxy 3.5.1','MCPViaConfig 3.3.2']);
    t.is(observe(config)?.actions.crafted, 'passed');
    t.is(observe(config)?.actions.trade, 'untested');
    t.false(observe({...config, backendVersion:'26.4'})?.fixtureComponents?.includes('MCPViaConfig 3.3.2') ?? false);
    t.is(report(config).clientVersion, version);
    t.false(warn({...config, connectionMode:'via-plugin'}));
    t.false(warn({...config, backendVersion:'26.4'}));
    t.false(warn({...config, version:'26.3'}));
    t.false(warn({...config, version:'via-auto'}));
  }
});
