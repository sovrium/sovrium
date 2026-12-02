# Connect your AI to a project

> Point the assistant you already use at a project folder, so that it reads your configuration and its verdict instead of guessing from the bytes.

Let Claude Code, Claude Desktop or Cursor read and check a local Sovrium project. Nothing is deployed and there is no key to mint. One line of client configuration does it:

```bash
claude mcp add sovrium -- sovrium mcp --project ~/apps/crm
```

To let an assistant act on a deployed app's data over HTTP, see **Connect an AI client over MCP** instead.

## What the assistant gets

Four read-only tools:

- **Read your configuration**, with declared secrets replaced by a placeholder.
- **Check it**, and get back what Sovrium objected to.
- **Look up what a setting accepts.**
- **See whether your app is running**, and whether the last save was applied.

It also gets Sovrium's skills as prompts. Pick `sovrium-app` to start from the edit, validate, run loop, or `project-brief` to load a starter's own `PROMPT.md` or `CLAUDE.md`. **Agent Skills** explains both.

## 1. Point it at the folder

In **Claude Code**, run the command above. Everything after `--` is the server command. Add `--scope project` to write the entry to a shared `.mcp.json`.

In **Claude Desktop** (`claude_desktop_config.json`) or **Cursor** (`.cursor/mcp.json` or `~/.cursor/mcp.json`), add the block:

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

Restart the client. Always name the directory: without it, the server reads whatever working directory the client chose.

:::details Clients that cannot do this

The client must start a program on your computer, through a `command` in its MCP settings. A client that only reaches servers at a web address, such as ChatGPT's connectors, cannot run `sovrium mcp`. Sovrium never accepts configuration changes over HTTP.

:::

## From the Sovrium app

Its **Connect your AI** screen shows the same snippet with your project's path filled in, and a copy button. The server is named after the project (`sovrium-crm`, then `sovrium-crm-2` if taken). Its **Let my AI edit** switch adds the variable from step 2; copy the snippet again after changing it.

**Connect Claude Desktop** writes the entry into Claude Desktop's file for you, after showing the change and asking you to confirm:

| Platform | File                                                              |
| -------- | ----------------------------------------------------------------- |
| macOS    | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows  | `%APPDATA%\Claude\claude_desktop_config.json`                     |
| Linux    | `~/.config/Claude/claude_desktop_config.json`                     |

Restart Claude Desktop afterwards.

:::details What Connect Claude Desktop changes, and when it stops

- **Only its own entry changes.** Other servers and settings keep their values and their place; the indentation may change. Other servers' keys are never shown or sent anywhere.
- **A backup comes first**, as `claude_desktop_config.json.sovrium-backup-<time>`. If it cannot be written, nothing is. The five most recent are kept.
- **A file that is not valid JSON is left alone.** The app shows the block to add by hand.
- **A file that changed while you looked** is not written. You confirm the new version.
- **On Linux**, the button appears only when `~/.config/Claude/` exists.
- **Let my AI edit** cannot be turned on for an `app.ts` project. An `app.json` project's snippet also sets `SOVRIUM_CONFIG_FILE`.

:::

## 2. Turn writing on (optional)

Add one variable to the block:

```json
{
  "mcpServers": {
    "sovrium": {
      "command": "sovrium",
      "args": ["mcp", "--project", "/Users/me/apps/crm"],
      "env": { "MCP_CONFIG_WRITE": "1" }
    }
  }
}
```

In Claude Code, pass it before the `--`:

```bash
claude mcp add sovrium --env MCP_CONFIG_WRITE=1 -- sovrium mcp --project ~/apps/crm
```

Restart the client. The assistant can now list, read, replace and undo the files your config is made of. Every change is snapshotted first. **Letting Your AI Edit the Config** lists every reason a write is refused.

:::details Limits on writing

- The session must name the folder with `--project`. Otherwise it gets the reads only.
- Edits stay inside the folder, on `.yaml`, `.yml` and `.json` files. Never `.env`, `.git/` or the data directory.
- A file you saved since the assistant read it is refused, so your own edit is not lost.
- An edit that does not decode as a valid config never reaches the disk.
- Dropping a column needs your explicit agreement.

:::

## Verify it

Ask the assistant what tables your app declares. Or test the pipe by hand:

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}\n' \
  | sovrium mcp --project ~/apps/crm
```

The handshake comes back on stdout. The config file it found is named on stderr.

:::details If it does not connect

- **No tools in the client.** The client never started the process. Check `sovrium` is on the client's PATH. For an app named `crm`, the tools are `crm_config_read` and three siblings.
- **A missing-config finding.** The folder has no `app.yaml`, `app.yml` or `app.ts`. An `app.json` is found only when `SOVRIUM_CONFIG_FILE` names it.
- **A protocol failure.** The engine is likely too old to answer `sovrium mcp`. Update it.

:::

## Next

- **Your Config over MCP**: every tool, what each returns, and the resolution order.
- **The Sovrium App**: the window, and where a project lives.
- **Validation & Schema**: the same findings from the command line.
