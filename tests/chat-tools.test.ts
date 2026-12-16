import { EventEmitter } from 'node:events';
import { connectedToolFixture } from './helpers/connected-tool-fixture.js';
import test from 'ava';
import sinon from 'sinon';
import { registerChatTools } from '../src/tools/chat-tools.js';
import { ToolFactory } from '../src/tool-factory.js';
import { MessageStore } from '../src/message-store.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../src/bot-connection.js';
import type mineflayer from '#game-runtime';

test('registerChatTools registers send-chat tool', (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;
  const messageStore = new MessageStore();

  registerChatTools(factory, getBot, messageStore);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const sendChatCall = toolCalls.find(call => call.args[0] === 'send-chat');

  t.truthy(sendChatCall);
  t.is(sendChatCall!.args[1], 'Send a chat message in-game');
});

test('registerChatTools registers read-chat tool', (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;
  const messageStore = new MessageStore();

  registerChatTools(factory, getBot, messageStore);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const readChatCall = toolCalls.find(call => call.args[0] === 'read-chat');

  t.truthy(readChatCall);
  t.is(readChatCall!.args[1], 'Get recent chat messages from players');
});

test('send-chat calls bot.chat with message', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {
    chat: sinon.stub()
  } as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;
  const messageStore = new MessageStore();

  registerChatTools(factory, getBot, messageStore);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const sendChatCall = toolCalls.find(call => call.args[0] === 'send-chat');
  const executor = sendChatCall!.args[3];

  const result = await executor({ message: 'Hello world' });

  t.true((mockBot.chat as sinon.SinonStub).calledOnceWith('Hello world'));
  t.true(result.content[0].text.includes('Hello world'));
});

test('read-chat returns no messages when empty', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;
  const messageStore = new MessageStore();

  registerChatTools(factory, getBot, messageStore);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const readChatCall = toolCalls.find(call => call.args[0] === 'read-chat');
  const executor = readChatCall!.args[3];

  const result = await executor({});

  t.true(result.content[0].text.includes('No chat messages found'));
});

test('read-chat returns formatted messages', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;
  const messageStore = new MessageStore();

  messageStore.addMessage('player1', 'Hello');
  messageStore.addMessage('player2', 'Hi there');

  registerChatTools(factory, getBot, messageStore);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const readChatCall = toolCalls.find(call => call.args[0] === 'read-chat');
  const executor = readChatCall!.args[3];

  const result = await executor({ count: 10 });

  t.true(result.content[0].text.includes('player1'));
  t.true(result.content[0].text.includes('Hello'));
  t.true(result.content[0].text.includes('player2'));
  t.true(result.content[0].text.includes('Hi there'));
  t.true(result.content[0].text.includes('2 chat message'));
});

test('read-chat respects count parameter', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;
  const messageStore = new MessageStore();

  for (let i = 0; i < 20; i++) {
    messageStore.addMessage(`player${i}`, `Message ${i}`);
  }

  registerChatTools(factory, getBot, messageStore);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const readChatCall = toolCalls.find(call => call.args[0] === 'read-chat');
  const executor = readChatCall!.args[3];

  const result = await executor({ count: 5 });

  t.true(result.content[0].text.includes('5 chat message'));
});

test('read-chat limits count to max messages', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;
  const messageStore = new MessageStore();

  for (let i = 0; i < 10; i++) {
    messageStore.addMessage(`player${i}`, `Message ${i}`);
  }

  registerChatTools(factory, getBot, messageStore);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const readChatCall = toolCalls.find(call => call.args[0] === 'read-chat');
  const executor = readChatCall!.args[3];

  const result = await executor({ count: 200 });

  t.true(result.content[0].text.includes('10 chat message'));
});

test('run-command-and-wait collects a complete multiline response', async (t) => {
  const mockServer = { tool: sinon.stub() } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const wire = Object.assign(new EventEmitter(), {state:'play'});
  const mockBot = Object.assign(new EventEmitter(), {_client:wire, chat:sinon.stub()});
  const messageStore = new MessageStore();
  registerChatTools(factory, () => mockBot as unknown as mineflayer.Bot, messageStore);

  const call = (mockServer.tool as sinon.SinonStub).getCalls().find(entry => entry.args[0] === 'run-command-and-wait');
  const executor = call!.args[3];
  setTimeout(() => messageStore.addMessage('server', 'status line one'), 20);
  setTimeout(() => messageStore.addMessage('server', 'status line two'), 100);

  const result = await executor({ command: '/zapptest status', timeoutMs: 1000 });
  t.true((mockBot.chat as sinon.SinonStub).calledOnceWith('/zapptest status'));
  t.is(mockBot.listenerCount('end'), 0);
  t.is(wire.listenerCount('start_configuration'), 0);
  t.true(result.content[0].text.includes('status line one'));
  t.true(result.content[0].text.includes('status line two'));
});

test('only observation.finish reads a receipt without the connection/reconnect gate',async t=>{
  const mock={tool:sinon.stub()}, check=sinon.stub().resolves({connected:false,message:'offline'});
  const factory=new ToolFactory(mock as unknown as McpServer,{checkConnectionAndReconnect:check} as unknown as BotConnection);
  const noBot=()=>{throw new Error('unexpected game access');};
  registerChatTools(factory,noBot,new MessageStore(),()=>null);
  const call=(name:string,args:unknown)=>mock.tool.getCalls().find(c=>c.args[0]===name)!.args[3](args);
  const query={observation:{op:'finish',cursor:'efd947b7-591b-4a56-8690-c5ba47a54766'}};
  const res=await call('read-chat',query);
  t.is(JSON.parse(res.content[0].text).status,'incomplete'); t.false(check.called);
  t.true((await call('read-chat',{})).isError);
  t.true((await call('read-chat',{observation:{op:'open',text:'old',durationMs:500}})).isError);
  t.true((await call('send-chat',{...query,message:'test'})).isError);
  t.is(check.callCount,3);
});

test('restricted access denies chat, commands and observation before bot access or reconnect', async t => {
  const mockServer = { tool: sinon.stub() } as unknown as McpServer;
  const check = sinon.stub().resolves({ connected: true });
  const connection = {
    checkConnectionAndReconnect: check,
    getBot: () => { throw new Error('restricted path must not read the bot'); },
    getConfig: () => ({ accessPolicy: 'restricted' })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, connection);
  const chat = sinon.stub();
  registerChatTools(factory, () => ({ chat }) as unknown as mineflayer.Bot, new MessageStore());
  const call = (name: string, args: unknown) =>
    (mockServer.tool as sinon.SinonStub).getCalls().find(entry => entry.args[0] === name)!.args[3](args);

  for (const [name, args] of [
    ['send-chat', { message: '/op Bot' }],
    ['run-command-and-wait', { command: 'op Bot', timeoutMs: 200 }],
    ['read-chat', {}],
    ['read-chat', { observation: { op: 'open', text: 'old', durationMs: 500 } }],
  ] as const) {
    const response = await call(name, args);
    t.true(response.isError, name);
    t.regex(response.content[0].text, /Restricted access policy/, name);
  }
  t.false(chat.called);
  t.false(check.called);
});
