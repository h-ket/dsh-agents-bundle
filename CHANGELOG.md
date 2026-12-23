# Changelog

## [0.2.0-alpha.2] - 2026-12-23

实验性开发检查点（R1 证据门禁与八审 P0 加固）。**无新 tag、未推送远端、不是稳定版或净收益证明**；本批改动未证明 routed 优于固定基线。

### 新增与变更

- **R1 评测协议与证据采集**：新增 `scripts/r1-evaluate.mjs`（任务包/运行记录校验、findings/conflicts/manual 评分、paired 质量/耗时/token/USD 对比及固定限制声明）与 `docs/design/r1-evaluation-protocol.md`；`scripts/r1-collect-runs.mjs` 支持从隔离 DSH 会话采集 routed `execute_readonly_route` 结果（`collect`）和直接固定基线的最终输出/main-only usage（`collect-direct`）。
- **加固后真实模型合成 smoke 与配对证据**：在临时隔离 `DSH_HOME` 重跑 spec（Hy4 Flash）、compact（外部 ACP DevEco）、dense（本地 DeepSeek）并补固定单主 Agent baseline（DeepSeek V4.1 Flash，无委托 bundle）；保存脱敏 `runs`、paired 报告、任务种子与执行记录。两臂均 11 TP / 0 FN，但 routed 多 3 FP、平均外层耗时 32,180.3 vs 22,336.7 ms、2 对可计量任务 token 45,766 vs 24,228；外部 compact 用量未知。合成单次样本不支持 R1 净收益结论，不进入 R2。
- **trace 时间戳修复**：`execute_readonly_route` 的 `trace.startedAt` 改用墙钟 `Date.now()`（elapsed 仍为相对计时），避免将 `performance.now()` 当 UTC 日期；新增回归断言。
- **版本/兼容性门禁（八审 P0-3）**：新增 `scripts/project-metadata.mjs` 并在 `verify` 最先运行，校验根 + 11 个 manifest 的 version、`engines.node`/`engines.dsh`、所有 `@deepseek-ai/dsh-*` devDependency 钉版与 `pnpm-workspace.yaml` 的 28 条 release-age 例外；`compat-probe.mjs` 和 release 测试改从该单一真源读取；`agent-tool-bridge` 的 `serverInfo.version` 改为读取自身 `package.json`；补齐 5 个包的 `engines.node`。
- **依赖与外部权限前提（八审 P0-2）**：删除 `runtime-acp` 未使用的直接依赖 `zod` 并同步 lockfile importer；staging 新增声明依赖传递闭包校验（workspace 包、外部依赖及非 optional peer，显式 host-provided `@deepseek-ai/schemastery`）。`agent-delegation` 新增 `acknowledgeExternalPermissionPrerequisite`（默认 false）：未显式确认时 `delegate_review` 与外部 ACP 路线在激活前拒绝 `DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED`，trace boundary 暴露 `permissionPolicy` / `permissionAcknowledgement`（`operator-acknowledged-not-verified` 或 `missing`）。该确认是部署方声明，不是权限强制或验证。
- **验收与 CI 门禁（八审 P0-1）**：新增 `docs/acceptance-checklist-alpha.md` 并更新 alpha 版本文档；CI workflow 扩为 Ubuntu + Windows 矩阵，增加 `smoke:capabilities` 与 `stage:local`。

### 验证与仍未验证

- 本地基线：`node scripts/workspace.mjs verify` **169/169 测试通过**（含 metadata、staging 依赖闭包、外部权限前提和配对证据协议回归）；`node scripts/smoke-capabilities.mjs` 通过；`node scripts/stage-local-bundle.mjs` 成功，staged manifest 版本统一为 `0.2.0-alpha.2`。
- 未验证：GitHub Actions 远端 Ubuntu/Windows job、`pnpm install --frozen-lockfile`（本机未运行 pnpm）、真实独立留出任务、真实用户采用、外部 ACP token/费用来源、Q2/Q3 宿主权限与不可变隔离；P1 可读性/产品化项留待后续。
- 根与 11 个 workspace 包（12 manifests）版本统一为 `0.2.0-alpha.2`；本地提交，不自动打 tag 或推送。历史 `0.2.0-alpha.1` 条目、tag 与证据不追改。

## [0.2.0-alpha.1] - 2026-12-23

首个**实验性 alpha 预发布**（非稳定版）。从 v0.1.7 的单 Agent 能力收束，转向**统一主体下的动态多 Agent 工作流优化**：主 Agent 掌握目标、预算、审批和最终验收，按任务结构在本地 DSH 子 Agent、不同模型和受控外部 ACP 之间做最小路由；先交付只读、可验证、默认关闭的薄原型。

### 新增

- **R1 只读路由与薄执行器（`dsh-agent-delegation`，纳入 agents bundle 可选入口）**：
  - `chooseWorkflowRoute` 及模型工具 `choose_workflow_route`（需 `enableRouteAdvisor: true`，默认关）：规格一致性 → Hy4 Flash；紧凑 SPEC 代码审计 → 外部 ACP（DevEco）；密集审查按 `quality/balanced/speed` 选择 GLM-5.3 / DeepSeek V4.1 Flash / 外部 ACP；`general` 交主 Agent 自己处理。返回理由、证据强度、回退与警告。
  - `execute_readonly_route`（需 `enableReadonlyExecution: true`，默认关）：按同一路由执行**一个**只读任务；本地 DSH 使用 `ctx.subagents.startActivation` + `spawn`，传 `agentPreset` 和 `agentOptions`，并校验 provider 是 continuable 且声明 `agentPreset`/`agentOptions`；外部 ACP 必须是对应 one-shot provider（`start`，非 continuable）并配置 `snapshotRoot`/`allowedPaths`，执行前后核对快照指纹。代码审查路由要求快照并严格解析/校验 findings JSON；返回输出、validation 与统一 `trace`（traceId、childId/cwd、快照前后 hash、边界、时间、状态/错误；失败/拒绝/取消也有 trace，随工具结果进会话日志，无独立存储；usage 目前为 null）。不自动重试、不授予权限；`general` 返回 `executed:false`。prompt ≤ 65,536 字符、timeout ≤ 20 min、共享并发默认 2/上限 16、出站密钥模式拒绝、诊断脱敏。
  - 原有 `delegate_review` 快照审查/证据核验路径保留并继续独立开关；包含范围、finding 结构、路径/行号核验及取消/清理。
- **最小能力 Agent Preset**（`packages/agents-bundle/cordis.patch.yml`，DSH rc.4 原生声明）：
  - `agents-readonly-review`：只读 persona + `dsh-tool-fs`（`read:true`、`readImage:false`、`write:false`、`edit:false`、`applyPatch:false`）+ `dsh-tool-fs-search`（glob/grep）；通过 `dsh-agent-delegation` 的 `presetToolFilter` 调用 `ctx.tools.restrict`，真实请求仅见 `glob/grep/read`。
  - `agents-spec-consistency`：仅 persona + `presetToolFilter.allow: []`，真实请求工具清单为空。
  - 关键修正：仅声明 Preset 的 `plugins` 不会隐藏宿主根已注册的工具；因此用公共工具限制 API 做作用域裁剪，避免工具泄漏。
- **R0 受控实验与 R1 架构文档**：新[方向](docs/direction.md)、[路线图](docs/roadmap.md)、[R1 路由设计](docs/design/workflow-routing.md)、[R0 执行记录](docs/execution-record-r0-workflow-validation.md)、[R1 第一迭代执行记录](docs/execution-record-r1-iteration1.md)；旧[受管委托设计](docs/design/governed-delegation.md)标注为受托执行者边界子设计。

### 变更

- 依赖、类型与探针兼容基线对齐 DSH `0.3.0-rc.4`（`@deepseek-ai/dsh-*` peer/dev 与 lock；根与所有包的 `engines.dsh` 提升为 `>=0.3.0-rc.4 <0.4.0-0`）；`agent-tool-bridge` 默认 `serverInfo.version` 更新为 `0.2.0-alpha.1`。compat-probe 增加 rc.4 scoped `ctx.tools.restrict`/subagent/preset/persona/tool-fs 源码断言，未设置或不可读 runtime 源码时明确 NOT VERIFIED/SKIPPED/PARTIAL。
- 根与 11 个 workspace 包版本统一为 `0.2.0-alpha.1`，release staging 断言更新。
- 本机安装与默认启用策略保持保守：bundle 入口可组合，但 `delegate_review`、`choose_workflow_route`、`execute_readonly_route` 都需显式配置才注册。

### 验证与实测

- `node scripts/workspace.mjs verify`：**155/155 测试通过**；`stage-local-bundle` 成功。
- 在隔离 DSH `0.3.0-rc.4` profile（有效模型凭证；未改 desktop profile）完成真实只读 smoke：
  - `spec-consistency` → `spawn` → `agents-spec-consistency`/`hy4-flash`：子请求工具 `[]`；外层 18.25 s；子 Agent 4.38 s / 1,302 totalTokens；返回 5 个真实冲突 + 1 个过度推断（§2）。
  - `compact-code-review` → 官方 `acp` provider → DevEco：外层 33.09 s，trace 20.33 s；5/5 命中 C1 预置缺陷，快照未变，主 Agent 19,219 totalTokens；一次外层驱动未调工具即作答的无效尝试被弃用，重试有效。
  - `dense-code-review/balanced` → `spawn` → `agents-readonly-review`/`deepseek-v4.1-flash`：子请求工具仅 `glob/grep/read`；正确指出 `src/tokenBucket.js:20` 的容量缺陷；外层 19.78 s，trace 9.92 s。
- 实测确认工具限制前后子 Agent 可见工具从 27 个宿主工具降至 `[]` 或 `["glob","grep","read"]`；子 Agent 用量分别从 7,358 → 1,302、23,518 → 9,182 totalTokens（同合成任务的观察，不是通用节省承诺）。

### 已知限制

- 仅是**实验性 alpha**：真实用户任务、重复采用、独立新任务泛化、美元成本和稳定净收益仍未验证；不得据此宣称产品收益或进入 R2。
- 无自动分类器、无跨运行学习、无并行/动态图重排、可视化元编排、写委托/审批自动化、`ralph`/goal/job/compaction 自动编排。
- 外部 ACP 的原生工具不受 DSH 权限控制；插件无法检查或强制外部 provider 权限模式，必须由部署方配置 reject；安全还依赖无权修改仓库的一次性快照、前后指纹、调用方验收。快照逐次 lstat/native realpath 复验、去符号链接/非常规文件、限制文件数与字节、包含 mode bits；但范围外写入、命令/网络副作用、还原写和单文件读取 TOCTOU 不能由内容哈希证明。
- 真实 smoke 是每路径 1 个有效合成样本；DSH 模型无美元单价；外部 ACP 用量未进入当前 trace。
- 本版本不做正式稳定发布、不推送远端；本地提交并打 annotated tag `v0.2.0-alpha.1`。此前讨论过但从未发布、无 tag 的固定只读审查草稿已止损取消、不恢复；`0.2.0-alpha.1` 按新方向重新界定为 R1 首个实验预发布，不包含旧固定规则或 `v0.2 原生团队`计划。

### 七审问题处置（2026-12-23，详见 `docs/multi-model-review.md`）

- **Q1** provider 能力/形状强校验（本地 continuable+capabilities；外部 one-shot+start）；**Q2** 文档与 trace 如实降级：外部权限 `reject` 是部署前提、插件不检查/不强制；**Q3** 快照指纹改为逐次 lstat/native realpath 复验、拒绝/跳过符号链接与非常规文件（含 Windows junction）、拒绝 scope 目录替换、加入 mode bits、2,000 文件/32 MiB 上限；**Q4** 全包 engines 与 compat-probe rc.4 门禁；**Q5** 修正 direction 矛盾与随包 release README 至 alpha.1 并加断言。
- **Q6** `presetToolFilter` 拒绝 `run_code`/空规则，缺少或作用域不可用 `ctx.tools.restrict` 时包装 `DELEGATION_TOOL_RESTRICTION_UNAVAILABLE` 并补测试；**Q7** 统一成功/失败/拒绝/中止/未派发 trace；**Q8** 并发预算与 timeout/prompt 上限（无美元熔断，文档明说人工门禁）；**Q9** 出站密钥扫描拒绝 + runtime-acp 诊断脱敏限长；**Q10** 严格 findings JSON、路径/字段/输出/scope 上限、执行器代码审查校验；**Q11** `session/list` AbortSignal/页间取消、`releaseSession`/`dispose` 有界等待与迟到清理、清绑定 best-effort close；**Q12** `..notes` 路径、NUL 校验、native realpath/排序；**Q13** README/路线图/历史文档计数与状态校订；**Q14** 构建清单内容哈希、原子暂存替换、outRoot 边界、node_modules 内部依赖重写、vendor allow-list、最小 CI、清理 `.tmp` 会话转储；**Q15** 单次 dispose、真实已发布 activation 中止测试、外部中止/预算/provider/预设失败负路径、routing 注释改指文档。

## [0.1.7] - 2026-12-17

内部开发检查点（非正式发布）。主题是“**单 Agent 能力收束**”：在 v0.1.6 可信底座上补上只读上下文桥、凭据环境引用和会话核对，随后 v0.1.8 只做封版、体验清理与真实验收。

### 新增

- **只读上下文桥（`toolBridge: 'context'`）**：
  - `dsh-agent-tool-bridge` 支持 `extraTools` 注册；`dsh-agent-catalog` 新增 `startDshReadOnlyBridge`，在 skills 工具之外通过 `ctx.goals.get(agent)` 提供 `goal_get`（模型侧 `dsh_goal_get`），返回当前 Goal 的 id、revision、objective、phase、activation、round 计数、阻塞原因和更新时间；无 goal 返回可读空状态；不提供任何写入/修改工具。
  - `AgentToolBridgeMode` 扩展为 `'off' | 'skills' | 'context'`，默认仍为 `off`，`'skills'` 保持兼容；catalog 保存/校验/视图/指纹、`AgentBackendContext.openToolBridge` 传递模式、`acp-backend` 调用与 UI 表单三档选项全部接通；locale EN/ZH keys parity 与 draft 往返测试补齐。
- **DSH 凭据环境引用（`launch.secretEnv`）**：
  - `AgentLaunchDefinition.secretEnv?: Record<targetEnvName, credentialReferenceName>`；只保存引用名，不保存密钥值；校验环境变量/凭据引用标识符，禁止与 `launch.env` 同名；纳入 launch fingerprint（仅引用名）。
  - `AgentBackendContext.resolveSecretEnv` 由 catalog 通过 DSH `ctx.credentials.resolve(ref)` 实现；缺少 credentials 服务、值未配置、解析失败或取消均 fail-closed，错误信息只含目标变量名，不含密钥或原始错误详情。
  - `StdioAcpTransport` 新增 `envProvider` 并在每次 spawn（包括关闭后重连）异步解析环境，使轮换后的凭据在下一次连接生效；`acp-backend` 的 probe/activate 均传入解析器；`createAcpAgentBackend(runtimeFactory?)` 可注入 mock runtime 测试真实 activate/probe 路径。
  - Agent 表单新增“密钥环境变量引用 / Secret environment references”文本框（`NAME=REF`），只提交引用；明文 env 提示更新为不得放密钥；draft 校验与测试覆盖无效引用及重名冲突。
- **ACP `session/list` 与恢复核对**：
  - `AgentRuntime` 新增可选 `listSessions({cwd?})` 与 `RuntimeSessionSummary`；`AcpAgentRuntime.listSessions` 仅在 Agent 声明 `sessionCapabilities.list` 时调用 `session/list`，支持游标分页（有限页/游标防循环），未声明时返回 `CAPABILITY_UNSUPPORTED`；返回 id/cwd/title/updatedAt，不修改外部状态。
  - `runtime-llm` 在 resume 非明确失败且 runtime 支持 `listSessions` 时调用它核对保存的 session：确认缺失才清理绑定并给出 cleared 信息，仍存在或列表失败则保留绑定重试；不重发/不重建。
  - Fake ACP agent 能力矩阵与 runtime 测试覆盖 `list` 分页、未声明拒绝；runtime-llm 测试覆盖缺失清理、仍存在/列表失败保留。
- **ACP backend 生命周期测试**：经可注入 runtime 的真实 `activate` 路径验证 tool bridge 懒启动、同会话缓存复用、`releaseSession` 关闭、下一轮重新打开、`dispose` 全量关闭，以及 `context` 模式传递。

### 五审/六审修正（v0.1.7 提交前）

- **W1**：`StdioAcpTransport` 增加 operation 代次、pending env abort 控制器；`close()` 自增代次并中止 envProvider signal，`connect` 在 `await envProvider(signal)` 后复查代次/信号，关闭后不再 spawn；`AcpAgentRuntime.dispose()` 共享 disposePromise、等待在途 connecting（有时限防挂死）、清理竞态中迟到的 connection 并再次关闭 transport；connect/initialize 后均复查 disposed；`envProvider` 与 `resolveSecretEnv` 正式接入取消信号。新增 transport close-race 与 runtime dispose-race 负路径测试。
- **W2**：`AcpAgentRuntime.listSessions` 严格校验响应对象、sessions 数组、每条 session 字段与 `nextCursor` 类型；重复游标/空游标/畸形响应/触顶 100 页均抛 `PROTOCOL_ERROR`，不再把截断或畸形结果当空列表；跨页重复 sessionId 去重并保留首次出现顺序。`runtime-llm` 对任何列表错误保留绑定（非 definitive），只有完整成功列表确认缺失才清理。新增畸形响应、坏游标、重复游标、100 页、跨页重复 id 测试。
- **W3**：`initializeSession` 的 resume 等待、恢复后检查、list 返回后/抛错时取消全部统一为 `RUNTIME_SESSION_RELEASED`；新增 resume/list 两阶段取消测试。
- **S1/W14/W16**：`asEnvironment`/`asSecretEnvironment` 统一标识符校验；跨平台按 casefold 检查 env/secretEnv 内部及互相重名（Windows `PATH`/`Path` 不再绕过）；`activationFingerprintOf` 对 env/secretEnv 键排序 canonical 化；新增非法 env 名、大小写冲突、内部重复、指纹键序测试；文档明确 `secretEnv` 按设计覆盖 process.env（含 PATH/HOME/NODE_OPTIONS 等保留名须谨慎）。
- **W4/W5/W15**：更正 acceptance/architecture/runtime-llm README 的 Goal/secretEnv/toolBridge 当前态矛盾；secretEnv/env/shell/toolBridge 新表单控件改用显式 label（htmlFor）+ aria-describedby，placeholder 本地化，EN env 提示指向 secretEnv，行级测试错误映射到本地化提示；桥默认 `serverInfo.version` 与 README 更新到 v0.1.7。
- **W11/W17/W19**：`goal_get` 输出增加 16k 字符 surrogate-safe 截断（`maxGoalChars` 可配）与长 objective/blockedReason 测试；secretEnv 测试补充空串/非字符串/解析抛错（不泄露原始消息）；compat 探针在无法读取安装运行时源码时输出 WARN 与 `runtimeChecks: "skipped"`，不再仅以 OK 总括误导。
- **W10**：`resolveSecretEnv` 改为默认 strict `ctx.get('credentials')` 并捕获缺失为可读 fail-closed 错误；W6/W8/S2/S3/W7/W9/W12/W18 其余低项按审查建议留 v0.1.8 只修不加（其中 W18 占位符/提示已随本次修改）。
- **测试基线**：由 110 增至 **116**（runtime-acp 18→22、runtime-llm 31→32、agent-catalog 26→27；agent-mode 11 含新增静态/交互断言）。

### 依赖与门禁

- 版本统一升至 `0.1.7`；`compat-probe` 在运行时可读时增加 `dsh-credentials`（`super(ctx,'credentials')`、`resolve(ref: CredentialRef)`）与 `dsh-goal`（`super(ctx,'goals')`、`ctx.goals.get(agent)`）契约特征检查。
- `smoke:capabilities` 更新为在真实 ACP SDK/真桥上验证 `skills_list`/`skills_load`/`goal_get`、图片输入与断连重连/resume。
- 自动化测试由 **101 增至 116**（初始 v0.1.7 为 110：runtime-acp 16→18、runtime-llm 29→31、agent-catalog 21→26；五审/六审修正再 +6：runtime-acp 18→22、runtime-llm 31→32、agent-catalog 26→27；agent-mode 11 含新增断言）。

### 边界与仍开放

- 仍只读：不实现 Goal 修改、通用 DSH 写/执行工具、subagent/team 桥、原生工具卡/计划投影、真实 fork/handoff/侧聊或运行中注入；
- skills/Goal 内容进入外部 Agent 模型上下文（含云端模型），仅显式启用只读桥时发生；Goal 仅 `context` 模式提供；
- `secretEnv` 依赖 DSH credentials 服务与对应凭据已配置；模型/CLI 自行读取其他凭据不在本机制范围；
- 真实 DevEco `session/list` 实例级探测未在本轮自动化中执行（协议形状用真实 ACP SDK fake agent 测试；真实 DevEco 初始化声明已记录）；真实 GUI/多模型/权限回归留 v0.1.8；
- 既有低项：V29 手工迭代器清理、a11y/i18n、完整 CI、MCP 完整协议等仍开放。

## [0.1.6] - 2026-12-17

内部开发检查点（非正式发布）。主题是“**可信的通用底座**”：先把 v0.1.5 复审遗留的可靠性缺陷与契约做对，把只读 skills 桥泛化为通用只读 capability bridge，建立兼容/冒烟门禁，并产出 v0.2 原生深度接入预研 ADR；不新增多 Agent 蜂巢、控制台或写操作。

### 修复与可靠性

- `dsh-runtime-llm`：
  - V6：初始化前同步占位 `initializing`，并发同 DSH 会话的 `stream()` 第二个立即得到 `RUNTIME_SESSION_BUSY`，不再双建/泄漏外部会话；
  - G4/V6：`releaseSession`/`dispose` 可中断在途初始化，关闭已创建的 runtime 会话并清理绑定，不再把已释放桥的 URL 固化进会话；
  - bridge 启动失败映射为 `RUNTIME_TOOL_BRIDGE_UNAVAILABLE` 后不占位，下一次可重试；
  - V15/G19：runtime 错误码统一归一化为 `RUNTIME_*` 家族（如 `CAPABILITY_UNSUPPORTED` → `RUNTIME_CAPABILITY_UNSUPPORTED`）；
  - V23：权限 fallback 仅优先 `reject_once`；`reject_always` 仅当它是唯一选项时使用，避免把一次性拒绝升级成持久拒绝；
  - M1c：会话绑定新增有界 `instructionIds`；转发成功的 DSH 用户全局指令 ID 持久化，恢复/重启后不重复注入；无 id 的兜底键改为内容 SHA-256 摘要，最多保存 128 条；
  - release 期间不再在 finally 中把已删除会话重新写回绑定。
- `dsh-runtime-acp`：
  - V7：`selectModel` 在写入模型前预检 `thought_level` 选项，effort 不受支持时不再先改模型再抛错；模型写入成功后立即同步 `state.session.model`，失败状态可如实反映；不传 effort 切模型时清除旧 effort，避免状态漂移。
- `dsh-agent-catalog`：
  - V16：`unregister` 各步与 `scheduleReconcile` 隔离失败并记录日志，单个清理异常不再毒化 reconcile 队列；
  - V24：owner RPC 注册失败记录日志；provider 枚举失败时拒绝保存 Agent（fail-closed），不再跳过冲突检查；
  - M1c：`AgentSessionBindingStore` 校验/保存/读取可选 `instructionIds`（最多 128 条、每条 1..512 字符）。
- `dsh-agent-tool-bridge`：
  - 通用只读工具协议：`startToolBridgeServer` 接受只读 `ToolBridgeTool` 声明；`startSkillsMcpServer` 成为首个 adapter；拒绝 `readOnly !== true`、重复或非法名称；
  - V18/G13：意外后端错误只返回泛化文案 `The tool call failed.`，内部通过 `onError`（默认 stderr）记录；受控 `ToolBridgeError` 才向外部暴露稳定可读消息；500 不再回显异常详情；
  - V19：默认最多 8 个并发请求（可配置），超出返回 HTTP 429/-32000；请求体上限 1 MiB 且按 `Content-Length` 预检返回 413/-32600；
  - V21/V22：校验 `jsonrpc: '2.0'`、method、id 类型与 `mcp-session-id`；initialize 始终返回服务器支持的 `2025-11-25`；未知工具/非对象参数返回 -32602；通知 `notifications/cancelled` 按 requestId 中止在途工具，响应 -32800；超时即使工具忽略 signal 也返回 `The tool call timed out.`；
  - close 幂等、共享关闭 Promise、中止在途控制器；错误日志与 UTF-16 代理对安全截断保持。
- `dsh-agent-catalog` skills 桥：
  - G6/V8：读取已加载的 `@deepseek-ai/dsh-tool-skill` consumer 配置的 `excludedSkills`（取并集、fail-closed），并在模型/列表/加载判定中镜像 `usable()` 的资源主机亲和过滤（`toolExecHosts.allowHostSwitch === false` 时仅允许无资源/URL/同 host directory）；
  - V30：`workingDirectory.host()` 失败不再吞掉；已知不可用状态抛受控 `ToolBridgeError`，不泄露内部 `dshSessionId`；无 id 兜底指令键摘要化。

### 新增门禁与测试

- M2：`pnpm-workspace.yaml`、`pnpm-lock.yaml` 与 devDependencies/peer 对齐 DSH `0.3.0-rc.3`（不再有 rc.2 残留）；ACP SDK 仍为 `2.15.0`、Cordis `4.2.x`、Schemastery `3.20.x`、zod `4.x`。
- H4/M3：新增 `scripts/compat-probe.mjs`（`pnpm run compat:probe`，并纳入 `workspace.mjs verify`）；核验开发包版本、核心 API、ACP SDK 版本；在可读取安装目录（如通过应用内置 Node）时核验运行中 DSH 版本和 `dsh-tool-skill` 可见性约定。
- M5：新增 `scripts/smoke-capabilities.mjs`（`pnpm run smoke:capabilities`）：进程内真实 ACP SDK Agent + 真实 skills 桥 + `AcpAgentRuntime`，验证 MCP 初始化/工具发现/列表/加载、图片 block、连接关闭后的自动重连/resume/重新附桥。
- 测试由 85 增至 **101**（+16）：
  - `agent-tool-bridge` 3→9：协议形状、413、429 并发、忽略 signal 的超时、requestId 取消、通用只读工具/错误卫生；
  - `runtime-acp` 14→16：无 effort 模型不半应用、异构能力矩阵；
  - `runtime-llm` 22→29：指令去重跨实例持久化、并发初始化、初始化期间释放、桥失败重试、错误码归一、持久拒绝策略；
  - `agent-catalog` 20→21：并发写之外的 provider 校验 fail-closed；skills 测试新增 excludedSkills/可用性过滤；
  - 版本与 staging 断言更新到 0.1.6。

### 预研与文档

- 新增 [docs/design/v0.2-native-integration.md](docs/design/v0.2-native-integration.md)：对照 `dsh-acp-adapter` native-reuse 与 DSH 0.3.0-rc.3，结论是 v0.1.6 沿用 LLM provider seam，v0.2 启动时间盒原生深度接入预研，并给出 Go/No-Go 与产出标准。
- 更新产品理念/竞品参照记录、架构取舍、README、验收清单、各包 README 与 [docs/execution-record-v0.1.6.md](docs/execution-record-v0.1.6.md)。

### 已知限制

- 仍只做只读工具桥与 LLM provider seam：无通用 DSH 工具执行、写入/命令、subagent/team/goal 桥、外部 Agent 原生工具卡/计划投影、真实 fork/handoff/侧聊或运行中控制；
- skill 相对资源不桥接；skills 正文会进入外部 Agent 模型上下文（含云端模型）；`excludedSkills` 取当前加载 consumer 并集，若同一 Agent 实际仅属于某个更窄 consumer，可能过度过滤（fail-closed）；
- V29 的“手工持有迭代器且不消费/不 return 时 generator 清理”仍依赖调用方 for-await 语义；a11y/i18n、CI、真实 GUI 与多模型回归待后续；
- 原 `smoke:deveco` 仍为手工基础文本冒烟，未扩展为真实 CLI 全能力回归。

## [0.1.5] - 2026-12-17

内部开发检查点（非正式发布）。本版本把 v0.1.4 的“上下文融合”推进到“DSH 能力融合”的第一步：按会话、默认关闭的只读 DSH skills MCP 桥。

### 新增

- 新核心包 `dsh-agent-tool-bridge`：
  - 每个 DSH/ACP 会话一个仅回环 HTTP MCP endpoint，随机 token 放在 `/mcp/<token>`，无外部依赖；
  - 只读暴露 `skills_list`、`skills_load`（模型侧可见为 `dsh_skills_list`、`dsh_skills_load`）；
  - 处理 `initialize`、`notifications/initialized`、`tools/list`、`tools/call`、`notifications/cancelled`、`ping`，支持恢复后的重复初始化；`GET` 返回 405，未认证路径 404，请求体上限 1 MiB，文本截断上限可配置；
  - `close()` 关闭监听并销毁连接。
- 运行时契约：
  - `RuntimeMcpServer` 联合类型（stdio / http / sse）并在 `RuntimeSessionOptions` 增加 `mcpServers`；
  - `dsh-runtime-acp` 将 runtime 形状转换为 ACP `McpServer`（stdio env/args、HTTP headers），同时传入 `session/new` 与 `session/resume`；修复恢复请求曾固定清空 `mcpServers: []` 的问题；
  - `dsh-runtime-llm` 新增 `resolveMcpServers` 选项，在首次创建或恢复外部会话前解析会话级 MCP server；启动失败返回 `RUNTIME_TOOL_BRIDGE_UNAVAILABLE`。
- Agent catalog / settings：
  - `AgentDefinition.toolBridge?: 'off' | 'skills'`（缺省等价 `off`，`off` 归一化为未设置）；新增 `openToolBridge` backend 回调；
  - `acp-backend` 按 DSH session 懒启动并缓存桥，`releaseSession`/`dispose` 关闭对应桥；`toolBridge` 纳入激活指纹，修改即重建 runtime；
  - Agent 表单新增“DSH 工具桥”选择（关闭 / Skills 只读 MCP），草稿往返保留该字段；补 EN/ZH 文案与 locale parity。
- DSH skills 适配：
  - `startDshSkillsBridge` 通过 `ctx.skills.list/get` 提供只读后端，沿用 DSH `dsh-tool-skill` 的 `agent` scope、`ctx.workingDirectory.ensure/host` 查询规则；
  - 仅返回 `invocation.modelInvocable === true` 的 skills；`skills_load` 返回名称、描述、whenToUse、source 与正文；
  - 每个 MCP 请求动态解析当前活着的 DSH session/agent，不缓存技能正文。
- 基础债：
  - `AgentSessionBindingStore.load` 在能访问 `ctx.agents` 且 DSH 会话已不存在时惰性删除遗留绑定（M1a）。
  - `AgentSessionBindingStore.save` 在 storageDomain 缺失而跳过时发出一次性告警，避免静默丢绑定（M1b）。

### 复审修正（GLM 三审 / hy4 四审后）

- **runtime-acp 轮级事件生命周期（G1/G2/V1）**：
  - 不再由 pump catch 与 `prompt()` rejection 双重入队错误/终止事件：SDK `nextUpdate()` 报错只驱动 pump 继续读取，`prompt()` 的单一 rejection 来源负责提交 `error + turn/end`；
  - 每轮有 turn 序号与活动标记；`prompt()` 入口排空上一轮残留，活跃轮外的 SDK 更新只应用状态副作用而不入队事件；
  - 生成器被提前中止时标记 draining 并发送 cancel，下一轮最多等待旧轮终止，避免中止残留吞掉新消息。
- **runtime-acp 连接自愈（V2）**：`ensureConnection` 检测 aborted connection 后关闭死连接/transport、标记会话 detached、解除 pending permissions 并通知在途轮；下次操作自动重连并 `session/resume`（或 load）重挂 active session，恢复 cwd/mcpServers 与保有的 mode/model/effort。
- **mcpServers 能力门控（G3/V5）**：仅当 ACP Agent 的 `mcpCapabilities` 声明 `http`/`sse` 时才发送对应 server；stdio 始终可用；重连 resume 同样按能力过滤。
- **桥健壮性（G5/V3/V11/V20）**：MCP HTTP server 在 listen 后保留 log-only `error` 监听并在 close 时移除；目录/正文截断不拆分 UTF-16 代理对；skills 列表优先读取 `ctx.skills.snapshot` 并在 `complete !== true` 时附加发现不完整告警（无 snapshot 时回退 list）。
- **配置写竞态（V4）**：`save`/`remove`/`restoreDefaults`/`resetDefault`/模板 seeding 统一经 `configQueue` 串行；`configEditor.edit` 回调基于当前配置派生 `customAgents`/`seededDefaults`，不再用陈旧内存快照覆盖并发写入。
- **UI 容错（V9）**：`conversation.input.left` 与 `conversation.input.right` 的 slot 注册与其余项一致包 try/catch，单个失败不阻断后续注册。
- **staging 新鲜度（V10）**：stage 前检查每个构建包的源文件 mtime 不晚于 dist，buildless 包（agent-mode）要求 index.js/client.js 均存在；开发/ split 文档补 build 步骤。
- **文档同步（G8/V13/V14）**：根 README、验收清单、runtime-acp/runtime-llm README 的“工具桥未实现/绑定不自动清理”陈旧陈述已更正为只读 skills 桥（默认关闭）与 agents 可用时的惰性绑定清理。

### 验证

- 自动化测试：**85 个通过**；新增覆盖 bridge MCP 协议/鉴权/截断/关闭/不完整发现告警、runtime-acp create/resume 的 `mcpServers` 与能力门控、turn 级错误恢复、中止残留清空、连接死亡重连、runtime-llm 会话级 MCP 解析与恢复、catalog skills 过滤与快照、并发配置写不丢失、桥生命周期、Agent 表单字段与 locale parity。
- 真实 DevEco 0.3.0-stable probe：
  - `session/new` 的 stdio 与 HTTP MCP server 均可被发现和调用，返回 `PROBE-MCP-OK:FEASIBLE-731`；
  - `session/resume` 跨 CLI 进程重新传入 `mcpServers` 后，`AFTER-RESUME` 工具调用仍成功；
  - 新桥通过 `AgentRuntimeLlmAdapter` + `AcpAgentRuntime` 实测，DevEco 调用 `dsh_skills_list`、`dsh_skills_load` 并输出 `BRIDGE-SKILL-OK` / `RUNTIME-BRIDGE-OK`。

### 已知限制

- 仅提供只读 skills；不暴露通用 DSH 工具、写文件/命令执行、subagent/团队/Goal、工具卡投影或历史交接。
- 直接调用 `ctx.skills`，未同步 `dsh-tool-skill` consumer 的 `excludedSkills` 与 `usable()` 资源主机亲和限制；当前按 `modelInvocable`、agent scope、cwd/host 过滤，并通过 snapshot 完整性告警提示发现可能不全。
- skill 相对资源文件不桥接；DevEco 端只能读取加载的正文。技能目录/正文超限时截断并标记。
- DevEco 调用 MCP 工具不会触发 ACP `session/request_permission`（probe 观察）；因此本版只开放只读能力，通用工具执行必须另行设计审批/fail-closed 边界。
- `dsh-agent-tool-bridge` 为手写 Streamable HTTP MCP 子集（JSON 响应、GET 405）；未实现 SSE server notifications、progress 通知或 resources/prompts。
- 尚未完成：M2（devDeps rc.3）、M1c（指令去重状态持久化）、H4 compat-probe、M5 常驻冒烟脚本；以及 runtime-llm 并发创建占位（V6）、model/effort 部分失败状态（V7）、错误卫生（V18）、协议边界打磨（V21+）等低/后续项。

## [0.1.4] - 2026-12-17

本版本是内部开发检查点（非正式发布），继续 v0.1.x 的单 Agent 能力融合方向：让 DevEco Code 在 DSH 会话里实际接收图片附件，并接收 DSH 用户全局指令上下文（项目级指令由 DevEco 原生读取，不重复转发）。

### 新增

- Runtime prompt 支持有序多模态 parts：
  - `RuntimePromptInput.parts` 增加文本与图片 part；
  - 图片以 base64 数据与媒体类型传入，兼容仅消费 `text` 的旧 runtime。
- `dsh-runtime-acp`：
  - 根据 ACP `promptCapabilities.image` 发送 ACP `image` content block；
  - 不支持图片的 ACP Agent 收到可读文本占位，不丢整条提示；
  - 文本与图片交错顺序保留。
- `dsh-runtime-llm`：
  - 可选 `resolveImage` 附件解析器；配置后 `listModels`/`resolveModel` 声明 `['text','image']`，否则保持纯文本；
  - 从 DSH 最新直接用户消息中提取保留图片，解析为 base64 prompt parts；被 DSH offload 的图片保持占位；
  - 转发 DSH `agent-instructions` 的用户全局指令段（如 `$DSH_HOME/AGENTS.md`、`.agents/AGENTS.md`）；按结构化 `changes` 过滤掉项目级 `AGENTS.md`/`CLAUDE.md` 段（真实 DevEco 探测确认其原生读取项目指令，避免重复注入）；无结构化归属的 `form: 'instructions'` 消息按原样转发；
  - 每条上下文按消息 id 只发送一次，新增用户全局上下文随下一条提示发送；适配器重连/恢复后重放一次当前上下文；轮次在产生任何 Agent 活动前出错时保持 pending，由下一条提示重试；
  - 轮次在成功/产生 Agent 活动后提交已发送上下文 id，错误路径不再把未送达指令静默标记为已发送。
- `dsh-agent-catalog`：
  - 通过 `ctx.attachments.readImage` 提供图片 resolver，只读读取并转 base64；
  - 仅当 `ctx.attachments` 服务可用且提供 `readImage` 时，才向 ACP adapter 注入 resolver（否则不声明 image 模态）；不写 `customAgents` 或任何外部 Agent 配置。
- 验证与测试：
  - 真实 DevEco CLI 端到端探测：发送 32×32 纯红 PNG，模型回复“红色”；发送 `form: 'instructions'` 上下文，模型回复约定代号 `DSH-CTX-51`；
  - H1 去重探测：仅在 cwd 放置 `AGENTS.md`、不发送任何 DSH 指令上下文时，真实 DevEco 原生加载并回复 `NATIVE-7421`，确认项目级指令不能再次转发；
  - 自动化测试覆盖 ACP 图片内容块与文本回退、图片 resolver/模态、用户全局指令去重与增量转发、项目级段过滤、预输出失败重试、attachments 服务缺失时不注入 resolver，以及 locale 键 parity；
  - 总测试数 71（含 hy4-flash 复审后的权限桥与协议修正测试）。

### 行为变化

- 仅当 catalog 探测到可用的 attachments 服务时才注入 resolver；标准 DSH 组合声明 image 输入模态，缺失 attachments 的组合回退纯文本模态。
- 只有包含非空文本或图片的直接用户消息才会触发外部提示；图片-only 消息现在可以发送。
- DSH 用户全局指令上下文不会进入 DSH profile 或 DevEco 配置；仅在当前会话请求中转发。项目级 `AGENTS.md`/`CLAUDE.md` 不由插件转发。

### 收尾修正：权限桥与协议可读性（hy4-flash 复审后）

- **权限 fail closed**：`allowed-once` 只映射 ACP `allow_once`，不再回退 `allow_always`；拒绝路径与 runtime-llm 回退只选择 `reject_*` 选项，无拒绝选项时不回传任何允许项，取消该轮并返回 `RUNTIME_PERMISSION_UNAVAILABLE`。
- **optionId 校验**：ACP `respondPermission` 只接受该权限请求提供的 optionId，未知 id 抛 `AgentRuntimeError('INVALID_ARGUMENT')` 且保留 pending 请求。
- **callId / toolName**：不再把外部 ACP `toolCallId` 作为 DSH `ApprovalRequest.callId` 传入；`toolName` 保持机器名 `name` 优先，仅当 `title` 与工具名不同时写入 `reason`，避免重复。
- **文档/契约**：runtime-acp README 标注工具调用为部分字段翻译、不投影为 DSH 工具卡；审查报告、架构文档与验收清单同步状态和更正（R1–R4）。

### 已知限制

- 尚未实现 DSH 工具/skills 的 MCP 工具桥：DevEco 不能调用 DSH 的工具、子代理/团队、Goal 或 skills，也不能读取 DSH skills 目录。
- 不转发完整 DSH system prompt、工具定义、历史对话或工具结果；只转发 DSH 用户全局指令段，避免项目指令重复注入，也避免 DevEco 被指向不存在的 DSH 工具。
- 图片仅支持 DSH 归一化后的 PNG/JPEG/WebP/GIF 附件；被 offload 或 ACP Agent 不支持的图片会变为占位文本。
- 适配器重连后当前用户全局指令上下文会重放一次；去重状态仅在进程内，未持久化到会话绑定。预输出错误后的重试可能与已部分送达的上下文重复一次，这是为避免静默丢失而选择的保守取舍。
- 文本-only 的 ACP Agent 在标准 DSH 组合下仍会看到 image 模态声明，实际图片会被替换为占位文本；模型模态声明尚未按每个 ACP Agent 的 `promptCapabilities.image` 收紧。
- DSH 审批只能授予一次，权限桥不提供持久“总是允许”；工具卡投影尚未实现时，外部 callId 不传入 DSH ApprovalRequest。
- 保留 v0.1.3 的限制：密钥环境变量、图标编辑、密钥 UI、已删除 DSH 会话的旧绑定清理仍未实现；界面视觉原生感不是本版目标。

## [0.1.3] - 2026-12-16

本版本聚焦“现有 Agent 可持续使用”的使用体验：会话跨重启恢复、启动环境编辑和包默认 Agent 原位重置。

### 新增

- ACP runtime 实现 `resumeSession()`：
  - 优先 `session/resume`（不重放历史），否则回退 `session/load`；
  - 恢复后重新接入活动会话更新路由，并应用请求的模式、模型与思考档位；
  - Agent 在 `initialize` 中声明 `sessionCapabilities.resume` 或 `loadSession` 时，runtime 动态增加 `resume` capability（DevEco Code 可达 tier B）。
- 跨重启会话绑定：
  - `AgentRuntimeLlmAdapter` 支持可选的 session binding store 与启动配置 `fingerprint`；
  - `AgentCatalogService` 通过 `ctx.storageDomain` 打开自有 domain `dsh_agents_sessions`，持久化 DSH session → `runtimeId` / `runtimeSessionId` / `cwd` / `fingerprint`；
  - DSH 重启、runtime 重建和 ACP `session/close` 后继续原 DSH 会话时自动尝试恢复；
  - 临时恢复失败保留绑定并报错；明确已失效/不支持时清理绑定并报错一次，下一次提示新建外部会话；
  - storageDomain 缺失或不可写时降级为无持久化，不影响 Agent 正常对话。
- Settings → Agents 编辑表单新增：
  - 非敏感环境变量编辑（每行 `NAME=value`，支持注释/空行，校验非法行和重复变量名）；
  - 系统 shell 模式（自动 / 开启 / 关闭），保留默认不写 `shell` 字段的语义；
  - Test connection、保存和行级测试共用同一份启动配置；修改环境变量或 shell 会重置发现模式。
- 包默认 Agent 支持行级 **Reset to default / 恢复默认**：
  - `AgentView.canResetToDefault` 标记已修改且存在包默认定义的 Agent；
  - `resetDefault` RPC 原位置换为当前注册的包默认定义，不改变 Agent id；
  - 工具栏 **Restore package defaults** 继续负责恢复缺失项。
- 测试覆盖 ACP resume/load 回退与能力拒绝、runtime-llm 绑定保存/恢复/失效清理、catalog 的 storageDomain 绑定存储与降级、Agent 表单 env/shell 编辑和重置；总测试数 57。

### 行为变化

- 修改环境变量或 shell 属于运行相关字段变化，保存前会确认会话可能中断；只修改名称、描述、默认模式仍不重建 runtime。
- 已修改的包默认 Agent 可以直接在位重置，无需先删除再恢复；工具栏 Restore 仍只补缺失项，不覆盖已有定义。
- ACP runtime 的 `resume` capability 在连接并完成 `initialize` 后按 Agent 实际能力动态加入；未支持恢复的 ACP Agent 不会保存会话绑定。
- 兼容性：在 DSH 0.3.0-rc.3 上确认 `dsh-agents-bundle` 0.1.3 及其 `agent-runtime` / `agent-catalog` / `agent-mode` / `agent-deveco` 行均为 active，Settings Agents 与 composer overlay slots 均正常注册；rc.2→rc.3 的升级变更不涉及本插件使用的接口。

### 已知限制

- Settings 暂不编辑密钥环境变量、图标；密钥不应写入 `launch.env`，后续计划通过 `ctx.credentials` 记录实现。
- 恢复失败时本轮对话返回错误；明确失效的绑定被清理后，下一条用户消息才会新建外部会话。
- 已删除的 DSH 会话可能留下绑定记录，当前不自动清理。
- `session/load` 回退依赖已固定的 ACP SDK 活动会话接入行为；通用 Agent 的恢复能力仍以各自 ACP 实现为准。
- Agent 仍仅支持 ACP 协议。

## [0.1.2] - 2026-12-16

本版本聚焦“从安装插件到开始使用”的初始化流程、Agent 就绪检查，以及所有 Agent 同权编辑/删除。

### 新增

- Settings → Agents 顶部新增“开始使用”引导：显示 Host 连接、可用 Agent、连接测试状态，并提供“新建会话”入口；引导可收起，并通过“快速开始”重新打开。Host 尚未加载时显示完整重启 DSH 的提示，而不是直接暴露 HTTP 405。
- 所有 Agent 行都支持 **Test connection**（包括 `agent-deveco` 子 bundle 提供的 DevEco Code），探测失败后可以直接重试。
- 探测增加超时和取消：Host 配置 `probeTimeoutMs`（默认 `30000`），RPC 区分 `probe-timeout` 与 `probe-cancelled`；超时/取消不等待外部 CLI 配合即返回调用方；Windows 下关闭探测会终止 CLI 进程树，修复取消后重新测试卡住的问题；CLI 不存在时给出可读错误。
- Agent 包提供的默认定义第一次加载时种入本地 `customAgents` 定义表，`seededDefaults` 记录已处理 id；之后所有 Agent 完全同权，均可在 Settings → Agents 直接编辑和删除。
- 新增 **Restore package defaults / 恢复包默认 Agent**：重新添加被删除的包默认 Agent，不覆盖仍存在的 Agent；要重置已修改的默认定义，可先删除再恢复。`restoreDefaults` RPC 与工具栏入口已接通。
- 引导中的“新建会话”按钮在 DSH `uiWorkspace` 可用时直接调用 `startSession()`；初始化完成标准为在新会话中选择外部 Agent 并收到第一条回复。
- 新增 Host 种入/生命周期/探测测试与客户端草稿、错误映射、生命周期测试；总测试数 47。

### 行为变化

- 修改 name、description、defaultModeId 等元数据不再卸载或重建 Agent runtime，也不会关闭现有 ACP 会话；Provider 显示名和 fallback model 名会原地刷新。
- 只有 protocol、launch、modes、capabilities、version、metadata、contextWindow、discoverModels 等运行相关字段变化时才重建 Agent，并在保存前提示现有会话可能中断。
- 探测失败不再作为永久状态保留：行级或编辑表单中的 Test connection 可随时重试。
- 包提供的 Agent 不再有“只读模板”特殊通道；编辑或删除种入后的 DevEco Code 与本地添加的 Agent 行为一致，`agent-deveco` 子 bundle 卸载后已种入的 Agent 定义仍作为本地定义存在。

### 已知限制

- Settings 暂不编辑环境变量、密钥、图标和 shell；已有 launch 字段在编辑和探测时保留。
- 初始化引导的“完成”以用户收到第一条回复为准，页面不会自动检测该回复；步骤状态只在当前页面生命周期和本地隐藏状态中维护。
- 删除种入后的包默认 Agent 不会自动恢复；可通过 **Restore package defaults / 恢复包默认 Agent** 手动恢复缺失的包默认 Agent，已有/已编辑的 Agent 不会被覆盖。
- Agent 仍仅支持 ACP；密钥管理留待后续版本。

## [0.1.1] - 2026-12-16

本版本把 v0.1 的 DevEco 单例原型重构为**接口驱动的 Agent catalog**，并加入 Settings Agent 管理页和本地添加 ACP Agent 能力。开发期核心与 DevEco 保持独立 bundle；默认发布 staging 把两者组合为单一 `dsh-agents-bundle`，内部保留显式的 `core` / `agent-deveco` 子 bundle 分界。

### 新增

- `dsh-agent-catalog`：通用 Host catalog 服务，负责 Agent 定义、Agent 包提供的定义与本地定义、协议 backend、运行时与 provider 路由生命周期，以及 owner-only `/dsh-agents` RPC。
  - 默认 ACP backend：模式、模型、思考档位探测；每个模式生成一个 DSH provider 路由；同一 Agent 共用 runtime session。
  - 本地 Agent 定义通过 `configEditor` 写入 volatile `customAgents` 配置；配置或包定义变化只重建受影响的 Agent。没有 enabled/disabled 状态。
  - RPC 支持 `list` / `probe` / `save` / `remove`，列表/保存/删除通过 Host `connection.rpc` 与客户端通信。
- Settings → **Agents** 页面（`dsh-agent-mode` 通过 `settings.section` 注册）：统一列出 Agent 包提供的 Agent 和本地 Agent；没有内置/外部分类，没有启用开关，不列出 DSH Native；本地 Agent 可添加、测试连接、编辑、删除。
- `dsh-agent-mode` 改为通用 catalog 驱动的 composer UI：移除 `deveco-` 前缀识别和所有 DevEco 硬编码；Agent/Mode/Provider 归属来自 catalog 元数据。
- `dsh-agent-deveco` 缩为 Agent 包：名称、默认命令、Plan/Build/Ask/Goal 模式、`deveco-*` provider id；保留 `__deveco_current__` 兜底 id。
- 新增 `dsh-agent-deveco-bundle` 作为开发期独立 bundle；默认发布 staging 输出单一 `dsh-agents-bundle`，顶层 `dsh.bundle.patch` 引用 `subbundles/core/cordis.patch.yml` 和 `subbundles/agent-deveco/cordis.patch.yml`，并生成 `subbundles.json` 与各自的 `bundle.json`。`--split` 仍可生成两个开发用 bundle。
- 新增 Host catalog、客户端 catalog 派生/store 和发布/split staging 组合测试；总测试数 41。

### 行为变化

- DSH provider 路由由 `dsh-agent-catalog` 根据 AgentDefinition 生成；DevEco 的四个 legacy provider id 保持不变，已有会话继续有效。
- 本地 Agent 的 provider id 由 catalog 生成并在配置中持久化；删除或改名 Agent 时应保留 provider id 以维持会话兼容。
- 编辑或删除正在使用的本地 Agent 会关闭该 Agent 的 ACP 会话；未改变的 Agent 不受影响。
- 发布包中的 DevEco Code 条目在 Settings 中不可编辑或删除，随整个 `DSH Agents` bundle 安装、卸载和升级；子 bundle 不能单独安装、卸载或启停。本地 Agent 的环境变量、密钥、图标和 shell 编辑未在 v0.1.1 UI 提供，已有 launch 字段会保留。
- DevEco fallback model 的显示名改为 `Current DevEco Code model`，id 仍为 `__deveco_current__`。

### 已知限制

- 本地 Agent 仅支持 ACP；非 ACP 协议 backend、Secret 管理、按模式的模型目录探测留待后续版本。
- `/dsh-agents` 使用低于生成 typed remote 的 connection RPC；DSH 升级时需要回归。
- Settings 页面、本地 Agent 流程和合并后的单 bundle 发布结构尚未完成本机 DSH 实机验收；需要更新单一 `dsh-agents-bundle`、移除旧的独立 `dsh-agent-deveco-bundle`（如已安装）并完整重启 DSH 后，按 `docs/acceptance-checklist.md` 验证。仅重新加载客户端页面的旧 DSH 进程会缺少新 Host 行，Settings 页面会报 `/dsh-agents/list` HTTP 405。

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
