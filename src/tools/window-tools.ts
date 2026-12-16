import { checkSlot, observeSlot } from './slot-observation.js';
import { windowReference, matchesWindow, windowRefField } from './window-reference.js';
import { z } from "zod";
import mineflayer from '#game-runtime';
import type { Item } from 'prismarine-item';
import { Vec3 } from 'vec3';
import { ToolFactory } from '../tool-factory.js';
import { structuredResponse } from '../structured-response.js';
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

function windowTitle(window: WindowLike): string {
  const value = window.title;
  return typeof value === "string" ? value
    : value && typeof value === "object" && value.toString !== Object.prototype.toString
      ? String(value) : JSON.stringify(value ?? "");
}

function itemView(item: Item | null | undefined) {
  return item ? { name: item.name, count: item.count } : null;
}

function windowDetails(window: WindowLike) {
  return {
    windowRef: windowReference(window), windowId: window.id, windowType: window.type,
    title: windowTitle(window), slotCount: window.slots.length,
    cursor: itemView(window.selectedItem),
    items: window.slots.flatMap((item, slot) => item ? [{ slot, name: item.name, count: item.count }] : [])
  };
}

function formatWindow(window: WindowLike, includeEmpty: boolean): string {
  const title = windowTitle(window);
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
  const stale = (tool?: string) => factory.createErrorResponse(
    "Stale window reference; no action sent. Inspect the new window before selecting.",
    { status: "refused", code: "stale_window_reference", ...(tool ? { tool } : {}) }
  );
  const snapshot = (w: WindowLike, empty: boolean) => `${formatWindow(w, empty)}\nwindowRef=${windowReference(w)}`;
  factory.registerTool(
    "open-block-window",
    "Open an interactive block window such as a chest, barrel, anvil, or grindstone",
    coordinateFields,
    async ({ x, y, z }) => {
      const bot = getBot() as WindowBot;
      const block = bot.blockAt(new Vec3(x, y, z));
      if (!block) {
        return structuredResponse(factory,
          `No interactive block found at (${x}, ${y}, ${z})`,
          { opened: false, reason: "block_not_found", position: { x, y, z } }
        );
      }

      const direction = clickDirectionFromBot(bot, block.position);
      const window = await bot.openBlock(block, direction, new Vec3(0.5, 0.5, 0.5));
      return structuredResponse(factory,
        `Opened ${block.name} at (${x}, ${y}, ${z})\n${snapshot(window, false)}`,
        { opened: true, block: { name: block.name, position: { x: block.position.x, y: block.position.y, z: block.position.z } }, ...windowDetails(window) }
      );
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
        return structuredResponse(factory, "No window is currently open", { open: false, windowRef: null, items: [] });
      }

      return structuredResponse(factory,
        snapshot(window, includeEmpty ?? false),
        { open: true, ...windowDetails(window) }
      );
    }
  );

  factory.registerTool(
    "inspect-window-slot",
    "Inspect display name, lore, NBT, data components, enchantments, and durability for an item in the current window",
    { slot: z.number().int().min(0).describe("Current window slot index"), includeSlotRef: z.boolean().optional().describe("Return a windowRef and value-bound slotRef alongside the item") },
    async ({ slot, includeSlotRef }) => {
      const window = (getBot() as WindowBot).currentWindow;
      if (!window) return structuredResponse(factory, "No window is currently open", { open: false, slot, item: null });
      if (slot >= window.slots.length) return structuredResponse(factory,
        `Slot ${slot} is outside this window (0-${window.slots.length - 1})`,
        { open: true, valid: false, slot, item: null, windowRef: windowReference(window) }
      );
      const item = window.slots[slot];
      if (includeSlotRef) return structuredResponse(factory, JSON.stringify({
        windowRef: windowReference(window), slot, slotRef: observeSlot(window, slot), item: item ? JSON.parse(itemDetails(item)) : null
      }), { open: true, windowRef: windowReference(window), slot, slotRef: observeSlot(window, slot), item: itemView(item) });
      return structuredResponse(factory,
        item ? itemDetails(item) : `Window slot ${slot} is empty`,
        { open: true, valid: true, windowRef: windowReference(window), slot, item: itemView(item) }
      );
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
      if (!window || !matchesWindow(window, windowRef)) return stale("click-window-slot");

      if (slot >= window.slots.length) {
        return structuredResponse(factory,
          `Slot ${slot} is outside this window (0-${window.slots.length - 1})`,
          { clicked: false, status: "refused", reason: "slot_out_of_range", windowRef, slot }
        );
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
        return structuredResponse(factory,
          `Clicked slot ${slot}; window closed by server`,
          { clicked: true, windowRef, slot, mouseButton: resolvedButton, mode: resolvedMode, windowClosed: true, item: null, cursor: null }
        );
      }
      if (bot.currentWindow !== window) return structuredResponse(factory,
        `Clicked slot ${slot}; original window replaced, effect not confirmed`,
        { clicked: true, status: "unconfirmed", reason: "window_replaced", windowRef, slot, mouseButton: resolvedButton, mode: resolvedMode, windowClosed: false, windowReplaced: true, item: null, cursor: null }
      );
      const item = window.slots[slot] ?? null;
      const cursor = window.selectedItem;
      return structuredResponse(factory,
        `Clicked slot ${slot}; now ${formatItem(item, slot)}; cursor ${cursor ? `${cursor.name} x${cursor.count}` : "empty"}`,
        { clicked: true, status: "sent", windowRef, slot, mouseButton: resolvedButton, mode: resolvedMode, windowClosed: false, windowReplaced: false, item: itemView(item), cursor: itemView(cursor) }
      );
    }
  );

  factory.registerTool(
    "close-current-window",
    "Close the currently open Minecraft window",
    refFields,
    async ({ windowRef }) => {
      const bot = getBot() as WindowBot;
      const window = bot.currentWindow;
      if (!window || !matchesWindow(window, windowRef)) return stale("close-current-window");

      bot.closeWindow(window);
      return structuredResponse(factory,
        `Closed window id=${window.id} type=${window.type}`,
        { closed: true, windowRef, windowId: window.id, windowType: window.type }
      );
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
      if (!window || !matchesWindow(window, windowRef)) return stale("move-window-slot");
      if (destinationSlot >= window.slots.length) return factory.createErrorResponse(
        "Destination outside window",
        { moved: false, status: "refused", reason: "destination_out_of_range", windowRef, sourceSlot, destinationSlot }
      );
      const guard = slotRef ? () => checkSlot(window, sourceSlot, slotRef) : undefined;
      if (!window.slots[sourceSlot]) {
        guard?.();
        return structuredResponse(factory,
          `Source slot ${sourceSlot} is empty`,
          { moved: false, status: "refused", reason: "source_slot_empty", windowRef, sourceSlot, destinationSlot }
        );
      }

      const before = window.slots[sourceSlot];
      if (guard) await bot.moveSlotItem(sourceSlot, destinationSlot, guard);
      else await bot.moveSlotItem(sourceSlot, destinationSlot);
      if (bot.currentWindow !== window) return structuredResponse(factory,
        "Original window closed or replaced; move not confirmed",
        { moved: false, status: "unconfirmed", reason: "window_closed_or_replaced", windowRef, sourceSlot, destinationSlot, item: itemView(before) }
      );
      return structuredResponse(factory,
        `Moved slot ${sourceSlot} to ${destinationSlot}\n${formatWindow(window, false)}`,
        { moved: true, status: "confirmed", windowRef, sourceSlot, destinationSlot, item: itemView(before) }
      );
    }
  );

  factory.registerTool(
    "quick-move-window-slot",
    "Shift-click a slot in the current window to transfer it between the GUI and player inventory",
    { ...refFields, ...observed, slot: z.number().int().min(0).describe("Window slot index") },
    async ({ windowRef, slotRef, slot }) => {
      const bot = getBot() as WindowBot;
      const window = bot.currentWindow;
      if (!window || !matchesWindow(window, windowRef)) return stale("quick-move-window-slot");
      if (slot >= window.slots.length) return factory.createErrorResponse(
        "Slot outside window",
        { moved: false, status: "refused", reason: "slot_out_of_range", windowRef, slot }
      );
      const before = window.slots[slot];
      if (slotRef) await bot.clickWindow(slot, 0, 1, window, () => checkSlot(window, slot, slotRef));
      else await bot.clickWindow(slot, 0, 1);
      if (bot.currentWindow !== window) return structuredResponse(factory,
        "Original window closed or replaced; quick move not confirmed",
        { moved: false, status: "unconfirmed", reason: "window_closed_or_replaced", windowRef, slot, item: itemView(before) }
      );
      return structuredResponse(factory,
        `Quick-moved slot ${slot}\n${formatWindow(window, false)}`,
        { moved: true, status: "confirmed", windowRef, slot, item: itemView(before) }
      );
    }
  );
}
