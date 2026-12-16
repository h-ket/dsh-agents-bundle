# DSH Agents v0.1.1 验收清单

当前安装包：单一 release `dist/local/dsh-agents-bundle`（`0.1.1`），顶层 patch 由 `subbundles/core` 和 `subbundles/agent-deveco` 组成。开发期可用 `--split` 生成独立 bundle。

本版本增加了通用 Agent catalog、Settings Agents 管理页和本地添加 ACP Agent 能力。开发期按独立 bundle 维护，发布期合并为一个 DSH bundle 并保留显式子 bundle 边界；Agent 管理没有内置/外部分类，也没有启用开关。

## 自动化基线

- [ ] 运行 `node scripts/workspace.mjs verify`，当前基线为 **41 个测试通过**。
- [ ] 运行 `node scripts/stage-local-bundle.mjs`，确认 `dist/local` 只有一个 `dsh-agents-bundle`，且存在 `subbundles.json`、`subbundles/core/bundle.json`、`subbundles/agent-deveco/bundle.json` 与对应 patch 文件。
- [ ] 运行 `node scripts/stage-local-bundle.mjs --split` 时，才生成独立的 `dsh-agents-bundle` 和 `dsh-agent-deveco-bundle`；验收结束后重新运行默认 release staging。
- [ ] 自动化不启动真实 DevEco CLI；真实会话、GUI 和审批仍需要在 DSH 里手工验收。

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

- [ ] 列表包含 `agent-deveco` 子 bundle 提供的 `DevEco Code` 和本地添加的 Agent；不显示 DSH Native。
- [ ] 页面没有“内置/自定义”分类标签，没有“已启用/已禁用”状态标签，也没有启用/禁用开关。
- [ ] 页面没有 `transport failure ... HTTP 405` 加载错误；刷新后仍能列出 Agent。
- [ ] 点击 **Add agent**，填写名称、`deveco`、参数 `acp`，点击 **Test connection** 能显示发现到的模式/模型数量。
- [ ] 保存后本地 Agent 出现在 composer 的 Agent 菜单中，模型 provider 组也能看到。
- [ ] 关闭 Settings、刷新页面，本地 Agent 仍然存在；完整重启 DSH 后仍然存在。
- [ ] 编辑本地 Agent 的显示名称并保存，Agent 菜单标签更新。
- [ ] 删除本地 Agent 后，其 provider 路由、runtime 和 Agent 菜单入口消失。
- [ ] 测试一个无效命令时，页面显示错误，不崩溃，也不影响现有 Agent。
- [ ] 编辑/删除一个正在被使用的本地 Agent 前，确认页面提示会中断该 Agent 的会话。
- [ ] 包提供的 `DevEco Code` 行没有编辑/删除按钮；整体卸载 `DSH Agents` bundle 后该行及其 provider 路由消失。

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
- [ ] DSH 会话标题如果退化，确认只是原生标题辅助调用被拒，不影响主线对话。
- [ ] 在 Host 允许 `deveco-*` 路由的前提下，测试父代理通过 `provider="deveco-plan"` + DevEco 模型启动子代理。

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

## 收尾前必须接受的限制

- UI 是 slot 覆盖，不是 DSH 核心源码扩展；DSH 升级后若 slot/unit 名称变化需要适配。
- Agent 锁定只作用于 UI；其他模型选择入口仍可能绕过。
- Model 菜单没有原生搜索。
- 本地 Agent 仅支持 ACP；Settings 暂不支持编辑环境变量、密钥、图标或 shell 选项。
- Agent 管理页故意没有启用/禁用开关和内置/外部分类；发布包中 DevEco Code 随 `agent-deveco` 子 bundle 和整个 bundle 生命周期管理，本地 Agent 由添加/删除管理。
- release 固定包含 `core` 和 `agent-deveco` 子 bundle，不能单独卸载、安装或启停某个子 bundle；变更组合需要重新构建发布包。
- `agent-deveco` 子 bundle 提供的 DevEco Code 在 Settings 中不能编辑或删除；需要改命令时本地添加一个 Agent，或修改源码后重新构建。
- 编辑或删除正在使用的本地 Agent 会关闭该 Agent 的 ACP 会话。
- DSH 侧压缩对超过约 1M token 的外部会话仍可能尝试压缩并被 adapter 拒绝；DevEco 自身的压缩由 DevEco 负责。
- DevEco reasoning 档位只在 ACP 提供 `thought_level` variants 时显示；目前元数据来自初始模型探测，未做逐模型探测。
- DevEco 工具调用不会投影为 DSH 工具卡；Agent Teams 工具桥、会话恢复等仍未实现。
- 新 Settings 页已本地化 zh/en；旧 composer 文案仍有英文。

## 建议执行顺序

1. 自动化基线。
2. 安装/启动与 UI 入口；确认 Plugins 只有一个卡片且不显示子 bundle 分组。
3. Agent/Mode/Model/推理档位交互；Settings Agents 的添加、测试、编辑、删除；确认无分类/启用标签。
4. 多条消息、模式/模型切换、审批、本地 Agent 对话。
5. 可逆性禁用/启用及单 bundle 卸载。
6. 最后再跑一次自动化并重新 stage。
