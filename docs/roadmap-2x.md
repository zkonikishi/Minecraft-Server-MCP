# 2.x 使用与验收

## 2.1.1
`get-connection-status` 可返回 lastFailure.kind 和 advice。错误分类只提供排查建议，不代表账号是否有游戏授权。登录成功后清空。微软账号进服未重新验收。

## 2.2.0
`get-capabilities` 的 operationEvidence 描述隔离测试中曾通过的操作，独立于 enabled/disabled，也不能证明服务器当前的权限、插件或内容。断线、协议与注册数据不一致时返回 null。untested 不是失败。未测试的自定义菜单不在支持范围内。

在 26.4 的 ViaVersion 插件或 ViaProxy 隔离入口，实际客户端 26.3 / 777 且具有窗口核对能力时，支持原先限定 26.4 的四个村民与附魔工具。已验证报价、单次交易、拒绝重复确认、附魔预览取消返还和附魔后物品核对。附魔预览会移动物品。沿用 [26.4 的操作流程](gameplay-26.4.md)。发生窗口替换、余额不一致或超时，应先检查背包，不自动重做。

`--connection-mode via-plugin --version via-auto --backend-version 26.4` 使用转译插件，代理则改为 via-proxy 并填写代理端口。运行时不自动安装插件。
