# Java 版本分类与原生连接

`check-version` 不传参数可查看当前版本和分组。1.8–1.12、1.13–1.16、1.17–1.19、1.20.x、1.21.x、26.1–26.3、26.4.x 是浏览分组；只列已登记客户端，并不把整个组视为相同版本。每次以具体版本查数据。缺少版本信息时，先明确服务器版本。

```json
{"version":"1.21","blocks":["stone","packed_ice_bricks"],"items":["stone"],"commands":["time set day","waypoint list"]}
```

- 指定版本只做模拟，不会修改连接或放宽执行条件。`issue: null` 仅表示静态检查未发现问题。不会确认权限、插件、选择器或复杂 NBT 参数。没有命令树的旧版本只接受少数基础命令；不能识别的命令（包括自定义插件指令）不通过聊天工具发送。
- 26.1、26.1.1 和 26.1.2 均使用协议 775，`via-auto` 选用 26.1。命令预检可识别 `/tp`、`/teleport`、`/tell` 和 `/w`；旧版本的 `/give`、`/setblock` 按旧物品、方块名和数字数据值检查，不能使用新版资源名。
- Via 模式要声明真实后端。命令按后端检查，蓝图方块和属性必须在客户端与后端都存在。无法确定 Via 后端时不推测可执行操作。离线蓝图仍使用 26.4 系列格式和安全限制，不保证旧数据值能够无损转换。项目数据包指令仅面向 26.4.x。
- `--version 26.4.1` 为协议 779、数据版本 5141。两个版本使用各自的版本声明；不要把客户端协议 778 伪装成 779。用 `get-capabilities` 核实实际连接。可选副本插件的实服测试范围见副本指南。

## 直连示例

在项目根目录执行：

```powershell
npm ci
npm run build
node dist/main.js --host 127.0.0.1 --port 25565 --connection-mode native --version 26.4 --username MyBot --auth offline
```

示例适用于自己管理的离线测试服。原生 26.4 必须显式指定版本，不传 `--backend-version`。连接后检查 `get-player-state.connection`：`mode=native`、`clientVersion=26.4`，没有 `via` 字段。不要用 `--ignore-scripts` 跳过安装器。只在安装依赖时写入项目的 minecraft-data，运行时不会修改服务端。

- `--version 26.4` 选择协议 778、数据版本 5136 及独立登录和游戏插件；26.3/777 和 26.2/776 继续使用原运行层。不要用未指定版本的自动探测来验收 26.4。
- [Via 模式](via-compatibility.md)的 `via-auto` 对 26.4 后端仍使用经过验证的 26.3 客户端。通过 Via 看到的注册表按客户端协议解释，不保证有 26.4 专属内容。
- 此变更没有放宽限于 26.3 的专项工具。尚未覆盖正版在线登录、复杂地形长距离寻路、所有容器及模组服。不是已发布的 2.0.4 安装包能力。

[生存玩法与四个新增工具的独立实服验收](gameplay-26.4.md)涵盖合成、容器、村民和附魔。

## 回归与实服验收

```powershell
npm test -- --concurrency=3 --timeout=5m
npm run qa:headless:test
# 仅连接已启动的本地隔离服；账号分别为 McpSmoke264 和 McpSmoke263。
node scripts/native-26.3-smoke.mjs 29564 26.4
node scripts/native-26.3-smoke.mjs 29563
```

26.4 基础检查包括原生登录、玩家状态、背包、游戏模式、注册表分页、图像返回、测距与空闲导航。要验证实际区块更新、背包物品、实体和移动，请单独使用**全新本地超平坦测试世界**，开启生存模式和简单难度，保证玩家西侧 5 格平坦无障碍。不要在生产服运行。启动 `node scripts/native-26.3-smoke.mjs 29564 26.4 --fixture` 后，玩家加入时在隔离服控制台立即执行：

```text
execute at McpSmoke264 run setblock ~2 ~ ~ minecraft:packed_ice_bricks
give McpSmoke264 minecraft:packed_ice_bricks 3
execute at McpSmoke264 run summon minecraft:frostbite ~4 ~ ~ {NoAI:1b,Silent:1b,Invulnerable:1b}
```

脚本只通过 MCP 工具观察结果并向西寻路，不需要给玩家 OP。测试结束后丢弃该测试世界。2026-12-12 在仅监听回环地址的原版 26.4 白名单服验证，实际从 (6.5, -60, -7.5) 走到 (3.5, -60, -7.5)。这不是对全部工具的实服认证。

## 来源与维护

- 注册表：[minecraft-data #1359](https://github.com/PrismarineJS/minecraft-data/pull/1359)，VolmitSoftware/minecraft-data 的 `a2dc0aedf163d9aa386d9acc1b8d5ff3448113f8`，沿用[上游 MIT 声明](../vendor/minecraft-data/SOURCE.md#license)。`overlay-26.4.json` 记录各文件摘要和公共特性映射。安装器比照 [node-minecraft-data #476](https://github.com/PrismarineJS/node-minecraft-data/pull/476) 为固定版本的加载器增加 registries 和 vanillaRecipes；不认识的加载器或数据会中止安装。
- 运行层：[Mineflayer #4263](https://github.com/PrismarineJS/mineflayer/pull/4263)，VolmitSoftware/mineflayer 的 `9257eb282d4429ff700a9f00d3a943a5549cf079`。变更的模块及 [MIT 许可](../game-runtime/lib/pc264/LICENSE) 在 `game-runtime/lib/pc264`，复用未变模块，保留项目的向量类型、语言设置与实体、窗口身份检查。
- 独立协议依赖：[node-minecraft-protocol #1561](https://github.com/PrismarineJS/node-minecraft-protocol/pull/1561)，通过 `minecraft-protocol-264` 加载。区块、物理、物品和窗口共用固定提交。完整来源和完整性摘要见 [package-lock.json](../package-lock.json)。这些是固定的开发提交，不能假定任意 npm 版本都等价。升级时应先重新验证安装器、原生新旧协议和两条 Via 入口。
