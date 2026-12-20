# 从设计到现场复核 / Fabrication

让 AI 先调用 `get-capabilities`。设计、入库和派工均不等于获准操作世界。需要写入的调用只在默认 legacy 模式开放；restricted 不会开放施工、登记新设计或拨杆。不要为了完成任务自行切换策略。离线设计以项目内置的方块表为准，目标客户端缺少的材料不会被替换成其他物品。

## 示例：在已有平地上搭一间书房

1. 用 `design-studio` 和 `{"style":"modern","room":"library","rotate":"north"}` 生成一个 5×4、净高两格的工作室。需要下方已有平地，入口朝北；旋转时原点仍为变换后包围盒的西北下角。房间可选 library、workshop、kitchen、enchanting、storage、brewing。风格可选 chinese、japanese、medieval、modern、gothic、steam、scifi、fantasy。
2. 施工前先查看蓝图。用 `read-blueprint` 读取相对坐标和方块属性（每页 64）。大项目用 `summarize-blueprint`，传 blueprintId 和可选 span（4–32）、offset、limit。每页列出非空分区、方块数、种类和用量前六名；不是完整采购单。需要多层住宅时，向 `import-blueprint` 传 `{"brief":"建造3层日式住宅：厨房、卧室、附魔室"}`。内饰可用 `scan-rooms`、`plan-interiors` 继续规划。
3. 将下例传给 `review-fabrication`，用实际 ID 和坐标替换示例。坐标是第一层方块位置，不是脚下地面。检查占用、缺料、站位和操作预算。已加载区域外不会按空气处理。

```json
{"blueprintId":"<id>","x":100,"y":64,"z":200,"limit":32,"moves":3}
```

4. 只有在用户认可本次范围、材料来源及移动预算后，才将 `{"reviewId":"<id>","confirm":true}` 传给 `execute-fabrication`。每次复核最多 96 次放置、12 种物料、12 次近距离非挖掘寻路，默认 32 次、0 次移动。复核 90 秒内有效，执行另有 90 秒预算，不中断已发出的动作。新预览替代旧预览。检查正在执行的任务用 `get-fabrication`，取消用 `cancel-fabrication`，都只传 reviewId。
5. 复查 `matched/total` 和 `state`。只有 complete 表示本次现场复核达标；partial 表示仍有工作。paused、blocked 或 manual 先解决阻塞，不能原样重放。unconfirmed 表示操作可能已生效，先核对现场、库存和来源容器，再重新预览。已被占用的方块不会自动拆掉。脚手架、不可见支撑和复杂朝向可能需要人工调整。门和床要求成对声明；不接受缺少另一半的施工请求。

供料需要当前客户端和功能支持。原生 26.4 可加 `"sources":{"craftPlanks":true}`，仅使用背包里已有的橡木或云杉原木；可加 `"chest":{"x":96,"y":64,"z":200}`（放在 sources 内）指定近处普通箱子，预览会开关箱子。不会任意采集、清空工地或自动挑选其他仓库。要临时土柱、侧面搭接，可先查看 `plan-blueprint-run` 的独立预览。施工功能以 766 及以上、协议与注册表一致的客户端为候选；生存主世界、已加载、可见且可达、工具清单允许才可执行。并非所有协议都实测过。

## 多人和恢复

长工程用命名实例和共享工程目录（[配置](engineering.md)）。`queue-blueprint` 保存规范化几何，`split-work-order` 按 X 或 Z 分给互不重叠的工单。不要切开床、门、电路或有跨区依赖的结构。每名机器人用 `claim-next-order` 取得租约，按返回的子蓝图 ID、坐标和 orderId 调用现场复核。完成一批后复查工单进度。断线后先等待区块加载完毕，再按同一工单重新复核；已过期的租约要先重新认领。落盘的是几何与进度，不是执行授权。无工程看板时重启后需重新导入设计。多台机器人不能靠近到互相挡住放置点。

## 红石

用 `design-redstone` 传 `{"device":"delay","delay":2}`。按上述流程施工。test、build 和手工接线是三件不同的事：

- switch（开关灯）、or（双输入或门）、wire（红石线）、delay（1–4 档中继器）、piston（水平活塞）提供输入输出与实测向量。使用完整、独立、与其他设备断开的测试台。活塞前方必须留空，不得有人或物。坐标按 +X 东、+Z 南。输入初始为关。
- 在已完成的原址另做一次 `review-fabrication`，附加 `"test":{"device":"delay","delay":2}`，不带工单、供料或移动。用户确认允许实际通电后，调用 `test-redstone` 并传本次 reviewId 和 confirm:true。结果列出每组输入、采样等待 tick、预期值和实测值，不等于精确测量传播延迟。正常完成会复位，断线或中断后人工检查开关。不要在相邻机关、生产服线路、奖励设备上试电。
- and、door2、door3、step、smelter、sorter、pulse、latch、counter、passcode、farm 是装配方案。查看 manual 中的接线、回收、过滤材料与校时要求。door3 是三格门的机械预留结构，非完整自动时序门；counter 是物品计数原理模块，不是数字显示器。没有测试向量不会运行实测。可用 `simulate-circuit` 先模拟逻辑，`probe-circuit` / `trace-circuit` 定位信号问题。用 `plan-blueprint-repair` 区分缺件和状态差异；现场复核只补缺失且受支持的方块。
- 其他玩法参见[蓝图](blueprints.md)和[副本](dungeons.md)。不要将设计预览写成实服成功记录。

## 按类型选图

调用 `recommend-blueprints`，例如 `{"query":"城堡","limit":4}`。先把名称、来源、尺寸、限制发给用户。用户选定内置方案后，把 `choice.args` 原样传给 `import-blueprint`。这只生成设计 ID，仍需单独预览、确认施工。塔、城墙、帆船和站台是结构样例，不含自动机关。

需手动分区的外部来源是 [SchemCraft](https://www.schemcraft.com/schematics) 上 BuildSchem 作者页的免费作品索引，非实时抓取。打开返回的 `url` 看原图及当前许可。标出 CC BY-NC 的作品有非商业使用限制。项目不分发这些建筑。页面版本标签不是兼容承诺。大型外部文件须先按每轴不超过 128、体积不超过 32768、非空气方块不超过 8192 的限制分区，再把单个文件放在 `MCP_BLUEPRINT_DIR` 下导入。

## English quick reference

Create a furnished plan with design-studio or a rig with design-redstone. Inspect the returned blueprint and any manual steps. Use review-fabrication with the ID and world origin. With explicit permission, call execute-fabrication once with the review ID and confirm set to true. Check matched versus total. Stop on uncertain writes and recheck inventory and world state. To resume after a restart, reclaim the persisted work order, wait for chunks to load and request a new review. Never test live switches on connected machinery. Only a matching test review can authorize test-redstone. A manual module is not a commissioned machine.

## 选图、分区与现场

- `recommend-blueprints` 可传 `maxSize:{x,y,z}`、`stock`（材料名到数量）、`terrain`（flat/river/coast/hill）和住宅 `style`。缺料是按方块数的粗估，不含合成损耗；地形提示不代替勘测。
- 除 SchemCraft 的原站链接外，提供两个 MIT 仓库的固定版本样例。只在用户选中并同意下载后调用 `preview-source`，查看 `removed`、来源、许可、区号和材料。不会导入实体、容器内容或方块载荷。模型丢失部分细节时可放弃。预览不执行文件中的命令。
- `section` 从 0 开始，以 16 格为一边，按 Y、Z、X 排序，仅列非空区。用返回的 id（resource.id）、section、blueprintId 和 confirmGeometryOnly=true 调用 `import-section`。施工锚点为总原点加 offset；分区不保证接缝红石独立运行。仅缓存最近一份来源，重启后重新预览。分发作品请保留原许可、署名及修改说明。
- `render-blueprint` 的 view 可选 top、iso 或 layer，layer 从 0 开始。SVG 用色代表材料分类，不是游戏材质。已有工程库可用 `save-design` 的「收藏」或 favorite 标签，再用 `search-designs` 的 favorites、unique 筛选。
- 普通 `import-blueprint` 默认严格校验。compatibility=preview 查看双端版本和替代建议；明确接受后用原参数加 compatibility=apply 和完整 substitutions 映射重新导入。不会自动降级红石、带属性的方块或命令。检查 blocked，不要跳过服务端版本声明。
- 从平地开始，给 `review-fabrication` 传 `autonomous:true, moves:8, limit:96`，先确认可用材料。小型房间会优先选内部走道，先围护后装修，必要时跳起放置屋顶。此选项不拆方块、不自动搭高柱；无可达站位时暂停。示例：modern + kitchen 的 5×4×3 工作室。
- `gate2` 是带后置总线的双层活塞门，不是 `door2` 的裸机构。保持门洞无人且无遮挡；确认测试只用于独立电路。分类机顶部西侧另接向东的进料漏斗，东端接溢出桶；每个底部漏斗先放 1 个目标物，过滤漏斗内放 41 个目标物与分占四格的命名填充物（堆叠上限 64）。熔炉阵列把燃料放入侧桶、矿物放入顶桶。
- 设置 MCP_DASHBOARD_PORT=18770 后启动实例，在同机打开 http://127.0.0.1:18770/ 。面板只读，显示本实例近期设计、材料、任务、红石读数、副本摘要及共享工单。不要对外转发端口。本机其他进程也能读取，请在可信设备上按需开启；不设此变量就不监听。每个实例使用独立端口。
- MCP_LANGUAGE_FILE 指向可信的本地 UTF-8 JSON 文件（绝对路径，最多 16 KiB），例如 `{"house":"小屋","tower":"塔楼"}`。键必须是现有提示名。未覆盖的键使用启动时选定的语言。
