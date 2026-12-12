import { checkCapabilities } from './check-capabilities.mjs';
// Read-only smoke against an already running isolated endpoint; never starts Java.
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import minecraftData from 'minecraft-data';
import { resolveClientVersion } from '../dist/config.js';

const { values } = parseArgs({ options: {
  port: { type: 'string' }, version: { type: 'string' },
  mode: { type: 'string', default: 'via-plugin' }, backend: { type: 'string' },
  username: { type: 'string', default: 'ViaSmoke' }
} });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 25565 || !values.version) {
  throw new Error('Supply --port (isolated localhost, not 25565) and --version (client protocol)');
}
if (!['native', 'via-plugin', 'via-proxy', 'via-server-mod'].includes(values.mode)) throw new Error('Invalid mode');
const expected = resolveClientVersion({version:values.version,connectionMode:values.mode,backendVersion:values.backend});
const client = new Client({ name: 'via-readonly-smoke', version: '1' });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/main.js', '--host', '127.0.0.1', '--port', String(port), '--version', values.version,
    '--connection-mode', values.mode, '--auth', 'offline', '--username', values.username,
    ...(values.backend ? ['--backend-version', values.backend] : [])],
  cwd: fileURLToPath(new URL('../', import.meta.url)), stderr: 'pipe'
});
let stderr = '';
transport.stderr?.on('data', data => { stderr += data; });
try {
  await client.connect(transport);
  const deadline = Date.now() + 60000;
  let state;
  while (Date.now() < deadline) {
    const response = await client.callTool({ name: 'get-player-state', arguments: {} });
    if (!response.isError) {
      state = JSON.parse(response.content.filter(c => c.type === 'text').map(c => c.text).join('\n'));
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!state) throw new Error('Login timed out');
  if (minecraftData(state.connection.clientVersion).version.version !== minecraftData(expected).version.version) {
    throw new Error('Client protocol mismatch');
  }
  const capabilities = await checkCapabilities(client, state);
  const info = state.connection;
  if (info.mode !== values.mode || info.requestedClientVersion !== values.version ||
      info.declaredBackendVersion !== (values.backend ?? null) || info.translationDetection !== 'not-probed') {
    throw new Error('Connection diagnostics mismatch');
  }
  if (values.backend === '26.4' && (info.via?.declaredBackendProtocol !== 778 ||
      info.via.clientProtocol !== minecraftData(expected).version.version || info.via.direction !== (expected === '26.4' ? 'same-protocol' : 'older-client'))) {
    throw new Error('26.4 Via route mismatch');
  }
  // Cross two idle movement heartbeats before accepting a successful login.
  // A reconnect must not hide a disconnect in the original session.
  await new Promise(resolve => setTimeout(resolve, 2200));
  const checkSession = () => {
    if (/Bot was kicked|Attempting to reconnect|Bot disconnected/i.test(stderr) ||
        (stderr.match(/Bot spawned in world/g) ?? []).length > 1) {
      throw new Error('Minecraft session interrupted during capability smoke');
    }
  };
  checkSession();
  const measurement = await client.callTool({name:'measure-position',arguments:{
    x:state.position.x+3,y:state.position.y+4,z:state.position.z
  }});
  if (measurement.isError || !(Math.abs(measurement.structuredContent?.horizontalDistance - 3) < 1e-5)) {
    throw new Error('Cross-version measurement failed');
  }
  const view = await client.callTool({ name: 'get-bot-view', arguments: { width: 160, distance: 8 } });
  if (view.isError || !view.content.some(c => c.type === 'image')) throw new Error('View capture failed: ' + view.content.find(c => c.type === 'text')?.text);
  checkSession();
  if (/PartialReadError|DecoderException|TypeError/.test(stderr)) throw new Error('Protocol error in client log');
  console.log(JSON.stringify({ accepted: true, capabilities, connection: state.connection, measurement: true, visual: true }));
} finally {
  // SDK close may send signals; let our child leave via its stdin EOF handler first.
  const child = transport._process;
  if (child && child.exitCode === null) {
    await new Promise(resolve => { child.once('exit', resolve); child.stdin.end(); });
  }
  await client.close();
}
