import test from 'ava';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Bot } from '#game-runtime';
import type { ServerConfig } from '../src/config.js';
import type { BotConnection } from '../src/bot-connection.js';
import { ToolFactory } from '../src/tool-factory.js';
import { ToolCapabilities, evaluateCapabilities } from '../src/tool-capabilities.js';
import { registerGameplayTools } from '../src/tools/gameplay-tools.js';
import { registerItemInspectionTools } from '../src/tools/item-inspection-tools.js';
import { registerInventoryTools } from '../src/tools/inventory-tools.js';
import { registerFlightTools } from '../src/tools/flight-tools.js';
import { registerChatTools } from '../src/tools/chat-tools.js';
import { MessageStore } from '../src/message-store.js';

const config: ServerConfig = {
  host: '127.0.0.1', port: 29569, username: 'TestBot', auth: 'offline', profilesFolder: 'never-expose-this-path'
};
const flags = { reply: false, shop: false };

for (const [version, wire, offhand, gameplay] of [
  ['1.8.9', 47, false, false], ['1.9', 107, true, false], ['1.21.11', 774, true, false],
  ['26.2', 776, true, false], ['26.3', 777, true, false], ['26.4', 778, true, true]
] as const) {
  test('configured client ' + version + ' does not inherit backend features', t => {
    const result = evaluateCapabilities({ ...config, version, connectionMode: 'via-plugin', backendVersion: '26.4' }, null, flags);
    t.is(result.info.source, 'configured');
    t.is(result.info.clientProtocol, wire);
    t.is(result.info.features.gameplay264, gameplay);
    t.is(result.info.features.offhand, offhand);
    t.is(result.blocked.has('enchant-item'), !gameplay);
    t.is(result.info.via?.direction, gameplay ? 'same-protocol' : 'older-client');
    t.is(result.info.translationDetection, 'not-probed');
  });
}

test('via-auto reports client 777, not backend 778; old observers have separate opt-ins', t => {
  const auto = { ...config, version: 'via-auto', connectionMode: 'via-proxy' as const, backendVersion: '26.4' };
  const result = evaluateCapabilities(auto, null, flags);
  t.is(result.info.clientVersion, '26.3');
  t.deepEqual(result.info.via?.suggestedComponents, ['ViaProxy']);
  t.true(result.info.warnings.some(w => w.includes('via-auto')));
  t.true(result.blocked.has('check-shop-purchase'));
  t.false(result.info.features.replyObservation);
  const qa = evaluateCapabilities(auto, null, { shop: true, reply: true });
  t.false(qa.blocked.has('check-shop-purchase'));
  t.true(qa.info.features.replyObservation);
  const newer = evaluateCapabilities({ ...config, version: '26.4' }, null, { shop: true, reply: true });
  t.true(newer.blocked.has('check-shop-purchase'));
  t.false(newer.info.features.replyObservation);
});

test('observed protocol mismatch cannot enable 26.4 or offhand capabilities', t => {
  const bot = { version: '26.4', protocolVersion: 777 } as unknown as Bot;
  const result = evaluateCapabilities(config, bot, flags);
  t.is(result.info.clientProtocol, 777);
  t.false(result.info.features.gameplay264);
  t.is(result.info.features.offhand, null);
  t.true(result.blocked.has('trade-with-villager'));
});

async function harness(overrides: Partial<ServerConfig> = {}) {
  let bot: Bot | null = null;
  let connections = 0, uses = 0, updates = 0;
  const harnessConfig: ServerConfig = { ...config, ...overrides };
  const connection = {
    getConfig: () => harnessConfig, getBot: () => bot, isConnected: () => !!bot,
    getState: () => bot ? 'connected' : 'disconnected',
    checkConnectionAndReconnect: async () => { connections++; return { connected: !!bot }; }
  } as unknown as BotConnection;
  const server = new McpServer({ name: 'capabilities', version: '1' });
  const caps = new ToolCapabilities(connection, flags);
  const factory = new ToolFactory(server, connection, caps, harnessConfig.accessPolicy);
  const getBot = () => bot!;
  registerGameplayTools(factory, getBot);
  registerFlightTools(factory, getBot);
  registerInventoryTools(factory, getBot);
  registerItemInspectionTools(factory, getBot);
  registerChatTools(factory, getBot, new MessageStore());
  caps.register(factory);
  caps.refresh();
  const client = new Client({ name: 'test', version: '1' });
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => { updates++; });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  const call = (name: string, args = {}) => client.callTool({ name, arguments: args });
  const report = async (args = {}) => {
    const result = await call('get-capabilities', args);
    return JSON.parse((result.content as { text: string }[])[0].text);
  };
  const set = (version?: string, mode = 'survival', refresh = true) => {
    bot = version ? { version, game: { gameMode: mode }, creative: { flyTo() {} },
      activateItem: () => { uses++; } } as unknown as Bot : null;
    if (refresh) caps.refresh();
  };
  return {
    call, report, set, uses: () => uses, updates: () => updates, connections: () => connections,
    list: async () => (await client.listTools()).tools.map(t => t.name).sort(),
    close: async () => { await client.close(); await server.close(); }
  };
}

test('local report never reconnects or exposes profile paths; unknown tools are errors', async t => {
  const h = await harness();
  t.teardown(h.close);
  const report = await h.report();
  t.is(report.source, 'unknown');
  t.is(report.clientProtocol, null);
  t.deepEqual(report.enabled, await h.list());
  t.false(JSON.stringify(report).includes(config.profilesFolder!));
  const unknown = await h.call('get-capabilities', { tool: 'not-a-tool' });
  t.true(unknown.isError);
  t.deepEqual(unknown.structuredContent, { status: 'error', code: 'invalid_arguments', tool: 'get-capabilities' });
  t.is(h.connections(), 0);
});

test('SDK list follows spawn, creative mode and client changes; stale arguments never trigger main hand', async t => {
  const h = await harness();
  t.teardown(h.close);
  h.set('26.4', 'creative');
  t.true((await h.list()).includes('fly-to'));
  t.true((await h.list()).includes('enchant-item'));
  t.true(h.updates() > 0);
  const previous = h.updates();
  h.set('26.4', 'creative');
  await h.list();
  t.is(h.updates(), previous);
  h.set('26.4');
  t.false((await h.list()).includes('fly-to'));
  h.set('1.8.8', 'survival', false);
  t.true((await h.call('use-held-item', { offhand: true })).isError);
  t.is(h.uses(), 0);
  h.set('1.8.8');
  t.false((await h.list()).includes('enchant-item'));
  t.deepEqual((await h.report()).enabled, await h.list());
  t.true((await h.call('use-held-item', { offhand: true })).isError);
  t.is(h.uses(), 0);
  await h.call('use-held-item', { offhand: false });
  t.is(h.uses(), 1);
  h.set();
  t.is((await h.report()).source, 'unknown');
  t.is((await h.report({ tool: 'trade-with-villager' })).disabled.length, 1);
});

test('building requires a live survival protocol, not a backend label', t => {
  const route = { ...config, connectionMode:'via-plugin' as const, backendVersion:'26.4', version:'26.4' };
  const allowed = (version:string, protocolVersion:number | undefined, gameMode='survival') => {
    const live = {version, protocolVersion, game:{gameMode}} as unknown as Bot;
    const {blocked} = evaluateCapabilities(route, live, flags);
    t.is(blocked.has('execute-build'),blocked.has('plan-build'));
    t.false(blocked.has('cancel-build'));
    t.false(blocked.has('get-build-status'));
    return !blocked.has('execute-build');
  };
  t.true(evaluateCapabilities(route, null, flags).blocked.has('execute-build'));
  t.true(allowed('26.4',778));
  t.true(allowed('26.3',777));
  t.true(allowed('1.20.6',766));
  t.false(allowed('26.4',undefined));
  t.false(allowed('26.4',777));
  t.false(allowed('26.3',777,'creative'));
  t.false(allowed('1.8.9',47));
});

test('restricted SDK capabilities share the policy and keep mode/protocol gates intersected', async t => {
  const h = await harness({ accessPolicy: 'restricted' });
  t.teardown(h.close);
  h.set('26.4', 'survival');
  const report = await h.report();
  t.is(report.accessPolicy, 'restricted');
  const listed = await h.list();
  t.deepEqual(report.enabled, listed);
  t.true(listed.includes('get-capabilities'));
  t.false(listed.includes('send-chat'));
  t.false(listed.includes('use-held-item'));
  t.false(listed.includes('fly-to'));
  t.false(listed.includes('maid-follow-owner'));
  const blocked = report.disabled.find((entry: { name: string }) => entry.name === 'send-chat');
  t.regex(blocked.reason, /Restricted access policy denies 'send-chat'/);
  t.true(report.disabled.some((entry: { name: string }) => entry.name === 'use-held-item'));
  const before = h.connections();
  const denied = await h.call('send-chat', { message: 'restricted must block' });
  const stale = await h.call('use-held-item', { offhand: true });
  t.true(denied.isError);
  t.true(stale.isError);
  t.is(h.connections(), before);
  t.is(h.uses(), 0);
  h.set('26.4', 'creative');
  t.false((await h.list()).includes('fly-to'), 'observed creative must not re-enable a policy-denied tool');
  t.true((await h.call('send-chat', { message: 'still blocked' })).isError);
  t.is(h.connections(), before);
});

test('capability inventory separates unregistered, registered-disabled and enabled without a fixed total', async t => {
  const h = await harness();
  t.teardown(h.close);
  h.set('26.4', 'survival');
  const report = await h.report();
  const names = report.inventory.map((entry: { name: string }) => entry.name);
  t.deepEqual(names, [...names].sort());
  t.is(new Set(names).size, names.length);
  const entry = (name: string, data = report) => data.inventory.find((item: { name: string }) => item.name === name);
  t.like(entry('save-design'), { availability: 'unregistered', requirement: 'work-board' });
  t.regex(entry('save-design').reason, /MCP_ENGINEERING_ROOT/);
  t.like(entry('queue-engineering-plan'), { availability: 'unregistered' });
  t.like(entry('check-shop-purchase'), { availability: 'unregistered', requirement: 'shop-qa' });
  t.like(entry('fly-to'), { availability: 'disabled' });
  t.regex(entry('fly-to').reason, /creative/i);
  t.like(entry('list-inventory'), { availability: 'enabled' });
  t.true(report.unregistered.some((item: { name: string }) => item.name === 'save-design'));
  t.false(report.disabled.some((item: { name: string }) => item.name === 'save-design'));
  t.is((await h.list()).includes('save-design'), false);

  h.set('26.4', 'creative');
  const creative = await h.report();
  t.like(entry('fly-to', creative), { availability: 'enabled' });
  t.true((await h.list()).includes('fly-to'));
  t.false(creative.unregistered.some((item: { name: string }) => item.name === 'fly-to'));

  h.set('26.4', 'survival');
  const recovered = await h.report();
  t.like(entry('fly-to', recovered), { availability: 'disabled' });
  t.false((await h.list()).includes('fly-to'));
  t.deepEqual(recovered.enabled, await h.list());
});
