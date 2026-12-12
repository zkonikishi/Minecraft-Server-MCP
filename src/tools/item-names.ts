// Bare names remain convenient; a namespaced ID is an exact request.
export function normalizeItemName(value: string): string {
  return value.trim().toLowerCase().replace(/^minecraft:/, '');
}

export function findItem<T extends { name: string; metadata?: number | null }>(items: T[], query: string): T | undefined {
  const name = normalizeItemName(query);
  if (!name) return undefined;
  const exact = items.filter(item => item.name === name);
  const matches = exact.length || query.includes(':') ? exact : items.filter(item => item.name.includes(name));
  if (new Set(matches.map(item => item.name)).size > 1) {
    throw new Error('Ambiguous item name; specify the full item ID');
  }
  if (new Set(matches.map(item => item.metadata ?? 0)).size > 1) {
    throw new Error('Multiple item variants; inspect inventory slots before selecting');
  }
  return matches[0];
}
