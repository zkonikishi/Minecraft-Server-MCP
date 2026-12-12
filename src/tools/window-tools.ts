import { checkSlot, observeSlot } from './slot-observation.js';
import { windowReference, matchesWindow, windowRefField } from './window-reference.js';
import { z } from "zod";
import mineflayer from '#game-runtime';
import type { Item } from 'prismarine-item';
import { Vec3 } from 'vec3';
import { ToolFactory } from '../tool-factory.js';
import { coordinateFields, clickDirectionFromBot } from './coordinate-utils.js';
import { itemDetails } from './item-inspection-tools.js';

type WindowLike = {
  id: number;
  type: string | number;
  title?: unknown;
  slots: Array<Item | null>;
  close?: () => void;
  selectedItem?: Item | null;
};

type WindowBot = mineflayer.Bot & {
  currentWindow?: WindowLike | null;
  openBlock: (
    block: ReturnType<mineflayer.Bot["blockAt"]>,
    direction?: Vec3,
    cursorPos?: Vec3
  ) => Promise<WindowLike>;
  clickWindow: (
    slot: number,
    mouseButton: number,
    mode: number
  ) => Promise<void>;
  closeWindow: (window: WindowLike) => void;
  moveSlotItem: (sourceSlot: number, destinationSlot: number) => Promise<void>;
  simpleClick: {
    leftMouse: (slot: number) => Promise<void>;
    rightMouse: (slot: number) => Promise<void>;
  };
};

function formatItem(item: Item | null, slot: number): string {
  if (!item) return `- slot ${slot}: empty`;
  return `- slot ${slot}: ${item.name} x${item.count}`;
}

function sameStack(left: Item | null | undefined, right: Item | null | undefined): boolean {
  if (!left || !right) return left == null && right == null;
  return left.name === right.name && left.count === right.count && left.metadata === right.metadata;
}

function sameItemKind(left: Item | null | undefined, right: Item | null | undefined): boolean {
  if (!left || !right) return false;
  return left.name === right.name && left.metadata === right.metadata;
}

function formatWindow(window: WindowLike, includeEmpty: boolean): string {
  const value = window.title;
  const title = typeof value === "string" ? value
    : value && typeof value === "object" && value.toString !== Object.prototype.toString
      ? String(value) : JSON.stringify(value ?? "");
  const lines = [
    `Window id=${window.id} type=${window.type} title=${title}`,
    `Slots: ${window.slots.length}`,
    `Cursor: ${window.selectedItem ? `${window.selectedItem.name} x${window.selectedItem.count}` : "empty"}`
  ];

  const entries = window.slots
    .map((item, slot) => ({ item, slot }))
    .filter(({ item }) => includeEmpty || item !== null);

  if (entries.length === 0) {
    lines.push("No visible item stacks");
  } else {
    lines.push(...entries.map(({ item, slot }) => formatItem(item, slot)));
  }

  return lines.join("\n");
}

export function registerWindowTools(factory: ToolFactory, getBot: () => mineflayer.Bot): void {
  const refFields = { windowRef: windowRefField };
  const observed = { slotRef: z.string().uuid().optional().describe("Match the source stack observed with inspect-window-slot (includeSlotRef=true); omit for a positional operation") };
  const stale = () => factory.createErrorResponse("Stale window reference; no action sent. Inspect the new window before selecting.");
  const snapshot = (w: WindowLike, empty: boolean) => `${formatWindow(w, empty)}\nwindowRef=${windowReference(w)}`;
  factory.registerTool(
    "open-block-window",
    "Open an interactive block window such as a chest, barrel, anvil, or grindstone",
    coordinateFields,
    async ({ x, y, z }) => {
      const bot = getBot() as WindowBot;
      const block = bot.blockAt(new Vec3(x, y, z));
      if (!block) {
        return factory.createResponse(`No interactive block found at (${x}, ${y}, ${z})`);
      }

      const direction = clickDirectionFromBot(bot, block.position);
      const window = await bot.openBlock(block, direction, new Vec3(0.5, 0.5, 0.5));
      return factory.createResponse(`Opened ${block.name} at (${x}, ${y}, ${z})\n${snapshot(window, false)}`);
    }
  );

  factory.registerTool(
    "list-current-window",
    "List the currently open Minecraft window slots",
    {
      includeEmpty: z.boolean().optional().describe("Whether to include empty slots")
    },
    async ({ includeEmpty }) => {
      const bot = getBot() as WindowBot;
      const window = bot.currentWindow;
      if (!window) {
        return factory.createResponse("No window is currently open");
      }

      return factory.createResponse(snapshot(window, includeEmpty ?? false));
    }
  );

  factory.registerTool(
    "inspect-window-slot",
    "Inspect display name, lore, NBT, data components, enchantments, and durability for an item in the current window",
    { slot: z.number().int().min(0).describe("Current window slot index"), includeSlotRef: z.boolean().optional().describe("Return a windowRef and value-bound slotRef alongside the item") },
    async ({ slot, includeSlotRef }) => {
      const window = (getBot() as WindowBot).currentWindow;
      if (!window) return factory.createResponse("No window is currently open");
      if (slot >= window.slots.length) return factory.createResponse(`Slot ${slot} is outside this window (0-${window.slots.length - 1})`);
      const item = window.slots[slot];
      if (includeSlotRef) return factory.createResponse(JSON.stringify({
        windowRef: windowReference(window), slot, slotRef: observeSlot(window, slot), item: item ? JSON.parse(itemDetails(item)) : null
      }));
      return factory.createResponse(item ? itemDetails(item) : `Window slot ${slot} is empty`);
    }
  );

  factory.registerTool(
    "click-window-slot",
    "Click a slot in the currently open Minecraft window",
    {
      ...refFields, ...observed,
      slot: z.number().int().min(0).describe("Window slot index"),
      mouseButton: z.number().int().min(0).max(1).optional().describe("0 = left click, 1 = right click"),
      mode: z.number().int().min(0).optional().describe("Mineflayer click mode; defaults to 0 normal click")
    },
    async ({ windowRef, slotRef, slot, mouseButton, mode }) => {
      const bot = getBot() as WindowBot;
      const window = bot.currentWindow;
      if (!window || !matchesWindow(window, windowRef)) return stale();

      if (slot >= window.slots.length) {
        return factory.createResponse(`Slot ${slot} is outside this window (0-${window.slots.length - 1})`);
      }

      const resolvedButton = mouseButton ?? 0;
      const resolvedMode = mode ?? 0;
      const beforeSlot = window.slots[slot] ?? null;
      const beforeCursor = window.selectedItem ?? null;
      const guard = slotRef ? () => checkSlot(window, slot, slotRef) : undefined;
      if (guard && resolvedMode !== 0 && resolvedMode !== 1) return factory.createErrorResponse("slotRef supports normal and shift clicks only");
      if (resolvedMode === 0) {
        if (guard) await bot.clickWindow(slot, resolvedButton, 0, window, guard);
        else if (resolvedButton === 0) await bot.simpleClick.leftMouse(slot);
        else await bot.simpleClick.rightMouse(slot);
        // Mineflayer 4.35 ignores the modern cursor correction packet
        // (set_slot window=-1 slot=-1). When a Paper GUI cancels a click,
        // the server restores the source slot but Mineflayer keeps its local
        // predicted cursor stack. Reconcile only this cancelled-click shape;
        // a real item pickup leaves the source slot changed and is preserved.
        // Paper plugins may rebuild the button several ticks after the event,
        // so poll briefly instead of assuming the correction arrives in 2 ticks.
        if (!beforeCursor && beforeSlot) {
          for (let attempt = 0; attempt < 10 && bot.currentWindow === window; attempt += 1) {
            const restoredSlot = window.slots[slot] ?? null;
            const predictedCursor = window.selectedItem ?? null;
            if (!predictedCursor) break;
            if (!sameItemKind(predictedCursor, beforeSlot)) break;
            if (sameStack(restoredSlot, beforeSlot)) {
              window.selectedItem = null;
              break;
            }
            try {
              await bot.waitForTicks(1);
            } catch {
              // A server-side GUI close can stop Mineflayer's tick waiter
              // before its window-close packet is reflected locally. The
              // click already completed, so do not replace that result with
              // a diagnostic tick timeout.
              break;
            }
          }
        }
      } else {
        if (guard) await bot.clickWindow(slot, resolvedButton, resolvedMode, window, guard);
        else await bot.clickWindow(slot, resolvedButton, resolvedMode);
      }
      // A successful plugin-GUI action may synchronously close the window
      // (for example, after committing an upgrade). Treat that as a valid
      // click result instead of dereferencing Mineflayer's cleared window.
      if (!bot.currentWindow) {
        return factory.createResponse(`Clicked slot ${slot}; window closed by server`);
      }
      if (bot.currentWindow !== window) return factory.createResponse(`Clicked slot ${slot}; original window replaced, effect not confirmed`);
      const item = window.slots[slot] ?? null;
      const cursor = window.selectedItem;
      return factory.createResponse(`Clicked slot ${slot}; now ${formatItem(item, slot)}; cursor ${cursor ? `${cursor.name} x${cursor.count}` : "empty"}`);
    }
  );

  factory.registerTool(
    "close-current-window",
    "Close the currently open Minecraft window",
    refFields,
    async ({ windowRef }) => {
      const bot = getBot() as WindowBot;
      const window = bot.currentWindow;
      if (!window || !matchesWindow(window, windowRef)) return stale();

      bot.closeWindow(window);
      return factory.createResponse(`Closed window id=${window.id} type=${window.type}`);
    }
  );

  factory.registerTool(
    "move-window-slot",
    "Move a complete item stack between two slots in the current window",
    {
      ...refFields, ...observed,
      sourceSlot: z.number().int().min(0).describe("Source window slot index"),
      destinationSlot: z.number().int().min(0).describe("Destination window slot index")
    },
    async ({ windowRef, slotRef, sourceSlot, destinationSlot }) => {
      const bot = getBot() as WindowBot;
      const window = bot.currentWindow;
      if (!window || !matchesWindow(window, windowRef)) return stale();
      if (destinationSlot >= window.slots.length) return factory.createErrorResponse("Destination outside window");
      const guard = slotRef ? () => checkSlot(window, sourceSlot, slotRef) : undefined;
      if (!window.slots[sourceSlot]) {
        guard?.();
        return factory.createResponse(`Source slot ${sourceSlot} is empty`);
      }

      if (guard) await bot.moveSlotItem(sourceSlot, destinationSlot, guard);
      else await bot.moveSlotItem(sourceSlot, destinationSlot);
      if (bot.currentWindow !== window) return factory.createResponse("Original window closed or replaced; move not confirmed");
      return factory.createResponse(`Moved slot ${sourceSlot} to ${destinationSlot}\n${formatWindow(window, false)}`);
    }
  );

  factory.registerTool(
    "quick-move-window-slot",
    "Shift-click a slot in the current window to transfer it between the GUI and player inventory",
    { ...refFields, ...observed, slot: z.number().int().min(0).describe("Window slot index") },
    async ({ windowRef, slotRef, slot }) => {
      const bot = getBot() as WindowBot;
      const window = bot.currentWindow;
      if (!window || !matchesWindow(window, windowRef)) return stale();
      if (slot >= window.slots.length) return factory.createErrorResponse("Slot outside window");
      if (slotRef) await bot.clickWindow(slot, 0, 1, window, () => checkSlot(window, slot, slotRef));
      else await bot.clickWindow(slot, 0, 1);
      if (bot.currentWindow !== window) return factory.createResponse("Original window closed or replaced; quick move not confirmed");
      return factory.createResponse(`Quick-moved slot ${slot}\n${formatWindow(window, false)}`);
    }
  );
}
