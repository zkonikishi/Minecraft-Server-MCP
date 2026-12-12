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

export function operationEvidence(mode: string, protocol: number | null, backend: string | null | undefined, client: string | undefined | null) {
  const key = mode + ':' + protocol + ':' + (mode === 'native' ? client : backend);
  const items = verified.get(key);
  return {
    basis: 'isolated-fixture', version: '2.2.0', route: key,
    actions: Object.fromEntries(actions.map(action => [action, items?.includes(action) ? 'passed' : 'untested']))
  };
}
