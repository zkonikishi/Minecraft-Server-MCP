import {deepFreeze} from './version-family.js';
import { describeFailure } from './connection-failure.js';
import mineflayer from '#game-runtime';
import { viaRecipeOptions } from './via-recipes.js';
import { observeHud } from './tools/hud-tools.js';
import pathfinderPkg from 'mineflayer-pathfinder';
const { pathfinder, Movements } = pathfinderPkg;
import { resolveClientVersion, validateConnectionMode, type ServerConfig } from './config.js';
import { applyProtocolCompatibility, getSupportedMinecraftVersions } from './protocol-compatibility.js';

function getLatestSupportedMinecraftVersion(): string {
  const versions = getSupportedMinecraftVersions();
  return versions[versions.length - 1] ?? '1.21.11';
}

type ConnectionState = 'connected' | 'connecting' | 'disconnected';

type MineflayerPluginOptions = Record<string, mineflayer.Plugin | false>;

export function getVersionSpecificPlugins(_version?: string): MineflayerPluginOptions {
  // The pinned Mineflayer fork handles native 26.2 teams as well as legacy packets.
  return { pathfinder };
}

type BotConfig = ServerConfig;

interface ConnectionCallbacks {
  singleSessionFixture?: boolean;
  onCapabilitiesChanged?: () => void;
  onSpawn?: (bot: mineflayer.Bot) => void;
  onLog: (level: string, message: string) => void;
  onChatMessage?: (username: string, message: string) => void;
}

export class BotConnection {
  private bot: mineflayer.Bot | null = null;
  private state: ConnectionState = 'disconnected';
  private config: BotConfig;
  private callbacks: ConnectionCallbacks;
  private isReconnecting = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private sessions = 0;
  private failure: ReturnType<typeof describeFailure> | null = null;
  private retries = 0;
  private deaths = 0;
  private respawns = 0;
  private deadline: ReturnType<typeof setTimeout> | null = null;
  private readonly reconnectDelayMs: number;

  constructor(config: BotConfig, callbacks: ConnectionCallbacks, reconnectDelayMs = 2000) {
    validateConnectionMode(config);
    this.config = config;
    this.callbacks = callbacks;
    this.reconnectDelayMs = reconnectDelayMs;
  }

  getBot(): mineflayer.Bot | null {
    return this.bot;
  }

  getState(): ConnectionState {
    return this.state;
  }

  getConfig(): BotConfig {
    return this.config;
  }

  isConnected(): boolean {
    return this.state === 'connected';
  }

  lifecycle() {
    return {
      ...(this.failure ? {lastFailure: this.failure} : {}),
      state: this.state, sessions: this.sessions, deaths: this.deaths, respawns: this.respawns,
      autoReconnect: !!this.config.autoReconnect && !this.callbacks.singleSessionFixture && !this.closed,
      retries: this.retries, pending: !!this.reconnectTimer, maxRetries: 5
    };
  }

  private clearDeadline() {
    if (this.deadline) clearTimeout(this.deadline);
    this.deadline = null;
  }

  private retry() {
    const { autoReconnect, maxRetries } = this.lifecycle();
    if (!autoReconnect || !this.sessions || this.retries >= maxRetries || this.reconnectTimer) return;
    this.attemptReconnect(Math.min(30000, this.reconnectDelayMs * 2 ** this.retries++));
  }

  connect(): void {
    if (this.closed) return;
    const version = resolveClientVersion(this.config);
    applyProtocolCompatibility(version === '26.4' || version === '26.4.1' ? {targetVersion: version} : {});
    const botOptions = {
      ...viaRecipeOptions(this.config, version),
      host: this.config.host,
      port: this.config.port,
      username: this.config.username,
      ...(this.config.locale ? { clientSettings: { locale: this.config.locale } } : {}),
      version,
      auth: this.config.auth,
      profilesFolder: this.config.profilesFolder,
      plugins: getVersionSpecificPlugins(version),
      viaRewind264: this.config.connectionMode === 'via-plugin' && deepFreeze(this.config.backendVersion),
    };

    this.bot = mineflayer.createBot(botOptions);
    this.state = 'connecting';
    this.isReconnecting = false;

    this.registerEventHandlers(this.bot);
  }

  private registerEventHandlers(bot: mineflayer.Bot): void {
    observeHud(bot);
    let kicked = false;
    if (this.retries) {
      this.deadline = setTimeout(() => {
        if (this.bot !== bot || this.isConnected()) return;
        this.callbacks.onLog('warn', 'Reconnect spawn timed out');
        this.failure = describeFailure('timeout');
        bot.quit('Spawn timeout');
      }, 60000);
    }
    bot.on('death', () => { if (this.bot === bot) this.deaths++; });
    bot.on('respawn', () => { if (this.bot === bot && this.isConnected()) this.respawns++; });
    bot.once('spawn', () => {
      if (this.bot !== bot) return;
      this.clearDeadline();
      this.sessions++;
      this.failure = null;
      this.retries = 0;
      this.state = 'connected';
      this.callbacks.onLog('info', 'Bot spawned in world');

      const defaultMove = new Movements(bot);
      bot.pathfinder.setMovements(defaultMove);
      // Restricted instances do not run ambient game-changing callbacks on
      // spawn/respawn/reconnect (for example the role gamemode request).
      if (this.config.accessPolicy !== 'restricted') this.callbacks.onSpawn?.(bot);
      this.callbacks.onCapabilitiesChanged?.();

      if (!this.callbacks.singleSessionFixture && this.config.accessPolicy !== 'restricted') {
        bot.chat('LLM-powered bot ready to receive instructions!');
      }
      this.callbacks.onLog('info', `Bot connected successfully. Username: ${this.config.username}, Server: ${this.config.host}:${this.config.port}`);
    });

    // `chat` only contains player chat and misses command/plugin/system replies.
    // `messagestr` is the normalized Mineflayer stream for every visible message.
    // Listen to only this event to avoid storing ordinary player chat twice.
    const onChatMessage = this.callbacks.onChatMessage;
    const chatWire = bot._client;
    if (onChatMessage) bot.on('messagestr', (message, position) => {
      if (this.bot !== bot || bot._client !== chatWire) return;
      // ActionBar/HUD updates (weather, temperature, mana bars, etc.) can
      // arrive several times per second and evict useful plugin responses.
      if (position === 'game_info') return;
      const normalized = message.trim();
      if (!normalized) return;
      onChatMessage(position || 'server', normalized);
    });

    bot.on('game', () => {
      if (this.bot === bot && this.isConnected()) this.callbacks.onCapabilitiesChanged?.();
    });

    bot.on('kicked', () => {
      if (this.bot !== bot) return;
      kicked = true;
      this.failure = describeFailure(null, true);
      this.callbacks.onLog('error', 'Bot was kicked from server: ' + this.failure.advice);
      this.markDisconnected(bot);
      bot.quit();
    });

    bot.on('error', (err) => {
      if (this.bot !== bot || kicked) return;
      this.failure = describeFailure(err);
      this.callbacks.onLog('error', 'Bot error [' + this.failure.kind + ']: ' + this.failure.advice);
      this.markDisconnected(bot);
    });

    bot.on('login', () => {
      this.callbacks.onLog('info', 'Bot logged in successfully');
    });

    bot.on('end', () => {
      this.callbacks.onLog('info', 'Bot disconnected');

      if (this.bot === bot) {
        this.clearDeadline();
        if (!this.reconnectTimer) this.markDisconnected(bot);
        try {
          bot.removeAllListeners();
          this.bot = null;
          this.callbacks.onLog('info', 'Bot instance cleaned up after disconnect');
        } catch (err) {
          this.callbacks.onLog('warn', `Error cleaning up bot on end event: ${this.formatError(err)}`);
        }
        if (!kicked) this.retry();
      }
    });
  }

  private markDisconnected(bot: mineflayer.Bot): void {
    // Events from a bot retired during reconnect must not clobber the state of
    // the replacement instance.
    if (this.bot !== bot) return;
    this.state = 'disconnected';
    this.isReconnecting = false;
    this.callbacks.onCapabilitiesChanged?.();
  }

  attemptReconnect(delayMs = this.reconnectDelayMs): void {
    if (this.closed || this.reconnectTimer || this.isReconnecting || this.state === 'connecting') {
      return;
    }

    this.isReconnecting = true;
    this.state = 'connecting';
    this.callbacks.onLog('info', `Attempting to reconnect to Minecraft server in ${delayMs}ms...`);

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.clearDeadline();
      if (this.bot) {
        const oldBot = this.bot;
        this.bot = null;
        try {
          // Plugin end handlers release physics timers and other runtime resources.
          oldBot.once('end', () => { oldBot.removeAllListeners(); });
          oldBot.quit('Reconnecting...');
          this.callbacks.onLog('info', 'Old bot instance cleaned up');
        } catch (err) {
          this.callbacks.onLog('warn', `Error while cleaning up old bot: ${this.formatError(err)}`);
        }
      }

      this.callbacks.onLog('info', 'Creating new bot instance...');
      try {
        this.connect();
      } catch {
        this.state = 'disconnected';
        this.isReconnecting = false;
        this.callbacks.onLog('error', 'Could not create replacement bot');
        this.retry();
      }
    }, delayMs);
  }

  async checkConnectionAndReconnect(): Promise<{ connected: boolean; message?: string }> {
    if (this.closed) return { connected: false, message: 'Connection closed' };
    const currentState = this.state;

    if (currentState === 'disconnected') {
      if (this.callbacks.singleSessionFixture) return { connected: false, message: 'Fixture session ended; reconnect disabled' };
      this.attemptReconnect();

      const maxWaitTime = this.reconnectDelayMs + 5000;
      const pollInterval = 100;
      const startTime = Date.now();

      while (Date.now() - startTime < maxWaitTime) {
        if (this.state === 'connected') {
          return { connected: true };
        }
        await new Promise(resolve => setTimeout(resolve, pollInterval));
      }

      const errorMessage =
        `Cannot connect to Minecraft server at ${this.config.host}:${this.config.port}\n\n` +
        `Please ensure:\n` +
        `1. Minecraft server is running on ${this.config.host}:${this.config.port}\n` +
        `2. Server is accessible from this machine\n` +
        `3. Server version is compatible (latest supported: ${getLatestSupportedMinecraftVersion()})\n\n` +
        `For setup instructions, visit: https://github.com/zkonikishi/minecraft-mcp-server`;

      return { connected: false, message: errorMessage };
    }

    if (currentState === 'connecting') {
      return { connected: false, message: 'Bot is connecting to the Minecraft server. Please wait a moment and try again.' };
    }

    return { connected: true };
  }

  cleanup(): void {
    this.closed = true;
    this.clearDeadline();
    this.isReconnecting = false;
    this.state = 'disconnected';
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.bot) {
      const bot = this.bot;
      this.bot = null;
      this.state = 'disconnected';
      try {
        // Remove listeners only after Mineflayer has observed transport shutdown.
        bot.once('end', () => { bot.removeAllListeners(); });
        bot.quit('Server shutting down');
      } catch (err) {
        this.callbacks.onLog('warn', `Error during cleanup: ${this.formatError(err)}`);
      }
    }
  }

  private formatError(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
}
