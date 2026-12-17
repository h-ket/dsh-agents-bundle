# dsh-runtime-llm

Bridges a `dsh-agent-runtime` runtime into DSH's LLM provider seam.

`AgentRuntimeLlmAdapter` extends `@deepseek-ai/dsh-llm`'s `LlmAdapter` and serves one or more provider routes backed by the same runtime. Each route may pin a runtime mode and advertise its own model catalog. One DSH session maps to one runtime session shared across routes, so changing route (mode) or model keeps the runtime conversation.

The adapter forwards the newest direct user message (text and retained image blocks) plus unseen DSH user-global instruction context, streams runtime text/reasoning as DSH content blocks, switches runtime modes through `setMode`, switches runtime models and reasoning efforts through `selectModel` (a model's `runtimeModelId: null` means keep the runtime's current model), and answers permission requests through a callback (fail-closed reject by default).

Permission handling only answers with option ids offered by the event. A handler result is ignored if unknown; the fallback choice only considers `reject_once`/`reject_always`/`reject*` options. If no reject option exists, the adapter does not select an allow option: it cancels the runtime turn and ends with `RUNTIME_PERMISSION_UNAVAILABLE`.

Image input is opt-in through a `resolveImage` callback: when supplied, `listModels`/`resolveModel` advertise `inputModalities: ['text','image']` and retained image blocks are resolved into ordered `RuntimePromptInput.parts` with base64 data. The fallback `RuntimePromptInput.text` carries readable placeholders for legacy text-only runtimes. File blocks are projected to text handles by DSH before reaching the adapter.

For DSH `agent-instructions` messages with structured `changes`, only user-global sections (`$DSH_HOME/AGENTS.md`, `.agents/AGENTS.md`, execution-host home chains) are forwarded; project-level `AGENTS.md`/`CLAUDE.md` sections are omitted because external coding agents (verified with DevEco) load project instructions natively. Other `form: 'instructions'` messages without structured ownership are forwarded unchanged. Context is tracked by message id once per runtime session, then only when new context appears; a newly created/restored adapter instance replays the current context once. If a turn ends in error before producing any runtime activity, context ids stay pending and are retried on the next prompt; output or a non-error finish commits them. Retrying after an uncertain partial delivery can duplicate context once.

Optional `resolveMcpServers(dshSessionId)` supplies session-scoped `RuntimeMcpServer` declarations (used by the catalog's read-only DSH skills bridge). They are resolved before creating or resuming an external session and passed in both `createSession` and `resumeSession`; failure to start a bridge returns `RUNTIME_TOOL_BRIDGE_UNAVAILABLE`.

It advertises a context window for DSH model-switch compaction and passes model reasoning metadata to DSH. `prepareModels(provider)` can lazily replace a route's advertised catalog.

Optional durable bindings: pass `sessionBindings` (`load`/`save`/`remove`) and `sessionFingerprint` to persist DSH session → runtime session links. A new runtime instance loads a compatible binding and calls `runtime.resumeSession(sessionId, { cwd })` before prompting; new bindings are saved only when the runtime advertises the `resume` capability after connecting. Runtime mode/model/effort selection is applied after resume through the normal adapter path. A clearly dead or unsupported binding is removed and the current turn fails with `RUNTIME_RESUME_FAILED`; the next turn creates a new session. A transient failure keeps the binding for retry. Bindings whose runtimeId/cwd/fingerprint no longer match are discarded. Session persistence is best-effort: a missing store or store failures do not block normal prompting.

Known limits:

- Full DSH system prompts, tool definitions, skills catalogs, history, and tool results are not sent to the external runtime; only user-global DSH instruction context and the newest direct user message are forwarded.
- Project-level instructions are not forwarded by the adapter; an external agent must load them itself to see them. If the rendered mixed instruction context cannot be matched reliably to its structured changes, the original message is forwarded unchanged.
- Image support only forwards DSH-retained images through the supplied resolver; offloaded images become text placeholders. Instruction ids are process-local and are not persisted with session bindings, so a resumed session replays current context once.
- Runtime tool/plan events are not projected as DSH tool calls.
- MCP servers are only session-level transport configuration; this package does not implement MCP servers or tool execution itself. Tool calls performed by the external agent over MCP are not projected as DSH tool calls or cards.
- General DSH tool/team/goal bridges are not implemented; the read-only skills MCP bridge is provided opt-in by `dsh-agent-catalog`/`dsh-agent-tool-bridge` in v0.1.5. Image-offloaded and text-only runtime fallbacks are placeholders rather than errors.
- Auxiliary DSH model requests are rejected.
- No cross-provider history handoff or DSH Teams tool bridge yet.
- A provider route's current-model (`runtimeModelId: null`) selection combined with a newly requested reasoning effort still cannot apply the effort without an explicit model.
