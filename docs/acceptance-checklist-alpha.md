# alpha.2 / R1 验收清单

> 适用版本：`0.2.0-alpha.2`（实验性开发检查点；不是稳定版或净收益证明）。
> 旧 [v0.1.7 验收清单](acceptance-checklist.md) 保留为历史参考；本文只覆盖当前 R1 只读路径与安装/交接门禁。
> 真实用户需求、独立留出泛化和美元成本仍未证明；七审 Q2/Q3 残余（外部 ACP 原生权限无法由插件强制、快照不是不可变沙箱）继续有效。

## 1. 自动化与发布前门禁

- [ ] `node scripts/project-metadata.mjs`：12 个 manifest 的 version、`engines.dsh`、`engines.node`、DSH devDependency 钉版与 `pnpm-workspace.yaml` release-age 例外全部匹配根 `package.json`。
- [ ] `node scripts/workspace.mjs verify`：metadata → compat → build → 全部测试通过（含 7 审处置与八审 P0 新回归）。
- [ ] `node scripts/smoke-capabilities.mjs`：只读桥、skills/goal/image、重连/恢复与 R1 delegation smoke 通过。
- [ ] `node scripts/stage-local-bundle.mjs`（或 `pnpm run stage:local`）：release staging 成功，依赖闭包校验通过；不残留 `.stage-*` / `.previous-*` 目录。
- [ ] CI `.github/workflows/ci.yml` 在 **Ubuntu 与 Windows**、Node 24 上执行 `pnpm install --frozen-lockfile`、`verify`、`smoke:capabilities`、`stage:local`；CI 结果需在目标提交上人工确认（本清单不能替代远端运行记录）。

## 2. 默认关闭与可逆性

- [ ] 不配置 `enableRouteAdvisor` / `enableReadonlyExecution` 时不注册 R1 工具。
- [ ] 不配置绝对路径 `snapshotRoot`（或显式设为 `undefined`/移除配置）时 `delegate_review` 不启用；`enableRouteAdvisor: true` 仍可独立提供建议。
- [ ] 设置 `enableReadonlyExecution: true` 且无 `snapshotRoot` 时，仅本地 `spec-consistency` / `general` 路径可不带快照工作；依赖快照的代码审查/外部路径必须在激活前拒绝并返回 `READONLY_ROUTE_SNAPSHOT_REQUIRED`。
- [ ] 禁用/移除插件配置并重启 DSH 后，不留下已注册的 R1 工具、审批流或写权限；不修改 DSH desktop profile 作为自动步骤。
- [ ] 仍需人工确认时，仓库不改写用户原始仓库；只对一次性、可丢弃的只读快照使用 R1 执行路径。

## 3. 外部 ACP 权限前提（显式确认，不等于已强制）

- [ ] 部署方已在外部 provider（如官方 `@deepseek-ai/dsh-subagent-acp`）侧把原生 permission 配为 **`reject`**；确认外部 Agent 的原生工具/命令/网络由该 provider/OS 身份控制，插件不能检查或强制。
- [ ] 在插件配置中显式设置 `acknowledgeExternalPermissionPrerequisite: true`；只在其后允许 `delegate_review` 或外部 ACP 路线激活。
- [ ] 未确认（缺省或 `false`）：`delegate_review` 在 provider 查询/快照/激活前以 `DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED` 拒绝；`execute_readonly_route` 对 compact/dense 外部路线在激活前返回同 code 的 refused trace，`trace.boundary.permissionPolicy = deployment-prerequisite-must-configure-reject`、`permissionAcknowledgement = missing`；本地路线不受影响。
- [ ] 已确认的 trace 在 `boundary.permissionAcknowledgement` 记录 `operator-acknowledged-not-verified`，不得把确认误读为 DSH 的权限证明。
- [ ] 运行时只用一次性快照/隔离 `DSH_HOME`，不把凭据、真实会话转储或原仓库交给外部 Agent；Q2 的真实宿主只读挂载/独立只读副本仍未实现。

## 4. R1 工具与预设清单

- [ ] `choose_workflow_route`（`enableRouteAdvisor: true`）：确定性只读建议，不执行、不授予权限；`spec-consistency → Hy4 Flash`，`compact-code-review → external ACP / local fallback`，`dense-code-review → GLM/DeepSeek/ACP`（按优先级），`general → self`；输出 `evidence` 与警告。
- [ ] `execute_readonly_route`（`enableReadonlyExecution: true`）：本地 provider 必须 `continuable` 且声明 `agentPreset`/`agentOptions`；外部 provider 必须 non-continuable one-shot；不匹配在激活前以 `DELEGATION_PROVIDER_INCOMPATIBLE` 拒绝。
- [ ] 预设 `agents-spec-consistency`：`presetToolFilter.allow: []`，实际工具清单为空；预设 `agents-readonly-review`：`allow: [read, glob, grep]`，实际不出现 write/edit/shell/run_code。
- [ ] `presetToolFilter` 拒绝 `run_code`、重复/非法名与空规则（`allow: []` 合法）；缺少 scoped `ctx.tools.restrict` 时以 `DELEGATION_TOOL_RESTRICTION_UNAVAILABLE` 失败。
- [ ] `general` 路由返回 `executed: false` / `not-dispatched`，不派发子 Agent。

## 5. 快照、宿主校验与输出合同

- [ ] 代码审查路由（本地或外部）必须有绝对 `snapshotRoot` 与 `allowedPaths`；缺失/非法在激活前拒绝；`paths` 只能收窄不能扩大范围。
- [ ] 运行前后快照指纹比较：允许范围变化必须给出 `SNAPSHOT_MODIFIED` 或等价的失败/refused trace，不得把被改写的 findings 当作已接受。
- [ ] `compact-code-review` / `dense-code-review` 只接受单个 JSON findings 对象（或单个无伴随文本的 fenced JSON），字段/长度/路径/行号由宿主解析；`accepted` / `rejected` 含义与 unit 测试一致，非 findings 文本返回校验失败或 `delegate_review` 的 `REVIEW_OUTPUT_INVALID`。
- [ ] `spec-consistency` 返回有界原文而非强行解析 findings；空/超长输出与出站敏感模式（`DELEGATION_SECRET_DETECTED`）按协议拒绝，诊断经脱敏。
- [ ] 快照指纹已做逐项 lstat/native realpath、拒绝 scope 目录被链接替换/跳过非常规文件；测试确认单文件 TOCTOU、范围外写入、改后还原、命令/网络副作用仍不可由该指纹证明。

## 6. 预算、trace 与取消

- [ ] `timeoutMs`（默认 300000，最大 1200000）、`maxConcurrentExecutions`（默认 2，最大 16）、prompt 65,536 字符上限与超限拒绝；并发预算共享并在完成/失败/取消后释放。
- [ ] 成功、失败、refused、aborted 均有同一执行关联的 `traceId`、策略/任务/优先级、target/evidence、status/phase、墙钟 `startedAt`/`finishedAt` 与正数 `elapsedMs`、`boundary`、`snapshot`（适用时）；`startedAt` 不能是 1970 或相对计时值。
- [ ] `usage: null` 与原因（DSH activation 不暴露逐次 token）保持诚实；真实 smoke 的 token 来源若来自会话日志须在证据采集器/报告中声明，不把主循环 token 当外部总用量。
- [ ] 取消测试：发布 activation 后 abort 只调用一次 `dispose`，返回 AbortError（附 trace）；失败路径清理 activation/budget；没有跨调用的孤儿激活。

## 7. 加固后真实模型合成 smoke（人工、隔离环境）

- [ ] 使用隔离临时 `DSH_HOME` 与一次性 `r1smoke` / `r1baseline` profile；不修改 desktop profile；不打印/提交凭据内容或原始会话转储，结束后删除临时目录。
- [ ] 重跑 [执行记录 iteration 2](execution-record-r1-iteration2.md) 的三条合成任务：Hy4 Flash spec、外部 DevEco compact、本地 DeepSeek dense，以及固定单主 Agent baseline；记录宿主 `accepted/rejected`、耗时、usage 来源与任何误报。
- [ ] 用 `scripts/r1-collect-runs.mjs collect` / `collect-direct` 生成 `r1-evaluate` runs，再 report 成对比较；报告中保留不利结果，不把单次合成 task 作为净收益证明。
- [ ] 若需真实任务试用，先完成 Q2/Q3 部署前提复核、用户数据授权、隔离副本与预算/价格来源；当前无独立留出/真实用户采用证据，R1 退出条件未满足。

## 8. Windows 专项

- [ ] Windows CI 与本地 PowerShell 下 `pnpm install --frozen-lockfile`、`verify`、`smoke:capabilities`、`stage:local` 均通过；路径分隔符、大小写、环境变量冲突与 `.cmd` 调用行为一致。
- [ ] `compat-probe` 在无 runtime 源码时明确输出未核验/not-requested，有 DSH 安装时以 Electron-as-Node 路径核验 rc.4 源码契约；不能把普通 Node 的 NOT VERIFIED 当通过。
- [ ] `stage:local` 用内容哈希校验构建输出，依赖闭包检查不依赖 mtime；Windows 下 `node_modules`/`vendor` 文件复制无符号链接/权限遗漏。
