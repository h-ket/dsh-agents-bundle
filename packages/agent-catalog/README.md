# dsh-agent-catalog

Generic Host-side agent catalog for DSH Agents. It owns Agent definitions from installed Agent packages and local definitions, protocol backends, DSH runtime/provider activation, and the owner-only management RPC used by the Settings page.

The package has no DevEco-specific code.

## What it provides

- `ctx.agentCatalog` service (Cordis `agentCatalog`):
  - `registerTemplate(template)`: an installed Agent package contributes a definition; returns a disposer;
  - `registerBackend(backend)`: register a protocol backend; ACP is built in;
  - `list()`: views for all installed-package and local agents;
  - `probe(draft, signal)`: run a connection test and return modes/models with generated provider ids;
  - `save(draft, signal)` / `remove(id)`: persist local definitions in `customAgents` through `configEditor` and reconcile active agents;
  - `idle()`: wait for queued reconciliation.
- `AgentDefinition` and `AgentTemplate` types: id, name, protocol, launch (`command/args/cwd/env/shell`), modes (`label`, optional ACP mode id, provider id), default mode, capabilities, context window and model-discovery flag.
- `AgentBackend` interface: `probe()` and `activate()`. The built-in ACP backend wraps `dsh-runtime-acp` and `dsh-runtime-llm`; each activated agent gets one shared runtime and one provider route per mode.
- There is no enabled/disabled state. An Agent is active whenever its definition is contributed by an installed package or stored in `customAgents`.
- Browser RPC at `/dsh-agents` using Host `ctx.connection.rpc`: endpoints `list`, `probe`, `save`, `remove`. The handler rejects non-owner peers. DSH's generated `ctx.remote.*` namespaces are build-time fixed, so this plugin uses the lower-level connection RPC channel.

## Configuration

The plugin owns the volatile config field:

```yaml
- id: agent-catalog
  name: dsh-agent-catalog
  config:
    customAgents:
      - id: my-agent
        name: My Agent
        protocol: acp
        launch:
          command: my-agent
          args: [acp]
        modes:
          - id: default
            label: Default
            providerId: my-agent-default
```

The Settings Agents page edits local definitions in this array through `configEditor`; `save`/`remove` use the plugin's own fiber entry, so saving also works from manual profile configuration. Mode provider ids are persistent session data: keep them stable when editing an agent. Definitions contributed by installed packages are merged into the same catalog and do not have a built-in/external category.

## Lifecycle

- Template and config changes are reconciled by diff; unchanged agents keep their runtime and ACP sessions, while changed or removed agents are unloaded.
- Each active agent registers one runtime through `dsh-agent-runtime` and one adapter through `ctx.llm.registerAdapter`; this package does not modify DSH core files.
- `session/disposed` releases the corresponding runtime session for every active agent.
- DSH working-directory and approval bridging are supplied to the protocol backend as callbacks.

## Limitations

- Only the ACP protocol backend is implemented in v0.1.1.
- Local definitions do not expose environment-variable, secret, shell or icon editing in the Settings UI yet; existing launch fields are preserved.
- Editing or removing an active local agent closes that agent's current ACP sessions. Sessions pinned to removed provider routes must choose another model.
- Editing definitions requires a profile with `configEditor`; a composition without it can list agents but cannot save changes.
