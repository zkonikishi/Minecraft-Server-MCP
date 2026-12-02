# Minecraft Server MCP

[简体中文](README.md) · **English**

Connect an MCP client to a Minecraft Java Edition server as a player. The bot can inspect its inventory, find blocks, operate containers, and check what a server plugin actually sends to a player. It joins an existing server; it doesn't host one or launch the desktop Minecraft client.

The [MCP tools](src/) and the [game runtime derived from Mineflayer](game-runtime/) are **parts of the same project**. There is no separate Mineflayer repository to clone or package to install. The native target is **Minecraft Java 26.3 (protocol 777)**.

<!-- project-version: 2.0.4; status: released -->
## 2.0.4 · First stable release

The **v2.0.4** GitHub Release tag identifies the official build. This version integrates the game runtime, 26.3 data and opt-in OO player acceptance tools. No configuration migration is required; when upgrading an existing checkout, rerun `npm ci` rather than reusing `node_modules`. The in-development dual-player locale probe is not included.

## Quick start

Use Node.js 24.x (24.12 or later) and npm. Start a Minecraft server that allows your test account to join, then run:

```bash
git clone https://github.com/zkonikishi/Minecraft-Server-MCP.git
cd Minecraft-Server-MCP
npm ci
node dist/main.js --host 127.0.0.1 --port 25565 --version 26.3 --username MyBot --auth offline
```

`npm ci` installs the locked dependencies and builds the entry point. The example is for a local offline-mode test server. Use `--auth microsoft` for a server that requires Microsoft authentication. Don't disable authentication on a public server to run this example, and don't commit authentication caches.

## Connect an MCP client

Add the following configuration to an MCP client that supports **stdio**. Replace the first argument with the **absolute path** to `dist/main.js` on your machine. On Windows, for example, use `E:/Server/Ai/MCP/Minecraft-Server-MCP/dist/main.js`. The client starts the process; don't also run a second bot with the same username.

```json
{
  "mcpServers": {
    "minecraft": {
      "command": "node",
      "args": [
        "/absolute/path/to/Minecraft-Server-MCP/dist/main.js",
        "--host", "127.0.0.1",
        "--port", "25565",
        "--version", "26.3",
        "--username", "MyBot",
        "--auth", "offline"
      ]
    }
  }
}
```

Once connected, call `get-position` to check that the bot has spawned, then try `list-inventory`. The default behavior mode is `player`; changing modes does not grant server permissions. [Behavior modes](docs/behavior-modes.md) · [Connecting through Via](docs/via-compatibility.md)

## What can I do?

| Task | Tools to start with |
| --- | --- |
| Check position, move, or stop following | `get-position`, `move-to-position`, `stop-pathfinding`. Use `get-player-state` to inspect navigation. |
| Look up a block name or find one in the world | `search-registry` searches the current version's registry; `find-blocks` looks for blocks actually present nearby. |
| Manage inventory, crafting, and containers | `list-inventory`, `craft-item`, `list-container`, `click-window-slot`. |
| Interact with entities or a plugin | Find entities with `list-nearby-entities`, then use `interact-entity`. Use `run-command-and-wait` when you need a command response. |
| See the structure in front of the bot | `get-bot-view` returns a PNG of collision geometry, **not** a vanilla client screenshot. [Visual preview](docs/visual-preview.md) |

For example, pass `{"kind":"block","query":"stone","limit":5}` to `search-registry` to look up block names containing “stone”. If there is another page, pass the returned `nextOffset` as `offset` in the next call.

## Verification and limits

```bash
npm run build
npm test
node scripts/native-26.3-smoke.mjs 25565
```

The last command connects to an existing isolated server on localhost. It requires the offline test account `McpSmoke263` and does not start a server. A live vanilla 26.3 run on 2026-12-01 verified direct login without a proxy, spawning, position, inventory, and game mode. MCP discovery listed 50 tools; registry pagination and stopping navigation were also checked. **Discovery is not a live acceptance test for every tool.** The [historical 26.2 test notes](docs/legacy-26.2-readme.md) are for reference; don't use their old fork installation commands.

## Optional plugin acceptance tests

On an isolated test server, the [OO player probes](docs/oo-plugin-acceptance.md) check permissions, menus, and guide dialogue. The [shop scenario](docs/shop-acceptance.md) checks inventory and visible scoreboard balance changes after a purchase. Both are off by default; never run state-changing tests on a production server.

## Origins and licenses

- The MCP layer derives from `zkonikishi/Minecraft-MCP-Server` at `87bef694` ([Apache-2.0](LICENSE)); the game runtime derives from `zkonikishi/Mineflayer` at `f9e7db44` ([MIT](game-runtime/LICENSE)).
- The 26.3 adaptation draws on [Mineflayer PR #4206](https://github.com/PrismarineJS/mineflayer/pull/4206) at `ad4af126`. See the [data provenance notes](vendor/minecraft-data/SOURCE.md) for the pinned protocol data and its license.
- Design references (not runtime dependencies): [VitaminMCP](https://github.com/Backas03/VitaminMCP) · [MCPFabric](https://github.com/denfry/mcpfabric) · [aomarai/minecraft-mcp](https://github.com/aomarai/minecraft-mcp) · [Minecraft-Survival-MCP-Server](https://github.com/Netherite-Stack/Minecraft-Survival-MCP-Server) · [awesome-mineflayer-mcp](https://github.com/G0Osey99/awesome-mineflayer-mcp) · [Minecraft-Agent](https://github.com/Kevin-Liu-01/Minecraft-Agent).
