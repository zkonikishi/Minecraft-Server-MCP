# Minecraft Server MCP · Linux

`uname -m` 显示 `x86_64` 选 x64，`aarch64` 选 arm64。

首次连接可在配置的 args 末尾加上 `"--access-policy", "restricted"`，先用只读工具确认服务器和背包。写操作需要重启并使用默认模式。见[访问策略与错误处理](docs/capabilities.md)。

[AGPL-3.0-only](LICENSE) · [第三方许可 / Notices](NOTICE) · 对应源码 / Source: `app/package.json` → `homepage`。

让 AI 以玩家身份探索世界、设计蓝图和协调施工。目标是兼容 Minecraft Java 版全版本，实际可用功能请查看 `get-capabilities`。见[施工与电路](docs/fabrication.md)、[蓝图手册](docs/blueprints.md)、[工程手册](docs/engineering.md)和[离线调度台](docs/work-board.html)。

适用于 Linux x86-64 的 glibc 环境。包含 Node.js 24.24.0 和生产依赖，无须全局 npm。不是 Minecraft 服务端。未验证 ARM、musl 或其他架构。

1. 用 tar -xzf 解压到新的用户目录，保留 runtime/node 的可执行权限。不要覆盖原目录。
2. 在 mcp-config.example.json 中将 command 和 args[0] 分别改成实际的绝对路径，指向 runtime/node 和 app/dist/main.js。不需要 sudo。
3. 设置主机、端口、用户名和客户端版本。离线身份仅用于允许该身份的测试服。Via 入口可设 --connection-mode via-plugin 或 via-proxy、--version via-auto，并用 --backend-version 声明实际后端版本。
4. 在 MCP 客户端合并配置、重启并刷新工具。查看 get-connection-status、get-capabilities。多个玩家和任务模板见 [平台指南](docs/platform-2.5.md)；其他功能见 [2.x 指南](docs/roadmap-2x.md)。

Extract to a new directory with tar -xzf. In the example MCP configuration, update both absolute paths to the bundled runtime/node and app/dist/main.js. Choose an authorized server and account and refresh tools. The default offline identity is for permitted local testing. This package targets x86-64 glibc Linux, not ARM or Alpine.

补给检查、蓝图预览和逐格确认见 [生存建造指南](docs/building-2.6.md)。

[红石、建筑内饰与生存补料](docs/projects-2.7.md)：大型工程需服主另行安装包内 mcp_projects 数据包。

[自定义红石逻辑、组合房间与普通玩家施工](docs/logic-rooms-2.8.md)。升级大型工程请替换整个 mcp_projects 目录。
