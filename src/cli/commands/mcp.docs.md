# Your Config over MCP

> `sovrium mcp` hands a project's configuration to the AI client you already use, over a pipe, with no server and no credentials. Reading by default; writing when you switch it on.

Use when the person asks: "connect Claude to my app's config", "let my AI read my app", "set up Sovrium in Cursor", "my AI cannot find my config".

## Operation

```bash
sovrium mcp --project ~/apps/crm   # Usage: sovrium mcp [--project <dir>]
claude mcp add sovrium -- sovrium mcp --project ~/apps/crm
```

For Claude Code, everything after `--` is the server command; `--scope project` writes it into a shared `.mcp.json` instead.

## Config

The same entry by hand, for a client's MCP settings:

```json
{
  "mcpServers": {
    "sovrium": { "command": "sovrium", "args": ["mcp", "--project", "/Users/me/apps/crm"] }
  }
}
```

**Claude Desktop** takes it in `claude_desktop_config.json`; restart it afterwards. **Cursor** takes it in `.cursor/mcp.json`, or `~/.cursor/mcp.json` for every project.

## Constraints

- A short-lived process: it reads the config, answers JSON-RPC on stdin, and exits when stdin closes. It binds no port and needs no credentials, since you launched it as yourself. Every notice goes to stderr.
- A config with no `auth:` block works, and `MCP_ENABLED` plays no part. The model reads the config as the engine does: resolved, validated and described by its schema.
- `MCP_TRANSPORT=stdio` does not start this: it only removes the HTTP endpoint of `sovrium start`, which reads no stdin. Run `sovrium mcp` instead.
- Only a client that launches a local command can use it. A client reaching MCP servers only over HTTP, such as ChatGPT's connectors, cannot edit a local project; hosted editing is Sovrium Cloud's.
- Both protocol revisions are served: the client's first message picks one.
- This exposes your config to a local process. **Server Mode** exposes your data over HTTP, and is a separate surface.

## Constraints on which config it reads

1. `--project <dir>`.
2. `SOVRIUM_PROJECT_DIR`.
3. The working directory, which a client picks for you. Name the directory explicitly.

- Inside it, the config is found as `sovrium start` finds it: `SOVRIUM_CONFIG_FILE`, else `app.yaml`, `app.yml`, `app.ts`.
- With no config in the folder, the session still answers, and each tool returns `{ "valid": false, "findings": [{ "path": "", "message": "No config file found. …pass --project <dir> to point it at the right one.", "severity": "error" }], "notices": [] }` as an ordinary result.
- The tools it serves: **Config Tools over MCP**. The skills it offers as prompts: **Skills as MCP Prompts**. Writing: **Letting Your AI Edit the Config**.

## Prove it live

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}\n' \
  | sovrium mcp --project ~/apps/crm
```

stderr prints `[mcp] Using app.yaml (auto-discovered)`; stdout carries JSON-RPC only, here `{"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":false},"prompts":{"listChanged":false}},"serverInfo":{"name":"sovrium","version":"<this binary's version>"}},"jsonrpc":"2.0","id":1}`. Send more messages, one per line.
