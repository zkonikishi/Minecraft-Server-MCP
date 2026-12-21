# 26.4 / 26.4.1 后端：跨版本生存交互

这是跨版本生存功能的隔离验收，不是生产服操作教程。运行脚本会创建临时世界；普通 MCP 启动不会安装 Via、启服或操作测试场地。

## 客户端与后端物品对照

调用 `search-registry`，例如：

```json
{"kind":"item","query":"minecraft:packed_ice_bricks","compareBackend":true}
```

默认分页结果仍是**实际客户端**视角。加上 `compareBackend` 后，用完整原版名称查询；返回的 `comparison` 不依赖当前分页，包含 `clientId`、`backendId`、`declaredBackendVersion` 和 `availability`：

- `both`：两边登记了同一个名称。数字 ID 可以不同，不要把后端 ID 传给客户端。
- `backend-only` / `client-only`：仅一边有这个名称。例：26.3 客户端与声明的 26.4 后端相比，`packed_ice_bricks` 是 `backend-only`。
- `neither`：两套已知数据都没有这个名称。`backend-unknown`：未声明后端或无可用后端数据。没有查到的 ID 为 `null`。

这是本地注册表对照，不会探测服务端或取出 Via 内部映射。它不能证明替换物品、旧版 metadata、NBT、组件或自定义内容能无损往返。

背包查找、装备、丢弃、熔炉、存取等操作优先匹配完整名称。显式 `minecraft:` 不按子串匹配；裸名称缩写对应多种物品时会拒绝操作。合成在开始点击后失败不会尝试另一个配方。看到确认失败时，先重读背包、容器和光标状态，**不要原样重发**。

## 回归场景

脚本只连接自己启动的 127.0.0.1 临时端口，拒绝 25565。后端采用白名单、非 OP 生存玩家、Y=64 超平坦世界。控制台只负责布置场地、提供材料和核对服务端状态。实际交互由 MCP 工具执行。

1. 检查协议、工具列表、物品和方块 ID，以及 26.4 专属物品可见性。
2. 装备泥土，在两格外放置后挖掉。客户端和服务端均须看到泥土再变为空气。
3. 用一份煤和一根木棍合成 4 支火把；存入 3 支，再取回 1 支。背包数量必须依次为 4、1、2，箱内为 3、2。核对命令中的 `clear ... 0` 只统计、不移除物品。
4. 向八格外的目标寻路，检查客户端路线结束及服务端玩家实际位置。断线、重连、任一断言失败或进程异常退出均为失败。客户端和控制台排队时序不同，轮询只重复读取，不重放物品操作。

### 3.3.2 代理回归

官方构建 50510545040 的来源和 JAR 摘要见 [Via 配置](via-compatibility.md)。按下文准备 26.4.1 后端和 `fixtures/via/ViaProxy-3.5.2-SNAPSHOT.jar`，从项目根目录运行：

```powershell
$env:MCP_QA_BACKEND = '26.4.1'
$env:MCP_QA_VIAPROXY_BUILD = '50510545040'
node scripts/via-survival-fixture.mjs E:\fixtures E:\qa-output via-proxy '26.4,1.20.6,1.21.11,26.1,via-auto'
Remove-Item Env:MCP_QA_VIAPROXY_BUILD
Remove-Item Env:MCP_QA_BACKEND
```

这是隔离服离线协议验收，不包含正版账号登录。默认仍可用 3.5.1 做对照。旧客户端的插件由脚本现场编译，摘要记入 results.json。

### 3.3.1 测试矩阵（历史基线）

插件列使用 Paper、ViaVersion / ViaBackwards 5.13.2 和 ViaRewind 4.2.1；代理列使用 ViaProxy 3.5.1 转到原版。横向读取同一后端的两种接入方式，列表为通过上述基础操作的客户端，不表示每项高级功能都已测。

| 后端 | via-plugin | via-proxy |
| --- | --- | --- |
| 26.4（Paper #64 / 原版） | 1.8.9、1.12.2、1.16.5、1.20.6、1.21.11、26.2、26.3、26.4、26.4.1 | 1.21.11、26.2、26.3、26.4.1 |
| 26.4.1（Paper #81 Alpha / 原版） | 1.8.9、1.12.2、1.16.5、1.18.2、1.19.4、1.20.1、1.20.6、1.21.4、1.21.11、26.1、26.2、26.3、26.4、26.4.1 | 1.20.6¹、1.21.11¹、26.1、26.2、26.3、26.4、26.4.1 |

¹ 两条路线须使用 [MCPViaConfig 代理插件](via-compatibility.md)。未安装时，ViaProxy 3.5.1 转到原版 26.4.1 在配置阶段断开。脚本默认针对这两条路线从源码编译插件到新代理目录，要求记录插件启用、状态纠正和真实客户端版本。26.3 / 777 在两种模式和两种后端上另测了村民交易与附魔。

`via-auto` 在 26.4 选用 26.3 / 777，在 26.4.1 选用同协议 779。`1.8.9` 以同协议的 1.8.8 / 47 运行。47、340、754 → 778 或 779 的插件路线启用旧版箱子回读。合成读取服务端结果槽，存取关闭并重新打开箱子，检查两侧数量。使用 `get-capabilities` 查看 `features.legacyChestReadback`。手动槽位操作、交易以及其他容器不适用此处理。重新打开会使旧窗口引用失效。这些核对不是原子事务，不能消除其他玩家同时操作造成的影响。

早期 RC.3 的 Paper 26.4 插件路线：1.12.2、1.16.5、1.18.2、1.19.4、1.20.1、1.21.4、26.1 分别完成了上述步骤。可在模式后传入逗号分隔的版本子集。此范围不代表代理或其他服务端已验证。

**配方兼容**：1.20.6（766）→ Paper 26.4 或 26.4.1 Via 插件，以及 ViaProxy 3.5.1 → 原版 26.4.1。该配置的配方列表将编号 19 编码为切石配方；按营火配方读取会导致后续物品组件错位。仅在以上显式客户端版本、接入模式与后端声明下选择修正映射。每个 MCP 进程使用一个连接配置；变更路线须重启。不要忽略 PartialReadError。

## 复现

先完成项目的依赖安装和构建。使用可信的本地测试材料，源目录结构如下。脚本核对固定 JAR 摘要，不读取既有世界或复制其他插件。请仅使用已接受 EULA 的测试服及其配套库。

```text
fixtures/
  paper264/
    eula.txt
    server.jar
    libraries/
    cache/mojang_26.4.jar
    plugins/ViaVersion-5.13.2.jar
    plugins/ViaBackwards-5.13.2.jar
    plugins/ViaRewind-4.2.1.jar
  paper2641/                 # 同样结构，使用 26.4.1 的 server.jar、配套库和相同的三个插件
    cache/mojang_26.4.1.jar
  via/ViaProxy-3.5.1.jar
```

在项目根目录执行，输出目录须已存在：

```powershell
npm run build
npm test -- tests/via-survival.test.ts
node scripts/via-survival-fixture.mjs E:\fixtures E:\qa-output via-plugin
node scripts/via-survival-fixture.mjs E:\fixtures E:\qa-output via-proxy
# 只复测一组：
node scripts/via-survival-fixture.mjs E:\fixtures E:\qa-output via-plugin '1.8.9,26.4'
# 切换后端（未设置时为 26.4）
$env:MCP_QA_BACKEND = '26.4.1'
node scripts/via-survival-fixture.mjs E:\fixtures E:\qa-output via-plugin
node scripts/via-survival-fixture.mjs E:\fixtures E:\qa-output via-proxy
# 只测试两条修复路线（JDK 25）。如要单独复现不带插件的失败对照，可在执行前设置 MCP_QA_PLAIN_VIAPROXY=1。
node scripts/via-survival-fixture.mjs E:\fixtures E:\qa-output via-proxy '1.20.6,1.21.11'
Remove-Item Env:MCP_QA_BACKEND
```

每次运行创建独立子目录，保留 `results.json`、单条回执、日志和测试世界。退出码 0 才表示所选路线均通过且进程正常结束。此场景不覆盖负高度、复杂障碍、插件商店、多人并发、模组物品或所有合成配方。

**2.6.0**：同一插件路线在收到圆石、解锁石头时会更新配方列表。编号 15 实际携带熔炼配方，按修复物品读取会导致后续配方错位。在该路线复用熔炼解码器，同时保留编号 19 的切石修正。其他路线不切换此映射。
