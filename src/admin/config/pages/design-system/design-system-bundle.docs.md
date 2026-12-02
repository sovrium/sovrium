# The Portable Bundle

> The design-system bundle a designer or an assistant takes away: its files, the endpoints that serve it, each design tool's folder, and the facet reads.

The portable bundle is one folder holding your design system for a design tool or an AI assistant. It opens offline and loads nothing from the network.

```bash
sovrium design-system app.yaml --format bundle --output design-system          # from the terminal
curl -H 'Cookie: <admin session>' -o design-system.zip \
  http://localhost:3000/api/admin/design-system.zip                            # from a running instance
```

The same config always gives the same files, checksum for checksum, from the CLI, the zip or a share link.

## What it holds

```text
design-system/
├── DESIGN.md              # the markdown brief
├── llms.txt               # an index for an assistant to read first
├── manifest.json          # every file with its SHA-256
├── tokens/                # base.tokens.json (light), dark.tokens.json, sovrium.resolver.json
├── css/                   # theme.css (variables, one --font-<face> per family), tailwind.css (@theme)
├── components/            # one static page per component type, each variant in light and dark
├── fonts/                 # the font files the kit uses, copied
├── assets/                # sample media, and your logo files from the public directory
├── adapters/              # the same tokens in each design tool's format
└── pages/                 # with --pages only: see Exporting Pages to Design Tools
```

:::details Which tokens you declared

Each radius, spacing, breakpoint and duration token says whether you declared it or the platform supplied it, under `$extensions["com.sovrium.design-system"].provenance`. The brief carries the same `declared` / `inherited` column.

:::

:::details What the bundle leaves out or only names

- A font or logo given as an `https://` address is named, never fetched. Put the file in your public directory to include it.
- Geist is left out once you name your own `sans` or `mono` family.
- A component the kit cannot draw statically (a live form, one that needs your records) is listed in `components/manifest.json` with the reason.
- `sheet`, `dialog`, `alert-dialog` and `drawer` are drawn open in a frame of their own.
- Nothing is accepted back: every bundle route answers `GET` only. Use `sovrium design-system import` to bring changes back.

:::

## Endpoints

| Route                                      | What it hands over                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `GET /api/admin/design-system.json`        | A W3C Design Tokens document (DTCG 2025.10); `?mode=dark` for the dark palette.                |
| `GET /api/admin/design-system.md`          | A markdown brief, written to be pasted into an AI agent's context.                             |
| `GET /api/admin/design-system.css`         | The theme stylesheet in shadcn/ui variable names: light under `:root`, dark under `.dark`.     |
| `GET /api/admin/design-system.zip`         | The bundle as one download. `?pages=true` adds your pages.                                     |
| `GET /api/admin/design-system/bundle`      | The bundle's `manifest.json`: every file with its size, SHA-256 and role. Takes `?pages=true`. |
| `GET /api/admin/design-system/bundle/file` | One text file of the bundle by `?path=`, byte for byte. Fonts are only in the zip.             |

All are admin-only and answer `404` to anyone else. `?flat` on the JSON endpoint (any value) returns `{ items, total }`, one row per token addressed by its dotted path:

```bash
curl -H 'Cookie: <admin session>' \
  'http://localhost:3000/api/admin/design-system.json?flat=1'
```

## The CLI

| Flag              | Values                                                         |
| ----------------- | -------------------------------------------------------------- |
| `--format`        | `md` (the default), `json` or `bundle`                         |
| `--mode`          | `light` (the default) or `dark`, with `json` only              |
| `--output <path>` | write a file or folder instead of stdout; notices go to stderr |

It needs no server or database. An unknown `--format` or `--mode` is an error.

## One folder per design tool

| Tool                  | Files                                                               | Load it                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Design         | `claude-design/project/`                                            | Publish the folder as a Design System (the 0.2.47 format). Light and Dark are two colour themes. Add your logo from `assets/` in the page, since the project holds no media. |
| Design agents         | `design-md/DESIGN.md`, `design-md/.impeccable/design.json`          | Copy the folder to the project root.                                                                                                                                         |
| Figma                 | `figma/light.tokens.json`, `figma/dark.tokens.json`                 | Import both into one Variables collection with Figma's DTCG import, one mode each. Lengths are in px. Typography composites and easings are left out.                        |
| Tokens Studio, Penpot | `tokens-studio/tokens.json`                                         | Load the file: a `global` set, `light` and `dark` colour sets, and two themes.                                                                                               |
| Style Dictionary      | `style-dictionary/config.json`, `style-dictionary/config.dark.json` | Run `style-dictionary build --config adapters/style-dictionary/config.json` from the bundle root, then the same with `config.dark.json` for `.dark`.                         |

## Facet reads

The console's pages read these narrower endpoints. Each is admin-only and answers `404` to anyone else.

| Endpoint                                      | Rows                                                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `GET /api/admin/design-system/tokens`         | Token rows; `?group=` restricts to one top-level DTCG group.                                         |
| `GET /api/admin/design-system/guidance`       | The principles, voice and tone rules a writer follows.                                               |
| `GET /api/admin/design-system/coverage`       | One row per layer: its count, its label, and a short `summary` saying what the layer actually holds. |
| `GET /api/admin/design-system/exports`        | The available export documents, with their size and line metadata.                                   |
| `GET /api/admin/design-system/usage`          | Per-component usage, when and don't guidance, with usage counts.                                     |
| `GET /api/admin/design-system/brand`          | The brand mark and its declared facts. A singleton, so it takes no query.                            |
| `GET /api/admin/design-system/zones`          | Per-zone voice overrides.                                                                            |
| `GET /api/admin/design-system/type-ladder`    | The platform type ladder, as rows.                                                                   |
| `GET /api/admin/design-system/specimen-rows`  | The fixture rows the catalog's data specimens are drawn from.                                        |
| `GET /api/admin/design-system/specimen-graph` | The same fixture as nodes and edges (people, teams, projects), for the graph and matrix specimens.   |

## Related reading

- **Design System Console**: the console pages and the share link.
- **Exporting Pages to Design Tools**: the `pages/` folder and each tool's page files.
- **DESIGN.md for Design Agents**: the brief design agents read.
