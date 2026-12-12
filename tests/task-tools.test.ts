import { EventEmitter } from 'node:events';
import test from 'ava';
import sinon from 'sinon';
import type { Bot } from '#game-runtime';
import { Task, plan } from '../src/tools/task-tools.js';

const fixture = () => Object.assign(new EventEmitter(), {
  health: 20, game: {dimension:'overworld'}, entity:{position:{x:1,y:2,z:3}}, inventory:{items: () => []}
}) as unknown as Bot;

test('plans are bounded and never execute arbitrary actions', t => {
  for (const value of [[], [{kind:'command'}], [{kind:'wait', ms:0}], Array(17).fill({kind:'position'})]) {
    t.false(plan.safeParse(value).success);
  }
});

test.serial('recover retries the unmet condition, not completed steps', async t => {
  const clock = sinon.useFakeTimers();
  t.teardown(() => clock.restore());
  const bot = fixture();
  const task = new Task(plan.parse([{kind:'position'}, {kind:'inventory', item:'torch', minimum:2}]), bot);
  await clock.tickAsync(10);
  t.is(task.report().reason, 'insufficient_items');
  t.is(task.report().completed, 1);
  const next = fixture();
  Object.assign(next.inventory, {items: () => [{name:'torch', count:2}]});
  Object.assign(next.entity.position, {x:99});
  task.recover(next);
  await clock.tickAsync(10);
  t.is(task.report().state, 'completed');
  t.is(task.report().receipts[0]?.x, 1);
  t.is(next.listenerCount('end'), 0);
  t.throws(() => task.recover(next));
});

test.serial('cancellation and interrupted waits remove timers and respect dimensions', async t => {
  const clock = sinon.useFakeTimers();
  t.teardown(() => clock.restore());
  const bot = fixture();
  const task = new Task(plan.parse([{kind:'wait', ms:1000}]), bot);
  bot.emit('death');
  t.is(task.report().state, 'failed');
  Object.assign(bot.game, {dimension:'nether'});
  t.throws(() => task.recover(bot));
  task.recover(fixture());
  task.cancel();
  await clock.tickAsync(2000);
  t.is(task.report().completed, 0);
  t.is(task.report().state, 'cancelled');
  t.is(clock.countTimers(), 0);
});
