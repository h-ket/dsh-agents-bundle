# 路线图：R0/R1 历史阶段与 alpha.3 收敛状态

> 状态：**历史路线与收敛记录**（2026-12-22 建立，2026-12-24 按方向基线 v0.2 校订）。本文件保留 R0/R1 实验、证据门槛与 alpha 交付过程；**R2/R3 不属于当前本项目路线**。自 2026-12-24 起本项目定位为[统一主体下的 Agent 执行与治理机制](direction.md)，不同目的/任务下的效率策略与度量由独立 `dsh-workflow-bundle` 草案承担（当前仅方向文档，未实现）。R1 只读路由冻结为实验模块并处于 alpha.3 收敛。<br>
> 关系：把[方向基线](direction.md)转成阶段、交付和停止条件；配合[工作流路由设计](design/workflow-routing.md)与[R0 执行记录](execution-record-r0-workflow-validation.md)。
> 当前版本为 **v0.2.0-alpha.2 实验性开发检查点**；v0.2.0-alpha.1 是首个 R1 实验预发布，v0.1.7 为前一内部检查点基线（非稳定发布）。**真实用户需求、独立任务泛化与净经济收益尚未验证。**

## 阶段总览

| 阶段 | 要回答的问题 | 主要产出 | 退出/升级条件 |
|---|---|---|---|
| **R0：证明选路有价值** | 不同执行者是否各有任务适配优势？按任务选路是否优于固定选择？ | 受控任务、基线、跨任务证据、停止/继续决定 | 已取得初步 lab 证据（见下）；真实需求门槛仍未满足 |
| **R1：最小可运行路由闭环（当前）** | 能否用轻薄策略把任务结构映射到执行者/动作，且不增加不可解释开销？ | 可测试的路由建议/执行原型、trace、留出验证 | 预注册策略在独立任务上复现质量与成本优势；有真实任务试用或明确缩小范围 |
| **R2：跨运行优化** | 哪些路由/步骤稳定有效？如何从轨迹改善策略？ | 轨迹评估、可复用模式、内化稳定步骤 | R1 净收益可复现且需要跨运行学习，才做 |
| **R3：按需扩展自治** | 何时需要异步、有限并发、多执行者、外部受托长任务？ | 对应能力与治理 | 单项有独立可测收益和安全边界 |

R2、R3 不应提前抢占 R1。路线主轴是完成最小路由验证并下调无证据的复杂性。

## R0：已完成的第一轮（受控实验）

### 做了什么

- 定义三类只读任务族：
- **A（T1）**：同一 seeded 代码审查（4 个缺陷，8 次 DSH/3 次 DevEco 运行）；
  - **B**：显式规格矛盾审查（B1 7 条 + 留出 B2 经复核 5 条真实矛盾）；
  - **C（C1）**：全新“工作流运行时”快照（SPEC + 4 个模块，5 个可复现缺陷），三 DSH 模型 + DevEco 各运行；DevEco 额外重复两次。
- 记录质量（预置命中/误报）、耗时、DSH 会话 totalTokens、DevEco 自报 usage/费用。

### 结果摘要

| 任务族 | 关键观察 |
|---|---|
| B 显式规格一致性 | **Hy**：B1 7/7、B2 5/5；平均约 8 秒、25.8k tokens；DeepSeek 11/12，GLM 12/12 但平均约 156 秒、69.2k |
| C1 紧凑规格驱动代码审计 | 四个执行者全部 5/5；**DevEco（默认模型，直接 ACP）**三次均 5/5，平均约 13.3 秒、11.6k 自报 tokens、约 $0.00384；DeepSeek 46.0 秒/95.9k，Hy 26.1 秒/85.9k，GLM 216.0 秒/111.9k |
| A T1 密集边缘代码审查 | GLM 两次 4/4（约 310 秒/140k）；DeepSeek 三次均 3.67/4（约 213 秒/151k）；Hy 三次严格 2.67/4（约 106 秒/120k）；DevEco 三次均 2.33/4（约 20.6 秒/21.4k） |

### 能得出与不能得出的结论

能：

- 不存在一个在质量/时间/token 上同时压倒所有任务的固定执行者；
- “显式规格一致性 → Hy”通过了一次独立留出任务（B2）验证；
- “紧凑、有清晰 SPEC 的代码审计 → DevEco”在 C1 同任务 3 次重复上稳定且最快最省，但仍是单任务 pilot、模型 id 未知；
- “深层/密集审查 → 质量优先 GLM”只在 T1 上得到部分支持；C1 上全员 5/5，GLM 不再有优势，不能作为通用规则。

不能：

- 不能证明真实用户会反复交办这些任务；
- 不能证明跨更多任务/模型版本泛化，或 DSH 模型的美元成本；
- 不能把合成任务结果写成产品收益，也不能据此发布版本。

### R0 决定

- 受控门槛：**初步通过**（任务依赖的选路信号可重复出现，足以进行小范围 R1 原型）。
- 真实需求门槛：**未满足**（暂无真实重复用户任务）。
- 用户已决定推进；先进入 **实验性 R1** 的只读/受控范围；R1 第一迭代完成真实只读 smoke 与测试后，2026-12-23 授权形成 `0.2.0-alpha.1` 实验预发布（仍非稳定版）。

## R1：最小可运行路由闭环（当前阶段）

### 范围

1. **确定性路由建议 + 薄执行器原型（已落地初版）**
   - 包 `dsh-agent-delegation` 提供纯函数 `chooseWorkflowRoute({ taskKind, priority })`；
   - 可选 DSH 工具 `choose_workflow_route`；默认不启用，显式配置 `enableRouteAdvisor: true` 才注册；
   - 仅返回计划（执行动作、模型/provider、理由、证据强度、回退、警告），**不执行、不审批、不声称已验证结果**。
   - R1 初版规则：`spec-consistency → DSH Hy4 Flash / agents-spec-consistency`；`compact-code-review → 外部 ACP（DevEco）`；`dense-code-review` 按 `quality → GLM / agents-readonly-review`、`balanced → DeepSeek / agents-readonly-review`、`speed → 外部 ACP（DevEco，低召回警告）`；`general → self`。
   - 代码里的 `evidence` 字段区分 `heldout-validated` / `pilot` / `unverified`，不要把候选当定论。
   - 已实现 `execute_readonly_route`（需 `enableReadonlyExecution: true`）：按同一策略启动**一个**只读子 Agent，本地 `spawn` 传入 `agentPreset` + `agentOptions`，外部 ACP 要求 snapshotRoot 并做前后快照指纹；返回输出与 trace。
   - 两个 Preset 通过 `dsh-agent-delegation` 的 `presetToolFilter` / `ctx.tools.restrict` 屏蔽宿主继承工具；实测 spec 子 Agent 工具 `[]`、readonly 子 Agent 仅 `glob/grep/read`。
- 全仓 **155/155** 测试通过；隔离真实模型 smoke 覆盖 spec（5 TP + 1 overreach）、compact（外部 ACP 5/5 目标 findings）、dense/balanced（正确指出容量缺陷且仅见 3 个只读工具）。详见[执行记录](execution-record-r1-iteration1.md)。

2. **执行原型后续（R1 复验与收敛）**
   - 单子任务 execute 路径已在隔离真实模型环境跑通；下一步用真实任务、独立任务族与固定基线对照净收益，而非继续加功能；
   - 加固后合成 paired smoke（alpha.2）显示 routed 未占优势；当前策略 `r1-lab-2` 已降级为全部 pilot/unverified 并冻结功能，下一版本方案见 [alpha.3 收敛计划](next-version-plan-alpha3.md)；
   - DSH 主 Agent 保持主循环与主位；不新造一套通用调度内核；
   - 记录路由决定、实际执行者、耗时/tokens、验收结果与失败原因；出现偏差/失败可回退主 Agent 自己做。

3. **安全与验收边界**
- 只读任务只对脱敏/一次性快照；外部 ACP 的 `permission: reject` 是部署方必须配置的前提，插件无法检查或强制外部 provider 权限模式；不得把该前提写成 DSH 已强制保证；
   - 宿主对证据/路径/行号做机械校验；不把候选 findings 当已验证事实；
   - `choose_workflow_route` 工具本身不产生副作用；不管理写入、租约、审批。

4. **R1 尚需验证**
   - 在独立的新 C 类任务上复现“紧凑规格代码审计 → DevEco”；在第二个 B 类/其他短规格任务复现 Hy；
   - 用新留出密集审查验证 GLM/DeepSeek 召回优势，并补测更多重复；
   - 取得模型价格或明确将成本指标限定为 token/耗时；
   - 找到真实任务/用户试用，验证是否优于单 Agent 与人工直用。

### R1 退出/进入 R2 的门槛

- 预先冻结的规则在**独立留出任务**上相对最佳固定基线显示可复现的质量或净成本（时间/token/单价）优势；
- 路由自身开销（分类、调度、追踪）不超过收益；
- 失败/未知/取消可清理，无未授权副作用；
- 有真实任务的采用或至少明确的需求证据；
- 否则收敛为固定执行者/简单任务类型路由，不做 R2。

## R2：跨运行优化（暂缓）

只有 R1 成立且多轮轨迹显示可复用改进空间：
- 用轨迹统计不同任务结构、模型与预算的表现，更新规则/阈值；
- 可考虑轻量分类器或成本模型，但不先建通用学习/对话式元编排 Agent；
- 把稳定步骤内化为工具/技能/确定性流程，删除低价值 Agent 边界；
- 内核是否需要抽出、是否 sidecar，按寿命/隔离/恢复的真实瓶颈决定。

## R3：按需扩展（暂缓）

异步长任务、有限并发、多个独立执行者、受托外部实现、原生团队前端，逐项凭真实需求和独立可测净收益进入；默认不建群、不默认多写者、不以 Agent 数量作为成果。

## 现有资产处置

| 资产 | 新方向下角色 |
|---|---|
| `dsh-runtime-llm` | 保留为单 Agent 直接模式维护线，不再加多 Agent 功能 |
| `dsh-runtime-acp` / `dsh-agent-catalog` / `dsh-agent-tool-bridge` | 作为可路由的执行者/能力适配与只读桥，按任务需要调用 |
| `dsh-agent-mode` | 统一入口与最小可观察界面；不做多 Agent 控制台 |
| `dsh-agent-delegation`（随 0.2.0-alpha.1 实验预发布） | 只读证据核验 + R1 路由建议/薄执行器 + preset 工具限制；旧 `delegate_review` 仅作为有界外部审查组件，不是总方向 |
| `dsh-agents-bundle` | 薄安装/组合入口；不承载业务逻辑 |
| `dsh-pack-harmonyos` | 条件性的领域能力包，按真实切口启用 |

## 版本与发布

- 当前版本 **v0.2.0-alpha.2**：根与 **11 个** workspace 包同步（共 12 个 manifest）；CHANGELOG 已新增实验 alpha.2 条目；本地 staging 与 metadata 门禁已更新；本地已提交、尚未打新 tag 或推送。
- 前一个实验性预发布 **v0.2.0-alpha.1**：首个 R1 检查点，已形成发布提交 `fec6d63` 与 annotated tag；其原始条目、tag 与证据不追改。
- 原“固定只读审查”草稿方案（从未发布、无 tag）已在 T1 止损，**不恢复**；本 `0.2.0-alpha.1` 按新方向重新界定，只含 R1 只读路由/执行/预设与文档，不含旧固定审查方案或 `v0.2 原生团队`计划。
- 下一步只有在真实任务与新留出任务上取得可复现净收益，才考虑稳定版或 R2；未验证前不承诺更多功能和稳定版本。
- 新方向文档随 R0/R1 更新，历史 `docs/execution-record-v0.1.*` 不追改。
- alpha.2 开发准备记录见 [next-version-plan.md](next-version-plan.md)；当前 `0.2.0-alpha.3` 收敛、公平对照与收尾方案见 [next-version-plan-alpha3.md](next-version-plan-alpha3.md)，不提前进入 R2。
