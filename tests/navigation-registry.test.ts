import test from 'ava';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Bot } from '#game-runtime';
import minecraftData from 'minecraft-data';
import { ToolFactory } from '../src/tool-factory.js';
import type { BotConnection } from '../src/bot-connection.js';
import { registerDiagnosticTools } from '../src/tools/diagnostic-tools.js';
import { registerPositionTools } from '../src/tools/position-tools.js';

async function harness() {
  const registry = minecraftData('26.3');
  const pathfinder = {
    goal: {} as unknown, isMoving: () => true, isMining: () => false, isBuilding: () => false,
    setGoal(goal: unknown) { this.goal = goal; }
  };
  const bot = { registry, pathfinder, version: '26.3', entity: {}, game: {} } as unknown as Bot;
  const server = new McpServer({ name: 'test-server', version: '1' });
  const factory = new ToolFactory(server, { checkConnectionAndReconnect: async () => ({ connected: true }) } as BotConnection);
  registerDiagnosticTools(factory, () => bot);
  registerPositionTools(factory, () => bot);
  const client = new Client({ name: 'test-client', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  const call = (name: string, args = {}) => client.callTool({ name, arguments: args });
  const text = async (name: string, args = {}) => {
    const result = await call(name, args);
    const content = result.content as { type: string; text: string }[];
    if (result.isError) throw new Error(content[0].text);
    return content[0].text;
  };
  return { registry, pathfinder, client, call, text, close: async () => { await client.close(); await server.close(); } };
}

test('registry discovery and bounded paging work over MCP with actual 26.3 data', async t => {
  const h = await harness();
  t.teardown(h.close);
  t.true((await h.client.listTools()).tools.some(tool => tool.name === 'search-registry'));
  for (const kind of ['block', 'item']) {
    const entries = kind === 'block' ? h.registry.blocksByName : h.registry.itemsByName;
    const expected = Object.keys(entries).filter(name => name.includes('stone')).sort();
    const args = { kind, query: 'Minecraft:STONE', limit: 2 };
    const first = JSON.parse(await h.text('search-registry', args));
    t.deepEqual(first.entries, expected.slice(0, 2).map(name => ({ name, id: entries[name].id })));
    t.is(first.total, expected.length);
    t.is(first.nextOffset, 2);
    const second = JSON.parse(await h.text('search-registry', { ...args, offset: first.nextOffset }));
    t.is(second.entries[0].name, expected[2]);
    const end = JSON.parse(await h.text('search-registry', { ...args, offset: expected.length }));
    t.deepEqual(end.entries, []);
    t.is(end.nextOffset, null);
  }
  t.true((await h.call('search-registry', { kind: 'item', limit: 101 })).isError);
  t.true((await h.call('search-registry', { kind: 'unknown' })).isError);
});

test('navigation is observable and stopping twice is harmless over MCP', async t => {
  const h = await harness();
  t.teardown(h.close);
  const navigation = async () => JSON.parse(await h.text('get-player-state')).navigation;
  t.deepEqual(await navigation(), { hasGoal: true, moving: true, mining: false, building: false });
  t.is(await h.text('stop-pathfinding'), 'Pathfinding goal cleared');
  t.is(h.pathfinder.goal, null);
  t.false((await navigation()).hasGoal);
  t.is(await h.text('stop-pathfinding'), 'No active pathfinding goal');
});
