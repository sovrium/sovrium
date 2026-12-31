# The config MCP

## Contents

- Starting it
- Edit operations
- Read tools
- Whole-file tools
- The whole-file write order
- What a whole-file write is refused for
- What a write does not do

## Starting it

`sovrium mcp` serves its tools over stdio to one MCP client, in one of three forms. Read `sovrium docs mcp/mcp-config` and `sovrium docs mcp/mcp-several-apps`.

| Form                       | What it serves                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `--project <dir>`          | The read tools; with writes on, the edit operations as `<app>_<operation>` and the whole-file tools                        |
| `--apps <list>`            | `sovrium_apps`; with writes on, the edit operations as `sovrium_<operation>`, each with an optional `app` argument         |
| `--apps <list> --app <id>` | With writes on, the edit operations as `sovrium_<operation>`, no `app` argument; nothing else, and nothing with writes off |

Writes are on when the client's environment sets `MCP_CONFIG_WRITE` to `1` or `files`, and, for `--project`, the directory was named explicitly (`--project`, or an inherited `SOVRIUM_PROJECT_DIR`). Otherwise the session is read-only and says so on stderr. With `1`, stderr also warns that the whole-file tools leave the default list in the next release; `MCP_CONFIG_WRITE=files` keeps them. No write tool is ever served over HTTP.

In the `--project` form, tool names are built from the app's `name` through the engine's tool-name rule: an app named `crm` serves `crm_config_validate`, one named `@acme/crm` serves `acme_crm_config_validate`. Below, `<app>` stands for that served prefix; qualify each tool with its server, `sovrium:<app>_config_validate`.

## Edit operations

The edit operations are how you change an app: one call per change, in the person's words, answered with a `status` and a `summary`. `SKILL.md` says which one fits a request and how to answer each `status`; `sovrium docs mcp/edit-operations` says what each takes.

| Operation        | Changes                                                      |
| ---------------- | ------------------------------------------------------------ |
| `add_entities`   | Adds new kinds of thing, with their details and links        |
| `add_field`      | Adds one detail to a kind of thing the app has               |
| `set_access`     | Says who may see, add, change or delete a thing or a detail  |
| `add_page`       | Shows a kind of thing as a list, board, calendar or form     |
| `rename_label`   | Changes what the app calls something; no data is touched     |
| `where_is`       | Finds a thing, a detail, a page or a choice; changes nothing |
| `add_automation` | Emails someone or sets a detail, on a change or a schedule   |
| `add_summary`    | Shows a figure or a chart of one kind of thing on a page     |
| `remember`       | Keeps a word or a rule of the business for every assistant   |
| `change`         | Changes one setting of a detail, page, automation or the app |
| `remove`         | Removes a part; asks first if records would lose values      |

The tool list names each operation's arguments and which are required; `sovrium op --list` prints their whole schemas.

## Read tools

| Tool                            | Arguments                                                           | Returns                                                                                       |
| ------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `sovrium:<app>_config_read`     | `path` optional, dotted (`tables.invoices`)                         | `{ config, files, configHash }`, secrets redacted; too large for one answer, an index of keys |
| `sovrium:<app>_config_validate` | `offset` optional                                                   | `{ valid, findings, notices }` for the files on disk; an invalid config is a normal result    |
| `sovrium:<app>_config_schema`   | `path` (`tables.fields`), `search` (a word), `offset`, all optional | The top-level keys, the schema at that path, or the paths holding the word                    |
| `sovrium:<app>_config_status`   | `offset` optional                                                   | What a running instance reports, or `{ "state": "not-running" }`                              |

A long answer comes in parts: send the `offset` its `partial.next` gives, and join them.

## Whole-file tools

An escape hatch for a developer editing the config as files, served only in the `--project` form. Never use them where an edit operation fits. They write `.yaml`, `.yml` and `.json` files only: an `app.ts` config is read over MCP but edited as a file.

| Tool                              | Arguments                                                        | Returns                                                                    |
| --------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `sovrium:<app>_config_list_files` | `offset` optional                                                | `{ files: [{ path, sha256, bytes }] }` — the root and every `$ref` partial |
| `sovrium:<app>_config_read_file`  | `path`, `offset` optional                                        | `{ path, content, sha256 }`, verbatim; over 4,096 bytes in parts           |
| `sovrium:<app>_config_write_file` | `path`, `content`, `expectedSha`, `acknowledgeDataLoss` optional | `{ path, sha256, graphHash, snapshot, reloadHint, notices, placement? }`   |

`placement` comes when the write adds a part inside the file, such as a second table in `app.yaml`: it names the file each new part belongs in. Nothing is moved or refused.

The writer is marked destructive, so a careful client asks the person before running it. That is correct; do not try to avoid it.

## The whole-file write order

```
- [ ] list_files            → pick the partial that owns the change
- [ ] read_file             → keep content and sha256
- [ ] edit the WHOLE file in memory (content replaces the file; never send a fragment)
- [ ] write_file            → path, content, expectedSha = the sha256 you read
- [ ] validate              → valid: true
- [ ] status                → lastReload.graphHash is the write's graphHash: read its outcome
- [ ] browser + API checks  → as in the core loop
```

One file per write. If two partials must change together, write the one that nothing else depends on first, validate, then the next.

## What a whole-file write is refused for

Each refusal names what it refused; act on the message rather than retrying the same call.

| Refusal                                                                                                                                                                                              | What to do                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path outside the project                                                                                                                                                                             | Use a path exactly as `list_files` reported it                                                                                                                         |
| Not `.yaml`, `.yml` or `.json`, or a symlink                                                                                                                                                         | An `app.ts` config cannot be written over MCP; edit it as a file                                                                                                       |
| Protected location (any hidden file or folder, such as `.env*`, `.git/`, `.claude/`, `.mcp.json`; the data directory)                                                                                | Secrets and history are not config; ask the person to edit `.env` themselves                                                                                           |
| Stale `expectedSha`                                                                                                                                                                                  | Someone saved the file since you read it; read it again and redo the edit                                                                                              |
| Would not decode                                                                                                                                                                                     | The whole app is decoded with your candidate in place; fix the findings                                                                                                |
| New `$ref` pointing outside the project                                                                                                                                                              | Keep partials inside the project directory                                                                                                                             |
| The live database would refuse the change                                                                                                                                                            | Read the migration message; the change needs a different shape                                                                                                         |
| Without `acknowledgeDataLoss: true`, adds `allowDestructive: true` to a table, or, on a table that carries it (even set long ago), removes a field or clears values that no longer fit a changed one | Ask the person, saying that writing the file back does not bring those values back. An edit that loses nothing is never asked about. Never set either flag on your own |
| Adds a choice to a field and leaves out one that records hold, with `acknowledgeDataLoss: true` or without                                                                                           | Send the list again with the held choice kept beside the new one. Take a choice out in a write of its own, once the person agreed                                      |
| Inserts a field into a table whose ids are implicit                                                                                                                                                  | Give every field of that table an explicit `id` first, then insert                                                                                                     |

## What a write does not do

A write puts bytes on disk. Whether a running instance applied them is a separate question: `sovrium:<app>_config_status` answers it, and the browser pass proves it. No tool undoes a write: correct a wrong one with another write. From a terminal, `sovrium history restore <version>` puts the files of an earlier version back; a running server may still refuse to follow one that would drop a column, and says why.
