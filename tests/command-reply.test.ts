import test from 'ava';
import { MessageStore } from '../src/message-store.js';
import { observeCommandReply } from '../src/tools/command-reply.js';

function fakeClock() {
  let current = 0, id = 0;
  const queue = new Map<number, { at: number; callback: () => void }>();
  return {
    clock: {
      now: () => current,
      schedule(callback: () => void, delay: number) {
        const key = id++;
        queue.set(key, { at: current + delay, callback });
        return () => { queue.delete(key); };
      }
    },
    advance(to: number) {
      for (;;) {
        const first = [...queue].sort((a,b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!first || first[1].at > to) break;
        current = first[1].at;
        queue.delete(first[0]);
        first[1].callback();
      }
      current = to;
    },
    pending: () => queue.size
  };
}

test('observe before sending and ignore same-clock history; late lines extend the intact quiet window', async t => {
  const f = fakeClock(), s = new MessageStore();
  s.addMessage('system', 'old READY');
  const p = observeCommandReply(s, () => s.addMessage('system','new ready'), 'READY', 1000, f.clock);
  let finished = false;
  void p.then(() => { finished = true; });
  f.advance(249);
  s.addMessage('system', 'second line');
  f.advance(498);
  await Promise.resolve();
  t.false(finished);
  f.advance(499);
  const r = await p;
  t.is(r.kind, 'matched');
  t.deepEqual(r.messages.map(m => m.content), ['new ready','second line']);
  t.is(f.pending(), 0);
});

test('no match has only the hard timeout and keeps partial new lines', async t => {
  const f = fakeClock(), s = new MessageStore();
  s.addMessage('system','old ready');
  const p = observeCommandReply(s, () => {}, 'ready', 500, f.clock);
  f.advance(100);
  s.addMessage('system','not a match');
  t.is(f.pending(), 1);
  f.advance(500);
  const r = await p;
  t.is(r.kind, 'timeout');
  t.deepEqual(r.messages.map(m => m.content), ['not a match']);
  s.addMessage('system', 'after timeout ready');
  t.is(f.pending(), 0);
});

test('ring saturation still extends quiet and evicts the first matching line',async t => {
  const f = fakeClock(), s = new MessageStore();
  const p = observeCommandReply(s, () => s.addMessage('system','ready'), 'ready', 900, f.clock);
  f.advance(200);
  for (let i=0; i<100; i++) s.addMessage('system', 'row '+i);
  t.is(f.pending(), 1);
  f.advance(900);
  const r = await p;
  t.is(r.kind,'timeout');
  t.is(r.messages.length,100);
  t.is(r.messages.at(0)?.content,'row 0');
  t.is(r.messages.at(-1)?.content,'row 99');
});

test('an apparent match cannot stretch the deadline to fit a quiet window',async t => {
  const f = fakeClock(), s = new MessageStore();
  const p = observeCommandReply(s, () => {}, undefined, 400, f.clock);
  f.advance(150);
  s.addMessage('system', 'arrives 250ms before deadline');
  t.is(f.pending(), 1);
  f.advance(400);
  t.is((await p).kind, 'timeout');
});

test('sending error unsubscribes without leaving pending timers', async t => {
  const f = fakeClock(), s = new MessageStore();
  const p = observeCommandReply(s, () => {
    s.addMessage('system','sync reply');
    throw new Error('send failed');
  }, undefined, 500, f.clock);
  await t.throwsAsync(p, {message:'send failed'});
  s.addMessage('system', 'ignored');
  t.is(f.pending(), 0);
});
