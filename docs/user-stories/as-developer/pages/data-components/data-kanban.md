# Data Kanban Board

> **Feature Area**: Pages - Kanban Board Component
> **Schema**: `src/domain/models/app/pages/components/index.ts#kanban`
> **E2E Specs**: `specs/pages/data-components/data-kanban.spec.ts`

---

## Overview

Sovrium pages can include Kanban board components that bind to table data and group records into columns based on a select/status field. Each column represents a field value, and records appear as cards with configurable templates. Cards can be dragged between columns to update the grouping field value, providing a visual workflow management experience. The Kanban board is a page section component (`type: 'kanban'`) that composes existing schemas (DataSource, Action) with Kanban-specific configuration for grouping, card templates, and drag-and-drop behavior.

**Competitive context**: Airtable's Kanban view, Notion's Board view, and Baserow's Kanban view all provide drag-and-drop card boards grouped by a single-select field. Sovrium's approach is configuration-driven, requiring no custom code to define card layout, grouping, or drag behavior.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN: Data Kanban Board

**As a** developer,
**I want to** configure a Kanban board component on a page with grouping, card templates, and drag-and-drop,
**so that** I can offer users a visual workflow management board without writing any code.

### Configuration

```yaml
pages:
  - id: task-board
    name: task-board
    path: /tasks
    components:
      - type: kanban
        dataSource:
          table: tasks
          filter:
            - field: archived
              operator: eq
              value: false
        kanbanGroupBy:
          field: status
        emptyColumnMessage: No tasks in this column
        card:
          children:
            - type: single-line-text
              element: h2
              props:
                className: text-sm font-medium
              content: '$record.title'
            - type: single-line-text
              element: p
              props:
                className: text-xs text-gray-500
              content: '$record.description'
          onClick:
            type: navigate
            path: /tasks/$record.id
            onSuccess:
              toast:
                message: Navigating to task details
                variant: info
            onError:
              toast:
                message: Navigation failed
                variant: error
          coverImage: '$record.thumbnail'
          colorField: priority
          footer:
            - field: due_date
              format: relative-date
            - field: assignee
              format: avatar
            - field: priority
              format: badge
        drag:
          enabled: true
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                              | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-KANBAN-001                     | `type: 'kanban'` is a valid component type in page components                                                                                                                                                                                          | ✅     |
| APP-PAGES-KANBAN-002                     | `dataSource.table` binds the board to a table                                                                                                                                                                                                          | ✅     |
| APP-PAGES-KANBAN-003                     | `groupBy.field` creates columns from the distinct values of a field                                                                                                                                                                                    | ✅     |
| APP-PAGES-KANBAN-004                     | Column headers display the field value and record count                                                                                                                                                                                                | ✅     |
| APP-PAGES-KANBAN-005                     | `emptyColumnMessage` is displayed when a column has no records                                                                                                                                                                                         | ✅     |
| APP-PAGES-KANBAN-006                     | Dragging a card between columns updates the `groupBy` field value                                                                                                                                                                                      | ✅     |
| APP-PAGES-KANBAN-007                     | Dragging within a column reorders records visually                                                                                                                                                                                                     | ✅     |
| APP-PAGES-KANBAN-008                     | Optimistic UI: card appears in target column instantly before persistence                                                                                                                                                                              | ✅     |
| APP-PAGES-KANBAN-009                     | A drop saves the card to the board table with no persist action, and a `drag.persistAction` is refused at load                                                                                                                                         | ✅     |
| APP-PAGES-KANBAN-010                     | Drag is disabled when user has no write permission on the `groupBy` field                                                                                                                                                                              | ✅     |
| APP-PAGES-KANBAN-011                     | `card.children` supports component children with `$record.*` variables                                                                                                                                                                                 | ✅     |
| APP-PAGES-KANBAN-012                     | `card.onClick` triggers a navigation or modal action                                                                                                                                                                                                   | ✅     |
| APP-PAGES-KANBAN-013                     | `card.coverImage` renders an image from an image/attachment field                                                                                                                                                                                      | ✅     |
| APP-PAGES-KANBAN-014                     | `card.footer` renders metadata fields (date, assignee, priority)                                                                                                                                                                                       | ✅     |
| APP-PAGES-KANBAN-015                     | `card.colorField` maps field values to card background color                                                                                                                                                                                           | ✅     |
| APP-PAGES-KANBAN-016                     | A card cannot be moved between columns when drag is disabled                                                                                                                                                                                           | ✅     |
| APP-PAGES-KANBAN-017                     | A card child's `$record.<relationship>` prints the related record's `displayField` label, while the card's `onClick` path keeps the record id                                                                                                          | ✅     |
| APP-PAGES-KANBAN-018                     | A card footer item on a relationship prints its `displayField` label, and a relationship declaring no `displayField` keeps printing its id                                                                                                             | ✅     |
| APP-PAGES-KANBAN-019                     | A `relative-date` footer item reads in the page's language: a French page prints « dans 3 j », not "in 3 days"                                                                                                                                         | ✅     |
| APP-PAGES-KANBAN-020                     | A `currency` footer item formats the amount with the column's own `currency` and `precision`                                                                                                                                                           | ✅     |
| APP-PAGES-KANBAN-021                     | A column named in `groupBy.collapsed` renders folded: its heading and record count show, its cards do not                                                                                                                                              | ✅     |
| APP-PAGES-KANBAN-022                     | A folded column expands on click and shows its cards                                                                                                                                                                                                   | ✅     |
| APP-PAGES-KANBAN-023                     | A `short-date` footer item reads in the page's language: a French page names the month in French, day first                                                                                                                                            | ✅     |
| APP-PAGES-KANBAN-REGRESSION              | User can complete full Kanban board workflow end-to-end                                                                                                                                                                                                | ✅     |
| APP-PAGES-KANBAN-CARD-REGRESSION         | A deals board prints related names, French relative dates, a currency footer and a folded column in one workflow                                                                                                                                       | [ ]    |
| APP-PAGES-KANBAN-026                     | On a French page a `currency` footer reads in French; a column that declares its `thousandsSeparator` keeps that grouping, with the symbol where French puts it (`12,500.00 €`)                                                                        | ✅     |
| APP-PAGES-KANBAN-REGRESSION-4            | A French invoices board reads its amounts in French, except where a column declares its separator                                                                                                                                                      | ✅     |
| APP-PAGES-KANBAN-024                     | The class an author puts on a board lands on its host                                                                                                                                                                                                  | ✅     |
| APP-PAGES-KANBAN-025                     | An `avatar` footer chip on a `user` field shows the account name and its initials, not the user id                                                                                                                                                     | ✅     |
| APP-PAGES-KANBAN-REGRESSION-3            | A reader scans a pipeline board sized by its author and signed by its owners                                                                                                                                                                           | [ ]    |
| APP-PAGES-KANBAN-027                     | A `format: badge` footer on a coloured option paints the colour the grid cell paints for the same value, and an option without a colour stays the same neutral chip                                                                                    | ✅     |
| APP-PAGES-KANBAN-028                     | A `qr-code` in a card's `children` encodes that card's record value, one symbol per card, named by its type                                                                                                                                            | ✅     |
| APP-PAGES-KANBAN-029                     | A data component placed in a card's `children` is refused at boot, naming `card.children` and the component type                                                                                                                                       | ✅     |
| APP-PAGES-KANBAN-REGRESSION-5            | A reader scans an asset board whose cards carry coloured stages and scannable tags                                                                                                                                                                     | [ ]    |
| APP-PAGES-KANBAN-030                     | A `qr-code` in a card draws at its declared `size`, encodes at its declared `ecc` and carries its `props.className`, as a `qr-code` on the page does                                                                                                   | ✅     |
| APP-PAGES-KANBAN-REGRESSION-6            | A reader prints asset labels whose card QR codes are sized and encoded as declared                                                                                                                                                                     | [ ]    |
| APP-PAGES-KANBAN-031                     | A card with `onClick: { action: openSheet, component }` opens that card's record in the named drawer and writes `?record=<id>` into the address, as a grid row click does; the drawer is closed until a card is clicked                                | ✅     |
| APP-PAGES-KANBAN-032                     | A card `navigate` path in a board placed by component reference reads `$param.*` from the page address and `$record.*` from the card                                                                                                                   | ✅     |
| APP-PAGES-KANBAN-REGRESSION-7            | A reader opens a membership from its card, in a drawer or on the page its address names                                                                                                                                                                | ✅     |
| APP-PAGES-KANBAN-033                     | A card's `openSheet` names the board's table, so a drawer holding update forms for several tables binds the card's record only to the form editing that table                                                                                          | ✅     |
| APP-PAGES-KANBAN-REGRESSION-8            | An admin opens a contact from its card and a note form in the same drawer never inherits the contact id                                                                                                                                                | ✅     |
| APP-PAGES-KANBAN-034                     | A card `navigate` path whose record value points off-site (`//host/…`, `https://host/…`) or at a script (`javascript:…`) does not navigate, while a path on this site does                                                                             | ✅     |
| APP-PAGES-KANBAN-REGRESSION-9            | A reader clicks through a resources board and only ever lands on this site                                                                                                                                                                             | ✅     |
| APP-PAGES-KANBAN-035                     | A card cover filled from a record value is drawn only when it is a web address (`http(s)`, without credentials) or a path on this site; a script, an inline document, a scheme-less address on another site or a path escaping the site draws no cover | ✅     |
| APP-PAGES-KANBAN-036                     | An image child of a card follows the same rule: only a web address without credentials or a path on this site is drawn                                                                                                                                 | ✅     |
| APP-PAGES-KANBAN-REGRESSION-10           | A reader scans a press-kit board and only ever sees images from addresses a page may load                                                                                                                                                              | ✅     |
| APP-PAGES-KANBAN-037                     | A card `coverImage` naming an attachment field shows the file that field holds, never the text `[object Object]`, as a gallery card's cover does                                                                                                       | ✅     |
| APP-PAGES-KANBAN-038                     | An `image` child whose `src` names an attachment field shows the file that field holds                                                                                                                                                                 | ✅     |
| APP-PAGES-KANBAN-039                     | A card `coverImage` naming a field that holds several files shows the first of them                                                                                                                                                                    | ✅     |
| APP-PAGES-KANBAN-REGRESSION-11           | A reader scans a listings board whose cards show the photos stored on each home                                                                                                                                                                        | [x]    |
| APP-PAGES-KANBAN-041                     | A card `coverImage` naming an attachment field whose file is not an image (a PDF, a Word document) gives the card no cover and no broken image, as an empty attachment does; a card whose file is an image shows it                                    | ✅     |
| APP-PAGES-KANBAN-042                     | An `image` child whose `src` names an attachment field holding a file that is not an image draws no image; a card whose file is an image shows it                                                                                                      | ✅     |
| APP-PAGES-KANBAN-043                     | A card `coverImage` naming a field that holds several files shows the first image among them, passing over any file before it that is not an image, and no cover when none is an image                                                                 | ✅     |
| APP-PAGES-KANBAN-REGRESSION-12           | A reader scans a listings board whose cards picture only the files that are images                                                                                                                                                                     | [x]    |
| APP-PAGES-KANBAN-040                     | A badge is drawn at 20 px (written as a `badge` component and drawn as a card footer chip alike), and the card around it on a whole number of pixels                                                                                                   | ✅     |
| APP-PAGES-KANBAN-REGRESSION-13           | A reader scans a board drawn on whole pixels                                                                                                                                                                                                           | ✅     |
| APP-PAGES-KANBAN-044                     | A `short-date` footer chip of the current year shows the day and the month only, in the page language, and one of another year keeps its year                                                                                                          | ✅     |
| APP-PAGES-KANBAN-REGRESSION-14           | A reader reads the close dates of this year without their year                                                                                                                                                                                         | [ ]    |
| APP-PAGES-KANBAN-045                     | A board over a table the visitor may not read ships none of its group options                                                                                                                                                                          | ✅     |
| APP-PAGES-KANBAN-046                     | A board over a readable table carries neither the name nor the options of a field its reader may not read, whether it colours its cards or lays out its columns by it                                                                                  | ✅     |
| APP-PAGES-KANBAN-061                     | Each column's badge shows how many records of that column the reader may read, counted by the database under her permissions and row rules, never the cards loaded: a board holding more records than it first shows still reads true                  | ✅     |
| APP-PAGES-KANBAN-HIDDEN-FIELD-REGRESSION | A member reads a deal board that names no field she may not read                                                                                                                                                                                       | [ ]    |
| APP-PAGES-KANBAN-REGRESSION-15           | A board ships nothing of a table its visitor may not read                                                                                                                                                                                              | ✅     |

### A column counts every record its reader may read (`-061`, DEC-1761)

A board draws the first cards of each column, the engine picking how many, but its badge counts the column: the number of records of that column the reader may read, counted by the server under her table, field and row rules, never the cards the browser holds. The source is the grouped read the grid uses (one count per group). When a column's count is shown at all, and how many columns a board draws, is `US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COUNTS-AND-COLUMNS` (`data-kanban/counts-and-columns.md`).

### A card child honours its record gate

A `visibility.record` gate on a `card.children` entry — drawing the child only on the cards whose record matches — is its own story, `US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CARD-VISIBILITY` in `data-kanban/card-visibility.md`.

### The board's own search box

A board's `search` box — the key every data-bound component declares — is its own story, `US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SEARCH` in `data-kanban/search.md`, for the same reason as the anatomy below.

### On the shadcn/ui anatomy

The board's drawing in shadcn/ui's vocabulary — its named parts, the card surface and the drag states — is its own story, `US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SHADCN-ANATOMY` in `data-kanban/shadcn-anatomy.md`, so this one stays under fifty criteria.

### A card image naming an attachment field shows its file (`-037` … `-039`)

A board card follows the gallery's rule (`APP-PAGES-GALLERY-021`): a `$record.<field>` naming an attachment draws the address the file is read at, and for a field holding several files, the first one that is an image. An `image` child reading the same field does the same. Any other value keeps the text rule of `-035` / `-036`. Pointer: `resolveCoverImage` in `src/presentation/islands/kanban/card-resolvers.ts` and the `image` renderer in `card-template.ts`, next to the gallery's `attachmentCoverUrl` in `src/presentation/islands/gallery/gallery-card.tsx`.

### A file that is not an image gives no image (`-041` … `-043`)

A card draws a picture only from an image file; a file of any other type gives no image at all, exactly as an empty attachment does — the card keeps its title and its other children (DEC-231). For a field holding several files the cover is the first image among them, passing over the files before it that are not images, and none when none is an image; The `image` child follows the same rule, and the gallery card with it (`APP-PAGES-GALLERY-029`, `-030`). An attachment is an image when the type recorded with it (`mimeType`, stored by `storeMetadata: true`) is an `image/*` type; with no recorded type, when its stored file name ends in an image extension. Any other file — a PDF, a Word document, an archive — is not a picture.

### A card click opens the record where the author said (`-031`, `-032`)

`card.onClick` takes the two verbs a grid row and a list item take, and no others (the card-click schema a gallery card shares since `APP-PAGES-GALLERY-024`): `navigate` (a path with `$record.*` and `$param.*`) and `openSheet` (the named sheet, opened on the card's record, with `?record=<id>` in the address). Anything else is refused at decode. Richer behaviour belongs on the drawer's footer actions. The drawer a card opens is a target of the cards and is closed until one is clicked, exactly as a drawer a grid row opens.

`-032` covers a board declared in `app.components` and placed by `$ref` on a `/groups/:id` page: the page's `$param` pass walks every string after references are expanded.

### A mouse click on a draggable card opens it

A mouse click on a card of a board that drags is its own story, `US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CLICK-WHILE-DRAGGABLE` in `data-kanban/click-while-draggable.md` (`APP-PAGES-KANBAN-055`), so this one stays under fifty criteria.

### A card click binds its record only to its own table (`-033`)

The card names its board's table, as a grid or list row click does, and the drawer binds the record only to that table's form. Pointer: `resolveCardActivation` in `src/presentation/islands/kanban/card-resolvers.ts`, next to `list-row-click.ts`.

### A card click stays on this site (`-034`)

A card's navigate path is filled with the card's `$record.*` values, which whoever can write the row chooses. The filled path is held to the rule a list item click follows: a path on this site, normalised by the URL parser; anything else does not navigate and the reader stays on the board. The gallery card and the calendar event take the same rule (`APP-PAGES-GALLERY-023`, `APP-PAGES-CALENDAR-029`). Pointer: one card-navigation helper over `toSafeRedirectPath` (`src/domain/kernel/url/redirect-safety.ts`), shared by the kanban, calendar and gallery islands.

### A card QR reads its own options (-030)

A card QR — on a board's or a gallery's card, drawn by the same card component — takes the options a page QR takes, with the same meaning: `size` is the symbol's pixel size, `ecc` its error-correction level, and the class lands on the element that carries its `data-component-type`.

### A board keeps its author class and names its owners (-024, -025)

**The author class (`-024`).** `props.className` on a `kanban` reaches the board; the island host contract in `docs/user-stories/as-developer/design-system/component-types/island-host-contract.md` pins every data island.

**Owners by name (`-025`).** A footer chip on a `user` field reads the same label the grid cell reads — the account's display name, its email when it has none — and the stored id stays what the card's actions and links use (DEC-175).

### Card labels, relative dates, currency footer and folded columns

Four rules, one promise: **a card reads the way the grid reads**.

**Relationship labels — text sites only.** A relationship column stores the related row's key, and the records API resolves the declared `displayField` alongside it. The rule:

- In a **text** substitution site — a `card.children` `content`, a `card.footer` item, a list or gallery text slot — a relationship field that declares `displayField` prints the related record's label.
- In an **address** site — an action's `path`, a `url`, a `navigate` target, an `href` — the same `$record.<field>` keeps printing the **id**. A link built from a label would 404, and a label is not unique.
- A relationship that declares **no** `displayField` keeps printing its id everywhere. The engine never invents a label the author did not ask for.

**Relative dates in the reader's language.** `format: relative-date` follows the page's `meta.lang`, through the platform's locale-aware relative-time formatter — the one a grid column's `relative-time` format uses — so a French page reads « dans 3 j » and « il y a 2 j ».

**Short dates in the reader's language (`-023`).** `format: short-date` follows the page's language like every other date a page prints: « 18 mars 2026 » on a French page. Language only; the calendar day an instant falls on is the page's timezone, a separate concern.

**Currency footer.** `card.footer[].format: currency` formats a number. The amount is formatted with the bound column's own `currency` and `precision` — a `currency` field declaring `currency: EUR, precision: 2` prints `€48,500.00` on an English page — exactly as the grid's `format: currency` cell does. When the column declares no `thousandsSeparator`, the amount is written in the page language, so the same field reads `48 500,00 €` on a French page; a column that declares its separator keeps that grouping on every page, while a non-English page still places the symbol unless the column also declares `symbolPosition` — `12,500.00 €` on a French page for a column declaring `thousandsSeparator: comma`. That is the grid's rule too (`APP-PAGES-DATATABLE-086`), and the one rule every surface that prints money follows (DEC-182).

**Folded columns.** `kanbanGroupBy.collapsed` — written `kanbanGroupBy: { field: stage, collapsed: [Won] }` — lists the option values whose columns render folded on first load — the column counterpart of `swimlanes.collapsed`. A folded column keeps its heading and its record count, hides its cards, and carries a disclosure control (`aria-expanded`) that expands it on click. Folding is always reversible, so there is no `collapsible` flag that could contradict it.

```yaml
components:
  - type: kanban
    dataSource: { table: deals }
    kanbanGroupBy:
      field: stage
      collapsed: [Won]
    card:
      children:
        - type: text
          element: h3
          content: '$record.title'
        - type: text
          element: p
          content: '$record.company' # → the company's name, not its id
      onClick:
        type: navigate
        path: /companies/$record.company # → the company's id
      footer:
        - field: amount
          format: currency # → €48,500.00
        - field: close_date
          format: relative-date # → « dans 3 j » on a French page
```

**Option descriptions**:

| Option                              | `description`                                                                                                                            |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `kanbanGroupBy.collapsed`           | Column values that render folded on first load; a folded column keeps its heading and record count, and the reader can expand it         |
| `kanbanGroupBy.collapsed[]`         | One column value, as the grouping field spells it                                                                                        |
| `card.footer[].format` (`currency`) | How to format the field value in the footer — `currency` formats a number with the bound column's own currency, precision and separators |

### A card draws what the grid draws, and holds record components (`-027` … `-029`)

A badge is one rendering whatever the surface (DEC-184). A card slot holds record components — text, `badge`, `avatar`, `qr-code`, `image` — each bound to the card's record; a data component (anything carrying a `dataSource`) has no place in a card and is refused at boot (DEC-185).

### A card badge reads the option label

A card badge reading the option's `label` is its own story, `US-PAGES-DATA-COMPONENTS-DATA-KANBAN-BADGE-OPTION-LABEL` in `data-kanban/badge-option-label.md` (`APP-PAGES-KANBAN-056`), for the same reason.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` → `KanbanGroupBySchema`, `KanbanCardSchema`, `KanbanDragSchema`

---

## Comprehensive YAML Example: Nested Children Components

This example demonstrates a dashboard page with nested `children` sections containing kanban, calendar, form, and list sub-components. The form places a top-level `forms[]` entry (`new-task`) with `formRef`. This covers the full spectrum of composable section types within a parent layout.

```yaml
pages:
  - id: project-dashboard
    name: project-dashboard
    path: /projects/:id
    components:
      - type: container
        children:
          # Kanban sub-component with full configuration
          - type: kanban
            dataSource:
              table: tasks
            kanbanGroupBy:
              field: status
            card:
              children:
                - type: text
                  props:
                    className: text-sm font-medium
                  content: '$record.title'
              onClick:
                type: navigate
                path: /tasks/$record.id
                onSuccess:
                  toast:
                    message: Opened task
                    variant: info
                onError:
                  toast:
                    message: Could not open task
                    variant: error
              footer:
                - field: dueDate
                  format: relative-date
                - field: assignee
                  format: avatar
            drag:
              enabled: true

          # Calendar sub-component with event and interaction config
          - type: event-calendar
            dataSource:
              table: events
            dateField: startDate
            labelField: title
            calendarEvent:
              onEventClick:
                type: navigate
                path: /events/$record.id
                onSuccess:
                  toast:
                    message: Event opened
                    variant: info
                onError:
                  toast:
                    message: Failed to open event
                    variant: error
            calendarInteraction:
              onDateClick:
                type: crud
                operation: create
                table: events
                onSuccess:
                  toast:
                    message: Event created
                    variant: success
                onError:
                  toast:
                    message: Creation failed
                    variant: error

          # Form sub-component with fields, visibleWhen, and fieldGroups
          # Adding a task: a top-level `forms[]` entry placed with formRef
          - type: form
            formRef: new-task
            inlinePrefill:
              prefill: { project: $parent.id }
              lockPrefill: true

          # List sub-component with itemTemplate and metadata
          - type: list
            dataSource:
              table: tasks
              mode: search
              searchFields: [title]
            listDisplay:
              itemTemplate:
                title: '$record.title'
                subtitle: '$record.description'
                metadata:
                  - field: dueDate
                    format: relative-date
                  - field: priority
                    format: badge
              emptyMessage: No tasks found
```

---

## Coverage Summary

| User Story                           | Title             | Spec Count | Status |
| ------------------------------------ | ----------------- | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-DATA-KANBAN | Data Kanban Board | 47         | ✅     |
| **Total**                            |                   | **47**     |        |
