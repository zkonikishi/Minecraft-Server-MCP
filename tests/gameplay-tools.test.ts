import test from 'ava';
import { randomUUID } from 'node:crypto';
import type { Item } from 'prismarine-item';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../src/tool-factory.js';
import { readEnchantments, registerGameplayTools } from '../src/tools/gameplay-tools.js';
import { registerContainerTools } from '../src/tools/container-tools.js';

type Executor = (args: Record<string, unknown>) => Promise<string>;
function harness() {
  const tools = new Map<string, Executor>();
  const factory = {
    registerTool(name: string, _description: string, _schema: unknown, fn: Executor) { tools.set(name, fn); },
    createResponse: (value: string) => value
  } as unknown as ToolFactory;
  const villager = { uuid: randomUUID(), name: 'villager', isValid: true, position: {} };
  const trade = {
    inputItem1: { name: 'emerald', count: 3 }, realPrice: 2, outputItem: { name: 'bread', count: 2 },
    nbTradeUses: 0, maximumNbTradeUses: 3, tradeDisabled: false
  };
  const stacks = [{ name: 'emerald', count: 5 }];
  let calls = 0;
  const screen = {
    id: 2, trades: [trade], selectedItem: null, slots: [null, null, null],
    items: () => stacks, firstEmptyInventorySlot: () => 9,
    close() { bot.currentWindow = null; }
  };
  const bot = {
    version: '26.4', entities: { 1: villager }, entity: { position: { distanceTo: () => 2 } },
    currentWindow: null as typeof screen | null, inventory: { items: () => stacks },
    openVillager: async () => (bot.currentWindow = screen),
    trade: async () => {
      calls++;
      stacks[0].count -= 2;
      stacks.push({ name: 'bread', count: 2 });
    },
    _syncWindow: async () => {}
  };
  const get = () => bot as unknown as Bot;
  registerGameplayTools(factory, get);
  registerContainerTools(factory, get);
  const call = (name: string, args: Record<string, unknown>) => tools.get(name)!(args);
  const preview = async () => JSON.parse(await call('list-villager-trades', { entityId: 1, entityUuid: villager.uuid }));
  const confirm = (quoteRef: string) => call('trade-with-villager', { quoteRef, index: 0 });
  return { bot, trade, screen, preview, confirm, call, stacks, calls: () => calls };
}

test('778: one confirmation honors the discounted price and cannot be repeated', async t => {
  const h = harness();
  const { quoteRef, trades } = await h.preview();
  t.is(trades[0].cost[0].count, 2);
  t.is(JSON.parse(await h.confirm(quoteRef)).received.count, 2);
  await t.throwsAsync(h.confirm(quoteRef), { message: /already used/ });
  t.is(h.calls(), 1);
  t.is(h.bot.currentWindow, null);
});

test('778: a same-ID replacement window is neither traded with nor closed', async t => {
  const h = harness();
  const { quoteRef } = await h.preview();
  const replacement = h.bot.currentWindow = { ...h.screen };
  await t.throwsAsync(h.confirm(quoteRef), { message: /replaced/ });
  t.is(h.bot.currentWindow, replacement);
  t.is(h.calls(), 0);
});

test('778: an updated offer needs a fresh preview', async t => {
  const h = harness();
  const { quoteRef } = await h.preview();
  h.trade.realPrice++;
  await t.throwsAsync(h.confirm(quoteRef), { message: /Offers changed/ });
  t.is(h.calls(), 0);
});

test('778: a reused villager ID cannot confirm an existing offer', async t => {
  const h = harness();
  const { quoteRef } = await h.preview();
  h.bot.entities[1] = { ...h.bot.entities[1], uuid: randomUUID() };
  await t.throwsAsync(h.confirm(quoteRef), { message: /current villager/ });
  t.is(h.calls(), 0);
});

test('778: server balance mismatch is not success and does not repeat the trade', async t => {
  const h = harness();
  const { quoteRef } = await h.preview();
  h.bot._syncWindow = async () => { h.stacks[0].count = 5; };
  await t.throwsAsync(h.confirm(quoteRef), { message: /unconfirmed/ });
  t.is(h.calls(), 1);
  t.is(h.bot.currentWindow, null);
});

test('778: refuse overlapping previews, unavailable trades, and older clients', async t => {
  const h = harness();
  h.trade.tradeDisabled = true;
  const pending = h.preview();
  await t.throwsAsync(h.preview(), { message: /running/ });
  await t.throwsAsync(h.confirm((await pending).quoteRef), { message: /Unavailable/ });
  h.bot.version = '26.3';
  await t.throwsAsync(h.preview(), { message: /26.4 client/ });
  t.is(h.calls(), 0);
});

test('778: normalize equipment and stored book enchantments without inventing empty results', t => {
  const entries = [{ id: 8, level: 1 }];
  for (const [name, type] of [['diamond_pickaxe', 'enchantments'], ['enchanted_book', 'stored_enchantments']]) {
    const item = { name, components: [{ type, data: { enchantments: entries } }] };
    t.deepEqual(readEnchantments(item as unknown as Item), entries);
  }
  t.deepEqual(readEnchantments({ name: 'book' } as Item), []);
});

test('container selection rejects ambiguous item names before opening', async t => {
  const h = harness();
  h.stacks.push({ name: 'emerald_block', count: 1 });
  await t.throwsAsync(h.call('deposit-to-container', { itemName: 'emer', count: 1 }), { message: /Ambiguous/ });
});
