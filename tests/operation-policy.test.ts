import test from 'ava';
import type { Bot } from '#game-runtime';
import type { ServerConfig } from '../src/config.js';
import { accessDecision, operationMetadata, operations, configuredAccessPolicy } from '../src/operation-policy.js';
import { evaluateCapabilities } from '../src/tool-capabilities.js';

const config: ServerConfig = {
  host: '127.0.0.1', port: 29569, username: 'TestBot', auth: 'offline'
};
const flags = { reply: false, shop: false };

test('operation metadata explicitly classifies every side-effect family', t => {
  t.deepEqual(configuredAccessPolicy({}), 'legacy');
  t.deepEqual(configuredAccessPolicy({ accessPolicy: 'restricted' }), 'restricted');
  t.deepEqual(operationMetadata('queue-engineering-plan')?.tags, ['local-write']);
  t.deepEqual(operationMetadata('queue-engineering-plan')?.lock, 'none');
  t.deepEqual(operationMetadata('read-chat')?.tags, ['remote-observe', 'local-memory-write']);
  t.deepEqual(operationMetadata('navigate-to'), {
    name: 'navigate-to', tags: ['game-change', 'background'], lock: 'exclusive', restricted: false, background: true
  });
  t.deepEqual(operationMetadata('get-navigation-status')?.lock, 'bypass');
  t.true(operationMetadata('get-navigation-status')?.tags.includes('cancel-status'));
  t.deepEqual(operationMetadata('get-position')?.tags, ['remote-observe']);
  t.true(operationMetadata('queue-engineering-plan') !== undefined);
  t.is(operationMetadata('definitely-not-a-real-tool'), undefined);
});

test('restricted policy is an explicit side-effect-free allowlist and rejects unknown tools', t => {
  const allowedTags = new Set(['local-read', 'remote-observe', 'cancel-status']);
  for (const operation of operations()) {
    if (!operation.restricted) continue;
    for (const tag of operation.tags) t.true(allowedTags.has(tag), `${operation.name} has side-effecting tag ${tag}`);
    t.false(operation.background, operation.name);
    t.not(operation.lock, 'exclusive', operation.name);
  }
  for (const name of ['get-capabilities', 'get-connection-status', 'get-position', 'get-navigation-status', 'get-task-status', 'list-inventory']) {
    const decision = accessDecision('restricted', name);
    t.true(decision.allowed, name);
    t.true(decision.metadata?.restricted, name);
  }
  for (const name of ['send-chat', 'run-command-and-wait', 'apply-behavior-defaults', 'dig-block', 'move-to-position',
    'queue-engineering-plan', 'apply-work-dispatch', 'run-task', 'recover-task', 'queue-repair', 'write-unknown-file']) {
    const decision = accessDecision('restricted', name);
    t.false(decision.allowed, name);
    if (!decision.allowed) t.regex(decision.reason, /Restricted access policy denies/);
  }
  t.true(accessDecision('legacy', 'send-chat').allowed);
  t.true(accessDecision('legacy', 'write-unknown-file').allowed);
});

test('restricted capabilities intersect protocol/mode gates and never re-enable a tool', t => {
  const restricted: ServerConfig = { ...config, accessPolicy: 'restricted', version: '26.4' };
  const disconnected = evaluateCapabilities(restricted, null, flags);
  t.is(disconnected.info.accessPolicy, 'restricted');
  t.true(disconnected.info.warnings.some(line => /Restricted access policy/.test(line)));
  for (const name of ['get-capabilities', 'get-navigation-status', 'get-position', 'list-inventory']) {
    t.false(disconnected.blocked.has(name), name);
  }
  for (const name of ['send-chat', 'apply-behavior-defaults', 'dig-block', 'queue-engineering-plan', 'plan-build', 'fly-to']) {
    t.true(disconnected.blocked.has(name), name);
    t.regex(disconnected.blocked.get(name)!.reason, /restricted access policy/i, name);
  }
  const creative = { version: '26.4', protocolVersion: 778, game: { gameMode: 'creative' }, creative: { flyTo() {} } } as unknown as Bot;
  const observed = evaluateCapabilities(restricted, creative, flags);
  t.true(observed.blocked.has('fly-to'), 'creative mode must not bypass restricted policy');
  t.false(observed.blocked.has('get-position'));
  const legacy = evaluateCapabilities({ ...config, version: '26.4' }, null, flags);
  t.false(legacy.blocked.has('send-chat'));
  t.true(legacy.blocked.has('plan-build'), 'existing capability gate remains intact in legacy mode');
});
