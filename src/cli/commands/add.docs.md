# Optional Tools for the AI

> Install one optional tool beside the app, a design critic, a copy editor or a browser the AI can drive, with sovrium add.

Use when the person asks: "make the pages look better", "the text sounds like a robot wrote it", "can you check it works in a browser", "look at the console errors in Chrome".

None of these tools is installed by default. A new project carries only Sovrium's own server in `.mcp.json` and its own skills. When one of the tools below would help, propose it in one sentence, and install it only once the person agrees.

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium add --list                  # what exists, when each helps, its licence
sovrium add playwright --dry-run    # what it would write, from where; writes nothing
sovrium add playwright              # install it
```

| Id                | Kind  | Licence    | Helps when                                                 |
| ----------------- | ----- | ---------- | ---------------------------------------------------------- |
| `impeccable`      | skill | Apache-2.0 | the app's pages should be critiqued and polished           |
| `humanizer`       | skill | MIT        | the app's copy reads machine-written                       |
| `playwright`      | mcp   | Apache-2.0 | the AI should open the app in a browser and check a change |
| `chrome-devtools` | mcp   | Apache-2.0 | the AI should read the console, the network and the speed  |

- An **mcp** tool is added to `.mcp.json` under its id, beside the servers already there. The file is created when absent. Restart the AI client so it starts the new server.
- A **skill** is downloaded from its publisher's pinned release, checked against its sha256, and written into both `.agents/skills/<id>/` and `.claude/skills/<id>/`.
- After `sovrium add impeccable`, write the design records it reads: `sovrium design-system app.yaml --format design-md --output DESIGN.md`.
- `sovrium add --list --json` prints the catalogue as a JSON array: `id`, `name`, `kind`, `reason`, `licence`, `homepage`, `publisher`, `requires` and `install` (the exact `.mcp.json` entry, or the address, sha256 and folder of the skill).

## Constraints

- Every version is pinned: an mcp tool names an exact package version, never the latest one. A newer version arrives with a newer Sovrium.
- The mcp tools run through `npx`: they need Node.js 20 or later. `chrome-devtools` also needs Google Chrome.
- Outside a Sovrium project: refused, exit 1. Run `sovrium init` first, or run the command from the folder that holds the config.
- An unknown name: refused, exit 1, with the closest id. Run `sovrium add --list`.
- A block, connection or recipe name: refused, exit 1. The answer names the one command that installs it, with its full library id: `sovrium add brevo` answers `sovrium library add connection/brevo`. The library takes only full ids.
- A server of the same name already in `.mcp.json` with another entry: kept as written, exit 1. Remove or rename it, then run the command again.
- A skill file that exists with other content: kept as written, exit 1, and nothing else is written. Move it aside to install.
- A link (symlink) where a skills folder or `.mcp.json` should be: refused, nothing written.
- No network, an error from the publisher, or a download whose sha256 differs from the pinned one: refused, nothing written.
- Running the same install again: exit 0, says it is already there, changes nothing.
- Sovrium runs nothing it downloads. The tool runs only when the AI client starts or reads it.

## Prove it live

`sovrium add playwright` prints the licence, and `.mcp.json` then holds a `playwright` server beside `sovrium`. A second run prints that it is already there.

## Related use cases

- **Agent Skills**: the skills Sovrium itself writes into a project with `sovrium skills`.
- **Exporting the Design System**: the `DESIGN.md` records a design agent reads.
