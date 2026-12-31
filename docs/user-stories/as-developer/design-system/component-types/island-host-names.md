# Design System — the remaining island host names

> **Feature Area**: Design System — component types
> **Decision**: DEC-211 (the contract), DEC-213 point 4, DEC-215 points 1–2, DEC-223 points 1, 2 and 8 and DEC-244 points 1–3
> **E2E Spec**: `specs/design-system/component-types/island-host-names.spec.ts`

## US-DESIGN-SYSTEM-COMPONENT-TYPES-ISLAND-HOST-NAMES: The remaining island hosts name their type

**As a** developer reading a live page by `data-component-type`
**I want to** have every other island host and server render carry the name of the component it draws, once,
**so that** one attribute reads a whole page, and no component shows up as a marker with no type.

The contract is DEC-211's and its first forty-eight criteria are `US-DESIGN-SYSTEM-COMPONENT-TYPES-ISLAND-HOST-CONTRACT` (`island-host-contract.md`); this story holds the other hosts and server renders.

| Host or render                                              | The name, and where it sits                                                                                                                     | Spec            |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `tabs`                                                      | on the island host, once; nothing inside it names a second tab set                                                                              | `-049`          |
| `record-field`, a plain value, a rich text or an attachment | `record-field` on the element it draws                                                                                                          | `-050`          |
| `record-field` bound to a system detail endpoint            | `record-field` on the island host                                                                                                               | `-051`          |
| `file-upload`, static                                       | `file-upload` on its control                                                                                                                    | `-052`          |
| `graph`                                                     | on the island host; the outer element carries it only when there is no drawing (the empty and unavailable states)                               | `-053`          |
| `dropdown-menu`                                             | on the island host, never on the trigger                                                                                                        | `-054`          |
| the command palette, search mode                            | on its hidden host, as a closed dialog's host does                                                                                              | `-055`          |
| `kpi`, `chart`, `gallery`, calendar, timeline               | on the host, one element once mounted                                                                                                           | `-056`          |
| an open record drawer, dialog or alert dialog               | the host carries `aria-controls` naming the id of its open panel; closed, it carries none                                                       | `-057` … `-060` |
| `sidebar`, inline and rail                                  | on the navigation root (`[data-sidebar-root]`), not the column; a sidebar with no `groups` renders no navigation, and its column keeps the name | `-061`          |
| `sidebar`, folded into a drawer                             | on the navigation: in the drawer body while closed, in the panel once opened, never on the menu button                                          | `-062`          |
| a page header written as a `container`                      | `container` on the `<header>`, at the bar's full size                                                                                           | `-063`          |
| the drawer frame's hydration marker                         | `drawer` on an empty element that draws no box while the fold is closed (DEC-211)                                                               | `-064`          |
| the folded sidebar's bar and its menu button                | `container` on the bar, `button` on the menu button                                                                                             | `-065`          |
| a table cell's badge, avatar and progress bar               | `badge`, `avatar` on the element holding the initials, `progress`                                                                               | `-066`          |
| a kanban card footer's badge and avatar                     | `badge`, `avatar` on the element holding the initials                                                                                           | `-067`          |
| a list row's badge                                          | `badge`                                                                                                                                         | `-068`          |
| a calendar's toolbar buttons                                | `button` on each                                                                                                                                | `-069`          |

A `gallery` card names its parts (`card`, `text`, `qr-code`), and a `tabs` panel names what its inner kit names. An element an author hides with a responsive class of their own keeps its name: a name says what an element IS at every width, and the engine cannot see an author's breakpoint (DEC-244 point 2).

Every name is an existing catalogued type (DEC-211 point 3). DEC-211 point 4 exempts a hook that renders no component; the command palette IS a component, drawn once opened, so its host names it, hidden or not.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                              | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-ISLAND-HOST-049           | A `tabs` names its type on its island host, served and mounted, and no element inside it names a second tab set                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-050           | A `record-field` names its type on the element it draws, for a plain value, a rich-text value and an attachment, once each                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-051           | A `record-field` bound to a system detail endpoint names its type `record-field` on its island host in the served HTML                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-052           | A `file-upload` drawn without an island (no drop zone, no upload action) names its type on its control, once                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-053           | A `graph` names its type on its island host, served and mounted, and the element wrapping the host and its table does not                                                                                              | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-054           | A `dropdown-menu` names its type on its island host, served, mounted and open, and its trigger does not                                                                                                                | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-055           | A `command` in search mode names its type on its hidden island host, served and mounted                                                                                                                                | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-056           | A `kpi`, `chart`, `gallery`, `event-calendar` and timeline are each named by one element once mounted, whichever attribute is read                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-057           | An open record drawer is found from the element that names it: the host points at its open panel, drawn at a real size                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-058           | An open dialog is found from the element that names it: the host points at its open panel through `aria-controls`, and lets go once it closes                                                                          | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-059           | An open alert dialog is found from the element that names it: the host points at its open panel through `aria-controls`, and lets go once it closes                                                                    | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-060           | A record drawer declared inside a dialog points its own host at its own open panel, and the dialog's host keeps pointing at the dialog's, both while the drawer is open and after it closes                            | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-061           | A sidebar is named on its navigation — the element holding its landmarks and nothing the author put beside them — never on the column around it, drawn in full and as a rail                                           | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-062           | A sidebar that folds into a drawer keeps its name on the navigation: in the drawer body while closed, in the drawer once opened, never on the menu button                                                              | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-063           | A page header written as a `container` is named on the bar the reader sees, at the page's width and the bar's full height                                                                                              | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-5  | Every remaining host and server render names its type once (regression)                                                                                                                                                | [ ]    |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-6  | Every data island is named once, and an open drawer is found from its name (regression)                                                                                                                                | [ ]    |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-7  | An open dialog and an open alert dialog are found from their names (regression)                                                                                                                                        | [ ]    |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-8  | A drawer inside a dialog, a sidebar and a page header are each named where the reader finds them (regression)                                                                                                          | [ ]    |
| APP-DESIGN-SYSTEM-ISLAND-HOST-064           | The element a folding sidebar hydrates from is named a `drawer` and draws no box while the fold is closed; the panel it opens is drawn at a real size                                                                  | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-065           | On a phone, the bar a folded sidebar draws is named a `container` and its menu button a `button`, and the navigation it folds keeps its own name                                                                       | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-066           | A table names the badge, the avatar and the progress bar its cells draw, once each, as the page names a `badge` and an `avatar` outside an island                                                                      | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-067           | A kanban card names the badge and the avatar its footer draws, once each, as the page names them outside an island                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-068           | A list names the badge each of its rows draws, as the page names it outside an island                                                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-069           | A calendar names each button of its toolbar a `button`, as the page names a button outside an island                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-9  | A folded sidebar and the parts an island draws are each named once, with the page vocabulary (regression)                                                                                                              | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-070           | A read-only record drawer names each chip of a list field `badge` and its action and close buttons `button`                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-071           | An editable record drawer names each control after the component that draws the same control — a text box `input`, a choice list `select`, a record search `record-picker` — and its Save and close buttons `button`   | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-072           | A form dialog names each field control after the component that draws it — `input`, `select`, `textarea`, `date-picker`, `number-input`, `file-upload`, `checkbox` — and its submit, Cancel and close buttons `button` | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-073           | A form on its own page is served with each field control named after the component that draws it, and its submit named `button`                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-074           | A sign-in form names its email and password boxes `input` and its submit `button`                                                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-075           | A table names the buttons of its row actions `button`, as it names the chips its cells draw                                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-077           | An editable record drawer names the button of a people field `combobox`, a field holding one person or several alike, never `select` nor a name the catalogue does not hold                                            | ⏳     |
| APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-10 | A drawer, a form dialog, a page form, a sign-in form and a row action each name the parts they draw (regression)                                                                                                       | [ ]    |

### Implementation References

- **The sidebar's name** (-061, -062, DEC-223 point 1): when `groups` render, `renderSidebarComponent` (`render/registry/sidebar-component.tsx`) drops the name from the column's props and `renderSidebarGroups` (`render/registry/sidebar-groups.tsx`) writes it on `[data-sidebar-root]`, the one element holding every landmark. The drawer island lifts that node into its `<dialog>` and back (`islands/navigation/sidebar-drawer-controller.ts`), so the name travels with it.
- **The folded bar** (-065, DEC-244 point 2): in the drawer variant the column carries the `container` name, and the trigger `<button>` in `sidebar-drawer.tsx` carries `data-component-type="button"`.
- **The island parts** (-066 to -069, DEC-244 point 3): each part carries the literal the page renderer writes for the same part, one name per part: an avatar chip that pairs a disc with a name names the disc.
- **One element per data island** (-056, DEC-215 point 1): `data-component` sits on the island host beside `data-component-type`; the timeline's host keeps its `data-timeline` spelling (DEC-183).
- **Open panels** (-057 to -060, DEC-215 point 2, DEC-221 point 4): `aria-controls` is set to the open panel's id and removed on close; the host itself stays hidden.
- **Contract**: `docs/user-stories/as-developer/design-system/component-types/island-host-contract.md`
- **E2E Spec**: `specs/design-system/component-types/island-host-names.spec.ts`
