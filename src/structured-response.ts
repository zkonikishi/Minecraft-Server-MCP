import type { ToolFactory } from './tool-factory.js';

/**
 * Add a machine-readable view without changing the original text content.
 * Composing through createResponse also keeps lightweight test factories that
 * only implement createResponse compatible with the tool modules.
 */
export function structuredResponse(factory: ToolFactory, text: string, structuredContent: object) {
  const response = factory.createResponse(text) as unknown;
  // Some existing integration harnesses stub createResponse to return a bare
  // string. Preserve that protocol-simple form instead of spreading a string.
  if (typeof response === 'string') return response as unknown as ReturnType<ToolFactory['createResponse']>;
  return { ...(response as Record<string, unknown>), structuredContent } as unknown as ReturnType<ToolFactory['createResponse']>;
}
