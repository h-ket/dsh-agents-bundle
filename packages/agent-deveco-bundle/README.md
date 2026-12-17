# dsh-agent-deveco-bundle

Development-only standalone DevEco Code agent bundle for DSH Agents. Default release staging composes this bundle into `dsh-agents-bundle` as the explicit `agent-deveco` sub-bundle, so release users do not install this directory separately.

`cordis.patch.yml` inserts the `dsh-agent-deveco` template plugin row. The shared `dsh-agent-catalog` service (provided by `dsh-agents-bundle`) activates the template as an ACP agent; this bundle does not include the catalog core or any DevEco runtime code.

## Install for development (`--split`)

1. Run `node scripts/workspace.mjs build`, then `node scripts/stage-local-bundle.mjs --split` (staging now rejects missing or stale build output).
2. Install and enable `dsh-agents-bundle` from `<repo>/dist/local/dsh-agents-bundle`.
3. In DSH Plugins add this package's local directory:
   - source/staged bundle path: `<repo>/dist/local/dsh-agent-deveco-bundle`
4. Fully restart DSH.

Do not install this standalone bundle together with the merged release `dsh-agents-bundle`; both insert the `agent-deveco` row.

DevEco Code's CLI (`deveco`) must be installed and logged in separately. The CLI is launched lazily, so installing this package alone does not start it.
