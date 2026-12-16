# DSH Agents

安装后在 DSH Plugins 中只显示一个 `DSH Agents` 插件。发布包内部由显式的子 bundle 组成，子 bundle 的清单、版本、所属包和 patch 相互独立，但由同一个顶层 bundle 一次性加载。

| 子 bundle | 内容 | patch |
|---|---|---|
| `core` | 共享运行时、ACP backend、Agent catalog 与 Agent UI | `subbundles/core/cordis.patch.yml` |
| `agent-deveco` | DevEco Code Agent 定义、模式与 provider id | `subbundles/agent-deveco/cordis.patch.yml` |

子 bundle 索引在 `subbundles.json`，每个子 bundle 的元数据在 `subbundles/<id>/bundle.json`。顶层 `package.json` 的 `dsh.bundle.patch` 按顺序引用各子 bundle 的 patch。DSH Plugins 会把所有子 bundle 的插件行显示在同一个插件卡片下，但不会单独显示子 bundle 分组，也不提供子 bundle 级的安装、卸载或启停。

## 安装

1. 在 DSH **Plugins → Add plugin** 中添加本 bundle 目录并启用。
2. 如果之前安装过独立的 `dsh-agent-deveco-bundle`，请先移除或禁用它，避免和本包中的 `agent-deveco` 子 bundle 重复。
3. 完整重启 DSH。

DevEco Code CLI 只在实际使用 DevEco Agent 时才启动，但需要本机已安装并登录 `deveco` CLI。

## 从安装到开始使用

1. 安装并启用本 bundle 后，完整退出并重启 DSH。
2. 打开 **Settings → Agents**；页面顶部显示“开始使用”四步引导。
3. 在任一可用 Agent（例如 `DevEco Code`）上点击 **Test connection**，确认返回模式和模型；失败可以重试或取消，Host 默认 30 秒超时。
4. 点击引导中的 **New chat / 新建会话**，在 composer 选择 Agent、Mode、Model，发送一条消息；收到第一条回复即完成初始化。
5. 引导可收起，并通过 **Quick start / 快速开始** 重新打开。若只刷新了客户端而 Host 尚未加载，页面会提示完整退出并重启 DSH。

## 能力

- 在 composer 提供 Agent / Mode / Model 选择；
- Agent 包提供的默认定义首次加载时种入本地 `customAgents` 定义表，之后与本地添加的 ACP Agent 完全同权，统一显示在同一个列表；
- DSH session 与外部 ACP session 的绑定持久化在 `storageDomain`；完整重启 DSH、runtime 重建或 ACP `session/close` 后，继续原会话时会尝试 `session/resume`（回退 `session/load`）恢复上下文；恢复失败会给出可读错误，明确失效的绑定清理后下一条消息新建外部会话；
- Settings → Agents 可添加、测试、编辑、删除所有 Agent；所有 Agent 行支持 Test connection、Edit 和 Remove，已修改的包默认 Agent 还支持 **Reset to default / 恢复默认**；
- 编辑表单可修改非敏感环境变量（每行 `NAME=value`）和系统 shell 模式（自动/开启/关闭），Test connection 与保存使用相同配置；
- 编辑 Agent 的名称、描述、默认模式不重启运行时；修改启动命令、参数、cwd、env/shell、模式等运行字段才会重建并提示会话可能中断；
- 删除种入后的 DevEco Code 不会因为 `agent-deveco` 子 bundle 仍安装而自动恢复；工具栏 **Restore package defaults / 恢复包默认 Agent** 可重新添加被删除的包默认 Agent，不覆盖已存在/已编辑的 Agent；
- 没有内置/外部分类和启用开关；
- 当前仅支持 ACP 协议；非敏感环境变量和系统 shell 开关已可编辑，密钥环境变量、图标和自定义 shell 类型尚未提供；请勿把密钥写入环境变量。
