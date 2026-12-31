# `sovrium design-system --format bundle --pages`

> **Feature Area**: CLI — the design-system bundle carries the app's pages, drawn, for a design tool to open
> **Schema**: `src/domain/models/api/admin/design-system/page-design-tree.ts` (the design tree), `src/domain/models/api/admin/design-system/page-node-map.ts` (the node map), `src/domain/models/api/admin/design-system/page-sidecars-manifest.ts` (where each page sidecar goes), `src/domain/models/api/admin/design-system/bundle-manifest.ts` (the `page` role), `src/domain/models/app/pages/components/component-types/modules/node-key.ts` (the node `key`)
> **E2E Specs**: `specs/cli/design-system-pages-export.spec.ts`
> **Decision**: ADR-022 amendment A13 (pages cross the same file boundary), DEC-716 (node identity, the interchange contracts and the share boundary), DEC-816 (seed folders, states, prototypes and the canvas layout)

---

## Overview

The bundle (`US-CLI-DESIGN-SYSTEM-BUNDLE`) hands a design tool the app's tokens and a rendered component kit. A designer who wants to rework a **screen** needs the page itself, with each rectangle tied to the node of the config it draws. `--pages` adds the pages to the bundle, drawn by Sovrium's own renderer:

```
pages/
  <name>.page.html      the page as a visitor sees it, every node stamped with its id
  <name>.tree.json      what a design tool may change: type, key, variant, size, layout and literal content, each on its token
  node-map.json         what it must never hold: bindings, data sources, visibility, translations, interactions, path and meta, provenance
  page-sidecars.json    for a TypeScript config only: where each page's `.page.json` sidecar goes
```

Without `--pages` the bundle carries no page (`-001`). The provider projections of these pages, one per design tool, are `US-CLI-DESIGN-SYSTEM-PAGES-ADAPTERS`; reading a drawing back is `US-CLI-DESIGN-SYSTEM-PAGES-IMPORT`.

### Two identities per node

- **The path id** is computed, never authored: the page name, a colon, and the JSON Pointer of the node in the page entry (`dashboard:/components/1/children/0`). It is what the export stamps as `data-sovrium-id`, and only the export: the page a visitor loads carries no such attribute (`-004`).
- **The `key`** is the author's, optional, kebab-case and unique within a page (`-011`). It survives a move, which a path cannot: the node at `children/2` after a reorder is a different node. A tool reading the drawing back matches a node by its key first.

### What the tree holds, and what the map holds

The split is the whole design. The **tree** (`-005`) is the part of a page a designer changes: the order and nesting of nodes, a node's variant and size, a container's layout — direction, gap, alignment, padding and width, at the base and at each breakpoint — and its literal text. Each layout value is written with the design token it is on the scale of (`gap-4` is `spacing.4`), so the tool can bind it to the same variable.

The **map** (`-008`) is everything else, kept out of the tool's hands so a drawing can never change it: each binding as the expression the config writes and the names it references, the data source, the visibility rule, the translation keys, the interactions, the page's path and meta. **It carries expressions, never values**: a `$currentUser.name` is that string, not anybody's name.

### Locked subtrees, drawn expanded

A template placement and the content of any reference are drawn **expanded**, so the drawing is the page a visitor sees, and **locked** (`-006`): the tree marks them, and the map names the template and the placement's own `$variable` values. A library block is a template the library installed and is locked the same way. The designer can move, resize or delete a placement; what is inside it belongs to every page that places it. Its inner layers are drawn but carry no node id of their own, and the placement's content hash covers them all, which is how an edit inside one is noticed and refused. An island is one locked node the same way: its box is drawn, its rows are not nodes.

**Slots are the page's (`-012`).** A placement's `children`, and each of its named `slots`, are the page's own components, which the page passes to the template. They are tree nodes of the page: each has its own path id (`…/children/<i>`, `…/slots/<name>/<i>`), its own content hash and its own place in the drawing, so a designer edits them like any other page node. Only the template's own nodes around them stay locked and id-less. Without this, an application shell placed as a template would lock the whole body of every page it frames.

**A transparent template is still a template (`-013`).** `render: transparent` changes the attributes a placed template's root draws, never its lock: the tree marks it `locked: template`, and the node map names it and its variables.

### Islands are drawn from a seed the platform ships

A table, a chart or a kanban draws data. A bundle is made to be handed to someone else, and it carries no table data (`CLI-DESIGN-SYSTEM-BUNDLE-006`). So an island is drawn from a **synthetic seed** the platform ships, generated from the table's own schema — a field named `status` gets status-like values — and never from the rows of any instance, even when the operator's database sits beside the config (`-007`). An island the seed has nothing for, such as a grid bound to a system endpoint, is drawn in its empty state. The map marks each island and which of the two it was drawn from.

### Determinism

Two exports of one config are byte-identical, pages included (`-009`). That is what makes a drawing brought back unedited write nothing at all, and what lets a bundle be committed and diffed.

### TypeScript configs

A page import never edits a TypeScript file; it writes a `<name>.page.json` sidecar the module that owns the page imports. The export says where those sidecars go in `pages/page-sidecars.json`, per page (`-010`). A YAML or JSON config is patched in place and needs none.

### Drawn from your seed, at each state, and clickable

The default drawing is safe and faithful in layout, but it reads as a template: every island shows `Sample name 1`, every branch of every visibility rule is drawn at once, and the boards lead nowhere. Five opt-in flags make the canvas read as the screens a user actually sees. None changes the default output.

- **`--seed <dir>`** draws islands from seed files you name, in the shape `sovrium seed` reads (`<table>.yaml`, `users.yaml`), plus `auth/<list>.yaml` for an account list and `system/<name>.yaml` for a system endpoint (`-032`, `-037`). It reads files, never a database: an instance beside the config reaches no file of the bundle, with or without the flag, and a `seed/` folder is never read unless it is named (`-033`). Counts, rollups and lookups are computed from the seeded rows. The page is drawn as the first seeded account of the role it is exported for, so `$currentUser` and an owner filter resolve against it. A write-only field, a password and any other secret are drawn as `••••••••` and never leave the folder (`-034`). A routed record page is drawn once per seeded record, five by default, `--records <n>` on request (`-036`).
- **`--now <instant>`** is the clock relative dates and times are drawn against, so `{{today-1d}}` reads one day ago and two exports are byte-identical (`-038`).
- **One board per page at its default state, more with `--state <page>:<key>=<value>`** (`-039`–`-043`). The default board resolves what it can offline: each query at its `default`, a record rule against the drawn record, a role rule as the role the page is exported for (named in the board title). Branches not drawn stay in the node map, and an import never reads them as removals. `--state` adds a board per state, laid out under the default board: a query value (`tab=history`), `theme=dark`, `width=390`, `role=<role>` or `role=*`, `data=empty`, `data=loading`, `page=404`, `page=403`, `page=500`, `form.<name>=refused`, `session=expired`. A page the config does not declare, or a state the page cannot be in, is refused by name. `page=403` draws what the app answers a signed-in reader the page refuses: its not-found page, never the page itself.
- **`--prototype`**, on the Claude Design canvas only, makes the boards clickable in Play: a link leads to its target's board (a query to its state board, a row to its record's board), menus, dialogs, the sidebar and the theme toggle open and close, a table searches, sorts and pages its drawn rows, a form validates as the app declares and submits to its success board, and nothing posts (`-044`–`-046`). A board loads nothing from the network but an `https` image the config names.
- **`--prototype=app`** adds one `Prototype` board holding every page over one in-memory store seeded from the export: a creation, an update or a delete carries across views, under the table permissions of the role it is played as (a Tweak of the board), and Reset returns the seed (`-048`). A form that only starts an automation is answered without changing a row and listed as not simulated (`-049`).

The canvas itself mounts the design system's own components where a kit node has one (`<x-import component-from-global-scope="<Namespace>.Button">`), from the component bundle installed on the canvas, and lays the boards out in titled rows by section, derived from each page's access rule and path: public pages, sign-in, signed-in pages, and pages for an operator role. Each section is one canvas page, and each board is titled with its page's `meta.title`. The export metadata a board carried moves into the node map, beside the state each board was drawn at (`-047`).

### Inspiration

- **Figma Dev Mode and Penpot inspect** show a design's structure beside its pixels; here the structure is the config itself, and the pixels are drawn from it.
- **Storybook stories** draw a component from fixture args rather than live data; islands are drawn from a seed for the same reason.
- **React's `key`** is an optional identity that survives a reorder, which an index does not; the node `key` borrows the idea.

---

## US-CLI-DESIGN-SYSTEM-PAGES-EXPORT: Hand My Pages to a Design Tool, Drawn

**As a** developer whose designer wants to rework the screens of my app,
**I want to** export my pages inside the design-system bundle, drawn exactly as the app draws them and tied node by node to my config,
**so that** the designer starts from the real page, not a screenshot, and the drawing can come back into the config.

### Configuration

```bash
# Every page, beside the tokens and the kit
sovrium design-system app.yaml --format bundle --pages --output design-system

# Only the pages being redesigned
sovrium design-system app.yaml --format bundle --pages --page dashboard --page settings --output design-system

# Drawn from the seed files you hand the designer, at a fixed clock
sovrium design-system app.yaml --format bundle --pages --seed seed --now 2026-10-22T12:00:00Z --output design-system

# The default board of every page, plus the states worth reviewing
sovrium design-system app.yaml --format bundle --pages --state vessel:tab=history --state fleet:theme=dark --state fleet:width=390 --output design-system

# A clickable prototype, and one whose changes carry across pages
sovrium design-system app.yaml --format bundle --pages --seed seed --prototype --output design-system
sovrium design-system app.yaml --format bundle --pages --seed seed --prototype=app --output design-system
```

A node keeps its identity across moves when it has a key:

```yaml
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: flex
        key: kpi-row
        props: { className: 'flex flex-row gap-4 p-6' }
        children:
          - { component: stat-card, key: kpi-open, vars: { label: Open tickets, value: '42' } }
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                               | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-001        | Without --pages the bundle holds no page file and --pages only adds files to it, and --pages without the bundle format is refused                                                                                                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-002        | With --pages each page gets its drawing and its design tree, plus one node map, each listed in the manifest with the page role                                                                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-003        | --page exports only the named pages, and an unknown page name is refused naming the pages the config declares                                                                                                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-004        | The drawn page stamps data-sovrium-id on every node in tree order, and the production render of the same page carries none                                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-005        | The design tree resolves layout to tokens and carries variant, size, literal content and node keys, never bound or translated text                                                                                                                                                                                      | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-006        | Templates and references are drawn expanded and locked, with their provenance and placement variables in the node map                                                                                                                                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-007        | Islands are drawn populated from the synthetic seed, never from the instance tables, and draw their empty state when the seed holds nothing                                                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-008        | The node map keeps bindings as expressions, data sources, visibility, interactions, path and meta, and never a value                                                                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-009        | Two exports of the same config with --pages are byte-identical                                                                                                                                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-010        | A TypeScript config gets a sidecar manifest naming where each page sidecar goes, and a YAML config gets none                                                                                                                                                                                                            | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-011        | A node key used twice on one page is refused naming both nodes, and the same key on two pages is accepted                                                                                                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-012        | The components a page passes to a placement's slots are tree nodes of the page, each with its own id, inside the locked placement                                                                                                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-013        | A transparent template placement is still one locked template node, with its provenance and variables in the node map                                                                                                                                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-014        | A page closed by an access rule is exported, drawn as the sample admin sees it, in an app with sign-in                                                                                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-015        | A code block is stamped with its node id like every other node of the page                                                                                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-016        | Every component type the kit draws, placed on a page, is stamped on every node of its tree                                                                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-017        | The operator console exports every one of its pages, the routed ones drawn at a sample address                                                                                                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-018        | Two exports of the operator console are byte-identical file for file, whatever clock the environment sets                                                                                                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-019        | A tabs node is drawn as a tab list whose every tab names the panel it controls, the hidden panels included                                                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-020        | A table bound to a declared table draws a column per field when it names none, and a routed grid is drawn at a declared table                                                                                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-021        | A list and a kanban bound to a declared table are drawn from the synthetic seed, the rows the table draws                                                                                                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-022        | No data island of the operator console is drawn as a loading skeleton: each is drawn from the seed or as its empty state                                                                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-023        | A face self-hosted through `typeScale.families` `url` is carried with its files into the page drawings and the canvas, and Geist is left out when no rule uses it                                                                                                                                                       | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-024        | An image whose `src` names a file in `public/` is drawn with a `src` that resolves inside the bundle, each colour-mode variant to its own file, and two exports stay byte-identical                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-025        | The Figma and Penpot page adapters each carry the file a `public/` image names                                                                                                                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-026        | An image whose `src` is an `https` URL is drawn with that `src` as written, and nothing is fetched into the bundle                                                                                                                                                                                                      | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-027        | An image whose `src` names no file in `public/` is reported by page and node, and the rest of the bundle is written                                                                                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-028        | A form placed with `headingLevel` draws its title at that level and leaves every prop the renderer consumes off the form element, as the production render does                                                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-029        | Each Claude Design board is as tall as its page is drawn at the board width, within one 8 px row, in its frame and its preview, and two exports stay byte-identical                                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-030        | A page drawn taller than 8000 px is named with its height, and either split across boards that cover it or capped with a canvas note saying what is cut                                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-031        | A page that answers the sample admin with a redirect is skipped and named with the address it sends to, and every other page is written                                                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-032        | With `--seed`, islands bound to a table the folder covers are drawn from its records, counts are computed from the seeded links, a table it does not cover keeps the synthetic seed, and the node map names the source of each                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-033        | A seed folder is read only when `--seed` names it, never from beside the config, and an instance database beside the config reaches no file of the bundle, with or without `--seed`                                                                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-034        | A write-only field, a seeded password and any secret a seed file holds are drawn as the `••••••••` specimen, and the value is in no file of the bundle                                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-035        | Each new export flag is refused where it changes nothing or names nothing, naming the flag, the folder, the page or the state, and a refused export writes nothing                                                                                                                                                      | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-036        | A routed record page is drawn once per seeded record, up to five by default and `--records <n>` on request, each board titled with and showing its own record, the first record on the default board                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-037        | With `--seed` a page is drawn as the seeded account of the role it is exported for, whose name fills `$currentUser` and whose rows an owner filter keeps, and account lists and system endpoints are drawn from the folder's `auth/` and `system/` files                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-038        | Relative dates and times are drawn against `--now`, so a seeded `{{today-1d}}` reads one day ago, and two exports with the same seed and the same `--now` are byte-identical                                                                                                                                            | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-039        | Each page is drawn at its default state, the query branch its default selects, the record branch the drawn record matches and the role it is exported for named in the board title, and the node map records the state of every board                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-040        | `--state <page>:<query>=<value>` adds a board drawing only that branch, titled with the state and laid out under the default board, the default board unchanged and two exports byte-identical                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-041        | `--state theme=dark` draws a board in the dark token values, and `--state width=390` a 390 px board whose sidebar is folded behind a menu button, with no horizontal scroll                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-042        | `--state role=*` draws one board per role the page admits, with only that role's branches and as that role's seeded account, `data=empty` draws every island empty, and `data=loading` draws their skeletons, which no other board carries                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-043        | `--state page=404`, `page=403` and `page=500` draw the app's own answers for that page, `form.<name>=refused` the form after a server refusal with its fields kept, and `session=expired` the sign-in page a lapsed session is sent to                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-044        | With `--prototype` a board links to its target's board, a query to its state board and a row to its record's board, an outside link keeps `#`, a form submits to its success board without posting, and a board loads nothing from the network but the `https` images the config names                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-045        | In Play a prototype board opens and closes its sidebar, menu and dialog, switches its theme, and searches, sorts, pages and opens the row menu of its table over the drawn rows                                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-046        | In Play a prototype form validates as the app declares, moves between its steps, shows its prefill locked, holds its submit button while it submits, and shows its success message without leaving the board                                                                                                            | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-047        | A Claude Design board mounts the design system's own component for each kit node that has one, from the bundle installed on the canvas, keeps markup for the rest and carries no export metadata, and the canvas is laid out in titled section rows, one canvas page per section, each board titled with its page title | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-048        | With `--prototype=app` one Prototype board holds every page over one in-memory store seeded from the export, where a creation, an update and a delete carry across views under the table permissions of the role it is played as, and Reset returns the seed                                                            | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-049        | `--prototype=app` is opt-in and leaves the page boards as `--prototype` draws them, a form that only starts an automation is answered without changing a row and listed as not simulated, the store holds no secret, and two exports stay byte-identical                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-REGRESSION | A developer exports the pages of the app beside its design system and finds each one drawn and mapped                                                                                                                                                                                                                   | ✅     |

### Implementation References

- **Command**: the `design-system` CLI command takes `--pages` (valid with `--format bundle` only) and a repeatable `--page <name>` (`src/cli/commands/design-system/pages.ts`).
- **Identity**: a pure walker computing each node's path id, over children, component slots, `responsive.<bp>.children` and string children, beside the component-tree walkers. A key's uniqueness per page is a cross-node rule of the AppSchema's final filter.
- **Rendering**: an export render mode threaded through the page renderer that adds `data-sovrium-id` next to the component-type attribute. The default mode emits none of it, so production pages carry no such attribute (`-004`).
- **Seed**: a small synthetic dataset generated from table schemas and shipped in `src/`, never read from a database. The bundle's "no table data" bound (`CLI-DESIGN-SYSTEM-BUNDLE-006`) is the backstop `-007` sharpens.
- **Manifest**: every `pages/` file is listed with `role: "page"`. The provider projections of the pages are listed with `role: "adapter"`, like every adapter file.
- **Seed folder (`-032`–`-038`)**: the loader `sovrium seed` reads with (`src/cli/commands/seed/load.ts`, `seed/resolve.ts`), with no database: `--seed` resolves against the current directory, and the node map records the folder relative to the config, never an absolute path. `auth/<list>.yaml` and `system/<name>.yaml` are the export's own; `sovrium seed` itself never reads them. Date tokens resolve against the day of `--now`. A value is drawn as its specimen whenever the field is write-only, the column is a password, or it came from `users.yaml`.
- **States (`-039`–`-043`)**: the node map's page entry holds `boards`, each with its file and the state it was drawn at (`page-node-map.ts`); a board's root carries `data-sovrium-state="<key>=<value>"` on every board but the default one. The import reads all boards of a page as that page.
- **Prototype (`-044`–`-046`, `-048`, `-049`)**: Claude Design adapter only; the specs play the boards through a stand-in for the canvas runtime (`specs/cli/_design-component-host.ts`) that implements the authoring format's holes, handlers, `<sc-if>` and `<sc-for>`, and nothing more, so a board must work within that format.
- **Sections (`-047`)**: derived from the page's access rule and path prefix only; there is no page-level section key (DEC-816).

---

## Coverage Summary

| User Story                        | Title                                 | Spec Count            | Status |
| --------------------------------- | ------------------------------------- | --------------------- | ------ |
| US-CLI-DESIGN-SYSTEM-PAGES-EXPORT | Hand My Pages to a Design Tool, Drawn | 49 + 1 regression     | ✅     |
| **Total**                         |                                       | **49 + 1 regression** |        |
