# dsh-agent-deveco

DevEco Code **agent package** for DSH Agents. The package no longer creates runtimes, adapters, or provider routes itself; it contributes a default Agent definition to `dsh-agent-catalog`, which seeds it into the local definition table once. After seeding, DevEco Code is an ordinary Agent: editable and removable like any manually added Agent, and deleting it is not undone by the package still being installed. During development it can be installed through the separate `dsh-agent-deveco-bundle`; the release build folds it into `dsh-agents-bundle` as the explicit `agent-deveco` sub-bundle.

Defaults:

- default Agent id: `deveco`
- name: `DevEco Code`
- command: `deveco`
- args: `acp`
- modes: `plan`, `build`, `ask`, `goal` in Plan → Build → Ask → Goal order
- provider ids: `<id>-plan`, `<id>-build`, `<id>-ask`, `<id>-goal` (legacy `deveco-*` ids are preserved)
- default mode: `plan`
- capabilities: `session`, `modes`, `modelCatalog`, `approvalBridge`
- Windows: uses the shell so npm's `deveco.cmd` shim resolves

The default definition is registered with `ctx.agentCatalog.registerTemplate()`; the template itself is removed when the plugin unloads, while an already seeded local Agent persists in the catalog config. The CLI starts lazily on the first ACP session; loading the plugin does not require DevEco Code to be installed.

DevEco Code `0.3.0-stable` advertises `agentCapabilities.loadSession` and `sessionCapabilities.resume`; verified probes show that `session/resume` works after `session/close` and across CLI processes while retaining conversation context. The generic ACP runtime uses `session/resume` first and falls back to `session/load`, while the catalog persists DSH-to-ACP bindings for restart recovery.

DevEco also advertises `promptCapabilities.image: true` and `embeddedContext: true`. The generic runtime-llm adapter forwards DSH retained images as ACP image blocks and DSH user-global instructions as leading context; the real CLI probe answered a red test image with “红色” and followed an injected instruction context codeword. A follow-up probe without DSH context confirmed DevEco natively loads project `AGENTS.md` (answered `NATIVE-7421`), so project-level instruction sections are filtered out of DSH forwarding to avoid duplicate injection. No DevEco/OpenCode configuration is written by these per-request integrations.

Configuration keys: `runtimeId`, `displayName`, `command`, `args`, `env`, `cwd`, `shell`, `capabilities`, `version`, `modelContextWindow`, `discoverModels`.

The catalog's ACP backend probes DevEco's model list lazily through a temporary session. The fallback model id remains `__deveco_current__`; its display name is now `Current DevEco Code model`. The adapter advertises a large context window (default 1,000,000 tokens, overridable with `modelContextWindow`) because DevEco owns its own conversation context and DSH does not forward history.

DevEco Code is OpenCode-based and has its own long-conversation handling: `compaction.auto` defaults to true, models declare `limit.context`, and the CLI supports tool-output pruning, compaction tail turns, and token-exhaustion recovery. DevEco exposes its reasoning-intensity variants through ACP `thought_level`/`effort` config options; the generic catalog maps them to DSH reasoning efforts.

The Agent selector is provided by the generic `dsh-agent-mode` package. Seeded DevEco Code and locally added ACP agents appear in the same list and share the same Edit/Remove controls.

Limitations: no full DSH system prompt/tool/history forwarding, no DevEco tool-card projection, no auxiliary DSH model calls (titles/compaction/reviews), and no DSH Teams/subagent/Goal tool bridge yet. Deleted DSH session bindings are lazily cleaned. The v0.1.6 read-only DSH skills MCP bridge is opt-in and off by default for package-provided Agent definitions; when enabled it follows DSH skill visibility (including loaded consumer `excludedSkills` and `usable()` host affinity), and skill content enters the external Agent model context (including cloud models).
