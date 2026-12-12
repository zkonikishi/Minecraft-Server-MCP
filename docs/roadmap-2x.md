# 2.x 使用与验收

## 2.1.1
`get-connection-status` 可返回 lastFailure.kind 和 advice。错误分类只提供排查建议，不代表账号是否有游戏授权。登录成功后清空。微软账号进服未重新验收。

## 2.2.0
`get-capabilities` 的 operationEvidence 描述隔离测试中曾通过的操作，独立于 enabled/disabled，也不能证明服务器当前的权限、插件或内容。断线、协议与注册数据不一致时返回 null。untested 不是失败。未测试的自定义菜单不在支持范围内。

在 26.4 的 ViaVersion 插件或 ViaProxy 隔离入口，实际客户端 26.3 / 777 且具有窗口核对能力时，支持原先限定 26.4 的四个村民与附魔工具。已验证报价、单次交易、拒绝重复确认、附魔预览取消返还和附魔后物品核对。附魔预览会移动物品。沿用 [26.4 的操作流程](gameplay-26.4.md)。发生窗口替换、余额不一致或超时，应先检查背包，不自动重做。

`--connection-mode via-plugin --version via-auto --backend-version 26.4` 使用转译插件，代理则改为 via-proxy 并填写代理端口。运行时不自动安装插件。

## 2.3.0
原有 run-task 仍只做非破坏性步骤。以下新工具在进程内保留最近 16 条计划。首个可执行模板限 26.4 / 778、普通生存物品和已加载的普通箱子（24 格内）。只支持已有火把或煤炭加木棍，不自动采集或消耗木炭。

1. `analyze-materials({"count":16})` 查看材料。库存没有火把时需要 4 煤炭、4 木棍。已有火把优先用于交付。
2. `plan-task({"x":4,"y":64,"z":6,"count":16})` 生成计划，`preview-task({"planId":"..."})` 回看；预览不会开箱或移动。
3. 核对坐标、维度、消耗及目的地后，60 秒内调用 `execute-task({"planId":"...","confirm":true})`。新预览会使旧计划失效。必要时先寻路，然后开箱检查空位、按计划用量合成并核对数量、存入并回读。执行期间请勿并发移动或操作背包。
4. `cancel-plan` 传 planId 请求在下一操作前停止。已执行的修改不会回滚。`get-task-history({})` 离线查看收据。uncertain 表示提交结果不明，先核实背包与箱子再新建计划，不自动重放。
5. 目标箱须有空槽，每种原料请集中到一堆，背包请预留空位、清空合成栏（每次最多交付 64）。箱子坐标相同且类型不变的替换、服务器插件改写与其他玩家同时操作均不提供原子性保证。

## 2.4.0
- `observe-area({"radius":5})` 在一次同步采样中读取当前位置上下三层方块和附近实体，给出危险、水、落差、未知列的数量和示例。位置取脚下整格，方块比较名称，实体比较整格位置与类型，不含容器内容。实体最多 256 个；变化明细最多各 32 条，注意截断标志。
- 在 30 秒内以相同整格位置、维度和半径传入最近的 observationId 获取变化；下次应改用新 ID。移动、换服、死亡、重生或过期后重新采样。未再观察到实体不代表它已经消失。
- `preview-route({"x":8,"y":64,"z":5,"radius":10})` 不移动，按同高度四方向查找平地路线，半径 1–12。绕开水、危险、无支撑、非整块、未知区块和头顶障碍。无平地路线不代表 navigate-to 无法经过其他高度；预览不是安全保证，也不会被自动执行。
- 按需调用 get-bot-view 获取 PNG，可传入 observationId 关联同一区域，并在捕获期间复核有效期与位置。区块卸载也会使观察失效。PNG 与摘要不保证同一时刻，不把历史观察当成写入依据。

## English quick start
Use get-capabilities after spawning. Operation evidence describes past isolated observations, not server permissions. On verified Via 26.3 → 26.4 routes, check features.viaGameplay for villager and enchanting support. Enchanting previews move the item.

For a 26.4 client, analyze-materials and plan-task accept a torch count (1–64). Pass the loaded chest coordinates to plan-task. Keep materials consolidated and leave a free slot. Review preview-task, then supply planId and confirm:true to execute-task within 60 seconds. Only one plan may run. Do not move or change inventory concurrently. Use cancel-plan to stop before the next operation and get-task-history for the last 16 receipts. An uncertain outcome requires checking both inventories; never replay blindly.

Use observe-area with radius 1–12, then pass observationId with the same radius within 30 seconds at the same block for a delta. get-bot-view optionally associates a separate image with that ID. preview-route checks horizontal paths across loaded full blocks only. It does not move the player or guarantee the world will stay unchanged.
