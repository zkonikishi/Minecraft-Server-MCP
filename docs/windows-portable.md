# Minecraft Server MCP · Windows

首次连接可在配置的 args 末尾加上 `"--access-policy", "restricted"`，先用只读工具确认服务器和背包。写操作需要重启并使用默认模式。见[访问策略与错误处理](docs/capabilities.md)。

[AGPL-3.0-only](LICENSE) · [第三方许可 / Notices](NOTICE) · 对应源码 / Source: `app/package.json` → `homepage`。

让 AI 以玩家身份探索世界、设计蓝图和协调施工。目标是兼容 Minecraft Java 版全版本，实际可用功能请查看 `get-capabilities`。见[施工与电路](docs/fabrication.md)、[蓝图手册](docs/blueprints.md)、[工程手册](docs/engineering.md)和[离线调度台](docs/work-board.html)。

这是 Windows 便携包（Intel / AMD 选 x64，Windows on Arm 选 arm64），不是 Minecraft 服务端。版本见 `app/package.json`。已包含 Node.js 运行时及生产依赖，无需 npm、Git 或全局 Node.js。请解压到独立的短路径，例如 E 盘根目录，勿覆盖旧版。

多实例和任务模板见[平台指南](docs/platform-2.5.md)。

1. 确认目标服务器允许该账号加入。打开 `mcp-config.example.json`，把 `command` 和 `args[0]` 改成解压后的实际绝对路径；建议使用正斜杠。
2. 设置主机、端口、用户名和客户端版本。示例使用本机离线身份，仅用于允许离线身份的测试服。
3. 已有 Via 转译时，设置 `--connection-mode via-plugin` 或 `via-proxy`，并配合 `--version via-auto` 和 `--backend-version` 指定实际后端版本。代理模式请填代理端口。
4. 将配置合并到 MCP 客户端并刷新工具列表。先用 `get-capabilities` 查询协议和工具，`source: observed` 才代表已进入世界。窗口写入使用最新 `windowRef`，失败后先检查状态，不要盲目重试。

请保留原目录和旧配置，回退时将两处路径一并改回。包内 `docs` 也包含面向源码检出的维护者示例，便携版用户无需执行其中的构建和测试步骤。

[任务示例、界面观察、升级和验收](docs/candidate-acceptance.md)

## English

Extract to a separate short path. Set both absolute paths in `mcp-config.example.json`, then change the host, port and player name. The example uses offline authentication for a local test server. Merge the entry into your MCP client and refresh tools. Check `get-capabilities` for an observed connection. The bundled Node runtime and production dependencies are sufficient; no npm install is needed. Restore the old paths to roll back.

补给检查、蓝图预览和逐格确认见 [生存建造指南](docs/building-2.6.md)。

[红石、建筑内饰与生存补料](docs/projects-2.7.md)：大型工程需服主另行安装包内 mcp_projects 数据包。

[自定义红石逻辑、组合房间与普通玩家施工](docs/logic-rooms-2.8.md)。升级大型工程请替换整个 mcp_projects 目录。
