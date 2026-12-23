# 文档索引

本 fork 自 2026-12-22 起以**统一主体下的动态多 Agent 工作流优化**为方向。当前版本为 **v0.2.0-alpha.2 实验性开发检查点**（2026-12-23；无新 tag/未推送）；v0.1.7 是前一内部检查点基线（不是稳定发布）。R1 已完成只读第一迭代、评测/采集接线与加固后合成真实模型 paired smoke，真实任务需求、固定基线净收益与独立留出泛化仍未验证；七审 Q1–Q15 与八审 P0 处置见 multi-model-review.md 的处置记录和 execution-record-review-p0.md。

## 当前有效的方向、路线与设计

按以下顺序阅读：

1. [方向：统一主体下的动态多 Agent 工作流优化](direction.md) — 定位、Agent 观、固定边界与动态路径、动作集合、R0 证据摘要、非目标、衡量与止损。
2. [路线图：先证明动态工作流选择，再进入实验性 R1](roadmap.md) — R0 结果、当前 R1 范围与门槛、R2/R3、资产处置与版本口径。
3. [R1 设计：薄的路由建议原型](design/workflow-routing.md) — 确定性路由规则、`choose_workflow_route` 工具、只读组件、下一步范围与停止条件。
4. [执行记录：R0 动态工作流选路验证](execution-record-r0-workflow-validation.md) — 受控任务结果、留出验证、token/耗时口径与限制。
5. [执行记录：R1 第一迭代](execution-record-r1-iteration1.md) — 两个真实只读 Agent Preset、`ctx.tools.restrict` 工具边界、薄执行器、155/155 测试、隔离真实模型 smoke 与仍未满足的真实需求/稳定收益门槛。
6. [多模型审查](multi-model-review.md) — 七审记录及其后的处置记录；Q1–Q15 修复/降级披露状态、验证证据与仍存限制以处置记录为准。
7. [下一阶段开发准备](next-version-plan.md) — `0.2.0-alpha.2` 候选工作包：加固后真实模型复验、残余安全边界、可观测性与门禁。
8. [R1 评测协议、对比入口与会话采集](design/r1-evaluation-protocol.md) — 任务包/运行记录格式、findings/conflicts 评分、paired 对比与不插补口径（`scripts/r1-evaluate.mjs`、`scripts/r1-collect-runs.mjs`）。
9. [执行记录：R1 第二迭代（加固后真实 smoke 与评测接线）](execution-record-r1-iteration2.md) — 隔离重跑三条合成 smoke、严格输出负路径、时间戳修复、脱敏证据与仍缺的 baseline/留出/成本。
10. [alpha.2 / R1 验收清单](acceptance-checklist-alpha.md) — 当前版本自动化/Windows 门禁、默认关闭与可逆性、外部 ACP 权限前提显式确认、工具/预设清单、快照/校验/预算/trace 检查与人工隔离 smoke 步骤。
11. [八审 P0 处置记录](execution-record-review-p0.md) — metadata 单一真源、依赖闭包校验、外部 ACP 显式确认、验收清单与 Windows CI 变更及未验证项。
12. [下一版本方案：alpha.3 收敛、公平对照与收尾](next-version-plan-alpha3.md) — 冻结新增路由、降级为 `r1-lab-2`、匹配工具面的固定基线与独立留出、P1/CI 收尾及停止条件。

规范优先级：**方向 > 路线图/设计 > 历史文档**。代码和测试说明“现在实现了什么”；新方向文档说明“接下来为什么做、先做什么、何时不做”。二者不得混写。

## 历史方向与实现基线

- [受管委托运行时设计](design/governed-delegation.md)：原 2026-12-19 方向的技术展开。2026-12-22 起保留为受托执行者（任务契约、隔离、审批、证据、恢复）的子设计参考，不再是总方向；其中未验证内容不代表已实现。
- [README](../README.md)：安装、运行与 v0.1.x 历史说明；顶部标明了当前方向状态。
- [产品理念与设计原则](product-principles.md)、[架构记录](architecture.md)、[v0.2 原生接入 ADR](design/v0.2-native-integration.md)：历史设计与架构证据，旧扩展优先级不再承诺。
- [v0.1.7 验收清单](acceptance-checklist.md)、v0.1.4–v0.1.7 执行记录、[多模型审查报告](multi-model-review.md)：基线验收与历史留档，不追改。
- [CHANGELOG](../CHANGELOG.md)：记录当前 `0.2.0-alpha.2` 实验性开发检查点（本地版本、尚无新 tag/未推送）与历史 `0.2.0-alpha.1` 实验预发布（已打 annotated tag）条目。

## 维护约定

- 历史文档不重写事实，不把新路线倒灌成旧版本设计；需要纠错时加带日期的“校订/状态”说明并保留原文。
- 新决策改变目标、阶段或形态时，更新 `direction.md`、`roadmap.md` 或对应设计。
- 未验证的能力不写入发布声明、运行时 capability 位或用户可见承诺；合成实验与真实需求/收益分开写。
- 版本号、CHANGELOG、staging/tag 只在达到路线门槛后更新；`.tmp/` 是实验记录，不是规范或发布物。
