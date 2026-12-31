# `sovrium design-system --format bundle`

> **Feature Area**: CLI — export the app's design system as one portable directory, with a rendered component kit
> **Schema**: `src/domain/models/api/admin/design-system/bundle-manifest.ts` (the bundle manifest), `src/domain/models/api/admin/design-system/component-kit-manifest.ts` (the kit index)
> **E2E Specs**: `specs/cli/design-system-bundle.spec.ts`
> **Decision**: ADR-022 amendment A2 (the design-system exports), ADR-045 (shadcn/ui is the design system)

---

## Overview

The markdown brief and the DTCG token document `sovrium design-system` prints are not enough for a design tool. A tool importing a design system wants the tokens for **each** colour mode, the CSS the app actually paints with, and the components drawn — not described.

`--format bundle --output <dir>` writes all of it, offline, into one directory that can be zipped, committed or dropped into a design tool:

```
manifest.json      the index: format, version, app, modes, and every file with its size and SHA-256
DESIGN.md          the markdown brief `--format md` prints
llms.txt           the index an assistant reads first
tokens/            base.tokens.json (light, byte-identical to `--format json`) · dark.tokens.json · sovrium.resolver.json
css/               theme.css (shadcn `:root` / `.dark` variables) · tailwind.css (Tailwind v4 `@theme`)
components/        manifest.json · kit.css · index.html · one <type>.html per drawn component type
assets/ fonts/     the files the pages reference, copied
```

**One builder, many readers.** The bundle is a projection of the same `buildDesignSystem(app)` the brief and the token document come from, so it cannot describe a different design system than they do. The HTTP zip (`US-ADMIN-DESIGN-SYSTEM-EXPORT`) and the MCP reads are the same bundle again, never a second builder.

### Why each refusal and each absence is asserted

- **A non-empty output directory is refused without `--force`** (`-002`). A bundle is many files; writing one over a directory that already holds other files leaves a mixture nobody can tell apart from a clean export — a stale `components/table.html` from last week's config beside today's manifest. `--force` is the operator saying they mean it: the bundle's files are written over, and a file the bundle does not own is left where it was — `--force` never empties a directory the operator may have pointed at by mistake, and the manifest stays the authority on what belongs to the bundle.
- **The kit loads nothing from the network and embeds no base64** (`-005`). The kit is made to be opened offline, archived and handed to a tool that may have no network at all. A page that pulls a font from a CDN renders differently the day the CDN moves; a page that inlines a font as base64 carries a payload no design tool can lift out, and the bundle already holds the font as a file.
- **No env value and no table data** (`-006`). The same bound the two exports hold: a design system describes how an app looks, not what is in it, and this directory is made to be handed to someone else.

### Every catalogued type is accounted for, drawn or not

The kit draws one page per component type the catalogue publishes, every variant in light and in dark. Some types are not drawn — a `form` would put a live submit control in a static page — and those are **listed** in `components/manifest.json` with their own reason and no page (`-004`). Leaving them out would read as "this type does not exist", which is false; the console's catalogue lists its refused types for the same reason.

### Inspiration

- **DTCG 2025.10 resolver**: modes as separate documents chosen by a resolver, rather than a field inside each token.
- **shadcn/ui theming**: the `:root` / `.dark` variable names a shadcn project and its tooling already read.
- **Design-system artifacts in AI design tools**: a folder of tokens, a stylesheet and per-component preview pages is the shape such tools import; the provider-specific projections are `US-CLI-DESIGN-SYSTEM-ADAPTERS`.

---

## US-CLI-DESIGN-SYSTEM-BUNDLE: Export the Design System as a Portable Bundle

**As a** developer configuring a Sovrium app,
**I want to** export my app's design system as one directory holding the tokens for each mode, the CSS and a rendered component kit,
**so that** a design tool or an AI agent can import the whole system — and see the components drawn — without a running server.

### Configuration

```bash
# The whole bundle, beside the config
sovrium design-system app.ts --format bundle --output design-system

# Re-export over an existing bundle
sovrium design-system app.ts --format bundle --output design-system --force
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                              | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-DESIGN-SYSTEM-BUNDLE-001        | `--format bundle --output <dir>` writes the bundle, and every manifest entry's size and SHA-256 match its file                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-002        | A non-empty output directory is refused without `--force`, and nothing in it is touched                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-003        | `css/theme.css` declares `:root` and `.dark` with shadcn variable names, and `css/tailwind.css` carries `@theme`                                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-004        | The kit has one page per drawn catalogue type, and lists every type it does not draw with its own reason                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-005        | No kit page loads a network resource or embeds base64                                                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-006        | No file of the bundle contains an env value or table data                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-007        | The kit draws `sheet`, `dialog`, `alert-dialog` and `drawer` as pages of their own, each overlay open inside its own frame with its content slot present, in light and dark, with no script to open it, and the gallery links all four | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-008        | A face self-hosted through `typeScale.families` `url` is carried with every file its stylesheet loads, the kit stylesheet loads it from inside the bundle, and two exports stay byte-identical                                         | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-009        | When the app self-hosts every face the kit names, the platform Geist files are left out of the bundle                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-010        | A face whose `url` is remote is not fetched, the export names it as not carried, and the bundle is still written                                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-011        | No text file of the bundle uses a spaced em dash, so an app whose voice bans it is not contradicted by its own design system                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-012        | A `mono` family named without a `url` retires Geist Mono, and the kit declares and ships only the faces its own rules resolve to                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-013        | When the app names its own `sans` and `mono` families without a `url`, no Geist face or file is in the bundle                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-014        | `css/theme.css` declares a `--font-<face>` variable under `:root` for every declared family, with the same stack the tokens carry                                                                                                      | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-015        | With `design.code.tokens`, both token documents carry a `code` group in which each coloured syntax role is a colour token aliasing the colour token the design names (`{color.clay}`); a role left to the default pair is absent       | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-016        | With `design.code.tokens`, `css/theme.css` maps each coloured role to its colour token under `:root` and `.dark` (`--code-<role>`) and paints its `tok-<role>` class with it, and `css/tailwind.css` registers `--color-code-<role>`   | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-017        | With `design.code.tokens`, `DESIGN.md` has a Code tokens section with one row per coloured role naming its token, the token's light and dark value and the class its spans carry                                                       | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-018        | With no `design.code`, the token documents, the stylesheets and the brief carry no code role, and declaring it adds only its own entries to each of them                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-019        | A colour role resolving to its own light and dark values exports, and both token documents carry the two values                                                                                                                        | ✅     |
| CLI-DESIGN-SYSTEM-BUNDLE-REGRESSION | A developer exports the design system as one portable bundle                                                                                                                                                                           | ✅     |

### Implementation References

- **Command**: `src/cli/commands/design-system.ts` takes `--format bundle`, `--output <dir>` (required with it) and `--force`.
- **Builder**: a pure projection of `buildDesignSystem(app)` plus `renderDesignSystemMarkdown`; the CSS comes from the theme generators the server uses, so the bundle's `theme.css` is what the app paints.
- **Kit**: the specimen catalogue rendered through the static-site pipeline into a temporary directory, then copied in. Islands render as static shells.
- **Manifest**: `designSystemBundleManifestSchema`; the kit index is `componentKitManifestSchema`. `manifest.json` does not list itself.
- **Light stays byte-identical**: `tokens/base.tokens.json` is byte for byte what `--format json` prints (`-001`).
- **One spelling in every bundle**: the token files are written indented, the way `--format json` prints them, by this command and by the HTTP and share zips alike, so the same config yields the same SHA-256 per file whichever surface built the bundle (`API-ADMIN-DESIGN-SYSTEM-031`). The zip deflates its entries, so the indentation costs nothing on the wire.

### A colour role's own values travel with the tokens (`-019`)

A colour role may resolve to its own value in each scheme (`value`, `dark`), and `sovrium validate` accepts it. Both token documents carry the role with its `value`, its `dark` and its `usage`.

### The code colours travel with the tokens (`-015` to `-018`)

- **An alias, not a copied colour** (`-015`). `design.code.tokens` names a colour TOKEN for each role, never a literal, so the export says the same thing: `code.keyword` is `{"$type": "color", "$value": "{color.clay}"}` in both token documents. The dark document layers its own `color` group over the light one through the resolver, so the same alias resolves to clay's dark value there, exactly as the running app paints it. A role the design leaves out keeps the default `github-light` / `github-dark` colour, which is not a token of this app, so it is not exported.
- **Variables, then the class rule** (`-016`). `css/theme.css` declares `--code-<role>: var(--<token>)` under `:root` and again under `.dark` (so a `.dark` scope re-resolves it), then one rule per coloured role painting `.tok-<role>` with `var(--code-<role>)`. `css/tailwind.css` registers `--color-code-<role>`, so `text-code-keyword` works in a project importing it. The kit draws the role classes and its stylesheet paints them with the same variables.
- **The brief** (`-017`). A `## Code tokens` section follows the colour table: Role, Token, Light, Dark, Class. Empty, it is omitted, as every other section is.
- **Absent means unchanged** (`-018`). Without `design.code` none of this appears, and declaring it changes each file by its own entries and nothing else.

### The bundle speaks the app's voice, and ships only the faces it draws (`-011` to `-013`)

- **No spaced em dash in anything the bundle writes** (`-011`). The bundle is handed to an agent as "use these rules as written". A brief that bans the spaced em dash in its voice section and uses it in its own title, lead and catalogue lines leaves the agent unable to tell which half to obey. The engine's own wording (headings, separators, catalogue purposes and the reasons a type is not drawn) uses a colon, a comma or a full stop instead, in every text file: the brief, `llms.txt`, the tokens, the stylesheets, the kit and every adapter. Text the app itself declares is printed as written.
- **A face is declared and shipped only while something draws it** (`-012`, `-013`). The kit names two platform faces through its font variables: Geist for `--font-sans` and Geist Mono for `--font-mono`. A family key of the same name re-points that variable, with or without a `url`, and from then on no rule of the kit resolves to the Geist face it replaced, so neither its `@font-face` rule nor its file is carried. A `body` or `title` family sets its own variable and leaves `--font-sans` on Geist, so Geist stays for as long as the kit still sets text in it. Every `@font-face` the kit declares names a family some rule of the kit resolves to, and every file under `fonts/` is one such face loads.

---

## Coverage Summary

| User Story                  | Title                                         | Spec Count            | Status |
| --------------------------- | --------------------------------------------- | --------------------- | ------ |
| US-CLI-DESIGN-SYSTEM-BUNDLE | Export the Design System as a Portable Bundle | 19 + 1 regression     | ✅     |
| **Total**                   |                                               | **19 + 1 regression** |        |
