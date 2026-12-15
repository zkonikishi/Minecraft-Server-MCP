# 工程能力与边界

本轮开发到 **3.0.0** 为止。项目面向 Minecraft Java 版，以全版本兼容为目标。离线设计与游戏内操作分开判断，当前连接可用的工具以 `get-capabilities` 为准。

| 任务 | 可用能力 | 使用边界 |
| --- | --- | --- |
| [蓝图](blueprints.md) | 导入、变换、分层预览、WorldEdit 导出、施工与补缺 | 不自动清除占用方块，不保证所有方块可自动放置 |
| [建筑与红石](logic-rooms-2.8.md) | 多层住宅、房间识别、装修、逻辑板和时序诊断 | 离散模拟不能代替实服物理验证 |
| [城市与物资](engineering.md) | 地形、分区、仓储预算、配送及异常核对 | 预算不是预留，未确认的转移需先核实 |
| [工程协作](engineering.md) | 中文多任务预览、持久队列、依赖、分工、租约、断点复扫与接管 | 只调度共享工单板中的施工任务，不自动授权游戏操作 |
| [副本](dungeons.md) | 设计、怪物与技能配置、团队奖励 | 插件版本和手动绑定按目标服单独验收 |

[离线工单面板](work-board.html) · [连接与协议](via-compatibility.md) · [发布记录](https://github.com/zkonikishi/Minecraft-Server-MCP/releases)
