# dsh-agent-tool-bridge

Generic per-session HTTP MCP bridge for DeepSeek Harness. v0.1.5 exposes read-only DSH skills to external ACP Agents through a loopback-only Streamable HTTP MCP endpoint with a random per-session token.

The bridge has no DSH dependency: it consumes a small `SkillBridgeBackend` (`list` / `load`) and returns a `RuntimeMcpServer` HTTP declaration (`name: "dsh"`, tools `skills_list` and `skills_load`). It is intentionally read-only and stateless, supports repeated `initialize` requests on session resume, and tears down its HTTP listener on `close()`.

The official DSH `dsh-agent-catalog` package supplies the DSH skill lookup backend (`ctx.skills.list/get` with the session agent scope, working directory, host, and model-invocable filter), binds one bridge to each DSH session, passes its `mcpServers` entry to `dsh-runtime-acp` on create/resume, and closes it on session release or plugin disposal.

Not implemented in v0.1.5: general DSH tool execution, approval-bridged write/command tools, skills resource files, and DSH skill consumer exclusions/visibility controls beyond the model-invocable policy.
