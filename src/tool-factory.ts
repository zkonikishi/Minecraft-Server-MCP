import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z, ZodError, ZodRawShape, ZodType } from "zod";
import type { ToolCapabilities } from './tool-capabilities.js';
import { BotConnection } from './bot-connection.js';
import { accessDecision, configuredAccessPolicy, type AccessPolicyMode } from './operation-policy.js';

type McpResponse = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
  [key: string]: unknown;
};

type MediaResponse = {
  content: Array<
    { type: 'text'; text: string } |
    { type: 'image'; data: string; mimeType: 'image/png' } |
    { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } }
  >;
  [key: string]: unknown;
};

export class ToolFactory {
  private activeRemote = 0;
  private exclusive = false;
  private readonly accessPolicy: AccessPolicyMode;

  constructor(
    private server: McpServer,
    private connection: BotConnection,
    private capabilities?: ToolCapabilities,
    accessPolicy?: AccessPolicyMode
  ) {
    let configured: AccessPolicyMode = 'legacy';
    try {
      const getConfig = (connection as unknown as { getConfig?: () => { accessPolicy?: AccessPolicyMode } }).getConfig;
      if (typeof getConfig === 'function') configured = configuredAccessPolicy(getConfig.call(connection) ?? {});
    } catch { /* Mocks and partially constructed connections default to legacy. */ }
    this.accessPolicy = accessPolicy ?? configured;
  }

  registerTool(
    name: string,
    description: string,
    schema: Record<string, unknown>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    executor: (args: any) => Promise<McpResponse | MediaResponse>,
    localReceiptOnly?: (args: unknown) => boolean,
    exclusive = false
  ): void {
    const validator = Object.values(schema).every(value => value instanceof ZodType)
      ? z.object(schema as ZodRawShape).passthrough()
      : null;
    const handle = this.server.tool(name, description, schema, async (args: unknown): Promise<McpResponse | MediaResponse> => {
      // Policy denial must precede reconnect, validation side effects and every
      // bot/disk operation. It also covers old schemas or direct handler calls
      // for a tool that is no longer advertised.
      const access = accessDecision(this.accessPolicy, name);
      if (!access.allowed) return this.createErrorResponse(access.reason + ' ' + access.alternative);
      // A local read of a completed/in-flight receipt must never initiate a reconnect.
      const local = localReceiptOnly?.(args);
      if (!local && (this.exclusive || (exclusive && this.activeRemote > 0))) {
        return this.createErrorResponse('Another game operation is running; wait before continuing');
      }
      if (!local) {
        this.activeRemote++;
        if (exclusive) this.exclusive = true;
      }
      try {
        const result = validator?.safeParse(args ?? {});
        if (result && !result.success) return this.createErrorResponse(this.formatZodError(result.error));
        const input = result ? result.data : args;
        if (!local) {
          // Reject incompatible/restricted calls before asking BotConnection to
          // reconnect. Re-check after reconnect because the observed bot may
          // differ from the configured prediction.
          this.capabilities?.check(name, input);
          const check = await this.connection.checkConnectionAndReconnect();
          if (!check.connected) return {
            content: [{ type: "text", text: check.message! }],
            isError: true
          };
          this.capabilities?.check(name, input);
        }
        return await executor(input);
      } catch (error) {
        return this.createErrorResponse(error as Error);
      } finally {
        if (!local) {
          this.activeRemote--;
          if (exclusive) this.exclusive = false;
        }
      }
    });
    this.capabilities?.track(name, handle, schema);
  }

  createResponse(text: string): McpResponse {
    return {
      content: [{ type: "text", text }]
    };
  }

  createImageResponse(png: Buffer, description: string): MediaResponse {
    return { content: [
      { type: 'text', text: description },
      { type: 'image', data: png.toString('base64'), mimeType: 'image/png' }
    ] };
  }

  createErrorResponse(error: Error | string): McpResponse {
    const errorMessage = error instanceof Error ? error.message : error;
    return {
      content: [{ type: "text", text: `Failed: ${errorMessage}` }],
      isError: true
    };
  }

  private formatZodError(error: ZodError): string {
    const details = error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        return `${path}${issue.message}`;
      })
      .join('; ');

    return `Invalid tool arguments: ${details}`;
  }
}
