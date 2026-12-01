import { connectedToolFixture } from './helpers/connected-tool-fixture.js';
import test from 'ava';
import sinon from 'sinon';
import { registerEntityTools } from '../src/tools/entity-tools.js';
import type mineflayer from '#game-runtime';
import { Vec3 } from 'vec3';

test('registerEntityTools registers find-entity tool', (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const findEntityCall = toolCalls.find(call => call.args[0] === 'find-entity');

  t.truthy(findEntityCall);
  t.is(findEntityCall!.args[1], 'Find the nearest entity of a specific type');
});

test('registerEntityTools registers pickup-nearest-item tool', (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const pickupCall = toolCalls.find(call => call.args[0] === 'pickup-nearest-item');

  t.truthy(pickupCall);
  t.is(pickupCall!.args[1], 'Move to the nearest dropped item entity and wait for pickup');
});

test('find-entity returns entity when found', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const mockEntity = {
    name: 'zombie',
    type: 'mob',
    position: new Vec3(5, 64, 8)
  };
  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    nearestEntity: sinon.stub().returns(mockEntity)
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const findEntityCall = toolCalls.find(call => call.args[0] === 'find-entity');
  const executor = findEntityCall!.args[3];

  const result = await executor({ type: 'zombie', maxDistance: 16 });

  t.true(result.content[0].text.includes('zombie'));
  t.true(result.content[0].text.includes('5'));
  t.true(result.content[0].text.includes('64'));
  t.true(result.content[0].text.includes('8'));
});

test('find-entity returns not found when entity too far', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockEntity = {
    name: 'zombie',
    type: 'mob',
    position: new Vec3(100, 64, 100)
  };
  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    nearestEntity: sinon.stub().returns(mockEntity)
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const findEntityCall = toolCalls.find(call => call.args[0] === 'find-entity');
  const executor = findEntityCall!.args[3];

  const result = await executor({ type: 'zombie', maxDistance: 16 });

  t.true(result.content[0].text.includes('No zombie found within 16 blocks'));
});

test('find-entity returns not found when no entity exists', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    nearestEntity: sinon.stub().returns(null)
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const findEntityCall = toolCalls.find(call => call.args[0] === 'find-entity');
  const executor = findEntityCall!.args[3];

  const result = await executor({ type: 'zombie', maxDistance: 16 });

  t.true(result.content[0].text.includes('No zombie found'));
});

test('find-entity handles player type', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockEntity = {
    username: 'TestPlayer',
    type: 'player',
    position: new Vec3(5, 64, 5)
  };
  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    nearestEntity: sinon.stub().returns(mockEntity)
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const findEntityCall = toolCalls.find(call => call.args[0] === 'find-entity');
  const executor = findEntityCall!.args[3];

  const result = await executor({ type: 'player', maxDistance: 16 });

  t.true(result.content[0].text.includes('TestPlayer'));
});

test('find-entity searches any entity when type not specified', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockEntity = {
    name: 'cow',
    type: 'mob',
    position: new Vec3(5, 64, 5)
  };
  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    nearestEntity: sinon.stub().returns(mockEntity)
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const findEntityCall = toolCalls.find(call => call.args[0] === 'find-entity');
  const executor = findEntityCall!.args[3];

  const result = await executor({ maxDistance: 16 });

  t.true(result.content[0].text.includes('cow'));
});

test('pickup-nearest-item returns not found when no dropped item exists', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    nearestEntity: sinon.stub().returns(null)
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const pickupCall = toolCalls.find(call => call.args[0] === 'pickup-nearest-item');
  const executor = pickupCall!.args[3];

  const result = await executor({ maxDistance: 16 });

  t.true(result.content[0].text.includes('No dropped item found within 16 blocks'));
});

test('pickup-nearest-item moves to dropped item and reports pickup count increase', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  let inventoryCalls = 0;
  const gotoStub = sinon.stub().callsFake(async () => {
    inventoryCalls = 1;
  });
  const droppedItem = {
    name: 'item',
    type: 'object',
    position: new Vec3(2, 64, 3)
  };
  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    inventory: {
      items: () => inventoryCalls === 0 ? [] : [{ name: 'iron_sword', count: 1 }]
    },
    nearestEntity: sinon.stub().returns(droppedItem),
    pathfinder: {
      goto: gotoStub,
      stop: sinon.stub()
    }
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const pickupCall = toolCalls.find(call => call.args[0] === 'pickup-nearest-item');
  const executor = pickupCall!.args[3];

  const result = await executor({ maxDistance: 16, waitMs: 0, timeoutMs: 1000 });

  t.true(gotoStub.calledOnce);
  t.true(result.content[0].text.includes('Picked up 1 item(s)'));
});

test('pickup-nearest-item reports when inventory count does not increase', async (t) => {
  const { mockServer, factory } = connectedToolFixture();

  const droppedItem = {
    name: 'item',
    type: 'object',
    position: new Vec3(2, 64, 3)
  };
  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    inventory: {
      items: () => []
    },
    nearestEntity: sinon.stub().returns(droppedItem),
    pathfinder: {
      goto: sinon.stub().resolves(),
      stop: sinon.stub()
    }
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerEntityTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const pickupCall = toolCalls.find(call => call.args[0] === 'pickup-nearest-item');
  const executor = pickupCall!.args[3];

  const result = await executor({ maxDistance: 16, waitMs: 0, timeoutMs: 1000 });

  t.true(result.content[0].text.includes('inventory count did not increase'));
});
