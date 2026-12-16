# 客户端能力矩阵与访问策略（开发版）

要知道本次连接可以调用哪些工具，先调用 `get-capabilities`，参数为 `{}`。只查一个工具时传 `{"tool":"trade-with-villager"}`，名称必须精确匹配。返回的 `structuredContent` 与文本 JSON 相同。查询本身不会登录、重连、发聊天或探测插件。

## 怎样读结果

- `source: observed`：已进入世界，按实际客户端判断。未连接时，`configured` 是根据配置的预估，`unknown` 表示尚无可用版本。断线后不要沿用上次观测；先确认 `connectionState` 和 `source`。
- `enabled` 是当前公开、可调用的工具名；`disabled` 给出**已注册但当前被禁用**的名称、原因和替代操作；`unregistered` 说明该工具在当前进程配置下根本未注册（例如未启用共享工程目录的 WorkBoard 工具，或未开启商店 QA）。`inventory` 把每个已知工具标为 `enabled`、`disabled` 或 `unregistered`，并附原因/配置要求。指定 `tool` 时只过滤这些列表。
- 可见不代表具备服务器权限、物品、目标或已加载区块。未知名称返回错误。
- `accessPolicy` 为 `legacy`（默认）或 `restricted`，由启动参数 `--access-policy` 决定；不能由模型、聊天文本、工具参数或角色提示词在运行中提高。`restricted` 只启用明确列出的无副作用读取/计算工具，不开放游戏变更、后台任务、本地写入、聊天或命令；与原有协议、游戏模式和功能门禁取交集。受限实例出生/重生/重连不发送上线公告、不请求 `/gamemode`，被禁工具即使拿到旧 schema 也不会重连或执行。需要写操作时，确认边界后另起进程显式使用 `legacy`；行为模式不能绕过此策略。
- `clientVersion`、`clientProtocol` 和 `gameMode` 属于客户端。`declaredBackendVersion` 是用户声明的后端；`via.direction` 和建议组件是推断，`translationDetection: not-probed` 表示没有验证实际转译链。检查 `warnings` 后再使用版本专属工具。
- 客户端应在收到 `notifications/tools/list_changed` 后重新请求 `tools/list`，同时更新参数定义。断线重连后，即使保留旧列表，也不能用已失效的参数触发另一种动作。

Via 26.3 / 777 进入已适配的插件或代理路线后，请检查 features.viaGameplay 与 enabled。参见 [隔离验收范围](roadmap-2x.md)。

## 结构化错误与回执

工具边界直接生成的错误保留 `isError: true` 与原 `content` 文本，同时返回 `structuredContent`：`{"status":"error","code":"…","tool":"…"}`（`tool` 在边界可确定时提供）。稳定错误码：

| code | 含义 |
| --- | --- |
| `policy_denied` | 启动访问策略禁止该工具；需在确认后以新进程选择合适策略。 |
| `busy` | 单机器人正在执行冲突动作；不要排队或自动重放，稍后由调用方明确重试。 |
| `invalid_arguments` | 工具处理器内部发现的无效查询参数（例如 `get-capabilities` 的未知工具名）；不会触发重连或工具执行。公开输入 schema 的校验先由 MCP SDK 执行，见下。 |
| `capability_denied` | 实际客户端协议、模式或功能门禁不允许该工具；不要仅因 schema 可见就调用。 |
| `not_connected` | 当前无法连接/正在连接；原错误文本保留。 |
| `execution_failed` | 工具执行抛错且未提供更具体领域码；重试前先检查世界状态。 |
| `unconfirmed` | 结果可能已发生但无法确认（如容器/制作中断）；先核对库存，禁止原样重放写操作。 |

工具内部也可返回领域状态：窗口的旧引用为 `status:"refused", code:"stale_window_reference"`；容器/窗口被替换后的未确认变化为 `status:"unconfirmed"`。未标记为错误的“不能制作/容量不足”等业务拒绝仍可保留非错误文本，并带 `status:"refused"` 与 `reason`。关键查询、容器、窗口与配方/制作结果继续以 `structuredContent` 提供窄字段视图，不新增原始 NBT、认证缓存或 profile 路径。

注意：MCP SDK 会在进入工具处理器前按公开输入 schema 校验参数。这类协议层 schema 拒绝保持 SDK 自己的 `isError` 文本，通常不带本项目的 `structuredContent` 错误信封；集成方对参数错误应同时检查 `isError` 和文本。

## 可用条件

| 能力 | 条件及限制 |
| --- | --- |
| 访问边界 | `--access-policy restricted` 是进程内工具门禁，不是服务端权限或 MCP 调用者身份认证；宿主仍应使用低权限账号、工具白名单和人工确认。 |
| 村民报价与交易、附魔预览与执行 | 26.4 / 778 或已适配的 Via 26.3 → 26.4。详见[玩法说明](gameplay-26.4.md)。 |
| 副手 | 不支持副手的协议（如 1.8.x）不提供 `off-hand`，`use-held-item.offhand` 只能省略或为 false。旧请求不会被悄悄改为主手。 |
| 配方与合成 | 已知客户端数据缺少配方时隐藏四个配方工具；有数据不等于服务器允许合成。 |
| 飞行与跟随 | `fly-to` 要求已观测到创造模式且存在飞行实现；`maid-follow-owner` 要求 maid 模式并绑定主人。 |
| 可选 QA | `check-shop-purchase` 要求 26.3 / 777 和 `MCP_ENABLE_SHOP_CHECK=1`。聊天观察另需 26.3 / 777、127.0.0.1 和 `MCP_ENABLE_REPLY_WINDOW=1`。普通 `read-chat` 不受此开关影响。 |
| 命名实例/工程目录 | 工作板、设计保存、城市供料/配送等工具需要同时提供 `--instance-id`、`--instance-root` 和 `MCP_ENGINEERING_ROOT`；否则归为 `unregistered`，不是已注册禁用。 |

`features.legacyChestReadback` 在 47、340、754 → 778 的 Via 插件配置下为真，普通箱子会重新打开核对余额。这与原生 26.4 的 `containerBalanceCheck` 是两种机制。详见[生存交互验收](via-survival.md)。

## 动态清单与验证

构建后运行 `npm run qa:capabilities`。脚本用官方 MCP SDK 启动一个指向回环临时拒连端口的隔离 stdio 子进程，读取真实 `tools/list` 与 `get-capabilities`，按名称排序输出工具名、可用性（`enabled` / `disabled` / `unregistered`）、原因与 schema 摘要。单个配置的清单可用 `npm run capabilities:manifest -- --out manifest.json` 导出。清单不写死工具总数，而是要求：

- SDK `tools/list` 与 `inventory` 中所有 `enabled` 项按名称逐一相等；
- `disabled`/`unregistered` 项不出现在 `tools/list`；
- 名称唯一且按字典序排序；schema 摘要只含属性名/类型/required/enum 等窄字段，不复制任意报告字段、认证缓存或完整 NBT；
- 场景约束覆盖 26.4/26.3 原生、1.8.9/1.20.6 Via 声明、`via-auto` 代理、命名实例 WorkBoard 开关和 `restricted` 策略，并验证后端标签不冒充客户端协议。

脚本产生的是 `source: configured` 的离线约束，不等同于实服验收。断线/重连、模拟 observed、游戏模式变化、`tools/list_changed` 刷新及旧参数复核由 `npm test -- tests/tool-capabilities.test.ts tests/tool-factory.test.ts tests/operation-policy.test.ts tests/capability-manifest.test.ts` 检查。真实服务器请在已启动的隔离服上按[原生](native-26.4.md)或 [Via](via-compatibility.md) 说明运行冒烟脚本；`scripts/check-capabilities.mjs` 会将能力报告与实服 SDK 列表及副手 schema 逐项比对。数量只由运行时决定，集成方不要按固定总数判断成功。
