# 工程正式版 2.9.0 操作手册

建议先在独立测试世界使用。蓝图来源、目录和坐标约定见 [基础手册](blueprints.md)。连续施工和农田操作要求 26.4 / 协议 778、主世界、生存模式、生命值 ≥10、饥饿值 ≥6。工具按客户端实际能力启用，不把 Via 后端版本等同于客户端协议。

## 从一句需求到施工回执

给 MCP 客户端的示例：

> 请在测试世界 100,64,200 按 sample.json 施工。先检查地面、物资和冲突，不要拆已有建筑。允许最多两次自动换位，缺料就停。展示计划并等我确认；结束后检查每层，不要把局部完成当作整图完成。

1. 在进程环境中将 MCP_BLUEPRINT_DIR 设置为随包 examples/blueprints 的绝对路径（或自己的专用目录）。调用 `import-blueprint`，例如 `{"file":"sample.json","rotate":90}`，复制返回的 blueprintId。也可以 `{"brief":"建造3层现代住宅：客厅、书房、卧室"}`，后者含人工项。
2. `survey-build-site` 用 `{"x":100,"y":64,"z":200,"width":1,"depth":2,"height":3}` 检查脚下、占位、液体等。它不检查路径和领地权限。再用 `inspect-blueprint` 复核实际坐标和方块状态。
3. 调用 `plan-blueprint-run`。除坐标与 ID 外，以下均为可选项。

```json
{"blueprintId":"替换为内容ID","x":100,"y":64,"z":200,"limit":16,"moves":2,"seconds":30,"reserve":0,"temporaryDirt":false,"sources":{"craftPlanks":true}}
```

4. 检查 targets（授权格子）、supports（授权临时支撑）、supplies（库存/单箱和合成报价）。仅状态 preview 可以使用 `execute-blueprint-run`：`{"runId":"预览返回值","confirm":true}`。一次确认只涵盖这张清单，不代表批准下一轮。计划 60 秒内有效，不能重放。建议客户端超时留足 60 秒。
5. `get-blueprint-run` 和 `cancel-blueprint-run` 只需 runId。状态与停止工具在执行期间仍可调用，不重连。停止不是回滚；已发出的操作可能完成。死亡、切维、库存变化、超时、地块变化或租约失效会中止。遇到 uncertain、pending 或 removing，先人工核对世界和库存，禁止重放。
6. 每批后复扫，completed 表示全图非空气目标匹配，partial 表示授权范围完成而全图仍未完成。支持名单外的格子会截断清单；若第一格就不支持，则需人工或管理员数据包。可选择相对 layer 处理其他层。不要循环重试 blocked/failed。
7. `view-build-layer` 用相同坐标、ID 和相对 layer 输出现场 PNG 和计数。上北右东，绿=符合、金=可自动放置的缺块、红=冲突或未加载、紫=手工项。它是逐格状态图，不是贴图截图。

### 自动化边界

- 默认不移动。moves 为 0–8，每次选 16 格内候选站位，调用不挖掘的寻路器，不保证绕开所有障碍。seconds 为 5–45，限制后续动作，不强行中断已经发出的游戏操作。limit 为 1–64，最多 12 种物品，每个放置批次最多 4 格。
- 允许可见实心支撑上的常用方块，部分原木竖轴、下半砖、下楼梯、熔炉类水平朝向。定向施工会检查站位，拒绝对角线歧义，放置后读取实际属性。双人床、复杂活塞及大部分定向红石仍需手工或数据包。
- **侧面补建**：原生 26.4 的 `plan-blueprint-run` 可显式传 `sideSupport:true`，默认关闭。仅对下方为空气、无方向属性的普通方块，从可见的相邻实心方块侧面逐格搭接。机器人要站在目标这一侧，能看到接触面的中心，距离不超过 4.25 格。相邻方块改变或瞄准后视线被挡时停止，不会隔着桥面点击，也不会自动搭建桥外操作平台。
- 随包 `Moonwalk.json` 为 25×6×7 的月廊桥，含 485 个方块。导入后先核对地基和可用站位；单次授权上限 64 格。若要完整粘贴，可走[独立管理员数据包流程](blueprints.md)，不等同于生存模式全自动搭桥。
- 只有显式 temporaryDirt=true 才会在蓝图体积内计算临时泥土，单列最多 3 格，总计 12 格。只清理本轮已核对、未发生状态变化的支撑。移动、视线、实体或中断可能导致残留；对照 installed、removed、removing 手工检查，不会下次启动继续挖。
- 施工可在移动前从一只指定普通单箱提取材料，或用已有橡木/云杉原木合成木板，不自动采树，不自动使用多仓。示例：`"sources":{"chest":{"x":98,"y":64,"z":200},"craftPlanks":true}`。不要把普通库存清点当作物品自定义组件匹配。
- 所有世界操作仍受实际服务器规则约束。示例测试使用临时世界；不需要给 MCP 玩家 OP。

## 协作和维护

命名实例使用各自的 --instance-id 及 --instance-root。另创建专用本地目录并将共享的 MCP_ENGINEERING_ROOT 指向它；权限只给可信实例。按主机名和端口隔离。同一地址切换存档时另换目录，避免把旧工单用于新世界。本地写锁忙时检查当前状态，不并发重复提交。

- `save-design`：传 name、blueprintId、可选 tags 保存规范化几何；`search-designs` 按名字或标签搜索。仅保存图形与元数据，不保存执行权限。新工单也自动存档几何，重启或换工人后按内容 ID 校验加载。旧版没有几何的工单需重新导入原图。
- `queue-blueprint` 单工单；`split-work-order` 传相同参数加 `{"axis":"x","zones":2}`，按 X/Z 切成 2–8 条带，拒绝空区和重叠。只有可独立施工的区域才适合拆分，不自动判断跨区红石依赖。
- `claim-next-order` 按队列顺序认领满足前置条件的开放或过期工单。将返回的 **子图 ID、子图原点、orderId** 一并交给施工预览。工单不授权执行。五分钟租约通过 manage-work-order 的 claim 续期。工单进度以复扫为准，跨进程不重放旧动作。
- `view-work-board` 输出 PNG 进度条和逐行元数据，page 从 0 开始，每页 12 单。红色为过期。也可在浏览器中打开 [独立离线面板](work-board.html)，选择 MCP_ENGINEERING_ROOT 下对应的 orders-*.json。支持按租约、工单名和实例筛选，点选工单查看范围、坐标和更新时间。只读本地快照，刷新需重选；不会上传数据或执行施工。
- `queue-repair` 使用原图 ID、坐标、title、可选 layer。只为当前缺失且可自动放置的格子新建待认领工单。已占用、未加载或属性不匹配时拒绝，不会拆除方块。完工后重新检查原图。

## 物资和生存

- `survey-warehouses` 传 chests 坐标数组，逐个打开和关闭可见的普通单箱（最多 6 个）。将 inventory 和 warehouses 快照连同 blueprintId 或 items 交给 `plan-logistics`，得到计划提取量、配方顺序、工作台需求、缺料和余量。示例：`{"wood":"spruce","items":[{"item":"hopper","count":2}]}`。使用本地 26.4 配方和受限展开集合，不自动执行多级合成，不保证最优，未支持的配方计入采购。
- `survey-build-site` 同时报告成熟作物。传 1–8 个已选坐标给 `plan-crop-cycle`，先备足种子。用 cycleId 和 confirm:true 执行 `execute-crop-cycle`。每格收割后立即补种并检查年龄；取消用 cancel-crop-cycle，查询用 get-crop-cycle。已开挖的一格会优先尝试补种。不保证拾取掉落物，不会常驻循环。
- `plan-villager-supply` 比较 list-villager-trades 的 trades、inventory（name/count）、target 和 count，计算各报价的可购数量、缺口和是否受剩余次数限制。实际交易前仍需重新核价。
- `plan-freight` 接受 from、to（x/y/z/dimension）、cargo（name/count）、links（id/from/to/bothWays）。只用已知传送门边和同维距离估算路线。同维移动给出可审阅的任务步骤；跨维手动通过并核对落点。不是自动传送。

## 创建模块和检查红石

- `interpret-project` 只把受控中文转换为下一步参数，如 `{"text":"3输入与门"}`、`{"text":"建造长廊@100,64,200"}`（先保存名为长廊的设计）。不自动确认或执行。
- `compose-blueprint` 按相对坐标拼接多个已导入模块。数据扩展示例 [arcade.json](../examples/blueprints/arcade.json) 使用 mcp-kit/1，支持调色板、分层图样和重复步长，不加载第三方代码。[district.json](../examples/blueprints/district.json) 支持住宅、仓库、工坊、书房、冶炼和公园地块，连接路网并照明。均可直接 import-blueprint 或使用离线数据包导出器。
- `trace-circuit` 传 inputs 坐标数组、output 坐标、formula、samples、intervalMs、settleSamples。依据实际拉杆、红石线或灯等状态对比逻辑值，报告稳定后的不匹配次数。只读采样，不自动拨杆，不等于逐刻仿真。

## 跨工单连续施工

- 用两个不同的实例 ID 连接同一服务器，同机共用一个专用 `MCP_ENGINEERING_ROOT`。先将独立结构按 X 或 Z 用 `split-work-order` 分区，每个机器人分别认领。跨边界红石不能只靠条带划分来保证时序；工单也不预留行走通道。
- 同一机器人已认领多张工单时，调用 `plan-work-shift`，参数示例：`{"orders":["第一张工单 UUID","第二张工单 UUID"],"moves":1,"seconds":60}`。按数组顺序逐单执行，每单最多 4 次非破坏性换位。必须有 2–8 张不同的未完工单，每单待放至多 64 格，合计至多 128 格。需已备齐全部物资，不自动开箱或搭临时支撑。
- 查看 steps 中的地块、材料和具体方块；60 秒内用 `execute-work-shift` 传 `{"shiftId":"预览返回的 UUID","confirm":true}`。开始前会复核**所有**工地和库存；每单最长 45 秒，整体 5–120 秒。可用 `get-work-shift` 查看、`cancel-work-shift` 中止，均只传 shiftId。新预览替代旧预览。
- 出错或回执不确定时不自动重试游戏动作，不回滚已施工部分。以整个班次的 state 和各步 confirmed 为准，未启动的步骤保留 preview。重启后从 list-work-orders 重新认领并复扫；只剩一单时用 plan-blueprint-run。短暂的工单文件锁冲突只重试元数据写入前的取锁，不删除其他实例的锁。

## 自动选址和定期巡检

- 对 `interpret-project` 说“请帮我在100，64，200附近盖一栋三层现代住宅，带客厅、书房、卧室”。它返回导入参数，导入后把 blueprintId 和返回的 next.site 坐标交给 `find-build-sites`。已保存的蓝图可直接说“在100,64,200附近建造仓库”。这是有限句式解析，不会代替确认。
- `find-build-sites` 以输入原点为中心，在同一 Y 高度对蓝图外接矩形做检查，radius 默认 6、最多 12，clearance 默认 0、最多 2 格。最大检查区域 32×36×32，较大蓝图会缩小搜索半径，超限请先拆分。只读一次列数据，排除缺地基、非空气、未加载、已知危险和本工单板预留区，按距输入位置的距离返回最多 5 个候选。结果不表示可达、无人或领地允许建造；施工前仍须检查。
- “巡检仓库@100,64,200”可生成 `watch-blueprint` 参数。也可直接传 blueprintId、x/y/z、intervalSeconds（2–300）、samples（2–120）。立即采样一次，再按间隔检查。用 watchId 调 `get-blueprint-watch` 或 `stop-blueprint-watch`。每个连接限一个，换世界、死亡、断线会中断，关闭 MCP 后不常驻。记录只保留到下一次巡检。
- intact 表示目标匹配，missing 为存在可补方块，manual 为仅剩人工项，conflict 表示占用、未加载或状态不符。只有启用共享工单且可补时才提示 queue-repair；不会自动排单、拆除或重建。修好后再次采样核对原图。
