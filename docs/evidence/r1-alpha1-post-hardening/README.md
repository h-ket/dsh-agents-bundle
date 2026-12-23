# 加固后真实模型 smoke 的脱敏证据

> 日期：2026-12-23。synthetic lab 任务，不是真实用户需求、独立留出、统计显著性、净收益或稳定版证据。
> 证据固定自一次隔离真实模型运行；运行用临时 `DSH_HOME` 与凭据副本在收集后已删除，本目录不含凭据或本机用户目录。

## 文件

- `task-pack.json`：三条原合成任务（spec B2、compact C1、local dense token bucket）、评分 seeds、`routed` candidate arm 和 `fixed` baseline arm。baseline 是隔离 `r1baseline` profile 的直接单主 Agent（DeepSeek V4.1 Flash，headless 基础模板，不装委托 bundle，标准 base tools）；不是同工具栅格的纯模型对照。
- `tasks/*.txt`：传给 `execute_readonly_route` 的任务正文。`c1-compact.txt` 的 `${snapshotRoot}` 是脱敏变量；采集时以当时隔离快照根路径替换，其余正文保持一致。
- `timing.json`：命令外层测得的墙钟毫秒（包括 DSH 主循环启动/收尾）；来自 `Stopwatch`，只作外层耗时，不冒充纯路由耗时。
- `runs-routed.json`：由 `scripts/r1-collect-runs.mjs` 从隔离 DSH 会话日志提取并校验的运行记录。包含原始 `output`、宿主 `validation`、白名单化的 `trace`（已剔除 `cwd`/`childId`/内部 usageNote）、采集器外测 `elapsedMs` 和可归属的 `usage`。
- `baseline-manifest.json`：fixed baseline 三次直接运行的 `taskId`/会话目录 id/exitCode/外层 Stopwatch 耗时；不含本机路径或日志内容。
- `runs-fixed.json`：由 `collect-direct` 从隔离主会话日志提取的最终 assistant 输出、main-only usage 与 manifest 耗时；没有结构化宿主 validation/trace，`c1-compact`/`tokenbucket-dense` 在报告中明确标 `unvalidated`。换成标准无 BOM JSON 后 CLI 才接受该 manifest（`collect-direct` 要求严格 JSON）。
- `report.json` / `report.md`：由 `scripts/r1-evaluate.mjs report` 根据以上两文件生成。
- `negative-prose-response.txt`：加固后第一次 local dense smoke 的失败响应。旧提示要求一句自然语言，而新的严格审查解析器要求 findings JSON，因此返回 `REVIEW_OUTPUT_INVALID`；该失败运行不计入上表评分。修改任务提示为明确的 JSON findings 契约后重跑成功（即 `tokenbucket-dense`）。

## 运行链

1. 在一次性 `.tmp/dsh-home` 中复制凭据文件（只做文件复制，不读/打印内容），用 shipped `headless` profile 模板创建 `r1smoke`，安装当前 `dist/local/dsh-agents-bundle` 与官方 `@deepseek-ai/dsh-subagent-acp@0.3.0-rc.4`。
2. `r1smoke` profile 配置来自 desktop 模型配置（生成脚本不输出凭据值，并扫描长 sk-like 字面量），仅开启委托插件、允许路径及快照根；desktop profile 未修改。
3. 三个任务分别通过 `dsh --profile r1smoke -` 主循环调用一次只读执行工具；记录 stdout/stderr 与会话日志。执行后依据会话中的 `tool/call` / `tool/result`、assistant usage 和 `session.v4.jsonl.zstd` 提取 routed 证据。
3a. fixed baseline 另在隔离 `r1baseline` profile（同 desktop 模型配置、固定 DeepSeek V4.1 Flash、无委托 bundle）中以快照根为 cwd 直接运行相同三条任务；保存 stdout、`session.v4.jsonl.zstd`、exitCode 和外层耗时。基线后合成快照文件树与原始 `workflow-review-snapshot` 逐文件 SHA-256 相同。
4. 收集后删除整个一次性 `DSH_HOME`（含凭据副本与会话日志），并核对 `.tmp` 下没有剩余 `.credentials.yaml`、`dsh-home` 不存在。

## 复现实验链

在有隔离会话目录时：

```sh
node scripts/r1-collect-runs.mjs collect \
  --pack docs/evidence/r1-alpha1-post-hardening/task-pack.json \
  --sessions <isolated-dsh-home>/sessions --arm routed \
  --timing docs/evidence/r1-alpha1-post-hardening/timing.json \
  --prompt-var "snapshotRoot=<local snapshot root>" \
  --out runs-routed.json
node scripts/r1-evaluate.mjs report \
  --pack docs/evidence/r1-alpha1-post-hardening/task-pack.json \
  --runs runs-routed.json --runs runs-fixed.json --json report.json --markdown report.md
```

本目录中的证据生成于已修正 `startedAt` 墙钟时间戳后的重跑；旧的错误时间戳运行未收录。

paired 摘要（仅这批合成任务）：两臂均 11 TP / 0 FN；routed 额外 3 FP，precision 78.6% vs fixed 100%；平均外层耗时 32,180.30 vs 22,336.70 ms；2 对有 token 的任务共 45,766 vs 24,228 tokens（compact 的 routed 用量未知）；USD 无成对样本。结论是本批 routed 未显示净优势；详见 `report.md` 与 [执行记录](../../execution-record-r1-iteration2.md)。
