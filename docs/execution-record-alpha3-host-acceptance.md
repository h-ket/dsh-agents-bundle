# alpha.3 Host 级隔离验收记录（部分）

> 日期：2026-12-24。对象：本地 staged `dsh-agents-bundle@0.2.0-alpha.2`；宿主为已安装 DSH `0.3.0-rc.5`（Windows）。这是 **Host 安装/组合/启动部分验收**，不是完整真实桌面 GUI 验收，不代表 alpha.3 已通过。

## 环境与安全范围

- 宿主 CLI：`dsh 0.3.0-rc.5`（安装版实际返回；开发 devDependencies 与 metadata 基线仍钉 `0.3.0-rc.4`；engines 允许 `>=0.3.0-rc.4 <0.4.0-0`，本次没有把测试基线升到 rc.5）。
- staged 包来自 `dist/local/dsh-agents-bundle`（自包含 release 单 bundle）。
- 使用工作区内独立临时目录 `.tmp/alpha3-dsh-home` 作为 `DSH_HOME`，没有修改用户自己的 DSH profile/配置。
- 没有调用真实模型、没有触发 DevEco 外部会话或工具写操作；没有把凭据内容、认证 URL 或会话转储写入仓库/文档或作为最终摘录。

## 已实跑

1. 用 DSH 自带 CLI 安装 staged bundle 到隔离 profile：
   - `dsh plugin --profile web add <绝对 dist 路径>` → exit 0；输出确认加入 `dsh-agents-bundle 0.2.0-alpha.2`。
   - 隔离 profile 的 `package.json` 将 `dsh-agents-bundle` 列入 `dsh.profile.bundles`，与内置 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app` 同列。
2. 组合配置：
   - `dsh --profile web --dump-config` → exit 0。
   - 输出出现 `# == dsh-agents-bundle` 层，以及 `dsh-agent-runtime`、`dsh-agent-delegation`、`agent-catalog`（`dsh-agent-catalog`）、`agent-mode`（`dsh-agent-mode`）、`dsh-agent-deveco` 等组合条目。输出为组合配置文本，不证明每个运行时路径都执行成功。
3. Web 宿主启动：
   - `dsh web --no-open --port 0` 在该隔离 `DSH_HOME` 下成功监听回环端口；带启动 token 请求根页面得到 HTTP 200（约 52 KB HTML）。
   - 返回 HTML 中 `dsh-agent-mode` 出现 5 次，说明网页端加载清单包含本客户端 bundle；本步骤未检查页面渲染/交互。
   - 从启动到停止前没有观察到插件加载错误输出；随后终止测试服务器。未把含 token 的 URL 写入仓库。
4. `node scripts/compat-probe.mjs` → exit 0，但输出明确 `runtimeChecks: skipped`（普通 Node 读不到 DSH 安装源码），因此**没有**证明 rc.5 运行期源码契约全部核验；dev 包仍标 rc.4。

## 敏感数据与清理

- 启动 Web 宿主后，临时 `DSH_HOME` 内出现 `.credentials.yaml`。本次**没有读取、打印或复制其内容**，也不推断 `DSH_HOME` 能隔离凭据；这一点必须与真实用户凭据隔离策略分开确认。
- 已终止测试服务器并递归删除整个 `.tmp/alpha3-dsh-home`；工作区 `.tmp` 下没有残留凭据类文件，删除后没有遗留 `dsh`/测试 node/bun 进程。
- 本记录不保存凭据、URL token、原始凭据文件或会话数据。

## 仍未验证（不能算通过）

- 真实 DSH 桌面窗口的视觉渲染、Settings → Agents、composer chips、引导、确认弹窗与可访问性；
- 通过 **Plugins → Add plugin** 安装、重启后的卸载/禁用/恢复默认与可逆性；
- 真实 ACP Agent 添加/测试连接/编辑/保存/重置/删除，会话文本/图片输入、模式/模型切换、断连重连、DSH/CLI 重启后的 `session/resume`/`session/load`；
- `skills`/`context` 只读桥、`goal_get`、`secretEnv` 引用解析和缺失/无效 fail-closed；
- 外部 ACP 权限拒绝前提与显式确认路径，失败/取消清理与真实资源释放；
- 真实模型 smoke、远端 GitHub Actions 的 Ubuntu/Windows job、`frozen-lockfile` 在远端的结果。

## 结论

在已安装的 DSH rc.5 Windows CLI 上，alpha.2 staged bundle 已实际通过**隔离 profile 安装、组合配置与 Web Host 启动/首页清单**这一子集；开发版 rc.4 钉版与 rc.5 宿主之间未观察到加载阻断。该结果不能替代真实桌面 GUI、ACP 端到端行为或远端 CI，alpha.3 的 WP1/WP2 仍保持未完成，版本号继续保持 `0.2.0-alpha.2`。
