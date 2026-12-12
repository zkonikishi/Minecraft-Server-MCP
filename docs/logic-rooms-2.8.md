# 2.8 · 用一句话定义红石和组合房间 / Logic and rooms

## 可以直接复制给 AI

> 用 plan-project 设计一个 A 开且 B 关才亮的电路，最小角 (100,64,100)。先报占地、真值表和拉杆坐标，不执行命令。建好后我拨动拉杆，你用 inspect-project 看灯态是否正确。

> 规划云杉住宅，沿 +X 依次排工作间、书房、卧室。先检查空地，再列材料。普通玩家模式每次只预览 2 块，等我确认再执行；遇到缺料或遮挡就停。

## 两路红石：不是让 AI 手算布线

```json
{"preset":"logic","formula":"A AND NOT B","x":100,"y":64,"z":100}
```

把上面的参数交给 `plan-project`。A、B 为两个拉杆。支持英文大小写、常量 0/1、括号，优先级从高到低为 NOT (!)、AND (&)、XOR (^)、OR (|)，最多 96 个字符。省略公式默认为 A XOR B。仅支持双输入组合逻辑，不模拟时钟或记忆电路。

| 需求 | formula | truth.bits（00、01、10、11） |
| --- | --- | --- |
| 两个都开 | A & B | 0001 |
| 只有一个开 | A XOR B | 0110 |
| A 开且 B 关 | A AND NOT B | 0010 |
| 输入相同 | !(A ^ B) | 1001 |

编译器将公式归约为四位真值表，选择对应的实体电路。占地 15×11、高 5 格，四条检测支路匹配输入，上层汇流线接指示灯。A、B 和输出的绝对位置见 landmarks。切换后等约一秒，使用相同参数调用 `inspect-project`。核对 status、logic.input、expectedLit 和 consistent。这里只检查当前快照，不能替代四种输入的功能测试。远离其他红石电源。不要把演示电路用作权限保护。

## 模块化建筑

```json
{"preset":"suite","use":"home","style":"spruce","x":120,"y":64,"z":100}
```

也可直接指定房间顺序：

```json
{"preset":"suite","rooms":["storage","workshop","bedroom"],"style":"oak","x":120,"y":64,"z":100}
```

- 每间 5×5、高 5 格，从最小角沿 +X 拼接 1–4 间。入口朝 -Z，内部横向通道相通，两端封闭。每间带天窗和海晶灯。工作间配操作台与炉子、书房配书架与制图台、卧室配床和储物桶，库房配四个储物桶。
- use 与 rooms 二选一。home（默认）为工作间、书房、卧室；production 为库房、工作间、库房；lodge 为卧室、书房、卧室、卧室。自定义可选 bedroom、library、workshop、storage。加 layer（0–4）查看一层的坐标和状态。
- **服主路径**：备份世界，停服并完整替换旧的 mcp_projects 数据包目录，详见 [安装指南](projects-2.7.md)。Java 26.4 主世界中，先加载全场并在范围外检查空地。电路使用 operatorCommand；组合建筑按 modules 顺序审核每条 command。每个模块独立预检、只向空气放置，不扣材料。多个模块不是一个事务；若某间失败，请核查已完成的房间。MCP 不会发命令或提权。

## 普通玩家：无需数据包，分批实际放置

在 26.4 主世界生存模式，站在附近，调用 `plan-project-stage`：

```json
{"preset":"suite","rooms":["workshop","library","bedroom"],"style":"spruce","x":120,"y":64,"z":100,"room":1,"maxBlocks":2,"reserve":1}
```

1. 参数与套间设计保持一致。room 从 1 开始，不传则考虑整组。默认选首个未完成阶段，也可用 phase 指定 floor、walls、furniture、roof。只核对设计方块的名称，通道空位和全场差异另用 inspect-project 检查。
2. 按现场、可视支撑、距离和背包选同材料直线段，每批 1–4 格。reserve 是该材料的最低保留量。查看 stage.matched / remaining、targets 和 missing。仅在 state 为 preview 且用户确认后，60 秒内调用 `execute-build`：
   `{"buildId":"返回的 ID","confirm":true}`。和普通 plan-build 共用最新预览；不能重放。
3. 每批完成后再次扫描，同名块跳过。phase_complete 只表示指定阶段结束，satisfied 表示本次所选范围的设计方块均已匹配。用 get-build-status 查询或 cancel-build 停止后续操作。uncertain 时先现场核实，不能自动重新执行。
4. 不自动移动、拆除或采集。缺料请补充背包；位置太远或被遮挡请换站位。床、定向家具、悬空屋顶、无可靠下方支撑等需要手工放置，参考 stage.manual、next 和分层图。这不是无人值守全屋施工；红石电路也不通过此工具自动搭建。

## English

Use plan-project with preset logic and a Boolean formula over A/B, or suite with 1–4 ordered rooms or a use profile. Inspect with the same inputs. Install the updated Java 26.4 datapack only for operator placement. Review the single circuit command or each room command separately. For survival, plan-project-stage quotes one reachable supported line in a suite; confirm via execute-build, inspect the receipt, and scan again. Directional furniture, beds and unsupported spans are manual. No automatic movement, replacement or retry.
