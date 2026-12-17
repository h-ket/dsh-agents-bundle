# Execution Record — v0.1.6

- 执行模型：**DeepSeek V4.1 Flash 1214**
- 日期：2026-12-17
- 主题：可信的通用底座（闭环复审可靠性缺陷、只读 capability bridge、兼容/冒烟门禁、v0.2 原生接入预研）
- 版本状态：内部开发检查点；未提交、未打 tag 时以最终 git 状态为准
- 依据：v0.1.5 三审/四审记录、v0.1.6 方向计划、[v0.2 原生深度接入 ADR](design/v0.2-native-integration.md)

## 目标与边界

做：修复 v0.1.5 复审仍未闭环的输入/状态/错误/桥安全问题；把只读 skills 桥泛化为只读 capability bridge；对齐 DSH 技能可见性；升级到 DSH `0.3.0-rc.3` 并建立兼容/冒烟门禁；完成原生深度接入预研结论。

不做：多 Agent 蜂巢/控制台、写/命令执行工具、通用 DSH 工具桥、Tool card 投影、真实 fork/handoff/侧聊、重新实现整条 dsh-acp-adapter 功能；不修改 DSH 核心或外部 Agent 配置。

## 实现记录

### 1. runtime-llm（V6/G4/G19/V23/M1c）

- 增加 `initializing` 占位：同一 DSH session 第二个并发 stream 得到 `RUNTIME_SESSION_BUSY`，不再重复创建/泄漏外部会话。
- `initializeSession` 抽出并在每个 await 后检查初始化 signal；`releaseSession`/`dispose` 中止在途初始化、等待其清理，关闭已打开的 runtime 会话并移除绑定；finally 仅在 entry 仍归当前 adapter 所有时持久化上下文状态，避免为已释放会话写回绑定。
- bridge 失败仍映射 `RUNTIME_TOOL_BRIDGE_UNAVAILABLE`，不占位、不缓存失败，下一次调用可重试。
- `RUNTIME_ERROR_CODE_ALIASES` 将 `CAPABILITY_UNSUPPORTED`/`INVALID_ARGUMENT`/`SESSION_BUSY`/`PERMISSION_UNKNOWN`/`PROTOCOL_ERROR`/`SESSION_NOT_FOUND` 归一为 `RUNTIME_*` 家族。
- `fallbackRejectOption` 只优先 `reject_once`；`reject_always` 仅在它是唯一选项时使用，否则 fail-closed（`RUNTIME_PERMISSION_UNAVAILABLE`）。
- M1c：`RuntimeLlmSessionBinding.instructionIds?: string[]`；session entry 记录已转发指令键并限制 128 条、倒出最旧项；无消息 id 的兜底键从完整 JSON 改成 SHA-256 内容摘要；恢复时载入 binding 的指令 ID，成功后增量持久化。
- 新增测试覆盖：指令跨实例去重、并发初始化、初始化期间 release、bridge 失败重试、错误码映射、permission fallback 两种边界。

### 2. runtime-acp（V7/V29 一部分）

- `selectModel` 在任何模型 RPC 前预检 `thought_level` 是否存在；缺失时直接抛 `CAPABILITY_UNSUPPORTED`，不先改模型。
- 模型写入成功立即更新 descriptor 与 `state.session.model`（移除旧 effort），再执行 effort 写入；effort 后续失败也不会把实际模型状态留成旧值。
- 不传 effort 切换模型时从 session 状态移除旧 effort，避免 provider/adapter 不一致。
- 新增异构能力矩阵测试：resume/load/image/http MCP 的 3 种组合独立验证 descriptor capability、mcpServers 过滤与图片/文本回退；新增无 effort 模型不半应用测试。
- 保留 v0.1.5 已完成的 pump 自愈、drain/draining、连接死亡重连/resume、mcpCapabilities 门控。

### 3. agent-catalog（V16/V24/G6/V8/M1c store）

- 配置写已在 v0.1.5 复审后串行化；本版补 provider 列表失败的 fail-closed 测试。
- `unregister` 对 `unregisterLlm`/`unregisterRuntime` 分别 try/catch 记录日志；`scheduleReconcile` 捕获 reconcile 失败并记录，队列不因单次失败永久 rejected。
- owner-only RPC 注册失败记录日志（不再静默吞）。
- `validateProviderIds` 在 `llm.listProviders()` 失败时抛 `provider-check-unavailable`，拒绝保存，避免保存时跳过冲突检查。
- `AgentSessionBindingStore`：`instructionIds` 可选字段校验（数组、最多 128 项、每项非空且 ≤512 字符），load/save 往返保留。
- `skill-bridge`：
  - `excludedSkillsFor(ctx)` 通过 `loader.entries()` 找到已加载的 `@deepseek-ai/dsh-tool-skill`（name 或 `/dsh-tool-skill` 后缀），读取 config/fiber.config 的 `excludedSkills`，按 kebab-case 过滤后取并集（fail-closed）；
  - `isSkillUsable` 镜像 DSH `usable()`：lookup 命名 host 且 `toolExecHosts.allowHostSwitch === false` 时，只允许无 resourceBase、URL 或同 host directory；
  - `skills.list/snapshot/get` 路径全部应用可见性；`host()` 错误不再吞；已知不可用/无会话/无工作目录抛受控 `ToolBridgeError`，不向外部泄露内部 dshSessionId。

### 4. agent-tool-bridge（通用只读 capability bridge + V17/V18/V19/V21 部分）

- 新增公开 API：`startToolBridgeServer`、`ToolBridgeTool`、`ToolBridgeToolResult`、`ToolBridgeError`、`RunningToolBridgeServer`；`startSkillsMcpServer` 改为构建两个只读工具并在通用服务器上运行，兼容旧 Skills API（新增可选 `maxConcurrentRequests`、`onError`）。
- 注册校验：工具名标识符合法、不可重复、`readOnly === true`；MCP tools/list 附带 `annotations.readOnlyHint: true`。
- 错误处理：未知工具/非对象 arguments 返回 -32602；工具执行中的意外错误只回 `The tool call failed.`，受控 `ToolBridgeError` 返回其消息；日志经 `onError`（默认 stderr，包含工具名）记录；HTTP 500 只回 `Internal error`。
- 请求与协议边界：JSON-RPC `2.0`/method/id 类型校验；initialize 返回服务器实际版本 `2025-11-25`；`mcp-session-id` 入站若提供必须匹配；`Content-Length > 1MiB` 预检 413（流式累计超限仍拒绝）；`maxConcurrentRequests` 默认 8，超出 429/-32000；未知方法 -32601。
- 取消/超时：每个带 id 的请求登记 AbortController 与工具超时；`notifications/cancelled` 按 requestId 中止并让原请求返回 -32800；`waitWithSignal` 即使后端忽略 signal 也能按时拒绝超时并返回 `The tool call timed out.`。
- 关闭：共享 closePromise 幂等；关闭时中止活跃控制器；closeAllConnections；移除 server error 监听。
- 测试：bridge 由 3 增至 9 项。

### 5. 依赖与门禁

- `pnpm-workspace.yaml`、`agent-catalog`/`runtime-llm` 的 dev/peer 依赖从 `0.3.0-rc.2` 更新为 `0.3.0-rc.3`；通过 DSH 应用内置 pnpm 执行 install，锁文件更新并包含 `dsh-agent-tool-bridge`（无 rc.2 残留）。
- 新增 `scripts/compat-probe.mjs`，并纳入 `workspace.mjs verify`（命令 `compat:probe`）：
  - 校验已安装 dev 包：`dsh-llm`/`dsh-agent`/`dsh-session` = 0.3.0-rc.3；Cordis 4.2.x、Schemastery 3.20.x、ACP SDK >=2.15.0（2.x）、zod 4.x；
  - 校验 `LlmAdapter`/`LlmError.fromFailure`/Cordis Context/Service/SessionId/ACP SDK agent+methods 运行时表面；
  - 若 `DSH_INSTALL_DIR` 可读（通过应用内置 Node 执行时），校验运行中 DSH 版本与 `dsh-tool-skill` 源码的 excludedSkills/allowHostSwitch/snapshot/isModelInvocable、`isSkillName` 约定。
- 新增 `scripts/smoke-capabilities.mjs`（`smoke:capabilities`）：
  - 真实 ACP SDK 的进程内 Agent，真实 `startDshSkillsBridge` 与 `AcpAgentRuntime`；
  - verify `session/new` 携带 http MCP 服务器；Agent 调 MCP initialize/tools/list/skills_list/skills_load 并返回成功；图片 part 送达；关闭 ACP 连接后下一轮自动重连/resume 并重新携带同一桥且技能工具仍可用。
- 包版本统一升到 0.1.6（根/10 个子包）；release 组合测试版本断言更新。

### 6. 文档

- 新增 ADR：`docs/design/v0.2-native-integration.md`（v0.1.6 保持 provider seam；v0.2 时间盒评估原生深度接入；Go/No-Go 与产出物）。
- 更新 `docs/product-principles.md`（竞品参照与竞争判断）、`docs/architecture.md`、`docs/acceptance-checklist.md`、`README.md`、`CHANGELOG.md`、各相关包 README。
- 本文件记录执行过程；处理了 v0.1.5 复审的 V6/V7（部分）、V8/G6、V15/V16/V18/V19/V21 部分、V23/V24、M1c/M2/M3/H4/M5 与 `dsh-acp-adapter` 对照研究结论。

## 验证结果（最终跑完更新）

- 自动化测试：**101 个通过**
  - runtime 6
  - agent-tool-bridge 9
  - runtime-acp 16
  - runtime-llm 29
  - agent-catalog 21
  - agent-deveco 2
  - pack-harmonyos 1
  - agents-bundle 4
  - agent-deveco-bundle 2
  - agent-mode 11
- `compat:probe`：通过（普通 Node 检查开发包/SDK；应用内置 Node 实读运行中 DSH `0.3.0-rc.3` 与 tool-skill 源码，通过）。
- `smoke:capabilities`：通过（会话级桥、技能工具、图片、断连重连）。
- `stage-local-bundle`：staged release 版本 0.1.6（见最终输出）。

## 仍开放 / 明确延期

- v0.2 原生深度接入（ADR 方案 B）：尚未进入实现，仅完成决策与边界分析；需先做时间盒 spike。
- V29 手工持有 ACP 生成器迭代器且不消费/不 return 时的清理：shipped for-await 路径正常，公开契约边界留在文档/后续。
- V21/V22 桥协议仍需完整 MCP 规范（SSE/progress/resources/prompts）时再扩展；当前为只读最小子集，已补主要校验/取消/超时。
- V25/V26 a11y/i18n、V27 真实 CLI 全能力 smoke/CI、V28 打包边缘、V30 部分格式规范化细项未在本版全面处理。
- runtime-acp 不在本版建立 DSH catalog health 订阅；连接死亡在下一操作自动恢复已有测试，主动健康监控可作为 v0.2 一部分评估。
- 真实登录环境下的 GUI 验收、真实模型多轮协作、真实 DevEco session/list/fork 调用未在自动化中覆盖；`smoke-capabilities` 用真实 SDK + mock Agent 代替。
