# Via 系列跨版本接入

MCP 不在 Node 内加载 Java 插件/模组，也不自动下载或启动 Via。
Via 在服务器、代理或服务端模组环境运行，MCP 使用明确指定的客户端协议连接它。

生存交互请看[跨版本生存验收](via-survival.md)，其中包含旧客户端箱子回读限制及可复现脚本。下文的连接检查保持只读。

## 26.4.1 和 26.4 如何选

- 26.4.1 后端（779）：`via-auto` 选择 26.4.1 同协议。要使用旧客户端，请明确写 `--version 26.3` 等版本，不能把自动选择当成转译成功的证明。
- 26.1、26.1.1、26.1.2 后端均使用 775，`via-auto` 选 26.1，不回退到 777。
- 26.4 后端（778）：`via-auto` 保持 26.3（777）；也可明确写 `--version 26.4.1`，以较新客户端连接旧后端。不要按新客户端推断旧后端的命令或方块。
- Paper 插件端使用 ViaVersion 5.13.2；旧客户端还要 ViaBackwards 5.13.2，1.8.9 示例另装 ViaRewind 4.2.1。使用独立 ViaProxy 3.5.1 时，端口指向代理。
- ViaProxy 3.5.1 转到 26.4.1 时，1.20.6 和 1.21.11 需使用下方的 MCPViaConfig 插件。

```powershell
# 以下仅用于本地离线测试服
node dist/main.js --host 127.0.0.1 --port 29567 --connection-mode via-plugin --version 26.3 --backend-version 26.4.1 --username MyBot --auth offline
node dist/main.js --host 127.0.0.1 --port 29568 --connection-mode via-proxy --version 26.4.1 --backend-version 26.4 --username MyBot --auth offline
```

连接前查 `get-capabilities.warnings`，连接后查 `operationEvidence.route`、`fixtureComponents` 和 `actions`。这些记录来自[隔离生存测试](via-survival.md)，不是探测到的当前插件版本或权限。

### 26.4 客户端连接 26.4.1 在线模式服

ViaProxy 3.5.1 存在[上游问题 #819](https://github.com/ViaVersion/ViaProxy/issues/819)。需要保留 26.4 客户端时，代理管理员应使用[上游官方构建 50510545040](https://github.com/ViaVersion/ViaProxy/actions/runs/50510545040) 中的 `ViaProxy-3.5.2-SNAPSHOT.jar`（[修复提交 6767d82](https://github.com/ViaVersion/ViaProxy/commit/6767d826d49631f94f8221898c3f36188a2402b2)）。这是开发构建，不是 3.5.2 正式版。下载 GitHub Actions 的 Artifacts 可能需要登录 GitHub。

- 解压后的 JAR SHA-256：`289ade4dea1161e3929ff2af98ebd768b9fc53dbc2e2bd78573b5d8fcbbdbb57`。不要用其他同名快照替代。停止代理并保留原 JAR 与配置备份，再按原有方式启动此构建。不要关闭服务端在线验证。它不是放在 `plugins/` 里的插件。
- MCP 参数：`--connection-mode via-proxy --version 26.4 --backend-version 26.4.1`。客户端不会修改代理或登录设置。若不需要固定 26.4，可显式选择 26.4.1 同协议。
- `get-capabilities.via.onlineCompatibility` 是版本提示，不是在线认证结果。此构建通过了隔离服协议回归，未做正版账号实登。下面的 MCPViaConfig 只处理 766/774 的配置阶段，不能替代 #819 的修复。

### ViaProxy 3.5.1 及构建 50510545040：旧客户端连接 26.4.1

**1.20.6 / 766 和 1.21.11 / 774 需要单独安装代理插件**。若你没有代理管理权限，请让代理管理员处理。只更新 MCP 客户端不够。

1. 从 [3.3.2 发布页](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/tag/v3.3.2) 下载 `MCPViaConfig-v3.3.2.jar`。停止自己的 ViaProxy 实例，将 JAR 放进 **ViaProxy 工作目录下的 `plugins/`**，不要放在 Paper、原版服或 MCP 目录。不要同时保留多个版本。
2. 启动代理并检查日志中有 `Enabled plugin 'MCPViaConfig'`。后端继续使用原版 26.4.1；不需要更改压缩、登录或白名单配置。
3. 在 MCP 启动参数中设置代理的主机和端口，使用 `--connection-mode via-proxy --version 1.20.6 --backend-version 26.4.1`。1.21.11 只替换客户端版本。不要选 `via-auto` 验证旧客户端，它会选 779。
4. 对照代理日志中的 `[MCPViaConfig] synchronized configuration 766 -> 779` 或 `774 -> 779`，以及 MCP 的 `get-capabilities` 和 `get-connection-status`。只有实际纠正状态才会打印该行。能力报告是测试记录，不能证明代理已安装插件。

ViaProxy 的配置阶段可能出现客户端侧提前进入 PLAY、服务端侧仍处于 CONFIGURATION 的状态。插件在转发登录确认后仅对这两种协议组合校正一次，不替换客户端、不重写消息内容。对同一代理的其他玩家，符合相同条件时也会生效。1.20.6 的配方解析修正由 MCP 客户端提供。

**回退**：停止代理，移出该 JAR，再启动。其他 ViaProxy 版本未验证，升级代理后应先不带插件复测。若无法安装，可另外选择 26.3 客户端或连接 ViaVersion + ViaBackwards 插件端；MCP 不会代为切换。

源码构建（JDK 25，产物路径须不存在）：

```sh
node bridge/via/build.mjs ViaProxy-3.5.1.jar MCPViaConfig-v3.3.2.jar
```

## 26.4 后端（早期连接测试）

直连原版 26.4 请用 [原生 26.4 / 778](native-26.4.md)，显式指定 `--connection-mode native --version 26.4`。以下是需要保留旧客户端时的转译路线。

```powershell
# 已安装 ViaVersion 和 ViaBackwards 的 Paper 26.4，端口按实际情况替换
node dist/main.js --host 127.0.0.1 --port 29567 --connection-mode via-plugin --version via-auto --backend-version 26.4 --username MyBot --auth offline
# 已启动的 ViaProxy，端口必须指向代理而不是原版服
node dist/main.js --host 127.0.0.1 --port 29568 --connection-mode via-proxy --version via-auto --backend-version 26.4 --username MyBot --auth offline
```

`via-auto` 不探测网络。对于 26.4 后端固定选择 26.3 / 777，以保留已测跨版本行为。其他正式版后端优先选择项目支持、协议号一致的客户端（例如 1.8.9 → 1.8.8）；没有匹配时使用兼容基线 26.3。缺少后端、未知标签或快照会被拒绝。要固定特定客户端，直接传 `--version 26.2` 等版本。自动选择不代表外部转译器已安装。

`get-player-state.connection.via` 返回实际客户端协议、声明的后端协议、方向、建议组件和数据视角。26.3 → 26.4 的预期值为 `777 → 778`、`older-client`。游玩数据仍然是 26.3 视角，不承诺 26.4 专属内容原样呈现。使用服务端模组时，建议组件仅说明转译方向，不表示可以直接将 Bukkit 插件装入模组服务端。

| 隔离后端 | 客户端（传给 MCP 的 --version） | 结果 |
| --- | --- | --- |
| Paper 26.4 #64，ViaVersion 5.13.0、ViaBackwards 5.13.0、ViaRewind 4.2.1 | via-auto（26.3）、26.2、1.21.11、1.8.9、显式 26.4（同协议对照） | 5/5 |
| ViaProxy 3.5.0 → 原版 26.4 | via-auto（26.3）、1.21.11、26.2 | 3/3 |

八种配置（七条转译路线和一条同协议对照）均使用回环白名单、新世界和普通玩家，检查登录、连接诊断、[能力报告与工具列表](capabilities.md)、三格水平测距及 PNG 预览。26.2 曾在登录后因移动数据无效断线；旧物理循环现按协议能力发送 tick 结束标记，传送应答与普通位移不在同一 tick 重复发送。延长观察后，26.2 在 Paper 上重复两次通过，在 ViaProxy 上也通过。1.8.9 使用 Y=64 平台。未覆盖旧版负高度、全部交互、内容模组或 ViaFabric 实服。ViaProxy 3.5.0 CLI 在本机把裸数值 26.4 当成 Double，测试使用代理默认的后端自动识别（原版后端启用状态响应）；这与 MCP 的 `via-auto` 是两件事。

复跑示例（仅已有隔离入口，不会自动启动或安装服务端；不要使用生产端口）：

```powershell
node scripts/via-connection-smoke.mjs --port 29567 --mode via-plugin --version via-auto --backend 26.4
node scripts/via-connection-smoke.mjs --port 29568 --mode via-proxy --version via-auto --backend 26.4
```

```powershell
# 较旧机器人连接装有 ViaVersion + ViaBackwards 的较新服务器
node dist/main.js --host 127.0.0.1 --port 29567 --version 1.21.11 --connection-mode via-plugin --backend-version 26.2 --auth offline

# 较新机器人连接 ViaProxy，再转至较旧服务器
node dist/main.js --host 127.0.0.1 --port 29568 --version 26.2 --connection-mode via-proxy --backend-version 1.20.1 --auth offline
```

- `--version` 指定机器人客户端版本或显式选择策略 `via-auto`，不能把后端版本当客户端版本。
- Via 模式必须显式填写 `--version`，避免服务器探测值选错协议。
- 固定客户端版本时，`--backend-version` 只用于诊断。选择 `via-auto` 时必须提供已知的后端版本。
- `get-player-state.connection` 返回请求/实际客户端版本、入口和声明模式；`translationDetection: not-probed` 明确表示未自动检测转译器。
- `native` 是默认连接声明，不证明线路上没有代理或 Via；原生验收仍需独立确认环境。
- 1.8.9 可能显示为 1.8.8，两者协议号均为 47；验收应比较协议号而不是版本别名字符串。

## 组件边界

| 组件 | 接法 | 状态 |
| --- | --- | --- |
| ViaVersion + ViaBackwards | 服务端插件，`via-plugin` | 隔离 Paper 跨版本实测 |
| ViaRewind | 配合前两者覆盖更旧客户端 | 1.8.9 客户端实测，不代表所有旧版本 |
| ViaProxy | 连接代理监听端口，`via-proxy` | 隔离旧服链路测试 |
| ViaFabric 服务端模式 | `via-server-mod` | 配置支持，尚未实机验收 |
| ViaFabric / ViaFabricPlus 客户端模式 | 必须运行真实 Java 客户端 | 无法直接装进 Mineflayer/Node |

Via 只解决其支持范围内的协议转译，不提供 Forge/NeoForge/Fabric 内容模组的客户端实现、注册表或自定义握手。
较旧客户端可能看到替代方块/物品；MCP 的物品、碰撞和实验性视觉均基于转译后的客户端数据，不是后端内容的无损表达。
特别是 1.16 及更旧客户端无法完整呈现新版扩展世界高度；本次 1.8 验收使用 Y=64 固定平台，不能据此宣称负 Y 区域可用。首次复跑的负 Y 开箱失败已保留记录：动态出生坐标还可能将箱子放到被地面遮住的位置。
资源包接受、模型渲染、模组专有界面不因 Via 连通而自动支持。

## 2026-09-15 测试与根因

使用 Paper 26.2-92、ViaVersion 5.11.0、ViaBackwards 5.11.0、ViaRewind 4.1.3，
以及 ViaProxy 3.4.12 → vanilla 1.20.1，隔离端口 29567/29568/29569。
测试覆盖登录、诊断标签、多行聊天响应、物品、真实方块开箱、实验性 PNG、解析错误检查。
修复后四条链路均通过（每条 7 项，共 28/28）；三个 Java 进程与四个 MCP 客户端均正常退出，退出码为 0。
不涉及生产端口 25565。这里的多行测试使用 tellraw，不冒充已删除的 ZAppearance /zapptest 测试。

首次测试发现 26.2 数据集混淆新增 spectator_action 与旧 teleport_to_entity：
缺少一个映射槽位，arm_animation 及后续交互包错位；block_place 被服务端当成 test_instance_block_action 解码并踢出。
已按 Paper GameProtocols 注册顺序修正 0x3e–0x44，并区分 optional-varint 和 UUID 载荷。
安装器只允许已审查历史数据集的精确哈希迁移，未知差异仍拒绝覆盖。

官方项目：[ViaVersion](https://github.com/ViaVersion/ViaVersion)、[ViaBackwards](https://github.com/ViaVersion/ViaBackwards)、[ViaRewind](https://github.com/ViaVersion/ViaRewind)、[ViaProxy](https://github.com/ViaVersion/ViaProxy)、[ViaFabric](https://github.com/ViaVersion/ViaFabric)、[ViaFabricPlus](https://github.com/ViaVersion/ViaFabricPlus)。
