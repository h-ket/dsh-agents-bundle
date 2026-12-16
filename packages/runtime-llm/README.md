# dsh-runtime-llm

Bridges a `dsh-agent-runtime` runtime into DSH's LLM provider seam.

`AgentRuntimeLlmAdapter` extends `@deepseek-ai/dsh-llm`'s `LlmAdapter` and serves one or more provider routes backed by the same runtime. Each route may pin a runtime mode and advertise its own model catalog. One DSH session maps to one runtime session shared across routes, so changing route (mode) or model keeps the runtime conversation.

The adapter forwards only the newest direct user message, streams runtime text/reasoning as DSH content blocks, switches runtime modes through `setMode`, switches runtime models and reasoning efforts through `selectModel` (a model's `runtimeModelId: null` means keep the runtime's current model), and answers permission requests through a callback (fail-closed reject by default). It advertises a context window for DSH model-switch compaction and passes model reasoning metadata to DSH. `prepareModels(provider)` can lazily replace a route's advertised catalog.

Optional durable bindings: pass `sessionBindings` (`load`/`save`/`remove`) and `sessionFingerprint` to persist DSH session → runtime session links. A new runtime instance loads a compatible binding and calls `runtime.resumeSession(sessionId, { cwd })` before prompting; new bindings are saved only when the runtime advertises the `resume` capability after connecting. Runtime mode/model/effort selection is applied after resume through the normal adapter path. A clearly dead or unsupported binding is removed and the current turn fails with `RUNTIME_RESUME_FAILED`; the next turn creates a new session. A transient failure keeps the binding for retry. Bindings whose runtimeId/cwd/fingerprint no longer match are discarded. Session persistence is best-effort: a missing store or store failures do not block normal prompting.

Known limits:

- DSH system prompts, tool definitions, history, and tool results are not sent to the external runtime.
- Runtime tool/plan events are not projected as DSH tool calls.
- Auxiliary DSH model requests are rejected.
- No cross-provider history handoff or DSH Teams tool bridge yet.
- A provider route's current-model (`runtimeModelId: null`) selection combined with a newly requested reasoning effort still cannot apply the effort without an explicit model.
