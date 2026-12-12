import { randomUUID } from 'node:crypto';
import { z } from 'zod';

// The runtime creates a new object for every open, even if the protocol reuses an ID.
const refs = new WeakMap<object, string>();
export const windowRefField = z.string().uuid().describe('windowRef returned when this exact window was opened or listed');
export function windowReference(window: object) {
  let ref = refs.get(window);
  if (!ref) { ref = randomUUID(); refs.set(window, ref); }
  return ref;
}
export const matchesWindow = (window: object, ref: string) => typeof ref === 'string' && refs.get(window) === ref;
