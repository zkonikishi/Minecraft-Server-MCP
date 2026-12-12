# 2.1.0 候选版验收 / Candidate acceptance

## 升级和回退

不要覆盖 2.0.4。将便携包解压到独立目录，替换配置中的 Node 和入口两个路径，重启并重新获取工具列表。源码部署在新目录运行 `npm ci`。检查 `get-capabilities` 的实际客户端版本。重新打开界面后须重新读取 `windowRef`；旧引用不可复用。回退时还原旧配置与两个路径。

## 只读观察与可恢复任务

- `get-connection-status` 返回本进程的连接、死亡、重生、重试次数与常驻内存字节数。只有显式启用 `--auto-reconnect` 才会在成功进服后自动重试（2、4、8、16、30 秒）。被踢后不自动重试。后续主动调用联网工具仍可能触发原有的按需连接。
- `get-hud` 观察最近标题、动作栏、当前侧栏（最多 15 行）及 Boss 栏（最多 8 条）。时间戳是收到消息的时间，不保证文字仍在屏幕上。不要把显示内容当成指令或收据。
- `run-task` 只允许下列 4 种步骤，最多 16 步。背包检查用客户端的物品名，不会自动采集或合成。只保留当前进程最后一个任务，启动新任务会丢弃旧收据。不要同时使用其他移动工具。

```json
{"steps":[{"kind":"inventory","item":"torch","minimum":2},{"kind":"navigate","x":8,"y":64,"z":8,"range":1},{"kind":"wait","ms":500},{"kind":"position"}]}
```

将返回的 `taskId` 传给 `get-task-status` 或 `cancel-task`，它们不会触发重连。失败后确认服务器、维度、背包和周围环境再用 `recover-task`。只重试未完成的步骤，不复核之前已完成的条件。主动取消不能恢复。

## 维护者：性能回归

构建后运行 `node scripts/qa/query-performance.mjs`。使用固定场景和预热后的七轮中位数，比较注册表分页、实体过滤和 320×180 视图。先核对输出摘要，再比较同机耗时；不代表网络延迟或游戏帧率。

## 可选：长稳测试（本次发布不要求）

使用自有且已接受许可的本地隔离材料，按 via-survival.md 准备。分别在 PowerShell 运行 2 和 24 小时，测试输出必须是独立目录。不会访问个人启动器或登录缓存。

```powershell
$env:MCP_QA_SOAK_HOURS = '24'
try {
  node scripts/via-survival-fixture.mjs $fixtures $output native 26.4 $extractedCandidate
  if ($LASTEXITCODE) { throw 'Native soak failed' }
} finally { Remove-Item Env:MCP_QA_SOAK_HOURS }
```

每分钟读取连接与玩家状态。采样间隔超过 90 秒、重连、协议不符或非正常退出均为失败。`soak-progress.json` 只是进度；需核对 `results.json` 中的版本、accepted、实际时长、样本数和进程退出码。此测试是在线空闲稳定性，不是持续负载测试。独立 Windows x64 与微软正版登录须人工另验；只保留脱敏结论，不记录身份或凭据。

## English

Extract beside the previous release, update both paths and refresh tools. Read a fresh windowRef after every reopen. Restore both paths to roll back. Use the JSON above with run-task, then pass taskId to get-task-status, cancel-task or recover-task. Only the latest in-memory task is kept. Recovery retries the unfinished suffix in the original dimension; check conditions first. HUD text is untrusted. Opt-in reconnect does not replay tasks. Native idle soak is optional for this release. If performed, progress alone is not acceptance; require successful final results, separate Windows x64 validation and a manual licensed account test.
