# `sovrium design-system --format bundle --pages` — page adapters

> **Feature Area**: CLI — the bundle's pages, projected into the file each design tool opens, and read back
> **Schema**: `src/domain/models/api/admin/design-system/adapter-figma-pages.ts` (the Figma page document), with the design tree and node map of `US-CLI-DESIGN-SYSTEM-PAGES-EXPORT`
> **E2E Specs**: `specs/cli/design-system-pages-adapters.spec.ts`
> **Decision**: ADR-022 amendment A13 (pages cross the same file boundary), DEC-716 (node identity, the interchange contracts and the share boundary)
> **Contracts**: `scripts/baselines/design-system-adapters/<provider>/<version>/` — the canvas project, the Penpot file and the Figma plugin API, pinned

---

## Overview

The bundle's `pages/` tree (`US-CLI-DESIGN-SYSTEM-PAGES-EXPORT`) is Sovrium's own format. No design tool opens it. Each tool opens something narrower, and the bundle carries one page adapter per tool beside its token adapter (`US-CLI-DESIGN-SYSTEM-ADAPTERS`):

| Tool              | Page adapter                                                                                                    | How it gets into the tool                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Claude Design** | `adapters/claude-design/canvas/`: a canvas project, `canvas.json` (version 3) and one `.dc.html` board per page | opened as a canvas project, beside the design-system project it names         |
| **Penpot**        | `adapters/penpot/<app>.penpot`: Penpot's own open file, one Penpot page per exported page                       | imported as a file                                                            |
| **Figma**         | `adapters/figma/pages/<name>.figma.json`: a page document the Sovrium Figma plugin builds frames from           | run the plugin, pick the file; the plugin writes the edited result back to it |

Three tools only. Style Dictionary and Tokens Studio read tokens and draw nothing, so they get no page adapter.

### An adapter is a projection of the design tree

Every layer a page adapter draws comes from the bundle's `pages/<name>.tree.json`, never from the config directly, so the adapter and the tree cannot describe two different pages. Each layer carries its node's path id, the way the tool keeps such data: a `data-sovrium-id` attribute on a canvas board element, Penpot plugin data on a shape, Figma plugin data on a frame (`-001`, `-003`, `-004`).

**And nothing else from the config.** No adapter file carries a binding expression, a data source, a visibility rule, a translation key, an interaction, a page path or a page meta (`-005`), with one exception (DEC-817): a Claude Design board carries a node's binding, visibility rule, data source and form reference in its `data-sovrium-*` attributes, so an agent iterating in the canvas can change what a page does (`US-CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP`). The Figma and Penpot files carry none. Those stay in the node map, which no tool reads. A designer cannot change what the drawing does not hold, and the Figma plugin has no panel for any of it. That is ADR-022 A13's condition that the plugin "edits nothing Sovrium-specific", made a property of the file.

### What each adapter must get right

- **Claude Design** (`-001`, `-002`): a canvas project: `canvas.json` at version `3` with one entry per page under `pages` and one board per page under `boards`, each board a `.dc.html` file whose drawn elements keep their `data-sovrium-id`. The project names the design-system project it was drawn with, so the kit's tokens are the board's. Each board is offline, like every kit page: no network font, no CDN script.
- **Links on a board** (`-007`): a board link leads nowhere, so the board stays offline: `href="#"`, or the link's own `#fragment`. A target inside the app, an address starting with one `/` or a `?query` on the same page, is kept as written in `data-sovrium-href`, and the name of the page that address draws in `data-sovrium-page`, so a prototype's boards can be wired to each other by link. A target outside the app (any scheme, or `//host`) leaves no trace: no network address reaches a board. The page import never reads either attribute.
- **Penpot** (`-003`): a `.penpot` file holding one Penpot page per exported page, a frame per node tagged with the node's id and type, and a flex layout on each container frame, gap and padding in px.
- **Figma** (`-004`): one board at the base width and one per breakpoint the page's layout uses, auto-layout already computed in px (`gap-4` is `itemSpacing: 16`), and each spacing bound to the Figma variable of the same token, by the name the Figma token files give it.
- **Read back** (`-002`, `-006`): each adapter has a parse half the page import uses, and the format is detected from the input's shape: a canvas `canvas.json`, a `.penpot` file, a Figma page document. An input matching none is refused naming the three; `--from` settles an input that could be read two ways.

### Inspiration

- **Penpot's open file format** is a documented archive a CLI can write without the application, which is why Penpot needs no plugin here.
- **Figma's plugin data** (`setPluginData`) is the sanctioned place for a plugin to tag a node it created, invisible to the designer and kept through edits.
- **Claude Design's canvas projects** are plain files, boards as HTML.

---

## US-CLI-DESIGN-SYSTEM-PAGES-ADAPTERS: Open My Pages in the Design Tool My Designer Uses

**As a** developer whose designer works in Claude Design, Penpot or Figma,
**I want to** find my pages inside the bundle in the file their tool opens, and have that tool's edited file read back,
**so that** the designer works on the real page in their own tool, and the round trip needs no conversion by hand.

### Configuration

```bash
sovrium design-system app.yaml --format bundle --pages --output design-system

# Then, per tool:
#   Claude Design  open design-system/adapters/claude-design/canvas/ as a canvas project
#   Penpot         import design-system/adapters/penpot/<app>.penpot
#   Figma          run the Sovrium plugin on design-system/adapters/figma/pages/<name>.figma.json

# And back:
sovrium design-system import design-system/adapters/penpot/harbour-desk.penpot --pages --config app.yaml
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                    | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-001        | The Claude Design canvas project holds one board per page beside a version 3 canvas index naming the design-system project, each board offline and stamped with node ids                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-002        | An edited Claude Design board is read back, a reordered pair of nodes being a move                                                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-003        | The Penpot file holds one page per exported page, a frame per node tagged with its node id and type, and flex layout on containers                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-004        | The Figma page document holds one board per breakpoint, auto-layout computed in px, and variables bound by name to the Figma token files                                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-005        | No adapter page file carries a binding expression, a visibility rule, a data source, a translation key or a page path, save a board link's in-app target and the rules a canvas board carries in its data-sovrium attributes | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-006        | Each page format is detected without --from, an input matching none is refused naming the three, and --from settles an ambiguous one                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-007        | A Claude Design board link leads nowhere but names its target inside the app, by address and by page, and never an outside address                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-REGRESSION | A developer exports the pages and finds each design tool file ready to open and to read back                                                                                                                                 | ✅     |

### Implementation References

- **Builders**: one pure `toProvider` and `fromProvider` pair per tool, under a `pages/` folder beside the token adapters, each reading the design tree and never the `App`.
- **Claude Design boards**: `src/domain/models/app/design/adapters/pages/claude-design-canvas-export.ts` stamps the boards.
- **Pinned contracts**: the canvas project (version 3), the `.penpot` archive and the Figma plugin API are pinned under the adapter contracts folder. Where a spec here names a field of one of those formats it says so, and it follows the pinned fixture when the fixture and the spec disagree.
- **Manifest**: every page adapter file is listed with `role: "adapter"`. The Claude Design and Figma page adapters live inside their existing provider folders; Penpot, whose tokens ride the Tokens Studio adapter, gets its own `adapters/penpot/` folder, so a bundle exported with `--pages` names `penpot` in the manifest's `adapters` list. A bundle exported without `--pages` names the token adapters only.

---

## Coverage Summary

| User Story                          | Title                                             | Spec Count           | Status |
| ----------------------------------- | ------------------------------------------------- | -------------------- | ------ |
| US-CLI-DESIGN-SYSTEM-PAGES-ADAPTERS | Open My Pages in the Design Tool My Designer Uses | 7 + 1 regression     | ✅     |
| **Total**                           |                                                   | **7 + 1 regression** |        |
