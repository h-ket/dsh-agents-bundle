# DSH Agents architecture

> **Fork 后状态（2026-12-24 校订）：v0.1.x 实现架构的历史记录。** 下文“目标”、分层、v0.1.7 状态描述、旧“下一步顺序”和“生态参照”保留当时的技术事实与判断，但不再自动代表本 fork 的后续目标。当前方向为**统一主体下的 Agent 执行与治理机制**（2026-12-24 v0.2，[方向基线](direction.md)）；不同目的/任务下的效率策略与度量归独立 `dsh-workflow-bundle` 草案，未实现。R1 路由设计见 [workflow-routing](design/workflow-routing.md)，当前 alpha.3 已冻结并收敛；当前版本为 `0.2.0-alpha.2` 实验性开发检查点（v0.1.7 是前一内部检查点，不是稳定发布）。`runtime-llm` 等单 Agent 资产保留为基线，旧“更多原生工具卡/团队桥”不是当前主线；历史实现状态以源码、测试与 [v0.1.7 验收清单](acceptance-checklist.md)为准。

## 目标

DSH 成为 Agent 宿主与编排层。用户选择某个 Agent 模式后，获得该 Agent 的真实运行时体验，而不是用 persona 和几个工具去“模仿”它。这个 Agent 同时应当可用于：

1. 作为当前会话的运行时；
2. 作为子代理的运行时；
3. 作为 Agent Team 的成员（在能力允许时）。

DevEco Code（`deveco acp`）是第一个案例，不是唯一案例。

## v0.1.7 单 Agent 能力收束

v0.1.7 是内部开发检查点，也是单 Agent 功能收束点；v0.1.8 只做封版、体验清理与真实验收。

- **只读上下文桥**：`toolBridge` 支持 `off` / `skills` / `context`。`context` 在 skills 工具之外通过 `ctx.goals.get(agent)` 暴露只读 `goal_get`（id/revision/objective/phase/activation/rounds/blockedReason/updatedAt），不提供 Goal 写入。`startDshReadOnlyBridge` 为通用入口，`startDshSkillsBridge` 保持兼容；UI 三档选项、draft/指纹/locale parity 全部接通。
- **凭据环境引用**：`launch.secretEnv` 以目标变量名 → DSH 凭据引用名保存；AgentDefinition/AgentView/配置/指纹只含引用名，`AgentBackendContext.resolveSecretEnv` 通过 `ctx.credentials.resolve` 按次解析，错误 fail-closed 且不回显值或原始错误。`StdioAcpTransport.envProvider` 在每次连接/重连 spawn 时异步解析并覆盖基础 env；probe/activate 均接入。
- **会话列表与恢复核对**：`AgentRuntime.listSessions` 可选；ACP 仅在 `sessionCapabilities.list` 为真时调用 `session/list` 并支持游标分页，否则 `CAPABILITY_UNSUPPORTED`。`runtime-llm` resume 非明确失败时若有 `listSessions`，仅在列表确认保存 session 缺失时清理绑定；仍存在/查询失败保留重试。
- **可测生命周期**：`createAcpAgentBackend(runtimeFactory?)` 允许通过真实 `activate/probe` 路径注入 mock runtime；测试覆盖 tool bridge 懒启动、缓存、release 关闭、再开、dispose 全量关闭，及 `context` 模式传递。
- **验证基线**：116 个测试；compat 探针增加 credentials/goals 契约特征；capability smoke 增加 `goal_get`。

## v0.1.6 可信的通用底座（历史）

v0.1.6 是内部开发检查点，不新增多 Agent 控制台或写工具；目标是把 v0.1.5 复审留下的语义和契约做对，并为 v0.2 的深度接入提供可验证基础：

- **输入与释放契约**：runtime-llm 用初始化占位避免并发 stream 双建外部会话；release/dispose 可中断在途初始化，关闭已建 runtime 会话并清理绑定，下一次可重试；runtime 错误码归一到 `RUNTIME_*`；权限 fallback 不把一次性拒绝升级为持久拒绝；runtime-acp 在模型写入前预检 effort，避免半应用状态。
- **M1c**：会话绑定携带最多 128 条 `instructionIds`；恢复后已转发的用户全局指令不重复注入；兜底键使用 SHA-256 摘要。
- **只读 capability bridge**：`dsh-agent-tool-bridge` 的底层为通用只读工具服务器，skills 是第一个 adapter；错误卫生、1 MiB/413 预检、默认 8 并发上限、工具超时、按 requestId 取消、严格协议/会话头校验、只读注册约束、幂等关闭。意外错误只外露泛化文案，内部记日志。
- **可见性对齐**：skills 桥读取已加载 `dsh-tool-skill` consumer 的 `excludedSkills` 并集（fail-closed），镜像 `usable()` 的主机资源亲和过滤；可见性检查覆盖列表与加载；相对资源不桥接，正文流向外部模型上下文已在限制中说明。
- **兼容与冒烟门禁**：devDependencies/lock/类型对齐 DSH `0.3.0-rc.3`；`compat:probe` 校验包版本、DSH/ACP SDK 契约及可读安装目录中的 runtime 特征；`smoke:capabilities` 用真实 ACP SDK 与进程内 Agent 验证会话级技能桥、图片与断连重连。测试基线 **101**。
- **v0.2 ADR**：见 [design/v0.2-native-integration.md](design/v0.2-native-integration.md)。当前仍以 LLM provider seam 交付；v0.2 时间盒预研更深 ACP 原生复用与 Go/No-Go。

## v0.1.5 能力融合：只读 DSH skills MCP 桥（历史）

v0.1.5 是内部开发检查点，不是正式发布。它在 v0.1.4 的输入/指令上下文融合之上，第一次把 DSH 服务能力以会话级 MCP 工具的形式提供给外部 Agent：

- **桥包**：新增 `dsh-agent-tool-bridge`。每个 DSH/ACP 会话启动一个仅绑定 `127.0.0.1` 的 HTTP MCP endpoint，token 位于 `/mcp/<token>`；暴露 `skills_list` 与 `skills_load`（外部模型可见名为 `dsh_skills_list` / `dsh_skills_load`）。协议为手写最小 Streamable HTTP 子集（JSON 响应、通知 202、GET 405、请求体 1 MiB 限制、文本截断上限、重复 initialize 幂等），无外部 MCP SDK 依赖。
- **skills 适配**：`agent-catalog` 的 `startDshSkillsBridge` 通过 `ctx.skills.list/get` 读取技能，沿用 `dsh-tool-skill` 的 agent scope、`ctx.workingDirectory.ensure/host` 规则，仅保留 `invocation.modelInvocable === true` 的 skill；每次 MCP 请求动态解析仍存活的 DSH agent。
- **运行时契约**：`RuntimeSessionOptions` 增加 `mcpServers`（`RuntimeMcpServer`：stdio/http/sse）；`dsh-runtime-acp` 转换并在 `session/new` 与 `session/resume` 中传递；`dsh-runtime-llm` 通过 `resolveMcpServers` 在首次创建/恢复前解析并按 DSH session 缓存会话级桥。修复了 v0.1.4 `resumeSession` 固定发送 `mcpServers: []` 的问题。
- **opt-in 与生命周期**：`AgentDefinition.toolBridge?: 'off' | 'skills'`，缺省关闭；`off` 归一化为未设置。Agent 表单提供选择；`toolBridge` 进入 activation fingerprint，修改即重建 runtime。`acp-backend` 在 `releaseSession` 与 `dispose` 关闭对应 HTTP server；不写 profile/DevEco 配置。
- **真实验证**：DevEco 0.3.0-stable 通过 ACP session/new 支持 stdio 与 HTTP MCP；`session/resume` 重新传入 `mcpServers` 后可重新初始化并调用工具；新桥经 `AcpAgentRuntime` + `AgentRuntimeLlmAdapter` 实测调用 `dsh_skills_list` / `dsh_skills_load`，返回 skill 规则结果。
- **边界**：只读 skills；不暴露通用 DSH 工具执行/写入/命令/subagent/team/goal，不做工具卡投影与历史交接；未桥接 skill 相对资源文件；DevEco MCP 工具调用不触发 ACP 权限请求，因此安全边界依赖只读范围与每会话 token。consumer `excludedSkills`/`usable()`、M1c/M2/H4/M5 已在 v0.1.6 补齐；M1a（过期会话绑定惰性清理）与 M1b（storageDomain 缺失保存告警）已在 v0.1.5 补齐。
- **复审后可靠性修正**：runtime-acp 单一错误来源 + pump 自愈 + 轮级活动/排空/draining，连接死亡后自动 detach/重连/resume 并恢复 mcpServers；`mcpServers` 按 `mcpCapabilities` 过滤；桥有运行期 server error 监听、UTF-16 安全截断与 snapshot 不完整告警；catalog 配置写串行且基于 edit current；UI slot 注册统一隔离失败；staging 校验源/产物新鲜度；文档陈旧断言已清理。

## v0.1.4 能力融合

v0.1.4 是内部开发检查点，不是正式发布。它继续 v0.1.x 的单 Agent（DevEco Code）策略，在不污染核心 bundle 的前提下把两种实质能力接入外部 Agent：

- **图片输入**：`RuntimePromptInput.parts` 增加文本/图片 part；`runtime-llm` 从最新直接用户消息提取保留图片，通过可选的 `resolveImage` 回调读取（catalog 使用 `ctx.attachments.readImage`），probe 表明图片输入会使 DSH 声明 image 模态；`AcpAgentRuntime` 按 ACP `promptCapabilities.image` 发送 `image` content block，不支持时回退为文本占位。DSH 文件附件仍由 DSH 的 `projectFilesToText` 转为只读路径句柄文本。catalog 只在 `ctx.attachments` 可读时注入 resolver；缺失时保持文本模态。
- **用户全局指令上下文**：`runtime-llm` 识别 DSH `agent-instructions` 消息，按结构化 `changes` 范围只转发用户全局段（如 `$DSH_HOME/AGENTS.md`、`.agents/AGENTS.md`），项目级 `AGENTS.md`/`CLAUDE.md` 段不转发——真实 DevEco 探测确认其原生读取项目指令，避免重复注入。无结构化归属的 `form: 'instructions'` 消息按原样转发。按消息 id 每次只发送未转发上下文，新增/更新随下一条提示发送；恢复后新的 adapter 实例重放一次当前上下文；轮次在产生任何 Agent 活动前出错时保持 pending，下一条提示重试。只转发指令上下文，不转发完整 system prompt、工具定义或 skills 目录，以免 DevEco 被引导去调用不存在的 DSH 工具。
- **可逆性**：两项能力都只在本轮请求的内存数据路径中生效，不写 DSH profile、`customAgents` 或 DevEco/OpenCode 配置文件；卸载插件仍通过 `ctx.effect` 清理路由、会话、进程与注册项。
- 真实 DevEco CLI 探测：红色 PNG 得到回复“红色”；`form: 'instructions'` 上下文中的代号得到 `DSH-CTX-51`；不发送 DSH 上下文、仅在有 `AGENTS.md` 的 cwd 下探测时，DevEco 原生加载并回复 `NATIVE-7421`，确认项目级指令需去重。
- 审查修正（多模型审查，执行模型 DeepSeek V4.1 Flash 1214）：项目级指令过滤；预输出传输错误不提交上下文 id；attachments 不可用时不注入图片 resolver；补齐 locale 键 parity 测试。测试基线 67。
- 复审修正（hy4-flash 复审，执行模型 DeepSeek V4.1 Flash 1214）：权限桥 `allowed-once` 仅映射 `allow_once`，拒绝路径只选 `reject_*`，无拒绝选项 fail closed；`respondPermission` 校验 optionId；不把 ACP `callId` 传入 DSH approval；`toolName` 保持 `name` 优先且 `title` 仅在不同于工具名时作为 `reason`；runtime-acp README 标注工具调用为部分字段翻译。测试基线 71。

## v0.1.3 定位

v0.1.3 在 v0.1.2 的统一 catalog 和 Settings 页面上补齐长期使用缺口：

- DSH session → 外部 runtime session 的绑定持久化到 `ctx.storageDomain`；Host 重启、runtime 重建或 ACP `session/close` 后优先 `session/resume`，不支持时回退 `session/load`；
- Settings 表单可编辑非敏感环境变量与系统 shell 模式，Test connection 和保存共用同一份启动配置；
- 已修改的包默认 Agent 可原位 Reset to default；被删除的包默认 Agent 继续由工具栏 Restore package defaults 补回。

本版本不包含密钥环境变量；DSH `ctx.credentials` 的能力已确认（`credentialRef` 与按 `<scope>/<id>` 存储的 `api-key.env` 记录），后续版本接入。

### DSH 0.3.0-rc.3 兼容性确认（2026-12-17）

- 运行版本：DSH `0.3.0-rc.3`（从 `0.3.0-rc.2` 更新）。`engines.dsh` 的 `>=0.3.0-rc.1 <0.4.0-0` 已接受 rc.3；DSH 在存在 `engines.dsh` 时忽略 DSH peerDependencies，因此包内 pinned rc.2 peer 不构成拒绝。
- `dsh-agents-bundle` 0.1.3 在运行 profile 中为 enabled/installed，`agent-runtime`、`agent-catalog`、`agent-mode`、`agent-deveco` 行均为 active。
- 客户端 slot 检查：`settings.section` 的 `agents`（order 25）、`conversation.input.right` 的 `agent-mode`（order 10）、`conversation.input.model` 的 priority -1 覆盖均 active；preset/header/hero 的隐藏覆盖也存在。
- rc.2→rc.3 的 4 项升级说明涉及 Chat 预设工具、`computer-use` skill、CUA 默认启用和 CUA 原生构建清理，均不触及本插件的 LLM adapter、ACP runtime、Settings/composer slots、configEditor 或 storageDomain 接口。
- 重复运行 `node scripts/workspace.mjs verify` 为 57 个测试通过（工作区 devDependencies 仍按 rc.2 安装，实时 rc.3 检查覆盖插件加载与 slot 注册）。

## v0.1.2 定位

v0.1.2 把“Agent 如何接入”抽成通用 catalog：Agent 定义是数据，协议由 backend 实现，DSH provider 路由由核心生成。DevEco Code 是第一个按独立 bundle 开发的专用 Agent；发布时由 staging 把开发 bundle 组合为一个顶层 bundle，并保留显式的 `core` / `agent-deveco` 子 bundle 分界。Agent 管理没有内置/外部分类，也没有启用/禁用状态；v0.1.2 补齐初始化引导、全量 Agent 测试连接、包默认定义种入和元数据编辑生命周期。

- 核心契约、ACP 适配、Agent catalog 和 LLM 桥接不引用 DevEco；
- `dsh-agent-deveco` 只贡献 DevEco 名称、命令、模式与 provider id 数据；开发期经独立 bundle 加载，发布期成为 `agent-deveco` 子 bundle；
- `dsh-agent-mode` 是通用客户端 UI，从 Host catalog 读取 Agent/Mode，并新增 Settings Agents 管理页；
- Agent 目前通过 ACP backend 接入，定义保存在 profile 的 `customAgents` 配置中；Agent 包提供的默认定义只种入一次，之后和手动添加的 Agent 在同一个列表中同权管理。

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
- 已实现 `session/resume` 与 `session/load` 回退；尚未实现通用写入/执行工具桥、团队/子代理桥（v0.1.7 的只读 capability bridge 由 catalog/tool-bridge 提供，支持 skills 与 context 模式，默认关闭）。

### 3. Agent catalog 核心

- `dsh-agent-catalog`
  - Host 服务 `ctx.agentCatalog`（Cordis Service）；不引用 DevEco；
  - 定义 `AgentDefinition`：id、名称、协议、启动命令/参数/环境、模式、provider id、上下文容量、是否探测模型等；
  - 定义 `AgentBackend` 接口（`probe` / `activate`）并提供 ACP 实现：通过 `dsh-runtime-acp` 创建 `AcpAgentRuntime`，通过 `dsh-runtime-llm` 创建共享 adapter；
  - 每个已激活 Agent 注册一个 runtime 和一组模式→provider 路由；同一 Agent 的路由共享一个 DSH session → runtime session 映射；
  - `AcpAgentRuntime.resumeSession()` 优先调用 `session/resume`，Agent 只声明 `loadSession` 时回退 `session/load`；恢复后重新接入 `session/update` 路由并应用请求的 mode/model/effort；`initialize` 显示支持恢复时动态增加 `resume` capability；
  - `AgentSessionBindingStore` 通过可选的 `ctx.storageDomain` 打开插件自有 domain `dsh_agents_sessions`（单文件 layout），持久化 DSH session → `{runtimeId, runtimeSessionId, cwd, fingerprint}`；`dsh-runtime-llm` adapter 在新 runtime 上读取绑定并调用 `resumeSession`，只有 runtime 在连接后声明 `resume` capability 时才保存新绑定；执行 launch fingerprint 由 protocol/command/args/cwd/env/shell/platform 哈希得到，不保存 env 原值；
  - 绑定恢复失败时，adapter 区分临时失败（保留绑定、报错可重试）与明确失效/不支持（删除绑定、报错一次，下一次提示新建外部会话）；storageDomain 缺失或打开失败时绑定存储降级为 no-op，不影响正常会话；
  - Agent 包通过 `registerTemplate()` 贡献默认定义；默认 id 第一次出现时，将定义写入本地 `customAgents` 并记录到 volatile 配置 `seededDefaults`，之后不再自动种入；所有 Agent 都是本地定义，可编辑可删除；配置通过 `configEditor` 写入，变更后按运行相关字段 diff 只重建受影响的 Agent；没有 enabled/disabled 字段；
  - name、description、defaultModeId 只在原地刷新；name 变化通过 `AcpAgentRuntime` 的 `refreshDefinition` 和 LLM adapter 的 `updateRouteDisplay` 刷新 Provider/fallback 显示名，再 `replace` 同一批 LLM provider 路由，不卸载 runtime、不关闭 session；
  - `probe` 和 `save` 的自动探测共享可取消超时（plugin config `probeTimeoutMs`，默认 30000ms）；RPC 区分 `probe-timeout` / `probe-cancelled`；ACP CLI 缺失时返回带命令名的错误；
  - 对外提供 owner-only 的 `/dsh-agents` RPC（Host/Client `connection.rpc`）：
    - `list`：返回所有本地定义（含由包默认值种入的）AgentView（含 `metadata`、错误字段、`canResetToDefault`，无 source/enabled/status）；尚未种入的模板默认值仅作为无配置写入能力时的回退显示；
    - `probe`：临时 ACP 会话读取模式/模型，不写配置；对已有 Agent 的 Test connection 复用同一入口；
    - `save`：校验 launch（含 env/secretEnv 引用/shell）、必要时探测模式、写 `customAgents` 并激活；任何 Agent（包括种子默认值）都可直接编辑；`secretEnv` 只存 DSH 凭据引用名，值在每次启动/重连时由 `ctx.credentials` 解析，缺失/未配置 fail-closed；
    - `remove`：移除任意 Agent；已种入默认值被删除后保留 `seededDefaults` 标记，不会因包仍安装而自动回来；
    - `restoreDefaults`：把缺失的模板默认定义重新写入 `customAgents`（不覆盖仍存在的本地定义），用于恢复被删除的包默认 Agent；
    - `resetDefault`：把指定的已修改包默认 Agent 原位写回当前注册的模板定义（保持 id），并更新 `canResetToDefault`；
  - 该 RPC 是低层 connection RPC，不是 DSH 构建期生成的 `ctx.remote` 命名空间；因此自行检查 `peer.principal.kind === 'owner'`；
  - 审批桥和 DSH session cwd 解析是 DSH 专属胶水，放在核心内，再以回调传给协议 backend；
  - 当前限制：只支持 ACP；Settings 支持非敏感 env、`secretEnv` 凭据引用和 shell 开关，图标编辑尚未支持；只有运行相关字段变化或删除才会中断该 Agent 的现有会话；`agents` 服务可用时加载绑定会惰性清理已删除的 DSH 会话记录，服务不可用时保守保留。

### 4. Agent 包层（开发期独立 bundle / 发布期子 bundle）

- `dsh-agent-deveco`（开发期由 `dsh-agent-deveco-bundle` 加载；发布期合入 `dsh-agents-bundle`）
  - 只贡献 DevEco Code 的定义数据：名称、默认 `deveco acp` 命令、Plan / Build / Ask / Goal 模式和 `deveco-*` provider id；
  - 默认 mode 为 Plan；Windows 下默认 shell 以支持 npm `deveco.cmd` shim；
  - 通过 `ctx.agentCatalog.registerTemplate()` 贡献默认定义；首次加载时种入本地定义，此后模板卸载不会移除已种入的本地 Agent；
  - CLI 延迟启动：加载插件本身不要求 DevEco 已安装。

### 5. 能力包层

- `dsh-pack-harmonyos`（占位）
  - 目标：DevEco CLI MCP 工具、HarmonyOS Skills、ArkTS 检查、ArkUI/HiLog 面板；
  - 与具体运行时解耦：原生 DSH 预设和外部 DevEco Code 都可以使用；
  - 这是深度所在，不应绑定在 `dsh-agent-deveco` 里。

### 6. 通用客户端 Agent UI

- `dsh-agent-mode`
  - client-only；以更低 priority 覆盖 composer 的 preset/model 单元；
  - 通过 `/dsh-agents` RPC 读取 Agent catalog；环境不包含 DevEco 字符串或 `deveco-` 前缀判断；
  - 提供 Agent（DSH Native、已种入的包默认 Agent、本地 Agent）、Mode、Model 三级选择；Model 菜单模仿原生两级格式（Model / Effort 子菜单）；
  - DSH Native 的 Mode 是 DSH presets，外部 Agent 的 Mode 来自 catalog；Provider 归属由 catalog 元数据决定；
  - 支持 Provider 分组、模型名去 Provider 前缀、思考档位、同一会话的选择记忆，以及按 Model → Mode → Agent 顺序的 icon-only 收缩；
  - 通过 `settings.section` 注册 Settings → Agents 页面（id `agents`，order 25）：统一列出所有本地定义（含包默认值种入的 Agent），不显示内置/外部分类，不提供启用开关，也不列出 DSH Native；所有 Agent 都支持添加、编辑、删除；
  - v0.1.2 在页面顶部提供“开始使用”引导：Host 加载状态、可用 Agent、连接测试状态、新建会话入口；Host 未加载时映射为完整重启提示；引导可通过 localStorage 收起/重新打开；
  - 所有 Agent 行都有行级 Test connection、Edit、Remove；存在已修改的包默认定义时额外显示 **Reset to default**；保存前区分元数据编辑与运行相关编辑，并提示后者可能中断会话；删除种子默认值不会自动重建；
  - 编辑表单可编辑名称、描述、命令、参数、cwd、模式、**非敏感环境变量（每行 `NAME=value`）**、**密钥环境变量引用（每行 `NAME=REF`）**、**系统 shell 模式（auto/on/off）** 与 **DSH 只读工具桥三档（off/skills/context）**；env/secretEnv/shell 与命令/参数/cwd 一样会重置发现模式，Test connection 和保存共用同一份配置；密钥只保存引用名，值由 DSH `ctx.credentials` 持有；表单已用 label/aria-describedby 关联；
  - 初始化完成标准是用户在引导的“新建会话”入口打开新会话、选择外部 Agent 并收到第一条回复；
  - 插件卸载后原生控件恢复；
  - Settings 文案使用 `ctx.locale`（zh/en），product RPC 由 Host catalog 提供；UI 只展示和提交定义，不直接写 profile。

### 7. 安装入口与发布组合

- `dsh-agents-bundle`
  - **开发期核心 bundle**：DSH bundle patch 插入 `dsh-agent-runtime`、`dsh-agent-catalog` 和 `dsh-agent-mode`，不含专用 Agent；
  - 依赖声明在包自己的 `dependencies` 中；
  - 不包含业务逻辑。
- `dsh-agent-deveco-bundle`
  - **开发期独立 bundle**：`--split` 时单独安装，patch 只插入 `dsh-agent-deveco`；
  - 依赖核心 bundle 提供的 catalog/runtime 服务；staging 为本地解析附带内部包副本；
  - 默认 release staging 不再输出这个独立安装包，而是把它的 patch 和包合入顶层 bundle。
- **Release 组合**（默认 `node scripts/stage-local-bundle.mjs`）
  - 只输出一个 `dsh-agents-bundle`，Plugins 中只出现一个 `DSH Agents` 卡片；
  - 顶层 `dsh.bundle.patch` 为路径数组，DSH 0.3.0-rc.2 原生支持顺序应用多个 patch（`bundlePatchFiles`）；
  - `subbundles.json` 是组合索引，记录每个子 bundle 的 id、版本、manifest、patch 和所属包；
  - `subbundles/<id>/bundle.json` 保存版本、来源 bundle、patch 和包列表；`subbundles/<id>/cordis.patch.yml` 保存各自的行；
  - 当前 release 固定有 `core` 与 `agent-deveco` 两个子 bundle，所有行在同一个顶层 bundle 下一起加载；
  - 子 bundle 是构建/组合边界，不是 DSH 原生的可选子 bundle：DSH Plugins 不显示分组，也不能单独安装、卸载或启停某个子 bundle。

### 8. DSH LLM provider 桥

- `dsh-runtime-llm`
  - `AgentRuntimeLlmAdapter extends LlmAdapter`，把一个 `AgentRuntime` 暴露成一个或多个 DSH provider 路由；
  - 每个路由可以固定一个 runtime mode 和一套模型目录；所有路由共享同一个 DSH session → runtime session 映射；
  - 只发送最新一条 `source.kind === 'user'` 的用户消息；把 `text/delta` / `thought/delta` 翻译为 DSH 的 text/reasoning 块；
  - 同一 DSH 会话切换路由时调用 runtime `setMode`，切换模型/思考档位时调用 runtime `selectModel`，保留同一个 runtime 会话；
  - `resolveModel` 报告 context window 与 reasoning 档位：默认 context window 1,000,000，供 DSH 的模型切换压缩计算容量；外部 Agent 自己管理长上下文（DevEco 的 OpenCode 调度包含 `compaction.auto`），DSH 不转发历史；
  - 权限请求通过可注入的 `resolvePermission` 回调回答；默认无回调时选择 reject 选项（fail closed）；
  - 辅助模型请求（`options.purpose !== undefined`）直接拒绝；
  - `prepareModels(provider)` 可以惰性探测并替换某个路由的模型目录；`runtimeModelId: null` 表示不覆盖 runtime 当前模型。

`dsh-agent-catalog` 为每个已安装包提供或本地定义激活的 Agent 构造 adapter，并向 DSH 的 `ctx.llm` 注册其模式路由。发布包中的 `agent-deveco` 子 bundle 产生 `<runtimeId>-plan`、`-build`、`-ask`、`-goal` 四个路由；每个路由固定对应的 ACP mode，模型目录来自 ACP `configOptions.model`，探测失败或未发现模型时保留 `Current <Agent> model` 兜底。ACP 权限请求桥接到 DSH 的 `ctx.approval.request`；拿不到 live agent、审批服务或审批异常时回退为拒绝。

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

`RuntimePromptInput` 保留 `text` 兼容字段，并可通过 `parts` 传递有序文本/图片内容；图片 part 为 base64 `data` 与 `mediaType`。只消费 `text` 的旧 runtime 仍可使用文本回退，ACP runtime 则按 parts 发送多模态 ACP prompt。

`RuntimeSessionOptions.mcpServers` 可携带会话级 `RuntimeMcpServer`（stdio/http/sse）；ACP runtime 将其转换为 ACP `McpServer` 并同时用于 `session/new` 与 `session/resume`。`AgentRuntimeLlmAdapter` 的 `resolveMcpServers(dshSessionId)` 在创建或恢复外部会话前解析该列表，v0.1.5 由 catalog 的 skills bridge 提供。

能力声明与分级：

- A：`session` + `resume` + `approvalBridge` + `toolBridge` + `subagents` + `teams`
- B：`session` + `resume` + `approvalBridge`
- C：其余；ACP 适配器连接前是 C，`initialize` 显示 ACP Agent 支持 `session/resume` 或 `loadSession` 时动态加入 `resume`，可达 B 级（仍缺 `toolBridge`/`subagents`/`teams`）

ACP 适配器默认声明 `session`、`modes`、`modelCatalog`、`approvalBridge`；`initialize` 后按 Agent 能力增加 `resume`。

注意：经 `dsh-runtime-llm` 暴露为 LLM provider 后，DSH 子代理可以把该 provider/model 当作模型使用，每个子代理会得到独立的 ACP 会话；这与运行时契约里的 `subagents` 能力不是同一个概念。ACP 运行时自身仍缺少 `toolBridge`/`subagents`/`teams`，团队工具桥和运行时内子代理能力仍待实现。

## ACP 适配器实现要点

- `StdioAcpTransport` 使用 `@agentclientprotocol/sdk` 的 `ndJsonStream`，通过子进程 stdin/stdout 交换 JSON-RPC；stderr 尾部保留用于诊断。
- `InProcessAcpTransport` 连接 SDK 的 `AgentApp`，使测试不需要启动子进程，适配器协议逻辑得到完整覆盖。
- 每个 ACP 会话有独立的事件队列；ActiveSession 的更新和权限请求统一进入队列。
- `prompt()` 必须在发送请求后才 yield `turn/start`，否则外部在收到 `turn/start` 后立即 `cancel()` 会产生竞态（“取消先于 prompt”）。
- `RuntimePromptInput.parts` 被转换为 ACP prompt content blocks；文本与图片保持顺序。只有 `initialize` 的 `promptCapabilities.image: true` 时发送 ACP `image` 块，否则图片 part 替换为可读文本占位；纯文本调用继续发送字符串。
- `session/new` 与 `session/resume` 都发送转换后的 `mcpServers`（stdio env/args、HTTP headers）；resume 不再固定清空该数组，外部会话恢复后 MCP 客户端会重新初始化并重新发现工具。
- 权限请求通过 ACP 的 `session/request_permission` 进入 DSH 侧事件；调用方必须用 `respondPermission()` 回应，否则外部 Agent 会等待。
- `session/new` 返回的 `configOptions` 中 `category: "model"` 的 select 选项被映射为 runtime 模型目录；`selectModel` 调用 `session/set_config_option`。
- `resumeSession()` 优先 `session/resume`，连接后重挂 `session/update` 路由；Agent 仅支持 `loadSession` 时回退 `session/load`。SDK 2.15.0 稳定 builder 没有公开恢复入口，当前使用其与 `buildSession` 相同的会话更新挂接点，并已由进程内测试和真实 DevEco CLI 探测覆盖。
- 自动化测试不启动真实 `deveco` 进程；真实 CLI 兼容性通过手工/授权探测覆盖（见下节），权限与完整工具流程仍需回归。

## 真实 DevEco ACP 探测（2026-12-15 ~ 2026-12-17）

本机 DevEco Code CLI：`0.3.0-stable`，`deveco acp` 存在。

在命令沙箱内，Node 的 `child_process.spawn`（即使只做 ACP 握手）得到 `spawn EPERM`，所以暂时不能用 `scripts/smoke-deveco.mjs` 验证我们的 Node 适配器。用 PowerShell 启动 `deveco acp` 并重定向 `XDG_DATA_HOME`/`XDG_STATE_HOME` 到可写目录后，手动发送两条 ACP 消息得到：

- `initialize` 成功响应：`protocolVersion: 1`；`agentInfo` 为 `DevEco Code 0.3.0-stable`；`agentCapabilities` 包含 `loadSession: true`、`mcpCapabilities.http/sse`、`sessionCapabilities` 的 `close/fork/list/resume`；`authMethods` 为 `opencode-login`。
- `session/new` 成功响应：返回 `sessionId`；`modes.availableModes` 为 `build`、`ask`、`goal`、`plan`，`currentModeId: build`；`configOptions` 含 `model` 与 `mode`，其中 `model` 当前值为 `unknown/unknown` 且 `options` 为空。注意这次探测把数据目录重定向到了临时目录，不能代表已登录用户真实的模型列表。

这说明 DevEco Code 的 ACP 基本协议和模式目录与当前适配器匹配；后续本机 DSH 手工联调验证了 `session/prompt`、模型/思考档位和长对话处理。v0.1.3 又用已登录环境实测：

- `session/load` 与 `session/resume` 跨 CLI 进程调用成功；`session/new` → `session/prompt` → `session/close` → 新进程 `session/resume` 后，追问上一轮内容仍能回答。
- 使用实际 `AcpAgentRuntime` + `AgentRuntimeLlmAdapter` 和进程内 binding 存储，第一条提示建立绑定并记住内容，销毁 runtime 后新实例通过 `resumeSession` 恢复，第二条提示正确回忆内容。
- v0.1.4 实际 `AcpAgentRuntime` + `AgentRuntimeLlmAdapter` 注入 32×32 纯红 PNG 图片 part，DevEco 回复“红色”；随后注入 DSH `form: 'instructions'` 上下文消息，DevEco 按约定回复 `DSH-CTX-51`，验证图片 ACP content block 与指令上下文转发的真实兼容性。
- H1 去重探测：在临时 cwd 放置 `AGENTS.md`，不注入任何 DSH 指令上下文，DevEco 原生加载并回复 `NATIVE-7421`；因此项目级指令不再由 adapter 转发，只保留 DSH 用户全局指令段。
- 权限请求、工具调用和完整的 DSH GUI 会话恢复仍待真实环境回归。

## 产品层选择与 v0.1.2 实现

DSH 的 preset 是原生插件组合，运行时没有进入 preset 一等概念；外部 Agent 仍然通过 LLM provider seam 接入。设计空间有三个候选：

1. DSH 核心把“运行时”纳入 mode/preset 的一等概念；
2. 一个 mode/agent 适配层，将选中模式绑定到外部运行时的 provider 路由；
3. 在 DSH 的 LLM/驱动 seam 上注册外部运行时的适配器（社区已有实践），再由模式选择路由。

v0.1.2 选择第 3 条，并在其上增加通用 catalog、可逆 UI 覆盖和 Settings 管理页：

- `dsh-agent-catalog` 把 AgentDefinition 的模式映射成 provider 路由，模式切换保留同一个 runtime session；因此现有子代理/团队工具仍可按 provider/model 选择某个 Agent 模式；
- `dsh-agent-mode` 通过 `/dsh-agents` RPC 获取 AgentView/ModeView，而不是解析 provider 前缀；它在 Settings 注册 Agents 管理页，用户添加的 ACP Agent 经 catalog 探测后进入同一目录；
- DSH Native 作为客户端合成的内置 AgentView，mode 是 DSH presets；外部 Agent 的 mode 是 catalog provider 路由；
- 该方案不修改 DSH 核心，但依赖 `settings.section` slot、Host/Client connection RPC、`configEditor` 和 cordis volatile config 等扩展点；这些接口比生成的 typed remote 更底层，DSH 升级时需要回归。

## 可逆性约束

- 插件只通过注册表/事件/Disposable 扩展 DSH；不修改 DSH 安装文件、内置预设或默认模型。
- 插件卸载或禁用时必须移除自己注册的 runtime、provider 路由和监听，并关闭外部进程/会话。
- 图片读取与用户全局指令转发只在每轮请求的内存中生效，不写入 DSH profile、`customAgents` 或 DevEco/OpenCode 配置；卸载后外部 Agent 配置与 DSH 原生能力保持原样。
- v0.1.7 的只读 capability bridge（skills 及 context 模式的 goal_get）只绑定回环地址并使用每会话随机 token；session release、runtime rebuild、adapter dispose/插件卸载时关闭 HTTP server 与连接，不留监听端口；默认 8 并发与 1 MiB 请求体上限约束外部 Bearer 调用。
- 新功能必须可关闭或按 Agent 选择启用；不全局拦截 `llm/stream`，不覆盖自带 preset ID。
- 测试用一个预先存在的 `native` provider 作哨兵：插件卸载后它必须仍在，且插件的路由必须全部消失。
- 外部路由移除后，曾绑定这些路由的会话需要重新选择模型；这是 provider 生命周期，不影响 DSH 原生会话。

## 下一步顺序

1. **v0.1.8 单 Agent 封版**：不再加新能力；完成 a11y/i18n、菜单焦点、错误/提示文案、V29 人工迭代器边界、完整 CI、真实 GUI/权限/多模型/卸载回滚与卸载清理回归、文档/验收冻结、staged release。
2. 验收 `context` 桥与 `secretEnv`：真实 DSH 里配置凭据引用并（重新）启动 Agent，确认 AgentView/profile 无密钥值、缺失引用 fail-closed、轮换后下一次连接生效；启用 `context` 确认 `dsh_goal_get` 只读返回当前 Goal，`skills` 行为不变。
3. 真实 DevEco `session/list` 实例级探测：在隔离数据目录确认分页/响应形状与无副作用；当前自动化覆盖 SDK 协议形状/fake ACP 分页与 runtime-llm 核对逻辑，真实 CLI 仅确认 initialize 声明。
4. **v0.2**：按 [v0.2 原生接入 ADR](design/v0.2-native-integration.md) 时间盒预研原生输入/投影/审批/渲染、fork/交接与官方 subagent/agent-team；任何写/执行工具仍需宿主侧逐调用审批、持久审计（M9）与工具卡投影，不能借只读桥直接开放。
5. 第二个 Agent 包、HarmonyOS 能力包、历史交接与正式发布分发留待 v0.2.x 及后续版本；v0.1.x 只作为内部检查点。

## 生态参照与架构取舍（2026-12-17）

产品理念、竞品机制与取舍依据集中记录在 [product-principles.md](product-principles.md)；本节只列会直接影响架构与路线判断的结论。参考版本会变化，采用前须复核当前 DSH 兼容性与源码。

| 参照 | 架构事实 | 对我们的决策 |
|---|---|---|
| DSH-Go 2.1.0 | 独立 Agent Host 与 Agent Hive；对等 MCP 工具、追加式群记录、确定性任务板 fold、产物存在性登记、审批归属不随消息传播、无固定总管模型；隔离实测真实调度链路跑通，但 Windows DSH 引擎启动与开箱多后端可用性有短板 | 借鉴确定性调度、事件日志、产物核验、对等通信与权限归属；不引入独立守护进程/自建蜂巢控制台/跨设备中继。DSH 继续是唯一会话、审批与工作流所有者；多 Agent 优先融入官方 subagent/agent-team。 |
| dsh-ccgui | CLI 作为模型 provider + 原生 UI 增强；文档明确 DSH 沙箱管不到 CLI 自己放行的操作，PTC 下工具调用显示为 `run_code`，未覆盖 compact/fork/rewind/运行中插话 | 验证了 provider seam 的语义上限。任何沙箱/审批边界必须如实可见；按功能可关闭与低摩擦入口可借鉴；不能因 UI 丰富而冒充原生深度。 |
| dsh-oh-my-claude | Claude 专属原生协议（stream-json）；保留登录/hooks/CLAUDE.md/MCP/限流，支持原生会话续接、rewind、memory、提示词历史、SSH 工作区、权限模式映射，入口集中 | 单一 Agent 深度专精有真实价值；专用能力留在专用包，不硬编码进 core。保留外部 Agent 配置与登录；按 ACP 实际声明的能力做 DevEco 原生功能（如 session list/fork/resume），不照搬 Claude 私有特性。 |
| dsh-acp-adapter | 通用 ACP 原生复用：DSH 管输入准入/持久化/宿主工具/审批/原生渲染，ACP 管 loop/模型/上下文/原生工具；使用 inbox/pre-step/`sessionProjections`/`Session.seq` 水位与宿主 permissions 投影；运行中注入须 ACP 明确安全支持，否则取消并等结算；同目标输入至多派发一次，未知结果先核对；fork 验证父绑定/空闲/切点/真实能力；Native Assistant/ToolCallTree 渲染复用；显式 Handoff；npm 调研版本指向 DSH 0.2.2-rc.5 一代，rc.3 兼容性待核实 | **最直接的架构标杆与竞争基准**。验证“外部 Agent 主权 + DSH 原生工作流”方向，也显示我们 v0.1.5 大部分仍在 LLM provider seam。v0.2 前必须评估更深层原生复用，而不是继续在 provider 层堆 UI；若其跟进当前 DSH 且覆盖足够，应避免重复通用 ACP 层，专注专用包、双向能力桥或贡献。 |

### 必须纳入下一阶段的设计约束

1. **身份与输入语义**：区分“新输入已派发/结果未知/需核对”，同目标输入至多一次；结果未知不能盲目重发或重建。当前 v0.1.5 的重连只解决传输，不解决派发幂等。
2. **原生能力优先**：工具/审批/渲染/会话事件优先复用 DSH 公共能力或 ACP 真实声明的能力；不能伪造宿主执行事件，不能用包装卡片掩盖能力缺口。DevEco 已 advertise 的 `session/list`、`fork`、`resume` 等应作为 v0.2 候选项，但 fork/交接须验证切点、绑定与空闲状态。
3. **审批与沙箱边界**：外部 Agent 自身权限不由 DSH 沙箱自动覆盖；DSH 只治理进入宿主的操作。反向工具桥必须由宿主侧按调用做审批/审计/白名单；消息不携带权限。
4. **原生化 UI 与极简**：未来多 Agent/任务/工具展示优先组合 DSH 原生 Assistant/ToolCallTree/审批/团队视图；默认不出现，只在激活时显示必要状态，复杂面板按需展开。不要先造独立控制台。
5. **方向重点**：DevEco 是首个测试载体而非边界；底座与协议层要服务更多 Agent/协议。我们可形成差异的是：最不侵入外部 Agent 的原生体验、DSH 能力向外的受控双向桥、可逆可验证、按需极简与当前版本跟进。竞争不构成不做理由，但基线（会话/审批/输入/原生展示/恢复）必须达到并超过，否则应复用、收敛或回馈上游。
