# v0.1.4 收尾前修正执行记录

## 元信息

| 项 | 值 |
|---|---|
| 记录类型 | 执行记录（开发者对审查建议的处置与验证） |
| 执行模型 | **DeepSeek V4.1 Flash 1214** |
| 审查来源 | GLM-5.3《dsh-agents-bundle 多模型审查报告》（[multi-model-review.md](multi-model-review.md)） |
| 执行日期 | 2026-12-17 |
| 工作区状态 | v0.1.4 未提交改动之上继续修正；未 commit、未打 tag |
| 验证结果 | 首轮修正后 67 个测试；第二轮 hy4-flash 复审修正后 **71 个测试全部通过**（见文末第二轮记录） |

本记录只覆盖用户确认的“v0.1.4 收尾前修正”：H2、H3、M6，以及 H1 的真实验证与去重修正。H4、M1、M2、M3、M4、M5、M7、M8、M9 与 L 系列不在本轮处理范围，保持开放，见审查报告。

---

## 执行项 1：H2 — 预输出传输错误时指令上下文可能丢失

**状态：已修复（保守重试语义）**

### 问题复核

`runtime-llm` 原逻辑在 stream 的 `finally` 中仅以 `completed` 判断是否把 `promptContextIds` 写入 `entry.instructionIds`。ACP runtime 会把外层 `promptPromise` 拒绝转换为 `error` 事件 + `turn/end`，generator 正常耗尽，`completed` 仍为 `true`；如果请求在到达外部 Agent 前就失败，指令上下文会被错误标记为已发送，后续轮次不再补发。

### 修改

- 文件：`packages/runtime-llm/src/index.ts`
- 在事件循环中新增 `sawRuntimeActivity`：除 `turn/start`、`turn/end`、`error` 之外的任何 runtime 事件均视为产生 Agent 活动。
- 上下文 id 提交条件改为：

  ```ts
  if (completed && (finish.kind !== 'error' || sawRuntimeActivity)) {
    for (const contextId of promptContextIds) entry.instructionIds.add(contextId)
  }
  ```

  即：在产生任何 Agent 活动前以 `error` 结束的轮次，不提交尚未确认送达的上下文 id；下一条提示会重新携带它们。产生过任何活动，或轮次不是 error 结束时，照常提交，避免后续每轮重复。

### 测试

- 新增：`keeps instruction context pending when a prompt errors before agent activity`
- 覆盖：第一轮 `error`（无任何活动）→ 第二轮相同上下文被重新发送 → 第二轮成功后被记录 → 第三轮不再重复发送。
- 现有“首次发送、重复不发送、新增仅发送新增”测试保持通过。

### 取舍与残余

- 若连接在已部分送达之后断开，重试可能使指令上下文重复一次；这是在“静默丢失”与“最多重复一次”之间选择避免丢失的保守取舍，已写入 CHANGELOG 与验收限制。
- 已更新：`CHANGELOG.md`、`README.md`、`docs/architecture.md`、`docs/acceptance-checklist.md`、`packages/runtime-llm/README.md`、`packages/agents-bundle/release/README.md`。

---

## 执行项 2：H3 — image 模态声明与 attachments 服务可用性脱钩

**状态：已修复**

### 修改

- 文件：`packages/agent-catalog/src/dsh-context.ts`
  - 新增并导出 `canResolveDshImage(ctx)`：仅当 `attachments` 服务存在、非空且 `readImage` 为函数时返回 `true`。
- 文件：`packages/agent-catalog/src/index.ts`
  - 导出 `canResolveDshImage`。
- 文件：`packages/agent-catalog/src/service.ts`
  - `backendContext()` 在构建时调用 `canResolveDshImage(this.ownerContext)`；
  - 仅在可用时注入 `resolveImage`。缺失时 `AgentBackendContext.resolveImage` 为 `undefined`，`runtime-llm` 的 `resolveModel`/`listModels` 自动退回 `inputModalities: ['text']`，DSH 会自行将图片投影为文本占位，不再保留图片到 prompt 阶段才以 `RUNTIME_IMAGE_UNAVAILABLE` 失败。
- `resolveDshImage` 的运行时错误路径保留作为防御；`canResolveDshImage` 是声明阶段的可用性门控。

### 测试

- 新增：`only advertises image resolution when the attachments service can read images`
  - `{readImage() {}}` → `true`；
  - `{}` → `false`；
  - `undefined` → `false`。
- 既有 `reads retained DSH image attachments as base64 prompt data`、`reports a missing DSH attachments service clearly` 保持通过。
- 既有 runtime-llm 图片模态与文本回退测试保持通过。

### 残余说明

- 文本-only 的 ACP Agent（`promptCapabilities.image` 非真）在标准 DSH 组合下仍会看到 image 模态声明，实际会收到占位文本。这是保留的“尽量不失败”策略，已作为已知限制写入文档，未按每个 Agent 精确收紧模态。
- 已更新：`CHANGELOG.md`、`README.md`、`docs/architecture.md`、`docs/acceptance-checklist.md`、`packages/agent-catalog/README.md`。

---

## 执行项 3：M6 — locale 键 parity 无自动化测试

**状态：已补齐**

### 修改

- 文件：`packages/agent-mode/client.js`
  - 仅在 `__test` 测试出口增加 `localeDictionaries: AGENT_LOCALE_DICTIONARIES`，不改变运行时行为。
- 文件：`packages/agent-mode/test/client.test.mjs`
  - 新增测试：`all locale dictionaries expose the same message keys`
  - 以英文为基线，用排序后的键集对比所有语言（zh/en/ja/es/fr/de/ru/pt）的键集，断言深度相等；任何一侧漏键/多键都会失败。

### 测试

- agent-mode 测试数 9 → 10，全部通过。

---

## 执行项 4：H1 — DevEco 原生加载 `AGENTS.md` 的验证与去重修正

**状态：验证确认重复风险 → 已修正为只转发 DSH 用户全局指令段**

### 4.1 真实验证（probe）

- 临时创建目录 `.tmp-agents-native-probe/AGENTS.md`（探针结束后已删除），内容规定工作区代号为 `NATIVE-7421`；
- 启动真实 DevEco CLI ACP，仅传入的 cwd 指向该临时工作区，**不发送任何 DSH instructions 上下文**，提示“代号是什么？只回复代号本身。”；
- 实际输出：`PROBE_OUTPUT="NATIVE-7421"`；
- 结论：DevEco 原生读取项目 `AGENTS.md` 并遵循其规则；DSH 再转发项目级指令会造成重复注入（H1 确认）。
- 反证补充：此前探针在注入 DSH 上下文时得到 `DSH-CTX-51`，说明 DSH 转发链路可用；两次探测结合区分了“可用”与“不重复”。

### 4.2 修改

- 文件：`packages/runtime-llm/src/index.ts`
  - 新增 `isUserGlobalInstructionScope()`：解析 DSH `agent-instructions` 结构化 `changes[].scope`（以 NUL 分隔的目录 key）；`user-global`、`agents-global`、绝对执行主机 home 目录视为用户全局；项目相对目录不转发。
  - 新增 `splitRenderedInstructionSections()`：按 `changes` 顺序匹配 DSH 渲染的指令标题（`Instructions from:`、`Additional instructions from:`、`Updated instructions from:`、`Instructions removed:`），切分前导、每个文件段与末尾 `</system-reminder>`；支持 ` on host "..."` 后缀；匹配失败时返回 `undefined`。
  - 新增 `instructionContextText()`：
    - 非 `agent-instructions` 或无 changes 的 `form: 'instructions'` 消息：原样转发（保持兼容）；
    - changes 全部为用户全局：原样转发；
    - changes 全部为项目级：返回空文本，跳过转发（仍按消息 id 记录，避免反复处理）；
    - 混合：仅保留用户全局段；渲染文本无法可靠匹配时退回原样转发（避免错误丢弃指令）。
  - `buildPromptInput` 改为通过 `instructionContextText()` 取上下文文本。
- 不修改任何 DevEco 配置文件；过滤完全在每次请求的内存中完成。

### 4.3 测试

- 新增：`forwards only DSH user-global instructions and leaves project instructions to the external agent`
  - 混合 baseline：保留 `GLOBAL-RULE`，删除 `PROJECT-RULE` 与项目级标题；
  - 项目级更新消息：整段跳过，不再转发；
  - 后续轮次不重复转发用户全局上下文。
- 既有 `forwards workspace instruction context once and then only new context`、`keeps instruction context pending when a prompt errors before agent activity` 保持通过。
- 真实 DevEco 原生 probe 结果与新的过滤行为写入文档。

### 4.4 残余与注意

- 渲染段过滤依赖 DSH 当前 `agent-instructions` 的标题/排版格式；标题或格式变化时匹配失败会原样转发（不丢指令，但可能重新出现项目级重复），需在 DSH 升级兼容回归中关注。
- 仅转发 DSH 用户全局指令；未自带项目指令加载器的外部 Agent 将看不到项目 `AGENTS.md`（本版针对 DevEco，DevEco 已确认原生加载）。如未来接入非原生加载 Agent，需要按 Agent 提供 opt-in 或独立配置。
- 已更新：`CHANGELOG.md`、`README.md`、`docs/architecture.md`、`docs/acceptance-checklist.md`、`packages/runtime-llm/README.md`、`packages/agent-catalog/README.md`、`packages/agent-deveco/README.md`、`packages/agents-bundle/README.md`、`packages/agents-bundle/release/README.md`。

---

## 回归验证

| 包 | 测试数 | 结果 |
|---|---:|---|
| runtime | 6 | pass |
| runtime-acp | 9 | pass |
| runtime-llm | 20 | pass |
| agent-catalog | 13 | pass |
| agent-deveco | 2 | pass |
| pack-harmonyos | 1 | pass |
| agents-bundle | 4 | pass |
| agent-deveco-bundle | 2 | pass |
| agent-mode | 10 | pass |
| **合计** | **67** | **全部通过** |

- 测试数变化：63 → 67（runtime-llm +2：H2 预输出重试、H1 项目级过滤；agent-catalog +1：attachments 可用性门控；agent-mode +1：locale 键 parity）。
- 探针临时文件 `.tmp-probe-native-rules.mjs` 与 `.tmp-agents-native-probe/` 已清理。
- staged 安装包：`dist/local/dsh-agents-bundle`（版本 `0.1.4`）已在本轮修正后重新生成（见下方“Stage 记录”）。

## Stage 记录

- 命令：`node scripts/stage-local-bundle.mjs`
- 产物：`dist/local/dsh-agents-bundle`，`package.json` 版本 `0.1.4`；子 bundle 仍为 `core`、`agent-deveco`。

## 第二轮：hy4-flash 复审处置（DeepSeek V4.1 Flash 1214，2026-12-17）

复审来源：[multi-model-review.md](multi-model-review.md) 中 hy4-flash 的“复审：工具调用协议与可读性一致性”章节。开发方总体认同，按意见执行并记录如下。

### 权限桥 fail-closed（T1/T2）

- 文件：`packages/agent-catalog/src/dsh-context.ts`
  - `allowPermissionOption` 只接受 `kind === 'allow_once'`；移除 `allow_always` 与宽泛 `allow*` 回退，DSH `allowed-once` 不会被升级为永久批准；
  - `rejectPermissionOption` 移除 `options.at(-1)` 回退，只在 `reject_once`/`reject_always`/`reject*` 存在时返回；
  - 无拒绝选项时返回 `undefined`，由上层 fail closed。
- 文件：`packages/runtime-llm/src/index.ts`
  - `fallbackRejectOption` 同样移除 `options.at(-1)` 回退；
  - `permission/request` 无可用拒绝项时返回 `undefined` 路径，取消该轮并输出 `aborted`/`RUNTIME_PERMISSION_UNAVAILABLE`，不向外部 Agent 发送允许选项。
- 测试：
  - catalog 新增 `never upgrades a DSH allowed-once decision to ACP allow_always`、`fails closed when approval is unavailable and no reject option is offered`；
  - runtime-llm 新增 `fails closed when a permission request offers no reject option`（ScriptedRuntime 增加 cancel 时解除 pending permission 的测试桩支持）。

### 外部 callId 与可读性（T3/T5）

- `resolveDshPermission` 不再把 ACP `toolCallId` 传给 DSH `ApprovalRequest.callId`；待工具卡投影实现后再做显式映射。
- `toolName` 保留 `name` 优先、`title` 回退；`reason` 仅在 `title` 与 `toolName` 不同时传入，避免重复。新增 catalog 测试覆盖有 name/仅 title 两种载荷。

### 权限 option 校验（T6）

- 文件：`packages/runtime-acp/src/runtime.ts`
  - `pendingPermissions` 从回调 map 改为保存 `{ resolve, options: ReadonlySet<string> }`；
  - `respondPermission` 校验 optionId 必须属于该请求的 options；不匹配抛 `AgentRuntimeError('INVALID_ARGUMENT', ...)`，且保留 pending 以便随后用有效选项回答；
  - 关闭/销毁时统一调用 `pending.resolve(undefined)`。
- 测试：`bridges ACP permission requests through respondPermission` 增加非法 optionId 拒绝断言后，再以有效 `allow` 完成。

### 文档与契约可读性（T4/R1–R4）

- `packages/runtime-acp/README.md`：工具调用翻译标注为部分字段，明确当前不投影到 DSH 工具卡。
- `packages/runtime-llm/README.md`、`packages/agent-catalog/README.md`、根 `README.md`、`docs/architecture.md`、`docs/acceptance-checklist.md`、`CHANGELOG.md`：同步 fail-closed 权限语义、callId 暂不传递、toolName/reason 语义与测试数。
- 根 `README.md` 开头改为中性个人实验项目说明（R3）。
- `docs/architecture.md` 版本章节调整为 v0.1.4 → v0.1.3 → v0.1.2（R2），补充第二轮复审修正说明。
- `docs/multi-model-review.md`：顶部状态说明、基线标注、H1/H2/H3/M6 已修复标记、M9 原文更正（R1/R4），并追加“复审处置记录：DeepSeek 对 hy4-flash 审查的确认与执行”。
- T4 的 RuntimeEvent 字段完整性与 T3 的长期 call id 映射留待工具卡投影阶段，不作为本轮范围。

### 回归验证

- `node scripts/workspace.mjs verify`：**71 个测试通过**（此前 67；runtime-llm 20→21，agent-catalog 13→16；runtime-acp 9 保持，新增断言在既有权限测试内）。
- 未改现有版本号 `0.1.4`，未 commit、未打 tag；重新执行 `node scripts/stage-local-bundle.mjs` 同步 staged 产物。

## 未处理项（保持开放）

- H4：DSH 八类低层扩展面的自动化 `compat-probe`；
- M1a/M1b/M1c：绑定生命周期、早期绑定静默 no-op、指令去重状态持久化；
- M2：devDependencies 升到 rc.3；
- M3：ACP SDK `attachSession` 版本断言；
- M4：`quoteCmd` 在 cmd.exe 中的引号转义；
- M5：真实 CLI 能力冒烟脚本常驻化（当前 v0.1.4 probe 仍为一次性探针）；
- M7：`client.js` 分区/可维护性；
- M8：指令/图片隐私提示；
- M9：`allow_always` 权限持久许可通道仍待设计（本轮已修正为 fail closed，不把一次性批准升级为 allow_always）；
- L1~L14：低优先级/观察项，见审查报告。

---

*执行与记录编写：DeepSeek V4.1 Flash 1214（开发执行模型）。审查与建议来源：GLM-5.3。*
