# R1 评测协议与离线对比入口（WP1）

> 状态：2026-12-23，`r1/alpha-2` 开发分支的首个离线工具；属于实验室证据门禁，不是已完成的真实模型评测。
> 入口：`scripts/r1-evaluate.mjs`；测试：`packages/agent-delegation/test/evaluation.test.mjs`。

## 目的与非目标

这个入口把“运行记录”与“评分/对比”解耦：

- **任务包（pack）** 声明任务类型、prompt 引用、同名 arms（candidate/baseline）与可机械核验的种子；
- **运行记录（runs）** 声明每个 task×arm 的状态、输出、可选宿主 validation、耗时、usage 与 trace 摘要；
- 评测器校验协议、机械打分并输出 JSON/Markdown 对比；**不启动模型/子 Agent、不读取 promptFile、不保存原始模型输出到报告**。

它不证明真实用户需求、泛化或统计显著性；不能替代隔离真实模型运行与人工验收。任务包、运行记录和真实运行驱动必须分开审查。

## CLI

```sh
node scripts/r1-evaluate.mjs validate --pack path/to/pack.json
node scripts/r1-evaluate.mjs report --pack path/to/pack.json \
  --runs path/to/routed-runs.json --runs path/to/baseline-runs.json \
  --json path/to/report.json --markdown path/to/report.md
```

`report` 将 Markdown 输出到 stdout；`--json`/`--markdown` 可选。同一 pack 多个 runs 文件不得重复 task×arm。协议错误或重复记录会 exit 1。

## 任务包 `schema: 1`

```json
{
  "schema": 1,
  "packId": "r1-heldout-01",
  "title": "Independent holdout round 1",
  "arms": [
    { "id": "fixed", "role": "baseline", "executor": "fixed DeepSeek reviewer" },
    { "id": "routed", "role": "candidate", "description": "r1-lab-1 policy" }
  ],
  "tasks": [
    {
      "id": "c1-review",
      "taskKind": "compact-code-review",
      "priority": "balanced",
      "promptFile": "tasks/c1-review.txt",
      "scoring": {
        "kind": "findings",
        "seeds": [
          { "id": "F1", "file": "src/leaseStore.js", "lineStart": 15, "lineEnd": 16, "anyTerms": ["expiresAt", "expiry"] }
        ]
      }
    }
  ]
}
```

- `packId`、arm/task/seed id 为 `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`。
- arm.role 为 `candidate` 或 `baseline`；所有 candidate×baseline 都生成 paired 对比。
- taskKind 为 `spec-consistency` | `compact-code-review` | `dense-code-review` | `general`；priority 可选 `quality` | `balanced` | `speed`。
- 每个 task 恰好提供 inline `prompt`（≤65,536 字符）或相对 `promptFile` 之一；评测器不读取 promptFile。
- 评分类型：
  - `findings`：严格 JSON 输出中的 findings（或宿主 `validation.accepted`）按 seed 的 `file` + 行号区间相交匹配；可选 `allTerms`（全部命中，大小写不敏感）与 `anyTerms`（任一命中）。seed 的 file 为相对快照路径。
  - `conflicts`：严格 JSON `conflicts` 数组按 section 集合精确匹配（重复 section 归一化一次），同样支持 `allTerms`/`anyTerms`。
  - `manual`：不自动评质量；只汇总状态/耗时/usage，不伪造 TP/FP。
- 每个 seed 最多被一个候选命中；未匹配 seed 计入 FN，未被用于任何 seed 的候选计入 FP（包括 malformed / 过度报告）。precision 在 TP+FP=0 时为 `null`，不写成 0 或 1。

## 运行记录 `schema: 1`

```json
{
  "schema": 1,
  "packId": "r1-heldout-01",
  "runs": [
    {
      "taskId": "c1-review",
      "armId": "routed",
      "status": "completed",
      "output": "{\"findings\":[...]}",
      "validation": { "accepted": [], "rejected": [] },
      "trace": { "elapsedMs": 22000, "snapshot": { "unchanged": true }, "boundary": { "ownership": "external-provider" } },
      "elapsedMs": 33000,
      "usage": { "totalTokens": 10000, "source": "dsh-session-log" }
    }
  ]
}
```

- `status`：`completed` | `failed` | `refused` | `aborted`；未出现 task×arm 在报告中标为 `missing`。completed 必须有 `output` 字符串。
- `validation` 若提供必须是 `{accepted: [], rejected: []}`（来自 `delegate_review`/`execute_readonly_route` 宿主校验）；提供时 findings 只取 `accepted`，并标记 hostValidated。未提供时解析 `output`（仅完整单 JSON 对象或单个无伴随文本的 JSON fence）；解析成功标记 `unvalidated`，失败为 `invalid-output`、不计质量分。冲突评分只解析 `output`。
- `trace` 是允许的观测摘要（`elapsedMs`、`snapshot.unchanged`、`boundary.ownership` 等）；目前 `execute_readonly_route` 的 `usage` 字段为 `null`，运行驱动需要从其他可信来源显式填入并声明来源。
- `usage` 可省略/null；非空必须声明 `source`。`totalTokens` 为非负有限数；若填 `costUsd` 必须同时提供 `costSource`。**缺失数据不插补**。
- `elapsedMs` 为完整记录耗时；`trace.elapsedMs` 为路由内执行耗时；报告中的 `overheadProxyMs = elapsedMs - trace.elapsedMs` 只作粗略 host/主 Agent 开销代理（仅两者齐备且 outer ≥ inner 时计算），不是纯路由开销。

## 聚合与对比口径

- 每 arm 汇总：状态计数、非缺失质量（TP/FP/FN/seed 数/precision/recall）、invalid/unvalidated/hostValidated 数、耗时、token/cost 样本数与来源、trace 观测（快照变化数、外部未验证 boundary 数）。
- 每 candidate×baseline 汇总：
  - 状态差 = candidate − baseline（所有 scheduled task）；
  - 质量只在**两臂都 completed 且可评分**的 task 上成对汇总；无成对任务为 `null`；
  - elapsed、tokens、cost 只在**同一 task 两臂都 completed 且数值存在**时成对求差，并报告 pairs 数；pair 数不足不冒充完整覆盖；
  - 报告固定列出 `R1_EVALUATION_LIMITATIONS`，包括合成证据、非统计显著性、缺失不插补、manual 不计质量、外部权限仍是部署前提。

## 与 WP1/WP3 的接口

- 真实运行驱动器（尚待接入）负责隔离 `DSH_HOME`/一次性 profile、禁用凭据输出、收集输出与 validation/trace，并写入本协议 runs；它可以按任务包逐 task 映射为固定基线或 routed candidate。
- WP3 的可观测性目标是把 `usage.totalTokens` 与成本来源接到可信采集器；在接入前报告保留 `null`/缺失，不用估算填充。
- WP2 的外部权限/快照问题不会因本评测器而关闭；报告仅统计 trace 中 `externalBoundaryUnverified` 和 `snapshotChanged`，不把它当作安全证明。

## 会话采集适配器 `scripts/r1-collect-runs.mjs`

`r1-evaluate` 的输入是运行记录；真实 DSH 运行到运行记录之间由采集器完成，避免手抄输出/validation/usage：

```sh
node scripts/r1-collect-runs.mjs collect --pack <pack.json> \
  --sessions <isolated-dsh-home>/sessions --arm <armId> \
  [--timing <timing.json>] [--prompt-var name=value]... --out <runs.json>
```

- 递归读取会话目录中的 `.zstd` DSH v4 JSONL，按 `tool/call`/`tool/result`（`execute_readonly_route`）配对；工具参数必须与任务包的 `taskKind`、`priority` 和（trim 后）prompt 精确匹配。`promptFile`/inline 里的 `${name}` 可由 `--prompt-var name=value` 替换（例如隔离快照根），不把本机绝对路径写进任务包。
- 对每个任务取最新（会话文件 mtime 排序）的一条匹配记录，报告中给出 `duplicates`、`unmatchedCalls`、`unparseableResults` 计数；未匹配的调用不会伪造为任务运行。只用最新记录意味着旧失败/重试不进入本次运行；若要审计全部运行，需使用新的目录/独立采集。
- 映射：`executed === true` 且 `output` 为字符串 → `completed`，保留 `validation.accepted/rejected`（若结构完整）和 `output`；`trace.status/phase` 为 refused/aborted → 对应状态；其他为 `failed` 并保留错误 code/message。无法解析的 tool result 记为 `failed` / `TOOL_RESULT_UNPARSEABLE`。
- `trace` 只保留白名单字段（traceId、业务层级 target/snapshot/boundary/时间戳/elapsed、status/phase/stopReason/error 等），移除 `cwd`、`childId`、内部 `usageNote`；采集器不复制原始会话文件到证据输出。
- usage 只在**本地 DSH spawn** 且能同时读到该主会话与子会话（按 `childId` 对应目录）的 assistant usage 时写入 `{totalTokens, source: "dsh-session-log:main+child"}`。外部 ACP 或缺失子会话时**留空**，不把主循环 token 当成整次运行用量。
- `--timing <timing.json>` 是可选的 `{ [taskId]: elapsedMs }` 外层墙钟耗时映射（由运行驱动测量，包含主循环开销）；采集器不会自行猜测耗时。真实运行驱动仍负责隔离 profile、凭据和临时文件清理。
- 采集前/后应删除临时 `DSH_HOME`；采集器按协议校验输出（未知 arm、坏字段等直接失败）。采集器不是脱敏器：输出/`validation` 含模型原文，只应用于受控/合成任务并人工检查后提交。

### 直接固定基线的采集：`collect-direct`

```sh
node scripts/r1-collect-runs.mjs collect-direct --pack <pack.json> \
  --sessions <isolated-dsh-home>/sessions --arm <baselineArmId> \
  --manifest <manifest.json> --out <runs-fixed.json>
```

- 用于不经过 `execute_readonly_route`、直接以 DSH 主会话运行的固定基线；manifest 是 `{entries:[{taskId, sessionId, exitCode?, elapsedMs?}]}`。`sessionId` 是隔离 DSH 主会话目录名（`session-…`，只含本地随机 id），不可重复 taskId/未知 session/未知 task/坏的 exitCode 或耗时直接失败。
- 输出取该主会话最后一条非空 assistant 文本（`output`）；usage 取该会话全部 assistant usage 合计，来源明确写 `dsh-session-log:main-only`；**不存在**子 Agent/外部用量时才是真正总量。非零 exitCode 或缺失输出记 `failed`（`DSH_EXIT_<code>` / `DIRECT_OUTPUT_MISSING`），其它 fail 不插补 usage。
- 这是 lab 运行记录，不是安全隔离：直接基线 profile 应是不装委托插件、权限按需配置的隔离环境；基线输出没有宿主 findings validation（报告标 `unvalidated`）和 trace snapshot/boundary 证据，不能把“解析出 JSON”当作被宿主接受。
- 不按 prompt 自动匹配直接会话，必须由运行器提供 session manifest；manifest 中的 `elapsedMs` 是外层实测，不写 trace，以避免伪造。基线工具面/权限差异必须在结论中披露，不能视作纯模型效应。
