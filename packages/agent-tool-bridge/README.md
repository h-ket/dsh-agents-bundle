# dsh-agent-tool-bridge

Generic per-session read-only HTTP MCP capability bridge for DeepSeek Harness (v0.1.7). It exposes only tools explicitly declared `readOnly: true`, through a loopback-only Streamable HTTP MCP endpoint with a random per-session token; the first adapter exposes DSH skills (`skills_list` / `skills_load`).

The bridge has no DSH dependency. `startToolBridgeServer` accepts read-only `ToolBridgeTool` definitions (name, description, JSON input schema, invoke); mutating or duplicate registrations are rejected. `startSkillsMcpServer` is the skills adapter over a small `SkillBridgeBackend` (`list` / `load`) and returns a `RuntimeMcpServer` HTTP declaration (`name: "dsh"`, tools `skills_list` and `skills_load`); callers may register additional read-only `extraTools` on the same server (v0.1.7 catalog uses this for `goal_get`). It is intentionally stateless, supports repeated `initialize` requests on session resume, and tears down its HTTP listener on `close()`.

Safety and protocol behavior in v0.1.7:

- JSON-RPC shape checks (`jsonrpc: "2.0"`, method, id type), MCP session-header matching, initialize always returns the server-supported `2025-11-25`, unknown tools/bad arguments return `-32602`, unknown methods `-32601`.
- Request body limit 1 MiB (413 precheck plus streaming cap); default 8 concurrent requests (429); per-call timeout (including tools that ignore their abort signal); tools/list annotations `readOnlyHint: true`.
- `notifications/cancelled` aborts the matching in-flight request by id; responses carry generic failure text for unexpected errors while local logging receives the internal error; `ToolBridgeError` is the explicit controlled public error; close is idempotent.
- Text truncation is surrogate-pair safe; skills names must be kebab-case and ≤200 chars.

The official DSH `dsh-agent-catalog` package supplies the DSH skill lookup backend (`ctx.skills.list/get` with the session agent scope, working directory, host, and model-invocable filter), binds one bridge to each DSH session, passes its `mcpServers` entry to `dsh-runtime-acp` on create/resume, and closes it on session release or plugin disposal.

Not implemented: mutating tools, approval-bridged write/command tools, full MCP server notifications/resources/prompts, and skill relative resource files. DSH skill consumer visibility (`excludedSkills`, `usable()` host affinity, incomplete snapshots) is aligned in `dsh-agent-catalog`'s skills backend, not in this protocol package.
