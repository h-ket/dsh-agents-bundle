# 下一阶段开发准备：`0.2.0-alpha.2`（候选）

> 状态：2026-12-23，`0.2.0-alpha.2` 收尾已统一升版（无新 tag/未推送），收尾后主线分支已由旧 v0.1.7 `main` 快进到当前 R1 开发线并成为本地 `main`；本文保留从 alpha.1 发布后准备到 alpha.2 开发/加固的过程记录。
> 基线：发布提交 `fec6d63` / tag `v0.2.0-alpha.1`；开发分支 `r1/alpha-2`。
> 版本规则：沿用标准 SemVer；开发期间曾保持 `0.2.0-alpha.1`，收尾时已统一改为 `0.2.0-alpha.2` 并完成 staging；是否打新 tag/推送待用户确认。
> 定位：仍是实验性预发布；真实需求、独立任务泛化、美元成本与稳定净收益均未证明。

## 阶段目标

把 R1 从“代码已实现、协议/负路径通过、合成 smoke 有初步信号”推进到**可复验的独立任务证据**，并收敛 alpha.1 已披露的残余边界。先做验证与证据门禁，不先扩产品功能、不进入 R2。

## 工作包（按建议顺序）

### WP1：加固后真实模型复验与固定基线对照

- 用当前代码（含七审 Q1–Q15 修复）重新执行隔离真实模型 smoke；真实模型结果尚未在加固后重跑，必须补证，不能沿用加固前输出冒充。
- 使用隔离 `DSH_HOME`/一次性 profile 与一次性只读快照；不修改用户 desktop profile，不打印/提交凭据，临时凭据副本用后删除。
- 在独立留出任务上比较 routed 与固定执行者基线：记录验收质量、耗时、token/费用口径、路由自身开销、失败/取消与清理情况。
- 输出执行记录与原始脱敏结果；任何失败或过度报告与真实命中一起保留。

### WP2：残余安全边界设计验证

- **外部 ACP 权限**：插件仍无法检查/强制外部 provider 权限模式；不得把 `reject` 写成 DSH 已强制保证。评估宿主部署层只读副本/挂载或可验证 attestation 的最小可行方案。
- **快照隔离**：当前内容指纹 + lstat/native realpath 复验只能检测部分写入，仍不证明范围外副作用或完全消除 TOCTOU；评估在独立只读副本上运行外部 ACP，而不是继续堆叠哈希声明。
- 未取得真实隔离方案前，不新增写权限、不以路由作为安全沙箱，不让真实任务未经前提检查触达外部 ACP。

### WP3：可观测性与成本口径

- `execute_readonly_route` trace 的 `usage` 当前为 `null`，因为 DSH activation 不暴露逐次 token；评估从 DSH 会话日志/评测 harness 采集，不得伪造。
- 评测入口应固定记录：路由决定、实际执行者、模型/provider、耗时、token/价格来源、验收结果、失败原因。
- DSH 模型无单价时只报告 token/耗时；费用指标与来源需显式标注。

### WP4：门禁与发布准备

- CI workflow 的实际远端运行与结果核验；`smoke-deveco` 的 R1 覆盖仍待真实 DevEco 手测。
- 复验通过后再决定收敛为固定执行者、小范围继续 alpha，还是只对已验证任务类型保留路由；R1 退出条件见 [roadmap](roadmap.md)。
- 下一版本收尾时统一：12 个 manifest 版本、CHANGELOG、README、执行记录、staging、review 记录、annotated tag；是否推送远端单独确认。

## 暂不做

- 不进入 R2（跨运行学习/轨迹优化）、不做通用控制台或视觉编排；
- 不在 R1 证据前新增写入/shell/审批自动化、长任务并发、通用工作流内核或更多模型/协议；
- 不因为版本检查点而宣称稳定版、真实需求或净收益。

## 本轮已完成

- 本地发布提交 `fec6d63` 与 annotated tag `v0.2.0-alpha.1` 形成，发布分支已同步到远端跟踪引用；
- 从发布 tag 切出干净的 `r1/alpha-2` 开发分支，版本号尚未提前修改；
- 本文冻结下一阶段的工作顺序与验证口径；
- **WP1 的首个离线切片已落地**：`scripts/r1-evaluate.mjs` + `docs/design/r1-evaluation-protocol.md` + 评测协议测试。支持任务包/运行记录校验、findings/conflicts/manual 评分、status/missing/失败记录、paired 质量/耗时/token/cost 对比、usage 来源声明与不可插补声明；`npm run eval:r1 -- ...`（或 `node scripts/r1-evaluate.mjs ...`）可离线校验/汇总。
- **真实运行证据采集与配对 smoke 已接线**：`scripts/r1-collect-runs.mjs` 支持从隔离 DSH 路由会话与直接基线主会话（`collect-direct`）提取并验证协议记录；在修正防护后重跑三条既有合成真实模型 smoke（spec Hy、compact 外部 DevEco、dense 本地 DeepSeek）并补了固定单主 Agent 基线（DeepSeek V4.1 Flash，无委托 bundle），见 [执行记录 R1 iteration 2](execution-record-r1-iteration2.md) 与 [脱敏证据目录](evidence/r1-alpha1-post-hardening/README.md)。当前 `r1/alpha-2` 全仓 **164/164** 测试通过；真实 smoke 暴露并修复了 `trace.startedAt` 相对计时误作墙钟时间戳的问题。**配对结果对本批 routed 不利**：两臂均 11 TP / 0 FN，但 routed 多 3 FP（precision 78.6% vs 100%）、平均外层耗时 32,180.3 vs 22,336.7 ms，2 对可计量任务 token 45,766 vs 24,228；compact 外部用量未知。只是单次合成、工具面不同且无独立新留出/真实用户任务，不足以支持 R1 净收益或进入 R2。
- **收尾状态**：八审 P0 处置后 `verify` **169/169**、`smoke:capabilities`、`stage:local` 在本机通过；根 + 11 workspace manifest、CHANGELOG、README、验收清单与随包 README 已统一到 `0.2.0-alpha.2`；远端 CI/Windows 与 frozen-lockfile 仍待实际验证，P1 项未处理。
