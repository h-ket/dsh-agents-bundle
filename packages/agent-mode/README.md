# dsh-agent-mode

Generic Agent Mode UI for the DSH Web composer, plus the Settings → Agents management page.

## What it does

The client plugin reads Agent/Mode metadata from the Host `/dsh-agents` RPC channel and overlays the shipped composer controls:

- `conversation.input.right` / id `agent-mode`: **Agent** and **Mode** chips;
- `conversation.input.left` / id `agent-preset` (priority `-1`): hides the shipped preset chip;
- `conversation.input.model` (priority `-1`): **Model** chip;
- `conversation.hero.agentPreset` (priority `-1`): hides the shipped new-conversation preset chip;
- `conversation.session.header.actions` / id `agent-preset` (priority `-1`): hides the shipped header preset label;
- `settings.section` / id `agents` (order 25): Settings → Agents page.

The Agent menu contains DSH Native, seeded package-default Agents, and locally added ACP agents. DSH Native uses DSH presets as its modes; external agents use modes from the catalog. Provider ownership comes from catalog metadata, never from a provider-name prefix. Models are grouped by provider, with any `provider/` prefix removed from row and trigger labels.

The custom Model menu keeps the shipped two-level structure: trigger shows the model and current effort, the root has Model and Effort rows, and each drills into its own list.

## Agent management page

Settings → Agents lists all stored Agents in one list: defaults seeded from installed Agent packages and manually added Agents. There is no built-in/external label and no enable/disable switch. DSH Native is not shown on this page. Every Agent—including seeded DevEco Code—can be tested, edited, and removed directly. Package defaults are seeded into the local definition table once; after deletion they are not recreated while their package remains installed. Rows whose definition differs from a registered package default expose **Reset to default**, which replaces the definition in place; the toolbar’s “Restore package defaults” action re-adds missing package-default Agents without overwriting existing ones. The form edits name, description, ACP launch command/arguments, working directory, non-secret environment variables (`NAME=value` per line), secret credential references (`NAME=REF` per line), the system shell mode (Auto/On/Off), the DSH read-only tool bridge mode (Off / Skills / Skills + Goal) and discovered modes. “Test connection” asks the Host to open a temporary ACP session and return modes/models; saving without a test probes automatically. Every Agent row exposes Test connection, Edit, and Remove. Credential values and icons are not editable; only reference names are stored, and the form warns users not to put secrets in plain environment values.

At the top of the page, a “Get started” guide walks through Host readiness, available Agents, connection testing, and starting a new chat. It can be hidden and reopened via “Quick start”; the hidden state is stored in browser localStorage. When the Host is not loaded (for example after only reloading the client), the guide displays a full-restart instruction instead of the raw HTTP 405. The “New chat” action calls DSH `uiWorkspace.startSession()` when available and otherwise points to the sidebar button. Initialization is complete when the user selects an external Agent in a new session and receives the first reply.

The page uses DSH's `settings.section` slot, `ctx.locale` (zh/en with English fallback), and theme tokens. Composer labels and Settings/catalog errors are mapped through locale keys and Host error codes; raw Host exception text is not shown to users. All writes go through the Host catalog RPC; the client never edits the profile directly. The management RPC is owner-only.

## Lifecycle and reversibility

Both composer overlays use lower priority than shipped entries; unloading this plugin restores the shipped controls. The Settings page disappears when the plugin unloads. Agent definitions and active runtimes live in the Host `dsh-agent-catalog` plugin; removing that plugin removes all of its provider routes and closes its external sessions.

The Agent is fixed after the first turn. DSH Native also locks its Mode/Preset after the first turn; external agents keep their ACP mode switchable. Model selection remains movable.

Within a session, switching Agent or Mode reuses the last model and reasoning effort selected for the target Agent when the target model supports it; otherwise the target model's default effort is used. New sessions still follow DSH's current default model/effort.

Display metadata edits (name, description, defaultModeId) update the live catalog and refresh provider/model labels without restarting the runtime. Runtime-affecting edits (command, arguments, cwd, env/shell, modes, context window, discoverModels) rebuild the Agent; saving such an edit asks for confirmation because active sessions may be interrupted. Changing env/shell (like command/args/cwd) clears discovered modes so Test connection or save re-discovers them. Deleting a seeded default is a normal Agent removal and does not depend on the package lifecycle; Reset to default replaces edits in place.

The controls measure the composer row and collapse in this order when space runs out: **Model first**, then **Mode**, finally **Agent**. Accessibility names stay on the controls.

## Limitations

- Agents are ACP-only; plain environment variables, `secretEnv` credential references (`NAME=REF`) and the boolean system-shell mode are editable, while icons and custom shell types/executables are not. Only reference names are stored/transmitted; secrets stay in DSH `ctx.credentials`.
- The DSH tool bridge selector defaults to Off. “Skills (read-only MCP)” persists `toolBridge: 'skills'`; “Skills + Goal (read-only MCP)” persists `toolBridge: 'context'` (skills plus read-only current Goal). The change is runtime-affecting and requires restarting the Agent's runtime; returning to Off clears the setting. The Settings form language dictionaries are checked for key parity in tests.
- Deleting a seeded package default is persistent until “Restore package defaults” is invoked; restore only adds missing definitions and does not overwrite existing ones.
- Runtime-affecting edits or removal of an active Agent close that Agent's existing ACP sessions; metadata-only edits do not.
- The custom Model menu is an overlay, not the shipped model component; it does not reproduce the shipped search field. `/model` remains the shipped command.
- Agent locking is UI-level only; other model-selection surfaces can still switch providers across Agents.
- The Settings page and Agent/Mode/Model/Effort composer labels are localized zh/en; other registered locales currently fall back to the English dictionary.
