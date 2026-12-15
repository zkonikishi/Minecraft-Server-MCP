# 工程操作手册

建议先在独立测试世界使用。蓝图来源、目录和坐标约定见 [基础手册](blueprints.md)。连续施工和农田操作要求 26.4 / 协议 778、主世界、生存模式、生命值 ≥10、饥饿值 ≥6。工具按客户端实际能力启用，不把 Via 后端版本等同于客户端协议。

## 中文工程指挥与交接

`plan-engineering` 只做离线规划，不连接服务器。输入示例：

```json
{
  "text": "在100,64,200建造两层现代住宅：客厅、卧室；再建造3输入与门；同时建造2路自动熔炉",
  "workers": [{"id":"alpha","inventory":[{"item":"stone","count":32}]},{"id":"beta"}],
  "warehouses": [{"id":"north","stock":[{"item":"glass","count":16}]}]
}
```

- 一次 1–6 项，用分号分隔。「再」「然后」依赖前一项；「同时」「并行」或单独分号表示独立任务。上例中与门要等住宅完工，熔炉可以先做。坐标是第一项的原点，后续沿 X 正方向排列，外接框之间留 4 格；不是把设备自动接进住宅。省略坐标时只预览。
- 支持「红石逻辑板：A异或B」「按蓝图小屋」「装修小屋：现代书房」「批量装修小屋：现代」。先用 `save-design` 给已有蓝图命名；按蓝图建造也可用唯一标签。装修输出包含原结构的新蓝图，不会改写模板。逻辑板真值按 AB=00、01、10、11 排列。城市或副本请用 `interpret-project`。
- `tasks` 包含蓝图 ID、尺寸和从 0 起的任务编号。`budget.assignments[].sector` 对应该编号，库存按整图分配一次；缺料看 `missing`，手工项目看 `manual` 和 `manualBlocks`。这是预算，不代表已预留或已领料。可用 `read-blueprint` 查图，`inspect-blueprint` 检查工地。
- 配置命名实例和共享 `MCP_ENGINEERING_ROOT` 后，带坐标的预览可用 `queue-engineering-plan` 确认。任一任务冲突则整批不入队。升级前先处理未结配送，备份工程目录，同一工单板上的实例应一起升级。

### 分工与过期接管

1. 用 `engineering-report` 查看本地进度、依赖和警报。数据来自最近的检查点，并非实时世界。
2. 调用 `review-work-dispatch`，例如 `{"workers":[{"id":"alpha","skills":["build","interior"]},{"id":"beta","skills":["machine","redstone","repair","city"]}]}`。按优先级为每位空闲工人最多分配一单，优先使用技能范围较窄的合适工人。普通蓝图默认为 build；技能由调度者声明，不代表服务器权限或在线状态。
3. 用 `apply-work-dispatch` 确认 5 分钟租约。工单板变化需重新预览。派单不执行施工，仍须按现场条件预览并单独确认施工。
4. 对过期任务，在空闲接手实例上给 `review-work-takeover` 传 `orderId`。用 `apply-work-takeover` 确认时再次扫描，按实测更新进度或标记完工。要求原生 26.4 / 778 主世界生存连接。占用、状态不符、未加载、连接改变、待补方块变化或未结运输都会阻止接管。先处理配送与补料，不能据此推断物品已送达。

上述三类确认均在原实例传入 `{"reviewId":"预览返回的 UUID","confirm":true}`，90 秒有效，每类最多保留 4 个预览，一次使用。预览失效或确认失败时，先查工单板，再重新预览。

## 副本制作与 Mythic 配置导出

说“制作副本：crypt”即可生成可检查的蓝图和波次清单。离线导出 WorldEdit 原理图、MythicMobs 技能与掉落、可选 MythicCrucible 道具；在 MythicDungeons 编辑器手动绑定。解压到新目录，更新路径后刷新工具列表。[副本示例与用法](dungeons.md)

## 自动副本与团队奖励

说“制作自动副本：crypt”生成波次与桥接计划。安装独立的 MCPDungeonBridge 插件并导入地图后，按实例刷怪、结算和重开。原有手动模式保留。升级请解压到新目录，更新路径并刷新工具列表。[安装与限制](dungeons.md)

## 通用 WorldEdit 蓝图导出

可让 AI 把已导入、组合或生成的住宅、内饰和红石模块导出为 `.schem`。`export-blueprint` 返回文件资源，不写服务器目录；命令行用 `blueprint-pack.mjs --schem`。解压到新目录后刷新工具列表。[旋转、镜像与导出](blueprints.md)

## 蓝图排查、补建与复查

对已保存的建筑说“修复仓库@100,64,200”，先查看逐格差异和材料清单，再按计划补建。不会自动拆除或改写已有方块。升级时解压到新目录，更新 MCP 路径并刷新工具列表。[操作示例](blueprints.md)

## 智能内饰与房间识别

对已保存的蓝图说“装修小屋：现代书房”。用 `analyze-room` 识别已有家具，用 `plan-interior` 生成带家具的蓝图、增量用料和跳过原因。原图不改，离线规划不下发施工指令。升级时解压到新目录并刷新工具列表。[用法与限制](blueprints.md)

## 多房间装修与庭院景观

先说“划分房间别墅”，再说“批量装修别墅：现代”。用 `scan-rooms` 看分区，`plan-interiors` 统一新增家具的风格，再把结果 ID 交给 `plan-courtyard` 接入庭院。原图不改，不会自动施工。升级时解压到新目录并刷新工具列表。[操作示例](blueprints.md)

## 城市规划与分区导出

说“规划一座5×3现代商业城市”，用 `plan-city` 查看道路和用地分配，`get-city-sector` 取出单区蓝图，`export-city` 导出全套分区和坐标清单。用 `route-city` 查询街道路线。均为离线设计，不自动施工。请解压到新目录并刷新工具列表。[操作示例](blueprints.md)

## 智能施工总调度

按分区优先级和前置工单给空闲机器人派工，用 `city-dispatch-status` 查看进度、缺料暂停和待核对的运输。指定来源箱和目的地后，`review-city-resupply` 自动生成补给清单，一趟最多 4 种建材。确认派工不会直接移动机器人或放置方块。[操作示例](blueprints.md)

## 仓储预留与施工配送

为城市工单预留普通单箱，确认后由机器人取出建材、步行送到工地，或存入指定的现场箱。中断后用 `list-city-deliveries` 找回进度；如果取放结果不明，先核对箱子和背包，不重复点击。[配送示例](blueprints.md)

## 城市物资供应与缺料恢复

用 `plan-city-supply` 核算全城用料，或用 `review-city-supply` 只给现场尚未建成的部分配货。分区清单列出负责的机器人、随身材料、各仓库提货量及缺口。缺料时可确认暂停自己的工单，补料后重新检查并恢复。[操作示例](blueprints.md)

## 城市现场采集与施工恢复

在已加载的主世界里，先用 `survey-city-terrain` 采集地形，再用 `review-city-work` 查看每个分区的障碍、地基、净空和工单占用。确认排单只写本地看板。重启后通过 `city-work-status` 找回进度；放置方块仍需单独确认。[操作示例](blueprints.md)

## 山地与河谷城市

说“规划4×3现代山地城市”或“规划3×3中式河谷城市”，也可给 `plan-city` 传入相对高程图。规划器统一计算建筑平台、填土地基、阶梯坡路和桥面。请按每个分区的 **X、Y、Z** 偏移拼接，粘贴时跳过空气。升级时解压到新目录并刷新工具列表。[输入示例与限制](blueprints.md)

## 坡地地基（2.11.0）

例如“坡地建造2层现代住宅：客厅、卧室@100,64,200”。先用 `interpret-project` 获取导入参数，用 `import-blueprint` 得到 ID，再按提示调用 `fit-blueprint-terrain`。已有蓝图可以直接调用：

```json
{"blueprintId":"替换为原蓝图ID","x":100,"y":64,"z":200,"range":2,"maxFill":512,"material":"cobblestone"}
```

- X/Z 是原蓝图最小角，Y 是预估首层高度。工具读取整个矩形（包括屋檐下方），在 Y 上下各 `range` 格内选择最高地面上方作为统一首层。只在原第 0 层有方块的列下补实，保留原有朝向、内饰和空格；首层为空的蓝图不能使用。平地可能只改坐标，不改 ID。
- 例：三列地面顶块分别在 62、63、64，首层落在 65，需补 2+1+0 块。返回 `floorY=65`、`fill=3`、`columns=2`。**施工原点 Y 是 63，不是 65**。将整个 `next.args` 传给 `inspect-blueprint`，后续备料、预览、工单均使用新 ID 和新原点。原蓝图不修改；派生设计同样占一个内存缓存位，需要长期使用请另存。现场变化后应从原蓝图重新测量。
- 只读，不清障、不挖山、不自动施工。适用原生 26.4 主世界生存模式，原图最大 32×36×32。范围 0–4，默认 2；材料为 cobblestone、stone_bricks、bricks 或 cobbled_deepslate。最多补 2048 块，默认 512，0 表示禁止增加材料。总量仍受 8192 方块和 32768 体积上限约束。
- 只接受已加载的实心白名单表面（常见泥土、石材等）。液体、植物、容器、悬空障碍、净空不足、已知未结工单冲突或预算超限时停止。只看表面，无法判断地下空洞、方块归属或门外是否可通行；不自动增加入户坡道。

## 组合红石诊断（2.10.0）

**已有项目逻辑板**：例如“诊断红石逻辑板：A异或B@100,64,200”。先用 `interpret-project` 翻译，再调用返回的 `probe-logic-board`。也可以直接传 `{"origin":{"x":100,"y":64,"z":200},"formula":"A XOR B"}`。原点为 `plan-project` 的 logic 预设最小角，限未旋转、未镜像的原布局。它会同时读 A/B 拉杆、输出灯和四个内部中继器。row0 至 row3 对应 00、01、10、11 的“不匹配”信号：例如输入 10 时，只有 row2 应为 0。如果只有灯不符，先看输出汇线；若某个 row 不符，优先对照该行输入和中继器。工具不自动拨杆或修线。

**自定义装置**：用 `probe-circuit` 指定 1–8 个输入和 1–8 个输出，坐标是已加载区域的绝对方块坐标，彼此不能重复。以下是半加器引脚示例，坐标需换成自己的：

```json
{
  "inputs":[{"x":1,"y":65,"z":0},{"x":3,"y":65,"z":0}],
  "outputs":[
    {"label":"和","formula":"A XOR B","pin":{"x":1,"y":65,"z":8}},
    {"label":"进位","formula":"A AND B","pin":{"x":3,"y":65,"z":8}}
  ],
  "samples":4,"intervalMs":200
}
```

1. 两种探测均返回 probeId。输入按 A 到 H 排列，输出位按声明顺序。实际采样之前先等电路稳定（项目板建议至少 1.2 秒）。默认每 200 ms 读一次，共 4 次；每次调用只收一行。若窗口内读数变化，accepted=false，不计入覆盖率，report 仍为之前的证据。
2. 按 report.next.bits 手动设定拉杆，待信号稳定，再用 `sample-circuit` 传 `{"probeId":"上一步返回的 ID"}`。尽可能一次只改一位。缺行时不能判为通过，直到所有输入都测过且输出一致。首次发现错误不必等全表：examples 给出输入、期望和实测值。仅最近一次成功创建的探测可续测，最多记录 512 行。掉线、重生、切维或改造电路后重新开始。
3. **无服务器也可用**：调用 `diagnose-circuit`，例如 `{"inputs":2,"outputs":[{"label":"和","formula":"A XOR B"},{"label":"进位","formula":"A AND B"}],"observations":[{"bits":"00","observed":"00"},{"bits":"01","observed":"01"},{"bits":"10","observed":"01"},{"bits":"11","observed":"10"}]}`。此例两路输出表现为互换；observations 传 [] 则生成第一组测试向量。
4. 状态：未测 unmeasured、部分吻合 partial、存在错误 mismatch、同输入出现矛盾 unstable、全表一致 matched。只有完整无矛盾时才分析固定电平、取反、与其他输出等价，以及能解释全部输出的一处输入反接或两输入对调。它们是行为假设，不能证明物理接线原因。模拟值按是否大于 0 二值化，采样不是逐游戏刻记录。不要把锁存器、脉冲或计数器当作组合电路，时序模拟仍用 simulate-circuit。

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
