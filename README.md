# Minecraft Server MCP

**简体中文** · [English](README.en.md)

让 MCP 客户端以一个玩家的身份进入 Minecraft Java 版服务器：读取玩家状态、寻找方块、操作容器，或验证插件在游戏里给玩家的反馈。它连接已有的服务器，不负责开服，也不需要启动桌面版 Minecraft。

MCP 工具在 [`src/`](src/)，源自 Mineflayer 的游戏运行层在 [`game-runtime/`](game-runtime/)。两者是**同一个项目**，安装时不需要再克隆或单独安装 Mineflayer。原生支持 **Java 26.3（777）** 和 **26.4（778）**。

<!-- project-version: 2.23.0; status: released -->

## 2.23.0 · 智能施工总调度

按分区优先级和前置工单给空闲机器人派工，用 `city-dispatch-status` 查看进度、缺料暂停和待核对的运输。指定来源箱和目的地后，`review-city-resupply` 自动生成补给清单，一趟最多 4 种建材。确认派工不会直接移动机器人或放置方块。[操作示例](docs/blueprints.md)

## 2.22.0 · 仓储预留与施工配送

为城市工单预留普通单箱，确认后由机器人取出建材、步行送到工地，或存入指定的现场箱。中断后用 `list-city-deliveries` 找回进度；如果取放结果不明，先核对箱子和背包，不重复点击。[配送示例](docs/blueprints.md)

## 2.21.0 · 城市物资供应与缺料恢复

用 `plan-city-supply` 核算全城用料，或用 `review-city-supply` 只给现场尚未建成的部分配货。分区清单列出负责的机器人、随身材料、各仓库提货量及缺口。缺料时可确认暂停自己的工单，补料后重新检查并恢复。[操作示例](docs/blueprints.md)

## 2.20.0 · 城市现场采集与施工恢复

在已加载的主世界里，先用 `survey-city-terrain` 采集地形，再用 `review-city-work` 查看每个分区的障碍、地基、净空和工单占用。确认排单只写本地看板。重启后通过 `city-work-status` 找回进度；放置方块仍需单独确认。[操作示例](docs/blueprints.md)

## 2.19.0 · 山地与河谷城市

说“规划4×3现代山地城市”或“规划3×3中式河谷城市”，也可给 `plan-city` 传入相对高程图。规划器统一计算建筑平台、填土地基、阶梯坡路和桥面。请按每个分区的 **X、Y、Z** 偏移拼接，粘贴时跳过空气。升级时解压到新目录并刷新工具列表。[输入示例与限制](docs/blueprints.md)

## 2.18.0 · 城市规划与分区导出

说“规划一座5×3现代商业城市”，用 `plan-city` 查看道路和用地分配，`get-city-sector` 取出单区蓝图，`export-city` 导出全套分区和坐标清单。用 `route-city` 查询街道路线。均为离线设计，不自动施工。请解压到新目录并刷新工具列表。[操作示例](docs/blueprints.md)

## 2.17.0 · 多房间装修与庭院景观

先说“划分房间别墅”，再说“批量装修别墅：现代”。用 `scan-rooms` 看分区，`plan-interiors` 统一新增家具的风格，再把结果 ID 交给 `plan-courtyard` 接入庭院。原图不改，不会自动施工。升级时解压到新目录并刷新工具列表。[操作示例](docs/blueprints.md)

## 2.16.0 · 智能内饰与房间识别

对已保存的蓝图说“装修小屋：现代书房”。用 `analyze-room` 识别已有家具，用 `plan-interior` 生成带家具的蓝图、增量用料和跳过原因。原图不改，离线规划不下发施工指令。升级时解压到新目录并刷新工具列表。[用法与限制](docs/blueprints.md)

## 2.15.0 · 蓝图排查、补建与复查

对已保存的建筑说“修复仓库@100,64,200”，先查看逐格差异和材料清单，再按计划补建。不会自动拆除或改写已有方块。升级时解压到新目录，更新 MCP 路径并刷新工具列表。[操作示例](docs/blueprints.md)

## 2.14.0 · 通用 WorldEdit 蓝图导出

可让 AI 把已导入、组合或生成的住宅、内饰和红石模块导出为 `.schem`。`export-blueprint` 返回文件资源，不写服务器目录；命令行用 `blueprint-pack.mjs --schem`。解压到新目录后刷新工具列表。[旋转、镜像与导出](docs/blueprints.md)

## 2.13.0 · 自动副本与团队奖励

说“制作自动副本：crypt”生成波次与桥接计划。安装独立的 MCPDungeonBridge 插件并导入地图后，按实例刷怪、结算和重开。原有手动模式保留。升级请解压到新目录，更新路径并刷新工具列表。[安装与限制](docs/dungeons.md)

## 2.12.0 · 副本制作与 Mythic 配置导出

说“制作副本：crypt”即可生成可检查的蓝图和波次清单。离线导出 WorldEdit 原理图、MythicMobs 技能与掉落、可选 MythicCrucible 道具；在 MythicDungeons 编辑器手动绑定。解压到新目录，更新路径后刷新工具列表。[副本示例与用法](docs/dungeons.md)

## 2.11.0 · 坡地地基

输入“坡地建造2层现代住宅：客厅、卧室@100,64,200”。AI 可以读取地面高差、估算补料并生成带地基的新蓝图。不会挖山或自动放置方块。请按返回的新原点预览。[坡地建房示例](docs/engineering.md)

## 2.10.0 · 红石诊断

检查多路组合电路，记录错误输入和输出、提示下一组拉杆状态。可直接说“诊断红石逻辑板：A异或B@100,64,200”。支持离线分析和只读现场探测，不会拨动拉杆。请解压至新目录并刷新工具列表。[半加器示例和操作步骤](docs/engineering.md)。

## 2.9.0 · 蓝图施工与工程协作

- 支持 JSON、Java 结构 NBT、Sponge v2/v3 和 Litematica 的纯方块蓝图。可生成带内饰的多层住宅、街区和红石模块，检查地块、材料和电路信号。
- Java 26.4 原生生存模式下，按预览确认分批施工、补料、换位、搭拆有限支撑。可选侧面放置，用于桥面补缺。支持多实例分区、工单交接、跨单施工和定期巡检。
- **升级**：解压到新目录，更新运行时和入口两个路径，刷新工具列表；不要覆盖旧目录。可用随包的 `examples/blueprints/Moonwalk.json` 练习导入。大型蓝图须分段，不会自动拆除冲突方块。Via 转译不等于原生施工能力。

[施工手册](docs/engineering.md) · [蓝图格式](docs/blueprints.md) · [离线调度台](docs/work-board.html) · [能力边界](docs/engineering-status.md)

## 2.8.0

`plan-project` 支持双输入红石公式和 1–4 间连通套间。新增 `plan-project-stage`，让 26.4 生存玩家按实际进度确认小批放置，无需 OP。定向家具和无支撑跨度仍需手工完成。大型工程请更新数据包。[示例与边界](docs/logic-rooms-2.8.md)。 升级时请新建目录、更新路径并刷新工具列表。源码部署先运行 `npm ci`。

## 2.7.0

新增 23 种工程预设：四位红石门、流水灯、带内饰木屋和双层住宅等。`plan-project` 生成分层图和服主命令，`inspect-project` 检查现场与信号。大型工程需服主安装随包附带的 Java 26.4 数据包。生存建造可选单箱补料、指定原木采集和木板合成。[使用示例](docs/projects-2.7.md)。 升级时请新建目录、更新路径并刷新工具列表。源码部署先运行 `npm ci`。

## 2.6.0

新增背包补给检查和生存建造：预览最多 4×4 的地板或墙，按保留量计算缺口，确认后逐格核对，可取消、查进度。只填空气，不拆除、不自动重试。见[建造指南](docs/building-2.6.md)。 升级时请新建目录、更新路径并刷新工具列表。源码部署先运行 `npm ci`。

## 2.5.0

新增 Windows 与 Linux x64 双平台便携包。支持命名实例隔离、只读模板配置和内存模板，预览后单次执行。[多实例与模板示例](docs/platform-2.5.md) · [Linux 安装](docs/linux-portable.md)。 升级时请新建目录、更新路径并刷新工具列表。源码部署先运行 `npm ci`。

## 2.4.0

新增局部环境摘要、变化对比和只读路线预览。未加载位置不视为安全通道。 升级时请新建目录、更新路径并刷新工具列表。源码部署先运行 `npm ci`。

## 2.3.0

新增生存计划预览、材料分析、确认执行和进程内收据。首个配方为煤炭火把，目标为附近普通箱子。

## 2.2.0

新增分操作的跨版本验收记录。符合条件的 Via 26.3 → 26.4 连接可使用村民与附魔工具，详情见 [docs/roadmap-2x.md](docs/roadmap-2x.md)。

## 2.1.1

优化单帧体素缓存和像素写入；连接失败按类别报告，避免回传登录错误原文。

## 2.1.0 · 历史版本

[配置指南](docs/windows-portable.md) · [升级与回退](docs/candidate-acceptance.md)

- 原生直连 Java 26.4，保留 26.3。支持通过 ViaVersion 插件或代理跨版本连接，修复 1.20.6 客户端连接 Paper 26.4 时的配方解码问题。
- 新增分段寻路、动态工具列表和 `get-hud`。`run-task` 可串行执行最多 16 步非破坏性任务，支持查看进度、取消和显式恢复失败任务。
- `get-connection-status` 可离线查询。可选的 `--auto-reconnect` 只在成功进服后断线时重试，最多五次；首次登录失败、被踢或主动关闭时不重试。
- 减少视图渲染的内存分配、注册表重复排序和无关实体的距离计算。

**升级**：解压到新目录，修改配置里 Node 和入口文件的绝对路径，重启并刷新工具列表。窗口操作请使用本次打开返回的 `windowRef`。源码用户请在干净目录执行 `npm ci`。

保留 `--auth microsoft`。本版未完成微软账号在线进服实测，未进行长时间稳定性验收。

## 原生 26.4、Via 跨版本与窗口选择

**26.4 原生直连**：显式使用 `--connection-mode native --version 26.4`，无需 Via。[安装、实服验收与边界](docs/native-26.4.md)。

[26.4 生存玩法](docs/gameplay-26.4.md)：村民交易和附魔可先预览再确认；合成和容器存取会核对数量。

[分段智能寻路](docs/navigation.md)：用 `navigate-to` 启动，`get-navigation-status` 查询，`stop-pathfinding` 取消。支持动态绕障、停滞重试和可选水面通行。

[跨版本能力矩阵](docs/capabilities.md)：用 `get-capabilities({})` 查询当前可用工具，或传 `{"tool":"trade-with-villager"}` 查看限制和替代方案。离线查询不触发重连。

[跨版本生存交互](docs/via-survival.md)：用 `search-registry` 的 `compareBackend: true` 对照两端物品名称与 ID。隔离验收覆盖放置与挖掘、火把合成、箱子存取和寻路。

**跨版本入口**：使用 `--connection-mode via-plugin --version via-auto --backend-version 26.4`，或把模式改为 `via-proxy`。这里仍使用 26.3 客户端转译。[已测链路](docs/via-compatibility.md)。

**窗口选择绑定到一次打开。** `open-block-window` 或 `list-current-window` 在末行返回 `windowRef`。把**当时看到的**引用原样传给 `click-window-slot`、`quick-move-window-slot`、`move-window-slot`、`close-current-window` 或可选的 `check-shop-purchase`；例如 `{"slot":0,"windowRef":"<观察结果中的 UUID>"}`。旧调用方不传引用会被拒绝；同标题重开也必须重新检查内容再作新选择，不自动重试。引用不冻结同一窗口内的物品变化。此保证不涵盖玩家自己的背包或客户端模组界面。

**多人共用容器：按物品取，还是按槽位取？** 先调用 `inspect-window-slot({"slot":0,"includeSlotRef":true})`。要取刚才看到的那一叠，把同一结果里的 `windowRef` 和 `slotRef` 一起传给 `click-window-slot`（普通或 Shift 点击）、`quick-move-window-slot`，或传给 `move-window-slot` 核对源槽。物品类型、数量、metadata、NBT、已添加或移除的网络组件（包括自定义名称）必须仍匹配；不传 `slotRef` 就是有意操作该位置的现有内容。核对在客户端预测或发送前执行，**不是服务端原子条件**：尚未收到的修改、内容完全相同的替换、光标及目标槽不在保证内。不要在失败后去掉条件重试。

**维护者改版本（本地开发流程）：** 先在各语言根 README 写好目标版本、发布状态、本次变化与升级说明，暂存这些文件，再运行 `npm --no-git-tag-version version <目标版本>`。门禁读取已暂存的文档；不匹配时会在 npm 改清单前停止。成功后将两份 npm 清单和文档一起提交，不自动打标签或发布。可用 `npm run test:readme-gate` 在临时 Git 仓库复核。

**验收“旧回复没有再出现”（26.3）：** 给回环测试客户端设置 `MCP_ENABLE_REPLY_WINDOW=1`，连接 `127.0.0.1`。在触发操作**之前**调用 `read-chat`，参数为 `{"observation":{"op":"open","text":"要排除的完整旧回复","durationMs":2000}}`。收到 `armed` 再操作；随后以 `{"observation":{"op":"finish","cursor":"<原游标>"}}` 读结果。`pending` 表示未满时长，继续查同一游标；只有 `complete:true` 且 `status:not-observed` 才能说明该连接在该段内没收到匹配的普通系统文本包。断线、换连接、游标过期或证据不足均返回 `incomplete`，不要换游标补证。每次只保留一个窗口（0.1–10 秒，最多 256 个相关包，结束后保留 30 秒）；新窗口会取代旧游标；序号只在本窗口内比较。观察结果不保存无关消息正文。此结论不涵盖动作栏、玩家聊天或屏幕渲染，也不等于服务器没发送。普通 `read-chat` 的空历史不能作此证明。

## 验收与升级

以下为 **v2.1.0** 基线。如需回退，请保留旧版目录及对应的 MCP 配置。

**无桌面兼容门禁：**构建后运行 `npm run qa:headless`。不启动 Minecraft 服，验证正式 MCP stdio 的工具输入、断线错误和旧游标隔离；通过不等于游戏验收通过。见[运行说明](docs/headless-stdio.md)。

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
| 测量目标坐标 | `measure-position({"x":12,"y":68,"z":-4})` 从脚下的精确坐标计算位移 `delta`、直线距离 `distance`、水平距离 `horizontalDistance`（格）和水平转角 `turnDegrees`（右正左负，正后方 180°，水平位置重合或朝向未知时为 `null`）。不移动、不转身，不判断能否到达。 |
| 查位置、移动或停止跟随 | `get-position`、`move-to-position`、`stop-pathfinding`。用 `get-player-state` 查看寻路状态。 |
| 查方块名称，或查附近世界 | `search-registry` 搜当前版本的注册表；`find-blocks` 才会查周围实际存在的方块。 |
| 操作背包、制作和容器 | `list-inventory`、`craft-item`、`list-container`、`click-window-slot`。 |
| 与实体或插件交互 | `list-nearby-entities` 找实体，`interact-entity` 交互；`run-command-and-wait` 等待命令回显。 |
| 看机器人面前的结构 | `get-bot-view` 返回碰撞几何的 PNG 预览，**不是**原版客户端截图。[预览说明](docs/visual-preview.md) |

例如，不知道石头的内部名称时，给 `search-registry` 传入 `{"kind":"block","query":"stone","limit":5}`。有下一页时，把返回的 `nextOffset` 作为下次的 `offset`。

`run-command-and-wait` 只收集发命令前订阅之后新增的消息，在匹配后保留 250 ms 安静窗口以收齐多行回复。它按文本匹配，不保证回复由该命令引起；并发发命令时，优先使用单独会话或插件提供的请求关联。若观察期间断线、换会话或开始重配置，不返回部分回复，且不会续等或重发。

## 验证与边界

```bash
npm run build
npm test
node scripts/native-26.3-smoke.mjs 25565
```

核对 `dist` 字节时，要从全新输出目录用 `npm run build`，不要用裸 `tsc` 替代。构建固定使用锁文件里的 TypeScript 6 JavaScript 编译器；原生 TypeScript 编译器仍用于 `npm run typecheck`。两者可能生成字节不同的 `.d.ts`，不能混作同一份构建证据。

最后一条连接已有的本机隔离服；它需要允许离线测试账号 `McpSmoke263` 进入，不会自动开服。2026-12-01 的原版 26.3 实测覆盖了无代理登录、出生、坐标、背包和游戏模式；MCP 发现了 50 个工具，并验证了注册表分页和寻路停止。**工具能被列出，不等于每个操作都已实服验收。** [旧 26.2 测试记录](docs/legacy-26.2-readme.md)仅供参考，不要使用其中指向旧 fork 的安装命令。

本地开发版另在全新原版 26.3 测试世界以普通生存玩家验证了 `measure-position` 的文本和结构化结果一致，测量后寻路仍为空闲。

## 可选插件验收

可在隔离测试服上用[商店场景](docs/shop-acceptance.md)验证购买后的物品和计分板余额变化。默认关闭，不要在生产服运行。

## 来源与许可

- MCP 层沿用原 `zkonikishi/Minecraft-MCP-Server` 的 `87bef694`（[Apache-2.0](LICENSE)）；游戏运行层沿用原 `zkonikishi/Mineflayer` 的 `f9e7db44`（[MIT](game-runtime/LICENSE)）。
- 26.3 适配参考 [Mineflayer PR #4206](https://github.com/PrismarineJS/mineflayer/pull/4206) 的 `ad4af126`；协议数据、许可和固定来源见 [数据来源说明](vendor/minecraft-data/SOURCE.md)。
- 设计参考（不是运行依赖）：[VitaminMCP](https://github.com/Backas03/VitaminMCP) · [MCPFabric](https://github.com/denfry/mcpfabric) · [aomarai/minecraft-mcp](https://github.com/aomarai/minecraft-mcp) · [Minecraft-Survival-MCP-Server](https://github.com/Netherite-Stack/Minecraft-Survival-MCP-Server) · [awesome-mineflayer-mcp](https://github.com/G0Osey99/awesome-mineflayer-mcp) · [Minecraft-Agent](https://github.com/Kevin-Liu-01/Minecraft-Agent)。
