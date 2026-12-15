# dsh-agents-bundle

Pluggable external agent runtimes for DeepSeek Harness (DSH).

第一次向AI许愿得到的产品，当前用于将DevEco Code接入DeepSeek Harness，过于粗糙，不建议实际使用

目标是让 DSH 成为 Agent 宿主和编排层：外部 Agent（DevEco Code、Antigravity、Claude Code、Codex 等）作为可插拔运行时接入，保留自己的模型、工具、skills 和登录状态；会话、审批、子代理和团队由 DSH 统一管理。

当前版本：**v0.1.0**。这是“多 Agent 可插拔 DSH 宿主”通用目标的**单例实现**：首个且当前唯一接入的专用 Agent 是 DevEco Code；DSH Native 作为原生对照分支保留。完整版本说明见 [CHANGELOG.md](CHANGELOG.md)。

兼容性基线：DSH `>=0.3.0-rc.1 <0.4.0-0`，Node.js `>=24.0.0`；v0.1 的本机验收版本为 DSH 0.3.0-rc.2。

本仓库是作者个人使用的实验记录，不是稳定发布版；接口、UI 覆盖和兼容范围仍可能变化，GitHub 主要用于版本留档。

## 包结构

| 包 | 作用 | 状态 |
|---|---|---|
| `dsh-agent-runtime` | 核心契约、`ctx.agentRuntimes` 服务、能力分级、Mock 运行时 | 可测试 |
| `dsh-runtime-acp` | ACP 客户端适配器：stdio 传输、会话、消息流、模式、模型与思考档位 config option、审批、取消 | 可测试；真实 CLI 已联调 |
| `dsh-runtime-llm` | 把 `AgentRuntime` 注册为 DSH LLM provider：多路由共享会话、流式文本/推理、模型/思考档位切换、上下文容量、权限桥 | 可测试（含真实 `LlmRuntime`） |
| `dsh-agent-deveco` | DevEco Code 集成插件：注册 ACP 运行时与 Build/Ask/Goal/Plan 四个 provider 路由，默认命令 `deveco acp` | 插件注册/卸载可测试；真实 DevEco 已联调 |
| `dsh-agent-mode` | **DevEco-aware Agent Mode composer 覆盖**（client-only）：DSH Native / DevEco Code 分组、可逆 preset/model slot 覆盖、Provider 分组模型、思考档位与选择记忆 | 可逆覆盖和交互已在本机 DSH 验收；不是通用 Agent Mode 注册表 |
| `dsh-pack-harmonyos` | HarmonyOS 能力包（DevEco CLI MCP、Skills、Inspector 等） | 仅占位元数据 |
| `dsh-agents-bundle` | DSH 安装入口 bundle，组合核心运行时与 DevEco 集成 | 本地 staged 安装已验证；未发布到 registry |

## 架构

```
DSH：会话 / 审批 / 子代理 / 团队 / 预设 / UI
        ├─ UI 覆盖（v0.1 单例，非核心）：dsh-agent-mode（DevEco-aware composer）
        └─ LLM provider seam：dsh-runtime-llm
                  ▲
       核心：dsh-agent-runtime（registry + 契约）
                  ▲
       协议：dsh-runtime-acp（ACP transport + 事件翻译 + 权限/配置桥）
                  ▲
       专用：dsh-agent-deveco（DevEco Code 配置与能力声明）
       能力：dsh-pack-harmonyos（占位，后续）
```

核心原则：

- 外部 Agent 保留自己的 loop、模型、工具、skills、认证；DSH 不复制它们。
- 协议适配器按协议分（ACP 先行），专用包按 Agent 分，能力包按领域分。
- 能力等级 A/B/C 由声明的 capability 推导，未实现的桥接不会伪装成已支持。
- `dsh-agents-bundle` 是薄入口，不承载业务逻辑。
- `dsh-agent-mode` 是 v0.1 的 DevEco-aware UI 覆盖层，不是通用 Agent Mode 注册表；通用化不在 v0.1 范围内。

## v0.1 定位

- **通用目标**：DSH 作为多 Agent 宿主，多个外部 Agent 共享会话、审批、子代理和团队；该目标仍有待后续版本实现。
- **单例实现**：v0.1 只接入 DevEco Code 一个专用 Agent，DSH Native 作为原生对照分支。
- **清晰分层**：核心/协议/LLM 桥接层不引用 DevEco；DevEco 专用知识集中在 `dsh-agent-deveco`。
- **已知边界**：`dsh-agent-mode` 当前是面向本产品的 composer UI 覆盖，不是通用 Agent Mode 核心。

更详细的设计和未决问题见 [docs/architecture.md](docs/architecture.md)。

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

`verify` 会构建所有 TypeScript 包，并运行：

- `dsh-agent-runtime`：注册表、能力分级、Mock 运行时、权限回传。
- `dsh-runtime-acp`：进程内 ACP Agent 的会话、流式消息、工具事件、模式、权限请求和取消。
- `dsh-runtime-llm`：真实 DSH `LlmRuntime` 注册与流式输出、模式切换、权限桥、辅助调用拒绝。
- `dsh-agent-deveco`：Cordis 插件注册/卸载（运行时 + LLM provider），不启动真实 CLI。
- `dsh-agent-mode`：客户端 bundle 语法、slot 注册和 face 服务委托。
- `dsh-agents-bundle`：bundle 清单与 patch。

## 本地安装到 DSH

源码里的内部依赖是 `workspace:*`，直接拿 `packages/agents-bundle` 目录给 DSH 的插件管理器安装会因为 pnpm 无法解析 workspace 包而失败。先构建一个本地安装版：

```sh
node scripts/workspace.mjs build
node scripts/stage-local-bundle.mjs
```

脚本会生成 `dist/local/dsh-agents-bundle`，把内部包放进它的 `vendor/` 和 `node_modules/`。DSH 的本地目录安装使用 `link:`，pnpm 不会安装被链接包自身的依赖；因此 staging 会额外把 `dsh-agent-*`、`dsh-runtime-*` 和 ACP SDK 放到 bundle 自己的 `node_modules/` 下，让 DSH 从 bundle 目录解析这些插件行。不要在安装后删除这个 `node_modules/`。然后在 DSH 打开 **Plugins → Add plugin**，填入该目录的绝对路径：

```text
<本仓库目录>\dist\local\dsh-agents-bundle
```

安装并启用后，新开一个会话，模型选择器里应出现四个 provider 组：**DevEco Code · Build**、**DevEco Code · Ask**、**DevEco Code · Goal**、**DevEco Code · Plan**。每组下的模型来自 DevEco Code 自己的模型列表；首次读取模型列表时会启动一次只读探测会话，读不到时用 `Current DevEco model` 兜底。v0.1 已在本机 DSH profile 中以 staged bundle 方式安装并完成基本手工联调；自动化测试仍不启动真实 DevEco CLI。

从旧版临时桥升级后，旧的 provider `deveco` 不再注册；用旧桥创建的实验会话需要重新选择 `deveco-*` 路由或新建会话。DSH Native 的原生会话、预设和模型不受影响。

如果新版本已带入客户端模块，composer 右侧会出现三个原生风格的 chip，并**可逆地覆盖**系统原来的 preset/model 单元：

- **Agent**：DSH / DevEco Code，位于 `conversation.input.right`，靠右对齐；
- **Mode**：Agent 为 DSH 时是 DSH presets，为 DevEco Code 时是 Plan / Build / Ask / Goal；
- **Model**：Agent 为 DSH 时是原生 provider 模型，选择 DevEco Code 后只显示当前 DevEco mode 的模型。

Model 菜单按 Provider 分组；外部 Agent 的模型如果 id 带 `provider/model` 前缀，会归到该 provider 下，和 DSH 原生模型菜单一致。列表行和当前模型标签会去掉 `provider/` 前缀，Provider 只由分组标题表达。

两个覆盖注册都使用比系统控件更低的 priority；插件卸载或禁用后，系统原来的 preset/model 控件恢复。Agent 在第一轮后固定；DSH Native 的 Mode/Preset 随之固定，DevEco Code 的 ACP Mode 仍可切换。

新对话界面的 hero Preset 入口、会话头部的 preset 标签（例如“标准模式”）也都会用 priority `-1` 的空覆盖隐藏，避免和 composer 里的 Agent/Mode 控件重复；插件卸载后恢复。模型菜单内部滚动不会再触发“点击外部关闭”，长模型列表可以正常滑动。

不可选择的 chip 不再使用变暗字体和向下箭头，而是显示为普通颜色的静态块。

同一会话内切换 Agent/Mode 时，会优先沿用目标 Agent 上次的模型和思考档位；如果目标模型不支持该档位，则使用目标模型默认档位。新会话仍使用 DSH 当前默认模型，不改全局默认设置。发送键前的控件会按实际剩余宽度**依次折叠为 icon-only：先 Model，再 Mode，最后 Agent**；每一步先测量，够用就停止，空间恢复时反向恢复文字。

新增或更新客户端模块后，如果刷新 DSH 页面仍看不到控件，请在 Plugins 里移除并重新添加本 bundle，然后刷新页面或重启 DSH。

如果刚新增了 bundle 依赖或内部插件包，而 Plugins 里的启用操作失败，请**完整退出并重新启动 DSH** 后再启用。DSH 在启动时构建 bundle 的模块解析表；在长时间运行的进程里热加新 bundle 行可能解析不到新包。

## DSH 集成效果（LLM provider bridge）

`dsh-agent-deveco` 现在会同时：

1. 用 `dsh-agent-runtime` 注册 `deveco` 运行时（`deveco acp`）；
2. 为 DevEco 的四个 Agent 模式各注册一个 DSH provider 路由：`deveco-build`、`deveco-ask`、`deveco-goal`、`deveco-plan`（显示名分别为 `DevEco Code · Build` 等）；
3. 每个路由的模型目录来自 DevEco ACP `session/new` 返回的 `configOptions` 中 `model` 选项的候选项。`listModels` 首次调用时通过一个临时 ACP 会话探测；探测失败或没有模型候选项时，只提供 `Current DevEco model` 兜底；
4. 四个路由共享同一个 adapter 实例和同一张 DSH session → ACP session 映射。同一 DSH 会话在这些路由之间切换时，会调用 ACP `session/set_mode` 切换 Agent，并保留同一个 ACP 会话；切换模型时调用 `session/set_config_option`。

在 DSH 的模型选择器中选中 `deveco-plan` 等路由后，DSH 的 Agent loop 仍是会话日志和 UI 的所有者；每次模型请求时，adapter 把**最新一条直接用户消息**发给同一个外部 DevEco ACP 会话，并把 ACP 的文本/思考事件翻译成 DSH 的流式块。DSH 的审批服务会接到 ACP 的 `session/request_permission`（无审批服务或失败时按拒绝处理）；DSH session 销毁时会释放对应的 ACP 会话。

子代理方面，DSH 现有的 `subagent` 工具已经可以按 provider/model 选择：DSH Standard 根会话可以在 Host 允许路由的前提下调用 `provider="deveco-plan", model="<DevEco 模型>"` 来创建 DevEco Plan 子代理（使用进程内 `spawn`，不是 `fork`）。Host 的 `/model-selection-settings` 需要允许这些 `deveco-*` 路由；DSH Agent Preset 仍通过现有 `agentPreset`/`allowedAgentPresets` 机制单独控制，目前标准预设没有配置允许列表。

外部运行时拥有自己的上下文管理，DSH 不转发历史；adapter 默认向 DSH 声明 1,000,000 token 的上下文容量（`modelContextWindow` 可覆盖），避免 DSH 在切换 `deveco-*` 模式时尝试压缩它并没有发送给 DevEco 的历史。这个值不代表 DevEco 模型的实际上下文窗口。

`dsh-agent-mode` 是新的客户端包，由 bundle patch 作为独立 Host 行插入；它声明了 `dsh.client`，因此 DSH 的 client-modules 会把 `client.js` 作为浏览器模块加载。它覆盖 `conversation.input.left` 的 `agent-preset` 单元和 `conversation.input.model` 单元，渲染 Agent/Mode/Model 三个 chip。DSH 的 preset 选择通过 `remote.agentPresets`，模型选择通过 `ctx.modelDirectories`；DevEco 模式通过 provider id 前缀 `deveco-` 识别。切换 DevEco 模式只改 session 的 provider/model 路由；切换 DSH preset 时调用现有 preset 选择接口。

### 可逆性

- 所有新增项都是插件注册项：插件卸载/禁用时，`ctx.effect` 清理会移除四个 provider 路由、运行时注册和 `session/disposed` 监听，关闭 adapter 创建的 ACP 会话，并终止 `deveco acp` 子进程。
- Agent Mode 控件位于独立 `dsh-agent-mode` 客户端插件里，通过 `ctx.slots.inject` 覆盖 composer 的 preset/model 两个 unit；插件禁用时注册和组件卸载，系统原生控件恢复，不修改 DSH 文件或 profile。
- 插件不修改 DSH 核心文件、不覆盖任何内置预设、不改变默认模型或原生 provider。测试用一个预先注册的 `native` provider 作哨兵，插件卸载后它仍然存在且其他 provider 没有被移除。
- 模型列表探测产生的临时 ACP 会话会立即关闭；探测失败只保留兜底模型，不影响 DSH Native。
- 卸载后的影响只限于：曾经选择 `deveco-*` 路由的会话会因路由不存在而在下一轮报错，需要重新选择原生模型或重新安装插件。这不会影响 DSH 原生会话、原生预设或其他插件。

当前限制：

- 只做“最新用户消息”转发：不会把 DSH 的系统提示、工具定义、历史对话或工具结果发送给 DevEco Code；也不会上传图片/文件。
- DevEco Code 内部工具调用不会变成 DSH 工具调用，也不会显示为 DSH 工具卡；DSH 侧只看到文本/思考内容。
- DSH 的辅助模型请求（会话标题、压缩、审查等）会以 `RUNTIME_AUXILIARY_CALL` 拒绝，需要另配原生 provider。
- 从其他 provider 切到 DevEco Code 不会交接历史；切换回来也由 DevEco 自己的会话状态决定。
- Agent Mode 当前是**可逆 UI 覆盖**，不是 DSH 原生组件的内部扩展；DSH 升级后如果这些 unit 或 slot 名称变化，需要重新适配。新会话 hero 的 Preset 被隐藏而不是复用。自绘 Model 菜单模仿原生两级格式：触发按钮显示模型和当前推理档位，根菜单有 Model / Effort 两行，分别进入模型列表和档位列表；DevEco 的 ACP `thought_level`/`effort` 映射到 DSH reasoning。没有复刻原生搜索，`/model` 仍是原生入口。Agent 锁定目前只作用在 UI 上，其他模型选择入口仍可绕过。DevEco provider 前缀 `deveco-` 是硬编码的，自定义 `runtimeId` 尚未被 UI 识别；文案尚未本地化。
- 子代理使用 `deveco-*` provider/model 路由时会各自得到独立的 DevEco ACP 会话；但 DevEco 内部还无法调用 DSH 的任务板/团队工具，Agent Teams 的工具桥仍未实现。
- 模型列表依赖 DevEco ACP 的 `configOptions.model`；如果真实登录环境下它返回空，只有 `Current DevEco model`，暂时不能自由选择 DevEco 自己的模型。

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

### 已做的原始 ACP 探测

本机 DevEco Code 版本为 `0.3.0-stable`，`deveco acp` 命令存在。在沙箱内直接用 Node 启动子进程会得到 `spawn EPERM`，因此用 PowerShell 的进程重定向做了两步原始 ACP 探测（重定向 `XDG_DATA_HOME`/`XDG_STATE_HOME` 到可写目录）：

- `initialize` 成功：`protocolVersion: 1`，Agent 声明 `loadSession: true`、`mcpCapabilities: { http: true, sse: true }`、`sessionCapabilities` 含 `close`/`fork`/`list`/`resume`，认证方法为 `opencode-login`。
- `session/new` 成功：返回 sessionId；模式为 `build`、`ask`、`goal`、`plan`，当前模式 `build`；`configOptions` 含 `model`（当前值 `unknown/unknown`、选项为空）和 `mode`。该次探测使用了重定向后的临时数据目录，不代表已登录用户真实的模型列表。

原始探测没有覆盖 `session/prompt`；后续已在本机 DSH 中手工验证 `session/prompt`、模型/思考档位切换和长对话处理。权限请求与 `session/load` 恢复仍需要单独回归；上面的 smoke 脚本本身尚未在受当前命令沙箱限制的环境中直接跑通（`spawn EPERM`）。

## v0.1 后的后续方向

- 抽出通用 Agent Mode 注册表，去掉 `dsh-agent-mode` 对 `deveco-` 前缀、DevEco 模式和文案的硬编码；支持按运行时 id 泛化 Agent 识别。
- DSH Native 模型列表过滤；跨会话的用户模型/思考档位偏好持久化；DevEco 每个模型的推理档位逐项探测。
- 子代理预设/Agent Teams 的完整路由与团队工具桥（MCP loopback）。
- 会话恢复 `session/load`、DSH 工具桥和外部 Agent 工具卡投影。
- `deveco-*` 路由、模型探测、子代理选择和权限提示的正式 GUI 回归；真实 DevEco Code CLI 的完整工具/权限流程验证。
- `dsh-pack-harmonyos` 的实际工具、Skills、Inspector 与静态检查。
- 显示资源（icon/详情页）等产品化收尾。

## License

MIT。见 [LICENSE](LICENSE)。
