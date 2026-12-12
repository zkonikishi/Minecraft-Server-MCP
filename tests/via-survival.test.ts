import { syncScreen } from '../src/tools/confirmed-window.js';
import { evaluateCapabilities } from '../src/tool-capabilities.js';
import test from 'ava';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../src/tool-factory.js';
import { findItem } from '../src/tools/item-names.js';
import { compareEntry } from '../src/tools/registry-comparison.js';
import { registerContainerTools } from '../src/tools/container-tools.js';
import { registerCraftingTools } from '../src/tools/crafting-tools.js';

test('namespaced item IDs do not accidentally select another material', t => {
  const items = [{ name: 'redstone_torch' }, { name: 'torch' }, { name: 'soul_torch' }];
  t.is(findItem(items, ' TORCH '), items[1]);
  t.is(findItem(items, 'Minecraft:Torch'), items[1]);
  t.is(findItem(items.slice(0, 1), 'minecraft:torch'), undefined);
  t.is(findItem(items, 'minecraft:'), undefined);
  t.is(findItem(items, 'redst'), items[0]);
  t.throws(() => findItem(items, 'orch'), { message: /Ambiguous/ });
  t.throws(() => findItem([{name: 'wool', metadata: 1}, {name: 'wool', metadata: 2}], 'wool'), { message: /variants/ });
});

test('registry comparison never treats backend IDs or missing data as client matches', t => {
  const old = minecraftData('1.8.8').itemsByName;
  const item = compareEntry('item', 'torch', old, '26.4');
  t.is(item.clientId, 50);
  t.is(item.backendId, minecraftData('26.4').itemsByName.torch.id);
  t.not(item.backendId, item.clientId);
  t.is(item.availability, 'both');
  t.is(compareEntry('item', 'packed_ice_bricks', old, '26.4').availability, 'backend-only');
  t.is(compareEntry('item', 'packed_ice_bricks', minecraftData('26.4').itemsByName, '26.3').availability, 'client-only');
  t.is(compareEntry('item', 'torch', old).availability, 'backend-unknown');
  t.is(compareEntry('block', 'chest', {}, '999.9').availability, 'backend-unknown');
  t.is(compareEntry('item', 'constructor', old, '26.4').availability, 'neither');
  t.throws(() => compareEntry('item', '', old, '26.4'));
});

type Fn = (a: Record<string, unknown>) => Promise<string>;
function fixture() {
  const handlers = new Map<string, Fn>();
  const factory = {
    registerTool(name: string, _description: string, _schema: unknown, fn: Fn) { handlers.set(name, fn); },
    createResponse: (s: string) => s, createErrorResponse: (s: string) => 'error: ' + s
  } as unknown as ToolFactory;
  return { factory, call: (name: string, args: Record<string, unknown>) => handlers.get(name)!(args) };
}

for (const correct of [true, false]) {
  test('translated chest requires a fresh balanced server window: ' + correct, async t => {
    const { factory, call } = fixture();
    let opens = 0, moves = 0, closes = 0;
    const stack = (count: number) => ({ type: 50, name: 'torch', count, metadata: 0 });
    const bot = {
      version: '1.8.8', currentWindow: null as unknown, inventory: { items: () => [stack(4)] },
      entity: { position: new Vec3(0, 64, 0), height: 1.8 },
      blockAt: () => ({ name: 'chest', position: new Vec3(0, 64, 2) }),
      _withViaInventory: (_w: unknown, run: () => Promise<void>) => run(),
      openChest: async () => {
        const fresh = ++opens === 2;
        return (bot.currentWindow = {
          containerItems: () => fresh ? [stack(3)] : [],
          items: () => [stack(fresh && correct ? 1 : 4)],
          deposit: async () => { moves++; },
          close: () => { bot.currentWindow = null; closes++; }
        });
      }
    };
    registerContainerTools(factory, () => bot as unknown as Bot);
    const result = call('deposit-to-container', { x: 0, y: 64, z: 2, itemName: 'minecraft:torch', count: 3 });
    if (correct) t.regex(await result, /Deposited 3 torch/);
    else await t.throwsAsync(result, { message: /unconfirmed/ });
    t.deepEqual([moves, opens, closes], [1, 2, 2]);
  });
}

for (const interrupted of [true, false]) {
  test('craft waits for late inventory corrections without replay: ' + interrupted, async t => {
    const { factory, call } = fixture();
    let calls = 0, reads = 0;
    const data = minecraftData('26.4').itemsByName;
    const ingredients = [{name: 'coal', count: 1}, {name: 'stick', count: 1}];
    const recipe = { inShape: [[data.coal.id], [data.stick.id]], result: {id: data.torch.id, count: 4} };
    const bot = {
      version: '26.4', inventory: { items: () => calls && ++reads >= 2 ? [{ name: 'torch', count: 4 }] : ingredients },
      recipesFor: () => [recipe, recipe],
      craft: async () => { calls++; if (interrupted) throw new Error('timeout'); }
    };
    registerCraftingTools(factory, () => bot as unknown as Bot);
    const result = await call('craft-item', { outputItem: 'minecraft:torch' });
    t.regex(result, interrupted ? /Craft interrupted/ : /Successfully crafted/);
    t.is(calls, 1);
  });
}

test('legacy chest readback is restricted to the tested Via plugin route', t => {
  const common = { host: '127.0.0.1', username: 'ViaTest', port: 29567, auth: 'offline' as const,
    version: '1.8.9', backendVersion: '26.4', connectionMode: 'via-plugin' as const };
  const flags = { shop: false, reply: false };
  t.true(evaluateCapabilities({...common, version: '1.20.6'}, null, flags).info.warnings.some(w => w.includes('766')));
  for (const version of ['1.8.9', '1.12.2', '1.16.5']) {
    t.true(evaluateCapabilities({...common, version}, null, flags).info.features.legacyChestReadback);
  }
  t.false(evaluateCapabilities({...common, version: '1.18.2'}, null, flags).info.features.legacyChestReadback);
  t.false(evaluateCapabilities({...common, connectionMode: 'via-proxy'}, null, flags).info.features.legacyChestReadback);
  t.false(evaluateCapabilities({...common, version: '26.2'}, null, flags).info.features.legacyChestReadback);
  t.false(evaluateCapabilities({...common, backendVersion: '26.3'}, null, flags).info.features.legacyChestReadback);
});

test('778: an intermediate cursor snapshot cannot fail or confirm the final transfer', async t => {
  let syncs = 0;
  const screen = {selectedItem: null as object | null};
  const bot = {
    currentWindow: screen,
    _syncWindow: async () => {
      syncs++;
      screen.selectedItem = {count: 3};
      setTimeout(() => { screen.selectedItem = null; }, 25);
    }
  } as unknown as Bot;
  await syncScreen(bot, screen as unknown as NonNullable<Bot['currentWindow']>, () => !screen.selectedItem);
  t.is(syncs, 1);
  t.is(screen.selectedItem, null);
});

test('778: post-click correction never follows a different screen', async t => {
  const screen = {selectedItem: null};
  const bot = {currentWindow: screen, _syncWindow: async () => { bot.currentWindow = {...screen}; }};
  await t.throwsAsync(syncScreen(bot as unknown as Bot, screen as unknown as NonNullable<Bot['currentWindow']>, () => true),
    {message: /Window replaced/});
});
