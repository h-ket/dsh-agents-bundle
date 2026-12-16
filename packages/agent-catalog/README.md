# dsh-agent-catalog

Generic Host-side agent catalog for DSH Agents. It owns the local Agent definition table, seeds defaults contributed by installed Agent packages into that table, protocol backends, DSH runtime/provider activation, and the owner-only management RPC used by the Settings page.

The package has no DevEco-specific code.

## What it provides

- `ctx.agentCatalog` service (Cordis `agentCatalog`):
  - `registerTemplate(template)`: an installed Agent package contributes a default definition, which is seeded into `customAgents` once; returns a disposer;
  - `registerBackend(backend)`: register a protocol backend; ACP is built in;
  - `list()`: views for all installed-package and local agents;
  - `probe(draft, signal)`: run a connection test and return modes/models with generated provider ids;
  - `save(draft, signal)` / `remove(id)`: edit or remove any stored Agent, including seeded package defaults, through `configEditor` and reconcile active agents;
  - `restoreDefaults()`: re-add missing package-default Agents without overwriting existing stored definitions;
  - `idle()`: wait for queued reconciliation.
- `AgentDefinition` and `AgentTemplate` types: id, name, protocol, launch (`command/args/cwd/env/shell`), modes (`label`, optional ACP mode id, provider id), default mode, capabilities, context window and model-discovery flag.
- `AgentBackend` interface: `probe()` and `activate()`. The built-in ACP backend wraps `dsh-runtime-acp` and `dsh-runtime-llm`; each activated agent gets one shared runtime and one provider route per mode.
- Probe calls (including the automatic probe during `save`) are cancellable and share a timeout configured by `probeTimeoutMs` (default `30000` ms); failures distinguish `probe-timeout`, `probe-cancelled`, and a missing CLI command.
- There is no enabled/disabled state. An Agent is active while its definition is stored in `customAgents`; package defaults are seeded there once and then treated exactly like manually added Agents. Unseeded template defaults remain as a fallback only when seeding cannot write config.
- Browser RPC at `/dsh-agents` using Host `ctx.connection.rpc`: endpoints `list`, `probe`, `save`, `remove`. The handler rejects non-owner peers. DSH's generated `ctx.remote.*` namespaces are build-time fixed, so this plugin uses the lower-level connection RPC channel.

## Configuration

The plugin owns the volatile config field:

```yaml
- id: agent-catalog
  name: dsh-agent-catalog
  config:
    probeTimeoutMs: 30000
    seededDefaults:
      - my-agent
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

The Settings Agents page edits every stored definition through `configEditor`; `save`/`remove`/`restoreDefaults` use the plugin's own fiber entry, so saving also works from manual profile configuration. Mode provider ids are persistent session data: keep them stable when editing an agent. `seededDefaults` records template ids already seeded so deleting a seeded Agent does not make a still-installed package recreate it; `restoreDefaults` explicitly adds back missing package defaults while leaving existing Agent definitions untouched. Definitions contributed by installed packages have no built-in/external category.

## Lifecycle

- Seeding and config changes are reconciled by diff; unchanged agents keep their runtime and ACP sessions, while changed or removed agents are unloaded.
- Name, description, and defaultModeId are display metadata: changing them updates the live view and refreshes provider display names through the LLM adapter without unloading the runtime or closing existing ACP sessions. Runtime-affecting fields (protocol, launch, modes, capabilities, version, metadata, context window, discoverModels) still rebuild the Agent.
- Each active agent registers one runtime through `dsh-agent-runtime` and one adapter through `ctx.llm.registerAdapter`; this package does not modify DSH core files.
- `session/disposed` releases the corresponding runtime session for every active agent.
- DSH working-directory and approval bridging are supplied to the protocol backend as callbacks.

## Limitations

- Only the ACP protocol backend is implemented in v0.1.2.
- Definitions do not expose environment-variable, secret, shell or icon editing in the Settings UI yet; existing launch fields are preserved.
- Editing runtime-affecting fields of an active Agent, or removing it, closes that Agent's current ACP sessions. Sessions pinned to removed provider routes must choose another model.
- Deleting a seeded package default is persistent until `Restore package defaults` is invoked; restoration only adds missing definitions and never overwrites edited ones.
- Editing definitions requires a profile with `configEditor`; a composition without it can list agents but cannot save changes.
