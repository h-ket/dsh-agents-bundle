# dsh-agent-catalog

Generic Host-side agent catalog for DSH Agents. It owns the local Agent definition table, seeds defaults contributed by installed Agent packages into that table, protocol backends, DSH runtime/provider activation, durable session bindings, and the owner-only management RPC used by the Settings page.

The package has no DevEco-specific code.

## What it provides

- `ctx.agentCatalog` service (Cordis `agentCatalog`):
  - `registerTemplate(template)`: an installed Agent package contributes a default definition, which is seeded into `customAgents` once; returns a disposer;
  - `registerBackend(backend)`: register a protocol backend; ACP is built in;
  - `list()`: views for all installed-package and local agents;
  - `probe(draft, signal)`: run a connection test and return modes/models with generated provider ids;
  - `save(draft, signal)` / `remove(id)`: edit or remove any stored Agent, including seeded package defaults, through `configEditor` and reconcile active agents;
  - `restoreDefaults()`: re-add missing package-default Agents without overwriting existing stored definitions;
  - `resetDefault(id)`: replace one modified package-default Agent with the currently registered package default, in place;
  - `idle()`: wait for queued reconciliation.
- `AgentDefinition` and `AgentTemplate` types: id, name, protocol, launch (`command/args/cwd/env/secretEnv/shell`), modes (`label`, optional ACP mode id, provider id), default mode, capabilities, context window, model-discovery flag and `toolBridge?: 'off' | 'skills' | 'context'` (default off). `secretEnv` maps target env names to DSH credential reference names; only references are stored.
- `AgentBackend` interface: `probe(definition, signal, context?)` and `activate()`. The built-in ACP backend wraps `dsh-runtime-acp` and `dsh-runtime-llm`; `createAcpAgentBackend(runtimeFactory?)` permits an embedded runtime factory. Each activated agent gets one shared runtime and one provider route per mode.
- The ACP backend supplies the runtime-LLM adapter with a `resolveImage` callback only when `ctx.attachments.readImage` is available; retained DSH image blocks become base64 prompt parts without writing Agent config. Without the service no resolver is injected, so the adapter advertises text-only modality. The adapter also forwards DSH `agent-instructions` user-global context, deduplicated by message id and persisted with the session binding (M1c, bounded to 128 ids; content-digest fallback), filtering out project-level instruction sections that external agents load natively.
- When an Agent enables `toolBridge: 'skills'` or `'context'`, the ACP backend lazily starts one `dsh-agent-tool-bridge` loopback HTTP MCP server per DSH session, passes its `mcpServers` declaration on session create/resume, caches it per session, closes it on `releaseSession`/Agent rebuild/plugin disposal and reopens on the next turn. The skills adapter mirrors DSH's own tool visibility: agent scope, cwd/host lookup, `modelInvocable`, loaded `dsh-tool-skill` consumer `excludedSkills` (union, fail-closed), and `usable()` resource-host affinity while host switching is disabled; incomplete snapshots are reported. The `context` mode additionally exposes read-only `goal_get` from `ctx.goals.get(agent)` (id, revision, objective, phase, activation, rounds, block reason, updatedAt); no Goal mutation/write/execute tools are registered.
- Secrets: `launch.secretEnv` references are validated (identifier grammar, no overlap with plain `env`) and resolved through DSH `ctx.credentials` at every process spawn/reconnect. Missing credentials service, unset reference or resolution failure fails closed; errors include only the target variable name, never the secret value. Values never appear in definitions, AgentView, fingerprints, logs or RPC responses.
- Probe calls (including the automatic probe during `save`) are cancellable and share a timeout configured by `probeTimeoutMs` (default `30000` ms); failures distinguish `probe-timeout`, `probe-cancelled`, and a missing CLI command.
- There is no enabled/disabled state. An Agent is active while its definition is stored in `customAgents`; package defaults are seeded there once and then treated exactly like manually added Agents. Unseeded template defaults remain as a fallback only when seeding cannot write config.
- `AgentSessionBindingStore` uses the optional Host `ctx.storageDomain` service to persist DSH session bindings in the plugin-owned domain `dsh_agents_sessions`, including optional bounded `instructionIds` for M1c; without the service the store degrades to a no-op and warns once. When the `agents` service is available and the DSH session no longer exists, `load()` lazily deletes its stale binding.
- Browser RPC at `/dsh-agents` using Host `ctx.connection.rpc`: endpoints `list`, `probe`, `save`, `remove`, `restoreDefaults`, `resetDefault`. The handler rejects non-owner peers. DSH's generated `ctx.remote.*` namespaces are build-time fixed, so this plugin uses the lower-level connection RPC channel.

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

The Settings Agents page edits every stored definition through `configEditor`; `save`/`remove`/`restoreDefaults`/`resetDefault` and seeding are serialized through an internal config queue and derive results from the callback's current config, so concurrent writes do not overwrite each other. `save` fails closed if existing provider ids cannot be verified. Mode provider ids are persistent session data: keep them stable when editing an agent. `seededDefaults` records template ids already seeded so deleting a seeded Agent does not make a still-installed package recreate it; `restoreDefaults` explicitly adds back missing package defaults, while `resetDefault` replaces an existing modified definition with the current package default. Definitions contributed by installed packages have no built-in/external category.

## Lifecycle

- Seeding and config changes are reconciled by diff; unchanged agents keep their runtime and ACP sessions, while changed or removed agents are unloaded.
- Name, description, and defaultModeId are display metadata: changing them updates the live view and refreshes provider display names through the LLM adapter without unloading the runtime or closing existing ACP sessions. Runtime-affecting fields (protocol, launch, modes, capabilities, version, metadata, context window, discoverModels, toolBridge) still rebuild the Agent.
- Each active adapter receives a session binding store and a launch-configuration fingerprint (protocol/platform/command/args/cwd/env/shell hash; no env values persisted). New sessions are saved only when the runtime advertises `resume` capability after connecting; later runtime instances try `resumeSession` on the next prompt for the same DSH session. Bindings survive DSH restart and `session/disposed`, and are invalidated when a launch-affecting configuration changes.
- Image reads and user-global instruction forwarding are per-request, in-memory operations; this package does not write DSH profile or external Agent configuration for either capability.
- `session/disposed` releases the corresponding runtime session for every active agent without deleting the durable binding.
- Each active agent registers one runtime through `dsh-agent-runtime` and one adapter through `ctx.llm.registerAdapter`; this package does not modify DSH core files.
- DSH working-directory and approval bridging are supplied to the protocol backend as callbacks. The approval bridge maps DSH's `allowed-once` only to an ACP `allow_once` option (never `allow_always`) and returns no option when no reject option is offered, so the adapter fails closed. It does not pass an ACP `toolCallId` as DSH `ApprovalRequest.callId` because tool-call projection does not exist yet; `toolName` prefers the ACP machine `name` and only sends `reason` when it differs.

## Limitations

- Only the ACP protocol backend is implemented in v0.1.7.
- Definitions expose non-secret environment variables, `secretEnv` credential references and the system shell toggle in Settings; icon editing is not supported yet. Secrets must use `secretEnv` references, not plain `launch.env`.
- Images require `ctx.attachments`; when it is absent the adapter stays text-only. An ACP agent that does not advertise `promptCapabilities.image` receives text placeholders.
- Editing runtime-affecting fields of an active Agent, or removing it, closes that Agent's current ACP sessions. Sessions pinned to removed provider routes must choose another model.
- Deleting a seeded package default is persistent until `Restore package defaults` is invoked; restoration only adds missing definitions and never overwrites edited ones.
- Session resume requires an ACP agent supporting `session/resume` or `session/load` and an available `storageDomain` for persistence; otherwise the adapter falls back to a new runtime session. Stale bindings are cleaned lazily only when the `agents` service can report that the DSH session is gone.
- Editing definitions requires a profile with `configEditor`; a composition without it can list agents but cannot save changes.
- DSH approval cannot express a persistent "always allow" grant; only one-shot grants are bridged. External ACP permission requests without a reject option are cancelled rather than approved, and persistent allow policies remain future work.
- The v0.1.7 read-only context bridge exposes skills and, in `context` mode, the current Goal; it never exposes general DSH tools, write/command operations, subagent/team bridges, Goal mutations, tool cards or history handoff. It mirrors `modelInvocable`, agent scope/cwd/host, loaded consumer `excludedSkills` and `usable()` host affinity, and reports incomplete skill snapshots, but skill relative resources are not bridged. `excludedSkills` uses the union across currently loaded consumers, which can over-filter when presets differ (fail-closed). Skill/Goal content crosses into the external Agent's model context (including cloud models) when the bridge is enabled. DevEco MCP tool calls do not raise ACP permission requests, so safety relies on the read-only tool set, per-session loopback token and host-side constraints; external Agents' own tools remain governed by their own permission modes, not the DSH sandbox.
- The skills MCP server is a minimal hand-written Streamable HTTP subset (JSON responses, GET 405, no progress/resources/prompts); response text is truncated at configurable limits. Callbacks/cleanup errors are isolated so a single reconcile failure does not poison the queue.
