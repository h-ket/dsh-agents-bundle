# DSH Agents v0.1.7 历史验收清单（内部检查点）

> **Fork 后状态（更新至 2026-12-23）：仅适用于 v0.1.7 内部检查点的历史验收。** v0.1.7 不是稳定发布；当前版本为 `0.2.0-alpha.2` 实验性开发检查点。新主线及阶段门槛见[方向基线](direction.md)、[路线图](roadmap.md)、[R1 路由设计](design/workflow-routing.md)与[七审处置记录](multi-model-review.md)。本清单中的命令、测试基线、能力声明与开放项仅用于核对 v0.1.7，不代表新路线/alpha 当前版本验收。

当前安装包：内部检查点 `dist/local/dsh-agents-bundle`（`0.1.7`），顶层 patch 由 `subbundles/core` 和 `subbundles/agent-deveco` 组成。开发期可用 `--split` 生成独立 bundle。v0.1.x 不作为正式发布版本。

本版本是“单 Agent 能力收束版”：只读上下文桥增加当前 Goal，配置增加基于 DSH `ctx.credentials` 的密钥环境引用，ACP 增加可选 `session/list` 核对与 `acp-backend` 生命周期测试；不开放 Goal 修改、通用 DSH 工具执行/写操作、原生工具卡或多 Agent 蜂巢。之后 v0.1.8 只做单 Agent 封版、体验清理与真实验收。

## 自动化基线

- [ ] 运行 `node scripts/workspace.mjs verify`，当前基线为 **116 个测试通过**，且兼容探针通过（`compat:probe` 已包含在 verify 中）。
- [ ] 运行 `node scripts/compat-probe.mjs`：开发依赖应为 DSH `0.3.0-rc.3`、ACP SDK `2.15.0`+、Cordis 4.2.x、Schemastery 3.20.x、zod 4.x；如设置可读的 `DSH_INSTALL_DIR`（例如用应用内置 Node 执行），确认运行中 DSH 版本与 `dsh-tool-skill`、`dsh-credentials`、`dsh-goal` 契约特征一致。
- [ ] 运行 `node scripts/smoke-capabilities.mjs`，确认输出 `Capability smoke: OK`：skills 列表/加载、只读 `goal_get`、图片输入、连接关闭后自动重连/resume 并重新携带桥均通过。
- [ ] 运行 `node scripts/stage-local-bundle.mjs`，确认 `dist/local` 只有一个 `dsh-agents-bundle`，且存在 `subbundles.json`、`subbundles/core/bundle.json`、`subbundles/agent-deveco/bundle.json` 与对应 patch 文件。
- [ ] 运行 `node scripts/stage-local-bundle.mjs --split` 时，才生成独立的 `dsh-agents-bundle` 和 `dsh-agent-deveco-bundle`；验收结束后重新运行默认 release staging。
- [ ] 自动化不启动真实 DevEco CLI；真实会话、GUI 和审批仍需要在 DSH 里手工验收。

## v0.1.7 新增验收

- [ ] **上下文桥模式**：Agent 编辑表单“DSH 工具桥”出现 `关闭 / Skills（只读 MCP）/ Skills + Goal（只读 MCP）`；保存 `context` 后视图/指纹保留，重建 runtime；`skills` 仍只列 `skills_list`/`skills_load`，`context` 额外列 `goal_get`（全部 `readOnlyHint: true`，无写入工具）。
- [ ] **Goal 只读行为**：有当前 Goal 时 `dsh_goal_get` 返回 objective、phase、revision、activation、rounds、阻塞原因/时间等，且不修改 Goal；无 Goal 返回 “No current DSH goal”；`goals` 服务不可用/会话已释放返回受控错误。自动化含真实 ACP/HTTP 冒烟。
- [ ] **凭据引用（secretEnv）**：在 Agent 表单配置 `API_TOKEN=MY_REF`，确认 profile/AgentView/RPC 仅出现引用名；在 DSH credentials 中配置 `MY_REF` 后启动/探测成功，且外部进程拿到值；轮换 `MY_REF` 后重连/下一次 spawn 使用新值。清除/未配置引用应 fail-closed 并报可读错误，不把空值当密钥，错误文本不含 secret。
- [ ] **凭据校验**：无效凭据引用名/环境变量名被拒绝；`secretEnv` 与明文 `env` 同名被拒绝；增减/修改引用会重建 runtime（fingerprint 含引用名），密钥值不进入 fingerprint/配置/AgentView。
- [ ] **安全回归**：Agent 表单中明文 env 提示不得填写密钥；`secretEnv` 仅写 `NAME=REF`；外部 Agent 自己读取其他凭据不在此机制范围，文档已说明。
- [ ] **`session/list`**：仅当 ACP Agent 声明 `sessionCapabilities.list` 时 `listSessions` 可用；请求传递 cwd、游标分页正确，未声明/不支持返回 `CAPABILITY_UNSUPPORTED`；不创建/修改/删除外部会话。
- [ ] **恢复核对**：绑定恢复非明确失败且 runtime 提供 `session/list` 时，列表确认 session 不存在才移除绑定并报 cleared；仍存在或列表调用失败时保留绑定重试。自动化覆盖；真实 DevEco 的 `session/list` 实际响应待授权探针/手工确认（当前仅初始化声明可核实）。
- [ ] **ACP backend 生命周期**：经 `createAcpAgentBackend(mockRuntimeFactory)` 的真实 activate/probe 路径验证桥只在首次 stream 懒启动、缓存、`releaseSession` 关闭、下一轮重开、`dispose` 全关；`context` 模式传递正确。真实 CLI 端到端仍属人工/后续验收。
- [ ] **未完成项**：v0.1.8 再做 a11y/i18n、菜单键盘焦点、V29 迭代器边界、完整 CI、真实 GUI/多模型/权限回归；v0.2 才是原生深度/多 Agent。v0.1.7 不宣称这些已完成。

## v0.1.6 新增验收（历史）

- [ ] **输入与释放竞态（自动化）**：并发同一 DSH session 的 stream，只创建一个外部会话，第二个得到 `RUNTIME_SESSION_BUSY`；初始化期间 release 会关闭已建 runtime 会话、清理绑定且下一轮可正常创建/解析新桥。
- [ ] **错误契约**：runtime/adapter 错误统一为 `RUNTIME_*`；权限 fallback 不会仅因存在 `reject_always` 就替用户选择持久拒绝（除非它是唯一选项）；仅有持久拒绝+允许时 fail-closed 中止该轮。
- [ ] **指令去重持久化（M1c）**：适配器/DSH 重启并恢复会话后，已转发过的 DSH 用户全局指令不重复注入；新增/更新的全局指令只发一次；`instructionIds` 超过 128 条时只保留最近集合。可在自动化测试与真实恢复会话中观察。
- [ ] **只读 capability bridge**：`tools/list` 只列只读工具（`annotations.readOnlyHint: true`）；尝试注册 `readOnly:false` 被拒绝；`skills_list`/`skills_load` 行为与 v0.1.5 兼容；未知工具返回 JSON-RPC `-32602`。
- [ ] **桥安全边界**：>1 MiB 请求被 413 拒绝；默认并发上限 8，超出返回 429；工具调用超时（即使后端忽略 signal）返回可读 timeout；`notifications/cancelled` 能中止在途调用；`ping`、坏 JSON/批量数组/错误 session header 有正确错误码；close 幂等且关闭后拒绝连接。
- [ ] **错误卫生**：后端抛出含内部细节的原始错误时，外部 Agent 只看到泛化失败文案；本地日志/`onError` 记录原因；受控已知错误（如技能服务不可用）显示稳定可读消息；不泄露内部 `dshSessionId`。
- [ ] **skills 可见性对齐**：配置 `dsh-tool-skill` 的 `excludedSkills`（可通过 profile/configEditor 的该插件条目）后，被排除技能既不在 `skills_list` 也不可 `skills_load`；关闭 `toolExecHosts.allowHostSwitch` 时，资源目录位于其他主机的技能不可见/不可加载，同 host directory、URL、无资源类型仍可见；`modelInvocable:false` 仍隐藏。
- [ ] **隐私提示**：启用工具桥前确认用户知道技能正文会进入外部 Agent 的模型上下文（含云端模型）；不启用时技能正文不流出。
- [ ] **并发配置写**：同时保存/重置/恢复多个 Agent 定义，无定义/种子状态丢失；provider 列表不可用时保存 fail-closed 并给出可读错误。
- [ ] **升级门禁**：`pnpm install` 后 lock 与 `pnpm-workspace.yaml` 无 rc.2 残留；`pnpm run compat:probe` 与 `pnpm run verify` 全绿。
- [ ] **v0.2 ADR 复核**：团队阅读 [design/v0.2-native-integration.md](design/v0.2-native-integration.md)，确认 v0.1.6 保持 provider seam、v0.2 时间盒预研的 Go/No-Go 条件；尚未开始深层 seam 实现。
- [ ] **未完成项不被误标**：V29 手工迭代器不消费的清理、a11y/i18n、完整 CI、真实 GUI/多模型回归仍为开放项；当前桥仍不允许写/执行工具。

## 安装与启动

- [ ] 如果之前装过独立的 `dsh-agent-deveco-bundle`，先在 Plugins 中移除或禁用它。
- [ ] 在 Plugins 里更新或重新添加 release 的 `dist/local/dsh-agents-bundle` 目录；完整退出并重启 DSH。
- [ ] Plugins 中只有 **DSH Agents** 一个插件卡片，没有独立 DevEco 插件卡片。
- [ ] 卡片下 `agent-runtime`、`agent-catalog`、`agent-mode`、`agent-deveco` 行均存在且处于活动状态。
- [ ] Plugins 不显示子 bundle 分组；子 bundle 分界只在 `subbundles.json`、`subbundles/<id>/bundle.json` 和 patch 文件中可见。
- [ ] 确认 Settings Agents 页不再出现 `transport failure ... HTTP 405`；若出现，先确认 DSH 进程确实在更新 bundle 后重启过。
- [ ] 客户端控制台没有 slot 注册、模块加载或 React 报错。
- [ ] 首次打开 DevEco Code 模型列表时，CLI 登录状态正常，没有卡死或 401 错误。
- [ ] Settings 导航里出现 **Agents** 页面，且没有重复的 Agent 管理入口。

## 初始化端到端流程

- [ ] 从“未安装/已移除本 bundle”开始，在 Plugins 添加 `dist/local/dsh-agents-bundle` 并启用。
- [ ] 完整退出并重启 DSH；进入 Settings → Agents 后不再直接出现原始 405 错误；若刻意只刷新客户端，页面应出现“Host 尚未加载，请完整退出并重启 DSH”的可操作提示。
- [ ] Settings → Agents 顶部显示“开始使用”引导，包含 Host、Agent、Test connection、开始使用四个步骤。
- [ ] 在 DevEco Code 行点击 **Test connection**，结果成功并显示模式/模型数量；引导的连接测试步骤变为完成。
- [ ] 点击引导中的 **New chat / 新建会话**（或侧边栏新建会话），在 composer 选择 DevEco Code、Mode、Model，发送一条消息并收到回复即完成初始化。
- [ ] 点击“收起引导”后再点击 **Quick start / 快速开始**，引导重新出现。
- [ ] 卸载/重新安装测试结束后，按默认 release staging 重新 stage，避免留下 split 模式的旧目录。

## UI 入口与格式

- [ ] composer 右侧出现 Agent / Mode / Model 三个 chip，顺序和靠右对齐正常。
- [ ] 左侧旧 Preset、右侧旧 Model 不重复出现；会话头部不出现“标准模式”。
- [ ] 新对话界面顶部原生 hero Preset 入口不出现。
- [ ] chip 样式、菜单表面、hover、圆角、字体和颜色与 DSH 原生控件基本一致。
- [ ] chip 不可选时是正常颜色的静态块：无下拉箭头、无 hover、不可点击。
- [ ] 菜单内部长列表可以滚动；外部点击和 Esc 的关闭行为正常。

## Agent / Mode 行为

- [ ] release 安装后，Agent chip 提供 `DSH`、`DevEco Code` 以及本地添加的 Agent。
- [ ] 新会话第一轮之前可以切换 Agent；第一轮之后 Agent 固定。
- [ ] Agent = DSH 时，Mode chip 列出 DSH presets；第一轮后固定。
- [ ] Agent = DevEco Code 时，Mode chip 列出 `Plan / Build / Ask / Goal`；第一轮之后仍可切换。
- [ ] 切换 DevEco Mode 保留同一个 ACP 会话，不新建或丢失上下文。
- [ ] 在 DevEco Code 下切换 Mode 后继续对话，不出现 `MODEL_SWITCH_COMPACTION_FAILED`。
- [ ] 切换到本地添加的 Agent 后，Mode chip 列出该 Agent 探测到的模式；切换后继续对话成功。

## Settings → Agents 管理页

- [ ] 列表包含由 `agent-deveco` 默认定义种入的 `DevEco Code` 和本地添加的 Agent；不显示 DSH Native。
- [ ] 页面没有“内置/自定义”分类标签，没有“已启用/已禁用”状态标签，也没有启用/禁用开关。
- [ ] 页面没有 `transport failure ... HTTP 405` 加载错误；刷新后仍能列出 Agent。
- [ ] 所有 Agent 行（包括 `DevEco Code`）都有 **Test connection**、**Edit** 和 **Remove** 按钮；没有只读行。只有已修改且存在包默认定义的 Agent 额外显示 **Reset to default**。
- [ ] 在 DevEco Code 行点击 Test connection，结果在行内显示；再次点击可以重新测试。
- [ ] 点击 DevEco Code 的 Edit，修改名称/描述并保存；Agent 菜单标签更新，原 provider id 保持稳定；行上出现 **Reset to default**。
- [ ] 点击 DevEco Code 的 **Reset to default** 并确认，名称/描述/模式恢复为包默认定义；Agent id 与 `deveco-*` provider id 保持稳定；已有会话可能中断的提示出现。
- [ ] 点击 DevEco Code 的 Remove 后该行及 provider 路由消失；完整重启 DSH 后不会因为 `agent-deveco` 子 bundle 仍安装而自动重新出现。
- [ ] 点击工具栏 **Restore package defaults / 恢复包默认 Agent**，DevEco Code 行重新出现且 provider 路由恢复；已有或已编辑的其他 Agent 保持不变。
- [ ] 已修改的 Agent 用行级 Reset 恢复；被删除的 Agent 用工具栏 Restore 恢复；Restore 不覆盖仍存在的 Agent。
- [ ] 点击 **Add agent**，填写名称、`deveco`、参数 `acp`，点击 **Test connection** 能显示发现到的模式/模型数量。
- [ ] 在编辑表单中填写环境变量（每行一个 `NAME=value`，支持空行/`#` 注释）并选择 shell 模式（自动/开启/关闭）；Test connection 使用该配置，保存后刷新与完整重启 DSH 后配置仍在。
- [ ] 环境变量行缺少 `=`、变量名为空/含空格或变量名重复时，表单显示校验错误且不会保存。
- [ ] 修改环境变量或 shell 模式会重置已发现模式；直接保存时自动重新探测，取消“会话可能中断”确认后不保存。
- [ ] 明文 env 表单提示不要填写密钥；密钥使用下方 `secretEnv` 凭据引用（`NAME=REF`）。
- [ ] 保存后本地 Agent 出现在 composer 的 Agent 菜单中，模型 provider 组也能看到。
- [ ] 关闭 Settings、刷新页面，本地 Agent 仍然存在；完整重启 DSH 后仍然存在。
- [ ] 编辑 Agent 的显示名称/描述并保存，Agent 菜单标签更新；保存时不弹出重启确认；有活动会话时 ACP 会话不中断。
- [ ] 只修改 Agent 的名称/描述/默认模式，不重建 runtime；修改命令、参数、cwd、环境变量、shell、模式或上下文时才弹出“会话可能中断”确认，取消后不保存。
- [ ] 删除本地 Agent 后，其 provider 路由、runtime 和 Agent 菜单入口消失。
- [ ] 测试一个无效命令时，页面显示错误，不崩溃，也不影响现有 Agent。
- [ ] 编辑表单的 Test connection 在测试中可取消/超时并显示可读错误；取消后表单恢复可编辑。
- [ ] 没有任何缺失的包默认 Agent 时再次 Restore package defaults，页面提示无需恢复且不改变现有 Agent。

## Model 与推理档位

- [ ] Model chip 触发按钮显示“模型名 · 当前档位”。
- [ ] 根菜单有 `Model` 和 `Effort` 两行，而不是把模型和档位平铺在一个长列表里。
- [ ] 点击 `Model` 进入按 Provider 分组的模型列表；点击 `Effort` 进入档位列表；Esc 从子菜单返回根菜单。
- [ ] 模型列表按 Provider 分组；模型行和当前模型标签去掉 `provider/` 前缀。
- [ ] DevEco Code 的 Model 列表只包含当前 DevEco mode 对应的 provider 模型。
- [ ] DSH Native 的 Model 列表包含原生 provider 模型。
- [ ] DSH 原生模型如果提供 reasoning 档位，Effort 菜单能切换并且档位标签更新。
- [ ] DevEco 模型如果 ACP 返回 `thought_level`/`effort` variants，Effort 菜单能切换；切换后新请求使用新档位。
- [ ] 没有推理档位的模型不出现 Effort 行；没有模型候选时使用 `Current <Agent> model` 兜底。
- [ ] 长模型列表能滚动，Provider 前缀、默认档位、选中勾均正确。

## 真实会话与长对话

- [ ] 分别新建 DSH 和 DevEco 会话，发送第一条消息并收到回复。
- [ ] 连续发送多条消息成功；第二条及后续不再进入持续失败/重试。
- [ ] 在 DevEco 会话里切换 Mode、Model、Effort 后继续对话成功。
- [ ] 等待 DevEco 原生长对话压缩是否发生（DevEco/OpenCode 的 `compaction.auto` 默认开启）；DSH 侧不应报模型切换压缩错误。
- [ ] 触发一次文件写入或命令权限请求，确认 DSH 审批面板出现，允许和拒绝都能返回，不挂起。
- [ ] 权限桥 fail closed：DSH 一次性允许只映射 ACP `allow_once`，不会升级为 `allow_always` 永久授权；未知 optionId 被拒绝；若 ACP 请求没有拒绝选项，轮次以 `RUNTIME_PERMISSION_UNAVAILABLE` 失败且不执行工具。
- [ ] DSH 会话标题如果退化，确认只是原生标题辅助调用被拒，不影响主线对话。
- [ ] 在 Host 允许 `deveco-*` 路由的前提下，测试父代理通过 `provider="deveco-plan"` + DevEco 模型启动子代理。

## DSH skills 只读 MCP 桥（v0.1.5）

- [ ] Settings → Agents 编辑任一 Agent：表单出现“DSH 工具桥”选择，默认“关闭”；保存后 `AgentView.toolBridge` 仅在选择“Skills（只读 MCP）”时出现。
- [ ] 为测试用 Agent 开启 Skills 桥并保存：确认重启提示出现、runtime 重建；未开启桥的其他 Agent 不受影响。
- [ ] 开启后打开新 DevEco 会话，让模型列出并加载一个可用的 DSH skill：DevEco 应调用 `dsh_skills_list` 与 `dsh_skills_load`，最终回复遵循 skill 正文规则。
- [ ] `skills_list` 只包含 `modelInvocable` 的 skill；用户专属/不可模型调用的 skill 不出现在列表，直接加载也应返回 isError。
- [ ] skill 查询沿用 DSH 会话的 cwd、执行主机 host 与 agent scope：项目技能可见，切换工作区后项目技能随之变化。
- [ ] 多会话隔离：两个同时活跃的 DSH/DevEco 会话各自拥有不同随机 token 的桥 endpoint；关闭会话/删除 Agent/禁用插件后对应 HTTP 监听关闭，没有残留端口或子进程。
- [ ] 会话恢复：DSH 完整重启并恢复包含 skills 桥的会话后，`mcpServers` 重新传入并能再次发现/加载 skill；桥端能处理重复 `initialize`。
- [ ] 关闭工具桥或修改 toolBridge 设置后保存：runtime 重建、旧桥关闭，新会话不再看到 DSH skills 工具。
- [ ] 探测/测试连接不启动 MCP 桥（仅在外部会话首次提示时按需启动）；未认证路径返回 404，`GET` 返回 405。
- [ ] 负路径：DevEco 返回一次 turn 级错误后同一会话下一条消息仍正常；消费方提前中止旧轮不会吞掉下一条消息；DevEco CLI 崩溃后下一条提示自动重连并恢复会话及 MCP 工具。
- [ ] 通用 ACP Agent 未声明 `mcpCapabilities.http/sse` 时，对应 MCP server 不随 `session/new`/`resume` 发送；stdio 仍可发送。
- [ ] 并发保存/重置/恢复 Agent 定义不会丢失任一写入；`configEditor` 回调从当前配置派生结果。
- [ ] `skills_list` 在 DSH skill 快照不完整时显示“discovery was incomplete”告警；桥文本截断不产生孤立代理对；staging 发现缺少/过期 build 时拒绝执行并提示先 build。

## 实质能力融合：图片与用户全局指令（v0.1.4）

- [ ] 在 DevEco Code 会话中用 DSH 附件入口附加一张内容明确的图片（例如纯色图），发送“这张图片是什么颜色？”；回复应基于图片内容，而不是占位文本或空提示。
- [ ] 发送“文本 + 图片”混合消息，确认图片和文字都到达 DevEco；只发送图片不附带文字也能收到针对图片的回复。
- [ ] 在包含图片的会话中完成一次完整重启/会话恢复，随后继续发送文本和新的图片；恢复后的会话仍能正常处理新图片（历史图片由外部 Agent 保留）。
- [ ] 附加一个普通文件并在提示中引用；DSH 文件以只读路径句柄文本传递给 DevEco，DevEco 能按句柄读取（当前不是 ACP 二进制文件内容块）。
- [ ] 在测试工作区准备项目级 `AGENTS.md`（或 `CLAUDE.md`）指令，例如“被问代号时只回复 `PROJECT-NATIVE-7421`”；DevEco Code 新会话应原生读取并遵循该指令（DSH 插件不转发该项目级段，避免重复）。
- [ ] 在测试用 DSH home 准备用户全局 `AGENTS.md` 指令，例如“被问全局代号时只回复 `DSH-GLOBAL-51`”；DevEco Code 新会话应遵循该用户全局指令，证明 DSH 用户全局链已转发。
- [ ] 同一 DSH/DevEco 会话连续多轮对话时，用户全局指令不会被每轮重复注入；若 DSH 产生新的用户全局 instructions 上下文消息，应在下一轮 DevEco 回复中生效；仅项目级指令变化时不应再作为 DSH 上下文重复转发。
- [ ] DSH 完整重启并恢复同一外部会话后，当前用户全局指令上下文允许重放一次以对齐状态；之后不得持续重复。若上一轮在产生任何 Agent 活动前出错，下一条提示应补发尚未确认送达的用户全局上下文。
- [ ] 确认图片读取与用户全局指令转发没有向 DSH profile、`customAgents`、DevEco/OpenCode 配置文件写入注入项。
- [ ] 验证 ACP Agent 不支持图片时（可用自动化测试或配置一个纯文本 ACP Agent）：图片部分变为可读占位文本，消息其余内容和轮次正常完成。

## 会话连续性（v0.1.3）

- [ ] 在 DevEco Code 会话中发送一条包含可回忆暗号的消息并收到回复（例如“记住暗号：蓝鲸，只回复已记住”）。
- [ ] 完整退出 DSH 并确认进程结束后重新启动 DSH；打开同一会话，追问暗号是什么，回复应体现上一轮 ACP 上下文，而不是空会话或新建外部会话。
- [ ] 会话恢复后继续切换 Mode、Model、Effort 并发送消息成功；不得出现恢复后的更新路由丢失或回复挂起。
- [ ] 插件重载或 Agent runtime 重建（不改变启动命令/参数/cwd/env/shell）后，同一 DSH 会话继续时也能恢复 ACP 会话。
- [ ] 修改 Agent 的启动配置（命令、参数、cwd、env 或 shell）后，旧 DSH 会话使用新配置建立新的外部会话，不复用旧启动配置的绑定；旧上下文不再保证可用。
- [ ] 若 DevEco 外部会话已不存在，继续旧 DSH 会话时应看到一次可读的恢复失败提示并清理失效绑定；再发送一条消息应建立新外部会话并成功。
- [ ] DSH 重启后重新发送消息期间没有残留重复的 DevEco ACP 进程；ACP 会话恢复后工具/权限流程仍正常（真实权限流程可另行回归）。

## 可逆性与卸载

- [ ] 禁用 `dsh-agent-mode` 后：Agent/Mode/Model 覆盖和 Settings Agents 页消失，DSH 原生 Preset/Model/hero Preset/header 标签恢复，无重复控件。
- [ ] 重新启用 `dsh-agent-mode` 后：覆盖控件恢复。
- [ ] release 中没有可在 Plugins 单独禁用/卸载的 `dsh-agent-deveco-bundle`；子 bundle 不能单独安装、卸载或启停。
- [ ] 禁用/卸载 `DSH Agents` bundle 后：`core` 与 `agent-deveco` 两个子 bundle 的全部 provider 路由、runtime 和 ACP 进程消失；Agent UI 控件恢复 DSH 原生。
- [ ] DSH 原生会话、原生模型、原生预设不受影响。
- [ ] 之前绑定 `deveco-*` 的会话需要重新选择模型；这是预期行为。
- [ ] 重新安装/启用合并后的 `DSH Agents` bundle 后，路由、runtime 和客户端控件恢复。
- [ ] 开发 split 模式下，卸载独立 `dsh-agent-deveco-bundle` 只移除 DevEco 的路由/runtime/ACP 进程，核心 UI 与本地 Agent 不受影响。
- [ ] 卸载/重装过程中没有残留的 slot、监听器、RPC channel 或 ACP 子进程。
- [ ] 对比安装前与卸载后的 DevEco/OpenCode 配置、环境变量与 profile 中非本插件条目：没有新增 MCP server、指令注入、端口监听或永久配置修改。
- [ ] v0.1.5 skills 桥开启后卸载插件：DSH 原生 Agent/Mode/Model 控件与原生会话恢复原样，DevEco 自身配置保持原样，没有残留的 MCP server/端口/子进程。
- [ ] 重新启用插件时仍能建立新的外部会话；已有 DSH/DevEco 外部会话日志属于正常对话记录，不视为插件配置注入。

## 收尾前必须接受的限制

- UI 是 slot 覆盖，不是 DSH 核心源码扩展；DSH 升级后若 slot/unit 名称变化需要适配。
- Agent 锁定只作用于 UI；其他模型选择入口仍可能绕过。
- Model 菜单没有原生搜索。
- Agent 仅支持 ACP；Settings 已支持非敏感环境变量、`secretEnv` 凭据引用和系统 shell 开关（自动/开启/关闭），仍不支持图标编辑。
- Agent 管理页故意没有启用/禁用开关和内置/外部分类；Agent 包默认定义只种入本地定义表一次，之后所有 Agent 由统一添加/编辑/删除管理。
- release 固定包含 `core` 和 `agent-deveco` 子 bundle，不能单独卸载、安装或启停某个子 bundle；变更组合需要重新构建发布包。
- 删除种入后的包默认 Agent 不会自动恢复；需要通过工具栏 **Restore package defaults / 恢复包默认 Agent** 手动恢复，恢复只补充缺失项，不覆盖已存在的定义；已修改的默认 Agent 使用行级 Reset to default 恢复。
- 只有修改运行相关字段（包括 env/shell）、启动配置指纹变化或删除正在使用的 Agent 会重建 runtime 并关闭该 Agent 的 ACP 会话；只改名称、描述、默认模式不关闭会话。
- 探测有 30 秒默认超时（plugin config `probeTimeoutMs`）；初始化引导的“完成”由用户收到第一条回复判定，页面不自动检测回复。
- 图标编辑仍不在当前范围；不要把密钥写入 `launch.env`，使用 `secretEnv` 凭据引用（值由 DSH `ctx.credentials` 持有），缺失服务/未配置引用时 fail-closed。
- 会话恢复依赖 DSH 的 `storageDomain` 与 ACP Agent 的 `session/resume` 或 `session/load`；缺失/不支持时退回新建外部会话。`agents` 服务可用时，加载绑定时会惰性清理已删除 DSH 会话的记录；`agents` 不可用时保守保留。恢复失败时本轮会报错，明确失效绑定清理后的下一条消息才新建外部会话。
- 只转发最新直接用户消息（文本 + 保留图片）和 DSH `agent-instructions` 的用户全局段；项目级指令由 DevEco 原生加载，不转发；无结构归属的 `form: 'instructions'` 消息按原样转发。不转发完整 DSH system prompt、工具定义、历史或工具结果；DSH 文件附件按只读路径句柄文本传递；显式启用只读 skills 桥时 skills 名称/正文通过 MCP 提供给外部 Agent，正文进入其模型上下文（含云端模型）。
- 图片仅支持 DSH 归一化的 PNG/JPEG/WebP/GIF；无 attachments 服务时不声明 image 模态；被 offload 或 ACP Agent 不支持图片时替换为占位文本。文本-only ACP Agent 仍会收到占位文本（模型模态声明尚未按 Agent 精确收紧）。
- 用户全局指令去重状态（`instructionIds`）随绑定持久化（最多 128 条）；v0.1.6 后恢复不再重复注入已转发 ID；旧版无字段绑定首次恢复会重放一次。轮次在产生任何 Agent 活动前出错时，下一条提示会重试该上下文，可能与已部分送达的上下文重复一次。
- 通用 DSH 写入/执行工具、子代理/团队桥、Goal 修改尚未实现；当前默认关闭的只读桥在 `skills` 模式允许列出/加载可见 DSH skills，在 `context` 模式还可只读 `goal_get`；不能修改 Goal、调用其他 DSH 工具或代理/团队；为避免误导，也不注入完整 DSH system prompt。
- DSH 审批只能授予一次，没有持久“总是允许”通道；外部 ACP `toolCallId` 暂不传作 DSH `ApprovalRequest.callId`（工具卡投影尚未实现时避免悬空引用）；`toolName` 保持 ACP 机器名优先，标题仅在不同于工具名时作为 `reason`。
- 当前只桥接只读 skills（`skills_list`/`skills_load`）与 `context` 模式的可选只读 `goal_get`（底层为通用只读 capability bridge）；不暴露通用 DSH 写工具、写文件/命令执行、subagent/团队、Goal 修改、工具卡投影或历史交接。DevEco 调用 MCP 工具不触发 ACP 权限请求，因此安全范围靠只读工具集、会话 token、宿主侧约束；外部 Agent 自己的工具仍由其权限模式/配置决定，不受 DSH 沙箱自动约束。
- skills 桥已对齐当前加载 `dsh-tool-skill` consumer 的 `excludedSkills` 并集与 `usable()` 主机资源亲和过滤（fail-closed），只按 `modelInvocable`、agent scope、cwd/host 与上述限制过滤；相对资源文件仍不桥接。若同一 Agent 仅属于更窄的某个 preset consumer，并集可能导致过度过滤。
- MCP 桥是手写 Streamable HTTP 最小子集：JSON 响应、`GET` 405、无 SSE server notifications/progress/resources/prompts；响应文本受可配置上限截断；默认并发上限 8、请求体 1 MiB、单调用超时/按 requestId 取消。M1c/M2/M3/H4/M5 已闭环；V6/V7/V17/V18/V23/V24 主要项已补；完整 MCP 规范、V29 人工迭代器清理、a11y/i18n 与完整 CI 留待后续。
- DSH 侧压缩对超过约 1M token 的外部会话仍可能尝试压缩并被 adapter 拒绝；DevEco 自身的压缩由 DevEco 负责。
- DevEco reasoning 档位只在 ACP 提供 `thought_level` variants 时显示；目前元数据来自初始模型探测，未做逐模型探测。
- DevEco 工具调用不会投影为 DSH 工具卡；Agent Teams 工具桥、历史交接等仍未实现。
- 新 Settings 页已本地化 zh/en；旧 composer 文案仍有英文。

## 建议执行顺序

1. 自动化基线。
2. 安装/启动与 UI 入口；完整走一遍初始化端到端流程。
3. Agent/Mode/Model/推理档位交互；Settings Agents 的 Test、添加、编辑、env/secretEnv/shell/toolBridge、Reset、Restore、删除；确认无分类/启用标签。
4. 多条消息、模式/模型切换、审批、Agent 对话；完整重启后的会话恢复（隐藏的 `storageDomain` 可提前确认已加载）。
5. v0.1.4 图片附件（文本+图片、图片-only、恢复后新图片）、文件句柄输入、项目级指令原生加载、DSH 用户全局指令上下文（新建、增量、恢复后一次、预输出失败重试）；确认不是表观 UI 项。
6. 只读上下文桥：默认关闭、表单三档（off/skills/context）、`skills` 模式的 `dsh_skills_list`/`dsh_skills_load`、`context` 模式额外 `dsh_goal_get`、cwd/host/scope 与 `modelInvocable`、`excludedSkills`/`usable()`/不完整快照、恢复重连、会话隔离与端口清理、关闭开关与卸载、并发/超时/取消/错误卫生边界。
7. v0.1.7 凭据与核对：表单 `secretEnv` 引用（不落密钥）、缺失/轮换/取消 fail-closed、`session/list` 核对（缺失才清、畸形/失败保留）、ACP backend 生命周期懒启动/复用/释放/销毁。
8. 元数据编辑、启动配置编辑与运行字段编辑的区别；失效外部会话的恢复失败与重建新会话。
9. 可逆性禁用/启用及单 bundle 卸载；对比卸载前后外部 Agent 配置、端口/子进程和 DSH 原生能力。
10. 最后再跑一次自动化并重新 stage。
