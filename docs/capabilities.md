# 客户端能力矩阵（开发版）

要知道本次连接可以调用哪些工具，先调用 `get-capabilities`，参数为 `{}`。只查一个工具时传 `{"tool":"trade-with-villager"}`，名称必须精确匹配。返回的 `structuredContent` 与文本 JSON 相同。查询本身不会登录、重连、发聊天或探测插件。

## 怎样读结果

- `source: observed`：已进入世界，按实际客户端判断。未连接时，`configured` 是根据配置的预估，`unknown` 表示尚无可用版本。断线后不要沿用上次观测；先确认 `connectionState` 和 `source`。
- `enabled` 是当前公开的工具名，`disabled` 给出名称、原因和替代操作。指定 `tool` 时只过滤这两个数组。未知名称返回错误。可见不代表具备权限、物品、目标或已加载区块。
- `clientVersion`、`clientProtocol` 和 `gameMode` 属于客户端。`declaredBackendVersion` 是用户声明的后端；`via.direction` 和建议组件是推断，`translationDetection: not-probed` 表示没有验证实际转译链。检查 `warnings` 后再使用版本专属工具。
- 客户端应在收到 `notifications/tools/list_changed` 后重新请求 `tools/list`，同时更新参数定义。断线重连后，即使保留旧列表，也不能用已失效的参数触发另一种动作。

例如，`--connection-mode via-plugin --version via-auto --backend-version 26.4` 使用 **26.3 / 777**，不会开放客户端 778 专属交易。需要交易时，先确认入口接受 778，再显式使用 `--version 26.4`。仅查看附近村民可以用 `list-nearby-entities`，不能据此推断报价。

## 可用条件

| 能力 | 条件及限制 |
| --- | --- |
| 村民报价与交易、附魔预览与执行 | 26.4 / 778；同一客户端还支持容器存取数量核对。详见[玩法说明](gameplay-26.4.md)。 |
| 副手 | 不支持副手的协议（如 1.8.x）不提供 `off-hand`，`use-held-item.offhand` 只能省略或为 false。旧请求不会被悄悄改为主手。 |
| 配方与合成 | 已知客户端数据缺少配方时隐藏四个配方工具；有数据不等于服务器允许合成。 |
| 飞行与跟随 | `fly-to` 要求已观测到创造模式且存在飞行实现；`maid-follow-owner` 要求 maid 模式并绑定主人。 |
| 可选 QA | `check-shop-purchase` 要求 26.3 / 777 和 `MCP_ENABLE_SHOP_CHECK=1`。聊天观察另需 26.3 / 777、127.0.0.1 和 `MCP_ENABLE_REPLY_WINDOW=1`。普通 `read-chat` 不受此开关影响。 |

`features.legacyChestReadback` 在 47、340、754 → 778 的 Via 插件配置下为真，普通箱子会重新打开核对余额。这与原生 26.4 的 `containerBalanceCheck` 是两种机制。详见[生存交互验收](via-survival.md)。

## 验证

`npm test -- tests/tool-capabilities.test.ts tests/client-tick.test.ts` 检查版本选择、工具列表刷新、旧参数拒绝及移动周期。构建后，在已启动的隔离服上按[原生](native-26.4.md)或 [Via](via-compatibility.md) 说明运行冒烟脚本。脚本逐项比较能力报告和 SDK 列表，并检查副手参数、交易与附魔可见性。Via 测试等待 2.2 秒覆盖空闲移动更新，检测到断开或重连即失败。

本轮普通玩家生存模式、未开启可选 QA 时，26.4 实测可见 56 个工具，Via 上的 26.3 可见 52 个。数量只作示例，集成方应读取实际列表，不要按固定数量判断成功。
