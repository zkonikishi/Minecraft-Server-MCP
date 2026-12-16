# Minecraft Server MCP

[简体中文](README.md) · [Download](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/latest) · [Engineering guide](docs/engineering.md) · [Release notes](https://github.com/zkonikishi/Minecraft-Server-MCP/releases)

Connect an MCP client to a Minecraft Java Edition server through a player bot. Ask your AI to check inventory, design a furnished house, inspect redstone or coordinate a team building from blueprints. The project bundles the game runtime and MCP tools, not a Minecraft server.

**Our goal is to support all Minecraft Java Edition versions.** Available tools depend on the actual client protocol, server, translation layer and permissions. Check `get-capabilities` for your connection. A successful login does not verify every action.

<!-- project-version: 3.1.0-dev; status: development -->

## 3.1.0-dev in development

> This source tree is a development build, not a published release. The items below have only offline verification on the local development branch; real isolated-server checks, Windows/Linux runs and maintainer review are still required before release.

- Policy denials, busy conflicts, invalid queries, capability denials, not-connected failures and execution errors inside the tool handler now carry stable `structuredContent` error codes while keeping the original `content` text and `isError`. Schema validation rejected by the MCP SDK before the handler still returns the SDK's own error text.
- `jump` keeps its exclusive action permit until the 250ms control state has been released. Recipe queries and craft receipts now include structured results.
- Reviewed lockfile-only patches clear audit findings in production dependencies (`npm audit --omit=dev` reports 0). Remaining full-audit findings are from development/test tooling only.
- CI now runs the headless stdio protocol gate on Node.js 24 in addition to the capability constraints, full tests and build gates. See [access policy and capabilities](docs/capabilities.md) and the release handoff record.

## Quick start

1. [Download](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/latest) the Windows x64 or Linux x64 (glibc) package. Extract it into a new directory. Both packages include Node.js and dependencies.
2. In `mcp-config.example.json`, set `command` to the bundled runtime and `args[0]` to `app/dist/main.js`, both as absolute paths. Set the host, port, client version and account.
3. Merge the entry into an MCP client that supports **stdio**, refresh tools and ask for `get-connection-status` and `get-capabilities`. Once in the world, try `get-position` and `list-inventory`.

Use `--auth offline` only on a test server that allows offline identities. Use `--auth microsoft` for Microsoft authentication. Keep login caches private. Behavior profiles do not grant server permissions.

### Choose a connection

- **Direct**: set `--version` to a supported client release. See [capabilities](docs/capabilities.md).
- **Translated**: for an existing ViaVersion plugin or proxy, select `--connection-mode via-plugin` or `via-proxy`. Pair `--version via-auto` with a known `--backend-version` for automatic selection. Use the proxy port when applicable. The backend version is not the bot protocol. See [Via setup and limits](docs/via-compatibility.md).
- **Read-only access**: use `--access-policy restricted` to expose only the explicitly listed side-effect-free reads/calculations. It disables game changes, local writes, chat and commands, and does not announce readiness or request a game mode on spawn/reconnect. For writes, confirm the scope and restart a new process with the default `legacy` policy; behavior profiles cannot elevate access. See [access policy and capabilities](docs/capabilities.md).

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
