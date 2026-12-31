# ADR 045: shadcn/ui is Sovrium's Design System — 100 % base-nova, no derived language, catalogue at parity

**Status**: Accepted. Amended below; A4 is superseded by [A5](#a5-2026-11-29--d122-restored-and-the-engine-text-ladder-moves-to-the-tailwind-defaults-supersedes-a4).
**Date**: 2026-10-11 (rev2 2026-10-11, rev3 2026-10-12)
**Decision Makers**: Founder
**Supersedes**: [ADR-024](./024-restraint-as-the-design-default.md) **in full** (its A12 records it); [ADR-033](./033-apps-admin-first-class-embedded-app.md) D5 (the default no longer lives in `src/admin`)
**Amends**: [ADR-039](./039-config-stability-on-0x.md) D1 (D11, its sixth recorded exception; D2e points here). ADR-022: nothing amended (A2's design-system section is kept, D12). ADR-035: nothing amended (fragments ride the `feat:`).
**Related**: [ADR-022 — Read-Only Operational Data Console](./022-admin-dashboard-operational-data-console.md) · [ADR-023 — Performance-First by Default](./023-performance-first-default-ecoconception-opt-in.md) · [ADR-031 — Vendored Subtrees](./031-vendor-foundational-dependencies-as-squashed-subtrees.md) (explicitly not applicable, D10) · [ADR-032 — `oklch()` is a Colour Value](./032-color-value-oklch.md) · [ADR-034 — Placement Architecture](./034-placement-architecture-one-derivable-home-per-file.md) · [ADR-035 — The Manual Lives With the Code](./035-documentation-co-located-with-code.md) · [ADR-039 — Config Stability on 0.x](./039-config-stability-on-0x.md) (D11 is its exception; its D2e points here) · [Dependency Bump Checklist](../../infrastructure/dependency-bump-checklist.md) · [Theming architecture](../patterns/theming-architecture.md) (rewritten under D12) · `scripts/drift/check-vendored-snapshot-drift.ts` (the model for D1's gate) · `scripts/drift/check-island-payload-budget.ts` · `scripts/drift/check-config-compatibility.ts`

---

## Context

ADR-024 D1 made Sovrium's visual language **derived, not borrowed**: drawn from what Sovrium is
made of (files, plain text, diffs, monospace columns) and defensible because nobody can copy it
without adopting config-as-code. The founder's rulings of
2026-10-11 and 2026-10-12 changed the facts under that decision.

1. **"Derived" became "unreferenced".** Many of the published component types have no reference
   anatomy anywhere: no external system to compare
   against, no checklist of slots and states, so each one is designed from scratch and drifts
   from its neighbours.
2. **shadcn/ui is the vocabulary agents and app authors already know.** A page described in
   shadcn terms (sidebar, sheet, command, field, item) decodes in one read, by a human or by a
   model. The shipped `sovrium-pages` skill already warns that a bare agent invents components
   Sovrium does not have; with shadcn's names as the schema's own, the invented name is usually
   the real one.
3. **The primitives do not change.** Base UI is already a Sovrium dependency
   (`@base-ui/react ^1.8`) and has been shadcn's default primitive library since July 2026.
   Adopting shadcn changes the look and the catalogue, not the accessibility layer underneath.
4. **Aliases were proposed and refused.** The first draft of this ADR kept Sovrium's type names
   and decoded twelve shadcn names onto them. The founder refused it on the ground
   `retired-types.ts` already records: two names for one thing are two entries in every index,
   two spellings in every corpus, and a vocabulary that drifts the moment an author, a skill or
   an agent picks the other one. Sovrium carries one name per thing, and from this programme
   that name is shadcn's. This ruling reaches the token layer too (D5, D12): `--sv-*` is not kept
   as a second spelling of shadcn's variables.
5. **The founder refused a Sovrium design system.** A Sovrium-branded default under shadcn's
   names (a "Sovrium value layer") was proposed in rev2 and refused on 2026-10-12: the binary
   ships shadcn/ui as its only native design system; Sovrium's own products
   brand themselves through their `design` key exactly as a customer does. The engine keeps a
   customisation contract, not a brand.

---

## Decisions

### D1: the token source is a pinned snapshot of shadcn's registry

The default design is not authored in this repository. A `shadcn-registry/` directory under
`scripts/baselines/` holds a pinned copy of shadcn's registry items for base-nova (`index.json`,
`colors/neutral.json`, `font-geist.json`, `registry.json`), `shadcn/tailwind.css`, and the two
block indexes the galleries live in (`new-york-v4/registry.json` for the `chart-*` blocks, the
`new-york` calendar index for `calendar-NN`; base-nova carries neither), at the
version `package.json` pins for the `shadcn` devDependency, with a `manifest.json` (version, item
URLs, sha256 per file, pull date). A transformer (`shadcn-registry-to-design-source.ts`, under
`scripts/build/`) turns the snapshot into the typed source object the existing generator
(`scripts/build/generate-default-design.ts`) already consumes; the five derivations are unchanged
in shape. `src/admin/config/design.ts` is deleted (D12). A new gate, `Shadcn Registry Drift`, on
the `Vendored Snapshot Drift` model, asserts (1) the declared `shadcn` version equals the
manifest's, (2) each snapshot file's hash equals the manifest's, (3) the generated derivations are
byte-equal to a fresh run of the transformer; the snapshot is re-pulled only in a version-bump
commit (`--update-manifest`). No value is hand-authored anywhere: a Sovrium opinion about a
default is, from this ADR, a change to which registry version is pinned.

This keeps ADR-024 A8's _shape_ (one typed source, five derivations, a gate comparing each one
back) and changes its _source_: the typed object is produced from shadcn's registry, never typed
by hand. The snapshot is a `scripts/baselines/` artefact held by a gate, not a `vendor/` subtree
(ADR-031): it is data the build reads, never source anyone reads for implementation detail.

### D2: Base UI, base-nova, Geist

One style for the public catalogue and the operator console. No Radix primitive is imported by
name anywhere; cmdk's dependency on `@radix-ui/react-dialog` is accepted as transitive, lazy and
mounted inside Sovrium's Base UI dialog shell, and an import ban keeps it from spreading. vaul is
not added: shadcn's bottom Drawer is built on Base UI's Dialog plus a gesture hook. The preset is
base-nova with its `font-geist` preset (D4).

### D3: 100 % parity with shadcn's 66 names, under shadcn's spelling, on shadcn's dependencies

Every one of shadcn's 66 component names is reachable from config under shadcn's own spelling:
64 decode as a type (43 unchanged Sovrium literals, 6 reached by the renames of D5, 15 new
types), `form` is a documented stub and `direction` is documented (`languages` `rtl`). The 15
new types are the five promoted options (`combobox`, `native-select`, `input-otp`, `carousel`,
`bubble`), `drawer` (the bottom drawer) and `calendar` (the day grid) re-minted with shadcn's
meaning, and `aspect-ratio`, `attachment`, `collapsible`, `label`, `marker`, `message`,
`message-scroller`, `questionnaire`.

**shadcn's runtime dependencies replace Sovrium's implementations wholesale**, and each swap
deletes what it covers: recharts (the visx chart island and the graph island's `@visx/shape`
import), cmdk (the public palette's five files and stylesheet, and the admin palette's own list),
sonner (the five-file toaster), embla-carousel-react (`gallery-carousel.tsx`), react-day-picker
(the three day-grid files), input-otp (the single-box OTP renderer), react-resizable-panels
(`split-pane-island.tsx`), `@shadcn/react`, and class-variance-authority as the one variant
mechanism of the recipes. One exception: Sovrium's date logic stays on Effect `DateTime` and
Temporal, and `date-fns` is confined to the react-day-picker wrapper by an import ban.
next-themes is decided by a spike (adopted with `attribute="class"` and `storageKey="theme"` only
if it fits the islands runtime, else declined with the reason). FullCalendar stays, for
`event-calendar`. sonner is not adopted, per A3. Sovrium's own `cn()` (`src/presentation/design/class-merge.ts`) stays; the
`cn` npm package is not adopted. A dependency never ships beside the implementation it replaces
past that swap's deletion commit.

### D4: typeface CLOSED — Geist

The founder closed the typeface on 2026-10-12: base-nova's `font-geist` preset,
`'Geist Variable', sans-serif` on `--font-sans` and Geist Mono on `--font-mono`, from
`@fontsource-variable/geist` (OFL-1.1, a new `OFL-1.1-geist.txt` under `licenses/`, one
`THIRD_PARTY_NOTICES` row). The inlined IBM Plex Sans (62,794 B) and JetBrains Mono (55,735 B)
base64 faces in `src/infrastructure/css/theme/fonts/` are replaced by Geist and Geist Mono faces
through the same inlining mechanism (the self-hosting rule moves from `fonts.md` into
`theming-architecture.md`: no CDN, faces inlined, eco budget stated); `OFL-1.1-ibm-plex.txt` and
`OFL-1.1-jetbrains-mono.txt` are deleted. The SVG rasterizer's inlined Plex face
(`src/infrastructure/assets/plex-sans-woff2.ts`, read by `svg-rasterizer-live.ts`) is swapped to
static Geist weights in the same P3 faces commit (resvg ignores variation axes), which is what
lets `OFL-1.1-ibm-plex.txt` go. `DEFAULT_FONT_FAMILIES` comes from the snapshot (D1).
The 18 template `design.yaml` files and `hello-world/app.yaml` that name Plex lose those lines in
the P3 codemod and inherit Geist.

### D5: shadcn names are canonical; one hard break; retired literals stay retired

From one `feat!` release, shadcn's name is the only name:

- **Seven type literals are renamed**: `divider`→`separator`, `empty-state`→`empty`,
  `drawer`→`sheet`, `list-item`→`item`, `split-pane`→`resizable`,
  `command-palette`→`command`, `calendar`→`event-calendar`.
- **Five options become types**: `combobox` (`select.searchable`), `native-select`
  (`select.native`), `input-otp` (`input.inputType: one-time-code`), `carousel`
  (`gallery.layout: carousel`), `bubble` (`card.variant: bubble`). `select` keeps `multiple`.
- **A value with a shadcn twin takes shadcn's literal** (`size: md`→`default` on
  `ComponentSizeSchema`, `AvatarSizeSchema` and the button sizes); a Sovrium-only value is kept
  as a Sovrium extension of the shadcn set (alert `warning`/`info`/`success`, button `fab`,
  `ProgressVariant`, `Tone`), no longer justified by ADR-024.
- **The part, variant and utility vocabularies take shadcn's spellings** where the role has a
  base-nova twin (`text-muted-foreground`, `bg-card`, `bg-muted`, `bg-popover`, `ring-ring`).
- **The engine's variable names are shadcn's.** `--background`, `--muted-foreground`,
  `--sidebar-*`, `--chart-1`… are emitted exactly as shadcn's `globals.css` spells them; `--sv-*`
  is retired (D12).

Every old type, key and enumeration spelling is **refused with a hint naming the replacement**,
never warned. The utility spellings of `design.components`, `classes` and `className` are NOT
refused: the schema cannot see a class string, and the founder accepts the silent loss of colour
in a config outside this repository (D11). They are rewritten by the codemod in the
five trees and failed by the part-vocabulary gate there; outside the repository they are a
`Removed | Replace with` row in prose only. The five freed literals (`divider`, `empty-state`,
`list-item`, `split-pane`, `command-palette`) join `RETIRED_COMPONENT_TYPE_ENTRIES`, which grows
from 20 to 25. `drawer` and `calendar` are **repurposed**, not retired, since a retired key may
not be a union member (`retired-types.test.ts`): between the P3 rename and their P5 re-mint two
temporary `retired-types.ts` rows refuse them, and from P5 their old keys get `removed-keys.ts`
rows beside the new types. All 20 existing retired keys (`modal`, `data-table`, `record-drawer`,
`data-timeline`, `tab-panel`, `static-table`, `data-form`, `speech-bubble`, …) stay retired and
are never re-minted. ADR-039 D1's deprecation window does not apply: the exception is D11.

### D6: breaking renames vs additive extensions

ADR-039 D1 governs keys and values. A new option, variant, slot or type that matches a shadcn
capability is a `feat:`. This programme's renames of a key, a value, a type literal, a part or a
utility are breaking and ride the one `feat!` release (D11); every rename is in P3, and P4–P6 only
add. A changed **rendering default** with unchanged keys and values (for example the data table
formatting numbers by type, §15) is a `feat:` with an upgrade-guide note, not a `feat!`: nothing
stops decoding. After this programme ADR-039 D1 applies again in full.

### D7: the 46 non-shadcn types take the shadcn anatomy

Types with no shadcn counterpart (`kanban`, `timeline`, `map`, `signature-pad`, …) are redesigned
in shadcn's anatomy: its slots, its `data-slot` attributes, its spacing and states. Composition is
decided per family on the canvas, not in this ADR.

The data table is reviewed and rebuilt to shadcn's Data Table composition (Table primitives,
toolbar, column header, faceted filter, view options, pagination, row actions; §15 of the plan),
with Sovrium-only features (grouping, summary, inline editing, views, export, …) as additional
parts in the same anatomy, including infinite scroll (`pagination.style: infinite`, the literal
`PaginationStyleSchema` already carries, on the existing offset continuation); no row
virtualisation and no new dependency. The data table is rebuilt to shadcn's Data
Table composition (§15) and the Admin Console is rebuilt from the library's blocks, which mirror
shadcn's Blocks under shadcn's own ids (§16, §17).

### D8: what survives from ADR-024

**Nothing design-related.** ADR-024 is superseded in full (its A12). Restraint-as-default, the
chrome rule, the ornament rule, the product/marketing asymmetry, the typed source in `src/admin`
and the T2 lock are not carried: the binary's default is shadcn's, and shadcn's defaults decide
every one of those questions (destructive red at rest on a button is shadcn's default and is
accepted). What survives is **copy, not design**: `docs/architecture/patterns/voice-and-microcopy.md`
stays as the copy doctrine, re-anchored here (its ADR-024 citations at L14, L17, L63–64 and L127
are re-pointed to this ADR and to VISION §8's voice paragraph), and the `tu` voice stands.
`baseline: 'extend'` stays the default because `DesignSchema` says so, not because ADR-024 D7
does.

### D9: one pixel commit; the snapshot suite is rebuilt after the console

The value flip is a single `feat(design)!` commit, preceded by zero-pixel preparation (the alias
layer (D12)), and the rename of D5 closes the same phase so that one release carries the whole
break. Snapshot baselines are rebuilt per surface after the console rebuild, which closes
ADR-024 A9's snapshot debt.

The deleted suite gave pixel baselines only to platform and design-system surfaces; the admin
console and templates never had them. **Recommendation: the rebuilt suite gives those two ARIA
baselines only**, unless the founder widens pixel coverage when signing this ADR.

Executed by [A2](#a2-2026-10-13--the-snapshot-debt-is-closed-in-contract-d9-executed) (2026-10-13).

### D10: copied, not vendored

shadcn components are source to copy and adapt, not a dependency to pin. ADR-031's vendored
subtrees are read-only references and do not apply. Each adapted file carries the Sovrium BSL
header as its first comment block, then a separate block with the MIT notice and the shadcn
registry commit it was adapted from (and nothing else); a new `MIT-shadcn-ui.txt` under
`licenses/` carries the licence text, with one `THIRD_PARTY_NOTICES` row; a provenance gate keeps
the files and the notices in agreement. The npm dependencies of D3 are MIT, or Apache-2.0 without
a `NOTICE`, and need no licence file. The snapshot of D1 is a copy too: its `manifest.json` cites
the registry URL and version per file, and `MIT-shadcn-ui.txt` covers it.

### D11: the renames of this programme — the ADR-039 D1 exception, signed at signature

Founder-signed with this ADR. A sixth recorded exception to ADR-039 D1, of **ADR-039 D2b**'s
kind: **removed in one release, no deprecation window and no alias.** What goes is a set of
`type` values, an action name (`openDrawer`), keys (on `select`, `card`, `design.components` and
`design.zones[]`), enumeration values, and the utility spellings of `design.components`, `classes` and `className`.

| Removed                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Replace with                                                                                                           | Why no deprecation release                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type: divider`, `empty-state`, `list-item`, `split-pane`, `command-palette`                                                                                                                                                                                                                                                                                                                                                                                                         | `separator`, `empty`, `item`, `resizable`, `command`                                                                   | A warning release would keep two spellings valid for a release, which is an alias with a timer; `retired-types.ts` records why Sovrium does not alias.                                                                          |
| `type: drawer` meaning the side panel (its 10 top-level keys `id`, `drawerSide`, `drawerSize`, `dataSource`, `recordFields`, `canEdit`, `actions`, `role`, `related`, `navigation`; `navigation.siblings` and `navigation.fullPage` are refused with their parent)                                                                                                                                                                                                                   | `type: sheet`                                                                                                          | Same; and the literal is needed for shadcn's Drawer, so it cannot be kept under the old meaning.                                                                                                                                |
| `type: calendar` meaning the event view (its 13 top-level keys, from `data/calendar/fields.ts`, `modules/data-bound.ts` and `modules/responsive.ts`: `dataSource`, `dateField`, `endDateField`, `defaultView`, `labelField`, `colorField`, `maxEventsPerDay`, `calendarEvent`, `calendarInteraction`, `dayMinHeight`, `autoSave`, `search`, `responsive`; the nested `onEventClick`, `onDateClick`, `timeSlotInterval` and `showCurrentTimeIndicator` are refused with their parent) | `type: event-calendar`                                                                                                 | Same; the literal is needed for shadcn's Calendar.                                                                                                                                                                              |
| `select.searchable`, `select.searchPlaceholder`, `select.allowCustomValue`, `select.native`; `card.side`                                                                                                                                                                                                                                                                                                                                                                             | `type: combobox`, `type: native-select`; `bubble` with `align`                                                         | A partial becomes a type; keeping the option would be the alias the founder ruled out.                                                                                                                                          |
| `input.inputType: one-time-code`, `gallery.layout: carousel`, `card.variant: bubble`                                                                                                                                                                                                                                                                                                                                                                                                 | `type: input-otp`, `carousel`, `bubble`                                                                                | Same.                                                                                                                                                                                                                           |
| `action: openDrawer` (the action that opens the side panel, including `table.onRowClick`)                                                                                                                                                                                                                                                                                                                                                                                            | `action: openSheet`                                                                                                    | The side panel is a `sheet`; an action named after the old literal would be the alias the founder ruled out. Measured hits(files): corpus 134(68), templates 20(17), `src/library` 2(2), `specs/` 92(22), console 6(5).         |
| `size: md` on `ComponentSizeSchema`, `AvatarSizeSchema`, the button sizes                                                                                                                                                                                                                                                                                                                                                                                                            | `size: default`                                                                                                        | A value with a shadcn twin takes shadcn's literal; two spellings of one size would be an alias.                                                                                                                                 |
| `design.zones[].accentBudget`; the reserved zone name `marketing` as a budget carrier (`PUBLIC_BUDGET_ZONE_NAMES`)                                                                                                                                                                                                                                                                                                                                                                   | remove the key; zones keep `pattern`, `zone`, `voice`                                                                  | The accent budget was the T2 lock's instrument; the lock is deleted (D12). Measured: 7 of 21 templates declare `zones`; the corpus is measured on signature day.                                                                |
| `design.components.divider`, `.empty-state`, `.list-item`, `.split-pane`, `.command-palette`                                                                                                                                                                                                                                                                                                                                                                                         | `.separator`, `.empty`, `.item`, `.resizable`, `.command`                                                              | `DesignComponentsSchema` is a closed Struct over the union, so the old keys become excess properties; `design/removed-keys.ts` names the replacement.                                                                           |
| `design.components.drawer` / `.calendar` written for the side panel / event view                                                                                                                                                                                                                                                                                                                                                                                                     | `.sheet` / `.event-calendar`                                                                                           | Two TEMPORARY `design/removed-keys.ts` rows (P3→P5), deleted when the literals return with shadcn's meaning.                                                                                                                    |
| `typeScale.family: 'IBM Plex Sans Variable'` (and the mono family)                                                                                                                                                                                                                                                                                                                                                                                                                   | removed; Geist inherited                                                                                               | Templates: 18 files + `hello-world/app.yaml`; corpus: 126 of 150 configs name the family (`git grep -l "IBM Plex Sans" scripts/baselines/config-corpus`). The value still decodes; it names a face the binary no longer embeds. |
| `design.components` utilities `text-foreground-muted`, `bg-background-raised`, `bg-background-subtle`, `bg-background-overlay`, `ring-focus-ring`, `text-primary-fg`, `bg-error-solid` (every prefix and variant)                                                                                                                                                                                                                                                                    | `text-muted-foreground`, `bg-card`, `bg-muted`, `bg-popover`, `ring-ring`, `text-primary-foreground`, `bg-destructive` | A utility is a string the schema cannot warn about; it is failed by the part-vocabulary gate and rewritten by the codemod. **Not refused at decode**: a utility is prose in this table, not a probe.                            |

> **Dated note, 2026-12-29.** The event view's keys moved to `type: event-calendar` with one since
> removed: `maxEventsPerDay` is refused there from 0.53.0
> ([ADR-039](./039-config-stability-on-0x.md) D1d), so its hint on `type: calendar` says to rename
> the type and delete the key.

**Who is affected, measured 2026-10-12**, over the frozen corpus `scripts/baselines/config-corpus/0.30`–`0.36` (150 configs),
the 21 templates, the 100 entries of `src/library/block/`
(`rg -l "defineLibraryEntry\(" src/library/block | wc -l`), `specs/` and the console config. A
type literal is counted with `git grep -lE "type: ['\"]?<literal>(['\"]|,|\s*$)" -- <tree> | wc -l`;
an option, value or utility with `git grep -l -- <spelling> <tree> | wc -l`. Files per tree:

| Spelling                                                                                                       | Corpus | Templates                                   | `src/library`                                                  | `specs/` | Console |
| -------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------- | -------------------------------------------------------------- | -------- | ------- |
| `type: drawer`                                                                                                 | 82     | 20 (3 of them `app-starter` library blocks) | 3                                                              | 31       | 3       |
| `type: calendar`                                                                                               | 47     | 8 (2 blocks)                                | 2                                                              | 16       | 1       |
| `type: divider`                                                                                                | 5      | 2 (both `marketing-site` blocks)            | 1                                                              | 2        | 1       |
| `type: empty-state`                                                                                            | 5      | 1 (a block)                                 | 1                                                              | 3        | 1       |
| `type: list-item`                                                                                              | 0      | 0                                           | 0                                                              | 7        | 1       |
| `type: split-pane`                                                                                             | 0      | 0                                           | 0                                                              | 1        | 1       |
| `type: command-palette`                                                                                        | 0      | 0                                           | 0                                                              | 3        | 1       |
| `searchable: true`, `native: true`, `allowCustomValue`, `one-time-code`, `layout: carousel`, `variant: bubble` | 0      | 0                                           | 0 (one prose mention of one-time-code autofill, not an option) | —        | —       |
| `size: md`                                                                                                     | 5      | 2                                           | 1                                                              | 5        | 0       |
| `text-foreground-muted`                                                                                        | 143    | 149                                         | 21                                                             | 10       | 23      |
| `bg-background-raised`                                                                                         | 143    | 78                                          | 9                                                              | 18       | 33      |
| `bg-background-subtle`                                                                                         | 136    | 74                                          | 8                                                              | 8        | 33      |
| `bg-background-overlay`                                                                                        | 0      | 0                                           | 0                                                              | 6        | 1       |
| `ring-focus-ring`                                                                                              | 0      | 0                                           | 0                                                              | 0        | 1       |
| `accentBudget`                                                                                                 | 49     | 7                                           | 0                                                              | 8        | 4       |
| `IBM Plex Sans` (any mention)                                                                                  | 126    | 19                                          | 0                                                              | 5        | 2       |

Every frozen hit of a decode-refusable row is refused with the hint of its row; every template,
block, spec, console page and skill file is rewritten by the codemod in the same commit. Re-measured by product-specs-architect on signature day and by the
release-manager in the preflight of the rename release; the figures above are dated.

**The refusal names the replacement.** A retired `type` value is refused by `retired-types.ts`
through `migrationHintForRetiredComponentType`, which the decode-failure reporter
(`app-excess-property-report.ts`) attaches at the shared decode boundary (boot, `sovrium validate`,
the `design-system` command, `--watch`); a removed key by the `removed-keys.ts` beside its
component, on the same reporter's excess-property finding; a removed enumeration value by a new
`retired-values.ts` on the `retired-types.ts` pattern, **one row per carrier**, attached by the
same reporter where a value that leaves a literal-only union (`Schema.Literals`) surfaces: its
members carry no titles, so it reaches the reporter as a `decoder-leaf` finding that
`collectDecodeProblems` (`app-excess-property-report.ts:1001–1024`) turns into a
`decoder-message`, and the hint is keyed there by the node's discriminant, the last path segment
and the rejected value:
five rows for `size: md` (`button`, `toggle`, `toggle-group`, `progress`, `avatar`), one each for
`inputType: one-time-code`, `layout: carousel`, `variant: bubble`. `Config Compatibility` probes
`size: md` on `avatar`. A utility string is held by the part-vocabulary gate inside the
repository only, since the schema cannot refuse it. Five shipped hints that name a moved literal
are re-pointed in the rename commit: `record-drawer` → `sheet`, `speech-bubble` → `bubble`, and
the `views`, `dateField` and `toolbar.viewSwitcher` rows of the table's `removed-keys.ts` →
`event-calendar`.

**One transitional artefact.** The rename removes `drawer` and `calendar` from the union in P3,
and their shadcn meanings return in P5. In between, two TEMPORARY `retired-types.ts` rows
(`drawer` → `sheet`, `calendar` → `event-calendar`) and two TEMPORARY `design/removed-keys.ts`
rows refuse them with their hint; `retired-types.test.ts` ("every retired name has been REMOVED
from the union") forces each row's deletion in the P5 commit that re-mints the literal, where the
`removed-keys.ts` rows for the old meaning's keys take over. The `drawer` and `calendar` probes
of `Config Compatibility` carry the old keys (`drawerSide`, `dateField`) so the P3 and P5
refusals are the same probe with a different hint source.

**Silent re-meaning: none, measured (155/155 corpus drawer nodes carry `drawerSide`+`drawerSize`;
52/52 calendar nodes carry `dataSource`+`dateField`+`defaultView`).** A `drawer` that carries
none of the side panel's keys, or a `calendar` none of the event view's, would decode as the new
type. Every one carries them: 21 of 21 and 8 of 8 in the templates, and `specs/`, `src/library/`
and `src/admin/config/` hold no bare one
(`grep -rlE "type: ?'?drawer'?" scripts/baselines/config-corpus | xargs grep -LE "drawerSide|drawerSize|recordFields|dataSource|canEdit|siblings|related|fullPage" | wc -l`
→ 0; the node count is a Bun YAML walk).

**ADR-039 D4.3 applies to every row**: the upgrade guide's section for the release lists each in
a `Removed | Replace with` table, and `Config Compatibility` probes each decode-refusable row
beside a valid control.

**Not a precedent.** D11 records one programme's renames on one ground: shadcn's names are the
product's names from this release, and an alias is what Sovrium refuses to carry. The next removal
of a user-facing key or value takes D1's deprecation release unless the founder signs another
named exception.

### D12: no Sovrium design system in the binary

The binary's native design system is shadcn/ui, 100 %: base-nova on Base UI with the Geist
preset, read from the pinned registry snapshot (D1). Nothing Sovrium-branded ships as a
default. Concretely, from this ADR:

1. **`src/admin/config/design.ts` is deleted** in the P3 flip, with its default export
   (`zones`, `colorScheme`, `codeBlock`), its named exports (`DEFAULT_RADII`, `DEFAULT_SHADOWS`,
   `DEFAULT_FONT_FAMILIES`, `DEFAULT_CHART_COLORS`, `DEFAULT_DENSITY`, `DEFAULT_DESIGN_SOURCE`)
   and its internals (`DURATIONS`, `EASINGS`, `TOKEN_CATALOGUE`, `LEGACY_ALIASES`,
   `INHERITED`). The generator's `SOURCE_PATH` becomes the snapshot manifest; the transformer
   supplies what the generator read from the file. `scripts/build/default-design-source.test.ts`
   re-pins against the snapshot; `check-chart-palette-drift.ts` reads `DEFAULT_CHART_COLORS`
   from `default-design.generated.ts`. The lint rows that name the file
   (`eslint/layout-policy.ts` L1211–1212 and L1620, `eslint/size-limits.config.ts` L167) go
   with it. The engine's defaults for `colorScheme` and `codeBlock` live in `DesignSchema`'s
   own defaults; the flip proves with `contract-without-theme-layer.spec.ts` that nothing
   visible moved by their relocation.

   _Note 2026-10-16 ([DEC-646](../../user-stories/decisions.md))._ `codeBlock` is no longer a
   design key. Code blocks take shadcn's default pair, as shadcn's own Code Block does:
   `github-light` in the light scheme and `github-dark` in the dark one. `design.codeBlock` is
   deprecated and ignored in 0.40, and refused in 0.41. The exception to ADR-039 D1 that makes it
   inert in its deprecation release is
   [ADR-039 D2g](./039-config-stability-on-0x.md#d2g--amendment-2026-10-16-designcodeblock-made-inert-in-its-deprecation-release).

2. **The console declares no `design`.** `src/admin/app.ts` drops the import (L51) and the
   key (L132); `embedded-admin-preset.generated.ts` regenerates without a `design` block; a
   unit test beside `app.ts` asserts the key is absent. The console renders on the native
   default and inherits the host app's `design` as any page served by that instance does.

   > **In force as written.** [A4](#a4-2026-11-09--the-console-carries-its-own-scale-and-nothing-else-amends-d122)
   > (2026-11-09) replaced this paragraph with a scale-only console `design`;
   > [A5](#a5-2026-11-29--d122-restored-and-the-engine-text-ladder-moves-to-the-tailwind-defaults-supersedes-a4)
   > (2026-11-29, DEC-1689) withdrew A4 and restored it. The host's sizes reach the console
   > again with everything else.

3. **The T2 lock is deleted.** `src/admin/BRAND.md` (311 L) and the 19 template mirrors under
   `docs/user-stories/template-apps/*/design/BRAND.md` are deleted; `Brand Identity Drift`
   (`check-brand-identity-drift.ts`, 1,684 L, and its test) is deleted and its row leaves
   `scripts/quality/check-drift.ts`; its `PINNED` row leaves `eslint/layout-policy.ts` (L954).
   `Brand Zone Drift` keeps assertions (a) coverage and (b) liveness over `design.zones[]` of
   the template apps (the console has no zones); assertion (c), the budget lock, is deleted
   with `zones[].accentBudget` and `PUBLIC_BUDGET_ZONE_NAMES` (D11). CLAUDE.md's "three
   unskippable" sentence names the survivors: Design Token Drift and Brand Zone Drift.
4. **`--sv-*` is retired.** shadcn's variable names are the engine's own value layer, spelled
   as `shadcn/globals.css` spells them. `design.colors` keys map straight to them through a
   shadcn-named map (`DESIGN_COLOR_VARS`, replacing `COLOR_TO_SV_TOKEN`); the `TOKENS`
   fallback catalogue, `withVarFallback('sv-…')` and `Design Token Drift` rules 1–4 are
   re-keyed to the shadcn names. During the port, `--sv-*` is emitted as a TEMPORARY alias
   layer (`--sv-<role>: var(--<shadcn>)`), listed in a `superseded-tokens.json` ledger under
   `scripts/baselines/` with `deleteBy`, and deleted in P10 with `css-var.ts`'s `sv-` helper.
5. **The doctrine is removed.** ADR-024 is superseded in full (A12); ADR-033 D5 is superseded;
   `docs/architecture/patterns/design-language.md` and `fonts.md` are deleted (the
   self-hosting mechanism and the no-CDN rule move into `theming-architecture.md`);
   `voice-and-microcopy.md` is kept as copy doctrine (D8); `theming-architecture.md` and
   `theming-enforcement-validation.md` are rewritten where they name `--sv-*`, T2 or
   `design.ts`; `.claude/skills/sovrium-design/` is deleted and replaced by a thin
   `shadcn-design` skill (a pointer to ui.shadcn.com plus Sovrium's customisation contract);
   the design-system rebuild plan, the console v2 reference and the design canvases leave
   the repository (the C6 microcopy i18n item becomes its own
   follow-up). A deleted document takes its references with it in the same commit.
6. **The console's design-system section is kept** as ADR-022 A2's observability surface:
   foundations, UI kit and type pages, components, exports, share links, the
   `sovrium design-system` CLI and the token, ladder, export, usage and coverage MCP reads.
   Brand, voice, zones and guidance pages stay, and the brand settings stay in the schema
   (`principles`, `voice`, `colorRoles`, logo, imagery, the zone map). The type pages and the
   overview are re-pointed at shadcn's names and anatomy. The `provenance` MCP read and the
   "class provenance" report are removed, and so is every line of copy teaching Sovrium's
   tier or accent-budget rules (15 hits in `brand.ts`, `voice.ts`, `system-sources.ts`,
   `design-system-console.docs.md`). The console is rebuilt from the library's blocks, which
   mirror shadcn's Blocks under shadcn's own ids: it is the live illustration
   of the library, not of a brand.

What this does not change: an app customises everything, per component through
`design.components`, `classes` and `className`, and globally through `design`
(`contract-tenant-override.spec.ts` and `specs/design/*` stay the proof).

#### Standing rules this decision collides with, and how each is settled

- **ADR-022 A2** is not amended: removing the `provenance` read narrows an authorised surface,
  it does not widen it.
- **CLAUDE.md** ("Design Token, Brand Identity and Brand Zone Drift are unskippable") and the
  header of `scripts/quality/check-drift.ts` (L22–24) name three unskippable gates; after P1 they
  name two, in the same `chore(quality):` commit that deletes Brand Identity Drift.
- **Path Reference Drift**: a deleted document takes its references with it in the same commit;
  an archive move rewrites every live link to it in the same commit.
- **The `PINNED` row for `src/admin/BRAND.md`** (`eslint/layout-policy.ts` L954) means the file
  cannot be deleted by a `docs:` commit alone, and a gate change never rides a `docs:` commit:
  P0 opens with `chore(quality): un-pin src/admin/BRAND.md`, and the deletion follows.
- **The 2,400-line ceiling rows for `design.ts`** (`layout-policy.ts` L1211–1212, L1620;
  `size-limits.config.ts` L167) leave in the `chore(quality):` commit that precedes the P3 flip.
- **ADR-033 D5 and ADR-024 A8** are superseded: D1 keeps A8's shape (one typed source, five
  derivations, a gate) and changes the source.
- **`.claude/rules/quality-gates.md`** (`:65` Design Copy Citation names `design.ts`, `:71` Chart
  Palette names `design.ts`) is rewritten in P0.
- **The Vendored Snapshot precedent** (ADR-031) does not apply to D1: the snapshot is a
  `scripts/baselines/` artefact held by a gate, not a `vendor/` subtree; D10's "copied, not
  vendored" is about edited component source.
- **`.claude/rules/layout.md:96`, Admin Config Only and the preset freeze** forbid the console
  importing `src/library/**`: the console installs blocks, never imports them.
- **`sovrium library add` never overwrites an edit** (`library-add-plan.ts:324`): re-installing a
  block into the console needs a new `--update` flag.
- **ADR-039 D1** is widened by D11's new rows; D2e stands and the "Not a precedent" clause holds.
- **VISION §4**, as it read then, is quoted where the moat is discussed (Consequences, Negative 1).
  **VISION §8** linked to `design-language.md`; the founder's §8 edit (2026-10-12, at signature)
  removed the link, and the document was deleted after it, so Docs Link Drift stays green.
- **ADR-024 A1/A10's kept values** (alert `warning`/`info`/`success`) are re-justified as Sovrium
  extensions of the shadcn set (D5), not as ADR-024 rulings; **ADR-024 D3** is gone.
- **The superseded-file and superseded-token ledgers** under `scripts/baselines/` are created
  empty in P1, before anything is listed in them.
- **`src/admin/.sovrium/history/**`** is untracked: every count of a `src/admin` mention uses
  `git grep`, never a plain `grep -r`.

---

## Alternatives Rejected

**Adopt shadcn's anatomy only and keep ADR-024's derived tokens.** The reviews' own
recommendation, rejected by the founder (F1): it keeps the maintenance burden of a private
visual language for every component while borrowing its structure.

**Keep a Sovrium value layer under shadcn's names.** rev2 of this ADR: shadcn's variables emitted
as names of Sovrium's `--sv-*` roles, with Sovrium's values transcribed by hand into
`src/admin/config/design.ts`. Refused by the founder (Context 5): two spellings of every token (an
alias, Context 4), a hand-transcribed copy of a registry that drifts on every shadcn release, and
a Sovrium brand in a binary that is supposed to ship shadcn.

**Keep `src/admin/BRAND.md` as documentation.** Rejected: a brand document whose lock is deleted
and whose roles are shadcn's would document a brand the binary does not ship; the console's
design-system section (D12) is the live record of what ships.

**Keep Sovrium's type names and decode twelve shadcn names onto them as aliases.** The first
draft of this ADR. Rejected by the founder: two names for one thing in every index, every
corpus and every skill, and an author who picks the other one is not wrong, so nothing ever
converges (Context 4).

**A deprecation release per rename.** Rejected: a release in which both spellings validate is an
alias with a timer, and it would split the break across releases instead of one cut with one
upgrade table.

**A big-bang replacement.** Rejected: about 1,111 non-test presentation files cannot change in one
diff and keep `main` green, and `src/presentation` took 1,661 commits in the thirty days to
2026-10-11. Only the renames are cut at once, by a codemod, because a rename is mechanical.

**Radix-based shadcn.** Rejected: Sovrium is on Base UI, and Base UI is shadcn's default.

**vaul for the bottom drawer.** Rejected: it is Radix-based, a second dialog stack beside cmdk's
transitive one (D2); Base UI's Dialog carries the same anatomy.

**Vendor shadcn as a subtree.** Rejected: shadcn is meant to be copied and edited; a read-only
subtree (ADR-031) would be bypassed on the first adaptation.

**Adopt the `cn` npm package.** Rejected: Sovrium's `cn()` extends tailwind-merge with its own
conflict groups.

**Keep visx.** Rejected: shadcn's chart anatomy (`ChartConfig`, tooltip and legend content) is
shaped around recharts.

**Stage the token flip by family.** Rejected: with no baselines it saves nothing, and every
intermediate state would be a shippable hybrid.

---

## Consequences

### Positive

1. **One vocabulary** between the config, the docs, agents and the wider ecosystem: shadcn's
   names are the schema's names, with no second spelling to learn or to drift to.
2. **Fifteen new types and seven renames**: every shadcn name reachable from config, no alias.
3. **A reference anatomy for the 46** types that had none.
4. **Motion and states as shipped**: shadcn's data attributes, keyframes and durations replace the
   bespoke ones.
5. **Fewer implementations**: each adopted dependency deletes the Sovrium code it covers.
6. **The desktop shell** shows the shadcn look by default, from the same snapshot.
7. **No hand-kept defaults**: the default is a pinned registry version and a transformer, held by
   a gate; a shadcn release is a version bump, reviewed as a diff of the derivations.

### Negative / Risks

1. **Reputational.** Sovrium takes "the most-copied look". ADR-024's defensibility argument
   (an aesthetic nobody can copy without adopting config-as-code) is surrendered. The moat moves
   entirely to config-as-code: VISION §4, as it read then, "copying Sovrium means abandoning the incumbents'
   business model … The moat is not a feature; it is the model."
2. **Every pre-cut config that names a renamed spelling fails validation** at the cut, with a hint
   naming the replacement, and every `design.components` block written in Sovrium's utility
   spellings stops restyling until codemodded (measured in D11: `drawer` in 82 of 150 frozen
   corpus configs, `text-foreground-muted` in 143).
3. **No `prefers-reduced-motion` rule.** shadcn's motion ships in full, the 500 ms sheet entrance
   included; `motion-reduce:` appears nowhere in `src/`. The founder's reason: the native
   experience is shadcn's, unaltered. It is recorded as a regression against the
   `DURATIONS`/`EASINGS` tokens ADR-024 minted and never used, which are deleted with
   `design.ts`.
4. **A re-meant literal**: a bare `drawer` written for the side panel, with none of its keys,
   would decode as the bottom drawer. Measured: none exists (D11); a future one is not caught.
5. **Two dialog stacks** while cmdk's Radix dialog exists beside Base UI.
6. **Eager payload pressure** against a budget with under 1 KB of headroom.
7. **Every downstream config repaints or breaks on upgrade.** There is no user-runnable codemod;
   the refusal hints and the desktop
   config MCP are the migration path. The break strains the stability promises of
   [ADR-039](./039-config-stability-on-0x.md); release notes name the break and recommend an engine pin. They never call
   Sovrium open source because shadcn is MIT: its licence is BSL 1.1.
8. **The console has no design of its own.** It renders on the native default and inherits the
   host app's `design` like any page served by that instance (§12 decision 6). A4 narrowed
   this on 2026-11-09 (the console carried its own scale);
   [A5](#a5-2026-11-29--d122-restored-and-the-engine-text-ladder-moves-to-the-tailwind-defaults-supersedes-a4)
   restored it on 2026-11-29.
9. **Snapshot debt** until the rebuild after the console.
10. **Every reader of `--sv-*` is a migration item** (156 files in `src/`, 35 in `specs/`, 22 in
    `scripts/`, 2 in `desktop/`, measured 2026-10-12 with
    `git grep -l -- '--sv-' -- <tree> | wc -l`): the alias layer carries them through the port and
    `Design Token Drift` re-keyed to the shadcn names catches a reader missed before P10.
11. **Templates lose Plex**: the 18 that named it inherit Geist; their palettes, radius and
    shadows stay theirs.
12. **The eager budget is held**: the programme's net eager Δ is ≤ 0 by P10 (the deleted toaster,
    palette runtime and visx offset the adds) or the founder signs a raise of `BUDGET_BYTES`
    (261,000) in a tighten commit that quotes both sides.

### Reversal cost

Token values are revertable by re-pinning a registry version. The engine no longer has a design
system of its own: a future Sovrium brand is an app `design` key like any customer's, and
bringing one back into the binary would be a new ADR, not a revert. The renames and the catalogue
growth are not revertable (config written against them would stop decoding; reversing a rename is
another D11).

---

## Verification

1. Design Token Drift covers all five derivations under the shadcn names; no `--sv-` string in
   `src/`, `specs/`, `scripts/` or `desktop/` after P10
   (`grep -rl -- '--sv-' src specs scripts desktop` empty).
2. A three-way census over the union, the catalogue and the parity table, typed as
   `SHADCN_PARITY`, proves 64 of shadcn's 66 names decode as a type, `form` is a stub and
   `direction` is documented, with no alias row.
3. `retired-types.test.ts` stays green with 25 keys, and `Config Compatibility` probes every
   decode-refusable row of D11 (including `accentBudget`, `openDrawer`, the `design.components`
   rows and `size: md` on `avatar`) against the frozen corpus and the templates.
4. `specs/design-system/contract-tenant-override.spec.ts` (an override of `--<shadcn>` wins) and
   the five `specs/design/*` customisation specs hold: the default stays fully overridable, from
   `design.components` too.
5. Island Payload Budget is green with the new `LAZY_ONLY_LIBRARIES` rows and no `visx` row
   after P7; net eager Δ ≤ 0 or the signed raise.
6. The snapshot suite is live (A2): the five baselines files exist, each behind
   `requireSnapshotGate()`, `.claude/rules/e2e-snapshots.md` no longer says suspended, and —
   after the first `update-snapshots.yml` dispatch — the `-linux` set is committed and
   CI is green with the gate on.
7. The part-vocabulary gate is green, and both superseded ledgers (files and tokens) are empty
   at the end of P10.
8. `Shadcn Registry Drift` is green and the manifest's version equals the `shadcn` pin.
9. `src/admin/config/design.ts`, `src/admin/BRAND.md` and the 19 template mirrors are absent;
   the no-`design` unit test beside `src/admin/app.ts` is green.
10. VISION §8 no longer says "derived, not borrowed".
11. `Console Block Parity` is green and every console page composes at least one library block.
12. `Shadcn Reference Drift` is green and every mirrored block cites its shadcn id.

---

## Amendments

(A1 was the typeface question; it closed at signature as D4 and ships no block.)

### A2 (2026-10-13) — the snapshot debt is closed in contract (D9 executed)

D9 deferred the snapshot rebuild to "after the console", and with it the debt ADR-024 A9
recorded on 2026-09-07 (every visual and ARIA baseline deleted for the redesign). The console
rebuild has landed (P8), and P9 rebuilds the suite on the shadcn anatomy, per surface:

| Surface                                | File                                                    | Baselines                     |
| -------------------------------------- | ------------------------------------------------------- | ----------------------------- |
| Design-system foundations              | `specs/design-system/foundations-baselines.spec.ts`     | ARIA + pixels, light and dark |
| Component types, by catalogue category | `specs/design-system/component-types/baselines.spec.ts` | ARIA + pixels, light and dark |
| Theming                                | `specs/theming/baselines.spec.ts`                       | ARIA + pixels, light and dark |
| Operator console                       | `specs/admin/console/baselines.spec.ts`                 | ARIA only (D9)                |
| Public templates                       | `specs/templates/baselines.spec.ts`                     | ARIA only (D9)                |

The founder did not widen D9's pixel coverage at signature, so the console and the templates
take ARIA only: they render on the component types already pixel-locked.

**How the suite runs.**

- **Behind a gate.** Every baseline describe calls `requireSnapshotGate()`
  (`specs/fixtures/snapshots.ts`); without `SOVRIUM_SNAPSHOTS=1` its tests skip. With it, a
  missing baseline fails and writes nothing (`updateSnapshots: 'none'` unless
  `UPDATE_SNAPSHOTS=true`).
- **Minted on the Linux runner only.** `.github/workflows/update-snapshots.yml`, dispatched
  by the release-manager on a pushed branch, runs the discovered files' `@regression` tests
  (`--project=chromium --update-snapshots=all --workers=1`) and commits
  `specs/**/__snapshots__/**` back. There is **no darwin set**: `scripts/dev/e2e-run.ts`
  refuses a snapshot update off Linux and `.gitignore` drops a `-darwin` file. A gated macOS
  run reports every baseline missing rather than comparing against Linux pixels.
- **Asserted by CI.** The E2E job turns the gate on as soon as a `-linux` baseline
  is tracked, so every push asserts the set from the first dispatch on.

The exit of this amendment is the `-linux` set committed by the regenerator, and CI green with the
gate on.

Contract: [19 — Per-Platform Snapshots](../testing-strategy/19-per-platform-snapshots.md) and
`.claude/rules/e2e-snapshots.md`.

### A3 (2026-10-14) — sonner is a written exception to D3

D3 lists sonner among the dependencies that replace Sovrium's implementations wholesale. It does
not: the vanilla `[data-toast]` toaster is kept as the one toaster, drawn on sonner's anatomy
(its regions, slots, stacking and positions), and the `sonner` package is removed. Toasts are
raised by non-React runtime scripts (the client-core runtime, the inline form, reorderable-list
and carried-toast scripts) that run before, or without, any island, so sonner would pull the
React island runtime onto every page that toasts, which ADR-023 R2 forbids. Sonner inside
islands only would leave two toasters.

The exception stands beside the two D3 already names, FullCalendar for `event-calendar` and the
confinement of `date-fns` to the react-day-picker wrapper. Parity under D3 remains a parity of
names and anatomy: the reader sees shadcn's toast either way. Ruling: DEC-552
(`docs/user-stories/decisions.md`).

### A4 (2026-11-09) — the console carries its own scale, and nothing else (amends D12.2)

**Status**: **Superseded** on 2026-11-29 by
[A5](#a5-2026-11-29--d122-restored-and-the-engine-text-ladder-moves-to-the-tailwind-defaults-supersedes-a4)
([DEC-1689](../../user-stories/decisions.md), founder ruling 1). Accepted 2026-11-09 by founder
ruling and built on `main` the same day (the cascade in
`src/domain/models/app/design/console-design-cascade.ts` stopped the size families at the console,
and `src/admin/app.ts` gained a scale-only `design`). That code never reached a release: the last
tag before the reversal is v0.47.1. The text below is kept as the record of what was decided and
then withdrawn.

Founder direction of 2026-11-09 (GitHub #898; the product brief is DEC-1300 in
`docs/user-stories/decisions.md`): a new visual identity for the console, neutral by default,
easy enough that a child could use it, with bigger controls, bigger text and few visible
actions. Shown two ways to deliver the bigger scale (sizes chosen per control through shadcn's
size variants and classes, with no record change; or the console carrying its own scale, which
amends D12.2), the founder chose the second. The same ruling settles that "joyful" means ease
only (no moment of delight) and approves the platform change that lets control recipes read the
size settings.

D12.2 is replaced by:

2. **The console declares a `design` limited to scale.** `src/admin/app.ts` declares a `design`
   whose only keys are `typeScale` (the sizes of its `steps`, never `families`), `spacing`,
   `density`, and `design.components` entries that set size only (control height, padding,
   text size; never colour, radius or shadow). It declares no other `design` key: no
   `colorScheme`, `colors`, `darkColors`, `ramps`, `colorRoles`, `typeScale.families`,
   `radius`, `elevation`, `motion`, `breakpoints`, `baseline`, `logo` or `zones`. Its colours
   and typeface stay the native shadcn default, and the host's colours, faces, radius,
   elevation, motion and colour scheme still cascade onto it. The host's `typeScale` sizes,
   `spacing`, `density` and the size classes of its `design.components` no longer cascade into
   the console, since shrinking it below its scale is degrading it
   ([ADR-033](./033-apps-admin-first-class-embedded-app.md) D4). A unit test beside `app.ts`
   asserts the declared key set.

D12.1, D12.3 and D12.4 are unchanged, and every other app still renders on the unchanged
default: a scale is not a brand.

Sizes belong to the console, everything else to the host.

**Reversal.** Deleting the console's scale-only `design` and restoring the size families to the
cascade returns the console to D12.2 as first written. A5 takes this reversal.

### A5 (2026-11-29) — D12.2 restored, and the engine text ladder moves to the Tailwind defaults (supersedes A4)

**Status**: Accepted 2026-11-29 by founder rulings, recorded in
[DEC-1689](../../user-stories/decisions.md) (points 2 and 9).

The founder reviewed the console on 2026-11-29 and found it too big, and
not clean or professional enough. Measured at 1280 × 800: 17px body text, 52px controls, six records to a screen. The
scale A4 gave the console is what made it sparse, so the ruling takes the scale away rather than
tuning it.

**1. D12.2 holds as first written (DEC-1689 point 2, ruling 1).** The console declares no
`design`. The host's `design` reaches `/_admin` whole, sizes included: `typeScale` steps,
`spacing`, `density` and the size classes of `design.components`. With no host `design`, the
console renders at the engine's default, like any app. A4's clause on
[ADR-033](./033-apps-admin-first-class-embedded-app.md) D4 goes with it: a scale the operator
chose for their own app is not degradation of the console. The console carries no identity of
its own either (no palette, typeface, radius, logo or scale; DEC-1689 point 3).

`console-design-cascade.ts` cascades every key in `CASCADING_DESIGN_KEYS`, size families included;
`src/admin/app.ts` has no `design` block, which the unit test beside it asserts; and the embedded admin
preset carries none.

**2. The engine's text ladder is Tailwind's (DEC-1689 point 9, ruling 5).** The old engine
ladder sat one step below the Tailwind ladder shadcn/ui's blocks are drawn against: `text-sm` was
12px, `text-base` 13px, `text-md` 14px and `text-2xl` 20px. Under point 1, a console on a host
with no `design` would have drawn its table cells at 12px, not the 14px of shadcn's
`dashboard-01`. So the ten steps Tailwind names now take Tailwind's default size and leading for
every app (`text-sm` 14px, `text-base` 16px, `text-2xl` 24px). The two steps only Sovrium has
keep their place on a strictly ascending ladder: `text-2xs` stays 10px, and `text-md` moves from
14px to 17px (1.0625rem), between `text-base` and `text-lg`. DEC-1689 point 9 holds the full
table. Type stays in `rem`. A declared `design.typeScale` step keeps the size its author wrote,
and the density ladder's `text` value is unchanged.

The cost is stated in DEC-1689: every app that declares no type scale draws its small text one
step larger, and every template, the docs zone and every pixel baseline move once. The release
that carries the change says so in one sentence.

D12.1, D12.3 and D12.4 are unchanged.

**Reversal.** Re-declaring a scale on the console needs a new founder ruling: it would reverse
DEC-1689 ruling 1, not restore A4.
