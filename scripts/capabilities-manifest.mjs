#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildCapabilitiesManifest } from '../dist/capability-manifest.js';

/**
 * Read real MCP tools/list and get-capabilities from an isolated stdio child.
 * The TCP guard is loopback-only, ephemeral and immediately destroys sockets,
 * so this can never reach a configured or production Minecraft server.
 */
export async function collectCapabilities({
  entry = resolve('dist/main.js'), cwd = process.cwd(), args = [], env = {}, timeoutMs = 20000
} = {}) {
  const guard = createServer(socket => socket.destroy());
  guard.listen(0, '127.0.0.1');
  await once(guard, 'listening');
  const port = guard.address().port;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve(entry), '--host', '127.0.0.1', '--port', String(port),
      '--username', 'CapabilitiesProbe', '--auth', 'offline', ...args],
    cwd, env: { ...process.env, ...env }, stderr: 'pipe'
  });
  let stderr = '';
  transport.stderr?.on('data', chunk => { stderr += chunk.toString(); });
  const client = new Client({ name: 'capabilities-manifest', version: '1.0.0' });
  try {
    await client.connect(transport);
    const listed = await client.listTools(undefined, { timeout: timeoutMs });
    const response = await client.callTool({ name: 'get-capabilities', arguments: {} }, undefined, { timeout: timeoutMs });
    assert.ok(!response.isError, `get-capabilities failed: ${JSON.stringify(response.content)}`);
    const capabilities = response.structuredContent ?? JSON.parse(response.content[0].text);
    assert.deepEqual(capabilities, JSON.parse(response.content[0].text));
    return buildCapabilitiesManifest(capabilities, listed.tools);
  } catch (error) {
    const tail = stderr.trim().split(/\r?\n/).slice(-4).join(' | ');
    throw new Error((error instanceof Error ? error.message : String(error)) + (tail ? ` (stderr: ${tail})` : ''));
  } finally {
    try { await client.close(); } catch { /* best effort after a failed handshake */ }
    await new Promise(resolveClose => guard.close(resolveClose));
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, entry: { type: 'string', default: 'dist/main.js' },
    version: { type: 'string', default: '26.4' }, 'behavior-mode': { type: 'string', default: 'player' },
    'access-policy': { type: 'string', default: 'legacy' },
    'connection-mode': { type: 'string', default: 'native' }, 'backend-version': { type: 'string' },
    'instance-id': { type: 'string' }, 'instance-root': { type: 'string' }, 'engineering-root': { type: 'string' },
    shop: { type: 'boolean', default: false }, reply: { type: 'boolean', default: false }
  }, allowPositionals: false });
  const args = ['--version', values.version, '--behavior-mode', values['behavior-mode'],
    '--access-policy', values['access-policy'], '--connection-mode', values['connection-mode']];
  if (values['backend-version']) args.push('--backend-version', values['backend-version']);
  if (Boolean(values['instance-id']) !== Boolean(values['instance-root'])) throw new Error('--instance-id and --instance-root are required together');
  if (values['instance-id']) args.push('--instance-id', values['instance-id'], '--instance-root', resolve(values['instance-root']));
  const env = {};
  if (values['engineering-root']) env.MCP_ENGINEERING_ROOT = resolve(values['engineering-root']);
  if (values.shop) env.MCP_ENABLE_SHOP_CHECK = '1';
  if (values.reply) env.MCP_ENABLE_REPLY_WINDOW = '1';
  const manifest = await collectCapabilities({ entry: resolve(values.entry), args, env });
  const output = JSON.stringify(manifest, null, 2) + '\n';
  if (values.out) await writeFile(resolve(values.out), output, 'utf8');
  else process.stdout.write(output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
