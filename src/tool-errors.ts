/** Stable machine-readable codes for errors emitted by the MCP tool boundary. */
export const TOOL_ERROR_CODES = [
  'policy_denied', 'busy', 'invalid_arguments', 'capability_denied', 'not_connected',
  'execution_failed', 'unconfirmed'
] as const;
export type ToolErrorCode = typeof TOOL_ERROR_CODES[number];

export interface ToolErrorReceipt {
  status: 'error';
  code: ToolErrorCode | string;
  tool?: string;
  [key: string]: unknown;
}

/** An executor can throw this to preserve a domain-specific error code. */
export class ToolCallError extends Error {
  constructor(message: string, readonly code: ToolErrorCode | string = 'execution_failed') {
    super(message);
    this.name = 'ToolCallError';
  }
}

export function toolErrorReceipt(code: ToolErrorCode | string, tool?: string): ToolErrorReceipt {
  return { status: 'error', code, ...(tool ? { tool } : {}) };
}
