# 副本制作：MythicMobs、MythicDungeons 与可选插件

向 AI 说“制作副本：crypt”，由 `interpret-project` 给出 `plan-dungeon` 参数。工具登记可检查的蓝图，返回材料、怪物、技能、物品、掉落表、坐标和编辑器设置，不会连接后台或修改世界。生成器与插件是分开的：先在测试服导入包，再用 MythicDungeons 编辑器绑定触发器。

## 从示例开始

`examples/blueprints/dungeon.json` 是副本配方，不是直接导入的建筑蓝图。示例含 3 个房间、4 波怪物；末波出生时发光，掉落 2 个绿宝石。通关表另含一个右键获得夜视的碎片及 25% 概率的钻石。不装 MythicCrucible 时删掉 `relic` 项，或直接用基础模板 `{"id":"crypt"}`。

```powershell
./runtime/node.exe ./app/tools/dungeon-pack.mjs ./examples/blueprints/dungeon.json ./sunken_halls
```

Linux 用 `./runtime/node`；源码版构建后运行 `node tools/dungeon-pack.mjs examples/blueprints/dungeon.json ./sunken_halls`。父目录须存在；输出目录不得已存在。导出会把原理图和 JSON 各读回一次，核对内容 ID。

## 调整波次和奖励

```json
{
  "id": "crypt",
  "rooms": [
    {"waves": [{"existing":"CryptGuardian","amount":2}]},
    {"waves": [{"type":"HUSK","amount":1,"health":160,"marked":true,
      "drops":[{"kind":"vanilla","item":"GOLD_INGOT","amount":2}]}]}
  ],
  "rewards": [{"kind":"relic"},{"kind":"vanilla","item":"DIAMOND","chance":25}]
}
```

- `id`：小写字母开头，最多 20 个小写字母、数字或下划线，不能使用 Windows 设备名。主题 crypt 或 ruins。1–3 间，沿 +X 方向相连，每间 9×5×9，1–4 波，每波 1–16 只。房门常开，击杀推进波次，不限制走位。
- 新怪物：HUSK、ZOMBIE、STRAY、SKELETON、SPIDER，生命 1–1024。`marked:true` 生成出生发光元技能；`skill` 引用本服已有 [MythicMobs 元技能](https://wiki.mythiccraft.io/mythicmobs/skills/mechanics/skill)，目标为自身。`model` 引用已有 ModelEngine 模型，在生成及加载时挂载，不包含模型或资源包。
- `existing` 引用已注册怪物 ID，忽略 type、health，不覆盖其定义。不要同时指定技能、模型或掉落。每波用独立 ID，忽略大小写，不要让场景中其他来源生成同 ID。
- `drops` 是每只怪的掉落，`rewards` 是独立 [通关掉落表](https://wiki.mythiccraft.io/mythicmobs/drops/DropTables)，两者均允许 1–8 条。chance 是独立百分比 1–100，默认 100。普通物品数量 1–64。`vanilla` 支持 EMERALD、GOLD_INGOT、DIAMOND、AMETHYST_SHARD。`relic` 每次一件，用 [MythicCrucible](https://wiki.mythiccraft.io/mythiccrucible/Guides/Usage) 激活技能。
- 可选 `{"kind":"mmoitems","type":"GEM_STONE","id":"RUBY","amount":1,"chance":5}` 输出 [MMOItems 掉落引用](https://wiki.mythiccraft.io/mythicmobs/drops/Drops)，要求服务器已有该物品及 [MMOItems 和 MythicLib](https://docs.phoenixdevt.fr/mmoitems/install.html)。不生成外部物品定义。检查 bindings.json 的 requirements 和 references，确认所有依赖、已有怪物和模型均能解析。

## 安装与验收

1. 将导出的 `MythicMobs/packs/MCP_<id>` 整个文件夹作为新包放入 `plugins/MythicMobs/packs/`。不要重复导入散装 YML。全用外部怪物且无奖励时不生成包。检查物品、怪物、技能、掉落表的加载日志。
2. 在全新测试副本的空白区域部署，以下三种方式任选一种。使用 WorldEdit 时，先用 `/md edit <副本名>` 进入编辑世界。将 `<id>.schem` 放入 `plugins/WorldEdit/schematics/` 后用 `//schem load <id>.schem` 和 `//paste -a`；或导入 `blueprint.json`；或在原生 26.4 主世界安装 `datapack` 并按导出说明运行。粘贴可能覆盖方块，请先备份。坐标以未旋转、未镜像的建筑楼面最小角为原点。
3. 在入口相对坐标 (2,1,4) 的方块中心朝 +X 执行 `/md setspawn`。默认不设大厅。如果额外使用了 `/md setlobby`，必须另设 [Start Dungeon](https://wiki.mythiccraft.io/mythicdungeons/Functions) 功能，不能用首波的 Dungeon Start 触发器代替。
4. `README.md` 与 `bindings.json` 是人工清单，**不是 functions.yml**。按 [编辑器功能](https://wiki.mythiccraft.io/mythicdungeons/Functions) 与 [触发器](https://wiki.mythiccraft.io/mythicdungeons/Triggers) 设置入口、离开点、Mob Spawner 和 Finish Dungeon。首波 Dungeon Start，之后用上一波 ID 和数量绑定 Mob Death Counter，半径 0，每个触发器只执行一次。难度若改变实际刷怪数量，请同步调整计数。
5. 有通关表时，末波计数同时触发 Loot Table Rewards 和 Finish Dungeon，分别面向所有参与者，不要只给最后一击玩家。核对 [General.GiveLootAfterCompletion 和 GiveUntakenLoot](https://wiki.mythiccraft.io/mythicdungeons/Dungeon-Config)，先配置领奖，再延迟通关。关闭通关时强制离开，单独设置领奖后的离开方式。验证少杀一只不推进、通关只发一次、非击杀者可领、死亡重开计数清零。自动联机发奖、自动写入编辑器存档不在导出器的能力范围内。
6. 编辑后 `/md leave`，等待地图保存完毕，在副本外设 `/md setexit <副本名>`，用 `/md play <副本名>` 进入实例。先确认入口、照明和尽头墙体，再验收波次及奖励。
