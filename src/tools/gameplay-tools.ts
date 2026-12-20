import {deepFreeze} from '../version-family.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot, EnchantmentTable, Villager, VillagerTrade } from '#game-runtime';
import type { Item } from 'prismarine-item';
import type { ToolFactory } from '../tool-factory.js';
import { coordinateFields, runtimePosition } from './coordinate-utils.js';
import { assertOpen, syncScreen, awaitBalance } from './confirmed-window.js';
import { checkSlot, observeSlot } from './slot-observation.js';
import { windowReference } from './window-reference.js';

type Screen = Villager | EnchantmentTable;
type Quote = {
  ref: string;
  screen: Screen;
  validate: () => void;
};
const quotes = new WeakMap<Bot, Quote>();
const busy = new WeakSet<Bot>();

function quote(bot: Bot, screen: Screen, validate: () => void) {
  assertOpen(bot, screen);
  const ref = randomUUID();
  quotes.set(bot, { ref, screen, validate });
  return { quoteRef: ref, windowRef: windowReference(screen) };
}

function consume(bot: Bot, ref: string) {
  const q = quotes.get(bot);
  if (!q || q.ref !== ref) throw new Error('Unknown or already used quote; preview again');
  quotes.delete(bot);
  assertOpen(bot, q.screen);
  try {
    q.validate();
  } catch (error) {
    q.screen.close();
    throw error;
  }
  return q.screen;
}

function slotName(screen: Screen, index: number) {
  return screen.slots[index]?.name;
}

// The 778 component is a container, not the flat enchantment array of older clients.
export function readEnchantments(item: Item) {
  const stack = item as Item & { components?: Array<{ type: string; data?: { enchantments?: unknown } }> };
  const key = item.name === 'enchanted_book' ? 'stored_enchantments' : 'enchantments';
  const data = stack.components?.find(c => c.type === key)?.data;
  const entries = data?.enchantments ?? item.enchants;
  return Array.isArray(entries) ? entries : [];
}

function summary(item: Item, count = item.count) {
  return { name: item.name, count };
}

function offer(t: VillagerTrade, index: number) {
  const cost = [summary(t.inputItem1, t.realPrice ?? t.inputItem1.count)];
  if (t.hasItem2 && t.inputItem2) cost.push(summary(t.inputItem2));
  return { index, cost, result: summary(t.outputItem), remaining: t.tradeDisabled ? 0 :
    Math.max(0, t.maximumNbTradeUses - t.nbTradeUses) };
}

function fingerprint(value: unknown) {
  return JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v);
}

export function registerGameplayTools(factory: ToolFactory, getBot: () => Bot, allowVia: (bot: Bot) => boolean = () => false) {
  const run = async (action: (bot: Bot) => Promise<unknown>) => {
    const bot = getBot();
    if (!deepFreeze(bot.version) && !allowVia(bot)) throw new Error('Requires a 26.4 client or an eligible Via 26.3 connection');
    if (busy.has(bot)) throw new Error('Another gameplay action is running');
    busy.add(bot);
    try {
      return factory.createResponse(JSON.stringify(await action(bot)));
    } finally {
      busy.delete(bot);
    }
  };
  const preview = async <T extends Screen>(bot: Bot, open: () => Promise<T>) => {
    if (bot.currentWindow || bot.inventory.selectedItem) throw new Error('Close the current window and clear the cursor first');
    quotes.delete(bot);
    const screen = await open();
    assertOpen(bot, screen);
    return screen;
  };
  const quoteRef = z.string().uuid().describe('Single-use quoteRef from the preview on this connection');
  factory.registerTool('list-villager-trades',
    'Verified clients: open a nearby villager by ID and UUID. Returns prices and quoteRef; use trade-with-villager or close-current-window with windowRef.',
    { entityId: z.number().int(), entityUuid: z.string().uuid() },
    ({ entityId, entityUuid }) => run(async bot => {
      const entity = bot.entities[entityId];
      const check = () => {
        if (!entity || bot.entities[entityId] !== entity || entity.uuid !== entityUuid || entity.name !== 'villager' ||
            entity.isValid === false || bot.entity.position.distanceTo(entity.position) > 3) {
          throw new Error('Select a current villager within three blocks using list-nearby-entities with includeMobUuid');
        }
      };
      check();
      const screen = await preview(bot, () => bot.openVillager(entity));
      try {
        check();
        const snapshot = fingerprint(screen.trades);
        const refs = quote(bot, screen, () => {
          check();
          if (fingerprint(screen.trades) !== snapshot) throw new Error('Offers changed; preview again');
        });
        return { ...refs, trades: screen.trades.map(offer) };
      } catch (error) {
        if (bot.currentWindow === screen) screen.close();
        throw error;
      }
    }));

  factory.registerTool('trade-with-villager', 'Verified clients: perform exactly one quoted trade and close the merchant.',
    { quoteRef, index: z.number().int().nonnegative() },
    ({ quoteRef, index }) => run(async bot => {
      const screen = consume(bot, quoteRef);
      if (!('trades' in screen)) throw new Error('Expected a villager quote');
      try {
        const trade = screen.trades[index];
        if (!trade || !offer(trade, index).remaining) throw new Error('Unavailable trade');
        const { cost, result } = offer(trade, index);
        if (screen.firstEmptyInventorySlot() === null) throw new Error('Keep one inventory slot free for the result');
        if (screen.slots.slice(0, 3).some(Boolean)) throw new Error('Clear the trade slots and preview again');
        const count = (name: string) => screen.items().filter(i => i.name === name).reduce((n, i) => n + i.count, 0);
        const expected = new Map<string, number>();
        for (const part of cost) {
          const left = (expected.get(part.name) ?? count(part.name)) - part.count;
          if (left < 0) throw new Error('Insufficient ' + part.name);
          expected.set(part.name, left);
        }
        expected.set(result.name, (expected.get(result.name) ?? count(result.name)) + result.count);
        await bot.trade(screen, index, 1);
        await syncScreen(bot, screen);
        if ([...expected].some(([name, amount]) => count(name) !== amount)) {
          throw new Error('Trade balance unconfirmed; check inventory before retrying');
        }
        return { index, received: result };
      } finally {
        if (bot.currentWindow === screen) screen.close();
      }
    }));

  factory.registerTool('preview-enchantments',
    'Verified clients: place a single inventory item in a nearby enchanting table, without spending XP. Use enchant-item or close-current-window with windowRef.',
    { ...coordinateFields, slot: z.number().int().min(9).max(44), itemName: z.string().min(1) },
    ({ x, y, z, slot, itemName }) => run(async bot => {
      const block = bot.blockAt(runtimePosition({ x, y, z }));
      if (!block || block.name !== 'enchanting_table' || bot.entity.position.distanceTo(block.position) > 4) {
        throw new Error('Expected an enchanting table within four blocks');
      }
      const item = bot.inventory.slots[slot];
      if (!item || item.name !== itemName || item.count !== 1) throw new Error('Select one matching item in the inventory');
      const seen = observeSlot(bot.inventory, slot);
      const screen = await preview(bot, () => bot.openEnchantmentTable(block));
      try {
        const source = screen.inventoryStart + slot - bot.inventory.inventoryStart;
        const stack = screen.slots[source];
        if (!stack || stack.name !== itemName || stack.count !== 1 || screen.slots[0] || screen.slots[1]) {
          throw new Error('Unexpected enchanting table contents');
        }
        const sourceRef = observeSlot(screen, source);
        await bot.moveSlotItem(source, 0, () => {
          checkSlot(bot.inventory, slot, seen);
          checkSlot(screen, source, sourceRef);
        });
        await syncScreen(bot, screen);
        if (slotName(screen, 0) !== itemName || !screen.enchantments.some(o => o.level > 0)) {
          throw new Error('No available enchantment for this item');
        }
        const target = observeSlot(screen, 0);
        const snapshot = fingerprint(screen.enchantments);
        const refs = quote(bot, screen, () => {
          checkSlot(screen, 0, target);
          if (fingerprint(screen.enchantments) !== snapshot) throw new Error('Enchantments changed; preview again');
        });
        const options = screen.enchantments.map((o, index) => ({
          index, requiredLevel: o.level, cost: index + 1, clue: o.expected
        })).filter(o => o.requiredLevel > 0);
        return { ...refs, itemName, playerLevel: bot.experience.level, options };
      } catch (error) {
        if (bot.currentWindow === screen) screen.close();
        throw error;
      }
    }));

  factory.registerTool('enchant-item', 'Verified clients: spend lapis and XP on a quoted enchanting option, return the item and close the table.',
    { quoteRef, index: z.number().int().min(0).max(2) },
    ({ quoteRef, index }) => run(async bot => {
      const screen = consume(bot, quoteRef);
      if (!('enchantments' in screen)) throw new Error('Expected an enchanting quote');
      try {
        const cost = index + 1;
        const option = screen.enchantments[index];
        if (!option || option.level < 1 || bot.experience.level < Math.max(cost, option.level)) {
          throw new Error('Unavailable enchantment or insufficient experience');
        }
        const lapis = screen.items().find(i => i.name === 'lapis_lazuli' && i.count >= cost);
        if (!lapis || screen.slots[1]) throw new Error('Need a sufficient stack of lapis and an empty lapis slot');
        const target = observeSlot(screen, 0);
        const before = fingerprint(screen.enchantments);
        const lapisCount = lapis.count;
        const lapisTotal = screen.items().filter(i => i.name === 'lapis_lazuli').reduce((n,i) => n + i.count, 0);
        const lapisRef = observeSlot(screen, lapis.slot);
        await bot.moveSlotItem(lapis.slot, 1, () => checkSlot(screen, lapis.slot, lapisRef));
        await syncScreen(bot, screen);
        // Via may deliver a pre-move window snapshot before its slot correction.
        // Wait for the exact quoted state, never repeat a click or accept a new price.
        if (bot.version === '26.3' && !await awaitBalance(() => {
          assertOpen(bot, screen);
          if (fingerprint(screen.enchantments) !== before) throw Error('Changed enchantment quote');
          return slotName(screen, 1) === 'lapis_lazuli' && screen.slots[1]?.count === lapisCount;
        })) throw Error('Lapis placement unconfirmed');
        checkSlot(screen, 0, target);
        if (fingerprint(screen.enchantments) !== before || slotName(screen, 1) !== 'lapis_lazuli') {
          throw new Error('Table changed before confirmation');
        }
        await screen.enchant(index);
        await syncScreen(bot, screen);
        const enchanted = screen.slots[0];
        if (!enchanted || !readEnchantments(enchanted).length || (screen.slots.at(1)?.count ?? 0) !== lapisCount - cost) {
          throw new Error('Enchantment result unconfirmed; inspect inventory before retrying');
        }
        const result = { item: enchanted.name, enchants: readEnchantments(enchanted), index };
        await screen.takeTargetItem();
        await syncScreen(bot, screen);
        if (screen.slots[0]) throw new Error('Item still in enchanting table');
        if (bot.version === '26.3') {
          screen.close();
          if (!await awaitBalance(() => !bot.currentWindow &&
            bot.inventory.items().filter(i => i.name === 'lapis_lazuli').reduce((n,i) => n + i.count, 0) === lapisTotal - cost)) {
            throw Error('Lapis return unconfirmed; inspect inventory before retrying');
          }
        }
        return result;
      } finally {
        if (bot.currentWindow === screen) screen.close();
      }
    }));
}
