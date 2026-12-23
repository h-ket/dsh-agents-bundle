# 执行记录：R1 加固后真实 smoke 与 WP1 评测/采集接线

> 日期：2026-12-23（Asia/Shanghai）
> 基线：发布 `v0.2.0-alpha.1`（`fec6d63`），开发分支 `r1/alpha-2`；本分支新增离线评测协议、会话采集器和下述时间戳修复，版本号仍保持 `0.2.0-alpha.1`。
> 性质：**合成实验室 smoke（单次、无固定基线对照）**，不是独立留出任务、真实用户需求、美元成本或稳定净收益证据；不进入 R2。

## 1. 本轮目标与改动

按 [下一阶段计划](next-version-plan.md) 推进 WP1：

1. 先落地可机械核验的离线评测协议与对比入口（[design/r1-evaluation-protocol.md](design/r1-evaluation-protocol.md)，`scripts/r1-evaluate.mjs`）。
2. 新增 **DSH 会话证据采集器** `scripts/r1-collect-runs.mjs`：从隔离 DSH 会话日志中匹配 `execute_readonly_route` 的 `tool/call`/`tool/result`，提取输出、宿主 `validation`、白名单 `trace`、可归属 usage，并校验为 `r1-evaluate` 的 runs 文档。外部 ACP 的子会话 usage 不在 DSH 会话日志中时，**不**把主循环 token 冒充整次运行总量；缺失即缺失。
3. 用发布版加固代码在隔离环境重跑三条既有合成真实模型 smoke，保留真实输出、宿主 validation、trace、耗时与过度报告。
4. 修复真实 smoke 暴露的一个 trace 时间戳缺陷：`execute_readonly_route` 的 `trace.startedAt` 曾直接把 `performance.now()` 相对计时值当墙钟日期（重跑前观察到 1970-01-01）；现改为 `Date.now()` 生成 `startedAt`，elapsed 仍用相对计时（[index.ts:497](../packages/agent-delegation/src/index.ts#L497)）。回归断言要求 `startedAt` 为合理墙钟且不晚于 `finishedAt`（[execution.test.mjs](../packages/agent-delegation/test/execution.test.mjs)）。
5. 在修正后 rebuild/stage 当前 bundle，并以**修正后重跑**的三条运行作为正式证据；修正前带错误时间戳的运行不采用。测试基线：`node scripts/workspace.mjs verify` 通过 **163/163**（发布基线 155 + 5 评测协议 + 3 采集器测试）。

## 2. 隔离与清理

- 使用一次性 `.tmp/dsh-home`、`r1smoke` profile 与一次性合成快照 `.tmp/r0-lab/r1smoke-snapshot`；未修改用户 desktop profile（其 `cordis.patch.yml` mtime 未变）。
- 模型凭据文件仅复制到临时 `DSH_HOME`；全程未读取或打印凭据内容，临时配置生成脚本检查了长 `sk`/`oc_sk` 样式字面量均不存在；运行完成后删除整个临时 `DSH_HOME`（含凭据副本和所有会话日志），核对 `.tmp` 中剩余 `.credentials.yaml` 数为 0。
- 本轮没有使用任何真实用户任务数据。证据目录只保留合成任务与脱敏后的模型输出/trace/validation，不含凭据、本机绝对路径、`cwd` 或 `childId`；`c1-compact.txt` 的快照根已参数化为 `${snapshotRoot}`，采集器用 `--prompt-var` 替换后可复现同一 runs 文档（已验证生成文件哈希相同）。
- 外部 ACP 使用交付时既有隔离配置调用本机 DevEco Code（`permission: reject` 部署前提，不是插件强制保证）；本轮没有修改业务仓库或合成快照。

## 3. 加固后真实运行结果（合成 smoke）

证据目录：[evidence/r1-alpha1-post-hardening](evidence/r1-alpha1-post-hardening/README.md)（任务包、runs、报告、负路径）。

| 任务（合成） | 路由/实际执行者 | 宿主校验 | 评分（seeds） | 外层 / trace ms | 用量 |
|---|---|---|---:|---:|---|
| `spec-b2`（显式规格矛盾） | `spec-consistency` → 本地 DSH `hy4-flash`，`agents-spec-consistency`，无工具 | 非 findings validation；JSON 解析有效 | **TP 5 / FP 3 / FN 0**（5 个 seed 全中；另有 3 个未在种子内的 section 组合报告） | 34,511 / 5,626 | main+child DSH `20834` tokens |
| `c1-compact`（紧凑代码审查） | `compact-code-review` → 外部 ACP `acp`（本机 DevEco 默认模型） | **5 accepted / 0 rejected** | **TP 5 / FP 0 / FN 0** | 36,533 / 19,731 | **未知**（外部子会话 usage 不在 DSH 会话日志；未填主循环或猜测值） |
| `tokenbucket-dense`（单缺陷 dense） | `dense-code-review` → 本地 DSH `deepseek-v4.1-flash`，`agents-readonly-review` | **1 accepted / 0 rejected** | **TP 1 / FP 0 / FN 0**（参考行范围 19–21，模型报 18–22 与第 20 行 `Math.max`） | 25,497 / 10,853 | main+child DSH `24932` tokens |
| 初版 local prose 负路径 | `dense-code-review` → 本地 DSH `deepseek-v4.1-flash` | 失败：输出非 findings JSON | `REVIEW_OUTPUT_INVALID`；不计质量分 | 未作为正式计时 | 不计入报告 |

所有 3 条正式运行的 trace 均记录 `snapshot.unchanged: true` 且前后哈希相同（`6541f5a2…`），但这只说明插件在边界复验范围内未检测到变化，不等于证明没有越界/命令/网络副作用或消除 TOCTOU。外部 compact trace 明确标记 `boundary.ownership: "external-provider"`、`nativeTools: "external-unverified"`、`permissionPolicy: "deployment-prerequisite-must-configure-reject"`，这些边界未被本轮证明关闭。

正式报告聚合（只有 `routed` candidate，无 baseline；**无 paired delta**）：3 completed、0 failed/refused/aborted/missing；质量合计 TP 11 / FP 3 / FN 0，precision 78.6%、recall 100%；平均外层耗时 32,180.30 ms（3 个样本）；usage 覆盖 2/3（broad spec/dense 为 main+child，外部 compact 缺失）。Toy 任务与外层计时包含 DSH 启动/主循环开销，不能把耗时或 precision 百分比外推到真实任务或宣称净收益。

## 4. 观察与限制

- `spec-b2` 在加固后重跑出现 3 个额外报告（如把 §2 内文与 §3/§6 跨节交叉匹配、§3 与 §6 交叉匹配）。真实模型单次输出有波动；本轮不把该结果与加固前非同一环境的单次结果做“改进/退化”统计声明，只记录它已命中全部 5 个预注册冲突且有过报。质量阈值尚未因此改变。
- `c1-compact` 5/5 且宿主接受全部 5 条；`tokenbucket-dense` 1/1；说明加固后的严格 JSON/宿主校验链能完成一次有界外部与本地真实执行，仍只是同一批合成 smoke 任务，不是独立新 C 类/第二留出任务复现。
- 初版 local prose 提示说明：代码加固后 `dense-code-review` 要求 findings JSON，旧的“一句自然语言”任务契约不再有效；已改为明确 JSON 形状后成功。该负路径不视作模型质量失败。
- 本轮**缺少**：固定执行者 baseline arm 的成对对照、新的独立留出任务、重复/样本量、外部 ACP token/成本和单价、真实任务采用或用户需求证据。故 R1 退出条件仍未满足；不进入 R2，不宣称稳定版/净收益。
- 仍需保留 alpha.1 已披露的 Q2/Q3 残余：外部权限无法由插件强制/检查；宿主快照哈希+复验无法证明不可变隔离或范围外副作用。

## 5. 下一步

1. 为同一批任务补固定基线 arm 的可比运行与记录（或者明确固定基线是谁/用什么执行器），再用 paired 报告比较；不能仅凭 routed 单边 smoke 宣胜。
2. 增加全新、独立留出任务（尤其第二个 C 类）与真实/试用任务；所有真实运行继续用临时隔离 `DSH_HOME`，不提交凭据/会话转储。
3. WP3：为外部 ACP 取得可信 token/费用来源（或明确不可得并标 missing），评估主循环/路由 overhead 的可信计量；WP2：评估真实只读副本/宿主侧权限隔离，不以文档替代。
