# dsh-agents-bundle

> **方向基线 v0.2（2026-12-24）：统一主体下的 Agent 执行与治理机制。**
> 本项目可靠接入并管理外部 ACP Agent，提供只读上下文桥、凭据引用、可逆配置与会话恢复，以及默认关闭的受控只读委托机制。不同目的/任务下的效率策略与度量由独立 `dsh-workflow-bundle` 草案承担（当前仅有方向文档，未实现，无代码依赖）。
> 规范入口：[方向](docs/direction.md) · [路线图（历史与收敛）](docs/roadmap.md) · [R1 机制设计](docs/design/workflow-routing.md) · [alpha.3 方案](docs/next-version-plan-alpha3.md) · [文档索引](docs/README.md)。

个人实验项目，**不是稳定发布版**。当前版本为 **`v0.2.0-alpha.2` 实验性开发检查点**；本地 `main` 正在进行 alpha.3 主线可靠性收尾。真实用户需求、独立留出泛化、美元成本与稳定净收益均未证明；勿用于生产承诺。

兼容性：DSH `>=0.3.0-rc.4 <0.4.0-0`，Node.js `>=24.0.0`。

## 提供什么

- **外部 ACP Agent 接入**：通过 `dsh-runtime-acp` / `dsh-runtime-llm` / `dsh-agent-catalog` 把外部 Agent 接入为 DSH 模型/运行时；支持会话创建与恢复、断连重连、模型/模式/effort、能力门控、取消与清理。
- **DevEco Code 默认定义**：提供 CLI 启动定义、Plan/Build/Ask/Goal 模式与 `deveco-*` provider 路由；实际使用需本机安装并登录 `deveco` CLI。
- **统一 Agent 管理与 UI**：Settings → Agents 的添加、编辑、测试连接、删除、恢复默认与初始化引导；composer 的 Agent/Mode/Model 覆盖可逆，插件卸载后原生控件恢复。
- **安全配置与凭据引用**：非敏感环境变量、系统 shell 开关、`launch.secretEnv` 凭据引用（只保存引用名，由 DSH credentials 在每次启动/重连解析）；缺服务或无效引用时 fail-closed，不回显密钥。
- **只读上下文桥**：按 Agent、默认关闭的 `skills`（`skills_list` / `skills_load`）与 `context`（另加 `goal_get`）桥；只绑定回环地址、每会话随机 token，不能写文件、改 Goal、执行命令或自动审批。
- **多模态与上下文**：图片附件、用户全局指令段的增量转发/去重；项目级 `AGENTS.md` 留给 DevEco 原生加载。
- **实验性只读委托（`dsh-agent-delegation`，默认关闭）**：`choose_workflow_route` 路由建议、`execute_readonly_route` 单子任务只读执行器、最小 worker preset 与工具限制、快照前后复验、严格 findings JSON 宿主校验、统一 trace、预算/并发/取消/脱敏。当前策略 `r1-lab-2` 全部按 pilot/unverified 对待，冻结新能力，不宣称净收益。

## 包结构

| 包 | 作用 |
|---|---|
| `dsh-runtime` | 核心 `AgentRuntime` 契约、注册表、能力分级与 Mock 运行时 |
| `dsh-agent-tool-bridge` | 每会话只读 tool/skills MCP 桥（回环 HTTP + 随机 token、并发/超时/取消/限额） |
| `dsh-runtime-acp` | ACP 客户端适配器：stdio 传输、恢复、重连、多模态、权限桥与能力门控 |
| `dsh-runtime-llm` | 将 `AgentRuntime` 注册为 DSH LLM provider：流式、绑定持久化、图片/指令与权限桥 |
| `dsh-agent-catalog` | Agent 定义、ACP backend、模式路由、Settings RPC、存储与只读桥生命周期 |
| `dsh-agent-delegation` | 实验性 R1 只读路由/薄执行器、宿主校验、快照与 trace；旧 `delegate_review` |
| `dsh-agent-deveco` | DevEco Code 默认 Agent 定义与四个 provider 路由（不自行启动 CLI） |
| `dsh-agent-deveco-bundle` | 开发期独立子 bundle（release 时并入顶层，不单独安装） |
| `dsh-agent-mode` | 通用客户端 UI：composer Agent/Mode/Model 选择与 Settings Agents 管理页 |
| `pack-harmonyos` | 归档占位元数据，无领域实现/不进入发布能力；领域能力归独立 `dsh-harmony-assistant` |
| `dsh-agents-bundle` | 发布组合入口：一个插件卡片，内部 `core` + `agent-deveco` 两个子 bundle |

## 构建与验证

在仓库根运行（需要 pnpm；本机无 pnpm 时可直接用 Node 脚本）：

```sh
pnpm install
pnpm run verify

# 无 pnpm 时
node scripts/workspace.mjs verify
node scripts/smoke-capabilities.mjs
```

`verify` 依次运行项目元数据门禁（12 个 manifest 的版本/engines/DSH 钉版与 workspace 例外）、DSH/SDK 兼容探针，构建全部包并运行测试。其他入口：

```sh
node scripts/compat-probe.mjs      # 未提供可读 DSH 运行时源码时明确未核验，不等同通过
node scripts/project-metadata.mjs  # 当前版本/engines 一致性
node scripts/stage-local-bundle.mjs [--split]
```

截至 2026-12-24 本机 Windows 基线：通过 corepack 管理的 pnpm 11.28.5 实跑 `pnpm install --frozen-lockfile`、`pnpm run verify`（**169/169**）、`pnpm run smoke:capabilities`、`pnpm run stage:local` 均退出 0。另在隔离 `DSH_HOME` 用已安装 DSH rc.5 CLI 完成 staged bundle 安装、配置组合与 Web Host 启动/首页清单子集验收（见 [Host 级记录](docs/execution-record-alpha3-host-acceptance.md)）；真实 DSH 桌面 GUI、ACP 端到端与远端 GitHub Actions（Ubuntu/Windows）尚未执行，不能以本机/Host 子集结果冒充。

## 本地安装到 DSH

源码内部依赖是 `workspace:*`，不能直接把 `packages/agents-bundle` 交给 DSH 安装；先生成自包含安装版：

```sh
node scripts/workspace.mjs build
node scripts/stage-local-bundle.mjs
```

输出目录 `<仓库>/dist/local/dsh-agents-bundle`（release 单一 bundle；`--split` 生成开发期两个独立 bundle）。在 DSH **Plugins → Add plugin** 添加该目录，安装/切换后完整重启 DSH。升级时先移除或禁用旧的独立 `dsh-agent-deveco-bundle`，避免重复行。staging 的 `vendor/` 与 `node_modules/` 不要手动删除。

## 边界与限制

- **只读，不写不审批**：不实现文件写入、shell/命令执行、Goal 修改、审批自动化、自动美元熔断、自动演练/学习或通用多 Agent 控制台。
- **外部 ACP 权限是部署前提**：插件无法检查或强制外部 provider 的原生权限模式；必须由部署方配置为 `reject` 并使用一次性只读快照。外部执行器前还需显式确认 `acknowledgeExternalPermissionPrerequisite: true`；该确认是声明，不是安全证明。快照指纹不证明范围外/网络/命令副作用不存在，也不消除单文件 TOCTOU。
- **R1 没有证明净收益**：加固后合成 paired smoke 中 routed 与固定单 Agent 基线同为 11 TP/0 FN，但 routed 多 3 FP、更慢且可计量 token 更多；外部 ACP token 未知。全部路由为默认关闭的实验 pilot，不进入 R2/R3。
- **主线质量债**：远端 CI/真实桌面 GUI 与 ACP 端到端验收、剩余 Host 细分错误/多语言文案仍在 alpha.3 收尾；本地 pnpm 门禁、隔离 Host 安装/启动子集、README 历史分层、用户可见错误/标签本地化与 `pack-harmonyos` 归档占位已完成，不宣称生产可用或稳定版。

## 文档与历史

- [方向基线 v0.2](docs/direction.md) · [路线图/收敛](docs/roadmap.md) · [R1 评测与采集协议](docs/design/r1-evaluation-protocol.md)
- [alpha.3 方案](docs/next-version-plan-alpha3.md) · [alpha 验收清单](docs/acceptance-checklist-alpha.md) · [文档索引](docs/README.md)
- [多模型审查与处置记录](docs/multi-model-review.md) · [CHANGELOG](CHANGELOG.md)
- [README 历史全文归档（alpha.3 精简前）](docs/history/README-alpha3-pre-slim.md) — v0.1.3–v0.1.7 细节、旧安装/编辑体验与 ACP 探测记录，仅供查阅，不代表当前承诺。

## License

MIT。见 [LICENSE](LICENSE)。
