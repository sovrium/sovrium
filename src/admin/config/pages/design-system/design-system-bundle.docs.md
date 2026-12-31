# The Portable Bundle

> The design-system bundle a designer or an assistant takes away: the command and endpoints that make it, the files it holds, and what it leaves out.

Use when the person asks: "give the designer our design system", "export our brand for Figma", "download the style kit as a zip", "give my AI assistant our design rules".

## Operation

No operation ships for this yet: the bundle is made from the config, offline or from a running instance.

```bash
sovrium design-system app.yaml --format bundle --output design-system
curl -H 'Cookie: <admin session>' -o design-system.zip http://localhost:3000/api/admin/design-system.zip
```

## Constraints on the command

- `sovrium design-system` needs no server or database. An unknown `--format` or `--mode` is an error.
- `--format`: `md` (the default, a brief), `json` (a DTCG document), `design-md` or `bundle` (a folder; needs `--output <dir>`).
- `--mode`: `light` (the default) or `dark`, with `--format json` only.
- `--output <path>`: write a file or folder instead of stdout; notices go to stderr. `--pages` adds your pages to the bundle: see **Exporting Pages to Design Tools**.
- `sovrium design-system import` brings a design tool's tokens back into `design`.

## Constraints on what it holds

- `DESIGN.md` (the markdown brief), `llms.txt` (an index for an assistant to read first), `manifest.json` (every file with its SHA-256).
- `tokens/`: `base.tokens.json` (light), `dark.tokens.json`, `sovrium.resolver.json`. `css/`: `theme.css` (variables, one `--font-<face>` per family) and `tailwind.css` (`@theme`).
- `components/`: one static page per component type, each variant in light and dark. `fonts/`: the font files the kit uses. `assets/`: sample media and your logo files from the public directory. `adapters/`: the same tokens in each design tool's format, see **Loading the Bundle in a Design Tool**. `pages/`: with `--pages` only.
- It opens offline and loads nothing from the network. The same config always gives the same files, checksum for checksum, from the CLI, the zip or a share link.
- Each radius, spacing, breakpoint and duration token says whether you declared it or the platform supplied it, under `$extensions["com.sovrium.design-system"].provenance`. The brief carries the same `declared` / `inherited` column.
- A font or logo given as an `https://` address is named, never fetched: put the file in your public directory to include it. Geist is left out once you name your own `sans` or `mono` family.
- A component the kit cannot draw statically (a live form, one that needs your records) is listed in `components/manifest.json` with the reason. `sheet`, `dialog`, `alert-dialog` and `drawer` are drawn open in a frame of their own.

## Constraints on the endpoints

- Admin-only, `GET` only, `404` to anyone else. Nothing is accepted back.
- `/api/admin/design-system.json`: DTCG 2025.10; `?mode=dark` for the dark palette; `?flat` (any value) returns `{ items, total }`, one row per token by its dotted path.
- `/api/admin/design-system.md`: the brief, to paste into an AI agent's context. `/api/admin/design-system.css`: the theme in shadcn/ui variable names, light under `:root`, dark under `.dark`.
- `/api/admin/design-system.zip`: the bundle; `?pages=true` adds your pages. `/api/admin/design-system/bundle`: its `manifest.json` (size, SHA-256 and role per file), also taking `?pages=true`.
- `/api/admin/design-system/bundle/file?path=`: one text file, byte for byte. Fonts are only in the zip.

## Prove it live

After the command, `design-system/manifest.json` lists every file with its SHA-256, and running it again leaves every checksum unchanged.
