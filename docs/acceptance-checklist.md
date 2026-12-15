# DSH Agents v0.1.0 收尾验收清单

当前安装包：`dist/local/dsh-agents-bundle`（bundle 版本 `0.1.0`）

本版本是“多 Agent 可插拔宿主”通用目标的单例实现：专用 Agent 为 DevEco Code；DSH Native 为原生对照分支。

## 自动化基线

- [ ] 运行 `node scripts/workspace.mjs verify`，当前基线为 **29 个测试通过**。
- [ ] 运行 `node scripts/stage-local-bundle.mjs`，确认本地安装包已更新。
- [ ] 自动化不启动真实 DevEco CLI；真实会话、GUI 和审批仍需要在 DSH 里手工验收。

## 安装与启动

- [ ] 在 Plugins 里更新或重新添加本地 bundle 目录；完整退出并重启 DSH。
- [ ] `DSH Agents` bundle 已启用，`agent-mode` 行也处于启用状态。
- [ ] 客户端控制台没有 slot 注册、模块加载或 React 报错。
- [ ] 首次打开 DevEco Code 模型列表时，CLI 登录状态正常，没有卡死或 401 错误。

## UI 入口与格式

- [ ] composer 右侧出现 Agent / Mode / Model 三个 chip，顺序和靠右对齐正常。
- [ ] 左侧旧 Preset、右侧旧 Model 不重复出现；会话头部不出现“标准模式”。
- [ ] 新对话界面顶部原生 hero Preset 入口不出现。
- [ ] chip 样式、菜单表面、hover、圆角、字体和颜色与 DSH 原生控件基本一致。
- [ ] chip 不可选时是正常颜色的静态块：无下拉箭头、无 hover、不可点击。
- [ ] 菜单内部长列表可以滚动；外部点击和 Esc 的关闭行为正常。

## Agent / Mode 行为

- [ ] Agent chip 提供 `DSH` 和 `DevEco Code`。
- [ ] 新会话第一轮之前可以切换 Agent；第一轮之后 Agent 固定。
- [ ] Agent = DSH 时，Mode chip 列出 DSH presets；第一轮后固定。
- [ ] Agent = DevEco Code 时，Mode chip 列出 `Plan / Build / Ask / Goal`；第一轮之后仍可切换。
- [ ] 切换 DevEco Mode 保留同一个 ACP 会话，不新建或丢失上下文。
- [ ] 在 DevEco Code 下切换 Mode 后继续对话，不出现 `MODEL_SWITCH_COMPACTION_FAILED`。

## Model 与推理档位

- [ ] Model chip 触发按钮显示“模型名 · 当前档位”。
- [ ] 根菜单有 `Model` 和 `Effort` 两行，而不是把模型和档位平铺在一个长列表里。
- [ ] 点击 `Model` 进入按 Provider 分组的模型列表；点击 `Effort` 进入档位列表；Esc 从子菜单返回根菜单。
- [ ] 模型列表按 Provider 分组；模型行和当前模型标签去掉 `provider/` 前缀。
- [ ] DevEco Code 的 Model 列表只包含当前 DevEco mode 对应的 provider 模型。
- [ ] DSH Native 的 Model 列表包含原生 provider 模型。
- [ ] DSH 原生模型如果提供 reasoning 档位，Effort 菜单能切换并且档位标签更新。
- [ ] DevEco 模型如果 ACP 返回 `thought_level`/`effort` variants，Effort 菜单能切换；切换后新请求使用新档位。
- [ ] 没有推理档位的模型不出现 Effort 行；没有模型候选时使用 DevEco 的 `Current DevEco model` 兜底。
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

- [ ] 禁用 `dsh-agent-mode` 后：Agent/Mode/Model 覆盖消失，DSH 原生 Preset/Model/hero Preset/header 标签恢复，无重复控件。
- [ ] 重新启用 `dsh-agent-mode` 后：覆盖控件恢复。
- [ ] 禁用整个 `DSH Agents` bundle 后：四个 `deveco-*` provider 路由和 `deveco` runtime 消失，DevEco ACP 进程退出。
- [ ] DSH 原生会话、原生模型、原生预设不受影响。
- [ ] 之前绑定 `deveco-*` 的会话需要重新选择模型；这是预期行为。
- [ ] 重新启用 bundle 后，路由、runtime 和客户端控件全部恢复。
- [ ] 卸载/重装过程中没有残留的 slot、监听器或 DevEco 子进程。

## 收尾前必须接受的限制

- UI 是 slot 覆盖，不是 DSH 核心源码扩展；DSH 升级后若 slot/unit 名称变化需要适配。
- Agent 锁定只作用于 UI；其他模型选择入口仍可能绕过。
- Model 菜单没有原生搜索。
- DSH 侧压缩对超过约 1M token 的外部会话仍可能尝试压缩并被 adapter 拒绝；DevEco 自身的压缩由 DevEco 负责。
- DevEco reasoning 档位只在 ACP 提供 `thought_level` variants 时显示；目前元数据来自初始模型探测，未做逐模型探测。
- DevEco 工具调用不会投影为 DSH 工具卡；Agent Teams 工具桥、会话恢复等仍未实现。
- 界面文案尚未完整本地化；`deveco-` provider 前缀识别是硬编码的。

## 建议执行顺序

1. 自动化基线。
2. 安装/启动与 UI 入口。
3. Agent/Mode/Model/推理档位交互。
4. 多条消息、模式/模型切换、审批。
5. 可逆性禁用/启用。
6. 最后再跑一次自动化并重新 stage。
