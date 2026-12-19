import { compareEntry } from './registry-comparison.js';
import { z } from "zod";
import type { Bot } from "#game-runtime";
import { ToolFactory } from "../tool-factory.js";
import { structuredResponse } from '../structured-response.js';
import { runtimePosition } from './coordinate-utils.js';
import type { describeConnection } from '../config.js';

// Keep the sort and only the latest filter per registry, not IDs or
// unbounded user queries. Detect even in-place renames between pages.
const indices = new WeakMap<object, {keys: string[]; sorted: string[]; query: string; matches: string[]}>();

function matchingNames(entries: object, query: string) {
  const keys = Object.keys(entries);
  let index = indices.get(entries);
  const previous = index?.keys;
  if (!index || !previous || previous.length !== keys.length || keys.some((key, i) => key !== previous[i])) {
    const sorted = keys.slice().sort();
    index = {keys, sorted, query: '', matches: sorted};
    indices.set(entries, index);
  }
  if (index.query !== query) {
    index.query = query;
    index.matches = query ? index.sorted.filter(name => name.includes(query)) : index.sorted;
  }
  return index.matches;
}

function entityName(entity: Record<string, unknown>): string {
  return String(entity.username ?? entity.displayName ?? entity.name ?? entity.type ?? entity.id ?? "unknown");
}

export function registerDiagnosticTools(factory: ToolFactory, getBot: () => Bot, connectionInfo?: () => ReturnType<typeof describeConnection>): void {
  factory.registerTool("get-player-state", "Read health, food, oxygen, experience, position, effects, held item, and game mode", {}, async () => {
    const bot = getBot();
    const effects = Object.values(bot.entity.effects ?? {}).map(effect => ({
      id: effect.id, amplifier: effect.amplifier, duration: effect.duration
    }));
    const position = bot.entity.position;
    const state = {
      username: bot.username,
      navigation: {
        hasGoal: bot.pathfinder.goal != null,
        moving: bot.pathfinder.isMoving(),
        mining: bot.pathfinder.isMining(),
        building: bot.pathfinder.isBuilding()
      },
      ...(connectionInfo?.() !== undefined ? { connection: connectionInfo() } : {}),
      health: bot.health,
      food: bot.food,
      foodSaturation: bot.foodSaturation,
      oxygenLevel: bot.oxygenLevel,
      experience: bot.experience,
      gameMode: bot.game.gameMode,
      position: position ? { x: Number(position.x), y: Number(position.y), z: Number(position.z) } : null,
      onGround: bot.entity.onGround,
      heldItem: bot.heldItem?.name ?? null,
      effects
    };
    return structuredResponse(factory, JSON.stringify(state, null, 2), state);
  });

  factory.registerTool("search-registry", "Search the connected bot's block or item registry (not nearby world blocks); returns sorted, paginated names and IDs", {
    kind: z.enum(["block", "item"]),
    query: z.string().trim().max(128).default(""),
    compareBackend: z.boolean().optional().describe("Compare an exact vanilla name in both local registries. Not proof of Via translation or legacy metadata equivalence."),
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(100).default(25)
  }, async ({ kind, query, offset, limit, compareBackend }) => {
    const bot = getBot();
    const entries = kind === "block" ? bot.registry.blocksByName : bot.registry.itemsByName;
    const needle = query.toLowerCase().replace(/^minecraft:/, "");
    const names = matchingNames(entries, needle);
    const page = names.slice(offset, offset + limit).map(name => ({ name, id: entries[name].id }));
    const report = {
      ...(compareBackend ? { comparison: compareEntry(kind, needle, entries, connectionInfo?.()?.declaredBackendVersion) } : {}),
      version: bot.version, kind, total: names.length, offset, entries: page,
      nextOffset: offset + page.length < names.length ? offset + page.length : null
    };
    return structuredResponse(factory, JSON.stringify(report), report);
  });

  factory.registerTool("list-nearby-entities", "List nearby players, mobs, objects, and dropped items with ids and distances", {
    maxDistance: z.coerce.number().positive().optional(),
    type: z.string().optional(),
    includeMobUuid: z.boolean().optional()
  }, async ({ maxDistance = 32, type = "", includeMobUuid = false }) => {
    const bot = getBot();
    const needle = type.toLowerCase();
    const entities = [];
    for (const entity of Object.values(bot.entities)) {
      if (entity === bot.entity || (type && entity.type !== type && !entity.name?.includes(needle))) continue;
      const distance = bot.entity.position.distanceTo(entity.position);
      if (distance <= maxDistance) entities.push({ entity, distance });
    }
    entities.sort((a, b) => a.distance - b.distance);
    const nearby = entities.map(({ entity, distance }) => {
      const record: {
        id: unknown; name: string; type: string; distance: number;
        position: { x: number; y: number; z: number }; uuid?: string;
      } = {
        id: entity.id, name: entityName(entity as unknown as Record<string, unknown>), type: entity.type,
        distance: Number(distance.toFixed(2)),
        position: { x: entity.position.x, y: entity.position.y, z: entity.position.z }
      };
      if (includeMobUuid && entity.type !== "player" && !entity.username && entity.uuid) record.uuid = entity.uuid;
      return record;
    });
    const boundary = { maxDistance, type: type || null };
    if (!entities.length) return structuredResponse(factory, `No matching entities within ${maxDistance} blocks`, { ...boundary, count: 0, entities: [] });
    const text = entities.map(({ entity, distance }) =>
      `- id=${entity.id} ${entityName(entity as unknown as Record<string, unknown>)} type=${entity.type} distance=${distance.toFixed(2)} position=${entity.position.floored()}${includeMobUuid && entity.type !== "player" && !entity.username && entity.uuid ? ` uuid=${entity.uuid}` : ""}`
    ).join("\n");
    return structuredResponse(factory, text, { ...boundary, count: nearby.length, entities: nearby });
  });

  factory.registerTool("interact-entity", "Attack, activate, or use the held item on a nearby entity selected by id or name", {
    entityId: z.number().int().optional(),
    entityUuid: z.string().uuid().optional().describe("Optional identity guard for an id-selected use-on"),
    name: z.string().optional(),
    action: z.enum(["attack", "activate", "use-on"]),
    maxDistance: z.coerce.number().positive().optional()
  }, async ({ entityId, entityUuid, name, action, maxDistance = 6 }) => {
    const bot = getBot();
    if (entityId === undefined && !name?.trim()) throw Error("Specify an entity id or non-empty name");
    const matches = entityId !== undefined ? [bot.entities[entityId]].filter(Boolean) :
      Object.values(bot.entities).filter(candidate => candidate !== bot.entity && candidate.isValid !== false &&
        bot.entity.position.distanceTo(candidate.position) <= maxDistance &&
        entityName(candidate as unknown as Record<string, unknown>).toLowerCase().includes(name.trim().toLowerCase()));
    if (matches.length > 1) throw Error("Ambiguous nearby entity name; select an id and UUID");
    const entity = matches[0];
    if (!entity) {
      if (entityUuid) throw Error("Bound entity is no longer tracked");
      return factory.createResponse("No matching entity found");
    }
    const bound = () => bot.entities[entity.id] === entity && entity.isValid !== false && (!entityUuid || (action === "use-on" && entityId === entity.id && entity.uuid?.toLowerCase() === entityUuid.toLowerCase()));
    if (!bound()) throw Error("Entity UUID not bound to this use-on target");
    const distance = bot.entity.position.distanceTo(entity.position);
    if (distance > maxDistance) return factory.createResponse(`Entity is ${distance.toFixed(2)} blocks away, beyond limit ${maxDistance}`);
    await bot.lookAt(runtimePosition(entity.position).offset(0, entity.height / 2, 0), true);
    if (!bound() || (entityUuid && bot.entity.position.distanceTo(entity.position) > maxDistance)) throw Error("Entity changed during interaction");
    if (action === "attack") bot.attack(entity);
    else if (action === "activate") await bot.activateEntity(entity);
    else bot.useOn(entity);
    return factory.createResponse(`${action} sent to entity id=${entity.id} ${entityName(entity as unknown as Record<string, unknown>)}`);
  });

  factory.registerTool("wait-ticks", "Wait for a precise number of Minecraft client ticks before the next test assertion", {
    ticks: z.number().int().min(1).max(1200)
  }, async ({ ticks }) => {
    await getBot().waitForTicks(ticks);
    return factory.createResponse(`Waited ${ticks} ticks`);
  });
}
