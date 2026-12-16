import test from 'ava';
import sinon from 'sinon';
import { Vec3 } from 'vec3';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../src/bot-connection.js';
import type { Bot } from '#game-runtime';
import { ToolFactory } from '../src/tool-factory.js';
import { registerDiagnosticTools } from '../src/tools/diagnostic-tools.js';

test('diagnostic tools register full test primitives', t => {
  const server = { tool: sinon.stub() } as unknown as McpServer;
  const connection = { checkConnectionAndReconnect: sinon.stub().resolves({ connected: true }) } as unknown as BotConnection;
  const bot = { entity: { position: new Vec3(0, 0, 0), effects: {} }, entities: {}, game: {}, experience: {} } as unknown as Bot;
  registerDiagnosticTools(new ToolFactory(server, connection), () => bot);
  t.deepEqual((server.tool as sinon.SinonStub).getCalls().map(call => call.args[0]), [
    'get-player-state', 'search-registry', 'list-nearby-entities', 'interact-entity', 'wait-ticks'
  ]);
});

test('UUID-bound use-on rejects replacement during look without clicking the replacement',async t=>{
  const server={tool:sinon.stub()},connection={checkConnectionAndReconnect:sinon.stub().resolves({connected:true})};
  const cow={id:9,uuid:'5fe5bc1f-8fd5-4267-abad-f1387d3480cd',isValid:true,position:new Vec3(1,0,0),height:1,name:'cow'};
  const entities={9:cow},useOn=sinon.spy();
  const bot={entity:{position:new Vec3(0,0,0)},entities,useOn,lookAt:async()=>{entities[9]={...cow};}};
  registerDiagnosticTools(new ToolFactory(server as unknown as McpServer,connection as unknown as BotConnection),()=>bot as unknown as Bot);
  const handler=server.tool.getCalls().find(c=>c.args[0]==='interact-entity')!.args[3];
  const r=await handler({entityId:9,entityUuid:cow.uuid,action:'use-on',maxDistance:3});
  t.true(r.isError);t.false(useOn.called);
});

test('overlapping names and blank selectors do not pick an arbitrary nearby entity',async t=>{
  const server={tool:sinon.stub()},connection={checkConnectionAndReconnect:sinon.stub().resolves({connected:true})};
  const cow={id:1,name:'cow',type:'mob',uuid:'27469e99-e332-44f0-af70-42930963ed6a',position:new Vec3(1,0,0),height:1};
  const peer={...cow,id:3,uuid:'0a84524b-b5fe-44fc-9a53-b4c9e07ba833',type:'player',username:'Guest'};
  const bot={entity:{position:new Vec3(0,0,0)},entities:{1:cow,2:{...cow,id:2},3:peer},useOn:sinon.spy(),lookAt:sinon.stub().resolves()};
  registerDiagnosticTools(new ToolFactory(server as unknown as McpServer,connection as unknown as BotConnection),()=>bot as unknown as Bot);
  const fn=(name:string)=>server.tool.getCalls().find(c=>c.args[0]===name)!.args[3];
  for(const a of [{name:'cow'},{name:'  '},{entityId:99,entityUuid:cow.uuid,name:'cow'}]){
    const r=await fn('interact-entity')({...a,action:'use-on'});t.true(r.isError);
  }
  t.false(bot.useOn.called);t.false(bot.lookAt.called);
  const plain=await fn('list-nearby-entities')({});t.false(plain.content[0].text.includes('uuid='));
  const detailed=await fn('list-nearby-entities')({includeMobUuid:true});t.true(detailed.content[0].text.includes(cow.uuid));t.false(detailed.content[0].text.includes(peer.uuid));
});

test('registry pagination keeps IDs live and detects same-size key changes', async t => {
  const server = {tool: sinon.stub()};
  const connection = {checkConnectionAndReconnect: async () => ({connected:true})};
  const items: Record<string, {id:number}> = {stone_slab:{id:3}, air:{id:1}, stone:{id:2}};
  const bot = {registry:{itemsByName:items, blocksByName:{stone:{id:99}}}, version:'26.4'};
  registerDiagnosticTools(new ToolFactory(server as unknown as McpServer, connection as BotConnection), () => bot as unknown as Bot);
  const search = server.tool.getCalls().find(c => c.args[0] === 'search-registry')!.args[3];
  const page = async (offset = 0, kind = 'item', query = 'Minecraft:STONE') =>
    JSON.parse((await search({kind, query, limit:1, offset})).content[0].text);
  t.deepEqual((await page()).entries, [{name:'stone',id:2}]);
  t.is((await page()).nextOffset, 1);
  t.deepEqual((await page(1)).entries, [{name:'stone_slab',id:3}]);
  t.is((await page(1)).nextOffset, null);
  items.stone.id = 8;
  t.is((await page()).entries[0].id, 8);
  delete items.stone_slab;
  items.end_stone = {id:7};
  t.deepEqual((await page()).entries, [{name:'end_stone',id:7}]);
  t.is((await page(0,'block')).entries[0].id, 99);
  bot.registry.itemsByName = {apple:{id:6}};
  t.is((await page()).total, 0);
  t.is((await page(0,'item','')).entries[0].id, 6);
});

test('entity type filtering precedes distance work and preserves nearest-first order', async t => {
  const server = {tool: sinon.stub()};
  const connection = {checkConnectionAndReconnect: async () => ({connected:true})};
  const distanceTo = sinon.spy((p: Vec3) => p.x);
  const nearby = [9, 1, 4, 100].map((x,id) => ({id, name:id === 2 ? 'sheep' : 'cow', type:'mob', position:new Vec3(x,0,0)}));
  const bot = {entity:{position:{distanceTo}},entities:nearby};
  registerDiagnosticTools(new ToolFactory(server as unknown as McpServer, connection as BotConnection), () => bot as unknown as Bot);
  const list = server.tool.getCalls().find(c => c.args[0] === 'list-nearby-entities')!.args[3];
  const result = await list({type:'COW', maxDistance:9});
  t.is(distanceTo.callCount,3);
  t.deepEqual(result.content[0].text.match(/id=\d+/g), ['id=1','id=0']);
});

test('key diagnostic queries return bounded structuredContent with the same visible facts', async t => {
  const server = { tool: sinon.stub() };
  const connection = { checkConnectionAndReconnect: async () => ({ connected: true }) };
  const bot = {
    username: 'TestBot', health: 20, food: 18, foodSaturation: 5, oxygenLevel: 20,
    experience: { level: 1 }, game: { gameMode: 'survival' }, heldItem: null, version: '26.4',
    entity: { position: new Vec3(1.5, 64, -2.5), effects: { speed: { id: 1, amplifier: 0, duration: 20 } }, onGround: true },
    pathfinder: { goal: null, isMoving: () => false, isMining: () => false, isBuilding: () => false },
    registry: { itemsByName: { stone: { id: 2 } }, blocksByName: {} },
    entities: { 5: { id: 5, name: 'cow', type: 'mob', position: new Vec3(2.5, 64, -2.5), uuid: '5fe5bc1f-8fd5-4267-abad-f1387d3480cd' } }
  };
  registerDiagnosticTools(new ToolFactory(server as unknown as McpServer, connection as BotConnection), () => bot as unknown as Bot);
  const call = (name: string) => server.tool.getCalls().find(entry => entry.args[0] === name)!.args[3];

  const state = await call('get-player-state')({});
  t.deepEqual(state.structuredContent, JSON.parse(state.content[0].text));
  t.deepEqual(state.structuredContent.position, { x: 1.5, y: 64, z: -2.5 });
  t.is(state.structuredContent.connection, undefined);
  t.false(/profilesFolder|accessToken|refreshToken|\bnbt\b/i.test(JSON.stringify(state.structuredContent)));

  const registry = await call('search-registry')({ kind: 'item', query: 'stone', limit: 5, offset: 0 });
  t.deepEqual(registry.structuredContent, JSON.parse(registry.content[0].text));
  t.deepEqual(registry.structuredContent.entries, [{ name: 'stone', id: 2 }]);

  const listed = await call('list-nearby-entities')({ maxDistance: 8, type: 'mob', includeMobUuid: true });
  t.like(listed.structuredContent, { count: 1, maxDistance: 8, type: 'mob' });
  t.deepEqual(listed.structuredContent.entities, [{
    id: 5, name: 'cow', type: 'mob', distance: 1,
    position: { x: 2.5, y: 64, z: -2.5 }, uuid: '5fe5bc1f-8fd5-4267-abad-f1387d3480cd'
  }]);
  const empty = await call('list-nearby-entities')({ type: 'zombie' });
  t.deepEqual(empty.structuredContent.entities, []);
  t.is(empty.structuredContent.count, 0);
});
