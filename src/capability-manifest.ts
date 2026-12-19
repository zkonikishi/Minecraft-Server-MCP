/**
 * Deterministic projection of real MCP SDK tools/list plus get-capabilities.
 * The manifest intentionally contains only a narrow, non-secret view of the
 * capability report and never copies arbitrary fields, profile paths or tokens.
 */
export type ManifestAvailability = 'enabled' | 'disabled' | 'unregistered';

export interface SchemaPropertySummary {
  name: string;
  type: string | string[] | null;
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
}

export interface SchemaSummary {
  type: string | null;
  required: string[];
  properties: SchemaPropertySummary[];
}

export interface ManifestTool {
  name: string;
  availability: ManifestAvailability;
  reason?: string;
  alternative?: string;
  requirement?: string;
  schema: SchemaSummary | null;
}

export interface CapabilitiesManifest {
  contract: 'capabilities-manifest-v1';
  observed: {
    connectionState: string | null;
    source: string | null;
    clientVersion: string | null;
    clientProtocol: number | null;
    requestedClientVersion: string | null;
    mode: string | null;
    declaredBackendVersion: string | null;
    accessPolicy: string | null;
    translationDetection: string | null;
    gameMode: string | null;
  };
  tools: ManifestTool[];
  checks: {
    sortedByName: true;
    uniqueNames: true;
    sdkListMatchesEnabled: true;
    disabledOrUnregisteredNotAdvertised: true;
  };
}

export interface SdkToolLike {
  name: string;
  inputSchema?: unknown;
}

interface InventoryEntry {
  name: string;
  availability: ManifestAvailability;
  reason?: string;
  alternative?: string;
  requirement?: string;
}

const byName = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
const textOrNull = (value: unknown): string | null => typeof value === 'string' ? value : null;

export function summarizeSchema(schema: unknown): SchemaSummary {
  const root = record(schema);
  const properties = record(root.properties);
  const required = Array.isArray(root.required) ? root.required.filter((v): v is string => typeof v === 'string').sort(byName) : [];
  return {
    type: textOrNull(root.type),
    required,
    properties: Object.keys(properties).sort(byName).map(name => {
      const property = record(properties[name]);
      const summary: SchemaPropertySummary = {
        name,
        type: textOrNull(property.type) ?? (Array.isArray(property.type) ? property.type.filter((v): v is string => typeof v === 'string') : null)
      };
      if (Array.isArray(property.enum)) summary.enum = property.enum.slice();
      if (Object.prototype.hasOwnProperty.call(property, 'const')) summary.const = property.const;
      if (Object.prototype.hasOwnProperty.call(property, 'default')) summary.default = property.default;
      return summary;
    })
  };
}

function readInventory(value: unknown): InventoryEntry[] {
  if (!Array.isArray(value)) throw new Error('get-capabilities did not return an inventory array');
  return value.map(raw => {
    const entry = record(raw);
    const name = textOrNull(entry.name);
    const availability = entry.availability;
    if (!name || !['enabled', 'disabled', 'unregistered'].includes(String(availability))) {
      throw new Error('get-capabilities inventory contains an invalid entry');
    }
    const result: InventoryEntry = { name, availability: availability as ManifestAvailability };
    for (const key of ['reason', 'alternative', 'requirement'] as const) {
      const value = textOrNull(entry[key]);
      if (value !== null) result[key] = value;
    }
    return result;
  });
}

export function buildCapabilitiesManifest(capabilities: unknown, sdkTools: readonly SdkToolLike[]): CapabilitiesManifest {
  const report = record(capabilities);
  const inventory = readInventory(report.inventory).sort((a, b) => byName(a.name, b.name));
  const names = inventory.map(entry => entry.name);
  if (new Set(names).size !== names.length) throw new Error('get-capabilities inventory has duplicate tool names');

  const sdkNames = sdkTools.map(tool => tool.name).sort(byName);
  if (new Set(sdkNames).size !== sdkNames.length) throw new Error('MCP tools/list returned duplicate tool names');
  const enabledNames = inventory.filter(entry => entry.availability === 'enabled').map(entry => entry.name);
  if (JSON.stringify(sdkNames) !== JSON.stringify(enabledNames)) {
    throw new Error('MCP tools/list disagrees with get-capabilities enabled inventory');
  }

  const sdkByName = new Map(sdkTools.map(tool => [tool.name, tool]));
  const tools: ManifestTool[] = inventory.map(entry => {
    const sdkTool = sdkByName.get(entry.name);
    if (entry.availability === 'enabled') {
      if (!sdkTool) throw new Error(`Enabled capability is missing from SDK tools/list: ${entry.name}`);
      return { name: entry.name, availability: 'enabled', schema: summarizeSchema(sdkTool.inputSchema) };
    }
    if (sdkTool) throw new Error(`Unavailable capability is still advertised by SDK tools/list: ${entry.name}`);
    return {
      name: entry.name,
      availability: entry.availability,
      ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
      ...(entry.alternative !== undefined ? { alternative: entry.alternative } : {}),
      ...(entry.requirement !== undefined ? { requirement: entry.requirement } : {}),
      schema: null
    };
  });

  return {
    contract: 'capabilities-manifest-v1',
    observed: {
      connectionState: textOrNull(report.connectionState),
      source: textOrNull(report.source),
      clientVersion: textOrNull(report.clientVersion),
      clientProtocol: typeof report.clientProtocol === 'number' ? report.clientProtocol : null,
      requestedClientVersion: textOrNull(report.requestedClientVersion),
      mode: textOrNull(report.mode),
      declaredBackendVersion: textOrNull(report.declaredBackendVersion),
      accessPolicy: textOrNull(report.accessPolicy),
      translationDetection: textOrNull(report.translationDetection),
      gameMode: textOrNull(report.gameMode)
    },
    tools,
    checks: {
      sortedByName: true,
      uniqueNames: true,
      sdkListMatchesEnabled: true,
      disabledOrUnregisteredNotAdvertised: true
    }
  };
}
