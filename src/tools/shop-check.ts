import { windowRefField, matchesWindow } from './window-reference.js';
import { createRequire } from 'node:module';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';

const prismarineChat: typeof import('prismarine-chat').default = createRequire(import.meta.url)('prismarine-chat');
const label = z.string().trim().min(1).max(128);
const fields = {
  windowRef: windowRefField,
  runId: label.describe('Unique per intended purchase. Reuse this ID to retrieve the same receipt.'),
  title: label.describe('Exact visible title of the already open shop menu'),
  button: label.describe('Exact registry name of a unique menu item (player slots excluded)'),
  buttonName: label.optional().describe('Exact visible custom name for menus with several identical item types'),
  product: label.describe('Registry name of the expected delivery'),
  quantity: z.number().int().min(1).max(64).default(1),
  balance: z.object({ objective: label, start: z.number().int(), price: z.number().int().positive() }).optional(),
  timeoutMs: z.number().int().min(250).max(15000).default(3000)
};
type Scenario = z.infer<z.ZodObject<typeof fields>>;

type WireSlot = { itemCount: number; itemId?: number };

export async function checkShop(bot: Bot, s: Scenario) {
  const window = bot.currentWindow;
  const baseline = s.balance ? bot.scoreboards[s.balance.objective]?.itemsMap[bot.username]?.value : undefined;
  let after = baseline;
  let clicked = false;
  let slot: number | null = null;
  let fullAfterDebit = false;
  let sawInventory = false;
  let sawScore = false;
  const counts = Array<number>(36).fill(0);
  const total = () => counts.reduce((a, b) => a + b, 0);
  const receipt = (status: 'passed' | 'failed' | 'unknown', reason: string) => ({
    runId: s.runId, status, reason, title: s.title, button: s.button, slot,
    clickAttempts: Number(clicked), expected: { product: s.product, quantity: s.quantity },
    received: sawInventory ? total() : null, fullInventoryAfterDebit: fullAfterDebit,
    balance: { objective: s.balance?.objective ?? null, before: baseline ?? null, after: after ?? null,
      verified: !!s.balance && sawScore && after === s.balance.start - s.balance.price }
  });
  if (bot.version !== '26.3') return receipt('failed', 'This packet observer requires native client version 26.3');
  if (!window || !matchesWindow(window, s.windowRef)) return receipt('failed', 'Stale window reference; no purchase attempted');
  if (String(window.title) !== s.title || window.inventoryEnd - window.inventoryStart !== 36)
    return receipt('failed', 'Open the expected shop menu first');
  const product = Object.hasOwn(bot.registry.itemsByName, s.product) && bot.registry.itemsByName[s.product];
  if (!product) return receipt('failed', 'Unknown product');
  const Chat = prismarineChat(bot.version);
  const matches = window.slots.slice(0, window.inventoryStart).flatMap((item, i) => {
    if (item?.name !== s.button) return [];
    if (s.buttonName && (!item.customName || Chat.fromNotch(item.customName).toString() !== s.buttonName)) return [];
    return [i];
  });
  if (matches.length !== 1) return receipt('failed', 'Expected exactly one matching menu button');
  slot = matches[0];
  if (window.selectedItem || window.slots.slice(window.inventoryStart, window.inventoryEnd).some(Boolean))
    return receipt('failed', 'Test account needs empty storage, hotbar and cursor');
  if (s.balance && (baseline !== s.balance.start || baseline < s.balance.price))
    return receipt('failed', 'Starting scoreboard balance unavailable, unexpected or insufficient');

  // Track server-originated storage slots only. A local predicted click, cursor change,
  // chat confirmation or a copy of the menu button is not evidence of delivery.
  return new Promise<ReturnType<typeof receipt>>(resolve => {
    let settled = false;
    const finish = (status: 'passed' | 'failed' | 'unknown', reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      bot._client.off('window_items', full).off('set_slot', single).off('set_player_inventory', player);
      bot._client.off('scoreboard_score', score).off('reset_score', reset).off('scoreboard_objective', objective);
      bot._client.off('open_window', changed);
      bot.off('end', interrupted).off('kicked', interrupted).off('error', interrupted).off('respawn', interrupted).off('windowOpen', changed);
      resolve(receipt(status, reason));
    };
    const interrupted = () => finish('unknown', 'Connection or world changed after purchase attempt; do not retry');
    const changed = () => finish('unknown', 'A different menu opened during observation');
    const debited = () => !!s.balance && sawScore && after === s.balance.start - s.balance.price;
    const write = (i: number, item: WireSlot) => {
      if (i >= 0 && i < 36) {
        sawInventory = true;
        counts[i] = item.itemId === product.id ? item.itemCount : 0;
      }
    };
    const start = (id: number) => id === 0 ? 9 : id === window.id ? window.inventoryStart : -1;
    const full = (p: {windowId: number; items: WireSlot[]}) => {
      const from = start(p.windowId);
      if (from < 0 || p.items.length < from + 36) return;
      for (let i = 0; i < 36; i++) write(i, p.items[from + i]);
      if (debited()) fullAfterDebit = true;
    };
    const single = (p: {windowId: number; slot: number; item: WireSlot}) => {
      const from = start(p.windowId);
      if (from >= 0) write(p.slot - from, p.item);
    };
    const player = (p: {slotId: number; contents: WireSlot}) => {
      // Raw player inventory ordering: hotbar 0..8, main inventory 9..35.
      if (p.slotId >= 0 && p.slotId < 36) write((p.slotId + 27) % 36, p.contents);
    };
    const score = (p: {scoreName: string; itemName: string; value: number}) => {
      if (s.balance && p.scoreName === s.balance.objective && p.itemName === bot.username) {
        if (p.value !== after) fullAfterDebit = false;
        after = p.value;
        sawScore = true;
      }
    };
    const reset = (p: {entity_name: string; objective_name?: string}) => {
      if (s.balance && p.entity_name === bot.username && (!p.objective_name || p.objective_name === s.balance.objective))
        finish('unknown', 'Balance entry reset');
    };
    const objective = (p: {name: string; action: number}) => {
      if (s.balance && p.name === s.balance.objective && p.action === 1) finish('unknown', 'Balance objective removed');
    };
    const timer = setTimeout(() => {
      if (total() === s.quantity && (!s.balance || debited())) finish('passed', s.balance ? 'Delivery and debit observed' : 'Delivery observed; payment not verified');
      else if (debited() && fullAfterDebit) finish('failed', 'Confirmed debit; authoritative inventory does not contain the expected quantity by deadline');
      else finish('unknown', 'Insufficient server evidence by deadline; do not retry');
    }, s.timeoutMs);
    bot._client.on('window_items', full).on('set_slot', single).on('set_player_inventory', player);
    bot._client.on('scoreboard_score', score).on('reset_score', reset).on('scoreboard_objective', objective);
    bot._client.once('open_window', changed);
    bot.once('end', interrupted).once('kicked', interrupted).once('error', interrupted).once('respawn', interrupted).once('windowOpen', changed);
    // The runtime delays hotbar clicks immediately after digging; don't risk sending a deferred click to a replacement window.
    const lastDig = (bot as Bot & { lastDigTime?: Date }).lastDigTime;
    if (matches[0] >= 36 && lastDig != null && Date.now() - Number(lastDig) < 500)
      return finish('failed', 'Recent dig: wait before starting a shop check');
    clicked = true;
    try { void bot.clickWindow(matches[0], 0, 0).catch(() => finish('unknown', 'Click failed; delivery cannot be inferred')); }
    catch { finish('unknown', 'Click failed; delivery cannot be inferred'); }
  });
}

export function registerShopCheck(factory: ToolFactory, getBot: () => Bot) {
  const runs = new Map<string, { signature: string; result: ReturnType<typeof checkShop> }>();
  let busy = false;
  factory.registerTool('check-shop-purchase', 'Test account only: submit one shop click and observe its receipt. Never retry an unknown outcome with a new ID.', fields, async (s: Scenario) => {
    const prior = runs.get(s.runId);
    const signature = JSON.stringify(s);
    if (prior && prior.signature !== signature) throw new Error('runId already bound to different arguments');
    if (prior) return factory.createResponse(JSON.stringify(await prior.result));
    if (busy || runs.size >= 128) throw new Error('Another check is active or this session already recorded 128 runs');
    busy = true;
    const result = checkShop(getBot(), s).finally(() => { busy = false; });
    runs.set(s.runId, { signature, result });
    return factory.createResponse(JSON.stringify(await result));
  });
}
