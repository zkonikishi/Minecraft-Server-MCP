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
