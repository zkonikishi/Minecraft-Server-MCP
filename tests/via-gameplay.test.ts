import test from 'ava';
import type { Bot } from '#game-runtime';
import type { ServerConfig } from '../src/config.js';
import { evaluateCapabilities } from '../src/tool-capabilities.js';

for (const connectionMode of ['via-plugin', 'via-proxy'] as const) {
  test('observed Via 777 gameplay gates: ' + connectionMode, t => {
    const config = {version: 'via-auto', connectionMode, backendVersion: '26.4'} as ServerConfig;
    const flags = {shop:false, reply:false};
    const live = {version:'26.3', protocolVersion:777, _syncWindow() {}};
    const evaluate = (bot: unknown) => evaluateCapabilities(config, bot as Bot | null, flags);
    t.false(evaluate(null).info.features.viaGameplay);
    t.is(evaluate(null).info.operationEvidence, null);
    t.true(evaluate(live).info.features.viaGameplay);
    t.false(evaluate(live).blocked.has('trade-with-villager'));
    t.is(evaluate(live).info.operationEvidence?.actions.trade, 'passed');
    t.true(evaluate({...live, protocolVersion:778}).blocked.has('enchant-item'));
    t.true(evaluate({...live, _syncWindow:undefined}).blocked.has('enchant-item'));
    t.true(evaluate({...live, version:'1.20.6', protocolVersion:766}).blocked.has('trade-with-villager'));
  });
}
