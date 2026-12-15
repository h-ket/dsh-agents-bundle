# dsh-agents-bundle

DSH bundle/install entry for DSH Agents.

`cordis.patch.yml` inserts:

- `dsh-agent-runtime` — the shared `ctx.agentRuntimes` registry;
- `dsh-agent-deveco` — the DevEco Code ACP runtime and its four DSH LLM provider routes;
- `dsh-agent-mode` — the prototype Agent Mode client control (host half is a no-op).

This package is intentionally thin. Individual agent integrations and capability packs are separate packages so new agents do not change this bundle.

Current status: manifest, locale metadata, and patch are tested, but the bundle has not been installed into a live DSH profile yet. Local workspace dependencies use `workspace:*`; packaging/publishing needs to rewrite those specifiers.
