# 文档索引

本项目自 **2026-12-24 方向基线 v0.2** 起聚焦**统一主体下的 Agent 执行与治理机制**（外部 ACP 接入、只读能力桥、受控委托/权限/快照/校验/trace）；2026-12-22 的“动态多 Agent 工作流优化”降为 R1 实验背景。不同目的/任务下的效率策略与度量由独立 `dsh-workflow-bundle` 方向草案承担（当前仅 `docs/direction.md`，未实现、无代码依赖）。当前版本为 **v0.2.0-alpha.2 实验性开发检查点**（alpha.3 收敛进行中；无新 tag）；R1 paired smoke 未显示 routed 净优势，真实任务需求、独立留出泛化与净收益仍未证明；alpha.3 已冻结路由并降级为 `r1-lab-2`。

## 当前有效的方向、路线与设计

按以下顺序阅读：

1. [方向：统一主体下的 Agent 执行与治理机制（v0.2）](direction.md) — 本项目负责执行机制与治理，不负责不同目的下的效率策略层；职责边界、固定原则、实验性 R1 的有限保留与止损。
2. [路线图（历史阶段与收敛状态）](roadmap.md) — R0/R1 历史证据与门槛、alpha.3 冻结/收敛状态、资产处置与版本口径；R2/R3 不属于当前本项目路线。
3. [R1 设计：薄的路由建议原型](design/workflow-routing.md) — 确定性路由规则、`choose_workflow_route` 工具、只读组件、下一步范围与停止条件。
4. [执行记录：R0 动态工作流选路验证](execution-record-r0-workflow-validation.md) — 受控任务结果、留出验证、token/耗时口径与限制。
5. [执行记录：R1 第一迭代](execution-record-r1-iteration1.md) — 两个真实只读 Agent Preset、`ctx.tools.restrict` 工具边界、薄执行器、155/155 测试、隔离真实模型 smoke 与仍未满足的真实需求/稳定收益门槛。
6. [多模型审查](multi-model-review.md) — 七审记录及其后的处置记录；Q1–Q15 修复/降级披露状态、验证证据与仍存限制以处置记录为准。
7. [下一阶段开发准备](next-version-plan.md) — `0.2.0-alpha.2` 候选工作包：加固后真实模型复验、残余安全边界、可观测性与门禁。
8. [R1 评测协议、对比入口与会话采集](design/r1-evaluation-protocol.md) — 任务包/运行记录格式、findings/conflicts 评分、paired 对比与不插补口径（`scripts/r1-evaluate.mjs`、`scripts/r1-collect-runs.mjs`）。
9. [执行记录：R1 第二迭代（加固后真实 smoke 与评测接线）](execution-record-r1-iteration2.md) — 隔离重跑三条合成 smoke、严格输出负路径、时间戳修复、脱敏证据与仍缺的 baseline/留出/成本。
10. [alpha.2 / R1 验收清单](acceptance-checklist-alpha.md) — 当前版本自动化/Windows 门禁、默认关闭与可逆性、外部 ACP 权限前提显式确认、工具/预设清单、快照/校验/预算/trace 检查与人工隔离 smoke 步骤。
11. [八审 P0 处置记录](execution-record-review-p0.md) — metadata 单一真源、依赖闭包校验、外部 ACP 显式确认、验收清单与 Windows CI 变更及未验证项。
12. [下一版本方案：alpha.3 主线接入可靠性与工程收尾](next-version-plan-alpha3.md) — 真实 DSH 接入验收、CI/frozen-lockfile 门禁、README/错误本地化、R1 冻结与发布退出条件；效率策略与度量归独立 `dsh-workflow-bundle` 草案。
13. [alpha.3 Host 级隔离验收记录（部分）](execution-record-alpha3-host-acceptance.md) — DSH rc.5 Windows CLI 在隔离 profile 安装 staged bundle、组合配置、Web Host 启动/首页清单子集；明确未验证的真实 GUI/ACP/CI 与凭据清理注意事项。

规范优先级：**方向 > 路线图/设计 > 历史文档**。代码和测试说明“现在实现了什么”；新方向文档说明“接下来为什么做、先做什么、何时不做”。二者不得混写。

## 历史方向与实现基线

- [受管委托运行时设计](design/governed-delegation.md)：原 2026-12-19 方向的技术展开。2026-12-22 起保留为受托执行者（任务契约、隔离、审批、证据、恢复）的子设计参考，不再是总方向；其中未验证内容不代表已实现。
- [当前 README](../README.md)：方向 v0.2、包结构、安装验证与边界；[README 历史全文归档](history/README-alpha3-pre-slim.md) 保留 v0.1.x 详细历史、旧体验与 ACP 探测记录。
- [产品理念与设计原则](product-principles.md)、[架构记录](architecture.md)、[v0.2 原生接入 ADR](design/v0.2-native-integration.md)：历史设计与架构证据，旧扩展优先级不再承诺。
- [v0.1.7 验收清单](acceptance-checklist.md)、v0.1.4–v0.1.7 执行记录、[多模型审查报告](multi-model-review.md)：基线验收与历史留档，不追改。
- [CHANGELOG](../CHANGELOG.md)：记录当前 `0.2.0-alpha.2` 实验性开发检查点（本地版本、尚无新 tag/未推送）与历史 `0.2.0-alpha.1` 实验预发布（已打 annotated tag）条目。

## 维护约定

- 历史文档不重写事实，不把新路线倒灌成旧版本设计；需要纠错时加带日期的“校订/状态”说明并保留原文。
- 新决策改变目标、阶段或形态时，更新 `direction.md`、`roadmap.md` 或对应设计。
- 未验证的能力不写入发布声明、运行时 capability 位或用户可见承诺；合成实验与真实需求/收益分开写。
- 版本号、CHANGELOG、staging/tag 只在达到路线门槛后更新；`.tmp/` 是实验记录，不是规范或发布物。
