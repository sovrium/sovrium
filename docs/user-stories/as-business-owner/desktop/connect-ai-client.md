# Connect an External AI Client

> **Feature Area**: Desktop - Your own AI tool
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-1894, DEC-1895; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

Some people already have an AI tool they like and would rather use it than the built-in chat. "Use
your own AI tool instead" sits in Settings under "Sovrium, for all your apps": like the AI choice, it is
made once for every app. The tool gains **one** Sovrium entry, which reaches every app in "Your apps"
over the local stdio channel, never over the network, and edits them through the same typed edit
operations as the built-in chat. The one-click connect writes one entry per
folder for one client; this story covers more clients and one entry for all apps. Editing a hosted app from
a web chat assistant is a different path, through Sovrium Cloud, and is paid.

Nothing is written into the person's tool before they confirm, and the confirmation names every app
the entry will reach. A tool Sovrium does not find can still be connected by hand: "Copy the setup"
puts the text on the clipboard without showing it, and Sovrium writes nothing.

One entry serves every app, apps made later included, on the engine's own story
([one `sovrium mcp` for all the person's apps](../../as-developer/cli/commands/mcp-several-apps.md)):
the entry names a list of "Your apps" that Sovrium keeps, and the tool names the app on every change.
A connected tool always gets the edit operations, as the built-in chat does: there is no separate "let
it edit" setting.

---

## US-DESKTOP-CONNECT-AI-CLIENT: Use the AI tool I already have

**As a** business owner,
**I want to** connect the AI tool I already use to my apps in one click,
**so that** I can change any of my apps from where I already work with AI.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                                                                                                                                                                                                              | Status |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN Settings, WHEN the person chooses "Use your own AI tool instead", THEN the supported tools found on this computer are listed by name under "Found on this computer", each with Connect when it is not connected, or with "Connected · reaches all your apps" and Disconnect when it is                                                                                           | [ ]    |
| —       | GIVEN a tool not connected, WHEN the person chooses Connect, THEN a confirmation says Sovrium will add one entry to that tool's settings, names every app it will reach and "any app you make later", says the tool will be able to change them, that it works on this computer only and that nothing else in the tool changes, and the entry is written only when the person confirms | [ ]    |
| —       | GIVEN a connected tool and several apps, WHEN the person asks it for a change without naming an app, THEN it asks which app, listing them by name, and changes nothing before the answer                                                                                                                                                                                               | [ ]    |
| —       | GIVEN a connected tool, WHEN the person makes a new app, THEN the tool can reach it with no new connect, and its settings are not written again                                                                                                                                                                                                                                        | [ ]    |
| —       | GIVEN a connected tool, WHEN the person asks it for a change, THEN the change is made through the same typed edit operations as the built-in chat and appears in that app's history                                                                                                                                                                                                    | [ ]    |
| —       | GIVEN a connected tool, WHEN anything tries to reach the editing channel over the network, THEN it is refused: the channel is local to this machine                                                                                                                                                                                                                                    | [ ]    |
| —       | GIVEN a connected tool, WHEN the person disconnects it from Settings, THEN its one entry is removed from the tool's settings and the built-in chat keeps working in every app                                                                                                                                                                                                          | [ ]    |
| —       | GIVEN the Connect confirmation, WHEN the person chooses Cancel, THEN nothing is written into the tool's settings                                                                                                                                                                                                                                                                       | [ ]    |
| —       | GIVEN a tool not listed, WHEN the person chooses "Copy the setup", THEN the setup text is copied to the clipboard without being shown on screen, and Sovrium writes nothing into any tool                                                                                                                                                                                              | [ ]    |

### Implementation References

- **In the code**: the one-click connect for one client, one `sovrium-<project>` entry per folder (`desktop/src-tauri/src/claude_desktop.rs`); the stdio config MCP (story `docs/user-stories/as-developer/cli/commands/mcp.md`).
- **One entry for all apps**: `US-CLI-COMMANDS-MCP-SEVERAL-APPS` (DEC-1895); ADR-036 A2's one entry per app is the shape without it.

### Rests on

The engine behaviour each criterion rests on is
specified in `specs/cli/commands/mcp-several-apps.spec.ts`:

- **The second** (the confirmation names every app, and "any app you make later"): the list of "Your apps" the one entry reads, `CLI-MCP-APPS-001` and `CLI-MCP-APPS-002`.
- **The third** (several apps, none named: it asks which, changes nothing): `CLI-MCP-APPS-004`, with `CLI-MCP-APPS-003` (one app: no question) and `CLI-MCP-APPS-008` (two apps with the same name).
- **The fourth** (a new app is reachable with no new connect): `CLI-MCP-APPS-009`.
- **The fifth** (the same typed edit operations, in that app's history): `CLI-MCP-APPS-005`, on the operations of `US-CLI-COMMANDS-OP`.
- **The sixth** (nothing over the network): `CLI-OP-012`; `--apps` exists on the local verb only.
- **The seventh** (Disconnect removes the one entry): the shell's rewrite of `desktop/src-tauri/src/claude_desktop.rs` to one `sovrium` entry.
- **Isolation**, under every criterion: `CLI-MCP-APPS-006`, `-007`, `-010` and `-011`; a change asked for one app never lands in another.
- **Related**: `US-DESKTOP-EDIT-LIVE`, `US-DESKTOP-SETTINGS`.
