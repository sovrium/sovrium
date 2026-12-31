# Config Tools over MCP

> The four read tools `sovrium mcp` serves: the config as booted, its findings, its schema and the run state, each answer within 4,096 bytes.

Use when the person asks: "what does my AI see of my config?", "check my config from Claude", "what fields can a table have?", "is my app running?".

## Operation

Tools are named after your app: an app `crm` gets `crm_config_read` and its siblings. The name follows the rule the HTTP server uses, so an app named `@acme/crm` gets `acme_crm_config_read`. The name comes from your root config file, even when a file it references is missing or broken, so your AI keeps the same tools while it repairs the files. Only when the root itself cannot be read inside the project folder, holds no `name`, or reads it from a protected location (**Config Write Refusals**), are they named `sovrium_config_read` and its siblings. All four are reads, marked `readOnlyHint`.

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"crm_config_schema","arguments":{"path":"tables.fields.currency"}}}' \
  | sovrium mcp --project ~/apps/crm
```

## Config

Any config the project holds; the tools read it and never change it:

```yaml
name: crm
```

## Constraints on the four tools

- `_config_read`, `path` optional: `{ config, files, configHash }`, the config as booted. Hardcoded secrets are redacted, as in the operator console; a `$env.X` reference stays.
- `_config_validate`: `{ valid, findings, notices }`, the findings `sovrium validate --json` gives for the files on disk. A finding gives the position and what belongs there, never your values, except a name checked against a closed list such as an unknown `type`. `notices` lists every warning `sovrium validate` prints.
- `_config_schema`, `path` or `search` optional: with neither, the config's top-level keys; with `path`, the node of the Draft 2020-12 JSON Schema at that dotted path; with `search`, the paths holding a word. `tables.fields` names every field type; `tables.fields.currency` answers one. No answer holds a `$ref`. An unknown path is refused with the keys that resolve there. For the whole document, run `sovrium schema`.
- `_config_status`: the status document a running server publishes under `SOVRIUM_LOCK_DIR` (see **Lifecycle Commands**), or `{ "state": "not-running" }`.

## Constraints

- A config that points into a protected location still starts, but in a `sovrium mcp` session `_config_read` and `_config_validate` refuse it, naming the location.
- One answer holds at most 4,096 bytes, on every tool. A larger answer carries `partial` with `total`, `how`, and `next` (the arguments for the following part); call again with `next` until it is gone.
- A node too large for one answer is an index of what it holds: ask with `path` (`tables.invoices` for one table) or `search` (a word).
- An unknown method answers error `-32601` and keeps the pipe open. A tool it does not serve answers a tool error `unknown-name` naming the nearest tools it does serve.
- `MCP_CONFIG_WRITE=1` adds four tools that edit the config: see **Letting Your AI Edit the Config**.
- A deployed app's MCP endpoint serves these four read tools to admin-equivalent roles only (`admin` and the app's highest role), hidden from everyone else. It serves neither the write tools nor the prompts.

## Prove it live

The call above answers the `currency` field type's schema node. `crm_config_status` answers `{ "state": "not-running" }` until `sovrium start` runs in the project.
