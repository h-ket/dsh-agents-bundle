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

- **M1a 遗留绑定**：已删除的 DSH 会话可能永久遗留 `dsh_agents_sessions` 记录（docs 已承认）。建议 load 时惰性校验 DSH 会话仍存在（`ctx.agents.get` / session store 查询），不存在则删除绑定；或接入真实删除事件。
- **M1b 早期绑定静默丢失**【新发现，未记录】：`AgentSessionBindingStore.openDomain()` 在 storageDomain 尚未挂载时每次调用都重试，但该窗口内的 `save()` 是 no-op 且**不报错**——挂载完成前建立的会话绑定静默丢失，重启后无法恢复。触发窗口小（挂载顺序），但行为是静默数据丢失，至少应记录；更好是 save 失败时记一条 warning 日志。
- **M1c 指令去重状态漂移**：`instructionIds` 仅内存；恢复后"重放一次当前上下文"意味着若 DSH 侧发生过多次指令更新（baseline + 多次增量），恢复后的外部会话只看到"当前"快照，与 DSH 日志的演进不一致。单 Agent 下可接受，多 Agent / 长会话下值得把"重放一次"改为"重放 baseline+全部增量"或持久化已发 id 集合。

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
