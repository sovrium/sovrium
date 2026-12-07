# Your Config over MCP

> `sovrium mcp` hands a project's configuration to the AI client you already use, over a pipe, with no server and no credentials. Reading by default; writing when you switch it on.

The model editing your config reads it as the engine does: resolved, validated and described by its schema. There is no server to stand up, no `auth:` block and no key.

```text
Usage: sovrium mcp [--project <dir>]
```

```bash
sovrium mcp --project ~/apps/crm
```

It is a short-lived process: it reads the config, answers JSON-RPC on stdin, and exits when stdin closes. It binds no port and needs no credentials, since you launched it as yourself. Every notice goes to stderr. A config with no `auth:` block works, and `MCP_ENABLED` plays no part.

This exposes your config to a local process. **Server Mode** exposes your data over HTTP, and is a separate surface.

:::details When nothing answers

**`MCP_TRANSPORT=stdio` does not start this.** It only removes the HTTP endpoint of `sovrium start`, which reads no stdin. Run `sovrium mcp` instead.

:::

## Pointing a client at it

**Claude Code** takes it on the command line. Everything after `--` is the server command. `--scope project` writes it into a shared `.mcp.json` instead.

```bash
claude mcp add sovrium -- sovrium mcp --project ~/apps/crm
```

The same entry by hand:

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

**Claude Desktop** takes that entry in `claude_desktop_config.json`; restart it afterwards. **Cursor** takes it in `.cursor/mcp.json`, or `~/.cursor/mcp.json` for every project.

Only a client that launches a local command can use it. A client reaching MCP servers only over HTTP, such as ChatGPT's connectors, cannot edit a local project; hosted editing is Sovrium Cloud's. Both protocol revisions are served: the client's first message picks one.

## Which config it reads

1. `--project <dir>`
2. `SOVRIUM_PROJECT_DIR`
3. The working directory, which a client picks for you. Name the directory explicitly.

Inside it, the config is found as `sovrium start` finds it: `SOVRIUM_CONFIG_FILE`, else `app.yaml`, `app.yml`, `app.ts`.

:::details When there is no config in the folder

The session still answers, and each tool returns this as an ordinary result:

```json
{
  "valid": false,
  "findings": [
    {
      "path": "",
      "message": "No config file found. `sovrium mcp` reads app.yaml, app.yml or app.ts from the project directory — pass --project <dir> to point it at the right one.",
      "severity": "error"
    }
  ],
  "notices": []
}
```

:::

## The four tools

Tools are named after your app: an app `crm` gets `crm_config_read` and its siblings. The name follows the rule the HTTP server uses, so an app named `@acme/crm` gets `acme_crm_config_read`. All four are reads, marked `readOnlyHint`.

| Tool               | Arguments       | Returns                                                                                              |
| ------------------ | --------------- | ---------------------------------------------------------------------------------------------------- |
| `_config_read`     | none            | `{ config, files, configHash }`: the config as booted, with declared secrets redacted                |
| `_config_validate` | none            | `{ valid, findings, notices }`: the same findings `sovrium validate --json` gives, refusals included |
| `_config_schema`   | `path` optional | The Draft 2020-12 JSON Schema, or the sub-schema at a dotted config path                             |
| `_config_status`   | none            | The status document a running instance publishes, or `{ "state": "not-running" }`                    |

- **`_config_read`** redacts hardcoded secrets, as the operator console does. A `$env.X` reference stays, naming its variable.
- **`_config_validate`** checks the files on disk, not the running instance. A finding gives the position and what belongs there, never your config's values, except a name checked against a closed list such as an unknown `type`. `notices` lists every warning `sovrium validate` prints for the same files: things the config still accepts but should change.
- **`_config_schema`** takes a dotted path such as `tables.fields`. An unknown path is refused with the keys available at the last part that resolved.
- **`_config_status`** reads the status file a running server publishes (see **Lifecycle Commands**), under `SOVRIUM_LOCK_DIR`.

`MCP_CONFIG_WRITE=1` adds four tools that edit the config: see **Letting Your AI Edit the Config**.

## The skills, as prompts

The session offers each agent skill as an MCP prompt: `sovrium-app`, `sovrium-data-model`, `sovrium-pages`, `sovrium-design`, `sovrium-automations`, `sovrium-security`, `sovrium-performance`, `sovrium-agents`, `sovrium-seo-geo`, `sovrium-translate` and `sovrium-report-issue`. Picking one adds its `SKILL.md`, without frontmatter or `references/`. This suits Claude Desktop; a client with a shell gets the full skills from `sovrium skills` (see **Agent Skills**).

A `PROMPT.md` or `CLAUDE.md` at the project root is offered as one prompt, `project-brief`, `PROMPT.md` first. It is re-read on every request.

Prompts read no config and write nothing, so they work in a folder with no config. A deployed app's MCP endpoint serves no prompts.

:::details When `project-brief` leaves a file out

A file over 256 KiB, or not valid UTF-8, is left out whole and named on stderr. With neither file, the prompt is not offered. The config editor agent file is not a prompt.

:::

## Checking it by hand

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}\n' \
  | sovrium mcp --project ~/apps/crm
```

```text
[mcp] Using app.yaml (auto-discovered)
{"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"sovrium","version":"<this binary's version>"}},"jsonrpc":"2.0","id":1}
```

The first line is stderr, the second stdout: stdout carries JSON-RPC only. Send more messages, one per line. An unknown method answers error `-32601` and keeps the pipe open.

## The same four tools on HTTP

A deployed app's MCP endpoint serves the four read tools to admin-equivalent roles only (`admin` and the app's highest role), hidden from everyone else. It serves neither the write tools nor the prompts.
