# One `sovrium mcp` for All the Person's Apps (`sovrium mcp --apps <list>`)

> **Feature Area**: CLI - MCP (stdio transport), the person's own AI tool
> **Command**: `MCP_CONFIG_WRITE=1 sovrium mcp --apps <list file>` (the one entry the desktop app writes into an AI tool)
> **E2E Specs**: `specs/cli/commands/mcp-several-apps.spec.ts`
> **Decisions**: DEC-1895 and DEC-1905 in [decisions.md](../../../decisions.md) (this contract), DEC-1882 (one AI choice and one tool entry for all apps), DEC-1875 (the operations), DEC-1918 (their budget, 1,024 bytes per operation); [ADR-036](../../../../architecture/decisions/036-desktop-app-local-development-environment.md) D6, A2 and A4; [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md) D4
> **Companion Stories**: [`sovrium mcp`](./mcp.md) (`US-CLI-COMMANDS-MCP`, the one-project form) · [edit operations](./op.md) (`US-CLI-COMMANDS-OP`, what each operation does) · [connect an external AI client](../../../as-business-owner/desktop/connect-ai-client.md) (`US-DESKTOP-CONNECT-AI-CLIENT`, the person's side)

---

## US-CLI-COMMANDS-MCP-SEVERAL-APPS: One stdio server reaches every app in "Your apps", one app at a time

**As a** person who connected the AI tool they already use to Sovrium,
**I want to** have that one connection reach every app I have in Sovrium, ask me which app when I did not say, and never touch an app I did not name,
**so that** I connect once, make new apps without connecting again, and can trust that a change asked for one app lands in that app only.

**Status**: `[x]` Complete

### The contract

- **One process, a list it does not own.** `sovrium mcp --apps <file>` serves the apps named in a
  JSON file that the person's desktop app keeps: "Your apps", exactly. The engine reads that file
  and never writes it, never scans the disk for apps, and re-reads it on every call, so an app
  made, opened or removed in Sovrium is reachable (or not) on the very next call, with no new
  connect and no restart of the AI tool.
- **The list file.** `{ "version": 1, "apps": [ { "id": "k3d9", "folder": "/abs/folder", "name": "Invoices" } ] }`.
  `id` is assigned by the desktop app when the app joins the list and never changes (letters,
  digits, `-` and `_`, at most 64); `folder` is absolute; `name` is the name the desktop app last
  saw, used only when the folder cannot be read. An entry that breaks these rules is skipped and
  named on stderr; a list that is missing or unreadable serves no app and says so, and the process
  never falls back to its working directory.
- **The desktop app keeps the file** beside its own settings (its configuration directory,
  `apps.json`) and names it with its absolute path in the one entry it writes. It rewrites the
  file when an app is made, opened, moved or removed, atomically.
- **Tool names do not multiply.** In this form every tool is `sovrium_<name>`, whatever the apps
  are called: `sovrium_apps`, then each edit operation as `sovrium_<operation>`, its input schema
  the operation's own plus one optional `app`. Three apps or one, the tool list is the same bytes,
  and it fits the budget of the operations: 1,024 bytes per operation, plus 1,024 for `app` and `sovrium_apps` (DEC-1918). No `{app}_` tool, no whole-file tool
  (`config_read_file`, `config_write_file`) and no per-app brief prompt is served
  here: an external tool changes an app through the same typed operations as the built-in chat,
  and going back stays in that app's History.
- **Naming an app.** `app` is the app's business name (its display name, else its name), in any
  letter case, or its `id`. With one app listed it may be left out. With several, a call that names
  none is refused as `ambiguous-name`, its summary naming every app, and nothing is written. A name
  two listed apps share is refused the same way, with the two ids as suggestions and the summary
  telling them apart by their folder's name. With several, a name not in the list is
  `unknown-name`; a value that looks like a path is never read as one.
- **The choice costs a weak model as little as it can.** An `app` sent as nothing or as blank text
  is no app. With one app listed, a name the list does not hold is still refused, never guessed:
  the person may mean an app they removed. The summary names the one listed app and says that
  leaving `app` out changes it, so the model's next call is plain.
- **A window's chat is served one app, with nothing to choose.** `sovrium mcp --apps <list> --app <id>`
  serves the same operations as `sovrium_<operation>` with no `app` argument, within 1,024 bytes per operation, and no `sovrium_apps`:
  every call goes to the listed app with that `id`, confined to its folder, and an `app` sent
  anyway is passed over. The desktop app's chat in an app's window is offered exactly this list.
  An `id` the list does not hold, or an app moved or deleted, is refused as `missing-prerequisite`
  with nothing written; `--app` without `--apps` is a usage error. The several-apps list above is what a tool connected to all the person's apps gets.
- **`sovrium_apps`** answers each listed app's `id`, business name, folder name (the last part
  only, never a path) and whether it can be reached. An app whose folder was moved or deleted is
  listed with `reachable: false` under its last-seen name; a call naming it is refused as
  `missing-prerequisite`, saying it was moved or deleted and that opening it in Sovrium finds it
  again. Nothing is created at the old place.
- **One jail per app.** A call that resolves to an app is confined to that app's folder exactly as `--project <folder>` confines it: the `$ref` graph, its data directory, its history, its
  running instance's status. Nothing one call sets up (the jail, the data directory, the status
  file) outlives the call or is shared with the next, so a change to one app can never land in
  another, whatever the order or interleaving of calls. The jail binds reads first: an edit only
  ever writes the app's own root file, so a `$ref` into another app's folder is caught where it
  would leak, when the graph is read, and the call is refused as `would-break-app` before any
  operation sees the other app's details (`CLI-MCP-APPS-007`).
- **The same opt-in, stdio only.** `--apps` is a flag of the stdio verb and nothing else: no
  environment variable names a list, and no HTTP instance ever serves one. The operations are
  listed only with `MCP_CONFIG_WRITE=1`; without it, `sovrium_apps` alone. `--apps` with
  `--project` is a usage error.
- **Every answer fits.** The 4,096-byte ceiling of [`sovrium mcp`](./mcp.md#every-answer-fits-a-small-model)
  binds this form too (DEC-1900): `sovrium_apps` answers a long list in windows marked `partial`,
  with `total` and the arguments of the `next` one; a call to a tool this form does not serve
  (a typo, a whole-file tool, a tool named after an app) is a tool error `unknown-name` whose
  suggestions are the served tools nearest to it.
- **The one-project form is separate.** `sovrium mcp --project <dir>` serves its tools under `{app}_` names, for the developer; its criteria are in
  [`mcp.md`](./mcp.md), [`mcp-config-write.md`](./mcp-config-write.md) and [`op.md`](./op.md).

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                                                                                                                                                                                    | Status |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-MCP-APPS-001        | GIVEN a list of three apps and the write opt-in, WHEN a client lists the tools, THEN it gets `sovrium_apps` and every operation as `sovrium_<operation>` with an optional `app`, no tool named after an app, and the same bytes as with one app, within 1,024 a tool plus 1,024                                                                                                              | ✅     |
| CLI-MCP-APPS-002        | GIVEN a list of apps, WHEN a client calls `sovrium_apps`, THEN each app is answered with its id, its business name and its folder's name, and no answer carries a path                                                                                                                                                                                                                       | ✅     |
| CLI-MCP-APPS-003        | GIVEN a list holding one app, WHEN an operation is called without naming an app, THEN the change is made in that app                                                                                                                                                                                                                                                                         | ✅     |
| CLI-MCP-APPS-004        | GIVEN a list of several apps, WHEN an operation is called without naming an app, THEN it is refused as `ambiguous-name`, the summary names every app, and no app's file changes                                                                                                                                                                                                              | ✅     |
| CLI-MCP-APPS-005        | GIVEN a list of several apps, WHEN changes are asked for one app, then another, then the first again, by name in any letter case or by id, THEN each lands in the app named and in its history, and the others keep their bytes                                                                                                                                                              | ✅     |
| CLI-MCP-APPS-006        | GIVEN an app beside the listed ones but not in the list, WHEN a call names it by its name, its folder or a relative path, THEN it is refused as `unknown-name` suggesting listed apps only, and its file keeps its bytes                                                                                                                                                                     | ✅     |
| CLI-MCP-APPS-007        | GIVEN a listed app whose configuration points into another listed app's folder, WHEN the AI asks where something is in it, THEN it is refused as `would-break-app` and nothing of the other app's file is answered; a change asked for it is refused with no file changed; the other app is still found in and changed by its own name                                                       | ✅     |
| CLI-MCP-APPS-008        | GIVEN two listed apps with the same name, WHEN a call names that name, THEN it is refused as `ambiguous-name` with the two ids, and a call naming one id changes that app only                                                                                                                                                                                                               | ✅     |
| CLI-MCP-APPS-009        | GIVEN a running session whose AI has already listed the apps, WHEN an app joins the list and another leaves it, THEN the list answered next is the new one, the new app can be changed with no restart, the one that left is refused with its file kept, and the tool list does not change                                                                                                   | ✅     |
| CLI-MCP-APPS-010        | GIVEN a listed app whose folder was moved or deleted, WHEN a client lists the apps and then names it, THEN it is listed as not reachable under its last name, the call is refused as `missing-prerequisite`, and nothing is created                                                                                                                                                          | ✅     |
| CLI-MCP-APPS-011        | GIVEN a list file that is missing or unreadable, started inside an app's folder, WHEN an operation is called, THEN it is refused, the app in the working directory keeps its bytes, and stderr says the list could not be read                                                                                                                                                               | ✅     |
| CLI-MCP-APPS-012        | GIVEN both `--apps` and `--project`, WHEN `sovrium mcp` starts, THEN it exits non-zero naming the two flags, and serves nothing                                                                                                                                                                                                                                                              | ✅     |
| CLI-MCP-APPS-013        | GIVEN a list of apps without the write opt-in, WHEN a client lists the tools, THEN only `sovrium_apps` is listed                                                                                                                                                                                                                                                                             | ✅     |
| CLI-MCP-APPS-014        | GIVEN a list of a hundred apps, WHEN a client asks for the apps, THEN each answer holds at most 4,096 bytes and says how many apps in all and how to ask for the next part, and together they name every app once                                                                                                                                                                            | ✅     |
| CLI-MCP-APPS-015        | GIVEN the write opt-in, WHEN a client calls a misspelt operation or one under an app's name, THEN it gets a tool error `unknown-name` whose suggestions start with the operation meant, and the session goes on                                                                                                                                                                              | ✅     |
| CLI-MCP-APPS-016        | GIVEN one app listed, then three, WHEN an operation is called with `app` sent as nothing or as blank text, THEN with one app the change is made there, and with three it is refused as `ambiguous-name` naming every app, never as arguments that do not fit, and no file changes                                                                                                            | ✅     |
| CLI-MCP-APPS-017        | GIVEN one app listed and another app beside it that is not, WHEN an operation names an app the list does not hold, THEN it is refused as `unknown-name`, nothing written, the summary naming the one listed app and saying that leaving the app out changes it; called again without an app, the change is made in the listed app and the other app keeps its bytes                          | ✅     |
| CLI-MCP-APPS-018        | GIVEN three listed apps and the write opt-in, WHEN `sovrium mcp` is started for one window's app and a client lists the tools and calls an operation, naming another listed app or none, THEN the operations are listed with no `app` argument and no `sovrium_apps`, in fewer bytes than the several-apps list, and each change lands in the window's app while the others keep their bytes | ✅     |
| CLI-MCP-APPS-019        | GIVEN a list of apps, WHEN `--app` is given without `--apps`, THEN it exits non-zero naming both flags; WHEN `--app` names an id the list does not hold, THEN each operation is refused as `missing-prerequisite` and no app's file changes                                                                                                                                                  | ✅     |
| CLI-MCP-APPS-020        | GIVEN three listed apps and the write opt-in, WHEN a client lists the tools of the several-apps form and of one window, THEN both carry `sovrium_add_automation` and `sovrium_add_summary`, with `app` only in the several-apps form; the window's list holds at most 1,024 bytes per operation and the several-apps list at most that plus 1,024                                            | ✅     |
| CLI-MCP-APPS-REGRESSION | One stdio session over several apps: the list, the apps, a change per app, every isolation refusal, and the list moving under a running session                                                                                                                                                                                                                                              | ✅     |

### Bounds this story holds, and where they are proved

- **Nothing over the network.** An app served over HTTP never lists an operation
  (`CLI-OP-012`, `APP-AI-MCP-CONFIG-007`); `--apps` exists on the stdio verb only, so there is no
  network door to a list at all.
- **The one-project form keeps its names and its tools**: `CLI-COMMANDS-MCP-004`, `CLI-MCP-WRITE-002`, `CLI-OP-002`.

### What this story does NOT cover

- The desktop app's side: the consent dialog, Connect, Disconnect and "Copy the setup"
  (`US-DESKTOP-CONNECT-AI-CLIENT`), and writing `apps.json`.
- Going back from an external tool: it is in History, in the app's window (`US-DESKTOP-CHECKPOINTS-UNDO`).
- A remote AI tool reaching the person's laptop: never; hosted editing is Sovrium Cloud's.

### Inspiration

- Claude Desktop, Cursor and Claude Code all key an MCP server by one entry name and spawn it once
  per session; an entry per folder multiplies in the person's settings, which is the pain DEC-1882
  removes.
- Filesystem MCP servers that take a list of allowed roots and refuse everything outside them: the
  list here is narrower, one root per call, chosen by name.
- Anthropic's guidance on tools for agents: few tools, the user's vocabulary, errors that say what
  to do next (the refusal lists the apps by name).

### Implementation References

- **The one-project form**: `src/cli/commands/mcp.ts` (`resolveProjectDir`, `anchorProjectDir`, `resolveAppName`); the guarded writer `src/cli/commands/mcp-config-write.ts` and its guards, which read the data
  directory from the process environment.
- **Contracts**: the operation arguments and result, `src/domain/models/api/config/`.
- **The desktop's recent list**: `recents` in `desktop/src-tauri/src/settings.rs`, capped; "Your apps"
  is not capped, so `apps.json` is its own file.
