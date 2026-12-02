# 用 Minecraft Server MCP 联调 OO 插件

这是**玩家侧**探针：MCP 启动一个普通机器人，用真实游戏连接发出命令或右键，先挂监听，再匹配本次响应。它不读取服务端数据库，不在服务器上安装依赖，默认不执行聊天选项，也不替作者发布菜单。需自己准备兼容的 26.3 **隔离测试服**、只监听回环的离线登录和白名单内的测试玩家（普通探针用非 OP）；勿指向生产服或转发生产服的端口。

从 MCP 项目根目录运行（29567 是示例；运行器不会启动、部署或关闭服务端）：

    npm ci
    node scripts/oo-acceptance.mjs 29567 all
    node scripts/oo-acceptance.mjs 29567 engine "服务器指南" OoMcpReader
    node scripts/oo-acceptance.mjs 29567 npc

输出为 stdout 上的一份 JSON，日志走 stderr。退出码：0 全部通过、1 有明确失败、2 无明确失败但存在证据不足。默认工具清单不变；现有 MCP 客户端要调用 `oo-player-probe`，设置 `MCP_ENABLE_OO_PROBE=1`，且 `--host` 必须是字面值 `127.0.0.1`。探针不接受任意命令。测试时请勿让其他操作者并发向同一机器人推送界面或消息。

| 探针 | 动作及预期 | 不能据此证明 |
|---|---|---|
| core-router | `/oo` 收到 OOCore 版本及模块路由提示 | 平台健康或托管存储可用 |
| core-reader-permission | `/oo core` 收到明确的缺权限消息，且观察期内没有管理员诊断；含链接样式的权限名按可见文字匹配 | 其他权限节点全部正确 |
| engine-guide | `/oo engine guide` 收到服务器发出的原版 inline Dialog，核对指定标题且有操作按钮 | 客户端实际像素、每个按钮、作者草稿/发布或网页编辑器 |
| npc-entry | `/oo oonpc` 收到固定向导操作提示；缺少模块路由单列为失败 | 向导已放置或玩家进度持久化 |
| npc-first / npc-return（显式选择） | 对给定的、四格内的村民实体 ID 右键一次，校验默认配置的首次或回访台词；不执行聊天中的选项 | 已完成“介绍主城”、区块重载或重启恢复 |

`all` 只执行前四个探针。自定义目录标题请作为第三个参数传入；修改过 OONPC 台词的服不使用默认台词验收。对话脚本应在**已放好向导且账号已到附近**的测试服上运行。先在 MCP 客户端用 `list-nearby-entities` 核实当前向导 ID；不要猜数值。以 123 为例：

    node scripts/oo-acceptance.mjs 29567 npc-first "服务器指南" OoMcpReader 123
    node scripts/oo-acceptance.mjs 29567 npc-return "服务器指南" OoMcpWriter 123

后一条预期 Writer 已在另一次明确操作中听完介绍。实体重建后重新核对 ID。若要在两个账号同时在线时测试，给各自独立的 MCP 会话调用探针；CLI 单次只运行一个账号。Windows 遇到 `FILESYSTEM_GUARD/IDENTITY_UNAVAILABLE` 时保留日志，不绕过 OOCore 存储保护。请在受支持的文件系统上测试 OONPC；普通村民、模拟事件和以往的非 MCP 客户端记录均不能替代本轮实服证据。

## Linux/ext4 双玩家介绍验收

在一次性、新建的 Paper 26.3 默认超平坦世界上安装 OOCore 和 OONPC，用默认向导文案，不复制旧世界或插件数据。游戏端仅回环监听；Linux 虚拟机可用仅绑定宿主回环的 SSH 转发。离线白名单加入 `OOFixtureWriter`（仅在此夹具设为 OP，用于定位两人和放置向导）和 `OOFixtureReader`（非 OP）。确认两者没有已有进度后，从项目根运行：

    node scripts/oo-npc-duo.mjs 29567 --fresh-fixture

此命令**会修改测试世界**：启动两个独立 stdio MCP 会话，在 (0.5, -60, 0.5) 放置一个向导。两个玩家须看到相同且唯一的近处村民 ID。A 右键收到首访消息后，`npc-hear-intro` 仅选择该次系统消息里的「介绍主城」按钮，且仅接受 OONPC 的固定命令和 UUID 格式；不会从参数、日志或 B 的会话取票据。收到介绍正文才继续 A 的回访，最后才让 B 首次右键。任何一步缺少响应或结果相反均以非零退出；stdout 是按顺序记录的 JSONL，不含选项票据。每次重跑请使用新的夹具，不要在共享服清除进度。此场景不测试 GUI 像素、交易界面或重启恢复。

### 同一世界的正常重启

第一阶段用上面的 `--fresh-fixture` 跑通；A 已听，B 已交谈但没有选择介绍。两个 MCP 会话退出后，从**隔离服控制台**执行 `stop`，等存盘完成、Java 进程退出。用同一服务端目录和原插件数据重新启动，等 Paper 打印 `Done`。不要重新放置向导或复制旧存档。用该服的回环端口运行：

    node scripts/oo-npc-duo.mjs 29567 --after-restart

此模式用同一对账号新建两个 MCP 会话，从保存的位置查找向导，不传送、不放置、不选择介绍，也不沿用之前的实体 ID。两人必须各看到同一名、四格内唯一的村民；随后验证 A 的回访台词和 B 的首访台词。单跑此模式不能证明服务端确实重启过，还需核对两次启动和中间正常停服的服务端记录。

## 2026-12-01 本轮回执

| 隔离实例 | Core 路由 / 权限拒绝 | Engine 已发布目录 | NPC |
|---|---|---|---|
| Windows，Paper 26.3 #271，三个候选 JAR | 通过 / 通过 | 收到“服务器指南”和按钮 | 入口失败：模块未注册；宿主明确记录 OOCore 托管存储无目录身份，OONPC 启用失败。未测实体与持久化。 |
| Windows，Folia 26.3 #30，仅 Core + Engine | 通过 / 通过 | 收到同标题和按钮 | 未安装，未测试，不据此声明 Folia 支持。 |

输入 SHA-256 前 12 位：Paper `16d3cbb26612`、Folia `a49e498c4973`、Core `d0710aa7bb5f`、Engine `db2139dedc7b`、NPC `c4d0d55fe7b3`。两台隔离服务器正常退出。不同组合请重新验证，不能把上述结果当作正式发布签收。

## 2026-12-02 Linux/ext4 实服回执

[最终一轮的双会话回执、JAR 哈希与进度核对](oonpc-duo-paper-26.3-2026-12-02.json)。Paper 26.3 #271 仅加载 OOCore 与 OONPC，两名玩家同时在线，对同一向导依次验证：A 首访并选择介绍、收到正文；A 再次右键为回访；随后 B 第一次右键仍为首访。服务端只收到 A 的一次选择，进度文件只有 A 的 UUID。本轮不覆盖重启与 Folia。

## 2026-12-02 正常重启回执

[两个阶段的 MCP 事件、服务端计数和进度文件校验](oonpc-restart-paper-26.3-2026-12-02.json)。本次使用 OONPC 候选 `8c3e5cfc7c45`，与前一份双玩家回执不是同一构建。Paper 正常存盘退出后，第二个 Java 进程读取相同的世界与向导锚点。两个新 MCP 会话未传送、未放置向导，也没有再次选择介绍；A 看到回访，B 仍看到首访。两个阶段主世界已加载实体中的同名向导计数均为 1，听过介绍的 UUID 集合均只有 A。
