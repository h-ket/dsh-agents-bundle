# Execution Record — v0.1.7

- 执行模型：**DeepSeek V4.1 Flash 1214**
- 日期：2026-12-17
- 主题：单 Agent 能力收束（只读上下文桥、DSH 凭据引用、ACP session/list 核对、生命周期补强）
- 定位：v0.1.7 是单 Agent 功能收束点；v0.1.8 只做封版、a11y/i18n、真实验收与文档冻结；v0.2 进入原生深度/多 Agent

## 1. 只读上下文桥（skills + Goal）

- `dsh-agent-tool-bridge` 为 `startSkillsMcpServer` 增加 `extraTools?: readonly ToolBridgeTool[]`，以便在相同只读服务器/安全层上注册额外工具；未改变工具协议或默认工具集合。
- `dsh-agent-catalog/src/skill-bridge.ts`：
  - 新增 `startDshReadOnlyBridge(ctx, dshSessionId, { includeGoal?, ...serverOptions })` 与 `goal_get` 只读工具；
  - 通过 `requireLiveAgent` 解析当前 DSH session agent，通过 `ctx.goals.get(agent)` 读取 GoalView（id、revision、objective、phase、activation、roundsStarted/maxGoalRounds、blockedReason、updatedAt）；
  - 无 Goal 返回 `No current DSH goal for this session.`；无 `goals` 服务抛受控 `ToolBridgeError('DSH goals service is unavailable.')`；不注册任何写入/修改工具；
  - 原 `startDshSkillsBridge` 保留为 skills-only 兼容入口；`index.ts` 导出新入口。
- 类型/服务/ACP backend：
  - `AgentToolBridgeMode = 'off' | 'skills' | 'context'`；
  - `AgentBackendContext.openToolBridge` 增加模式参数（默认 skills）；service 回调按 `context` 传入 `includeGoal: true`；`acp-backend.ensureMcpServers` 按 `currentDefinition.toolBridge` 传模式；
  - `normalizeAgent` 接受 `'context'`，旧值校验/归一化与 activation fingerprint（含 toolBridge）沿用。
- 客户端 `agent-mode`：
  - EN/ZH locale 新增 `formToolBridgeContext`（Skills + Goal (read-only MCP) / Skills + Goal（只读 MCP））、更新提示；
  - draftFromAgent/draftToPayload 保留 `context`，设置下拉增加第三项；表单仍只有一个下拉，不新增面板/入口；
  - 测试覆盖 context draft 往返、技能+Goal 选项、locale key parity。
- 测试：
  - catalog 新测试验证 `startDshReadOnlyBridge` tools/list（`skills_list`/`skills_load`/`goal_get`，均只读）、active goal 输出、无 goal 输出；`context` 模式 AgentView；
  - `smoke-capabilities` 更新为 `includeGoal: true`，经真实 ACP SDK + 真桥调用 `goal_get` 并验证 objective/phase。

## 2. DSH 凭据环境引用（secretEnv）

- 类型：`AgentLaunchDefinition.secretEnv?: Record<targetEnvName, credentialReferenceName>`；`AgentBackendContext.resolveSecretEnv?(secretEnv, signal)`。
- 校验与持久化：
  - `agent-catalog/src/service.ts` 新增 `asSecretEnvironment`：目标变量名和 DSH 凭据引用名均须匹配 `[A-Za-z_][A-Za-z0-9_]*`；`launch.secretEnv` 不得与 `launch.env` 同名；错误文本不含密钥；
  - `normalizeAgent`/`configOf` 保留 `secretEnv`（仅引用名）；activationFingerprint 包含 launch，引用变化会重建；
  - `acp-backend.sessionFingerprintOf` 加入排序后的 secretEnv 引用映射（只含引用名，不含密钥）。
- 凭据解析：
  - `AgentCatalogService.resolveSecretEnv` 使用 `ctx.get('credentials', false)` 的结构化 `resolve(ref)`（DSH `ctx.credentials`），在每个进程启动/重连时读取当前值；
  - 缺少 credentials 服务、未配置/空值、解析异常或取消 → 抛出只含目标环境变量名的可读错误，fail-closed；不缓存密钥、不记录/不返回原始错误值；
  - `AgentBackendContext` 由 `backendContext()` 注入 `resolveSecretEnv`，probe/activate 均可使用。
- 运行时：
  - `dsh-runtime-acp` 的 `StdioAcpTransportOptions` 新增 `envProvider?: () => Promise<Readonly<Record<string,string>> | undefined>` 与 `spawnImpl?`（测试注入点）；`connect` 改为 async，先解析 envProvider，再每次 spawn 合并 `{...process.env, ...env, ...providedEnv}`；关闭后重连会重新解析，支持凭据轮换；
  - `createAcpRuntime(definition, context)` 为带 secretEnv 的 Agent 提供 envProvider（调用 `context.resolveSecretEnv`）；缺少 resolver 时 fail-closed；probe/activate 都传 context；
  - `createAcpAgentBackend(runtimeFactory?)` 可注入 AgentRuntime（供生命周期测试/扩展），默认使用 `createAcpRuntime`；`probe` 接口签名增加可选 `context` 参数。
- UI：
  - Agent 表单新增“密钥环境变量引用 / Secret environment references”文本框（`NAME=REF`），draft secretEnvText 往返转换；`draftToPayload` 解析引用并拒绝无效标识符/与明文 env 重名；`validateDraft` 给出 locale 文案；明文 env 提示改为不得填写密钥；locale parity 自动覆盖新键；
  - 密钥值不会进入 AgentView、profile、RPC、日志、错误或 UI draft。
- 测试：
  - `agent-catalog`：secretEnv 校验（无效引用、与 env 同名拒绝）、AgentView 保留引用且不含 secret 值；通过 custom backend probe 验证 `resolveSecretEnv` 调用 DSH credentials、返回解析值、未配置引用报错且不泄露值、credentials 服务缺失 fail-closed；
  - `runtime-acp`：用 `StdioAcpTransport.spawnImpl` 注入 fake child，验证 envProvider 在每次 connect/spawn（含关闭后重连）被解析，合并 PLAIN_FLAG 与轮换后的 TEST_SECRET_TOKEN；
  - `agent-mode`：secretEnv draft/roundtrip、无效引用与重名冲突测试。

## 3. ACP session/list 与恢复核对

- `AgentRuntime` 新增可选 `listSessions?(options?: { cwd?: string }): Promise<readonly RuntimeSessionSummary[]>`；`RuntimeSessionSummary` 含 id/cwd/title?/updatedAt?。
- `AcpAgentRuntime.listSessions`：
  - 仅当 `initializeResponse.agentCapabilities.sessionCapabilities.list` 存在且非 false/null 时调用 `session/list`；未声明抛 `CAPABILITY_UNSUPPORTED`；
  - 传 `{ cwd? }`，按 `nextCursor` 分页并防重复游标/空/最多 100 页；映射 `sessionId`/`cwd`/可选 title/updatedAt，跳过畸形项；不创建/修改/删除会话；
  - fake ACP agent 增加可配置 list 声明与分页 handler；新增分页、cwd 传递与未声明拒绝测试。
- `runtime-llm`：
- `initializeSession` 中 resume 非明确失败时，如果 runtime 有 `listSessions`，以 `{ cwd }` 核对保存的 runtimeSessionId；只有完整成功的列表不含该 id 才判为 definitive（清理绑定并使用 cleared 文案）；列表仍含或列表抛错/协议错误则保留绑定重试；取消在 resume、恢复后与 list 阶段均返回 `RUNTIME_SESSION_RELEASED`（复审修正后口径）；
  - 新增测试：`session/list` 确认缺失清理绑定并下次新建；仍存在/查询失败保留绑定。
- 真实 DevEco：初始化声明 `session/list` 已在此前真实探测记录；本轮未执行真实 CLI `session/list` 实例级探测（自动化以真实 ACP SDK + fake agent 验证形状与分页，真实实例待授权探针/人工验收）。

## 4. ACP backend 生命周期补强

- `acp-backend` 抽出 `createAcpAgentBackend(runtimeFactory?)`；probe/activate 接受 factory（默认真实 `AcpAgentRuntime`）；`probeAcpAgent`/`activateAcpAgent` 的 `runtime.dispose?.()` 兼容可选 dispose。
- catalog 测试通过 mock runtime + 真实 `createAcpAgentBackend` 验证：
  - 同会话连续 prompt 只懒启动一次 `openToolBridge`，模式为 `context`，返回 URL 传给 `runtime.createSession`；
  - `releaseSession` 关闭桥并关闭 runtime session；
  - 下一轮同会话重新打开新桥/新 URL 并新建 runtime session；
  - `dispose` 关闭剩余桥、释放 adapter/runtime；
  - 覆盖此前 v0.1.5 复审 G7 指出的 acp-backend 路径测试缺口。

## 5. 依赖、脚本与版本

- 版本统一升为 0.1.7（根/10 包）；release 组合测试版本断言更新。
- `scripts/compat-probe.mjs` 运行时可读时新增 dsh-credentials/dsh-goal 契约特征检查。
- `scripts/smoke-capabilities.mjs` 覆盖 context 桥 goal_get。
- 未新增运行时依赖；仍对齐 DSH 0.3.0-rc.3、ACP SDK 2.15.0、Cordis 4.2.0、Schemastery 3.20.1、zod 4.6.6。

## 6. 测试与验证

- `compat:probe`：通过（含应用内置 Node 下运行中 DSH 0.3.0-rc.3 与 tool-skill/credentials/goal 源码特征；外部 Node 下源码检查明确 `runtimeChecks: skipped` + WARN）。
- 测试基线：**116 个通过**（五审/六审修正后；初始 v0.1.7 为 110）
  - runtime 6
  - agent-tool-bridge 9
  - runtime-acp 22（初始 +2；修正 +4）
  - runtime-llm 32（初始 +2；修正 +1）
  - agent-catalog 27（初始 +5；修正 +1）
  - agent-deveco 2
  - pack-harmonyos 1
  - agents-bundle 4
  - agent-deveco-bundle 2
  - agent-mode 11（新增断言，无新 test 数）
- `smoke:capabilities`：通过（skills + goal_get + 图片 + 断连重连）。
- `stage-local-bundle`：staged 版本 0.1.7（最终输出为准）。

## 7. 仍开放 / v0.1.8 封版项

- v0.1.8（只修不加）：a11y/i18n、菜单焦点、错误/提示文案、V29 人工迭代器不消费清理、完整 CI、真实 GUI/权限/多模型/卸载回滚回归、验收与文档冻结。
- v0.2：按 ADR 做原生深度接入预研与多 Agent；工具卡/审批投影/真实 fork/handoff/侧聊/运行中注入仍不实现。
- `secretEnv` 依赖 DSH credentials 与配置好的引用；CLI 自身其他凭据来源不受此机制代理。
- `session/list` 仅用于核对；不向 UI 暴露历史列表/导入/fork。

## 8. 五审/六审复审修正（2026-12-17）

- **W1**：`StdioAcpTransport` 加 operation 代次与 pending env AbortController；`close()` 自增代次并中止 envProvider signal；`connect()` 在 envProvider resolve 后复查代次/信号，关闭后绝不 spawn；`envProvider(signal)` 接通 `resolveSecretEnv`。`AcpAgentRuntime.dispose()` 复用同一 disposePromise、等待在途 connecting（5s 上限防挂）、清理迟到 connection 并再次关闭 transport；connect/初始化各阶段后复查 disposed。新增 transport close-race 与 runtime dispose-race 测试。
- **W2**：`listSessions` 严格校验 `sessions` 数组、条目字段、`nextCursor` 类型；畸形响应/坏游标/重复游标/100 页上限均抛 `PROTOCOL_ERROR`；跨页 id 去重。`runtime-llm` 的 reconciliation 仅在完整成功列表确认缺失时清理绑定，任何列表错误保留绑定。新增畸形/坏游标/重复游标/100 页/重复 id 测试。
- **W3**：取消错误码在 resume 等待、resume 返回后的 ensureActive、list 返回后与 list 抛错路径均统一为 `RUNTIME_SESSION_RELEASED`；新增两阶段取消测试。
- **S1/W14/W16**：`asEnvironment` 统一标识符校验，env/secretEnv 内部及互相冲突按跨平台 casefold 检查；`activationFingerprintOf` 对 env/secretEnv 键排序 canonical 化；新增非法 env 名/大小写冲突/内部重复/指纹键序测试。文档明确 `secretEnv` 合并优先级高于 process.env，PATH/HOME/NODE_OPTIONS 等保留名需谨慎。
- **W4/W5/W15/W17/W19**：修正 acceptance/architecture/runtime-llm README 的当前态文档矛盾；表单 env/secretEnv/shell/toolBridge 改用显式 label+aria-describedby 并本地化 placeholder，行级测试错误映射本地化；桥默认版本与 README 升级 0.1.7；goal_get 输出 16k surrogate-safe 截断（`maxGoalChars`）；compat 探针降级显式 WARN + `runtimeChecks: skipped`。
- **W10**：`resolveSecretEnv` 改用 strict `ctx.get('credentials')` 并捕获缺失为可读 fail-closed 错误。
- **仍未修（留 v0.1.8 只修不加或后续）**：W6/W8/S3（list 无 signal/timeout、清绑定 best-effort close 旧 session）、W7（已完成跨页去重）/W9（MockAgentRuntime 未补 listSessions）、W12（工具 inputSchema 校验）、W18 剩余边界、S2 stderrTail 遮蔽、S4/S5/S6/S7 部分测试、H4 八类低层扩展面完整探针、真实 DevEco session/list 实例级探测。
