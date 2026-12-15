# 蓝图施工（2.9.0，Java 26.4）

连续施工、临时支撑、定向放置和新版的持久化恢复见 [工程指南](engineering.md)。以下是基础单批次流程。

无需 OP 的生存施工和管理员数据包是两条独立路径。导入与预览不执行服务器命令。原生 26.4、协议 778、主世界生存模式才启用现场工具；Via 连接不能只按后端版本推断客户端能力。先用 get-capabilities 查看可用工具。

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

- 只导出纯方块，使用 26.4 数据版本和 Sponge v3 格式；不含实体、背包内容或方块实体 NBT。每轴最多 128、体积最多 32768、非空气格最多 8192。不做旧版本数据迁移。导出器会重新解析结果并校验蓝图内容 ID，包括空白边缘和显式方块状态。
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
