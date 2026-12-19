import { connectedToolFixture } from './helpers/connected-tool-fixture.js';
import test from 'ava';
import sinon from 'sinon';
import { registerInventoryTools } from '../src/tools/inventory-tools.js';
import type mineflayer from '#game-runtime';

test('registerInventoryTools registers list-inventory tool', (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const listInventoryCall = toolCalls.find(call => call.args[0] === 'list-inventory');

  t.truthy(listInventoryCall);
  t.is(listInventoryCall!.args[1], 'List all items in the bot\'s inventory');
});

test('registerInventoryTools registers equip-item tool', (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const equipItemCall = toolCalls.find(call => call.args[0] === 'equip-item');

  t.truthy(equipItemCall);
  t.is(equipItemCall!.args[1], 'Equip a specific item');
});

test('registerInventoryTools registers interaction inventory tools', (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerInventoryTools(factory, getBot);

  const toolNames = mockServer.tool.getCalls().map(call => call.args[0]);

  t.true(toolNames.includes('set-quickbar-slot'));
  t.true(toolNames.includes('drop-item'));
  t.true(toolNames.includes('drop-selected-item'));
});

test('list-inventory returns empty when no items', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const mockBot = {
    inventory: {
      items: () => []
    }
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const listInventoryCall = toolCalls.find(call => call.args[0] === 'list-inventory');
  const executor = listInventoryCall!.args[3];

  const result = await executor({});

  t.true(result.content[0].text.includes('empty'));
  t.deepEqual(result.structuredContent, { items: [], count: 0 });
});

test('list-inventory returns items with counts', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const mockBot = {
    inventory: {
      items: () => [
        { name: 'diamond_pickaxe', count: 1, slot: 0 },
        { name: 'cobblestone', count: 64, slot: 1 }
      ]
    }
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const listInventoryCall = toolCalls.find(call => call.args[0] === 'list-inventory');
  const executor = listInventoryCall!.args[3];

  const result = await executor({});

  t.true(result.content[0].text.includes('diamond_pickaxe'));
  t.true(result.content[0].text.includes('cobblestone'));
  t.true(result.content[0].text.includes('64'));
  t.deepEqual(result.structuredContent, {
    items: [
      { name: 'diamond_pickaxe', count: 1, slot: 0 },
      { name: 'cobblestone', count: 64, slot: 1 }
    ],
    count: 2
  });
});

test('find-item returns structured found and not-found results', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const items = [{ name: 'torch', count: 7, slot: 4 }];
  const getBot = () => ({ inventory: { items: () => items } }) as unknown as mineflayer.Bot;
  registerInventoryTools(factory, getBot);
  const find = (mockServer.tool as sinon.SinonStub).getCalls().find(call => call.args[0] === 'find-item')!.args[3];
  const found = await find({ nameOrType: 'torch' });
  t.deepEqual(found.structuredContent, { found: true, query: 'torch', item: { name: 'torch', count: 7, slot: 4 } });
  t.true(found.content[0].text.includes('Found 7 torch'));
  const missing = await find({ nameOrType: 'diamond' });
  t.deepEqual(missing.structuredContent, { found: false, query: 'diamond', item: null });
  t.true(missing.content[0].text.includes("Couldn't find"));
});

test('equip-item calls bot.equip', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const equipStub = sinon.stub().resolves();
  const mockBot = {
    inventory: {
      items: () => [
        { name: 'diamond_sword', type: 1 }
      ]
    },
    equip: equipStub
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const equipItemCall = toolCalls.find(call => call.args[0] === 'equip-item');
  const executor = equipItemCall!.args[3];

  const result = await executor({ itemName: 'diamond_sword', destination: 'hand' });

  t.true(equipStub.calledOnce);
  t.true(result.content[0].text.includes('Equipped'));
  t.true(result.content[0].text.includes('diamond_sword'));
});

test('equip-item returns message when item not found', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const mockBot = {
    inventory: {
      items: () => []
    }
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const equipItemCall = toolCalls.find(call => call.args[0] === 'equip-item');
  const executor = equipItemCall!.args[3];

  const result = await executor({ itemName: 'diamond_sword', destination: 'hand' });

  t.true(result.content[0].text.includes('Couldn\'t find'));
});

test('set-quickbar-slot calls bot.setQuickBarSlot', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const setQuickBarSlotStub = sinon.stub();
  const mockBot = {
    setQuickBarSlot: setQuickBarSlotStub
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const setSlotCall = toolCalls.find(call => call.args[0] === 'set-quickbar-slot');
  const executor = setSlotCall!.args[3];

  const result = await executor({ slot: 2 });

  t.true(setQuickBarSlotStub.calledOnceWith(2));
  t.true(result.content[0].text.includes('Selected hotbar slot 2'));
});

test('drop-item drops the full matching stack', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const item = { name: 'iron_sword', type: 267, count: 1 };
  const tossStackStub = sinon.stub().resolves();
  const mockBot = {
    inventory: {
      items: () => [item]
    },
    tossStack: tossStackStub
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const dropItemCall = toolCalls.find(call => call.args[0] === 'drop-item');
  const executor = dropItemCall!.args[3];

  const result = await executor({ itemName: 'iron_sword' });

  t.true(tossStackStub.calledOnceWith(item));
  t.true(result.content[0].text.includes('Dropped 1 iron_sword'));
});

test('drop-item drops a partial matching stack', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const tossStub = sinon.stub().resolves();
  const mockBot = {
    inventory: {
      items: () => [
        { name: 'cobblestone', type: 4, count: 64 }
      ]
    },
    toss: tossStub
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const dropItemCall = toolCalls.find(call => call.args[0] === 'drop-item');
  const executor = dropItemCall!.args[3];

  const result = await executor({ itemName: 'cobblestone', count: 3 });

  t.true(tossStub.calledOnceWith(4, null, 3));
  t.true(result.content[0].text.includes('Dropped 3 cobblestone'));
});

test('drop-selected-item drops the held item', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const heldItem = { name: 'diamond_sword', type: 276, count: 1 };
  const tossStackStub = sinon.stub().resolves();
  const mockBot = {
    heldItem,
    tossStack: tossStackStub
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerInventoryTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const dropSelectedCall = toolCalls.find(call => call.args[0] === 'drop-selected-item');
  const executor = dropSelectedCall!.args[3];

  const result = await executor({});

  t.true(tossStackStub.calledOnceWith(heldItem));
  t.true(result.content[0].text.includes('Dropped 1 held diamond_sword'));
});
