# Minecraft Server MCP

[简体中文](README.md) · **English**

Connect an MCP client to a Minecraft Java Edition server as a player. The bot can inspect its inventory, find blocks, operate containers, and check what a server plugin actually sends to a player. It joins an existing server; it doesn't host one or launch the desktop Minecraft client.

The [MCP tools](src/) and the [game runtime derived from Mineflayer](game-runtime/) are **parts of the same project**. There is no separate Mineflayer repository to clone or package to install. Native support includes **Java 26.3 (777)**, plus **26.4 (778)**.

<!-- project-version: 2.23.0; status: released -->

## 2.23.0 · City dispatch and multi-material deliveries

Assign ready sectors to idle workers by priority and prerequisite. Use `city-dispatch-status` for checkpoints and exceptions. With a source chest and destination, `review-city-resupply` builds a manifest for up to four materials per trip. Each transfer has its own checkpoint. Dispatching does not start movement or construction. [Guide](docs/blueprints.md)

## 2.22.0 · Shared chest reservations and site deliveries

Reserve ordinary chests on a shared engineering board. After confirmation, pick up one stack of building material, walk to a job site and optionally deposit it. Resume from carried stock or reconcile uncertain transfers against both inventories without replaying a click. [Delivery guide](docs/blueprints.md)

## 2.21.0 · City supplies and refill holds

Use `plan-city-supply` for a full bill or `review-city-supply` for unfinished cells in loaded sectors. Each assignment lists a worker, carried stock, pickups and shortages. Confirm a supply hold and reclaim it after restocking. Plans do not reserve or transfer items. [Guide](docs/blueprints.md)

## 2.20.0 · City surveys and resumable sector orders

Survey loaded overworld columns with `survey-city-terrain`. Check up to four sectors for obstructions, clearance, support and reservations with `review-city-work`. Confirming orders updates only the local board. After a restart, use `city-work-status` to find checkpoints. Placing blocks requires separate confirmation. [Guide](docs/blueprints.md)

## 2.19.0 · Hillside and river cities

Provide relative heights to `plan-city` for level pads, graded streets, fill foundations and bridges over straight water strips. Terrain mode exports one tile per parcel. Apply all **X, Y and Z offsets** from a shared datum and skip air when pasting. Extract to a new folder and refresh tools. [Guide](docs/blueprints.md)

## 2.18.0 · City planning and sector export

Plan a grid of up to 64 parcels with `plan-city`. Pin individual lots, preview street routes with `route-city`, load a single blueprint using `get-city-sector`, or request a placement manifest and all sector schematics with `export-city`. Extract to a new directory and refresh tools. [Guide](docs/blueprints.md)

## 2.17.0 · Multi-room interiors and courtyard landscaping

Partition a design with `scan-rooms`, furnish selected rooms in one style with `plan-interiors`, then use `plan-courtyard` for a standalone garden or a north entrance extension. The planner creates a copy; review the origin shift before building. Extract to a new directory and refresh tools. [Guide](docs/blueprints.md)

## 2.16.0 · Room analysis and interior planning

Use `analyze-room` to infer a room's use from furniture, then `plan-interior` to furnish a copy of the blueprint. Six room types and four styles are available. Review additions, extra materials and skipped groups before exporting or building. Extract to a new directory and refresh tools. [Guide](docs/blueprints.md)

## 2.15.0 · Blueprint repair reviews

Use `plan-blueprint-repair` to inspect differences, `read-repair-plan` to page through a snapshot and `verify-blueprint-repair` to compare the original design after work. The review does not change the world. Extract to a new directory and refresh tools. [Guide](docs/blueprints.md)

## 2.14.0 · WorldEdit export for blueprints

Use `export-blueprint` to receive a Sponge v3 schematic as an embedded resource or `blueprint-pack.mjs --schem` to create a new file locally. Extract into a new folder and refresh your tools. [Examples](docs/blueprints.md)

## 2.13.0 · Automatic encounters and team rewards

Use `plan-dungeon` with `automatic: true`. Install the optional MCPDungeonBridge on Paper 26.4 and prepare a classic dungeon before playing. Keep manual plans separate. Extract to a fresh folder and refresh tools. [Setup](docs/dungeons.md)

## 2.12.0 · Dungeon authoring and Mythic export

Use `plan-dungeon` to plan encounters and export WorldEdit schematics, MythicMobs packs and optional MythicCrucible items. Bind triggers manually in MythicDungeons. Extract to a fresh folder and refresh your tools. [Guide](docs/dungeons.md)

## 2.11.0 · Hillside foundations

Use `fit-blueprint-terrain` on native 26.4 to measure a slope and generate a level design with a fill budget. Inspect the returned ID and adjusted origin before building. No digging or world changes. [Engineering guide](docs/engineering.md)

## 2.10.0 · Redstone diagnostics

Check multi-output combinational circuits, localize mismatched rows and follow suggested switch states. Offline evidence analysis and read-only live probes never flip levers. Extract beside the old installation and refresh tools. [Guide and half-adder example in Chinese](docs/engineering.md).

## 2.9.0 · Blueprint construction and shared work orders

- Import block-only JSON, Java structure NBT, Sponge v2/v3 and Litematica designs. Generate furnished houses, districts and redstone modules. Check plots, materials and signals.
- Native 26.4 survival: review batches, resupply, reposition, add limited temporary columns or opt in to visible side-face placement. Split sites, coordinate workers, run reviewed shifts and monitor repairs.
- **Upgrade**: extract into a new folder, update both runtime and entry paths, and refresh tools. Start with `examples/blueprints/Moonwalk.json`. Large jobs require staging. The bot will not remove conflicting blocks. Via translation does not unlock native-only tools.

[Engineering guide](docs/engineering.md) · [Blueprint formats](docs/blueprints.md) · [Offline work board](docs/work-board.html) · [Scope](docs/engineering-status.md) (Chinese)

## 2.8.0

Compile two-input logic and compose 1–4 furnished rooms with `plan-project`. On 26.4, `plan-project-stage` previews small survival batches without operator rights. Directional furniture and unsupported spans remain manual. Update the bundled datapack for operator builds. [Examples and limits](docs/logic-rooms-2.8.md). Install in a new directory, update paths and refresh tools. Run `npm ci` for source installs.

## 2.7.0

23 project variants: redstone gates, sequenced lights, furnished cottages, two-storey homes and interiors. Preview layers and inspect sites with `plan-project` and `inspect-project`. Full placement requires an operator and the bundled Java 26.4 datapack. Survival builds optionally draw from a chest, harvest one specified log and craft planks. [Examples](docs/projects-2.7.md). Install in a new directory, update paths and refresh tools. Run `npm ci` for source installs.

## 2.6.0

Check stock, preview a survival floor or wall up to 4×4, reserve materials, then confirm once and track or cancel the build. Each placement is verified; no digging or automatic retries. See the [building guide](docs/building-2.6.md). Install in a new directory, update paths and refresh tools. Run `npm ci` for source installs.

## 2.5.0

Windows and Linux x64 portable builds, named instances, startup and in-memory task templates with one-time confirmation. [Instances and templates](docs/platform-2.5.md) · [Linux installation](docs/linux-portable.md). Install in a new directory, update paths and refresh tools. Run `npm ci` for source installs.

## 2.4.0

Add local world summaries, change detection and read-only route previews. Unknown terrain is not treated as passable. Install in a new directory, update paths and refresh tools. Run `npm ci` for source installs.

## 2.3.0

Add material checks, previews, explicit execution and in-process receipts for coal torches and a nearby chest.

## 2.2.0

Add per-operation compatibility evidence and verified Via 26.3 → 26.4 gameplay routes. See [docs/roadmap-2x.md](docs/roadmap-2x.md).

## 2.1.1

Optimize frame-local voxel lookups and RGB writes. Report connection failures by category without exposing provider responses.

## 2.1.0 · Previous release

[Configuration](docs/windows-portable.md) · [Upgrade and rollback](docs/candidate-acceptance.md)

- Connect directly to Java 26.4 or 26.3, or use a ViaVersion plugin or proxy. This release fixes recipe decoding for 1.20.6 clients joining Paper 26.4 through the plugin.
- Segmented navigation, dynamic tool lists and `get-hud` are now available. Use `run-task` for up to 16 sequential non-destructive steps. Check progress, cancel a task or explicitly resume after a failure.
- Query `get-connection-status` offline. Opt in to `--auto-reconnect` for up to five retries after a successful join, never after an initial login failure, kick or intentional shutdown.
- View rendering allocates less memory. Registry and entity queries avoid redundant sorting and distance calculations.

**Upgrade**: Extract to a new directory, update both absolute paths (Node and the entry point), restart and refresh tools. Use a fresh `windowRef` each time a window opens. For source installs, run `npm ci` in a clean directory.

`--auth microsoft` remains available. This release did not complete a live Microsoft account join test or a long-duration soak test.

## Native 26.4, Via connections and window selections

**Native 26.4:** explicitly pass `--connection-mode native --version 26.4`. No Via required. [Installation and live checks](docs/native-26.4.md).

[26.4 survival tools](docs/gameplay-26.4.md): preview and confirm a single trade or enchantment, and verify crafting and container balances.

[Segmented navigation](docs/navigation.md): start with `navigate-to`, poll `get-navigation-status`, cancel with `stop-pathfinding`. Includes obstacle replanning, bounded retries and optional surface swimming.

[Client capabilities](docs/capabilities.md): call `get-capabilities` with `{}` for the current list or `{"tool":"trade-with-villager"}` for a restriction and alternative. Offline results are provisional and never trigger reconnection. Refresh the tool list and schemas on `notifications/tools/list_changed`.

[Cross-version survival](docs/via-survival.md): use `search-registry` with `compareBackend: true` and an exact vanilla name to compare local registry IDs, not actual Via translations. The isolated fixture checks placement, digging, crafting, chest transfers and navigation.

**Translated entry:** use `--connection-mode via-plugin --version via-auto --backend-version 26.4` or select `via-proxy`. This keeps the 26.3 client. [Tested routes](docs/via-compatibility.md).

**Selections are bound to one opening of a container.** `open-block-window` and `list-current-window` return a final `windowRef` line. Pass the reference from the view you inspected to `click-window-slot`, `quick-move-window-slot`, `move-window-slot`, `close-current-window`, or the optional `check-shop-purchase`, e.g. `{"slot":0,"windowRef":"<observed UUID>"}`. Old callers without a reference are rejected. If the menu reopens, inspect it and make a new selection; do not retry the old one. The reference does not freeze slot contents within the same window. Player inventories and mod-rendered screens are outside this guarantee.

**Shared containers: select a stack or a position.** Call `inspect-window-slot({"slot":0,"includeSlotRef":true})`. To act on the stack you observed, pass both its `windowRef` and `slotRef` to `click-window-slot` (normal or shift click), `quick-move-window-slot`, or `move-window-slot` (source only). Item type, count, metadata, NBT and added/removed wire components, including custom names, must still match. Omitting `slotRef` deliberately acts on the current contents of that position. The check runs locally before prediction/send; **it is not a server-side atomic condition**. It cannot detect changes not yet received, distinguish identical replacements, or guard the cursor or destination. Do not drop the condition to retry a rejection.

**Maintainers changing versions (local development workflow):** Update and stage every localized root README with the target version, release state, changes and upgrade notes. Then run `npm --no-git-tag-version version <target>`. The gate reads the staged documents and stops before npm rewrites either manifest if they do not match. Commit both npm manifests with the docs; this command creates no tag or release. Run `npm run test:readme-gate` for disposable Git-history checks.

**Check that an old reply did not recur (26.3):** Set `MCP_ENABLE_REPLY_WINDOW=1` on the test client connected to `127.0.0.1`. **Before the stimulus**, call `read-chat` with `{"observation":{"op":"open","text":"exact old reply","durationMs":2000}}`. Wait for `armed`, perform the action, then call it with `{"observation":{"op":"finish","cursor":"<original cursor>"}}`. Poll the same cursor if `pending`. Only `complete:true` with `status:not-observed` establishes that this connection received no matching literal system chat during that interval. Disconnects, session changes, expired cursors and gaps return `incomplete`; do not substitute a new cursor. One window (0.1–10 s, up to 256 relevant packets) is retained for 30 s after its deadline. Opening another window retires the previous cursor; sequence numbers are local to one window. Receipts do not retain unrelated message bodies. This excludes action bars, player chat and rendering, and does not establish what the server sent. Empty ordinary chat history is not evidence of absence.

## Validation and upgrades

The baseline is **v2.1.0**. Keep the previous installation and its MCP configuration for rollback.

**Headless compatibility gate:** after building, run `npm run qa:headless`. It verifies the real MCP stdio input schemas, disconnected errors and stale cursor isolation without starting a Minecraft server. Passing is not a gameplay pass. See the [run guide](docs/headless-stdio.md).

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
| Measure a point | `measure-position({"x":12,"y":68,"z":-4})` measures from the exact position of the bot’s feet. Returns `delta`, `distance` and `horizontalDistance` in blocks, plus `turnDegrees` (right positive, left negative, directly behind 180°, null for a vertical target or unknown yaw). Does not move, turn, or check reachability. |
| Check position, move, or stop following | `get-position`, `move-to-position`, `stop-pathfinding`. Use `get-player-state` to inspect navigation. |
| Look up a block name or find one in the world | `search-registry` searches the current version's registry; `find-blocks` looks for blocks actually present nearby. |
| Manage inventory, crafting, and containers | `list-inventory`, `craft-item`, `list-container`, `click-window-slot`. |
| Interact with entities or a plugin | Find entities with `list-nearby-entities`, then use `interact-entity`. Use `run-command-and-wait` when you need a command response. |
| See the structure in front of the bot | `get-bot-view` returns a PNG of collision geometry, **not** a vanilla client screenshot. [Visual preview](docs/visual-preview.md) |

For example, pass `{"kind":"block","query":"stone","limit":5}` to `search-registry` to look up block names containing “stone”. If there is another page, pass the returned `nextOffset` as `offset` in the next call.

`run-command-and-wait` only collects messages added after subscribing immediately before the command. It keeps a 250 ms quiet window after a match to collect multiline replies. A text match does not prove that the command caused a response; prefer separate sessions or plugin-provided request correlation for concurrent commands. If the connection ends, is replaced or starts reconfiguration during observation, the tool drops partial messages and does not retry.

## Verification and limits

```bash
npm run build
npm test
node scripts/native-26.3-smoke.mjs 25565
```

For byte-for-byte `dist` checks, use `npm run build` with a fresh output directory, not a bare `tsc` command. The build uses the lockfile-pinned TypeScript 6 JavaScript emitter; `npm run typecheck` still uses the native compiler. The two emitters can produce byte-different `.d.ts` files, so their build receipts are not interchangeable.

The last command connects to an existing isolated server on localhost. It requires the offline test account `McpSmoke263` and does not start a server. A live vanilla 26.3 run on 2026-12-01 verified direct login without a proxy, spawning, position, inventory, and game mode. MCP discovery listed 50 tools; registry pagination and stopping navigation were also checked. **Discovery is not a live acceptance test for every tool.** The [historical 26.2 test notes](docs/legacy-26.2-readme.md) are for reference; don't use their old fork installation commands.

The local development build also verified matching text and structured results from `measure-position` on a fresh vanilla 26.3 world in survival mode. Navigation stayed idle.

## Optional plugin acceptance tests

The optional [shop scenario](docs/shop-acceptance.md) checks item and scoreboard changes after a purchase. It is off by default and for isolated test servers only.

## Origins and licenses

- The MCP layer derives from `zkonikishi/Minecraft-MCP-Server` at `87bef694` ([Apache-2.0](LICENSE)); the game runtime derives from `zkonikishi/Mineflayer` at `f9e7db44` ([MIT](game-runtime/LICENSE)).
- The 26.3 adaptation draws on [Mineflayer PR #4206](https://github.com/PrismarineJS/mineflayer/pull/4206) at `ad4af126`. See the [data provenance notes](vendor/minecraft-data/SOURCE.md) for the pinned protocol data and its license.
- Design references (not runtime dependencies): [VitaminMCP](https://github.com/Backas03/VitaminMCP) · [MCPFabric](https://github.com/denfry/mcpfabric) · [aomarai/minecraft-mcp](https://github.com/aomarai/minecraft-mcp) · [Minecraft-Survival-MCP-Server](https://github.com/Netherite-Stack/Minecraft-Survival-MCP-Server) · [awesome-mineflayer-mcp](https://github.com/G0Osey99/awesome-mineflayer-mcp) · [Minecraft-Agent](https://github.com/Kevin-Liu-01/Minecraft-Agent).
