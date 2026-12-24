# 下一版本方案：`v0.2.0-alpha.3`（主线接入可靠性与工程收尾）

> 状态：2026-12-24，alpha.3 开发中；收尾前包版本保持 `0.2.0-alpha.2`，不提前 bump/打 tag/推送。
> 基线：`main`；2026-12-24 [方向基线 v0.2](direction.md) 已把本项目定位为**统一主体下的 Agent 执行与治理机制**。
> 定位：把已交付且真正有用的外部 ACP Agent 接入、管理、只读上下文与可逆性做可靠；**不再以动态路由效率实验作为本项目版本主线**。仍是实验性 alpha，不进入 R2，不宣称稳定版。

## 1. 目标与边界

- **主线**：外部 ACP Agent 接入 → 统一 Agent 管理/UI → 会话连续性、只读 skills/Goal 桥、`secretEnv` 凭据引用、多模态、可逆卸载。
- **R1**：默认关闭的只读委派机制，`r1-lab-2` 已降级为 `pilot`/`unverified` 并冻结新增路由/模型/provider/UI 功能；不扩写也不能宣称净收益。
- **不同目的下的模式/效率优化**：归独立 `dsh-workflow-bundle` 方向草案；当前只有 `docs/direction.md`、未实现、无代码依赖，不作为本版阻塞项，也不在本项目再建第二张策略表。

## 2. 交付工作包

### WP1：主线功能真实接入验收

- 在真实 DSH Windows 桌面环境安装 staged `dsh-agents-bundle`（临时/测试 profile，不破坏用户配置为自动步骤），走完整可逆安装/完整重启链路。
- 验证 Agent 管理：添加/编辑/测试连接/删除/恢复包默认；启动配置变更前确认与会话重建；`secretEnv` 引用只保存引用名，缺失/无效引用 fail-closed。
- 验证会话：文本/图片输入、模式/模型切换、DSH 重启/CLI 重启/断连后的 `session/resume`/`load`、失效绑定清理。
- 验证上下文：`skills` / `context` 只读桥显式启用与关闭、`skills_list`/`skills_load`/`goal_get`、不泄露写工具；原始会话/凭据不进入仓库。
- 记录真实结果与失败，修复发现的问题；不能在本机实测的项目明确标未验证，不用单测冒充实机验收。

### WP2：门禁与发布可验证

- 推送后确认 GitHub Actions 的 **Ubuntu + Windows** job、`pnpm install --frozen-lockfile`、`verify`、`smoke:capabilities`、`stage:local` 实跑结果；失败则修复并重跑；本机无 pnpm 或远端未跑时继续标未验证。
- 保持并运行 metadata 门禁（12 manifests、engines、DSH 钉版、release-age 例外）、compat-probe rc.4、依赖闭包、staging 内容哈希/原子替换与 169+ 测试。
- 更新 [验收清单](acceptance-checklist-alpha.md) 到 alpha.3：实际执行结果、环境/日期、未验证项与残余风险。

### WP3：主线可读性与用户可见质量（八审 P1 选定）

- **P1-1**：根 README 压到约 ≤120 行，只保留当前定位、包结构、安装/使用、边界与开发入口；v0.1.x 长篇历史移入 `docs/history/` 归档，不删除事实。
- **P1-2**：Host/catalog 错误提供稳定 code；client 按 code 与 locale 显示提示，去掉原始异常直接透传；清理硬编码 `'Agent'/'Mode'/'Model'/'Effort'/'DSH preset'` 等用户可见标签（至少补 zh/en 与现有 locale 回退）；staged 描述按 locale 取。
- 清理过期状态（如 `v0.1.6 待本机验收`、旧版本能力文案）；明确 `pack-harmonyos` 占位归档或移交 `dsh-harmony-assistant`，不继续占主线叙述。
- **延后到 beta 或独立维护**：巨型文件拆分（P1-4）、完整 staging 单清单生成重构（P1-3）、全量 8 语言翻译补充、纯维护性 helper 合并。

### WP4：R1 冻结与收敛

- 不新增路由任务类型/模型/外部协议/编排 UI；`r1-lab-2` 证据等级与警告保持诚实。
- 不在本项目追加公平路由效率/留出实验投入；若上层独立评测证明某规则有净收益，再按证据决定；否则保持实验/默认关闭或后续归档。
- 写委托、auto-approval、自动美元熔断、R2/R3 不在本版范围。

## 3. 退出/发布门禁

1. WP1 真实接入验收有可核查记录（通过项与未通过/未验证项分开）；阻断主线的缺陷已修复。
2. CI Ubuntu/Windows、frozen-lockfile、verify、smoke、stage 实跑通过；不把本地等价命令冒充远端 CI。
3. WP3 至少完成 README 历史分层、用户可见错误 code/本地化、过期状态清理；验收清单与实际能力一致。
4. R1 仍默认关闭、无新能力、无收益宣称；文档/CHANGELOG/12 manifests 在收尾时统一为 `0.2.0-alpha.3` 并重新 staging；是否打 tag/推送明确确认。
5. 任何门禁失败或真实功能不可用：先修复或降为实验并记录，不发布稳定版/beta 宣称。

## 4. 当前进度

- 已完成：方向 v0.2；`r1-lab-2` 降级与冻结；alpha.2 的 metadata/依赖闭包/显式外部权限确认/验收清单/CI workflow/本地 169 测试与 smoke/stage。
- 本版开发中：WP1 新增隔离 Host 级部分验收（已安装 DSH rc.5 Windows CLI：CLI 安装 staged bundle、`--dump-config`、`dsh web --no-open --port 0` 根页 HTTP 200 且含 `dsh-agent-mode` 清单；详见 [Host 级隔离验收记录](execution-record-alpha3-host-acceptance.md)），但真实桌面 GUI、ACP 端到端、权限/凭据路径仍未验证，且测试 home 启动时自动出现 `.credentials.yaml`（未读取，已删除）；WP2 本地 Windows 已通过 corepack 管理的 pnpm 11.28.5 实跑 `pnpm install --frozen-lockfile`、`pnpm run verify`（169/169）、`pnpm run smoke:capabilities`、`pnpm run stage:local` 全部 exit 0（远端 Ubuntu/Windows Actions 仍待实跑，不能以本地冒充）；WP3 首批已完成——根 README 精简至 61 行、旧全文归档至 `docs/history/README-alpha3-pre-slim.md`，agent-mode 的 catalog/probe 错误按 Host code 与 locale 本地化（不再暴露原始异常文本）、composer/Model/Effort 标签本地化并清理过期 README 状态，`pack-harmonyos` 明确归档为占位元数据（无领域能力）；Host 细分错误/其他语言待后续；版本号收尾前保持 `0.2.0-alpha.2`。
- 后续版本：alpha.3 验收通过后再评估 beta/稳定版；R2/R3 仍不进入。
