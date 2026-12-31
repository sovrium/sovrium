# The page round trip through a Claude Design canvas

> **Feature Area**: CLI — iterate on an app's pages in a Claude Design canvas, behaviour included, and bring the result back into the config
> **Schema**: `src/domain/models/api/admin/design-system/page-import-report.ts` (the board verdicts and the refusal codes), `src/domain/models/api/admin/design-system/page-node-map.ts` (the round-trip tables the guide is generated from)
> **E2E Specs**: `specs/cli/design-system-pages-round-trip.spec.ts`
> **Decision**: DEC-817, on top of ADR-022 amendment A13 and DEC-716; new pages: DEC-850; a seeded export imported back: DEC-931, DEC-932

---

## Overview

`US-CLI-DESIGN-SYSTEM-PAGES-EXPORT` draws an app's pages into a canvas and
`US-CLI-DESIGN-SYSTEM-PAGES-IMPORT` reads an edited canvas back. This story is what the canvas itself carries of a page's behaviour: its bindings, visibility rules, data sources and form references, so an iteration in the canvas can say "show this banner only on escalated tickets" or "bind this grid to customers" as well as move, restyle and reword; and a guide telling the agent editing it which edits come back.

### Rules travel as attributes, in the config's own JSON

Each kit node that has one carries its rule on the board:

| Attribute              | Holds                                                     | Example                                             |
| ---------------------- | --------------------------------------------------------- | --------------------------------------------------- |
| `data-sovrium-bind`    | the node's bound content, exactly as the config writes it | `$record.title`                                     |
| `data-sovrium-visible` | the node's `visibility`, as JSON                          | `{"record":{"field":"priority","isNotEmpty":true}}` |
| `data-sovrium-source`  | the node's `dataSource`, as JSON                          | `{"table":"tickets"}`                               |
| `data-sovrium-form`    | the node's `formRef`                                      | `reply`                                             |
| `data-sovrium-href`    | a link's in-app target                                    | `/dashboard`                                        |

The JSON is the config's own shape, so `sovrium validate` judges an edited
attribute and nobody learns a second grammar: a record rule is `{"field":…, "eq":…}`, with the shared condition operators.

The drawn text of a bound node stays a sample (`-005`); the attribute is the
truth. A rule naming a table, field, form or page the config does not declare
is refused (`UNDECLARED_REFERENCE`) and nothing is written. The drawing carries
config, never data: an `$env` reference stays a reference.

A data source's `sort` and `filter` are read the same way: each field they
name must be declared by the source's table, and one that is not is refused by
name on its node (`-009`). A dry run judges the change exactly as `--write`
does, so a change it reports as applicable is one `--write` applies.

The Claude Design canvas carries the attributes; the Figma and Penpot files carry none (`CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-005`).

### The guide is generated from the import's own tables

The export writes `adapters/claude-design/project/SOVRIUM.md` and a canvas
note pointing to it. Its three tables — carried, kept, refused — are generated
from the same tables the import applies, which the node map publishes as
`roundTrip`, so a newly importable edit reaches the guide with no hand edit
(`-007`). An agent checks its own edit with `import --pages --dry-run --json`,
which gives one verdict per board (`-008`). The `sovrium-pages` skill points to
the guide and says when to edit the canvas (polish, layout, copy) and when to
edit the config (behaviour, data, new features).

### A new board becomes a new page

An agent iterating in the canvas often needs a page the app does not have
yet. With `--new-pages`, a board whose root names a page the config does not
declare is imported as a new page entry: named from the board, at the path
its root's `data-sovrium-path` names (else `/<name>`), with the access of the
declared page `data-sovrium-like` names (else the app's default). It is
judged as an edited page is:

- A dry run reports it (its path, its added nodes, its board verdict) and
  writes nothing (`-010`); a layer that is no kit component is refused on it
  by name, and its kit nodes are still created.
- A path a declared page or another new board already answers, or a
  `data-sovrium-like` naming an undeclared page, refuses the run by name in a
  dry run as with `--write`, and nothing is written (`-011`); so does a
  `data-sovrium-path` that is no page path (`-014`).
- A YAML config gets the entry after its last page, every other line kept
  (`-012`); a TypeScript config gets it appended as a literal to the array its
  own module writes, or a refusal naming where its pages are computed
  (`-015`).
- The rules drawn on its nodes come back as on an edited node, an undeclared
  reference refusing that node by name (`-013`), and writing the same canvas
  back again changes nothing (`-016`).
- Once written, that board is a board of a declared page that carries no
  export stamp. Redrawn in its shape it changes nothing; redrawn with
  nodes added or removed, its nodes can no longer be matched to the page's,
  so it is refused by name, whole, in a dry run as with `--write`, pointing
  to a fresh export, whose board carries the stamps (`-017`, DEC-899).

### An edit lands where the export left it

A canvas read back reports only what the designer changed:

- A layout edit landing on a spacing step the app declares is written as the
  step's class (`gap-line` for a `line` step). A spacing step's class, at the base or behind a breakpoint, is
  read as the step's value, and the write replaces the class it rewrites, so
  the next read is no change and a second write writes nothing (`-019`).
- A canvas exported with `--seed` draws each page as the seeded account and from the seed folder's rows. The import compares a canvas with a
  drawing made from the same inputs its export used (DEC-931), so an unedited
  seeded export changes nothing (`-020`, `-021`). An edit inside a template, or an island whose rows were redrawn, is refused or named as not read: "unchanged" means the board draws exactly what an unedited
  export drew (DEC-932).
- Reading a seeded canvas prints one line naming the seed folder, resolved
  to an absolute path, and the account the comparison drawing was made as,
  so a reader sees which files the verdicts rest on; a canvas exported
  without a seed prints none (`-022`, DEC-931).
- A container repeated over a list draws its children once per entry, each copy carrying the same stamp. Every copy of a repeated node is read as that
  one node, and an unedited canvas reports no change (`-023`). Editing one
  copy stays out of scope.
- A page printing `$app.engineVersion` draws the version of the engine that exported it. A canvas drawn by an earlier engine and imported unedited reports no change, and a real edit on the same page is reported (`-024`).
- A text or a link drawn new on a board is written as it was drawn. A new text keeps the element it is drawn as and its classes, and a new link
  takes its `data-sovrium-href` as its address and keeps its classes (`-025`).
- A `--write` may insert nodes in front of others. Right after it, the
  same canvas reads back as no change and a second write changes no byte
  (`-026`).

### Inspiration

- **Webflow's custom attributes** keep a component's behaviour on the element a designer can see and edit.
- **`git apply --check`**: the dry-run verdict is the check before handing a canvas back.

---

## US-CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP: Iterate on a Page Through the Canvas

**As a** developer asking an agent to iterate on my app's pages in a Claude Design canvas,
**I want to** have the page's rules in the drawing and a guide saying what comes back,
**so that** a change of behaviour made in the canvas comes back into my config as well as a change of look, and the agent designs within what the import carries.

### Configuration

```bash
# The canvas, with the rules on each board and the round-trip guide
sovrium design-system app.yaml --format bundle --pages --output out

# Check an edit before handing it back: one verdict per board
sovrium design-system import out/adapters/claude-design/canvas --pages --config app.yaml --dry-run --json

# Bring it back
sovrium design-system import out/adapters/claude-design/canvas --pages --config app.yaml --write

# Bring back a board drawn for a page the app does not have yet, as a new page
sovrium design-system import out/adapters/claude-design/canvas --pages --config app.yaml --new-pages --write
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                                                                                                                        | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-001        | A canvas board carries each node’s binding, visibility rule, data source and form reference as data-sovrium attributes in the config’s own JSON, a bound node still draws its sample, and the export imported back unedited changes nothing                                                                                                      | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-002        | An edited data-sovrium-visible is written as that node’s visibility and reported                                                                                                                                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-003        | An edited data-sovrium-source is written as that node’s data source, and one naming a table the config does not declare is refused by name and nothing is written                                                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-004        | A data-sovrium-href added to a button is written as its navigation to that page, and one to a page the config does not declare is refused by name                                                                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-005        | An edited data-sovrium-bind is written as that node’s binding, and the sample text it draws is never read as copy                                                                                                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-006        | An edited data-sovrium-form is written as that node’s form reference, and a form the config does not declare is refused by name                                                                                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-007        | The export writes a round-trip guide beside the canvas and a canvas note pointing to it, listing every row of the import’s carried, kept and refused tables and every refusal code, and two exports are byte-identical                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-008        | A dry run with --json gives one verdict per board, naming the nodes it carries, keeps and refuses, and an unedited board as unchanged                                                                                                                                                                                                            | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-009        | A data-sovrium-source whose sort or filter names a field the table does not declare is refused by name in a dry run exactly as with --write, and nothing is written, while a sort on a declared field is reported as a change                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-010        | With --new-pages, a dry run reports a board of an undeclared page as a new page named from the page its root names, whatever its file, with its path, its added nodes and a layer that is no kit component refused on it, and writes nothing; --write then creates the page as reported, and it validates                                        | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-011        | With --new-pages, a new board like a page the config does not declare, or two new boards on one address, is refused by name in a dry run exactly as with --write, and nothing is written                                                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-012        | With --new-pages, a YAML config gains the new page after its last page entry, every other line kept byte for byte, its comments included, and it validates                                                                                                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-013        | With --new-pages, the binding, visibility rule, data source, form reference and link drawn on a new page’s nodes are written in the config’s own shape, the sample a bound text draws is never read as copy, and a node naming a table or form the config does not declare is refused by name and left out while the rest of the page is created | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-014        | With --new-pages, a new board whose data-sovrium-path is not a page path is refused naming the board and the path it draws, in a dry run exactly as with --write, and nothing is written                                                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-015        | With --new-pages, a TypeScript config whose module writes its pages as an array literal gains the new page appended to it and nothing else, a dry run reports it, a second write changes nothing; pages it does not write as a literal are refused naming where they are computed, and --sidecar says to add the new page to pages               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-016        | With --new-pages, writing the same canvas back a second time after it created a page changes nothing: the board is read as a drawing of the page it created, its nodes matched to the nodes it wrote                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-017        | A board of a declared page that carries no export stamp and whose nodes were added or removed is refused by name, pointing to a fresh export, in a dry run exactly as with --write, and nothing is written; the same board left in its shape still writes nothing                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-018        | With --new-pages, a board whose page was created with one of its nodes refused and left out, written back unchanged, is refused naming that cause as well as an edit, pointing to a fresh export, in a dry run exactly as with --write, and nothing is written                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-019        | A spacing token’s class drawn on a board is read as the token’s value, and a layout edit written as that class reads back as no change, so a second write writes nothing                                                                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-020        | A canvas exported with --seed, imported back unedited, changes nothing on a page placing a template that draws the seeded account, while an edit inside that template is still refused                                                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-021        | A canvas exported with --seed, imported back unedited, reports a board drawing a data island as unchanged with nothing ignored, while an island whose rows were redrawn is still named as not read                                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-022        | Reading a canvas exported with --seed names, in one line, the seed folder and the account its comparison drawing was made from, and a canvas exported without a seed names none                                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-023        | A container repeated over a list draws each copy of its description list, and the canvas imported back unedited reports no change on the page                                                                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-024        | A page printing the engine version, drawn by an earlier engine and imported unedited, reports no change, while a real edit on the same page is still reported                                                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-025        | A new text drawn as a classed paragraph is written with its element and its class list, and a new link with its data-sovrium-href as its address and its class list                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-026        | Right after a write that inserted nodes in front of others, the same canvas imported again reports no change, and a second write changes no byte                                                                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-REGRESSION | An agent iterates on a page in the canvas, checks its edit, and brings rules and copy back into the config                                                                                                                                                                                                                                       | ✅     |

### Implementation References

- **Export**: the Claude Design board writer stamps the attributes from the node map it computes; the drawn text of a bound node keeps its sample. Two exports stay byte-identical.
- **Import**: the canvas reader reads the attributes; the merge writes a changed one as `visibility`, `dataSource`, `formRef`, the bound content, or a button's `action: { type: navigate }`, validated with the whole config before any write.
- **Guide**: one table in the import code is the source of the node map's `roundTrip`, `SOVRIUM.md` and the manual's "what comes back" section.
- **New pages**: `merge/new-page-service.ts` builds the empty entry and judges the path and the model page; `mergeNewPages` (`design-system/import-pages-select.ts`) merges each board into it. `-013` reads the drawn rules on an added node where `buildAdded` (`page-merge.ts`) builds it, through the same rule judge an edited node uses; `-014` is the path check beside the collision check; `-015` appends the entry in `design-system/import-pages-literals.ts`, with the sidecar advice in `design-system/import-pages-text.ts`; `-016` matches an unstamped board of a declared page by position; `-017` refuses that board, whole and by name, when its kit nodes do not have the page's shape (DEC-899); `-018` names, in that refusal, the nodes `--new-pages` refused and left out when the board holds more nodes than its page (`design-system/import-pages-text.ts`, DEC-900).
- **Token classes (`-019`)**: the canvas class reader (`claude-design-canvas-style.ts`, the class-to-layout table the import reads) reads the declared spacing steps' utilities (`gap-<step>`, `p-<step>`, `px-`/`py-` and the other padding sides, with a breakpoint prefix), from the same scale `spacingOf` hands the readers; the class writer (`design-system/import-pages-tokens.ts` / the className rewrite in the merge) replaces the utility of the property it rewrites instead of appending a second one.
- **Seeded baseline (`-020`, `-021`)**: the export records the inputs it drew with in `sovrium-export.json` (the seed folder relative to the config, `--now`, `--records`, `--as`, the prototype kind), and `baselinesOf` (`src/cli/commands/design-system/import-pages-baselines.ts`) builds the unedited export with them, through the same `--seed` reader the export uses (`design-system/page-flags.ts`). A recorded seed folder that no longer reads is refused naming it, nothing written (DEC-931). With the same inputs, an unedited inside digests the same (`merge/edits-service.ts`, DEC-932).
- **Repeated copies, engine version, new nodes, restamping (`-023` to `-026`)**: the canvas reader and the merge (`merge/edits-service.ts`, `page-merge.ts`, `design-system/import-pages-baselines.ts`) read every copy of a stamped node inside a `repeat` as that node; the comparison drawing for `$app.engineVersion` uses the version the export recorded in `sovrium-export.json`, or reads the version as equal; a new `data-kit="text"` keeps its tag as `element` (a `span`, the default, writes none) and its `class` as `props.className`, a new `data-kit="link"` its `data-sovrium-href` as `props.href` and its `class`; after `--write` either the board's stamps are rewritten to the paths written, or the next read matches by identity rather than by stamped index.

---

## Coverage Summary

| User Story                            | Title                                | Spec Count            | Status |
| ------------------------------------- | ------------------------------------ | --------------------- | ------ |
| US-CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP | Iterate on a Page Through the Canvas | 26 + 1 regression     | ✅     |
| **Total**                             |                                      | **26 + 1 regression** |        |
