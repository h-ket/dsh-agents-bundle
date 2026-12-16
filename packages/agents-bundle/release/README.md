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

## 能力

- 在 composer 提供 Agent / Mode / Model 选择；
- Agent 包提供的 Agent 与本地添加的 ACP Agent 统一显示在同一个列表；
- Settings → Agents 可添加、测试、编辑、删除本地 ACP Agent；
- 没有内置/外部分类和启用开关；
- 当前仅支持 ACP 协议；环境变量、密钥、图标和 shell 尚未在 Agent 管理页提供编辑。
