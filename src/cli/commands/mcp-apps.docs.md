# One AI Connection for All Your Apps

> `sovrium mcp --apps <file>` lets the AI tool you already use reach every app in "Your apps" through one connection, and change one app at a time, never one you did not name.

Use when the person asks: "connect Claude to all my apps", "add a phone number to the bakery's clients", "which apps can you change?", "I made a new app, can you see it?".

## Operation

Call `sovrium_apps` first. It answers each app the connection reaches, by `id`, business `name` and `folder` (the folder's last part, never a path), with `reachable: false` for an app whose folder was moved or deleted. `sovrium_apps` answers a long list in parts: follow `partial.next`.

Each edit operation is then the tool `sovrium_<operation>`, its arguments those of **Changing the App in Business Terms** plus one optional `app`: the app's business name, in any letter case, or its `id`. With one app listed, leave `app` out; `app` sent as `null` or blank text names no app.

`--app <id>` beside `--apps <list>` serves one app, as an app's own window does: the edit operations as `sovrium_<operation>`, with no `app` argument and no `sovrium_apps`. Every change goes to that app.

## Config

The entry in the AI tool, with the list Sovrium keeps for "Your apps":

```json
{
  "mcpServers": {
    "sovrium": {
      "command": "sovrium",
      "args": ["mcp", "--apps", "/Users/me/Library/Application Support/Sovrium/apps.json"],
      "env": { "MCP_CONFIG_WRITE": "1" }
    }
  }
}
```

The list file:

```json
{
  "version": 1,
  "apps": [{ "id": "k3d9", "folder": "/Users/me/Sovrium/Invoices", "name": "Invoices" }]
}
```

`id` is letters, digits, `-` and `_`, at most 64, and never changes; `folder` is absolute; `name` is used only when the folder cannot be read. The desktop app writes this file; the engine only reads it, again on every call.

## Constraints

- Without `MCP_CONFIG_WRITE=1`, only `sovrium_apps` is listed, and an operation called anyway answers `not-allowed-here`.
- A misspelt tool, or an operation under an app's name: refused as `unknown-name`, the nearest served tools as suggestions.
- The tool list is the same for one app or thirty, and does not change when apps are made or removed: nothing to reload.
- Several apps listed and no `app` given: refused as `ambiguous-name`, the summary naming every app. Ask the person which, then call again.
- A name two apps share: refused as `ambiguous-name`, with both ids as suggestions and their folders in the summary. Call again with the id.
- An app not in the list, a folder path or `../x`: refused as `unknown-name`, suggesting listed apps only. A path is never read as a path. With one app listed, the summary names it and says to call again without `app`.
- An app moved or deleted: refused as `missing-prerequisite`. Opening it in Sovrium finds it again; nothing is created at the old place.
- Each call is confined to its app's folder: its `$ref` files, its data folder, its History. A reference into another app's folder is refused.
- A list that is missing or not valid serves no app and says so on stderr, naming the file. The working directory is never served instead.
- `--apps` with `--project` is refused at start, and so is `--app` without `--apps`. With `--app`, an id the list does not hold answers `missing-prerequisite`, and an `app` sent anyway is passed over. No whole-file tool and no per-app prompt is served here; going back is the app's History.
- Stdio only: no environment variable names a list, and no deployed app serves one.

## Prove it live

`sovrium_apps` lists every app in "Your apps". Then `sovrium_add_field` with `{"app": "Invoices", "entity": "Clients", "name": "Phone", "kind": "phone"}` answers `done`, and only that app's config gains the detail.
