# 下一版本方案：`v0.2.0-alpha.3`（R1 收敛、公平对照与收尾）

> 状态：2026-12-23，`0.2.0-alpha.3` 开发中；包版本在收尾前保持 `0.2.0-alpha.2`，不提前 bump/打 tag/推送。
> 基线：`main` / `f767bf8`（`0.2.0-alpha.2` 实验性开发检查点；`origin/main` 已同步）。
> 定位：**不新增路由能力、不进入 R2、不升 beta/稳定版**；先冻结并降级声明，再用公平配对与独立留出决定保留还是收敛。
> 方向依据：2026-12-24 [方向基线 v0.2](direction.md) 已将本项目收窄为执行与治理机制；`dsh-workflow-bundle` 仅承担独立的目的/效率策略与度量草案（当前只有 `docs/direction.md`，未实现）。本计划是 alpha.3 的收敛执行方案，不引入第二张路由表。

## 1. 当前证据与决定

加固后真实模型合成 paired smoke（[执行记录 R1 iteration 2](execution-record-r1-iteration2.md)、[证据目录](evidence/r1-alpha1-post-hardening/README.md)）：

| 指标（3 条合成任务） | routed | 固定单主 Agent baseline | 差值 routed − fixed |
|---|---:|---:|---:|
| TP / FP / FN | 11 / 3 / 0 | 11 / 0 / 0 | 0 / +3 / 0 |
| Precision / Recall | 78.6% / 100% | 100% / 100% | −21.4 个百分点 / 0 |
| 平均外层耗时 | 32,180.3 ms | 22,336.7 ms | +9,843.7 ms |
| 有成对 token 的 2 个任务 | 45,766 | 24,228 | +21,538 |
| 外部 ACP token | 未知（不插补） | — | — |

这批证据**不足以支持继续扩张 R1**：routed 没有质量或净成本优势。但它也不是最终判决：只有一次重复、合成任务；固定基线使用无委托 bundle 的完整 base tools，不是同工具面；其原始输出未由宿主校验。因此 alpha.3 的决定是：

1. 冻结新增路由/模型/协议/UI；默认仍是单主 Agent，R1 全部 opt-in。
2. 降级策略证据声明与警告，避免把旧 pilot/held-out 片段当当前净收益。
3. 用**匹配工具面**的固定基线与**独立留出任务**再判一次；仍不成立就收敛，而不是继续堆功能。

## 2. 工作包

### WP1：证据降级与功能冻结（本切片）

- `WORKFLOW_ROUTING_POLICY_VERSION` 从 `r1-lab-1` 升为 **`r1-lab-2`**。
- `spec-consistency` 的 `evidence` 从 `heldout-validated` 降为 `pilot`；其 rationale 不再以旧 B2 结果暗示优势。
- 所有路由建议的公共警告加入 alpha.2 paired smoke 事实（两臂 11 TP/0 FN，routed +3 FP、更慢、更多 token，外部 usage 缺失）；spec/compact/dense 再加对应细项。
- 不改变路由目标/默认关闭/外部权限显式确认；不新增执行能力。现有真实运行证据保留其旧 policy 版本，不追改。

### WP2：公平固定基线与独立留出

- **匹配基线**：同一任务、同一模型/预设（或明确同工具面固定执行者）、同一只读工具范围、同一快照与宿主 findings 校验；例如固定 DeepSeek V4.1 Flash + `agents-readonly-review` 对照所有代码审查任务，必须报告与 routed 的目标差异。
- 现有“直接单主 Agent”基线保留为产品级基线，但与匹配基线分开报告；不得把工具面/权限差异说成纯模型效应。
- **独立留出任务**：运行前预注册新任务包（第二个短规格一致性任务、新紧凑代码审查 C 类任务、新密集审查任务）、seeds、验收与停止规则；不得用已见合成任务冒充留出。
- 每任务重复，记录质量（TP/FP/FN、precision/recall）、外层/trace 耗时、token 来源、费用（只有可信单价时）、失败/取消/清理与边界观察；缺失不插补。
- **决策规则**：只有 routed 在独立留出上相对最佳匹配固定基线表现出可复现质量或净成本优势，才保留对应小范围规则；否则收敛为固定执行者/单 Agent 默认，删除或仅保留明确 lab 入口。真实任务采用/需求证据仍单列，不可由合成结果替代。

### WP3：CI、P1 与发布收尾

- 实际确认 GitHub Actions Ubuntu/Windows job、`pnpm install --frozen-lockfile`、`verify`、`smoke:capabilities`、`stage:local`；远端未通过前不宣称门禁已绿。
- 八审 P1 按风险选择：根 README 瘦身/历史分层、Host 错误 code 与本地化统一、staging 单一清单；巨型文件/函数拆分与测试结构整理单列追赶项，不混入证据判断。
- 收尾时统一 12 manifests 版本、CHANGELOG、README/验收清单、执行记录、staging；是否打 `v0.2.0-alpha.3` tag/推送需明确确认。历史 `v0.2.0-alpha.1` 与 `0.2.0-alpha.2` 记录不追改。

## 3. 不做与停止条件

- 不做：新路由类型/模型/外部协议、自动分类器、写委托/审批自动化、R2 跨运行学习、通用多 Agent 编排、稳定版承诺。
- 如果公平对照仍无法显示可复现优势：停止路由扩张，收敛默认执行者；不为保留路线继续加指标或换任务。
- 如果仅某个任务族出现信号：只保留该族的小规则并继续标 pilot，不推广到其他族。
- 如果 CI 或真实隔离前提无法满足：不发稳定版，不把未验证项写为已保证。

## 4. 本切片状态

- 已完成：`r1-lab-2` 证据降级、公共/分路线 paired-smoke 警告、路由测试与本文档；其余 WP2/WP3 待后续开发。
