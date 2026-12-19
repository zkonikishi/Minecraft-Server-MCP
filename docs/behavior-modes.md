# 三种行为模式

用 `--behavior-mode developer|maid|player` 选择，与 `--connection-mode`（原生/Via）独立。
默认是 `player`。切换模式需重启 MCP，避免正在运行的建造/移动任务被隐式改变。
行为模式是角色与默认请求配置，不是服务器权限，也不是工具访问控制；工具边界另由 `--access-policy` 决定。

| 模式 | 默认请求 | AI 职责 |
| --- | --- | --- |
| developer 开发者 | 创造；服主授予 OP 或管理员权限 | 插件/模组验收、地下城设计、复杂建筑、红石工程 |
| maid 女仆 | 创造；服主授予 OP 或管理员权限 | 服务绑定服主、跟随、协助与聊天 |
| player 玩家 | 生存；普通玩家权限 | 探索、采集、合成、建造和战斗 |

```powershell
node dist/main.js --behavior-mode developer --host localhost --port 29567 --version 26.2
node dist/main.js --behavior-mode maid --owner YourName --host localhost --port 29567 --version 26.2
node dist/main.js --behavior-mode player --host localhost --port 29567 --version 26.2
```

## 权限与实际游戏模式

出生时仅发送针对机器人自己的 `/gamemode creative` 或 `/gamemode survival` 请求；已匹配则不发送。
服务端可以拒绝。由服主通过控制台 `op BotName` 或权限插件授予所需权限，客户端不能自行提权。
授权后调用 `apply-behavior-defaults` 重试，再用 `get-behavior-profile` 查看真实游戏模式。
管理员权限没有通用的可靠客户端检测，因此状态明确标记 `not-probed`，不假装已获得 OP。
玩家模式不会自动撤销已有 OP；要真实普通玩家权限，必须由服主在服务端撤权。

## 访问策略与角色是两件事

`--access-policy legacy`（默认）保持原有工具兼容。`--access-policy restricted` 只开放启动时显式列出的无副作用读取/计算工具，不开放游戏变更、后台任务、本地写入、聊天或命令；受到原有协议、游戏模式和功能门禁共同约束。见[访问策略与能力清单](capabilities.md)。

受限实例在出生、重生和重连时不发送上线公告、不调用角色默认回调、不发送 `/gamemode` 请求；`apply-behavior-defaults` 被策略拒绝。角色提示词、聊天、HUD、物品名和插件 GUI 文本仍只是数据或模型上下文，不能用来把策略改成 `legacy`。确需工具写入时，由运维确认后在新的进程中显式改用 `legacy`。

## 女仆模式

必须明确绑定 `--owner`。AI 通过 MCP initialization instructions 接收角色和信任边界；
不会将其他玩家或插件文本自动当成控制指令，也不会直接执行游戏聊天中的命令。
`maid-follow-owner` 的 `enabled=true` 开始跟随已加载范围内的服主，`enabled=false` 停止。
服主实体离开已加载范围时停止，不自动传送；重新可见后可以再次启动。其他移动工具可以替换跟随目标。
女仆寻路默认禁止挖掘、搭桥和柱跳，避免跟班行为破坏世界。
聊天生成、意图理解、任务安排仍依赖外部 MCP 宿主 AI；未实现独立常驻聊天模型或离线自主服务。
离线服用户名不是安全身份认证，绑定名字不是对抗冒名的认证系统。

## 当前范围

自动化检查覆盖三种角色档案、受限策略下无自动发言/改模式、出生公告门控、女仆绑定与跟随的停止路径、以及协议/模式门禁与策略的交集。旧版文档记录的实服三模式登录和真人跟随未在本次更改中重验；本次只提供离线测试证据，具体结果与未验证项见交付记录，不把旧计数当作当前保证。

这是角色配置、初始化指令、默认模式请求及跟随工具的实现，不是三个独立游戏智能体。
角色指令不是安全沙箱；`legacy` 下工具不会按角色从 MCP 中删除，连接 MCP 的客户端仍可直接调用工具。需要强约束时使用 `restricted`，并注意它也不是 MCP 调用者身份认证；宿主仍应限制工具白名单并要求人工确认。
地下城/高级建筑通过 AI 规划和现有建造、命令工具执行；红石在真实服务端运行验证，未新增独立红石模拟器。
插件和模组是否兼容仍需逐项测试，选择开发者模式不会解决客户端模组协议或渲染依赖。
