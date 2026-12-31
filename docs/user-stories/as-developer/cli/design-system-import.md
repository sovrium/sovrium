# `sovrium design-system import`

> **Feature Area**: CLI — convert a design tool's token file into the app's `design` key, offline
> **Schema**: `src/domain/models/app/design/adapters/import/design-import-report.ts` (the import report), with the provider contracts of `US-CLI-DESIGN-SYSTEM-ADAPTERS`
> **E2E Specs**: `specs/cli/design-system-import.spec.ts`
> **Decision**: ADR-022 amendment A12 (the import is a file-to-file conversion), DEC-656 (the adapter and import mapping rules), DEC-1185 (reading a DESIGN.md)
> **Contracts**: `scripts/baselines/design-system-adapters/<provider>/<version>/export-sample*` — what each tool really exports

---

## Overview

The bundle hands the design system to Claude Design, Figma, Tokens Studio, Penpot and Style Dictionary (`US-CLI-DESIGN-SYSTEM-ADAPTERS`). Design work then happens in those tools, and it has to come back without someone reading hex values off a Figma panel and typing them into `app.yaml`. `sovrium design-system import` does that typing. It reads a token file a design tool exported, converts it, and either prints what would change in the app's `design` key or writes it:

```bash
sovrium design-system import tokens.json --config app.yaml              # dry run: the diff and what was left out
sovrium design-system import tokens.json --config app.yaml --write      # write it into the config
sovrium design-system import figma-modes/ --config app.yaml --from figma
```

**A conversion, not an editor.** It has no canvas, no picker and no model in the loop. The same input gives the same output, every time, and it decides nothing the input did not state. It reads a local path and writes the operator's own config file — never a running instance, never over HTTP, never in the console, never as an MCP tool. That is the whole of what ADR-022 A12 authorises, and each bound is a spec below.

### One mapper, one adapter per provider

Each provider gets an import adapter, `fromProvider(file)`, that turns what the tool exports into canonical DTCG — light and dark, aliases resolved. **One mapper** then turns canonical DTCG into `design`. A provider adapter never writes `design` itself, so there is one set of mapping rules, not five.

| `--from`           | Reads                                                                                                                               | Modes come from                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `claude-design`    | a Design System artifact's `tokens.json` (contract 0.2.47), or the project folder holding it                                        | the `light` and `dark` theme ids; any other theme is reported                                                                                |
| `figma`            | Figma's native Variables DTCG export: one file, or a folder of one file per mode                                                    | the file names: a name containing `dark` is the dark mode, the other is light                                                                |
| `tokens-studio`    | a multi-set folder (`$themes.json`, `$metadata.json`, set files) or a single file of sets                                           | the themes: a theme named with `dark` is the dark mode, the first other theme is light; `source` sets resolve aliases and are never imported |
| `style-dictionary` | its source tree, legacy `value`/`type` or DTCG `$value`/`$type`, one file or a folder of `*.json`                                   | none: Style Dictionary has no modes, so only light is read                                                                                   |
| `dtcg`             | a DTCG document, a `*.resolver.json` resolver, or a folder holding a base and a `dark` file                                         | the resolver modifier whose contexts include `dark`, light being its default                                                                 |
| `css`              | CSS custom properties under `:root` and `.dark`, and a Tailwind v4 `@theme` block                                                   | `:root` is light, `.dark` is dark                                                                                                            |
| `design-md`        | a `DESIGN.md` whose YAML front matter carries a token group, with its `.impeccable/design.json` sidecar beside it when there is one | the front matter is light; the sidecar's `colorMeta.<name>.dark` values are dark, and only those                                             |

**Detection, and its one refusal.** Without `--from`, the format is detected from the input's shape: a `color.tokens` list is Claude Design, `$themes` or `$metadata` is Tokens Studio, a `com.figma.*` extension is Figma, a legacy `value`/`type` tree is Style Dictionary, `$value` leaves or a resolver are DTCG, `:root` / `.dark` / `@theme` is CSS, and a Markdown file whose front matter holds `colors`, `typography`, `rounded` or `spacing` is a DESIGN.md. A Figma or Style Dictionary file in plain DTCG form is DTCG, and reads the same either way. An input matching **two** shapes is refused, naming both candidates, rather than read as one of them by a rule nobody can see (`-014`). `--from` settles it.

### The mapping rules (the one mapper)

- **Colours.** A `color` token goes to `design.colors` under its path joined with `-`, lower-cased, a leading `color` or `colors` group dropped (`colors.font.base` → `font-base`, `theme.backgroundSubtle` → `theme-background-subtle`). Its dark value goes to `design.darkColors` **only when it differs** from what the app already paints in dark, once the light changes are applied. A full-mode source (Claude Design, Figma mode files) states every token in dark, so a dark value it states equal to the light one is still written when the app would paint something else there (`-025`). A layered source (a DTCG folder or resolver, a Tokens Studio theme, a CSS `.dark` block) contributes only the tokens its dark layer itself states; a token that reaches dark only through the base writes nothing (`-026`). Hex is written lower-case; aliases are resolved to the literal they name.
- **Lengths.** A dimension under a group named `radius` or `borderRadius` (or a Tokens Studio `borderRadius` token) goes to `design.radius`; under `spacing` or `space` (or a `spacing` token) to `design.spacing`; under `breakpoint`, `breakpoints` or `screen` to `design.breakpoints`. Claude Design's `space-<step>` and `radius-<step>` names drop their prefix. Radius and spacing are written in `rem` at a 16px base, except a length of 1000px or more, which stays in `px` so a pill radius reads `9999px` rather than `624.9375rem` (`-027`); breakpoints stay in `px`, the only unit the schema accepts for them.
- **Families.** A `fontFamily` token (or a Tokens Studio `fontFamilies` token) under a group named `font` or `fontFamily` goes to `design.typeScale.families.<key>`: the first family is `family`, the rest of the stack `fallback`.
- **Text styles.** A text style named for a rung of the type-scale ladder (`display`, `h1`…`h6`, `lead`, `body`, `bodySmall`, `caption`, `overline`) goes to `design.typeScale.steps.<rung>`. Every other text style is **reported, never invented** into a ladder rung it does not name (`-012`).
- **Everything else** is reported in the unmapped list with a reason: a third colour theme, a family or group naming no `design` key, a token type with no home (`sizing`, `boxShadow`, `duration`, `number`, `string`, composition), an alias that does not resolve, a Tokens Studio colour `modify` operation.
- **Components are never imported** (`-018`). A Claude Design project or a bundle carries a component kit; import counts the components it found and reads tokens only.

**A change is a real change.** The diff compares against what the app **already paints**, declared or inherited, and compares by value: `10px` and `0.625rem` are the same length at a 16px base, two colours are the same when their sRGB hex is, and an inherited shadcn default the source repeats is not a change. That is what makes an export read straight back report nothing (`-011`, `-019` to `-022`). Import adds and changes keys; it never removes a key the source does not mention.

### Reading a DESIGN.md (`-031` to `-035`)

A DESIGN.md is the design record design agents read and write: a Markdown file opening with YAML front matter (`name`, `description`, `colors`, `typography`, `rounded`, `spacing`, `components`), and a JSON sidecar at `.impeccable/design.json` that carries what the front matter has no room for, the dark value of each colour among it. Sovrium writes one with `sovrium design-system --format design-md` (`US-CLI-DESIGN-SYSTEM`); this is the way back, so a palette or a type ladder an agent proposed in that file reaches `design` through the same diff as any other import.

- **The source is the file.** `sovrium design-system import DESIGN.md` reads the front matter, and the sidecar at `.impeccable/design.json` in the same folder when one is there. A Markdown file whose front matter holds none of the four token groups is not a token file and is refused like any other (`-034`).
- **Colours** (`-031`): `colors.<name>` goes to `design.colors.<name>`, written as the file spells it (a hex lower-cased, an `oklch()` as written). The sidecar's `extensions.colorMeta.<name>.dark` goes to `design.darkColors.<name>` by the layered rule: only the colours the sidecar gives a dark value contribute one. A sidecar entry naming a colour the front matter does not declare is reported. With no sidecar, only light is read.
- **Lengths** (`-032`): `rounded.<key>` goes to `design.radius.<key>` and `spacing.<key>` to `design.spacing.<key>`, by the shared length rule (rem at a 16px base, px from 1000px up, so `full: 9999px` stays a pill).
- **Type** (`-033`): a DESIGN.md names its type roles `display`, `headline`, `title`, `body` and `label`; they go to the ladder rungs `display`, `h1`, `h2`, `body` and `caption`, each with its size, weight, line height and tracking. A role named for a rung itself (`h3`, `lead`, `overline`, …) goes to that rung, and wins over a role that only maps onto it. Any other role (`control`, `mono`, …) is reported, never invented into a rung. The `body` role's family goes to `design.typeScale.families.body` and the `display` role's (else `headline`'s) to `families.title`, unless one of the app's faces, declared or inherited, already paints that family: then no face changes, which is what lets the app's own export read back empty.
- **Everything else is reported** (`-034`): each entry of `components` (the app draws shadcn's anatomy, restyled through `design.components`, so a component's colours in a DESIGN.md are a proposal to read, never a key to write), `name`, `description`, and any top-level key the format does not define.
- **A round trip is empty** (`-035`): the DESIGN.md and sidecar the app's own `--format design-md` export writes read back with no change.

### Writing

- **YAML and JSON configs** (`-015`): `--write` patches the `design` key and nothing else — a comment or a key elsewhere in the file survives. The result is validated before it is written; a second `--write` with the same input changes nothing and says so.
- **TypeScript configs** (`-016`, `-017`): the TypeScript file is never edited. `--write` writes the whole resulting `design` — the config's own design merged with the import — to a sidecar `design.json` beside it, and prints the two lines to paste: `import design from './design.json'` at the top of the file and `design,` in place of the inline block. The runtime reads a JSON import natively, so nothing else is needed. Swapping the inline `design` for that property loses nothing, because the sidecar already holds it. A `$ref` include is not printed: it resolves in a YAML or JSON config only, and a TypeScript config refuses it.
- **A config that fails validation is refused** before anything is written (`-023`), with the decoder's own message — the same verdict `sovrium validate` gives.

### Why each refusal is a refusal rather than a fallback

- **An input that is not a token file** (`-013`): a stray `package.json` or an app config read as "no tokens" would exit 0 with an empty diff, which reads as "your design is already in sync". It exits 1 naming the accepted formats.
- **An ambiguous input** (`-014`): read as one format by a hidden precedence, it imports a different design than the operator meant, silently. It exits 1 naming the candidates and the `--from` that settles it.
- **A URL** (`-024`): the import reads a path, never a URL, and calls no provider API. A URL accepted "for convenience" is network egress the bounds forbid, and a remote file that changes between two runs breaks the idempotence `-015` asserts.

Every refusal spec carries a positive control proving the command exists and accepts good input, since an unknown subcommand also exits 1.

**A write keeps the file as the operator set it up** (`-029`, `-030`). The bytes land through a temp file renamed over the target, so the rewritten config or sidecar carries the permission bits the original had (a `0600` config stays `0600`), never the default of a new file. A write that fails leaves the original, its bytes and its mode untouched; that half is held by the unit test beside the writer, which makes the folder unwritable (`src/cli/commands/design-system/import-write.test.ts`). Ownership and extended attributes are out of scope.

### Inspiration

- **Tokens Studio** resolves sets through themes and keeps `source` sets out of the output; the import follows the same reading.
- **Style Dictionary** detects its two token forms by the presence of `$value`/`$type` anywhere, never mixing them; the import does the same.
- **The DTCG 2025.10 resolver** expresses modes as contexts of a modifier rather than a field of each token.
- **`sovrium library add`** writes the operator's config file and nothing else, with `--dry-run` printing exactly what a write would do.

---

## US-CLI-DESIGN-SYSTEM-IMPORT: Bring a Design Tool's Tokens Back Into the Config

**As a** developer whose designers changed the colours, radii and type of my app in Claude Design, Figma, Penpot or Tokens Studio,
**I want to** convert the token file their tool exports into my app's `design` key with one command,
**so that** the config follows the design without anyone copying values by hand, and I can review the change as an ordinary diff.

### Configuration

```bash
# What would change, written nowhere
sovrium design-system import tokens.json --config app.yaml

# Write it, then review the diff in git
sovrium design-system import tokens.json --config app.yaml --write

# Figma: a folder of one file per mode
sovrium design-system import figma-export/ --config app.yaml --from figma

# A TypeScript config: a sidecar design.json and the import line to paste
sovrium design-system import tokens.json --config app.ts --write

# The report, for tooling
sovrium design-system import tokens.json --config app.yaml --json
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                          | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-DESIGN-SYSTEM-IMPORT-001        | A Claude Design tokens file imports its light and dark colours, lengths and families, reporting what it left out   | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-002        | A Figma native export imports its colours with aliases resolved, reporting the tokens no group places              | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-003        | A folder of Figma mode files imports light and dark, with px lengths written back as rem                           | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-004        | A Tokens Studio folder resolves its sets through its themes, importing enabled sets only                           | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-005        | A Tokens Studio single file resolves aliases across sets and writes the dark colours its dark set states           | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-006        | A Style Dictionary legacy token tree imports its colours                                                           | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-007        | A Style Dictionary DTCG folder imports its colours and reports a group naming no design key                        | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-008        | A DTCG resolver imports light and dark, and a resolver whose source is missing is refused naming it                | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-009        | CSS variables and a Tailwind theme block import colours, dark colours, radius, breakpoints and families            | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-010        | A dry run writes nothing and prints the design diff and the unmapped report                                        | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-011        | Colour roles, radius, spacing, breakpoints and families round-trip losslessly through the DTCG export              | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-012        | Text styles on the type-scale ladder are imported and every other text style is reported                           | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-013        | An input that is not a token file is refused, naming the accepted formats                                          | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-014        | An input matching two formats is refused naming both, and the from flag settles it                                 | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-015        | Writing into a YAML or JSON config patches only design, passes validation, and changes nothing the second time     | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-016        | Writing for a TypeScript config leaves it untouched and writes a sidecar design file plus a printed import line    | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-017        | The printed import line makes the TypeScript config read the sidecar design                                        | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-018        | Components are never imported, and the report counts the ones it found                                             | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-019        | A Claude Design round trip through the bundle adapter reports no change on the lossless keys                       | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-020        | A Figma round trip through the bundle adapter reports no change on the lossless keys                               | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-021        | A Tokens Studio round trip through the bundle adapter reports no change on the lossless keys                       | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-022        | A Style Dictionary round trip through the bundle adapter reports no change on the lossless keys                    | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-023        | A config that fails validation is refused before anything is written                                               | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-024        | A URL is refused as a source: the import reads a local path only                                                   | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-025        | A full-mode source writes an explicit dark value equal to its light one when the app paints something else in dark | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-026        | A layered source writes only the dark tokens its dark layer states, an explicit restatement included               | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-027        | A radius or spacing length of 1000px or more is written in px, a shorter one in rem                                | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-028        | Components are counted by the Claude Design definition, each name once                                             | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-029        | A YAML or JSON config the import writes keeps the permission bits it had                                           | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-030        | The sidecar design a TypeScript config reads keeps its permission bits when an import rewrites it                  | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-031        | A DESIGN.md imports its colours, and the dark values its sidecar states                                            | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-032        | A DESIGN.md imports its rounded and spacing scales as radius and spacing                                           | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-033        | A DESIGN.md imports its type roles onto the ladder rungs they name, and its families as faces                      | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-034        | A DESIGN.md is detected by its front matter, and its components and metadata are reported, never imported          | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-035        | The DESIGN.md the app's own export writes reads back with no change                                                | ✅     |
| CLI-DESIGN-SYSTEM-IMPORT-REGRESSION | A developer brings a design tool's tokens back into the config and reviews the change                              | ✅     |

### Implementation References

- **Command**: `src/cli/commands/design-system/import.ts`, dispatched as the `import` subcommand of `design-system`.
- **Mapper**: a `design-import-service` beside the `design` schema, canonical DTCG to `design`, once.
- **Adapters**: `src/domain/models/app/design/adapters/import/`, one pure `fromProvider` per provider with a co-located unit test, beside the export side's `toProvider` so each provider's two directions sit in one place.
- **Writer**: `src/cli/commands/library/add-config.ts` (find and judge the config) and `src/cli/commands/library/ts-literal.ts`. The YAML write patches the `design` key's lines only.
- **Report**: `--json` prints `designSystemImportReportSchema`; the text form prints the same changes and unmapped list.
- **The component count** (`-028`) follows the Claude Design 0.2.47 definition of a component, deduplicated by name: a `components/<Comp>/` folder holding a `preview.html` or a `README.md`; the single-file spellings `components/<Comp>.html` and `components/<Comp>.prompt.md`; design-sync's two-level `components/<group>/<Comp>/…`, where the group folder is not itself a component; and the names in `bundle.js`'s `@ds-bundle` header. The format's own folders (`lib/`, `src/`) and a folder holding only types are not components. Counting every folder over-counts those and misses the single-file and bundle-header spellings.
- **The import line for a TypeScript config** (`-016`, `-017`): the two printed lines are `import design from './design.json'` and `design,` rather than a `$ref` line, since a TypeScript config refuses a `$ref` include (`Unknown property '$ref'`) and reads a JSON import natively. The report carries the two lines as `written.importLine` and `written.propertyLine`.

---

## Coverage Summary

| User Story                  | Title                                             | Spec Count            | Status |
| --------------------------- | ------------------------------------------------- | --------------------- | ------ |
| US-CLI-DESIGN-SYSTEM-IMPORT | Bring a Design Tool's Tokens Back Into the Config | 35 + 1 regression     | ✅     |
| **Total**                   |                                                   | **35 + 1 regression** |        |
