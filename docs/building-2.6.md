# 生存建造与补给检查 / Survival builds (2.6)

只在获准建造的位置操作。先让玩家站稳，退出容器界面，结束寻路和正在执行的任务。在出生后刷新工具列表，用 `get-capabilities` 核对可用性。建造要求生存模式，支持的客户端协议为 26.4/778、26.3/777、1.20.6/766；后端声明不能代替客户端协议。Via 仍需另行配置。

## 例：用 5 块圆石建 2×2 墙，留 1 块

1. `check-supplies` 只读背包。传入 1–16 个不重复的客户端物品名，单项下限 1–4096。按物品名汇总，不区分附魔等组件。

```json
{"items":[{"item":"cobblestone","minimum":5}]}
```

2. `plan-build` 预览，替换为身边第一格空气的整数坐标。以下例子占用 (7,64,8)、(7,64,9)、(7,65,8)、(7,65,9)。

```json
{"x":7,"y":64,"z":8,"shape":"wall-z","width":2,"rows":2,"material":"cobblestone","reserve":1}
```

- `floor` 宽向 +X、深向 +Z；`wall-x` 和 `wall-z` 宽向分别为 +X 和 +Z，高向 +Y。两边各 1–4 格。材料可用 dirt、stone、cobblestone、oak_planks、spruce_planks、bricks、glass。
- 核对 `targets`、现有量 `available`、要放的数量 `required`、含保留量的缺口 `missing`。相同方块跳过。全部匹配为 `satisfied`，无需执行。缺料或位置不合适为 `blocked`，查看每格的 `problem`。保留量 `reserve` 默认 0，不会锁定物品。
- 只填空气，下方须有允许的完整支撑块或本次即将建好的下层。未加载、目标被占、玩家或生物挡路、眼睛距支撑顶面中心超过 4.25 格都会阻止放置。预览不保证后续视线、区块权限或服务端一定接受。

3. 仅在确认 `preview` 的范围和消耗后调用 `execute-build`，将下例中的 ID 换成预览返回值。每个实例只保留最近一次计划，60 秒内开始执行，不能重放。

```json
{"buildId":"<buildId>","confirm":true}
```

4. `get-build-status` 和 `cancel-build` 均传 `{"buildId":"<buildId>"}`。执行可能切换手持物品、转向，不移动、不拆除；执行期间不接受其他远程游戏操作。逐格核对方块和背包扣减。取消只能阻止后续放置，不能撤回在途操作，也不会拆掉已放的块。

查看状态而非只看调用是否返回：`completed` 表示已核对完成；`failed`、`cancelled` 查看 `confirmed` 和原因；`uncertain` 表示 `pending` 位置结果不明。先核对现场及背包，再重新预览；不会自动重试。断开或重启后不要复用旧计划。

## English quick start

Stand still in survival with permission to build. Check supplies, then preview a nearby floor (+X/+Z) or wall (+X or +Z, upwards), up to 4×4. The examples above use five cobblestone for a four-block wall with one reserved. Review the coordinates and stock; only the latest preview is executable, once, within 60 seconds. Execution may equip and turn; it never walks, digs or replaces another block. Each placement requires a visible support and matching block and inventory updates. Cancelling does not roll back or recall in-flight work. Inspect any pending cell and stock before replanning; matching cells are skipped.
