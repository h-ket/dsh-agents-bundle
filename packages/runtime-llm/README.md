# dsh-runtime-llm

Bridges a `dsh-agent-runtime` runtime into DSH's LLM provider seam.

`AgentRuntimeLlmAdapter` extends `@deepseek-ai/dsh-llm`'s `LlmAdapter` and serves one or more provider routes backed by the same runtime. Each route may pin a runtime mode and advertise its own model catalog. One DSH session maps to one runtime session shared across routes, so changing route (mode) or model keeps the runtime conversation.

The adapter forwards only the newest direct user message, streams runtime text/reasoning as DSH content blocks, switches runtime modes through `setMode`, switches runtime models and reasoning efforts through `selectModel` (a model's `runtimeModelId: null` means keep the runtime's current model), and answers permission requests through a callback (fail-closed reject by default). It advertises a context window for DSH model-switch compaction and passes model reasoning metadata to DSH. `prepareModels(provider)` can lazily replace a route's advertised catalog.

Known limits:

- DSH system prompts, tool definitions, history, and tool results are not sent to the external runtime.
- Runtime tool/plan events are not projected as DSH tool calls.
- Auxiliary DSH model requests are rejected.
- No cross-provider history handoff or DSH Teams tool bridge yet.
