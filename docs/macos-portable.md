# Minecraft Server MCP · macOS

Apple Silicon（M 系列）选 `macos-arm64`；Intel 选 `macos-x64`。终端的 `uname -m` 可确认当前架构。每份压缩包内含对应 Node.js 运行时和生产依赖，不用单独安装 npm。

1. 在自己的目录新建空文件夹，用 `tar -xzf 文件名.tar.gz` 解压，保留可执行权限。不要覆盖旧配置。
2. 进入解压目录，用 `pwd` 获取绝对路径。用 `./runtime/node -p "process.platform + ' ' + process.arch"` 核实运行环境。
3. 复制 `mcp-config.example.json` 的配置到 MCP 客户端，把 command 和 args[0] 的示例目录都替换为实际绝对路径。不要使用未展开的 `~`。设置目标服务器和版本。首次试用可加 `"--access-policy", "restricted"`。
4. 本地提示可设置 `"--language", "zh-CN"`；游戏客户端声明另由 `--locale` 控制。先调用 get-capabilities 和 check-version。不包含 Minecraft 服务端。

[施工](docs/fabrication.md) · [版本](docs/native-26.4.md) · [AGPL-3.0-only](LICENSE) · [第三方许可](NOTICE)。对应源码见 app/package.json 的 homepage。

## English

Use arm64 for Apple Silicon, x64 for Intel. Extract into a new directory with tar. Update both absolute paths in mcp-config.example.json and select the actual server version. Try restricted access first. The included executable is the Node.js runtime, not a macOS app installer. No additional Node.js installation is required.
