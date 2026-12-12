import minecraftData from 'minecraft-data';
import { protocolFor } from '../config.js';

type Kind = 'item' | 'block';
type RegistryTable = Record<string, { id: number }>;

export function compareEntry(kind: Kind, name: string, entries: RegistryTable, backend?: string | null) {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error('compareBackend requires one exact vanilla name');
  const version = backend ?? null;
  const protocol = protocolFor(version ?? undefined);
  const data = version && protocol !== null ? minecraftData(version) : null;
  const table = data && data.version.version === protocol ? (kind === 'item' ? data.itemsByName : data.blocksByName) : null;
  const clientId = Object.hasOwn(entries, name) ? entries[name].id : null;
  const backendId = table && Object.hasOwn(table, name) ? table[name].id : null;
  const availability = !table ? 'backend-unknown'
    : clientId === null ? (backendId === null ? 'neither' : 'backend-only')
    : backendId === null ? 'client-only' : 'both';
  return {
    name, clientId, declaredBackendVersion: version, backendId, availability,
    basis: 'registry-name-only', translationDetection: 'not-probed'
  };
}
