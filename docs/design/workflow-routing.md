# R1 设计：薄的路由建议原型与动态工作流边界

> 状态：R1 第一迭代机制设计（2026-12-22 实验，2026-12-23 验证）；随 `0.2.0-alpha.1` 首次实验预发布，当前打包版本为 `0.2.0-alpha.2`，alpha.3 已将策略降级为 `r1-lab-2` 并冻结新增路由功能。**R1 不再代表项目总方向**：2026-12-24 新方向（[direction.md](../direction.md)）将本项目定位为执行与治理机制；R1 仅作默认关闭、可失败的只读委派实验保留。非稳定接口，不代表真实任务收益已验证。
> 上位：[方向（v0.2）](../direction.md) · [路线图（历史与收敛）](../roadmap.md) · [R0 执行记录](../execution-record-r0-workflow-validation.md)。
> 旧 [受管委托运行时设计](governed-delegation.md) 保留为受托执行者的边界参考；它不是总方向，也不要求先做通用任务内核。

## 1. 设计立场

- **DSH 主 Agent 是控制面**：持有用户关系、目标、预算、审批、最终验收和答复；不新增独立“元编排 Agent”。
- **策略只决定动作，不替代执行**：路由建议从任务的可观察结构出发，选择直接做、本地 DSH 子 Agent 或外部 ACP 执行者，并显式给出证据强度与回退。
- **固定的是约束，动态的是路径**：权限/审批、单写者/隔离、预算/停止、证据/验收、可观察/清理不变；模型和执行者随任务/状态变化。
- **先规则，后运行时学习**：R1 只写确定性的小策略；没有证据前不做在线学习、通用调度引擎或 sidecar。

## 2. R1 入口已实现的原型

包：`packages/agent-delegation`（随 `0.2.0-alpha.1` 首次实验性预发布）。

### 2.1 纯策略

`chooseWorkflowRoute({ taskKind, priority }) → WorkflowRouteRecommendation`

- `taskKind`（只读枚举）：`spec-consistency`、`compact-code-review`、`dense-code-review`、`general`；
- `priority`：`quality` | `balanced`（默认）| `speed`；
- 返回：`policyVersion='r1-lab-2'`、建议目标（`self` / `dsh-subagent` + 建议 provider/model + 只读 worker preset / `external-subagent` + provider 名）、理由、`evidence: heldout-validated | pilot | unverified`、可选 fallback 和警告。`r1-lab-2` 将全部具体路由降为 `pilot` 或 `unverified`（见下方 paired smoke 说明）。

当前规则（证据见执行记录，均仅限只读实验）：

| taskKind | priority | 建议目标 | evidence |
|---|---|---|---|
| spec-consistency | 任意 | DSH 子 Agent，`opencode-go/hy4-flash` | pilot（旧 B2 留出后，paired smoke 中 5+3 额外报告 vs 固定基线 5+0） |
| compact-code-review | 任意 | 外部 ACP（配置名 `acp`，即 DevEco 默认） | pilot（C1 3 次；paired smoke 宿主校验 5/5，外部 usage 未知）；fallback DSH Hy |
| dense-code-review | quality | DSH 子 Agent GLM-5.3 | pilot（T1；paired smoke 未覆盖 quality） |
| dense-code-review | balanced | DSH 子 Agent DeepSeek V4.1 Flash | pilot（T1；paired smoke 单种子打平但更慢/更多 token） |
| dense-code-review | speed | 外部 ACP（DevEco 默认），警告召回较低 | pilot（T1；paired smoke 仅覆盖 balanced） |
| general | 任意 | self（主 Agent 自己/普通工具） | unverified |

其中 DSH 子 Agent 目标带 worker preset：`spec-consistency` → `agents-spec-consistency`（无工具）；其余只读代码审查目标 → `agents-readonly-review`。

**加固后 paired smoke 的降级依据**：alpha.2 的三条合成任务配对结果（routed vs 固定单主 Agent baseline）为两臂均 11 TP / 0 FN，但 routed 多 3 FP、平均外层耗时 32,180.3 vs 22,336.7 ms、2 对可计量任务 token 45,766 vs 24,228；外部 compact token 未知。因此 `r1-lab-2` 警告不再把旧 pilot/held-out 结果当净收益，所有推荐都应作为待复验 pilot；完整限制与下一步见 [alpha.3 方案](../next-version-plan-alpha3.md)。

### 2.2 两个真实 Preset（入选 R1 第一迭代）

`packages/agents-bundle/cordis.patch.yml` 以 DSH rc.4 原生的 `@deepseek-ai/dsh-agent-preset` 声明两个 worker preset（`plugins` 子插件列表；不使用已废弃的 `toolFilter`）：

- `agents-readonly-review`：`@deepseek-ai/dsh-persona`（完整替换前缀、仅只读职责）+ `@deepseek-ai/dsh-tool-fs`（`read: true`、`write/edit/applyPatch: false`、`readImage: false`）+ `@deepseek-ai/dsh-tool-fs-search`（glob/grep）+ `dsh-agent-delegation` 的工具限制插件（`presetToolFilter.allow: [read, glob, grep]`）。没有 shell、子 Agent、workflow、goal、job、skill 或 Host 工具可见。
- `agents-spec-consistency`：persona + `dsh-agent-delegation` 限制插件（`presetToolFilter.allow: []`）；无任何工具，只分析调用方 prompt 中提供的规格文本。
- **为什么需要工具限制插件**：真实运行证明，仅列 `plugins` 只叠加预设作用域工具，Host 根已注册的工具仍会继承（首次 smoke 中 spec 子 Agent 看到 27 个工具）。`dsh-agent-delegation` 的 `presetToolFilter` 在 preset 作用域调用 DSH `ctx.tools.restrict`，由此形成真正的隔离清单。
- 预设是能力裁剪，不等同于沙箱/权限系统：外部 ACP 原生工具不受 DSH 管理；插件无法检查或强制外部 provider 的权限模式，部署方必须将外部 provider 配置为 reject，并只对无权修改仓库的一次性快照使用。这是部署前提，不是代码已强制的边界。

### 2.3 默认关闭的 DSH 工具

当 agent-delegation 插件配置 `enableRouteAdvisor: true` 时注册模型可见工具 `choose_workflow_route(taskKind, priority?)`：

- 它**只返回建议**，不启动子 Agent、不修改文件、不授予权限、不验收结果；
- 调用方 DSH 主 Agent 仍需使用 DSH 原生 `workflow`/subagent 或受控外部配置执行，并独立核验结果。

配置 `enableReadonlyExecution: true` 时另注册 `execute_readonly_route(taskKind, priority?, prompt)`：

- 依据同一路由选择一个动作并把**单个**只读任务交给子执行者：本地 DSH 目标要求 continuable provider 且声明 `agentPreset`/`agentOptions`（`spawn` 满足），传上节预设和所选 `opencode-go` 模型，新上下文；外部 ACP 目标要求外部 one-shot provider（不能是本地 continuable/spawn），必须配置 `snapshotRoot`/`allowedPaths`，前后核对快照指纹。provider 形状不匹配在执行前失败（`DELEGATION_PROVIDER_INCOMPATIBLE`）。真实运行已验证 spec 子 Agent 工具 `[]`、readonly-review 子 Agent 工具仅 `glob/grep/read`；compact 外部路径返回 5/5 目标 findings，快照未改变。
- **外部 ACP 权限前提须显式确认**：配置 `acknowledgeExternalPermissionPrerequisite: true`（默认 false）后，部署方声明已在外部 provider 侧配置原生 `permission: reject` 且只使用一次性只读快照。未确认时，`delegate_review` 与外部 ACP 路线在 provider 查询/快照/激活前返回 `DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED`（route 为 refused trace，boundary 标 `permissionAcknowledgement: "missing"`）；本地路线不受影响。已确认 trace 标 `operator-acknowledged-not-verified`，这不是 DSH 的权限证明。
- 代码审查任务（compact/dense）要求快照且对输出严格按 findings JSON 做宿主校验（单对象、最多一个无伴随文本的 fence、字段/路径/行号/长度校验），返回 `validation.accepted/rejected`；spec-consistency 返回长度受限原文；不验证语义真值。
- 返回 `{ executed, route, output, trace }`：成功 trace 含 `traceId`、策略版本、任务类型/优先级、目标、evidence、实际 provider、状态/阶段、stopReason、耗时、`startedAt`/`finishedAt`、`cwd`、`childId`、快照前后 SHA-256、`unchanged`、`usage: null`（DSH activation 不暴露逐次 token）、输出长度和 boundary 标记（外部路线含 `permissionPolicy` 与 `permissionAcknowledgement`）；失败/拒绝同样返回统一 trace，取消时 trace 附在 AbortError 上。`general` 的 not-dispatched trace 也含 target/evidence；**没有独立持久 trace 存储**，随工具结果进入 DSH 会话日志。
- 不自动重试、不采集验收语义、不自动把结果当正确；`general` 返回 `executed: false`，由主 Agent 自己处理。执行预算：prompt ≤ 65,536 字符、`timeoutMs` ≤ 1,200,000 ms、共享并发 `maxConcurrentExecutions` 默认 2/上限 16；超额 fail closed。无费用/单价熔断，美元预算仍是人工门禁。
- 出站 focus/prompt 扫描高置信度密钥模式并拒绝发送；错误/诊断文本脱敏。此检查是出站卫生层，不是 DLP 完整保证。
- 快照指纹每次重新 `lstat` + native `realpath` 并校验根内路径，跳过/拒绝符号链接与非常规文件，检测 scope 目录替换，包含 mode bits，限制文件数 2,000/总量 32 MiB；不声称 OS 级不可变。
- 只在本插件显式启用时注册；默认加载不做任何新动作。`delegate_review` 与它独立启停。

### 2.4 已有只读组件

同一包内的 `delegate_review`（需要 `snapshotRoot` 配置）保留为“有界只读外部审查”组件：

- 只读范围（allowedPaths）、finding 结构/路径/行号校验、前后快照指纹、默认禁用、取消/清理；
- 旧方向下尝试把它作为默认外部审查没有净收益，故不作为总方向；R1 中仅在合适路由（如 compact-code-review 的 DevEco 外部执行）下复用其核验原语。
- `choose_workflow_route` 不依赖 `snapshotRoot`，与 `delegate_review` 独立启停。

## 3. R1 下一步执行范围

1. **本轮已完成**：两个 preset、工具限制插件、路由建议与 `execute_readonly_route` 薄执行器，并按[七审](../multi-model-review.md)补齐 provider 能力校验、快照复验、trace、预算/并发、脱敏、严格解析、生命周期与文档门禁；全仓 **155/155** 测试通过；`0.2.0-alpha.1` 本地 staging 成功。
2. **本轮已完成真实只读 smoke**：在隔离 DSH profile / 有效凭证下验证 `spec-consistency`（工具 []，5 TP + 1 overreach）、`compact-code-review`（外部 ACP，5/5 findings）、`dense-code-review/balanced`（工具仅 read/glob/grep，正确指出目标缺陷）。记录见[执行记录](../execution-record-r1-iteration1.md)。
3. 仍需用真实任务、新独立任务族和固定基线做净收益复验；当前只达到实验性 alpha 预发布门槛，未达到真实需求/稳定版门槛。复验通过才升级 evidence/策略；否则保留警告/回退并收敛。
4. 任何写操作不在 R1 入口范围内；需要写入时必须先具备可证明的隔离、审批和证据门禁。
5. **alpha.3 收敛冻结**：不新增路由/模型/协议/UI；先完成公平匹配基线与独立留出；只有复现质量或净成本优势才保留对应规则，否则收敛为固定执行者/单 Agent 默认。详见 [next-version-plan-alpha3.md](../next-version-plan-alpha3.md)。

## 4. 停止/收敛条件

- 没有真实任务采用或只有合成任务有效 → 不进入 R2，不发布稳定版（当前只能是实验性 alpha 预发布）；
- 留出任务上最佳固定执行者已与路由策略持平或更好 → 收敛为固定执行者/静态任务类型规则；
- 路由自身开销使净收益为负、或交付无安全保证 → 回到单 Agent/工具，必要时停止项目。
