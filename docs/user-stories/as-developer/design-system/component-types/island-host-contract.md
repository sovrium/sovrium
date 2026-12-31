# Design System — the island host contract

> **Feature Area**: Design System — what every component's rendered element promises, applied to the components that render through an island
> **E2E Spec**: `specs/design-system/component-types/island-host-contract.spec.ts`
> **Source**: `src/presentation/render/elements/component-renderer.tsx` (`addComponentTypeAttribute`), and the island host renderers under `src/presentation/render/registry/` and `src/presentation/render/elements/`

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-ISLAND-HOST-CONTRACT: Island host contract

**As a** schema author, and as the maintainer of a template or a structure report,
**I want to** find every component on a rendered page by its type, and have the class I put on a component land on it,
**so that** a spec, a page reader and a stylesheet address a `select` or a `calendar` exactly as they address a `text` or a `kanban`, and a config can size and place any component without wrapping it in a container.

### Overview

Two promises every rendered component keeps, whichever renderer draws it:

1. **It names its type.** The renderer stamps `data-component-type="<type>"` on the element props of every node; a structure report and every template spec find components by it.
2. **It keeps its author's class.** `props.className` lands on the element the author sees as the component.

Both hold for an island host too, though its renderer writes its own element.

The grid and the Gantt keep their `data-table` / `data-timeline` stamps on purpose — the surface names specs and stylesheet rules address. `dialog`, `alert-dialog` and `drawer` take no class on the host: their class belongs to the popup, which is not in the page until it opens.

The contract is one line: an island host carries `data-component-type="<type>"` and the author's `props.className`, in the served HTML and after it mounts. Exactly one element names the type — zero is the defect, and two would mean a wrapper and the host both claim it.

**The element carrying `data-island` is the element carrying the type** (DEC-211, `-044` … `-048`). A page's structure is read from one attribute: a reader of the page — a spec, a structure report — finds a component by `data-component-type` and never has to know that a marker such as `data-island="record-drawer"` stands in for a `drawer`. An overlay whose surface is portaled out of its host (every `dialog`, `drawer`, `popover`, and the record drawer) is named on its host, closed and open, and its portaled surface is not named a second time.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                               | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-ISLAND-HOST-001          | A `rich-text-editor` host names its type                                                                                                                                | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-002          | A `code-editor` host names its type                                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-003          | A `date-range-picker` host names its type                                                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-004          | A `record-picker` host names its type                                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-005          | A `number-input` host names its type                                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-006          | A `slider` host names its type                                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-007          | A `checkbox` host names its type                                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-008          | A `switch` host names its type                                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-009          | A `radio-group` host names its type                                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-010          | A `date-picker` host names its type                                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-011          | A `select` host names its type                                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-012          | An `accordion` host names its type                                                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-013          | A `dialog` host names its type                                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-014          | An `alert-dialog` host names its type                                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-015          | A `sheet` host names its type                                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-016          | A `popover` host names its type                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-017          | A `tooltip` host names its type                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-018          | A `context-menu` host names its type                                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-019          | A `hover-card` host names its type                                                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-020          | A drop-zone `file-upload` host names its type                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-021          | A page-scoped `search-input` host names its type                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-022          | A `resizable` host names its type                                                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-023          | A `toggle` host names its type                                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-024          | A `toggle-group` host names its type                                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-025          | A `scroll-area` host names its type                                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-026          | A `navigation-menu` host names its type                                                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-027          | A `menubar` host names its type                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-028          | A table-bound grid keeps the class its author declared                                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-029          | A `calendar` keeps the class its author declared                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-030          | A `gallery` keeps the class its author declared                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-031          | A `chart` keeps the class its author declared                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-032          | A `kpi` keeps the class its author declared                                                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-033          | A table-bound `timeline` keeps the class its author declared                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-034          | An `ai-chat` keeps the class its author declared                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION   | Every island host on a settings page is found by its type and keeps its class (regression)                                                                              | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-035          | A `drawer` bound to a table names its type, closed and opened on a record                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-036          | The drawer a grid row expands into (`rowExpand`) names its type                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-037          | A `toggle` alone on a page presses when clicked                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-038          | A `toggle-group` alone on a page selects the item clicked                                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-039          | A `scroll-area` alone on a page mounts its scrolling surface                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-040          | A `navigation-menu` alone on a page opens its submenu when its trigger is clicked                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-041          | A `menubar` alone on a page opens a menu when its title is clicked                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-2 | A record drawer is found by its type, and every control that stands alone on its page works (regression)                                                                | [ ]    |
| APP-DESIGN-SYSTEM-ISLAND-HOST-042          | A `tabs` whose `defaultTab` reads a page query value names its type once mounted (guard)                                                                                | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-043          | Every server-rendered component that writes its own element — `field`, `theme-toggle`, `progress`, `skeleton`, `empty-state`, `marquee`, `time-picker` — names its type | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-3 | A tab set made an address and every self-written component are found by their type (regression)                                                                         | [ ]    |
| APP-DESIGN-SYSTEM-ISLAND-HOST-044          | A `drawer` bound to a table names its type on its island host — in the served HTML, mounted closed, and opened on a record — and no other element names a drawer        | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-045          | The drawer a grid row expands into names its type on its island host, beside the grid host that names `data-table`                                                      | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-046          | A `form` whose action signs a reader in with email and password names its type `form` on its island host, served and mounted                                            | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-047          | A `form` whose action signs a reader in with Google names its type `form` on its island host, served and mounted                                                        | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-048          | The drawer a `sidebar` folds into (`drawer.below`) names its type `sheet` on its island host, inside the sidebar that names `sidebar`                                   | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-4 | A record drawer, a sign-in form and a sidebar fold are each named on their island host (regression)                                                                     | [ ]    |
| APP-DESIGN-SYSTEM-ISLAND-HOST-076          | `type: split-pane` is refused at boot, naming `type: resizable` and saying every key carries over                                                                       | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                 | Spec file                                                          |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| APP-DESIGN-SYSTEM-ISLAND-HOST-001 .. -048, -076 + -REGRESSION … -REGRESSION-4 | `specs/design-system/component-types/island-host-contract.spec.ts` |

### A drawer opened on a record (`-035`, `-036`)

A `drawer` bound to a table is drawn by the `record-drawer` island (`record-bound-drawer.tsx`), the same host a grid's `rowExpand` synthesises in `row-expand-drawer-host.tsx`. Both name `drawer`, the type their author wrote. `-035` pins that the drawer is named exactly once, closed and open; `-044` and `-045` pin WHERE — on the island host (see below).

### Five controls mount on a page of their own (`-037` … `-041`)

`toggle`, `toggle-group`, `scroll-area`, `navigation-menu` and `menubar` are listed in `ISLAND_COMPONENT_TYPES` (`src/presentation/render/registry/island-component-types.ts`), which decides whether a page carries the hydration script, so a page holding one of them and no other island mounts it.

### A tab set made an address, and the self-written components (`-042`, `-043`)

A tab set whose `defaultTab` reads `$query.view` is named once mounted (`-042`). The components that write their own element — `field`, `theme-toggle`, `progress`, `skeleton`, `empty-state`, `marquee`, `time-picker` — carry the stamp too (`-043`), and so do `code` and `qr-code`, pinned in their own families (`APP-PAGES-CONTENT-052`, `APP-PAGES-MEDIA-036`). `search-input` and `file-upload` are unstamped in the served HTML and stamped once mounted.

### The name sits on the island host (`-044` … `-048`)

The record drawer, the sign-in forms (email and Google) and the sidebar's fold are named on the element that carries `data-island`, in the served HTML and once mounted, with an existing catalogued type and never with the marker (`record-drawer`, `auth-form`, `sidebar-drawer`); the fold of the docs layout follows the same rule (`APP-PAGES-MARKDOWN-164`). The other overlays (`-013` … `-019`) name their host and leave the portaled popup unnamed; the record drawer takes the same shape.

`markdown` — the article wrapper of a `markdown` page — is out of this contract: it is neither an island nor a component (the page's `markdown` key renders it), so there is no type for it to name.

**Controls in every spec**: the island mounts (`data-island-ready`), and the thing the reader sees is there — the dialog holding the record, the email box, the Google button, the enabled menu button; `-045` also counts the table grid's host.

### Implementation References

- **The stamp reaches every renderer.** `addComponentTypeAttribute` puts `data-component-type` on `elementProps` before dispatch; a host renderer that writes `data-component-type={elementProps['data-component-type']}` and `className` onto its own element keeps both promises. The kanban host (`island-data-components.tsx`) writes the literal.
- **The record-bound drawer (035, 036)**: `record-bound-drawer.tsx` and `row-expand-drawer-host.tsx` write their host `<div>` with `data-component-type={hostComponentType(elementProps)}` like the other hosts; the synthesised row-expand drawer has no element props of its own and stamps `drawer`.
- **The name on the host (044–048)**: the host `<div>` of `record-bound-drawer.tsx`, `row-expand-drawer-host.tsx`, `auth-form-renderer.tsx`, `oauth-form-renderer.tsx` and `sidebar-drawer.tsx`.
- **Continued**: the other hosts and server renders (`tabs`, `record-field`, a static `file-upload`, `graph`, `dropdown-menu`, a search-mode `command-palette`) are `US-DESIGN-SYSTEM-COMPONENT-TYPES-ISLAND-HOST-NAMES` in `island-host-names.md`.
