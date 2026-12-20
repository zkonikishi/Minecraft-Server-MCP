# 蓝图设计与施工

想一次规划多个建筑、内饰或红石模块？用 `plan-engineering` 生成蓝图、材料预算和任务依赖，示例见[中文工程指挥与交接](engineering.md#中文工程指挥与交接)。离线规划不要求进服，现场工具请先检查 `get-capabilities`。

连续施工、临时支撑、定向放置和新版的持久化恢复见 [工程指南](engineering.md)。以下是基础单批次流程。

无需 OP 的生存施工和管理员数据包是两条独立路径。导入与预览不执行服务器命令。原生 26.4、协议 778、主世界生存模式才启用现场工具；Via 连接不能只按后端版本推断客户端能力。先用 get-capabilities 查看可用工具。

## 智能施工总调度（2.23.0） / City dispatch

**升级前**：先处理旧版未决配送，备份专用工程目录。共享看板的所有实例一起升级，不要让旧版本写入含多材料回执的看板。每个实例都使用独立 ID 和同一世界的 MCP_ENGINEERING_ROOT。

### 派工与依赖

用 `queue-city-work` 建立分区工单，然后调用 `review-city-dispatch`。例如 0、1、2 区均已排单，先派工给 0 和 2，等 0 完工后再开放 1：

```json
{
  "projectId": "<项目编号>",
  "workers": ["alpha", "beta"],
  "rules": [
    {"sector": 0, "priority": 90},
    {"sector": 1, "priority": 100, "after": 0},
    {"sector": 2, "priority": 60}
  ]
}
```

- priority 为 0–100，值大优先，同分按入队顺序。after 是同项目的一个前置分区编号；省略不更改，null 清除。拒绝循环依赖及修改已完成、租约生效或补料和配送占用中的工单。
- workers 最多 16 个不同的命名实例，按输入顺序每个空闲实例最多分 1 单。空数组只改规则。空闲按看板上的租约、补料暂停和运输记录判断，不检测机器人是否在线。先核对 assignments 和 skipped。
- 90 秒内在原实例调用 `apply-city-dispatch`：`{"reviewId":"<预览编号>","confirm":true}`。一次写入规则及 5 分钟租约。预览只能用一次；看板或派工条件变化后重新预览。依赖满足后可再次派工，或用 `claim-next-order` 按优先级认领。不会启动常驻调度程序。
- 用 `city-dispatch-status` 传 projectId 查看 counts、alerts、sectors 及各实例下一步。进度只统计当前在册工单的本地检查点，未排单或已归档的分区不计入。用 `city-work-status` 查看整个规划的分区列表。不要将看板进度当成实地验收。

### 自动补给清单与批量运输

让负责实例先执行 `review-city-refill`。已有可用建材时按 next 预览施工。缺料时可按原流程确认暂停；补料暂停的原实例仍可预览配送。例：调用 `review-city-resupply`：

```json
{"orderId":"<工单 UUID>","source":{"x":27,"y":64,"z":-12},"to":{"x":27,"y":64,"z":-11},"mode":"carry"}
```

从已加载的工地按施工层次统计可自动放置的缺块，扣除随身库存后查询指定单箱，自动选取最多 4 种有库存的材料，每种最多一组。也可用 `review-city-delivery` 手动指定 item 和 count，并在 extra 数组中再指定 1–3 种不同材料，例如 `"extra":[{"item":"smooth_stone","count":6}]`。每种材料预留一个空位。

核对 lines 后，按下节先预留再确认执行。派工、移动物品、实际施工须分别确认。一次运输可包含多个物品操作，**不是游戏服务端的原子事务**。取放中断后先用 `list-city-deliveries` 确认当前行及进度，使用返回的 next 并显式确认：

- picking / dropping：仅核对当前未决材料，核对失败不要重发。
- loading / unloading：继续剩余取货或存货，不重做已经确认的行。
- carrying：整批取齐，继续运输。delivered 后重新检查补料状态或工单，不能直接推定可以施工。

Use the local dispatch preview and confirm once to grant leases. Supply reviews read only the requested chest and loaded site. Inspect the latest receipt before continuing a partial shipment; never resubmit a completed line.

## 仓储预留与施工配送（2.22.0） / Site deliveries

**先预览，再预留，最后确认运输。** 适用于 26.4 / 778 主世界生存模式。使用不同的命名实例 ID 和同一个专用 MCP_ENGINEERING_ROOT。同一世界和角色保持相同实例配置，换存档要换目录。以下示例假定你已认领城市工单，或使用原实例处理自己因缺料暂停的工单。

1. 站到可见普通单箱四格内，保持空闲、生命值 ≥10、饥饿值 ≥6、背包留一个空位。用 `review-city-delivery` 核对已加载工地、背包、箱子和需求。预览会开关箱子，不会取货。

   ```json
   {
     "orderId": "<工单 UUID>",
     "source": {"x":27,"y":64,"z":-12},
     "to": {"x":27,"y":64,"z":-11},
     "mode": "carry",
     "item": "gray_concrete",
     "count": 4
   }
   ```

   carry 的 to 是机器人站立位置，材料留在背包。chest 的 to 是另一只普通单箱，须留空位。箱子要在本分区施工范围外，目的地距离该分区边界每轴最多 6 格；起点与终点直线距离最多 64 格。2.23.0 起每趟最多送 4 种可自动放置的普通建材，每种不超过一组、箱内数量或工地剩余需求扣除随身数量。带自定义组件的物品不参与。
2. 核对数量和目的地后，在同一连接 90 秒内调用 `reserve-city-delivery`：`{"reviewId":"<预览 UUID>","confirm":true}`。预览一次有效，返回 delivery.deliveryId。取货前预留最多 90 秒，不超过有效工单租约。预留不扣货。
3. 确认调用 `execute-city-delivery`：`{"deliveryId":"<配送 UUID>","from":"reserved","confirm":true}`。先复查工地和库存，再取货、非破坏性寻路、按模式交付。到货不等于自动施工。若之前因缺料暂停，携带材料后重新调用 `review-city-refill`；存入现场箱的材料须先取入背包或另行指定施工材料来源。

**共享范围**：同一看板的配送互斥占用整只来源箱和目标箱，每个机器人、工单同时只允许一趟。现场配货会排除 `survey-warehouses` 坐标 ID 对应的锁定箱。不能阻止玩家、独立工具或其他目录取货。不要把同一箱改名当成第二个仓库。每次交付后刷新库存再规划。

**中断处理**：调用 `list-city-deliveries` 查看每个在册工单的最近一趟配送、locked 和 next。stored、carried 是预留时的箱内与背包数量，sourceAfter 和 siteAfter 是核实后的历史值，不是当前库存。中断后不要重新建单。

| 状态 | 下一步 |
| --- | --- |
| reserved | 未过期可确认执行。过期自动解锁，重新预览。 |
| carrying | 已确认取货，核对背包后按上一步执行参数改用 `"from":"carrying"`，只继续运输。 |
| picking / dropping | 结果不确定。回到相应箱前，用 `reconcile-city-delivery` 传 deliveryId 和 confirm:true。只在箱子和背包的数量变化都吻合时推进；不会再次取放。 |
| delivered | 已交付。检查工单是否需要重新认领或恢复。 |

`release-city-delivery` 使用 deliveryId、confirm:true 和 action。cancel 仅取消预留或停止已取货的运输，物品原地保留，不自动退款。若双边数量无法核实，暂停其他操作并人工清点；至少 5 分钟后才可用 close-after-manual-audit 关闭未决记录，不算配送成功。取货开始后不会因租约超时自动重发。

Use the same worker identity on the same local board. Reserve first; executing a reserved delivery moves items and may walk. A carrying receipt never authorizes another pickup. Check both inventories before resolving uncertain transfers.

## 城市物资供应与缺料恢复（2.21.0） / City supplies

**新建城市算总量，续建工程只算缺块。** 两种预算不要相加。例：先把东仓的灰色混凝土送给 1 号分区，再安排 0 号分区。

1. 离线：从 `plan-city` 或 `read-city-project` 取出 city 和 cityId，连同以下字段一起交给 `plan-city-supply`。省略 sectors 可预算全城（最多 64 个分区）。离线预算按完整设计计算，不扣除施工进度。

   ```json
   {
     "sectors": [1, 0],
     "workers": [
       {"id":"alpha","inventory":[{"item":"gray_concrete","count":16}]},
       {"id":"beta","inventory":[]}
     ],
     "warehouses": [
       {"id":"east","stock":[{"item":"gray_concrete","count":64}]}
     ]
   }
   ```

2. 现场：先用 `survey-warehouses` 读取附近单箱，将返回的 warehouses 数组传给 `review-city-supply`，而不是重复输入同一箱。示例参数：`{"project":"<projectId>","sectors":[1,0],"workers":[{"id":"beta","inventory":[]}]}`。当前实例 alpha 的背包自动读取，workers 只列其他实例。每批 1–4 区，按实际未建位置扣除已有方块；blocked 时先查冲突，satisfied 时无需配货。现场工具要求 26.4 / 778 主世界生存模式。
3. 看结果：required 是成品物品总需求，missing 是扣掉分配后仍要采购的数量。assignments 按优先顺序列出 worker、inventory（本次使用量）、pickups（仓库 ID、物品、数量）和分区缺口。未指定负责人时优先减少缺货，其次减少提货件数、平衡方块量；现场有效租约和补料暂停保留原负责人。未提供的背包按空计算。manual 是无法直接核算的材料，manualBlocks 是需人工放置的方块数，stockCovered 不代表可以自动完工。
4. 缺料暂停：在命名实例的共享看板认领城市工单后，调用 `review-city-refill`，参数 `{"orderId":"<orderId>"}`。只检查最低未完成层。背包没有任何可用于本层自动放置的材料时建议 pause；若仅剩人工项则返回 manual。核对后在同一连接 90 秒内调用 `apply-city-refill`：`{"reviewId":"<reviewId>","confirm":true}`。编号只能使用一次。
5. 补料后用原实例 ID 查看 `city-work-status` 并重新预览。waiting 表示仍缺料；背包已有至少一件可用材料才建议 resume。确认新的编号后重新取得 5 分钟租约，另行预览施工。普通手动暂停不会被补料流程解除。若需人工交接，可用原有 `manage-work-order` 手动恢复再认领。

**库存边界**：同一份计划只消耗每份输入库存一次；跨请求不锁仓，不自动取货、合成、移动或放置。不要并行使用同一份快照发货，实际提货前需复查库存。若要把缺口拆成配方，转为 item/count 数组后交给 `plan-logistics`，不要再计入已分配库存。

Budget full designs offline or rescan up to four loaded sectors for remaining demand. One plan shares one stock ledger. There are no cross-request reservations. Refill holds use the active worker’s actual backpack and require separate confirmations to pause and resume.

## 城市现场采集与排单（2.20.0） / Survey and schedule

例如，要在 X=10、Z=-10 开始的区域建一座 2×2 街区的现代城市，最低地面方块在 Y=63，最高地面方块不超过 Y=66。先确保 39×39 范围已加载。以下是各工具的参数，尖括号替换为上一步返回的值。

1. `survey-city-terrain`：`{"origin":{"x":10,"y":64,"z":-10},"columns":2,"rows":2,"relief":3,"style":"modern"}`。Y 是最低地面上方的第一层空气。按列从 Y+relief 扫至 Y−1，顶层须留空。返回项目编号、采样统计和分区信息，不在摘要里展开高度矩阵。
2. `read-city-project`：`{"projectId":"<projectId>"}`。保留完整的 city、cityId 和 origin。要导出原理图，只把 city、cityId 交给 `export-city`；施工时不要把分区偏移重复加到原点。
3. `review-city-work`：`{"project":"<projectId>","sectors":[0,1]}`。也可直接将 project 设为第 2 步的完整对象。每批 1–4 个不同分区。blocked 时查看 examples；satisfied 表示本批已匹配；ready 表示有待施工项，仍需留意 manual 人工项。
4. 仅在需要排单时，为命名实例设置专用的 `MCP_ENGINEERING_ROOT`（[看板配置](engineering.md)）。核对预览后，在同一连接 90 秒内调用 `queue-city-work`：`{"reviewId":"<reviewId>","confirm":true}`。编号一次有效，最多保留 8 个。重新检测到冲突、支撑变化或待建坐标变化时须重新预览。只创建或复用本地工单，不自动认领、拆除或放置方块。
5. 重启后用 `list-work-orders` 找回 city.projectId，再调用 `city-work-status`：`{"projectId":"<projectId>"}`。按 next 提示恢复、认领或预览下一施工阶段。状态是本地检查点，不代表实时竣工；untracked 也可能是无需补建或已归档。实际放置仍需单独确认 `execute-build`。

现场读取要求 26.4 / 协议 778、主世界、生存模式。只读已加载方块，不移动机器人，不主动加载区块。最大范围 147×147，relief 为 0–32，默认 8。只识别扫描窗口中的表面；树冠、危险方块、未加载列或没有可用地面时应检查现场，不要把异常列视作平地。沿下节格式在顶层指定 rivers、protect、material、maxFill；仅支持预先标注的直河源水带，不自动辨认河道。分区复核检查蓝图所用列，不替代整片区域的人工巡查。

未排单时只在内存保留最近 4 个项目，请及时保存第 2 步结果。确认排单后本地看板保存坐标和地形，换世界须更换工程目录。这里的流程已在模拟世界验证，不代表真实服务器验收。

For loaded 26.4 survival worlds, use the first free layer as origin.y. Declare straight river strips explicitly. Keep the full project before restarting unless you have confirmed orders. Status shows saved checkpoints, not a live scan.

## 山地与河谷城市（2.19.0） / Terrain-aware cities

在 `interpret-project` 中说“规划4×3现代山地城市”或“规划3×3中式河谷城市”，确认返回的 `plan-city` 参数后再调用。两个预设使用合成地形，不连接服务器。原有平地城市不传 terrain，分区大小与 ID 保持不变。

**山坡示例**：2×2 个地块，提供 3×3 个路口的相对高程。返回四个分区，各自的最低填土层可能不同。

```json
{"columns":2,"rows":2,"style":"modern","terrain":{"samples":[[0,2,4],[1,3,5],[2,4,6]],"material":"stone_bricks","maxFill":6}}
```

**跨河与避让示例**：河道沿 Z 轴，从 X=26 开始占 5 格。河道所在列留空，横向道路生成桥梁；保护矩形所在的地块也留空。

```json
{"columns":3,"rows":3,"style":"courtyard","terrain":{"samples":[[2,0,0,2],[2,0,0,2],[2,0,0,2],[2,0,0,2]],"rivers":[{"axis":"z","start":26,"width":5}],"protect":[{"minX":6,"minZ":6,"maxX":12,"maxZ":12}]}}
```

- 以西北角 X/Z 和统一基准 Y 为原点。数值为**地面或水面上第一格空气的 Y 减去基准 Y**，取 0–32 的整数。例如基准 Y=64、地表方块 Y=66，填 3。按北到南排列行，每行从西到东。地形本身不会生成。
- `samples` 为 (rows+1) 行 × (columns+1) 列，采样点位于路口中心（1、19、37……），内部双线性插值取整，外边缘沿用最近的采样边。精确模式请改用 `heights[z][x]`，尺寸 (rows×18+3) 行 × (columns×18+3) 列，两种模式二选一。稀疏采样不能发现未采到的峰谷。
- `rivers` 最多 8 条平行直河。axis 指水流方向，start 是垂直方向的起点，width 为 1–11 格。河带不能经过路口，必须在道路之间两侧各留两格岸，河带之间至少相隔两格。桥下至少留一格空气，不填河床。桥梁是三格宽木板桥面，不生成水或船运设施。
- `protect` 的范围为闭区间，不能跨街。河道、保护区、地块高差超过 maxFill 的位置按整块避让。占用这些位置的 fixed 指定、保护区压路、没有可用地块、道路接坡后填土超限都会拒绝规划。调整原点或参数后重试，不会自动挖山。
- `maxFill` 每格最大填土深度 0–12，默认 6。material 可选 stone_bricks、cobblestone、bricks、cobbled_deepslate。建筑平台保持水平，道路相邻格高差不超过一格，是需要跳步的整方块台阶，不是连续斜面。查看 terrainReport 的 pads（平台 Y）、skipped（避让原因）、bridges（起点、桥向、跨度和桥面 Y）、fill（填土总数）、deepest 和 steps（道路中心线上有高差的相邻边数）。layout 的 - 为留空地块。
- 传回原样的 city 和 cityId 使用 `route-city`、`get-city-sector` 或 `export-city`。地形版路线逐格返回相对站立位置、累计爬升和下降，distance 仍是水平距离。地形清单为 mcp-city/2，每格地块一个分区，最多 64 份 .schem。**分区原点 = 统一原点 + offset 的三个分量**。例如 (100,64,200) 加 (18,3,0) 得 (118,67,200)。不要对单区再独立找平。
- 规划不会扫描或修改世界。导入前先在副本检查世界高度、建筑净空、区块权限和桥头。**粘贴时跳过空气**，否则外部工具可能清空河床、保护区或现有建筑；非空气方块仍须核对冲突。

**English:** Supply either road-junction samples or block-resolution heights, north to south, with X increasing within rows. Each value is the first open Y above land/water minus the common base Y. Roads step at most one block at a time. Protected or steep plots and straight river strips are excluded from zoning. Use the returned city and cityId. Unlike flat mode, terrain manifests use one sector per parcel (up to 64). Add all three offset components to the same origin and skip air on paste. This is an offline model, not a world survey.

## 城市规划（2.18.0） / City planning

**从一张总图到多份蓝图。** 对 AI 说“规划一座5×3现代商业城市”，或直接用 `plan-city`。默认 4×4 地块、木屋、均衡型。列数和行数分别为 2–8，每块占 18 格节距，路宽 3 格，含最外侧道路的总宽深分别为 18 × 列数 + 3、18 × 行数 + 3。最大 147×147 格。分区不会突破单图限制。

```json
{"columns":5,"rows":3,"profile":"trade","style":"modern","fixed":[{"column":0,"row":0,"lot":"park"},{"column":2,"row":1,"lot":"market"}]}
```

- `profile`：均衡 balanced、住宅 residential、商业 trade、工业 industrial。风格 `style`：木屋 timber、现代 modern、砖石 brick、中式 courtyard。固定地块优先，剩余位置先补缺少的用地类型，再按权重分配。工业偏东侧外围，公共设施与集市偏中心。只按格网选址，不会勘测实服或保证用途间距。
- `layout` 每行从西向东，第一行是北侧，坐标从 0 起算。`legend`：H 住宅 home、M 集市 market、W 仓库 warehouse、T 工坊 workshop、F 冶炼场 foundry、L 图书馆 library、C 诊所 clinic、P 公园 park。诊所与集市是带陈设的建筑，不含 NPC、治疗或交易插件。也可在 `import-blueprint` 的 district.lots 单独使用 market 和 clinic。
- 保留返回的 **city 和 cityId**。后续工具都接收这两个字段，city 用原样的 JSON 对象，不用名称或字符串代替。修改选项后重新规划；无需在当前进程中缓存整座城市。
- `get-city-sector`：再传 `sector`（从 0 起的分区编号），得到可供 `read-blueprint`、`export-blueprint` 或工单使用的完整 blueprintId。每个分区至多 2×2 块，按行排列。共享道路由东边或南边的分区提供，不要留额外空隙。
- `export-city`：仅传 city 和 cityId，返回摘要、1 份 JSON 清单和最多 16 份 Sponge v3 .schem 内嵌资源（均为 base64 blob）。按资源文件名解码保存；清单列明分区尺寸、蓝图 ID、文件、偏移和全城方块统计。统计不是背包物品需求量。客户端不支持多资源时可逐区导出。
- 以整座城市最西北角的地板格为原点。**每份蓝图位置 = 同一个城市原点 + 该分区 offset**。例如原点 (100,64,200)，偏移 (36,0,36)，该区放在 (136,64,236)。所有分区同高，不要单独旋转。导入会影响现有世界，先在副本核对空地和边界。规划与导出本身不会放置方块。
- `route-city`：再传 `"from":{"column":0,"row":0},"to":{"column":4,"row":2}`，查看两地北侧人行道之间沿道路中心线的相对折点和格数。不是实服寻路，不移动玩家。

**English:** The grid starts at the northwest ground block. Reuse the returned city object and cityId for all follow-up tools. Decode the JSON manifest and each .schem blob. Add each sector's offset to the **same** world origin without extra gaps or individual rotations. Resource counts are blocks, not inventory costs. Routing is a drawing, not live navigation.

## 多房间与庭院（2.17.0） / Multiple rooms and courtyards

三个工具都离线运行，不写世界，不修改原图。以下示例将两层住宅的家具和前院统一为现代风格。每次使用上一步返回的完整 ID。

1. `import-blueprint` 传入 `{"house":{"style":"modern","floors":["library","bedroom"]}}`。给 `scan-rooms` 传入 `{"blueprintId":"<住宅 ID>"}`，会得到底层书房 `r0-2-2` 和楼上卧室 `r5-2-2`。可传 `floorY` 只扫描指定相对地板层。房间 ID 对应本图的地板 Y、内区最小 X、最小 Z，导入、旋转或扩建后应重新扫描。
2. `plan-interiors` 传入下例。省略 `rooms` 处理扫描出的全部房间；指定列表就**只处理列表里的房间**。未指定用途时自动识别；空房、用途并列的房间保留原样并列入 `unresolved`。必要时可传 `fallback` 给未识别房间指定用途。重复或不存在的 ID、地面通道不连通、合并后超限会中止整次规划。看 `planned` 中每间的新增与跳过原因、`extra` 汇总用料。已有家具和外墙不拆换。

```json
{"blueprintId":"<住宅 ID>","style":"modern","rooms":[{"id":"r0-2-2","room":"library"},{"id":"r5-2-2","room":"bedroom"}]}
```

3. `plan-courtyard` 传入 `{"blueprintId":"<批量装修结果 ID>","style":"modern","width":13,"depth":13}`。不传蓝图 ID 则生成独立庭院。宽深均为 11–31 的奇数，中心留三格宽十字路，配有树、花圃、绿篱、座椅和灯柱。四种风格与单间装修相同。拼接要求朝北（-Z）的单格入口，距离蓝图北边界不超过 4 格，地面在 Y=0，门内留出一格净空；多入口请传入口相对坐标 `entryX`，不确定时先看图。朝向不符请先旋转原图。
4. **拼接后原点会变化。** 原建筑在新图的相对位置为 `sourceOffset`。想保持原建筑世界坐标，新原点 = 原原点 − `sourceOffset`。例如原点 (100,64,200)，偏移 (0,0,13)，则新原点为 (100,64,187)。先核对尺寸、`pathX` 和现场，再另行预览或用 `export-blueprint` 导出。
5. 分区按两格高的连续墙体、单格门洞和地板覆盖率推断，适用于内宽和内深各 3–24 格、接近矩形的房间，单次最多 24 间。大开口、不规则墙体和未识别材质可能漏检；可改用单间 `plan-interior` 手动指定区域。不是实服可通行性检测。合并后仍受 8192 个非空气方块、单轴 128、包围盒体积 32768 的上限约束。

已另存为“别墅”的设计可用 `interpret-project` 解析“划分房间别墅”“批量装修别墅：现代”。要给装修后的新图接庭院，请传新 ID 和“设计庭院：现代”，不要沿用旧模板名。

**English:** Scan rectangular rooms across floors, select the returned IDs or omit `rooms` for all. Unknown uses remain untouched unless given a fallback. Theme applies to additions only. An attached garden needs a clear single-block north entrance; choose `entryX` for multiple doors. Subtract `sourceOffset` from the old world origin to keep the house in place. Review before exporting or building.

## 智能内饰（2.16.0） / Interior planning

先导入蓝图。下面是可直接尝试的 `import-blueprint` 参数：一间空房，北面正中留门。

```json
{"drawing":{"palette":{"S":"stone"},"layers":[["SSSSSSS","SSSSSSS","SSSSSSS","SSSSSSS","SSSSSSS","SSSSSSS","SSSSSSS"],["SSS.SSS","S.....S","S.....S","S.....S","S.....S","S.....S","SSSSSSS"],["SSS.SSS","S.....S","S.....S","S.....S","S.....S","S.....S","SSSSSSS"]]}}
```

1. 用 `analyze-room` 传入 `{"blueprintId":"<导入返回的完整 ID>","floorY":0}`。看 `scores`、`detected`、入口与空地。按床、书架、工作台等家具计分，不是对实服或图片进行识别。空房、证据不足、最高分并列时返回 null。
2. 用 `plan-interior` 传入下面的参数，替换 ID。房间用途可选客厅 lounge、工作间 workshop、书房 library、卧室 bedroom、仓库 storage、餐厅 dining。默认 auto 只在用途明确时规划。风格有 timber（木屋，默认）、modern（现代）、brick（砖石）、courtyard（中式）。对已用 `save-design` 保存的小屋，也可向 `interpret-project` 说“识别房间小屋”或“装修小屋：现代书房”，确认返回的工具和参数后调用。

```json
{"blueprintId":"<导入返回的完整 ID>","floorY":0,"room":"library","style":"modern"}
```

3. `sourceId` 是原图，`blueprintId` 是完整结果（无新增时 ID 不变）。`additions` 是相对坐标和方块状态，`extra` 是新增物品数（一张床占两格），`skipped` 说明已有家具或空间不足。可用 `read-blueprint` 查看、`save-design` 另存或 `export-blueprint` 导出新图。切换风格请重新选原图。蓝图库只缓存最近 8 份，长期使用请另存。
4. 每次处理一间矩形房间。`floorY` 指变换后的相对地板层，非世界坐标；住宅楼层通常是 0、5、10……。默认取该层外接矩形，四边各缩一格；多房间请传如 `"area":{"minX":1,"minZ":1,"maxX":3,"maxZ":3}` 的内墙以内范围（含端点，不含墙）。内部宽深各 3–24 格，四面在家具层都至少一半有墙，地板上方需有两层。可在上一轮结果上继续处理其他房间。
5. 仅在支持的地板材质上布置，避开已有方块、门口和楼梯缺口；保守地把地毯等已有装饰也视作占位。只检查平面四向连通和邻格可达，无法模拟实体、开合、红石或实服寻路。已断开的地板会拒绝规划。已有家具不拆换，床等不支持自动放置的方块仍需手动处理。规划不等于确认施工。

**English:** Import the drawing above. Supply its ID to `analyze-room` or `plan-interior` with a relative supporting floor (`floorY`, default 0). For multiple rooms set inclusive interior `area` bounds excluding walls. Choose an explicit room for empty or ambiguous spaces. The planner checks two clear layers and four-way floor connectivity, not game physics. Inspect `additions`, `extra` and `skipped` before using the resulting ID for export or a separate construction review.

## 蓝图差异和补建（2.15.0）

以工程库里的“仓库”为例，告诉 AI：“修复仓库@100,64,200，先列出问题，施工前让我确认。” 坐标是导入并变换后的最小角。也可用“排查仓库@100,64,200”。未命名时先用 `import-blueprint`，再传完整 ID。排查和复查要求原生 26.4、主世界、生存模式。不要用真实建筑做第一次试验。

1. 调用 `plan-blueprint-repair`：`{"blueprintId":"完整 ID","x":100,"y":64,"z":200}`。可选 `layer:0` 只对底层计算待补材料和工单。**全图**冲突仍会阻止排单。只检查蓝图指定的非空气格，不清场。
2. `summary` 是全图统计，`selected` 是所选范围，`layers` 只列有差异的层。每项给出世界坐标、相对位置、目标、实测值及建议。先看前 32 条，再按 `nextPage` 调用 `read-repair-plan`；翻页读取原快照，不重新扫描。用 `view-build-layer` 查看指定层的实时 PNG。
3. `blocked` 时先处理占用、错误属性和未加载区域。待现场稳定，再复查；不会挖掉、旋转或强制写入已放置方块。`manual` 仅剩需要人工处理的缺口。`plannable` 只表示存在支持补建的缺口，不保证已备齐材料或能够站位。
4. 有命名实例和 `MCP_ENGINEERING_ROOT` 时，核对后将 `next.args` 原样交给 `queue-repair`。它会核对蓝图、原点、选层与差异，重新检查现场，写入未认领工单。现场变更时重新规划。兼容旧调用：不带 `reviewId` 时按调用时现场排单，不作历史比较。
5. 用 `manage-work-order` 认领，再给 `plan-blueprint-run` 传返回的 **order.blueprintId、order.orderId 和原点**；确认预览后才调用 `execute-blueprint-run`。没有共享工单时可按 `next` 调用 `plan-blueprint-stage` 预览单批次，确认后用 `execute-build`。已有工单占用时请先核对工单，不能绕过占用。
6. 按原计划的 `verify` 调用 `verify-blueprint-repair`，只传 `reviewId`。比较的是原图，不是补丁。返回新快照和 `changes`：原问题已匹配 resolved、新问题 added、同一位置的差异有变化 changed、差异未变 unchanged。全图 `satisfied` 才算完成；`layer_clear` 只是选层清空，其他层仍有问题。

| 差异 | 处理 |
|---|---|
| unloaded / occupied | 加载区块或人工核对占用，不自动拆除 |
| state | 核对 differences 中的属性，例如朝向、楼梯半层 |
| dynamic | 仅检测到供电、亮灭等可能变化的显式属性，等待稳定后复查；不会直接忽略 |
| manual | 空位但当前规则不能自动放置，人工处理 |
| missing | 可预览补建，supplies 为这部分的材料需求和背包缺口，不含预留量 |

每个 MCP 进程只保留最近 8 份快照，排查和复查都会生成新快照；切换连接或重启后重新排查。工单不是快照，仍按原有规则持久保存。状态变化仅反映观测时刻，不判定是谁造成的。

## 通用 WorldEdit 导出（2.14.0）

可直接告诉 AI：“生成带客厅、书房和卧室的三层现代住宅，沿 X 镜像后顺时针转 90 度，导出成 WorldEdit 原理图，不进服。”

1. `import-blueprint` 使用 `{"brief":"建造3层现代住宅：客厅、书房、卧室","mirror":"x","rotate":90}`，或者使用其他工具已登记的蓝图（如 `compose-blueprint` 或 `plan-dungeon`）。
2. `export-blueprint` 只传 `{"blueprintId":"上一步返回的完整 ID"}`。它导出已经变换后的蓝图，不二次旋转。第一项是文件名、尺寸、非空气方块数和字节数；第二项是 MCP 内嵌二进制资源，支持附件的客户端可以保存 `.schem`。程序读取 `content[1].resource.blob` 进行 Base64 解码，不能直接将字符串写为原理图。URI 不是远程下载链接。若客户端不展示附件，可在本机运行下面的命令。

### 在便携包根目录运行

```powershell
./runtime/node.exe ./app/tools/blueprint-pack.mjs --schem ./examples/blueprints/home.json ./home.schem 90 x
./runtime/node.exe ./app/tools/blueprint-pack.mjs --schem ./examples/blueprints/smelter.json ./smelter.schem 270 z
```

Linux 使用 `./runtime/node`。源码版构建后使用 `node tools/blueprint-pack.mjs --schem INPUT NEW_FILE.schem [0|90|180|270] [none|x|z]`。先镜像再旋转。父目录须存在，目标文件必须是新的；不带 `--schem` 时仍旧导出数据包目录。输入可用本项目支持的 JSON、Java NBT、Sponge 或 Litematica 方块文件。

- 只导出纯方块，使用 26.4 数据版本和 Sponge v3 格式；不含实体、背包内容或方块实体 NBT。每轴最多 128、体积最多 32768、非空气格最多 8192。旧 .schematic 文件仅支持 MCEdit Alpha 的部分标准 ID 和数据值（基础建材、颜色、原木和常见楼梯）。未知方块、扩展 ID、实体和方块实体会明确拒绝，不会以空气填充。分区摘要和进度恢复见[施工指南](fabrication.md)。导出器会重新解析结果并校验蓝图内容 ID，包括空白边缘和显式方块状态。
- 如需粘贴，在空白测试区域用 WorldEdit 加载完整文件名，如 `//schem load home.schem` 后执行 `//paste -a`。原点为包围盒最小角，空气不覆盖现有方块，但其他方块会覆盖，请提前备份。粘贴后红石、液体或相邻方块更新可能改变现场状态。
- 副本联动仍使用 [v2.13.0 的桥接插件](https://github.com/zkonikishi/Minecraft-Server-MCP/releases/tag/v2.13.0)。单独导出原理图不会附带副本配置。

## 让普通 AI 施工

可直接给助手这段需求：

> 导入两层小样，原点取我指定的最小角。先报告用料、冲突、人工项和站位建议。每次施工前展示批次，确认后执行并复扫；出现缺料、冲突、状态不确定或找不到可达位置就停，不拆原建筑。

1. `import-blueprint` 选一种输入。下例不需要外部文件，点号是留空，不清地：

```json
{"drawing":{"palette":{"P":"spruce_planks","G":"glass"},"layers":[["PP"],["G."]]},"rotate":90}
```

2. 从返回值复制完整 `blueprintId`。旋转后本例尺寸是 1×2×2。可用 `read-blueprint` 传 ID 和 `layer:0` 看每层相对坐标，每页 64 格。原点为变换后包围盒最小角，+X 向东、+Z 向南。先镜像 x/z，再从上方看顺时针转 0/90/180/270 度。
3. `inspect-blueprint` 与 `plan-blueprint-stage` 均接受下列现场参数，替换 ID 和坐标。只在已加载、附近、脚下有支撑的空地测试。

```json
{"blueprintId":"替换为导入返回的64位ID","x":100,"y":64,"z":200}
```

4. `inspect-blueprint` 比对所有非空气目标及蓝图明确指定的属性（含红石通电等动态状态），列出缺料、冲突、人工项和候选站位。站位不等于路径可达。未加载、非空冲突或属性不符时，整个施工预览阻断。原图的材料表是**方块格数**，不是合成清单，例如一张床占两格。现场 supplies 只计算可自动放置部分，不含 reserve。
5. `plan-blueprint-stage` 默认选最低未完成层，可传相对 `layer`、`maxBlocks`（1–4）、`reserve`。可选 `sources` 沿用 plan-build：指定普通单箱、允许橡木/云杉木板合成或指定一根场外原木。报价可能开关箱子。一次只选同材质、能看到下方支撑的直线。无支撑跨度、未支持的定向家具、红石和其他非白名单块交给人工或数据包；不会擅自走动、搭脚手架或拆除。手工处理后复扫。
6. 仅当状态为 `preview` 且用户批准时，调用 `execute-build`，参数 `{"buildId":"刚才的批次ID","confirm":true}`。60 秒有效，单次使用。下一批前重新规划。可用 `cancel-build` 停后续动作；已放的方块不回滚。遇到 `uncertain` 先复查现场、背包与容器，不能自动重试。只有全图复扫为 `satisfied` 才完成，`layer_complete` 只表示选中层已完成。

## 文件和模板

显式把 MCP 服务进程的 `MCP_BLUEPRINT_DIR` 指向专用绝对目录，例如 `E:\\Minecraft\\blueprints`（JSON 配置中反斜线需转义）。不要用游戏、实例或个人资料目录。不给该变量时仍可用内联蓝图。只允许单个常规文件名，不能传路径或链接，文件名主体用中英文、数字、空格、下划线或短横线。示例：

```json
{"file":"小屋.litematic","mirror":"x","rotate":90}
```

- 支持 Java 结构方块 .nbt（单调色板）、Sponge .schem v2/v3 和现代多区域 .litematic 的方块数据（原始或 gzip）。不导入实体、容器内容、方块实体 NBT 或待执行刻；含这些数据时请先另存纯方块版本。忽略原世界偏移，不做旧版数据修复，不支持老式 .schematic。只接受 26.4 注册表内的方块及属性，排除命令方块等特殊方块。旋转会转换常见朝向、轴、门铰链、楼梯和铁轨；复杂装置仍应在副本中验证。
- 单文件 ≤2 MiB，解压 ≤8 MiB，每轴 ≤128，包围盒体积 ≤32768，非空气 ≤8192 格。拒绝重复非空坐标。会话保留最近导入的 8 份图，未存档的图在进程重启后按同样变换重新导入，以内容 ID 核对。
- JSON 文件可直接写 `{"palette":{"A":"stone"},"layers":[["AA"]]}` 或稀疏数组 `[{"x":0,"y":0,"z":0,"block":"stone"}]`。内联时分别套在 drawing 或 parts 下。JSON 文件与内联也支持下列三类输入：

```json
{"brief":"建造3层现代住宅：客厅、书房、卧室"}
```
```json
{"house":{"style":"courtyard","floors":["workshop","storage","dining","bedroom"]}}
```
```json
{"machine":{"kind":"and","inputs":3}}
```

中文只解析示例句型：1–6 层，木屋、现代、砖石、中式；每层一个客厅、工作间、卧室、书房、仓库或餐厅，按底到顶填写。住宅侧面楼梯留出通行空间，并按功能增加家具。机器支持 and/or（2–8 输入）及 `{"machine":{"kind":"smelter","lanes":2}}`（1–8 路，顶桶投入原料，侧桶放燃料，下桶出料）。旧模板可内联 `{"project":{"preset":"logic","formula":"A XOR B"}}`。机器的动态状态可能变化，不应把静态匹配当作运行验收。

## 不进服测试逻辑

`simulate-circuit` 使用 A–H，按 NOT、AND、XOR、OR 优先级计算。无 sequence 时返回真值表；有 sequence 时逐步计算。pulse、toggle 和 counter 在上升沿触发，latch 置位保持，reset 优先。delay 是采样步数，不是模拟 Minecraft 方块更新顺序。例：

```json
{"inputs":3,"outputs":[{"formula":"A XOR B XOR C"},{"formula":"A&B|B&C|A&C"}]}
```

## 持久工单与协作

使用不同的命名实例（--instance-root、--instance-id），在同一台机器上显式配置同一专用本地目录 `MCP_ENGINEERING_ROOT`，不要用网络盘。按连接主机名和端口区分队列，每个队列最多 64 单。配置后才注册以下工具：

- `queue-blueprint`：传现场参数和 title，可加 after 指向前置单。未完成工单的包围盒不能重叠。
- `manage-work-order`：传 orderId 与 action。claim 认领或续租五分钟；release 释放；pause/resume 暂停/恢复；archive 归档移出已完成或暂停工单。续租不会延长施工批次有效期。
- 认领者用 `plan-blueprint-stage` 加 orderId。每次复扫保存匹配数量，最后再扫一次才标为 complete。工单不是常驻自动施工器。中断后核对 ID、重新认领并复扫，旧版未保存几何的工单需重新导入；不重放旧动作。暂停时也可立即 cancel-build。
- `list-work-orders` 是上次扫描快照，不是实时世界状态。只协调使用同一队列的蓝图施工，不锁游戏世界或阻止其他玩家。更新使用独占写锁和原子替换，保留上版 .bak。异常退出遗留 .lock 时先确认所有写入进程已退出并备份目录，再人工处理。

## 独立管理员数据包

便携版不需要安装依赖。Windows 在解压目录执行 `./runtime/node.exe ./app/tools/blueprint-pack.mjs ./examples/blueprints/sample.json ./preview_pack 90 none`。Linux 把 node.exe 换成 node。preview_pack 必须是新目录。

准备已安装依赖的源码和专用测试世界，先执行 `npm run build`。用新的输出目录：

```powershell
node tools/blueprint-pack.mjs "E:\Minecraft\blueprints\小屋.schem" "E:\Minecraft\packs\house01" 90 none
```

把输出目录放到隔离世界的 datapacks，加载后在返回的 command 中把 X Y Z 换成最小角坐标，由管理员自行运行。生成器不连接服务器、不写入存档、不执行命令。函数先检查主世界、区块、实体和整个包围盒的空气，再用 keep 放置，不覆盖已有方块。方块更新、红石时序、重力、服务端命令限制等可能影响结果；数据包不是事务，先备份并复扫。
