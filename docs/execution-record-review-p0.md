# 八审高优先级 P0 处置记录

> 日期：2026-12-23（Asia/Shanghai）
> 基线：`r1/alpha-2`（`0.2.0-alpha.1` 实验预发布，版本号不变）；处置依据为工作区中的 [multi-model-review.md](multi-model-review.md) 八审（该文件的未提交改动保持原样，不被本轮修改）。
> 版本收尾说明：代码处置在原 alpha.1 开发基线上验证；随后按收尾约定统一升为 `0.2.0-alpha.2` 并重新验证/暂存，本文历史验证数字保留原记录。
> 范围：只处理 P0-3、P0-2、P0-1；P1（README 瘦身、模块拆分、全量本地化、单一生成 bundle 清单）不在本轮范围。真实模型 smoke 未在本轮重跑；证据仍以 [执行记录 R1 iteration 2](execution-record-r1-iteration2.md) 为准。

## P0-3：版本与兼容性单一真源

- 新增 [project-metadata.mjs](../scripts/project-metadata.mjs)：从根 `package.json` 读取 `version`、`engines.node`、`engines.dsh` 并解析出测试基线 `0.3.0-rc.4`；校验根 + 11 workspace manifests 的 version/engines、所有 `@deepseek-ai/dsh-*` devDependency 钉版、以及 `pnpm-workspace.yaml` 中 28 条 `@deepseek-ai/*` release-age 例外必须等于该基线。
- `scripts/workspace.mjs` 在 `verify` 最先运行 metadata 门禁，并新增 `metadata` 子命令与根脚本 `check:metadata`。
- `scripts/compat-probe.mjs` 不再硬编码 `expectedDsh`，改用 metadata 解析基线；`release.test.mjs` 改用 project version 与转义后的动态版本断言。
- `packages/agent-tool-bridge` 的 MCP `serverInfo.version` 改为读取自身 `package.json` 的 version（构建后 `dist/index.js` 相对的 `../package.json`），并在 `bridge.test.mjs` 断言与 manifest 一致。
- 为缺少 `engines.node` 的 5 个工作区包（`agent-deveco`、`agent-mode`、`pack-harmonyos`、`runtime`、`runtime-acp`）补齐 `>=24.0.0`；现在 12 个 manifest 的 version/engines 全部一致。

## P0-2：依赖闭包与外部 ACP 权限前提

- 删除 `packages/runtime-acp/package.json` 中未使用的直接依赖 `zod`，并从 `pnpm-lock.yaml` 的 `packages/runtime-acp` importer 同步移除对应项；ACP SDK 仍带有它自己的传递 peer `zod`（nested `node_modules/zod`），staged 包保留该传递目录。
- `stage-local-bundle.mjs` 新增 `validateStagedRuntimeDependencies` 并在 `stageRuntimePackages` 结尾执行：从每个 vendored package 出发，检查声明的 workspace/外部依赖是否位于 `node_modules` 可解析层级（外部包还检查非 optional peer），显式允许宿主提供的 `@deepseek-ai/schemastery`，缺失时让 staging 失败。`release.test.mjs` 增加两项负路径：篡改 manifest 加入未 stage 依赖、删除 ACP SDK 的 nested zod 都必须拒绝。
- `agent-delegation` 新增配置 `acknowledgeExternalPermissionPrerequisite`（默认 `false`）。未显式设为 `true` 时：
  - `delegate_review`（外部审查专用）在 provider 查询、快照计算或激活前抛 `DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED`；
  - `execute_readonly_route` 的外部 ACP 目标在 provider 形状检查及快照必需检查之后、指纹与激活之前返回同 code 的 refused trace；本地 `spec-consistency` 等本地路线不受影响。
- 外部路线 trace 的 boundary 新增 `permissionAcknowledgement`：已确认值为 `operator-acknowledged-not-verified`，未确认为 `missing`；`permissionPolicy` 仍为 `deployment-prerequisite-must-configure-reject`。确认只是部署方声明，不是 DSH 强制或插件已验证的证据；Q2 残余保持不变。
- 更新 `packages/agent-delegation/README.md`、`packages/agents-bundle/release/README.md` 与 `docs/design/workflow-routing.md` 说明新前提、拒绝 code 与 trace 字段。测试夹具 harness 仅在配置含 `snapshotRoot` 时默认注入确认（可用显式 `false` 覆盖），并新增未确认拒绝/本地不受影响/确认后成功回归。

## P0-1：验收清单与 CI 门禁

- 新增 [acceptance-checklist-alpha.md](acceptance-checklist-alpha.md)，覆盖 metadata/compat/verify/smoke/stage 门禁、默认关闭/可逆性、外部 ACP 权限前提显式确认、工具与预设清单、快照/宿主校验、预算/trace/取消、隔离真实 smoke、Windows 专项。
- `.github/workflows/ci.yml` 扩展为 `ubuntu-latest` + `windows-latest` 矩阵、Node 24、`pnpm install --frozen-lockfile`，并依次运行 `pnpm run verify`、`pnpm run smoke:capabilities`、`pnpm run stage:local`。
- **未验证项**：本机不能执行 GitHub 远端 CI；本轮只做静态 workflow 修改与本地等价命令验证，需推送后在 Actions 上确认 ubuntu/windows 两个 job。`pnpm install --frozen-lockfile` 也未在本机用 pnpm 实跑（只在 lockfile 中做了对应 importer 的同步），CI 是其第一道实际门禁。

## 本地验证

- `node scripts/workspace.mjs verify`：**169/169** 通过（metadata 门禁 + compat + build + 全部测试；新增 5 个 P0 回归用例）。
- `node scripts/smoke-capabilities.mjs`：通过。
- `node scripts/stage-local-bundle.mjs`：exit 0；staged `dsh-runtime-acp` 无直接 `zod`，依赖闭包校验通过；本地安装包已更新到 `dist/local/dsh-agents-bundle`（版本仍为 `0.2.0-alpha.1`）。
- `node scripts/project-metadata.mjs`：12 manifests、version `0.2.0-alpha.1`、DSH `0.3.0-rc.4`、28 条 release-age 例外通过。
- 未运行远端 CI，未运行真实模型 smoke，未修改已发布 tag 或版本号；P1 与 Q2 的真实宿主隔离/权限证明仍未完成。

## 2026-12-24 补验记录

- 后续在当前工作区使用 DevEco 自带 corepack 调用的 pnpm 11.28.5（`COREPACK_HOME=.tmp/corepack`）在本地 Windows 实跑：`pnpm install --frozen-lockfile` exit 0（lockfile 与 supply-chain policy 通过）、`pnpm run verify` exit 0（169/169）、`pnpm run smoke:capabilities` exit 0、`pnpm run stage:local` exit 0。
- 这补齐了“本机未用 pnpm 实跑”的缺口，但**仍未执行远端 GitHub Actions 的 Ubuntu/Windows job**，且未改变此前“未运行真实 GUI/模型 smoke”的范围；远端结果仍须由实际 CI 确认。
