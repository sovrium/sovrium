# The console's Claude Design reference

The operator console's design, as Sovrium exports it from the console's own config, kept beside that config so a design change can travel both ways: from the config to Claude Design, and from Claude Design back to the config.

Nothing here is read by the binary. The config in `src/admin/` stays the source of truth; these folders are the exported view of it, and the place a design edit lands before it is imported.

## The three folders

| Folder           | What it is                                                                                                                                                                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `design-system/` | The console's design system as a Claude Design design-system project: `tokens.json` (shadcn base-nova tokens, light and dark), the Geist fonts, the component kit (`components/<Component>/README.md` and `preview.html`, plus `bundle.css`) and the system's `README.md`.                                                     |
| `canvas/`        | The raw page export: one board per console page (`<page>/<Page>.dc.html`), its `canvas.json` index and `pages.css`. Every drawn node carries the stamps the import reads back (`data-kit`, `data-sovrium-id`, and the export stamp on each board's root).                                                                      |
| `prototype/`     | The interactive prototype built from `canvas/`: the same boards, linked to one another, with a state switcher (loaded, loading, empty, error, offline, no access), light and dark, a role switch, and working tabs, dialogs, sheets, menus, the command menu and data grids. `build-report.json` lists what each board gained. |

All three folders are generated: never edit them by hand. They are complete as they stand, with no hosted copy to fetch. To see the console itself, run `bun run app:admin`.

The prototype only adds to the export. Every stamped node keeps its type, its order, its inline style and its text, so importing the prototype reads back exactly what the canvas holds. Its additions — the unstamped prototype markup, event handlers, the state wrapper and `proto.css` — are never imported.

## Where the export comes from

`bun run design:console` runs `sovrium design-system src/admin/app.ts --format bundle --pages` once, with the clock and the engine version pinned so every run writes the same bytes and a release changes nothing here (the shell reads `Sovrium v0.0.0` on every board, a sample rather than a release), and refreshes all three folders from that one export: `design-system/` from the bundle's `adapters/claude-design/project/`, `canvas/` from its `adapters/claude-design/canvas/`, and `prototype/` built from that canvas. It leaves this file alone.

- `bun run design:console --check` also proves the prototype: every board re-parses byte for byte and every `{{hole}}` resolves.
- `bun run design:prototype --bundle <dir> --out <dir>` builds a prototype from a bundle export you already have, without touching these folders.

The committed prototype names its design system (`sovrium-admin-dashboard`) and no published copy of it: in the `designSystems` record of `prototype/project/canvas.json`, `artifact` and `version` are `null`. `bun run design:console` reads that record back and keeps it. The address of a copy you publish belongs in that copy, not in these folders.

## Config to Claude Design

1. Change the console's config in `src/admin/`.
2. Run `bun run design:console --check` to refresh the three folders.
3. To work on it in Claude Design, publish `design-system/` as a Design System under your own account, then a copy of `prototype/project/` as a Design canvas. In that copy, set `artifact` and `version` in the `designSystems` record of `canvas.json` to your design system's address and version.

## Claude Design to config

1. Download the edited canvas's files into `prototype/project/`.
2. Read the change without writing anything:

   ```bash
   SOVRIUM_DEV_CLOCK=2026-01-01T00:00:00Z bun run --define='__SOVRIUM_VERSION__="0.0.0"' \
     src/cli/index.ts design-system import src/admin/design/prototype/project \
     --pages --from claude-design --config src/admin/app.ts --dry-run
   ```

   The clock and the version are the export's own pins (`scripts/lib/console-design-reference.ts`). Without them the import compares the boards with today's date and the real version, and refuses every board that draws the shell.

   The report names, page by page, the nodes it matched, moved, added or removed, and every value it could not read onto the spacing scale.

3. When the report shows only the intended change, run the same command with `--write`.
4. Put `artifact` and `version` back to `null` in `prototype/project/canvas.json`, then run `bun run design:console --check` again, so the three folders describe the config as it now is. Publish again if you keep a copy in Claude Design.

A page that reads "No change: the config already draws this page" for every board means the canvas and the config agree.
