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
