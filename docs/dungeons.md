# 副本制作：MythicMobs + MythicDungeons

这是**离线设计器**。输出蓝图、怪物 YAML 和编辑器绑定清单，不安装插件，不连接管理后台，不替代 MythicDungeons 的存档。需要在已安装两款插件的独立测试服复核。原生 Minecraft 26.4 蓝图测试不代表特定插件版本兼容。

## 快速制作

向 AI 说“制作副本：crypt”，或用 `interpret-project` 翻译并执行返回的 `plan-dungeon`。它在当前进程登记一份蓝图，返回 ID、材料、相对坐标、怪物定义及通关步骤，不会施工。ID 用小写英文字母开头，最多 20 个小写字母、数字或下划线。
默认 3 间；自定义用 1–3 间，每间 1–4 波。每波 1–16 只，普通生成模板血量 1–1024，可选 HUSK、ZOMBIE、STRAY、SKELETON、SPIDER。使用 `existing` 引用已有 MythicMobs ID 可复用自己的技能、掉落和模型，不会为该波重写配置。每波 ID 必须不同（忽略大小写）。例：

```json
{"id":"crypt","theme":"crypt","rooms":[
  {"waves":[{"type":"HUSK","amount":3,"health":36}]},
  {"waves":[{"existing":"MyCryptGuardian","amount":1}]}
]}
```

## 导出为文件

示例 `examples/blueprints/dungeon.json` 是副本配方，应传给副本工具而非直接导入蓝图。输出目录必须不存在。Windows 便携版在解压目录执行：

```powershell
./runtime/node.exe ./app/tools/dungeon-pack.mjs ./examples/blueprints/dungeon.json ./sunken_halls
```

Linux 改用 `./runtime/node`；源码版构建后运行 `node tools/dungeon-pack.mjs examples/blueprints/dungeon.json ./sunken_halls`。

1. `blueprint.json` 可放入蓝图目录重新导入。每间 9×5×9，沿 +X 连接，通道常开；波次按击杀数推进，不限制提前走位。也可由管理员在**空白测试地图**安装生成的原生 26.4 数据包，按导出说明定位。数据包会覆盖目标方块，不会清空障碍。两种建造方式选一。不要旋转、镜像或直接使用添加地基后的最低 Y；坐标相对原楼面的最小角。
2. `MCP_<id>.yml` 为新增怪物，按 [MythicMobs 目录约定](https://wiki.mythiccraft.io/mythicmobs/Guides/%28Step-2%29-Files-And-Directories)放到 `plugins/MythicMobs/Mobs/`。全用既有 ID 时无此文件。检查 ID 冲突，确认 [怪物配置](https://wiki.mythiccraft.io/mythicmobs/mobs/mobs) 加载成功。
3. `README.md` 和 `bindings.json` 供人工绑定，**不能当作 functions.yml**。在 MythicDungeons 编辑器中设置入口、离开位置和各处 [Mob Spawner / Finish Dungeon](https://wiki.mythiccraft.io/mythicdungeons/Functions)。首波用 Dungeon Start，后续按上一波 ID 和数量设置 [Mob Death Counter](https://wiki.mythiccraft.io/mythicdungeons/Triggers)，半径 0，每个触发器仅一次。在默认难度下验证数量，其他难度如会改变刷怪数，应同步调整计数。最后确认通关目标为全队，不能只依赖击杀者。
4. 验收时检查每波只生成一次、少杀一只不推进、最后击杀全队通关、死亡重开计数清零；避免其他刷怪源生成同 ID。编辑和使用保持同样的插件组合。未生成独立奖励表、技能脚本、动态门锁或自动副本存档。
