# dsh-agents-bundle 多模型审查报告

## 元信息

| 项 | 值 |
|---|---|
| 审查对象 | v0.1.4 工作区（基于提交 `ec63903` / tag `v0.1.3` 之上的未提交改动） |
| 审查日期 | 2026-12-17 |
| 开发执行模型 | DeepSeek V4.1 Flash 1214（v0.1.0 ~ v0.1.4 全部代码、测试与文档的实际编写者） |
| 审查模型 | GLM-5.3（本报告作者；独立通读全部源码/测试/脚本/文档后出具） |
| 审查方法 | 静态通读 + 与运行中 DSH 0.3.0-rc.3 / ACP SDK 2.15.0 / DevEco CLI 0.3.0-stable 的实际行为交叉核对；不修改任何被审查代码 |
| 测试基线 | 审查时点 `node scripts/workspace.mjs verify` 63 个测试通过（后续修正与复审见文末） |

> 状态说明：本报告正文保留审查时点原文；已处置项在标题后标注“已修复/已更正”，并在文末追加执行记录与复审处置。审查时术语“工作区指令上下文”在修正后称“DSH 用户全局指令上下文”。

## 总体结论

架构分层正确且被真实遵守（核心包零 DevEco 引用，有测试兜底）；可逆性作为第一原则贯穿每个特性；能力声明诚实（tier 按实现推导）；文档纪律高于多数同类项目。**主要风险不在分层设计，而在：一个未验证的语义级重复（指令上下文）、一个指令丢失边界情况、image 模态声明与服务可用性脱钩、以及对 DSH 八类低层扩展面缺少自动化兼容探测。**以下问题按严重度分级列出，每条含位置、影响与建议。

---

## 一、高优先级（建议 v0.1.4 验收前或下一版本处理）

### H1. 指令上下文可能与 DevEco 原生 AGENTS.md 加载重复【已修复：用户全局指令转发 + 项目级去重，见执行记录】

- **位置**：`runtime-llm/src/index.ts` `buildPromptInput`（`form: 'instructions'` 转发）；`docs/architecture.md` v0.1.4 节。
- **问题**：DevEco Code 基于 OpenCode，OpenCode 系工具通常**自行在会话 cwd 读取 `AGENTS.md`/rules 文件**。会话 cwd 与 DSH 工作目录相同，因此同一份文件内容可能经两条路径进入外部 Agent：DSH 注入 → adapter 前缀转发（用户角色文本）；DevEco 原生加载（它自己的机制）。代号实验（`DSH-CTX-51`）证明转发**可用**，但不能证明**不重复**。
- **影响**：双倍上下文 token 消耗；两套"更具体的优先"框架互相声明优先权，优先级语义冲突；指令内容被外层框架改写后可能与 DevEco 原生解读不一致。
- **建议**：开一个真实 DevEco 会话，直接询问其可见的 workspace 指令来源数量/内容，对比"DSH 转发开/关"两种配置下的回复。若确认重复，将 DSH 侧转发范围收窄到 DevEco 看不到的链（如 DSH 执行主机变体），或做成每 Agent 可关的开关并入定义 schema。
- **状态**：已修复。真实 probe 确认 DevEco 原生加载项目 `AGENTS.md`；现只转发 DSH 用户全局指令段，详见执行记录与复审处置记录。

### H2. 指令上下文在传输级失败时可能永久丢失【已修复：预输出失败保持 pending，见执行记录】

- **位置**：`runtime-llm/src/index.ts` `stream()`：`completed = true` 在 for-await 正常耗尽时设置，随后 `if (completed)` 才标记 `instructionIds`。
- **问题**：ACP runtime 的 `prompt()` 在 `promptPromise` 拒绝时会推入 `error` 事件 + `turn/end(stopReason:'error')`，generator 照常走完 → `completed = true` → **指令 id 被标记为已发送**。若 prompt 请求实际从未到达外部 Agent（子进程启动即失败、连接断裂），这些指令在该 runtime 会话中永久丢失，后续轮次不会补发。用户 prompt 失败时用户可见可重发；指令丢失是静默的。
- **权衡**："绝不盲目重试"原则对 prompt 正确（可能已送达）；但指令上下文后果不同——丢失后无感知。若失败发生在中途（已送达但连接断），补发又会造成重复。
- **建议**：至少把该边界写进 `CHANGELOG`/README 已知限制（当前未记录）；更进一步可对"error 结束 + 无任何文本/思考事件产出"的轮次不标记 contextIds（强烈提示请求未达），有产出则标记（已送达）。
- **状态**：已修复。轮次在产生任何 Agent 活动前以 error 结束时保持上下文 pending；已补测试与文档。

### H3. `resolveImage` 无条件注入 → image 模态声明与 attachments 服务可用性脱钩【已修复：attachments 可用性门控，见执行记录】

- **位置**：`agent-catalog/src/service.ts` `backendContext()` 无条件传 `resolveImage`；`runtime-llm` 只要 resolver 存在就声明 `inputModalities: ['text','image']`；`resolveDshImage` 在 `ctx.attachments` 缺失时抛错。
- **问题**：在无 attachments 服务的组合里，adapter 仍向 DSH 声明接受图片。DSH 因此**不剥离**用户消息中的图片，运行时才在 prompt 阶段以 `RUNTIME_IMAGE_UNAVAILABLE` 失败——用户可见且难以理解。标准 DSH 组合恒有 attachments，故实际触发面窄，但这是"声明与能力不一致"的正确性缺口。
- **建议**：catalog 启动时探测 `ctx.get('attachments', false)` 是否可用，不可用时不传 `resolveImage`（adapter 自然回退纯文本模态，DSH 自行 strip 图片并放占位）。
- **状态**：已修复。仅在 `ctx.attachments` 可用且提供 `readImage` 时注入 resolver；无服务时回退纯文本模态。

### H4. DSH 八类低层扩展面无自动化兼容探测【结构性】

- **位置**：全项目；`settings.section`/`conversation.input.*` slots（含 priority -1 覆盖）、`connection.rpc` 自建 channel、`configEditor`+fiber entry、volatile config、`storageDomain`、`attachments`、`credentials`、消息 `source.form`。`docs/architecture.md` 已自认"比生成式 typed remote 更底层，升级需回归"。
- **问题**：rc.2→rc.3 的兼容确认是手工完成的（恰好 4 项变更都不相关）。八类接口任何一类形状变化都可能在升级后静默半失效（如 slot 仍在但 props 变化）。
- **建议**：把手工核对固化为 `scripts/compat-probe.mjs`：对每个扩展点做存在性/最小形状断言（slot 可注册并渲染、rpc 可挂、attachments 可读、storageDomain 可 open/close、settings.configure 可调），DSH 升级后跑一遍。预计半天工作量，把最大结构性风险从"全手查"变成"跑脚本"。
- **状态**：开放。

---

## 二、中优先级（v0.2.x 多 Agent 前应处理）

### M1. 绑定与去重状态的生命周期缺口（文档已部分承认）

- **M1a 遗留绑定**【已修复 v0.1.5：load 惰性删除，见三审核验】：已删除的 DSH 会话可能永久遗留 `dsh_agents_sessions` 记录（docs 已承认）。建议 load 时惰性校验 DSH 会话仍存在（`ctx.agents.get` / session store 查询），不存在则删除绑定；或接入真实删除事件。
- **M1b 早期绑定静默丢失**【新发现，未记录；已修复 v0.1.5：缺存储时一次性告警，见三审核验】：`AgentSessionBindingStore.openDomain()` 在 storageDomain 尚未挂载时每次调用都重试，但该窗口内的 `save()` 是 no-op 且**不报错**——挂载完成前建立的会话绑定静默丢失，重启后无法恢复。触发窗口小（挂载顺序），但行为是静默数据丢失，至少应记录；更好是 save 失败时记一条 warning 日志。
- **M1c 指令去重状态漂移**（仍开放）：`instructionIds` 仅内存；恢复后"重放一次当前上下文"意味着若 DSH 侧发生过多次指令更新（baseline + 多次增量），恢复后的外部会话只看到"当前"快照，与 DSH 日志的演进不一致。单 Agent 下可接受，多 Agent / 长会话下值得把"重放一次"改为"重放 baseline+全部增量"或持久化已发 id 集合。

### M2. devDependencies 钉 rc.2，运行环境 rc.3

- `engines.dsh` 使 peer 检查被忽略（语义上无害），但**编译/测试所针对的类型**仍是 rc.2，与运行时 rc.3 存在漂移窗口。roadmap 已列；建议尽快 bump 并跑全量 verify，确认无类型级破坏。属低成本高确定性维护。

### M3. ACP SDK `attachSession` 内部挂接点无保护

- `runtime-acp` 的 `resumeSession` 依赖 SDK 2.15.0 未公开的 active-session 挂接行为（文档已如实标注）。SDK 升级可能**静默**破坏 session/update 路由（事件丢失而非报错）。建议：在 runtime-acp 加 SDK 版本断言（非 2.15.x 时 console.warn 或 fail-fast），并把"resumed 会话能收到 update 事件"写进真实 CLI 冒烟脚本。

### M4. `quoteCmd` 使用 `\"` 转义，cmd.exe 语义不严格正确

- `runtime-acp/src/transport.ts`：cmd.exe 自身不以反斜杠转义引号，`\"` 的存活依赖子进程的 MSVCRT 参数解析。含双引号的可执行路径/参数可能被错拆。现实中触发面小（正则仅在含空白/特殊字符时启用引号），但这是 Windows shell 拼接的经典坑。建议改用 `""`（cmd 内部转义）或对引号用 `^"` 并补一个含引号路径的单测。

### M5. E2E 集成层缺失，v0.1.4 探测脚本未沉淀

- 63 个单测全部进程内；真实链路验证靠一次性授权探测（已随探测结束删除 `.tmp-probe-v014.mjs`）+ 手工验收清单。`scripts/smoke-deveco.mjs` 仍只覆盖文本 prompt，不含图片 parts/指令上下文/resume。建议把 v0.1.4 探测升格为常驻 `scripts/smoke-capabilities.mjs`（无 CLI 时自动 skip），使每版回归从"重写临时脚本"变成"跑既有脚本"。

### M6. locale 键 parity 无自动化断言【已修复：locale parity 测试】

- EN/ZH 字典 75/75 对齐只在开发过程中用一次性 `node -e` 核对过；`client.test.mjs` 无 parity 断言。键漂移（一边加了一边漏译）不会被测试捕获，只会在运行时显示原始键名。建议加一个测试：解析两个 locale 对象的键集合，断言双向相等。

### M7. `client.js` 单文件 ~2266 行

- 若 DSH 客户端插件存在单文件约束，至少应在文件内建立清晰的分区注释索引；否则 v0.2.x 多 Agent 会放大维护成本。属可管理的技术债，非阻塞。

### M8. 上下文转发的隐私边界未文档化

- workspace instructions（可能含项目敏感约定）经 prompt 流向外部 Agent 的云端模型；图片同理。这是用户知情选择，但 README/CHANGELOG 的已知限制里没有把它作为隐私考量列出。建议补一句，或在 Settings 表单/文档提示"外部 Agent 的模型提供方将看到转发的指令与图片"。

### M9. ACP 权限桥无法表达"总是允许"【体验项】

- `dsh-context.ts` `resolveDshPermission`：DSH approval 只返回 `allowed-once | rejected | cancelled | unavailable`，因此桥无法表达“总是允许”。审查时点的“即使 ACP 选项含 `allow_always`，桥也只会选 allow_once”描述不准确：若 ACP 只提供 `allow_always` 而没有 `allow_once`，原实现会回退到 `allow_always`（见 hy4 复审 T1）；只有同时提供 `allow_once` 时才不会升级。用户仍没有对外部 Agent 工具建立持久许可的正规途径，每个同类操作都弹审批；该体验缺口仍在，但已先修正为 fail closed，详见复审处置记录。

---

## 三、低优先级 / 观察项（择机处理或不处理）

| ID | 位置 | 内容 |
|---|---|---|
| L1 | `service.ts save()` | `validateIdentifier` 被调用两次（约 856/870 行），冗余无害 |
| L2 | `service.ts viewOf()` | `canResetToDefault` 靠 `configOf` 两次 JSON.stringify 键序一致判定——同函数生成所以稳定，但对未来重构脆弱；可改排序键的 canonical stringify |
| L3 | `runtime-llm buildPromptInput` | 每轮对全部投影历史 O(n) 扫描 pending 指令上下文；长会话有重复扫描开销，可缓存已扫 lastIndex（指令上下文按序追加） |
| L4 | probe 路径 | 同一 Agent 的行级 Test 与 save 自动探测可并发各自拉起独立 runtime/进程——浪费但无正确性问题（probe 无共享状态）；可加按 agentId 的探测互斥 |
| L5 | `transport.ts terminateProcessTree` | 非 Windows 分支 `kill()` 后不等待退出即 resolve；清理语义足够，严格说未确认终止 |
| L6 | `acp-backend.ts sessionFingerprintOf` | 指纹不含插件/backend 版本：插件升级后旧绑定按新语义 resume（如 v0.1.4 的指令重放、图片 parts）。是否故意（同 CLI 即可续）需澄清；若要隔离行为变化，把插件版本并入指纹即可 |
| L7 | README | 顶层堆叠 v0.1.4/v0.1.3/v0.1.2 三段定位叙事，扫读成本高；建议折叠为"演进摘要"+CHANGELOG 指针 |
| L8 | `pack-harmonyos` | 占位包每版同步 bump 版本；已声明占位，携带成本可接受 |
| L9 | `smoke-deveco.mjs` | 未覆盖 v0.1.4 新能力（与 M5 合并处理即可） |
| L10 | 仓库 | 无 CI（GitHub Actions）；push 无自动 verify。个人项目可接受，v0.2.x 前建议加最小 `pnpm run verify` workflow |
| L11 | 错误码 | `probe-timeout`/`probe-cancelled`/`RUNTIME_*` 等散布各包，无集中枚举表；客户端靠字符串匹配，漂移风险小但存在 |
| L12 | `catalog.test.mjs` | 以 `env.catalogFiber.entry = {...}` 直接改 fiber 作测试 seam——hacky 但受控，记录在案 |
| L13 | `transport.ts` env 合并 | `{...process.env, ...options.env}` 继承父进程全量环境属预期行为；指纹只覆盖定义 env 不含父环境漂移，可忽略 |
| L14 | 文档已知项 | 陈旧绑定清理缺失、密钥 env 不支持、无 MCP 桥、slot 覆盖升级脆弱、>1M token 压缩拒绝、reasoning 档位仅初始探测——均已在 docs 已知限制如实记录，本报告不重复立案，仅确认记录质量良好 |

---

## 四、正面确认（审查中验证成立的优势）

1. **分层零污染成立**：核心五包无 DevEco 字符串/前缀判断，且有测试兜底（client 0 DevEco 引用、native 哨兵 provider 测试）。
2. **可逆性纪律真实**：v0.1.4 两项能力均只走请求内存路径，不写 profile/外部配置；probe/会话的进程树清理闭环（含 Windows `taskkill /T /F`）。
3. **能力声明诚实**：tier A/B/C 按实现推导，缺 toolBridge 就承认；`resume` capability 由 Agent 实际协商动态授予。
4. **验证方法可敬**：真实 CLI 探测（红图→"红色"、代号→`DSH-CTX-51`、跨进程 resume 记暗号）而非仅 mock 自洽；探测结论回写文档。
5. **种子默认模型设计干净**：`seededDefaults` 幂等 + Reset/Restore 职责分离，消除了"包只读 vs 本地可写"的人为二分。
6. **测试增长健康**：41→63，每版新增能力均有对应测试先行或同步落地。
7. **会话绑定存储的并发与降级处理正确**：`openDomain` 的 opening 复用/关闭竞态处理经复核无误；storageDomain 缺失降级 no-op 不阻塞对话。

---

## 五、处置建议汇总（按顺序）

1. **立即**：H1 一次对话验证（成本最低、风险最新）；H3 小修（启动时按 attachments 可用性决定是否传 resolver）。
2. **v0.1.4 验收周期内**：H2 至少补文档记录；M6 加 locale parity 测试；H4 落地 `compat-probe.mjs`。
3. **下一版本（v0.1.5 候选）**：M1a/M1b/M1c 绑定生命周期收尾；M2 devDeps 升 rc.3；M5 探测脚本沉淀。
4. **v0.2.x 多 Agent 启动前**：M3 SDK 断言；M4 cmd 转义修正；M7 client.js 分区；M8 隐私提示；L10 最小 CI。
5. **战略层（需用户决策）**：M9 权限持久许可通道；以及"体验融合 vs 循环编排"的产品终点选型——当前 seam 的天花板是"外部 Agent 的体验装进 DSH 的壳"，工具调用投影才是通往后者的路径，v0.2.x 前应明确选边。

---

*本报告由 GLM-5.3 于 2026-12-17 出具；开发执行模型 DeepSeek V4.1 Flash 1214 对报告内容保留答复权。报告基于审查时点的工作区状态，后续修复后请在本文件追加"复审记录"章节标注处置结果。*

## 执行记录

开发执行模型 **DeepSeek V4.1 Flash 1214** 已处理本报告中的 H1、H2、H3、M6，详见 [execution-record-v0.1.4.md](execution-record-v0.1.4.md)。

---

## 复审：工具调用协议与可读性一致性

| 项 | 值 |
|---|---|
| 审查模型 | **hy4-flash**（本节作者） |
| 开发执行模型 | DeepSeek V4.1 Flash 1214（本节不修改代码） |
| 审查日期 | 2026-12-17 |
| 范围 | ACP 工具调用/权限协议、RuntimeEvent 契约、DSH approval 服务契约、文档与术语可读性一致性 |
| 依据 | 项目源码终态 + `@agentclientprotocol/sdk` 2.15.0 `zod.gen.js` schema + DSH rc.3 `dsh-user-approval` 源码；全量 verify 67 通过；staged 产物与源 dist SHA256 一致 |

### 结论概述

工具事件的**基础翻译正确**（ACP `tool_call`/`tool_call_update`/`permission/request` → `RuntimeEvent` 字段映射与 SDK schema 对齐），权限桥的主路径也按 DSH `allowed-once` 选择 `allow_once`。但在**回退分支存在两处 fail-open 风险**（与代码注释宣称的“failing closed”不符），以及**一篇已有审查结论的事实描述需要更正**；可读性方面主要是审查文档自身的状态/术语漂移和架构文档章节乱序。以下逐条列出。

### T1（高）：`resolveDshPermission` 的一次性批准可升级为永久批准

- **位置**：`packages/agent-catalog/src/dsh-context.ts` `allowPermissionOption()`（L23–27）与 `resolveDshPermission()` 的 `allowed-once` 分支（L122–124）。
- **证据**：DSH `ApprovalOutcome` 只有 `allowed-once` 一种授予（`dsh-user-approval/src/types.ts`:32，注释明言 “`'allowed-once'` is the only grant”），但桥的回退链是 `allow_once ?? allow_always ?? startsWith('allow')`。若某个 ACP Agent 的 `zRequestPermissionRequest` 只提供 `allow_always`（不提供 `allow_once`）——该 schema 的 `options` 是 `z.array`，无最小长度或必含 `allow_once` 约束——DSH 用户点一次“允许”，桥会把 `allow_always` 回给外部 Agent，等同于**永久授权**。这与 DSH 决策语义不符，是权限提升。
- **建议**：`allowed-once` 分支只接受 `allow_once`（或 kind 以 `allow` 开头且明确非 `always` 的唯一选项时也需拒绝并 fail closed）；绝不在该分支回退到 `allow_always`。

### T2（高）：`rejectPermissionOption` 在无拒绝选项时可能回退到“允许”

- **位置**：`dsh-context.ts` `rejectPermissionOption()`（L29–34），以及 `runtime-llm/src/index.ts` `fallbackRejectOption()`（L448–454）。
- **证据**：二者最终都 `?? options.at(-1)?.id`。若 ACP Agent 提交的权限选项列表里没有 `reject_*`（schema 不保证一定存在），最后一个选项可能是 `allow_once`/`allow_always`，于是：DSH 审批服务不可用、`agent` 不存在、审批被拒、或 handler 返回未知 id 等本应 fail closed 的路径，反而会向外部 Agent 回一个“允许”——`dsh-context.ts` 函数注释自称 “failing closed”，与实现不符。
- **建议**：回退到最后一个选项前先校验其 kind 语义；没有可用的拒绝选项时返回 `undefined`，让 ACP runtime 走 `outcome: 'cancelled'`（runtime.ts L665–667 已支持该路径）。

### T3（中）：`ApprovalRequest.callId` 命名空间错配，外部 ACP toolCallId 被当作 DSH ToolCallId

- **位置**：`dsh-context.ts` `resolveDshPermission()` 把 `toolCall.toolCallId` 原样作为 `callId` 传给 `ctx.approval.request()`（L112–116）。
- **证据**：DSH `ApprovalRequest.callId` 的契约是“links to an **already presented** tool call … lets a UI attach the prompt to the tool call **it already streamed**”（`dsh-user-approval/src/index.ts`:126–142），即本会话内已流式的 DSH tool call id。而本项目 runtime-llm 对 `tool/start`/`tool/update` 一律 `default: break`（`runtime-llm/src/index.ts` L943 附近），**从未向 DSH 投影任何 tool call**。因此 DSH 收到一个指向不存在 tool call 的 `callId`，审批 UI 无法关联，审计里留下悬空引用。
- **建议**：短期在外部 Agent 工具卡未实现前**不传 `callId`**，只保留 `toolName`/`reason`；长期实现工具卡投影时做显式 id 映射（ACP toolCallId → DSH ToolCallId）后再传。

### T4（中）：工具事件与 RuntimeEvent 契约有损，字段丢失已写入“已实现”清单

- **位置**：`runtime-acp/src/runtime.ts` `translateUpdate()` L778–799；`packages/runtime/src/types.ts` `RuntimeEvent` L138–153。
- **证据**：SDK `zToolCall` 含 `name`/`status`/`content`/`locations`/`rawOutput`，`zToolCallUpdate` 含 `name`/`kind`/`rawInput`/`rawOutput`/`locations`；当前 `tool/start` 只保留 `title`/`kind`/`input`，`tool/update` 只保留 `status`/`title`/`content`，其余字段静默丢弃。`runtime-acp/README.md`:9 却把 “translation of … tool calls” 列为 Implemented。虽然后续 runtime-llm 本来就不投影工具事件（已知限制），但契约层已经“有损且声称完整”，未来做工具卡投影时需要回头改两层类型。
- **建议**：README 改为 “tool call translation (partial fields; not projected to DSH tool cards)”；或在 RuntimeEvent 上补齐 `name`/`status`/`locations`/`rawOutput` 的可选字段，避免二次改契约。

### T5（中）：`toolName` 取机器名而非展示名，降低审批可读性

- **位置**：`dsh-context.ts` L104–109：`toolName = name ?? title ?? 'external agent tool'`。
- **证据**：ACP `name` 是工具的机器标识（如 `edit`、`bash`），`title` 是给人看的标题；DSH `ApprovalRequest.toolName` 契约写明用于 “presentation and audit”。当前优先取 `name`，审批 UI 与审计看到的是机器名；且当 `name` 缺失时又把 `title` 同时用作 `toolName` 和 `reason`（L104–117），出现内容重复。
- **建议**：优先 `title`，`name` 作为回退；`reason` 只在与 `toolName` 不同时传。

### T6（低）：权限请求处理缺少 option id 校验

- **位置**：`runtime-acp/src/runtime.ts` `respondPermission()`（L611–619）只按 requestId 取出 resolver 并解析，不校验 optionId 是否来自 `params.options`；对比 `runtime-llm` 的 `choosePermissionOption()` 会检查 `event.options.some(...)`。
- **影响**：调用方若传入任意 id，会被原样回给 ACP Agent。当前只有内部 adapter 调用，风险低，但契约一致性不一致。
- **建议**：在 `respondPermission` 保存 pending 请求时一并保存选项 id 集合并校验。

### R1（中，可读性）：审查报告正文状态陈旧，读者需跳到文末才能知道已修复

- **位置**：本文件 H2/H3/M6 仍以“开放问题”语气描述；表格“测试基线 63”与当前 67 不一致；“工作区指令上下文”术语与修正后的“用户全局指令上下文”不一致。
- **说明**：报告作为审查时点的历史快照，63 与旧术语本身正确；但正文没有就地标注已处置状态，只有文末“执行记录”指针，扫读时容易误判为未修复。
- **建议**：在 H1/H2/H3/M6 标题后追加 `【已修复，见执行记录】`；表格基线改为“审查时点 63，当前 67”；把“工作区指令上下文”统一为“用户全局指令上下文（审查时术语为工作区指令）”。

### R2（低，可读性）：架构文档版本章节非时间顺序

- **位置**：`docs/architecture.md` 章节顺序为 v0.1.4（L13）→ v0.1.2（L23）→ v0.1.3（L32）。
- **建议**：按 v0.1.4 → v0.1.3 → v0.1.2 排列，便于追踪演进。

### R3（低，可读性）：README 开头语气与全文定位冲突

- **位置**：`README.md`:5 “第一次向AI许愿得到的产品……过于粗糙，不建议实际使用！”与后文严谨的分层/测试/验收叙事并置。
- **建议**：将个人化免责声明移到文末“项目状态”段落，或压缩为一行中性的“个人实验项目，非稳定发布版”。

### R4（更正，事实）：原报告 M9 描述不准确

- **原描述**：“即使 ACP 选项含 `allow_always`，桥也只会选 `allow_once`”。
- **实际情况**：`allowPermissionOption()` 的回退链是 `allow_once ?? allow_always ?? ...`，只有在 `allow_once` **存在**时才成立；若 Agent 只提供 `allow_always`，桥会选中它（见 T1）。M9 的“安全默认正确”结论因此不总成立，应改为“仅有 allow_once 时安全；否则存在永久授权风险”。

### 正面确认

1. ACP `tool_call`/`tool_call_update` 到 `RuntimeEvent` 的字段映射方向与 SDK schema 一致（`toolCallId`→`callId`、`rawInput`→`input` 等），无字段错配。
2. 权限请求 Promise 在会话关闭时会被 resolve(`undefined`) 并转成 `outcome:'cancelled'`，无悬挂请求。
3. `RuntimeLlmPermissionHandler` 文档明确“未知 id 回退拒绝选项”，意图正确；问题只在回退实现（T2）。
4. capability 诚实：未实现工具卡投影就不声明 `toolBridge`，与分层原则一致。
5. 67 个测试全绿；staged 产物与源 dist 哈希一致，修复未停留在源码层。

### 处置建议

| 优先级 | 事项 | 备注 |
|---|---|---|
| 立即 | T1、T2 | 权限 fail-open，属安全语义，建议合并为一次小修并补对应单测 |
| v0.1.5 | T3、T4、T5 | 工具协议语义收敛；T3 可先在无工具卡时省略 callId |
| 文档整理 | R1、R2、R3、R4 | 纯文档，可随下次版本说明统一处理 |
| 低 | T6 | 与现有契约校验风格对齐时顺手修复 |

*本节由 hy4-flash 出具；未修改任何代码或文档正文（除本节追加）。*

---

## 复审处置记录：DeepSeek 对 hy4-flash 审查的确认与执行

| 项 | 值 |
|---|---|
| 执行模型 | **DeepSeek V4.1 Flash 1214**（开发执行模型） |
| 审查来源 | hy4-flash 复审（见上节） |
| 记录日期 | 2026-12-17 |
| 总体判断 | 认同 hy4-flash 复审的核心事实与优先级：T1/T2 为真实权限 fail-open，T3/T4/T6 成立；T5 部分认同并降为低优先级、保留 `toolName` 语义 |
| 验证 | `node scripts/workspace.mjs verify`：**71 个测试通过**（此前 67） |

### 已执行项

- **T1（已修复）**：`packages/agent-catalog/src/dsh-context.ts` 的 `allowPermissionOption` 只接受 `allow_once`，不再回退 `allow_always` 或宽泛 `allow*`。DSH `allowed-once` 在 ACP 只提供 `allow_always` 时改走拒绝选项；若没有拒绝选项则返回 `undefined`，由 runtime-llm fail closed。新增测试断言“不把 allowed-once 升级成 allow_always”。
- **T2（已修复）**：`rejectPermissionOption`（catalog）与 `fallbackRejectOption`（runtime-llm）移除无条件的 `options.at(-1)` 回退，只在存在 `reject_*` 语义选项时返回 id；无拒绝选项则返回 `undefined`，runtime-llm 取消当前轮并产生 `RUNTIME_PERMISSION_UNAVAILABLE`。新增 runtime-llm 测试覆盖“只有 allow 选项”的 fail-closed 路径。
- **T3（已按短期建议修复）**：`resolveDshPermission` 不再把外部 ACP `toolCallId` 作为 DSH `ApprovalRequest.callId` 传入；待外部工具卡投影实现后再做显式 ACP→DSH call id 映射。新增测试断言审批请求不含 `callId`。
- **T4（已修正文档）**：`packages/runtime-acp/README.md` 把工具调用翻译标注为部分字段翻译，明确当前不投影为 DSH 工具卡；未扩大 RuntimeEvent 契约字段（留待工具卡投影迭代）。
- **T5（按开发方意见降为低优先级并修正）**：保留 `toolName = name ?? title ?? ...` 的机器标识/审计语义；仅当 `title` 与 `toolName` 不同才写入 `reason`，消除 name 缺失时 `toolName`/`reason` 重复。新增 catalog 测试覆盖有 name、无 name 两种载荷。
- **T6（已修复）**：`AcpAgentRuntime` 的 `pendingPermissions` 保存每个请求允许的 optionId 集合；`respondPermission` 校验 optionId 是否属于该请求，不属于则抛 `AgentRuntimeError('INVALID_ARGUMENT', ...)` 且保留 pending 请求，让有效选项仍可回答。新增 runtime-acp 测试。
- **R1（已补标注）**：本报告顶部加入状态说明、基线标注，H1/H2/H3/M6 标题与状态加上已修复标记；M9 描述更正（R4）。
- **R2（已调整）**：`docs/architecture.md` 版本章节调整为 v0.1.4 → v0.1.3 → v0.1.2 时间顺序，并在 v0.1.4 节补充第二轮复审修正与测试数。
- **R3（已调整）**：根 `README.md` 开头改为中性的个人实验项目说明。
- **R4（已更正）**：本报告 M9 原文更正；确认原“只会选 allow_once”只在 `allow_once` 存在时成立。

### 发现的遗留说明

- runtime-llm 在无拒绝选项时通过 `runtime.cancel()` 结束该轮，返回 `RUNTIME_PERMISSION_UNAVAILABLE`；不会向外部 Agent 返回任何允许选项。该行为已写入 README/CHANGELOG 与验收限制。
- T1/T2 属协议边缘（外部 ACP Agent 自定义 options 形状），但安全语义应 fail closed；本次已修复并补测试。
- T4 的 RuntimeEvent 字段完整性、T3 的长期 ACP↔DSH call id 映射仍留待工具卡投影阶段。

*本轮执行与记录模型：DeepSeek V4.1 Flash 1214。*

---

## 三审：v0.1.5 只读 skills MCP 工具桥与全量回归核验（GLM-5.3）

| 项 | 值 |
|---|---|
| 审查对象 | v0.1.5 工作区（commit `f1fac44` / tag `v0.1.4` 之上的未提交改动，含未跟踪新包 `dsh-agent-tool-bridge`；增量约 681 行 + 新包约 373 行源码） |
| 审查日期 | 2026-12-17 |
| 审查模型 | **GLM-5.3**（本节作者；四个分域并行子审查（工具桥安全 / 历史修复核验 / UI 与打包 / 运行时链路）的结论经本模型逐条复核合并，标注【亲自重验】的条目为本模型二次独立验证） |
| 开发执行模型 | DeepSeek V4.1 Flash 1214（v0.1.5 全部代码、测试与文档的实际编写者） |
| 审查方法 | 静态通读（v0.1.5 全量 diff + 新包逐行）＋ 与运行中 DSH 0.3.0-rc.3 的 skills / workingDirectory / agents 服务契约及 `@deepseek-ai/dsh-tool-skill` 源码逐行比对 ＋ ACP SDK 2.15.0（root 入口 = v1 stable）zod schema 逐形状核对 ＋ 运行级探针（路径穿越、协议边界、事件管线故障注入）＋ `verify` 全量复跑；未修改任何被审查代码 |
| 测试基线 | `node scripts/workspace.mjs verify` **79 个测试通过**（Node v26.13.1，亲自实跑）；71→79 的 +8 分项经静态逐文件核验，与执行记录声明精确吻合 |

### 结论概述

v0.1.5 的工具桥**本体设计与安全基本面成立**：桥零文件系统访问，DSH `skills.get` 为注册表键语义（路径穿越实测探针全部落空）；192-bit CSPRNG token + `timingSafeEqual` + 仅回环绑定；`modelInvocable` 在 list 与 load 双重把关；`toAcpMcpServers` 与 ACP SDK v1 stable zod schema 逐形状合规，且 runtime-acp 测试经 `InProcessAcpTransport` 让 agent 侧真实执行解析，属双端真实往返而非 mock 自洽。桥的会话生命周期闭环正确，`toolBridge` 在 UI/catalog/指纹三端语义一致；`scope/cwd/host` 查询规则与 DSH 自身 `dsh-tool-skill` 逐行等价（但对齐存在已自认 + 新增维度的分歧，见 G6）。历史 15 项“已修复”声明经逐条核验**全部属实**，staged 产物哈希抽样全部一致。

本轮最重要的发现不是 v0.1.5 新代码，而是**历轮（含本模型首轮与 hy4-flash 复审）都漏网的既有缺陷**：runtime-acp 事件管线在单次 turn 级 ACP 错误后不可自愈——实证显示下一轮被残留事件误杀、再之后每轮永久挂起（G1，高）。其次是中止残留（G2）、mcpCapabilities 未门控（G3）、release 竞态（G4）、server error 监听缺失（G5）、skills 过滤对齐缺口（G6）、安全属性测试缺口（G7）、README/验收清单一处 v0.1.4 陈旧陈述与 v0.1.5 直接矛盾（G8）。

---

### 一、高优先级

#### G1. runtime-acp 事件管线在单次 turn 级错误后不可自愈【既有缺陷，历轮漏网；本轮实证】【亲自重验】

- **位置**：`packages/runtime-acp/src/runtime.ts` `prompt()` L541-549、`pump()` L749-771；`state.pump` 仅在 create L376 / resume L516 赋值，全文件无重启点；SDK 支点 `@agentclientprotocol/sdk/dist/v1/stable/bindings.js` L450-464（`prompt()` 失败 → `this.updates.reject(error)`）、L451（每次 prompt 前 `clearErrors()`）。
- **机制链**（逐环节核验）：ACP agent 对 `session/prompt` 返回错误 → ① runtime 的 `promptPromise.catch` 向 `state.queue` 压入一对 `{error, turn/end(error)}`；② SDK 同时 `updates.reject` → pump 的 `nextUpdate()` 拒绝 → pump catch **再压一对**后 async IIFE 返回——**pump 死亡且无任何代码重启**；③ `prompt()` 入口不清空队列，消费到第一对即结束，第二对残留。
- **实证**（InProcessAcpTransport + 真实 SDK 2.15.0，agent 对含 "fail" 的 prompt 抛错）：turn1 正常报错；turn2 的新消息被残留事件对立即终结（误报 `PROTOCOL_ERROR: Internal error`）；turn3 起每轮**无限挂起**——prompt RPC 实际送达且 agent 正常返回，但无人再翻译 stop 消息，runtime-acp 与 runtime-llm 均无轮级超时。
- **影响**：任何一次 turn 级失败（agent 内部错误、内容超限等）后，该 DSH 会话的外部 runtime 会话成为僵尸：下一轮假报错，再之后每轮挂死；release → 重开经持久绑定 resume 会生成新 pump、可以恢复，但无自动触发机制。SDK 每次 prompt 前 `clearErrors()` 说明队列本身按可复用设计，runtime-acp 的 pump 却不随错误重启。
- **建议**：① 错误对只保留单一来源（`promptPromise.catch` 与 pump catch 二选一，或以“本轮终止符已入队”去重）；② pump catch 后重启 pump（仅 disposed / 会话已替换时退出）；③ `prompt()` 进入时排空上一轮残留（与 G2 一并设计）；④ 将该故障注入沉淀为 runtime-acp 常驻负路径测试。

---

### 二、中优先级

#### G2. 用户中止后队列残留：下一条消息损失一次【G1 同族；实证】

- **位置**：`runtime.ts` L60-93（`AsyncEventQueue` 无排空接口）、L520-567。
- **实证**：忠实模拟 adapter 中止（signal abort → cancel → 生成器 return）：中止轮消费 turn/start 与部分 delta 后，下一轮输出 `turn/start` + 残留的 `turn/end(cancelled)`——用户新消息被上一轮残留立即吞掉，本轮真实回复从未到达；若 agent 在中止后继续产出，残留 delta 也会错误归属到新轮。中止风味取决于 DSH 侧 abort 时机（若仅 return 生成器，cancel 可能不发出，agent 跑完整轮、完整回复滞留队列）。
- **建议**：`prompt()` 进入时丢弃队列中上一轮的终止符与残余事件（或按代次标记事件归属）；与 G1 一并修复并补测试。

#### G3. `mcpServers` 未按外部 Agent 的 `mcpCapabilities` 门控【亲自重验】

- **位置**：`runtime-acp/src/runtime.ts` L281-285（create 恒附带）、L415（resume 恒附带）；全文件无 `mcpCapabilities` 引用（grep 证实）。
- **证据**：ACP v1 `initialize` 的 `mcpCapabilities` 默认 `{http:false, sse:false}`（`dist/v1/schema/zod.gen.js` L703-707，亲自核读）；项目 root import = v1 stable，该绑定层没有 v2 的 `assertSupportedMcpServers`。未声明 http 支持的 ACP Agent 收到 http 桥声明，可能拒绝 `session/new` 或静默丢弃。DevEco 声明 `http:true` 故当前不触发；但本项目定位是通用 ACP backend——H3 修的是“声明与能力脱钩”，这是同型的对端方向缺口。
- **建议**：`createSession`/`resumeSession` 前按 `initializeResponse` 的 `mcpCapabilities`（stdio/http/sse 分别）过滤不支持的类型，或在能力缺失时对 http/sse 桥降级为不附带并记录。

#### G4. `releaseSession` 与在途 prompt 创建的竞态可把已关闭桥的 URL 固化进会话【代码推演，未运行复现】

- **位置**：`agent-catalog/src/acp-backend.ts` L253-266；`runtime-llm/src/index.ts` L704-718（先取桥 URL 字符串）→ L772-774（createSession）→ L808（`sessions.set`，此后永不重解析）。
- **场景**：`session/disposed`（`service.ts` L417-425）或插件卸载恰逢该会话一个 turn 正在创建：stream 先拿到桥 URL，release 随即关桥，createSession 用已死 URL 建会话并存 entry → 该会话 skills 工具永久失效，无自愈。
- **建议**：release 时等待/中断在途创建；或在 entry 记录桥代次，发现桥已换代即失效并允许下一轮重解析。

#### G5. MCP 服务器运行期无 `error` 监听：accept 阶段错误可崩宿主进程

- **位置**：`agent-tool-bridge/src/index.ts` L344-352：`server.once('error', onError)` 仅覆盖 listen 阶段，成功即 `off`。
- **问题**：Node `net.Server` 在 accept 阶段（如 fd 耗尽 EMFILE）向实例 `emit('error')`；无监听器即未捕获异常 → **DSH 整进程崩溃**。概率低但影响面是整个宿主。
- **建议**：listen 成功后挂兜底 `server.on('error', ...)`（log-only，不退出）。

#### G6. 桥的 skills 过滤与 DSH `dsh-tool-skill` 规则未完全对齐【CHANGELOG 已自认一半；另一半为本轮比对新增】【亲自重验】

- **位置**：`agent-catalog/src/skill-bridge.ts` 全文 vs DSH `@deepseek-ai/dsh-tool-skill/src/index.ts` L91-111。
- **证据**：对 DSH 自身工具源码逐行比对——`scope/cwd/host` 查询规则**逐行等价**（host 命中 → `{cwd, host: host.id, scope: agent}`；否则 `ensure(agent, signal)`），`modelInvocable` 过滤等价。但 DSH 工具还有两个桥未实现的过滤：① consumer 配置 `excludedSkills`（用户可从模型工具中点名排除技能）——CHANGELOG:41 已自认；② **`usable()` 资源主机亲和过滤**（lookup 命名 host 且禁切换时，`resourceBase` 为“其他主机上的 directory”的技能被排除）——CHANGELOG 未点名此维度。结果：DSH 侧被策略排除的技能仍暴露给外部 Agent；跨主机 directory 资源的技能其正文可加载但引用文件在本机不可达。
- **建议**：桥读取 `dsh-tool-skill` consumer 的生效 `excludedSkills` 并复用同一 `usable()` 判定；至少把 ② 补进已知限制。

#### G7. 安全属性与错误路径测试缺口【合并四域发现】

已断言：404/405/202/-32601/截断标记/close 后拒绝/重复 initialize/桥 HTTP 端到端过滤与关闭/`toolBridge` 校验/`mcpServers` 双端 wire 形状。未覆盖：**1MiB/413 无测试**；`-32700`/`-32600`/批量数组无测试；`skills_load` 空名/201 字符校验无测试；`toolTimeoutMs` 从未被触发；closing 期 503 与 close 幂等无测试；**`RUNTIME_TOOL_BRIDGE_UNAVAILABLE` 全链无测试**（CHANGELOG:17 声明的错误码未被锁定）；**acp-backend 懒启动/缓存/release/dispose 的桥生命周期 53 行无任何经 `activateAcpAgent` 路径的测试**；`toolBridge` 纳入激活指纹的“改即重建”无直接断言；`ping` 有实现无断言。MCP 桥是对外部进程的协议端点，安全属性应优先补齐。

#### G8. 文档陈旧矛盾：README 与验收清单仍称“工具桥尚未实现”

- **位置**：`README.md` L250、`docs/acceptance-checklist.md` L171（v0.1.4 的“DSH 工具/skills 的工具桥（MCP 或等价机制）尚未实现”）与同文件 v0.1.5 节（README L54-61）直接矛盾；读者从“当前限制”节会得出 skills 桥不存在的错误结论。
- **建议**：改为“通用工具/团队/Goal 桥未实现；skills 已由 v0.1.5 只读桥提供（默认关闭）”。纯文档修正。

---

### 三、低优先级 / 观察项

| ID | 位置 | 内容 |
|---|---|---|
| G9 | `agent-tool-bridge/src/index.ts` L237-250 | `initialize` 回显任意客户端 `protocolVersion`（实测 `'1999-01-01'` 原样返回）；MCP 规范应回服务器支持版本。互操作影响轻微（服务器实际忽略版本） |
| G10 | 同上 L199-257 | 协议宽容群：未知工具 → `isError` 结果而非 `-32602`；initialize 前可 tools/call（无 `-32002` 门控）；`id` 非法类型不拒并原样回显。最小服务器的宽容性偏差，无安全影响 |
| G11 | 同上 L137-160 | 1MiB 在流中判定（非读前 Content-Length 预判），超限后继续排空才回 413；413 映射 `-32700` 语义略偏；无显式请求超时，慢速上传依赖 Node 默认 `requestTimeout`(300s)。仅 token 持有者可达，风险低 |
| G12 | 同上 L101-104 | 截断按 UTF-16 码元 slice 可拆分代理对（实测拆出孤立高位代理）；JSON 仍合法，仅边界字符损坏 |
| G13 | 同上 L214-220 + `skill-bridge.ts` L84/106 | 错误信息卫生：后端原始 `error.message` 与内部 `dshSessionId` 透传给外部 Agent；调用方输入原样回显进其模型上下文，构成有界提示注入回声通道（注入对象是其自身模型）。建议边界外错误统一泛化文案 |
| G14 | 同上 L301-312 | `mcp-session-id` 无条件返回且从不校验入站值（无状态服务器可省）；L308-311 `response === undefined` 分支不可达（死代码） |
| G15 | `agent-mode/client.js` L2092-2101 | toolBridge 下拉用 div+span 而非 `field()` 的 label 关联（沿袭 env/shell/modes 旧模式），屏幕阅读器无法关联标签 |
| G16 | 同上 L426-1213 多处 | composer 若干硬编码英文绕过字典（'No options'、'Model'/'Effort'、错误消息等）；README 已自述，中文界面仍显示英文 |
| G17 | `runtime-llm/src/index.ts` L688-694→808 | busy 检查在 entry 不存在时通过、多个 await 后才 `sessions.set`：并发同会话 `stream()` 可双 `createSession`，前者泄漏无人 close。DSH 是否可能并发未验证 |
| G18 | `runtime-acp/src/runtime.ts` L613-627 + `runtime-llm` L826-859 | agent 有 model 无 `thought_level` 而用户选 effort 时：第一轮设模型成功、effort 抛错且 `entry.runtimeModelId` 不回写 → 此后每轮重设+再抛。create 路径直接抛并关会话 |
| G19 | `runtime-llm/src/index.ts` L181-188 | `AgentRuntimeError` 的 code（INVALID_ARGUMENT 等）作为 LLM failure code 直达 DSH，与 `RUNTIME_*` 家族混杂，影响日志/展示一致性 |
| G20 | `packages/runtime`、`packages/runtime-acp` 的 package.json | 无 `engines` 字段（其余 8 包有）；宽松方向不齐，非本轮引入 |
| G21 | `scripts/stage-local-bundle.mjs` L100-108 | stage 仅检查 dist 存在性、无新鲜度/哈希校验：改 src 未重建即 stage 会静默陈旧。本轮实测无陈旧（哈希抽样 5/5 一致） |
| G22 | `agent-mode/client.js` L1405 | env 解析把 `#` 行当注释但 hint 未提示；`#` 开头的变量名理论上往返丢失 |
| G23 | 同上 L2282 | `'conversation.input.right'` slot 注册未包 try/catch（对照其余四处包裹）；若 inject 抛错，后续 model/hero/header 注册全部不执行。非 v0.1.5 引入 |
| G24 | `skill-bridge.ts` L104-108 等 | 杂项：`resolveDshCwd` 兜底是 DSH 自身工具没有的额外路径（自身工具 ensure 失败即失败；兜底保留 `scope`，层级正确，仅 cwd 可能不同）；`SkillBridgeSummary.path` 被收集但从不渲染（无泄漏，死数据）；桥目录无 DSH 工具的 per-description 500 字上限（有全局 16k 上限）；skills 服务缺失时桥仍声明（H3 同型，但标准组合恒有该服务，触发面远窄） |

---

### 四、历史项处置核验（15 项已修复声明 + 开放项抽查）

**H1 / H2 / H3 / M6 / T1-T6 / R1-R4 / M1a / M1b 全部 PASS**，逐条有源码行与测试证据。要点：H1 只转发用户全局段，项目级依赖 DevEco 原生加载并有 NATIVE-7421 去重探测记录；H2 仅“error 结束且无任何 Agent 活动”时保持 pending；H3 `canResolveDshImage` 门控；T1 仅 `allow_once` 绝不升级为 `allow_always`；T2 catalog 与 runtime-llm 双处无 `at(-1)` 回退、无拒绝选项时 `RUNTIME_PERMISSION_UNAVAILABLE` fail closed；T3 不传 `callId` 且测试断言 `'callId' in requests[0] === false`；T5 `reason` 仅与 `toolName` 不同时传；T6 optionId 属于该请求保存的集合并保留 pending；M1a `load` 惰性删除（agents 服务缺失时保守保留，降级方向正确）；M1b 一次性告警且测试断言恰好 1 条。

开放项现状与执行记录自认一致，均确未实施：**H4**（compat-probe 不存在）、**M2**（devDeps/lock 仍钉 0.3.0-rc.2）、**M3**（无 SDK 版本断言）、**M4**（`\"` 转义仍在）、**M5**（无常驻 smoke-capabilities）、**M1c**（仅内存）、**L10**（无 CI）。测试数 71→79 经静态逐文件核验与分项声明精确吻合（“等”字无隐藏增量）。

本节顺带按 R1 确立的就地标注惯例，为 M1a/M1b 补上【已修复 v0.1.5】标记（三审核验中发现的历史遗留标注缺口）。

### 五、正面确认（本轮验证成立）

1. **79 全绿实跑 + staged 产物一致**：`verify` 79/79（亲自实跑）；staged vendor dist 与包 dist SHA256 抽样 5/5 一致（本模型与子审查独立抽样结论一致）；dist 均新于 src 且含 v0.1.5 符号，无陈旧产物。
2. **路径安全成立（实测）**：桥零文件系统访问；DSH `skills.get(name)` 为注册表键语义（服务契约"kebab-case skill name"，与文件路径无关）；traversal 与 `file:///` 探针全部返回 "not available"；load 复验 `modelInvocable`，非 model-invocable 即使 get 命中也不返回。
3. **查询规则与 DSH 自身工具逐行等价**：`skill-bridge.ts` L86-108 ≡ `dsh-tool-skill` L98-103；`ctx.agents.get` / `workingDirectory.host/ensure` 形状与运行中 DSH 服务契约逐一核对吻合；“沿用 DSH 自身技能工具相同规则”声明对 scope/cwd/host 维度属实。
4. **`toAcpMcpServers` 与 ACP SDK v1 stable 完整合规（实测）**：stdio 省略 `type` 是 SDK 文档化设计（untaggedFallback / schema-deserialize “仅省略 type 或 stdio 选中 stdio 变体”）；`args`/`env`/`headers` 必填键恒产出；create 恒带 `mcpServers` 键（实测缺键被 zod 拒）；sse 在 v1 合法；runtime-acp 测试经 `InProcessAcpTransport` 让 agent 侧真实解析，非 mock 自洽。
5. **桥生命周期闭环**：per-session 懒启动 Promise 缓存、失败删缓存下一轮重试（`RUNTIME_TOOL_BRIDGE_UNAVAILABLE` 后可恢复，绑定不动）、`releaseSession` finally 关桥、`dispose` allSettled 关全部、listen 失败即清理重抛、close 幂等 + `closeAllConnections`。
6. **指纹语义一致**：`toolBridge` 入激活指纹（改即重建，旧桥随 dispose 关闭）；持久绑定指纹不含它 → 同 CLI resume 携按新定义解析的新桥 URL（真机 DevEco 跨进程 resume 已验证 initialize→tools/call 重建）。
7. **UI 三端一致**：draft 往返保留、'off' 归一化与 catalog `normalizeAgent` 等价、`runtimeSettingsChanged` 纳入、默认 off、locale 键成对且 parity 测试真实存在（键集 deepEqual）；DevEco 模板不含 toolBridge，默认关闭属实。
8. **无 XSS 面**：client.js 全文 createElement、无 innerHTML、用户输入走文本节点；监听器/观察器成对清理、异步刷新有 generation 防竞态。
9. **文档诚实度高**：“无外部依赖/只读/默认关闭/探测不启动桥”声明全部与代码一致（dist 仅 import node:crypto/node:http）；CHANGELOG 已知限制如实记录 excludedSkills 缺口（除 G8 一处陈旧矛盾与 G6 的 usable 维度未点名）。
10. **stopReason 映射完整**（v1 全部五值）与权限 fail-closed 链、指令上下文状态机复验完好；`engines.dsh ">=0.3.0-rc.1 <0.4.0-0"` 覆盖运行中 rc.3。

### 六、处置建议汇总（按顺序）

1. **立即（v0.1.5 验收前）**：G1 + G2（同一管线修复：单一错误来源、pump 自愈、轮前排空），并把故障注入沉淀为 runtime-acp 常驻负路径测试；G8 两处文档修正（纯文档）。
2. **验收周期内**：G3 mcpCapabilities 门控；G5 server error 兜底监听；G7 补安全属性测试（1MiB/413、`RUNTIME_TOOL_BRIDGE_UNAVAILABLE`、桥生命周期、指纹“改即重建”优先）。
3. **下一版本（v0.1.6 候选）**：G4 release 竞态；G6 excludedSkills/usable 对齐（至少补已知限制）；G13 错误卫生；G17/G18 状态机收尾。
4. **战略层**：H4 compat-probe 建议吸收本轮方法——SDK zod 逐形状断言 + `InProcessAcpTransport` 故障注入已被证明可行高效，可与 M3（SDK 版本断言）合并落地；M8 隐私提示应把“技能正文经桥流向外部 Agent 的云端模型”并入。
5. 低优先级 G9-G24 择机处理；协议打磨项（G9-G14）可等首个非 DevEco Agent 落地时一并做。

*本节由 GLM-5.3 于 2026-12-17 出具。四个分域并行子审查（bridge / fix-verify / ui-scripts / runtime-flow）的结论由本模型逐条复核合并；其中 G1/G2 机制链与 SDK 支点、G3 门控缺失、G6 的 DSH 工具源码比对、哈希抽样与 verify 复跑为本模型亲自重验。开发执行模型 DeepSeek V4.1 Flash 1214 对报告内容保留答复权；后续修复后请在本文件追加处置记录。*

---

## 四审：v0.1.5 五域并行深审与全量回归（hy4-flash）

| 项 | 值 |
|---|---|
| 审查对象 | v0.1.5 工作区（commit `f1fac44` / tag `v0.1.4` 之上的**未提交**改动，`git diff --cached` 为空；含未跟踪新包 `dsh-agent-tool-bridge`。跨 39 文件，约 +814/−84 行） |
| 审查日期 | 2026-12-17 |
| 审查模型 | **hy4-flash**（本节作者；五个并行分域子审查（bridge / runtime / catalog / ui / docs）的结论经本模型逐条复核合并，高优先项由本模型亲自重验） |
| 开发执行模型 | DeepSeek V4.1 Flash 1214（未修改被审代码） |
| 审查方法 | 全量 diff 与新增包逐行通读 ＋ 与运行中 DSH rc.3 / ACP SDK 2.15.0 `zod.gen.js` 逐形状比对 ＋ 从 `app.asar` 解出 DSH 源码（`dsh-tool-skill`/`dsh-user-approval`/`dsh-llm`/`dsh-config-editor` 等）逐行对照 ＋ 运行级故障注入（真实 SDK + `InProcessAcpTransport`）＋ 13 组桥鉴权路径探针 ＋ `verify` 全量复跑 ＋ staged dist SHA256 抽样 |
| 测试基线 | `node scripts/workspace.mjs verify` **79/79 通过**（Node v26.13.1，本模型亲自实跑两次，fail 0）；逐文件 `^test(` 计数 79，与 CHANGELOG/执行记录一致 |
| 只读声明 | 除本文件追加本节外未修改任何项目文件；复现脚本与探针仅在系统临时目录 |

### 结论概述

v0.1.5 的核心新特性——按会话、默认关闭的只读 skills MCP 桥——其**安全基本面与协议接线经多方法交叉验证成立**：192-bit CSPRNG token + 等长 `timingSafeEqual` + 回环绑定 + 13 组归一化/编码路径探针无绕过；桥→catalog→adapter→runtime-acp 的 `mcpServers` 全链形状正确；`modelInvocable` 双重把关与 scope/cwd/host 查询规则与 DSH 自身工具逐行等价；staged 产物与源 dist 哈希抽样全等；79 个测试全绿。

但本轮最重要的结论是一个**流程性发现**：三审（GLM-5.3）提出的处置建议几乎**全部未在 v0.1.5 终态落地**——G1/G2（事件管线不可自愈）、G3、G5、G6、G7、G8、M1c、M2、M5、H4、L10 均经逐条源码核验确认为仍开放；`execution-record-v0.1.5.md` 只吸收了桥本体与 M1a/M1b，未回应三审。因此 v0.1.5 并非"修复后的新基线"，而是"叠加了一层新能力、同时携带全部旧债"的检查点。

本轮新增三项此前未报告的问题：**V2** ACP 连接死亡后永不重连（高）、**V4** 配置写 lost-update 竞态可静默丢失 Agent 定义（中）、**V11** 技能发现完整性信号被丢弃（中）。文档层面 G8 从 2 处扩为 3 处（`runtime-llm/README.md:28`），且 M1a 修复后根 README/验收清单仍保留相反断言（V14）。

---

### 一、高优先级

#### V1（高）【已知 G1/G2，未修复；本轮实证】runtime-acp 事件管线在 turn 级错误后不可自愈，且中止残留吞掉下一条消息

- **位置**：`packages/runtime-acp/src/runtime.ts` L541-549（`promptPromise.catch` 压 `error`+`turn/end(error)`）、L749-771（pump catch 再压一对后 async IIFE 返回，**全文件无重启点**）、L376/L516（`state.pump` 仅在 create/resume 赋值）、L520-567（`prompt()` 入口不清队列）；`AsyncEventQueue` L60-93 无 drain/代次标记。
- **SDK 支点**：`@agentclientprotocol/sdk/dist/v1/stable/bindings.js` L450-465（每次 prompt 前 `clearErrors()`；失败时 `updates.reject(error)`）、L296-302（`next()` 读到 error 即 reject）、L283-285（`clearErrors` 只清 error 值）。双重错误源确凿：SDK 与 runtime 各压一对终止事件。
- **实证**（真实 SDK + `InProcessAcpTransport`，agent 对含 "fail" 的 prompt 抛错）：turn1(fail) → `[turn/start, error, turn/end(error)]`；turn2(good) → 残留事件对立即误杀新消息，得到相同序列；turn3(good) → **无限挂起**（prompt RPC 实际送达、agent 正常返回，但 pump 已死，无人翻译 stop；runtime-llm 无轮级超时）。中止路径实证：中止轮消费部分 delta 后，下一轮得 `[turn/start, turn/end(cancelled)]`，真实回复从未到达。
- **影响**：任何一次 turn 级失败（agent 内部错误、内容超限、用户中止）后，该 DSH 会话的外部 runtime 会话成为僵尸；需 release → 插件重载/定义变更重建 runtime 才恢复。
- **建议**：① 错误对只保留单一来源；② pump catch 后若非 disposed/会话未替换则重启 pump；③ `prompt()` 入口按代次排空上一轮残留；④ 把该故障注入沉淀为 runtime-acp 常驻负路径测试。与 V2 一并设计轮级生命周期。

#### V2（高）【NEW】ACP 连接死亡后永不重连，agent 永久失效

- **位置**：`packages/runtime-acp/src/runtime.ts` `ensureConnection()` L673-747，其中 L675 `if (this.connection) return this.connection` **不检查 `signal.aborted`**；`this.connection` 仅在 `dispose()` L662 清空。`health()` L261-273 虽检测 `signal.aborted` 并报 unavailable，但全项目 `service.ts`/`acp-backend.ts` **无任何 `health()` 调用**（grep 确认），无重建触发器。
- **机制**：`activateAcpAgent`（`acp-backend.ts` L149-282）每个 agent 只创建一个 runtime，所有 DSH 会话共享一条 ACP 连接；CLI 崩溃/stdio 断开后 `connection.signal.aborted = true`，此后 `createSession`(L280)、`prompt` 内 cancel(L572)、`setMode`(L592)、`selectModel`(L606)、`respondPermission`(L643→L606) 全部继续使用死连接并持续报协议错；`StdioAcpTransport.connect()` L105 在复用时还会抛 "already connected"。
- **影响**：一次外部 CLI 崩溃即使该 agent 的所有会话不可用，直到插件重载/定义变更（`reloadCustomDefinitions`）才恢复。v0.1.3 的绑定 resume 依赖"runtime 在连接后声明 resume"，死连接下该路径同样失效。
- **建议**：`ensureConnection` 中若 `this.connection?.signal.aborted` 则 close + 清空并重连；对该连接的活会话触发 resume 或显式失效；catalog 订阅 health 降级并重建 backend。补一条"CLI 崩溃后下一条提示自动恢复"的负路径测试。

#### V3（高）【已知 G5，未修复】MCP 服务器运行期无 `error` 监听，accept 阶段错误可崩宿主进程

- **位置**：`packages/agent-tool-bridge/src/index.ts` L344-352：`server.once('error', onError)` 在 `listen` 成功后即 `off('error', onError)`；运行期再无兜底 `server.on('error', ...)`。
- **问题**：Node `net.Server` 在 accept 阶段（如 fd 耗尽 `EMFILE`）向实例 `emit('error')`；无监听器即未捕获异常 → **DSH 整进程崩溃**。标准使用率低，但影响面是整个宿主，且修复成本仅为一行 log-only 监听。
- **建议**：listen 成功后挂常驻 `server.on('error', ...)`（仅记录日志，不退出），并在 `close()` 时移除。

---

### 二、中优先级

#### V4（中）【NEW】配置写 lost-update 竞态可静默丢失 Agent 定义

- **位置**：`packages/agent-catalog/src/service.ts` `seedTemplateDefaults` L600-613、`save` L863-917、`remove` L937-967、`restoreDefaults` L974-1006、`resetDefault` L1009-1043——均**未**经过 L565-571 的 `this.queue` 串行化。
- **机制**：各方法先从 `this.customRaw` 快照计算 `next`，再 `await editor.edit(...)`（seed 在 L603、save 在 L903 等），最后才赋值 `this.customRaw`。DSH `dsh-config-editor/src/index.ts` L220/231/263 中 `change(current)` 在取得 hmr/file 独占锁（L263）**之前**执行；后提交者以陈旧快照覆盖前者。具体交织：注册新模板触发 reconcile→seed（计算含 T 的 `nextCustom`，await edit 中）→ 同时用户 save(A) 基于不含 T 的 `customRaw` 先落盘 → seed 的 edit 后落盘写回 `[...原, T]`，A 从磁盘与内存同时消失，且无告警。
- **影响**：双击保存 / 保存+重置 / 插件注册模板与保存并发时，静默丢失用户 Agent 定义或 seeding 状态。
- **建议**：所有改配置的 RPC 方法统一经 `this.queue` 串行；`editor.edit` 的 `change(current)` 回调基于传入 `current` 派生 `next`，而非预计算快照。补并发保存的回归测试。

#### V5（中）【已知 G3，未修复】`mcpServers` 未按外部 Agent 的 `mcpCapabilities` 门控

- **位置**：`packages/runtime-acp/src/runtime.ts` L281-285（create 恒附带）、L415（resume 恒附带）；全文件无 `mcpCapabilities` 引用。
- **证据**：ACP v1 `initialize` 的 `mcpCapabilities` 默认 `{http:false, sse:false}`（`zod.gen.js` L703-707）；未声明 http 支持的 Agent 收到 http 桥声明可能拒绝 `session/new` 或静默丢弃。DevEco 声明 `http:true` 故当前不触发；这与 H3 修的"声明与能力脱钩"是同型对端缺口。
- **建议**：`createSession`/`resumeSession` 前按 `initializeResponse.mcpCapabilities` 过滤不支持的类型（stdio 恒允许），http/sse 桥降级为不附带并记录。

#### V6（中）【已知 G17，未修复】busy 检查与 `sessions.set` 之间的竞态可双建会话并泄漏

- **位置**：`packages/runtime-llm/src/index.ts` L688-694（busy 检查，`entry === undefined` 通过）→ L697/707/726/772/797 多次 await → L808 `this.sessions.set`。
- **机制**：两个并发的同 DSH 会话 `stream()` 都能通过 busy 检查并各自 `createSession`；后者的 `sessions.set` 覆盖前者，先建的外部会话泄漏且无人 `close`。DSH 是否可能并发仍未验证。
- **建议**：先占位再 await（在 busy 检查后立即写入带 `busy:true` 的占位 entry），失败时清理；或用 per-session 锁。

#### V7（中）【已知 G18，未修复】model 设置成功但 effort 抛错 → 后续每轮重复失败

- **位置**：`packages/runtime-acp/src/runtime.ts` `selectModel` L597-627：先 `setConfigOption(model)` L607-612 成功，再在 L613-619 因 `thought_level` 选项缺失抛 `CAPABILITY_UNSUPPORTED`；`runtime-llm/src/index.ts` L842-846 `await selectModel` → L847 `entry.runtimeModelId = targetRuntimeModelId` **抛错时不执行** → L857-860 catch 仅 `busy=false`。
- **影响**：有 model 无 `thought_level` 的 agent，用户选 effort 时每轮重设 model + 再抛；create 路径（L325-333）则直接抛并关会话。
- **建议**：把 model 与 effort 的写入拆成独立可回退步骤并分别回写 entry 状态；或在抛错时按已生效部分回写 `runtimeModelId`。

#### V8（中）【已知 G6，未修复】skills 过滤与 DSH `dsh-tool-skill` 未完全对齐

- **位置**：`packages/agent-catalog/src/skill-bridge.ts` L123-138 vs 从 `app.asar` 解出的 `@deepseek-ai/dsh-tool-skill/src/index.ts`。
- **证据**：scope/cwd/host 规则与 `modelInvocable` 过滤逐行等价（正面确认），但 DSH 另有两层过滤桥未实现：① consumer 的 `excludedSkills`（L91-94/176/222/258）；② `usable()` 资源主机亲和过滤（L107-111/175/183，lookup 命中 host 且 `allowHostSwitch===false` 时排除 `resourceBase` 为其他主机 directory 的技能）。
- **影响**：DSH 侧被策略排除的技能仍暴露给外部 Agent；跨主机 directory 资源的技能正文可加载但引用文件在本机不可达。
- **建议**：桥读取 consumer 生效的 `excludedSkills` 并复用同一 `usable()` 判定；至少把 ② 补进 `CHANGELOG` 已知限制。

#### V9（中）【已知 G23，未修复且加重】两处未包裹的 slot 注册，任一抛错即丢失整个 composer UI

- **位置**：`packages/agent-mode/client.js` L2282-2287（`conversation.input.left`）与 L2289-2294（`conversation.input.right`）**均无 try/catch**；其余四处 L2270-2280、L2296-2304、L2306-2314、L2316-2325 已包裹。
- **差异**：三审 G23 只点名一处（`input.right`）；当前有**两处**未包裹，且 `input.left` 排在更前。任一 `inject`/`register` 同步抛错（DSH 升级后 slot 形状变化，正是 H4 结构性风险），`apply()` 在此中止，其后的 `input.right`、`input.model`、`hero.agentPreset`、`session.header.actions` 全部不注册。
- **建议**：六处统一 `safeInject()` 包裹；补一个 mock inject 抛错的回归测试（现有 `client.test.mjs` L83-95 的 mock 立即调用 callback，无失败路径断言）。

#### V10（中）【已知 G21/U3/U4，未修复】staging 无新鲜度/内容校验，且文档指引绕过 build

- **位置**：`scripts/stage-local-bundle.mjs` `validateBuildOutputs()` L100-108 只查 `dist/index.js` 存在性；`vendorOne` L138-141 对 buildless 包（含 `dsh-agent-mode`）的 `index.js`/`client.js` 用 `if (existsSync(...)) cpSync(...)` 静默跳过；`packages/agent-deveco-bundle/README.md:9` 教用户直接 `node scripts/stage-local-bundle.mjs --split`，而根 `package.json:14` 的 `stage:local` 才是 `build && stage`。
- **影响**：改了 `src/*.ts` 未重建后照 README 操作会静默 stage 陈旧 dist；源文件缺失时 stage 仍成功但产物无 UI 代码且无报错。
- **实测**：当前 staged 产物与源 dist 逐文件 SHA256 全等（6 个有 dist 包 + buildless agent-mode 4 文件），非陈旧——属潜伏缺陷而非现存错误。
- **建议**：对 buildless 包断言源文件存在；增加 src→dist 时间戳/哈希校验；README 改为 `pnpm run stage:local -- --split`。

#### V11（中）【NEW】技能发现完整性信号被丢弃，部分目录被当作完整目录呈现

- **位置**：`packages/agent-catalog/src/skill-bridge.ts` L25-28（`DshSkillsServiceLike` 只声明 `list`/`get`）、L126 用 `skills.list(lookup)`。
- **证据**：DSH 自身工具（`dsh-tool-skill/src/index.ts` L256）用 `ctx.skills.snapshot(lookup)`，在 `incomplete` 时向模型追加告警（L301/336/359）；DSH 注册表 `snapshot().complete = collected.cacheable`（`dsh-skill` L504-511，不完整观测不缓存）。桥拿不到 `complete`，把部分发现的目录当完整目录呈现。
- **影响**：外部 Agent 可能错误断定某技能不存在，且无重试提示——与 B3 一样属于"声明/呈现与底层状态脱钩"的同型问题。
- **建议**：`SkillBridgeBackend` 改读 `snapshot`，`formatCatalog` 在 `incomplete` 时附加明确告警文本。

#### V12（中）【已知 M2，未修复】devDependencies/类型钉 rc.2，运行环境 rc.3

- `pnpm-workspace.yaml` L2-14、`agent-catalog/package.json` L35-46、`runtime-llm/package.json` L32/36、`pnpm-lock.yaml`（83 处 rc.2、0 处 rc.3）。`engines.dsh` 使 peer 检查被忽略（语义无害），但编译/测试所针对的类型仍是 rc.2，与运行时 rc.3 存在漂移窗口。`CHANGELOG.md:45` 已自认未完成。建议尽快 bump 并跑全量 verify。

#### V13（中）【已知 G8，未修复且扩散】"工具桥未实现"陈旧陈述现存 3 处

- `README.md:250`、`docs/acceptance-checklist.md:171`（G8 已列），**第 3 处** `packages/runtime-llm/README.md:28`："DSH tool/skills bridges (MCP or equivalent) are not implemented"——与同文件 L15 "used by the catalog's read-only DSH skills bridge" 及 L28 附近的 `RUNTIME_TOOL_BRIDGE_UNAVAILABLE` 自相矛盾。`CHANGELOG.md:90` 与 `docs/architecture.md:78` 的同类表述位于历史版本节或专指 runtime-acp 层，属实但易误读（见 V25）。
- **建议**：三处统一改为"通用工具/团队/Goal 桥未实现；只读 skills 桥由 v0.1.5 catalog 提供（默认关闭）"。

#### V14（中）【NEW】M1a 修复后根 README/验收清单仍给出相反断言

- **位置**：`README.md:245`"已删除的 DSH 会话可能遗留绑定记录，当前不自动清理"；`docs/acceptance-checklist.md:167` 同类表述。
- **反证**：`session-bindings.ts` L83-91 在 `agents.get(SessionId(...)) === undefined` 时 `table.delete`（agents 服务缺失时保守保留，降级方向正确）；`CHANGELOG.md:27`、`architecture.md:22`、`execution-record-v0.1.5.md:59` 均已记录 M1a 完成；`packages/agent-deveco/README.md:31` 甚至已写 "Deleted DSH session bindings are lazily cleaned"——根 README 与子包 README 直接对撞。
- **建议**：同步为"agents 服务可用时 load 惰性清理已删除会话绑定；agents 服务缺失时保守保留"。

---

### 三、低优先级 / 观察项

| ID | 来源 | 位置 | 内容 |
|---|---|---|---|
| V15 | G19 | `runtime-llm/src/index.ts` L181-188 | `asLlmError` 直接透传 `error.code`，`INVALID_ARGUMENT`/`CAPABILITY_UNSUPPORTED`/`PROTOCOL_ERROR`/`SESSION_BUSY`/`PERMISSION_UNKNOWN` 与 `RUNTIME_*` 家族混杂进入 DSH 日志/展示 |
| V16 | NEW(C2) | `service.ts` L628-646、L691-695、L565-571 | reconcile 中单个 `unregister` 抛错（仅 `backend.dispose()` 有 catch，`unregisterLlm`/`unregisterRuntime` 裸调）会中止整个激活遍并把 queue 毒化为 rejected promise，`idle()`/`list()` 持续报错且无自愈。建议逐个 catch 并继续，激活循环放 finally |
| V17 | G7 | `agent-tool-bridge/test/bridge.test.mjs`（仅 2 测试） | 1MiB/413、`-32700`/`-32600`/批量数组、空名/201 字、`toolTimeoutMs`、closing 503、close 幂等、`RUNTIME_TOOL_BRIDGE_UNAVAILABLE` 全链、`acp-backend` 桥生命周期 53 行均无测试 |
| V18 | G13+B7 | `tool-bridge/src/index.ts` L220/282/326、`skill-bridge.ts` L84/106 | 后端原始 `error.message`+内部 `dshSessionId` 透传外部 Agent；500 兜底 `Internal error: ${errorMessage(error)}` 为 G13 未覆盖的新实例；`bridge.test.mjs:173` 把错误回声写进断言。建议边界外统一泛化文案，内部记日志 |
| V19 | NEW(B10) | `tool-bridge/src/index.ts` L137-160 | 每并发 POST 最多驻留 1MiB，无连接数/总内存上限；持有 token 的外部 Agent 可并发大 body 打爆 DSH 进程内存（G11 只覆盖单请求大小/慢上传）。建议限制并发 reader、预检 Content-Length |
| V20 | G12 | `tool-bridge/src/index.ts` L101-104 | `slice(0, maxChars)` 按 UTF-16 码元截断可拆代理对；实测 maxSkillChars=31/33/35/37/39 均产出孤立高位代理 `\ud83d` |
| V21 | B1+G9/G10/G11/G14 | `tool-bridge/src/index.ts` L228-235/189-252/137-160/297-312 | `message.jsonrpc` 从不校验（实测 `'1.0'`/缺失均 200）；`initialize` 回显任意版本；未知工具 `isError` 而非 `-32602`、无 `-32002` 门控；`mcp-session-id` 无条件返回且不校验入站；L308-311 `response === undefined` 死分支 |
| V22 | NEW(B2) | `tool-bridge/src/index.ts` L297-303 | 所有无 id 消息一律 202；`notifications/cancelled` 纯 no-op，不取消在途 `skills_load`（跑到 30s 超时）。建议按 requestId 存 AbortController 并 abort |
| V23 | NEW(N4) | `runtime-llm/src/index.ts` L453-458、`dsh-context.ts` L28-32 | `fallbackRejectOption` 首选 `reject_once` 次选 `reject_always`；若外部 Agent 只提供 `reject_always`，DSH 一次性 `rejected` 升级为持久 deny。虽 fail-closed，但与 T1 防"一次批准升级永久"不对称；建议只返回 `reject_once`，唯一选项时才用 always 并文档标注 |
| V24 | NEW(C3/C4) | `service.ts` L465-472、L843-859 | RPC `handle` 注册失败被静默吞掉（`return () => {}` 无日志），整个 owner-only 管理面消失无诊断；`llm.listProviders()` 抛错时 fail-open 跳过 provider 碰撞校验，保存成功但 reconcile 时 `DUPLICATE_ADAPTER` 变错误态 |
| V25 | G15/U6/D4 | `client.js` L733-756/758-855/1081-1240/2092-2105 | 菜单声明 `role="menu"`/`menuitemradio` 但无焦点管理（打开不聚焦、无方向键导航、关闭不回焦 trigger、分组头无 `role="group"`）；toolBridge/env/shell/modes 四个下拉用 `div+span` 而非 `field()` 的 `label`，屏幕阅读器无法关联；`architecture.md:78`/`runtime-acp/README.md:22,25` 的"工具桥未实现"对该层属实但易误读为全项目无桥 |
| V26 | G16/G22/M7 | `client.js` L426/430/694/711-712/827/976/1059/1071/1191/1201/1209/1213/1296/1315、L1405 | composer 多处硬编码英文绕过字典（`README.md:48` 已自述）；env 解析 `startsWith('#')` 静默跳过而 hint 未提示；`client.js` 2329 行 |
| V27 | M5/L9/L10 | `scripts/smoke-deveco.mjs` L1-41、仓库无 `.github/` | 冒烟脚本仅文本 prompt，无 image parts/指令上下文/resume/toolBridge；无 CI，verify 仅本地命令 |
| V28 | NEW(U2/U5) | `stage-local-bundle.mjs` L122-130/153/176-186/287-293 | `vendorOne` 用全局 allow-list `coreVendorPackages.concat(['dsh-agent-deveco'])` 绕过按 bundle 的 vendor 集合校验（当前无 core 包依赖 deveco，属潜伏）；`mergedManifest.files` 不含 `node_modules/`，而运行时依赖该目录解析 patch 行，任何遵循 `files` 的发布流程都会产出无法加载的包 |
| V29 | NEW(N2/N3) | `runtime.ts` L525-529/562-566、`runtime-llm/src/index.ts` L826-852 | 手动持有迭代器并放弃时 generator finally 不执行 → `busy` 永久 true（shipped 路径用 `for await` 不触发，但 `AgentRuntime.prompt` 是公开契约）；切 model 不指定 effort 时 `entry.reasoningEffort=undefined` 但 agent 侧保留旧 effort，状态漂移 |
| V30 | NEW(B4-B9/D5-D7) | `skill-bridge.ts` L90-96、`tool-bridge/src/index.ts` L106-116/208-211 | `host()` 被 try/catch 吞错（DSH 直接抛）致技能集合可能不同；目录无空白规范化/per-description 500 字截断（G24 仅记后者）；`skills_load` 名仅校验非空≤200 而非 kebab-case；`README.md:5/13` 的 R3"中性化"仅部分完成；M8 隐私提示仍未写入已知限制；R1 的"当前 67"字面建议未落地（当前已 79，省略反而更准确） |

---

### 四、历史修复声明核验表（本节复核）

| 声明 | 结论 | 关键证据 |
|---|---|---|
| H1 用户全局指令段转发/项目级去重 | **PASS** | `runtime-llm/src/index.ts` L242-329 `isUserGlobalInstructionScope`/`splitRenderedInstructionSections`/`instructionContextText`；测试 `adapter.test.mjs:353` |
| H2 预输出 error 保持 pending | **PASS** | `runtime-llm` L889/898-900/982-984 `completed && (finish.kind!=='error' \|\| sawRuntimeActivity)`；测试 `adapter.test.mjs:312` |
| H3 attachments 可用性门控 | **PASS** | `dsh-context.ts` L79-86 `canResolveDshImage`；`service.ts` L553/558-560；测试 `catalog.test.mjs:165` |
| M6 locale parity | **PASS** | `client.test.mjs:21-33` 深比较键集；EN/ZH 各 79 键相等，toolBridge 四键双语齐全 |
| T1/T2/T3/T5/T6 权限桥 | **PASS** | `dsh-context.ts` L22-32/99-116；`runtime-llm` L453-458/924-937；`runtime.ts` L52-55/642-656（optionId 校验且保留 pending）；测试 `catalog.test.mjs:171/200/212/215/232`、`adapter.test.mjs:613` |
| M1a/M1b 绑定生命周期 | **PASS** | `session-bindings.ts` L74/83-91/105-113；测试 `session-bindings.test.mjs:59/73/76`；M1a 集成路径额外确认 `runtime-llm` L697-703 先 resolveCwd 再 load，不会误删 |
| R2/R4 架构顺序/M9 更正 | **PASS** | `architecture.md` L13→24→35→53；`multi-model-review.md:94` |
| R1/R3 状态标注/README 中性化 | **PARTIAL** | 顶部状态说明与 H1/H2/H3/M6 就地标注已加；README L5/L13 仍保留个人化许愿句与免责声明（V30） |
| G1/G2/G3/G5/G6/G7/G8/G9-G24 | **仍开放（非"已修复"，记录准确）** | 逐条源码实证，见 V1/V3/V5/V8/V9/V13/V17/V20-V30；三审 G 系列无一项在 v0.1.5 落地 |
| 版本 0.1.5 全包一致 | **PASS** | 根 + 10 子包 + staged release + `subbundles.json` 全为 0.1.5 |
| 测试数 79 | **PASS** | verify 实跑 79/79；63→67→71→79 演进标注与历史快照一致，无 stale 计数 |
| M2/M1c/H4/M5/L10 | **仍开放（记录准确）** | 无 `compat-probe.mjs`/`smoke-capabilities.mjs`/CI；devDeps 仍 rc.2；instructionIds 仅内存 |

---

### 五、正面确认（本轮验证成立）

1. **桥鉴权稳健**：13 组路径归一化/编码/大小写/尾斜杠/query 探针全部无绕过；192-bit token + 等长 `timingSafeEqual` + 仅回环绑定；close 后端口真实拒绝连接（`bridge.test.mjs:154` 有断言）。
2. **staged 产物一致**：6 个有 dist 包逐文件 SHA256 全等；buildless agent-mode 4 文件全等；`subbundles.json` 版本与包清单正确；源 mtime 晚于 staged 但内容一致，非陈旧。
3. **测试计数真实**：逐文件 `^test(` = 79；`workspace.mjs` 覆盖 10 包无遗漏，`spawnSync` 非零即 `process.exit`，失败是真实的。
4. **契约形状合规**：`toAcpMcpServers` 与 SDK v1 `zMcpServer` 逐形状一致，stdio 省略 `type` 是 SDK 文档化设计；`toAcpMcpServers` 测试经 `InProcessAcpTransport` 让 agent 侧真实解析，非 mock 自洽；`zStopReason` 五值被 `finishForStopReason` 完整覆盖。
5. **权限桥与 DSH 契约一致**：`ApprovalServiceLike` 的 agent/toolName/reason/signal 与 DSH `ApprovalRequest` 逐字段吻合；无 agent/approval 或 request 抛错均 fail closed；owner-only 校验 `(peer.principal.kind!=='owner')` 与 DSH 自身做法一致，`PeerScope.principal` 无 wire 字段可伪造。
6. **过滤与查询规则逐行等价**：`modelInvocable` 双重把关；`skill-bridge.ts` L97-102 与 DSH `dsh-tool-skill` L98-103 的 scope/cwd/host 规则逐行等价（本轮独立解出 `app.asar` 源码核对）。
7. **打包与分层成立**：无 XSS 面（`packages/**/*.js` 中 `innerHTML`/`outerHTML`/`eval`/`new Function` 零命中）；client.js 无 DevEco 引用且被测试锁定；native 哨兵测试存在且 `dsh-native` 为保留 id；DevEco 模板无 toolBridge（默认关闭属实）。
8. **生命周期闭环正确**：per-session 懒启动 Promise 缓存、失败删缓存重试、release finally 关桥、dispose allSettled 关全部、listen 失败清理重抛、close 幂等；toolBridge 纳入激活指纹，改变即重建，不会遗留旧桥。
9. **无悬挂权限请求**：`close()`/`dispose()` 把 pending permission resolve 为 `undefined` → `outcome:'cancelled'`；SDK `dispose() → updates.fail()` 使 pump catch 因会话已换提前返回，不产生伪错误。

---

### 六、处置建议汇总（按顺序）

1. **立即（v0.1.5 验收前）**：V3 一行式宿主崩溃修复（G5）；V1 + V2 合并为"轮级生命周期 + 连接自愈"专项（单一错误源、pump 自愈、轮前排空、连接 aborted 后重连与会话 resume），并把两次故障注入沉淀为 runtime-acp 常驻负路径测试。V4 配置写竞态串行化（静默数据丢失，成本可控）。
2. **验收周期内**：V12 devDeps 升 rc.3 并全量 verify；V13/V14 五处文档矛盾修正（纯文档）；V10 staging 新鲜度校验与 README 修正；V9 六处 slot 统一 `safeInject()` + 失败路径测试。
3. **下一版本（v0.1.6 候选）**：V5 mcpCapabilities 门控；V6/V7 状态机收尾；V8 excludedSkills/usable 对齐（至少补已知限制）；V11 技能发现完整性告警；V17 桥安全属性测试补齐（1MiB/413、`RUNTIME_TOOL_BRIDGE_UNAVAILABLE`、桥生命周期优先）；V18 错误卫生。
4. **战略层**：把三审 H4 `compat-probe` 提议升级为"升级回归门禁"——本轮再次证明 SDK zod 逐形状断言 + `InProcessAcpTransport` 故障注入 + DSH `app.asar` 源码逐行比对是被验证可行且高效的手段；V2 的 health 订阅应纳入同一门禁。M8 隐私提示应把"技能正文经桥流向外部 Agent 云端模型"并入已知限制。
5. **低优先（V15-V30）择机**：协议打磨（V21/V22）可等首个非 DevEco Agent 落地时一并做；a11y（V25）与 i18n（V26）随 UI 重构处理；V16/V24/V28/V29 随相关模块改动顺手修复。

*本节由 hy4-flash 于 2026-12-17 出具。五个分域并行子审查（bridge / runtime / catalog / ui / docs）的结论由本模型逐条复核去重、统一编号为 V 系列。其中 V1（G1/G2 事件管线）、V6/V7（busy 竞态与 model/effort 回写）、桥 G5/G9/G12/G13/G14 的机制链为本模型在源码中亲自重验；verify 79/79 与逐文件测试计数为本模型亲自实跑。其余条目由各分域独立核验（含真实 SDK 故障注入复现、DSH `app.asar` 源码逐行比对、13 组鉴权探针、staged 哈希抽样）后经本模型复核。开发执行模型 DeepSeek V4.1 Flash 1214 对报告内容保留答复权；后续修复后请在本文件追加处置记录。*

---

## 三审/四审处置记录：DeepSeek V4.1 Flash 1214

开发执行模型 **DeepSeek V4.1 Flash 1214** 已按用户确认处理两轮复审的立即项与大部分验收前项，详见 [execution-record-v0.1.5.md](execution-record-v0.1.5.md) 的“复审修复记录”一节。摘要：

- **已修复并有回归测试**：G1/G2/V1 事件管线单一错误源、pump 自愈、轮前/中止排空与 draining；V2 连接死亡自动重连并 resume 会话/mcpServers；G3/V5 `mcpCapabilities` 门控；G5/V3 桥运行期 error 监听；V4 catalog 配置写串行化并从 current 派生；V9 两处 slot try/catch；V10 staging 新鲜度与 buildless 存在性校验；V11 skills snapshot 完整性告警；V20 UTF-16 安全截断；G8/V13/V14 文档矛盾修正。
- **回归结果**：`node scripts/workspace.mjs verify` **85 个测试通过**（由 79 增至 85；runtime-acp 10→14、agent-tool-bridge 2→3、agent-catalog 19→20），尚未 commit/打 tag。
- **仍开放**：M1c/M2/H4/M5；V6、V7、V8/G6 的 excludedSkills/usable 对齐、G4；V17 安全属性/生命周期测试、V18 错误卫生、V19 内存上限、V21+ 协议与可读性项；V9 已有代码修复但未新增 mock inject 抛错测试。
- **对审查的评价**：三审/四审均为有效发现，特别是 G1/G2 事件管线、V2 连接自愈、V4 配置写竞态、V11 快照完整性；开发模型认可并已优先修复。审查在 v0.1.5 实现完成后追加，本轮在提交前完成吸收。

---

## v0.1.6 复审遗留项处置记录：DeepSeek V4.1 Flash 1214

按 v0.1.6 “可信的通用底座”方向闭环上一记录中仍开放的项，详见 [execution-record-v0.1.6.md](execution-record-v0.1.6.md)。

- **已落地**：V6（初始化占位/并发保护）、V7（effort 预检与半应用防护）、G4 的关键窗口（初始化期间 release 中止并清理）、V8/G6（加载 consumer 的 excludedSkills 并集与 usable() 亲和过滤）、V15/G19（RUNTIME_* 错误码归一）、V16（reconcile/unregister 隔离）、V17 主要缺口（1MiB/413、RUNTIME_TOOL_BRIDGE_UNAVAILABLE、bridge 生命周期/错误重试、超时、取消、并发上限、关闭幂等）、V18/G13（错误卫生，日志与受控错误）、V19（默认 8 并发 + 体积预检）、V21 主要形状校验、V22（requestId 取消）、V23（fallback 不升级持久拒绝）、V24（provider 校验 fail-closed 与 RPC 注册日志）、M1c（指令去重绑定持久化）、M2（rc.3 锁/类型）、M3/H4（compat-probe）、M5（smoke-capabilities）。
- **仍开放**：V29 人工持有迭代器不消费时 generator 清理（shipped for-await 正常）；V25/V26 a11y/i18n、V27 真实 CLI 全能力 smoke/CI、V28 打包边缘、V30 其余格式细项；V21+ 完整 MCP 规范（SSE/progress/resources/prompts）与真实 GUI 回归。不宣称 v0.1.6 已解决所有低优先级观察项。
- **验证**：101 个自动化测试通过；`compat:probe` 与 `smoke:capabilities` 通过；v0.1.6 仍以 LLM provider seam 交付，v0.2 原生深度接入作为 ADR 决策出口而非既成事实。

---

## 五审：v0.1.7 单 Agent 能力收束深审（hy4-flash）

| 项 | 值 |
|---|---|
| 审查对象 | v0.1.7 工作区（commit `6d685b9` / tag `v0.1.6` 之上的**未提交**改动，39 文件约 +1110/−107 行） |
| 审查日期 | 2026-12-17 |
| 审查模型 | **hy4-flash**（本节作者；四个并行分域子审查（bridge / runtime / catalog / docsui）的结论经本模型逐条复核去重，运行探针实证由子审查完成） |
| 开发执行模型 | DeepSeek V4.1 Flash 1214（未修改被审代码） |
| 审查方法 | 全量 diff 与新增代码逐行通读 ＋ 从 `app.asar` 解出 DSH rc.3 `dsh-credentials`/`dsh-goal`/`dsh-tool-skill` 源码逐行核对契约 ＋ ACP SDK 2.15.0 v1 stable zod schema 比对 ＋ 真实 SDK/fake spawnImpl 故障注入（envProvider close 竞态、100 页截断、畸形列表、resume/list 取消）＋ `verify`/`compat:probe`/`smoke:capabilities` 实跑 ＋ staged dist 哈希抽样；未修改任何被审代码 |
| 测试基线 | `node scripts/workspace.mjs verify` **110/110 通过**（本模型亲自实跑，fail 0）；分包计数 6/9/18/31/26/2/1/4/2/11 与执行记录声明精确吻合 |
| 只读声明 | 除本文件追加本节外未修改任何项目文件；探针脚本仅在系统临时目录 |

### 结论概述

v0.1.7 三项新能力的主线实现**正确且与 DSH rc.3 契约吻合**：`context` 模式的 `goal_get` 字段与 `ctx.goals.get(agent)` 逐字段一致、零写工具；`secretEnv` 的标识符规则与 DSH `REF_PATTERN` 逐字符相同、只落引用名、错误不泄密钥、缺服务/空值/异常 fail-closed、每次 spawn 重解析支持轮换；`session/list` 请求形状与 SDK v1 schema 一致、能力门控与绑定核对主分支正确。历轮 V1–V30 与 H/T/G 系列修复经四个分域逐条复核**全部仍在位**（含事件管线自愈、连接死亡重连、配置写串行、桥协议校验/错误卫生/并发上限、boss 过滤与快照完整性），110 测试、版本一致性与 staged 产物新鲜度均属实。

本轮新发现集中在**新引入的异步窗口与文档同步**：三个分域**独立实证**同一个中优先级竞态——envProvider 解析期间 `close()`/`dispose()` 后仍 spawn 子进程（W1，违反 v0.1.7 宣称的取消 fail-closed）；`session/list` 的两个"成功但无会话"误判路径可静默清除外部会话绑定（W2）；取消落在 resume 阶段时错误码与声明不一致（W3）。文档侧新出现 Goal 桥与 secretEnv 的当前态矛盾（W4）。无高优先级 NEW，但 W1/W2 属"声称已闭环却实际有边缘缺口"，建议 v0.1.7 封版前处理。

---

### 一、中优先级

#### W1（中）【NEW，三分域独立实证】`envProvider` 异步解析窗口内 `close()`/`dispose()` 后仍 spawn —— 子进程与已解析密钥泄漏，取消不 fail-closed

- **位置**：`packages/runtime-acp/src/transport.ts` L111-117（`await envProvider()` 前后仅检查 `this.child`）、L165-168（`close()` 只清 `child`，无 closed 标志）；`packages/runtime-acp/src/runtime.ts` L796-812（`dispose()` 先 `transport.close()`，不等待在途 `connecting`）；`packages/agent-catalog/src/acp-backend.ts` L131-136（probe abort handler 调 `dispose()`）。
- **机制链**：v0.1.7 新增 `await envProvider()`（含 `await context.resolveSecretEnv(...)`，可做文件 I/O/等锁），形成可观的异步窗口。`close()` 在 `child === undefined` 时直接返回；envProvider 随后 resolve，L116 第二次 `if (this.child) throw` 为假 → `spawnProcess()` 在 close 之后执行并赋值 `this.child`；`ensureConnection()` 在 `await transport.connect` 后亦无 disposed 二次检查，把 live connection 写回已 disposed 的 runtime。probe 的 abort handler 已调过一次 `dispose()`，finally 的第二次 `dispose()` 因幂等早退，**刚 spawn 的子进程无人 kill**。
- **实证**：三个子审查各自用真实 dist + `spawnImpl` 注入 + 门控 envProvider 复现：`connect()` 未 await → `await transport.close()` → 放行 gate → `SPAWN_COUNT_AFTER_CLOSE = 1`、`connect resolved`（RACE CONFIRMED，三份一致）。
- **影响**：凭据解析稍慢时，连接测试超时或用户取消后，外部 CLI 仍**带着已解析密钥**启动并滞留；probe RPC 已返回但后台进程泄漏，与执行记录 §2 "取消 → fail-closed" 声明不符。
- **建议**：给 `StdioAcpTransport` 加 `closed` 标志并在 `await envProvider()` 后复查；`AcpAgentRuntime.dispose()` 等待在途 `connecting` 完成后关闭最终 connection；envProvider 接入 AbortSignal；补"慢凭据 + abort/timeout 不残留子进程"的负路径测试（spawnImpl 计数）。

#### W2（中）【NEW×2 合并】`session/list` 的"成功但无会话"误判可静默清除外部会话绑定

- **位置**：`packages/runtime-acp/src/runtime.ts` L598-617（100 页硬上限、畸形响应兜底 `[]`、非字符串 `nextCursor` 静默结束）、`packages/runtime-llm/src/index.ts` L1048-1051/L1063（列表成功且不含 id → `definitive` → `removeSessionBinding`）。
- **机制**：① `nextCursor` 每页唯一时 100 页上限直接返回已收集列表，无 `truncated` 标志；② SDK v1 `bindings.js` 对 `session/list` 无 `mapResponse`（不校验响应体），agent 返回 `{sessions: null, nextCursor: 123}` 时 `listSessions()` 返回 `[]` 且不抛错。两者都与"确实没有会话"不可区分 → reconciliation 判 definitive → 清绑定、下一轮新建外部会话。
- **实证**：真实 SDK + fake agent 复现：infinite-cursor 模式请求恰好 100 次、无截断信号；畸形响应返回 `[]` 不抛错。
- **影响**：真实大工作区/长历史 agent 或畸形响应下静默丢失 DSH↔外部会话映射，外部上下文丢失，用户只见通用 "cleared" 文案。
- **建议**：触顶或畸形响应抛 `AgentRuntimeError('PROTOCOL_ERROR')`（或返回 `truncated` 标志），reconciliation 遇协议错误按非 definitive 保留绑定；补畸形响应/100 页截断负路径测试。

#### W3（中）【NEW，与执行记录声明不符】取消落在 resume 阶段时错误码不是 `RUNTIME_SESSION_RELEASED`

- **位置/证据**：`packages/runtime-llm/src/index.ts` L1044（`if (signal.aborted) throw error`）对比 L1053-1060（list 阶段取消 → `RUNTIME_SESSION_RELEASED`）；执行记录 v0.1.7 §3 L59 声称"取消时返回 `RUNTIME_SESSION_RELEASED`"。真实 dist 复现：abort 在 `resumeSession` 等待中 → `RUNTIME_UNAVAILABLE`（transient transport failure）；abort 在 `listSessions` 等待中 → `RUNTIME_SESSION_RELEASED`。现有测试只覆盖 mcpServers 解析阶段的 release。
- **建议**：resume catch 的 abort 分支统一 `runtimeFailure('RUNTIME_SESSION_RELEASED', ...)`；补两条取消路径测试。

#### W4（中）【NEW，v0.1.7 文档当前态矛盾】新能力文档与代码自相矛盾

- **位置**：`docs/acceptance-checklist.md` L204/L206（"子代理/团队/Goal 桥尚未实现……不能调用 Goal"）与同文件 L18-19 明确 context 模式提供只读 `goal_get` 直接冲突；`packages/runtime-llm/README.md` L32（"General DSH tool/team/goal bridges are not implemented"，且把 skills 桥写为 "in v0.1.6"，实为 v0.1.5 引入）；`docs/architecture.md` L124（"未提供密钥环境变量"）、L152（"密钥环境变量暂不支持"）与 v0.1.7 secretEnv 表单/CHANGELOG/README 冲突。
- **另**：`docs/architecture.md` L124 "已删除的 DSH 会话可能留下绑定记录"为 V14 残留（README/acceptance 已更正，此处漏改，实现早有 M1a 惰性清理）。
- **建议**：五处统一为当前态——"通用写入/Goal 修改桥未实现；只读 `goal_get` 由 context 模式提供（默认关闭）"、"表单支持 env/secretEnv/shell/toolBridge 三档"、"agents 服务可用时惰性清理绑定"。属纯文档，v0.1.7 发布前应修。

#### W5（中）【NEW，V25 同族但为新增控件】`secretEnv` 文本域无程序化 label 关联

- **位置**：`packages/agent-mode/client.js` L2116-2126（textarea 与 toolBridge 下拉 L2138-2148 均为 `div + span` 伪标签），对照 `field()` 助手 L1871-1875 用 `<label>` 包裹实现隐式 label。
- **影响**：视障用户遇到无名称的多行输入框；v0.1.8 a11y 清单若只按 V25 原四项修复会漏掉新控件。
- **建议**：改用 `field(t('formSecretEnv'), textarea)` 或 id + `<label htmlFor>`，hint 加 `aria-describedby`。

---

### 二、低优先级 / 观察项

| ID | 位置 | 内容 |
|---|---|---|
| W6 | `runtime-llm/src/index.ts` L704-708/L1048；`runtime/src/runtime.ts` L23 | `listSessions` 无 signal/timeout，`releaseSession` 的 `await initializing.done` 在 agent 不响应 `session/list` 时可无限等待（resume 同样，属既有面）。建议加 `options.signal` 并给 reconciliation 探测设短超时按非 definitive 处理 |
| W7 | `runtime-acp/src/runtime.ts` L603-611 | 跨页重复 `sessionId` 未去重（重复游标循环保护有效）；公开 API 可返回重复摘要，对 `.some(id)` 核对无影响 |
| W8 | `runtime-llm/src/index.ts` L1063 → L540-549 | definitive 清绑定时只 `store.remove`，不 best-effort `runtime.close(stored.runtimeSessionId)`；若 W2 误判则外部会话成孤儿。建议清理时尝试关闭 |
| W9 | `runtime/src/mock.ts` | `MockAgentRuntime` 未实现新增的可选 `listSessions`，使用 mock 的测试无法覆盖核对分支（契约一致性无测试） |
| W10 | `service.ts` L624-628；Cordis `reflect.ts` L280-289 | `ctx.get('credentials', false)` 的第二参是 `strict` 而非 "required/optional"，`false` 允许非 ACTIVE provider；DSH 自身用默认 strict。非活跃窗口可能把陈旧凭据注入子进程，建议改默认 strict 或明确注释为有意 |
| W11 | `skill-bridge.ts` L142-168 | `formatGoal` 无长度截断，DSH `resolveObjective` 只校验非空；超长 objective 无界流入外部云模型，与 skills 的 16k/48k 截断不对称。建议加 `maxGoalChars`（surrogate-safe） |
| W12 | `agent-tool-bridge/src/index.ts` L346-353；`skill-bridge.ts` L174-178 | `tools/call` 只检查 `params.arguments` 是对象，不按 `inputSchema` 校验；`goal_get` 收 `{foo:'bar'}` 仍返回目标。只读语义未破，属协议合规缺口 |
| W13 | `service.ts` L618-634；`acp-backend.ts` L109；`transport.ts` L96 | `resolveSecretEnv(secretEnv, signal?)` 的 signal 在生产路径不可达（envProvider 签名无 signal、DSH `resolve(ref)` 也无 signal），取消分支为死代码；与 W1 叠加放大泄漏窗口。建议接入 signal 或删形参并文档化为不可取消 |
| W14 | `transport.ts` L122；`service.ts` L273-282 | secretEnv 目标名只禁与 `launch.env` 同名，可覆盖 ambient `PATH`/`HOME`/`NODE_OPTIONS`（providedEnv 合并优先级最高）。按设计工作但反直觉，建议保留名黑名单或文档明确 |
| W15 | `agent-tool-bridge/src/index.ts` L296/L326；`agent-tool-bridge/README.md` L3/L7 | 桥 `serverInfo.version` 默认仍为 `'0.1.6'`（包版本已 0.1.7），README 停留 v0.1.6；外部 Agent initialize 看到陈旧版本。建议同步 |
| W16 | `service.ts` L350-363 vs `acp-backend.ts` L48-65 | `activationFingerprintOf` 直接 `JSON.stringify(definition.launch)` 未排序 env/secretEnv 键，而 sessionFingerprint 排序；仅重排 secretEnv 文本行序即触发全部 runtime/provider 重建与会话中断。建议 canonical 序列化并补测试 |
| W17 | `catalog.test.mjs` L289-325/L327-413/L678-763 | secretEnv 测试缺口：唯一 probe 测试用 fake backend 直接调 `resolveSecretEnv` 绕过真实 envProvider 接线；未测 resolve 抛错/空串/非字符串、同 ref 轮换值、`toolBridge:'off'` 归一化、W16 键序稳定性。此类缺口可让 W1/W13 类回归穿过 110 测试门禁 |
| W18 | `client.js` L2122/L64/L150/L1741-1786/L1509-1511 | 新增 secretEnv 占位符 `'NAME=CREDENTIAL_REF'` 硬编码英文（V26 同族）；EN `formEnvHint` 未像 ZH 那样指向新 secretEnv 字段；行级 Test/`runtimeSettingsChanged` 不经 `validateDraft`，存量非法 secretEnv 定义触发英文原文错误或同步抛出无提示 |
| W19 | `scripts/compat-probe.mjs` L56-91 | DSH_INSTALL_DIR 为 app.asar 虚拟路径时外部 Node 下运行时源码检查静默跳过，仍打印总括 "OK" + exit 0；执行记录"含运行中 DSH 源码特征"只在应用内置 Node 下成立。建议跳过时 WARN / JSON 标记 `runtimeChecks:'skipped'` |
| W20 | 既有低项 | M4（`quoteCmd` `\"`）、L5（非 Windows 进程树清理）、V29（手工迭代器）、V25/V26（菜单焦点与硬编码英文）、V27（真实 CLI 全能力 smoke/CI）、V28（打包边缘）经确认仍开放；文档已如实列为 v0.1.8 项，无隐瞒 |

---

### 三、声明核验与历史修复状态

| 声明 / 历史项 | 结论 | 关键证据 |
|---|---|---|
| 110 测试通过、分包计数 | **PASS** | 本模型实跑 verify 110/110，fail 0；子审查静态 `^test(` 计数 110，分包 6/9/18/31/26/2/1/4/2/11 全吻合 |
| `context` 模式 goal_get 只读与 DSH 契约 | **PASS** | `ctx.goals.get(agent) → GoalView\|undefined`（dsh-goal `@Remote('get')`）；`skill-bridge.ts` L142-188 字段逐一对上 `GoalView`，零写工具，`tools/list` 全 `readOnlyHint:true` |
| secretEnv 契约、fail-closed、错误卫生、不落值 | **PASS** | DSH `REF_PATTERN` 与 `ENVIRONMENT_NAME_PATTERN` 逐字符相同；`resolve(ref)→{value,source}\|undefined`；service L626-649 拒空/非字符串、错误只含目标名；view/fingerprint 仅引用名；envProvider 每次 spawn 重解析、支持轮换 |
| `session/list` 形状/门控/核对主分支 | **PASS（边缘见 W2/W3）** | SDK v1 `zListSessionsRequest/Response`、`zSessionInfo`（updatedAt 为 string）逐形状一致；能力门控 L579-585；list 含 id 保留、抛错保留、空则清除且用 cleared 文案 |
| `compat:probe` 覆盖 credentials/goal 源码特征 | **PASS（降级见 W19）** | 四组特征在真实 DSH rc.3 源码逐条命中；不可读时优雅降级 exit 0 |
| `smoke:capabilities` 真 SDK + 真桥 goal_get | **PASS** | 真 SDK/AcpAgentRuntime/HTTP 桥端到端，tools 恰为三只读工具、断言 objective/phase、断连重连后再附桥；实跑 "Capability smoke: OK" |
| 版本 0.1.7 全包一致、staged 新鲜 | **PASS** | 根 + 10 包 + staged vendor 全 0.1.7；client.js 三份 SHA256 全等；7 个 build 包 dist 新于 src 且哈希一致（W15 仅桥内默认字符串陈旧） |
| V1–V30 / H/T/G 历轮修复 | **全部 PASS（仍在位）** | 事件管线单一错误源+泵自愈+排空（runtime.ts L642/L1001-1025）、连接死亡重连（L814-889）、mcpCapabilities 门控（L186-221）、V6 占位、V7 effort 预检、V4 配置写队列、V16/V24、桥 V18/V19/V21/V22/G5/UTF-16、G6/V8 过滤与 snapshot 完整性、M1c 指令去重持久化、M2 rc.3、H4/M5 门禁，四域逐条复核无回归 |
| V13/V14 文档矛盾修复 | **PARTIAL** | README/acceptance 当前节已正确；`architecture.md` L124 残留 V14 旧断言，且 v0.1.7 新出现 Goal/secretEnv 矛盾（W4） |
| 真实 DevEco `session/list` 实例级探测 | **诚实标注未做** | 执行记录 L61 / CHANGELOG L34 明确：协议形状用真实 SDK fake agent 验证，真实实例级待授权探针/人工验收 |

---

### 四、正面确认（本轮验证成立）

1. **三项新能力主线正确**：goal_get 与 DSH GoalView 逐字段一致且零写工具；secretEnv 与 DSH 凭据契约逐字符一致、只存引用、fail-closed、可轮换；session/list 请求/映射与 SDK v1 schema 一致。
2. **历轮修复零回归**：V 系列 30 项与 H/T/G 系列经四域逐条复核全部在位，v0.1.7 没有破坏 v0.1.5/0.1.6 的可信底座。
3. **测试与门禁真实**：110/110 实跑；`compat:probe` 的 DSH 源码特征非空断言（app.asar 解包逐条命中）；`smoke:capabilities` 是真实 SDK + 真桥端到端而非 mock 自洽；staged 产物哈希全等。
4. **桥安全层统一覆盖 extraTools**：`startToolBridgeServer` 对全部工具统一校验名称/重复/`readOnly`，timeout、取消、错误泛化、并发上限、G5 error 监听与 surrogate-safe 截断对 goal_get 一视同仁。
5. **凭据不泄漏**：密钥值不进 AgentView/profile/RPC/日志/错误/UI draft；失败错误信息只含目标变量名，不透传原始异常或引用名解析值。
6. **生命周期接线正确**：`context` 模式经 service→backend→ensureMcpServers 传递，`toolBridge` 入激活指纹（改即重建），per-session 懒启动/缓存/release+dispose 关桥，backend 生命周期测试覆盖 G7 原缺口。
7. **密钥轮换生效**：envProvider 每次 connect/spawn 重解析，测试断言关闭后重连拿到轮换后的 `TEST_SECRET_TOKEN`，明文 env 保留，无缓存。
8. **查询规则仍与 DSH 自身工具逐行等价**：`skill-bridge.ts` 的 scope/cwd/host、`excludedSkills` 并集、`usable()` 亲和过滤（V30 修后不再吞 host 错误）保持对齐。

---

### 五、处置建议（按顺序）

1. **v0.1.7 封版前**：W1（envProvider 取消/释放竞态，安全语义 + 进程泄漏，三域独立实证）；W2（列表误判清绑定，触发器 + 协议错误归一）；W3（取消错误码一致）；W4（五处文档当前态矛盾，纯文档）；W5（新控件 a11y）。
2. **v0.1.8（只修不加）**：W6/W8（list 超时与清理孤儿会话）、W7/W9（去重与 mock 契约）、W10/W13（credentials strict 与 signal 接入）、W11/W12（工具输出上限与 schema 校验）、W15（版本字符串）、W16/W17（指纹规范化与 secretEnv 测试）、W18/W19（i18n 边缘与 probe 降级提示）；配合执行记录已列的 V29/V25/V26/V27/CI 一并清理。
3. **v0.2 前**：真实 DevEco `session/list` 实例级探测与 GUI/权限/多模型回归（执行记录已诚实标注未做）；本轮 W2 的畸形响应防护应在 H4 compat-probe 升级门禁中沉淀为常驻断言。

*本节由 hy4-flash 于 2026-12-17 出具。四个并行分域子审查（bridge / runtime / catalog / docsui）的结论由本模型逐条复核、去重为 W 系列；W1 由三个分域各自实证并在源码中由本模型核对机制链，W2/W15/W16 及 110/110 verify 由本模型亲自重验/实跑；DSH app.asar 源码与 ACP SDK schema 比对由分域完成。开发执行模型 DeepSeek V4.1 Flash 1214 对报告内容保留答复权；后续修复后请在本文件追加处置记录。*

---

## 六审：v0.1.7 独立复审（GLM-5.3）

| 项 | 值 |
|---|---|
| 审查对象 | v0.1.7 工作区（commit `6d685b9` / tag `v0.1.6` 之上的未提交改动，40 文件约 +1110/−107 行，其中 ~119 行为本文件四审/五审记录；实际代码增量约 990 行） |
| 审查日期 | 2026-12-17 |
| 审查模型 | **GLM-5.3**（本节作者；四个分域并行子审查（五审复核 / 三轮处置核验 / 新能力全新深审 / UI 与文档）的结论经本模型逐条复核合并，标注【亲自重验】的条目为本模型二次独立验证） |
| 开发执行模型 | DeepSeek V4.1 Flash 1214（v0.1.7 全部代码、测试与文档的实际编写者） |
| 审查方法 | 五审 W 系列逐条独立复核（含 W1 独立实证）＋ 三份处置记录共 35 项声明逐条核验 ＋ 新能力全新视角深审 ＋ 与运行中 DSH 0.3.0-rc.3 的 goals / credentials 服务活体契约及 ACP SDK 2.15.0 v1 schema 比对 ＋ `verify` / `compat:probe` / `smoke:capabilities` 全量实跑；未修改任何被审查代码 |
| 测试基线 | `node scripts/workspace.mjs verify` **110/110 通过**（Node v26.13.1，亲自实跑）；分包计数 6/9/18/31/26/2/1/4/2/11 与执行记录声明精确吻合；`compat:probe` 通过（外部 Node 下降级，见 W19 复核）；`smoke:capabilities` 通过（skills + goal_get + 图片 + 断连重连，3 prompts / 1 resume） |

### 结论概述

v0.1.7 三项新能力的主线实现**经本轮独立复核后与五审结论一致地成立**：`goal_get` 与 DSH `GoalView` 活体契约逐字段吻合（含无上限目标默认 `maxGoalRounds=256` 的边缘核验）、scope 隔离确保不泄露其他会话/子代理的 goal；secretEnv 与 `ctx.credentials.resolve` 的"每次调用重解析、空值即未配置"语义吻合、密钥值经 8 条暴露面逐一复验不落任何持久层；`session/list` 请求形状与 SDK v1 schema 一致、核对主分支正确。历轮 V1–V30 / H / T / G 系列修复经 35 项处置声明核验**全部在位、零回归**。

本轮对五审 W1–W5 的独立复核**无一推翻**，且两处需要修正表述：W3 应加严为"三个 abort 点仅 listSessions-抛错一处返回 `RUNTIME_SESSION_RELEASED`"（新增 L1048-1049 证据）；W4 的引用清单应剔除转述混入的 architecture.md L78（该行属 v0.1.2 历史叙述，无当前态矛盾；实际矛盾点为 acceptance L204/L206、runtime-llm/README L32、architecture L124/L152）。35 项处置声明核验 **34 PASS + 1 PARTIAL**——唯一 PARTIAL 是 M3/H4：compat-probe 实为"依赖版本 + 核心运行表面 + 目标源码特征"门禁，**H4 原意的八类低层扩展面（settings/conversation slots、connection.rpc、configEditor、volatile config、storageDomain、attachments、消息 source.form）仍无存在性探测**，H4 应继续开放并按此精确表述。本轮全新深审另得 10 项新发现（S 系列，最高中低）。

---

### 一、五审 W 系列独立复核状态

| 项 | 结论 | 复核证据与修正 |
|---|---|---|
| W1（envProvider 异步窗口 spawn 泄漏） | **确认**【四方实证：五审三分域 + 本轮 w-verify + 本模型机制亲自重验】 | 机制链逐环复核：`close()` 无 closed 标志、`await envProvider()` 后复查 `if (this.child)` 对 close 竞态天然无效（close 恰清空 child）；`dispose()` 不等待在途 `connecting`；IIFE 在 connect/initialize 后均无 disposed 复查即写回 `this.connection`。w-verify 独立实证 `SPAWN_COUNT_AFTER_CLOSE = 1`。补充细节：在途 connecting 若 initialize **失败**，IIFE catch 的 `connection.close()` 会自清理子进程——泄漏主情形限定为"abort 后子进程完成 initialize（连接存活无人关）或请求悬挂"，恰是取消/超时的典型形态 |
| W2（session/list "成功但无会话"误判） | **确认**【本模型亲自重验】 | 三环闭合：100 页上限（runtime.ts L598）无 truncated 标志；`sessions: null` 经 L603 静默折 `[]`；SDK bindings.js L545 的 `listSessions` 无 mapResponse（对照 L554 authStatus 有）不校验响应体。空列表/截断列表与"确实没有"不可区分 → definitive 清绑定 |
| W3（取消错误码不一致） | **确认且加严** | 三个 abort 点仅一处产生声明错误码：resume 等待中 abort（L1043-1044）原样重抛原始错误；**listSessions 正常返回后发现 abort（L1048-1049）同样原样重抛**（五审未点破）；仅 listSessions 抛错且 abort（L1054-1058）才有 `RUNTIME_SESSION_RELEASED`。执行记录 §3 "取消时返回 RUNTIME_SESSION_RELEASED" 声明覆盖面过宽，与代码不符 |
| W4（五处文档当前态矛盾） | **确认（引用清单修正）** | acceptance L204/L206、runtime-llm/README L32（双重失实：goal_get 已提供 + skills 桥实为 v0.1.5 引入）、architecture L124（双陈旧：secretEnv 已有表单 + V14 绑定清理残留）、architecture L152 均原样存在；README L283 已是正确当前态，五处应照此口径统一。**剔除五审转述中的 architecture L78**（v0.1.2 历史节，无矛盾）；architecture L152 的表单清单同时漏 toolBridge（滞后两版本） |
| W5（secretEnv textarea 无 label 关联） | **确认** | client.js L2116-2126 与 L2138-2148 均 div+span 伪标签，对照 field() L1871-1875 |
| W6–W20 抽查 | **仍开放（与五审一致）** | W11（formatGoal 无截断）、W12（invoke 忽略入参）、W13（生产 envProvider 不传 signal → 取消分支死代码）、W14（providedEnv 可覆盖 PATH/HOME）、W15（serverInfo.version 默认 '0.1.6'）、W16（activationFingerprintOf L350-362 未排序 launch 键序）、W18（占位符英文/EN hint 缺失/validateDraft 两条旁路）、W19（降级仍打印 OK + exit 0，仅 JSON 弱标注）——以上经本模型或子域亲自确认仍在；其余按五审 |

### 二、三轮处置声明核验（35 项：34 PASS + 1 PARTIAL）

- **A 组（三审/四审处置，10 项）全部 PASS**：G1/G2/V1 事件管线单一错误源 + pump 自愈 + 轮前/中止排空（pump L1001-1025 catch 仅 `void error` 后继续、promptPromise 代次守卫 L656、drain L642、activeTurn 门控 L1010-1015——本模型亲自确认机制，且 SDK AsyncQueue 拒绝为一次性语义无热自旋）；V2 连接死亡重连（L816 aborted 检查 + detachDeadConnection L891-921 + reattach 完整重放 mode/model/effort）；G3/V5 mcpCapabilities 门控（严格 ===true）；G5/V3 常驻 error 监听；V4 配置写队列串行五写点全走；V9 两 slot 已包裹；V10 staging 三重校验；V11 snapshot 完整性双分支告警；V20 surrogate-safe 截断；G8/V13/V14 根 README/acceptance 当前态已修。
- **B 组（v0.1.6 处置，17 项）16 PASS + 1 PARTIAL**：V6 占位、V7 effort 预检先于写入、G4 释放中止在途初始化（六个 await 后 ensureActive）、V8/G6 excludedSkills 并集 + usable 镜像、V15 六码归一、V16 隔离、V17 桥测试 3→9（413/并发/超时/取消/形状/注册拒绝/incomplete）+ RUNTIME_TOOL_BRIDGE_UNAVAILABLE 重试 + acp-backend 生命周期真实 activate 路径、V18 受控错误文案、V19 并发上限 8 + Content-Length 预检、V21 形状校验（initialize 回真实版本 2025-11-25、mcp-session-id 不匹配 400）、V22 requestId 取消、V23 仅唯一时用 reject_always、V24 provider 校验 fail-closed、M1c 指令去重持久化（上限 128 + 无 id 内容摘要兜底）、M2 rc.3 零残留、M5 smoke-capabilities 真 SDK 端到端——均 PASS。**唯一 PARTIAL：M3/H4**——compat-probe 已存在并纳入 verify，M3 的 SDK 版本门禁成立，但其探测面是"dev 包版本 + LlmAdapter/Cordis/SessionId/ACP 运行表面 + 目标源码特征（tool-skill/credentials/goal）"，**未覆盖 H4 原意的八类低层扩展面**（settings/conversation slots、connection.rpc、configEditor、volatile config、storageDomain、attachments、source.form 的存在性/最小形状断言）；H4 属部分固化，应继续开放并按此表述。
- **C 组（v0.1.7 执行记录，8 项）全部 PASS**：extraTools（Omit 防绕过 + 注册校验 + readOnlyHint）、startDshReadOnlyBridge/goal_get（受控错误三态）、三档 toolBridge 三端接线、secretEnv 全链（校验/指纹排序/AgentView 仅引用名/envProvider 每 spawn 解析）、transport connect 异步化 + 轮换测试、listSessions 门控/分页/防环 + 核对双向测试、createAcpAgentBackend 工厂 + 生命周期测试、版本 0.1.7 全包一致 + compat-probe/smoke 扩展。
- **仍开放声明与现状一致**：M4（quoteCmd 仍 `\"`）、L10（无 CI）确未实施；五审 W 系列按其"仍开放"标注属实。

### 三、本轮新发现（全新视角，S 系列）

| ID | 严重度 | 位置 | 内容 |
|---|---|---|---|
| S1 | 中低 | `service.ts` L268-283、`client.js` L1428-1443 | **secretEnv 与 launch.env 同名冲突校验大小写敏感，Windows 下可绕过自声明不变式**：`launch.env={PATH}` + `launch.secretEnv={Path:REF}` 通过校验 → 子进程环境块出现仅大小写不同的重复键，解析顺序未定义；且 `asEnvironment` 对明文 env 名完全不校验（接受 `=`/空格），与 secretEnv 严格校验不对称。与 W14 互补：W14 是 by-design 覆盖，S1 是校验绕过。建议按平台 casefold 同名比较并统一 env 名校验 |
| S2 | 低 | `transport.ts` L141-143、`runtime.ts` L292-304 | **stderrTail 诊断通道不遮蔽已解析密钥**：CLI 在 stderr 回显自身 env（常见）时，secretEnv 注入值经 `health().details.stderrTail` 进入本地诊断面。不进模型上下文，但与"值不进日志"声明存在张力。建议 diagnostics 输出遮蔽或文档明示 |
| S3 | 低 | `runtime-llm/src/index.ts` L1074-1077 | **不兼容绑定分支（stored.cwd≠cwd 等）清绑定不关旧外部会话**——W8 的第二触发点：DSH 会话变更目录后下一条消息，旧 runtimeSessionId 成孤儿滞留 agent 会话列表。修复时应与 W8 的 definitive 路径两处一并 |
| S4 | 低 | `catalog.test.mjs`、`skill-bridge.ts` L142-168 | goal_get 分支测试盲区：blockedReason/paused/complete 渲染、goals 服务缺失（ToolBridgeError→isError）、会话失效文案、maxGoalRounds-only 分支均无断言；新测试只覆盖 active 与空态 |
| S5 | 低 | `service.ts` L638-651 | secretEnv 逐条顺序 `await credentials.resolve` 无 per-entry 超时，任一条慢拖住整个 connect/probe；改 `Promise.all` + 总超时可同时收敛 W13/W6 的部分面 |
| S6 | 低 | `docs/acceptance-checklist.md` L216-223 | "建议执行顺序"八项止步 v0.1.6，未为 v0.1.7 新能力（context/goal_get、secretEnv、session/list 核对）增加执行项或交叉引用 L18-26 勾选清单；按顺序走查会漏做新能力验收 |
| S7 | 低 | `client.test.mjs` +17 行 | 缺 secretEnvText 编辑清空 modes/probe、runtimeSettingsChanged 对 secretEnv 与 skills↔context、context→off 清除三组断言（skills→off 已测） |
| S8 | 观察 | `agent-tool-bridge/src/index.ts` L450-462 | 客户端复用 in-flight 请求 id（协议违规）时第二个 tools/call 覆盖取消登记，第一个不可取消；finally 的 identity 检查防误删 ✓ |
| S9 | 观察 | `skill-bridge.ts` L142-168 | formatGoal 收集 createdAt 但不渲染；`maxGoalRounds: N` 兜底分支实际不可达（契约必填），仅防御性代码。另经双重核对：无上限目标默认 maxGoalRounds=256，`rounds: X/Y` 恒可渲染 |
| S10 | 信息 | `client.js` L1670-1673 | validateDraft 对 envText 双重解析（第二次作 parseSecretEnvText 参数），无害冗余 |

### 四、正面确认（本轮验证成立）

1. **门禁实跑全绿**：verify **110/110**（本模型实跑）；`compat:probe` dev 包 rc.3/cordis 4.2/zod 4.6.6/ACP SDK 2.15 断言通过且 dsh-goal/credentials 源码特征在 asar 内逐字命中；`smoke:capabilities` 真 SDK + 真桥端到端（goal_get 断言 objective/phase、断连重连后再附桥）。静态计数 110 由三方独立得出且分包吻合。
2. **goal_get 与 DSH 契约双重吻合**：活体 `ctx.goals.get(agent)` 的 GoalView 字段与本仓 `formatGoal` 逐字段一致；`get` 对非 live agent 抛 GoalError，而桥经 `requireLiveAgent` 同步解析 live agent，无竞态窗口；scope 隔离保证不泄露子代理/其他会话的 goal；零写工具 + `readOnlyHint:true` 全表。
3. **secretEnv 密钥不落面八重复验**：AgentView/configOf/两指纹仅引用名（sessionFingerprintOf 排序）；resolveSecretEnv 错误只含目标变量名；probe 失败错误链无值；envProvider 每 spawn 重解析与 credentials "per-call、不缓存" 契约吻合；轮换测试断言重连取到新值。
4. **extraTools 继承全部安全层且防绕过**：`Omit<SkillsMcpServerOptions,'backend'|'extraTools'>` 杜绝调用方私注工具；注册校验名称/重复/readOnly，与 skills 工具重名即抛；超时/取消/并发上限/错误泛化一视同仁。
5. **reconciliation 主分支正确且 cwd 歧义天然闭合**：resume 成功不调 list；CAPABILITY_UNSUPPORTED 与列表抛错均保绑定；`stored.cwd===cwd` 兼容门槛使"agent 按 cwd 过滤列表"不产生误判（列表 cwd 恒等于创建 cwd）。
6. **历轮修复零回归**：V1/V2 机制本模型亲自确认（pump while+catch 内置、activeTurn 门控、draining、ensureConnection aborted 检查），dispo-verify 35 项逐一在位，G1/G2/V2/V6/V7/G4/M1c 等均有专属负路径测试锁定。
7. **文档与产物一致性**：文档声明核对 10/10 一致（含"session/list 仅核对不导入"三处引文核实）；staged 哈希抽样 4/4 SAME；版本 0.1.7 全包/staged/release 断言一致；执行记录对"真实 DevEco session/list 未做实例级探测"诚实标注。
8. **多处超出声明的加固**：skills_load 名 kebab-case 校验（吸收三审 G24）；reattach 时 mode/model/effort 完整重放；AsyncQueue 拒绝一次性语义注释；normalizeAgent 拒绝 secretEnv 覆盖 launch.env 同名（S1 之外的主路径正确）。
9. **W10 完成核对**：Cordis `reflect.ts` L280-288 确认 `ctx.get('credentials', false)` 的第二参为 strict，false 允许非 ACTIVE provider——实际窗口极窄且 resolveSecretEnv 的 try/catch 使该窗口失败仍 fail-closed；改默认 strict 仅一行成本，维持五审 W10 的低评级。

### 五、处置建议汇总（按顺序）

1. **v0.1.7 封版前**：W1（transport 加 closed 标志并在 `await envProvider()` 后复查；dispose 等待在途 connecting 后关闭；envProvider 接入 signal——与 W13 一并）＋ W2（100 页触顶/畸形响应抛 `PROTOCOL_ERROR` 或返回 truncated，reconciliation 遇协议错误按非 definitive 保留绑定）＋ W3（三个 abort 点统一 `RUNTIME_SESSION_RELEASED` 并补两条取消路径测试）＋ W4（五处文档照 README L283 口径统一，顺手补 architecture L152 的 toolBridge 三档）＋ S1（同名比较按平台 casefold，与 W14 一并处理）。W5 可随封版 a11y 顺手修。
2. **v0.1.8（只修不加）**：S2（stderrTail 遮蔽或文档化）；S3 与 W8 两处清绑定点一并修（清理时 best-effort close）；S4/S7（goal_get 分支与 client 测试补齐）；S5（并行+总超时）；S6（验收顺序清单补 v0.1.7 项）；W19 WARN + W15 版本字符串；**H4 八类低层扩展面真正纳入 compat-probe，或在文档把 H4 如实标注为部分固化**——这是 35 项核验中唯一未闭环的结构性项。
3. **v0.2 前**：真实 DevEco `session/list` 实例级探测（执行记录已诚实标注未做）；把 W2 的畸形响应防护沉淀为 compat-probe 常驻断言；V27 真实 CLI 全能力 smoke 与最小 CI。
4. 低优先 S8-S10 及五审 W6-W20 其余项择机处理。

---

## v0.1.7 五审/六审复审修正记录：DeepSeek V4.1 Flash 1214

按用户“执行修理”确认处理两轮复审的封版前项，详见 [execution-record-v0.1.7.md](execution-record-v0.1.7.md) 第 8 节。

- **已修复（W1）**：transport operation 代次 + envProvider AbortSignal，close 后 env resolve 不再 spawn；runtime dispose 共享 Promise、等待在途 connecting 并清理迟到连接；transport/runtime 竞态负路径测试已补。
- **已修复（W2）**：session/list 对畸形响应、坏游标、重复游标、100 页截断抛 `PROTOCOL_ERROR` 并跨页去重；reconciliation 仅完整成功列表确认缺失才清绑定，错误保留；相应负路径测试已补。
- **已修复（W3）**：resume/list 全部取消点统一 `RUNTIME_SESSION_RELEASED` 并补测试。
- **已修复（S1/W14/W16）**：env 名称/标识符统一校验、casefold 冲突检查、指纹 canonical 排序与测试；`secretEnv` 覆盖 process.env 的保留名风险写入文档。
- **已修复（W4/W5/W15/W11/W17/W19/W10）**：文档矛盾统一；新控件 label/aria 与 placeholder 本地化；桥默认版本 0.1.7；goal 输出 16k 截断；secretEnv 异常测试补充；compat probe 降级显式 WARN/`runtimeChecks: skipped`；credentials 改用 strict。
- **仍开放（按 v0.1.8 只修不加 / v0.2）**：W6/W8/S3 的 list 取消超时与清绑定 best-effort 关闭旧会话、W9 Mock runtime 契约、W12 inputSchema 校验、W18 其余 i18n 边界、S2 stderr 遮蔽、S4/S7 部分测试、H4 八类低层扩展面完整探针、真实 DevEco `session/list` 实例级与 GUI/多模型回归；S8-S10 观察项。H4 仍按六审口径标注为部分固化。
- **回归基线**：116 个测试（本次修正后 +6）；compat/smoke/staged 版本在最终验证中复核。

*本节由 GLM-5.3 于 2026-12-17 出具。四个分域并行子审查（w-verify / dispo-verify / newcap-review / ui-docs-v17）的结论由本模型逐条复核合并；其中 W1/W2/W3/W11-W16/W19 的机制链与证据、V1/V2 修复机制、goals/credentials 活体契约、verify/compat:probe/smoke:capabilities 实跑为本模型亲自重验。五审 W 系列经本轮独立复核全部成立（两处表述修正已列入复核表），历轮处置 35 项声明核验 34 PASS + 1 PARTIAL。开发执行模型 DeepSeek V4.1 Flash 1214 对报告内容保留答复权；后续修复后请在本文件追加处置记录。*

---

## 七审：R1 / `0.2.0-alpha.1` 分叉方向全面深审（hy4-flash）

| 项 | 值 |
|---|---|
| 审查对象 | `0.2.0-alpha.1` 工作区（commit `3290eaa` / tag `v0.1.7` 之上的未提交改动，30 项：23 M + 7 ??，含新包 `dsh-agent-delegation`、两个 worker preset、方向/路线/R0/R1 文档与 staging 产物） |
| 审查日期 | 2026-12-23 |
| 审查模型 | **hy4-flash**（本节作者；四个并行只读分域子审查（delegation 核心 / v0.1.x 底座回归 / 文档与声明一致性 / 打包与脚本）的结论经本模型逐条复核去重，统一编号为 Q 系列） |
| 开发执行模型 | DeepSeek V4.1 Flash 1214（R0/R1 与 alpha.1 的实际编写者） |
| 审查方法 | 全量核心源码/文档逐行通读 ＋ 与 DSH rc.4 `@deepseek-ai/dsh-tools`/`dsh-subagent`/`dsh-agent-preset-registry` 源码契约比对 ＋ 静态 `^test(` 计数、对已编译 `dist` 的只读 `node --test`、staged 110 个 vendor 文件 SHA-256 哈希核验 ＋ `compat:probe.mjs` 只读运行；**严格不运行 `verify`/build/stage**，审查前后 `git status` 均为同样 30 项，除本文件追加本节外未修改任何文件 |
| 测试基线 | 静态计数 **141 个测试**，分域对预编译 `dist` 只读 `node --test` **141/141 通过**（0 失败），与 `CHANGELOG.md:27`、`docs/roadmap.md:69`、`docs/execution-record-r1-iteration1.md:67` 声明吻合 |

### 结论概述

项目已在 2026-12-22/23 从 v0.1.7 分叉到"**统一主体下的动态多 Agent 工作流优化**"方向，形成 `0.2.0-alpha.1` 实验预发布。**v0.1.x 底座已相当成熟**：五审 W1–W20 与六审 S 系列的关键缺陷绝大多数已闭环（W1/W2/W3/W4/W5/W7/W10/W11/W13/W15/W16/W19 均已 FIXED 并有负路径测试），141 测试、默认关闭、只读桥安全边界与凭据引用不外泄经复核属实。

**风险已整体迁移到新包 `agent-delegation` 与版本/文档门禁**。R1 的"只读范围 / 外部 ACP `permission: reject` / 一次性快照 / 预算与停止"目前主要是**提示词与文档约束而非代码强制**：存在 provider 混淆可完全绕过只读边界（Q1）、permission: reject 未强制（Q2）、快照 TOCTOU 与符号链接逃逸（Q3）三项真实边界缺口；同时顶层 `engines.dsh` 允许 rc.1–rc.3 而核心 patch 硬依赖 rc.4（Q4）、compat-probe 未覆盖 rc.4 新面（Q4）、方向基线自身否定已发 alpha.1 且随包 README 仍声称 R1 能力未实现（Q5）。

方向本身克制且诚实（证据分级、停止条件、真实需求未证明的显式标注），但安全底线与门禁尚未跟上其声明，alpha.1 只适合作为受控实验，不宜进入真实任务或 R2。

---

### 一、高优先级（真实边界缺口 / 安装与声明矛盾，建议真实任务试用前修复）

#### Q1（高）Provider 混淆可完全绕过只读边界

- **位置**：`packages/agent-delegation/src/index.ts` L81-84（`getProvider(): unknown`）、L130-133、L225-227、L245-253、L395-398、L427-437、L486-492；`packages/agent-delegation/README.md` L84/L87；`docs/design/workflow-routing.md` L46/L57。
- **机制**：`provider` 与 `localProvider` 只校验"非空字符串"，派发前不检查 `SubagentProvider.capabilities` 或 `continuable`（DSH 用 `continuable?: true` 区分本地可续 Agent 与外部 `start` provider）。若配置 `provider: 'spawn'`，`delegate_review` 会启动继承父 Agent 全套组合（写/shell/subagent 工具）的本地子 Agent，`presetToolFilter` 不生效，只靠 `cwd: scope.root` 与"只读"提示词；反向把 `localProvider: 'acp'` 则对外部 provider 传 `agentPreset`/`agentOptions`，预设裁剪失效。指纹只覆盖 `allowedPaths` 内文件内容，外部写或"改完还原"均不可见。
- **影响**：一次配置拼写/误配即可完全击穿只读边界，违反 `docs/direction.md` L46 的权限诚实与状态边界底线；与"bounded READ-ONLY code review to an external ACP reviewer"（`index.ts` L172-175）声明冲突。
- **建议**：派发前按 provider 形状与 `continuable` 做强校验——外部路由要求 `continuable !== true`，本地路由要求 `continuable === true` 且支持 `agentPreset`/`agentOptions`，不匹配直接拒绝。

#### Q2（高）"外部 ACP 默认 `permission: reject`、禁止自动允许"从未在代码中强制

- **位置**：`index.ts` L245-253/L434-437（`SubagentActivationSpec` 无权限字段）；`src/routing.ts` L71；`packages/agent-delegation/README.md` L128-130；`docs/roadmap.md` L77；`docs/execution-record-r1-iteration1.md` L78。
- **机制**：插件无法检查或锁定外部 ACP provider 的权限模式；README 自认官方后端可配置为自动 `allow`。此时外部原生 Agent 以自身 OS 身份写文件、执行命令、外联网络，而工具照常返回 findings/trace；快照指纹无法发现范围外写入、命令副作用或临时修改后还原。
- **建议**：增加 `requireRejectPermission` 能力/config 断言，不满足即 fail-closed；否则把 `roadmap.md` L77 与 `routing.ts` L71 从"边界保证"降级为"用户配置前提"，不再作为代码已实现能力宣称。

#### Q3（高）"一次性快照"实为缓存路径的内容哈希：TOCTOU / 符号链接逃逸 / 事件循环阻塞

- **位置**：`index.ts` L538（`configuredScope` 在 `apply` 创建一次）、L230/L261/L404/L445；`src/review.ts` L93-116（`resolveExistingInside` 缓存 `real` 与 `kind`）、L187-222（`collectScopeFiles`/`fingerprintScope`）。
- **机制**：`fingerprintScope` 直接用缓存路径 `readdirSync`/`readFileSync`，不再复验 `realpathSync`/`lstatSync`。allowed 目录被替换为指向根外的符号链接时 `walk()` 跟随并把根外文件纳入哈希；缓存文件被替换为 FIFO 时 `readFileSync` 可无限阻塞 DSH 主事件循环；符号链接创建、权限变化、范围外写入与"改完还原"全部不可见。
- **建议**：每次哈希前逐项 `lstatSync`/`realpathSync` 并校验根内包含性，跳过符号链接与非普通文件，加文件数/字节上限；若需真正不可变快照，应在外部 Agent 写权限之外另建只读副本。

#### Q4（高）顶层 `engines.dsh` 与 rc.4 硬门槛矛盾，compat-probe 给不出真实门禁

- **位置**：`packages/agents-bundle/package.json` L8、`packages/agent-delegation/package.json` L25/L28-33、`packages/agents-bundle/cordis.patch.yml` L12-66、`README.md` L14、`scripts/compat-probe.mjs` L7/L57-92。
- **机制**：发布包及 10 个核心包声明 `engines.dsh: >=0.3.0-rc.1 <0.4.0-0`，但 `core` patch 强制包含要求 `>=0.3.0-rc.4` 的 `dsh-agent-delegation` 与依赖 `dsh-agent-preset`/`ctx.tools.restrict` 的两个 preset；rc.1–rc.3 上引擎检查通过但加载/工具裁剪失败。compat-probe 相对 v0.1.7 只改一行版本号，完全不检查 `ctx.tools.restrict`、`subagents.startActivation`、`dsh-agent-preset`、persona/tool-fs 契约；未设 `DSH_INSTALL_DIR` 时静默输出 `OK`（`runtimeChecks='not-requested'`）。
- **建议**：alpha.1 顶层与核心包 `engines.dsh` 统一提到 `>=0.3.0-rc.4 <0.4.0-0`（或按 DSH 版本门控新 patch 行）；compat-probe 补 rc.4 新面断言，运行时源码不可读时输出 WARN 并区分"未核验"与"通过"。

#### Q5（高）方向基线否定已发 alpha.1；随包 README 仍称 R1 能力未实现

- **位置**：`docs/direction.md` L80（对比同文件 L4）、`packages/agents-bundle/release/README.md` L41/L43、`packages/agents-bundle/README.md` L5-9、`packages/agents-bundle/test/release.test.mjs` L76。
- **机制**：`direction.md` L80 写"未证明真实净收益前不发布 `v0.2.0-alpha.1`，不改版本号"，而 `direction.md` L4、`docs/roadmap.md` L55/L120、`CHANGELOG.md` 与 staged 产物都表明 alpha.1 已形成。`stage-local-bundle.mjs` 复制进安装包的 `release/README.md` 停在 v0.1.6：称"密钥环境变量……尚未提供"、"subagent/团队/Goal 尚未实现"，无 delegation/两 preset/R1 路由任何说明；release 测试只断言 README 含 `subbundles.json`，未拦住。
- **建议**：修正 `direction.md` L80 为"已形成实验预发布（无 tag/无远端），真实净收益证明前不得发布稳定版"；同步 `release/README.md` 至 alpha.1 并加版本/能力断言。

---

### 二、中优先级

| ID | 位置 | 内容 |
|---|---|---|
| Q6 | `index.ts` L494-532、`src/index.ts` L37、`bundle.test.mjs` L32-68 | `presetToolFilter` 允许 `run_code` 但 DSH `ctx.tools.restrict` 会拒；`restrict` 缺失/非作用域时 `apply` 裸抛错，无显式守卫与负路径测试（rc.4 mount 虽 fail-closed，但诊断不友好）；`inject=['tools']` 是硬依赖，无 `tools` 服务的 profile 会使核心 patch 激活失败。建议校验 filter、包装错误码并补失败测试 |
| Q7 | `index.ts` L370-382/L452-468、`execution-record-r1-iteration1.md` L36、`direction.md` L50 | trace 缺 `childId`/`cwd`/快照前后 hash/时间戳/token；`general` 缺 `target`/`evidence`；**失败与取消路径完全无 trace**。无法关联会话日志或支撑 R2 跨运行评估。建议统一 trace 形状并覆盖错误/中止 |
| Q8 | `direction.md` L49、`index.ts` L142-145/L361-482 | `timeoutMs` 仅校验正整数、无上限；无并发/费用预算或失败熔断。"预算与停止"目前是文档约束而非代码强制。建议设 `timeoutMs` 上限、在途计数与预算，并在文档明示止损门槛为人工门禁 |
| Q9 | `index.ts` L198-200/L350-364/L421、`runtime-acp/src/runtime.ts` stderrTail | `focus`/`prompt`（≤100k）原样进入外部云 ACP 提示词，无密钥扫描/脱敏；`stderrTail` 8192 字符未经遮蔽经 `health()` 暴露，CLI 回显环境时可泄 `secretEnv`。建议加出站敏感检查与诊断遮蔽 |
| Q10 | `index.ts` L203-206/L269-277、`review.ts` L272-342/L420-495 | `args.paths` 无数量/长度上限可触发大量同步 `realpathSync`；finding 各字段无长度上限；`extractFindingsObject` 接受输出中任意位置的 `{findings:[]}`（回声/提示注入风险）；`execute_readonly_route` 返回原始文本不做 findings 校验。建议加长度/数量上限并用 `outputSchema` 严格解析 |
| Q11 | `runtime/src/runtime.ts` L23、`runtime-acp/src/runtime.ts` L572-604、`runtime-llm/src/index.ts` L1047-1050/L703-708 | 残留 W6/S20-1：`listSessions` 无 signal/超时，最多 100 次不可取消 RPC；`releaseSession`/`dispose` 无界 `await initializing.done`，agent 卡住可阻塞释放。另残留 W8/S3：两处清绑定均不 best-effort `runtime.close` 旧会话，产生孤儿会话 |
| Q12 | `review.ts` L75-78/L107/L135/L191/L209/L382、`index.ts` L113-120 | `isWithin` 用 `!rel.startsWith('..')` 误拒根内合法名 `..notes`；`snapshotRoot` 未检 NUL；`statSync` 裸调抛原始 OS 路径错误；`localeCompare` 排序使哈希顺序随系统 locale 漂移 |
| Q13 | `README.md` L131/L146、`roadmap.md` L23/L42/L120、`execution-record-r1-iteration1.md` L5、多个历史文档抬头 | 文档记账：根 README 称 116 测试（实 141）、缺 `dsh-agent-delegation` 包表行、L131 仍写 rc.3；roadmap 称 T1"6 次 DSH"（实 8 次）、"根与 12 个 workspace 包"（实 11 包+根）；R1 记录顶部 3 个 `../` 相对链接全断；`product-principles.md`/`acceptance-checklist.md`/`architecture.md`/`v0.2-native-integration.md` 抬头仍指向已被取代的 2026-12-19 方向并称"当前实现仍是 v0.1.7"；`docs/acceptance-checklist.md`/`docs/README.md`/`roadmap.md` 称 v0.1.7 为"稳定基线"（实为内部检查点） |
| Q14 | `stage-local-bundle.mjs` L104-148/L162-200/L230-264/L421-439、`workspace.mjs`、无 `.github/` | staging 仅 mtime 新鲜度无内容哈希；非原子（先删后建）；`outRoot` 无边界校验且 `rmSync` 不可控；`vendorOne` 全局 allow-list 绕过按 bundle 校验、复制到 `node_modules` 的 `../runtime` 相对依赖悬空；`verify` 会写 `dist` 而非只读；无 CI，`smoke-capabilities`/`smoke-deveco` 未覆盖 R1 delegation/preset；`.tmp/` 虽被忽略但含 23 个真实会话转储与约 60 MB 缓存日志，物理归档有泄露风险 |
| Q15 | `index.ts` L234-240/L281-290/L408-414/L472-481、`routing.ts` L5-6、`test/*.test.mjs` | 中止时 `onAbort` 与 `finally` 双次 `dispose`（吞掉首次错误），名为"aborts a published activation"的测试实际覆盖赋值前路径；测试 mock 始终提供可用 `ctx.tools.restrict` 与 `stopReason:'completed'`，无 provider 能力/权限/preset 失败/并发/外部中止测试；`routing.ts` 注释引用被 `.gitignore` 忽略的 `.tmp/r0-lab/*`，分发物无法追溯策略推导 |

---

### 三、正面确认（本轮验证成立）

1. **v0.1.x 底座 W 系列闭环扎实**：W1（`spawnCount===0` 负路径测试）、W2（畸形/重复游标/100 页截断抛 `PROTOCOL_ERROR` 且保留绑定）、W3（所有取消点统一 `RUNTIME_SESSION_RELEASED`）、W4/W5/W7/W10/W11/W13/W15/W16/W19 均在位；`docs/multi-model-review.md`（815 行）完整记录六轮审查与处置，非"停在 v0.1.5 三审"。
2. **141/141 测试真实**：静态计数与预编译 `dist` 只读 `node --test` 一致，0 失败；staged 110 个 vendor 文件与源 `dist` SHA-256 零差异；根 + 11 包 + staged 顶层/9 vendor 全为 `0.2.0-alpha.1`，无 git tag/远端发布。
3. **默认关闭与预设工具裁剪真实**：三个新工具均需显式开关；`ctx.tools.restrict` + Cordis 作用域 + `mountPreset` fail-closed 机制经 rc.4 源码核对成立；R1 记录实测 spec 工具 `[]`、readonly 仅 `read/glob/grep`。
4. **路由策略诚实编码证据等级**：`heldout-validated / pilot / unverified` 与三条警告由 `routing.ts` 实际输出；`general` 返回 `executed:false` 不派发；无自动审批、无自动写、无独立 trace 存储声明属实。
5. **finding 机械校验与指纹设计**：`validateEvidence` 重新 `realpathSync` 并校验根内包含、scope 覆盖与行号；`collectScopeFiles` 不跟随符号链接条目，避免环；`delegate_review` 只发布只读 `node:fs` API 调用。

---

### 四、历史 W 系列当前状态（本轮独立复核）

| 状态 | 项 |
|---|---|
| **FIXED** | W1、W2、W3、W4、W5、W7、W10、W11、W13（DSH `resolve` 本身不可取消这一 API 限制除外）、W15（硬编码版本仍有漂移风险）、W16、W19 |
| **PARTIAL** | W14（按设计覆盖 ambient env，已文档化保留名风险，无黑名单）、W17（取消分支无测试）、W18（`testRow`/`runtimeSettingsChanged` 两处仍绕过 `validateDraft`） |
| **OPEN** | W6（listSessions signal/超时）、W8/S3（清绑定不关旧会话）、W9（MockAgentRuntime 无 `listSessions`）、W12（桥无通用 `inputSchema` 校验）、W20（M4 `quoteCmd`、L5 非 Win 进程树、V29 手工迭代器、V25/V26 a11y/i18n、无 CI） |

---

### 五、处置建议与方向评估

1. **P0（真实任务或 alpha.1 对外安装前）**：Q1 provider 能力校验、Q2 权限边界强制或降级声明、Q3 快照复验/去符号链接、Q4 `engines.dsh` 升 rc.4 + compat-probe rc.4 断言、Q5 修正 `direction.md` L80 与 `release/README.md`。
2. **P1（R1 净收益复验前）**：Q6 `presetToolFilter` 守卫与负路径测试、Q7 统一且覆盖失败/取消的 trace、Q8 预算上限与止损门禁代码化、Q9 出站密钥扫描与 stderr 脱敏、Q10 输入/输出长度与严格解析、Q11 listSessions signal 与孤儿会话清理。
3. **P2（工程卫生）**：Q12–Q15 文档计数与断链、历史抬头校订、staging 原子性/哈希门禁与最小 CI、清理 `.tmp` 会话转储；本审查结论即作为 R1/alpha.1 的独立多模型审查留档（此前 `multi-model-review.md` 止于 v0.1.7 六审）。
4. **方向评估**：从"接入更多 Agent 产品/协议"转向"统一主体下的动态工作流选择"是**正确的收敛**——以可证伪的停止条件替代功能扩张、把合成 lab 证据与真实需求严格区分、用 `evidence` 字段编码不确定性，是本项目最有价值的纪律。但当前 alpha.1 存在"文档把策略级底线写成已实现能力"的倾向（权限诚实、预算与停止、可收回可观测、一次性快照），Q1–Q3 关闭前**不应**让真实任务触达外部 ACP 执行路径；在独立留出任务与真实任务净收益被证明前，**不进入 R2、不宣称稳定版**。

*本节由 hy4-flash 于 2026-12-23 出具。四个并行只读分域子审查（delegation / substrate / docs / pack）的结论由本模型逐条复核去重为 Q 系列；Q1/Q2/Q4/Q5 与 141 静态测试计数、engines 对照、release README 陈旧断言由本模型亲自核验。全程未运行 `verify`/build/stage、未修改任何被审代码与文档正文（除本节追加）。开发执行模型 DeepSeek V4.1 Flash 1214 对报告内容保留答复权；后续修复后请在本文件追加处置记录。*

---

## 七审处置记录：DeepSeek V4.1 Flash 1214（2026-12-23）

处置范围：Q1–Q15。处置提交前工作区为未提交改动；发布收尾时已在本地形成 release commit 与 annotated tag `v0.2.0-alpha.1`，**未推送远端**；未修改用户 desktop profile。七审后的加固**未再次消耗真实模型凭证重跑三路 smoke**；真实模型 smoke 证据仍指七审前的三个合成只读样本。最终自动化基线为 **155/155 测试通过**（`node scripts/workspace.mjs verify`；原 141 + 14 个新增用例），`node scripts/smoke-capabilities.mjs` 通过，`node scripts/stage-local-bundle.mjs` exit 0。

| ID | 状态 | 处置与证据 |
|---|---|---|
| **Q1** | **FIXED** | `packages/agent-delegation/src/index.ts` 新增 `requireExternalProvider`（必须 `continuable !== true` 且有 `start`）与 `requireLocalProvider`（必须 `continuable === true` 且 `capabilities.agentPreset/agentOptions` 均 true）；`delegate_review` 只走外部校验，`execute_readonly_route` 按路由目标校验；不匹配在 `startActivation` 前返回 `DELEGATION_PROVIDER_INCOMPATIBLE`。测试：`execution.test.mjs` 的 missing/incompatible/weak provider 与 `delegation.test.mjs` 的 local-as-external/external-as-local。 |
| **Q2** | **DISCLOSURE DOWNGRADED（未强制）** | DSH `SubagentProvider` 没有可查询/锁定外部原生权限模式的字段，因此不伪造代码保证。删除 README/routing/roadmap/design 中“默认 reject、禁止自动允许”的强制口径，统一改为“部署方必须把外部 provider 配置为 reject；插件无法检查或强制；外部原生工具不在 DSH 控制内”。`execute_readonly_route` trace 的 `boundary.permissionPolicy` 固定记录 `deployment-prerequisite-must-configure-reject`（本地为 `dsh-governed`）；`routing.ts` COMMON_WARNINGS 同步。测试断言 external trace 的 boundary 字段。 |
| **Q3** | **FIXED（仍有单文件 TOCTOU 残余，已文档化）** | `src/review.ts` 每次指纹重新 `lstat` + `realpathSync.native`，校验根内包含、拒绝 scope 目录被符号链接/junction 替换、跳过/拒绝符号链接、FIFO、设备等非常规文件；哈希包含 path/mode/content；限制 2,000 文件/32 MiB。修复了 Windows junction 仅 Dirent 识别为 symlink 的实际测试发现（`realpathSync.native`）；原 `validateEvidence` 同样加固。测试：`fingerprinting skips in-tree symlinks, rejects a replaced scope directory...`（junction 实际创建）与既有 snapshot mutation。残余：单文件读取仍存在最小化但非零 TOCTOU，不构成 OS 级不可变；须使用无权修改仓库的副本。 |
| **Q4** | **FIXED** | 根、所有声明 `engines.dsh` 的 workspace 包（并给 runtime/runtime-acp 补齐）统一为 `>=0.3.0-rc.4 <0.4.0-0`；README 基线改 rc.4。`scripts/compat-probe.mjs` 增加 `dsh-tools` scoped restrict、`dsh-subagent` getProvider/startActivation、`dsh-agent-preset-registry` mount/createScope/bindScopeParent、`dsh-persona` complete/includeRuntimeContext、`dsh-tool-fs` 配置字段、`dsh-tool-fs-search` sampleOverCapGlobResults 源码断言；未设置 DSH_INSTALL_DIR 时 WARN + `not-requested` + “OK (dev package pins only...)”，不可读时 skipped，源文件缺失时 partial。实际以 DSH 应用 Electron-as-Node 运行（DSH 0.3.0-rc.4）输出 `runtimeChecks: "verified"`；普通 Node 运行按预期 NOT VERIFIED。 |
| **Q5** | **FIXED** | `docs/direction.md` L80 改为“alpha.1 已作为实验性预发布形成；净收益证明前不得发布稳定版/宣称收益/进入 R2”；发布收尾后更新为“本地提交并打 annotated tag、未推送”。`packages/agents-bundle/release/README.md` 重写为 alpha.1 版本，说明当前已提供能力、R1 delegation/两个 preset、权限/快照边界与限制；release 测试新增版本、实验性、delegation 字样与旧过期文案不存在断言。 |
| **Q6** | **FIXED** | `presetToolFilter` 拒绝 `run_code`、空/无效规则（`allow: []` 合法）；`apply` 检查 `ctx.tools.restrict` 存在并 try/catch 包装为 `DELEGATION_TOOL_RESTRICTION_UNAVAILABLE`（缺失/非作用域抛错均有测试）。`inject = ['tools']` 仍保留：本插件必须依赖 DSH tools 注册服务；无 tools 的组合本就不应加载该插件。 |
| **Q7** | **FIXED（usage 明确为 null）** | `execute_readonly_route` 统一 trace：`traceId`、策略/任务/优先级、target/evidence、actualProvider、status/phase、startedAt/finishedAt/elapsedMs、cwd、childId、snapshot before/afterHash/unchanged、stopReason、outputChars、boundary、usage(null)/usageNote、error；`general` 也有 traceId/target/evidence；运行前拒绝/失败返回 `{executed:false, route, error, trace}`，取消把 trace 附在 AbortError 上。测试覆盖成功、快照失败、非 completed、严格输出失败、密钥拒绝、并发拒绝、本地/外部中止的 trace 与单次 dispose。DSH activation 不暴露逐次 token，故不伪造 usage；无独立 trace 存储声明未变。 |
| **Q8** | **FIXED（美元预算为人工门禁）** | `ExecutionPolicy` 校验 `timeoutMs` 为 1..1,200,000 整数（默认 300,000）、`maxConcurrentExecutions` 为 1..16 整数（默认 2），插件实例共享并发预算，超额返回明确 `DELEGATION_BUDGET_EXCEEDED`（route 形式为 refusal trace）；prompt 上限从 100,000 收到 65,536；尚未暴露的 USD 单价/费用熔断不在代码伪称：文档明确仍是人工止损门禁。测试：预算占用/拒绝/释放后再用、越界配置、超长 prompt。 |
| **Q9** | **FIXED（最佳努力，不是 DLP）** | 新 `src/safety.ts`：高置信度模式（私钥头、sk-/github/oc_sk/AKIA/Slack/Bearer/JWT/常见赋值密钥）扫描 focus/prompt 出站前拒绝 `DELEGATION_SECRET_DETECTED`，错误/诊断经 `redactSensitiveText` 去除且不回显匹配值；`runtime-acp/src/transport.ts` 对 `health()` 的 stderr tail 返回前脱敏并截到 4096。测试：prompt 拒绝且不启动、诊断含 token 被 `[REDACTED]`、redact 函数测试。范围窄，不保证捕获任意格式秘密。 |
| **Q10** | **FIXED（宿主校验，不依赖外部 outputSchema）** | 外部 ACP provider 不提供 DSH structured-output 能力，因此采用严格宿主解析而非假称 outputSchema：`extractFindingsObject` 只接受整个输出恰为一个 JSON 对象或单个无伴随文本的 fenced JSON，拒绝任意位置嵌入/前置 prose；输出 ≤256 KiB、字段 ≤4,000 字符、file ≤1,024、paths ≤64、scope 文件/字节上限；`execute_readonly_route` 对 compact/dense 代码审查要求快照并调用 `parseReviewFindings`，返回 `validation.accepted/rejected`；spec-consistency 仅限长原文。测试：前导 prose 拒绝、长字段拒绝、65 条 paths 拒绝、超大输出拒绝、代码审查无效/有效协议、真实 smoke 中旧一条缺 lineEnd 的输出在新校验下会被归入 rejected 而非静默接受。 |
| **Q11** | **FIXED** | `AgentRuntime.listSessions` 与 `AcpAgentRuntime.listSessions` 接收 `signal`；通过 SDK `cancellationSignal`/`stopWaitingOnCancel` 并归一化为 AbortError（页间也检查）；`runtime-llm` 恢复核对传入 signal。`AgentRuntimeLlmAdapterOptions.initializationStopTimeoutMs`（默认 5000，测试可设 20）限制 `releaseSession`/`dispose` 等待；超时后清 initializing 占位，迟到完成的初始化在入表前复查取消、关闭已建 runtime 会话；两处清绑定对同 runtime 旧会话做 best-effort `runtime.close`。测试：runtime-acp 取前/页间取消、runtime-llm 迟到创建关闭与有界 release/dispose、信号透传断言；既有 list 畸形/100 页测试仍过。 |
| **Q12** | **FIXED** | `isWithin` 改为相对路径首段不等于 `..`（合法 `..notes` 可通过）；snapshotRoot/allowedPaths 检查 NUL、长度/数量上限；root/entry lstat/stat 错误包装为 ReviewError；排序全部改为 UTF-16 code unit（目录/文件）；指纹/证据路径使用 native realpath 解决 junction；测试覆盖 `..notes`、NUL、超长 allowedPath、>64 项、junction 跳过与 scope 替换。 |
| **Q13** | **FIXED** | 根 README：rc.4 基线、补 `dsh-agent-delegation` 包表行、测试范围与基线 155、compat 注释 rc.4；路线图：T1 改为 8 次 DSH、根+11 个 workspace 包（共 12 manifest）、测试 155、权限口径；R1 文档顶部 3 个链接改为同目录正确目标；`docs/README`、`docs/acceptance-checklist.md`、`architecture.md`、`product-principles.md`、`v0.2-native-integration.md` 抬头更新至 2026-12-23 新方向/当前 alpha，并明确 v0.1.7 是内部检查点而非稳定发布；`docs/README` 与 CHANGELOG 记账同步。对 14 个改动文档运行相对链接检查：broken=0。 |
| **Q14** | **FIXED（残留：CI 未远端执行）** | `workspace.mjs build` 产出每包内容哈希 `.build-manifest.json`（输入/输出树 SHA-256，不含 mtime/locale 排序）；staging 用 manifest 校验取代 mtime 新鲜度；新增 manifest 内容变更同 mtime 仍被拒绝的测试。staging 先写 outRoot 下 mkdtemp 临时目录、校验后备份旧目录再 rename 替换，失败恢复；outRoot 必须位于 workspace `dist` 内且拒绝 workspace 根；node_modules 内包依赖重写为 `file:../<package-name>`（vendor 仍为相对扁平目录），vendor allow-list 参数化；新增 `.github/workflows/ci.yml`（Node 24 + pnpm frozen install + verify）。`smoke-capabilities.mjs` 增加 R1 delegation 路径检查（默认关闭、continuable preset provider、统一 trace、preset restrict）。已删除 `.tmp/dsh-home`（真实会话转储）、`.tmp/npm-cache` 与临时日志；保留合成的 `.tmp/r0-lab` 证据与既有 `.tmp/direction-review`。CI workflow 当前未在本机或远端执行。 |
| **Q15** | **FIXED** | `delegate_review`/`execute_readonly_route` 共用 `disposeOnce` Promise，onAbort 与 finally 只调用一次 `activation.dispose()`；测试用 setImmediate 保证激活已发布后再中止，断言 disposeCount===1，并新增外部路由中止、provider 能力/预设限制失败/并发预算负路径。测试 mock 更新为真实 provider 形状（continuable/capabilities/start）；`routing.ts` 顶部与兜底注释不再引用 `.tmp` 分发外路径，改为 docs 执行记录与设计路径。 |

### 仍需保留的限制

- **外部权限与隔离不是 DSH 强制**：Q2 只能如实披露；调用方/部署方必须在外部 provider 侧配置 permission reject，并使用与可写工作区分离的一次性快照。需要真正不可变/可审计隔离时，应进一步提供宿主级只读挂载或独立只读副本；不能把当前哈希/manifest 当作安全沙箱证明。
- **Q3 残余 TOCTOU**：逐文件 lstat/read/lstat 与符号链接拒绝已实现，但文件在读取瞬间被替换的理论窗口不能由 Node fs 调用完全消除；外部进程的临时写入还原、命令/网络副作用也不可见。
- **证据仍为合成任务**：七审加固后的 155 项测试与 smoke 覆盖协议/负路径，不替代真实任务需求、独立留出泛化与美元净收益；`0.2.0-alpha.1` 仍是实验性预发布，真实任务触达外部 ACP 前应复核 Q2 部署前提。
- **真实模型 smoke 未重跑**：当前真实输出（spec 5 TP/1 overreach、compact 5/5 且旧输出一条缺 lineEnd、dense 正确）来自加固前原型；本轮没有证据宣称加固后真实模型质量提升。无独立持久 trace 存储、无 token usage、无自动费用熔断。
- **打包/CI 残余**：内容 manifest 与临时替换降低了 stale/半成品风险，但非跨崩溃事务；`verify` 设计上会 build 写入 `dist`；`smoke-deveco` 仍是真实 CLI 手测，R1 路径由 `smoke-capabilities` 覆盖；远端 CI 未执行。

---

## 八审：可读性与产品化专项审查（2026-12-23，hy4-flash 子代理 + 主代理核验）

| 项 | 值 |
|---|---|
| 审查对象 | `r1/alpha-2` 工作区（`v0.2.0-alpha.1` 实验预发布基线；12 个 manifest、164 个测试） |
| 审查执行 | DeepSeek Harness 子代理（hy4-flash）独立静态通读 + 主代理交叉核验 |
| 审查方法 | 静态通读源码、测试、脚本、staging 产物与全部文档；不修改任何被审查代码 |
| 审查聚焦 | 可读性（模块体量、重复、命名、文档与代码一致性、测试可读性）与产品化（安装门槛、版本单一真源、本地化、验收门禁、CI） |

> 状态说明：本节不改写此前一到七审及处置记录的事实；仅追加可读性/产品化视角的新发现与建议。

### 结论概述

方向、路线、设计与执行记录的分层纪律仍是本项目最强项，能力边界与未证明收益的披露非常诚实（`docs/README.md:5-19`、`docs/execution-record-r1-iteration2.md:38`）。本轮新增风险集中在三处：**安装与验收门槛**（手工 build+stage+完整重启 DSH，且 `docs/acceptance-checklist.md` 227 行全属 v0.1.7 历史，没有 alpha.1/R1 的验收清单与 Windows CI）、**版本与组合元数据多处硬编码**（12 个 manifest 目前一致，但缺少自动门禁）、**根 README 346 行中主体仍是 v0.1.3–v0.1.7 历史叙述**，掩盖了安装包内仅 38 行的清晰产品说明（`packages/agents-bundle/release/README.md`）。可读性上，`packages/agent-mode/client.js` 2402 行与 5 个千行级 Host 文件、多个 130–268 行长函数、跨包重复小工具是主要维护成本。

### 一、高优先级（建议真实任务试用与稳定发布前处理）

#### P0-1. 缺 alpha.1 / R1 验收清单与 Windows CI 门禁

- **位置**：`docs/acceptance-checklist.md:1-7`（227 行全属 v0.1.7 历史）；`.github/workflows/ci.yml:10-22`（仅 ubuntu-latest + `pnpm install --frozen-lockfile` + `pnpm run verify`）；`docs/multi-model-review.md:942,951`（远端 CI 未执行）。
- **问题**：没有针对 R1 的可交接验收清单（`enableRouteAdvisor`/`enableReadonlyExecution` 开关、`presetToolFilter` 实际工具清单 `[]` / `read,glob,grep`、`snapshotRoot` 缺失/篡改、trace 状态与取消、GUI 与可逆性）；CI 不含 `smoke:capabilities`、staging 产物、Windows 矩阵或发布 job，而主要运行环境是 Windows DSH。
- **建议**：新建 `docs/acceptance-checklist-alpha.md` 逐项覆盖上述路径；把 `smoke:capabilities` 纳入 `ci.yml` 并补跑一次远端 CI；增加 Windows job 验证大小写 env 冲突与 shell 模式。

#### P0-2. staging 依赖完整性与外部 ACP 安全前提的显式暴露

- **位置**：`packages/runtime-acp/package.json:30`（声明 `zod: ^4.6.6` 但源码零引用）；`scripts/stage-local-bundle.mjs:153-221,183-221`（仅复制 `@agentclientprotocol/sdk`，staged `node_modules` 无 zod；vendor/ 与 node_modules/ 双份复制并用两套依赖重写规则）；`packages/agent-delegation/src/index.ts:135`（`presetToolFilter` 只黑名单 `run_code`）；`CHANGELOG.md:38`、`packages/agents-bundle/release/README.md:36`。
- **问题**：隐性缺依赖风险；且自定义 allow 规则理论上可放行 shell/写工具，而外部 ACP 原生权限本就无法由插件强制（`reject` 只是部署前提）。
- **建议**：清理 `zod` 死依赖，在 `stageRuntimePackages` 增加已声明依赖的传递闭包校验；在 `apply()` / `execute_readonly_route` 激活前把 `boundary.permissionPolicy` 暴露到 UI 或要求显式确认；清理 `.tmp/r0-lab` 实验轨迹后再归档。

#### P0-3. 版本/兼容性单一真源与跨 manifest 门禁

- **位置**：`package.json:3` 与 11 个 workspace `package.json`；`scripts/compat-probe.mjs:7`（`expectedDsh`）；`pnpm-workspace.yaml:1-29`（28 条 rc.4 例外）；`packages/agents-bundle/test/release.test.mjs:56`；`packages/agent-tool-bridge/src/index.ts:296`（`serverInfo.version`）；`engines.node` 仅 6/12 声明。
- **问题**：12 个 manifest 的 `0.2.0-alpha.1` 与 `engines.dsh` rc.4 目前一致（正面），但版本散落在 5+ 处硬编码，无自动一致性检查，下次 bump 易漏改。
- **建议**：由根脚本生成或断言 `compat-probe.mjs`、`pnpm-workspace.yaml` 例外、`release.test.mjs`、`serverInfo.version`；在 `verify` 中加跨 12 manifest 的 version / `engines.dsh` / `engines.node` 一致性门禁。

### 二、中优先级（正式发布与可维护性）

#### P1-1. 根 README 瘦身与历史分层

- **位置**：`README.md`（346 行、约 50 KB；`v0.1.3`–`v0.1.7` 章节占主体，`:30,32` 状态列仍写“v0.1.6 待本机验收”）；对比 `packages/agents-bundle/release/README.md`（38 行，结构清晰）。
- **建议**：根 README 压至 ≤120 行，只保留当前方向、包表、安装与限制；v0.1.x 历史整体迁入 `docs/history/`，并以安装包 README 为产品门面。同步清理各包 README 的过期版本措辞。

#### P1-2. 本地化与错误信息统一

- **位置**：`packages/agent-mode/client.js:190-199`（仅 zh/en，其余 6 语言落英文）；composer 硬编码 `'Agent'/'Mode'/'Model'/'Effort'/'DSH preset'`（`:438,442,724,1071,1083,1203,1213`）；Host 错误全英文且 client 多处直接透传（`:1007,1344,1364,1540-1546`），仅 HTTP 405 被映射为重启提示（`:1530-1538`）；`scripts/stage-local-bundle.mjs:350`（staged 描述固定取 en.json，忽略 `release/locale/zh.json:4`）。
- **建议**：Host 侧引入带 code 的本地化错误表，client 只按 code 取 `t()`；移除硬编码标签与原始异常透传；staged 描述按当前 locale 选择。

#### P1-3. 降低 staging 与文档组合复杂度

- **位置**：`scripts/stage-local-bundle.mjs:252-453`（515 行脚本，release/split 两模式、内容哈希、outRoot 边界、原子替换）；`subbundles.json` + `subbundles/<id>/bundle.json` + 两份 patch 三处元数据同步；`scripts/stage-local-bundle.mjs:248-250`、`packages/agents-bundle/test/bundle.test.mjs:32-68`（patch 内 `presetToolFilter` 只做行 id 去重与正则断言）。
- **建议**：用一份生成的 `bundle-manifest.json` 派生 `subbundles.json`、`bundle.json` 与 `dsh.bundle.patch`，并加一键 `pnpm run stage:local` 自检；为 patch 增加权限白名单语义校验，替换脆弱的逐行 YAML 正则匹配。

#### P1-4. 拆分巨型文件与长函数

- **位置**：`packages/agent-mode/client.js`（2402 行，内联 CSS :201-343、zh/en 字典 :14-199、store/composer/Settings :505-2205；`SettingsAgents` 约 658 行 :1548-2205）；`packages/agent-delegation/src/index.ts:452-710`（`buildRouteExecutorTool` 258 行混合校验、provider 形状、预算、快照、activation、abort、trace）；`packages/runtime-llm/src/index.ts:743-1176`（`stream()` 268 行 + `initializeSession()` 166 行）；`packages/agent-catalog/src/service.ts`（1351 行）、`packages/runtime-acp/src/runtime.ts`（1212 行）、`packages/agent-tool-bridge/src/index.ts:276-544`（`startToolBridgeServer` 269 行）、`scripts/r1-evaluate.mjs`（864 行混合校验/评分/汇总/Markdown/CLI）。
- **建议**：优先把 `buildRouteExecutorTool` 拆为校验、预算、快照、执行、trace 四个纯函数；`client.js` 按 locale/styles/composer/settings/store 分模块；`AgentRuntimeLlmAdapter.stream()` 与 `SettingsAgents` 表单/列表拆开。收益是负路径测试可直接针对子步骤。

### 三、低优先级 / 观察项

- **工具函数与测试 helper 重复**：`isRecord`/`errorMessage`/`readJson`/`truncate` 在 `agent-catalog/src/service.ts:88,448`、`runtime-llm/src/index.ts:541`、`agent-delegation/src/review.ts:73`、`agent-tool-bridge/src/index.ts:127,131`、`scripts/r1-evaluate.mjs:26,774`、`scripts/r1-collect-runs.mjs:9,350` 重复实现；fake 服务在 `catalog.test.mjs:16-74`、`plugin.test.mjs:9` 重复。
- **测试可读性**：`bundle.test.mjs:32-68` 用正则逐行匹配 YAML，格式微调即脆断；`release.test.mjs:56` 缩进错位且硬编码版本；`scripts/workspace.mjs:53-62` 全包 `--test-isolation=none`。
- **报告单位与版本注释**：`scripts/r1-evaluate.mjs:752-753` 精度/召回 delta 用 `signed()` 输出 `-0.2143`，而 `docs/execution-record-r1-iteration2.md:38` 表述为“-21.43 个百分点”，应以百分点呈现避免误读为 -0.21%；`agent-catalog/src/types.ts:50`（v0.1.2）、`skill-bridge.ts:339`（v0.1.5 API）注释过期。
- **命名与推送状态**：包名并存 `dsh-agent-runtime` 与 `dsh-runtime-acp`/`dsh-runtime-llm` 两套词序；导出 `name='agent-delegation'` 而 patch 写 `dsh-agent-delegation`；`docs/next-version-plan.md:47`“已同步到远端跟踪引用”与 `CHANGELOG.md:40`、`direction.md:80`、`roadmap.md:120`“未推送远端”表述易混淆，建议改为“仅更新本地远端跟踪引用”。
- **traceId 生成时机**：`packages/agent-delegation/src/index.ts:531-553` 的 `finalizeTrace()` 每次调用新生成 `randomUUID()`；当前成功/失败分支各调用一次尚无损，但中止路径若复用会导致同一执行出现不同 traceId，建议提到 execute 开始处生成一次。

### 四、正面确认（本轮验证成立）

- 关键不变量注释质量高：`agent-delegation/src/safety.ts:1-6`、`routing.ts:1-9`、`scripts/build-manifest.mjs:11-16`、`stage-local-bundle.mjs:14-25`。
- 测试用 `node:test` 且用例名描述行为，`catalog.test.mjs:86-123` 有共享 setup；静态统计 164 个 `test(` 与 `README.md:150` 一致。
- 12 个 manifest 的版本（`0.2.0-alpha.1`）与 `engines.dsh` 基线一致；staging 具备内容哈希 manifest、原子替换与 outRoot 边界校验。
- 文档纪律与披露诚实：`docs/README.md:19` 明确「规范优先级：方向 > 路线图/设计 > 历史文档」「代码说明现在实现了什么」；`docs/execution-record-r1-iteration2.md:38` 如实记录加固后配对 smoke 对 routed 不利。
- 安全边界设计正确：只读桥 loopback + 随机 token + 1 MiB/并发/超时/取消与错误泛化、`secretEnv` fail-closed 不回显密钥、`presetToolFilter` 经 `ctx.tools.restrict`、快照逐次 lstat/native realpath 复验。

### 五、处置建议汇总（按顺序）

1. 新建 `docs/acceptance-checklist-alpha.md`，把 `smoke:capabilities` 纳入 CI 并补跑远端 CI、补 Windows job（P0-1）。
2. 清理 `zod` 死依赖、加 staging 依赖传递闭包校验、激活前显式暴露外部 ACP 权限边界并清理 `.tmp/r0-lab`（P0-2）。
3. 建版本/兼容性单一真源与跨 12 manifest 一致性门禁（P0-3）。
4. 根 README 压至 ≤120 行，历史迁入 `docs/history/`；Host 错误改为带 code 的本地化表（P1-1、P1-2）。
5. 用单一生成清单派生组合元数据；拆 `buildRouteExecutorTool`、`stream()`、`SettingsAgents` 与 `client.js`（P1-3、P1-4）。
6. 按低优先级清单统一工具函数、测试 helper、报告单位与命名，清理过期注释（三）。

### 六、事实不一致 / 可疑缺陷清单

1. **未使用且未打包的依赖**：`packages/runtime-acp/package.json:30` 声明 `zod: ^4.6.6`，源码零引用且 staging 未复制。
2. **SDK 版本文档错**：`packages/runtime-acp/README.md:3` 写 `v1`，实际 `^2.15.0`（同包 `package.json:28`、`compat-probe.mjs:37-39`）。
3. **同文件自相矛盾**：`packages/agent-mode/README.md:22` vs `:42-43`（secretEnv 不可编辑/桥仅两档 vs 已支持 secretEnv 与 `context` 三档）。
4. **加固状态漂移**：`packages/agent-delegation/README.md:74-78` 暗示七审加固待做，而 `CHANGELOG.md:44-45` 与 `docs/multi-model-review.md:923-951` 已标 Q1–Q15 FIXED。
5. **报告 delta 单位混用**：`scripts/r1-evaluate.mjs:752-753` 输出 `-0.2143`（`docs/evidence/r1-alpha1-post-hardening/report.md:24`），而 `docs/execution-record-r1-iteration2.md:38` 写“-21.43 个百分点”。
6. **推送状态歧义**：`docs/next-version-plan.md:47` vs `CHANGELOG.md:40`、`direction.md:80`、`roadmap.md:120`、`multi-model-review.md:925`。
7. **中文描述不生效**：`scripts/stage-local-bundle.mjs:350` 仅用 en.json 写入 `package.json` 描述，忽略 `packages/agents-bundle/release/locale/zh.json:4`。
8. **traceId 生成时机**：`packages/agent-delegation/src/index.ts:531-553` `finalizeTrace()` 每次生成新 `randomUUID()`。
9. **状态列过期**：根 `README.md:30,32` 仍写“v0.1.6 待本机验收”，而 v0.1.6 已是历史基线。
