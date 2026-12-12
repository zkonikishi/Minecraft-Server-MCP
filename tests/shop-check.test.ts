import { windowReference } from '../src/tools/window-reference.js';
import test from 'ava';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Bot } from '#game-runtime';
import type { BotConnection } from '../src/bot-connection.js';
import { ToolFactory } from '../src/tool-factory.js';
import { registerShopCheck } from '../src/tools/shop-check.js';

const require = createRequire(import.meta.url);
const example = JSON.parse(readFileSync(new URL('../scenarios/shop-bread.json', import.meta.url), 'utf8'));
const name = { type: 'string', value: 'Buy bread' };
const empty = { itemCount: 0 };
const bread = { itemId: 42, itemCount: 1 };
async function setup(slot: number, outcome: (wire: EventEmitter, events: EventEmitter) => void) {
  const events = new EventEmitter();
  const wire = new EventEmitter();
  const slots = Array(27 + 36).fill(null);
  slots[slot] = { name: 'paper', customName: name };
  slots[2] = { name: 'paper', customName: { type: 'string', value: 'Sell bread' } };
  const clicks: number[] = [];
  const bot = Object.assign(events, {
    _client: wire, version: '26.3', username: 'TestBuyer', teamMap: {},
    registry: require('minecraft-data')('26.3'),
    currentWindow: { title: 'Acceptance Shop', id: 3, inventoryStart: 27, inventoryEnd: 63, slots },
    clickWindow: async (index: number) => { clicks.push(index); outcome(wire, events); }
  });
  // Use the actual game runtime scoreboard plugin, including modern action-less updates and reset packets.
  require('#game-runtime/lib/plugins/scoreboard.js')(bot);
  wire.emit('scoreboard_objective', { name: 'coins', action: 0, displayText: 'Coins' });
  wire.emit('scoreboard_score', { itemName: bot.username, scoreName: 'coins', value: 20 });
  const client = new Client({ name: 'shop-test', version: '1' });
  const server = new McpServer({ name: 'server', version: '1' });
  const factory = new ToolFactory(server, { checkConnectionAndReconnect: async () => ({ connected: true }) } as BotConnection);
  registerShopCheck(factory, () => bot as unknown as Bot);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  const windowRef = windowReference(bot.currentWindow);
  const call = (args = {}) => client.callTool({ name: 'check-shop-purchase', arguments: { ...example, windowRef, timeoutMs: 250, ...args } });
  const run = async (args = {}) => {
    const result = await call(args);
    const text = (result.content as { text: string }[])[0].text;
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };
  return { call, run, wire, bot, clicks, close: async () => { await client.close(); await server.close(); } };
}
const debit = (wire: EventEmitter) => wire.emit('scoreboard_score', { itemName: 'TestBuyer', scoreName: 'coins', value: 15 });
const delivered = (wire: EventEmitter) => wire.emit('set_player_inventory', { slotId: 0, contents: { ...bread, itemId: require('minecraft-data')('26.3').itemsByName.bread.id } });

for (const slot of [13, 22]) {
  test('shop: delivery and debit with button at ' + slot, async t => {
    const h = await setup(slot, wire => { delivered(wire); debit(wire); });
    t.teardown(h.close);
    const [r, duplicate] = await Promise.all([h.run(), h.run()]);
    t.deepEqual(r, duplicate);
    t.is(r.status, 'passed');
    t.is(r.balance.verified, true);
    t.is(r.received, 1);
    t.deepEqual(h.clicks, [slot]);
    await t.throwsAsync(h.run({ quantity: 2 }), { message: /runId/ });
    t.is(h.wire.listenerCount('window_items'), 0);
  });
}
test('shop: a complete post-debit player inventory proves missing delivery within the window', async t => {
  const h = await setup(22, wire => {
    debit(wire);
    const items = Array(63).fill(empty);
    items[22] = bread; // shop and cursor are not player storage
    wire.emit('window_items', { windowId: 3, items, carriedItem: bread });
  });
  t.teardown(h.close);
  const r = await h.run();
  t.is(r.status, 'failed');
  t.true(r.fullInventoryAfterDebit);
  t.is(r.received, 0);
  t.deepEqual(h.clicks, [22]);
});
test('shop: disconnect after click stays unknown even if the same request is submitted again', async t => {
  const h = await setup(13, (wire, events) => { debit(wire); events.emit('end'); });
  t.teardown(h.close);
  const r = await h.run();
  t.is(r.status, 'unknown');
  t.deepEqual(await h.run(), r);
  t.deepEqual(h.clicks, [13]);
});
test('shop: debit without a subsequent full sync is inconclusive', async t => {
  const h = await setup(13, wire => { wire.emit('window_items', { windowId: 3, items: Array(63).fill(empty) }); debit(wire); });
  t.teardown(h.close);
  t.is((await h.run()).status, 'unknown');
});
test('shop: delivery-only mode never verifies payment', async t => {
  const h = await setup(13, delivered);
  t.teardown(h.close);
  const r = await h.run({ balance: undefined });
  t.is(r.status, 'passed');
  t.false(r.balance.verified);
});
test('shop: ambiguous button or missing starting balance never clicks', async t => {
  const h = await setup(13, () => {});
  t.teardown(h.close);
  t.is((await h.run({ buttonName: undefined })).clickAttempts, 0);
  h.wire.emit('reset_score', { entity_name: 'TestBuyer', objective_name: 'coins' });
  t.is((await h.run({ runId: 'reset' })).clickAttempts, 0);
  t.deepEqual(h.clicks, []);
});

test('unrelated window reference cannot purchase even if button and title match', async t => {
  const h = await setup(13, () => {}); t.teardown(h.close);
  const receipt = await h.run({windowRef: windowReference({})});
  t.is(receipt.clickAttempts, 0); t.is(receipt.status, 'failed'); t.deepEqual(h.clicks, []);
});
