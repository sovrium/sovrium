# Record Detail View Pattern

> **Feature Area**: Pages - Record Detail View (Composition Pattern)
> **E2E Specs**: `specs/pages/data-components/record-detail-view/`

---

## Overview

The record detail view in Sovrium is NOT a new primitive component. It is a **composition pattern** that assembles existing components --- collection pages, tabs, a table-bound `form`, comments, table --- into a dedicated per-record view. A single page definition with `collection` produces one route per record, and the `$record.*` variables feed data into forms, headers, related record tables, and activity logs.

**Competitive Context**:

- **Airtable**: Expand record opens a modal with fields, comments, and activity --- tightly coupled to their grid view
- **Notion**: Each database row IS a page with properties, content blocks, comments, and backlinks --- but requires Notion hosting
- **Retool**: Detail views are custom-built per app using drag-and-drop components --- flexible but requires manual wiring
- **Baserow**: Row expand shows a modal form with field values --- no tabs, no related records, no activity log
- **NocoDB**: Expand row shows a form-style editor in a drawer --- minimal composition options

**Sovrium Approach**: Record detail views are composed from existing building blocks in pure configuration. A collection page with `slugField: id` generates per-record routes. Tabs organize content (details form, comments, history, related records). The `$record.*` variable flows through all children. No new component types are needed --- just the pattern of combining `collection` + `tabs` + a table-bound `form` + `table` + `comments`. (A `form` is table-bound when it declares a `dataSource`.)

---

## US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-001: Record Detail Page Pattern

**As a** developer,
**I want to** compose a record detail page from existing components (form, tabs, comments, table for related records, table for history),
**so that** each record has its own dedicated view built entirely from configuration.

### Configuration

```yaml
tables:
  - name: contacts
    fields:
      - name: name
        type: single-line-text
      - name: email
        type: email
      - name: status
        type: single-select
        options:
          - active
          - inactive
          - lead
      - name: company
        type: single-line-text
      - name: phone
        type: single-line-text
      - name: notes
        type: rich-text
    permissions:
      read:
        - admin
        - member
      create:
        - admin
      update:
        - admin
      delete:
        - admin

  - name: activity_logs
    fields:
      - name: recordId
        type: integer
      - name: action
        type: single-line-text
      - name: description
        type: single-line-text
      - name: createdAt
        type: datetime
      - name: user
        type: single-line-text

  - name: deals
    fields:
      - name: title
        type: single-line-text
      - name: contactId
        type: integer
      - name: amount
        type: integer
      - name: stage
        type: single-select
        options:
          - prospecting
          - negotiation
          - closed-won
          - closed-lost

pages:
  - id: contact-detail
    name: contact-detail
    path: /contacts/:id
    collection:
      table: contacts
      slugField: id
    meta:
      title: '$record.name - Contacts'
      description: 'Contact detail for $record.name'
    components:
      - type: container
        props:
          className: max-w-4xl mx-auto px-4 py-8
        children:
          - type: text
            content: '$record.name'
          - type: badge
            content: '$record.status'
      - type: tabs
        # `panels[i]` names the tab that shows `children[i]`.
        panels:
          - id: details
            label: Details
          - id: deals
            label: Deals
          - id: history
            label: History
        children:
          - type: form
            dataSource:
              table: contacts
              mode: single
              param: id
          - type: table
            dataSource:
              table: deals
              filter:
                - field: contactId
                  operator: eq
                  value: '$record.id'
              sort:
                - field: amount
                  direction: desc
            columns:
              - field: title
                label: Deal
              - field: amount
                label: Amount
                format: currency
              - field: stage
                label: Stage
            emptyMessage: No deals linked to this contact
          - type: table
            dataSource:
              table: activity_logs
              filter:
                - field: recordId
                  operator: eq
                  value: '$record.id'
              sort:
                - field: createdAt
                  direction: desc
            columns:
              - field: action
                label: Action
              - field: description
                label: Description
              - field: user
                label: User
              - field: createdAt
                label: Date
                format: relative-date
            emptyMessage: No activity recorded
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                  | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-RECORD-DETAIL-001                | GIVEN a collection page with `slugField: id`, WHEN a user navigates to `/contacts/123`, THEN the page renders with `$record.*` variables populated from the matching record                | ✅     |
| APP-PAGES-RECORD-DETAIL-002                | GIVEN a record detail page with tabs component, WHEN the page renders, THEN it shows tabs for Details, Deals, and History with correct child components                                    | ✅     |
| APP-PAGES-RECORD-DETAIL-003                | GIVEN a record detail page, WHEN the record does not exist, THEN the page returns a 404 response                                                                                           | ✅     |
| APP-PAGES-RECORD-DETAIL-004                | GIVEN a record detail page with a table-bound form in the Details tab, WHEN the user edits and saves, THEN the record is updated via the Records API                                       | ✅     |
| APP-PAGES-RECORD-DETAIL-005                | GIVEN a collection page with record detail pattern, WHEN field-level permissions restrict a field, THEN the form hides or disables that field                                              | ✅     |
| APP-PAGES-RECORD-DETAIL-055                | A navigate button placed straight on a page bound to one record leads where its path says, whichever field of the record the path reads, and is drawn unavailable when that field is empty | ✅     |
| APP-PAGES-RECORD-DETAIL-PATTERN-REGRESSION | User can complete full record detail page composition workflow                                                                                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/page.ts` --- `PageSchema.collection`
- **Data Source**: `src/domain/models/app/pages/components/data-source.ts` --- `DataSourceSchema` (mode: single)
- **Tabs**: `tabs` with a `panels[]` strip and index-aligned `children` bodies
- **Data Table**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` --- `DataTableSchema` (for related records and history)

---

## US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-002: Record Header Breadcrumb

**As a** developer,
**I want to** configure a record header section showing key fields, status badge, and breadcrumb navigation back to the list page,
**so that** users immediately see the record identity and can navigate back.

### Configuration

```yaml
pages:
  - id: contact-detail
    name: contact-detail
    path: /contacts/:id
    collection:
      table: contacts
      slugField: id
    components:
      - type: container
        element: nav
        props:
          className: text-sm text-muted-foreground mb-4
        children:
          - type: link
            props:
              href: /contacts
            content: Contacts
          - type: text
            element: span
            content: ' / '
          - type: text
            element: span
            content: '$record.name'
      - type: container
        props:
          className: flex items-center gap-4 mb-8
        children:
          - type: image
            props:
              src: '$record.avatar'
              alt: '$record.name'
              className: w-16 h-16 rounded-full
          - type: container
            children:
              - type: text
                content: '$record.name'
              - type: badge
                content: '$record.status'
          - type: container
            props:
              className: ml-auto flex gap-2
            children:
              - type: button
                label: Edit
                action:
                  type: navigate
                  path: '/contacts/$record.id/edit'
              - type: button
                label: Delete
                confirm: 'Delete $record.name?'
                action:
                  type: crud
                  operation: delete
                  table: contacts
                  onSuccess:
                    toast:
                      message: Contact Deleted
                      variant: success
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                               | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DETAIL-006                   | GIVEN a record detail page with header components, WHEN the header renders, THEN it shows the record's primary field value, status badge, and action buttons (Edit, Delete)                                                                             | ✅     |
| APP-PAGES-RECORD-DETAIL-007                   | GIVEN breadcrumb navigation composed from link and span components, WHEN the user clicks the parent breadcrumb link, THEN they navigate back to the list page                                                                                           | ✅     |
| APP-PAGES-RECORD-DETAIL-008                   | GIVEN a record header with an image component referencing `$record.avatar`, WHEN the record has an avatar field value, THEN the header displays the avatar image alongside the title                                                                    | ✅     |
| APP-PAGES-RECORD-DETAIL-HEADER-REGRESSION     | User can complete full record header workflow                                                                                                                                                                                                           | ✅     |
| APP-PAGES-RECORD-DETAIL-032                   | GIVEN a record-field naming `createdAt` or `updatedAt` with a date `format`, WHEN the record page renders, THEN it prints the record's timestamp in that format, as it formats a declared date field, and never the raw ISO instant                     | ✅     |
| APP-PAGES-RECORD-DETAIL-TIMESTAMPS-REGRESSION | A reader sees when a record was created and changed as dates                                                                                                                                                                                            | [ ]    |
| APP-PAGES-RECORD-DETAIL-037                   | GIVEN a page bound to one record by `dataSource: { mode: single }` whose `meta.title` and `meta.description` quote `$record.<field>`, WHEN the page is opened, THEN the tab title and the description read the record's values, as the page's text does | ✅     |
| APP-PAGES-RECORD-DETAIL-038                   | GIVEN the same page with a breadcrumb whose `breadcrumbItems` labels quote `$record.<field>`, WHEN the page is opened, THEN each crumb reads the record's value and the last one is marked as the current page                                          | ✅     |
| APP-PAGES-RECORD-DETAIL-040                   | GIVEN the same trail with a label quoting a `relationship` field, WHEN the page is opened, THEN the crumb reads the linked record's display field, as a `description-list` entry does, never the stored id, and its `href` keeps the id                 | ✅     |
| APP-PAGES-RECORD-DETAIL-TITLE-REGRESSION      | A reader on an invoice page sees the invoice named in the tab and in the trail                                                                                                                                                                          | [ ]    |

#### The record names the page (`-037`, `-038`)

A collection page (`collection: { table, slugField }`) and a page bound to one record by `dataSource: { mode: single, param }` both name one record, so both print it in the same places: `$record.<field>` is substituted in `meta.title`, `meta.description`, every text of the tree and the labels of an enumerated trail.

#### A relationship in a crumb names the linked record (`-040`)

A crumb label is prose, and reads a linked record by its display field, as a `description-list` entry and a `record-field` on the same page do (`-039`); an `href` keeps the stored id, since an address names the row and a label names it for a reader. Pointer: `substituteRecordInCrumbs` in `src/presentation/render/resolve/record-template-substitution.ts`; the labels come through `recordDisplayOf` (`src/presentation/render/resolve/record-display-labels.ts`), from the `_display` block the page's bound record carries.

### Implementation References

- **Schema**: Generic `ComponentSchema` children pattern with `nav`, `link`, `span`, `image`, `badge`, `button` types
- **Collection Variables**: `src/domain/models/app/pages/page.ts` --- `$record.*` resolution

---

## US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-003: Quick-Edit Drawer

**As a** developer,
**I want to** configure a table to open a record detail in a drawer/sidebar overlay when a row is clicked,
**so that** users can view and edit records without full page navigation.

### Configuration

```yaml
pages:
  - id: contacts-list
    name: contacts-list
    path: /contacts
    components:
      - type: table
        dataSource:
          table: contacts
          sort:
            - field: name
              direction: asc
          pagination:
            pageSize: 25
        columns:
          - field: name
            label: Name
          - field: email
            label: Email
          - field: status
            label: Status
        onRowClick:
          action: openSheet
          component: record-detail
          props:
            width: 600
        selection:
          mode: multiple
          showCheckboxes: true

      - type: sheet
        id: record-detail
        props:
          width: 600
          position: right
        children:
          - type: form
            dataSource:
              table: contacts
              mode: single
              param: id
          - type: container
            props:
              className: border-t mt-4 pt-4
            children:
              - type: table
                dataSource:
                  table: activity_logs
                  filter:
                    - field: recordId
                      operator: eq
                      value: '$record.id'
                  sort:
                    - field: createdAt
                      direction: desc
                  pagination:
                    pageSize: 5
                columns:
                  - field: action
                    label: Action
                  - field: createdAt
                    label: Date
                    format: relative-date
                emptyMessage: No activity
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                     | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DETAIL-009               | GIVEN a table with `onRowClick: { action: 'openSheet', component: 'record-detail' }`, WHEN a user clicks a row, THEN a drawer slides in from the right with the record detail                                                                                 | ✅     |
| APP-PAGES-RECORD-DETAIL-010               | GIVEN a record detail drawer, WHEN the drawer renders, THEN it fetches the clicked record via `dataSource: { mode: 'single' }` using the row's ID                                                                                                             | ✅     |
| APP-PAGES-RECORD-DETAIL-011               | GIVEN a record detail drawer with a table-bound form, WHEN the user saves changes, THEN the drawer closes and the table refreshes to reflect the update                                                                                                       | ✅     |
| APP-PAGES-RECORD-DETAIL-012               | GIVEN a record detail drawer, WHEN the user presses Escape or clicks the backdrop, THEN the drawer closes without saving                                                                                                                                      | ✅     |
| APP-PAGES-RECORD-DETAIL-027               | GIVEN a row-click drawer pre-filled from the clicked record, WHEN the user edits and saves, THEN the form sends one `fetch` `PATCH` to that record's endpoint (never a native browser submit) and the row is updated                                          | ✅     |
| APP-PAGES-RECORD-DETAIL-028               | GIVEN a row-click drawer holding update forms for its own table and for another table, WHEN a row opens it, THEN only the form editing the clicked row's table is bound to that record. A form editing another table never saves against the clicked row's id | ✅     |
| APP-PAGES-RECORD-DETAIL-029               | GIVEN a row-click drawer whose record has an object-valued `json` field, WHEN the drawer opens, THEN the field's control shows the object as JSON text, never `[object Object]`                                                                               | ✅     |
| APP-PAGES-RECORD-DETAIL-030               | GIVEN a drawer open on a record changed by someone else since the drawer opened, WHEN the user saves, THEN the save is refused with 409 and surfaced in the drawer, not silently applied over the other writer's value                                        | ✅     |
| APP-PAGES-RECORD-DETAIL-031               | GIVEN a row-click drawer whose form is still loading, WHEN the user starts typing into a field and keeps typing after the form has loaded, THEN every keystroke reaches that field and the save stores the whole value, not the part typed before the load    | ✅     |
| APP-PAGES-RECORD-DETAIL-033               | GIVEN a row-click drawer whose update form sets `onSuccess: { toast, close: false }`, WHEN the user saves twice in it, THEN both saves land on the clicked record and the drawer stays open; a drawer whose form omits `close` closes after its save          | ✅     |
| APP-TABLES-WRITE-ONLY-051                 | An edit form in the sheet a grid row opens, by the row or by a button of the row, draws each write-only field it asks as an empty control whose helper says Set or Not set; saved untouched, the stored value stays; typed into, it is replaced               | ✅     |
| APP-PAGES-RECORD-DETAIL-036               | GIVEN a row-click grid whose `email` cell renders a `mailto:` link, WHEN the user clicks that link, THEN the link is followed and the record's drawer does not open                                                                                           | ✅     |
| APP-PAGES-RECORD-DETAIL-056               | GIVEN a row-click grid whose sheet's code has not arrived yet, WHEN the user clicks a row once, THEN that click opens the sheet on that row's record once the code is there, with no second click                                                             | ✅     |
| APP-PAGES-RECORD-DETAIL-DRAWER-REGRESSION | User can complete full quick-edit drawer workflow                                                                                                                                                                                                             | ✅     |
| APP-PAGES-RECORD-DETAIL-CLOSE-REGRESSION  | A call desk notes two things about one contact without leaving the drawer                                                                                                                                                                                     | [ ]    |

### Implementation References

- **Schema**: Generic `ComponentSchema` with `drawer` type + `onRowClick` action in `DataTableSchema`
- **Data Source**: `src/domain/models/app/pages/components/data-source.ts` --- `DataSourceSchema` (mode: single)

---

## US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-004: Related Records Display

**As a** developer,
**I want to** show related records (via relationships) on a record detail page,
**so that** users see the full context of linked data.

### Configuration

```yaml
pages:
  - id: contact-detail
    name: contact-detail
    path: /contacts/:id
    collection:
      table: contacts
      slugField: id
    components:
      - type: text
        content: '$record.name'
      - type: tabs
        # `panels[i]` names the tab that shows `children[i]`.
        panels:
          - id: details
            label: Details
          - id: deals
            label: Deals
        children:
          - type: form
            dataSource:
              table: contacts
              mode: single
              param: id
          - type: container
            props:
              className: flex justify-between items-center mb-4
            children:
              - type: text
                content: Related Deals
              - type: button
                label: Add Deal
                action:
                  type: crud
                  operation: create
                  table: deals
                  data:
                    contactId: '$record.id'
                  onSuccess:
                    toast:
                      message: Deal Created
                      variant: success
                visibility:
                  condition:
                    field: userRole
                    operator: in
                    value:
                      - admin
                      - member
          - type: table
            dataSource:
              table: deals
              filter:
                - field: contactId
                  operator: eq
                  value: '$record.id'
              sort:
                - field: amount
                  direction: desc
            columns:
              - field: title
                label: Deal
              - field: amount
                label: Amount
                format: currency
              - field: stage
                label: Stage
            onRowClick:
              type: navigate
              path: '/deals/{id}'
            emptyMessage: No deals linked to this contact yet.
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                             | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DETAIL-013                | GIVEN a record detail page with a table filtered by `$record.id` on a relationship field, WHEN the page renders, THEN it shows only records linked to the current record              | ✅     |
| APP-PAGES-RECORD-DETAIL-014                | GIVEN a related records table with `onRowClick: { type: 'navigate' }`, WHEN the user clicks a related record row, THEN they navigate to that record's detail page                     | ✅     |
| APP-PAGES-RECORD-DETAIL-015                | GIVEN a related records section, WHEN the user has permission to create related records, THEN an "Add" button appears with `defaultValues.contactId` pre-filled from `$record.id`     | ✅     |
| APP-PAGES-RECORD-DETAIL-016                | GIVEN a related records table, WHEN the parent record has no related records, THEN an empty state with the configured `emptyMessage` is shown                                         | ✅     |
| APP-PAGES-RECORD-DETAIL-053                | GIVEN a page bound to one record, WHEN a container repeats over a one-to-many field of that record, THEN one copy is drawn per linked record, and none for a record linked to another | ✅     |
| APP-PAGES-RECORD-DETAIL-054                | GIVEN a page bound to one record, WHEN a table filters `id` `in` `$record.<field>` on a one-to-many field, THEN it lists the records linked to the page record and no other           | ✅     |
| APP-PAGES-RECORD-DETAIL-RELATED-REGRESSION | User can complete full related records workflow                                                                                                                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` --- `DataTableSchema` with `DataSourceSchema` filter using `$record.*`
- **Action Schema**: `src/domain/models/app/pages/components/action.ts` --- `ActionSchema` for create with `defaultValues`

---

## US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-005: Record Navigation

**As a** developer,
**I want to** add previous/next navigation buttons on record detail pages,
**so that** users can browse through records sequentially without returning to the list.

### Configuration

```yaml
pages:
  - id: contact-detail
    name: contact-detail
    path: /contacts/:id
    collection:
      table: contacts
      slugField: id
      filter:
        - field: status
          operator: eq
          value: active
    components:
      - type: text
        content: '$record.name'
      - type: form
        dataSource:
          table: contacts
          mode: single
          param: id
      - type: container
        element: nav
        props:
          className: flex justify-between border-t pt-6 mt-8
        children:
          - type: link
            props:
              href: '/contacts/$collection.previous.id'
              className: flex items-center gap-2
            content: '$collection.previous.name'
          - type: link
            props:
              href: '/contacts/$collection.next.id'
              className: flex items-center gap-2
            content: '$collection.next.name'
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                                                                                         | Status |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DETAIL-017            | GIVEN a collection page, WHEN the record detail renders, THEN previous and next links appear using `$collection.previous` and `$collection.next` variables                                                                                                                                                                                                        | ✅     |
| APP-PAGES-RECORD-DETAIL-018            | GIVEN a record at the beginning of the collection, WHEN the previous link renders, THEN it is disabled or hidden because `$collection.previous` is null                                                                                                                                                                                                           | ✅     |
| APP-PAGES-RECORD-DETAIL-019            | GIVEN a record at the end of the collection, WHEN the next link renders, THEN it is disabled or hidden because `$collection.next` is null                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-DETAIL-020            | GIVEN previous/next navigation, WHEN the user clicks next, THEN the page navigates to the next record's detail page without returning to the list                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-DETAIL-049            | A `$t:` key whose translation carries `$collection.previous.*` is filled from the previous record in every language, as the same reference written in the content is: `pager.prev: 'Previous: $collection.previous.title'` reads `Previous: CRM` on the page after CRM and, in French, `Précédent : CRM`, and no `$collection.` reference reaches the served page | ✅     |
| APP-PAGES-RECORD-DETAIL-050            | A component whose translated text names a previous record that does not exist is left out of the page, as one naming it in its content is: on the first record, a caption whose only reference to the previous record lives in the translation is not drawn, in any language                                                                                      | ✅     |
| APP-PAGES-RECORD-DETAIL-051            | `$collection.next.*` and `$collection.resume.*` inside a translated value are filled the same way, from the next record and from the first record the signed-in reader has not completed                                                                                                                                                                          | ✅     |
| APP-PAGES-RECORD-DETAIL-052            | A neighbour field the visitor may not read resolves to nothing inside a translated value, as it does in the content, and its value never reaches the page                                                                                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-DETAIL-NAV-REGRESSION | User can complete full record navigation workflow                                                                                                                                                                                                                                                                                                                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/page.ts` --- Collection context variables (`$collection.previous`, `$collection.next`)
- **Collection Pages**: See `docs/user-stories/as-developer/pages/collection-pages.md` US-PAGES-COLLECTION-PAGES-004 for the foundational prev/next pattern

---

## US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006: Read-Only Display of Rich-Text & Attachment Fields

**As a** developer,
**I want to** display a record's stored field value READ-ONLY on a detail page with type-appropriate formatting — a `rich-text` field rendered as its stored (sanitized) HTML, and an `attachment` field rendered as a read-only download link / file name —
**so that** a record detail page can show the richer field types correctly without forcing users to open an edit form.

> **Why a component of its own**: `{ type: 'field' }` is a **form-control wrapper** (label + input) and draws nothing outside a form, and `{ type: 'text', content: '$record.notes' }` prints a value as **plain text**, never as rich text or as a file link.

### The read-only `record-field` display component

The read-only display component `type: 'record-field'` resolves the bound record's value (from the host `dataSource: { mode: single }` or `collection` `$record` context) by the field's **declared type** and renders it appropriately:

| Field type                                                  | Read-only rendering                                                                                                                                                                                                               |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rich-text`                                                 | Stored HTML, **sanitized via the canonical `sanitizeRichTextHTML`** (`@/domain/kernel/sanitize/html-sanitization`), rendered via `dangerouslySetInnerHTML` — so `<strong>`/`<p>` etc. appear as real elements, never escaped text |
| `single-attachment` / `multiple-attachments` / `attachment` | A read-only list of file links (`<a>` per attachment) showing the file name and pointing at its download URL                                                                                                                      |
| any other type                                              | Plain text fallback (same as a `text` component reading `$record.<field>`)                                                                                                                                                        |

> **Why a dedicated component (not a `text` display-mode)**: `text.format` controls how to parse **author-supplied content** (markdown); `record-field` displays a **bound record field by its declared type**, which requires per-type dispatch (HTML vs link-list vs text). One component keeps that read-only contract in one place under `display/`.

### Configuration

```yaml
tables:
  - name: notes
    fields:
      - name: slug
        type: single-line-text
      - name: body
        type: rich-text
      - name: doc
        type: single-attachment # JSONB { key, filename } — single-attachment / multiple-attachments behave the same

pages:
  - name: note-detail
    path: /notes/:slug
    meta:
      lang: en-US
      title: Note
      description: Note detail
    components:
      - type: container
        props:
          id: note-detail
        dataSource:
          table: notes
          mode: single
          param: slug
        children:
          # Read-only rich-text: stored HTML rendered (sanitized), NOT escaped
          - type: record-field
            props:
              id: note-body
              field: body
          # Read-only attachment: file name + download link
          - type: record-field
            props:
              id: note-doc
              field: doc
```

### Acceptance Criteria

| Spec ID                                                | Criterion                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DETAIL-021                            | GIVEN a record-detail page with `{ type: 'record-field', props: { field: <rich-text field> } }` bound to a `mode: single` data source, WHEN the page renders a record whose rich-text value is `<p>Hello <strong>bold</strong> world</p>`, THEN the rich-text renders as real HTML: a `<strong>` element with text `bold` is present in the DOM (not HTML-escaped literal text) | ✅     |
| APP-PAGES-RECORD-DETAIL-022                            | GIVEN the same rich-text `record-field`, WHEN the stored value contains a `<script>` tag, THEN the value is sanitized via the canonical `sanitizeRichTextHTML` before display: the benign formatting tag survives but the `<script>` element does NOT appear in the DOM (security rule S2)                                                                                      | ✅     |
| APP-PAGES-RECORD-DETAIL-023                            | GIVEN a record-detail page with `{ type: 'record-field', props: { field: <attachment field> } }`, WHEN the record has an attachment `{ key: 'f/doc.pdf', filename: 'report.pdf' }`, THEN a read-only link is rendered showing the file name `report.pdf` and pointing at the attachment's download URL (no input control)                                                       | ✅     |
| APP-PAGES-RECORD-DETAIL-READONLY-FIELDS-REGRESSION     | User can view a record detail page that displays a rich-text field as sanitized HTML and an attachment field as a read-only link                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DETAIL-024                            | GIVEN a `record-field` bound to an attachment column that declares `bucket: 'documents'`, WHEN the detail page renders, THEN the read-only link's `href` targets `/api/buckets/documents/files/…` and never the implicit `default` bucket                                                                                                                                       | ✅     |
| APP-PAGES-RECORD-DETAIL-READONLY-BUCKET-REGRESSION     | Read-only attachment links honour the column's declared bucket                                                                                                                                                                                                                                                                                                                  | [ ]    |
| APP-PAGES-RECORD-DETAIL-025                            | GIVEN a page-level `collection:` binding carrying a `record-field`, WHEN the page renders, THEN the field's value renders as real elements. The component must not emit an empty region                                                                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-DETAIL-026                            | GIVEN the same collection-bound rich-text `record-field`, WHEN the stored value carries a `<script>` tag and an inline `onclick`, THEN both are stripped by the canonical `sanitizeRichTextHTML`. The second binding must not open a second path around the sanitizer (security rule S2)                                                                                        | ✅     |
| APP-PAGES-RECORD-DETAIL-READONLY-COLLECTION-REGRESSION | A public collection-bound article renders its stored prose as sanitized HTML                                                                                                                                                                                                                                                                                                    | [ ]    |
| APP-PAGES-RECORD-DETAIL-034                            | A `record-field` on an attachment a hosted form stored reads the file name, never the stored value, and its link serves the file                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DETAIL-035                            | A `record-field` on a `multiple-attachments` column lists one link per file, each reading its name                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-RECORD-DETAIL-039                            | A `record-field` on a `user` field reads the person's name, and on a `relationship` field the linked record's display field, never the stored id                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DETAIL-READONLY-NAMES-REGRESSION      | A reader sees a request's assignee and project by name                                                                                                                                                                                                                                                                                                                          | [ ]    |
| APP-PAGES-RECORD-DETAIL-041                            | On a collection page, a `record-field` on a `multiple-attachments` field whose files were uploaded with the record lists one link per file, each named after its file and serving it, on SQLite and PostgreSQL alike; a `single-attachment` field beside it is still one link                                                                                                   | ✅     |
| APP-PAGES-RECORD-DETAIL-042                            | On a page bound to one record, the same `record-field` lists the same links                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-RECORD-DETAIL-043                            | A `record-field` on an empty `multiple-attachments` field draws the empty dash, with no link, on a collection page and on a page bound to one record                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-RECORD-DETAIL-044                            | A reader who may read the record but not its `multiple-attachments` field gets no link and no storage key in the page, while a reader who may read it gets one link per file                                                                                                                                                                                                    | ✅     |
| APP-PAGES-RECORD-DETAIL-045                            | On a page bound to one record, a `record-field` on a many-to-many field shows each linked record by its display field, and only those                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-RECORD-DETAIL-046                            | In a component bound to one record, a `record-field` on a many-to-many field shows each linked record by its display field                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-RECORD-DETAIL-047                            | On a page bound to one record, `$record.<many-to-many field>` resolves to the linked ids, so a nested list filtered on `id in` that value shows exactly the linked records                                                                                                                                                                                                      | ✅     |
| APP-PAGES-RECORD-DETAIL-048                            | A reader who may read the record but not the linked table sees none of the linked records on the page, while a reader who may read it sees them all                                                                                                                                                                                                                             | ✅     |

#### `record-field` under a page-level `collection:` binding

The component renders the same under `dataSource: { mode: 'single' }` and under the `collection:`
binding that slug-routed public detail pages use: same field, same row, same elements (`-025`,
`-026`).

```
/s/:id   (dataSource mode single)   →  <div data-component="record-field">
                                          <p>Real <strong>bold</strong> paragraph.</p>
                                        </div>
/c/:slug (page-level collection) → the same
```

#### Files uploaded with the record, and many-to-many links (`-041` … `-048`)

A record created through the records API with its files inline stores the storage keys; the `record-field` draws one link per file on both engines, and an empty list draws the dash. A many-to-many field reads the linked records on a page or a component bound to one record, and `$record.<field>` resolves to their ids, so a nested list filtered on `id in` that value shows exactly them.

#### Which bucket the link targets

The download link is built from the bucket declared on the bound column (`single-attachment` / `multiple-attachments` both accept `bucket`), falling back to the implicit `default` bucket when the column declares none — the same resolution the records read path uses (`APP-BUCKETS-SIGNED-URLS-047` / `-049`).

`APP-PAGES-RECORD-DETAIL-024` asserts the bucket **segment** of the address. See DEC-071.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/record-field.ts` → `record-field` component type with `props.field` (the bound record field name).
- **Renderer**: the `record-field` entry in the component registry (`src/presentation/render/registry/`) resolves the `$record` value for `props.field`, looks up the field's declared type from the bound table, and dispatches: `rich-text` → `sanitizeRichTextHTML(value)` + `dangerouslySetInnerHTML`; `attachment` family → read-only `<a>` link(s) with the attachment URL shape of `src/application/use-cases/tables/attachment-url-enricher.ts`; otherwise formatted text.
- **Sanitizer (the only one)**: `src/domain/kernel/sanitize/html-sanitization.ts` → `sanitizeRichTextHTML`.
- **Record binding**: `src/domain/models/app/pages/components/data-source.ts` (`mode: single`) / `src/domain/models/app/pages/page.ts` (`collection` + `$record.*`).
- **One value-resolution path**: `injectRecordFieldValue` (`src/presentation/render/resolve/record-substitution.ts`) produces the value for both bindings, so both go through the same sanitizer.

---

## US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007: System detail binding for record-field

**As a** developer,
**I want to** bind a `record-field` to a SINGLE record fetched from a system DETAIL endpoint (e.g. an automation run detail) via its own `dataSource: { system }`, instead of only inheriting a DB-table record from its host container,
**so that** I can surface a single field of an operational, read-only system record — a run's status, a submission's outcome, a connection's health — on a detail page without first modelling it as a `tables` entry.

### Overview

`record-field` takes an OPTIONAL OWN `dataSource`, discriminated as `DataSourceSchema ∪ { system: SystemDetailSourceSchema }`:

- **omitted** — the `record-field` inherits the bound record from its host container's `dataSource: { mode: single }` / `collection` `$record` context and resolves `props.field` from it;
- **`{ table, mode: single, param }`** — the `record-field` SELF-binds to a single DB record (`GET …/records/:id`);
- **`{ system }`** — the `record-field` SELF-binds to a single record from a system DETAIL endpoint.

When `dataSource.system` is present, the `record-field`:

1. **fetches `system.endpoint`** with the bound record id substituted into the `:param` placeholder (`param`, default `id`) — e.g. `/api/admin/automations/runs/:runId` — instead of `/api/tables/:t/records/:id`;
2. normalizes the response to the single record at **`recordKey`** (or the whole body when absent) and renders `props.field` from it;
3. **skips `app.tables` cross-validation** — `props.field` names a key on the endpoint envelope, not a declared table field;
4. leaves the inherit-from-container behavior (no `dataSource`) as it is.

`SystemDetailSourceSchema` is the single-record counterpart to the rows-envelope `SystemSourceSchema`: the rows envelope extracts an array (`rowsKey` + `totalKey`) for LIST components, while this detail envelope injects an id (`param`) and extracts ONE record (`recordKey`).

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: run-status
    path: /runs/:id
    meta:
      lang: en-US
      title: Run
      description: Run status
    components:
      # Self-binding record-field: resolve a single run from the detail endpoint
      # and render one field of it (read-only).
      - type: record-field
        props:
          id: run-status
          field: status # a key on the ENDPOINT record, NOT an app.tables field
        dataSource:
          system:
            endpoint: /api/admin/automations/runs/:runId # required; :runId is the id slot
            param: runId # route id injected into :runId (default 'id')
            # recordKey omitted: the runs detail endpoint returns the record at the
            # top level. Set recordKey for endpoints that nest it under a key.
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                      | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DETAIL-SYSTEM-001        | A `record-field` with its own `dataSource: { system }` resolves a single record from the detail endpoint and renders `props.field`'s value                     | ✅     |
| APP-PAGES-RECORD-DETAIL-SYSTEM-002        | With `dataSource.system`, the record-field fetches `system.endpoint` (route id injected into `:param`) and never falls through to `/api/tables/:t/records/:id` | ✅     |
| APP-PAGES-RECORD-DETAIL-SYSTEM-003        | With `recordKey` omitted the record is read from the top-level response body; two `record-field`s bound to the same system source render two distinct fields   | ✅     |
| APP-PAGES-RECORD-DETAIL-SYSTEM-004        | A `record-field` with NO `dataSource` still inherits the bound record from its host container: the additive self-binding is backward compatible                | ✅     |
| APP-PAGES-RECORD-DETAIL-SYSTEM-005        | A record field writes a filled value in the foreground and an empty one as an em dash in the muted foreground, never as nothing                                | ✅     |
| APP-PAGES-RECORD-DETAIL-SYSTEM-REGRESSION | A self-binding system-detail record-field fetches its endpoint, extracts the record at `recordKey`, renders the field, and leaves container-inherit intact     | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                   | Spec file                                                                                       |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| APP-PAGES-RECORD-DETAIL-SYSTEM-001 .. -005 + -SYSTEM-REGRESSION | `specs/pages/data-components/record-detail-view/system-detail-binding-for-record-field.spec.ts` |

### Implementation References

- **Schema (lift point)**: `src/domain/models/app/pages/components/component-types/display/record-field.ts` → `recordFieldFields.dataSource` (the optional `DataSource ∪ { system: SystemDetailSourceSchema }` union)
- **System detail source shape**: `src/domain/models/app/pages/components/system-detail-source.ts` → `SystemDetailSourceSchema`
- **Detail endpoint**: `GET /api/admin/automations/runs/:runId` — `src/presentation/api/admin/automations-routes.ts`
- **Rows counterpart**: `US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-SOURCE` (the rows-envelope `SystemSourceSchema`)
- **Sibling capabilities**: `US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER` (system-detail drawer) and `US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL` (page-level `mode: single`)
- **Renderer**: the `record-field` renderer branches on `dataSource.system`: fetch `system.endpoint` (id injected), normalize `{ [recordKey]: {...} }` → record, render `props.field` from it

---

## Coverage Summary

| User Story                 | Title                                   | Spec Count             | Status   |
| -------------------------- | --------------------------------------- | ---------------------- | -------- |
| US-PAGES-RECORD-DETAIL-001 | Record Detail Page Pattern              | 6                      | Complete |
| US-PAGES-RECORD-DETAIL-002 | Record Header with Breadcrumb           | 7                      | Complete |
| US-PAGES-RECORD-DETAIL-003 | Quick-Edit Drawer                       | 13                     | Complete |
| US-PAGES-RECORD-DETAIL-004 | Related Records Display                 | 6                      | Complete |
| US-PAGES-RECORD-DETAIL-005 | Record Navigation (Prev/Next)           | 9                      | Complete |
| US-PAGES-RECORD-DETAIL-006 | Read-Only Rich-Text & Attachment Fields | 17 + 4 regression      | Complete |
| US-PAGES-RECORD-DETAIL-007 | System detail binding for record-field  | 5 + 1 regression       | ✅       |
| **Total**                  |                                         | **63 + 13 regression** |          |
