# Minecraft Server MCP

[English](README.en.md) · [下载正式版](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/latest) · [使用手册](docs/engineering.md) · [更新记录](https://github.com/zkonikishi/Minecraft-Server-MCP/releases)

让支持 MCP 的 AI 以玩家身份加入 Minecraft Java 版服务器。你可以让它查看背包、规划建筑和内饰、检查红石电路，或让几名机器人按蓝图分工施工。项目包含游戏运行时和 MCP 工具，不包含 Minecraft 服务端。

**目标是兼容 Minecraft Java 版全版本。** 实际能用哪些功能，取决于机器人使用的协议、服务器、转译方式和权限。先用 `get-capabilities` 查看当前连接，不要把某个测试版本当作支持范围，也不要把能进服当作所有功能都能用。

<!-- project-version: 3.1.0-dev; status: development -->

## 3.1.0-dev 开发中更新

> 当前源码树是开发版，不是已发布正式版。以下内容仅在本地开发分支完成离线验证；发布前仍需真实隔离服、Windows/Linux 实际运行和维护者评审。

- 工具处理器内的策略拒绝、忙、无效查询、能力拒绝、未连接与执行失败增加稳定的 `structuredContent` 错误码，同时保留原 `content` 文本与 `isError`；MCP SDK 在进入处理器前的 schema 校验仍返回 SDK 自身的错误文本。
- `jump` 会在 250ms 控制状态释放完成后才结束调用，避免独占动作许可过早释放；配方查询与制作回执新增结构化结果。
- 通过锁文件补丁修复生产依赖的审计项：`npm audit --omit=dev` 为 0；全量审计剩余项仅来自开发/测试工具链。
- CI 在 Node.js 24 检查中加入无桌面 stdio 协议门禁；已有能力清单约束、全量测试与构建门禁保留。详见[访问策略与能力清单](docs/capabilities.md)及发布交付记录。

## 快速接入

1. 从[正式版下载页](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/latest)选择 Windows x64 或 Linux x64（glibc），解压到新目录。便携包自带 Node.js 和依赖。
2. 打开 `mcp-config.example.json`，将 `command` 和 `args[0]` 分别改为包内运行时和 `app/dist/main.js` 的绝对路径，再设置服务器地址、端口、客户端版本和账号。
3. 将配置合并到支持 **stdio** 的 MCP 客户端，刷新工具。让 AI 调用 `get-connection-status` 和 `get-capabilities`；进入世界后，用 `get-position` 和 `list-inventory` 检查位置与背包。

`--auth offline` 只适用于允许离线身份的测试服。需要微软账号验证时用 `--auth microsoft`，不要分享登录缓存。行为模式不会授予服务器权限。

### 如何选择连接方式

- **直连**：用 `--version` 指定可用的客户端版本。具体功能见[能力说明](docs/capabilities.md)。
- **跨版本**：已有 ViaVersion 插件或代理时，设置 `--connection-mode via-plugin` 或 `via-proxy`。可配合 `--version via-auto` 和 `--backend-version` 声明已知后端版本。代理模式连接代理端口；后端版本不等于客户端协议。见 [Via 配置与限制](docs/via-compatibility.md)。
- **只读接入**：需要给 AI 收窄工具面时，使用 `--access-policy restricted`。它只开放明确列出的无副作用读取/计算工具，不开放游戏变更、本地写入、聊天或命令，也不会在出生/重连时自动发言或请求游戏模式。写操作需确认后另起进程改为默认的 `legacy`；角色模式不能提权。见[访问策略与能力清单](docs/capabilities.md)。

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
