# README 归档：alpha.3 精简前全文

> 归档时间：2026-12-24。本文件保留 v0.1.3–v0.1.7 能力细节、历史安装/编辑体验与 ACP 探测记录，仅供历史查阅；当前方向、安装与限制以仓库根 [README](../../README.md) 和 [方向基线 v0.2](../direction.md) 为准。

---

# dsh-agents-bundle

> **方向基线（v0.2，2026-12-24）**<br>
> 本项目聚焦**统一主体下的 Agent 执行与治理机制**：可靠接入并管理外部 ACP Agent、只读能力桥、凭据引用与会话恢复；把受控只读委托/路由原型作为默认关闭、可失败的实验机制，不再把“动态多 Agent 工作流优化”当作已验证总方向。不同目的/任务下的效率策略与度量由独立 `dsh-workflow-bundle` 草案承担（截至 2026-12-24 仅有方向文档，未实现、无代码依赖）。<br>
> 规范入口：[方向](../../docs/direction.md) · [路线图（历史阶段与收敛状态）](../../docs/roadmap.md) · [R1 机制设计](../../docs/design/workflow-routing.md) · [alpha.3 收敛方案](../../docs/next-version-plan-alpha3.md) · [文档索引](../../docs/README.md)。<br>
> 当前版本为 **v0.2.0-alpha.2 实验性开发检查点**（2026-12-23）：在 alpha.1 的 R1 只读路由/薄执行器/最小预设基础上，新增 R1 评测协议与会话采集、加固后合成真实模型 paired smoke（routed 未显示净优势）、metadata/依赖闭包/外部 ACP 权限前提门禁、验收清单与 Windows CI。真实任务需求、独立留出与稳定净收益仍未证明；下方为 v0.1.7 及以前基线和历史说明，与旧展望冲突时以新方向文档为准。
> **alpha.3 收敛开发中**（版本号收尾前保持 alpha.2）：策略已降为 `r1-lab-2`，全部 R1 推荐按 pilot/unverified 对待并冻结新路由功能；先补齐公平匹配基线与独立留出，再决定保留还是收敛。见 [alpha.3 方案](../../docs/next-version-plan-alpha3.md)。

个人实验项目。原路线从已安装的 DevEco Code 开始验证 ACP 单 Agent 接入与通用底座；这些实现、测试和可逆性资产仍是新主线的基线，但不再决定后续产品形态。质量仍较粗糙，不建议在生产环境使用，本仓库主要用于记录架构演进与开发实验。

**v0.1.7 已实现的定位（历史基线）**：让 DSH 成为 Agent 宿主和编排层，外部 ACP Agent 可作为当前会话的运行时，保留自己的模型、工具、skills 和登录状态；DSH 管理会话、审批、展示和持久恢复。按新方向，这一“外部 Agent 直接当主模型/模式”的能力保留为单 Agent 直接模式，不再是多 Agent 主线。

当前版本：**v0.2.0-alpha.2**（实验性开发检查点，不是稳定版；无新 tag/未推送）。继承 alpha.1 的 R1 只读路由、薄执行器、最小预设，并补 R1 评测/采集、paired 合成 smoke 证据、八审 P0 门禁与验收清单；详见 [CHANGELOG.md](../../CHANGELOG.md)、[执行记录 R1 iteration 2](../../docs/execution-record-r1-iteration2.md) 与 [八审 P0 处置记录](../../docs/execution-record-review-p0.md)。真实需求/独立留出/稳定收益未证明，勿用于生产承诺。

兼容性基线：DSH `>=0.3.0-rc.4 <0.4.0-0`，Node.js `>=24.0.0`；根、11 个 workspace 包与 staged bundle 均要求 rc.4（历史 v0.1.7 检查点发布基线为 rc.3）。`compat:probe` 对 rc.4 的 scoped `ctx.tools.restrict`、`getProvider/startActivation`、Agent Preset、persona、tool-fs 契约做源码断言；未提供 `DSH_INSTALL_DIR` 时明确输出 NOT VERIFIED，不把 dev 包检查冒充运行时验证。

本仓库是作者个人使用的实验记录，不是稳定发布版；接口、UI 覆盖和兼容范围仍可能变化，GitHub 主要用于版本留档。

## 包结构

| 包 | 作用 | 状态 |
|---|---|---|
| `dsh-agent-runtime` | 核心契约、`ctx.agentRuntimes` 服务、能力分级、Mock 运行时 | 可测试 |
| `dsh-agent-tool-bridge` | 通用按会话只读 capability bridge：仅回环 HTTP endpoint + 随机 token，提供通用只读工具注册；skills adapter 暴露 `skills_list`/`skills_load`；含并发/超时/取消/错误卫生；无 DSH/DevEco 硬编码 | 协议、认证、边界、超时/取消、关闭、截断与错误路径可测试 |
| `dsh-runtime-acp` | 通用 ACP 客户端适配器：stdio 传输（支持每进程 spawn 的 `envProvider`）、会话创建/恢复/可选 `session/list`、轮级事件自愈、连接死亡重连重挂、能力门控（`mcpCapabilities`/image/resume/load）、模式/模型/effort config option、审批、取消、session 级 `mcpServers` 透传 | 可测试（含能力矩阵）；真实 DevEco 已联调 MCP 工具与 `session/close` 后恢复 |
| `dsh-runtime-llm` | 把 `AgentRuntime` 注册为 DSH LLM provider：多路由共享会话、流式文本/推理、模型/思考档位切换、初始化占位与释放竞态防护、会话绑定与指令去重持久化、上下文容量、权限桥、按会话 MCP server 解析、`RUNTIME_*` 错误码归一 | 可测试（含真实 `LlmRuntime`） |
| `dsh-agent-delegation` | 实验性 R1 只读路由/薄执行器、严格 findings 校验、snapshot 复验、provider 能力校验、统一 trace、出站脱敏与 `presetToolFilter` 工具限制；三个执行工具默认关闭 | 静态/负路径/隔离真实 smoke 可测试；非稳定版，真实需求/收益未证明 |
| `dsh-agent-catalog` | Agent 定义与 catalog 核心：协议 backend 接口、可注入运行时工厂的 ACP backend、模式→provider 路由、生命周期、设置页 RPC、串行可合并配置写、`storageDomain` 会话绑定与指令去重、DSH skills/Goal 只读桥接线与清理、`secretEnv` 凭据引用解析 | 激活/探测/保存/删除/种入/重置/并发写/桥生命周期/凭据引用可测试 |
| `dsh-agent-deveco` | DevEco Agent 包：提供名称、命令行、Plan/Build/Ask/Goal 模式与 `deveco-*` provider id；不再自行创建 runtime 和路由 | 定义贡献可测试；发布时作为 `agent-deveco` 子 bundle 合入 |
| `dsh-agent-deveco-bundle` | **开发期**独立 DevEco bundle 入口；`--split` 模式单独安装调试，发布时合入顶层 bundle | 清单与 patch 可测试；需真实 DSH 验收 |
| `dsh-agent-mode` | **通用 Agent UI**（client-only）：从 Host catalog 读取 Agent/Mode，覆盖 composer preset/model 单元，并在 Settings 注册 Agents 管理页与“开始使用”引导；表单含工具桥开关 | 语法、catalog 派生、store、表单辅助单测通过；v0.1.6 待本机验收 |
| `dsh-pack-harmonyos` | HarmonyOS 能力包（DevEco CLI MCP、Skills、Inspector 等） | 仅占位元数据 |
| `dsh-agents-bundle` | 开发期核心 bundle；默认发布时组合 `core` + `agent-deveco` 子 bundle 的单一安装入口 | 发布组合单测通过；v0.1.6 待本机验收 |

## 架构

```
DSH：会话 / 审批 / 子代理 / 团队 / 预设 / UI
        ├─ UI 覆盖：dsh-agent-mode（通用 composer + Settings Agents）
        └─ LLM provider seam：dsh-runtime-llm
                  ▲
       核心 catalog：dsh-agent-catalog（Agent 定义、生命周期、模式路由、ACP backend）
                  ▲
       核心契约：dsh-agent-runtime（registry + 契约）
                  ▲
       协议：dsh-runtime-acp（ACP transport + 事件翻译 + 权限/配置桥）
       Agent 包：dsh-agent-deveco（DevEco Code 名称/命令/模式数据；开发期独立 bundle，发布期 agent-deveco 子 bundle）
       能力：dsh-pack-harmonyos（占位，后续）
```

核心原则：

- 外部 Agent 保留自己的 loop、模型、工具、skills、认证；DSH 不复制它们。
- 协议适配器按协议分（ACP 先行），专用包按 Agent 分，能力包按领域分。
- 能力等级 A/B/C 由声明的 capability 推导，未实现的桥接不会伪装成已支持。
- `dsh-agents-bundle` 是薄入口，不承载业务逻辑。
- `dsh-agent-mode` 是通用客户端 UI，不包含 DevEco 硬编码；DevEco Agent 包在开发期独立、发布期作为显式子 bundle 组合。

原路线的产品理念、取舍原则与竞品参照见 [docs/product-principles.md](../../docs/product-principles.md)，其中会直接影响旧架构的结论见 [docs/architecture.md](../../docs/architecture.md) 的“生态参照与架构取舍”。两篇现作为 v0.1.7 及以前的历史基线保留；新路线的方向、阶段与架构分别见 [方向](../../docs/direction.md)、[路线图](../../docs/roadmap.md) 与 [受管委托运行时设计](../../docs/design/governed-delegation.md)。

## v0.1.7 定位

- **只读上下文桥升级（`toolBridge: 'context'`）**：在既有 `skills` 只读 adapter 之外增加 `goal_get`（外部模型侧为 `dsh_goal_get`），通过 DSH `ctx.goals.get(agent)` 返回当前会话 Goal 的 objective、phase、revision、activation、round 计数与阻塞原因；不注册任何 goal 写入或修改工具。`off`（默认）/`skills`/`context` 三档，`skills` 完全兼容；Agent 表单新增选项，draft 往返与 locale parity 测试覆盖。
- **DSH 凭据环境引用（`launch.secretEnv`）**：配置 `NAME=CREDENTIAL_REF`，profile/AgentView/RPC 只保存引用名，密钥值只存在 DSH `ctx.credentials`。`runtime-acp` 的 `StdioAcpTransport.envProvider` 在每次进程 spawn（包括重连）解析引用，支持轮换；缺少 credentials 服务、未配置引用、无效名称或与明文 `env` 重名均 fail-closed，错误文本不回显密钥值。
- **会话 `session/list` 核对**：`AgentRuntime` 增加可选 `listSessions`；`AcpAgentRuntime` 仅在 Agent 声明 `sessionCapabilities.list` 时调用 `session/list`（支持游标分页，非破坏性只读）。`runtime-llm` 在 resume 非明确失败且存在 `listSessions` 时核对保存的外部 session 是否仍存在：确认缺失则清理绑定，列表失败则保留绑定；不凭猜测重发或删除。
- **ACP backend 生命周期补强**：抽出 `createAcpAgentBackend(runtimeFactory?)`，测试经真实 `activate` 路径验证 tool bridge 懒启动、缓存复用、`releaseSession` 关闭与下一次重新打开、`dispose` 全量关闭；`secretEnv` 引用纳入 launch fingerprint，但密钥值不进入指纹/配置。
- **单 Agent 收束**：v0.1.7 之后不再为单 Agent 增加新的能力面；v0.1.8 只做封版、a11y/i18n 清理、真实 GUI/多模型/权限验收与文档冻结；原生工具卡/审批投影/fork/handoff 仍按 ADR 留待 v0.2。
- **五审/六审修正**：`StdioAcpTransport` 增加 connect 操作代次/取消信号，关闭与 disposed 后在途 envProvider 不再 spawn；`AcpAgentRuntime.dispose` 等待在途 connecting 并清理竞态连接；`session/list` 对畸形响应/无效或重复游标/触顶 100 页抛 `PROTOCOL_ERROR` 且去重 id，恢复核对只在完整列表确认缺失时清绑定；resume/list 取消统一 `RUNTIME_SESSION_RELEASED`；环境变量名校验并跨平台大小写不敏感禁止 `env`/`secretEnv` 冲突；指纹 canonical 排序 env/secretEnv；Goal 输出增加 16k surrogate-safe 截断；表单新控件补 label/aria-describedby 与本地化 placeholder；桥默认版本 0.1.7；compat 探针在无法读取运行时源码时明确 WARN + `runtimeChecks: skipped`。`secretEnv` 仍按设计覆盖 `process.env`（含 PATH/HOME/NODE_OPTIONS 等保留名须谨慎配置）。
- **边界不变**：写入/执行工具、Goal 修改、subagent/team 桥、原生工具卡、真实 fork/handoff、运行中控制仍不实现；skills/Goal 正文会进入外部 Agent 模型上下文（含云端模型），仅在显式启用只读桥时发生。

## v0.1.6 定位（历史）

- **可信通用底座**：不新增多 Agent 蜂巢/控制台，不开放写操作；先把输入、会话、释放、审批与能力桥的不变量做对并沉淀测试。
- **运行时可靠性收口**：`runtime-llm` 初始化占位防止并发 `stream()` 双建会话；`releaseSession` 中断在途初始化并关闭已建 runtime、清理绑定；适配器释放/解析 MCP server 失败可重试；runtime 错误码统一映射为 `RUNTIME_*`；权限 fallback 不再把一次性拒绝升级为持久拒绝；runtime-acp effort 请求在模型变更前预检，失败不留下半应用状态。
- **M1c 指令去重持久化**：会话绑定增加有界的 `instructionIds`；恢复/重启后已转发过的 DSH 用户全局指令不再重复注入，新指令继续增量转发；无 id 的兜底键使用内容摘要并限制最多 128 条。
- **只读 capability bridge 框架**：`dsh-agent-tool-bridge` 增加通用 `startToolBridgeServer`、只读工具声明（名称/描述/inputSchema/readOnly）与受控 `ToolBridgeError`；skills 作为第一个 adapter 运行在同一协议/安全层上。
- **桥安全与错误卫生**：未知工具/坏参数返回 JSON-RPC 错误；initialize 返回服务器支持版本；校验 `jsonrpc`/session header；1 MiB 请求体预检 413；默认最多 8 个并发请求；每个工具调用有超时与按 requestId 取消；意外错误只向外部返回泛化文案、内部记录日志；严格技能名 kebab-case；关闭幂等并中止在途调用。
- **DSH skills 可见性对齐**：读取 `dsh-tool-skill` consumer 的 `excludedSkills`（对当前加载的 consumer 取并集、fail-closed），并镜像 `usable()` 的执行主机资源亲和过滤；`host()` 查询失败不再吞掉；每目录仍按快照完整性告警；相对资源文件不桥接且正文会进入外部 Agent 的模型上下文（隐私提示）。
- **兼容与常驻门禁**：devDependencies/锁文件/类型对齐 DSH `0.3.0-rc.3`、ACP SDK `2.15.0`；`compat:probe` 检查 DSH 包版本、运行时表面与已安装 `dsh-tool-skill` 可见性约定；`smoke:capabilities` 用真实 ACP SDK + mock ACP Agent 持久验证 skills 桥、HTTP MCP 工具、图片输入与断连重连恢复。
- **v0.2 预研 ADR**：见 [docs/design/v0.2-native-integration.md](../../docs/design/v0.2-native-integration.md)。v0.1.6 保持 LLM provider seam 交付；v0.2 时间盒评估更深 ACP 原生复用，预设 go/no-go 标准，不盲目重写也不重复造轮子。
- **边界与仍开放**：只读工具桥，不执行 DSH 通用工具/写入/命令/子代理/团队/Goal；provider seam 仍无法提供原生工具卡/真实 fork/handoff/审批全双工；V29 手工持有迭代器不消费时的 generator 清理、a11y/i18n、完整 CI 与真实多模型/桌面端回归仍留待后续。

## v0.1.5 定位（历史）

- **DSH skills 只读 MCP 桥**：新增核心包 `dsh-agent-tool-bridge`，为每个 DSH/ACP 会话启动仅回环的 HTTP MCP endpoint（随机 token），提供 `skills_list` / `skills_load`（模型侧显示为 `dsh_skills_list` / `dsh_skills_load`）。桥只读调用 DSH `ctx.skills.list/get`，沿用 agent scope、cwd、执行主机 host 与 `invocation.modelInvocable` 过滤。
- **按 Agent 默认关闭的 opt-in**：`AgentDefinition.toolBridge?: 'off' | 'skills'`（缺省等价 `off`）；Settings 的 Agent 表单提供“DSH 工具桥”选择，保存该字段变化会重建 runtime 并关闭旧桥。包默认 DevEco 定义默认不启用。
- **会话级配置与恢复**：`RuntimeSessionOptions.mcpServers` 由 `AgentRuntimeLlmAdapter` 解析并在 `session/new` 与 `session/resume` 中一并传递到 `AcpAgentRuntime`；修复了恢复时固定清空 `mcpServers` 的问题。DevEco/OpenCode 实测支持 ACP per-session HTTP MCP，并能在跨 CLI 进程恢复后重新初始化并调用工具。
- **可逆性**：每个桥拥有独立端口和 token；`releaseSession`、`dispose`、插件卸载时关闭 HTTP server 与连接，不写 DSH profile、`customAgents` 或 DevEco/OpenCode 配置，不改外部 CLI 设置。
- **边界（v0.1.5 当时）**：只提供只读 skills；不暴露通用 DSH 工具、文件写入/命令执行、subagent/团队、工具卡投影或历史交接。consumer `excludedSkills` 与 `usable()` 对齐、M1c、M2、H4、M5 当时仍留待后续；这些已在 v0.1.6 补齐。skill 相对资源文件仍暂不桥接。
- **基础债**：v0.1.5 已补过期 DSH 会话绑定的惰性清理（M1a）与 storageDomain 缺失时保存跳过的单次告警（M1b）；其余见 v0.1.6。
- **复审后可靠性修正**：runtime-acp 事件管线改为单一错误来源并支持 pump 自愈、轮前/中止排空与连接死亡自动重连 resume；`mcpServers` 按 `mcpCapabilities` 门控；MCP HTTP server 增加运行期 error 兜底与 UTF-16 安全截断，skills 列表在快照不完整时告警；catalog 配置写经 configQueue 串行并从 `configEditor.edit(current)` 派生；两处 composer slot 注册统一隔离失败；staging 拒绝缺失/过期 build；文档清除“工具桥未实现/绑定不清理”的陈旧断言。

## v0.1.4 定位

- **多模态输入**：DSH 保留的图片附件经 `ctx.attachments` 读取，由 `runtime-llm` 转换为 runtime prompt parts；ACP backend 发送 ACP `image` content block。图片与文本保持原始顺序；adapter 仅在有图片 resolver 时声明 `image` 输入模态，不接受图片的 ACP Agent 会收到可读占位文本。
- **DSH 用户全局指令上下文融合（去重后）**：`runtime-llm` 转发 DSH `agent-instructions` 的**用户全局链**（如 `$DSH_HOME/AGENTS.md`、`.agents/AGENTS.md`），跳过项目级 `AGENTS.md`/`CLAUDE.md` 段——真实 DevEco 探测确认其原生读取项目指令，同一文件不再重复注入。每条上下文按消息 id 只在对应 runtime 会话发送一次，新增用户全局上下文在下一条提示前转发；适配器重连/恢复后会重放一次当前用户全局指令上下文。若轮次在产生任何 Agent 活动前出错，上下文保持 pending，下一条提示重试。其它无法按结构化 changes 归属的 `form: 'instructions'` 消息按原样转发。
- **只作用于会话**：新能力不写入 DSH profile 或 DevEco/OpenCode 的配置文件，不安装 MCP 服务器、不修改外部 CLI 设置；插件卸载后 provider 路由、会话和子进程清理，DSH 原生能力恢复原样。
- **暂不做**：完整 DSH system prompt、DSH 工具/skills 目录、MCP 工具桥和界面视觉原生感；这些需要新的上下文/工具边界设计，留待后续 v0.1.x 迭代。
- **已继承**：v0.1.2 的统一 Agent 管理与初始化引导、v0.1.3 的跨重启会话恢复、env/shell 编辑和包默认 Agent 重置。

## v0.1.3 定位

- **核心 + 专用**：`dsh-agent-catalog` 提供 Agent 定义、协议 backend 接口和模式→provider 路由；`dsh-agent-deveco` 只贡献默认 Agent 定义。
- **开发独立、发布组合**：源码仍然按核心和 DevEco 独立 bundle 开发；默认 staging 只输出一个 `dsh-agents-bundle`，内部用 `subbundles.json`、各自 `bundle.json` 和 patch 文件明确分出 `core` / `agent-deveco` 子 bundle。
- **单一插件入口**：Plugins 中始终只有 `DSH Agents` 一个插件卡片；DSH 不显示子 bundle 分组，所有插件行平铺在这张卡片下。
- **统一 Agent 管理**：Agent 包提供的默认定义会一次性种入本地 `customAgents` 定义表，之后所有 Agent 完全同权、可直接编辑和删除；没有内置/外部分类，也没有启用/禁用开关。已修改的包默认 Agent 可原位 **Reset to default / 恢复默认**。
- **初始化流程**：Settings → Agents 顶部显示“开始使用”引导，串联 Host 加载、Agent 可用、Test connection 和新建会话；所有 Agent 行支持 Test connection、Edit 和 Remove，引导完成标准是新会话中收到第一条回复。
- **编辑生命周期**：改名称、描述、默认模式不重建 runtime、不关闭会话；只有启动方式、模式、上下文等运行相关字段变化才重建，并在保存前提示会话可能中断。表单现可编辑非敏感环境变量与系统 shell 模式。
- **会话连续性**：DSH session 与 ACP session 的绑定保存在 `ctx.storageDomain` 的插件自有 domain 中；Host 重启、runtime 重建或 ACP `session/close` 后，下一个提示会优先 `session/resume`（回退 `session/load`）恢复外部会话。恢复失败时区分临时失败与明确失效，明确失效会清理绑定并在下一次提示新建外部会话。
- **当前协议范围**：只实现 ACP backend；非 ACP 本地 Agent 仍需要后续 backend。
- **已继承**：v0.1.0 的可逆 composer 覆盖、模型/Provider 分组、思考档位、选择记忆和分级 icon-only 收缩。

更详细的设计和未决问题见 [docs/architecture.md](../../docs/architecture.md)。

## 开发与验证

环境：Node.js 24+（DSH 随附 Node 可直接使用）。pnpm 配置位于 `pnpm-workspace.yaml`（pnpm 11 的设置需要写在这里，而不是 `.npmrc`）。

```sh
pnpm install
pnpm run verify
```

如果本地没有 pnpm 在 PATH 上，可以直接用 Node 运行工作区脚本：

```sh
node scripts/workspace.mjs verify
```

`verify` 会先运行项目元数据一致性门禁（12 个 manifest 的版本/engines/DSH 钉版）与 DSH/SDK 兼容探针，再构建所有 TypeScript 包并运行测试。另有常驻能力冒烟：

```sh
node scripts/compat-probe.mjs       # DSH 0.3.0-rc.4 契约、SDK 版本、scoped restrict/subagent/preset/persona/tool-fs 源码特征（未装 runtime 时明确未核验）
node scripts/project-metadata.mjs   # 根 + 11 workspace 包的 version/engines 与 pnpm release-age 例外一致性检查
node scripts/r1-evaluate.mjs       # R1 评测协议校验 / 离线对比（validate 或 report；详见 docs/design/r1-evaluation-protocol.md）
node scripts/r1-collect-runs.mjs   # 从隔离 DSH 会话日志采集 execute_readonly_route 运行记录（collect；用法见 docs/design/r1-evaluation-protocol.md）
node scripts/smoke-capabilities.mjs # M5：mock ACP Agent + 真桥 + 真 SDK 的会话/图片/断连重连链路
```

测试范围：

- `dsh-agent-runtime`：注册表、能力分级、Mock 运行时、权限回传。
- `dsh-agent-tool-bridge`：通用只读工具注册与拒绝写工具、MCP 初始化/协议形状校验、tools/list、skills adapter、token 鉴权、404/405/413/429、重复初始化、超时、按 requestId 取消、并发上限、错误卫生、截断、快照不完整告警与关闭幂等。
- `dsh-runtime-acp`：进程内 ACP Agent 的会话、流式消息、模式/模型/effort、权限请求、取消、`session/resume`/`session/load` 恢复、可选 `session/list`（声明才启用、游标分页、不支持拒绝）、能力矩阵、prompt 级错误后 pump 自愈、中止残留排空、连接死亡自动重连、stdio `envProvider` 每进程 spawn/重连解析、文本/图片 prompt parts 及能力门控。
- `dsh-runtime-llm`：真实 DSH `LlmRuntime` 注册、流式输出、模式切换、权限桥（fail-closed 与不升级持久拒绝）、辅助调用拒绝、会话绑定与指令去重持久化、失效绑定处理与 `session/list` 缺失核对、图片附件、并发初始化占位、初始化期间释放清理、bridge 启动失败重试、`RUNTIME_*` 错误码映射。
- `dsh-agent-delegation`：routing 建议与隔离策略、严格 JSON/长度/scope/symlink 复验、provider 形状/能力校验、统一成功/失败/取消 trace、并发预算、超时上限、出站密钥拒绝与诊断脱敏、preset restrict 失败守卫。
- `dsh-agent-catalog`：自定义配置、包默认种入/恢复/重置、ACP/可注入运行时工厂的 backend、provider 路由、owner-only RPC、configEditor 保存/删除/并发写不丢失、元数据刷新、probe 超时/取消、`storageDomain` 会话绑定与指令 ID 校验、过期绑定清理/缺失告警、图片读取、只读 skills/Goal 桥（scope/cwd/host、`modelInvocable`、`excludedSkills`、`usable()` 主机亲和、`goal_get`）、`secretEnv` 凭据引用校验与逐次解析、桥懒启动/缓存/释放/销毁生命周期。
- `dsh-agent-deveco`：DevEco 默认定义贡献及通过 catalog 激活四个 provider 路由，不启动真实 CLI。
- `dsh-agent-mode`：客户端 bundle 语法、slot/settings 注册、catalog 派生逻辑、catalog store、草稿保留、环境变量/shell/工具桥表单、locale 键 parity、错误映射和 face 服务委托。
- `dsh-agents-bundle`：bundle 清单、patch、发布组合（`core` / `agent-deveco` 子 bundle）、开发 split 模式、项目元数据门禁与 staged 依赖闭包校验。

本地主线分支 `main`（版本 `0.2.0-alpha.2`；领先 `origin/main` 9 个提交，待推送）：**169 个测试通过**（发布基线 `0.2.0-alpha.1` 为 155；新增 R1 评测/采集/元数据/依赖闭包/外部权限前提等回归）。本地 `main` 已从旧 v0.1.7 快进到当前 R1 alpha.2 开发线，原开发分支 `r1/alpha-2` 快进合入后删除；远端 `origin/main` 仍在 v0.1.7。另运行 metadata 门禁、1 个兼容探针与常驻能力冒烟脚本；完整数字以 `node scripts/workspace.mjs verify` 为准。七审 Q1–Q15 与八审 P0 的修复和仍存限制见 `docs/multi-model-review.md` 七审处置记录与 `docs/execution-record-review-p0.md`。

## 本地安装到 DSH

源码里的内部依赖是 `workspace:*`，直接拿 `packages/agents-bundle` 目录给 DSH 的插件管理器安装会因为 pnpm 无法解析 workspace 包而失败。先构建一个本地安装版：

```sh
node scripts/workspace.mjs build
node scripts/stage-local-bundle.mjs
```

默认（release）只生成一个可安装包：

```text
<本仓库目录>\dist\local\dsh-agents-bundle
```

这个顶层 bundle 通过 `subbundles.json` 和各自的 `bundle.json` / `cordis.patch.yml` 明确分成 `core` 与 `agent-deveco` 两个子 bundle。顶层 `package.json` 的 `dsh.bundle.patch` 是 patch 数组，按顺序引用两个子 bundle 的 patch。

开发时需要独立调试，可用 split 模式生成两个可安装包：

```sh
node scripts/workspace.mjs build
node scripts/stage-local-bundle.mjs --split
```

- `dist/local/dsh-agents-bundle`：核心开发 bundle，不含 DevEco；
- `dist/local/dsh-agent-deveco-bundle`：独立 DevEco 开发 bundle。

staging 会把内部包和 ACP SDK 放进每个 bundle 自己的 `vendor/` / `node_modules/`，因为 DSH 本地目录安装使用 `link:`，不会安装被链接包自身的依赖。不要在安装后删除 `node_modules/`。在 DSH 打开 **Plugins → Add plugin** 添加 release 的 `dsh-agents-bundle` 目录。

如果之前安装过单独的 `dsh-agent-deveco-bundle`，请先移除或禁用它，再添加合并后的 `dsh-agents-bundle`，避免出现重复的 `agent-deveco` 行。安装或切换 bundle 后都建议完整退出并重启 DSH，尤其新增 Host 行/包依赖时不能只刷新页面。

安装 release bundle 并重启后：

- Plugins 中只有 **DSH Agents** 一个插件卡片；子 bundle 分界在文件和 manifest 中，Plugins 不显示子 bundle 分组，也不会出现第二个卡片；
- composer 出现通用 Agent / Mode / Model chip，Settings 出现 **Agents** 页面；
- Settings → Agents 出现 **DevEco Code**，来自 `agent-deveco` 子 bundle；
- DSH 模型选择器里出现 `deveco-plan` / `deveco-build` / `deveco-ask` / `deveco-goal` 四个 provider 组；模型来自 ACP Agent 自己的模型列表，首次读取模型列表时会启动一次只读探测会话，读不到时用 `Current <Agent> model` 兜底。
- Settings → Agents 顶部出现“开始使用”引导：Host 就绪后，在任一 Agent 上点击 **Test connection**，再用“新建会话”按钮打开新会话，选择 Agent、Mode、Model 并发送第一条消息，即完成初始化。

子 bundle 边界只在构建组合、清单和 patch 层生效：合并后的 release 不允许单独安装、卸载或启停某个子 bundle；需要变化时重新构建 release bundle。

> 如果升级时只重新加载了客户端而 DSH 进程没有重启，Settings Agents 会提示 Host 尚未加载并要求完整退出重启 DSH（底层可能仍是 `HTTP 405`）。请完整退出并重启 DSH。

### 发布组合与子 bundle 分界

release staging 只输出一个顶层 `dsh-agents-bundle`，内部结构为：

```text
dsh-agents-bundle/
  package.json          # dsh.bundle.patch: ["./subbundles/core/cordis.patch.yml", "./subbundles/agent-deveco/cordis.patch.yml"]
  subbundles.json       # 子 bundle 索引：id、名称、版本、manifest、patch、所属包
  subbundles/
    core/
      bundle.json       # id、版本、源码 bundle、patch、所属包
      cordis.patch.yml  # runtime / catalog / Agent UI 行
    agent-deveco/
      bundle.json
      cordis.patch.yml  # agent-deveco 行
  vendor/
  node_modules/
```

`subbundles.json` 和 `bundle.json` 是本项目的组合清单，DSH 本身只读取顶层 `dsh.bundle.patch` 数组并按顺序应用各 patch。子 bundle 的源码仍是独立 bundle，可以在开发期单独构建、安装和测试（`--split`）；默认 release 构建把它们合并为一个 DSH bundle。

从旧版临时桥升级后，旧的 provider `deveco` 不再注册；用旧桥创建的实验会话需要重新选择 `deveco-*` 路由或新建会话。DSH Native 的原生会话、预设和模型不受影响。

composer 右侧会出现三个原生风格的 chip，并**可逆地覆盖**系统原来的 preset/model 单元：

- **Agent**：DSH Native、已种入本地定义的 Agent 包默认值（release 中为 DevEco Code），以及在 Settings → Agents 本地添加的 ACP Agent；位于 `conversation.input.right`，靠右对齐；
- **Mode**：DSH Native 使用 DSH presets，外部 Agent 使用该 Agent catalog 中的模式（DevEco 为 Plan / Build / Ask / Goal）；
- **Model**：DSH Native 显示原生 provider 模型；外部 Agent 显示当前模式对应的 provider 模型。

Model 菜单按 Provider 分组；外部 Agent 的模型如果 id 带 `provider/model` 前缀，会归到该 provider 下，和 DSH 原生模型菜单一致。列表行和当前模型标签会去掉 `provider/` 前缀，Provider 只由分组标题表达。Agent/Mode/Provider 的归属全部来自 `dsh-agent-catalog` 的 catalog 元数据，不解析 provider 名称前缀。

Settings → **Agents** 是 v0.1.1 引入、v0.1.3 增强的管理页：**不显示内置/外部分类，也没有启用开关**。Agent 包提供的默认定义（例如 DevEco Code）会在首次加载时种入本地定义表，之后和手动添加的 Agent 完全同权，均可直接编辑、删除，定义保存在当前 profile 的 `customAgents` / `seededDefaults` 配置中。行级 **Reset to default / 恢复默认** 可把已修改的包默认 Agent 原位恢复；工具栏的 **Restore package defaults / 恢复包默认 Agent** 可重新添加被删除的包默认 Agent，不覆盖仍存在的 Agent。

### 初始化与编辑体验

- **开始使用引导**：Settings → Agents 顶部的四步引导显示 Host 连接、可用 Agent、连接测试状态和“新建会话”入口；可收起并用“快速开始”重新打开。Host 尚未加载时显示完整重启 DSH 的提示。
- **Test connection**：所有 Agent 行和编辑表单都能测试连接；探测带超时、取消和可重试错误。Host 配置 `probeTimeoutMs` 默认 `30000` 毫秒。
- **包默认定义与恢复**：`registerTemplate` 的 Agent 默认定义只种入一次；`seededDefaults` 记录已经处理过的 id。种入后所有 Agent 都在 `customAgents` 中，可编辑、删除；删除后即使包仍安装也不会自动重新出现。行级 Reset 覆盖已修改项，工具栏 Restore 补充缺失项。
- **启动环境**：编辑表单可增删改非敏感环境变量（每行 `NAME=value`），并选择系统 shell 模式（自动/开启/关闭）；Test connection 与保存使用同一份启动配置。修改启动配置会重置发现模式，保存前会确认会话可能中断。
- **会话恢复**：`dsh-runtime-llm` 把 DSH session → 外部 runtime session 的绑定保存到 storageDomain；Host 重启、runtime 重建或 `session/close` 后，下一次提示会尝试恢复。DevEco Code 实测支持 `session/resume`（优先，不重放历史）和 `session/load` 回退。
- **图片输入**：在 DSH 中附加的保留图片会随最新用户消息进入 DevEco；文本与图片保持原顺序。图片仅在有 `resolveImage` 时声明为支持输入，ACP Agent 不支持图片时替换为可读占位文本。文件附件仍按 DSH 的文本句柄路径转发。
- **DSH 用户全局指令上下文**：DSH 的 `agent-instructions` 上下文只把用户全局链（例如 `$DSH_HOME/AGENTS.md`、`.agents/AGENTS.md`）作为提示前缀转发；项目级 `AGENTS.md`/`CLAUDE.md` 交由 DevEco 原生读取，避免双份注入。新增或更新后的用户全局指令在下一条提示转发；恢复后的运行时重放一次当前用户全局上下文；产生任何 Agent 活动前就出错的轮次会在下一条提示重试这些上下文。
- **元数据编辑**：修改 name、description、defaultModeId 不重启 runtime/不关闭 ACP 会话，并刷新 Provider/Model 显示名；修改启动命令、参数、cwd、env/shell、模式、上下文等运行字段才会重建，保存前会确认会话可能中断。

两个覆盖注册都使用比系统控件更低的 priority；插件卸载或禁用后，系统原来的 preset/model 控件恢复。Agent 在第一轮后固定；DSH Native 的 Mode/Preset 随之固定，外部 Agent 的 ACP Mode 仍可切换。

新对话界面的 hero Preset 入口、会话头部的 preset 标签（例如“标准模式”）也都会用 priority `-1` 的空覆盖隐藏，避免和 composer 里的 Agent/Mode 控件重复；插件卸载后恢复。模型菜单内部滚动不会再触发“点击外部关闭”，长模型列表可以正常滑动。

不可选择的 chip 不再使用变暗字体和向下箭头，而是显示为普通颜色的静态块。

同一会话内切换 Agent/Mode 时，会优先沿用目标 Agent 上次的模型和思考档位；如果目标模型不支持该档位，则使用目标模型默认档位。新会话仍使用 DSH 当前默认模型，不改全局默认设置。发送键前的控件会按实际剩余宽度**依次折叠为 icon-only：先 Model，再 Mode，最后 Agent**；每一步先测量，够用就停止，空间恢复时反向恢复文字。

新增或更新客户端模块后，如果刷新 DSH 页面仍看不到控件，请在 Plugins 里移除并重新添加本 bundle，然后刷新页面或重启 DSH。

如果刚新增了 bundle 依赖或内部插件包，而 Plugins 里的启用操作失败，请**完整退出并重新启动 DSH** 后再启用。DSH 在启动时构建 bundle 的模块解析表；在长时间运行的进程里热加新 bundle 行可能解析不到新包。

## DSH 集成效果（LLM provider bridge）

Agent 运行时和 provider 路由现在由通用核心 `dsh-agent-catalog` 负责；`dsh-agent-deveco` 只贡献 DevEco Code 的默认 Agent 定义：

1. Agent 包提供的默认定义或本地定义通过 `AgentDefinition` 描述 id、名称、协议、命令、模式、provider id 和上下文设置；默认定义种入后成为普通本地定义；
2. ACP backend（`dsh-agent-catalog` 内置）探测 `availableModes`、模型列表和思考档位，并把每个模式映射成一个 DSH provider 路由；
3. 每个 Agent 以 `dsh-agent-runtime` 注册一个共享 runtime，再由 `dsh-runtime-llm` 生成 adapter；同一 Agent 的各模式路由共享同一张 DSH session → ACP session 映射，切换模式调用 `session/set_mode`，切换模型调用 `session/set_config_option`；
4. 所有 Agent 通过 Settings RPC 保存到 profile 的 `customAgents` 配置；模板默认只种入一次，`seededDefaults` 记录已处理的 id；catalog 按运行相关字段 diff 增量重建受影响的 Agent，未变化的 Agent 保持会话；
5. `dsh-agent-catalog` 通过 `ctx.storageDomain` 打开插件自有 domain（`dsh_agents_sessions`），持久化 DSH session → `{runtimeId, runtimeSessionId, cwd, launch fingerprint}`；adapter 在新的 runtime 上读取绑定并调用 `runtime.resumeSession()`，外部会话支持 `session/resume`/`session/load` 时才保存绑定；
6. DSH 保留的图片块由 `AgentRuntimeLlmAdapter` 通过 `resolveImage` 回调（catalog 使用 `ctx.attachments.readImage`）解析为 base64 prompt parts；`AcpAgentRuntime` 在 `promptCapabilities.image` 为真时发送 ACP `image` content block，否则发送文本占位。DSH 侧文件附件仍由运行时的文件投影转换为文本句柄；
7. adapter 还会把 DSH `agent-instructions` 的用户全局段按未见 id 转发给外部会话，项目级指令段不入转发（DevEco 原生加载）；没有结构化 `changes` 归属的 `form: 'instructions'` 消息按原样转发。图片/上下文的解析与组合都在请求路径内完成，不写 Agent 配置；
8. 发布包中的 `agent-deveco` 子 bundle 保留原来的 `deveco-plan` / `deveco-build` / `deveco-ask` / `deveco-goal` provider id，旧会话在下一次选择模型后继续可用。

在 DSH 的模型选择器中选中 `deveco-plan` 等路由后，DSH 的 Agent loop 仍是会话日志和 UI 的所有者；每次模型请求时，adapter 把**最新一条直接用户消息（含保留图片）**和**尚未转发的 DSH 用户全局指令上下文**发给同一个外部 DevEco ACP 会话，并把 ACP 的文本/思考事件翻译成 DSH 的流式块。DSH 的审批服务会接到 ACP 的 `session/request_permission`（无审批服务或失败时按拒绝处理）；DSH session 销毁时会释放对应的 ACP 会话，但持久化绑定保留，以便后续恢复。ACP 会话恢复依赖 Agent 对 `session/resume` 或 `session/load` 的支持；明确失效的绑定会返回一次可读错误并清理，下次提示新建外部会话。

子代理方面，DSH 现有的 `subagent` 工具仍然可以按 provider/model 选择：DSH Standard 根会话可以在 Host 允许路由的前提下调用 `provider="deveco-plan", model="<模型>"` 来创建 DevEco Plan 子代理。本地 Agent 的 provider id 也通过同一机制注册；Host 的 `/model-selection-settings` 需要允许相应路由。DSH Agent Preset 仍通过现有 `agentPreset`/`allowedAgentPresets` 机制单独控制。

外部运行时拥有自己的上下文管理，DSH 不转发历史；adapter 默认向 DSH 声明 1,000,000 token 的上下文容量（定义中的 `modelContextWindow` 可覆盖），避免 DSH 在切换模式路由时尝试压缩它并没有发送给外部 Agent 的历史。这个值不代表 Agent 模型的实际上下文窗口。

`dsh-agent-mode` 是通用客户端包：它通过 Host catalog 的 `/dsh-agents` 自定义 RPC（使用 `ctx.connection`）读取 Agent/Mode 数据，通过 `remote.agentPresets` 和 `ctx.modelDirectories` 完成选择，并注册 `settings.section` id `agents` 的 Settings 页面。它不包含 DevEco 专用字符串或 provider 前缀判断；DevEco 在发布包中由 `agent-deveco` 子 bundle 提供为普通 Agent 定义。

### 可逆性

- 所有新增项都是插件注册项：插件卸载/禁用时，`dsh-agent-catalog` 的 `ctx.effect` 清理会移除所有已激活 Agent 的 provider 路由和运行时注册，关闭 adapter 创建的 ACP 会话，并终止对应子进程；在设置页修改或删除单个 Agent 只重建该 Agent。
- `dsh-agent-mode` 通过 `ctx.slots.inject` 覆盖 composer 的 preset/model 两个 unit，并注册 Settings 的 Agents 页面；插件禁用时注册和组件卸载，系统原生控件恢复，不修改 DSH 文件或 profile。
- 插件不修改 DSH 核心文件、不覆盖任何内置预设、不改变默认模型或原生 provider。测试用一个预先注册的 `native` provider 作哨兵，插件卸载后它仍然存在且其他 provider 没有被移除。
- 图片读取与用户全局指令转发只存在于每次外部会话请求的内存路径：不修改 DSH profile、`customAgents` 或 DevEco/OpenCode 的配置，不安装 MCP 服务器或修改全局 Agent 设置。插件卸载/禁用后外部会话和子进程关闭，Agent 能力与 DSH 原生控件恢复原样。
- 模型列表探测和 Settings 的“Test connection”产生的临时 ACP 会话会立即关闭；探测失败只保留兜底模型或显示错误，不影响 DSH Native。
- 卸载后的影响只限于：曾经选择 `deveco-*` 路由的会话会因路由不存在而在下一轮报错，需要重新选择原生模型或重新安装插件。这不会影响 DSH 原生会话、原生预设或其他插件。

当前限制：

- Agent 目前只支持 ACP 协议；Settings 支持非敏感环境变量、`secretEnv` 凭据引用（`NAME=REF`，引用名存入配置，实际值由 DSH `ctx.credentials` 每次启动/重连解析，失败 fail-closed）和系统 shell 开关；仍不支持图标编辑。密钥不要写入 `launch.env`；没有 credentials 服务时带凭据引用的启动/探测会报可读错误，且不会启动进程。
- 发布包固定组合 `core` 和 `agent-deveco` 两个子 bundle；子 bundle 不能单独安装/卸载或启停。DevEco Code 的默认 Agent 定义首次加载时种入本地定义表，之后可直接在 Settings 编辑或删除；删除后不会因为 `agent-deveco` 仍安装而自动恢复，需要通过工具栏的 **Restore package defaults / 恢复包默认 Agent** 恢复缺失项；已修改的默认 Agent 用行级 **Reset to default** 原位恢复。
- 会话恢复需要 DSH 的 storageDomain 服务；缺失时退回进程内映射，重启后新建外部会话。ACP Agent 不支持 `session/resume`/`session/load` 时不持久化绑定。`agents` 服务可用时，`load` 会惰性清理已删除 DSH 会话的绑定；`agents` 服务不可用时保守保留。resume 非明确失败时，如果 runtime 支持 `session/list`，会核对保存的外部 session：确认不存在才清理绑定，列表失败/不可用则保留重试；该过程不会新建或修改外部会话。
- 指令上下文去重 ID 持久化在绑定中（最多 128 条，无 id 时使用内容摘要）；执行 `load` 时同步带回。旧版绑定无该字段时首次恢复仍会重放当前用户全局指令一次以平滑升级。
- 修改启动相关字段或删除一个已激活的 Agent 会关闭该 Agent 的现有 ACP 会话（保存/删除前会确认）；只修改名称、描述、默认模式不会关闭会话，未修改的 Agent 不受影响。
- 只转发最新直接用户消息（文本 + 保留图片）和 DSH `agent-instructions` 的用户全局指令段；项目级指令由 DevEco 原生加载，不重复转发。不会把完整 DSH system prompt、工具定义、历史对话或工具结果发送给 DevEco Code。DSH 文件附件以只读路径文本句柄传递，图片以 ACP image 内容块传递；只有显式启用只读桥时，DSH skills 的名称/描述/正文（`skills` 或 `context` 模式）及当前 Goal（仅 `context` 模式）才会通过会话级桥提供给外部 Agent，这些内容将进入该 Agent 的模型上下文（包括其云端模型）。
- 无 DSH attachments 服务时，catalog 不再向 adapter 注入 `resolveImage`，图片输入模态退回纯文本；文本-only 的 ACP Agent 仍会收到可读图片占位（模型模态声明并不针对每个 Agent 精确收紧）。
- ACP 权限桥按 fail closed 语义：DSH `allowed-once` 只映射 ACP `allow_once`，不升级为 `allow_always`；未知 `optionId` 不回答，ACP 事件没有任何拒绝选项时取消该轮（`RUNTIME_PERMISSION_UNAVAILABLE`）。DSH 暂不支持持久“总是允许”，外部 `toolCallId` 也暂不传到 DSH `ApprovalRequest`（工具卡投影尚未实现）。
- 通用 DSH 写入/执行工具、Goal 修改、子代理/团队桥尚未实现；当前只提供默认关闭的只读 capability bridge（skills adapter + 可选 `goal_get`），DevEco 在 `context` 模式下可读取当前 Goal，但不能修改 Goal、调用其他 DSH 工具或代理/团队；完整 DSH system prompt 也未注入，避免引用 DevEco 无法调用的工具。
- skills 可见性对齐当前 DSH consumer：默认遵循 `modelInvocable`、`scope/cwd/host`、`excludedSkills`（已加载 consumer 的并集，fail-closed）及 `usable()` 的主机资源亲和限制；不桥接 skill 的相对资源文件。MCP 工具调用本身不触发 ACP `session/request_permission`，因此桥只允许只读工具并由宿主侧约束；外部 Agent 自己运行的工具仍由其自身的权限模式/配置决定，不受 DSH 沙箱自动约束。
- DevEco Code 内部工具调用不会变成 DSH 工具调用，也不会显示为 DSH 工具卡；DSH 侧只看到文本/思考内容。
- DSH 的辅助模型请求（会话标题、压缩、审查等）会以 `RUNTIME_AUXILIARY_CALL` 拒绝，需要另配原生 provider。
- 从其他 provider 切到 DevEco Code 不会交接历史；切换回来也由 DevEco 自己的会话状态决定。
- Agent UI 是**可逆 slot 覆盖**，不是 DSH 原生组件的内部扩展；DSH 升级后如果这些 unit 或 slot 名称变化，需要重新适配。新会话 hero 的 Preset 被隐藏而不是复用。自绘 Model 菜单模仿原生两级格式：触发按钮显示模型和当前推理档位，根菜单有 Model / Effort 两行，分别进入模型列表和档位列表；ACP `thought_level`/`effort` 映射到 DSH reasoning。没有复刻原生搜索，`/model` 仍是原生入口。Agent 锁定目前只作用在 UI 上，其他模型选择入口仍可绕过。Settings 页面已本地化 zh/en，但旧 composer 文案仍有英文。
- 子代理使用 `deveco-*` provider/model 路由时会各自得到独立的 DevEco ACP 会话；但 DevEco 内部还无法调用 DSH 的任务板/团队工具，Agent Teams 的工具桥仍未实现。
- 模型列表依赖 DevEco ACP 的 `configOptions.model`；如果真实登录环境下它返回空，只有 `Current DevEco Code model`，暂时不能自由选择 DevEco 自己的模型。
- v0.1.7 是单 Agent 能力收束点：后续 v0.1.8 只做 a11y/i18n、错误提示、完整 CI、真实 GUI/多模型/权限回归与文档冻结；原生工具卡/审批投影/真实 fork/handoff 属于 v0.2 深层 native seam，见 [ADR](../../docs/design/v0.2-native-integration.md)。

## DevEco 冒烟测试（手工）

自动化测试不会启动真实 CLI。可在装有 DevEco Code 并已登录的机器上运行：

```sh
node scripts/smoke-deveco.mjs
```

默认执行 `deveco acp`，打开一个会话并发送“只回复：连接成功”。可用环境变量覆盖：

| 变量 | 默认 | 说明 |
|---|---|---|
| `DEVECO_CMD` | `deveco` | CLI 可执行文件或 shim |
| `DEVECO_ARGS` | `acp` | 参数，空格分隔 |
| `DEVECO_CWD` | 当前目录 | 会话工作目录 |
| `DEVECO_PROMPT` | `只回复：连接成功` | 测试提示词 |

该脚本会把 ACP 事件逐条打印出来，便于确认协议握手、模型/模式、权限和会话恢复哪些可用。

### 已做的 ACP 探测

本机 DevEco Code 版本为 `0.3.0-stable`，`deveco acp` 命令存在。沙箱内的 Node 子进程会被 `spawn EPERM` 阻止，因此真实 CLI 探测通过获得授权的进程完成：

- `initialize`：`protocolVersion: 1`，`agentInfo.version: 0.3.0-stable`，`agentCapabilities.loadSession: true`，`sessionCapabilities` 含 `close`/`fork`/`list`/`resume`，`mcpCapabilities http/sse`，认证方法 `opencode-login`。
- `session/new` 返回 `sessionId`；模式包含 `build`/`ask`/`goal`/`plan`；`configOptions` 含 `model`、`effort`、`mode`。真实登录环境中的模型列表可正常发现。
- v0.1.3 在 `session/prompt` 后调用 `session/close` 并关闭 CLI 进程；新的 CLI 进程调用 `session/resume` 成功，后续提示仍能记起上一轮内容。
- 同版本的 `runtime-acp` + `runtime-llm` 端到端探测：第一条提示建立绑定并记住暗号；结束 runtime 后通过持久化绑定重新 resume，第二条提示正确回复暗号。
- 进程内自动化测试覆盖 `session/resume` 优先、`session/load` 回退、不支持时拒绝，以及适配器的绑定保存/恢复/失效清理。
- v0.1.4 通过 `AgentRuntimeLlmAdapter` + `AcpAgentRuntime` 对真实 DevEco CLI 探测：发送 32×32 纯红 PNG 附件，模型回复“红色”；随后发送 DSH `form: 'instructions'` 上下文消息，模型按上下文回复代号 `DSH-CTX-51`。
- H1 去重核验：不发送任何 DSH 指令上下文，仅在临时 cwd 放置 `AGENTS.md` 时，真实 DevEco 原生加载并回复 `NATIVE-7421`；因此 v0.1.4 修正为只转发 DSH 用户全局指令段，项目级指令留给 DevEco 原生加载。
- 自动化测试覆盖 `RuntimePromptInput.parts` 的 ACP 图片块/文本回退、图片 resolver 与 `inputModalities: ['text','image']`、用户全局指令“首次发送、重复不发送、更新后只发新增”、项目级指令不转发、预输出失败后重试；并覆盖无 attachments 服务时不注入 resolver 与 locale 键 parity。
- v0.1.5 真实 DevEco 端到端 probe：经 `AgentRuntimeLlmAdapter` + `AcpAgentRuntime` 传入新建的 skills MCP 桥，DevEco 调用 `dsh_skills_list` 与 `dsh_skills_load` 并输出 `RUNTIME-BRIDGE-OK`；独立探测同时确认 stdio 与 HTTP MCP、以及 `session/resume` 重新传入 `mcpServers` 后工具仍可用。
- v0.1.5 复审后新增负路径测试：ACP prompt 级错误后后续轮继续可用、提前中止轮不污染下一轮、连接关闭后自动重连并 resume、`mcpCapabilities` 不含 http/sse 时过滤对应 server、并发保存不丢 Agent 定义、skills 快照不完整告警、截断/关闭/鉴权/配置写串行化；全部 85 个测试通过。
- v0.1.6：`compat:probe` 在真实 DSH `0.3.0-rc.3`（通过应用内置 Node）下核验开发依赖版本、核心 API、`dsh-tool-skill` 的 `excludedSkills`/`allowHostSwitch`/snapshot 约定与技能名校验；普通 Node 下可核验开发包/ACP SDK 契约。`smoke:capabilities` 通过真实 ACP SDK 的进程内 Agent 与真桥跑通技能列表/加载、图片输入、连接关闭后的自动重连/resume 并重新附桥。自动化测试基线 **101**；尚未逐项跑真实登录环境的 GUI。
- v0.1.7：新增 `context` 桥（skills + 只读 `goal_get`）、`secretEnv` 凭据引用与每次 spawn 的 `envProvider`、ACP `session/list` 分页与运行时契约、resume 缺失核对、`createAcpAgentBackend` 可注入工厂与桥生命周期路径测试；`compat:probe` 增加运行时 `dsh-credentials`/`dsh-goal` 契约特征检查，`smoke:capabilities` 扩展到 `goal_get`。五审/六审后新增 W1 取消/spawn 竞态、W2 畸形/截断列表、W3 三处取消错误码、S1 大小写 env 冲突、指纹键序、Goal 截断等负路径测试；测试基线 **116**。真实 DevEco `session/list` 实例级探测仍待人工/授权探针确认。

## 后续方向（Fork）

- **战略主线已切换。** 后续路线以 [受管委托运行时设计](../../docs/design/governed-delegation.md)为技术展开，以 [路线图](../../docs/roadmap.md)的 R0–R3 与 Go/No-Go 条件为推进和止损依据。优先证明“DSH 主 Agent 显式委托一个外部 Agent、隔离执行、收回证据并验收”的闭环，而不是继续扩张 provider、原生团队或协议广度。
- **v0.1.8 仅作为 v0.1.7 基线的收尾/稳定工作。** 已登记的 a11y/i18n、真实 GUI/权限回归、V29 迭代器边界、完整 CI 与清洁卸载等按维护价值处理；只修缺陷，不把封版当作新路线的必经里程碑，也不自动进入 v0.2 的旧计划。
- **旧展望不再自动续期。** 原 README 中继续追加第二个 Agent 包、完整原生团队/工具卡投影、历史交接、更多模型偏好或通用发布分发等条目，已由新 [路线图](../../docs/roadmap.md)重新排序或暂缓。任何写/执行能力仍需满足逐调用审批、持久审计、幂等/并发与恢复边界；只读桥不因此升级为无约束写桥。
- **历史实现细节仍可查阅。** v0.1.3–v0.1.7 能力、证据和未完成审查项保留在本文后续章节与 [文档索引](../../docs/README.md)列出的记录中；它们证明基线是什么，不构成新路线的交付承诺。

## License

MIT。见 [LICENSE](../../LICENSE)。
