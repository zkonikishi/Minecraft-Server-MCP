# 26.4 生存玩法：合成、容器、村民和附魔

沿用[原生 26.4 启动方法](native-26.4.md)。以下四个新增工具要求实际客户端为 `26.4`。连接 26.4 后端并不等价：如果用 `via-auto` 选中了 26.3，不能调用这四项。其他版本的原有工具不需要切换到新协议。

## 从预览到确认

| 操作 | 参数和结果 |
| --- | --- |
| `list-villager-trades` | 用 `list-nearby-entities` 传入 `{"type":"villager","includeMobUuid":true}`，取三格内村民的 `entityId`（输出中的 id）及 `entityUuid`（uuid）。返回 `trades`，含实际价格、第二种原料（如有）、产物和剩余次数。 |
| `trade-with-villager` | 传入上一步的 `quoteRef` 和所选交易的 `index`。确保背包有一个空格。只执行一次，核对物品收支后关闭。 |
| `preview-enchantments` | 传入四格内附魔台的 `x,y,z`、`list-inventory` 中的 `slot`（9–44）及准确的 `itemName`。该格只放一个物品。预览会把物品放上附魔台，但不花经验或青金石。返回各选项的等级门槛、消耗及提示。提示不是最终全部附魔。 |
| `enchant-item` | 传入预览的 `quoteRef` 和选项 `index`。青金石要在同一堆中足够支付。成功后取回物品，返回物品名和已读到的附魔。 |

两个预览都会保留当前窗口。**不想执行时**，使用预览返回的 `windowRef` 调用 `close-current-window`，不要将它与确认用的 `quoteRef` 混用。关闭、重连、窗口替换、换村民或报价变化后请重新预览。确认只能用一次。若超时或余额未确认，先重读背包、容器和等级；不要自动重试。该流程不保证服务端回滚。

合成仍用 `get-recipe` 和 `craft-item`，其中 `amount` 为合成次数。26.4 在合成后核对产量。使用 `deposit-to-container` / `withdraw-from-container` 时优先匹配完整名称；模糊名称匹配多种物品时拒绝执行。26.4 在报告存取成功前同步并核对两边数量。

## 复跑隔离服验收

仅用于原版 26.4 **全新、空背包、普通生存玩家、无书架的超平坦测试世界**，使用回环地址和临时非默认端口，允许离线测试玩家 McpSmoke264。脚本不会启动服务端，也不会给玩家管理员权限。操作将修改测试世界，不适用于正式服。

```powershell
node scripts/gameplay-26.4-smoke.mjs 29564 --fixture
```

将端口替换为隔离服端口。玩家加入时立即在测试服控制台执行以下命令（建议提前准备好整段）：

```text
execute at McpSmoke264 run setblock ~2 ~ ~ minecraft:barrel
execute at McpSmoke264 run setblock ~ ~ ~2 minecraft:enchanting_table
execute at McpSmoke264 run summon minecraft:villager ~-2 ~ ~ {NoAI:1b,PersistenceRequired:1b,VillagerData:{profession:"minecraft:farmer",level:2,type:"minecraft:plains"},Offers:{Recipes:[{buy:{id:"minecraft:emerald",count:1},sell:{id:"minecraft:bread",count:2},maxUses:5,uses:0,rewardExp:0b}]}}
execute at McpSmoke264 run setblock ~ ~ ~-2 minecraft:crafting_table
give McpSmoke264 iron_ingot 9
give McpSmoke264 packed_ice 4
give McpSmoke264 emerald 3
give McpSmoke264 diamond_pickaxe 1
give McpSmoke264 lapis_lazuli 5
experience set McpSmoke264 30 levels
```

客户端验证 2×2 浮冰合成、木桶存 3 取 1、3×3 铁块合成、交易预览取消和重新选择、重复确认拒绝、附魔预览取消返还、旧预览拒绝、附魔后取回物品与经验变化。成功时输出 `RESULT crafting, container, villager and enchanting verified`。需要服务端独立核对时，在控制台于 `CHECK enchant` 后、客户端退出前读取：

```text
data get entity McpSmoke264 Inventory
execute at McpSmoke264 run data get block ~2 ~ ~ Items
experience query McpSmoke264 levels
```

验收限定在上述原版服场景，未覆盖插件自定义菜单、特殊价格规则、所有配方或所有附魔组合。
