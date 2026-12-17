# dsh-runtime-acp

Agent Client Protocol runtime adapter for DSH Agents, built on `@agentclientprotocol/sdk` v1.

Implemented:

- stdio transport (lazy child spawn) and in-process transport for tests;
- ACP initialize, session/new, session/prompt;
- partial translation of message/thought chunks, tool calls, plans, mode changes, usage/other updates (tool-call payload is a subset and is not projected to DSH tool cards yet);
- `session/set_mode`, `session/cancel`;
- `session/request_permission` bridge through `RuntimeEvent` and `respondPermission()`, validating that the answer option belongs to the pending request;
- model catalog from `session/new` or `load` `configOptions` (`category: "model"`), and
  `session/set_config_option` through `selectModel()`;
- reasoning levels from `configOptions` `category: "thought_level"` (DevEco's `effort` option), including `_meta.defaultEffort`;
- `createSession({ model })` applies the advertised model config option before the first prompt;
- `resumeSession(sessionId, options)`: prefers `session/resume`, falls back to `session/load`, reattaches `session/update` routing after reconnect, and applies requested mode/model/reasoning effort before use;
- ordered text/image `RuntimePromptInput.parts` mapped to ACP `text`/`image` content blocks; images are sent only when the agent advertises `promptCapabilities.image`, otherwise they become readable text placeholders.

Not implemented yet:

- tool bridge and team/subagent bridge;
- full fs/terminal client capabilities.

The runtime starts with `session`, `modes`, `modelCatalog`, and `approvalBridge`. After ACP `initialize`, it adds `resume` when the connected agent advertises `sessionCapabilities.resume` or `loadSession`; such a runtime reaches tier B (tool bridge, subagents, and teams remain unimplemented). Agents supporting neither resume nor load reject `resumeSession` with `CAPABILITY_UNSUPPORTED`.

The pinned ACP SDK (2.15.0) exposes the raw `session/resume`/`session/load` methods but no public resume session builder. The runtime uses the same internal active-session update attachment as `buildSession` and verifies routing with in-process ACP agent tests.

```ts
import { AcpAgentRuntime, StdioAcpTransport } from 'dsh-runtime-acp'

const runtime = new AcpAgentRuntime({
  id: 'deveco',
  displayName: 'DevEco Code',
  transport: new StdioAcpTransport({ command: 'deveco', args: ['acp'] }),
})
```
