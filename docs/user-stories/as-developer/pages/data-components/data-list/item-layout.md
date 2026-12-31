# Data List — Row Layout

> **Feature Area**: Pages - List Component (row layout)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/list/list-display.ts` (`ListDisplaySchema.itemLayout`, `ListItemTemplateSchema.body`)
> **E2E Specs**: `specs/pages/data-components/data-list/item-layout.spec.ts`

---

## Overview

By default a list row keeps its title, badge and metadata on one line and truncates the title. In a narrow side panel that hides most of the title. `itemLayout: stacked` gives the title the full width, wrapped, with the details on the line below.

---

## US-PAGES-DATA-COMPONENTS-DATA-LIST-ITEM-LAYOUT: Stack a list row

**As a** developer,
**I want to** stack a list row's title above its details,
**so that** a list in a narrow column shows its whole title.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                          | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LIST-ITEM-LAYOUT-001        | A stacked row gives the title the full width, wrapped and uncut, with the metadata on the line below                                                                                                                                                                               | ✅     |
| APP-LIST-ITEM-LAYOUT-002        | An inline row, the default, keeps the title and the metadata on one line and truncates the title                                                                                                                                                                                   | ✅     |
| APP-LIST-ITEM-LAYOUT-003        | A metadata entry carries classes of its own, and the other entries of the row keep the `meta` look                                                                                                                                                                                 | ✅     |
| APP-LIST-ITEM-LAYOUT-REGRESSION | A side-panel list stacks long titles above their metadata, and an undeclared list stays inline                                                                                                                                                                                     | ✅     |
| APP-LIST-ITEM-LAYOUT-004        | Draw a list as shadcn/ui's Item group: one outlined shell, each row an item with its image as media, its title and subtitle as the item's title and description, its badge and metadata as the item's actions, and a separator between rows, beside the names the rows already had | ✅     |
| APP-LIST-ITEM-LAYOUT-005        | Edge the list's shell with the border colour, and paint a row the muted surface while the pointer is over it                                                                                                                                                                       | ✅     |
| APP-LIST-ITEM-LAYOUT-006        | Draw an empty list's message as shadcn/ui's Empty, keeping the empty marker the list already had                                                                                                                                                                                   | ✅     |
| APP-LIST-ITEM-LAYOUT-007        | A list with a body draws each row's rich-text body whole under its title, formatting kept, and a row with an empty body draws none                                                                                                                                                 | ✅     |
| APP-LIST-ITEM-LAYOUT-008        | A long-text body keeps its line breaks                                                                                                                                                                                                                                             | ✅     |
| APP-LIST-ITEM-LAYOUT-009        | A rich-text body is sanitised: its formatting is kept, and no script, event attribute or javascript link survives                                                                                                                                                                  | ✅     |
| APP-LIST-ITEM-LAYOUT-010        | A body field the reader may not read is drawn for no row and her page carries none of its values, while the rest of each row is drawn                                                                                                                                              | ✅     |
| APP-LIST-ITEM-LAYOUT-011        | A list whose body reads a field its table does not declare is refused when the config is read, naming the page                                                                                                                                                                     | ✅     |
| APP-LIST-ITEM-LAYOUT-012        | A body longer than 16,384 characters is drawn as its first words, cut at a space before the 1,000th character with an ellipsis and marked cut, while the records API serves it whole and a shorter body stays whole                                                                | ✅     |
| APP-LIST-ITEM-LAYOUT-013        | The first page's bodies are in the page the server sends, and the list does not fetch its first page again on load                                                                                                                                                                 | ✅     |
| APP-LIST-ITEM-LAYOUT-014        | A heading inside a body is drawn two levels lower, so it never outranks the page's headings                                                                                                                                                                                        | ✅     |

### On the shadcn/ui anatomy

A list is drawn as shadcn/ui's Item group, and each part carries shadcn/ui's `data-slot` beside its own `data-list-*` attribute (`-004`):

- `item-group` on the list's shell — one outlined, rounded box whose rows are clipped to its corners;
- `item` on each row, beside `data-list-item`, in the small size;
- `item-media` holding the row's image, when the template names one;
- `item-content` holding `item-title` (beside `data-list-title`) and `item-description` (the subtitle, beside `data-list-subtitle`);
- `item-actions` holding the badge (`badge`, beside `data-list-badge`) and the metadata entries (beside `data-list-meta`);
- `item-separator` between two rows, never before the first or after the last.

The shell is edged in the border colour, and a row is painted the muted surface while the pointer is over it (`-005`). `itemLayout` keeps its meaning: a stacked row still gives its title the full width with the details below, an inline row still keeps one line (`-001`, `-002`), and a metadata entry still carries its own classes (`-003`).

A list with no row draws its empty message as shadcn/ui's Empty — `empty`, holding the message as its `empty-title` — and the element keeps `data-list-empty` (`-006`). `hideWhenEmpty` still draws nothing at all.

### A row's body, as a feed (DEC-1528)

`itemTemplate.body: '$record.<field>'` draws the field's whole value in each row, under its title and its details (`data-list-body`): a `rich-text` field with its formatting, made safe by the single server sanitiser, a `long-text` field with its line breaks, any other field as its displayed value. It is never cut short, and a row whose value is empty draws none (`-007`, `-008`). No script, event attribute or `javascript:` link survives (`-009`). A reader who may not read the field gets no body on any row and her page carries none of its values (`-010`). A body naming a field the table does not declare is refused when the config is read: `Page "<page>": a list's body reads "<field>", which table "<table>" does not declare` (`-011`).

### A row's body: bound, first page and headings

A body is drawn whole up to 16,384 characters of its cleaned value (its HTML for `rich-text`, its text for `long-text`). A longer one is drawn as its text, tags removed, cut at the last space before the 1,000th character and followed by `…`, with `data-list-body-truncated="true"`; the whole value is reached by opening the record (the list's `onRowClick`) or through the records API, which serves it whole (`-012`). The first page's bodies are drawn by the server, so nothing moves when the list mounts, and the list does not read its first page a second time (`-013`). A heading in a body is drawn two levels lower, `h1` as `h3` down to `h6` (`-014`). A body is a record's rich text: its links carry `rel="noopener noreferrer nofollow"` and it carries no `class` and no `id` (`APP-TABLES-FIELD-TYPES-RICH-TEXT-008`, `-009`). An image in it loads from the address its writer gave.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/list/list-display.ts` (`ListDisplaySchema.itemLayout`)
- **Island**: `src/presentation/islands/list/`
