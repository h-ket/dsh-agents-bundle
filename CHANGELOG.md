# Changelog

## [0.1.0] - 2026-12-15

首个版本。它是“多 Agent 可插拔 DSH 宿主”通用目标的**单例实现**：唯一接入的专用 Agent 为 DevEco Code，DSH Native 作为原生对照分支保留。

### 新增

- `dsh-agent-runtime`：AgentRuntime 契约、`ctx.agentRuntimes` 注册表、能力分级和 Mock runtime。
- `dsh-runtime-acp`：基于 `@agentclientprotocol/sdk` 的 ACP 客户端适配器（stdio 与进程内 transport），支持会话、流式文本/思考、工具/计划事件、模式、模型配置、思考档位（`thought_level`/`effort`）、权限桥和取消。
- `dsh-runtime-llm`：把 runtime 暴露为 DSH LLM provider 路由；多路由共享 runtime session；处理模型/思考档位切换、上下文容量和 fail-closed 权限；拒绝辅助模型请求。
- `dsh-agent-deveco`：DevEco Code 专用集成，注册 `deveco` ACP runtime 和 `deveco-build` / `deveco-ask` / `deveco-goal` / `deveco-plan` 四个 provider 路由；从 ACP 模型配置发现 DevEco 模型，并保留 Provider/推理档位元数据；CLI 延迟启动。
- `dsh-agent-mode`：DevEco-aware 的 composer UI 覆盖层。可逆覆盖 preset/model 单元，提供 Agent / Mode / Model 三级选择、原生风格两级 Model 菜单（Model / Effort）、Provider 分组、模型名去 Provider 前缀、思考档位、同会话选择记忆，以及按 Model → Mode → Agent 顺序的 icon-only 收缩。
- 本地安装入口 `dsh-agents-bundle` 和 staging 脚本；staging 产物自带内部包、node_modules 与 ACP SDK。
- 自动化验证、架构文档、验收清单和真实 DevEco 联调记录。

### 架构边界

- 核心契约、ACP 协议适配和 DSH LLM 桥接不引用 DevEco。
- DevEco 的 CLI、模式、provider 路由、模型发现和审批集中在 `dsh-agent-deveco`。
- `dsh-agent-mode` 是 v0.1 的 DevEco-aware UI 覆盖，不是通用 Agent Mode 注册表；通用化留给后续版本。
- `dsh-pack-harmonyos` 是占位能力包，尚未接入 bundle。

### 已验证

- 自动化：`node scripts/workspace.mjs verify`，29 个测试通过；不启动真实 DevEco CLI。
- 本地 staged bundle 可解析全部内部包与 ACP SDK。
- 本机 DSH + DevEco Code 的 UI 入口、模型/模式/思考档位选择、审批和可逆覆盖做过手工联调。
- DevEco Code 的 ACP `effort`/`thought_level` 档位、Provider 分组、模型切换压缩错误和长上下文行为已按本机 CLI/运行日志核对。

### 已知限制

- 尚未实现 `session/load` 恢复、DSH 工具桥、Agent Teams 工具桥和外部 Agent 工具卡投影。
- DSH 的辅助模型调用（标题、压缩、审查等）被 adapter 拒绝；外部 Agent 的对话上下文由自己管理。DSH 侧默认声明 1,000,000 token 的 context window 以避免模型切换触发对未转发历史的压缩；超过该容量的模型切换仍可能失败。
- `dsh-agent-mode` 依赖 composer slot 覆盖，DSH 升级后若 slot/unit 名称或结构变化需要适配；它仍硬编码 `deveco-` 前缀，自定义 runtimeId 尚未被 UI 识别。
- 自定义 Model 菜单没有原生搜索；新会话使用 DSH 当前默认模型，未做跨会话的用户偏好持久化。
- Agent 锁定目前只作用于 UI，其他模型选择入口仍可能绕过。
- DevEco 的推理档位来自初始模型发现；目前未对每个 DevEco 模型逐项探测 variants。
- 界面文案尚未完整本地化。

### 安装

```sh
node scripts/workspace.mjs build
node scripts/stage-local-bundle.mjs
```

在 DSH 的 Plugins 中添加本地目录 `dist/local/dsh-agents-bundle`，并完整重启 DSH。
