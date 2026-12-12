import test from 'ava';
import sinon from 'sinon';
import { EventEmitter } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from '#game-runtime';
import type { BotConnection } from '../src/bot-connection.js';
import { MessageStore, type StoredMessage } from '../src/message-store.js';
import { ToolFactory } from '../src/tool-factory.js';
import { registerChatTools } from '../src/tools/chat-tools.js';

class CountedStore extends MessageStore {
  readonly observations = new Set<(message: StoredMessage) => void>();

  override observeAdded(listener: (message: StoredMessage) => void): () => void {
    const dispose = super.observeAdded(listener);
    this.observations.add(listener);
    return () => {
      dispose();
      this.observations.delete(listener);
    };
  }
}

function onlyText(content: unknown): string {
  if (!Array.isArray(content) || content.length !== 1) throw new Error('Expected exactly one MCP content item');
  const part = content[0] as { type?: unknown; text?: unknown } | null;
  if (part?.type !== 'text' || typeof part.text !== 'string') throw new Error('Expected MCP text');
  return part.text;
}

test.serial('public command reply repeatedly returns observers and timers to baseline and bounds both histories', async t => {
  const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  const store = new CountedStore();
  const wire = Object.assign(new EventEmitter(), { state: 'play' });
  let notifySent: ((command: string) => void) | undefined;
  let sent = 0;
  const bot = Object.assign(new EventEmitter(), {
    _client: wire,
    chat(command: string) {
      sent++;
      notifySent?.(command);
    }
  });
  let connected = true;
  const connection = {
    checkConnectionAndReconnect: async () => ({ connected })
  } as unknown as BotConnection;
  const getBot = () => bot as unknown as Bot;
  const server = new McpServer({ name: 'command-cleanup-fixture', version: '1' });
  const client = new Client({ name: 'command-cleanup-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const names = [
    [bot, ['end', 'kicked', 'respawn', 'error']],
    [wire, ['end', 'error', 'start_configuration']]
  ] as const;
  // Baseline includes unrelated observers; cleanup may remove only its own listeners.
  const sentinel = () => {};
  for (const [emitter, events] of names) for (const event of events) emitter.on(event, sentinel);
  const stopSentinel = store.observeAdded(sentinel);
  const snapshot = () => ({
    botAndWire: names.flatMap(([emitter, events]) => events.map(event => emitter.listenerCount(event))),
    chat: store.observations.size,
    timers: clock.countTimers()
  });

  try {
    registerChatTools(new ToolFactory(server, connection), getBot, store, () => connected ? getBot() : null);
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const toolNames = (await client.listTools()).tools.map(tool => tool.name);
    t.true(toolNames.includes('run-command-and-wait'));
    t.true(toolNames.includes('read-chat'));
    const baseline = snapshot();
    t.is(baseline.timers, 0);
    const max = store.getMaxMessages();
    t.is(max, 100);
    const cases = ['success', 'hard-timeout', 'disconnect', 'configuration'] as const;

    for (let pass = 0; pass < 24; pass++) {
      for (const how of cases) {
        const tag = `${pass} ${how}`;
        connected = true;
        wire.state = 'play';
        store.addMessage('system', `${tag} old match`);
        const commandSent = new Promise<string>(resolve => { notifySent = resolve; });
        const call = client.callTool({
          name: 'run-command-and-wait',
          arguments: { command: '/oo fixture-read', match: 'match', timeoutMs: 600 }
        });
        t.is(await Promise.race([
          commandSent,
          call.then(() => { throw new Error(`Command did not reach the fixture: ${tag}`); })
        ]), '/oo fixture-read');
        notifySent = undefined;

        const listening = snapshot();
        t.is(listening.chat, baseline.chat + 1, tag);
        t.deepEqual(listening.botAndWire, baseline.botAndWire.map(n => n + 1), tag);
        // The public SDK call has its own deadline; observe the collector's additional quiet timer.
        t.true(listening.timers > baseline.timers, tag);
        store.addMessage('system', `${tag} match first`);
        t.is(clock.countTimers(), listening.timers + 1, tag);

        if (how === 'success' || how === 'hard-timeout') {
          for (let i = 0; i < max + 25; i++) {
            store.addMessage('system', `${tag} row-${i}${how === 'success' ? ' match' : ''}`);
            // Quiet is replaced on every new line, or removed when the only match is evicted.
            const expected = how === 'hard-timeout' && i >= max - 1 ? listening.timers : listening.timers + 1;
            t.is(clock.countTimers(), expected, tag);
          }
          t.is(store.getRecentMessages(max + 1).length, max, tag);
          await clock.tickAsync(how === 'success' ? 250 : 600);
        } else {
          connected = how !== 'disconnect';
          if (how === 'configuration') wire.state = 'configuration';
          (how === 'disconnect' ? bot : wire).emit(how === 'disconnect' ? 'end' : 'start_configuration');
        }

        const result = await call;
        t.is(Boolean(result.isError), how !== 'success', tag);
        const text = onlyText(result.content);
        if (how === 'success') {
          t.deepEqual(text.split('\n'), Array.from({ length: max }, (_, i) =>
            `system: ${tag} row-${i + 25} match`), tag);
        } else if (how === 'hard-timeout') {
          t.is(text, `Failed: Timed out after 600ms waiting for 'match'; received: ` +
            Array.from({ length: max }, (_, i) => `${tag} row-${i + 25}`).join(' | '), tag);
        } else {
          t.is(text, 'Failed: Command reply observation interrupted; no response attributed to this command.', tag);
        }
        t.deepEqual(snapshot(), baseline, tag);
        store.addMessage('system', `${tag} late match`);
        t.deepEqual(snapshot(), baseline, `${tag} after late traffic`);
        await clock.tickAsync(700);
        t.deepEqual(snapshot(), baseline, `${tag} past all deadlines`);
        t.is(store.getRecentMessages(max + 1).length, max, tag);
      }
    }
    t.is(sent, 96);
    connected = true;
    wire.state = 'play';
    const history = await client.callTool({ name: 'read-chat', arguments: { count: max + 1 } });
    const text = onlyText(history.content).trimEnd();
    t.false(Boolean(history.isError));
    t.true(text.startsWith('Found 100 chat message(s):'));
    t.is(text.split('\n').length, max + 2);
    t.true(text.endsWith('23 configuration late match'));
    t.deepEqual(snapshot(), baseline);
  } finally {
    stopSentinel();
    try { await client.close(); }
    finally {
      try { await server.close(); }
      finally { clock.restore(); }
    }
  }
});
