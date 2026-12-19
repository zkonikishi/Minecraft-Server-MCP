import test from 'ava';
import sinon from 'sinon';
import { ToolFactory } from '../src/tool-factory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../src/bot-connection.js';
import type { ToolCapabilities } from '../src/tool-capabilities.js';
import { ToolCallError } from '../src/tool-errors.js';
import { z } from 'zod';

test('createResponse returns proper MCP response format', (t) => {
  const mockServer = {} as McpServer;
  const mockConnection = {} as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  
  const response = factory.createResponse('Test message');
  
  t.deepEqual(response, {
    content: [{ type: 'text', text: 'Test message' }]
  });
});

test('createResponse handles empty string', (t) => {
  const mockServer = {} as McpServer;
  const mockConnection = {} as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  
  const response = factory.createResponse('');
  
  t.deepEqual(response, {
    content: [{ type: 'text', text: '' }]
  });
});

test('createErrorResponse with Error object', (t) => {
  const mockServer = {} as McpServer;
  const mockConnection = {} as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  
  const error = new Error('Connection timeout');
  const response = factory.createErrorResponse(error);
  
  t.deepEqual(response, {
    content: [{ type: 'text', text: 'Failed: Connection timeout' }],
    isError: true,
    structuredContent: { status: 'error', code: 'execution_failed' }
  });
});

test('createErrorResponse with string', (t) => {
  const mockServer = {} as McpServer;
  const mockConnection = {} as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  
  const response = factory.createErrorResponse('Invalid argument');
  
  t.deepEqual(response, {
    content: [{ type: 'text', text: 'Failed: Invalid argument' }],
    isError: true,
    structuredContent: { status: 'error', code: 'execution_failed' }
  });
});

test('createErrorResponse includes isError flag', (t) => {
  const mockServer = {} as McpServer;
  const mockConnection = {} as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  
  const response = factory.createErrorResponse('Error occurred');
  
  t.true(response.isError === true);
});

test('structured responses preserve text, media and optional error metadata', (t) => {
  const factory = new ToolFactory({} as McpServer, {} as BotConnection);
  const success = factory.createStructuredResponse('plain text', { ok: true, count: 2 });
  t.deepEqual(success, { content: [{ type: 'text', text: 'plain text' }], structuredContent: { ok: true, count: 2 } });
  const failure = factory.createErrorResponse('stale', { status: 'refused', code: 'stale_reference' });
  t.deepEqual(failure, {
    content: [{ type: 'text', text: 'Failed: stale' }], isError: true,
    structuredContent: { status: 'refused', code: 'stale_reference' }
  });
  t.deepEqual(factory.createErrorResponse('plain failure'), {
    content: [{ type: 'text', text: 'Failed: plain failure' }], isError: true,
    structuredContent: { status: 'error', code: 'execution_failed' }
  });
  const image = factory.createImageResponse(Buffer.from([1, 2, 3]), 'media');
  t.is(image.content[1].type, 'image');
  t.false('structuredContent' in image);
});

test('registerTool calls server.tool with correct parameters', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  
  const factory = new ToolFactory(mockServer, mockConnection);
  const schema = { type: 'object', properties: {} };
  const executor = sinon.stub().resolves({ content: [{ type: 'text', text: 'Success' }] });
  
  factory.registerTool('test_tool', 'A test tool', schema, executor);
  
  t.true((mockServer.tool as sinon.SinonStub).calledOnce);
  t.is((mockServer.tool as sinon.SinonStub).firstCall.args[0], 'test_tool');
  t.is((mockServer.tool as sinon.SinonStub).firstCall.args[1], 'A test tool');
  t.is((mockServer.tool as sinon.SinonStub).firstCall.args[2], schema);
});

test('registerTool executor checks connection before executing', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  
  const factory = new ToolFactory(mockServer, mockConnection);
  const executor = sinon.stub().resolves({ content: [{ type: 'text', text: 'Success' }] });
  
  factory.registerTool('test_tool', 'A test tool', {}, executor);
  
  const registeredExecutor = (mockServer.tool as sinon.SinonStub).firstCall.args[3];
  await registeredExecutor({ arg: 'value' });
  
  t.true((mockConnection.checkConnectionAndReconnect as sinon.SinonStub).calledOnce);
});

test('registerTool executor returns error when not connected', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ 
      connected: false, 
      message: 'Bot is not connected' 
    })
  } as unknown as BotConnection;
  
  const factory = new ToolFactory(mockServer, mockConnection);
  const executor = sinon.stub().resolves({ content: [{ type: 'text', text: 'Success' }] });
  
  factory.registerTool('test_tool', 'A test tool', {}, executor);
  
  const registeredExecutor = (mockServer.tool as sinon.SinonStub).firstCall.args[3];
  const response = await registeredExecutor({ arg: 'value' });
  
  t.deepEqual(response, {
    content: [{ type: 'text', text: 'Bot is not connected' }],
    isError: true,
    structuredContent: { status: 'error', code: 'not_connected', tool: 'test_tool' }
  });
  t.true((executor as sinon.SinonStub).notCalled);
});

test('registerTool executor calls executor when connected', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  
  const factory = new ToolFactory(mockServer, mockConnection);
  const executor = sinon.stub().resolves({ content: [{ type: 'text', text: 'Success' }] });
  
  factory.registerTool('test_tool', 'A test tool', {}, executor);
  
  const registeredExecutor = (mockServer.tool as sinon.SinonStub).firstCall.args[3];
  const args = { arg: 'value' };
  await registeredExecutor(args);
  
  t.true((executor as sinon.SinonStub).calledOnceWith(args));
});

test('registerTool executor returns executor result when successful', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  
  const factory = new ToolFactory(mockServer, mockConnection);
  const expectedResponse = { content: [{ type: 'text', text: 'Tool executed' }] };
  const executor = sinon.stub().resolves(expectedResponse);
  
  factory.registerTool('test_tool', 'A test tool', {}, executor);
  
  const registeredExecutor = (mockServer.tool as sinon.SinonStub).firstCall.args[3];
  const response = await registeredExecutor({ arg: 'value' });
  
  t.deepEqual(response, expectedResponse);
});

test('registerTool executor catches and returns error response on exception', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  
  const factory = new ToolFactory(mockServer, mockConnection);
  const error = new Error('Execution failed');
  const executor = sinon.stub().rejects(error);
  
  factory.registerTool('test_tool', 'A test tool', {}, executor);
  
  const registeredExecutor = (mockServer.tool as sinon.SinonStub).firstCall.args[3];
  const response = await registeredExecutor({ arg: 'value' });
  
  t.deepEqual(response, {
    content: [{ type: 'text', text: 'Failed: Execution failed' }],
    isError: true,
    structuredContent: { status: 'error', code: 'execution_failed', tool: 'test_tool' }
  });
});

function registeredExecutor(server: McpServer, name: string) {
  const call = (server.tool as sinon.SinonStub).getCalls().find(entry => entry.args[0] === name);
  if (!call) throw new Error(`tool not registered: ${name}`);
  return call.args[3] as (args: unknown) => Promise<{
    content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown>;
  }>;
}

test('restricted policy rejects chat and local writes before reconnect, executor or disk effects', async t => {
  const server = { tool: sinon.stub() } as unknown as McpServer;
  const connection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true }),
    getConfig: () => ({ accessPolicy: 'restricted' })
  } as unknown as BotConnection;
  const factory = new ToolFactory(server, connection);
  const chat = sinon.stub().resolves({ content: [{ type: 'text', text: 'sent' }] });
  const queue = sinon.stub().resolves({ content: [{ type: 'text', text: 'queued' }] });
  factory.registerTool('send-chat', 'chat', {}, chat);
  factory.registerTool('queue-engineering-plan', 'queue', {}, queue, () => true);

  const sent = await registeredExecutor(server, 'send-chat')({ message: '/op Bot' });
  const queued = await registeredExecutor(server, 'queue-engineering-plan')({});
  t.true(sent.isError);
  t.regex(sent.content[0].text, /Restricted access policy denies 'send-chat'/);
  t.deepEqual(sent.structuredContent, { status: 'error', code: 'policy_denied', tool: 'send-chat' });
  t.true(queued.isError);
  t.regex(queued.content[0].text, /Restricted access policy denies 'queue-engineering-plan'/);
  t.deepEqual(queued.structuredContent, { status: 'error', code: 'policy_denied', tool: 'queue-engineering-plan' });
  t.false((connection.checkConnectionAndReconnect as sinon.SinonStub).called);
  t.false(chat.called);
  t.false(queue.called);
  t.deepEqual(factory.activeActions(), []);
});

test('restricted policy rejects unknown tools and still allows an explicit side-effect-free read', async t => {
  const server = { tool: sinon.stub() } as unknown as McpServer;
  const connection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true }),
    getConfig: () => ({ accessPolicy: 'restricted' })
  } as unknown as BotConnection;
  const factory = new ToolFactory(server, connection);
  const unknown = sinon.stub().resolves({ content: [{ type: 'text', text: 'unknown' }] });
  const read = sinon.stub().resolves({ content: [{ type: 'text', text: 'read' }] });
  factory.registerTool('new-side-effect-tool', 'unknown', {}, unknown);
  factory.registerTool('get-position', 'read', {}, read);

  const denied = await registeredExecutor(server, 'new-side-effect-tool')({});
  t.true(denied.isError);
  t.regex(denied.content[0].text, /unclassified tool/);
  t.false(unknown.called);
  t.false((connection.checkConnectionAndReconnect as sinon.SinonStub).called);

  const allowed = await registeredExecutor(server, 'get-position')({});
  t.falsy(allowed.isError);
  t.true(read.calledOnce);
  t.true((connection.checkConnectionAndReconnect as sinon.SinonStub).calledOnce);
});

test('legacy policy keeps unknown tools usable and capability denial happens before reconnect', async t => {
  const server = { tool: sinon.stub() } as unknown as McpServer;
  const connection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const capabilities = {
    check: sinon.stub().throws(new ToolCallError('blocked by protocol capability', 'capability_denied')),
    track: sinon.stub()
  } as unknown as ToolCapabilities;
  const factory = new ToolFactory(server, connection, capabilities);
  const blocked = sinon.stub().resolves({ content: [{ type: 'text', text: 'digged' }] });
  factory.registerTool('dig-block', 'blocked', {}, blocked);

  const response = await registeredExecutor(server, 'dig-block')({});
  t.true(response.isError);
  t.regex(response.content[0].text, /blocked by protocol capability/);
  t.deepEqual(response.structuredContent, { status: 'error', code: 'capability_denied', tool: 'dig-block' });
  t.false(blocked.called);
  t.false((connection.checkConnectionAndReconnect as sinon.SinonStub).called);

  const legacyServer = { tool: sinon.stub() } as unknown as McpServer;
  const legacyConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const legacyFactory = new ToolFactory(legacyServer, legacyConnection);
  const unknown = sinon.stub().resolves({ content: [{ type: 'text', text: 'legacy' }] });
  legacyFactory.registerTool('custom-legacy-tool', 'custom', {}, unknown);
  const allowed = await registeredExecutor(legacyServer, 'custom-legacy-tool')({});
  t.falsy(allowed.isError);
  t.true(unknown.calledOnce);
});

test('invalid arguments and tool-thrown domain errors keep stable structured codes without side effects', async t => {
  const server = { tool: sinon.stub() } as unknown as McpServer;
  const connection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(server, connection);
  const executor = sinon.stub().resolves({ content: [{ type: 'text', text: 'ok' }] });
  factory.registerTool('dig-block', 'dig', { count: z.number().int().min(1) }, executor);

  const invalid = await registeredExecutor(server, 'dig-block')({ count: 0 });
  t.true(invalid.isError);
  t.regex(invalid.content[0].text, /Invalid tool arguments/);
  t.deepEqual(invalid.structuredContent, { status: 'error', code: 'invalid_arguments', tool: 'dig-block' });
  t.false(executor.called);
  t.false((connection.checkConnectionAndReconnect as sinon.SinonStub).called);

  const domainServer = { tool: sinon.stub() } as unknown as McpServer;
  const domainFactory = new ToolFactory(domainServer, {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection);
  domainFactory.registerTool('dig-block', 'dig', {}, async () => {
    throw new ToolCallError('Chest transfer unconfirmed; inspect both inventories before retrying', 'unconfirmed');
  });
  const uncertain = await registeredExecutor(domainServer, 'dig-block')({});
  t.true(uncertain.isError);
  t.regex(uncertain.content[0].text, /Chest transfer unconfirmed/);
  t.deepEqual(uncertain.structuredContent, { status: 'error', code: 'unconfirmed', tool: 'dig-block' });
});
