# v0.1.5 开发执行记录

## 元信息

| 项 | 值 |
|---|---|
| 执行模型 | **DeepSeek V4.1 Flash 1214** |
| 日期 | 2026-12-17 |
| 主题 | 按会话、默认关闭的只读 DSH skills MCP 桥（v0.1.5） |
| 基线 | v0.1.4（commit `f1fac44`, tag `v0.1.4`） |
| 自动化验证 | `node scripts/workspace.mjs verify`：**85 个测试通过** |

## 实施内容

### 1. 新核心包 `dsh-agent-tool-bridge`

- 纯 Node 手写 Streamable HTTP MCP 最小实现，无新增第三方依赖：
  - 每个实例仅监听 `127.0.0.1` 随机端口，路径为 `/mcp/<随机 token>`；未认证路径 404，`GET` 405，请求体上限 1 MiB；
  - 支持 `initialize`（回显客户端协议版本）、`ping`、`tools/list`、`tools/call`、通知（202）；
  - 工具：`skills_list`、`skills_load`（模型侧在 ACP `name: dsh` 下可见为 `dsh_skills_list`、`dsh_skills_load`）；
  - 支持重复 `initialize`（ACP 会话恢复后重新初始化）与 `notifications/cancelled` 忽略；
  - 后端异常转为 MCP `isError: true` 结果；目录/正文按可配置字符数截断并标记；
  - `close()` 调用 `server.closeAllConnections()` 并关闭监听。
- 新包测试覆盖协议、鉴权、405/404、重复初始化、tools/list、skills_list/load、缺失 skill、未知工具/方法、失败转换、截断和关闭。

### 2. 运行时契约与 ACP 透传

- `dsh-agent-runtime`：
  - 新增 `RuntimeMcpServer`（stdio / http / sse）；
  - `RuntimeSessionOptions` 新增 `mcpServers`。
- `dsh-runtime-acp`：
  - 新增 `toAcpMcpServers`：stdio env/args、HTTP headers 转为 ACP schema 数组；
  - `createSession` 将 `mcpServers` 传入 `buildSession({cwd, mcpServers})`；
  - `resumeSession` 不再固定 `mcpServers: []`，改为传入调用方给的 `options.mcpServers`；
  - 测试覆盖 create 与 resume 两个方向的 MCP server 转换（HTTP headers、stdio env）。
- `dsh-runtime-llm`：
  - 新增 `resolveMcpServers(dshSessionId)` 选项；首次创建或恢复外部会话前解析；
  - 解析失败包装为 `RUNTIME_TOOL_BRIDGE_UNAVAILABLE`；
  - 有值时把 `mcpServers` 同时传给 `createSession` 与 `resumeSession`；
  - 测试覆盖新建与恢复时 `mcpServers` 都到达 runtime。

### 3. catalog、生命周期与设置

- `AgentDefinition.toolBridge?: 'off' | 'skills'`，默认等价 `off`，`off` normalize 为未设置；`AgentView` 暴露该字段。
- `normalizeAgent` 校验只允许 off/skills；`activationFingerprintOf`、`configOf`、`viewOf` 纳入该字段。
- `AgentBackendContext` 新增 `openToolBridge`；`AgentCatalogService.backendContext()` 绑定 `startDshSkillsBridge(ctx, dshSessionId)`。
- `acp-backend.ts`：
  - 每个 DSH session 懒启动/缓存一个 bridge handle；
  - 以 `resolveMcpServers` 把桥的 HTTP server 声明传给 adapter；
  - `releaseSession` 在 adapter 释放会话后关闭对应桥；
  - `dispose` 在 adapter dispose 后关闭全部桥；不启动任何后台端口除非实际 prompt 触发了已启用的 toolBridge。
- `startDshSkillsBridge`（catalog `skill-bridge.ts`）：
  - 通过 `ctx.skills.list/get` 读取技能，沿用 `ctx.agents.get(SessionId)`、`ctx.workingDirectory.host/ensure` 的 scope/cwd/host 规则；
  - 仅返回 `invocation.modelInvocable === true` 的 skills；
  - 动态解析活着的 DSH session，不缓存内容。
- 设置 UI（`dsh-agent-mode`）：
  - Agent 表单新增“DSH 工具桥”下拉：关闭 / Skills（只读 MCP），默认关闭；草稿往返保留字段；`runtimeSettingsChanged` 包含该字段；
  - ZH/EN 文案同步，locale parity 测试通过。
- 基础债：`AgentSessionBindingStore.load` 在 `ctx.agents` 可用且 DSH 会话不存在时惰性删除过期绑定（M1a）；`save` 在 storageDomain 缺失而跳过时发出一次告警（M1b）；补单测。

## 真机探测

- DevEco Code `0.3.0-stable` ACP `initialize` 显示 `mcpCapabilities: {http:true, sse:true}`。
- `session/new` 的 stdio 与 HTTP MCP server 均被真实 DevEco 发现并调用，工具返回 `PROBE-MCP-OK:FEASIBLE-731`。
- `session/resume` 跨 CLI 进程重新传入相同 HTTP `mcpServers` 后重新完成 `initialize -> tools/list -> tools/call`，输出 `AFTER-RESUME`。
- 新 `startDshSkillsBridge` + 真实 DevEco 端到端：DevEco 调用 `dsh_skills_list`、`dsh_skills_load`，最终输出 `BRIDGE-SKILL-OK`。
- 经实际 `AcpAgentRuntime` + `AgentRuntimeLlmAdapter`（`resolveMcpServers`） + 新桥 + 真实 DevEco：DevEco 调用 `dsh_skills_list/dsh_skills_load` 并输出 `RUNTIME-BRIDGE-OK`，确认 MCP 参数经 adapter→runtime-acp 转换后可用。
- 观察：DevEco 调用 MCP 工具时不会向 ACP 客户端发送 `session/request_permission`；因此 v0.1.5 只开放只读 skills。探测临时文件与目录已清理。

## 未完成 / 保持开放

- M2：`devDependencies`/`peerDependencies` 升到 0.3.0-rc.3（本机 lock/node_modules 仍为 rc.2，未单方面改 manifest 以免锁文件失配）。
- M1c：instructionIds 仅进程内，恢复时重放当前用户全局指令上下文一次。
- H4：`scripts/compat-probe.mjs` 自动化兼容探针。
- M5：常驻 `smoke-capabilities` 脚本（本轮探测仍为一次性脚本并已清理）。
- M3/M4/M7/M8/M9 与 L 系列低优先级项。
- 只读 skills 桥与 DSH consumer `excludedSkills`/工具可见性仍未完全对齐；未桥接 skills 相对资源；MCP 为最小 HTTP 子集（无 SSE server notifications/progress/resources/prompts）；未做通用 DSH 工具执行/写操作/子代理/团队/Goal/工具卡投影。

## 状态

- 版本 `0.1.5` 已应用到所有包及 release 组合测试。
- `verify`：**85 个测试通过**（首轮由 71 增至 79；复审修正后增至 85）。
- 尚未 commit、未打 tag；staged 产物已由 stage 脚本重新生成（若后续变更需重跑）。

---

## 复审修复记录（GLM 三审 / hy4-flash 四审反馈，DeepSeek V4.1 Flash 1214）

### V1/G1/G2：runtime-acp 轮级事件管线

- `dsh-runtime-acp` 去除 pump catch 的重复错误入队；`nextUpdate()` 拒绝只使 pump 继续读，`prompt()` 的 promise rejection 是 `error + turn/end` 单一来源。
- `prompt()` 引入每轮 turn 序号、activeTurn 标记、入口队列 drain、finally 排空；活跃轮之外的 SDK 更新仅应用 `current_mode_update`/`config_option_update` 状态副作用而不入 runtime 事件队列。
- 消费方提前返回/中止时在 finally 设置 draining、排空队列并发送 cancel；下一轮先等待旧轮终止（上限 5s），避免残留 turn/end 吞新消息。
- 新增测试：turn 级错误后连续两轮正常；提前中止后下一轮正常。

### V2：ACP 连接死亡自动重连

- `ensureConnection` 检测 `signal.aborted` 后执行 `detachDeadConnection`：关闭死连接与 transport、标记所有 attached 会话 detached、解除 pending permissions、结束在途轮；
- `ensureSessionAttached`/`reattachSession` 在下次 prompt/setMode/selectMode/resume 时重连并 `session/resume`（或 load）重挂 active session，重新传入 mcpServers 并恢复保有的 mode/model/effort；
- `pump` 在 `!state.attached` 时退出与停止错误重排；`resumeSession` 已有会话时先确保重挂。
- 新增测试：模拟连接关闭后 runtime 自动重连、重新 resume 并继续输出；resume 请求携带原 mcpServers。

### G3/V5：MCP 能力门控

- `toAcpMcpServers(servers, initializeResponse)`：stdio 始终发送；http/sse 仅当 Agent `mcpCapabilities` 相应布尔为 true 才发送；create/resume/reattach 全部应用。
- 测试：fake ACP Agent 不声明 http/sse 时仅发送 stdio；原有声明 http 的测试覆盖 create/resume。

### G5/V3、V20、V11：桥健壮性

- MCP HTTP server listen 后保留 log-only `error` 监听（close 完成时移除），避免 accept 期错误导致 DSH 宿主未捕获异常退出；
- `truncate` 按 UTF-16 代理对边界回退，不拆 emoji 等高/低位代理对；
- `SkillBridgeBackend.list` 改为返回 `{skills, complete}`；桥 `skills_list` 在 incomplete 时追加“skill discovery was incomplete”告警；catalog 技能后端优先 `ctx.skills.snapshot`（`complete === true`），无 snapshot 时回退 list 并视作 complete；
- bridge 测试增至 3 项，catalog 测试覆盖 snapshot 不完整告警。

### V4：配置写 lost-update

- `AgentCatalogService` 增加独立 `configQueue` 与 `withConfigQueue`，`idle()` 依次等待 reconcile queue 与 configQueue；
- `seedTemplateDefaults`、`save`、`remove`、`restoreDefaults`、`resetDefault` 全部经 configQueue 串行，编辑回调从 `current.customAgents`/`current.seededDefaults` 派生，不再使用入锁前的陈旧的 `next`；
- `withCustomWith` 可接受当前 raw 列表作为 base；
- 新增并发保存测试（延迟锁回调，两个 save 同时提交后两条定义均在配置与视图中）。

### 其余处理

- V9：`client.js` 两处未包裹的 slot 注册（`conversation.input.left`/`right`）加上 try/catch，单个失败不阻断后续注册。
- V10：`stage-local-bundle.mjs` 增加源/产物 mtime 新鲜度检查（dist 必须不早于 src）和 buildless index.js/client.js 必需文件检查；`agent-deveco-bundle/README`、根 README split 文档补 build 步骤。
- G8/V13/V14：根 README、验收清单、runtime-acp/runtime-llm README 的“工具桥未实现/旧绑定不自动清理”断言改为当前事实（只读 skills 默认关闭；agents 可用时惰性清理）。
- 测试基线由 79 增至 **85**（agent-tool-bridge 2→3、runtime-acp 10→14、agent-catalog 19→20；其余不变）。

### 仍开放（本轮未做）

- M1c 指令去重状态持久化、M2 devDeps rc.3、H4 compat-probe、M5 常驻冒烟脚本；
- V6 runtime-llm 并发创建占位、V7 model/effort 部分失败状态、V8/G6 `excludedSkills`/`usable()` 对齐（至少补限制文档）、G4 release 竞态；
- V17 安全属性测试缺口（1MiB/413、`RUNTIME_TOOL_BRIDGE_UNAVAILABLE`、acp-backend 桥生命周期等）、V18 错误卫生、V19 并发请求内存上限等低优先级项；
- G12/G13/G14/G15/G16 等低优先级协议/可读性项，以及 M3/M4/M7/M8 等；V9 仅代码修复，尚未新增 mock inject 抛错测试。
