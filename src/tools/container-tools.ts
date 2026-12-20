import {deepFreeze} from '../version-family.js';
import { findItem } from './item-names.js';
import { z } from "zod";
import mineflayer from '#game-runtime';
import type { Item } from 'prismarine-item';
import { Vec3 } from 'vec3';
import { ToolFactory } from '../tool-factory.js';
import { structuredResponse } from '../structured-response.js';
import { ToolCallError } from '../tool-errors.js';
import { assertOpen, syncScreen } from './confirmed-window.js';
import { coordinateFields, clickDirectionFromBot } from './coordinate-utils.js';

type ContainerWindow = mineflayer.Chest & {
  containerItems: () => Item[];
};

type ContainerBot = mineflayer.Bot & {
  _withViaInventory?: (window: ContainerWindow, run: () => Promise<void>) => Promise<void>;
  openChest?: (
    block: ReturnType<mineflayer.Bot["blockAt"]>,
    direction?: Vec3,
    cursorPos?: Vec3
  ) => Promise<ContainerWindow>;
};

function shouldUseChestApi(blockName: string): boolean {
  return blockName.includes("chest")
    || blockName.includes("barrel")
    || blockName.includes("shulker_box");
}

function formatItems(items: Item[]): string {
  if (items.length === 0) return "Container is empty";

  let text = `Found ${items.length} item stack(s) in container:\n\n`;
  for (const item of items) {
    text += `- ${item.name} (x${item.count}) in slot ${item.slot}\n`;
  }
  return text;
}

function itemSummary(items: Item[]) {
  return items.map(item => ({ name: item.name, count: item.count, slot: item.slot }));
}

function position(x: number, y: number, z: number) {
  return { x, y, z };
}

function rethrowTransfer(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  throw new ToolCallError(message, /unconfirmed|inspect before retrying/i.test(message) ? 'unconfirmed' : 'execution_failed');
}

export async function openContainerAt(bot: mineflayer.Bot, x: number, y: number, z: number): Promise<ContainerWindow | null> {
  if (bot.currentWindow) throw new Error('Close the current window before opening a container');
  const block = bot.blockAt(new Vec3(x, y, z));
  if (!block) return null;

  const containerBot = bot as ContainerBot;
  const direction = clickDirectionFromBot(bot, block.position);
  const cursorPos = new Vec3(0.5, 0.5, 0.5);
  if (shouldUseChestApi(block.name) && typeof containerBot.openChest === "function") {
    return await containerBot.openChest(block, direction, cursorPos) as ContainerWindow;
  }

  return await bot.openContainer(block, direction, cursorPos) as ContainerWindow;
}

export function closeContainer(bot: mineflayer.Bot, container: ContainerWindow) {
  if (bot.currentWindow === container || (!deepFreeze(bot.version) && !(bot as ContainerBot)._withViaInventory)) container.close();
}

// Do not report a local click prediction as a confirmed transfer.
export async function transfer(bot: mineflayer.Bot, container: ContainerWindow, item: Item, count: number, action: 'deposit' | 'withdraw', at: [number, number, number]) {
  const quantity = (items: Item[]) => items.filter(stack => stack.type === item.type && (stack.metadata ?? 0) === (item.metadata ?? 0)).reduce((n, stack) => n + stack.count, 0);
  const legacy = (bot as ContainerBot)._withViaInventory;
  const move = () => container[action](item.type, item.metadata ?? null, count);
  if (!deepFreeze(bot.version) && !legacy) return move();
  if (bot.currentWindow !== container || container.selectedItem) throw new Error('Container not ready');
  const delta = action === 'deposit' ? count : -count;
  const stored = quantity(container.containerItems());
  const carried = quantity(container.items());
  if (legacy) {
    if (bot.blockAt(new Vec3(...at))?.name !== 'chest') throw new Error('Legacy Via transfers require a chest');
    await legacy(container, move);
    assertOpen(bot, container);
    container.close();
    const fresh = await openContainerAt(bot, ...at);
    if (!fresh || fresh === container) throw new Error('No fresh chest snapshot; inspect before retrying');
    try {
      assertOpen(bot, fresh);
      if (quantity(fresh.containerItems()) !== stored + delta || quantity(fresh.items()) !== carried - delta) {
        throw new Error('Chest transfer unconfirmed; inspect both inventories before retrying');
      }
    } finally {
      if (bot.currentWindow === fresh) fresh.close();
    }
    return;
  }
  await move();
  await syncScreen(bot, container, () =>
    quantity(container.containerItems()) === stored + delta && quantity(container.items()) === carried - delta);
}

export function registerContainerTools(factory: ToolFactory, getBot: () => mineflayer.Bot): void {
  factory.registerTool(
    "list-container",
    "List items in a container block at a position",
    coordinateFields,
    async ({ x, y, z }) => {
      const bot = getBot();
      const at = position(x, y, z);
      const container = await openContainerAt(bot, x, y, z);
      if (!container) {
        return structuredResponse(factory,
          `No container block found at (${x}, ${y}, ${z})`,
          { found: false, position: at, count: 0, items: [] }
        );
      }

      try {
        const items = container.containerItems();
        const summary = itemSummary(items);
        return structuredResponse(factory,
          formatItems(items), { found: true, position: at, count: summary.length, items: summary }
        );
      } finally {
        closeContainer(bot, container);
      }
    }
  );

  factory.registerTool(
    "deposit-to-container",
    "Deposit an item from the bot inventory into a container block",
    {
      ...coordinateFields,
      itemName: z.string().trim().min(1).describe("Name of the inventory item to deposit"),
      count: z.number().int().positive().optional().describe("Amount to deposit; defaults to the whole stack")
    },
    async ({ x, y, z, itemName, count }) => {
      const bot = getBot();
      const at = position(x, y, z);
      const item = findItem(bot.inventory.items(), itemName);
      if (!item) {
        return structuredResponse(factory,
          `Couldn't find any item matching '${itemName}' in inventory`,
          { moved: false, status: 'refused', reason: 'item_not_found', action: 'deposit', item: itemName, position: at }
        );
      }

      const depositCount = count ?? item.count;
      if (depositCount > item.count) {
        return structuredResponse(factory,
          `Cannot deposit ${depositCount} ${item.name}; only ${item.count} available`,
          { moved: false, status: 'refused', reason: 'insufficient_items', action: 'deposit', item: item.name, count: depositCount, available: item.count, position: at }
        );
      }

      const container = await openContainerAt(bot, x, y, z);
      if (!container) {
        return structuredResponse(factory,
          `No container block found at (${x}, ${y}, ${z})`,
          { moved: false, status: 'refused', reason: 'container_not_found', action: 'deposit', item: item.name, count: depositCount, position: at }
        );
      }

      try {
        try {
          await transfer(bot, container, item, depositCount, 'deposit', [x, y, z]);
        } catch (error) {
          rethrowTransfer(error);
        }
        return structuredResponse(factory,
          `Deposited ${depositCount} ${item.name} into container at (${x}, ${y}, ${z})`,
          { moved: true, status: 'confirmed', action: 'deposit', item: item.name, count: depositCount, position: at }
        );
      } finally {
        closeContainer(bot, container);
      }
    }
  );

  factory.registerTool(
    "withdraw-from-container",
    "Withdraw an item from a container block into the bot inventory",
    {
      ...coordinateFields,
      itemName: z.string().trim().min(1).describe("Name of the container item to withdraw"),
      count: z.number().int().positive().optional().describe("Amount to withdraw; defaults to the whole stack")
    },
    async ({ x, y, z, itemName, count }) => {
      const bot = getBot();
      const at = position(x, y, z);
      const container = await openContainerAt(bot, x, y, z);
      if (!container) {
        return structuredResponse(factory,
          `No container block found at (${x}, ${y}, ${z})`,
          { moved: false, status: 'refused', reason: 'container_not_found', action: 'withdraw', item: itemName, position: at }
        );
      }

      try {
        const item = findItem(container.containerItems(), itemName);
        if (!item) {
          return structuredResponse(factory,
            `Couldn't find any item matching '${itemName}' in container`,
            { moved: false, status: 'refused', reason: 'item_not_found', action: 'withdraw', item: itemName, position: at }
          );
        }

        const withdrawCount = count ?? item.count;
        if (withdrawCount > item.count) {
          return structuredResponse(factory,
            `Cannot withdraw ${withdrawCount} ${item.name}; only ${item.count} available`,
            { moved: false, status: 'refused', reason: 'insufficient_items', action: 'withdraw', item: item.name, count: withdrawCount, available: item.count, position: at }
          );
        }

        try {
          await transfer(bot, container, item, withdrawCount, 'withdraw', [x, y, z]);
        } catch (error) {
          rethrowTransfer(error);
        }
        return structuredResponse(factory,
          `Withdrew ${withdrawCount} ${item.name} from container at (${x}, ${y}, ${z})`,
          { moved: true, status: 'confirmed', action: 'withdraw', item: item.name, count: withdrawCount, position: at }
        );
      } finally {
        closeContainer(bot, container);
      }
    }
  );
}
