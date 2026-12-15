# dsh-runtime-acp

Agent Client Protocol runtime adapter for DSH Agents, built on `@agentclientprotocol/sdk` v1.

Implemented:

- stdio transport (lazy child spawn) and in-process transport for tests;
- ACP initialize, session/new, session/prompt;
- translation of message/thought chunks, tool calls, plans, mode changes, usage/other updates;
- `session/set_mode`, `session/cancel`;
- `session/request_permission` bridge through `RuntimeEvent` and `respondPermission()`;
- model catalog from `session/new` or `load` `configOptions` (`category: "model"`), and
  `session/set_config_option` through `selectModel()`;
- reasoning levels from `configOptions` `category: "thought_level"` (DevEco's `effort` option), including `_meta.defaultEffort`;
- `createSession({ model })` applies the advertised model config option before the first prompt.

Not implemented yet:

- `session/load` / resume;
- tool bridge and team/subagent bridge;
- full fs/terminal client capabilities.

The runtime currently advertises `session`, `modes`, `modelCatalog`, and `approvalBridge`, which places it at capability tier C under the project's current tier rules (resume, tool bridge, subagents, and teams are not implemented).

```ts
import { AcpAgentRuntime, StdioAcpTransport } from 'dsh-runtime-acp'

const runtime = new AcpAgentRuntime({
  id: 'deveco',
  displayName: 'DevEco Code',
  transport: new StdioAcpTransport({ command: 'deveco', args: ['acp'] }),
})
```
