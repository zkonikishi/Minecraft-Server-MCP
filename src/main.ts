#!/usr/bin/env node
import {dashboard} from './dashboard.js';
import {loadLabels} from './localization.js';
import { registerCargo } from './tools/cargo.js';
import { registerSignalTrace } from './tools/signal-trace.js';
import { registerFarm } from './tools/farm-cycle.js';
import { WorkBoard } from './tools/work-board.js';
import { acquireInstance } from './instance.js';
import { registerWorldTools } from './tools/world-tools.js';
import { registerSurvivalPlans } from './tools/survival-plans.js';

import { createRequire } from 'node:module';
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { setupStdioFiltering } from './stdio-filter.js';
import { log } from './logger.js';
import { parseConfig, describeConnection } from './config.js';
import { registerHudTool } from './tools/hud-tools.js';
import { registerTaskTools } from './tools/task-tools.js';
import { BotConnection } from './bot-connection.js';
import { ToolCapabilities, verifiedViaGameplay } from './tool-capabilities.js';
import {phrase,uiLanguage} from './localization.js';
import { ToolFactory } from './tool-factory.js';
import { MessageStore } from './message-store.js';
import { applyProtocolCompatibility } from './protocol-compatibility.js';
import { registerPositionTools } from './tools/position-tools.js';
import { registerInventoryTools } from './tools/inventory-tools.js';
import { registerProjectTools } from './tools/project-tools.js';
import { registerBuildTools } from './tools/build-tools.js';
import { registerBlockTools } from './tools/block-tools.js';
import { registerEntityTools } from './tools/entity-tools.js';
import {registerCatalog} from './tools/catalog.js';
import { registerChatTools } from './tools/chat-tools.js';
import { registerFlightTools } from './tools/flight-tools.js';
import { registerGameStateTools } from './tools/gamestate-tools.js';
import { registerGameplayTools } from './tools/gameplay-tools.js';
import { registerCraftingTools } from './tools/crafting-tools.js';
import { registerFurnaceTools } from './tools/furnace-tools.js';
import { registerContainerTools } from './tools/container-tools.js';
import { registerShopCheck } from './tools/shop-check.js';
import { registerWindowTools } from './tools/window-tools.js';
import { registerItemInspectionTools } from './tools/item-inspection-tools.js';
import { registerDiagnosticTools } from './tools/diagnostic-tools.js';
import { registerVisualTools } from './tools/visual-tools.js';
import { behaviorProfile, requestProfileGameMode } from './behavior-profile.js';
import { registerBehaviorTools } from './tools/behavior-tools.js';

setupStdioFiltering();

process.on('unhandledRejection', (reason) => {
  log('error', `Unhandled rejection: ${reason}`);
});

process.on('uncaughtException', (error) => {
  log('error', `Uncaught exception: ${error}`);
});

async function main() {
  applyProtocolCompatibility();
  const config = parseConfig();
  const profile = behaviorProfile(config);
  const language=uiLanguage(config);
  if(process.env.MCP_LANGUAGE_FILE)loadLabels(process.env.MCP_LANGUAGE_FILE,language);
  const instance = acquireInstance(config);
  if (instance) {
    process.once('exit', instance.release);
    process.once('SIGTERM', () => process.exit(0));
    process.once('SIGINT', () => process.exit(0));
  }
  const replyFixture = config.host === '127.0.0.1' && process.env.MCP_ENABLE_REPLY_WINDOW === '1';
  const messageStore = new MessageStore();

  const connection = new BotConnection(
    config,
    {
      singleSessionFixture: replyFixture,
      onCapabilitiesChanged: () => capabilities.refresh(),
      onLog: log,
      onSpawn: bot => {
        if (profile.mode === 'maid') {
          bot.pathfinder.movements.canDig = false;
          bot.pathfinder.movements.allow1by1towers = false;
          bot.pathfinder.movements.allowParkour = false;
          bot.pathfinder.movements.scafoldingBlocks = [];
        }
        if (!replyFixture) requestProfileGameMode(bot, config);
        log('info', `Behavior: ${profile.mode}; desired permission: ${profile.desiredPermission} (server-managed, not verified)`);
      },
      onChatMessage: (username, message) => messageStore.addMessage(username, message)
    }
  );

  const flags = { shop: process.env.MCP_ENABLE_SHOP_CHECK === '1', reply: replyFixture };
  const capabilities = new ToolCapabilities(connection, flags);

  const metadata = createRequire(import.meta.url)('../package.json');
  const server = new McpServer({
    name: "minecraft-server-mcp",
    title: 'Minecraft Server MCP',
    description: metadata.description,
    websiteUrl: metadata.homepage,
    version: metadata.version
  }, { instructions: metadata.description + ' ' + metadata.license + ' · Source: ' + metadata.homepage + ' · ' + phrase(language,'welcome') + ' UI: '+language+'. ' + profile.instructions + ' Use check-version before commands or building. For building types, present recommend-blueprints choices first; never build without selection. Preview Chinese building requests with plan-engineering. Use design-studio or design-redstone and review-fabrication before a confirmed build. Never repeat unconfirmed writes. Confirm queueing, dispatch and world changes separately. Use get-capabilities to check the current client and tool restrictions. A declared Via backend is not the client protocol.' });

  const factory = new ToolFactory(server, connection, capabilities, config.accessPolicy);
  const getBot = () => connection.getBot()!;

  const matchesObservation = registerWorldTools(factory, getBot);
  registerHudTool(factory, getBot);
  const taskBusy = registerTaskTools(factory, getBot, instance?.templates);
  const engineering=process.env.MCP_ENGINEERING_ROOT;
  const board=engineering&&instance?new WorkBoard(engineering,instance.id,JSON.stringify([config.host,config.port])):undefined;
  const snapshot=registerBuildTools(factory, getBot, taskBusy,board);
  const port=process.env.MCP_DASHBOARD_PORT;
  if(port){
    if(!/^\d{4,5}$/.test(port)||Number(port)<1024||Number(port)>65535)throw Error('Invalid MCP_DASHBOARD_PORT');
    const panel=dashboard(()=>({...snapshot(),connected:connection.isConnected(),language,version:metadata.version,
      worker:instance?.id,orders:board?.list().map(({owner,state,matched,blocks})=>({owner,state,matched,blocks}))??[]}));
    panel.on('error',()=>log('error','Dashboard unavailable; check MCP_DASHBOARD_PORT'));
    panel.listen(Number(port),'127.0.0.1',()=>log('info','Read-only dashboard: http://127.0.0.1:'+port));
    panel.unref();
  }
  registerCargo(factory);
  registerSignalTrace(factory,getBot);
  registerFarm(factory,getBot,taskBusy);
  registerProjectTools(factory, getBot);
  registerSurvivalPlans(factory, getBot);
  registerPositionTools(factory, getBot);
  registerInventoryTools(factory, getBot);
  registerBlockTools(factory, getBot);
  registerEntityTools(factory, getBot);
  registerChatTools(factory, getBot, messageStore, replyFixture ? () => connection.isConnected() ? connection.getBot() : null : undefined);
  registerFlightTools(factory, getBot);
  registerGameStateTools(factory, getBot);
  registerCraftingTools(factory, getBot);
  registerGameplayTools(factory, getBot, bot => verifiedViaGameplay(config, bot));
  registerFurnaceTools(factory, getBot);
  registerContainerTools(factory, getBot);
  registerWindowTools(factory, getBot);
  if (flags.shop) registerShopCheck(factory, getBot);
  registerItemInspectionTools(factory, getBot);
  registerDiagnosticTools(factory, getBot, () => describeConnection(config, getBot().version));
  registerVisualTools(factory, getBot, matchesObservation);
  registerBehaviorTools(factory, getBot, config);
  factory.registerTool('get-connection-status', 'Local connection and respawn counters; never starts a connection.', {}, async () => {
    const report = {...connection.lifecycle(), instanceId: instance?.id ?? null, rssBytes: process.memoryUsage.rss()};
    return { ...factory.createResponse(JSON.stringify(report)), structuredContent: report };
  }, () => true);
  registerCatalog(factory);
  capabilities.register(factory);
  capabilities.refresh();
  connection.connect();

  process.stdin.on('end', () => {
    connection.cleanup();
    log('info', 'MCP Client has disconnected. Shutting down...');
    // Let quit() flush its socket close instead of resetting the ViaProxy connection.
    // Bound lingering timers below the stdio client's shutdown grace period.
    process.exitCode = 0;
    setTimeout(() => process.exit(0), 900).unref();
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  log('error', `Fatal error in main(): ${error}`);
  process.exit(1);
});
