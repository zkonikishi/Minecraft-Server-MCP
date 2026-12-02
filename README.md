# Minecraft Server MCP

**简体中文** · [English](README.en.md)

让 MCP 客户端以一个玩家的身份进入 Minecraft Java 版服务器：读取玩家状态、寻找方块、操作容器，或验证插件在游戏里给玩家的反馈。它连接已有的服务器，不负责开服，也不需要启动桌面版 Minecraft。

MCP 工具在 [`src/`](src/)，源自 Mineflayer 的游戏运行层在 [`game-runtime/`](game-runtime/)。两者是**同一个项目**，安装时不需要再克隆或单独安装 Mineflayer。原生目标是 **Minecraft Java 26.3（协议 777）**。

<!-- project-version: 2.0.4; status: released -->
## 2.0.4 · 首个正式版

正式发行以 GitHub Release 的 **v2.0.4** 标签为准。此版整合游戏运行层、26.3 数据和可选的 OO 玩家验收工具。无需迁移配置；从旧检出升级时按下方步骤重新执行 `npm ci`，不要复用旧 `node_modules`。本版不包含正在开发的双语玩家探针。

## 快速开始

使用 Node.js 24.x（24.12 或更高）和 npm。先启动允许测试账号加入的 Minecraft 服务器，再执行：

```bash
git clone https://github.com/zkonikishi/Minecraft-Server-MCP.git
cd Minecraft-Server-MCP
npm ci
node dist/main.js --host 127.0.0.1 --port 25565 --version 26.3 --username MyBot --auth offline
```

`npm ci` 会安装锁定的依赖并构建入口。示例使用本机离线测试服；需要微软账号验证的服务器改用 `--auth microsoft`。不要为了运行示例而关闭公开服务器的身份验证，也不要提交认证缓存。

## 接入 MCP 客户端

在支持 **stdio** 的 MCP 客户端中加入以下配置。把第一项参数换成你机器上 `dist/main.js` 的**绝对路径**；Windows 也可以写成 `E:/Server/Ai/MCP/Minecraft-Server-MCP/dist/main.js`。客户端会启动这个进程，不必同时再运行一份相同用户名的机器人。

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

连上后，先调用 `get-position` 确认机器人已出生，再试 `list-inventory`。行为模式默认是 `player`；其他模式不会授予服务器权限。[行为模式](docs/behavior-modes.md) · [通过 Via 连接其他版本](docs/via-compatibility.md)

## 能做什么

| 我想做什么 | 从哪个工具开始 |
| --- | --- |
| 查位置、移动或停止跟随 | `get-position`、`move-to-position`、`stop-pathfinding`。用 `get-player-state` 查看寻路状态。 |
| 查方块名称，或查附近世界 | `search-registry` 搜当前版本的注册表；`find-blocks` 才会查周围实际存在的方块。 |
| 操作背包、制作和容器 | `list-inventory`、`craft-item`、`list-container`、`click-window-slot`。 |
| 与实体或插件交互 | `list-nearby-entities` 找实体，`interact-entity` 交互；`run-command-and-wait` 等待命令回显。 |
| 看机器人面前的结构 | `get-bot-view` 返回碰撞几何的 PNG 预览，**不是**原版客户端截图。[预览说明](docs/visual-preview.md) |

例如，不知道石头的内部名称时，给 `search-registry` 传入 `{"kind":"block","query":"stone","limit":5}`。有下一页时，把返回的 `nextOffset` 作为下次的 `offset`。

## 验证与边界

```bash
npm run build
npm test
node scripts/native-26.3-smoke.mjs 25565
```

最后一条连接已有的本机隔离服；它需要允许离线测试账号 `McpSmoke263` 进入，不会自动开服。2026-12-01 的原版 26.3 实测覆盖了无代理登录、出生、坐标、背包和游戏模式；MCP 发现了 50 个工具，并验证了注册表分页和寻路停止。**工具能被列出，不等于每个操作都已实服验收。** [旧 26.2 测试记录](docs/legacy-26.2-readme.md)仅供参考，不要使用其中指向旧 fork 的安装命令。

## 可选插件验收

隔离测试服可以用 [OO 系列玩家侧探针](docs/oo-plugin-acceptance.md) 检查权限、目录和向导对话，或用[商店场景](docs/shop-acceptance.md)验证购买后的物品和计分板余额变化。两者默认关闭；不要在生产服运行会修改状态的测试。

## 来源与许可

- MCP 层沿用原 `zkonikishi/Minecraft-MCP-Server` 的 `87bef694`（[Apache-2.0](LICENSE)）；游戏运行层沿用原 `zkonikishi/Mineflayer` 的 `f9e7db44`（[MIT](game-runtime/LICENSE)）。
- 26.3 适配参考 [Mineflayer PR #4206](https://github.com/PrismarineJS/mineflayer/pull/4206) 的 `ad4af126`；协议数据、许可和固定来源见 [数据来源说明](vendor/minecraft-data/SOURCE.md)。
- 设计参考（不是运行依赖）：[VitaminMCP](https://github.com/Backas03/VitaminMCP) · [MCPFabric](https://github.com/denfry/mcpfabric) · [aomarai/minecraft-mcp](https://github.com/aomarai/minecraft-mcp) · [Minecraft-Survival-MCP-Server](https://github.com/Netherite-Stack/Minecraft-Survival-MCP-Server) · [awesome-mineflayer-mcp](https://github.com/G0Osey99/awesome-mineflayer-mcp) · [Minecraft-Agent](https://github.com/Kevin-Liu-01/Minecraft-Agent)。
