# dsh-agents-bundle

DSH bundle/install entry for DSH Agents.

`cordis.patch.yml` inserts:

- `dsh-agent-runtime` — the shared `ctx.agentRuntimes` registry;
- `dsh-agent-catalog` — the generic agent catalog, ACP backend, provider-route activation, and owner-only settings RPC;
- `dsh-agent-mode` — the generic Agent Mode client UI, including the Settings → Agents page (host half is a no-op).

This source package is the development core bundle and the base for the release bundle. In `--split` development staging it contains no specialized Agent; DevEco Code is then installed separately from `dsh-agent-deveco-bundle`. There is no enabled/disabled state for Agents.

Default release staging composes this bundle and the DevEco development bundle into one `dsh-agents-bundle`:

- top-level `dsh.bundle.patch` is an ordered array of patch files;
- `subbundles.json` indexes explicit `core` and `agent-deveco` sub-bundles;
- each `subbundles/<id>/` keeps its own `bundle.json`, version, source bundle, package list, and `cordis.patch.yml`;
- Plugins still shows one `DSH Agents` card and a flat list of rows; sub-bundles are build/composition boundaries, not separately installable units.

The `release/locale/` metadata and `release/README.md` replace the source core metadata and README in the merged release artifact. Local workspace dependencies use `workspace:*`; the staging script rewrites them to self-contained file paths for local installation. v0.1.4 adds image input forwarding and DSH user-global instruction context forwarding without persistent config changes; project-level instructions stay with the external agent's native loader. Real DSH image/context acceptance still needs live verification.
