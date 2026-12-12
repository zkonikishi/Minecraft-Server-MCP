# 红石、带内饰的建筑与生存补料 · 2.7

## 直接给 AI 的示例

> 用 plan-project 在主世界 (100,64,100) 设计一栋云杉双层住宅。告诉我入口、楼梯和储物位置，检查空地。不要发命令。等我装好并执行后，再用 inspect-project 核对缺块。

> 在 (140,64,100) 设计密码 1010 的红石门。给我四个拉杆的顺序和位置。我切换后，等一秒再检查输入、总线、指示灯和门是否一致。

两个工具用同一份参数。坐标是占地的 **最小角**，不是中心；建筑向 +X、+Z、+Y 延伸。用整数，入口在 -Z 侧。例：

```json
{"preset":"manor","x":100,"y":64,"z":100}
```
```json
{"preset":"lock","code":"1010","x":140,"y":64,"z":100}
```

| preset | 宽×高×深 | 功能 |
| --- | --- | --- |
| lock | 10×4×7 | 四位比对，失配总线、中继、反相输出、红石灯和铁门 |
| marquee | 13×3×1 | 拉杆触发六段延时流水灯，关闭后依次熄灭 |
| cottage | 11×10×9 | 单层木屋、窗、坡屋顶、餐区、工位和卧室 |
| manor | 11×14×9 | 双层住宅、楼梯、护栏、工作区、床、照明、地毯和储物 |
| interior | 11×3×9 | 独立带地板的内饰样板间，不会往现存建筑中覆盖家具 |

建筑可选 `style` 为 `spruce`（默认）或 `oak`。锁的 `code` 是四个 0/1 组成的字符串，默认 `1010`。共 23 个预制方案。不是任意电路或任意户型生成器。

- **设计**：`plan-project` 不连接游戏；返回范围、材料参考、分区、地标以及供服主审核的命令。加 `"layer":1` 获取相对底面高度为 1 的逐格绝对坐标与方块状态，可手工照图搭建。材料清单不是物品扣款或配方成本估算。
- **检查**：`inspect-project` 需要主世界 26.4 客户端和已加载区域。返回 `unloaded / empty / mismatch / matched`、缺块/错块等计数及最多 10 条差异。只对照方块名和空位，不保证朝向、方块实体内容或功能。地标状态见 `signals`。
- **调试锁**：按 +X 依次为 bit1 到 bit4，1 表示通电。输入匹配时四条 sense 均不输出，bus 电平为 0，末端反相火把亮、灯亮、门开。切换后等信号稳定再读 `logic.input / shouldOpen / consistent`。这是解谜演示，不是领地保护。相邻外部电源可能干扰测试。

## 服主安装（仅大型工程需要）

1. Java 26.4，先备份世界。停服，将便携包根目录的 **mcp_projects 整个文件夹**复制到目标世界的 `datapacks/` 下，使 `datapacks/mcp_projects/pack.mcmeta` 存在。源码用户在 `npm ci`、`npm run build` 后用 `node tools/project-pack.mjs dist mcp_projects` 生成到新目录。
2. 启动后在游戏内用 `/datapack list enabled` 确认。先在隔离世界试放；保证范围已加载、完全为空气且无实体，站在范围之外。选一块平整地面上方的第一格空气作为原点。
3. 在主世界由服主审核并执行返回的 **operatorCommand**，例如 `/execute positioned 100 64 100 run function mcp_projects:manor_spruce`。MCP 不给玩家授予权限、不自动发送命令。数据包不消耗背包材料，无定时或开服自动建造函数。
4. 函数先检查整个长方体，然后只用 keep 放置；不是事务。若服务器规则、外部更新或命令上限造成部分完成，不要盲目重跑，先现场检查。移除数据包不会删除建筑，回退建筑请恢复世界备份。

## 普通玩家生存建造：取料 → 采集 → 合成 → 放置

无需数据包。26.4 的 `plan-build` 可在 [原有 4×4 预览](building-2.6.md) 上加可选 `sources`。例如玩家站在 (0.5,64,0.5) 附近：

```json
{"x":2,"y":64,"z":0,"shape":"wall-z","width":2,"rows":2,"material":"oak_planks","reserve":1,
 "sources":{"chest":{"x":0,"y":64,"z":2},"craftPlanks":true,"harvest":{"x":-1,"y":64,"z":0}}}
```

- 优先使用背包，其次从指定 4 格内可见的普通单箱按缺口取成品，再用背包原木。可选允许采集一块明确指定的橡木或云杉原木，必须与木板匹配、位于脚边同高度且上方为空气。只选自己获准拆除的原木。不会寻树、走动或批量砍伐。留空合成格、光标及三个背包槽。
- 预览可能打开并关闭箱子，不转移物品。查看 `sourcing.withdraw / gather / batches / deficit`。若背包空、箱中有 1 块橡木板，上例会再采 1 原木、合成 4 木板，放 4 留 1。缺口仍大于 0 则不执行。
- 仅确认 `preview` 后在 60 秒内用 `execute-build` 传 `{"buildId":"返回的 ID","confirm":true}`。用 `get-build-status` 查看 `progress`，`cancel-build` 阻止后续步骤，不撤销已发生的动作。遇到 `uncertain` 先检查现场、掉落和箱子，不能假定未执行。旧版 Via 路线保持原有背包建造，不执行新补料动作。

## English

Use **plan-project** with a preset and the minimum corner; add **layer** for exact manual placement details. **inspect-project** checks an already loaded Java 26.4 overworld site. Choose lock (four bits in +X order), marquee, cottage, manor or interior. Back up the world, install the packaged mcp_projects folder under the world's datapacks folder and restart. A server operator must review and run the proposed command from outside the empty site; the bot never sends it. The pack does not spend items. For survival builds on 26.4, optional sources on **plan-build** can quote a single chest, one explicit log and exact plank crafts before one-time execution. Never retry an uncertain step without inspection.
