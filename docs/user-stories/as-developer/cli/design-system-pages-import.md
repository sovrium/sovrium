# `sovrium design-system import --pages`

> **Feature Area**: CLI — bring a page a designer reworked in Claude Design, Figma or Penpot back into the config, offline
> **Schema**: `src/domain/models/api/admin/design-system/page-import-report.ts` (the page import report), with the node map and the sidecar manifest of `US-CLI-DESIGN-SYSTEM-PAGES-EXPORT`
> **E2E Specs**: `specs/cli/design-system-pages-import.spec.ts`
> **Decision**: ADR-022 amendment A13 (pages cross the same file boundary), DEC-716 (node identity, the merge rules and the report), DEC-817 (the canvas round trip: precedence, TypeScript literals, rules as attributes, the generated guide)

---

## Overview

`--pages` on the export hands a designer the app's pages drawn (`US-CLI-DESIGN-SYSTEM-PAGES-EXPORT`). They rework one in Claude Design, Figma or Penpot, and `sovrium design-system import --pages` brings the result back into the config. It reads what the tool produced, rebuilds each page's component tree against the node map it recomputes from the config, and either prints what would change or writes the config:

```bash
sovrium design-system import dashboard.figma.json --pages --config app.yaml                       # dry run: the page diff and the report
sovrium design-system import dashboard.figma.json --pages --config app.yaml --write               # write the page entries
sovrium design-system import harbour-desk.penpot --pages --config app.yaml --from penpot --page dashboard
```

It is **the token import's command with one more flag** (`US-CLI-DESIGN-SYSTEM-IMPORT`), and it keeps every bound of that command: offline, a local path only, no AI, deterministic, validated before it writes, never over HTTP, in the console or as an MCP tool. ADR-022 A13 authorises it on those terms and on two restated ones: it writes page entries, and it never writes a template.

### It rebuilds the tree; it never copies pixels

The import does not trace what the designer drew. It reads the drawing as a tree of tagged nodes, matches each one to the page node it was drawn from, and writes the few properties a design tool is allowed to change. Sovrium then draws the page again from the config. That is what keeps the result exact: a value that is not on the token scale, or a layer that is not a kit component, is **reported and never approximated** into the nearest thing that would validate.

### It needs the drawing and the config, nothing else

The import reads one tool's output — a canvas project folder, a `.penpot` file, a Figma page document — and the config it is pointed at. It does not need the rest of the bundle: the design tree and the node map are projections of the config, so the import recomputes them from the config itself and compares the drawing against them. That is also why it can never be talked into a stale binding: what it keeps comes from the config on disk, not from a file that travelled with the drawing. Each drawing carries one thing from the export: its stamp, the ids of the nodes the export drew with a hash of each. A page node the drawing lacks is a deletion only if the stamp lists it; a node added to the config after the export is kept, since the designer never saw it (`-002`). Given a whole bundle folder, which holds all three tools' files, it refuses and asks for `--from`.

### Matching a drawn node to a page node

1. **By `key`** when the node has one: it survives any move.
2. **By path id** otherwise, and **only when the type is the same**. A button drawn where a card used to be is not that card edited: the card is removed and a button added (`-002`).
3. Anything left over in the drawing is a new node; anything left over in the page is removed.

### What the import may change

| On a page node                                                                            | Written                                            | Spec   |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------- | ------ |
| Its place: order among siblings, or a move to another parent on the same page             | as a move, its bindings kept                       | `-003` |
| Its existence                                                                             | a deletion removes it                              | `-004` |
| Its `variant` and `size`                                                                  | as drawn                                           | `-005` |
| A container's direction, gap, alignment, padding, width — at the base and at a breakpoint | as the utility of the token, **on the scale only** | `-006` |
| Its literal `content`                                                                     | as drawn                                           | `-008` |
| A new node, **kit components only**                                                       | added unbound, and named in the report             | `-009` |

### What the import keeps, whatever the drawing says

| Kept                                                                 | What happens to an edit                                                                                            | Spec   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| A value off the token scale                                          | reported in `offScale` with the nearest token, never written                                                       | `-007` |
| A layer that is no kit component                                     | refused, `NOT_A_KIT_COMPONENT`                                                                                     | `-009` |
| Text a binding fills (`$record.*`, `$currentUser.*`, `$param.*`)     | refused, `BINDING_EDIT`; the binding stays                                                                         | `-010` |
| Translated copy (`$t:`)                                              | reported as a translation change; the page keeps the key, and the default language's entry takes the text (`-027`) | `-011` |
| The page `path` and `meta`                                           | refused, `PAGE_SETTINGS_EDIT`                                                                                      | `-012` |
| Anything inside a template, a library block or an expanded reference | refused, `TEMPLATE_EDIT_OUT_OF_SCOPE`; the placement's own move, removal and `$variable` values are kept           | `-013` |
| An island's internals                                                | not read at all, and listed in `ignored`; only its box is                                                          | `-014` |
| A value a placement passes to a structured (`json`) template input   | refused, `TEMPLATE_EDIT_OUT_OF_SCOPE`, naming the input; it has no single drawn text to map back                   | `-023` |

The report's `templates.imported` is always `false`, as the token import's `components.imported` is.

The components a page passes to a placement's slots — its `children` and each `slots.<name>` — are the page's own, not the template's: an edit to one of them is written like an edit anywhere on the page (`-022`). Only the template's own nodes around them are refused.

### Writing

- **YAML and JSON configs** (`-015`): `--write` patches the page entries the drawing holds, matched by page name, and nothing else; a comment or a key elsewhere in the file survives. A second `--write` with the same input changes nothing.
- **A null round trip writes nothing** (`-001`): an export imported back with no edit, from any of the three tools, reports no change and writes zero bytes. It is the determinism test for the whole chain.
- **TypeScript configs** (`-047`, `-048`, `-016`): the import rewrites the edited literal in place, in the module that owns the page, and nothing else (DEC-817), so a page built from helpers keeps following them. An edit whose value is not such a literal — a helper's return, a computed expression, an imported constant — is refused (`NOT_A_LITERAL`) with the file and line where it is computed; there is no automatic fallback. `--sidecar` keeps the whole-page `<name>.page.json` the export's `pages/page-sidecars.json` names, with the line to add to the owning module printed when the sidecar is new, for pages written inline.
- **Decode before write** (`-017`): the result is validated against the AppSchema first, and a write that would fail `sovrium validate` is refused with the decoder's finding.
- **Offline** (`-018`): a URL is refused. The import reads a local file a tool exported, or a local folder; the Sovrium Figma plugin hands the CLI a file too, never a connection.

### Translated copy and template inputs (DEC-786)

Two kinds of edit are written where the page only refers to a value held elsewhere:

1. **Translated copy** (`-027`). An edited text whose page value is a `$t:` key is written into the default language's entry for that key — in
   `languages.translations` of a YAML or JSON config, or the page's sidecar for
   a TypeScript config — and every other language holding the key is reported
   as `needsTranslation`, never written: a translation is written by a person
   who reads that language. The page keeps the key.
2. **A template input** (`-028`). A drawn value that is EXACTLY one text input of the placement
   (`className: $bodyClass`, `content: $heading`, a stat card's
   `content: $label`) is that placement's variable and is written as
   `vars.<input>`; an edit to anything else inside the template is refused (`-022`, `-023`).

### The canvas round trip (DEC-817)

An agent iterating in a Claude Design canvas edits the board source: class lists, inline styles, wrappers, new boards. The rules:

1. **Every difference is carried or named** (`-035`, `-036`). "No change" is
   printed only when the board draws exactly what an unedited export drew,
   whitespace and serialisation aside. A wrapper that is no kit component is
   refused naming it, and a style it carries is named with its value.
2. **A class is read for layout** (`-037`, `-038`, `-039`) on the same token
   scale as a style: `gap-6 p-8` is written, `md:gap-12` goes to the page's md
   layout, an arbitrary `gap-[13px]` is reported with the nearest token.
3. **Precedence `style` > `class` > `data-kit-layout`** (`-040`): the
   properties panel writes `style`, an agent writes `class`, the export wrote
   `data-kit-layout`. The winner is written; every overridden source is named
   in `conflicts`.
4. **Colour and type come back as tokens** (`-041`, `-042`, `-043`): a colour
   equal to a token's value in the drawn theme, or its `var(--…)`, becomes the
   token's class (`bg-muted`, `text-primary`); a size equal to a type step
   becomes that step (`text-lead`); anything else is reported with the
   nearest token and never written. `--tokens` reads the canvas's own
   `ds/<app>/tokens.json` and writes a changed colour to `design`, or reports
   it for a TypeScript config.
5. **New pages on request** (`-044`, `-045`, `-046`): with `--new-pages` a
   board for an undeclared page becomes a page named from its file, at its
   `data-sovrium-path` (else `/<name>`), with the access of the page its
   `data-sovrium-like` names (else the app's default). A path a declared page
   already takes is refused by name, and nothing is written. How a new page
   is judged and written — its rules, its path, a YAML or TypeScript config, a
   second write — is `CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-010` to `-016`.
6. **A TypeScript literal is rewritten in place** (`-047`, `-048`), as the Writing section says.

The rules a node carries as `data-sovrium-*` attributes, and the round-trip
guide generated from these tables, are `US-CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP`.

### Inspiration

- **Figma's "Detach instance"** is a separate, explicit act, never a side effect of an edit; an edit inside a placed template is refused here for the same reason, since it would change every page placing it.
- **Penpot's component main / copy split** keeps a copy's overrides apart from its main; a placement's `$variable` values are its overrides.
- **`git apply --check`** reports what would not apply without touching the tree; the dry run is that check.

---

## US-CLI-DESIGN-SYSTEM-PAGES-IMPORT: Bring a Reworked Page Back Into the Config

**As a** developer whose designer reworked a page of my app in Claude Design, Figma or Penpot,
**I want to** convert their drawing back into my config's page entry with one command,
**so that** the app follows the design without anyone rewriting the page by hand, while every binding, rule and translation my config holds stays exactly as it was.

### Configuration

```bash
# What would change, written nowhere
sovrium design-system import dashboard.figma.json --pages --config app.yaml

# Write it, then review the diff in git
sovrium design-system import dashboard.figma.json --pages --config app.yaml --write

# One page only, from a Penpot file
sovrium design-system import harbour-desk.penpot --pages --config app.yaml --from penpot --page dashboard --write

# A TypeScript config: the edited literal rewritten in place
sovrium design-system import dashboard.figma.json --pages --config app.ts --write

# ... or the whole page to its sidecar, with the import line to add
sovrium design-system import dashboard.figma.json --pages --config app.ts --sidecar --write

# A canvas: new boards as new pages, the canvas palette back into design
sovrium design-system import canvas --pages --config app.yaml --new-pages --tokens --write

# The report, for tooling
sovrium design-system import dashboard.figma.json --pages --config app.yaml --json
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                 | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-001        | An export imported back unedited from Claude Design, Figma or Penpot reports no change and writes zero bytes                                                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-002        | A drawn node is matched by key first and by path only when its type is the same, a different type at that path being a removal and an addition                                                                                                                                                                            | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-003        | A node moved or reordered within its page is written as a move and keeps its bindings                                                                                                                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-004        | A node deleted in the drawing is removed from the page                                                                                                                                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-005        | A changed variant and size are written                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-006        | A container layout change on the token scale is written as its utility, at the base and at a breakpoint                                                                                                                                                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-007        | A value off the token scale is reported with the nearest token and never written                                                                                                                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-008        | A changed literal content is written                                                                                                                                                                                                                                                                                      | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-009        | A new kit node is added unbound and reported, and a layer that is no kit component is refused                                                                                                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-010        | An edit to text a binding fills is refused and the binding is kept                                                                                                                                                                                                                                                        | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-011        | A change to translated copy is reported as a translation change against its key, and the page records no change and keeps the key, never the drawn text                                                                                                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-012        | The page path and meta are kept, and an edit to them is refused                                                                                                                                                                                                                                                           | ⏳     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-013        | A value a placement passes to a template is written as that placement's variable, the other placements keep theirs, and the template itself is never imported                                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-014        | An island's internals are never read, only its box                                                                                                                                                                                                                                                                        | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-015        | Writing into a YAML or JSON config patches only the page entries, keeps comments, and changes nothing the second time                                                                                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-016        | With --sidecar, writing for a TypeScript config leaves it untouched and writes a page sidecar plus a printed import line                                                                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-017        | A result that fails validation is refused before anything is written                                                                                                                                                                                                                                                      | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-018        | A URL is refused as a source: the page import reads a local path only                                                                                                                                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-019        | A dry run writes nothing and prints the page diff and the page report                                                                                                                                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-020        | --page imports only the named page and leaves every other page untouched                                                                                                                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-021        | A page drawing given without --pages is refused naming the flag                                                                                                                                                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-022        | An edit to a component a page passes to a placement's slot is written, while an edit to the template around it is refused                                                                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-023        | An edit to anything a placement draws from a structured (`json`) input is refused naming the input, and the value is kept                                                                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-024        | An app with sign-in, a closed page and a code block comes back unedited from every design tool with zero bytes written                                                                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-025        | Writing one page into a commented YAML config leaves every line outside that page as it was, the comments between pages included                                                                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-026        | Inside the page it writes, a YAML write changes only the edited value, and the page keeps its comments and quoting                                                                                                                                                                                                        | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-027        | An edit to translated copy rewrites the default language entry of its key, keeps the key in the page, and reports each other language holding the key as needing translation without writing it                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-028        | An edit to a value a placement passes as one text input (a class list that is `$bodyClass`, a heading that is `$heading`, a stat card's `$label`) is written as that variable of the placement (`vars.<input>`), into the page sidecar for a TypeScript config written with --sidecar, and the template is left as it was | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-029        | On a Claude Design canvas, every edit the import does not carry is reported by name with its reason, never read as no change                                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-030        | A board drawing a page the config does not declare is skipped and named while the others are imported, and a board's page is read from its root, never from a link it draws                                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-031        | A new badge is written with its tone as its badge variant and a new collapsible with its drawn trigger as its label, and a collapsible drawn with no label is refused rather than written invalid                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-032        | For an app declaring no spacing, a drawn length is read against the default spacing scale every app renders with, and one off it names the nearest default step                                                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-033        | A canvas exported with a seed folder, state boards, mounted components and both prototypes comes back unedited with no change on any page and zero bytes written, its Prototype board and the branches it did not draw read as nothing                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-034        | A text edited on a state board of a page, dark or phone, is read and written as an edit of that page, never as a new page                                                                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-035        | On a Claude Design canvas, a text wrapped in a styled span is reported naming the span and its colour, per node with --json and in the text report, never as no change                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-036        | On a Claude Design canvas, no change is printed only when the drawing equals the unedited export, whitespace and serialisation aside, and a class the import does not read is named on its node                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-037        | On a Claude Design canvas, a container's gap and padding edited in its class list on the token scale are reported and written as their utilities                                                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-038        | On a Claude Design canvas, a breakpoint-prefixed class edit is written to that breakpoint of the page                                                                                                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-039        | On a Claude Design canvas, an arbitrary class value off the token scale is reported with the nearest token and never written                                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-040        | When a node sets a layout value in its style, its class list and its kit layout with different values, the style wins over the class and the class over the kit layout, and the report names each overridden source                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-041        | On a Claude Design canvas, a colour or a type size equal to one of the app's tokens, by value or by its variable, is written as that token's class                                                                                                                                                                        | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-042        | On a Claude Design canvas, a colour matching no token is reported with the nearest colour token and never written                                                                                                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-043        | With --tokens, a colour changed in the canvas's token file is written to the design of a JSON or YAML config alongside the page edits, and reported, never written, for a TypeScript config                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-044        | With --new-pages, a board drawing a page the config does not declare is imported as a new page named after the page its root names, at /<name>, its kit nodes added, and the config validates; without the flag it is skipped and named                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-045        | With --new-pages, a new board's data-sovrium-path is its page's path and its data-sovrium-like names the declared page whose access it copies                                                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-046        | With --new-pages, a new board whose path a declared page already takes is refused naming the board, the path and that page, and nothing is written                                                                                                                                                                        | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-047        | Writing for a TypeScript config rewrites the edited literal in place in the module that owns the page and nothing else, so the page keeps following its helpers, and a second write changes nothing                                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-048        | Writing for a TypeScript config refuses an edit to a value that is not a literal of the module owning the page, naming the file and line where it is computed, and writes nothing in its place                                                                                                                            | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-049        | An edited literal keeps the space it starts or ends with exactly as drawn, in the reported change and in the written config                                                                                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-IMPORT-REGRESSION | A developer brings a reworked page back into the config and reviews the change                                                                                                                                                                                                                                            | ✅     |

### Implementation References

- **Command**: the `design-system import` subcommand takes `--pages`, `--page <name>` and three `--from` values for pages (`claude-design`, `figma`, `penpot`). It shares the token import's safe source walker, its path clamp, its decode-before-write and its atomic writer.
- **Merge**: a pure function from the config's page, its recomputed node map and the tool's tree to a patch and the report, beside the page schema, with its unit test. Every rule of the two tables above is one branch of it.
- **Edits in these specs are made on the Figma page document** (`US-CLI-DESIGN-SYSTEM-PAGES-ADAPTERS`), the one tool format whose shape Sovrium defines end to end, because the plugin writes it. Each rule is a property of the merge, not of a tool, so one tool proves it; the null round trip (`-001`) runs all three.
- **Layout on the scale**: a layout value is on the scale when the token it names is a token the design declares or inherits; it is written back as the utility class the export read it from (`gap-4` for `spacing.4`), at the base in `props.className` and at a breakpoint in `responsive.<bp>.props.className`.
- **Literal whitespace (`-049`)**: the canvas reader collapses a text's inner runs as a browser shows them but keeps the space a literal starts or ends with when the node is an edited literal: the trim is in `looseTextOf` (`claude-design-canvas-parse.ts`) and `shownText` (`claude-design-canvas-style.ts`); the compare and the write read the same value, so `before` and `after` agree on what a space is.

---

## Coverage Summary

| User Story                        | Title                                      | Spec Count            | Status |
| --------------------------------- | ------------------------------------------ | --------------------- | ------ |
| US-CLI-DESIGN-SYSTEM-PAGES-IMPORT | Bring a Reworked Page Back Into the Config | 49 + 1 regression     | ⏳     |
| **Total**                         |                                            | **49 + 1 regression** |        |
