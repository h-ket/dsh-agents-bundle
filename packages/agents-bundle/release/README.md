# DSH Agents — v0.2.0-alpha.2（实验性开发检查点）

安装后在 DSH Plugins 中只显示一个 `DSH Agents` 插件。发布包由 `core` 与 `agent-deveco` 两个显式子 bundle 组成；子 bundle 的清单、版本、所属包和 patch 相互独立，但由同一个顶层 bundle 一次性加载。

> **状态：实验性 alpha，非稳定版。** 真实用户需求、独立任务泛化和稳定净收益尚未证明；不要用于生产或写入任务。R1 只读路由/执行器默认关闭。

| 子 bundle | 内容 | patch |
|---|---|---|
| `core` | 共享运行时、Agent catalog、ACP backend、Agent UI，以及实验性 `dsh-agent-delegation`（R1 只读路由/执行器与两个 worker preset） | `subbundles/core/cordis.patch.yml` |
| `agent-deveco` | DevEco Code Agent 定义、模式与 provider id | `subbundles/agent-deveco/cordis.patch.yml` |

子 bundle 索引在 `subbundles.json`，每个子 bundle 的元数据在 `subbundles/<id>/bundle.json`。顶层 `package.json` 的 `dsh.bundle.patch` 按顺序引用各子 bundle 的 patch。DSH Plugins 在同一插件卡片下显示所有行，不提供子 bundle 级安装/启停。

## 安装

1. 在 DSH **Plugins → Add plugin** 中添加本 bundle 目录并启用。要求 DSH `>=0.3.0-rc.4 <0.4.0-0`、Node.js `>=24`。
2. 如果之前安装过独立的 `dsh-agent-deveco-bundle`，请先移除或禁用它，避免重复。
3. 完整重启 DSH。

DevEco Code CLI 只在实际使用 DevEco Agent 时启动，需要本机已安装并登录 `deveco` CLI。

## 已提供能力

- composer 的 Agent / Mode / Model 选择；Agent 包默认定义一次性种入 `customAgents`，之后与本地添加的 ACP Agent 同权，可在 **Settings → Agents** 管理、Test connection、Edit、Remove 或恢复包默认。
- DSH 会话与外部 ACP 会话绑定持久化，重启/重建/断开后尝试 `session/resume`（回退 `session/load`）；可选 `session/list` 只用于确认失效绑定，列表失败保留绑定。非敏感环境变量和系统 shell 模式可编辑；密钥通过 `launch.secretEnv` 的 `NAME=CREDENTIAL_REF` 引用，profile 只保存引用名，不保存密钥值。
- 可选的按会话只读 DSH capability bridge：`toolBridge: 'skills'`（只读 skills MCP）或 `'context'`（额外提供 `goal_get` / `dsh_goal_get`），默认关闭；只绑定回环地址、每会话随机 token，释放/卸载时关闭。
- 实验性 R1 `dsh-agent-delegation`（默认关闭，需显式配置）：
  - `delegate_review`：有界只读外部审查，要求 `snapshotRoot`/`allowedPaths`、外部 one-shot provider；对 findings 严格 JSON、字段长度、路径与行号做宿主校验，并比较前后快照指纹。
  - `choose_workflow_route`（`enableRouteAdvisor: true`）：只给只读路由建议，不执行。
  - `execute_readonly_route`（`enableReadonlyExecution: true`）：执行一个只读任务。本地目标必须使用 DSH continuable provider 且支持 `agentPreset`/`agentOptions`，并挂 `agents-readonly-review`（仅 `read/glob/grep`）或 `agents-spec-consistency`（无工具），由 `ctx.tools.restrict` 按预设限制继承工具；外部目标必须是外部 one-shot provider，必须配置快照；代码审查类返回严格 JSON findings 的宿主校验结果。
  - 外部 ACP 执行前必须显式配置 `acknowledgeExternalPermissionPrerequisite: true`，承认外部 provider 必须设为原生 `permission: reject` 且使用一次性只读快照；未确认时 `delegate_review` 与外部路线在激活前以 `DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED` 拒绝。该确认只是部署声明，不是插件已验证或强制权限；trace 同时记录 `permissionPolicy` 与 `permissionAcknowledgement`。
  - 轨迹包含 `traceId`、childId/cwd、前后快照 hash、状态、阶段、耗时、输出长度/stopReason；失败、拒绝和中止也有统一形状（中止附在错误对象上），不提供独立持久 trace 存储，usage 目前为未暴露（`null`）。
  - 执行器有界：`timeoutMs` 默认 300,000、最大 1,200,000 ms；prompt 最大 65,536 字符；`maxConcurrentExecutions` 默认 2、最大 16；出站高置信度密钥模式会被拒绝，诊断文本会脱敏。

## 明确边界

- 仅只读：不实现写入/shell/命令执行、Goal 修改、通用工具桥、原生工具卡/计划投影或自动审批；外部 ACP 的原生工具由部署方配置的权限模式决定，本插件无法验证或强制其 `reject`，必须在一次性只读快照上使用；快照内容哈希也不能证明范围外写入或命令/网络副作用没有发生。
- R1 证据来自合成任务的隔离真实 smoke 与固定单主 Agent 配对（routed 未显示质量/成本优势）。独立任务泛化、真实用户采用、美元成本和稳定净收益均未验证；不进入 R2、不宣称稳定版。
- 当前只实现 ACP 外部协议；DevEco Code 的模型目录依赖其 ACP `configOptions.model`。Skills/Goal/规格和审查上下文会进入所选模型上下文（可能是云端模型）。
