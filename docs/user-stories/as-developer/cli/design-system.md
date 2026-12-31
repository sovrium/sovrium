# `sovrium design-system`

> **Feature Area**: CLI — export the app's design system offline, beside its config
> **Schema**: `src/domain/models/api/admin/design-system/design-system.ts` (the shared DTCG contract); `src/domain/models/api/admin/design-system/adapter-design-md.ts`, `src/domain/models/api/admin/design-system/adapter-design-md-sidecar.ts` and `src/domain/models/api/admin/design-system/adapter-design-md-surface-brief.ts` (the DESIGN.md export, `-015` to `-021`)
> **E2E Specs**: `specs/cli/design-system.spec.ts`
> **Decision**: DEC-086 (the `design` key), ADR-022 amendment A2, DEC-1184 (the DESIGN.md export)

---

## Overview

The third projection of `buildDesignSystem(app)`, beside `sovrium schema` and `sovrium validate` — and the one that makes the design system genuinely useful to an agent.

`sovrium design-system --output DESIGN.md` writes a file next to `app.ts` that `CLAUDE.md` can reference. The intended outcome is concrete: an agent asked to add a page reads the principles, the voice, the tone per situation and the token values, and produces something on-brand on the first attempt, because the rules were given rather than inferred from a palette of hex values.

**Offline by construction.** Unlike the two HTTP projections this needs no server, no database and no session — it reads a config file and prints. That is what lets it run in a pre-commit hook or a CI step, and it is why `CLI-DESIGN-SYSTEM-004` runs against a committed multi-file `app.ts` — a type-only `sovrium` import, the design block in a sibling module, a required secret in `env` — rather than a single inline JSON object.

**Markdown is the default, not JSON**, because the default consumer is a model reading a context window. Piping the brief into a file or a prompt should need no flag; `--format json` is for tooling.

### Two refusals, and why each is a refusal rather than a fallback

- **An unknown `--format`.** Silently falling back to markdown is the worse failure: a CI step asking for `yaml` receives markdown, exits 0, writes the wrong file, and nobody looks again. It exits 1 naming the accepted values.
- **A config that fails validation.** Exporting from an unvalidated config produces a design system describing an app that cannot boot — handed to an agent, that is a brief for building against a config nobody runs. It exits 1 with the decoder's own message.

Both refusal specs carry a **positive control** proving the command exists and exits 0 on good input. Without it the assertions are satisfied by a binary that has no `design-system` command at all, since an unknown subcommand also exits 1.

---

## US-CLI-DESIGN-SYSTEM: Export the Design System Beside the Config

**As a** developer configuring a Sovrium app,
**I want to** generate my app's design system as a file next to `app.ts`,
**so that** an AI agent working in my repo is handed my design rules instead of inventing them.

### Configuration

```bash
# The agent brief, on stdout
sovrium design-system app.ts

# Committed beside the config, referenced from CLAUDE.md
sovrium design-system app.ts --output DESIGN.md

# The DTCG token document, for tooling
sovrium design-system app.ts --format json --output tokens.json

# The same document for the dark colour mode
sovrium design-system app.ts --format json --mode dark --output dark.tokens.json

# A DESIGN.md for design agents: token front matter, eight fixed sections,
# then .impeccable/design.json, one surface brief per zone and, if absent, PRODUCT.md
sovrium design-system app.ts --format design-md --output DESIGN.md
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                    | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-DESIGN-SYSTEM-001        | Prints an llms.txt-shaped markdown brief to stdout by default                                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-002        | `--format json` prints a parseable DTCG document with the object colour value                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-003        | `--output` writes the file, creating parent directories, and does not also print it                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-004        | Runs offline against a multi-file `app.ts` config and names its `signature` accent                                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-005        | Refuses an unknown `--format` rather than silently defaulting                                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-006        | Refuses a config that fails validation instead of exporting a partial system                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-REGRESSION | A developer can export the design system beside their config, in either format                                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-007        | `--mode dark` prints the dark token document; the light output is unchanged                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-008        | Without declared dark colours, the dark document carries the inherited dark palette                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-009        | `--mode` is refused unless `--format json`: the brief and the bundle already describe both schemes                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-010        | The markdown brief gives every colour role its light and its dark value side by side                                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-011        | The brief's radius, spacing, breakpoint and duration tables say whether each step is declared or inherited                                                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-012        | The DTCG document marks each radius, spacing, breakpoint and duration token as declared or inherited                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-013        | In an app declaring several languages, the brief names the default language beside the pronoun, a zone's line too, and the document carries it as `voiceLanguage`                                                            | ✅     |
| CLI-DESIGN-SYSTEM-014        | An app with one language, or none declared, prints the pronoun bare and names no language                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-015        | `--format design-md` prints a DESIGN.md: token front matter that decodes, the eight sections in their fixed order, and the generated marker right after the front matter                                                     | ✅     |
| CLI-DESIGN-SYSTEM-016        | Its `colors` carry every colour the app paints in light, and the sidecar gives each colour its dark value and says whether the app declared it or inherited it                                                               | ✅     |
| CLI-DESIGN-SYSTEM-017        | Its `typography` names the type rungs by role: `display`, `headline` from `h1`, `title` from `h2`, `body` and `label` from `caption`; other declared rungs keep their names, and the faces are described in the sidecar      | ✅     |
| CLI-DESIGN-SYSTEM-018        | `--format design-md --output` writes DESIGN.md, then `.impeccable/design.json` beside it, and a `PRODUCT.md` only when the folder has none                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-019        | `--output` also writes one surface brief per zone under `.impeccable/surfaces/`, naming the zone's page files and the Mode its name or pattern implies, and never replaces a brief that exists                               | ✅     |
| CLI-DESIGN-SYSTEM-020        | The front matter's components use only the eight component properties and name tokens the file declares, and the body ends with the fixed Do's and Don'ts saying how this design changes                                     | ✅     |
| CLI-DESIGN-SYSTEM-021        | A second export is byte-identical and keeps what was written inside the narrative blocks; a DESIGN.md without the generated marker is not overwritten without `--force`; `--mode` and `--pages` are refused                  | ✅     |
| CLI-DESIGN-SYSTEM-022        | A colour a role defines is exported as the token the site paints, in light and dark; where a name is in the palette, the palette's own value is exported, and a role's `dark` fills its dark value when the palette has none | ✅     |

### Why the pronoun names a language only when there are several

`design.voice.pronoun` is one value, and it is written in the default language. In an app declaring several languages a bare `tu` is an instruction an agent writing the English half cannot reconcile, so the brief and the Claude Design brand book print `tu (fr)`. A zone's pronoun replaces the app's in that same language, so its line carries the same qualifier. With one language the bare line is already true and the qualifier answers nothing, so none is printed. With no `languages` key there is no language to name, and printing the platform's fallback would state something the config never said. Prose an agent obeys gets the qualifier; structured values do not: `voice.pronoun` in the token document and the console's guidance facets stay the declared value, and the language travels beside them as `voiceLanguage`. The renderers read it from the document, never the config, because the share reader has only the document.

### A DESIGN.md for design agents (`-015` to `-021`)

Design agents read a `DESIGN.md` of a fixed shape: YAML front matter holding the design tokens, then up to eight sections with fixed headings in a fixed order, and a JSON sidecar at `.impeccable/design.json` for what the front matter cannot hold. The default brief above is shaped for a model reading prose and is not that file, so a design agent handed it parses nothing. `--format design-md` prints the file those agents read, from the same two token documents the bundle is made of; the brief stays the default.

- **The front matter is the token layer** (`-015`). Exactly seven keys: `name`, `description`, `colors`, `typography`, `rounded`, `spacing`, `components`. Shadows, motion and breakpoints are not front-matter groups in this format, so they go to the sidecar's `extensions`. The body has the eight sections, `Overview`, `Colors`, `Typography`, `Layout`, `Elevation & Depth`, `Shapes`, `Components`, `Do's and Don'ts`, in that order and spelled exactly, because the tools parsing the file match the headings. A comment right after the front matter says the file is generated and how to regenerate it.
- **Colours are the light palette; dark rides in the sidecar** (`-016`). `colors` holds every colour the app paints in the light scheme, under its token name, in the same notation the token document gives it. The format has one value per colour, so each colour's dark value, and whether the app declared it or inherited it from the platform, is in the sidecar's `extensions.colorMeta.<name>`.
- **Type rungs are named by role** (`-017`). The format names text roles `display`, `headline`, `title`, `body` and `label`; Sovrium names rungs after the HTML they style. `display` stays `display`, `h1` becomes `headline`, `h2` becomes `title`, `body` stays `body` and `caption` becomes `label`; every other declared rung (`lead`, `h3`, `overline`…) keeps its own name. Only the rungs the config declares appear, and a role names a face only when its rung declares one: the faces themselves (`typographyMeta.sans`, `typographyMeta.mono`) are described in the sidecar. An app declaring no rung has an empty `typography`, so no size or face the platform chose is passed off as the app's own, and importing the file back changes nothing.
- **`--output` writes the file and its records** (`-018`, `-019`). DESIGN.md first, then the sidecar beside it, so the sidecar is never older than the file it extends. Then, add-only: one surface brief per zone under `.impeccable/surfaces/`, and a `PRODUCT.md` holding what the configuration says about the product and marking the rest as not recorded. Neither is ever replaced, because both are meant to be completed by hand.
- **Mode comes from the zone** (`-019`). A zone's name says what kind of surface it is more reliably than its pattern: a zone named `product`, `app`, `admin`, `dashboard`, `settings` and the like is `Operate`; `docs`, `help`, `guides`, `blog`, `legal` and the like is `Read`; `gallery`, `portfolio`, `showcase` is `Experience`; `marketing`, `landing`, `home`, `website`, `pricing` is `Persuade`. When the name says nothing, a pattern under `/app/`, `/admin/`, `/dashboard`, `/settings` or `/account` is `Operate`, and one under `/docs/`, `/help/`, `/blog/` or `/kb/` is `Read`. Otherwise the brief says the Mode was not inferred and asks for one. A brief's target is the file holding the zone's first page; a zone whose pages share a file with another zone's gets no brief, and the command says so.
- **Generated, then completed by hand** (`-020`, `-021`). Every section ends with a narrative block (`<!-- sovrium:narrative:begin section="…" -->` … `<!-- sovrium:narrative:end -->`), empty when generated. Text written inside one survives the next export; text written anywhere else does not. The front matter's components are the shadcn/ui anatomy drawn from the tokens, using only the eight properties the format allows (`backgroundColor`, `textColor`, `typography`, `rounded`, `padding`, `size`, `height`, `width`) and naming tokens by reference. The Do's and Don'ts are fixed text: this app is restyled in its `design` key, `design.components`, and a component's `classes` or `className`, and never by a CSS file, a new visual world or a pasted value.
- **Deterministic** (`-021`). The same config gives the same bytes: the sidecar's one date is the Unix epoch, and the file names no engine version and no absolute path, so a committed DESIGN.md only changes when the design does. A `DESIGN.md` without the generated marker is someone's own file and is refused unless `--force` is given. `--mode` and `--pages` are refused as for the brief.

### Implementation References

- **Command**: `src/cli/commands/design-system.ts`, dispatched from `src/cli/runtime/dispatch.ts`.
- **Mirror `sovrium schema`'s `--output` behaviour**: it creates parent directories and reports the path it wrote. A sibling command that did neither would be a gratuitous difference.
- **Validation**: route through `decodeAppConfigObject` so the command refuses exactly what `sovrium validate` and `sovrium start` refuse — the promise that one config verdict holds across every entry point.
- **Confidentiality**: the same bound as the HTTP projections. `CLI-DESIGN-SYSTEM-004` asserts no resolved env value reaches stdout, on the surface an operator is most likely to paste into a shared context window.

### Dark mode is a second document, not a second shape (`-007`, `-008`)

A DTCG document describes ONE colour mode, and the default one is the light one. DTCG 2025.10 expresses modes as separate token documents chosen by a resolver, rather than as a field inside each token.

`--mode dark` therefore prints a second document of the **same shape**: the same groups, the same token names, the same extension, with the colour group swapped for the colours the app paints under `.dark`. The rules:

- **Light is the default.** `--format json` with no `--mode` prints exactly what `--mode light` prints, so tooling that reads the file needs to know nothing about modes. That is why a mode is a flag and not a shape change.
- **Only colours change.** Spacing, radius, type and motion have no dark variant in `design`, so the dark document carries them unchanged. A dark document that dropped them would be an incomplete design system rather than a mode of one.
- **An app that declares no dark colours still has a dark mode.** It paints the inherited shadcn dark palette, so that is what `--mode dark` prints (`-008`). An empty or light-coloured dark document would describe a theme the app does not paint.
- **An unknown mode is refused**, naming `light` and `dark`, for the reason an unknown `--format` is: a CI step asking for `sepia` and receiving the light document exits 0 and writes the wrong file.

`--mode` selects which token document `--format json` prints. The bundle (`US-CLI-DESIGN-SYSTEM-BUNDLE`) always carries both documents and the resolver that picks between them.

### `--mode` belongs to the JSON document alone, and the brief shows both schemes (`-009`, `-010`)

`--mode` picks one of two token documents, so it has a meaning for `--format json` and for nothing else. The markdown brief and the bundle each describe **both** schemes at once — the brief in one table, the bundle in two token files and a resolver — so there is no scheme for the flag to select.

- **Given anywhere else, `--mode` is refused** (`-009`), with exit 1 and one sentence: "`--mode` selects the JSON token document; the markdown brief and the bundle describe both schemes." Ignoring it is the failure the unknown-`--format` refusal exists to prevent: a CI step asking for a dark brief exits 0 holding the two-scheme one. A refused bundle writes nothing.
- **The brief's colour table has a Dark column** (`-010`). It reads `Token | Light | Dark | Usage | Pairs with`, one row per colour role, and a sentence above it says the Dark column is what the app paints under `.dark`. The dark value is the operator's `design.darkColors` over the inherited dark defaults, through the same cascade the dark token document uses, so each Dark cell equals that document's value for the same role and the brief and the token files cannot describe two different dark schemes.
- **Every reader of the brief carries the column**: `--format md`, `GET /api/admin/design-system.md`, the MCP markdown tool, and the bundle's `DESIGN.md`, which stays byte-identical to `--format md`. None of the three that is not the JSON export takes a mode.

### Every merged step says who chose it (`-011`, `-012`)

Radius, spacing, breakpoints and durations are exported as the ladder the app ships: the platform's steps with the config's declarations laid over them. That is right, since an app that declares `md` still responds at `lg`, but a bare merge hands an agent ten radii as though the app had chosen all ten. An app that deliberately uses three radii then sees `base 4px` in its own brief and has no way to tell it is the platform's.

- **The brief's measure tables carry a Provenance column** (`-011`), like the Shadow table's: `Token | Value | Provenance`, each row `declared` when the config wrote that step and `inherited` when the platform supplied it, with a sentence above each table saying so. Every step the app ships is still listed; the column is what makes the list honest.
- **The DTCG document carries the same fact on each token** (`-012`), as `$extensions["com.sovrium.design-system"].provenance`, in both the light and the dark document. An importer that ignores extensions reads the same tokens; one that reads them can leave the inherited steps alone.
- **A declared step is `declared` even when its value equals the platform's.** The column reports who chose the step, not whether it differs.

---

## Coverage Summary

| User Story           | Title                                      | Spec Count            | Status |
| -------------------- | ------------------------------------------ | --------------------- | ------ |
| US-CLI-DESIGN-SYSTEM | Export the Design System Beside the Config | 22 + 1 regression     | ✅     |
| **Total**            |                                            | **22 + 1 regression** |        |
