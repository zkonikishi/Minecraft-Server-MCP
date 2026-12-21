# Minecraft Server MCP

[English](README.en.md) · [下载正式版](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/latest) · [使用手册](docs/engineering.md) · [更新记录](https://github.com/zkonikishi/Minecraft-Server-MCP/releases)

让支持 MCP 的 AI 以玩家身份加入 Minecraft Java 版服务器。你可以让它查看背包、规划建筑和内饰、检查红石电路，或让几名机器人按蓝图分工施工。项目包含游戏运行时和 MCP 工具，不包含 Minecraft 服务端。

**目标是兼容 Minecraft Java 版全版本。** 实际能用哪些功能，取决于机器人使用的协议、服务器、转译方式和权限。先用 `get-capabilities` 查看当前连接，不要把某个测试版本当作支持范围，也不要把能进服当作所有功能都能用。

<!-- project-version: 3.3.2; status: released -->

## 本地语言

`--language zh-CN` 设置 MCP 本地提示，支持 `zh-CN`、`zh-TW`、`en-US`、`ja-JP`、`ko-KR`、`de-DE`、`fr-FR`、`es-ES`、`ru-RU`、`pt-BR` 和 `auto`。不传时优先沿用 `--locale`，再看系统语言，无法识别时回退英语。`--locale` 是玩家向游戏声明的语言；两者可独立设置。

语言包随程序提供，覆盖常用操作标题、蓝图推荐、版本提示和常见错误摘要。工具名、字段、方块 ID、玩家聊天、原始诊断和部分技术说明保留原文。用 `get-capabilities` 查看当前实例的 `localization`。

## 先选蓝图，再检查版本

> 我想建一座城堡，给我几个免费方案，列出占地和来源，先不要建。

用 `recommend-blueprints` 按建筑类型选图。内置方案可以直接交给 `import-blueprint`；[SchemCraft](https://www.schemcraft.com/schematics) 大型作品提供作者页面、许可和尺寸，需自行分区。另有两组经固定版本校验的 MIT 示例，可在同意下载后用 `preview-source` 查看分区、材料和省略项，再用 `import-section` 选择区块。不会自动下载或施工。

`render-blueprint` 可查看俯视图、分层图或等距示意图。需要本机只读工程台时，设置 `MCP_DASHBOARD_PORT=18770`，启动后打开 http://127.0.0.1:18770/ 。[选图、跨版本材料替换与自主施工](docs/fabrication.md#选图分区与现场)。

`check-version` 列出支持的客户端分类，并按具体版本预检方块状态、物品和命令。比如在 1.21 上，`/waypoint list` 和 `packed_ice_bricks` 会被拦下。Via 连接请声明真实的 `--backend-version`。见[版本选择和限制](docs/native-26.4.md)。

## 让机器人完成一项工程

> 在平地设计一间现代书房。列出材料、入口和照明，等我确认再施工。遇到已经有人放置的方块，先停下来。

用 `design-studio` 生成带内饰的工作室，或用 `design-redstone` 设计电路。先调用 `review-fabrication` 检查现场和缺料，确认后再执行。大工程可以切分工单、核对进度，断线后重新扫描剩余部分。见[施工与电路实测](docs/fabrication.md)。

## 让 AI 先检查，再操作

只想查看背包或评估方案时，在启动参数中加入 `--access-policy restricted`。需要施工时，确认范围后再用默认的 `legacy` 模式启动。先看[访问策略与工具清单](docs/capabilities.md)，不要让 AI 反复尝试被拒绝的操作。

制作或转移物品后，优先读取 `structuredContent`。`busy` 表示机器人正忙，等当前动作结束再决定是否继续；`unconfirmed` 表示物品可能已经变动，先核对背包和容器，避免重复操作。没有结构化结果时，检查 `isError` 和文本提示。

## 快速接入

1. 从[正式版下载页](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/latest)选择 Windows x64、Linux x64（glibc）或 [macOS](docs/macos-portable.md)（Apple Silicon 选 arm64，Intel 选 x64），解压到新目录。便携包自带 Node.js 和依赖。
2. 打开 `mcp-config.example.json`，将 `command` 和 `args[0]` 分别改为包内运行时和 `app/dist/main.js` 的绝对路径，再设置服务器地址、端口、客户端版本和账号。
3. 将配置合并到支持 **stdio** 的 MCP 客户端，刷新工具。让 AI 调用 `get-connection-status` 和 `get-capabilities`；进入世界后，用 `get-position` 和 `list-inventory` 检查位置与背包。

`--auth offline` 只适用于允许离线身份的测试服。需要微软账号验证时用 `--auth microsoft`，不要分享登录缓存。行为模式不会授予服务器权限。

### 如何选择连接方式

- **直连**：用 `--version` 指定可用的客户端版本。具体功能见[能力说明](docs/capabilities.md)。
- **跨版本**：已有 ViaVersion 插件或代理时，设置 `--connection-mode via-plugin` 或 `via-proxy`。可配合 `--version via-auto` 和 `--backend-version` 声明已知后端版本。例如，安装 ViaVersion 和 ViaBackwards 5.13.2 的 26.4.1 后端可用 `--version 26.3 --backend-version 26.4.1`；改用 `via-auto` 时会选 26.4.1（779），不再转译。使用 ViaProxy 3.5.1 时请连接代理端口；1.20.6 和 1.21.11 客户端连接 26.4.1 后端，还须将发布页的 `MCPViaConfig-v3.3.2.jar` 放入代理的 `plugins/` 目录并重启代理。26.1.x 自动匹配协议 775；26.4 客户端连接 26.4.1 在线服时请用官方修复构建 #50510545040。见 [Via 配置与限制](docs/via-compatibility.md)。

## 可以直接这样问 AI

| 任务 | 示例 | 指南 |
| --- | --- | --- |
| 探索与生存 | 看看我有哪些材料，先预览去仓库的路线。 | [导航](docs/navigation.md) · [行为模式](docs/behavior-modes.md) |
| 建筑与内饰 | 导入这份蓝图，找出能布置书房的房间，先给我看预览。 | [蓝图与装修](docs/blueprints.md) |
| 红石 | 为 A 异或 B 设计逻辑板，列出四种输入的预期输出。 | [红石与房间](docs/logic-rooms-2.8.md) |
| 城市与协作 | 按工种分配空闲机器人，列出缺料和租约过期的工单。 | [工程调度](docs/engineering.md) · [多实例](docs/platform-2.5.md) |
| 副本制作 | 规划一个团队副本，导出 MythicMobs 和 MythicDungeons 配置供检查。 | [副本手册](docs/dungeons.md) |

### 从一句话到工单

> 用 `plan-engineering` 预览：在100,64,200建造两层现代住宅：客厅、卧室；再建造3输入与门；同时建造2路自动熔炉。只列出蓝图、材料和先后顺序，先别施工。

预览不改变世界。核对坐标、间距、材料和手工步骤后，使用已配置共享工程目录的命名实例确认入队。分配工单不会自动移动机器人或放置方块。现场条件变化时，重新检查再执行。

## 从源码运行

使用 Node.js 24.x（至少 24.12）和 npm。`npm ci` 会构建入口。

```bash
git clone https://github.com/zkonikishi/Minecraft-Server-MCP.git
cd Minecraft-Server-MCP
npm ci
```

下面是本机离线测试服的源码配置。请替换入口绝对路径，由 MCP 客户端启动进程。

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

## 来源与许可

本项目整体采用 [GNU AGPL v3（仅第 3 版）](LICENSE)。如果你修改程序并让用户通过网络远程与修改版交互，须在显著位置向这些用户提供免费获取该修改版对应源码的方式。详见[许可与来源说明](NOTICE)。已发布的 v3.0.0 及更早版本仍按各自随附的许可使用。

- MCP 层沿用原 `zkonikishi/Minecraft-MCP-Server` 的 `87bef694`（[Apache-2.0](LICENSES/Apache-2.0.txt)）；游戏运行层沿用原 `zkonikishi/Mineflayer` 的 `f9e7db44`（[MIT](game-runtime/LICENSE)）。
- 26.3 适配参考 [Mineflayer PR #4206](https://github.com/PrismarineJS/mineflayer/pull/4206) 的 `ad4af126`；协议数据、许可和固定来源见 [数据来源说明](vendor/minecraft-data/SOURCE.md)。
- 设计参考（不是运行依赖）：[VitaminMCP](https://github.com/Backas03/VitaminMCP) · [MCPFabric](https://github.com/denfry/mcpfabric) · [aomarai/minecraft-mcp](https://github.com/aomarai/minecraft-mcp) · [Minecraft-Survival-MCP-Server](https://github.com/Netherite-Stack/Minecraft-Survival-MCP-Server) · [awesome-mineflayer-mcp](https://github.com/G0Osey99/awesome-mineflayer-mcp) · [Minecraft-Agent](https://github.com/Kevin-Liu-01/Minecraft-Agent)。
