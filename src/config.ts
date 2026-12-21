import {uiChoices,normalizeLanguage} from './localization.js';
import minecraftData from 'minecraft-data';
import { getSupportedMinecraftVersions, NATIVE_PROTOCOL_TARGET_VERSION } from './protocol-compatibility.js';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { playerLocales, type PlayerLocale } from './player-locale.js';
import { ACCESS_POLICY_MODES, type AccessPolicyMode } from './operation-policy.js';

export interface ServerConfig {
  host: string;
  port: number;
  locale?: PlayerLocale;
  language?: typeof uiChoices[number];
  username: string;
  version?: string;
  auth: 'offline' | 'microsoft';
  profilesFolder?: string;
  instanceId?: string;
  instanceRoot?: string;
  connectionMode?: 'native' | 'via-plugin' | 'via-proxy' | 'via-server-mod';
  backendVersion?: string;
  behaviorMode?: 'developer' | 'maid' | 'player';
  accessPolicy?: AccessPolicyMode;
  owner?: string;
  autoReconnect?: boolean;
}

export function protocolFor(version?: string): number | null {
  if (!version || !/^\d+\.\d+(?:\.\d+)?$/.test(version)) return null;
  return minecraftData.versionsByMinecraftVersion.pc[version]?.version ?? null;
}

export function resolveClientVersion(config: ServerConfig): string | undefined {
  if (config.version === '26.4.1' && protocolFor(config.version) !== 779) throw Error('26.4.1 requires protocol 779. Run npm ci.');
  if (config.version === '26.4' && protocolFor('26.4') !== 778) {
    throw new Error('Native 26.4 requires the installed protocol 778 registry. Run npm ci.');
  }
  if (config.version !== 'via-auto') return config.version;
  if (!config.connectionMode || config.connectionMode === 'native') {
    throw new Error('via-auto requires a Via connection mode');
  }
  const backend = protocolFor(config.backendVersion);
  if (backend === null) throw new Error('via-auto requires a known release --backend-version');
  // Keep the tested 777 -> 778 Via path. Native 778 remains explicit.
  if (backend === 778) return '26.3';
  // Prefer an exact wire match, including aliases such as 1.8.9 / 1.8.8.
  return getSupportedMinecraftVersions().find(v => protocolFor(v) === backend) ?? NATIVE_PROTOCOL_TARGET_VERSION;
}

function viaRoute(config: ServerConfig, actual: string) {
  const client = protocolFor(actual);
  const backend = protocolFor(config.backendVersion);
  const direction = client === null || backend === null ? 'unknown'
    : client === backend ? 'same-protocol'
    : client < backend ? 'older-client' : 'newer-client';
  const components: string[] = [];
  if (direction === 'older-client' || direction === 'newer-client') components.push('ViaVersion');
  if (direction === 'older-client') {
    components.push('ViaBackwards');
    if (client !== null && client <= 47 && backend !== null && backend >= 107) components.push('ViaRewind');
  }
  return {
    clientProtocol: client, declaredBackendProtocol: backend, direction,
    ...(config.connectionMode === 'via-proxy' && client === 778 && backend === 779
      ? { onlineCompatibility: { affected: 'ViaProxy 3.5.1', issue: 'ViaVersion/ViaProxy#819',
        fixedBuild: '50510545040', sameProtocolClient: '26.4.1', detected: false } } : {}),
    suggestedComponents: config.connectionMode === 'via-proxy' ? ['ViaProxy'] : components,
    dataSpace: 'client-protocol'
  };
}

export function validateConnectionMode(config: ServerConfig): void {
  if (config.connectionMode && !['native', 'via-plugin', 'via-proxy', 'via-server-mod'].includes(config.connectionMode)) {
    throw new Error('Unknown connection mode');
  }
  if (config.connectionMode && config.connectionMode !== 'native' && !config.version?.trim()) {
    throw new Error('Via mode requires explicit --version for the BOT client protocol, not the backend server version');
  }
  if (config.backendVersion && (!config.connectionMode || config.connectionMode === 'native')) {
    throw new Error('--backend-version is only a declared backend label for Via mode');
  }
  resolveClientVersion(config);
}

export function describeConnection(config: ServerConfig, clientVersion: string) {
  return {
    mode: config.connectionMode ?? 'native',
    modeSource: 'user-declared',
    endpoint: { host: config.host, port: config.port },
    requestedClientVersion: config.version ?? null,
    clientVersion,
    ...(config.connectionMode && config.connectionMode !== 'native' ? { via: viaRoute(config, clientVersion) } : {}),
    declaredBackendVersion: config.backendVersion ?? null,
    translationDetection: 'not-probed',
    note: 'Mode/backend labels are configuration, not detection or proof of a translator. Via runs externally; decoded blocks/items reflect the client protocol.'
  };
}

export function parseConfig(): ServerConfig {
  const config = yargs(hideBin(process.argv))
    .version(false)
    .option('behavior-mode', {
      type: 'string', choices: ['developer', 'maid', 'player'] as const,
      default: 'player' as const, description: 'AI behavior profile (separate from Via connection mode)'
    })
    .option('access-policy', {
      type: 'string', choices: ACCESS_POLICY_MODES,
      default: 'legacy' as const,
      description: 'Tool access policy: legacy (compatible) or restricted (explicit side-effect-free tools only)'
    })
    .option('owner', { type: 'string', description: 'Bound Minecraft owner username; required in maid mode' })
    .option('auto-reconnect', { type: 'boolean', description: 'Retry unexpected disconnects after spawn (up to five attempts)' })
    .option('host', {
      type: 'string',
      description: 'Minecraft server host',
      default: 'localhost'
    })
    .option('port', {
      type: 'number',
      description: 'Minecraft server port',
      default: 25565
    })
    .option('language', { type:'string', choices:uiChoices,
      coerce:(v:string):typeof uiChoices[number]=>{
        if(v==='auto')return v;
        const value=normalizeLanguage(v);
        if(!value)throw Error('Unsupported MCP language: '+v);
        return value;
      },
      description:'Local MCP prompts: auto, zh-CN, zh-TW, en-US, ja-JP, ko-KR, de-DE, fr-FR, es-ES, ru-RU or pt-BR. Does not change player chat.' })
    .option('locale', { type: 'string', choices: playerLocales,
      description: 'Language advertised by this player during configuration and play' })
    .option('username', {
      type: 'string',
      description: 'Bot username',
      default: 'LLMBot'
    })
    .option('version', {
      type: 'string',
      description: 'Bot client version, or via-auto with a known --backend-version on a Via endpoint'
    })
    .option('connection-mode', {
      type: 'string', choices: ['native', 'via-plugin', 'via-proxy', 'via-server-mod'] as const,
      default: 'native' as const, description: 'Declared connection topology; does not install or start Via components'
    })
    .option('backend-version', {
      type: 'string', description: 'Declared Via backend release; selects a client only when --version via-auto is explicit'
    })
    .option('auth', {
      type: 'string',
      choices: ['offline', 'microsoft'] as const,
      description: 'Minecraft authentication mode',
      default: 'offline' as const
    })
    .option('instance-id', {type: 'string', description: 'Unique lowercase instance ID, requires --instance-root'})
    .option('instance-root', {type: 'string', description: 'Absolute private base directory for named instances'})
    .option('profiles-folder', {
      type: 'string',
      description: 'Directory used to cache Microsoft authentication tokens'
    })
    .help()
    .alias('help', 'h')
    .parseSync();
  validateConnectionMode(config);
  return config;
}
