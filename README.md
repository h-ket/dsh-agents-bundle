# dsh-agents-bundle

Pluggable external agent runtimes for DeepSeek Harness (DSH).

第一次向AI许愿得到的产品，当前用于将DevEco Code接入DeepSeek Harness，过于粗糙，不建议实际使用！

目标是让 DSH 成为 Agent 宿主和编排层：外部 Agent（DevEco Code、Antigravity、Claude Code、Codex 等）作为可插拔运行时接入，保留自己的模型、工具、skills 和登录状态；会话、审批、子代理和团队由 DSH 统一管理。

当前版本：**v0.1.2**。已从 v0.1.0 的 DevEco 单例原型演进为**基于接口的通用 Agent catalog**：核心保存和激活 Agent 定义，协议后端负责接入。开发期按独立 bundle 维护，发布期由 staging 组合为一个 DSH bundle，并在内部保留显式子 bundle 分界（`subbundles.json` + patch 数组）。v0.1.2 补齐“从安装插件到收到第一条回复”的初始化引导、所有 Agent 的测试连接、包提供默认定义的本地种入，以及元数据编辑不中断会话。完整版本说明见 [CHANGELOG.md](CHANGELOG.md)。

兼容性基线：DSH `>=0.3.0-rc.1 <0.4.0-0`，Node.js `>=24.0.0`；本机开发与验收基线为 DSH 0.3.0-rc.2。

本仓库是作者个人使用的实验记录，不是稳定发布版；接口、UI 覆盖和兼容范围仍可能变化，GitHub 主要用于版本留档。

## 包结构

| 包 | 作用 | 状态 |
|---|---|---|
| `dsh-agent-runtime` | 核心契约、`ctx.agentRuntimes` 服务、能力分级、Mock 运行时 | 可测试 |
| `dsh-runtime-acp` | ACP 客户端适配器：stdio 传输、会话、消息流、模式、模型与思考档位 config option、审批、取消 | 可测试；真实 CLI 已联调 |
| `dsh-runtime-llm` | 把 `AgentRuntime` 注册为 DSH LLM provider：多路由共享会话、流式文本/推理、模型/思考档位切换、上下文容量、权限桥 | 可测试（含真实 `LlmRuntime`） |
| `dsh-agent-catalog` | Agent 定义与 catalog 核心：协议 backend 接口、ACP backend、模式→provider 路由、生命周期、设置页 RPC、`customAgents` 配置 | 激活/探测/保存/删除/卸载可测试；真实设置页待验收 |
| `dsh-agent-deveco` | DevEco Agent 包：提供名称、命令行、Plan/Build/Ask/Goal 模式与 `deveco-*` provider id；不再自行创建 runtime 和路由 | 定义贡献可测试；发布时作为 `agent-deveco` 子 bundle 合入 |
| `dsh-agent-deveco-bundle` | **开发期**独立 DevEco bundle 入口；`--split` 模式单独安装调试，发布时合入顶层 bundle | 清单与 patch 可测试；需真实 DSH 验收 |
| `dsh-agent-mode` | **通用 Agent UI**（client-only）：从 Host catalog 读取 Agent/Mode，覆盖 composer preset/model 单元，并在 Settings 注册 Agents 管理页与“开始使用”引导 | 语法、catalog 派生、store 和初始化辅助单测通过；v0.1.2 待本机验收 |
| `dsh-pack-harmonyos` | HarmonyOS 能力包（DevEco CLI MCP、Skills、Inspector 等） | 仅占位元数据 |
| `dsh-agents-bundle` | 开发期核心 bundle；默认发布时组合 `core` + `agent-deveco` 子 bundle 的单一安装入口 | 发布组合单测通过；v0.1.2 待本机验收 |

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

## v0.1.2 定位

- **核心 + 专用**：`dsh-agent-catalog` 提供 Agent 定义、协议 backend 接口和模式→provider 路由；`dsh-agent-deveco` 只贡献默认 Agent 定义。
- **开发独立、发布组合**：源码仍然按核心和 DevEco 独立 bundle 开发；默认 staging 只输出一个 `dsh-agents-bundle`，内部用 `subbundles.json`、各自 `bundle.json` 和 patch 文件明确分出 `core` / `agent-deveco` 子 bundle。
- **单一插件入口**：Plugins 中始终只有 `DSH Agents` 一个插件卡片；DSH 不显示子 bundle 分组，所有插件行平铺在这张卡片下。
- **统一 Agent 管理**：Agent 包提供的默认定义会一次性种入本地 `customAgents` 定义表，之后所有 Agent 完全同权、可直接编辑和删除；没有内置/外部分类，也没有启用/禁用开关。
- **初始化流程**：Settings → Agents 顶部显示“开始使用”引导，串联 Host 加载、Agent 可用、Test connection 和新建会话；所有 Agent 行支持 Test connection、Edit 和 Remove，引导完成标准是新会话中收到第一条回复。
- **编辑生命周期**：改名称、描述、默认模式不重建 runtime、不关闭会话；只有启动方式、模式、上下文等运行相关字段变化才重建，并在保存前提示会话可能中断。
- **当前协议范围**：只实现 ACP backend；非 ACP 本地 Agent 仍需要后续 backend。
- **已继承**：v0.1.0 的可逆 composer 覆盖、模型/Provider 分组、思考档位、选择记忆和分级 icon-only 收缩。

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
- `dsh-agent-catalog`：自定义定义配置、包默认定义种入、ACP/自定义 backend 激活、provider 路由、owner-only RPC、configEditor 保存/删除、元数据刷新和 probe 超时/取消。
- `dsh-agent-deveco`：DevEco 默认定义贡献及通过 catalog 激活四个 provider 路由，不启动真实 CLI。
- `dsh-agent-mode`：客户端 bundle 语法、slot/settings 注册、catalog 派生逻辑、catalog store、草稿保留、错误映射和 face 服务委托。
- `dsh-agents-bundle`：bundle 清单、patch、发布组合（`core` / `agent-deveco` 子 bundle）与开发 split 模式。

当前基线：**47 个测试通过**。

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

Settings → **Agents** 是 v0.1.1 引入、v0.1.2 增强的管理页：**不显示内置/外部分类，也没有启用开关**。Agent 包提供的默认定义（例如 DevEco Code）会在首次加载时种入本地定义表，之后和手动添加的 Agent 完全同权，均可直接编辑、删除，定义保存在当前 profile 的 `customAgents` / `seededDefaults` 配置中。工具栏的 **Restore package defaults / 恢复包默认 Agent** 可以重新添加被删除的包默认 Agent，不覆盖仍存在的 Agent；要重置已修改的默认 Agent，可先删除再恢复。

### 初始化与编辑体验

- **开始使用引导**：Settings → Agents 顶部的四步引导显示 Host 连接、可用 Agent、连接测试状态和“新建会话”入口；可收起并用“快速开始”重新打开。Host 尚未加载时显示完整重启 DSH 的提示。
- **Test connection**：所有 Agent 行和编辑表单都能测试连接；探测带超时、取消和可重试错误。Host 配置 `probeTimeoutMs` 默认 `30000` 毫秒。
- **包默认定义种入与恢复**：`registerTemplate` 的 Agent 默认定义只种入一次；`seededDefaults` 记录已经处理过的 id。种入后所有 Agent 都在 `customAgents` 中，直接编辑、删除；删除后即使包仍安装也不会自动重新出现。工具栏的 **Restore package defaults / 恢复包默认 Agent** 会重新添加缺失的包默认 Agent，已存在（包括已编辑）的 Agent 保持不变；删除一个已修改的默认 Agent 后再恢复即可回到包默认定义。
- **元数据编辑**：修改 name、description、defaultModeId 不重启 runtime/不关闭 ACP 会话，并刷新 Provider/Model 显示名；修改启动命令、参数、cwd、模式、上下文等运行字段才会重建，保存前会确认会话可能中断。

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
5. 发布包中的 `agent-deveco` 子 bundle 保留原来的 `deveco-plan` / `deveco-build` / `deveco-ask` / `deveco-goal` provider id，旧会话在下一次选择模型后继续可用。

在 DSH 的模型选择器中选中 `deveco-plan` 等路由后，DSH 的 Agent loop 仍是会话日志和 UI 的所有者；每次模型请求时，adapter 把**最新一条直接用户消息**发给同一个外部 DevEco ACP 会话，并把 ACP 的文本/思考事件翻译成 DSH 的流式块。DSH 的审批服务会接到 ACP 的 `session/request_permission`（无审批服务或失败时按拒绝处理）；DSH session 销毁时会释放对应的 ACP 会话。

子代理方面，DSH 现有的 `subagent` 工具仍然可以按 provider/model 选择：DSH Standard 根会话可以在 Host 允许路由的前提下调用 `provider="deveco-plan", model="<模型>"` 来创建 DevEco Plan 子代理。本地 Agent 的 provider id 也通过同一机制注册；Host 的 `/model-selection-settings` 需要允许相应路由。DSH Agent Preset 仍通过现有 `agentPreset`/`allowedAgentPresets` 机制单独控制。

外部运行时拥有自己的上下文管理，DSH 不转发历史；adapter 默认向 DSH 声明 1,000,000 token 的上下文容量（定义中的 `modelContextWindow` 可覆盖），避免 DSH 在切换模式路由时尝试压缩它并没有发送给外部 Agent 的历史。这个值不代表 Agent 模型的实际上下文窗口。

`dsh-agent-mode` 是通用客户端包：它通过 Host catalog 的 `/dsh-agents` 自定义 RPC（使用 `ctx.connection`）读取 Agent/Mode 数据，通过 `remote.agentPresets` 和 `ctx.modelDirectories` 完成选择，并注册 `settings.section` id `agents` 的 Settings 页面。它不包含 DevEco 专用字符串或 provider 前缀判断；DevEco 在发布包中由 `agent-deveco` 子 bundle 提供为普通 Agent 定义。

### 可逆性

- 所有新增项都是插件注册项：插件卸载/禁用时，`dsh-agent-catalog` 的 `ctx.effect` 清理会移除所有已激活 Agent 的 provider 路由和运行时注册，关闭 adapter 创建的 ACP 会话，并终止对应子进程；在设置页修改或删除单个 Agent 只重建该 Agent。
- `dsh-agent-mode` 通过 `ctx.slots.inject` 覆盖 composer 的 preset/model 两个 unit，并注册 Settings 的 Agents 页面；插件禁用时注册和组件卸载，系统原生控件恢复，不修改 DSH 文件或 profile。
- 插件不修改 DSH 核心文件、不覆盖任何内置预设、不改变默认模型或原生 provider。测试用一个预先注册的 `native` provider 作哨兵，插件卸载后它仍然存在且其他 provider 没有被移除。
- 模型列表探测和 Settings 的“Test connection”产生的临时 ACP 会话会立即关闭；探测失败只保留兜底模型或显示错误，不影响 DSH Native。
- 卸载后的影响只限于：曾经选择 `deveco-*` 路由的会话会因路由不存在而在下一轮报错，需要重新选择原生模型或重新安装插件。这不会影响 DSH 原生会话、原生预设或其他插件。

当前限制：

- Agent 目前只支持 ACP 协议；Settings 不提供环境变量、图标、密钥或 shell 选项编辑，已有 `launch.env` / `shell` 配置会原样保留。
- 发布包固定组合 `core` 和 `agent-deveco` 两个子 bundle；子 bundle 不能单独安装/卸载或启停。DevEco Code 的默认 Agent 定义首次加载时种入本地定义表，之后可直接在 Settings 编辑或删除；删除后不会因为 `agent-deveco` 仍安装而自动恢复，需要通过工具栏的 **Restore package defaults / 恢复包默认 Agent** 手动恢复（只恢复缺失项，不覆盖已存在/已编辑的 Agent）。
- 修改启动相关字段或删除一个已激活的 Agent 会关闭该 Agent 的现有 ACP 会话（保存/删除前会确认）；只修改名称、描述、默认模式不会关闭会话，未修改的 Agent 不受影响。
- 只做“最新用户消息”转发：不会把 DSH 的系统提示、工具定义、历史对话或工具结果发送给 DevEco Code；也不会上传图片/文件。
- DevEco Code 内部工具调用不会变成 DSH 工具调用，也不会显示为 DSH 工具卡；DSH 侧只看到文本/思考内容。
- DSH 的辅助模型请求（会话标题、压缩、审查等）会以 `RUNTIME_AUXILIARY_CALL` 拒绝，需要另配原生 provider。
- 从其他 provider 切到 DevEco Code 不会交接历史；切换回来也由 DevEco 自己的会话状态决定。
- Agent UI 是**可逆 slot 覆盖**，不是 DSH 原生组件的内部扩展；DSH 升级后如果这些 unit 或 slot 名称变化，需要重新适配。新会话 hero 的 Preset 被隐藏而不是复用。自绘 Model 菜单模仿原生两级格式：触发按钮显示模型和当前推理档位，根菜单有 Model / Effort 两行，分别进入模型列表和档位列表；ACP `thought_level`/`effort` 映射到 DSH reasoning。没有复刻原生搜索，`/model` 仍是原生入口。Agent 锁定目前只作用在 UI 上，其他模型选择入口仍可绕过。Settings 页面已本地化 zh/en，但旧 composer 文案仍有英文。
- 子代理使用 `deveco-*` provider/model 路由时会各自得到独立的 DevEco ACP 会话；但 DevEco 内部还无法调用 DSH 的任务板/团队工具，Agent Teams 的工具桥仍未实现。
- 模型列表依赖 DevEco ACP 的 `configOptions.model`；如果真实登录环境下它返回空，只有 `Current DevEco Code model`，暂时不能自由选择 DevEco 自己的模型。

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

## v0.1.2 后的后续方向

- 非 ACP 协议 backend；本地 Agent 的环境变量/密钥、图标、shell 编辑，以及 Agent 包贡献条目的编辑/升级策略。
- 按 Agent/模式分别探测模型目录；`dsh-agent-catalog` 的配置保存与 Settings 页面的完整 GUI 回归。
- DSH Native 模型列表过滤；跨会话的用户模型/思考档位偏好持久化；DevEco 每个模型的推理档位逐项探测。
- 子代理预设/Agent Teams 的完整路由与团队工具桥（MCP loopback）。
- 会话恢复 `session/load`、DSH 工具桥和外部 Agent 工具卡投影。
- `deveco-*` 路由、模型探测、子代理选择和权限提示的正式 GUI 回归；真实 DevEco Code CLI 的完整工具/权限流程验证。
- `dsh-pack-harmonyos` 的实际工具、Skills、Inspector 与静态检查。
- 显示资源（icon/详情页）等产品化收尾。

## License

MIT。见 [LICENSE](LICENSE)。
