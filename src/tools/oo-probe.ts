import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';

const commands = {
  'core-router': '/oo',
  'core-reader-permission': '/oo core',
  'engine-guide': '/oo engine guide',
  'npc-entry': '/oo oonpc'
} as const;
type Probe = keyof typeof commands | 'npc-first' | 'npc-return' | 'npc-hear-intro';
type Tag = { type?: string; value?: unknown };
function record(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' ? v as Record<string, unknown> : {};
}
// NBT heterogeneous text lists may wrap string children in a compound with the empty key.
// Read visible literal text and extras only: never traverse click_event, hover data or commands.
function visible(tag: Tag, depth = 0): string {
  if (depth > 12) return '';
  if (tag.type === 'string') return typeof tag.value === 'string' ? tag.value.slice(0, 512) : '';
  if (tag.type !== 'compound') return '';
  const v = record(tag.value);
  let out = visible(record(v.text ?? v['']), depth + 1);
  const extra = record(record(v.extra).value);
  if (Array.isArray(extra.value)) for (const child of extra.value.slice(0, 32)) {
    if (out.length >= 512) break;
    out += visible({ type: extra.type as string, value: child }, depth + 1);
  }
  return out.slice(0, 512);
}
export function guideMatches(packet: unknown, title: string) {
  const dialog = record(record(record(packet).dialog).data);
  const fields = record(dialog.value);
  const list = record(record(fields.actions).value).value;
  return dialog.type === 'compound' && visible(record(fields.title)) === title &&
    Array.isArray(list) && list.length > 0;
}
export async function observeOo(bot: Bot, probe: Probe, title: string, timeoutMs: number, entityId?: number) {
  return new Promise<{probe: Probe; status: 'passed' | 'failed' | 'unknown'; evidence: string}>(resolve => {
    let denied = false;
    let intro: 'opening' | 'choice' | 'reply' = 'opening';
    const end = (status: 'passed' | 'failed' | 'unknown', evidence: string) => {
      clearTimeout(timer);
      bot.off('messagestr', message).off('end', interrupted).off('kicked', interrupted).off('respawn', interrupted);
      bot._client.off('show_dialog', dialog).off('system_chat', wire);
      resolve({ probe, status, evidence });
    };
    const interrupted = () => end('unknown', 'session-interrupted');
    const dialog = (pkt: unknown) => {
      if (probe !== 'engine-guide') return;
      const matches = guideMatches(pkt, title);
      end(matches ? 'passed' : 'failed', matches ? 'matching-inline-dialog-with-actions' : 'different-or-unsupported-dialog');
    };
    const wire = (pkt: { content: Tag; isActionBar: boolean }) => {
      if (pkt.isActionBar) return;
      const text = visible(pkt.content);
      if (probe !== 'npc-hear-intro') return message(text, 'system');
      if (text === '主城向导：回来啦。还要再听一遍介绍吗？') return end('failed', 'unexpected-return-before-intro');
      if (intro === 'opening' && text === '主城向导：第一次来主城？我可以带你认认路。') intro = 'choice';
      else if (intro === 'choice' && text === '[介绍主城]') {
        const event = record(record(record(pkt.content.value).click_event).value);
        const command = record(event.command).value;
        if (record(event.action).value !== 'run_command' || typeof command !== 'string' ||
            !/^\/oo oonpc choose [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(command) || command.includes('\n')) return;
        intro = 'reply';
        try { bot.chat(command); } catch { interrupted(); }
      } else if (intro === 'reply' && text === '这里是主城出生点。迷路时可以回到这里找我。') {
        end('passed', 'first-visit-then-displayed-intro-then-confirmation');
      }
    };
    const message = (text: string, position: string) => {
      if (position !== 'system') return; // Never treat player chat or an action bar as a receipt.
      if (probe === 'core-router' && /^OOCore [^\s]+ \| \/oo <core\|<module>>$/.test(text)) end('passed', 'core-version-banner');
      if (probe === 'core-reader-permission') {
        if (text === 'Missing permission: oocore.core.view') denied = true;
        if (/^OOCore .* \| .*abi=/.test(text)) end('failed', 'reader-received-privileged-diagnostics');
      }
      if (probe === 'npc-first' || probe === 'npc-return') {
        const first = text === '主城向导：第一次来主城？我可以带你认认路。';
        const again = text === '主城向导：回来啦。还要再听一遍介绍吗？';
        if (first || again) end(first === (probe === 'npc-first') ? 'passed' : 'failed', first ? 'first-visit-dialogue' : 'return-visit-dialogue');
      }
      if (probe === 'npc-entry' && text === '右键主城向导开始交谈。') end('passed', 'guide-interaction-hint');
      const module = probe === 'npc-entry' ? 'oonpc' : probe === 'engine-guide' ? 'engine' : '';
      if (module && text.split(';')[0] === 'Unknown OO module: ' + module) end('failed', 'module-not-routed');
    };
    const timer = setTimeout(() => denied ? end('passed', 'reader-denied-core-view') : end('unknown', probe === 'npc-hear-intro' ? 'timeout-waiting-for-' + intro : 'no-matching-response-before-deadline'), timeoutMs);
    bot.on('messagestr', message).once('end', interrupted).once('kicked', interrupted).once('respawn', interrupted);
    bot._client.on('show_dialog', dialog).on('system_chat', wire);
    try {
      if (probe === 'npc-first' || probe === 'npc-return' || probe === 'npc-hear-intro') {
        const target = entityId == null ? null : bot.entities[entityId];
        if (!target || target.name !== 'villager' || !(bot.entity.position.distanceTo(target.position) <= 4))
          return end('failed', 'explicit-nearby-villager-required');
        void bot.activateEntity(target).catch(interrupted);
      } else bot.chat(commands[probe]);
    } catch { end('unknown', 'action-not-confirmed'); }
  });
}
export function registerOoProbe(factory: ToolFactory, getBot: () => Bot) {
  let busy = false;
  factory.registerTool('oo-player-probe', 'Run a fixed non-admin OO acceptance command on the connected loopback fixture. Only npc-hear-intro selects the displayed OONPC introduction and records progress for this player.', {
    probe: z.enum(['core-router', 'core-reader-permission', 'engine-guide', 'npc-entry', 'npc-first', 'npc-return', 'npc-hear-intro']),
    entityId: z.number().int().nonnegative().optional().describe('Previously identified fixture guide ID; required for first/return interaction'),
    title: z.string().trim().min(1).max(128).default('服务器指南'),
    timeoutMs: z.number().int().min(250).max(10000).default(4000)
  }, async ({ probe, title, timeoutMs, entityId }) => {
    if (busy) throw new Error('Another OO probe is running');
    busy = true;
    try { return factory.createResponse(JSON.stringify(await observeOo(getBot(), probe, title, timeoutMs, entityId))); }
    finally { busy = false; }
  });
}
