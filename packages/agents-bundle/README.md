# dsh-agents-bundle

DSH bundle/install entry for DSH Agents.

`cordis.patch.yml` inserts:

- `dsh-agent-runtime` — the shared `ctx.agentRuntimes` registry;
- `dsh-agent-delegation` — experimental read-only review/delegation tools plus the scoped `presetToolFilter` helper (all execution tools default off);
- `dsh-agent-catalog` — the generic agent catalog, ACP backend, provider-route activation, and owner-only settings RPC;
- `dsh-agent-mode` — the generic Agent Mode client UI, including the Settings → Agents page (host half is a no-op).
- two `@deepseek-ai/dsh-agent-preset` rows — `agents-readonly-review` (only `read`/`glob`/`grep`) and `agents-spec-consistency` (no tools); each mounts `dsh-agent-delegation` in `presetToolFilter` mode so `ctx.tools.restrict` hides inherited host tools.

This source package is the development core bundle and the base for the release bundle. In `--split` development staging it contains no specialized Agent; DevEco Code is then installed separately from `dsh-agent-deveco-bundle`. There is no enabled/disabled state for Agents.

Default release staging composes this bundle and the DevEco development bundle into one `dsh-agents-bundle`:

- top-level `dsh.bundle.patch` is an ordered array of patch files;
- `subbundles.json` indexes explicit `core` and `agent-deveco` sub-bundles;
- each `subbundles/<id>/` keeps its own `bundle.json`, version, source bundle, package list, and `cordis.patch.yml`;
- Plugins still shows one `DSH Agents` card and a flat list of rows; sub-bundles are build/composition boundaries, not separately installable units.

The `release/locale/` metadata and `release/README.md` replace the source core metadata and README in the merged release artifact. Local workspace dependencies use `workspace:*`; the staging script verifies content manifests and rewrites them to self-contained file paths for local installation. The current experimental checkpoint is `0.2.0-alpha.2` (DSH `>=0.3.0-rc.4`): it includes the opt-in R1 read-only routing/executor and scoped presets, R1 evaluation/evidence tooling, paired synthetic smoke evidence, P0 metadata/dependency/acknowledgment gates, the read-only skills/Goal bridge, `secretEnv` references, and `session/list` reconciliation. Execution remains default-off and synthetic-evidence only; real DSH UI acceptance and real-user demand are still unverified.
