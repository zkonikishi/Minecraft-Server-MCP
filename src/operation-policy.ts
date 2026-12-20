/**
 * Canonical operation inventory for access policy and single-bot action locking.
 *
 * `localReceiptOnly` is a transport detail (does this call need a live bot?), not
 * a safety classification.  Every MCP tool registered by this project therefore
 * has an explicit entry here.  Unknown names remain usable only in legacy mode.
 */
export const ACCESS_POLICY_MODES = ['legacy', 'restricted'] as const;
export type AccessPolicyMode = typeof ACCESS_POLICY_MODES[number];

export type OperationTag =
  | 'local-read'
  | 'local-memory-write'
  | 'local-write'
  | 'remote-observe'
  | 'game-change'
  | 'chat'
  | 'command'
  | 'cancel-status'
  | 'background';

export type ActionLock = 'none' | 'shared' | 'exclusive' | 'bypass';

export interface OperationMetadata {
  readonly name: string;
  readonly tags: readonly OperationTag[];
  readonly lock: ActionLock;
  /** True only for tools that are safe with no persistent, in-memory or game side effect. */
  readonly restricted: boolean;
  readonly background: boolean;
}

interface OperationGroup {
  readonly names: readonly string[];
  readonly tags: readonly OperationTag[];
  readonly lock: ActionLock;
  readonly restricted?: boolean;
  readonly background?: boolean;
}

const GROUPS: readonly OperationGroup[] = [
  {
    // Receipt reads and status polling that do not need the network or mutate state.
    names: [
      'get-capabilities', 'check-version', 'recommend-blueprints', 'get-connection-status', 'get-task-history', 'get-task-status',
      'get-build-status', 'get-blueprint-run', 'get-blueprint-watch', 'get-crop-cycle', 'get-fabrication', 'summarize-blueprint', 'check-dungeon',
      'get-work-shift', 'list-task-templates', 'preview-task', 'list-work-orders',
      'list-city-deliveries', 'city-dispatch-status', 'city-work-status', 'engineering-report',
      'view-work-board'
    ],
    tags: ['local-read'], lock: 'none', restricted: true
  },
  {
    // Pure local computations and reads of already-registered offline designs.
    names: [
      'render-blueprint', 'analyze-room', 'diagnose-circuit', 'export-blueprint', 'export-city', 'interpret-project',
      'plan-city', 'plan-city-supply', 'plan-freight', 'plan-logistics', 'plan-project',
      'plan-villager-supply', 'read-blueprint', 'read-city-project', 'read-repair-plan',
      'route-city', 'scan-rooms', 'search-designs', 'simulate-circuit'
    ],
    tags: ['local-read'], lock: 'none', restricted: true
  },
  {
    // Explicitly side-effect-free remote observation.  Many of these are useful
    // before an operator decides to restart with the legacy full capability set.
    names: [
      'analyze-materials', 'can-craft', 'check-supplies', 'detect-gamemode', 'find-blocks',
      'find-entity', 'find-item', 'get-behavior-profile', 'get-block-info', 'get-bot-view',
      'get-hud', 'get-player-state', 'get-position', 'get-recipe', 'inspect-held-item',
      'inspect-item', 'inspect-project', 'inspect-window-slot', 'list-current-window',
      'list-inventory', 'list-nearby-entities', 'list-recipes', 'measure-position',
      'preview-route', 'search-registry', 'wait-ticks'
    ],
    tags: ['remote-observe'], lock: 'shared', restricted: true
  },
  {
    names: ['get-navigation-status'],
    tags: ['local-read', 'cancel-status'], lock: 'bypass', restricted: true
  },
  {
    // Cancel tools are allowed through the busy gate so they can stop the owner
    // of the active permit.  Their own release is idempotent and id-bound.
    names: [
      'cancel-blueprint-run', 'cancel-build', 'cancel-crop-cycle', 'cancel-plan', 'cancel-task',
      'cancel-work-shift', 'cancel-fabrication', 'stop-blueprint-watch', 'stop-pathfinding'
    ],
    tags: ['cancel-status'], lock: 'bypass'
  },
  {
    // Process-local caches, registries, previews and templates.
    names: [
      'save-task-template', 'delete-task-template', 'preview-task-template', 'get-city-sector',
      'preview-source', 'import-section', 'import-blueprint', 'compose-blueprint', 'plan-courtyard', 'plan-interior', 'plan-interiors',
      'design-redstone', 'design-studio', 'plan-dungeon', 'plan-engineering', 'review-city-dispatch', 'review-work-dispatch'
    ],
    tags: ['local-memory-write'], lock: 'none'
  },
  {
    // Persistent local WorkBoard/design writes.  WorkBoard's own file lock remains
    // the cross-process authority; no global in-memory lock replaces it.
    names: [
      'apply-city-dispatch', 'apply-work-dispatch', 'claim-next-order', 'manage-work-order',
      'queue-blueprint', 'queue-engineering-plan', 'split-work-order', 'save-design',
      'release-city-delivery'
    ],
    tags: ['local-write'], lock: 'none'
  },
  {
    names: [
      'click-window-slot', 'close-current-window', 'craft-item', 'deposit-to-container', 'dig-block',
      'drop-item', 'drop-selected-item', 'enchant-item', 'equip-item', 'execute-fabrication', 'test-redstone', 'execute-blueprint-run',
      'execute-build', 'execute-city-delivery', 'execute-crop-cycle', 'execute-task',
      'execute-work-shift', 'fly-to', 'interact-entity', 'jump', 'list-container',
      'list-villager-trades', 'look-at', 'maid-follow-owner', 'move-in-direction', 'move-to-position',
      'move-window-slot', 'open-block-window', 'pickup-nearest-item', 'place-block',
      'preview-enchantments', 'quick-move-window-slot', 'set-quickbar-slot', 'smelt-item',
      'trade-with-villager', 'use-held-item', 'withdraw-from-container'
    ],
    tags: ['game-change'], lock: 'exclusive'
  },
  {
    // QA-only purchase probe: a concurrent duplicate runId is an idempotent
    // receipt read. Its own busy gate admits at most one distinct click, while
    // the shared permit still blocks exclusive game actions during that click.
    names: ['check-shop-purchase'],
    tags: ['game-change'], lock: 'shared'
  },
  {
    names: ['apply-behavior-defaults'],
    tags: ['command', 'game-change'], lock: 'exclusive'
  },
  {
    names: ['send-chat'],
    tags: ['chat', 'game-change'], lock: 'exclusive'
  },
  {
    names: ['run-command-and-wait'],
    tags: ['command', 'chat'], lock: 'exclusive'
  },
  {
    // These calls keep controlling the bot after returning their initial receipt.
    names: ['navigate-to', 'run-task', 'run-task-template', 'recover-task'],
    tags: ['game-change', 'background'], lock: 'exclusive', background: true
  },
  {
    names: ['watch-blueprint'],
    tags: ['remote-observe', 'local-memory-write', 'background'], lock: 'shared', background: true
  },
  {
    // Live reviews, quotes and circuit probes that may open windows, hold review
    // tickets or write WorkBoard checkpoints.  They already used exclusive=true
    // in the 3.0.0 baseline; the remaining remote mutations are classified here.
    names: [
      'apply-city-refill', 'apply-work-takeover', 'fit-blueprint-terrain', 'plan-blueprint-run',
      'review-fabrication', 'plan-blueprint-stage', 'plan-build', 'plan-crop-cycle', 'plan-project-stage',
      'plan-task', 'plan-work-shift', 'probe-circuit', 'probe-logic-board', 'queue-city-work', 'queue-repair',
      'reconcile-city-delivery', 'reserve-city-delivery', 'review-city-delivery',
      'review-city-refill', 'review-city-resupply', 'review-city-supply', 'review-city-work',
      'sample-circuit', 'survey-city-terrain', 'trace-circuit'
    ],
    tags: ['remote-observe', 'local-memory-write'], lock: 'exclusive'
  },
  {
    // Review/preview calls that change only local caches while reading terrain.
    names: ['observe-area', 'plan-blueprint-repair', 'verify-blueprint-repair', 'review-work-takeover'],
    tags: ['remote-observe', 'local-memory-write'], lock: 'shared'
  },
  {
    names: ['inspect-blueprint', 'survey-build-site', 'find-build-sites', 'view-build-layer'],
    tags: ['remote-observe'], lock: 'shared'
  },
  {
    names: ['survey-warehouses'],
    tags: ['remote-observe', 'game-change'], lock: 'exclusive'
  },
  {
    names: ['read-chat'],
    tags: ['remote-observe', 'local-memory-write'], lock: 'shared'
  }
];

function buildOperations(): ReadonlyMap<string, OperationMetadata> {
  const result = new Map<string, OperationMetadata>();
  for (const group of GROUPS) {
    for (const name of group.names) {
      if (result.has(name)) throw new Error(`Duplicate operation metadata: ${name}`);
      result.set(name, Object.freeze({
        name,
        tags: Object.freeze([...group.tags]),
        lock: group.lock,
        restricted: group.restricted === true,
        background: group.background === true
      }));
    }
  }
  return result;
}

const OPERATIONS = buildOperations();
export const OPERATION_NAMES: readonly string[] = Object.freeze([...OPERATIONS.keys()].sort());

/** Registered only when MCP_ENGINEERING_ROOT and a named instance provide a WorkBoard. */
const WORK_BOARD_OPERATIONS = new Set([
  'apply-city-dispatch', 'apply-city-refill', 'apply-work-dispatch', 'apply-work-takeover',
  'cancel-work-shift', 'city-dispatch-status', 'city-work-status', 'claim-next-order',
  'engineering-report', 'execute-city-delivery', 'execute-work-shift', 'get-work-shift',
  'list-city-deliveries', 'list-work-orders', 'manage-work-order', 'plan-work-shift',
  'queue-blueprint', 'queue-city-work', 'queue-engineering-plan', 'queue-repair',
  'reconcile-city-delivery', 'release-city-delivery', 'reserve-city-delivery',
  'review-city-delivery', 'review-city-dispatch', 'review-city-refill', 'review-city-resupply',
  'review-work-dispatch', 'review-work-takeover', 'save-design', 'search-designs',
  'split-work-order', 'view-work-board'
]);
const SHOP_QA_OPERATIONS = new Set(['check-shop-purchase']);

export function operationMetadata(name: string): OperationMetadata | undefined {
  return OPERATIONS.get(name);
}

export function operations(): readonly OperationMetadata[] {
  return OPERATION_NAMES.map(name => OPERATIONS.get(name)!);
}

export function configuredAccessPolicy(config: { accessPolicy?: AccessPolicyMode }): AccessPolicyMode {
  return config.accessPolicy === 'restricted' ? 'restricted' : 'legacy';
}

export type RegistrationRequirement = 'builtin' | 'work-board' | 'shop-qa';

export function registrationRequirement(name: string): RegistrationRequirement | undefined {
  if (!OPERATIONS.has(name)) return undefined;
  if (WORK_BOARD_OPERATIONS.has(name)) return 'work-board';
  if (SHOP_QA_OPERATIONS.has(name)) return 'shop-qa';
  return 'builtin';
}

export function unregisteredReason(name: string): string | null {
  const requirement = registrationRequirement(name);
  if (requirement === 'work-board') {
    return 'Not registered in this process: start with --instance-id and --instance-root and set MCP_ENGINEERING_ROOT to a shared engineering directory.';
  }
  if (requirement === 'shop-qa') {
    return 'Not registered in this process: set MCP_ENABLE_SHOP_CHECK=1 for the isolated 26.3 shop QA profile.';
  }
  return null;
}

export type AccessDecision =
  | { allowed: true; metadata: OperationMetadata | undefined }
  | { allowed: false; reason: string; alternative: string; metadata: OperationMetadata | undefined };

export function accessDecision(policy: AccessPolicyMode, name: string): AccessDecision {
  const metadata = operationMetadata(name);
  if (policy !== 'restricted') return { allowed: true, metadata };
  if (!metadata) {
    return {
      allowed: false, metadata,
      reason: `Restricted access policy denies unclassified tool '${name}'.`,
      alternative: 'Start a new process with --access-policy legacy only when the full bot capability is intended.'
    };
  }
  if (!metadata.restricted) {
    return {
      allowed: false, metadata,
      reason: `Restricted access policy denies '${name}' (${metadata.tags.join(', ')}).`,
      alternative: 'Start a new process with --access-policy legacy only when the full bot capability is intended.'
    };
  }
  return { allowed: true, metadata };
}
