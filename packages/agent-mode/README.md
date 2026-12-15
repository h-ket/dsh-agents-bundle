# dsh-agent-mode

Reversible Agent → Mode → Model overlay for the DSH Web composer.

## What it does

It overlays the two shipped composer seats with native-looking chips:

- `conversation.input.right` / id `agent-mode`: **Agent** (DSH / DevEco Code) and **Mode**, right-aligned before the submit action. Mode lists DSH presets for DSH, or Plan / Build / Ask / Goal for DevEco Code.
- `conversation.input.left` / id `agent-preset` (priority `-1`): a no-op that hides the shipped left preset chip while the Agent/Mode control is on the right.
- `conversation.input.model` (priority `-1`): **Model**. It lists native DSH provider models for DSH, or only the selected DevEco mode's models for DevEco Code.
- `conversation.hero.agentPreset` (priority `-1`): the shipped new-conversation hero preset chip is hidden while this plugin is active; the composer's Agent/Mode control is the single entry. The shipped chip returns when the plugin unloads.
- `conversation.session.header.actions` / id `agent-preset` (priority `-1`): the shipped session-header preset label is hidden while this plugin is active, so a fixed "标准模式" label does not appear above the conversation.

Selecting DevEco Code switches the session to the selected DevEco provider route and a default DevEco model. The Mode chip then lists the four DevEco ACP modes; changing it switches the same ACP session's mode. The Model chip is scoped to the selected DevEco route.

Models are grouped by provider in the menu, like the shipped DSH model menu. For external agents, a model id with a `provider/model` prefix is shown under that provider; otherwise its provider route name is used. The provider prefix is removed from each row and from the trigger label, because the provider group heading already carries it.

Agent mutability follows the chosen session state: Agent is fixed after the first turn. DSH Native keeps its preset/Mode fixed (Mode chip disabled); DevEco Code keeps its ACP mode switchable. Model selection remains moveable for both agents.

A locked control is rendered as a static block with normal text colour and no chevron; it is not a dimmed disabled button.

Within a session, switching Agent or Mode reuses the last model and reasoning effort selected for the target Agent when the target model supports it; otherwise the target model's default effort is used. New sessions still follow DSH's current default model/effort.

The controls measure the composer row and collapse in this order when space runs out: **Model first**, then **Mode**, finally **Agent**. Each control keeps its icon and loses its label only when that stage is needed to keep the trailing group on one line; wider rows restore labels in reverse order. Accessibility names stay on the controls.

## Reversibility

Both registrations use a lower priority than the shipped entries; the shipped preset and model controls render again as soon as this plugin unloads. The plugin adds no Host state and does not modify DSH files. `ctx.modelDirectories`, `ctx.sessions`, and `ctx.remote.agentPresets` are used read/write through their public client faces.

## Limitations

- The custom model menu follows the shipped two-level format: the trigger shows the model and current effort, the root menu has Model and Effort rows, and each drills into its own list. It does not reproduce the shipped search field. `/model` remains the shipped command.
- The custom Model menu is a UI overlay, not the shipped model component.
- Agent locking is UI-level only; other model-selection surfaces can still switch providers across Agents.
- The DevEco provider prefix is hard-coded as `deveco-`; custom runtime ids are not recognized by this UI yet.
- UI text is not localized yet.
