# Minecraft Server MCP

[简体中文](README.md) · [Download](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/latest) · [Engineering guide](docs/engineering.md) · [Release notes](https://github.com/zkonikishi/Minecraft-Server-MCP/releases)

Connect an MCP client to a Minecraft Java Edition server through a player bot. Ask your AI to check inventory, design a furnished house, inspect redstone or coordinate a team building from blueprints. The project bundles the game runtime and MCP tools, not a Minecraft server.

**Our goal is to support all Minecraft Java Edition versions.** Available tools depend on the actual client protocol, server, translation layer and permissions. Check `get-capabilities` for your connection. A successful login does not verify every action.

<!-- project-version: 3.3.2; status: released -->

## Local languages

Use `--language` with `auto`, `en-US`, `zh-CN`, `zh-TW`, `ja-JP`, `ko-KR`, `de-DE`, `fr-FR`, `es-ES`, `ru-RU` or `pt-BR` for common tool labels, blueprint suggestions, version hints and error summaries. No translation service is required. Without this setting, the player locale or system language is used, with English fallback. `--locale` separately controls the language advertised in game. Tool IDs, chat, diagnostic details and some technical text remain unchanged. See `get-capabilities.localization`.

## Choose a blueprint and check the target

Use `recommend-blueprints` with a building type. Select a local option via `import-blueprint` or open the attributed free SchemCraft page. SchemCraft downloads require manual splitting. Two additional MIT sources offer fixed-revision examples: approve a download with `preview-source`, inspect omitted data, then choose an `import-section` offset. Use `render-blueprint` for a top, layer or isometric SVG. No automatic downloads or placement. Use `check-version` to inspect client families and preflight vanilla commands, block states and items. For Via, declare the real backend with `--backend-version`; a newer client does not upgrade the server. Java 26.4.1 uses protocol 779, not 778.

Set `MCP_DASHBOARD_PORT=18770` to enable the read-only panel at http://127.0.0.1:18770/ on a trusted machine. Use `MCP_LANGUAGE_FILE` for local JSON label overrides. On a level, supplied site, preview `review-fabrication` with `autonomous:true` and a positive `moves` limit to let the bot use open aisles and jump for roof supports.

## Build a small project

> Design a furnished modern library. Show the entrance, lighting and material list. Wait for approval and stop if another player has built on the site.

Use `design-studio` or `design-redstone`, then check the site with `review-fabrication`. Confirm the reviewed batch only. Split larger builds into independent work orders and rescan unfinished sections after reconnecting. See the [construction guide](docs/fabrication.md).

## Check before acting

For read-only tasks such as checking inventory, start with `--access-policy restricted`. Confirm the scope before restarting in the default `legacy` mode for building. Check [access policies and available tools](docs/capabilities.md) rather than retrying a refused action.

After crafting or transferring items, check `structuredContent`. If the bot is `busy`, wait for the current action to finish before deciding whether to continue. An `unconfirmed` result means items may already have moved. Check inventory and container contents before trying again. If there is no structured result, check `isError` and the text response.

## Quick start

1. [Download](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/latest) the Windows x64, Linux x64 (glibc), or [macOS](docs/macos-portable.md) (Apple Silicon arm64 / Intel x64) package. Extract it into a new directory. All packages include Node.js and dependencies.
2. In `mcp-config.example.json`, set `command` to the bundled runtime and `args[0]` to `app/dist/main.js`, both as absolute paths. Set the host, port, client version and account.
3. Merge the entry into an MCP client that supports **stdio**, refresh tools and ask for `get-connection-status` and `get-capabilities`. Once in the world, try `get-position` and `list-inventory`.

Use `--auth offline` only on a test server that allows offline identities. Use `--auth microsoft` for Microsoft authentication. Keep login caches private. Behavior profiles do not grant server permissions.

### Choose a connection

- **Direct**: set `--version` to a supported client release. See [capabilities](docs/capabilities.md).
- **Translated**: for an existing ViaVersion plugin or proxy, select `--connection-mode via-plugin` or `via-proxy`. Pair `--version via-auto` with a known `--backend-version` for automatic selection. For a 26.4.1 backend with ViaVersion and ViaBackwards 5.13.2, use `--version 26.3 --backend-version 26.4.1` for translation. On that backend `via-auto` selects 26.4.1 (779), the same protocol. With ViaProxy 3.5.1, connect to the proxy port. For clients 1.20.6 and 1.21.11 on a 26.4.1 backend, put the release asset `MCPViaConfig-v3.3.2.jar` in the proxy’s `plugins/` directory and restart ViaProxy. Do not install it on the backend. 26.1.x uses protocol 775. For 26.4 clients on online-mode 26.4.1 servers, use ViaProxy's upstream build 50510545040 (fix for #819). See [Via setup and limits](docs/via-compatibility.md).

## Things to ask your AI

| Task | Example | Guide |
| --- | --- | --- |
| Survival | Check my supplies and preview a route to storage. | [Navigation](docs/navigation.md) · [Behavior](docs/behavior-modes.md) |
| Building | Import this blueprint and preview a study in a suitable room. | [Blueprints and interiors](docs/blueprints.md) |
| Redstone | Design an XOR board and show the four expected outputs. | [Logic and rooms](docs/logic-rooms-2.8.md) |
| Team projects | Match available workers to jobs and flag shortages and expired leases. | [Engineering](docs/engineering.md) · [Instances](docs/platform-2.5.md) |
| Dungeons | Design a team encounter and export MythicMobs and MythicDungeons configurations for review. | [Dungeons](docs/dungeons.md) |

### From a brief to work orders

Ask your AI to preview this Chinese prompt with `plan-engineering`:

> 在100,64,200建造两层现代住宅：客厅、卧室；再建造3输入与门；同时建造2路自动熔炉

This plans a two-storey home, a dependent three-input AND gate and an independent two-lane smelter. Review the sites, materials and manual steps before confirming the queue on a named instance with a shared engineering directory. Planning and assigning work do not move bots or place blocks. Recheck the site before execution.

## Run from source

Use Node.js 24.x (24.12 or newer) and npm. The install builds the entry point.

```bash
git clone https://github.com/zkonikishi/Minecraft-Server-MCP.git
cd Minecraft-Server-MCP
npm ci
```

For a local offline test server, replace the absolute path below and let your MCP client start the process.

```json
{
  "mcpServers": {
    "minecraft": {
      "command": "node",
      "args": [
        "/absolute/path/to/Minecraft-Server-MCP/dist/main.js",
        "--host", "127.0.0.1", "--port", "25565",
        "--username", "MyBot", "--auth", "offline"
      ]
    }
  }
}
```

## Origins and licenses

This project as a whole is licensed under [GNU AGPL v3 only](LICENSE) (AGPL-3.0-only). If you modify the program and users interact with your version remotely over a network, prominently offer those users access to its corresponding source at no charge. See [notices and provenance](NOTICE). The original v3.0.0 release and earlier copies retain their accompanying licenses.

- The MCP layer derives from `zkonikishi/Minecraft-MCP-Server` at `87bef694` ([Apache-2.0](LICENSES/Apache-2.0.txt)); the game runtime derives from `zkonikishi/Mineflayer` at `f9e7db44` ([MIT](game-runtime/LICENSE)).
- The 26.3 adaptation draws on [Mineflayer PR #4206](https://github.com/PrismarineJS/mineflayer/pull/4206) at `ad4af126`. See the [data provenance notes](vendor/minecraft-data/SOURCE.md) for the pinned protocol data and its license.
- Design references (not runtime dependencies): [VitaminMCP](https://github.com/Backas03/VitaminMCP) · [MCPFabric](https://github.com/denfry/mcpfabric) · [aomarai/minecraft-mcp](https://github.com/aomarai/minecraft-mcp) · [Minecraft-Survival-MCP-Server](https://github.com/Netherite-Stack/Minecraft-Survival-MCP-Server) · [awesome-mineflayer-mcp](https://github.com/G0Osey99/awesome-mineflayer-mcp) · [Minecraft-Agent](https://github.com/Kevin-Liu-01/Minecraft-Agent).
