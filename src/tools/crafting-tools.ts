import {deepFreeze} from '../version-family.js';
import { awaitBalance } from './confirmed-window.js';
import { normalizeItemName } from './item-names.js';
import { z } from "zod";
import mineflayer from '#game-runtime';
import minecraftData from 'minecraft-data';
import { ToolFactory } from '../tool-factory.js';
import { log } from '../logger.js';
import { structuredResponse } from '../structured-response.js';
import { toolErrorReceipt } from '../tool-errors.js';

interface RecipeIngredient {
  name: string;
  count: number;
}

type InventoryItem = RecipeIngredient;

type McDataItemsById = Record<string, { name?: unknown }>;

function classifyNameMatch(resultName: string, query: string): { exact: boolean; partial: boolean } {
  const resultNorm = normalizeItemName(resultName);
  const queryNorm = normalizeItemName(query);
  return {
    exact: resultNorm === queryNorm,
    partial: resultNorm.includes(queryNorm)
  };
}

type RecipeEvaluation = {
  canCraft: boolean;
  missingTotal: number;
  missing: RecipeIngredient[];
  ingredients: RecipeIngredient[];
};

type RecipeIngredientOptions = {
  options: string[];
  count: number;
};

function resolveItemNames(value: unknown, itemsById: McDataItemsById): string[] {
  if (!value) return [];

  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const v of value) {
      const name = resolveItemName(v, itemsById);
      if (name) out.push(name);
    }
    return Array.from(new Set(out));
  }

  const single = resolveItemName(value, itemsById);
  return single ? [single] : [];
}

function parseRecipeIngredientOptions(recipe: unknown, itemsById: McDataItemsById): RecipeIngredientOptions[] {
  if (!recipe) return [];

  const r = recipe as Record<string, unknown>;

  const shaped = Array.isArray(r.inShape) ? r.inShape.filter(Array.isArray).flat() : [];
  const group = (cells: unknown[]) => {
    const counts = new Map<string, RecipeIngredientOptions>();
    for (const cell of cells) {
      const options = resolveItemNames(cell, itemsById);
      if (!options.length) continue;
      const key = [...options].sort().join('|');
      const existing = counts.get(key);
      if (existing) existing.count++;
      else counts.set(key, { options, count: 1 });
    }
    return [...counts.values()];
  };
  const shapedGroups = group(shaped);
  return shapedGroups.length || !Array.isArray(r.ingredients) ? shapedGroups : group(r.ingredients);
}

function formatOptionsLabel(options: string[]): string {
  if (options.length === 0) return 'unresolved ingredient (no options found)';
  if (options.length === 1) return options[0];

  const shown = options.slice(0, 3).join(', ');
  const suffix = options.length > 3 ? ', …' : '';
  return `one of: ${shown}${suffix}`;
}

function evaluateRecipeMissing(recipe: unknown, inventory: InventoryItem[], itemsById: McDataItemsById): RecipeEvaluation {
  const ingredients = parseRecipeIngredientOptions(recipe, itemsById);
  const missing: RecipeIngredient[] = [];
  let missingTotal = 0;

  for (const { options, count } of ingredients) {
    const have = inventory
      .filter(i => options.includes(i.name))
      .reduce((sum, i) => sum + i.count, 0);

    if (have < count) {
      const deficit = count - have;
      missingTotal += deficit;
      missing.push({ name: formatOptionsLabel(options), count: deficit });
    }
  }

  return { canCraft: missingTotal === 0, missingTotal, missing,
    ingredients: ingredients.map(({ options, count }) => ({ name: formatOptionsLabel(options), count })) };
}

type CandidateRecipe = {
  recipe: unknown;
  resultName: string;
  resultCount: number;
  exactMatch: boolean;
  craftingTable?: unknown;
};

function collectCandidateRecipes(recipes: unknown[], query: string, itemsById: McDataItemsById): CandidateRecipe[] {
  const exact: CandidateRecipe[] = [];
  const partial: CandidateRecipe[] = [];

  for (const recipe of recipes) {
    const result = getRecipeResult(recipe, itemsById);
    if (!result) continue;

    const match = classifyNameMatch(result.name, query);
    if (!match.partial) continue;

    const candidate: CandidateRecipe = {
      recipe,
      resultName: result.name,
      resultCount: result.count,
      exactMatch: match.exact
    };

    if (match.exact) exact.push(candidate);
    else partial.push(candidate);
  }

  return exact.length > 0 ? exact : partial;
}

function resolveItemName(value: unknown, itemsById: McDataItemsById): string | null {
  if (!value) return null;

  if (typeof value === 'string') return value;

  if (typeof value === 'number') {
    if (value === 0) return null;
    const item = itemsById[String(value)];
    return typeof item?.name === 'string' ? item.name : null;
  }

  if (typeof value === 'object') {
    const v = value as Record<string, unknown>;

    if (typeof v.name === 'string') return v.name;
    if (typeof v.id === 'number') {
      if (v.id === 0) return null;
      const item = itemsById[String(v.id)];
      return typeof item?.name === 'string' ? item.name : null;
    }
  }

  return null;
}

function getRecipeResult(recipe: unknown, itemsById: McDataItemsById): { name: string; count: number } | null {
  if (!recipe) return null;

  const r = recipe as Record<string, unknown>;
  const result = r.result;

  if (!result) return null;

  if (typeof result === 'string') {
    return { name: result, count: 1 };
  }

  if (typeof result === 'number') {
    const name = resolveItemName(result, itemsById);
    return name ? { name, count: 1 } : null;
  }

  if (result && typeof result === 'object') {
    const resultObj = result as Record<string, unknown>;
    const name = resolveItemName(resultObj, itemsById);
    const count = typeof resultObj.count === 'number' && Number.isFinite(resultObj.count) ? resultObj.count : 1;
    return name ? { name, count } : null;
  }

  return null;
}

function collectCandidateRecipesFromBot(
  bot: mineflayer.Bot,
  mcData: unknown,
  query: string,
  itemsById: McDataItemsById,
  craftingTable: unknown | null
): CandidateRecipe[] {
  const data = mcData as Record<string, unknown>;
  const itemsByName = data.itemsByName as Record<string, { id?: unknown }> | undefined;
  if (!itemsByName) return [];

  const q = normalizeItemName(query);
  const exact: CandidateRecipe[] = [];
  const partial: CandidateRecipe[] = [];

  const pushRecipesFor = (name: string, id: number, exactMatch: boolean) => {
    const recipesFor = (bot as unknown as { recipesFor?: (...args: unknown[]) => unknown[] }).recipesFor;
    if (typeof recipesFor !== 'function') return;
    const recipes = recipesFor(id, null, 1, craftingTable) as unknown[];
    for (const recipe of recipes) {
      const result = getRecipeResult(recipe, itemsById);
      const resultName = result?.name ?? name;
      const resultCount = result?.count ?? 1;
      const candidate: CandidateRecipe = { recipe, resultName, resultCount, exactMatch, craftingTable: craftingTable ?? undefined };
      if (exactMatch) exact.push(candidate);
      else partial.push(candidate);
    }
  };

  const exactEntry = itemsByName[q];
  if (exactEntry && typeof exactEntry.id === 'number') {
    pushRecipesFor(q, exactEntry.id, true);
    return exact;
  }

  for (const [name, meta] of Object.entries(itemsByName)) {
    const match = classifyNameMatch(name, q);
    if (!match.partial) continue;
    if (typeof meta?.id === 'number') pushRecipesFor(name, meta.id, false);
  }

  return partial;
}

function findNearbyCraftingTable(bot: mineflayer.Bot, mcData: unknown): unknown | null {
  const data = mcData as Record<string, unknown>;
  const blocksByName = data.blocksByName as Record<string, { id?: unknown }> | undefined;
  const craftingTableId = blocksByName?.crafting_table?.id;
  if (typeof craftingTableId !== 'number') return null;

  const findBlock = (bot as unknown as { findBlock?: (opts: unknown) => unknown }).findBlock;
  if (typeof findBlock !== 'function') return null;

  try {
    return findBlock({ matching: craftingTableId, maxDistance: 16, count: 1 });
  } catch {
    return null;
  }
}

function getAllRecipes(mcData: unknown): unknown[] {
  const data = mcData as Record<string, unknown>;
  const recipes = data.recipes;

  if (Array.isArray(recipes)) {
    return recipes;
  }

  if (typeof recipes === 'object' && recipes !== null) {
    const recipeObj = recipes as Record<string, unknown>;
    const allRecipes: unknown[] = [];
    for (const recipeList of Object.values(recipeObj)) {
      if (Array.isArray(recipeList)) {
        allRecipes.push(...recipeList);
      }
    }
    return allRecipes;
  }

  return [];
}

export function registerCraftingTools(factory: ToolFactory, getBot: () => mineflayer.Bot): void {
  factory.registerTool(
    "list-recipes",
    "List all available crafting recipes the bot can make with current inventory",
    {
      outputItem: z.string().trim().min(1).optional().describe("Optional: filter recipes by output item name")
    },
    async ({ outputItem }) => {
      const bot = getBot();
      const mcData = minecraftData(bot.version);
      const itemsById = (mcData as unknown as { items: McDataItemsById }).items;
      const recipes = getAllRecipes(mcData);
      const inventory = bot.inventory.items().map(item => ({ name: item.name, count: item.count }));

      if (!recipes || recipes.length === 0) {
        return structuredResponse(factory, "No recipes available for this Minecraft version", {
          version: bot.version, query: outputItem ?? null, count: 0, recipes: []
        });
      }

      const availableRecipes: Array<{ name: string; count: number; ingredients: RecipeIngredient[]; exactMatch?: boolean }> = [];

      for (const recipe of recipes) {
        const result = getRecipeResult(recipe, itemsById);
        if (!result) continue;

        const match = outputItem ? classifyNameMatch(result.name, outputItem) : { exact: false, partial: true };
        if (outputItem && !match.partial) continue;

        const { canCraft, ingredients } = evaluateRecipeMissing(recipe, inventory, itemsById);
        if (canCraft) {
          availableRecipes.push({
            name: result.name,
            count: result.count,
            ingredients,
            exactMatch: outputItem ? match.exact : undefined
          });
        }
      }

      if (outputItem) {
        const hasExact = availableRecipes.some(r => r.exactMatch);
        if (hasExact) {
          for (let i = availableRecipes.length - 1; i >= 0; i--) {
            if (!availableRecipes[i].exactMatch) availableRecipes.splice(i, 1);
          }
        }
      }

      if (availableRecipes.length === 0) {
        return structuredResponse(factory,
          `No craftable recipes found${outputItem ? ` for ${outputItem}` : ''} with current inventory`,
          { version: bot.version, query: outputItem ?? null, count: 0, recipes: [] }
        );
      }

      let output = `Found ${availableRecipes.length} craftable recipe(s):\n\n`;
      availableRecipes.forEach((recipe, index) => {
        output += `${index + 1}. ${recipe.name} (x${recipe.count})\n`;
        output += `   Ingredients: ${recipe.ingredients.map(i => `${i.name} x${i.count}`).join(", ")}\n\n`;
      });

      const recipeResults = availableRecipes.map(recipe => ({
        name: recipe.name, count: recipe.count, ingredients: recipe.ingredients,
        ...(recipe.exactMatch !== undefined ? { exactMatch: recipe.exactMatch } : {})
      }));
      return structuredResponse(factory, output, {
        version: bot.version, query: outputItem ?? null, count: recipeResults.length, recipes: recipeResults
      });
    }
  );

  factory.registerTool(
    "craft-item",
    "Craft an item using a crafting recipe",
    {
      outputItem: z.string().trim().min(1).describe("Name of the item to craft"),
      amount: z.number().int().min(1).optional().describe("Number of times to craft (default: 1)")
    },
    async ({ outputItem, amount = 1 }) => {
      const outputQuery = normalizeItemName(outputItem);
      if (!outputQuery) throw new Error('Missing item ID');

      const bot = getBot();
      if (bot.currentWindow) throw new Error('Close the current window before crafting');
      const mcData = minecraftData(bot.version);
      const itemsById = (mcData as unknown as { items: McDataItemsById }).items;
      const recipes = getAllRecipes(mcData);

      if (!recipes || recipes.length === 0) {
        return factory.createErrorResponse("No recipes available", toolErrorReceipt('execution_failed', 'craft-item'));
      }

      let craftedCount = 0;
      let lastError = "";

      const table = findNearbyCraftingTable(bot, mcData);
      const candidatesFromBotNoTable = collectCandidateRecipesFromBot(bot, mcData, outputQuery, itemsById, null);
      const candidatesFromBotWithTable = table ? collectCandidateRecipesFromBot(bot, mcData, outputQuery, itemsById, table) : [];
      const candidatesFromBot = candidatesFromBotNoTable.length > 0 ? candidatesFromBotNoTable : candidatesFromBotWithTable;
      const candidates = candidatesFromBot.length > 0 ? candidatesFromBot : collectCandidateRecipes(recipes, outputQuery, itemsById);

      if (outputItem.includes(':') && !candidates.some(c => c.exactMatch)) {
        throw new Error('No exact recipe for ' + outputItem + ' on this client');
      }
      if (new Set(candidates.map(c => c.resultName)).size > 1) {
        throw new Error('Ambiguous recipe output; specify the full item ID');
      }

      for (let attempt = 0; attempt < amount; attempt++) {
        const currentInventory = bot.inventory.items().map(item => ({ name: item.name, count: item.count }));
        let craftedThisAttempt = false;
        let bestCannotCraft: { missingTotal: number; message: string } | null = null;

        for (const candidate of candidates) {
          const evaluation = evaluateRecipeMissing(candidate.recipe, currentInventory, itemsById);

          if (!evaluation.canCraft) {
            let msg = `Cannot craft ${candidate.resultName}. Missing:\n`;
            for (const { name, count } of evaluation.missing) {
              msg += `- ${name} x${count}\n`;
            }
            if (!bestCannotCraft || evaluation.missingTotal < bestCannotCraft.missingTotal) {
              bestCannotCraft = { missingTotal: evaluation.missingTotal, message: msg };
            }
            continue;
          }

          try {
            if (candidate.craftingTable) {
              await bot.craft(candidate.recipe as Parameters<typeof bot.craft>[0], 1, candidate.craftingTable as Parameters<typeof bot.craft>[2]);
            } else {
              await bot.craft(candidate.recipe as Parameters<typeof bot.craft>[0], 1);
            }
            if (deepFreeze(bot.version)) {
              const quantity = (items: Array<{name: string; count: number}>) =>
                items.filter(item => item.name === candidate.resultName).reduce((n, item) => n + item.count, 0);
              const expected = quantity(currentInventory) + candidate.resultCount;
              const inventory = bot.inventory;
              const confirmed = await awaitBalance(() => {
                if (bot !== getBot() || bot.inventory !== inventory || bot.currentWindow) {
                  throw new Error('Craft session changed');
                }
                return !inventory.selectedItem && quantity(inventory.items()) === expected;
              });
              if (!confirmed) {
                return factory.createErrorResponse(
                  'Craft result unconfirmed; check inventory before retrying', toolErrorReceipt('unconfirmed', 'craft-item')
                );
              }
            }
            craftedCount++;
            craftedThisAttempt = true;
            log('info', `Crafted ${candidate.resultName}`);
            break;
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            // Once the runtime has started a click sequence, a timeout is
            // not proof that no items moved. Do not try another recipe.
            return factory.createErrorResponse(
              'Craft interrupted; inspect inventory before retrying: ' + lastError, toolErrorReceipt('unconfirmed', 'craft-item')
            );
          }
        }

        if (!craftedThisAttempt && attempt === 0) {
          if (bestCannotCraft) {
            return factory.createErrorResponse(bestCannotCraft.message, toolErrorReceipt('execution_failed', 'craft-item'));
          }
          return factory.createErrorResponse(
            `Failed to craft ${outputItem}: ${lastError || 'Recipe not found or missing ingredients'}`,
            toolErrorReceipt('execution_failed', 'craft-item')
          );
        }

        if (!craftedThisAttempt) {
          break;
        }
      }

      if (craftedCount === 0) {
        return factory.createErrorResponse(
          `Failed to craft ${outputItem}: ${lastError || "Missing ingredients or recipe not found"}`,
          toolErrorReceipt('execution_failed', 'craft-item')
        );
      }

      return structuredResponse(factory, `Successfully crafted ${outputItem} ${craftedCount} time(s)`, {
        success: true, outputItem, requested: amount, craftedCount, complete: craftedCount === amount
      });
    }
  );

  factory.registerTool(
    "get-recipe",
    "Get detailed information about a specific recipe",
    {
      itemName: z.string().trim().min(1).describe("Name of the item to get recipe for")
    },
    async ({ itemName }) => {
      const bot = getBot();
      const mcData = minecraftData(bot.version);
      const itemsById = (mcData as unknown as { items: McDataItemsById }).items;
      const recipes = getAllRecipes(mcData);
      const inventory = bot.inventory.items().map(item => ({ name: item.name, count: item.count }));

      if (!recipes || recipes.length === 0) {
        return factory.createErrorResponse("No recipes available", toolErrorReceipt('execution_failed', 'get-recipe'));
      }

      const table = findNearbyCraftingTable(bot, mcData);
      const candidatesFromBotNoTable = collectCandidateRecipesFromBot(bot, mcData, itemName, itemsById, null);
      const candidatesFromBotWithTable = table ? collectCandidateRecipesFromBot(bot, mcData, itemName, itemsById, table) : [];
      const candidatesFromBot = candidatesFromBotNoTable.length > 0 ? candidatesFromBotNoTable : candidatesFromBotWithTable;
      const candidates = candidatesFromBot.length > 0 ? candidatesFromBot : collectCandidateRecipes(recipes, itemName, itemsById);
      const matchingRecipes = candidates
        .map((c) => {
          const evaluation = evaluateRecipeMissing(c.recipe, inventory, itemsById);
          return {
            result: c.resultName,
            resultCount: c.resultCount,
            ingredients: evaluation.ingredients,
            canCraft: evaluation.canCraft,
            missingTotal: evaluation.missingTotal
          };
        })
        .sort((a, b) => {
          if (a.canCraft !== b.canCraft) return a.canCraft ? -1 : 1;
          return a.missingTotal - b.missingTotal;
        });

      if (matchingRecipes.length === 0) {
        return structuredResponse(factory, `No recipes found for ${itemName}`, {
          itemName, count: 0, canCraft: false, recipes: []
        });
      }

      let output = `Recipe(s) for ${itemName}:\n\n`;

      matchingRecipes.forEach((recipe, index) => {
        output += `${index + 1}. Output: ${recipe.result} (x${recipe.resultCount})`;
        output += recipe.canCraft ? ' [craftable]\n' : ` [missing: ${recipe.missingTotal}]\n`;
        output += `   Ingredients:\n`;

        for (const ingredient of recipe.ingredients) {
          output += `   - ${ingredient.name} x${ingredient.count}\n`;
        }
        output += '\n';
      });

      return structuredResponse(factory, output, {
        itemName, count: matchingRecipes.length,
        canCraft: matchingRecipes.some(recipe => recipe.canCraft), recipes: matchingRecipes
      });
    }
  );

  factory.registerTool(
    "can-craft",
    "Check if the bot can craft a specific item with current inventory",
    {
      itemName: z.string().trim().min(1).describe("Name of the item to check")
    },
    async ({ itemName }) => {
      const bot = getBot();
      const mcData = minecraftData(bot.version);
      const itemsById = (mcData as unknown as { items: McDataItemsById }).items;
      const recipes = getAllRecipes(mcData);
      const inventory = bot.inventory.items().map(item => ({ name: item.name, count: item.count }));

      if (!recipes || recipes.length === 0) {
        return factory.createErrorResponse("No recipes available", toolErrorReceipt('execution_failed', 'can-craft'));
      }

      const table = findNearbyCraftingTable(bot, mcData);
      const candidatesFromBotNoTable = collectCandidateRecipesFromBot(bot, mcData, itemName, itemsById, null);
      const candidatesFromBotWithTable = table ? collectCandidateRecipesFromBot(bot, mcData, itemName, itemsById, table) : [];
      const candidatesFromBot = candidatesFromBotNoTable.length > 0 ? candidatesFromBotNoTable : candidatesFromBotWithTable;
      const candidates = candidatesFromBot.length > 0 ? candidatesFromBot : collectCandidateRecipes(recipes, itemName, itemsById);
      if (candidates.length === 0) return structuredResponse(factory, `No recipe found for ${itemName}`, {
        itemName, known: false, canCraft: false, result: null, missing: []
      });

      let bestCannotCraft: {
        missingTotal: number; message: string; resultName: string; missing: RecipeIngredient[];
      } | null = null;

      for (const candidate of candidates) {
        const evaluation = evaluateRecipeMissing(candidate.recipe, inventory, itemsById);

        if (evaluation.canCraft) {
          return structuredResponse(factory, `Yes, can craft ${candidate.resultName}. Have all required ingredients.`, {
            itemName, known: true, canCraft: true, result: candidate.resultName,
            resultCount: candidate.resultCount, missing: []
          });
        }

        let output = `Cannot craft ${candidate.resultName}. Missing:\n`;
        for (const { name, count } of evaluation.missing) {
          output += `- ${name} x${count}\n`;
        }

        if (!bestCannotCraft || evaluation.missingTotal < bestCannotCraft.missingTotal) {
          bestCannotCraft = {
            missingTotal: evaluation.missingTotal, message: output,
            resultName: candidate.resultName, missing: evaluation.missing
          };
        }
      }

      return structuredResponse(factory, bestCannotCraft?.message ?? `No recipe found for ${itemName}`, {
        itemName, known: !!bestCannotCraft, canCraft: false,
        result: bestCannotCraft?.resultName ?? null, missing: bestCannotCraft?.missing ?? []
      });
    }
  );
}
