import {uiLanguage,toolLabel,errorHint,type Language} from './localization.js';
import {target} from './version-rules.js';
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z, ZodError, ZodRawShape, ZodType } from "zod";
import type { ToolCapabilities } from './tool-capabilities.js';
import { BotConnection } from './bot-connection.js';
import { ActionCoordinator, type ActiveAction, type HeldAction } from './action-coordinator.js';
import { accessDecision, configuredAccessPolicy, type AccessPolicyMode } from './operation-policy.js';
import { ToolCallError, toolErrorReceipt } from './tool-errors.js';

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

export interface ToolCallContext {
  /**
   * Keep this call's action permit after returning a background job receipt.
   * The returned lease must be released when the job ends, is cancelled, or
   * its bot session becomes invalid.
   */
  retainAction(): HeldAction;
}

// Runtime schemas vary by tool; individual handlers declare their own input types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolExecutor = (args: any, context?: ToolCallContext) => Promise<McpResponse | MediaResponse>;

export class ToolFactory {
  readonly language:Language;
  private readonly coordinator = new ActionCoordinator();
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
    this.language='en-US';
    try{
      const config=connection.getConfig?.();
      if(config&&(config.language||config.locale||config.host))this.language=uiLanguage(config);
    }catch{/* Unit fixtures may have no connection. */}
  }

  target() {
    const config=this.connection.getConfig?.();
    if(!config)return;
    return target(config,this.connection.isConnected?.()?this.connection.getBot()?.version:undefined);
  }

  private session(): object {
    try {
      const getBot = (this.connection as unknown as { getBot?: () => unknown }).getBot;
      const bot = typeof getBot === 'function' ? getBot.call(this.connection) : null;
      return bot && (typeof bot === 'object' || typeof bot === 'function') ? bot as object : this.connection;
    } catch {
      return this.connection;
    }
  }

  /** Diagnostics/tests: names holding permits for the current bot session. */
  activeActions(): string[] {
    return this.coordinator.activeNames(this.session());
  }

  registerTool(
    name: string,
    description: string,
    schema: Record<string, unknown>,
    executor: ToolExecutor,
    localReceiptOnly?: (args: unknown) => boolean,
    exclusive = false
  ): void {
    const validator = Object.values(schema).every(value => value instanceof ZodType)
      ? z.object(schema as ZodRawShape).passthrough()
      : null;
    const title=toolLabel(this.language,name);
    const handle = this.server.tool(name, title&&this.language!=='en-US'?title+' · '+description:description, schema, async (args: unknown): Promise<McpResponse | MediaResponse> => {
      // Policy denial must precede reconnect, validation side effects and every
      // bot/disk operation. It also covers old schemas or direct handler calls
      // for a tool that is no longer advertised.
      const access = accessDecision(this.accessPolicy, name);
      if (!access.allowed) return this.createErrorResponse(
        access.reason + ' ' + access.alternative, toolErrorReceipt('policy_denied', name)
      );
      // A local read of a completed/in-flight receipt must never initiate a reconnect.
      const local = localReceiptOnly?.(args);
      const metadata = access.metadata;
      let lock = metadata?.lock ?? (exclusive ? 'exclusive' : 'shared');
      // Preserve callers that still pass the legacy explicit flag, without
      // duplicating the catalog in ToolFactory.
      if (exclusive && lock !== 'bypass') lock = 'exclusive';
      let permit: ActiveAction | undefined;
      if (!local && lock !== 'bypass') {
        const acquired = this.coordinator.acquire(this.session(), name, lock === 'exclusive');
        if (!acquired.ok) return this.createErrorResponse(
          'Action busy: another game operation is running; wait before continuing', toolErrorReceipt('busy', name)
        );
        permit = acquired.action;
      }
      let retained = false;
      let completed = false;
      try {
        const result = validator?.safeParse(args ?? {});
        if (result && !result.success) return this.createErrorResponse(
          this.formatZodError(result.error), toolErrorReceipt('invalid_arguments', name)
        );
        const input = result ? result.data : args;
        if (!local) {
          // Reject incompatible/restricted calls before asking BotConnection to
          // reconnect. Re-check after reconnect because the observed bot may
          // differ from the configured prediction.
          this.capabilities?.check(name, input);
          const check = await this.connection.checkConnectionAndReconnect();
          if (!check.connected) return {
            content: [{ type: "text", text: this.language==='en-US'?check.message!:errorHint(this.language,'not_connected')+' '+check.message }],
            isError: true,
            structuredContent: toolErrorReceipt('not_connected', name)
          };
          if (permit) {
            const next = this.session();
            if (next !== permit.session && !this.coordinator.rebind(permit, next)) {
              return this.createErrorResponse(
                'Action busy: another game operation is running; wait before continuing', toolErrorReceipt('busy', name)
              );
            }
          }
          this.capabilities?.check(name, input);
        }
        const context: ToolCallContext = {
          retainAction: () => {
            if (!permit) throw new Error('Only a remote tool call can retain an action permit');
            if (retained) throw new Error('This action permit is already retained');
            retained = true;
            return {
              id: permit.id, name: permit.name,
              release: () => this.coordinator.release(permit)
            };
          }
        };
        const response = await executor(input, context);
        completed = true;
        return response;
      } catch (error) {
        return this.createErrorResponse(
          error as Error,
          toolErrorReceipt(error instanceof ToolCallError ? error.code : 'execution_failed', name)
        );
      } finally {
        // A retained background job owns its permit until the job calls
        // release(). If startup threw after retaining, never leak the lock.
        if (permit && (!retained || !completed)) this.coordinator.release(permit);
      }
    });
    this.capabilities?.track(name, handle, schema);
  }

  createResponse(text: string): McpResponse {
    return {
      content: [{ type: "text", text }]
    };
  }

  createStructuredResponse(text: string, structuredContent: Record<string, unknown>): McpResponse {
    return { ...this.createResponse(text), structuredContent };
  }

  createImageResponse(png: Buffer, description: string): MediaResponse {
    return { content: [
      { type: 'text', text: description },
      { type: 'image', data: png.toString('base64'), mimeType: 'image/png' }
    ] };
  }

  createErrorResponse(error: Error | string, structuredContent?: Record<string, unknown>): McpResponse {
    const errorMessage = error instanceof Error ? error.message : error;
    const hint=errorHint(this.language,structuredContent?.code);
    return {
      content: [{ type: "text", text: this.language==='en-US'?'Failed: '+errorMessage:hint+' '+errorMessage }],
      isError: true,
      structuredContent: structuredContent ?? toolErrorReceipt('execution_failed')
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
