# 执行记录：R1 第一迭代（能力裁剪、薄执行器与真实模型验证）

> 日期：2026-12-22（实验）/ 2026-12-23（alpha 预发布与七审修正）
> 版本：`0.2.0-alpha.1`（实验性预发布；真实用户需求与长期净收益仍未证明）
> 关联：[方向](direction.md) · [路线图](roadmap.md) · [R1 设计](design/workflow-routing.md) · [七审问题与处置](multi-model-review.md)

## 1. 交付内容

### 1.1 两个最小只读 Agent Preset

`packages/agents-bundle/cordis.patch.yml` 以 DSH rc.4 原生 `@deepseek-ai/dsh-agent-preset` 声明：

- `agents-readonly-review`：`@deepseek-ai/dsh-persona` + `@deepseek-ai/dsh-tool-fs`（`read:true`, `readImage:false`, `write:false`, `edit:false`, `applyPatch:false`）+ `@deepseek-ai/dsh-tool-fs-search`（`sampleOverCapGlobResults:false`）。可用工具经验证仅为 `read` / `glob` / `grep`。
- `agents-spec-consistency`：只含 persona；无任何工具。
- 两个 preset 均使用 `complete:true`、`includeRuntimeContext:false`，不使用已废弃的 `toolFilter`。

**实测发现并修正的关键问题**：仅靠 Preset 的 `plugins` 列表只会叠加预设作用域工具，宿主（Host/根 Agent）已注册的工具仍会出现在子 Agent 的工具清单中。第一次真实运行里，spec 预设子 Agent 看到了 27 个宿主工具；`agents-readonly-review` 同样能看到写、shell、子 Agent 等工具（并实际调用到 `send_message`）。
修复：

- `dsh-agent-delegation` 新增 `presetToolFilter` 配置，在插件 `apply` 中调用 DSH 公共 API `ctx.tools.restrict({ allow, deny })`；该插件挂在 preset 子作用域内时即对继承工具生效。
- `agents-readonly-review` 加入 `dsh-agent-delegation` 子项，配置 `presetToolFilter.allow: [read, glob, grep]`。
- `agents-spec-consistency` 加入同样子项，配置 `allow: []`。
- 修复后同一运行方式下实际 `request/header` 工具清单：
  - spec 子 Agent：`[]`，无工具调用；
  - readonly-review 子 Agent：`["glob","grep","read"]`，实际只调用 `read` / `glob` / `grep`。
- 本仓库的 `agents-bundle` 结构与测试断言覆盖两个 preset 的允许工具；`execution`、`routing` 测试覆盖 `ctx.tools.restrict` 调用、`run_code`/空规则拒绝、缺少或抛错 restrict 时的 `DELEGATION_TOOL_RESTRICTION_UNAVAILABLE` 及负路径。

### 1.2 路由与薄执行器

`dsh-agent-delegation` 包（`packages/agent-delegation`）新增：

- `chooseWorkflowRoute` / `choose_workflow_route`（`enableRouteAdvisor:true`，默认关）：仅建议只读路由，带理由、证据强度、回退、警告。
- `execute_readonly_route(taskKind, priority?, prompt)`（`enableReadonlyExecution:true`，默认关）：
  - DSH 子 Agent 目标：要求注册的 continuable provider 声明 `agentPreset` 与 `agentOptions`（`spawn` 满足），通过 `ctx.subagents.startActivation` 启动新上下文；外部目标要求 `continuable !== true` 且提供 `start` 的外部 one-shot provider。provider 形状/能力不符合时在启动前以 `DELEGATION_PROVIDER_INCOMPATIBLE` 拒绝。
  - 外部 ACP 目标：必须配置绝对 `snapshotRoot`/`allowedPaths`，运行前后核对快照指纹；外部原生工具权限不在 DSH 控制内，**插件也无法检查/强制外部 provider 的权限模式**，`permission: reject` 只是部署前提；trace 的 boundary 明确标记 `deployment-prerequisite-must-configure-reject`。
  - `compact-code-review` / `dense-code-review` 必须配置快照，返回严格解析后的 findings 候选及 `validation.accepted/rejected`（单 JSON 对象、最多一个无伴随文本的 fence、字段/文件/行号/scope 与长度上限）；`spec-consistency` 返回受限原文。语义真值仍由主 Agent/人工验收。
  - 统一 trace：`traceId`、策略版本、目标、evidence、实际 provider、status/phase、stopReason、`startedAt`/`finishedAt`/`elapsedMs`、`cwd`、`childId`、快照前后 SHA-256 与 `unchanged`、`usage: null`（DSH activation 不暴露逐次 token）、输出长度与 boundary。失败/拒绝返回 `{executed:false, route, error, trace}`；取消附在 AbortError 上；`general` 的 not-dispatched trace 也含 target/evidence。**没有独立持久 trace 存储**，随工具结果进入 DSH 会话日志。
  - 不自动重试、不授予权限、不把候选当验证真值；取消等待同一 activation 只 dispose 一次。执行预算：prompt ≤ 65,536 字符、`timeoutMs` ≤ 1,200,000 ms、共享 `maxConcurrentExecutions` 默认 2/上限 16；并发超额拒绝且释放后可用。高置信度密钥模式出站拒绝，诊断/错误消息脱敏。无美元费用/单价熔断，美元预算与进一步投入仍是人工门禁。
  - 快照复验：每次 `lstatSync` + `realpathSync.native` 并校验根内包含，跳过/拒绝符号链接与非常规文件（包括 Windows junction），拒绝 scope 目录被替换，哈希包含 path/mode/content，限制 2,000 文件/32 MiB；单文件读取仍有最小化但不可消除的 TOCTOU 窗口，不构成 OS 级不可变保证。
- 原有 `delegate_review` 只读核验路径保留，不是总线；其 provider 同样必须是外部 one-shot provider，prompt 密钥扫描、输入/输出/字段上限、严格 JSON 解析、并发预算和单次 dispose 与执行器一致。
- 包内 `safety.ts` 提供高置信度出站密钥扫描/脱敏；`runtime-acp` 的 stderr 诊断返回前脱敏并限长；`runtime-llm` 的 `releaseSession`/`dispose` 对卡住的初始化有可配置上限并清理迟到会话，`session/list` 支持 AbortSignal；解除绑定前对同 runtime 旧会话做 best-effort close。

## 2. 真实模型端到端验证

环境：本机 DSH `0.3.0-rc.4`；隔离 `DSH_HOME=.tmp/dsh-home`、新 profile `r1smoke`（`dsh-base` + `dsh-headless` + `dsh-agents-bundle` 本地 staging + 官方 `@deepseek-ai/dsh-subagent-acp@0.3.0-rc.4`）。模型凭证由 DSH credential seam 解析，使用临时副本并已删除；**没有修改用户的 desktop profile**。主 Agent 模型 `opencode-go/deepseek-v4.1-flash`。任务均只读、合成。

> 说明：以下真实 smoke 在七审加固前执行；七审后的 provider 能力校验、严格 findings 校验、trace/预算/脱敏/快照/生命周期修复由 155 个自动化测试的负路径覆盖，未再次消耗真实模型凭证。traces/输出仍保存在本地 `.tmp/r0-lab/`（不随仓库分发）。

| 真实路径 | 路由/实际执行者 | 观察结果 |
|---|---|---|
| 规格矛盾审查（B2） | `spec-consistency` → DSH `spawn` → preset `agents-spec-consistency`，模型 `hy4-flash` | 子 Agent 工具清单 `[]`、0 次工具调用；外层耗时 18.25 s，子 Agent trace 4.38 s，子 Agent totalTokens 1,302（主 18,751）；返回 6 条：5 条命中复核后真实矛盾，另 1 条把 §2“访客可浏览/可直接推送”列为矛盾（按 B2 复核口径不算显式直接矛盾），记 **5 TP / 1 overreach** |
| 紧凑 SPEC 驱动代码审查（C1，复用一次性副本） | `compact-code-review` → 外部 ACP provider `acp` → DevEco Code 默认模型 | 外层耗时 33.09 s，trace 20.33 s；输出 5 条 findings，全部命中 5 个预置缺陷（5/5）；主 Agent totalTokens 19,219，外部 ACP 的用量未进入 DSH usage；运行前后快照完全一致。一次外层驱动未调用工具直接伪答的错误尝试未计入有效执行（重试后有效） |
| 密集审查的本地只读 worker（小任务） | `dense-code-review/balanced` → DSH `spawn` → preset `agents-readonly-review`，模型 `deepseek-v4.1-flash` | 子 Agent 工具清单 `["glob","grep","read"]`，实际调用 read/read/grep/glob；外层耗时 19.78 s，trace 9.92 s；子 Agent totalTokens 9,182（主 16,326）；正确回答 `src/tokenBucket.js:20` 的 `Math.max` 违反容量上限；无写工具可见 |

### 工具裁剪的实测效果

修复前（同一隔离环境）：

- spec 子 Agent 请求头含 27 个宿主工具，totalTokens 7,358；
- readonly-review 子 Agent 看到同样 27 个工具，且实际调用 `send_message`，totalTokens 23,518。

修复后：

- spec 子 Agent 工具 `[]`，totalTokens 1,302；
- readonly-review 子 Agent 工具仅 `read/glob/grep`，totalTokens 9,182。

这说明 preset 能力裁剪**必须使用 `ctx.tools.restrict` 之类的工具限制机制**；仅列 `plugins` 会在宿主已有工具的环境中泄漏全部宿主工具。上述 token 对比仅是该隔离合成运行的观察，不是通用节省承诺。

## 3. 测试与产物

- `node scripts/workspace.mjs verify`：**155/155 测试通过**（七审前 141；新增 14 个回归/负路径测试，覆盖 provider 能力混淆、出站密钥/诊断脱敏、严格输出/字段上限、路径/符号链接与 scope 替换、preset 过滤器守卫、预算并发、外部/本地中止、runtime list 取消/有界释放/诊断尾脱敏，以及构建清单的内容哈希门禁）。`compat:probe` 与 `smoke:capabilities`（新增 R1 delegation 路径 smoke）另行通过。
- `node scripts/compat-probe.mjs`：经 DSH 应用 Electron-as-Node 读取已安装 runtime 源码后 `runtimeChecks: "verified"`（rc.4 版本 + restrict/subagent/preset/persona/tool-fs 源码断言）；普通 Node 不可读时明确 SKIPPED/NOT VERIFIED，不再静默 OK。
- `node scripts/stage-local-bundle.mjs`：staging exit 0，包含两个 preset 与 `dsh-agent-delegation`；现在验证内容哈希构建清单，拒绝 dist 外 outRoot，先写临时目录再替换，node_modules 内部依赖重写为 `file:../<package-name>`。
- 版本统一为 `0.2.0-alpha.1`（根 + 11 个 workspace 包，共 12 个 manifest）；`release.test` 版本/README 断言更新；已本地提交并打 annotated tag `v0.2.0-alpha.1`，未推送远端；本地 staging 路径 `dist/local/dsh-agents-bundle`。
- 真实运行日志与原始 JSON 暂存在本地 `.tmp/r0-lab/`；`.tmp/dsh-home/sessions` 等真实会话转储与临时凭据副本已清理。
- 新增 `.github/workflows/ci.yml`（Node 24 + pnpm frozen install + `pnpm run verify`），补最小 CI 门禁；尚未在本机执行 GitHub Actions 远端运行。

## 4. 明确未验证 / 局限

- 所有真实运行仍是合成只读任务；**没有真实用户重复交办/真实需求采用数据**，不能宣称真实产品收益。
- 每次路径仅 1 个有效真实样本；外层驱动模型有一次未调工具而直接编造输出的失败，需要重试；规格审查输出多出 1 个过度推断。
- DSH 模型没有单价，token 之外不能给美元净收益；外部 DevEco 的 cost/token 仅在前一轮直接 ACP 探针有自报值，当前官方 ACP 子 Agent 使用量未被工具捕获；`execute_readonly_route` trace 的 usage 为 null。
- 真实 compact smoke 在默认外层 `workspace-write` 下嵌套启动 DevEco 出现 process-start 失败；提高外层执行权限后成功。这是本机嵌套验证条件，不代表桌面 DSH 的正常运行权限。
- 外部 ACP 的原生工具不受 DSH 权限约束；本插件无法验证/强制其权限模式。快照哈希不能发现范围外写入、命令/网络副作用或运行中改写又还原；TOCTOU 仅是缓解，不是 OS 沙箱；真实任务试用前须确保外部 provider 已配置 reject 并在无权修改仓库的一次性快照上运行。
- 真实模型 smoke 未在七审加固后重跑；CI 配置未在远端执行。
- 无自动并行、动态图重排、R2 学习、视觉编排、写操作或 `ralph` 集成。

## 5. 结论

七审处置后，R1 第一迭代达到“**可作为实验性 alpha.1 开发快照/受控实验候选**”的测试与门禁门槛；Q1–Q5 已按强校验或如实降级披露处理，Q6–Q15 的代码/测试/文档/打包项逐项见 `docs/multi-model-review.md` 七审处置记录。**不达到真实需求/稳定版门槛**：发布定位只能是 `0.2.0-alpha.1` 实验预发布（本地已提交并打 annotated tag，未推送）；外部 ACP 权限与快照隔离仍是部署前提，下一步需真实任务与独立任务族复验后再决定收敛或扩展。
