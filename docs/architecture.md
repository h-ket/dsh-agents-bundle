# DSH Agents architecture

## 目标

DSH 成为 Agent 宿主与编排层。用户选择某个 Agent 模式后，获得该 Agent 的真实运行时体验，而不是用 persona 和几个工具去“模仿”它。这个 Agent 同时应当可用于：

1. 作为当前会话的运行时；
2. 作为子代理的运行时；
3. 作为 Agent Team 的成员（在能力允许时）。

DevEco Code（`deveco acp`）是第一个案例，不是唯一案例。

## v0.1 定位

v0.1 是上述通用目标的**单例实现**：只实现 DevEco Code 一个专用 Agent，DSH Native 作为原生对照分支保留。

- 核心契约、ACP 适配和 LLM 桥接是 Agent 无关的；
- DevEco 专用知识集中在 `dsh-agent-deveco`；
- `dsh-agent-mode` 是 **DevEco-aware 的 composer UI 覆盖**，不是通用 Agent Mode 注册表。它硬编码了 `deveco-` provider 约定和 DevEco 模式展示，通用化留给后续版本。

## 分层

### 1. DSH 核心（不归本项目修改）

负责会话、审批、子代理、团队、预设、UI 和持久化。项目通过插件、Cordis 服务和 DSH 的扩展点接入。

### 2. 核心运行时层

- `dsh-agent-runtime`
  - `ctx.agentRuntimes` 服务；
  - `AgentRuntime` 契约与 `RuntimeEvent`；
  - 能力（capability）声明与 A/B/C 分级；
  - 注册、查找、健康检查、生命周期。
- `dsh-runtime-acp`
  - 按协议适配，不绑定 DevEco；
  - 当前实现：stdio 和进程内两种 transport、ACP initialize、session/new、prompt、session/update 翻译、session/set_mode、session/cancel、session/request_permission 权限桥、configOptions 模型列表与思考档位（`thought_level`）及 session/set_config_option；
  - 尚未实现：session/load 恢复、工具桥、团队/子代理桥。

### 3. 专用 Agent 层

- `dsh-agent-deveco`
  - 做 DevEco 特有的集成：命令、参数、环境、平台 shell 默认值、能力声明、品牌信息；
  - 将 DevEco 的四个 ACP mode 映射为 `deveco-*` provider 路由，发布 DevEco 模型目录；v0.1 的 UI 覆盖在独立的 `dsh-agent-mode` 中，但该 UI 仍带有 DevEco 约定；
  - 通过 `dsh-agent-runtime` 的注册表注册一个 `AcpAgentRuntime`；
  - 默认 `deveco acp`，Windows 下默认用 shell 以支持 npm 的 `deveco.cmd` shim；
  - CLI 延迟启动：加载插件本身不要求 DevEco 已安装。

### 4. 能力包层

- `dsh-pack-harmonyos`（占位）
  - 目标：DevEco CLI MCP 工具、HarmonyOS Skills、ArkTS 检查、ArkUI/HiLog 面板；
  - 与具体运行时解耦：原生 DSH 预设和外部 DevEco Code 都可以使用；
  - 这是深度所在，不应绑定在 `dsh-agent-deveco` 里。

### 5. 客户端 Agent Mode 覆盖（v0.1 单例）

- `dsh-agent-mode`
  - client-only；不替换 DSH 文件，而是以更低 priority 覆盖 composer 的 preset/model 单元；
  - 提供 Agent（DSH / DevEco Code）、Mode、Model 三级选择；Model 菜单模仿原生两级格式（Model / Effort 子菜单）；
  - 支持 Provider 分组、模型名去 Provider 前缀、思考档位、同一会话的选择记忆，以及按 Model → Mode → Agent 顺序的 icon-only 收缩；
  - 插件卸载后原生控件恢复；
  - **边界**：通过 `deveco-` 前缀识别 DevEco，是 DevEco-aware UI，不是通用 Agent Mode 注册表。

### 6. 安装入口

- `dsh-agents-bundle`
  - DSH bundle patch 插入 `dsh-agent-runtime`、`dsh-agent-deveco` 和 `dsh-agent-mode`；
  - 依赖声明在包自己的 `dependencies` 中；
  - 不包含业务逻辑。

### 7. DSH LLM provider 桥

- `dsh-runtime-llm`
  - `AgentRuntimeLlmAdapter extends LlmAdapter`，把一个 `AgentRuntime` 暴露成一个或多个 DSH provider 路由；
  - 每个路由可以固定一个 runtime mode 和一套模型目录；所有路由共享同一个 DSH session → runtime session 映射；
  - 只发送最新一条 `source.kind === 'user'` 的用户消息；把 `text/delta` / `thought/delta` 翻译为 DSH 的 text/reasoning 块；
  - 同一 DSH 会话切换路由时调用 runtime `setMode`，切换模型/思考档位时调用 runtime `selectModel`，保留同一个 runtime 会话；
  - `resolveModel` 报告 context window 与 reasoning 档位：默认 context window 1,000,000，供 DSH 的模型切换压缩计算容量；外部 Agent 自己管理长上下文（DevEco 的 OpenCode 调度包含 `compaction.auto`），DSH 不转发历史；
  - 权限请求通过可注入的 `resolvePermission` 回调回答；默认无回调时选择 reject 选项（fail closed）；
  - 辅助模型请求（`options.purpose !== undefined`）直接拒绝；
  - `prepareModels(provider)` 可以惰性探测并替换某个路由的模型目录；`runtimeModelId: null` 表示不覆盖 runtime 当前模型。

`dsh-agent-deveco` 在注册运行时后构造 adapter，并向 DSH 的 `ctx.llm` 注册四个 provider 路由：`<runtimeId>-build`、`-ask`、`-goal`、`-plan`。每个路由固定对应的 ACP mode，并发布 DevEco 的模型列表（来自 ACP `configOptions.model`，探测失败时只有 `Current DevEco model` 兜底）。ACP 权限请求桥接到 DSH 的 `ctx.approval.request`；拿不到 live agent、审批服务或审批异常时回退为拒绝。

## 运行时契约（当前）

`AgentRuntime` 核心方法：

```ts
interface AgentRuntime {
  readonly descriptor: RuntimeDescriptor
  health(): Promise<RuntimeHealth>
  createSession(options: RuntimeSessionOptions): Promise<RuntimeSession>
  resumeSession?(sessionId: string, options?: Partial<RuntimeSessionOptions>): Promise<RuntimeSession>
  prompt(sessionId: string, input: RuntimePromptInput, options?: RuntimePromptOptions): AsyncIterable<RuntimeEvent>
  cancel(sessionId: string): Promise<void>
  close(sessionId: string): Promise<void>
  setMode?(sessionId: string, modeId: string): Promise<void>
  selectModel?(sessionId: string, modelId: string, reasoningEffort?: string): Promise<void>
  respondPermission?(sessionId: string, requestId: string, optionId: string): Promise<void>
  dispose?(): Promise<void>
}
```

`RuntimeEvent` 是协议无关的事件，包含 turn/start、text/delta、thought/delta、tool/start、tool/update、plan、permission/request、mode/changed、session/update、turn/end、error。

能力声明与分级：

- A：`session` + `resume` + `approvalBridge` + `toolBridge` + `subagents` + `teams`
- B：`session` + `resume` + `approvalBridge`
- C：其余（当前 ACP 适配器是 C，因为尚未实现 resume/toolBridge/subagents/teams）

ACP 适配器目前声明 `session`、`modes`、`modelCatalog`、`approvalBridge`。

注意：经 `dsh-runtime-llm` 暴露为 LLM provider 后，DSH 子代理可以把该 provider/model 当作模型使用，每个子代理会得到独立的 ACP 会话；这与运行时契约里的 `subagents` 能力不是同一个概念。ACP 运行时自身仍是 C 级，团队工具桥和运行时内子代理能力仍待实现。

## ACP 适配器实现要点

- `StdioAcpTransport` 使用 `@agentclientprotocol/sdk` 的 `ndJsonStream`，通过子进程 stdin/stdout 交换 JSON-RPC；stderr 尾部保留用于诊断。
- `InProcessAcpTransport` 连接 SDK 的 `AgentApp`，使测试不需要启动子进程，适配器协议逻辑得到完整覆盖。
- 每个 ACP 会话有独立的事件队列；ActiveSession 的更新和权限请求统一进入队列。
- `prompt()` 必须在发送请求后才 yield `turn/start`，否则外部在收到 `turn/start` 后立即 `cancel()` 会产生竞态（“取消先于 prompt”）。
- 权限请求通过 ACP 的 `session/request_permission` 进入 DSH 侧事件；调用方必须用 `respondPermission()` 回应，否则外部 Agent 会等待。
- `session/new` 返回的 `configOptions` 中 `category: "model"` 的 select 选项被映射为 runtime 模型目录；`selectModel` 调用 `session/set_config_option`。
- 当前不启动真实 `deveco` 进程的测试；真实 CLI 兼容性（握手、模式列表、权限、模型、恢复）仍需冒烟验证。

## 真实 DevEco ACP 探测（2026-12-15）

本机 DevEco Code CLI：`0.3.0-stable`，`deveco acp` 存在。

在命令沙箱内，Node 的 `child_process.spawn`（即使只做 ACP 握手）得到 `spawn EPERM`，所以暂时不能用 `scripts/smoke-deveco.mjs` 验证我们的 Node 适配器。用 PowerShell 启动 `deveco acp` 并重定向 `XDG_DATA_HOME`/`XDG_STATE_HOME` 到可写目录后，手动发送两条 ACP 消息得到：

- `initialize` 成功响应：`protocolVersion: 1`；`agentInfo` 为 `DevEco Code 0.3.0-stable`；`agentCapabilities` 包含 `loadSession: true`、`mcpCapabilities.http/sse`、`sessionCapabilities` 的 `close/fork/list/resume`；`authMethods` 为 `opencode-login`。
- `session/new` 成功响应：返回 `sessionId`；`modes.availableModes` 为 `build`、`ask`、`goal`、`plan`，`currentModeId: build`；`configOptions` 含 `model` 与 `mode`，其中 `model` 当前值为 `unknown/unknown` 且 `options` 为空。注意这次探测把数据目录重定向到了临时目录，不能代表已登录用户真实的模型列表。

这说明 DevEco Code 的 ACP 基本协议和模式目录与当前适配器匹配；`session/prompt`、认证后模型选择、权限请求和恢复尚未经真实 CLI 验证。

## 待补的关键产品层

DSH 当前的 preset 是原生插件组合，外部运行时目前更自然的落点是模型/provider 选择。要做到“选择模式 = 选择 DevEco Code 本体”，需要以下之一：

1. DSH 核心把“运行时”纳入 mode/preset 的一等概念；
2. 一个 mode/agent 适配层，将选中模式绑定到外部运行时的 provider 路由；
3. 在 DSH 的 LLM/驱动 seam 上注册外部运行时的适配器（社区已有实践），再由模式选择路由。

当前里程碑先采用第 3 条作为后端：`dsh-runtime-llm` 在 DSH 的 LLM seam 上注册 provider，`dsh-agent-deveco` 把 DevEco 的四个 Agent 模式分别注册成路由，并从 DevEco 自己的 `configOptions` 取模型目录。这样现有的子代理/团队工具可以按 provider/model 选择 DevEco 的某个 Agent，同时不修改 DSH 核心。

理想的顶层 **Agent Mode** 是 Agent（DSH Native/DevEco Code/…）→ Mode（DSH Native 下是 DSH preset；DevEco 下是 Build/Ask/Goal/Plan）→ Model（各自运行时的模型目录）。

当前原型新增了 `dsh-agent-mode` client plugin：它在 composer 的 `conversation.input.left` 里追加一个控件，第一项把 DSH preset（DSH 组）和四个 `deveco-*` 路由（DevEco Code 组）放在同一个选择器里，第二项显示当前 Agent/Mode 范围内的模型。它复用 `remote.agentPresets` 和 `ctx.modelDirectories`，不新增 Host 状态，也不覆盖内置控件。限制是：追加式界面与内置 preset/model 选择器并存；DevEco 通过 `deveco-` 前缀识别；没有 Agent Mode 注册表、没有客户端本地化，DSH Native 的模型列表也还没有被过滤。

## 可逆性约束

- 插件只通过注册表/事件/Disposable 扩展 DSH；不修改 DSH 安装文件、内置预设或默认模型。
- 插件卸载或禁用时必须移除自己注册的 runtime、provider 路由和监听，并关闭外部进程/会话。
- 新功能必须可关闭或按 Agent 选择启用；不全局拦截 `llm/stream`，不覆盖自带 preset ID。
- 测试用一个预先存在的 `native` provider 作哨兵：插件卸载后它必须仍在，且插件的路由必须全部消失。
- 外部路由移除后，曾绑定这些路由的会话需要重新选择模型；这是 provider 生命周期，不影响 DSH 原生会话。

## 下一步顺序

1. 更新本地 bundle 并在真实 DSH 里验证四个 `deveco-*` 路由、DevEco 模型目录探测、子代理按 provider/model 选择 DevEco Plan/Build、DSH 审批，以及 `dsh-agent-mode` 控件能否加载和操作。
2. 把 Agent Mode 从追加式原型升级为正式顶层选择器：新增 Host 注册表（Agent/Mode/Model 元数据）、替换或整合内置 preset/model 选择器、过滤 DSH Native 的模型列表，并按运行时 id 泛化识别。
3. 补 `session/load` 恢复、历史交接、子代理预设/Agent Teams 工具桥。
4. 实现 HarmonyOS 能力包的 MCP/Skills/检查工具，并验证原生模式和外部模式共用。
5. 处理 icon/详情页等显示元数据。
