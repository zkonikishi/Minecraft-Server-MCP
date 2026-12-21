// Release test observations, not the permissions or plugin inventory of a live server.
const actions = ['placed', 'dug', 'crafted', 'deposited', 'withdrawn', 'arrived', 'task', 'trade', 'enchant'] as const;
const baseline = actions.slice(0, 7);
const verified = new Map<string, readonly string[]>([
  ['native:778:26.4', baseline],
  ['via-plugin:340:26.4', baseline],
  ['via-plugin:754:26.4', baseline],
  ['via-plugin:766:26.4', baseline],
  ['via-plugin:777:26.4', actions],
  ['via-proxy:777:26.4', actions]
]);

// Verified on the listed fixture components, not a live plugin inventory.
const via331 = new Set<string>();
function record(mode: 'via-plugin' | 'via-proxy', backend: string, protocols: number[]) {
  for (const id of protocols) via331.add(mode + ':' + id + ':' + backend);
}
record('via-plugin', '26.4', [47, 340, 754, 766, 774, 776, 777, 778, 779]);
record('via-plugin', '26.4.1', [47, 340, 754, 758, 762, 763, 766, 769, 774, 775, 776, 777, 778, 779]);
record('via-proxy', '26.4', [774, 776, 777, 779]);
record('via-proxy', '26.4.1', [766, 774, 775, 776, 777, 778, 779]);

export function needsViaConfig(mode: string, protocol: number | null, backend: string | null | undefined) {
  return mode === 'via-proxy' && backend === '26.4.1' && (protocol === 766 || protocol === 774);
}

export function operationEvidence(mode: string, protocol: number | null, backend: string | null | undefined, client: string | undefined | null) {
  const key = mode + ':' + protocol + ':' + (mode === 'native' ? client : backend);
  const recent = via331.has(key);
  const items = recent ? (protocol === 777 ? actions : baseline) : verified.get(key);
  const fixtureComponents = !recent ? null : mode === 'via-proxy'
    ? ['ViaProxy 3.5.1', ...(needsViaConfig(mode, protocol, backend) ? ['MCPViaConfig 3.3.2'] : [])]
    : ['ViaVersion 5.13.2', 'ViaBackwards 5.13.2', 'ViaRewind 4.2.1'];
  return {
    basis: 'isolated-fixture', version: needsViaConfig(mode, protocol, backend) ? '3.3.2' : recent ? '3.3.1' : '2.2.0', route: key, fixtureComponents,
    actions: Object.fromEntries(actions.map(action => [action, items?.includes(action) ? 'passed' : 'untested']))
  };
}
