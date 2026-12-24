# Connect your AI to a project

> Point the assistant you already use at a project folder, so that it reads your configuration and its verdict instead of guessing from the bytes.

Use when the person asks: "connect Claude Code to my Sovrium project", "let Cursor read my app config", "my assistant keeps guessing my config".

## Operation

No operation ships for this yet: add the client entry below.

## Point it at the folder

In **Claude Code**, one line does it. Everything after `--` is the server command; add `--scope project` to write the entry to a shared `.mcp.json`:

```bash
claude mcp add sovrium -- sovrium mcp --project ~/apps/crm
```

In **Claude Desktop** (`claude_desktop_config.json`) or **Cursor** (`.cursor/mcp.json` or `~/.cursor/mcp.json`), add the block, then restart the client:

```json
{
  "mcpServers": {
    "sovrium": {
      "command": "sovrium",
      "args": ["mcp", "--project", "/Users/me/apps/crm"]
    }
  }
}
```

## What the assistant gets

Four read-only tools: read your configuration (declared secrets replaced by a placeholder); check it and get back what Sovrium objected to; look up what a setting accepts; see whether your app is running, and whether the last save was applied.

It also gets Sovrium's skills as prompts. Pick `sovrium-app` to start from the edit, validate, run loop, or `project-brief` to load a starter's own `PROMPT.md` and `AGENTS.md` (or its `CLAUDE.md` when it has no `AGENTS.md`). **Agent Skills** explains both.

## Constraints

- Nothing is deployed and there is no key to mint.
- Always name the directory: without `--project`, the server reads whatever working directory the client chose.
- The client must start a program on your computer, through a `command` in its MCP settings. A client that only reaches servers at a web address, such as ChatGPT's connectors, cannot run `sovrium mcp`. Sovrium never accepts configuration changes over HTTP.
- No tools in the client: the client never started the process. Check `sovrium` is on the client's PATH. For an app named `crm`, the tools are `crm_config_read` and three siblings.
- A missing-config finding: the folder has no `app.yaml`, `app.yml` or `app.ts`. An `app.json` is found only when `SOVRIUM_CONFIG_FILE` names it.
- A protocol failure: the engine is likely too old to answer `sovrium mcp`. Update it.
- To act on a deployed app's data over HTTP, see **Connect an AI client over MCP**.

## Prove it live

Ask the assistant what tables your app declares. Or test the pipe by hand:

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}\n' \
  | sovrium mcp --project ~/apps/crm
```

The handshake comes back on stdout. The config file it found is named on stderr.

## Next

- **Let your AI edit a local project**: turn writing on.
- **Connect your AI from the Sovrium app**: the same snippet, filled in for you.
- **Your Config over MCP**: every tool, what each returns, and the resolution order.
