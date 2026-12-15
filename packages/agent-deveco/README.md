# dsh-agent-deveco

DSH plugin that registers DevEco Code as an ACP runtime and as four DSH LLM provider routes (one per DevEco agent mode).

Defaults:

- runtime id: `deveco`
- command: `deveco`
- args: `acp`
- capabilities: `session`, `modes`, `modelCatalog`, `approvalBridge`
- Windows: uses the shell so npm's `deveco.cmd` shim resolves

The CLI starts lazily on the first session; loading the plugin does not require DevEco Code to be installed. `dsh-agent-runtime` must be mounted first (the plugin injects `agentRuntimes`).

Configuration keys: `runtimeId`, `displayName`, `command`, `args`, `env`, `cwd`, `shell`, `capabilities`, `version`, `modelContextWindow`, `discoverModels`.

It registers `<runtimeId>-build`, `<runtimeId>-ask`, `<runtimeId>-goal`, and `<runtimeId>-plan` (e.g. `deveco-plan`) through `ctx.llm`. Each route pins that DevEco ACP mode and advertises DevEco's own model list, discovered from the ACP session `configOptions` via a temporary probe session (`discoverModels: false` skips the probe). The `Current DevEco model` fallback keeps the runtime's configured model.

The four routes share one adapter and one DSH-session → ACP-session map, so switching route for the same DSH session switches the ACP mode on the same DevEco session. DSH's approval service receives ACP permission requests; requests are rejected when approval is unavailable. All registrations are removed and the CLI process is closed when the plugin fiber unloads. Existing sessions pinned to the old `deveco` provider (or a removed route) must reselect a model.

The adapter advertises a large context window (default 1,000,000 tokens, overridable with `modelContextWindow`) because DevEco owns its own conversation context and DSH does not forward its history. This avoids DSH's model-switch compaction trying to summarize a history that is not sent to DevEco.

DevEco Code is OpenCode-based and has its own long-conversation handling: `compaction.auto` defaults to true, models declare `limit.context`, and the CLI supports tool-output pruning, compaction tail turns, and token-exhaustion recovery. DevEco exposes its reasoning-intensity variants through ACP `thought_level`/`effort` config options; the bridge maps them to DSH reasoning efforts.

Limitations: no DSH system prompt/tool/history forwarding, no DevEco tool-card projection, no auxiliary DSH model calls (titles/compaction/reviews), no image/file prompts, and no DSH Teams tool bridge yet. The top-level Agent Mode selector UI is also not implemented; the four routes currently appear directly in DSH's model picker.
