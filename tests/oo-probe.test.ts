import test from 'ava';
import { EventEmitter } from 'node:events';
import type { Bot } from '#game-runtime';
import { guideMatches, observeOo } from '../src/tools/oo-probe.js';

const str = (value: string) => ({ type: 'string', value });
function setup() {
  const wire = new EventEmitter();
  const commands: string[] = [];
  const emitter = Object.assign(new EventEmitter(), { _client: wire, chat: (s: string) => commands.push(s),
    entities: { 55: { name: 'villager', position: {} } }, entity: { position: { distanceTo: () => 2 } },
    activateEntity: async () => { commands.push('right-click'); } });
  return { wire, commands, emitter, bot: emitter as unknown as Bot };
}
test('OO guide requires an inline matching title AND action list; nested click text is not the title', t => {
  const fields = { title: str('服务器指南'), actions: { type: 'list', value: { type: 'compound', value: [{}] } } };
  const pkt = (value: unknown) => ({ dialog: { data: { type: 'compound', value } } });
  t.true(guideMatches(pkt(fields), '服务器指南'));
  t.false(guideMatches(pkt(fields), '草稿'));
  t.false(guideMatches(pkt({ title: fields.title }), '服务器指南'));
  t.false(guideMatches({ dialog: { dialog: 7 } }, '服务器指南'));
});
test('OO reader denial decodes heterogeneous text without using click URL; player chat cannot pass it', async t => {
  const { wire, bot, emitter } = setup();
  const result = observeOo(bot, 'core-reader-permission', '', 25);
  emitter.emit('messagestr', 'Missing permission: oocore.core.view', 'chat');
  const content = { type: 'compound', value: { text: str(''), extra: { type: 'list', value: { type: 'compound', value: [
    { '': str('Missing permission: ') }, { text: str('oocore.core.view'), click_event: { command: 'unused' } }
  ] } } } };
  wire.emit('system_chat', { content, isActionBar: false });
  t.is((await result).status, 'passed');
  t.is(wire.listenerCount('system_chat'), 0);
  const missing = observeOo(bot, 'core-reader-permission', '', 20);
  emitter.emit('messagestr', 'Missing permission: oocore.core.view', 'chat');
  wire.emit('system_chat', { content, isActionBar: true });
  t.is((await missing).status, 'unknown');
});
test('OO reader denial cannot hide a subsequent privileged result in the same observation', async t => {
  const { bot, emitter } = setup();
  const result = observeOo(bot, 'core-reader-permission', '', 100);
  emitter.emit('messagestr', 'Missing permission: oocore.core.view', 'system');
  emitter.emit('messagestr', 'OOCore 1.8 | DOWN | abi=1', 'system');
  t.is((await result).status, 'failed');
});
test('OONPC distinguishes missing module, stale entity and first/return dialogue', async t => {
  const { bot, emitter, commands } = setup();
  const missing = observeOo(bot, 'npc-entry', '', 100);
  emitter.emit('messagestr', 'Unknown OO module: oonpc', 'system');
  t.is((await missing).status, 'failed');
  t.is((await observeOo(bot, 'npc-first', '', 100, 999)).status, 'failed');
  const result = observeOo(bot, 'npc-return', '', 100, 55);
  emitter.emit('messagestr', '主城向导：第一次来主城？我可以带你认认路。', 'system');
  t.is((await result).status, 'failed');
  t.deepEqual(commands, ['/oo oonpc', 'right-click']);
  const first = observeOo(bot, 'npc-first', '', 100, 55);
  emitter.emit('messagestr', '主城向导：第一次来主城？我可以带你认认路。', 'system');
  t.is((await first).status, 'passed');
  const again = observeOo(bot, 'npc-return', '', 100, 55);
  emitter.emit('messagestr', '主城向导：回来啦。还要再听一遍介绍吗？', 'system');
  t.is((await again).status, 'passed');
});

test('intro uses only the displayed choice after a first greeting and only once', async t => {
  const { bot, commands, wire } = setup();
  const call = observeOo(bot, 'npc-hear-intro', '', 300, 55);
  const send = (content: unknown, isActionBar = false) => wire.emit('system_chat', { content, isActionBar });
  const command = '/oo oonpc choose 00000000-0000-4000-8000-000000000055';
  const choice = (action: string, cmd = command, text = '[介绍主城]') => ({ type: 'compound', value: {
    text: str(text), click_event: { type: 'compound', value: { action: str(action), command: str(cmd) } }
  } });
  const reply = str('这里是主城出生点。迷路时可以回到这里找我。');
  send(choice('run_command'));
  send(str('主城向导：第一次来主城？我可以带你认认路。'));
  send(choice('open_url')); send(choice('run_command', '/other')); send(choice('run_command', command, '[其他]'));
  send(choice('run_command'), true); send(reply);
  t.deepEqual(commands, ['right-click']);
  send(choice('run_command')); send(choice('run_command')); send(reply);
  t.deepEqual(commands, ['right-click', command]);
  t.deepEqual(await call, { probe: 'npc-hear-intro', status: 'passed', evidence: 'first-visit-then-displayed-intro-then-confirmation' });
  t.is(wire.listenerCount('system_chat'), 0);
});
test('intro cannot start from an already returning player', async t => {
  const { bot, commands, wire } = setup();
  const call = observeOo(bot, 'npc-hear-intro', '', 100, 55);
  wire.emit('system_chat', { content: str('主城向导：回来啦。还要再听一遍介绍吗？'), isActionBar: false });
  t.is((await call).status, 'failed');
  t.deepEqual(commands, ['right-click']);
});
