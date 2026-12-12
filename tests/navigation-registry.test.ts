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

async function harness(entity = {}) {
  const registry = minecraftData('26.3');
  const pathfinder = {
    goal: {} as unknown, isMoving: () => true, isMining: () => false, isBuilding: () => false,
    setGoal(goal: unknown) { this.goal = goal; }
  };
  const bot = { registry, pathfinder, version: '26.3', entity, game: {} } as unknown as Bot;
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

test('measure-position reports signed bearings and exact deltas over MCP without changing the goal', async t => {
  const position = { x: -0.5, y: 64.25, z: 0.5 };
  const entity = { position, yaw: 0 };
  const h = await harness(entity);
  t.teardown(h.close);
  const goal = h.pathfinder.goal;
  const tool = 'measure-position';
  t.true((await h.client.listTools()).tools.some(entry => entry.name === tool));
  const result = await h.call(tool, { x: '2.5', y: 68.25, z: 0.5 });
  const expected = { delta: { x: 3, y: 4, z: 0 }, horizontalDistance: 3, distance: 5, turnDegrees: 90 };
  t.deepEqual(result.structuredContent, expected);
  t.deepEqual(JSON.parse((result.content as { text: string }[])[0].text), expected);

  const turn = async (dx: number, dz: number, dy = 0) => JSON.parse(await h.text(tool, {
    x: position.x + dx, y: position.y + dy, z: position.z + dz
  })).turnDegrees;
  t.is(await turn(-1, 0), -90);
  t.is(await turn(0, -1), 0);
  t.is(await turn(0, 1), 180);
  t.is(await turn(0, 0), null);
  t.is(await turn(0, 0, 4), null);
  entity.yaw = Math.PI / 2;
  t.true(Math.abs((await turn(-1, -1)) - 45) < 1e-8);
  entity.yaw = NaN;
  t.is(await turn(1, 0), null);
  t.true((await h.call(tool, { x: 'bad', y: 0, z: 0 })).isError);
  t.is(h.pathfinder.goal, goal);
  t.deepEqual(position, { x: -0.5, y: 64.25, z: 0.5 });
});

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
