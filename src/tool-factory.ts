import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z, ZodError, ZodRawShape, ZodType } from "zod";
import type { ToolCapabilities } from './tool-capabilities.js';
import { BotConnection } from './bot-connection.js';

type McpResponse = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
  [key: string]: unknown;
};

type ImageResponse = {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' }>;
  [key: string]: unknown;
};

export class ToolFactory {
  constructor(
    private server: McpServer,
    private connection: BotConnection,
    private capabilities?: ToolCapabilities
  ) {}

  registerTool(
    name: string,
    description: string,
    schema: Record<string, unknown>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    executor: (args: any) => Promise<McpResponse | ImageResponse>,
    localReceiptOnly?: (args: unknown) => boolean
  ): void {
    const validator = Object.values(schema).every(value => value instanceof ZodType)
      ? z.object(schema as ZodRawShape).passthrough()
      : null;
    const handle = this.server.tool(name, description, schema, async (args: unknown): Promise<McpResponse | ImageResponse> => {
      // A local read of a completed/in-flight receipt must never initiate a reconnect.
      const local = localReceiptOnly?.(args);
      const connectionCheck = local ? {connected:true, message:undefined} : await this.connection.checkConnectionAndReconnect();

      if (!connectionCheck.connected) {
        return {
          content: [{ type: "text", text: connectionCheck.message! }],
          isError: true
        };
      }

      try {
        const result = validator?.safeParse(args ?? {});
        if (result && !result.success) return this.createErrorResponse(this.formatZodError(result.error));
        const input = result ? result.data : args;
        if (!local) this.capabilities?.check(name, input);
        return await executor(input);
      } catch (error) {
        return this.createErrorResponse(error as Error);
      }
    });
    this.capabilities?.track(name, handle, schema);
  }

  createResponse(text: string): McpResponse {
    return {
      content: [{ type: "text", text }]
    };
  }

  createImageResponse(png: Buffer, description: string): ImageResponse {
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
