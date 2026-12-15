# dsh-agent-runtime

Core runtime registry and protocol-neutral contract for DSH Agents.

- Exports the `AgentRuntime` interface, `RuntimeEvent` union, capability helpers, `MockAgentRuntime`, and the `AgentRuntimeRegistry` Cordis service (`ctx.agentRuntimes`).
- A runtime advertises capabilities; the registry rejects calls whose capability is not both advertised and implemented.
- `runtimeTier()` derives the coarse A/B/C integration tier from advertised capabilities.

```ts
import AgentRuntimeRegistry, { MockAgentRuntime } from 'dsh-agent-runtime'

const context = new Context()
await context.plugin(AgentRuntimeRegistry)
const unregister = context.agentRuntimes.register(new MockAgentRuntime())
```

Run `node --test --test-isolation=none test/registry.test.mjs` from this package after building.
