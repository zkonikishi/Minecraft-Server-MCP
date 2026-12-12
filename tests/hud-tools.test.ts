import test from 'ava';
import { EventEmitter } from 'node:events';
import type { Bot } from '#game-runtime';
import { observeHud, readHud } from '../src/tools/hud-tools.js';

test('HUD is session scoped, bounded, and handles title clears, NBT and deleted bars', t => {
  const wire = new EventEmitter();
  const events = Object.assign(new EventEmitter(), {
    _client: wire, scoreboard: {sidebar: {title:'Coins', items: Array(20).fill({name:'player', value:10})}}
  });
  const bot = events as unknown as Bot;
  observeHud(bot);
  observeHud(bot);
  t.is(wire.listenerCount('action_bar'), 1);
  events.emit('title', 'Hello', 'title');
  wire.emit('action_bar', {text:{type:'compound', value:{text:{type:'string', value:'a'.repeat(4096)}}}});
  for (let i = 0; i < 9; i++) events.emit('bossBarCreated', {entityUUID:String(i), health:1,title:'Goal',color:'red'});
  const one = readHud(bot) as {lastSeen: {title?: {text:string}; actionBar:{text:string}}; bossBars: unknown[]; sidebar:{rows:unknown[]}};
  t.is(one.lastSeen.title?.text, 'Hello');
  t.is(one.lastSeen.actionBar.text.length, 256);
  t.is(one.bossBars.length, 8);
  t.is(one.sidebar.rows.length, 15);
  events.emit('title_clear');
  events.emit('bossBarDeleted', {entityUUID:'7'});
  const two = readHud(bot) as typeof one;
  t.is(two.lastSeen.title, undefined);
  t.is(two.bossBars.length, 7);
  events.emit('end', 'closed');
  t.is(wire.listenerCount('action_bar'), 0);
  t.is(readHud(bot), null);
});
