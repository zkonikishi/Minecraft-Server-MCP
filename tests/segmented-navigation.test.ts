import test from 'ava';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import sinon from 'sinon';
import type { Bot } from '#game-runtime';
import { connectedToolFixture } from './helpers/connected-tool-fixture.js';
import { registerPositionTools } from '../src/tools/position-tools.js';

const registry = createRequire(import.meta.url)('prismarine-registry')('26.4');

function harness() {
  const { mockServer, factory } = connectedToolFixture();
  const events = new EventEmitter();
  const original = { original: true };
  const pf = {
    goal: null as unknown,
    movements: original as unknown,
    setMovements(value: unknown) { this.movements = value; },
    setGoal(value: unknown) { this.goal = value; events.emit('goal_updated', value); }
  };
  const bot = Object.assign(events, {
    pathfinder: pf, registry, entity: { position: { x: 0.5, y: 64, z: 0.5 }, isInWater: false },
    blockAt: () => ({ name: 'air' }), setControlState: sinon.spy(), oxygenLevel: 20
  });
  registerPositionTools(factory, () => bot as unknown as Bot);
  const call = async (name: string, args = {}) => {
    const handler = mockServer.tool.getCalls().find(c => c.args[0] === name)!.args[3];
    const response = await handler(args);
    // Keep this legacy helper's text-on-error contract; structured error codes
    // are asserted directly in tool-factory/action-coordination tests.
    return response.isError ? response.content[0].text : response.structuredContent ?? response.content[0].text;
  };
  const start = (opts = {}) => call('navigate-to', { x: 16, y: 64, z: 0, ...opts });
  const status = (opts = {}) => call('get-navigation-status', opts);
  const stop = () => call('stop-pathfinding');
  const arrive = async (x: number, y: number) => {
    bot.entity.position = { x, y, z: 0 };
    bot.emit('goal_reached', pf.goal);
    pf.goal = null;
    await Promise.resolve();
  };
  return { bot, pf, original, start, status, stop, arrive, call };
}

test('segments follow terrain but the final goal checks elevation and restores movement rules', async t => {
  const h = harness();
  t.teardown(h.stop);
  const first = await h.start({ x: 36, segmentLength: 16 });
  t.is(first.waypoint.y, null);
  t.like(h.pf.movements, { canDig: false, allowParkour: false, scafoldingBlocks: [], maxDropDown: 2 });
  h.bot.emit('path_reset', 'block_updated');
  await h.arrive(14, 65);
  await h.arrive(29, 66);
  t.is((await h.status()).waypoint.y, 64);
  await h.arrive(36, 66);
  t.is((await h.status()).state, 'running');
  await h.arrive(36, 64);
  t.like(await h.status(), { state: 'arrived', segments: 3, replans: 1, remainingBlocks: 0 });
  t.is(h.pf.movements, h.original);
  t.deepEqual(h.bot.eventNames(), []);
});

test('a queued no-path recovery cannot reclaim a replacement goal', async t => {
  const h = harness();
  t.teardown(h.stop);
  await h.start();
  h.bot.emit('path_update', { status: 'noPath', path: [] });
  const next = { follow: true };
  h.pf.setGoal(next);
  await Promise.resolve();
  t.is(h.pf.goal, next);
  t.like(await h.status(), { state: 'cancelled', reason: 'replaced', retries: 0 });
  t.deepEqual(h.bot.eventNames(), []);
});

test('a running segmented route holds the action permit while status and stop stay available', async t => {
  const h = harness();
  t.teardown(h.stop);
  const running = await h.start({ x: 36, timeoutMs: 30000 });
  t.is(running.state, 'running');
  const before = h.bot.setControlState.callCount;
  const blocked = await h.call('move-in-direction', { direction: 'forward', duration: 1 });
  t.regex(String(blocked), /busy/i);
  t.is(h.bot.setControlState.callCount, before, 'manual movement must not touch controls while navigation owns the bot');
  t.like(await h.status(), { state: 'running' });
  const stopped = await h.stop();
  t.regex(String(stopped), /Pathfinding goal cleared/);
  t.like(await h.status(), { state: 'cancelled', reason: 'stopped' });
  const moved = await h.call('move-in-direction', { direction: 'forward', duration: 1 });
  t.false(String(moved).startsWith('Failed:'));
  t.true(h.bot.setControlState.calledWith('forward', true), 'the permit is released when the stopped route actually ends');
});

test('no path including an empty plan is a bounded failure, never an arrival', async t => {
  const h = harness();
  t.teardown(h.stop);
  const route = await h.start({ x: 120, maxRetries: 1 });
  h.bot.emit('path_update', { status: 'noPath', path: [] });
  await Promise.resolve();
  const retry = await h.status();
  t.not(retry.waypoint.z, route.waypoint.z);
  h.bot.emit('path_update', { status: 'noPath', path: [] });
  await Promise.resolve();
  t.like(await h.status(), { state: 'failed', reason: 'no_path', retries: 1 });
  t.is(h.pf.goal, null);
  t.is(h.pf.movements, h.original);
});

test('busy, idle, stopped, superseded and disconnected routes are distinguishable', async t => {
  const h = harness();
  t.teardown(h.stop);
  t.is((await h.status()).state, 'idle');
  const first = await h.start();
  t.regex(await h.start(), /busy/);
  await h.stop();
  t.like(await h.status({ routeId: first.routeId }), { state: 'cancelled', reason: 'stopped' });
  await h.start();
  t.regex(await h.status({ routeId: first.routeId }), /not found/);
  h.bot.emit('end', 'closed');
  t.like(await h.status(), { state: 'cancelled', reason: 'disconnected' });
  t.deepEqual(h.bot.eventNames(), []);
});

test.serial('stall recovery is bounded by a global deadline and cleans up the watchdog', async t => {
  const clock = sinon.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  const h = harness();
  try {
    await h.start({ timeoutMs: 3000, stallMs: 1600 });
    clock.tick(1700);
    t.like(await h.status(), { retries: 1, lastReset: 'stuck' });
    clock.tick(1400);
    t.like(await h.status(), { state: 'failed', reason: 'timeout' });
    t.is(h.pf.goal, null);
    t.is(clock.countTimers(), 0);
  } finally {
    await h.stop();
    clock.restore();
  }
});

test.serial('surface mode releases jump on cancellation; low air terminates a submerged leg', async t => {
  const clock = sinon.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  const h = harness();
  try {
    h.bot.blockAt = () => ({ name: 'water' });
    const first = await h.start({ water: 'surface' });
    t.true(first.surfacing);
    t.true(h.bot.setControlState.calledWith('jump', true));
    await h.stop();
    t.true(h.bot.setControlState.lastCall.calledWith('jump', false));
    h.bot.blockAt = () => ({ name: 'air' });
    await h.start({ water: 'surface' });
    h.bot.blockAt = () => ({ name: 'water' });
    h.bot.entity.isInWater = true;
    h.bot.oxygenLevel = 4;
    clock.tick(250);
    t.like(await h.status(), { state: 'failed', reason: 'low_oxygen' });
    t.is(clock.countTimers(), 0);
  } finally {
    await h.stop();
    clock.restore();
  }
});

test('moving entities trigger a rate-limited replan on the same leg', async t => {
  const h = harness();
  t.teardown(h.stop);
  await h.start();
  const goal = h.pf.goal;
  const crossing = { position: { x: 1.5, y: 64, z: 0.5 }, type: 'player' };
  h.bot.emit('path_update', { status: 'success', path: [crossing.position] });
  h.bot.emit('entityMoved', crossing);
  h.bot.emit('entityMoved', crossing);
  await Promise.resolve();
  t.like(await h.status(), { state: 'running', lastReset: 'entity_moved', replans: 1, retries: 0 });
  t.is(h.pf.goal, goal);
});

test('start at target is immediate and unsupported coordinates do not schedule travel', async t => {
  const h = harness();
  t.teardown(h.stop);
  t.regex(await h.start({ x: 90000000 }), /Invalid tool arguments/);
  t.like(await h.start({ x: 0, range: 0 }), { state: 'arrived', remainingBlocks: 0 });
  t.is(h.pf.movements, h.original);
  t.deepEqual(h.bot.eventNames(), []);
});
