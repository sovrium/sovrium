# `sovrium design-system --format bundle` — provider adapters

> **Feature Area**: CLI — the design-system bundle, projected into the files each design tool reads
> **Schema**: `src/domain/models/api/admin/design-system/adapter-claude-design-tokens.ts` and `src/domain/models/api/admin/design-system/adapter-claude-design-index.ts` (Claude Design), `src/domain/models/api/admin/design-system/adapter-figma-dtcg.ts` (Figma), `src/domain/models/api/admin/design-system/adapter-tokens-studio.ts` (Tokens Studio, which Penpot also reads), `src/domain/models/api/admin/design-system/adapter-style-dictionary.ts` (Style Dictionary), `src/domain/models/api/admin/design-system/adapter-design-md.ts` and `src/domain/models/api/admin/design-system/adapter-design-md-sidecar.ts` (DESIGN.md)
> **E2E Specs**: `specs/cli/design-system-adapters.spec.ts`
> **Decision**: ADR-022 amendment A11 (the portable design-system bundle), DEC-656 (the adapter and import mapping rules), DEC-674 (the Claude Design folder publishes as it is), DEC-1184 (the DESIGN.md adapter)
> **Contracts**: `scripts/baselines/design-system-adapters/<provider>/<version>/` — one pinned folder per target format

---

## Overview

The bundle (`US-CLI-DESIGN-SYSTEM-BUNDLE`) is Sovrium's own portable format: DTCG token documents per colour mode, the CSS the app paints with, a rendered component kit. Each design tool reads something narrower, and none reads that directly:

| Tool                           | What it reads                                                                                  | Why the bundle's tokens are not enough                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Design**              | the Design System artifact's `project/tokens.json`, contract 0.2.47                            | a LIST per family with a `usage` line per token and colour themes inside each value; a DTCG name-to-value map is valid JSON the artifact cannot read |
| **Figma**                      | its native Variables DTCG import                                                               | px only (a `rem` value is refused), durations in seconds, one font family per token, and **one mode per file**                                       |
| **Tokens Studio** (and Penpot) | sets with `$themes` and `$metadata`                                                            | modes are themes choosing sets, not documents chosen by a resolver                                                                                   |
| **Style Dictionary**           | a `config.json` for light and a `config.dark.json` for dark, each pointing at token sources    | it builds from sources; it needs to be told where they are                                                                                           |
| **Design agents**              | a `DESIGN.md` with token front matter and eight fixed sections, plus `.impeccable/design.json` | one value per colour in the front matter, role-named type, and the rest in a sidecar the agent reads beside it                                       |

So the bundle carries one **adapter** per tool under `adapters/`:

```
adapters/
  claude-design/project/  design-system.json · README.md · tokens.json · fonts/<file>
                          components/bundle.css · components/Cover/preview.html · components/<Component>/{README.md, preview.html}
  figma/                  light.tokens.json · dark.tokens.json
  tokens-studio/          tokens.json
  style-dictionary/       config.json
  design-md/              DESIGN.md · .impeccable/design.json
```

**An adapter is a projection, never a second builder.** Every value in an adapter is read from the bundle's own `tokens/` documents and converted, never re-derived from the config. So an adapter cannot describe a different design system than the bundle beside it, and a new colour in the config reaches every tool at once (`-006`).

**Each adapter targets a pinned contract.** Every target format is pinned as a fixture under `scripts/baselines/design-system-adapters/<provider>/<version>/`, with its source URLs and what was and was not verified. Each spec first decodes that fixture with the adapter's schema — the positive control proving the schema describes the real format — and then decodes the adapter's output with the same schema. A provider changing its format is a new pinned folder, not an edit.

### What each adapter must get right

- **Claude Design** (`-001`, `-002`): light and dark as two themes of one list, light first; a non-empty `usage` on every token, taken from the design system's colour roles where one is declared; spacing and radius tokens named by family and step (`space-4`, `radius-md`) in the bundle's own unit, which the artifact reads; no `var()` and no `color-mix()`, which the artifact drops silently. The project also carries the brand book `README.md` and one card per drawn component, whose `preview.html` opens with the `@dsCard` marker the artifact reads and loads nothing from the network.
- **Claude Design publishes as it is** (`-008` to `-013`). The `project/` folder is handed to the Design System artifact type with no hand edit. It carries the **index** the page reads first, `design-system.json`, whose one date is the Unix epoch and which names no last change, so a second export stays byte-identical; a **cover**, `components/Cover/preview.html`, one SVG whose every fill is a token, with the system's name under it; each font named by its path, `fonts/<file>`; the kit stylesheet at `components/bundle.css`, which the page preloads into every card, so no card links it; and **no binary under `assets/`**, because the artifact holds pictures, video and sound only as uploads its index names by blob id, which a folder cannot carry. The bundle's own `assets/` still ships the sample media and the logo. An app declaring no type scale or spacing is told so in the brand book, with the platform's text utility ladder as a table, rather than given tokens it never declared.
- **Figma** (`-003`): every dimension in px at a 16px base (`0.625rem` becomes `10px`), every duration in seconds (`150ms` becomes `0.15s`), one font family per token, and the two mode files holding the **same token paths with the same types** — Figma creates a variable only for a token present in every file.
- **Tokens Studio** (`-004`): in the W3C DTCG `$value`/`$type` form, one `global` set for what does not change with the mode, a `light` and a `dark` set for the colours, a theme per mode choosing them, and a `tokenSetOrder` naming every set. Penpot reads the same file.
- **DESIGN.md** (`-017`): the file `sovrium design-system --format design-md` prints, byte for byte, with its sidecar beside it at `.impeccable/design.json`. The bundle carries no surface brief and no `PRODUCT.md`: those name the project's own page files, which a bundle copied elsewhere does not have.
- **Style Dictionary** (`-005`, `-007`): a config whose `source` resolves, relative to the config, to the bundle's own `tokens/base.tokens.json`, never to a path outside the bundle; and a second config for dark, whose only source is the bundle's `tokens/dark.tokens.json` and whose `css/variables` output is scoped to `.dark` by `options.selector`.

### Inspiration

- **Claude Design artifact contract 0.2.47**: the tokens grammar and the reasons a value drops, read from the artifact type itself and pinned.
- **Figma Variables DTCG import**: px-only dimensions and one mode per file, from Figma's own import documentation and example.
- **Tokens Studio**: sets, themes and set order, from the plugin's documented sync format; Penpot's token import reads the same shape.
- **Style Dictionary 5**: the `config.json` shape and its two source forms.

---

## US-CLI-DESIGN-SYSTEM-ADAPTERS: Hand the Design System to Each Design Tool in Its Own Format

**As a** developer whose team designs in Claude Design, Figma, Penpot or a Style Dictionary pipeline,
**I want to** find each design tool's own token file inside the design-system bundle,
**so that** I can load my app's colours, radii, spacing and type into that tool without converting anything by hand.

### Configuration

```bash
# The bundle, with every adapter under adapters/
sovrium design-system app.ts --format bundle --output design-system

# Then, per tool:
#   Claude Design     publish design-system/adapters/claude-design/project/ as a Design System artifact
#   Figma             import design-system/adapters/figma/light.tokens.json and dark.tokens.json as two modes
#   Tokens Studio     load design-system/adapters/tokens-studio/tokens.json (Penpot: import the same file)
#   Style Dictionary  style-dictionary build --config design-system/adapters/style-dictionary/config.json
#                     style-dictionary build --config design-system/adapters/style-dictionary/config.dark.json
#   Design agents     copy design-system/adapters/design-md/ to the project root
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                     | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-DESIGN-SYSTEM-ADAPTERS-001        | The Claude Design tokens decode against contract 0.2.47, with light and dark themes, a usage per token and no CSS reference                                                                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-002        | The Claude Design project carries a brand book and one offline card per drawn component                                                                                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-003        | The Figma files use px and seconds, one file per mode, with the same token paths and types in each                                                                                                                                                            | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-004        | The Tokens Studio file decodes against its contract, with a theme per mode over sets its order names                                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-005        | The Style Dictionary config decodes against its contract and builds from the bundle's own tokens                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-006        | Every adapter is derived from the bundle's tokens: same sRGB colours, listed in the manifest, byte-identical across exports                                                                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-007        | A Style Dictionary dark config builds the bundle's dark tokens under `.dark`: it equals the pinned dark sample, reads only the bundle's own dark document, is listed as an adapter file, and redeclares every token under `.dark`, colours and the rest alike | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-008        | The Claude Design project carries the index the artifact reads first, with no clock in it: the marker, the app's name, no library, no asset, the epoch as its one date and no last change                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-009        | The Claude Design project carries a bare cover folder: one SVG whose three to five fills are tokens, the brand's primary among them, with the system's name and no literal colour                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-010        | The Claude Design tokens name each font by its path under `fonts/`, and every named file is in the project                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-011        | The kit stylesheet is the project's `components/bundle.css`, which the page preloads; no card links a stylesheet, and the sheet declares no font face                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-012        | The Claude Design project holds no picture, video or sound as a file, and the media cards render without one; the bundle's own `assets/` still ships them                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-013        | An app declaring no type scale or spacing is told so in the brand book, with the platform's text ladder as a table, and no platform default becomes its token                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-014        | The Claude Design project ships the `components/bundle.js` its index's namespace promises, so the previews run live and grow to fit instead of being clipped                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-015        | The Claude Design cover sets the name bottom-left with an inset, 64 to 120 px in a 440 px zone beside the colour blocks, or under a top band when the name is too wide                                                                                        | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-016        | In an app declaring several languages, the Claude Design brand book names the default language beside the pronoun                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-017        | The bundle carries a `design-md` adapter: the DESIGN.md `--format design-md` prints and its sidecar, both decoding against their contracts and listed in the manifest                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-ADAPTERS-REGRESSION | A developer exports the bundle and finds each design tool's file ready to load                                                                                                                                                                                | ✅     |

### Implementation References

- **Builder**: pure, one `toProvider(bundle)` per tool, in `src/domain/models/app/design/adapters/export/`, beside the import side's `fromProvider(file)` in `src/domain/models/app/design/adapters/import/`.
- **Input**: the bundle's in-memory `tokens/` documents and component kit manifest, never the `App`. That is the whole of the derivability bound `-006` asserts.
- **Manifest**: every adapter file is listed with `role: "adapter"`, and the manifest's `adapters` names every projection, `design-md` included.
- **Lengths**: rem to px and back at a 16px base. Figma's px-only import makes the base a lossy assumption for an app whose root font size is not 16px; the bundle does not guess another.
- **Dark in Style Dictionary** (`-007`): Style Dictionary has no modes, so dark is a **second config**, `adapters/style-dictionary/config.dark.json`, exactly the pinned 5.7.0 dark sample: source `../../tokens/dark.tokens.json`, one `css/variables` file `variables.dark.css` with `options.selector: ".dark"`, which replaces the default `:root`. The light `config.json` keeps the light document as its only source; reading both in one run would let the dark colours override the light ones under the same names. Both configs write to `build/css/` under different file names, so neither run overwrites the other.
- **The Claude Design folder publishes as it is** (`-008` to `-013`, DEC-674). Reading its `tokens.json` back through `sovrium design-system import --dry-run` changes nothing. The index sample `-008` decodes is transcribed from the type's `SKILL.md`, and the cover's rules from its `reference/cover.md`; neither file is pinned under `scripts/baselines/design-system-adapters/claude-design/0.2.47/`.
- **Live previews need the bundle script** (`-014`). The index's `namespace` makes the page expect `components/bundle.js`; without it the page draws every card static, and a static row is clipped at its marker height (`height` is the row's starting size, which only a live preview grows past). The script is one classic script assigning `window.<namespace>`, with the `@ds-bundle` format-4 header naming the namespace and the component folders, never `Cover`. The index's `libraries` stays empty, so the script must not need React to load: each component it names is a placeholder that draws nothing over the server-rendered preview.
- **The cover's layout** (`-015`) follows the type's `reference/cover.md`: one 960 px layout, the name bottom-left with a left inset, sized 120 down to 64 px so its longest line fits a 440 px text block, a 13–14 px muted tagline under it, every block right of x = 480; a name still too wide at 64 px takes the top-band skeleton (a 96–120 px band across the top, the name beneath it).
- **The cover owns the name and tagline** (`-015`, `-002`, `-008`). The page shows the cover directly above the brand book, so the two do not say the same thing twice: the cover's tagline is exactly the identity sentence "The design system of <app>, exported from its Sovrium config.", and the Claude Design `README.md` carries neither a `# <app>` heading nor that sentence, opening straight into its intro. The importer reads no heading, so import round-trips are unaffected.
- **The dark file redeclares every token, not only colours — accepted, not filtered.** The dark token document is the light one with its colour group swapped and every other group identical, so the spacing, radius and type variables it redeclares under `.dark` carry the same values `:root` already set, and the cascade paints nothing different. Narrowing the file to colours would need a Style Dictionary `filter`, which the pinned contract does not cover; a filter the fixture never exercised is a guess at an upstream behaviour, and an adapter is tested against its pinned contract only. Redundant declarations cost a few bytes; a wrong filter would silently drop a variable. If a later contract pins a file `filter`, narrowing becomes a new criterion.

---

## Coverage Summary

| User Story                    | Title                                                        | Spec Count            | Status |
| ----------------------------- | ------------------------------------------------------------ | --------------------- | ------ |
| US-CLI-DESIGN-SYSTEM-ADAPTERS | Hand the Design System to Each Design Tool in Its Own Format | 17 + 1 regression     | ✅     |
| **Total**                     |                                                              | **17 + 1 regression** |        |
