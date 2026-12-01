import sinon from 'sinon';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../../src/bot-connection.js';
import { ToolFactory } from '../../src/tool-factory.js';

export function connectedToolFixture() {
  const mockServer = { tool: sinon.stub() };
  const connection = { checkConnectionAndReconnect: async () => ({ connected: true }) };
  const factory = new ToolFactory(mockServer as unknown as McpServer, connection as BotConnection);
  return { mockServer, factory };
}
