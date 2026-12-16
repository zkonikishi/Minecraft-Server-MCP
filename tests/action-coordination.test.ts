import test from 'ava';
import sinon from 'sinon';
import { EventEmitter } from 'node:events';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from '#game-runtime';
import type { BotConnection } from '../src/bot-connection.js';
import { ToolFactory, type ToolCallContext } from '../src/tool-factory.js';
import type { HeldAction } from '../src/action-coordinator.js';
import { registerTaskTools } from '../src/tools/task-tools.js';
import { registerPositionTools } from '../src/tools/position-tools.js';

type Handler = (args: Record<string, unknown>) => Promise<{
  content: { text: string }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}>;

function harness(initialBot: object | null = { id: 'bot-a' }) {
  const handlers = new Map<string, Handler>();
  const server = {
    tool: (name: string, _description: unknown, _schema: unknown, handler: Handler) => {
      handlers.set(name, handler);
      return {};
    }
  } as unknown as McpServer;
  const botRef: { current: object | null } = { current: initialBot };
  const check = sinon.stub().resolves({ connected: true });
  const config = {
    host: '127.0.0.1', port: 25565, username: 'TestBot', auth: 'offline' as const,
    accessPolicy: 'legacy' as const
  };
  const connection = {
    checkConnectionAndReconnect: check,
    getBot: () => botRef.current,
    getConfig: () => config,
    isConnected: () => !!botRef.current
  } as unknown as BotConnection;
  const factory = new ToolFactory(server, connection, undefined, config.accessPolicy);
  const register = (name: string, executor: (args: any, context?: ToolCallContext) => Promise<any>) =>
    factory.registerTool(name, 'test tool', {}, executor);
  const call = (name: string, args: Record<string, unknown> = {}) => handlers.get(name)!(args);
  return { factory, handlers, botRef, check, register, call };
}

function gate() {
  let open!: () => void;
  const promise = new Promise<void>(resolve => { open = resolve; });
  return { promise, open };
}

test('exclusive conflict returns busy immediately, applies once and releases after completion', async t => {
  const h = harness();
  const g = gate();
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  let digEffects = 0, placeEffects = 0;
  h.register('dig-block', async () => {
    digEffects++;
    entered();
    await g.promise;
    return h.factory.createResponse('dug');
  });
  h.register('place-block', async () => {
    placeEffects++;
    return h.factory.createResponse('placed');
  });

  const first = h.call('dig-block', { x: 1 });
  await started;
  const busy = await h.call('place-block', { x: 2 });
  t.true(busy.isError);
  t.regex(busy.content[0].text, /busy/i);
  t.deepEqual(busy.structuredContent, { status: 'error', code: 'busy', tool: 'place-block' });
  t.is(digEffects, 1);
  t.is(placeEffects, 0);
  t.is((h.check as sinon.SinonStub).callCount, 1, 'a busy rejection must not reconnect');
  t.deepEqual(h.factory.activeActions(), ['dig-block']);

  g.open();
  const completed = await first;
  t.falsy(completed.isError);
  t.deepEqual(h.factory.activeActions(), []);
  const next = await h.call('place-block', { x: 2 });
  t.falsy(next.isError);
  t.is(placeEffects, 1, 'the rejected call is not queued or replayed');
});

test('shared reads can overlap, but an exclusive action waits for them to finish', async t => {
  const h = harness();
  const reads = gate();
  let enteredBoth!: () => void;
  const both = new Promise<void>(resolve => { enteredBoth = resolve; });
  let observations = 0, digEffects = 0, exclusiveEntered!: () => void;
  const exclusiveStarted = new Promise<void>(resolve => { exclusiveEntered = resolve; });
  const digGate = gate();
  h.register('list-inventory', async () => {
    observations++;
    if (observations === 2) enteredBoth();
    await reads.promise;
    return h.factory.createResponse('inventory');
  });
  h.register('dig-block', async () => {
    digEffects++;
    exclusiveEntered();
    await digGate.promise;
    return h.factory.createResponse('dug');
  });

  const one = h.call('list-inventory', {});
  const two = h.call('list-inventory', {});
  await both;
  t.is(observations, 2);
  const blockedExclusive = await h.call('dig-block', {});
  t.true(blockedExclusive.isError);
  t.regex(blockedExclusive.content[0].text, /busy/i);
  t.is(digEffects, 0);
  reads.open();
  await Promise.all([one, two]);

  const exclusive = h.call('dig-block', {});
  await exclusiveStarted;
  t.is(digEffects, 1);
  const blockedRead = await h.call('list-inventory', {});
  t.true(blockedRead.isError);
  t.is(observations, 2, 'a shared observer cannot start while exclusive owns the bot');
  digGate.open();
  t.falsy((await exclusive).isError);
  t.deepEqual(h.factory.activeActions(), []);
});

test('failed exclusive action releases its permit and successor can run', async t => {
  const h = harness();
  let attempts = 0;
  h.register('dig-block', async () => { attempts++; throw new Error('boom'); });
  h.register('place-block', async () => { attempts++; return h.factory.createResponse('placed'); });
  const failed = await h.call('dig-block', {});
  t.true(failed.isError);
  t.regex(failed.content[0].text, /boom/);
  t.deepEqual(h.factory.activeActions(), []);
  const next = await h.call('place-block', {});
  t.falsy(next.isError);
  t.is(attempts, 2);
});

test('construction and delivery use the same exclusive action permit', async t => {
  const h = harness();
  const buildGate = gate();
  let buildEntered!: () => void;
  const buildStarted = new Promise<void>(resolve => { buildEntered = resolve; });
  let buildEffects = 0, deliveryEffects = 0;
  h.register('execute-build', async () => {
    buildEffects++;
    buildEntered();
    await buildGate.promise;
    return h.factory.createResponse('built');
  });
  h.register('execute-city-delivery', async () => {
    deliveryEffects++;
    return h.factory.createResponse('delivered');
  });

  const build = h.call('execute-build', {});
  await buildStarted;
  const deliveryWhileBuilding = await h.call('execute-city-delivery', {});
  t.true(deliveryWhileBuilding.isError);
  t.regex(deliveryWhileBuilding.content[0].text, /busy/i);
  t.is(buildEffects, 1);
  t.is(deliveryEffects, 0);
  buildGate.open();
  t.falsy((await build).isError);
  const delivery = await h.call('execute-city-delivery', {});
  t.falsy(delivery.isError);
  t.is(deliveryEffects, 1);
});

test('background permit stays held until the job releases it; old session cannot free a replacement', async t => {
  const h = harness();
  const leases: HeldAction[] = [];
  let places = 0;
  h.register('dig-block', async (_args, context) => {
    leases.push(context!.retainAction());
    return h.factory.createResponse('started');
  });
  h.register('place-block', async () => {
    places++;
    return h.factory.createResponse('placed');
  });

  const first = await h.call('dig-block', {});
  t.falsy(first.isError);
  t.deepEqual(h.factory.activeActions(), ['dig-block']);
  t.true((await h.call('place-block', {})).isError);
  t.is(places, 0);

  // The same factory now serves a replacement bot object. Its bot state is
  // independent, so its own exclusive action may start.
  h.botRef.current = { id: 'bot-b' };
  const replacement = await h.call('dig-block', {});
  t.falsy(replacement.isError);
  t.is(leases.length, 2);
  t.deepEqual(h.factory.activeActions(), ['dig-block']);
  t.true((await h.call('place-block', {})).isError);

  // Releasing the old session must not touch the new bot's permit.
  leases[0].release();
  t.deepEqual(h.factory.activeActions(), ['dig-block']);
  t.true((await h.call('place-block', {})).isError);
  leases[1].release();
  t.deepEqual(h.factory.activeActions(), []);
  t.falsy((await h.call('place-block', {})).isError);
  t.is(places, 1);
});

test('reconnect during initial connection rebinds the permit to the new bot session', async t => {
  const h = harness(null);
  const g = gate();
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  h.check.callsFake(async () => {
    if (!h.botRef.current) h.botRef.current = { id: 'bot-after-connect' };
    return { connected: true };
  });
  h.register('dig-block', async () => {
    entered();
    await g.promise;
    return h.factory.createResponse('dug');
  });
  h.register('place-block', async () => h.factory.createResponse('placed'));

  const first = h.call('dig-block', {});
  await started;
  const conflict = await h.call('place-block', {});
  t.true(conflict.isError);
  t.regex(conflict.content[0].text, /busy/i);
  g.open();
  t.falsy((await first).isError);
  t.falsy((await h.call('place-block', {})).isError);
});

test('real run-task holds a background permit across polling/cancel and releases before the next action', async t => {
  const h = harness();
  const events = new EventEmitter();
  const bot = Object.assign(events, {
    health: 20, game: { dimension: 'overworld' }, entity: { position: { x: 1, y: 2, z: 3 } },
    inventory: { items: () => [] as { name: string; count: number }[] }
  });
  h.botRef.current = bot;
  registerTaskTools(h.factory, () => bot as unknown as Bot);
  let places = 0;
  h.register('place-block', async () => { places++; return h.factory.createResponse('placed'); });

  const started = await h.call('run-task', { steps: [{ kind: 'wait', ms: 30000 }] });
  t.falsy(started.isError);
  const taskId = started.structuredContent!.taskId as string;
  t.is(started.structuredContent!.state, 'running');
  t.true(h.factory.activeActions().includes('run-task'));
  t.true((await h.call('place-block', {})).isError);
  t.is(places, 0);

  const status = await h.call('get-task-status', { taskId });
  t.falsy(status.isError);
  t.is(status.structuredContent!.state, 'running');
  const cancelled = await h.call('cancel-task', { taskId });
  t.is(cancelled.structuredContent!.state, 'cancelled');
  t.deepEqual(h.factory.activeActions(), []);
  t.falsy((await h.call('place-block', {})).isError);
  t.is(places, 1);
});

test('recover-task reacquires a permit for the unfinished suffix and cancel releases it', async t => {
  const h = harness();
  const items: { name: string; count: number }[] = [];
  const bot = Object.assign(new EventEmitter(), {
    health: 20, game: { dimension: 'overworld' }, entity: { position: { x: 1, y: 2, z: 3 } },
    inventory: { items: () => items }
  });
  h.botRef.current = bot;
  registerTaskTools(h.factory, () => bot as unknown as Bot);
  h.register('place-block', async () => h.factory.createResponse('placed'));

  const failed = await h.call('run-task', {
    steps: [{ kind: 'inventory', item: 'torch', minimum: 1 }, { kind: 'wait', ms: 30000 }]
  });
  const taskId = failed.structuredContent!.taskId as string;
  t.is(failed.structuredContent!.state, 'failed');
  t.deepEqual(h.factory.activeActions(), [], 'synchronous failure must not leak a permit');

  items.push({ name: 'torch', count: 1 });
  const recovered = await h.call('recover-task', { taskId });
  t.falsy(recovered.isError);
  t.is(recovered.structuredContent!.state, 'running');
  t.true(h.factory.activeActions().includes('recover-task'));
  t.true((await h.call('place-block', {})).isError);
  const cancelled = await h.call('cancel-task', { taskId });
  t.is(cancelled.structuredContent!.state, 'cancelled');
  t.deepEqual(h.factory.activeActions(), []);
  t.falsy((await h.call('place-block', {})).isError);
});

test.serial('jump keeps its exclusive permit until the delayed control release finishes', async t => {
  const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  t.teardown(() => clock.restore());
  const h = harness();
  const bot = { setControlState: sinon.spy() };
  h.botRef.current = bot;
  registerPositionTools(h.factory, () => bot as unknown as Bot);
  let digEffects = 0;
  h.register('dig-block', async () => {
    digEffects++;
    return h.factory.createResponse('dug');
  });

  const jumping = h.call('jump', {});
  await new Promise(resolve => setImmediate(resolve));
  t.true(bot.setControlState.calledWith('jump', true));
  t.is(bot.setControlState.callCount, 1);
  const blocked = await h.call('dig-block', {});
  t.true(blocked.isError);
  t.deepEqual(blocked.structuredContent, { status: 'error', code: 'busy', tool: 'dig-block' });
  t.is(digEffects, 0);

  await clock.tickAsync(249);
  t.is(bot.setControlState.callCount, 1);
  t.is(digEffects, 0);
  await clock.tickAsync(1);
  const completed = await jumping;
  t.falsy(completed.isError);
  t.true(bot.setControlState.calledWith('jump', false));
  const next = await h.call('dig-block', {});
  t.falsy(next.isError);
  t.is(digEffects, 1);
});
