import {deepFreeze} from './version-family.js';
import minecraftData from 'minecraft-data';
import { protocolFor, type ServerConfig } from './config.js';

type Serializer = { name: string; type: [string, { mappings: Record<number, string> }] };
type RecipeList = [string, { type: [string, {type: [string, Serializer[]]}] }[]];
type RecipeProtocol = {play: {toClient: {types: {packet_declare_recipes: RecipeList}}}};

// The MCP process owns a single configured route. Supply the override before
// the first codec is built: minecraft-protocol caches by version and direction.
export function viaRecipeOptions(config: ServerConfig, version?: string) {
  const translatedRecipes = (config.connectionMode === 'via-plugin' && deepFreeze(config.backendVersion)) ||
    (config.connectionMode === 'via-proxy' && config.backendVersion === '26.4.1');
  if (version !== '1.20.6' || protocolFor(version) !== 766 || !translatedRecipes) return {};

  const data = minecraftData(version);
  if (data.version.majorVersion !== '1.20') throw new Error('Unexpected 766 protocol family');
  const types = (data.protocol as RecipeProtocol).play.toClient.types;
  const packet = structuredClone(types.packet_declare_recipes);
  const serializer = packet[1][0].type[1].type[1].find(field => field.name === 'type');
  const ids = serializer?.type[1].mappings;
  if (ids?.[15] === 'minecraft:smelting' && ids[19] === 'minecraft:stonecutting') return {};
  if (!ids || !['minecraft:crafting_special_repairitem','minecraft:smelting'].includes(ids[15]) ||
      ids[16] !== 'minecraft:smelting') {
    throw new Error('Unexpected 766 smelting schema; verify Via recipe mapping');
  }
  // Unlocking stone resends the recipe list. ID 15 carries a smelting
  // ingredient, result, XP and cook time, not just a repair category.
  ids[15] = 'minecraft:smelting';
  if (!['minecraft:campfire_cooking','minecraft:stonecutting'].includes(ids[19]) || ids[20] !== 'minecraft:stonecutting') {
    throw new Error('Unexpected 766 recipe schema; verify Via recipe mapping');
  }
  // Via emits group, ingredient, result for ID 19, with no cooking time or XP.
  // Reuse the normal stonecutting codec; do not discard malformed packets.
  ids[19] = 'minecraft:stonecutting';
  return { customPackets: {
    '1.20': { play: { toClient: { types: { packet_declare_recipes: packet } } } }
  } };
}
