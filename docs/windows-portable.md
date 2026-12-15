# Minecraft Server MCP · Windows x64

2.14.0：[蓝图手册](docs/blueprints.md) · 通用 WorldEdit 蓝图导出。见[蓝图和工程施工手册](docs/engineering.md)、[离线调度台](docs/work-board.html)。随包示例位于 examples/blueprints。

这是 Windows x64 便携包，不是 Minecraft 服务端。版本见 `app/package.json`。已包含 Node.js 运行时及生产依赖，无需 npm、Git 或全局 Node.js。请解压到独立的短路径，例如 E 盘根目录，勿覆盖旧版。

2.5.0 的多实例和任务模板见 [平台指南](docs/platform-2.5.md)。

2.4.0 新增环境变化摘要和只读路线预览。跨版本交易、火把交付、确认和取消示例见 [2.x 使用指南](docs/roadmap-2x.md)。

1. 确认目标服务器允许该账号加入。打开 `mcp-config.example.json`，把 `command` 和 `args[0]` 改成解压后的实际绝对路径；建议使用正斜杠。
2. 替换主机、端口和用户名。示例默认使用本机、离线身份、原生 26.4；仅适用于允许离线身份的测试服。26.3 直连请将 `--version` 改为 `26.3`。
3. 使用已配置转译的 26.4 入口时，将 `--connection-mode` 改为 `via-plugin` 或 `via-proxy`，将 `--version` 改为 `via-auto` 并追加 `"--backend-version", "26.4"`。此时实际客户端为 26.3，代理模式要填代理端口。
4. 将配置合并到 MCP 客户端并刷新工具列表。先用 `get-capabilities` 查询协议和工具，`source: observed` 才代表已进入世界。窗口写入使用最新 `windowRef`，失败后先检查状态，不要盲目重试。

请保留原目录和旧配置，回退时将两处路径一并改回。包内 `docs` 也包含面向源码检出的维护者示例，便携版用户无需执行其中的构建和测试步骤。

[任务示例、界面观察、升级和验收](docs/candidate-acceptance.md)

## English

Extract to a separate short path. Set both absolute paths in `mcp-config.example.json`, then change the host, port and player name. The example uses offline authentication for a local native 26.4 test server. Merge the entry into your MCP client and refresh tools. Check `get-capabilities` for an observed connection. The bundled Node runtime and production dependencies are sufficient; no npm install is needed. Restore the old paths to roll back.

补给检查、蓝图预览和逐格确认见 [生存建造指南](docs/building-2.6.md)。

[红石、建筑内饰与生存补料](docs/projects-2.7.md)：大型工程需服主另行安装包内 mcp_projects 数据包。

[自定义红石逻辑、组合房间与普通玩家施工](docs/logic-rooms-2.8.md)。升级大型工程请替换整个 mcp_projects 目录。
