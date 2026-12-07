# The Record Sheet

> A `sheet` bound to a record: its fields, editing and creating, footer actions, related records, repeated content and moving between records.

Give a `sheet` a `dataSource` and it shows one record: a control per field, saved back through the records API. A table row opens it with `onRowClick: { action: openSheet, component: <id> }`.

```yaml
tables:
  - name: contacts
    fields:
      - { name: full_name, type: single-line-text }
      - { name: email, type: email }
pages:
  - name: Contacts
    path: /contacts
    components:
      - type: sheet
        id: contact-detail
        dataSource: { table: contacts }
        title: $record.full_name # follows the open record
        recordFields: # leave out to show every field
          - { name: full_name, type: single-line-text }
          - { name: email, type: email }
```

Each reader sees only the fields they may read, and edits only those they may write (see **Table Permissions**). Save sends only the fields that changed, and refuses a required field left blank.

A sheet with no `title` is headed by its record's first text field holding a value. A record with no text value is headed by the table's `label` and its id: "Quote 3".

## A sheet derived from its table

With neither `recordFields` nor `related`, the sheet lays out the whole table: tabs for Details, Activity, Comments (when the table declares `comments`) and Access (for an admin, on a table in `auth.scopeTables`). Under the fields, "Linked from" lists the records pointing at it.

Its header holds one row of icon buttons: Previous and Next when the sheet steps through a list, More actions, and Close. More actions offers Copy link first, then Export as CSV, and Delete for a reader the table lets delete. `&tab=activity` in the address opens a tab.

The footer shows Save. Once a field is edited it also offers Discard changes, which closes the sheet and drops the edit; otherwise the sheet closes from the Close in its header. `drawerSize` sets the sheet's width as on any sheet, and without it a record sheet is 32rem wide.

While a field holds an unsaved edit, Escape, a click outside the sheet, Close, Previous and Next first ask "Discard changes?". Keep editing returns to the edit; Discard drops it and goes on.

## The address, and creating a record

Opening a sheet writes `?record=<id>&drawer=<sheet id>` into the address, so a copied link reopens it. `?record=new`, or an `openSheet` button with no record, opens it empty to create one; the button shows only to readers the table lets create.

:::details What a reader sees when the record cannot be shown or saved

- A missing record and one the reader may not read both say "This record could not be found." Rename it with `sovrium.recordDrawer.notFound`.
- A failed read is retried once, then says "This record couldn't be read." with a Retry (`sovrium.recordDrawer.readFailed`, `sovrium.recordDrawer.retry`). No field and no Save show until the record arrives.
- A save the API refuses as not found or forbidden says "You can't change this record, or it no longer exists." and keeps the sheet open.
- A reader who may change none of the fields gets no Save button.
- On a page with several record sheets, a bare `?record=<id>` opens the first one declared. Add `&drawer=<sheet id>`.

:::

## Choosing and rendering fields

`recordFields` entries take a `label` and a `renderAs`: `text` (the default), `json`, `list`, `key-value` or `code`. `valueLabels` renames stored values on a read-only entry. On a `key-value` entry it renames the values inside the block, list items included; `keyLabels` names the keys. `canEdit: false` makes the whole sheet read-only.

```yaml
- type: sheet
  id: claim-detail
  dataSource: { table: claims }
  canEdit: false
  recordFields:
    - { name: status, type: single-select, valueLabels: { done: processed } }
    - name: answers
      type: json
      renderAs: key-value # one term per key, nested objects as titled groups
      keyLabels: { retry_after: Retry after }
      valueLabels: { pending_review: Pending review }
    - { name: _admin.linkedRecord.table, type: single-line-text } # dotted: a nested value, read-only
```

A `system` source (`dataSource: { system: <endpoint> }`) reads from a read endpoint and is read-only. It can follow a channel like a grid: `bindTo` plus `sharedFilter.params` adds those params to the read.

## Footer actions

`actions` are buttons acting on the open record. `$record.*` resolves at click time, `confirm` asks first, and `visibleWhen` shows a button only on matching records.

```yaml
- type: sheet
  id: claim-detail
  dataSource: { table: claims }
  actions:
    - label: Approve
      visibleWhen: { field: status, eq: Pending }
      action:
        type: automation
        name: approve-claim
        inputData: { claim: $record.id }
        await: true
    - label: Delete
      variant: destructive
      confirm: Delete this claim?
      action: { type: crud, operation: delete, table: claims }
```

A `navigate` action leaves for its `path`. `{ action: openSheet, component: <id> }` swaps to another sheet on the same record. A `crud` `update` writes its `data` onto the record. `declares: auth.scopeTables` draws a button only on tables that declare the capability.

:::details When an action or a condition is refused or hidden

- `operation: create` in a footer is refused at load. Put a form in a dialog instead.
- A `visibleWhen.field` the table lacks is refused at load. `visibleWhen` reads the saved record, not what is being typed.
- Hiding is not a permission: a hidden field keeps its value, and the records API still returns it to readers who may read it.
- An action whose `visibleWhen` reads a field the reader may not read is not offered to her. `disabledWhen` reads the whole record, so write it on a field she may read when its value must stay private.

:::

## Related records

`related` lists, below the fields, the rows of another table that point at the record. Each entry is its own section, read-only, with a create button for readers allowed to create.

```yaml
- type: sheet
  id: company-detail
  dataSource: { table: companies }
  related:
    - label: Contacts
      table: contacts
      field: company # the relationship column on contacts that points at companies
      columns:
        - { field: name, label: Name }
        - { field: role, label: Role }
      sort: [{ field: name, direction: asc }]
      limit: 10
      emptyMessage: No contact for this company yet.
      onRowClick: { action: openSheet, component: contact-detail }
```

:::details When `related` is refused

- `field` must be a `relationship` column of `table` pointing at the sheet's own table. Sovrium refuses to start otherwise, naming the entry (`related[0].field`).
- So is a missing `table`, a `columns` or `sort` field it lacks, an `openSheet` target that is not a sheet bound to `table`, and `related` on a sheet not bound to a table.
- Related lists go one level deep. Open a related row to reach its own.

:::

## Content beside the record

`children` renders after the fields and before the footer: a heading, a timeline. `$record.<field>` inside it reads the open record. A `container` with `repeat` draws its children once per element of an array the record carries:

```yaml
- type: container
  element: section
  props: { aria-label: Legs }
  repeat: { record: legs, as: leg } # $leg reads the element, $record the record
  children:
    - { type: text, element: h2, content: '$leg.from → $leg.to' }
    - type: container
      repeat: { record: stops, as: stop } # a second level reads the enclosing element
      children:
        - { type: text, element: h3, content: '$stop.city ($stop.minutes min)' }
```

An empty or missing array draws nothing. A key holding an object or a list prints as its literal token, so you can see which binding did not resolve.

Inside a copy, a click destination filled from the element opens only a page of your app, a stored file or a web address. Any other value leaves the button with nowhere to go. A value filled into a tooltip or another island reads as text. A value filled into a button's request address fills one part of it, as it does on a page, so the request still goes where the button says.

:::details Where `repeat` is refused

- Beside a list `dataSource` on the same container, or inside a `dataSource` row template.
- Outside a record sheet's `children` and outside one record read on the server (a page bound to one record, a `collection` page, a component bound with `mode: single`).
- An `as` naming `record`, `param`, `query` or another built-in, an `as` an enclosing repeat already uses, or an `as` that is not a plain identifier.
- A repeat inside a repeat with no `as`, or more than two levels deep.
- `$<as>.<key>` outside its repeat, and `visibility.record` on or under a repeat.

:::

## Moving between records

`navigation.siblings: true` adds Previous and Next, with the record's place ("2 of 3"), to a sheet opened from a table row. They follow the table's order, filter and paging. `navigation.fullPage` adds a link to the record's own page.

```yaml
- type: sheet
  id: contact-detail
  dataSource: { table: contacts }
  navigation: { siblings: true, fullPage: '/contacts/$record.id' }
```

:::details When `record-drawer` is refused

`type: record-drawer` is the old name. Rename it `sheet` and keep every key.

:::

## Configuration

<!-- sovrium:options type:sheet depth=3 -->
