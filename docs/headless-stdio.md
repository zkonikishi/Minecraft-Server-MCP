# Headless stdio gate / 无桌面 stdio 门禁

After building the project, use `npm run qa:headless` or `node scripts/qa/headless-stdio.mjs`. The gate starts the real `dist/main.js` twice, negotiates `2025-06-18` and `2025-11-25`, and runs `initialize`, `tools/list` and `tools/call` over stdio. This verifies protocol versions, not a particular desktop client's integration. No Minecraft server or graphics session is required. The only TCP endpoint is an owned ephemeral loopback guard that rejects connections without sending game packets; each process is allowed exactly one connection attempt.

The gate checks the empty `get-position` input and the bounded `read-chat` observation inputs. Position, history, and opening a window must return a tool error while disconnected. Finishing an unknown or earlier cursor must return that request's own cursor with `status: "incomplete"` and `complete: false`, not a completed absence or an earlier observation. A compatible result has `gameRunPassed: false`. Invalid inputs, unexpected wire responses, extra connection attempts or unclean child exit make the command fail.

Optionally supply `--prior-receipt <PATH>` (via `npm run qa:headless -- --prior-receipt <PATH>` or the Node command). This uses only the cursor from `valid`, a completed `reply-window/1` observation in an earlier synthetic test. The gate never sends the original chat text or writes the input receipt. With no historical file it still checks a different cursor in the same process and rejects a cursor returned by the preceding stdio process. Run `npm run qa:headless:test` for the gate plus checks against incorrectly accepted synthetic receipts.

中文：不启动 Minecraft 服、不打开桌面。每个 MCP 进程只连接一次本机的拒连探针；它不提供游戏协议。未连接时，位置、聊天历史及观察窗口必须返回错误。旧游标、另一进程返回的游标以及未登记的新游标都不能拿到完成回执；失败不会被误报成「没有消息」。本门禁不代替 Paper、Folia 或游戏功能实测。

## Startup failures / 启动诊断

The gate checks `dist/main.js` before starting the MCP child. Its nonzero failure receipt includes a stable `code`, a `phase`, and suggested `actions`. `exitCode` is included only when observed; even a child exit code of zero is not a successful handshake. The QA command itself exits nonzero on failure.

| Code | Next step |
| --- | --- |
| `dist-entry-missing` | In the checkout root, run `npm ci`, then `npm run build`, then rerun the gate. |
| `dist-entry-invalid` | Check that `dist/main.js` is a readable file rather than a directory, then rebuild. |
| `stdio-spawn-failed` | Check that `node --version` works and matches the checkout's supported Node.js range. |
| `stdio-child-exited`, `stdio-initialize-failed`, or `stdio-timeout` | The entry exists. Check the reported phase (`initialize` or `exchange`), verify Node.js, then reinstall or rebuild as indicated. This is not module-absence evidence. |

中文：全新源码直接执行上面的 Node 门禁命令即可看到诊断；缺 `dist/main.js` 时不会启动 MCP 子进程，先安装依赖、构建，再重跑。若入口存在却没有完成初始化，按 `code` 和 `phase` 区分启动、握手或交互故障；子进程即使返回 0，也必须完成握手才算通过。报告不会复制子进程 stderr、原始异常、路径或环境变量，测试子进程也不会继承任意业务环境变量。这些都是离线启动诊断，不代表插件已安装或游戏验收通过。

Run all headless checks after building with `npm run qa:headless:test`. The startup-only negative cases can be run with `node --test scripts/qa/headless-startup.test.mjs` when the checkout dependencies are available; they create their own source-only and synthetic-child fixtures and do not need a built MCP entry.
