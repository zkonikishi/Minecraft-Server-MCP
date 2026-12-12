# 多实例与任务模板 / Instances and task templates

## 隔离方式
一个 MCP 客户端配置项启动一个独立的 stdio 进程，每个进程只控制一个玩家。不是多账号共用同一连接。旧配置不传新参数时仍按原方式启动。

在现有配置中复制 minecraft-server 一项，分别命名 minecraft-builder 和 minecraft-scout。两项保留各自的 command 和入口路径，在 args 中分别使用不同的玩家名和实例 ID：

- `--username Builder --instance-id builder --instance-root E:/MinecraftMCP/instances`
- `--username Scout --instance-id scout --instance-root E:/MinecraftMCP/instances`

Linux 将根目录改为自己的绝对路径，例如 `/home/alex/minecraft-instances`。目录必须由使用者独占。ID 以小写英文字母开头，仅允许小写英文、数字、下划线和短横线，最多 32 字符，不能用设备保留名。不要混用 --profiles-folder。微软模式为每个实例使用各自目录下的 profiles；不要复制登录缓存或把实例目录放进仓库、共享缓存或发布包。使用有权限的独立账号，不要让同一账号同时登录。

`get-connection-status` 返回 instanceId，未命名时为 null。同根目录同名实例会因 running.lock 拒绝重复启动；正常关闭后释放。异常终止后先核对锁中 PID 和实际进程，确认不再运行才手工清理该实例的残留锁。不要移动运行中的实例目录。实例隔离不限制游戏世界内的玩家互相影响。

## 可复用模板
可选：在实例目录下创建 `templates.json`（UTF-8，最大 64 KiB），例如 `E:/MinecraftMCP/instances/scout/templates.json`。启动时读取，修改后重启。配置模板只读，不自动执行。

```json
[
  {"name":"stock","steps":[
    {"kind":"inventory","item":"torch","minimum":16},
    {"kind":"position"}
  ]},
  {"name":"check-in","steps":[
    {"kind":"position"},
    {"kind":"wait","ms":500},
    {"kind":"position"}
  ]}
]
```

| 工具 | 示例和效果 |
| --- | --- |
| list-task-templates | `{}` 列出名称、来源、步数，不触发重连 |
| save-task-template | `{"name":"where","steps":[{"kind":"position"}]}` 新增内存模板，不覆盖、重启丢弃 |
| preview-task-template | `{"name":"where"}` 返回展开的步骤和一次性 previewId；仅最新预览有效，60 秒过期 |
| run-task-template | 核对动作、当前服务器和维度后提交 `{"previewId":"替换为预览返回的 UUID","confirm":true}`，不要自动重复执行 |
| delete-task-template | `{"name":"where"}` 删除内存模板，不会撤销已执行的步骤 |

模板总数上限 32，每个 1–16 步，仅支持 inventory、position、wait、navigate。导航会移动玩家。模板不能执行命令、交易、开箱、合成或脚本。与 run-task 共用最新任务和忙碌检查；用返回的 taskId 调用 get-task-status、cancel-task、recover-task。火把交付仍走 plan-task 与 execute-task 单独确认。模板内没有登录数据或绝对路径字段。

## English
Use one stdio process and one permitted player per MCP server entry. Set both --instance-id and --instance-root (an absolute private directory). Each named instance owns its lock, optional read-only templates.json and separate Microsoft profile location. Do not combine with --profiles-folder. Check instanceId in get-connection-status. After a crash verify that the process is gone before clearing its stale lock.

Templates are local to one instance. The example above is the startup JSON format. In-memory additions disappear on restart. Preview before running, then pass confirm:true and the latest previewId within 60 seconds. Navigation moves the player. The task ID works with the existing status, cancellation and recovery tools.
