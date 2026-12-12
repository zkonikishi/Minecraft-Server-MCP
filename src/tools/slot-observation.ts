import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Item } from 'prismarine-item';

type View = { slots: Array<Item | null> };
// Compare decoded stack values, not the mutable Item or its derived presentation caches.
function contents(item: Item | null | undefined) {
  if (!item) return null;
  const wire = item as Item & { components?: unknown; removedComponents?: unknown };
  return structuredClone([item.type, item.name, item.count, item.metadata, item.nbt, wire.components, wire.removedComponents]);
}
const slots = new WeakMap<View, Map<number, {ref: string; value: ReturnType<typeof contents>}>>();
export function observeSlot(window: View, slot: number) {
  let map = slots.get(window);
  if (!map) { map = new Map(); slots.set(window, map); }
  const value = contents(window.slots[slot]), old = map.get(slot);
  if (old && isDeepStrictEqual(old.value, value)) return old.ref;
  const ref = randomUUID();
  map.set(slot, {ref, value}); // at most one observation per inspected slot per live window
  return ref;
}
export function checkSlot(window: View, slot: number, ref: string) {
  const snapshot = slots.get(window)?.get(slot);
  if (!snapshot || snapshot.ref !== ref || !isDeepStrictEqual(snapshot.value, contents(window.slots[slot])))
    throw new Error('Observed slot no longer matches; no source click sent. Inspect it again.');
}
