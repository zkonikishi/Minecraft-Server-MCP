import {languages,uiLanguage} from './localization.js';
import {deepClient,deepFreeze} from './version-family.js';
import { needsViaConfig, operationEvidence } from './operation-evidence.js';
import type { RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import minecraftData from 'minecraft-data';
import type { Bot } from '#game-runtime';
import type { BotConnection } from './bot-connection.js';
import { describeConnection, protocolFor, resolveClientVersion, type ServerConfig } from './config.js';
import type { ToolFactory } from './tool-factory.js';
import {
  OPERATION_NAMES, accessDecision, configuredAccessPolicy, operations,
  registrationRequirement, unregisteredReason
} from './operation-policy.js';
import { ToolCallError } from './tool-errors.js';

type Flags = { shop: boolean; reply: boolean };
type Blocked = { reason: string; alternative: string };
const merchant = ['list-villager-trades', 'trade-with-villager'];
const enchanting = ['preview-enchantments', 'enchant-item'];
const recipes = ['list-recipes', 'get-recipe', 'can-craft', 'craft-item'];

const registryFlags = new Map<number, { offhand: boolean; recipes: boolean }>();
function registryFeatures(version: string, protocol: number) {
  let found = registryFlags.get(protocol);
  if (!found) {
    const data = minecraftData(version);
    if (!data) return null;
    found = { offhand: !data.supportFeature('doesntHaveOffHandSlot'), recipes: !!data.recipes && Object.keys(data.recipes).length > 0 };
    registryFlags.set(protocol, found);
  }
  return found;
}

export function verifiedViaGameplay(config: ServerConfig, bot: Bot | null) {
  return bot?.version === '26.3' && Number(bot.protocolVersion) === 777 &&
    deepFreeze(config.backendVersion) && (config.connectionMode === 'via-plugin' || config.connectionMode === 'via-proxy') &&
    typeof (bot as Bot & {_syncWindow?: unknown})._syncWindow === 'function';
}

export function evaluateCapabilities(config: ServerConfig, bot: Bot | null, flags: Flags) {
  // A backend label never selects a gameplay feature. Until spawn this is
  // only a prediction from the requested client, not a live negotiation.
  const version = bot ? bot.version : resolveClientVersion(config);
  const expected = protocolFor(version);
  const observed = Number(bot?.protocolVersion);
  const protocol = bot && Number.isInteger(observed) && observed > 0 ? observed : expected;
  const mismatch = protocol !== expected;
  const data = version && expected !== null && !mismatch ? registryFeatures(version, expected) : null;
  const offhand = data?.offhand ?? null;
  const native264 = deepClient({version,protocolVersion:protocol??undefined});
  const observer263 = version === '26.3' && protocol === 777;
  const gameMode = bot?.game?.gameMode ?? null;
  const replyObservation = flags.reply && observer263;
  const blocked = new Map<string, Blocked>();
  const deny = (names: string[], reason: string, alternative: string) => {
    for (const name of names) blocked.set(name, { reason, alternative });
  };
  const oldBackend=config.connectionMode&&config.connectionMode!=='native'&&(protocolFor(config.backendVersion)??0)<766;
  if (oldBackend || mismatch || !protocol || protocol < 766) deny(['review-fabrication','execute-fabrication','test-redstone'], 'Fabrication requires client and declared backend protocol 766 or newer', 'Use design-redstone or export-blueprint offline');
  if (!native264) deny(['plan-blueprint-repair','verify-blueprint-repair','inspect-blueprint','plan-blueprint-stage','plan-blueprint-run','execute-blueprint-run','plan-work-shift','execute-work-shift','view-build-layer','queue-repair','watch-blueprint','find-build-sites','fit-blueprint-terrain','survey-warehouses','plan-crop-cycle','execute-crop-cycle'], 'Live blueprint building requires 26.4 / 778 or 26.4.1 / 779', 'Use import-blueprint and read-blueprint offline');
  if (!native264) deny(['plan-task', 'execute-task'], 'Torch delivery requires client 26.4 / 778 or 26.4.1 / 779', 'Use analyze-materials and individual tools instead');
  if (gameMode !== 'survival' || !bot || observed !== expected || (!native264 && !observer263 && !(version === '1.20.6' && protocol === 766))) {
    deny(['plan-build','execute-build'], 'Requires a live survival client (26.4, 26.3 or 1.20.6)', 'Use check-supplies for stock information');
  }
  if(!native264 || observed!==expected || gameMode!=='survival' || bot?.game?.dimension!=='overworld'){
    deny(['survey-city-terrain','review-city-work','queue-city-work','review-city-supply','review-city-refill','apply-city-refill','review-city-delivery','review-city-resupply','reserve-city-delivery','execute-city-delivery','reconcile-city-delivery'],'City work requires a live 26.4 overworld survival client','Use plan-city for offline planning');
    deny(['review-work-takeover','apply-work-takeover'],'Takeover requires a live 26.4 overworld survival client','Use engineering-report for local checkpoints');
    deny(['plan-project-stage'],'Suite stages require a live 26.4 overworld survival client','Use plan-project for offline layers');
  }
  const viaGameplay = verifiedViaGameplay(config, bot);
  if (!native264 && !viaGameplay) {
    deny(merchant, 'Requires client 26.4 / 778 or 26.4.1 / 779', 'Use list-nearby-entities for inspection, or connect with --version 26.4');
    deny(enchanting, 'Requires client 26.4 / 778 or 26.4.1 / 779', 'Use inspect-item for inspection, or connect with --version 26.4');
  }
  if (!flags.shop || !observer263) {
    deny(['check-shop-purchase'], !flags.shop ? 'Shop QA is disabled' : 'Requires client 26.3 / 777',
      'Use list-current-window for inspection, not as proof of purchase');
  }
  if (config.behaviorMode !== 'maid' || !config.owner) {
    deny(['maid-follow-owner'], 'Requires maid mode and a bound owner', 'Use navigate-to for a fixed destination');
  }
  if (gameMode !== 'creative' || typeof bot?.creative?.flyTo !== 'function') {
    deny(['fly-to'], 'Requires an observed creative game mode and flight runtime', 'Use navigate-to for ground travel');
  }
  if (data && !data.recipes) {
    deny(recipes, 'No recipe data for this client', 'Use search-registry to inspect item names');
  }
  const route = describeConnection(config, version ?? '');
  const legacyChestReadback = !mismatch && protocol !== null && [47, 340, 754].includes(protocol) && route.mode === 'via-plugin' &&
    deepFreeze(route.declaredBackendVersion ?? undefined);
  const warnings: string[] = [];
  const accessPolicy = configuredAccessPolicy(config);
  if (legacyChestReadback) warnings.push('Legacy Via: use ordinary chests for deposit/withdraw. Each transfer closes and reopens the chest to verify balances. Manual clicks do not use this fallback.');
  if (!bot) warnings.push('Not connected. Compatibility is provisional; world actions require a live player.');
  if (mismatch) warnings.push('Client protocol disagrees with the version registry; version-specific tools are unavailable.');
  if (route.via?.direction === 'unknown') warnings.push('Backend protocol is unknown; no translation direction can be inferred.');
  if (route.via?.direction === 'older-client') warnings.push('Backend-only content may be absent or substituted in the client registry.');
  if (route.via?.direction === 'newer-client') warnings.push('Client-only content may be rejected by the older backend.');
  if (!mismatch && needsViaConfig(route.mode, protocol, route.declaredBackendVersion)) {
    warnings.push('ViaProxy 3.5.1 to vanilla 26.4.1: this client protocol was verified with MCPViaConfig 3.3.2 installed in the proxy plugins directory. The adapter is not detected or installed automatically.');
  }
  if (!mismatch && route.via?.onlineCompatibility) {
    warnings.push('ViaProxy 3.5.1: 26.4 to 26.4.1 online-mode login is affected by #819. Use the upstream fix (build 50510545040) or select --version 26.4.1. The proxy version is not probed.');
  }
  if (config.version === 'via-auto' && route.declaredBackendVersion === '26.4') {
    warnings.push('via-auto keeps client 26.3 / 777 for this backend. Check operation evidence and enabled tools before acting.');
  }
  if (accessPolicy === 'restricted') {
    warnings.push('Restricted access policy is active; only explicitly listed side-effect-free tools are enabled.');
    for (const operation of operations()) {
      const decision = accessDecision(accessPolicy, operation.name);
      if (decision.allowed) continue;
      const existing = blocked.get(operation.name);
      blocked.set(operation.name, existing
        ? { reason: existing.reason + '; restricted access policy also denies this operation', alternative: existing.alternative }
        : { reason: decision.reason, alternative: decision.alternative });
    }
  }
  return {
    blocked,
    info: {
      source: bot ? 'observed' : version ? 'configured' : 'unknown',
      accessPolicy,
      operationEvidence: bot && !mismatch ? operationEvidence(route.mode, protocol, route.declaredBackendVersion, version) : null,
      clientVersion: version ?? null, clientProtocol: protocol,
      localization:{language:uiLanguage(config),available:languages,playerLocale:config.locale??null,offline:true},
      versionCheck: {tool:'check-version',server:route.mode==='native'?version??null:route.declaredBackendVersion,source:route.mode==='native'?'client':'declared'},
      requestedClientVersion: route.requestedClientVersion, mode: route.mode,
      declaredBackendVersion: route.declaredBackendVersion, translationDetection: route.translationDetection,
      via: mismatch ? null : route.via ?? null,
      gameMode, features: {
        offhand, replyObservation, gameplay264: native264, viaGameplay,
        recipes: data?.recipes ?? null,
        containerBalanceCheck: native264, legacyChestReadback
      },
      warnings
    }
  };
}

type Entry = { handle: RegisteredTool; shape: Record<string, unknown>; offhand?: boolean | null };

export class ToolCapabilities {
  private readonly tools = new Map<string, Entry>();

  constructor(private connection: BotConnection, private flags: Flags) {}

  track(name: string, handle: RegisteredTool, shape: Record<string, unknown>) {
    this.tools.set(name, { handle, shape });
  }

  private current() {
    const bot = this.connection.isConnected() ? this.connection.getBot() : null;
    return evaluateCapabilities(this.connection.getConfig(), bot, this.flags);
  }

  // SDK handles also publish notifications/tools/list_changed. Only touch
  // changed entries; repeated game packets should not churn the tool list.
  refresh() {
    const { blocked, info } = this.current();
    const policy = configuredAccessPolicy(this.connection.getConfig());
    for (const [name, entry] of this.tools) {
      const { handle, shape } = entry;
      const enabled = !blocked.has(name) && accessDecision(policy, name).allowed;
      if (enabled !== handle.enabled) {
        if (enabled) handle.enable();
        else handle.disable();
      }
      if (name !== 'use-held-item' && name !== 'equip-item') continue;
      const offhand = info.features.offhand;
      if (entry.offhand === offhand) continue;
      entry.offhand = offhand;
      const paramsSchema = { ...shape } as Record<string, z.ZodType>;
      if (name === 'use-held-item') {
        paramsSchema.offhand = offhand === false ? z.literal(false).optional().describe('Main hand only on this protocol') : z.boolean().optional();
      } else {
        paramsSchema.destination = (offhand === false
          ? z.enum(['hand', 'head', 'torso', 'legs', 'feet'])
          : z.enum(['hand', 'head', 'torso', 'legs', 'feet', 'off-hand'])).optional();
      }
      handle.update({ paramsSchema });
    }
  }

  check(name: string, args: unknown) {
    const { blocked, info } = this.current();
    const policy = configuredAccessPolicy(this.connection.getConfig());
    const access = accessDecision(policy, name);
    if (!access.allowed) throw new ToolCallError(access.reason + ' ' + access.alternative, 'policy_denied');
    const restriction = blocked.get(name);
    if (restriction) throw new ToolCallError(restriction.reason + '. ' + restriction.alternative, 'capability_denied');
    const input = args as { offhand?: boolean; destination?: string; observation?: unknown } | null;
    if ((name === 'use-held-item' && input?.offhand || name === 'equip-item' && input?.destination === 'off-hand') &&
        info.features.offhand !== true) throw new ToolCallError('Offhand unavailable; explicitly select the main hand instead', 'capability_denied');
    if (name === 'read-chat' && input?.observation && !info.features.replyObservation) {
      throw new ToolCallError('Observation requires a 26.3 loopback QA session; plain read-chat remains available', 'capability_denied');
    }
  }

  register(factory: ToolFactory) {
    factory.registerTool('get-capabilities',
      'Local compatibility report without reconnecting. Reports actual or configured client protocol, Via direction, enabled tools and restrictions. Not a permission or server-plugin check.',
      { tool: z.string().trim().min(1).max(96).optional().describe('Optional exact tool name') },
      async ({ tool }) => {
        const { blocked, info } = this.current();
        const policy = configuredAccessPolicy(this.connection.getConfig());
        const names = [...new Set([...OPERATION_NAMES, ...this.tools.keys()])].sort();
        if (tool && !names.includes(tool)) throw new ToolCallError('Unknown tool: ' + tool, 'invalid_arguments');
        const selected = tool ? [tool] : names;
        const restrictionFor = (name: string) => {
          const blockedByCapability = blocked.get(name);
          if (blockedByCapability) return blockedByCapability;
          const access = accessDecision(policy, name);
          return access.allowed ? undefined : { reason: access.reason, alternative: access.alternative };
        };
        const unregisteredEntry = (name: string) => ({
          name,
          requirement: registrationRequirement(name) ?? 'unknown',
          reason: unregisteredReason(name) ?? 'Not registered in this process.'
        });
        const enabled = selected.filter(name => this.tools.has(name) && !restrictionFor(name));
        const disabled = selected.flatMap(name => {
          if (!this.tools.has(name)) return [];
          const restriction = restrictionFor(name);
          return restriction ? [{ name, ...restriction }] : [];
        });
        const unregistered = selected.filter(name => !this.tools.has(name)).map(unregisteredEntry);
        const inventory = names.map(name => {
          if (!this.tools.has(name)) return { ...unregisteredEntry(name), availability: 'unregistered' as const };
          const restriction = restrictionFor(name);
          return restriction
            ? { name, availability: 'disabled' as const, ...restriction }
            : { name, availability: 'enabled' as const };
        });
        const report = {
          connectionState: this.connection.getState(), ...info,
          enabled, disabled, unregistered, inventory
        };
        return { ...factory.createResponse(JSON.stringify(report)), structuredContent: report };
      }, () => true);
  }
}
