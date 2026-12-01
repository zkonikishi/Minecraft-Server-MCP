# Minecraft Server MCP

单仓库维护的 Minecraft Java 版机器人 MCP 服务。MCP 工具层在 src，游戏运行层源码在 game-runtime，它是 Minecraft Server MCP 的一部分，不是独立安装或发布的包；不需要克隆另一个项目。保留源项目许可与署名，独立仓库不等于从零编写协议栈。

## 安装与运行
使用 Node.js 24.12+（24.x）和 npm，从仓库根目录运行：

    npm ci
    node dist/main.js --host 127.0.0.1 --port 25565 --version 26.3 --username MyBot

通过 MCP 客户端的 stdio 配置启动同一条 node 命令；将入口替换为实际绝对路径。运行会尝试连接指定服务器。示例默认为离线身份，正版服使用 --auth microsoft。不要提交认证缓存。

## 版本和验收
原生目标 Java 26.3（协议 777）。2026-12-01 在隔离的原版 26.3 实服上通过 MCP 登录、出生、读取坐标、背包与游戏模式，无代理。本次重构后实服工具发现返回 50 项，另验证了注册表翻页、寻路状态及无目标时的停止操作。不是全部 50 项均已实服验收，也不代表所有 Paper 插件或客户端模组兼容。

    npm run build
    npm test
    node scripts/native-26.3-smoke.mjs <测试服本机端口>

上面的实服测试要求已运行的隔离服允许离线测试账号 McpSmoke263。旧 26.2 回归与历史说明见 [迁移前文档](docs/legacy-26.2-readme.md)，其中的旧 fork 安装命令不再适用。行为模式见 [说明](docs/behavior-modes.md)。

## 来源与修改
- MCP 层来自 zkonikishi/Minecraft-MCP-Server 87bef6941f5b5cad0abf42fdee3491aae745194b（Apache-2.0，见 LICENSE）。
- 游戏运行层沿用的代码来自 zkonikishi/Mineflayer f9e7db4447afda7838f08aa13430ec768738c178（MIT，见 game-runtime/LICENSE）。
- 26.3 机器人适配参考 [Mineflayer PR 4206](https://github.com/PrismarineJS/mineflayer/pull/4206)，取自 ad4af12611fd55309bb387b2b416212bffb0eddf：移植挖掘、挥手、实体移动等逻辑，仅在 26.3 使用新的传送确认与物理调度。
- 原生数据来自 [suisarbre/minecraft-data](https://github.com/suisarbre/minecraft-data/tree/312f3cada17a7d9e2e1a1834fe26f17296163096)；数据许可与来源见 vendor/minecraft-data/SOURCE.md。协议、区块与物理依赖按提交锁定，仍使用外部库。
- 项目参考：[VitaminMCP](https://github.com/Backas03/VitaminMCP)（服务端事件交叉验证）；[MCPFabric](https://github.com/denfry/mcpfabric)（长任务）；[aomarai/minecraft-mcp](https://github.com/aomarai/minecraft-mcp/blob/main/docs/version-matrix.md)（版本和权限测试矩阵）。它们不是运行依赖。

## 工具补充：查名称、看寻路、停止跟随
- 不知道方块或物品的内部名时，用 `search-registry`，例如 `{"kind":"block","query":"stone","limit":5}`。按名称排序，取下一页时把返回的 `nextOffset` 传为 `offset`。这是机器人当前版本的注册表，不代表附近实际有这些方块，也不保证能枚举服务端私有模组。查附近的实例仍用 `find-blocks`。
- `get-player-state` 的 `navigation` 字段区分有目标、正在移动、正在挖掘和正在搭建；有跟随目标而暂时没移动是正常的。`stop-pathfinding` 可清除导航或跟随目标，重复调用无副作用；不取消创造飞行、手动按键或其他工具。
- 设计参考：[Minecraft-Survival-MCP-Server](https://github.com/Netherite-Stack/Minecraft-Survival-MCP-Server) 的本地注册表检索、[aomarai/minecraft-mcp](https://github.com/aomarai/minecraft-mcp/blob/main/docs/tools.md) 的有界分页、[awesome-mineflayer-mcp](https://github.com/G0Osey99/awesome-mineflayer-mcp) 的寻路状态和停止操作、[Minecraft-Agent](https://github.com/Kevin-Liu-01/Minecraft-Agent) 的显式停止动作。这里复用项目自己的运行层，没有复制这些仓库的源码，也没有新增运行依赖。

## 插件商店验收（可选）
隔离测试服可用一个 JSON 场景验证购买、发货和可见的计分板扣款；断线不重试。默认不启用，见 [商店验收、回执与复跑限制](docs/shop-acceptance.md)。

## OO 系列插件联调
可用普通玩家通过 MCP 验证 OOCore 命令权限、OOEngine 原版游戏目录和 OONPC 向导入口/对话。默认不开启；见 [隔离测试命令、验收边界及 Paper/Folia 回执](docs/oo-plugin-acceptance.md)。
